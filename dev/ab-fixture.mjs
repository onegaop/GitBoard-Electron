// Synthetic fixtures only. This module never reads Git, disk, or Electron IPC.
const stamp = Date.UTC(2026, 11, 10, 8, 50);
const root = '/demo/workspace';
function repo(name, branch, subject, options = {}) {
  const base = {
    staged: 0, unstaged: 0, untracked: 0, conflicts: 0, ahead: 0, behind: 0,
    error: null, missing: false, locked: false, detached: false, upstream: 'origin/' + branch, divergent: true,
  };
  const path = root + '/' + name;
  const mainTree = { ...base, path, branch, isMain: true, ...options.main };
  const trees = [mainTree, ...(options.linked ?? []).map(([key, branch, state]) => ({
    ...base, path: path + '-trees/' + key, branch, isMain: false, upstream: 'origin/' + branch, ...state,
  }))];
  const conflicts = trees.reduce((n, t) => n + t.conflicts, 0);
  const lost = trees.filter(t => t.missing || t.error).length;
  const changed = trees.reduce((n, t) => n + t.staged + t.unstaged + t.untracked, 0);
  const remote = trees.filter(t => t.ahead || t.behind).length;
  const fetchAt = options.unchecked ? null : stamp - 20 * 60000;
  return {
    id: name, name, path, mainTree, trees, fetchAt, conflicts, lost, changed, remote,
    clean: !conflicts && !lost && !changed && !remote && !!fetchAt && trees.every(t => t.upstream),
    commit: { subject, date: stamp - (options.age ?? 60) * 60000 },
  };
}
const ingress = repo('orbit-console', 'feature/worktree-status-per-repository', 'feat: show the active branch before secondary repository details', {
  main: { unstaged: 2 }, age: 19,
  linked: [
    ['sync-recovery', 'fix/remote-reconnect', { missing: true, prunable: true }],
    ['navigation', 'feat/keyboard-navigation', { untracked: 1 }],
    ['theme', 'design/contrast-pass', {}],
    ['release', 'release/1.8', {}],
    ['profile', 'chore/render-profile', {}],
  ],
});
const core = [
  ingress,
  repo('pulse-web', 'fix/resolve-auth-state-conflicts', 'fix: keep local session state after the app resumes', { main: { conflicts: 2 }, age: 35 }),
  repo('atlas-worker', 'release/1.8', 'chore: align package metadata and release notes', { main: { ahead: 3, behind: 1 }, age: 95 }),
  repo('relay-api', 'main', 'docs: simplify the local development notes', { age: 2880 }),
  repo('tools', 'feature/fast-workspace-reindex', 'perf: reuse the cached repository index', { unchecked: true, age: 80 }),
];
const support = [
  repo('search-indexer', 'chore/refresh-test-index', 'test: cover branch names with long prefixes', { main: { staged: 3 }, age: 70 }),
  repo('beacon', 'main', 'chore: update the internal fixtures'),
  repo('signal-kit', 'refactor/session-cache', 'refactor: share workspace recovery logic', { main: { behind: 2 }, age: 700 }),
  repo('docs', 'main', 'docs: document opening a linked worktree', { age: 4500 }),
  repo('batch-tools', 'release/2026-12', 'chore: prepare the December release', { age: 310 }),
];
const loose = ['fixtures', 'notebook', 'dashboard-lab', 'infra-helper', 'build-scripts', 'trace-viewer'].map((name, i) =>
  repo(name, i === 3 ? 'feature/record-connection-state' : 'main', 'chore: refresh the local examples', {
    main: i % 3 === 1 ? { unstaged: 1 } : {}, age: (i + 3) * 270,
  }));
const snapshot = {
  checkedAt: stamp,
  groups: [
    { id: 'product', name: '项目开发', expanded: true, repos: core },
    { id: 'support', name: '基础工具', expanded: true, repos: support },
    { id: 'loose', name: '未分组', loose: true, expanded: true, repos: loose },
  ],
  terminal: { active: { id: 'rex', label: 'Rex' }, options: [{ id: 'rex', label: 'Rex' }] },
  gitClients: ['SourceTree', 'Fork', 'Tower', 'GitHub Desktop'].map((label, i) => ({
    id: ['sourcetree', 'fork', 'tower', 'github-desktop'][i], label, installed: true,
  })),
};
export const fixtureAPI = Object.freeze({
  async snapshot() { return snapshot; },
  async open() { return { ok: false, message: '这是样例预览，不启动本机应用' }; },
});
