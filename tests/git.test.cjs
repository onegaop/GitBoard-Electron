const test = require('node:test');
const assert = require('node:assert/strict');
const { parseStatus, parseWorktrees, sections, flags, queue } = require('../electron/git.cjs');

test('worktree porcelain preserves unusual paths and missing records', () => {
  const trees = parseWorktrees([
    'worktree /tmp/main folder', 'HEAD a', 'branch refs/heads/main', '', 'worktree /tmp/a\nlinked',
    'HEAD b', 'detached', 'prunable gitdir file points to non-existent location', ''
  ].join('\0'));
  assert.equal(trees[0].branch, 'main');
  assert.equal(trees[1].path, '/tmp/a\nlinked');
  assert.equal(trees[1].isMain, false);
  assert.equal(trees[1].detached, true);
  assert.equal(trees[1].prunable, true);
});

test('local status counts staged, unstaged, rename, untracked and conflicts separately', () => {
  const r = parseStatus([
    '# branch.head feature/topic', '# branch.upstream origin/feature/topic', '# branch.ab +2 -1',
    '1 M. stuff', '1 .M other', '2 R. renamed', '? original is a pathname, not a record',
    '? untracked', 'u UU conflict'
  ].join('\0'));
  assert.deepEqual(r, { branch: 'feature/topic', upstream: 'origin/feature/topic', divergent: true,
    ahead: 2, behind: 1, staged: 2, unstaged: 1, untracked: 1, conflicts: 1 });
});

test('remote unknown is not clean; clean primary does not mask a missing linked tree', () => {
  const main = { staged:0, unstaged:0, untracked:0, conflicts:0, missing:false, divergent:true, upstream:'origin/main', ahead:0, behind:0 };
  assert.equal(flags([main], 0).clean, false);
  assert.equal(flags([main], 1780000000000).clean, true);
  assert.deepEqual(flags([main, {...main, missing:true, unstaged:2}], 1780000000000),
    { conflicts:0, lost:1, changed:2, remote:0, clean:false });
});

test('source root order keeps interspersed groups and ungrouped repos', () => {
  const groups = [{id:'g',name:'Group',repos:[]}];
  const ungroupedRepos = [{id:'a'}, {id:'b'}];
  assert.deepEqual(sections({ groups, ungroupedRepos, rootOrder:[{repo:{_0:'b'}},{group:{_0:'g'}},{repo:{_0:'a'}}] }).map(s => s.id),
    ['loose:b','g','loose:a']);
});

test('local Git work is bounded, including after a rejected command', async () => {
  const run = queue(2);
  let active = 0, max = 0;
  const result = await Promise.allSettled(Array.from({length: 7}, (_, i) => run(async () => {
    max = Math.max(max, ++active);
    await new Promise(r => setTimeout(r, 5));
    active--;
    if (i === 2) throw new Error('test');
    return i;
  })));
  assert.equal(max, 2);
  assert.equal(result[2].status, 'rejected');
  assert.equal(result[6].value, 6);
});
