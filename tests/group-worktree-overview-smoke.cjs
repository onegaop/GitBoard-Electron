'use strict';
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright');

(async () => {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'gitboard-group-overview.')));
  let app;
  try {
    const [repo, hidden, detached, noUpstream] = ['visible-repo', 'filtered-out', 'detached-local', 'no-upstream'].map(name => path.join(base, name));
    const git = (cwd, ...args) => execFileSync('/usr/bin/git', [
      '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=GitBoard test',
      '-c', 'user.email=gitboard@example.invalid', '-C', cwd, ...args,
    ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    for (const folder of [repo, hidden]) {
      await fs.mkdir(folder);
      git(folder, 'init', '-b', 'main');
      git(folder, 'commit', '--allow-empty', '-m', 'seed');
    }
    git(repo, 'worktree', 'add', '--detach', detached);
    git(detached, 'commit', '--allow-empty', '-m', 'only in this detached worktree');
    const detachedHead = git(detached, 'rev-parse', 'HEAD');
    git(repo, 'worktree', 'add', '-b', 'local-only', noUpstream);
    git(noUpstream, 'commit', '--allow-empty', '-m', 'local branch without upstream');
    const branchHead = git(noUpstream, 'rev-parse', 'HEAD');
    const home = path.join(base, 'home');
    const config = path.join(home, 'Library', 'Application Support', 'GitBoard');
    await fs.mkdir(config, { recursive: true });
    await fs.writeFile(path.join(config, 'board.json'), JSON.stringify({
      groups: [{ id: 'fixture-group', name: '工作树验收', expanded: true, repos: [
        { id: 'fixture-visible', name: 'visible-repo', path: repo },
        { id: 'fixture-hidden', name: 'filtered-out', path: hidden },
      ] }],
    }));
    const packaged = process.env.GITBOARD_ELECTRON_APP;
    app = await _electron.launch({
      ...(packaged ? { executablePath: path.join(packaged, 'Contents/MacOS/GitBoard Electron') } : {}),
      args: [...(packaged ? [] : ['.']), '--user-data-dir=' + path.join(base, 'profile')],
      env: { ...process.env, HOME: home, GIT_CONFIG_NOSYSTEM: '1' },
    });
    const page = await app.firstWindow({ timeout: 20000 });
    page.setDefaultTimeout(15000);
    // Inspect the actual renderer -> preload -> main click path without
    // overwriting the user's real clipboard.
    await app.evaluate(({ clipboard }) => {
      clipboard.writeText = value => { globalThis.__testCopiedWorktrees = value; };
    });
    const search = page.getByRole('textbox', { name: '搜索仓库、分组、路径或分支' });
    const groupedRows = page.getByRole('region', {name:'工作树验收', exact:true}).locator('.repo-row');
    const row = name => groupedRows.filter({has:page.locator('.row-name[title="' + name + '"]')});
    const grip = name => row(name).locator('.preview-grip');
    const rowNames = () => groupedRows.locator('.row-name').allTextContents();
    await grip('visible-repo').waitFor();
    assert.equal(await grip('visible-repo').getAttribute('draggable'), 'true');
    await search.fill('visible-repo');
    await row('filtered-out').waitFor({state:'hidden'});
    assert.equal(await grip('visible-repo').getAttribute('draggable'), 'false', 'filter disables sorting');
    await search.fill('');
    await row('filtered-out').waitFor();
    assert.equal(await grip('visible-repo').getAttribute('draggable'), 'true', 'clearing filter must restore the still-mounted repository grip');
    await grip('visible-repo').dragTo(row('filtered-out'), {targetPosition:{x:140,y:44}});
    await page.waitForFunction(() => document.querySelector('.repo-row .row-name')?.textContent === 'filtered-out');
    assert.deepEqual(await rowNames(), ['filtered-out', 'visible-repo']);
    await grip('visible-repo').dragTo(row('filtered-out'), {targetPosition:{x:140,y:8}});
    await page.waitForFunction(() => document.querySelector('.repo-row .row-name')?.textContent === 'visible-repo');
    assert.deepEqual(await rowNames(), ['visible-repo', 'filtered-out']);
    await search.fill('visible-repo');
    await page.getByText('filtered-out', { exact: true }).waitFor({ state: 'hidden' });
    assert.equal(await page.locator('.worktree-row').count(), 0);
    await page.getByRole('button', { name: '复制工作树概况', exact: true }).click();
    await page.getByRole('status').getByText(/已复制/).waitFor();
    const copied = await app.evaluate(() => globalThis.__testCopiedWorktrees);
    const snapshot = JSON.parse(copied.slice(copied.indexOf('\n\n') + 2));
    assert.deepEqual(snapshot.仓库.map(row => row.路径), [repo, hidden]);
    const trees = snapshot.仓库[0].工作树;
    assert.ok(trees.some(row => row.路径 === detached && row.分支 === '游离 HEAD' && row.HEAD === detachedHead));
    assert.ok(trees.some(row => row.路径 === noUpstream && row.上游 === '无上游' && row.HEAD === branchHead));
    await page.getByRole('button', { name: '复制仓库概况：visible-repo', exact: true }).click();
    await page.getByRole('status').getByText('已复制「visible-repo」工作树概况', { exact: true }).waitFor();
    const singleCopy = await app.evaluate(() => globalThis.__testCopiedWorktrees);
    const single = JSON.parse(singleCopy.slice(singleCopy.indexOf('\n\n') + 2));
    assert.deepEqual(single.仓库.map(row => row.路径), [repo]);
    assert.deepEqual(single.仓库[0].工作树, trees, 'copy includes all trees without expanding');
    // Check the actual desktop (not the web preview) gets the title inset.
    const measure = () => page.locator('.window-title').evaluate(el => el.getBoundingClientRect().left);
    assert.ok(await measure() >= 90);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(740, 600));
    await page.waitForFunction(() => innerWidth < 760);
    assert.ok(await measure() >= 90);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1340, 860));
    await search.fill('');
    await page.getByRole('button', { name: '展开 3 个工作树', exact: true }).click();
    const dialog = page.getByRole('dialog');
    const detachedAction = page.getByRole('button', { name: '删除工作树：detached-local', exact: true });
    const allowDelete = dialog.getByRole('button', { name: '删除工作树', exact: true });
    await detachedAction.click();
    await dialog.getByText(/删除前会把游离 HEAD 的提交保留/).waitFor();
    assert.equal(git(repo, 'for-each-ref', 'refs/gitboard/recovery'), '', 'inspection is read-only');
    const lateDirty = path.join(detached, 'late-draft');
    await fs.writeFile(lateDirty, 'keep me');
    await fs.writeFile(path.join(hidden, 'unrelated-local-file'), 'do not scan a different repository');
    await allowDelete.click();
    await dialog.getByText(/未删除：.*未跟踪/).waitFor();
    assert.equal(await fs.readFile(lateDirty, 'utf8'), 'keep me');
    const dirtyRow = page.getByText('detached-local', { exact: true }).locator('xpath=ancestor::tr');
    await dirtyRow.getByText(/未提交 1/).waitFor();
    assert.equal(git(repo, 'for-each-ref', 'refs/gitboard/recovery'), '', 'dirty refusal must not create backup refs');
    await fs.unlink(lateDirty);
    await dialog.getByRole('button', { name: '重新检查', exact: true }).click();
    await allowDelete.click();
    await dialog.waitFor({ state: 'hidden' });
    await page.locator('.ant-modal-wrap:visible').waitFor({ state: 'hidden' });
    await assert.rejects(fs.stat(detached), { code: 'ENOENT' });
    assert.ok(git(repo, 'for-each-ref', '--format=%(objectname)', 'refs/gitboard/recovery').split('\n').includes(detachedHead));
    assert.equal(git(repo, 'branch', '--contains', detachedHead), '');
    await page.getByRole('button', { name: '删除工作树：no-upstream', exact: true }).click();
    await allowDelete.click();
    await dialog.waitFor({ state: 'hidden' });
    await assert.rejects(fs.stat(noUpstream), { code: 'ENOENT' });
    assert.equal(git(repo, 'rev-parse', 'refs/heads/local-only'), branchHead);
    await page.getByRole('button', { name: '展开 2 个工作树', exact: true }).waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: '复制仓库概况：filtered-out', exact: true }).click();
    await page.getByRole('status').getByText('已复制「filtered-out」工作树概况', { exact: true }).waitFor();
    const unrelatedCopy = await app.evaluate(() => globalThis.__testCopiedWorktrees);
    const unrelated = JSON.parse(unrelatedCopy.slice(unrelatedCopy.indexOf('\n\n') + 2));
    assert.equal(unrelated.仓库[0].工作树[0].未跟踪, 0, 'unrelated repository stays at previous snapshot');
    console.log('PASS single copy and targeted deletion refresh; group copy includes filtered repositories and collapsed worktrees, native title inset at 1340/740, detached deletion retains commit, late dirty protection, and no-upstream deletion preserves branch.');
  } finally {
    if (app) await app.close();
    await fs.rm(base, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
