'use strict';
const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

function queue(limit) {
  let active = 0;
  const waiting = [];
  function pump() {
    while (active < limit && waiting.length) {
      const { fn, resolve, reject } = waiting.shift();
      active++;
      Promise.resolve().then(fn).then(resolve, reject).finally(() => { active--; pump(); });
    }
  }
  return fn => new Promise((resolve, reject) => { waiting.push({ fn, resolve, reject }); pump(); });
}
const runBounded = queue(5);
function git(cwd, ...args) { return executeGit(cwd, args, false); }
function executeGit(cwd, args, fetch, onStart) {
  return runBounded(() => new Promise((resolve, reject) => {
    onStart?.();
    execFile('/usr/bin/git', [
      '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-C', cwd, ...args,
    ], {
      timeout: fetch ? 25000 : 4500, maxBuffer: 12 * 1024 * 1024,
      env: { ...process.env, LC_ALL: 'C', GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0',
        GIT_ALLOW_PROTOCOL: fetch ? 'http:https:ssh:git:file' : '' },
    }, (err, output) => err ? reject(err) : resolve(output));
  }));
}

function parseWorktrees(raw) {
  const out = [];
  let tree = null;
  for (const entry of raw.split('\0')) {
    if (entry.startsWith('worktree ')) {
      tree = { path: entry.slice(9), isMain: out.length === 0, detached: false, bare: false, locked: false, prunable: false };
      out.push(tree);
    } else if (tree) {
      if (/^HEAD (?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(entry)) tree.head = entry.slice(5);
      if (entry.startsWith('branch ')) tree.branch = entry.slice(7).replace(/^refs\/heads\//, '');
      if (entry === 'detached') tree.detached = true;
      if (entry === 'bare') tree.bare = true;
      if (entry === 'locked' || entry.startsWith('locked ')) tree.locked = true;
      if (entry === 'prunable' || entry.startsWith('prunable ')) tree.prunable = true;
    }
  }
  return out;
}

function parseStatus(raw) {
  const result = { branch: '—', upstream: null, divergent: false, ahead: 0, behind: 0, staged: 0, unstaged: 0, untracked: 0, conflicts: 0 };
  const entries = raw.split('\0');
  for (let i = 0; i < entries.length; i++) {
    const line = entries[i];
    if (line.startsWith('# branch.head ')) result.branch = line.slice(14);
    else if (line.startsWith('# branch.upstream ')) result.upstream = line.slice(18);
    else if (line.startsWith('# branch.ab ')) {
      const match = /^# branch\.ab \+(\d+) -(\d+)$/.exec(line);
      if (match) {
        result.divergent = true;
        result.ahead = Number(match[1]);
        result.behind = Number(match[2]);
      }
    } else if (line.startsWith('? ')) result.untracked++;
    else if (line.startsWith('u ')) result.conflicts++;
    else if (line.startsWith('1 ') || line.startsWith('2 ')) {
      if (line[2] !== '.') result.staged++;
      if (line[3] !== '.') result.unstaged++;
      if (line.startsWith('2 ')) i++; // Rename source is a separate NUL-delimited pathname.
    }
  }
  return result;
}

async function collectTree(tree) {
  const base = { ...tree, branch: tree.branch ?? '—', missing: false, error: null, staged: 0, unstaged: 0, untracked: 0, conflicts: 0, upstream: null, ahead: 0, behind: 0 };
  try {
    const info = await fs.stat(tree.path);
    if (!info.isDirectory()) return { ...base, missing: true };
  } catch (e) {
    return ['ENOENT','ENOTDIR'].includes(e.code)
      ? { ...base, missing: true }
      : { ...base, error: '目录无法读取' };
  }
  if (tree.prunable) return { ...base, missing: true };
  try {
    const status = parseStatus(await git(tree.path, 'status', '--porcelain=v2', '-z', '--branch'));
    return { ...base, ...status, branch: status.branch === '(detached)' ? '游离 HEAD' : status.branch, detached: tree.detached || status.branch === '(detached)' };
  } catch {
    return { ...base, error: 'Git 状态读取失败或超时' };
  }
}

function flags(trees, fetchAt) {
  const conflicts = trees.reduce((n,t) => n + t.conflicts, 0);
  const lost = trees.filter(t => t.missing || t.error).length;
  const changed = trees.reduce((n,t) => n + t.staged + t.unstaged + t.untracked, 0);
  const remote = trees.filter(t => t.divergent && (t.ahead || t.behind)).length;
  return { conflicts, lost, changed, remote, clean: Boolean(trees.length) && !conflicts && !lost && !changed && !remote &&
    trees.every(t => t.upstream && t.divergent && fetchAt) };
}

async function collectRepo(repo, fetchAt, { strict = false } = {}) {
  let list;
  try { list = parseWorktrees(await git(repo.path, 'worktree', 'list', '--porcelain', '-z')); }
  catch (error) { if (strict) throw error; list = []; }
  if (!list.length && strict) throw new Error("Git returned no worktrees");
  if (!list.length) list = [{ path: repo.path, isMain: true, branch: '—' }];
  const primary = list[0];
  const [trees, commit] = await Promise.all([
    Promise.all(list.map(collectTree)),
    git(primary.path, 'log', '-1', '--format=%s%x00%ct').then(s => {
      const [subject, date] = s.trimEnd().split('\0');
      return { subject, date: Number(date) * 1000 || null };
    }).catch(() => ({ subject: '', date: null })),
  ]);
  const mainTree = trees.find(t => t.path === primary.path) ?? trees[0];
  return { ...repo, mainTree, trees, commit, fetchAt, ...flags(trees, fetchAt) };
}

function sections(config) {
  const groups = (config.groups || []).filter(g => Array.isArray(g.repos));
  const loose = config.ungroupedRepos || [];
  const byGroup = new Map(groups.map(g => [g.id, g]));
  const byRepo = new Map(loose.map(r => [r.id, r]));
  const seen = new Set();
  const sections = [];
  let run = [];
  function flush() {
    if (run.length) {
      sections.push({ id: 'loose:' + run[0].id, name: '未分组', loose: true, repos: run });
      run = [];
    }
  }
  for (const value of config.rootOrder || []) {
    const gid = value.group?._0?.id ?? value.group?._0;
    const rid = value.repo?._0?.id ?? value.repo?._0;
    if (byGroup.has(gid) && !seen.has(gid)) { flush(); sections.push(byGroup.get(gid)); seen.add(gid); }
    if (byRepo.has(rid) && !seen.has(rid)) { run.push(byRepo.get(rid)); seen.add(rid); }
  }
  flush();
  for (const group of groups) if (!seen.has(group.id)) sections.push(group);
  const remaining = loose.filter(r => !seen.has(r.id));
  if (remaining.length) sections.push({ id: 'loose:' + remaining[0].id, name: '未分组', loose: true, repos: remaining });
  return sections;
}
const configPath = path.join(os.homedir(), 'Library', 'Application Support', 'GitBoard', 'board.json');
function fetchTime(value) {
  // The native Codable Date uses seconds since 2001 unless a string was explicitly written.
  return typeof value === 'number' ? (value + 978307200) * 1000 : (typeof value === 'string' ? Date.parse(value) || null : null);
}

async function resolveRepository(directory) {
  if (!(await git(directory, 'rev-parse', '--is-inside-work-tree')).startsWith('true')) throw new Error('Not a working tree');
  const [main] = parseWorktrees(await git(directory, 'worktree', 'list', '--porcelain', '-z'));
  if (!main || main.bare) throw new Error('No main worktree');
  return fs.realpath(main.path);
}

async function collectBoard(file = configPath, fetchOverrides = {}, addedRepos = []) {
  let config;
  try { config = JSON.parse(await fs.readFile(file, 'utf8')); }
  catch (error) {
    if (error.code !== 'ENOENT' || file !== configPath) throw error;
    config = {};
  }
  const registered = new Set(sections(config).flatMap(g => g.repos.map(r => r.path)));
  config.ungroupedRepos = [...(config.ungroupedRepos ?? []), ...addedRepos.filter(r => !registered.has(r.path))];
  const savedFetch = config.lastSuccessfulFetchByRepoID;
  const fetches = Array.isArray(savedFetch)
    ? Object.fromEntries(Array.from({ length: Math.floor(savedFetch.length / 2) }, (_, i) => savedFetch.slice(i * 2, i * 2 + 2)))
    : (savedFetch ?? {});
  const snapshot = await Promise.all(sections(config).map(async g => ({
    id: g.id, name: g.name, loose: Boolean(g.loose), expanded: g.isExpanded !== false,
    repos: await Promise.all(g.repos
      .filter(r => typeof r.path === 'string' && path.isAbsolute(r.path))
      .map(r => collectRepo({ id: r.id, name: r.name || path.basename(r.path), path: r.path }, fetchOverrides[r.id] || fetchTime(fetches[r.id])))),
  })));
  return { groups: snapshot, checkedAt: Date.now(),
    terminalPreference: typeof config.preferredTerminal === 'string' ? config.preferredTerminal : 'auto',
    customTerminalApp: typeof config.customTerminalAppPath === 'string' ? config.customTerminalAppPath : null,
  };
}

// Only send a category to the UI. Git stderr may include credentials or remote URLs.
function fetchFailure(error) {
  if (error.killed || /timed out/i.test(error.message)) return '连接超时';
  if (/authentication|permission denied|could not read username|403|401/i.test(error.message)) return '认证或权限不足';
  if (/could not resolve|failed to connect|connection|network is unreachable/i.test(error.message)) return '网络连接失败';
  if (/not found|does not appear to be a git repository/i.test(error.message)) return '远端仓库不可用';
  if (/cannot lock ref/i.test(error.message)) return '更新引用失败';
  return '请检查远端配置';
}

async function fetchRegistered(groups, onProgress) {
  const paths = new Map();
  for (const group of groups) for (const repo of group.repos) {
    if (typeof repo.path !== 'string') continue;
    const directory = path.resolve(repo.path);
    const available = !repo.mainTree.missing && !repo.mainTree.error && path.isAbsolute(repo.path);
    if (!paths.has(directory)) paths.set(directory, { repo, ids: [] });
    const item = paths.get(directory);
    if (available) {
      if (!item.ids.length) item.repo = repo;
      item.ids.push(repo.id);
    }
  }
  const report = { fetched: 0, skipped: 0, failed: 0, results: {} };
  const rows = Array.from(paths.values(), ({ repo }) => ({ id: repo.id, name: repo.name, status: 'waiting' }));
  const update = (index, status, reason) => {
    rows[index] = { ...rows[index], status, reason };
    onProgress?.(rows.slice());
  };
  onProgress?.(rows.slice());
  await Promise.all(Array.from(paths, async ([directory, { ids }], index) => {
    if (!ids.length) {
      report.skipped++;
      update(index, 'skipped', '本地仓库不可用');
      return;
    }
    try {
      if (!(await git(directory, 'remote')).trim()) {
        report.skipped++;
        update(index, 'skipped', '无远端');
        return;
      }
      await executeGit(directory, ['fetch', '--all', '--no-recurse-submodules', '--no-auto-maintenance'], true,
        () => update(index, 'running'));
      report.fetched++;
      for (const id of ids) report.results[id] = Date.now();
      update(index, 'fetched');
    } catch (error) {
      report.failed++;
      update(index, 'failed', fetchFailure(error));
    }
  }));
  return report;
}

module.exports = { collectBoard, collectRepo, resolveRepository, fetchRegistered, parseWorktrees, parseStatus, sections, flags, queue };
