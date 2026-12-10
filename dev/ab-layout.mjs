// Pure board layout. No Git operations and no writes to native GitBoard configuration.
export const previewLayoutKey = 'gitboard-ab-layout-v1';
export const localLayoutKey = 'gitboard-electron-layout-v1';
const repoKey = id => 'r:' + id;
const groupKey = id => 'g:' + id;

export function initialLayout(groups) {
  return {
    root: groups.flatMap(g => g.loose ? g.repos.map(r => repoKey(r.id)) : [groupKey(g.id)]),
    groups: Object.fromEntries(groups.filter(g => !g.loose).map(g =>
      [groupKey(g.id), { id:g.id, name:g.name, items:g.repos.map(r => repoKey(r.id)) }]))
  };
}

export function materialize(layout, source) {
  const repos = new Map(source.flatMap(g => g.repos.map(r => [repoKey(r.id), r])));
  const savedGroups = new Map(source.filter(g => !g.loose).map(g => [g.id,g]));
  const sections = [];
  let run = [];
  function flush() {
    if (!run.length) return;
    sections.push({id:'preview-loose:' + run[0].id, name:'未分组', expanded:true, loose:true, repos:run});
    run = [];
  }
  for (const key of layout.root) {
    const g = layout.groups[key];
    if (g) {
      flush();
      sections.push({expanded:true, ...savedGroups.get(g.id), id:g.id, name:g.name, repos:g.items.map(r => repos.get(r)).filter(Boolean)});
    } else if (repos.has(key)) run.push(repos.get(key));
  }
  flush();
  return sections;
}

export function createGroup(layout, id, input) {
  const name = input.trim();
  if (!name || name.length > 40 || Object.values(layout.groups).some(g => g.name.toLocaleLowerCase() === name.toLocaleLowerCase())) return layout;
  const key = groupKey(id);
  if (layout.groups[key]) return layout;
  return {...layout, root:[...layout.root,key], groups:{...layout.groups,[key]:{id,name,items:[]}}};
}

export function moveItems(layout, picked, target, place) {
  if (!['before','after','inside'].includes(place)) return layout;
  const selected = new Set(picked);
  if (selected.has(target)) return layout;
  const lists = [[null,layout.root], ...Object.entries(layout.groups).map(([key,g]) => [key,g.items])];
  const containing = lists.find(([,items]) => items.includes(target));
  if (!containing) return layout;
  const ordered = layout.root.flatMap(key => [key,...(layout.groups[key]?.items ?? [])]).filter(key => selected.has(key));
  const destination = place === 'inside' ? target : containing[0];
  if (!ordered.length || (place === 'inside' && !layout.groups[target]) || (destination && ordered.some(k => layout.groups[k]))) return layout;
  const root = layout.root.filter(key => !selected.has(key));
  const groups = Object.fromEntries(Object.entries(layout.groups).map(([key,g]) => [key,{...g,items:g.items.filter(r => !selected.has(r))}]));
  const list = destination ? groups[destination].items : root;
  const index = place === 'inside' ? list.length : list.indexOf(target) + Number(place === 'after');
  list.splice(index,0,...ordered);
  if (root.every((k,i) => k === layout.root[i]) && root.length === layout.root.length &&
      Object.keys(groups).every(k => groups[k].items.length === layout.groups[k].items.length && groups[k].items.every((r,i) => r === layout.groups[k].items[i]))) return layout;
  return {root,groups};
}

// Incorporate newly registered/imported repositories without reordering the user's board.
export function reconcileLayout(saved, source) {
  if (!saved) return initialLayout(source);
  const seed = initialLayout(source);
  const liveRepos = new Set([...seed.root.filter(k => k.startsWith('r:')), ...Object.values(seed.groups).flatMap(g => g.items)]);
  const placed = new Set();
  const keep = k => {
    if (!liveRepos.has(k) || placed.has(k)) return false;
    placed.add(k); return true;
  };
  const root = saved.root.filter(k => saved.groups[k] ? !placed.has(k) && !!placed.add(k) : keep(k));
  const groups = Object.fromEntries(root.filter(k => saved.groups[k]).map(k => [k,{...saved.groups[k],items:saved.groups[k].items.filter(keep)}]));
  for (const key of seed.root) {
    const g = seed.groups[key];
    if (g) {
      if (!groups[key]) { root.push(key); groups[key] = {...g,items:[]}; }
      groups[key].items.push(...g.items.filter(keep));
    } else if (keep(key)) root.push(key);
  }
  return {root,groups};
}
