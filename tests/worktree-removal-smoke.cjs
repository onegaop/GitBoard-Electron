'use strict';
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright');

(async () => {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'gitboard-remove-fixture.')));
  let app;
  try {
    const [repo, origin, posted, missing, unpublished, otherMissing] =
      ['repo', 'remote.git', 'posted', 'missing', 'unpublished', 'other-missing'].map(name => path.join(base, name));
    await fs.mkdir(repo);
    await fs.mkdir(origin);
    const git = (cwd, ...args) => execFileSync('/usr/bin/git', [
      '-c', 'core.hooksPath=/dev/null', '-C', cwd, ...args,
    ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    git(origin, 'init', '--bare');
    git(repo, 'init', '-b', 'main');
    git(repo, '-c', 'user.name=GitBoard test', '-c', 'user.email=gitboard@example.invalid', 'commit', '--allow-empty', '-m', 'seed');
    git(repo, 'remote', 'add', 'fixture', origin);
    git(repo, 'worktree', 'add', '-b', 'posted', posted);
    git(posted, 'push', '-u', 'fixture', 'posted');
    git(repo, 'worktree', 'add', '-b', 'unpublished', unpublished);
    git(unpublished, 'branch', '--set-upstream-to=fixture/posted');
    git(unpublished, '-c', 'user.name=GitBoard test', '-c', 'user.email=gitboard@example.invalid', 'commit', '--allow-empty', '-m', 'not pushed');
    git(repo, 'worktree', 'add', '--detach', missing);
    git(repo, 'worktree', 'add', '--detach', otherMissing);
    await fs.rm(missing, { recursive: true });
    await fs.rm(otherMissing, { recursive: true });
    await fs.writeFile(path.join(repo, 'local-draft'), 'not committed');
    const home = path.join(base, 'home');
    const config = path.join(home, 'Library', 'Application Support', 'GitBoard');
    await fs.mkdir(config, { recursive: true });
    await fs.writeFile(path.join(config, 'board.json'), JSON.stringify({
      groups: [], ungroupedRepos: [{ id: 'fixture-repo', name: 'fixture', path: repo }],
    }));
    const packaged = process.env.GITBOARD_ELECTRON_APP;
    app = await _electron.launch({
      ...(packaged ? { executablePath: path.join(packaged, 'Contents/MacOS/GitBoard Electron') } : {}),
      args: [...(packaged ? [] : ['.']), '--user-data-dir=' + path.join(base, 'profile')],
      env: { ...process.env, HOME: home, GIT_CONFIG_NOSYSTEM: '1' },
    });
    const page = await app.firstWindow({ timeout: 20000 });
    page.setDefaultTimeout(20000);
    await page.getByRole('button', { name: '展开 5 个工作树', exact: true }).click();
    assert.equal(await page.getByRole('heading', { name: /未分组 1/ }).count(), 1);
    assert.equal(await page.locator('.worktree-row').getByText('主工作树', { exact: true }).count(), 1);
    const realRow = page.locator('.repo-row');
    const more = realRow.getByRole('button', { name: /查看另外 .* 项状态/ });
    const overflow = await more.count() > 0;
    if (overflow) {
      await more.click();
      const popover = page.getByRole('region', { name: /fixture 的全部状态/ });
      const hiddenChange = popover.getByText('未提交 1', { exact: true });
      await hiddenChange.waitFor();
      assert.equal(await hiddenChange.getAttribute('title'), '未跟踪 1');
      await more.press('Escape');
      await popover.waitFor({state:'hidden'});
    } else {
      const current = realRow.locator('.uncommitted-line .badge.uncommitted');
      await current.waitFor();
      assert.equal(await current.getAttribute('title'), '未跟踪 1');
      const separated = await current.evaluate(chip => {
        const others = [...chip.closest('.badges').querySelectorAll('.badge:not(.uncommitted)')];
        return others.length > 0 && others.every(other => other.getBoundingClientRect().top >= chip.getBoundingClientRect().bottom);
      });
      assert.equal(separated, true, 'incoming/sync badges should be on a separate line when not condensed');
    }
    if (process.env.GITBOARD_QA_DIR) await page.screenshot({ path: path.join(process.env.GITBOARD_QA_DIR, 'status.png') });
    const badgeGeometry = await page.evaluate(() => {
      const repo = document.querySelector('.repo-row td:nth-child(4) .lab-status-more') ??
        document.querySelector('.repo-row td:nth-child(4) .badge.uncommitted');
      const tree = document.querySelector('.worktree-row td:nth-child(4) .badge.uncommitted');
      const trace = tree?.closest('tr').querySelector('.path');
      const right = el => el.getBoundingClientRect().right;
      return tree && trace ? [right(repo), right(tree), right(trace), tree.closest('td').getBoundingClientRect().left] : [];
    });
    assert.equal(badgeGeometry.length, 4);
    assert.ok(Math.abs(badgeGeometry[0] - badgeGeometry[1]) <= 1, JSON.stringify(badgeGeometry));
    assert.ok(badgeGeometry[2] <= badgeGeometry[3], JSON.stringify(badgeGeometry));
    const treeChange = () => page.locator('.worktree-row .badge.uncommitted').first().evaluate(e => getComputedStyle(e).backgroundColor);
    const before = await treeChange();
    await page.getByRole('button', { name: /^(浅色|深色)模式$/ }).click();
    await page.waitForFunction(previous => getComputedStyle(document.querySelector('.worktree-row .badge.uncommitted')).backgroundColor !== previous, before);
    assert.notEqual(await treeChange(), before);
    const unpublishedRow = page.locator('.worktree-row').filter({ has: page.locator('.row-name[title="unpublished"]') });
    await unpublishedRow.getByText('未推送', { exact: true }).waitFor();
    const unpublishedHead = git(unpublished, 'rev-parse', 'HEAD');
    const stale = page.getByRole('button', { name: '删除工作树：missing', exact: true });
    const dialog = page.getByRole('dialog');
    await stale.click();
    await dialog.getByRole('button', { name: /取\s*消/ }).click();
    await dialog.waitFor({ state: 'hidden' });
    await page.locator('.ant-modal-wrap:visible').waitFor({ state: 'hidden' });
    assert.ok(git(repo, 'worktree', 'list', '--porcelain').includes('worktree ' + missing));
    await stale.click();
    await dialog.getByRole('button', { name: '删除工作树', exact: true }).click();
    await stale.waitFor({ state: 'detached' });
    await dialog.waitFor({ state: 'hidden' });
    await page.locator('.ant-modal-wrap:visible').waitFor({ state: 'hidden' });
    const afterStale = git(repo, 'worktree', 'list', '--porcelain');
    assert.ok(!afterStale.includes('worktree ' + missing));
    assert.ok(afterStale.includes('worktree ' + otherMissing));

    await page.getByRole('button', { name: '展开 1 个干净工作树', exact: true }).click();
    const postedAction = page.getByRole('button', { name: '删除工作树：posted', exact: true });
    await postedAction.waitFor();
    const exclude = git(posted, 'rev-parse', '--path-format=absolute', '--git-path', 'info/exclude');
    await fs.appendFile(exclude, '\ncache-fixture/\n/dist/\n/node_modules\n/late-local-cache\n');
    await fs.mkdir(path.join(posted, 'dist'));
    await fs.writeFile(path.join(posted, 'dist', 'generated'), 'rebuildable');
    const sharedModules = path.join(base, 'shared-modules');
    await fs.mkdir(sharedModules);
    await fs.writeFile(path.join(sharedModules, 'must-survive'), 'shared dependency data');
    const moduleLink = path.join(posted, 'node_modules');
    await fs.symlink(sharedModules, moduleLink);
    await fs.mkdir(path.join(posted, 'cache-fixture'));
    await fs.writeFile(path.join(posted, 'cache-fixture', 'local-only'), 'keep this too');
    await postedAction.click();
    const allowDelete = dialog.getByRole('button', { name: '删除工作树', exact: true });
    const manifest = dialog.getByRole('list', { name: '随工作树删除的路径' });
    await manifest.getByText('node_modules', { exact: true }).waitFor();
    assert.deepEqual(await manifest.locator('code').allTextContents(), ['cache-fixture/', 'dist/', 'node_modules']);
    if (process.env.GITBOARD_QA_DIR) await dialog.screenshot({ path: path.join(process.env.GITBOARD_QA_DIR, 'confirm.png') });
    const late = path.join(posted, 'late-local-cache');
    await fs.writeFile(late, 'not on the original list');
    await allowDelete.click();
    await dialog.getByText(/内容有变化，未删除/).waitFor();
    await manifest.getByText('late-local-cache', { exact: true }).waitFor();
    assert.equal(await fs.readFile(late, 'utf8'), 'not on the original list');

    const dirty = path.join(posted, 'added-after-scan');
    await fs.writeFile(dirty, 'keep me');
    await allowDelete.click();
    await dialog.getByText(/未删除：.*未跟踪/).waitFor();
    await dialog.getByRole('list', { name: '阻止删除的路径' }).getByText('added-after-scan', { exact: true }).waitFor();
    assert.equal(await fs.readFile(dirty, 'utf8'), 'keep me');
    assert.equal(await fs.readFile(path.join(posted, 'cache-fixture', 'local-only'), 'utf8'), 'keep this too');
    await fs.unlink(dirty);
    await dialog.getByRole('button', { name: '重新检查', exact: true }).click();
    await manifest.getByText('late-local-cache', { exact: true }).waitFor();
    await allowDelete.click();
    await dialog.waitFor({ state: 'hidden' });
    await page.locator('.ant-modal-wrap:visible').waitFor({ state: 'hidden' });
    await assert.rejects(fs.stat(posted), { code: 'ENOENT' });
    assert.equal(await fs.readFile(path.join(sharedModules, 'must-survive'), 'utf8'), 'shared dependency data');
    assert.ok(git(repo, 'rev-parse', 'refs/heads/posted'));
    assert.equal(git(repo, 'rev-parse', 'refs/heads/unpublished'), unpublishedHead);
    git(repo, 'remote', 'set-url', 'fixture', path.join(base, 'offline-remote.git'));
    await unpublishedRow.getByRole('button', { name: '删除工作树：unpublished', exact: true }).click();
    await dialog.getByRole('button', { name: '删除工作树', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await page.locator('.ant-modal-wrap:visible').waitFor({ state: 'hidden' });
    await assert.rejects(fs.stat(unpublished), { code: 'ENOENT' });
    assert.equal(git(repo, 'rev-parse', 'refs/heads/unpublished'), unpublishedHead);

    assert.ok((await fs.stat(repo)).isDirectory());
    console.log('temporary repository: clean fold, ungrouped flat rows, cancel, scoped stale cleanup, dirty recheck, real deletion and branch preservation passed');
  } finally {
    if (app) await app.close();
    await fs.rm(base, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
