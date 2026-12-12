const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { _electron } = require('playwright');

(async () => {
  const output = await fs.mkdtemp(path.join(os.tmpdir(), 'gitboard-electron-qa.'));
  const profile = path.join(output, 'profile');
  const packaged = process.env.GITBOARD_ELECTRON_APP;
  const app = await _electron.launch({
    ...(packaged ? { executablePath: path.join(packaged, 'Contents/MacOS/GitBoard Electron') } : {}),
    args: [...(packaged ? [] : ['.']), '--user-data-dir=' + profile],
  });
  const errors = [];
  try {
    const page = await app.firstWindow({ timeout: 20000 });
    page.setDefaultTimeout(8000);
    page.on('pageerror', error => errors.push(error.message));
    await page.locator('.repo-row').first().waitFor({ timeout: 25000 });
    const repoCount = await page.locator('.repo-row').count();
    assert.ok(repoCount > 0, 'must load the real GitBoard configuration');
    const remoteMenu = page.getByRole('button', { name: '远端获取：手动', exact: true });
    assert.equal(await page.locator('.window-tools').getByRole('button', { name: '远端获取：手动', exact: true }).count(), 1);
    assert.match(await remoteMenu.innerText(), /远端获取.*手动/s);
    await remoteMenu.evaluate(e => e.click());
    await page.getByRole('menuitem', { name: /^自动获取/ }).evaluate(e => e.click());
    const automatic = page.getByRole('button', { name: '远端获取：自动', exact: true });
    assert.match(await automatic.innerText(), /自动.*15 分钟/s);
    await automatic.evaluate(e => e.click());
    await page.getByRole('menuitem', { name: '手动获取', exact: true }).evaluate(e => e.click());
    await remoteMenu.evaluate(e => e.click());
    await page.getByRole('menuitem', { name: '立即获取全部远端…', exact: true }).evaluate(e => e.click());
    await page.getByText('获取全部仓库的远端更新？', { exact: true }).waitFor();
    await page.getByRole('button', { name: /取\s*消/ }).evaluate(e => e.click());
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    await page.getByRole('menu').waitFor({ state: 'hidden' });

    await page.evaluate(() => { if (document.documentElement.dataset.theme === 'dark') document.querySelector('button[aria-label="浅色模式"]').click(); });
    const repoFor = n => page.locator('.repo-row').filter({ has: page.locator('button[aria-label="展开 ' + n + ' 个工作树"],button[aria-label="收起 ' + n + ' 个工作树"]') }).first();
    const treeSizes = await page.locator('.repo-toggle').evaluateAll(nodes => [...new Set(nodes.map(n => Number(n.getAttribute('aria-label').match(/\d+/)[0])))].sort((a,b) => a-b));
    assert.ok(treeSizes.length > 0, 'real configuration must contain at least one multi-worktree repository');
    const maxTreeCount = treeSizes.at(-1);
    const detail = repoFor(maxTreeCount);
    const crossGroup = await page.locator('.repo-row').evaluateAll(rows => rows.map(r => [r.querySelector('.signal'),r.querySelector('.row-name'),r.children[1]].map(n=>n.getBoundingClientRect().x)));
    for (let i=0;i<3;i++) assert.ok(Math.max(...crossGroup.map(a => a[i])) - Math.min(...crossGroup.map(a => a[i])) <= .5, JSON.stringify(crossGroup));
    assert.equal(await page.getByRole('group', { name:'视觉版本' }).count(), 0);
    // Measure the drawn path rather than the button's larger hit area.
    const disclosureOffset = row => {
      const center = selector => {
        const box = row.querySelector(selector).getBoundingClientRect();
        return box.top + box.height / 2;
      };
      return Math.abs(center('.repo-toggle svg path') - center('.signal'));
    };
    const arrowInset = row => {
      const path = row.querySelector('.repo-toggle svg path').getBoundingClientRect();
      return path.top + path.height / 2 - row.getBoundingClientRect().top;
    };
    const collapsedCenter = await detail.evaluate(arrowInset);
    assert.ok(await detail.evaluate(disclosureOffset) < 0.1, 'collapsed arrow aligns with status');
    await detail.locator('.repo-toggle').evaluate(e => e.click());
    await page.locator('.worktree-row').first().waitFor();
    assert.ok(await detail.evaluate(disclosureOffset) < 0.1, 'expanded arrow aligns with status');
    assert.equal(await detail.evaluate(arrowInset), collapsedCenter, 'the disclosure stays anchored as the row opens');
    // Intercept the action before IPC so the test never replaces the user's clipboard.
    const branchShortcut = button => {
      const row = button.closest('tr');
      const selection = window.getSelection();
      const press = () => row.dispatchEvent(new KeyboardEvent('keydown',
        { key:'c', metaKey:true, bubbles:true, cancelable:true }));
      let copies = 0;
      const intercept = e => { e.stopPropagation(); copies++; };
      button.addEventListener('click', intercept);
      try {
        row.focus({ preventScroll:true });
        selection.removeAllRanges();
        const rowDefault = press();
        selection.selectAllChildren(row.querySelector('.branch-text'));
        const selectionDefault = press();
        return { rowDefault, selectionDefault, copies };
      } finally {
        selection.removeAllRanges();
        button.removeEventListener('click', intercept);
        row.blur();
      }
    };
    assert.deepEqual(await page.locator('.branch-copy').first().evaluate(branchShortcut),
      { rowDefault:false, selectionDefault:true, copies:1 });
    const fold = page.getByRole('button', { name: /^展开 [1-9]\d* 个干净工作树$/ });
    const quiet = await fold.count() ? Number((await fold.innerText()).match(/\d+/)[0]) : 0;
    assert.equal(await page.locator('.worktree-row:not(.clean-fold-row)').count(), maxTreeCount - quiet);
    if (quiet) await fold.click();
    assert.equal(await page.locator('.worktree-row:not(.clean-fold-row)').count(), maxTreeCount);
    const alignment = () => page.locator('.worktree-row').evaluateAll(rows => rows.map(row => {
      const cell = row.cells[0];
      const guide = getComputedStyle(cell, '::before');
      const glyph = cell.querySelector('.home, .signal, .clean-fold-toggle .anticon').getBoundingClientRect();
      const label = cell.querySelector('.row-name, .clean-fold-text')?.getBoundingClientRect();
      return {
        offRail: Math.abs(glyph.left + glyph.width / 2 - cell.getBoundingClientRect().left
          - parseFloat(guide.left) - parseFloat(guide.width) / 2),
        labelX: label?.left ?? null,
      };
    }));
    const expandedAlignment = await alignment();
    assert.ok(expandedAlignment.every(row => row.offRail < 0.25), JSON.stringify(expandedAlignment));
    assert.ok(expandedAlignment.every(row => row.labelX === expandedAlignment[0].labelX));
    await page.screenshot({ path: path.join(output, 'aligned-expanded.png') });
    assert.equal(await page.locator('.worktree-row .branch').first().evaluate(e => getComputedStyle(e).backgroundColor), 'rgba(0, 0, 0, 0)');
    assert.equal(await detail.locator('.branch').evaluate(e => getComputedStyle(e).backgroundColor), 'rgba(0, 0, 0, 0)');
    assert.ok(await detail.locator('.branch').getAttribute('title'), 'full branch remains available');
    assert.equal(await page.locator('.worktree-row').getByRole('button', { name: '在 SourceTree 打开' }).count(), maxTreeCount);
    assert.ok(await page.getByRole('heading', { name: /^未分组/ }).count());
    assert.ok(await page.locator('.group.loose .repo-row').count());
    if (quiet) await page.getByRole('button', { name: /^收起 [1-9]\d* 个干净工作树$/ }).click();
    assert.equal(await page.locator('.worktree-row:not(.clean-fold-row)').count(), maxTreeCount - quiet);
    assert.ok((await alignment()).every(row => row.offRail < 0.25 && row.labelX === expandedAlignment[0].labelX));
    const columns = await page.locator('.worktree-row').first().evaluate(row => {
      const parent = row.previousElementSibling;
      const offsetDifferences = [0, 1, 3, 4].map(index => Math.abs(row.children[index].getBoundingClientRect().left - parent.children[index].getBoundingClientRect().left));
      const pathIsContained = row.children[2].getBoundingClientRect().right <= row.children[3].getBoundingClientRect().left + .5;
      const commitIsHidden = getComputedStyle(parent.children[2]).display === 'none';
      const siblings = [];
      for (let next = row; next?.classList.contains('worktree-row'); next = next.nextElementSibling) siblings.push(next);
      return { maxOffset:Math.max(...offsetDifferences), pathIsContained, commitIsHidden, bottomPadding:parseFloat(getComputedStyle(siblings.at(-1).lastElementChild).paddingBottom) };
    });
    assert.ok(columns.maxOffset <= .5, JSON.stringify(columns));
    assert.equal(columns.pathIsContained, true);
    assert.equal(columns.commitIsHidden, true);
    assert.ok(columns.bottomPadding >= 8, JSON.stringify(columns));
    assert.equal(await page.locator('.lab-filters button').count(), 6);
    assert.equal(await page.locator('.footer').evaluate(node => getComputedStyle(node).backdropFilter), 'blur(18px) saturate(1.6)');
    await page.screenshot({ path: path.join(output, 'light.png') });
    await page.getByRole('button', { name: '深色模式', exact: true }).evaluate(e => e.click());
    await page.locator('html[data-theme="dark"]').waitFor();
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.worktree-row')).backgroundColor === 'rgb(22, 29, 38)');
    await page.screenshot({ path: path.join(output, 'dark.png') });
    await detail.locator('.repo-toggle').evaluate(e => e.click());
    assert.equal(await page.locator('.worktree-row').count(), 0);
    if (process.env.GITBOARD_QA_SOURCETREE) {
      const target = page.locator('.repo-row').filter({ has: page.locator('.row-name', { hasText: /^fastlane$/ }) }).first();
      await target.getByRole('button', { name: '在 SourceTree 打开' }).evaluate(e => e.click());
      await page.getByRole('status').filter({ hasText: '已交给 SourceTree 打开' }).waitFor({ timeout: 8000 });
    }
    if (process.env.GITBOARD_QA_REX) {
      const footer = page.getByRole('button', { name: '默认终端：Rex' });
      await footer.waitFor({ timeout: 6000 });
      await footer.evaluate(e => e.click());
      await page.getByRole('menuitem', { name: 'Rex', exact: true }).evaluate(e => e.click());
      const row = page.locator('.repo-row').filter({ has: page.locator('.row-name', { hasText: /^fastlane$/ }) }).first();
      await row.getByRole('button', { name: '在 Rex 打开', exact: true }).evaluate(e => e.click());
      await page.getByRole('status').filter({ hasText: '已交给 Rex 打开' }).waitFor({ timeout: 8000 });
    }
    const timing = {};
    for (const count of new Set([treeSizes[0], maxTreeCount])) {
      const row = repoFor(count);
      const selector = row.locator('.repo-toggle');
      await selector.scrollIntoViewIfNeeded();
      await page.evaluate(() => { window.__gitBoardDisclosure = []; });
      for (let i = 0; i < 20; i++) {
        for (const open of [true,false]) {
          await selector.evaluate(e => e.click());
          const expected = open ? await selector.evaluate(e => Number(e.closest('tr').dataset.defaultTreeRows)) : 0;
          await page.waitForFunction(n => document.querySelectorAll('.worktree-row').length === n, expected);
          await page.waitForFunction(n => window.__gitBoardDisclosure?.length >= n, i * 2 + (open ? 1 : 2));
        }
      }
      const results = await page.evaluate(() => window.__gitBoardDisclosure);
      timing[count] = Object.fromEntries([true,false].map(open => {
        const samples = results.filter(x => x.open === open);
        const med = key => { const s = samples.map(x => x[key]).sort((a,b) => a-b); return Math.round((s[9] + s[10]) * 5) / 10; };
        assert.equal(samples.length, 20);
        return [open ? 'open' : 'close', { count: samples.length, domMedianMs: med('commit'), nextFrameMedianMs: med('nextFrame') }];
      }));
    }
    const query = page.getByRole('textbox', { name: '搜索仓库、分组、路径或分支' });
    await query.fill('___no_such_repository___');
    await page.getByText('没有符合当前条件的仓库').waitFor();
    await page.getByRole('button', { name: '清除筛选', exact: true }).evaluate(e => e.click());
    await page.locator('.repo-row').first().waitFor();
    assert.equal(await page.locator('.repo-row').count(), repoCount);
    await page.getByRole('button', { name: /^本地改动 / }).evaluate(e => e.click());
    await page.waitForFunction(total => document.querySelectorAll('.repo-row').length < total && document.querySelectorAll('.repo-row').length > 0, repoCount);
    const modified = await page.locator('.repo-row').count();
    await page.locator('.repo-row').first().getByRole('button', { name: '查看详情' }).evaluate(e => e.click());
    await page.getByText('当前分支', { exact: true }).waitFor();
    await page.getByRole('button', { name: /用 Git 客户端打开/ }).evaluate(e => e.click());
    await page.getByRole('menuitem', { name: /^Fork/ }).waitFor();
    await page.getByRole('menuitem', { name: /^Tower/ }).waitFor();
    await page.getByRole('menuitem', { name: /^GitHub Desktop/ }).waitFor();
    await page.keyboard.press('Escape');
    const close = page.getByRole('button', { name: 'Close', exact: true });
    if (await close.count()) await close.first().evaluate(e => e.click());
    else await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(790, 674));
    await page.waitForFunction(() => innerWidth < 820);
    const toolbar = await page.locator('.window-bar').evaluate(bar => {
      const button = bar.querySelector('.remote-mode').getBoundingClientRect();
      const search = bar.querySelector('.search').getBoundingClientRect();
      return { visible: button.right < bar.getBoundingClientRect().right, separated: button.left > search.right };
    });
    assert.deepEqual(toolbar, { visible: true, separated: true });
    const overflow = await page.locator('.scroll-board').evaluate(e => e.scrollWidth - e.clientWidth);
    assert.ok(overflow <= 2, 'narrow window must not scroll horizontally');
    await page.screenshot({ path: path.join(output, 'narrow.png') });
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ repoCount, modified, treeSizes, quietInLargest: quiet, timing, screenshotDirectory: output }));
  } finally { await app.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
