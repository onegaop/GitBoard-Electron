'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

const TERMINALS = Object.freeze([
  { id: 'com.superlogical.rex', label: 'Rex', names: ['Rex.app'] },
  { id: 'com.googlecode.iterm2', label: 'iTerm2', names: ['iTerm.app', 'iTerm2.app'] },
  { id: 'com.mitchellh.ghostty', label: 'Ghostty', names: ['Ghostty.app'] },
  { id: 'dev.warp.Warp-Stable', label: 'Warp', names: ['Warp.app'] },
  { id: 'net.kovidgoyal.kitty', label: 'kitty', names: ['kitty.app'] },
  { id: 'com.github.wez.wezterm', label: 'WezTerm', names: ['WezTerm.app'] },
  { id: 'org.alacritty', label: 'Alacritty', names: ['Alacritty.app'] },
  { id: 'com.apple.Terminal', label: 'Terminal', names: ['Terminal.app'] },
]);
const roots = ['/Applications', path.join(os.homedir(), 'Applications'), '/System/Applications/Utilities'];
const isApp = async p => typeof p === 'string' && path.isAbsolute(p) && p.endsWith('.app') &&
  Boolean((await fs.stat(p).catch(() => null))?.isDirectory());

async function listTerminals(customApp) {
  const options = (await Promise.all(TERMINALS.map(async info => {
    const candidates = roots.flatMap(root => info.names.map(name => path.join(root, name)));
    const matches = await Promise.all(candidates.map(isApp));
    const app = candidates[matches.indexOf(true)];
    return app ? { id: info.id, label: info.label, app } : null;
  }))).filter(Boolean);
  if (await isApp(customApp)) options.push({ id: 'custom', label: path.basename(customApp, '.app'), app: customApp });
  return options;
}

/** Use the existing SwiftUI preference unless Electron has an explicit override. */
function resolveTerminal(options, inherited, override = 'inherit') {
  const requested = override === 'inherit' ? inherited : override;
  const terminal = options.find(t => t.id === 'com.apple.Terminal') ??
    { id: 'com.apple.Terminal', label: 'Terminal', app: null };
  if (!requested || requested === 'auto') return options.find(t => t.id !== 'custom') ?? terminal;
  return options.find(t => t.id === requested) ?? (override === 'inherit' ? terminal : null);
}

module.exports = { listTerminals, resolveTerminal };
