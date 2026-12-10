import { randomBytes, timingSafeEqual } from 'node:crypto';
import git from '../electron/git.cjs';
import terminalProfiles from '../electron/terminals.cjs';
import gitClients from '../electron/git-clients.cjs';

const host = '127.0.0.1';
const port = 4183;
const origin = 'http://' + host + ':' + port;

export const egoServer = { host, port, strictPort: true, cors: false, hmr: { host }, watch: { ignored: ["**/artifacts/**", "**/dist/**"] } };

export function egoPreview() {
  const token = randomBytes(24).toString('base64url');
  const expected = Buffer.from(token);
  let cached;
  let pending;
  function snapshot(force) {
    if (pending) return pending;
    if (cached && !force) return Promise.resolve(cached);
    pending = git.collectBoard().then(async state => {
      const [options, clients] = await Promise.all([
        terminalProfiles.listTerminals(state.customTerminalApp),
        gitClients.detectGitClients(),
      ]);
      const active = terminalProfiles.resolveTerminal(options, state.terminalPreference);
      cached = {
        groups: state.groups, checkedAt: state.checkedAt,
        gitClients: gitClients.publicGitClients(clients),
        terminal: { active: { id: active.id, label: active.label }, options: options.map(({ id, label }) => ({ id, label })) },
      };
      return cached;
    }).finally(() => { pending = null; });
    return pending;
  }

  return {
    name: 'gitboard-ego-local-preview',
    apply: 'serve',
    transformIndexHtml(html) {
      return {
        html: html.replace("connect-src 'none'", "connect-src 'self' ws://" + host + ":" + port),
        tags: [{ tag: 'meta', attrs: { name: 'gitboard-preview-token', content: token }, injectTo: 'head-prepend' }],
      };
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        // The preview exposes real names/paths only to the same loopback page
        // that received this process's ephemeral token. No Electron actions.
        const local = req.socket.localAddress === host && req.socket.remoteAddress === host;
        if (!local || req.headers.host !== host + ':' + port) {
          res.writeHead(403).end();
          return;
        }
        res.setHeader('X-Frame-Options', 'DENY');
        const url = new URL(req.url, origin);
        if (url.pathname !== '/__gitboard_preview/snapshot') return next();
        const header = Buffer.from(String(req.headers['x-gitboard-preview'] || ''));
        const authenticated = header.length === expected.length && timingSafeEqual(header, expected);
        if (req.method !== 'GET' || !authenticated ||
            (req.headers.origin && req.headers.origin !== origin) ||
            req.headers['sec-fetch-site'] === 'cross-site') {
          res.writeHead(403).end();
          return;
        }
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        snapshot(url.searchParams.get('refresh') === '1').then(state => {
          res.end(JSON.stringify(state));
        }, e => {
          res.statusCode = 500;
          res.end(JSON.stringify({ message: e.code === 'ENOENT' ? '未找到 SwiftUI GitBoard 的仓库配置' : '无法读取 GitBoard 仓库配置' }));
        });
      });
    },
  };
}
