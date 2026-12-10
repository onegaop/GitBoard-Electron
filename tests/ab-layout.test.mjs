import test from 'node:test';
import assert from 'node:assert/strict';
import { initialLayout, createGroup, moveItems, materialize } from '../dev/ab-layout.mjs';

const r = (...ids) => ids.map(id => ({id}));
const fixture = [
  {id:'a', name:'A', repos:r('a1','a2')}, {id:'b', name:'B', repos:r('b1')},
  {id:'loose', loose:true, repos:r('x','y','z')},
];
const shape = layout => materialize(layout, fixture).map(g => g.loose ? g.repos.map(x => x.id) : [g.name, ...g.repos.map(x=>x.id)]);
test('mix root group and loose repos, then drag a discontiguous selection preserving order', () => {
  let x = moveItems(initialLayout(fixture), ['g:a'], 'r:y', 'before');
  assert.deepEqual(shape(x), [['B','b1'],['x'],['A','a1','a2'],['y','z']]);
  x = moveItems(x, ['r:z','r:x'], 'g:a', 'after');
  assert.deepEqual(shape(x), [['B','b1'],['A','a1','a2'],['x','z','y']]);
});
test('create empty groups and move repos in, within, and out without touching fixture', () => {
  let x = createGroup(initialLayout(fixture), 'c', 'New');
  assert.deepEqual(shape(x).at(-1), ['New']);
  assert.equal(createGroup(x, 'd', 'new'), x);
  assert.equal(createGroup(x, 'd', '  '), x);
  assert.equal(moveItems(x, ['g:a'], 'g:c', 'inside'), x);
  x = moveItems(x, ['r:x','r:a2'], 'g:c', 'inside');
  assert.deepEqual(shape(x), [['A','a1'],['B','b1'],['y','z'],['New','a2','x']]);
  x = moveItems(x, ['r:x'], 'r:a2', 'before');
  assert.deepEqual(shape(x).at(-1), ['New','x','a2']);
  x = moveItems(x, ['r:a2'], 'g:c', 'before');
  assert.deepEqual(shape(x), [['A','a1'],['B','b1'],['y','z','a2'],['New','x']]);
  assert.equal(moveItems(x,['r:x'],'r:x','after'),x);
  assert.deepEqual(fixture[0].repos,r('a1','a2'));
  assert.deepEqual(shape(JSON.parse(JSON.stringify(x))),shape(x));
});

test('reconcile new repositories without undoing custom groups or their order', async () => {
  const {reconcileLayout} = await import('../dev/ab-layout.mjs');
  const shuffled = moveItems(createGroup(initialLayout(fixture),'c','New'),['r:a2'],'g:c','inside');
  const updated = [...fixture, {id:'fresh',loose:true,repos:r('new1')}];
  assert.deepEqual(materialize(reconcileLayout(shuffled,updated),updated).map(g=>[g.name,...g.repos.map(x=>x.id)]),
    [['A','a1'],['B','b1'],['未分组','x','y','z'],['New','a2'],['未分组','new1']]);
});
