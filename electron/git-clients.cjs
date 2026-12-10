'use strict';
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const CLIENTS = Object.freeze([
  { id: 'sourcetree', label: 'SourceTree', names: ['Sourcetree.app', 'SourceTree.app'] },
  { id: 'fork', label: 'Fork', names: ['Fork.app'], cli: 'fork' },
  { id: 'tower', label: 'Tower', names: ['Tower.app', 'Tower 3.app', 'Tower 2.app'], cli: 'gittower', bundled: 'Contents/Helpers/gittower' },
  { id: 'github-desktop', label: 'GitHub Desktop', names: ['GitHub Desktop.app'], cli: 'github' },
]);
const home = os.homedir();
const appRoots = ['/Applications', path.join(home, 'Applications')];
const binRoots = [path.join(home, '.local/bin'), path.join(home, 'bin'), '/usr/local/bin', '/opt/homebrew/bin'];

async function detectGitClients() {
  return Promise.all(CLIENTS.map(async client => {
    const apps = appRoots.flatMap(root => client.names.map(name => path.join(root, name)));
    const matches = await Promise.all(apps.map(async app => Boolean((await fs.stat(app).catch(() => null))?.isDirectory())));
    const app = apps[matches.indexOf(true)] ?? null;
    // Only dispatch a known, locally installed client's command-line tool.
    // The app's command/path never comes from the web renderer.
    let cli = null;
    if (app && client.bundled) {
      const bundled = path.join(app, client.bundled);
      if ((await fs.stat(bundled).catch(() => null))?.isFile()) cli = bundled;
    }
    if (app && client.cli && !cli) {
      for (const root of binRoots) {
        const executable = path.join(root, client.cli);
        const target = await fs.realpath(executable).catch(() => '');
        if (target.startsWith(app + path.sep) && (await fs.stat(target).catch(() => null))?.isFile()) {
          cli = executable;
          break;
        }
      }
    }
    return { id: client.id, label: client.label, app, cli };
  }));
}
function publicGitClients(clients) {
  return clients.map(({ id, label, app }) => ({ id, label, installed: Boolean(app) }));
}
function gitLaunch(client, directory) {
  if (!client?.app) return null;
  if (client.cli) return { executable: client.cli, args: [directory] };
  return { executable: '/usr/bin/open', args: ['-a', client.app, directory] };
}

module.exports = { CLIENTS, detectGitClients, publicGitClients, gitLaunch };
