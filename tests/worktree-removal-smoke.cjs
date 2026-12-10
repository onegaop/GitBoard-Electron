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
    assert.equal(await page.locator('.group-heading').count(), 0);
    assert.equal(await page.locator('.worktree-row').getByText('主工作树', { exact: true }).count(), 1);
    const unpublishedRow = page.locator('.worktree-row').filter({ has: page.locator('.row-name[title="unpublished"]') });
    await unpublishedRow.getByText('未推送', { exact: true }).waitFor();
    assert.equal(await unpublishedRow.getByRole('button', { name: /^删除工作树/ }).count(), 0);

    const stale = page.getByRole('button', { name: '删除工作树：missing', exact: true });
    await stale.click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: /取\s*消/ }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert.ok(git(repo, 'worktree', 'list', '--porcelain').includes('worktree ' + missing));
    await stale.click();
    await dialog.getByRole('button', { name: '删除工作树', exact: true }).click();
    await stale.waitFor({ state: 'detached' });
    await dialog.waitFor({ state: 'hidden' });
    const afterStale = git(repo, 'worktree', 'list', '--porcelain');
    assert.ok(!afterStale.includes('worktree ' + missing));
    assert.ok(afterStale.includes('worktree ' + otherMissing));

    await page.getByRole('button', { name: '展开 1 个干净工作树', exact: true }).click();
    const postedAction = page.getByRole('button', { name: '删除工作树：posted', exact: true });
    await postedAction.waitFor();
    await fs.writeFile(path.join(posted, 'added-after-scan'), 'keep me');
    await postedAction.click();
    await dialog.getByRole('button', { name: '删除工作树', exact: true }).click();
    await dialog.getByText(/未跟踪/).waitFor();
    assert.equal(await fs.readFile(path.join(posted, 'added-after-scan'), 'utf8'), 'keep me');
    await fs.unlink(path.join(posted, 'added-after-scan'));
    await dialog.getByRole('button', { name: '删除工作树', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await assert.rejects(fs.stat(posted), { code: 'ENOENT' });
    assert.ok(git(repo, 'rev-parse', 'refs/heads/posted'));
    assert.ok(git(repo, 'worktree', 'list', '--porcelain').includes('worktree ' + unpublished));
    assert.ok((await fs.stat(repo)).isDirectory());
    console.log('temporary repository: clean fold, ungrouped flat rows, cancel, scoped stale cleanup, dirty recheck, real deletion and branch preservation passed');
  } finally {
    if (app) await app.close();
    await fs.rm(base, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
