'use strict';
const { app, BrowserWindow, ipcMain, shell, dialog, clipboard } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { execFile } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { collectBoard, collectRepo, fetchRegistered, resolveRepository } = require('./git.cjs');
const { listTerminals, resolveTerminal } = require('./terminals.cjs');
const { CLIENTS, detectGitClients, publicGitClients, gitLaunch } = require('./git-clients.cjs');

app.setName('GitBoard Electron');
let pending;
let latest;
let fetchInFlight;
let fetchTimer;
let remotePrefs = { auto: false, lastFetch: {} };
const AUTO_INTERVAL_MS = 15 * 60 * 1000;
let registeredRepos = [];
let registering = false;
const registeredFile = () => path.join(app.getPath('userData'), 'repositories.json');
async function loadRegisteredRepos() {
  try {
    const saved = JSON.parse(await fs.readFile(registeredFile(), 'utf8'));
    if (Array.isArray(saved)) registeredRepos = saved.filter(r => r && typeof r.id === 'string' && typeof r.path === 'string' && path.isAbsolute(r.path));
  } catch (e) { if (e.code !== 'ENOENT') throw e; }
}
const preferencesFile = () => path.join(app.getPath('userData'), 'remote-preferences.json');

async function loadRemotePreferences() {
  try {
    const saved = JSON.parse(await fs.readFile(preferencesFile(), 'utf8'));
    remotePrefs.auto = saved.auto === true;
    remotePrefs.lastFetch = Object.fromEntries(Object.entries(saved.lastFetch ?? {})
      .filter(([id, stamp]) => /^[0-9a-f-]{36}$/i.test(id) && Number.isFinite(stamp) && stamp > 0));
  } catch {}
}

let savingPreferences = Promise.resolve();
function saveRemotePreferences() {
  // Serialise writes from a mode change and a completing refresh.
  savingPreferences = savingPreferences.catch(() => {}).then(async () => {
    const file = preferencesFile();
    const temporary = file + '.tmp';
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(temporary, JSON.stringify(remotePrefs), { mode: 0o600 });
    await fs.rename(temporary, file);
  });
  return savingPreferences;
}

function armRemoteTimer() {
  clearInterval(fetchTimer);
  if (remotePrefs.auto) {
    fetchTimer = setInterval(() => {
      void triggerRemoteFetch().catch(() => {});
    }, AUTO_INTERVAL_MS);
  }
}

const entry = path.resolve(__dirname, '../dist/index.html');
function readBoard(force) {
  if (pending) return pending;
  if (latest && !force) return Promise.resolve(latest);
  pending = collectBoard(undefined, remotePrefs.lastFetch, registeredRepos).then(async state => {
    const [options, gitClients] = await Promise.all([listTerminals(state.customTerminalApp), detectGitClients()]);
    latest = { ...state, options, gitClients };
    return latest;
  }).finally(() => { pending = null; });
  return pending;
}
function validSender(event) {
  return event.senderFrame && event.senderFrame.url === pathToFileURL(entry).href;
}
function publicBoard(state) {
  const active = resolveTerminal(state.options, state.terminalPreference);
  return {
    groups: state.groups, checkedAt: state.checkedAt,
    remote: { auto: remotePrefs.auto, intervalMinutes: AUTO_INTERVAL_MS / 60000 },
    gitClients: publicGitClients(state.gitClients),
    terminal: {
      active: { id: active.id, label: active.label },
      options: state.options.map(({ id, label }) => ({ id, label })),
    },
  };
}
function broadcast(channel, payload) {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed() && window.webContents.getURL() === pathToFileURL(entry).href) {
      window.webContents.send(channel, payload);
    }
  }
}

let currentFetch;
let lastManualFetch;
function triggerRemoteFetch(manual = false) {
  // A manual request can join the scheduled job without starting a second fetch.
  if (fetchInFlight) {
    if (manual) currentFetch.watch();
    return fetchInFlight;
  }
  let watching = manual;
  let progress = { phase: 'checking', started: Date.now(), rows: [] };
  let timer;
  const publish = () => {
    clearTimeout(timer);
    timer = null;
    if (!watching) return;
    lastManualFetch = progress;
    broadcast('board:fetch-progress', progress);
  };
  currentFetch = { watch() { watching = true; publish(); } };
  publish();
  fetchInFlight = (async () => {
    const state = await readBoard(true);
    const { fetched, skipped, failed, results } = await fetchRegistered(state.groups, rows => {
      progress = { ...progress, phase: 'fetching', rows };
      if (watching && !timer) timer = setTimeout(publish, 80);
    });
    progress = { ...progress, phase: 'refreshing' };
    publish();
    Object.assign(remotePrefs.lastFetch, results);
    await saveRemotePreferences().catch(() => {});
    const data = publicBoard(await readBoard(true));
    const payload = { data, fetched, skipped, failed };
    broadcast('board:remote-result', payload);
    progress = { ...progress, phase: 'done' };
    return payload;
  })().finally(() => {
    fetchInFlight = currentFetch = null;
    progress = { ...progress, ended: Date.now(), phase: progress.phase === 'done' ? 'done' : 'error' };
    publish();
  });
  return fetchInFlight;
}

ipcMain.handle('board:last-manual-fetch', event => {
  if (!validSender(event)) throw new Error('Unknown frame');
  return lastManualFetch;
});

ipcMain.handle('board:snapshot', (event, force) => {
  if (!validSender(event)) throw new Error('Unknown frame');
  return readBoard(force === true).then(publicBoard).catch(e => {
    if (e.code === 'ENOENT') throw new Error('未找到 SwiftUI GitBoard 的仓库配置');
    throw new Error('无法读取 GitBoard 仓库配置');
  });
});
ipcMain.handle('board:copy-worktree-overview', (event, text) => {
  if (!validSender(event)) throw new Error('Unknown frame');
  if (typeof text !== 'string' || !text.trim()) throw new Error('无效的工作树概况');
  clipboard.writeText(text);
});
ipcMain.handle('board:copy-branch', (event, branch) => {
  if (!validSender(event)) throw new Error('Unknown frame');
  if (typeof branch !== 'string' || !branch || /[\s\0]/.test(branch)) throw new Error('无效的分支名');
  clipboard.writeText(branch);
});
ipcMain.handle('board:add-repository', async event => {
  if (!validSender(event)) throw new Error('Unknown frame');
  if (registering) return { ok:false, message:'已有仓库选择窗口打开' };
  registering = true;
  try {
    const chosen = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), {
      title:'添加本地 Git 仓库', properties:['openDirectory'], buttonLabel:'添加仓库',
    });
    if (chosen.canceled || chosen.filePaths.length !== 1) return { canceled:true };
    let directory;
    try { directory = await resolveRepository(chosen.filePaths[0]); }
    catch { return { ok:false, message:'所选目录不是可读取的 Git 工作树' }; }
    const state = await readBoard(true);
    if (state.groups.some(g => g.repos.some(r => r.path === directory || r.mainTree.path === directory))) {
      return { ok:false, message:'这个仓库已经在看板上' };
    }
    const next = [...registeredRepos, {id:randomUUID(),path:directory}];
    const file = registeredFile();
    await fs.mkdir(path.dirname(file), {recursive:true});
    await fs.writeFile(file + '.tmp', JSON.stringify(next), {mode:0o600});
    await fs.rename(file + '.tmp', file);
    registeredRepos = next;
    return { ok:true, data:publicBoard(await readBoard(true)) };
  } catch { return { ok:false, message:'无法保存仓库，请重试' }; }
  finally { registering = false; }
});
ipcMain.handle('board:remote-mode', async (event, auto) => {
  if (!validSender(event)) throw new Error('Unknown frame');
  if (typeof auto !== 'boolean') throw new Error('无效的远端获取设置');
  const previous = remotePrefs.auto;
  remotePrefs.auto = auto;
  try { await saveRemotePreferences(); }
  catch {
    remotePrefs.auto = previous;
    throw new Error('无法保存远端获取设置');
  }
  armRemoteTimer();
  return { auto, intervalMinutes: AUTO_INTERVAL_MS / 60000 };
});
ipcMain.handle('board:fetch', event => {
  if (!validSender(event)) throw new Error('Unknown frame');
  return triggerRemoteFetch(true);
});
async function refreshRemovalRepository(repo) {
  // A full scan started before deletion can finish with the old registration.
  if (pending) await pending.catch(() => {});
  const refreshed = await collectRepo(repo, remotePrefs.lastFetch[repo.id] ?? repo.fetchAt, { strict: true });
  if (pending) await pending.catch(() => {});
  latest = { ...latest, groups: latest.groups.map(group => {
    if (!group.repos.some(item => item.id === repo.id && item.path === repo.path)) return group;
    return { ...group, repos: group.repos.map(item =>
      item.id === repo.id && item.path === repo.path ? { ...refreshed, checkedAt: Date.now() } : item) };
  }) };
  return { repo: refreshed, data: publicBoard(latest) };
}
let removalInFlight = false;
async function runWorktreeRemoval(event, repoId, target, missing, inspecting, token) {
  if (!validSender(event)) throw new Error('Unknown frame');
  if (removalInFlight) return { ok: false, message: '另一条工作树正在删除，请稍候' };
  if (typeof repoId !== 'string' || typeof target !== 'string' || !path.isAbsolute(target) || typeof missing !== 'boolean' ||
      (!inspecting && (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)))) {
    return { ok: false, message: '无效的工作树或删除清单' };
  }
  removalInFlight = true;
  let registered;
  try {
    const state = await readBoard(false);
    registered = state.groups.flatMap(g => g.repos).find(r => r.id === repoId);
    if (!registered) return { ok: false, message: '仓库已不在看板上' };
    const { repo, data } = await refreshRemovalRepository(registered);
    const tree = repo.trees.find(t => t.path === target);
    if (!tree || tree.isMain || tree.locked || tree.error || tree.missing !== missing || (missing && !tree.prunable)) {
      return { ok: false, message: '工作树已变化或不是可删除的附属工作树，已重新检查此仓库', data };
    }
    const helper = path.join(app.isPackaged ? process.resourcesPath : path.dirname(entry), 'gitboard-remove-worktree');
    const action = (inspecting ? 'inspect' : 'remove') + (missing ? '-missing' : '');
    const args = [action, repo.path, tree.path, ...(inspecting ? [] : [token])];
    const result = await new Promise((resolve, reject) => {
      execFile(helper, args, { maxBuffer: 2 * 1024 * 1024 },
        (error, stdout) => {
          if (error) return reject(error);
          try { resolve(JSON.parse(stdout)); } catch (e) { reject(e); }
        });
    });
    if (inspecting && result.ok) return { ok: true, plan: result.plan };
    const updated = await refreshRemovalRepository(registered).catch(() => null);
    if (!result.ok) return { ok: false, message: String(result.message), dirty: result.dirty,
      planChanged: result.planChanged === true, data: updated?.data ?? data };
    return { ok: true, message: String(result.message), data: updated?.data ?? null };
  } catch {
    const updated = registered && await refreshRemovalRepository(registered).catch(() => null);
    return { ok: false, data: updated?.data ?? null,
      message: inspecting ? '无法读取删除清单，请刷新后重试' : '无法确认删除结果，请检查工作树' };
  } finally { removalInFlight = false; }
}
ipcMain.handle('board:inspect-worktree-removal', (event, repoId, target, missing) =>
  runWorktreeRemoval(event, repoId, target, missing, true));
ipcMain.handle('board:remove-worktree', (event, repoId, target, missing, token) =>
  runWorktreeRemoval(event, repoId, target, missing, false, token));
ipcMain.handle('board:open', async (event, target, tool, selectedTerminal) => {
  if (!validSender(event)) throw new Error('Unknown frame');
  if ((!['finder', 'terminal'].includes(tool) && !CLIENTS.some(c => c.id === tool)) || typeof target !== 'string') {
    return { ok: false, message: '不支持的打开方式' };
  }
  const known = latest?.groups.some(g => g.repos.some(r => r.path === target || r.trees.some(t => t.path === target && !t.missing)));
  if (!known || !(await fs.stat(target).catch(() => null))?.isDirectory()) {
    return { ok: false, message: '目录不可用，请刷新本地状态后重试' };
  }
  if (tool === 'finder') {
    return (await shell.openPath(target)) === ''
      ? { ok: true }
      : { ok: false, message: 'Finder 未能打开这个目录' };
  }
  if (tool === 'sourcetree') {
    // Send the same Open Documents event as the native GitBoard, targeting
    // the installed Atlassian application rather than the default folder handler.
    const args = ['-b', 'com.torusknot.SourceTreeNotMAS', target];
    return new Promise(resolve => execFile('/usr/bin/open', args, { timeout: 4500 }, err => {
      if (!err) return resolve({ ok: true });
      const installed = '/Applications/Sourcetree.app';
      fs.access(installed).then(() => {
        execFile('/usr/bin/open', ['-a', installed, target], { timeout: 4500 }, fallback =>
          resolve(fallback ? { ok: false, message: 'SourceTree 未能打开这个仓库' } : { ok: true }));
      }, () => resolve({ ok: false, message: '找不到可用的 SourceTree，请确认已安装' }));
    }));
  }
  if (tool !== 'terminal') {
    const client = latest.gitClients.find(option => option.id === tool);
    const launch = gitLaunch(client, target);
    if (!launch) return { ok: false, message: '找不到 ' + (client?.label ?? '这个 Git 客户端') + '，请确认已安装后刷新' };
    return new Promise(resolve => execFile(launch.executable, launch.args, { timeout: 4500 }, err =>
      resolve(err ? { ok: false, message: client.label + ' 未能打开这个仓库' } : { ok: true, client: client.label })));
  }
  const terminal = resolveTerminal(latest.options, latest.terminalPreference,
    typeof selectedTerminal === 'string' ? selectedTerminal : 'inherit');
  if (!terminal) return { ok: false, message: '所选终端已不可用，请刷新或重新选择' };
  const args = terminal.app ? ['-a', terminal.app, target] : ['-b', terminal.id, target];
  return new Promise(resolve => execFile('/usr/bin/open', args, { timeout: 4500 }, err =>
    resolve(err ? { ok: false, message: terminal.label + ' 未能打开这个目录' } : { ok: true, terminal: terminal.label })));
});
function createWindow() {
  const window = new BrowserWindow({
    title: 'GitBoard Electron', width: 1340, height: 860, minWidth: 730, minHeight: 520,
    show: false, titleBarStyle: 'hiddenInset',
    ...(process.platform === 'darwin'
      ? { vibrancy: 'titlebar', visualEffectState: 'followWindow', backgroundColor: '#00000000' }
      : { backgroundColor: '#edf0f5' }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true,
      nodeIntegration: false, webSecurity: true, spellcheck: false,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (e, url) => {
    if (url !== pathToFileURL(entry).href) e.preventDefault();
  });
  window.webContents.session.setPermissionRequestHandler((_webContents, _permission, reply) => reply(false));
  window.on('ready-to-show', () => window.show());
  void window.loadFile(entry);
}
app.whenReady().then(async () => { await loadRemotePreferences(); await loadRegisteredRepos().catch(() => {}); createWindow(); armRemoteTimer(); });
app.on('before-quit', () => clearInterval(fetchTimer));
app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
