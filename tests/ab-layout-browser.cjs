const assert = require('node:assert/strict');
const {chromium} = require('playwright');
(async () => {
  const browser = await chromium.launch({channel:'chrome'});
  try {
    const page = await browser.newPage({viewport:{width:1340,height:860}});
    const errors = [];
    const unexpected = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', r => { if (!r.url().startsWith('http://127.0.0.1:4184/') || /__gitboard_preview|fetch-remote|remove-worktree/.test(r.url())) unexpected.push(r.url()); });
    await page.goto('http://127.0.0.1:4184/?variant=i');
    const target = id => page.locator('[data-preview-target="' + id + '"]');
    const grip = id => target(id).locator('.preview-grip');
    const scope = (group,id) => page.getByRole('region', {name:group,exact:true}).locator('[data-preview-target="' + id + '"]');
    const order = async () => page.locator('.scroll-board > .group').evaluateAll(nodes => nodes.flatMap(n => n.classList.contains('loose') ?
      [...n.querySelectorAll('[data-preview-target]')].map(r=>r.dataset.previewTarget) : [n.querySelector('[data-preview-target]').dataset.previewTarget]));
    const drag = async (from,to,y) => {
      await target(to).scrollIntoViewIfNeeded();
      await grip(from).scrollIntoViewIfNeeded();
      await grip(from).dragTo(target(to),{targetPosition:{x:150,y}});
      await page.waitForTimeout(150);
    };
    // Group must fit between standalone repos instead of absorbing them.
    await drag('g:support','r:notebook',2);
    assert.deepEqual((await order()).slice(0,4),['g:product','r:fixtures','g:support','r:notebook']);
    await drag('g:support','r:notebook',45);
    assert.deepEqual((await order()).slice(0,4),['g:product','r:fixtures','r:notebook','g:support']);
    // Select non-adjacent repos with macOS Command and keep their visual order.
    await target('r:fixtures').locator('.row-name').click({modifiers:['Meta']});
    await target('r:dashboard-lab').locator('.row-name').click({modifiers:['Meta']});
    assert.equal(await page.locator('[data-preview-selected]').count(),2);
    await drag('r:dashboard-lab','r:notebook',2);
    assert.deepEqual((await order()).slice(0,5),['g:product','r:fixtures','r:dashboard-lab','r:notebook','g:support']);
    await target('r:orbit-console').locator('.repo-toggle').click();
    await page.getByRole('button',{name:'展开 3 个干净工作树',exact:true}).click();
    await page.getByRole('button',{name:'新建分组',exact:true}).click();
    await page.getByRole('textbox',{name:'分组名称',exact:true}).fill('预览分组');
    await page.getByRole('button',{name:/^新\s*建$/}).click();
    const region = page.getByRole('region',{name:'预览分组',exact:true});
    await region.waitFor();
    assert.match(await region.innerText(),/把仓库拖到分组标题/);
    const id = (await region.locator('.preview-group-heading').getAttribute('data-preview-target')).slice(2);
    // Make a neighboring sample visible while exercising the real HTML drag events.
    await drag('r:trace-viewer','g:'+id,14);
    await scope('预览分组','r:trace-viewer').waitFor();
    assert.equal(await page.getByRole('button',{name:'收起 3 个干净工作树',exact:true}).count(),1);
    await page.reload();
    await scope('预览分组','r:trace-viewer').waitFor();
    assert.ok((await order()).includes('g:'+id));
    await page.getByRole('button',{name:'新建分组',exact:true}).click();
    await page.getByRole('textbox',{name:'分组名称'}).fill('预览分组');
    await page.getByRole('button',{name:/^新\s*建$/}).click();
    await page.getByText('请输入不重复的分组名称（1–40 字）',{exact:true}).waitFor();
    await page.getByRole('button',{name:/^取\s*消$/}).click();
    await page.setViewportSize({width:790,height:700});
    assert.equal(await page.locator('.window-bar').evaluate(el=>el.scrollWidth-el.clientWidth),0);
    assert.deepEqual(errors,[]);
    assert.deepEqual(unexpected,[]);
    console.log('PASS native dragging, Command multi-select, new group + drop-in, expansion kept, reload persistence, duplicate validation, narrow toolbar and no Git/network writes');
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode=1; });
