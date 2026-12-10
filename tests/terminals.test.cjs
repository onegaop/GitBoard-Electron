const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveTerminal } = require('../electron/terminals.cjs');

const rex = { id: 'com.superlogical.rex', label: 'Rex', app: '/Applications/Rex.app' };
const terminal = { id: 'com.apple.Terminal', label: 'Terminal', app: '/System/Applications/Utilities/Terminal.app' };
const custom = { id: 'custom', label: 'My Terminal', app: '/Applications/My Terminal.app' };

test('auto uses Rex first; Electron can override without changing the inherited setting', () => {
  const options = [rex, terminal];
  assert.deepEqual(resolveTerminal(options, 'auto'), rex);
  assert.deepEqual(resolveTerminal(options, 'auto', terminal.id), terminal);
  assert.deepEqual(resolveTerminal(options, terminal.id, rex.id), rex);
});
test('configured custom app is respected; unavailable explicit overrides do not open the wrong terminal', () => {
  assert.deepEqual(resolveTerminal([rex, terminal, custom], 'custom'), custom);
  assert.deepEqual(resolveTerminal([terminal], rex.id), terminal);
  assert.equal(resolveTerminal([terminal], 'auto', rex.id), null);
  assert.equal(resolveTerminal([terminal], 'auto', 'arbitrary.command'), null);
});
