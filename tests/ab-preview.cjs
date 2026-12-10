const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');
const out = process.env.GITBOARD_AB_OUTPUT;
const url = 'http://127.0.0.1:4184/';
const variant = process.env.GITBOARD_AB_VARIANT || 'b';
const reference = process.env.GITBOARD_AB_REFERENCE || 'a';
const names = { a: 'A 当前', b: 'B 已弃', c: 'C 一审稿', d: 'D 二审稿', e: 'E 列表稿', f: 'F 工具组', g: 'G 双层行', h: 'H 宽窗', i: 'I 工作树' };
assert.ok(variant !== reference && variant in names && reference in names);
(async () => {
  if (!out) throw new Error('Set GITBOARD_AB_OUTPUT to a screenshot directory');
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const page = await browser.newPage({ viewport: { width: 1340, height: 860 }, deviceScaleFactor: 2, colorScheme: 'light' });
    const errors = [];
    const forbiddenRequests = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', req => {
      if (!req.url().startsWith(url) || /__gitboard_preview|fetch-remote|remove-worktree/.test(req.url())) forbiddenRequests.push(req.url());
    });
    await page.goto(url);
    const repo = page.locator('.repo-row').filter({ has: page.locator('.row-name[title="orbit-console"]') });
    await repo.waitFor();
    const mode = version => page.getByRole('button', { name: names[version], exact: true });
    const turn = async version => {
      await mode(version).click();
      await page.locator('.window[data-ab="' + version + '"]').waitFor();
    };
    const counts = async () => page.locator('.metric').evaluateAll(nodes => nodes.map(e => e.getAttribute('aria-label')));
    const dimensions = () => repo.evaluate(row => {
      const branch = row.querySelector('.branch > span:last-child');
      const board = row.closest('.scroll-board');
      const header = document.querySelector('.window-bar');
      return {
        branchCell: Math.round(row.children[1].getBoundingClientRect().width),
        rowHeight: Math.round(row.getBoundingClientRect().height * 10) / 10,
        branchClipped: branch.scrollWidth > branch.clientWidth || branch.scrollHeight > branch.clientHeight,
        overview: document.querySelector('.overview').getBoundingClientRect().height,
        rowTop: Math.round(row.getBoundingClientRect().top),
        rowsFullyVisible: Array.from(board.querySelectorAll('.repo-row')).filter(r =>
          r.getBoundingClientRect().top >= board.getBoundingClientRect().top &&
          r.getBoundingClientRect().bottom <= document.querySelector('.footer').getBoundingClientRect().top).length,
        overflow: board.scrollWidth - board.clientWidth,
        toolbarOverflow: header.scrollWidth - header.clientWidth,
      };
    });
    const measure = async () => {
      const toggle = repo.locator('.repo-toggle');
      await page.evaluate(() => { window.__gitBoardDisclosure = []; });
      for (let i = 0; i < 10; i++) for (let j = 0; j < 2; j++) {
        await toggle.evaluate(e => e.click());
        await page.waitForFunction(n => window.__gitBoardDisclosure?.length >= n, i * 2 + j + 1);
      }
      return page.evaluate(() => {
        const opened = window.__gitBoardDisclosure.filter(s => s.open);
        const median = k => {
          const ordered = opened.map(s => s[k]).sort((a,b) => a-b);
          return Math.round((ordered[4] + ordered[5]) * 5) / 10;
        };
        return { samples: opened.length, domMs: median('commit'), rafMs: median('nextFrame') };
      });
    };
    const screenshots = {};
    const snap = async (label) => {
      screenshots[label] = [];
      for (const version of [reference,variant]) {
        await turn(version);
        await page.locator('.scroll-board').evaluate(e => { e.scrollTop = 0; });
        await page.screenshot({ path: path.join(out, label + '-' + version + '.png'), animations:'disabled' });
        const result = await dimensions();
        assert.ok(result.overflow <= 1 && result.toolbarOverflow <= 1, JSON.stringify(result));
        screenshots[label].push(result);
      }
    };
    await snap('light');
    assert.ok(screenshots.light[1].branchCell >= screenshots.light[0].branchCell);
    assert.equal(screenshots.light[1].branchClipped, false);
    assert.ok(screenshots.light[1].overview <= screenshots.light[0].overview);
    const stats = { [variant]: await measure() };
    const baseline = await counts();
    await turn(reference); stats[reference] = await measure();
    assert.deepEqual(await counts(), baseline);
    await page.getByRole('button', { name: /^异常与失联 / }).click();
    assert.equal(await page.locator('.repo-row').count(), 2);
    await repo.locator('.repo-toggle').click();
    await page.getByRole('button', { name: '展开 3 个干净工作树', exact: true }).click();
    const search = page.getByRole('textbox', { name: '搜索仓库、分组、路径或分支' });
    await search.fill('项目开发');
    await page.waitForFunction(() => document.querySelectorAll('.worktree-row:not(.clean-fold-row)').length === 6);
    await turn(variant);
    assert.equal(await search.inputValue(), '项目开发');
    assert.equal(await page.getByRole('button', { name: /^异常与失联 / }).getAttribute('aria-pressed'), 'true');
    assert.equal(await page.getByRole('button', { name: '收起 3 个干净工作树', exact: true }).count(), 1);
    await search.fill('');
    await page.getByRole('button', { name: /^全部仓库 / }).click();
    const list = page.locator('.scroll-board');
    const bottom = await list.evaluate(el => { el.scrollTop = el.scrollHeight; return el.scrollTop; });
    await turn(reference);
    if (['g','h','i'].includes(variant)) {
      assert.ok(await list.evaluate(el => Math.abs(el.scrollTop - (el.scrollHeight - el.clientHeight)) <= 1));
    } else assert.equal(await list.evaluate(el => el.scrollTop), bottom);
    await turn(variant);
    assert.equal(await list.evaluate(el => el.scrollTop), bottom);
    assert.equal(await page.getByRole('button', { name: '收起 3 个干净工作树', exact: true }).count(), 1);
    await snap('expanded');
    if (variant === 'i') {
      for (const [name, status] of [['sync-recovery','目录失联'], ['navigation','改动 1']]) {
        const tree = page.locator('.worktree-row').filter({ has: page.locator('.row-name[title="' + name + '"]') });
        const chip = tree.locator('.tree-near-status .badge').filter({ hasText:status });
        assert.equal(await chip.isVisible(), true);
        assert.equal(await tree.locator('td:nth-child(4) .badges').isVisible(), false);
        const pos = await tree.evaluate(row => {
          const name = row.querySelector('.row-name'), badge = row.querySelector('.tree-near-status .badge');
          return { gap:badge.getBoundingClientRect().left - name.getBoundingClientRect().right,
            clipped:name.clientWidth < name.scrollWidth, buttons:row.querySelectorAll('.actions button').length };
        });
        assert.ok(pos.gap >= 0 && pos.gap <= 12 && !pos.clipped && pos.buttons === 4, JSON.stringify(pos));
      }
    }
    const disabledDelete = page.getByRole('button', { name: '删除工作树：sync-recovery', exact: true });
    assert.equal(await disabledDelete.isEnabled(), false);
    assert.equal(await page.getByRole('button', { name: /远端获取.*手动/ }).isEnabled(), false);
    await page.getByRole('button', { name: '深色模式', exact: true }).click();
    await page.locator('html[data-theme=dark]').waitFor();
    await snap('dark');
    await page.setViewportSize({ width: 790, height: 700 });
    await snap('narrow');
    assert.equal(screenshots.narrow[1].branchClipped, false);
    if (variant === 'i') {
      assert.deepEqual(screenshots.narrow[1], screenshots.narrow[0]);
      assert.deepEqual(screenshots.light[1], screenshots.light[0]);
      assert.equal(await page.locator('.tree-near-status').first().isVisible(), false);
    }
    assert.equal(await page.locator('.clean-fold-text').evaluate(e => e.scrollWidth > e.clientWidth), false);
    if (['g','h','i'].includes(variant)) {
      const layout = await repo.evaluate(row => ({
        cells: row.cells.length, actions: row.querySelectorAll('.actions button').length,
        t: [...row.cells].map(cell => Math.round(cell.getBoundingClientRect().top)),
        height: row.getBoundingClientRect().height,
        titleVisible: row.querySelector('.row-name').scrollWidth <= row.querySelector('.row-name').clientWidth,
      }));
      assert.equal(layout.cells, 5);
      assert.equal(layout.actions, 4);
      assert.ok(layout.t[0] < layout.t[1] && layout.t[1] < layout.t[2], JSON.stringify(layout));
      assert.equal(layout.titleVisible, true);
      assert.ok(layout.height <= 76, JSON.stringify(layout));
      assert.ok(screenshots.light[1].rowsFullyVisible >= screenshots.light[0].rowsFullyVisible - 2);
      if (variant === 'h') {
        assert.ok(screenshots.light[1].rowsFullyVisible >= screenshots.light[0].rowsFullyVisible + 1, JSON.stringify(screenshots.light));
        assert.equal(screenshots.narrow[1].rowHeight, screenshots.narrow[0].rowHeight);
        assert.equal(screenshots.narrow[1].branchCell, screenshots.narrow[0].branchCell);
      }
      const fold = page.getByRole('button',{ name: /^收起 3 个干净工作树/ });
      await fold.click();
      assert.equal(await page.getByRole('button',{ name: /^展开 3 个干净工作树/ }).count(), 1);
      await repo.getByRole('button', { name: '查看详情' }).click();
      await page.getByRole('heading', { name: '当前分支' }).waitFor();
    }
    if (variant === 'e' || variant === 'f') {
      const titleOverflow = await repo.locator('.row-name').evaluate(e => e.scrollWidth > e.clientWidth);
      assert.equal(titleOverflow, false, 'The sample repo name should stay readable in the narrow view');
      const structure = await repo.evaluate(row => {
        const cell = r => r.firstElementChild;
        const line = r => getComputedStyle(cell(r), '::after');
        const worktree = row.nextElementSibling;
        const childLine = line(worktree);
        return {
          parentRuleWidth: line(row).height,
          parentRuleInset: line(row).left,
          internalRule: childLine.content,
          nativeCellLine: getComputedStyle(cell(worktree)).borderBottomColor,
          guide: getComputedStyle(cell(worktree), '::before').width,
          targetWidths: [...row.querySelectorAll('.actions button')].map(b => b.getBoundingClientRect().width),
        };
      });
      assert.deepEqual(structure, { parentRuleWidth: '1px', parentRuleInset: '12px', internalRule:'none',
        nativeCellLine: 'rgba(0, 0, 0, 0)', guide: '1px', targetWidths: [28,28,28,28] });
      const actions = repo.locator('.actions button');
      await repo.locator('.repo-toggle').focus();
      for (let i = 0; i < 4; i++) {
        await page.keyboard.press('Tab');
        assert.equal(await actions.nth(i).evaluate(e => document.activeElement === e), true);
      }
      const focus = await actions.last().evaluate(e => ({ size:getComputedStyle(e).outlineWidth, offset:getComputedStyle(e).outlineOffset }));
      assert.deepEqual(focus, { size:'2px', offset:'1px' });
      if (variant === 'f') {
        const gaps = await actions.evaluateAll(buttons => buttons.slice(1).map((b,i) => {
          return b.getBoundingClientRect().left - buttons[i].getBoundingClientRect().right;
        }));
        assert.deepEqual(gaps, [2,2,10], 'The details action should have a separate stop');
      }
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(forbiddenRequests, []);
    const labels = { light:'01 · 浅色 / 1340 × 860', expanded:'02 · 展开 / 1340 × 860',
      dark:'03 · 深色 / 1340 × 860', narrow:'04 · 窄窗 / 790 × 700' };
    for (const label of Object.keys(labels)) {
      const comparison = await browser.newPage({ viewport: { width: 1900, height: 1050 }, deviceScaleFactor: 1 });
      const images = await Promise.all([reference,variant].map(v => fs.readFile(path.join(out, label+'-'+v+'.png')).then(x => x.toString('base64'))));
      await comparison.setContent('<style>*{box-sizing:border-box}body{margin:0;background:#edf0f5;color:#172436;font:16px -apple-system,sans-serif}main{padding:22px}h1{font-size:22px;margin:0 0 15px}section{display:grid;grid-template-columns:1fr 1fr;gap:18px}figure{margin:0}figcaption{font-weight:650;margin:0 0 8px}img{display:block;width:100%;border:1px solid #bfccd9;border-radius:8px}</style><main><h1>GitBoard · '+labels[label]+'</h1><section>'+
        images.map((value,i) => '<figure><figcaption>'+(i ? names[variant] : names[reference])+'</figcaption><img src="data:image/png;base64,'+value+'"></figure>').join('')+'</section></main>');
      await comparison.locator('main').screenshot({path:path.join(out,label+'-compare.png')});
      await comparison.close();
    }
    console.log(JSON.stringify({ screenshots, stats, counts: baseline, scrollBottomPreserved: bottom, previewNetworkSafe: true }));
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
