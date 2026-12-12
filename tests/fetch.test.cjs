const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdtemp, mkdir, rm } = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { fetchRegistered } = require('../electron/git.cjs');

test('explicit Fetch updates a local test remote without moving the checked-out branch', async () => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'gitboard-fetch-fixture.'));
  try {
    const repo = path.join(base, 'repo'), origin = path.join(base, 'remote.git');
    await Promise.all([mkdir(repo), mkdir(origin)]);
    const git = (cwd, ...args) => execFileSync('/usr/bin/git', ['-C', cwd, ...args], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
    git(origin, 'init', '--bare');
    git(repo, 'init', '-b', 'main');
    git(repo, '-c', 'user.name=GitBoard test', '-c', 'user.email=gitboard@example.invalid', 'commit', '--allow-empty', '-m', 'fixture seed');
    const seed = git(repo, 'rev-parse', 'HEAD');
    git(repo, 'push', origin, 'HEAD:refs/heads/probe');
    git(repo, 'remote', 'add', 'local-fixture', origin);
    const progress = [];
    const entry = { id: 'test', path: repo, mainTree: {} };
    const ret = await fetchRegistered([{ repos: [entry, { ...entry, id: 'duplicate' }] }], rows => progress.push(rows));
    assert.deepEqual(progress.map(rows => rows.map(row => row.status)), [['waiting'], ['running'], ['fetched']]);
    assert.ok(ret.results.duplicate);
    assert.equal(ret.fetched, 1);
    assert.equal(ret.failed, 0);
    assert.equal(git(repo, 'rev-parse', 'HEAD'), seed);
    assert.equal(git(repo, 'branch', '--show-current'), 'main');
    assert.equal(git(repo, 'rev-parse', 'refs/remotes/local-fixture/probe'), seed);
    assert.ok(ret.results.test);
    git(repo, 'remote', 'remove', 'local-fixture');
    assert.equal((await fetchRegistered([{ repos: [entry] }], rows => progress.push(rows))).skipped, 1);
    assert.equal(progress.at(-1)[0].status, 'skipped');
    git(repo, 'remote', 'add', 'broken', path.join(base, 'private-address'));
    assert.equal((await fetchRegistered([{ repos: [entry] }], rows => progress.push(rows))).failed, 1);
    assert.equal(progress.at(-1)[0].status, 'failed');
    assert.doesNotMatch(JSON.stringify(progress), /private-address/);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});
