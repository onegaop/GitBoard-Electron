const test = require('node:test');
const assert = require('node:assert/strict');
const { gitLaunch, publicGitClients } = require('../electron/git-clients.cjs');
test('uninstalled clients cannot launch and internal executable paths stay private', () => {
  const entry = { id:'fork', label:'Fork', app:null, cli:null };
  assert.equal(gitLaunch(entry, '/repo'), null);
  assert.deepEqual(publicGitClients([entry]), [{ id:'fork', label:'Fork', installed:false }]);
});
test('path selected in the row is passed as a single argument', () => {
  const repo = '/Users/a/worktree with space';
  const app = '/Applications/Tower.app';
  const helper = app + '/Contents/Helpers/gittower';
  assert.deepEqual(gitLaunch({ app, cli:helper }, repo), { executable:helper, args:[repo] });
  assert.deepEqual(gitLaunch({ app }, repo), { executable:'/usr/bin/open', args:['-a', app, repo] });
});
