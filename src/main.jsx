import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Alert, Button, ConfigProvider, Drawer, Dropdown, Empty, Input, Modal, Popover, Table, theme } from 'antd';
import {
  AppstoreOutlined, BranchesOutlined, CheckCircleOutlined, CodeOutlined, DownOutlined,
  WarningOutlined, ExportOutlined, FolderOpenOutlined, FolderFilled, InfoCircleOutlined, MoonOutlined, ReloadOutlined, RightOutlined,
  SearchOutlined, SunOutlined, SwapOutlined, EditOutlined, HomeFilled, FolderAddOutlined, HolderOutlined, PlusOutlined,
} from '@ant-design/icons';
import 'antd/dist/reset.css';
import './styles.css';
import { initialLayout, createGroup, moveItems, materialize, reconcileLayout, previewLayoutKey, localLayoutKey } from '../dev/ab-layout.mjs';

const abPreview = import.meta.env.MODE === 'ab';
if (abPreview) {
  void import('../dev/ab-preview.css');
}
const egoPreview = import.meta.env.DEV && import.meta.env.MODE === 'ego';
const browserPreview = abPreview || egoPreview;
const canOrganize = abPreview || !browserPreview;
const fixtureCase = abPreview ? new URLSearchParams(location.search).get('qa') : null;
const layoutKey = abPreview ? previewLayoutKey + '-taste-lab' + (fixtureCase ? ':' + fixtureCase : '') : localLayoutKey;
if (canOrganize) {
  void import('../dev/design-review.css');
  void import('./organizer.css');
  void import('./polish.css');
}
const api = abPreview ? {
  async snapshot(force) { return (await import('../dev/ab-fixture.mjs')).fixtureAPI.snapshot(force); },
  async open() { return { ok: false, message: '这是样例预览，不启动本机应用' }; },
} : window.gitBoard ?? (egoPreview ? {
  async snapshot(force) {
    const token = document.querySelector('meta[name="gitboard-preview-token"]')?.content;
    const response = await fetch('/__gitboard_preview/snapshot?refresh=' + (force ? '1' : '0'), {
      headers: { 'X-GitBoard-Preview': token ?? '' }, cache: 'no-store',
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || '浏览器预览无法读取仓库配置');
    return data;
  },
  async open() { return { ok: false, message: '浏览器预览不能启动系统应用，请在 Electron 中打开' }; },
} : undefined);
const number = new Intl.NumberFormat('zh-CN');
const relative = new Intl.RelativeTimeFormat('zh-CN', { numeric: 'auto' });
const attentionMatch = r => r.conflicts || r.lost || r.changed || r.remote;
const filters = [
  { key: 'all', name: '全部仓库', icon: AppstoreOutlined, color: 'neutral', match: () => true },
  { key: 'critical', name: '异常与失联', icon: WarningOutlined, color: 'red', match: r => r.conflicts || r.lost },
  { key: 'changes', name: '本地改动', icon: EditOutlined, color: 'orange', match: r => r.changed },
  { key: 'remote', name: '远端差异', icon: SwapOutlined, color: 'blue', match: r => r.remote },
  { key: 'clean', name: '干净', icon: CheckCircleOutlined, color: 'green', match: r => r.clean },
];

function time(date, now) {
  if (!date) return '—';
  const mins = Math.max(0, Math.floor((now - date) / 60000));
  if (mins < 1) return '刚刚';
  if (mins < 60) return relative.format(-mins, 'minute');
  if (mins < 1440) return relative.format(-Math.floor(mins / 60), 'hour');
  return relative.format(-Math.floor(mins / 1440), 'day');
}
function shortPath(path) {
  const parts = path.split('/').filter(Boolean);
  return parts.length > 3 ? '…/' + parts.slice(-3).join('/') : path;
}
function statusColor(r) {
  if (r.conflicts || r.lost || r.error || r.missing) return 'red';
  if (r.changed) return 'orange';
  if (r.remote) return 'blue';
  return 'none';
}
function treeRank(t) {
  if (t.isMain) return 0;
  if (t.conflicts || t.missing || t.error) return 1;
  if (t.staged || t.unstaged || t.untracked || t.ahead || t.behind) return 2;
  return 3;
}
function makeRows(group) {
  return group.repos.map(repo => {
    const main = repo.mainTree;
    const row = { ...repo, branch: main.branch, rowKey: repo.id };
    if (repo.trees.length > 1) row.children = [...repo.trees].sort((a, b) => treeRank(a) - treeRank(b)).map(w => ({
      ...w, rowKey: repo.id + ':' + w.path, name: w.isMain ? '主工作树' : w.path.split('/').pop() || w.path,
      tree: true, changed: w.staged + w.unstaged + w.untracked, remote: Boolean(w.ahead || w.behind),
      clean: !w.detached && !!w.upstream && !w.missing && !w.error && !w.conflicts && !w.staged && !w.unstaged && !w.untracked && !w.ahead && !w.behind,
      fetchAt: repo.fetchAt, repoId: repo.id,
    }));
    return { ...row, haystack: [row.name, row.path, row.branch, group.name, ...repo.trees.flatMap(w => [w.path, w.branch])].join('\0').toLocaleLowerCase() };
  });
}
function statusBadge([color, label, detail]) {
  return <span key={label} className={'badge ' + color} title={detail}>{color !== 'quiet' && color !== 'blue' && <i />}{label}</span>;
}
function StatusOverflow({ rowName, chips }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const trigger = useRef(null);
  function closeOnEscape(e) {
    if (e.key !== 'Escape' || !open) return;
    e.stopPropagation();
    setOpen(false);
    trigger.current?.focus();
  }
  return <div className="lab-compact-badges badges" onKeyDown={closeOnEscape}>
    {chips.slice(0, 2).map(statusBadge)}
    <Popover
      trigger="click" placement="bottomRight" open={open} onOpenChange={setOpen}
      content={<div id={panelId} className="lab-status-popover" role="region" aria-label={rowName + ' 的全部状态'}>
        <strong>全部状态</strong><div className="badges">{chips.map(statusBadge)}</div>
      </div>}
    >
      <button type="button" ref={trigger} className="lab-status-more" aria-expanded={open}
        aria-controls={open ? panelId : undefined} aria-label={'查看另外 ' + (chips.length - 2) + ' 项状态'}>
        +{chips.length - 2}
      </button>
    </Popover>
  </div>;
}
function Status({ row, previewOverflow = false }) {
  const tree = row.tree ? row : row.mainTree;
  const chips = [];
  if (row.lost || row.missing || row.error) chips.push(['red', row.tree ? (row.missing ? '目录失联' : '读取失败') : '失联 ' + row.lost]);
  if (row.conflicts) chips.push(['red', '冲突 ' + row.conflicts]);
  if (row.changed) {
    const sources = row.tree ? [row] : (row.trees ?? [tree]);
    const counts = ['staged', 'unstaged', 'untracked'].map(key =>
      sources.reduce((sum, item) => sum + (item?.[key] || 0), 0));
    const detail = ['已暂存', '未暂存', '未跟踪']
      .map((label, i) => counts[i] && label + ' ' + counts[i]).filter(Boolean).join(' · ');
    chips.push(['orange uncommitted', '未提交 ' + row.changed, detail || undefined]);
  }
  if (tree.ahead || tree.behind) chips.push(['blue', [tree.ahead ? '↑' + tree.ahead : '', tree.behind ? '↓' + tree.behind : ''].filter(Boolean).join(' ')]);
  else if (!row.tree && row.remote) chips.push(['blue', '附属差异']);
  else if (!chips.length && !tree.missing && !tree.error) {
    if (!tree.upstream) chips.push(['quiet', '无上游']);
    else if (!tree.divergent || !row.fetchAt) chips.push(['quiet', '未获取']);
  }
  const uncommitted = chips.find(([color]) => color === 'orange uncommitted');
  const others = chips.filter(chip => chip !== uncommitted);
  const summarize = previewOverflow && chips.length > 2;
  return <>
    <div className={'badges' + (summarize ? ' lab-full-badges' : '')}>
      {uncommitted && <div className="uncommitted-line">{statusBadge(uncommitted)}</div>}
      {others.map(statusBadge)}
    </div>
    {summarize && <StatusOverflow rowName={row.name} chips={chips} />}
  </>;
}
function Branch({ row }) {
  const t = row.tree ? row : row.mainTree;
  if (!row.branch || row.branch === '—') return <span className="muted">—</span>;
  const neutral = t.detached || row.branch === 'main' || row.branch === 'master';
  return <span className={'branch ' + (neutral ? 'main' : 'feature')} title={row.branch}>
    <BranchesOutlined aria-hidden="true" /><span>{row.branch}</span>
  </span>;
}
function icon(title, Icon, click, disabled = false, hint = '') {
  return <Button type="text" className="icon-button" aria-label={title} title={hint ? `${title}（${hint}）` : title} icon={<Icon />}
    disabled={disabled} onClick={click} />;
}
const checkFilter = { key: "unverified", name: "待核实", icon: InfoCircleOutlined, color: "neutral", match: r => !attentionMatch(r) && !r.clean };
const labFilters = [...filters, checkFilter];
function LabOverview({ rows, active, onChange, showUnverified }) {
  const attention = rows.filter(attentionMatch).length;
  const treeCount = rows.reduce((sum, repo) => sum + repo.trees.length, 0);
  return <section className="lab-overview" aria-label="工作区概览">
    <div className="lab-heading"><div><h1>仓库看板</h1><p>{rows.length} 个仓库 <span aria-hidden>·</span> {treeCount} 棵工作树</p></div>
      <button className="lab-attention" type="button" onClick={() => onChange('attention')} aria-pressed={active === 'attention'}>
        <strong>{String(attention).padStart(2, '0')}</strong><span>需处理</span><RightOutlined aria-hidden="true" />
      </button>
    </div>
    <nav className="lab-filters" aria-label="仓库状态筛选">
      {(showUnverified || active === checkFilter.key ? labFilters : filters).map(f => <button key={f.key} type="button" data-tone={f.color} aria-pressed={active === f.key}
        onClick={() => onChange(f.key)}><f.icon aria-hidden="true"/><span>{f.name}</span><strong>{rows.filter(f.match).length}</strong></button>)}
    </nav>
  </section>;
}
const MetricStrip = React.memo(function MetricStrip({ rows, active, onChange }) {
  return <section className="metrics" aria-label="仓库状态概览">
    {['attention', checkFilter.key].includes(active) && <button type="button" className="lab-pinned-filter" aria-pressed="true" onClick={() => onChange('all')}>{active === 'attention' ? '需处理' : '待核实'} · 清除</button>}
    {filters.map(f => {
      const count = rows.filter(f.match).length;
      return <button key={f.key} className={'metric ' + f.color + (active === f.key ? ' active' : '')} type="button"
        aria-pressed={active === f.key} aria-label={f.name + ' ' + count} onClick={() => onChange(f.key)}>
        <div className="metric-label"><span className="metric-icon" aria-hidden="true"><f.icon /></span>{f.name}</div>
        <div className="metric-bottom"><strong className={count ? '' : 'dim'}>{number.format(count)}</strong>
        <span className="meter" aria-hidden="true"><i style={{ width: (rows.length ? count / rows.length * 100 : 0) + '%' }} /></span></div>
      </button>;
    })}
  </section>;
});

function WorktreeExpandIcon({ expanded, expandable, record, onClick }) {
  if (!expandable) return record.tree ? null : <span className="chevron-placeholder" aria-hidden />;
  const title = (expanded ? '收起 ' : '展开 ') + (record.treeCount ?? record.children.length) + ' 个工作树';
  return <button type="button" className="repo-toggle" aria-expanded={expanded}
    aria-label={title} title={title} onClick={onClick}>
    <RightOutlined className="disclosure-glyph" style={{ transform: expanded ? 'rotate(90deg)' : undefined }} />
  </button>;
}
const treeComponents = { ExpandIcon: WorktreeExpandIcon };

function deletionBlock(tree) {
  if (tree.isMain) return '主工作树不可删除';
  if (tree.locked) return '工作树已锁定';
  if (tree.missing && tree.prunable && !tree.error) return null;
  if (tree.error || tree.missing) return '无法确认目录缺失';
  if (tree.detached) return '游离 HEAD（目录存在），不可删除';
  if (tree.conflicts || tree.changed) return '存在本地改动';
  return null;
}

const GroupTable = React.memo(function GroupTable({ group, opened, toggleGroup, showDetails, openExternal, terminalName, checkedAt, onDelete, organizer, polished, entryRowId }) {
  const [expanded, setExpanded] = useState(() => organizer ? [...organizer.expanded.current] : []);
  const [shownClean, setShownClean] = useState(() => new Set(organizer?.clean.current));
  const cleanMemory = organizer?.clean;
  const expandedMemory = organizer?.expanded;
  const toggleClean = useCallback(key => {
    if (cleanMemory) {
      const saved = cleanMemory.current;
      saved.has(key) ? saved.delete(key) : saved.add(key);
    }
    setShownClean(old => {
      const next = new Set(old);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, [cleanMemory]);
  const dataSource = useMemo(() => group.repos.map(repo => {
    if (!repo.children) return repo;
    const quiet = repo.children.filter(row => !row.isMain && row.clean);
    if (!quiet.length) return repo;
    const visible = repo.children.filter(row => row.isMain || !row.clean);
    const reveal = shownClean.has(repo.rowKey);
    return { ...repo, treeCount: repo.children.length, defaultTreeRows: visible.length + 1,
      children: [...visible, { rowKey: 'clean-fold:' + repo.rowKey, tree: true, cleanFold: true,
        repoKey: repo.rowKey, count: quiet.length, reveal }, ...(reveal ? quiet : [])] };
  }), [group.repos, shownClean]);
  const pending = useRef(null);
  const columns = useMemo(() => [
    {
      title: '仓库', key: 'repo', width: 242, ellipsis: true, shouldCellUpdate: (r, p) => r !== p,
      render: (_, r) => r.cleanFold ? <button type="button" className="worktree-label clean-fold-toggle"
        aria-expanded={r.reveal} aria-label={(r.reveal ? '收起' : '展开') + ' ' + r.count + ' 个干净工作树'}
        onClick={() => toggleClean(r.repoKey)}>
        <span className="tree-node" aria-hidden="true">{r.reveal ? <DownOutlined /> : <RightOutlined />}</span>
        <span className="clean-fold-text">{r.reveal ? '收起' : '展开'} {r.count} 个干净工作树</span>
      </button> : <span className={'repo-label' + (r.tree ? ' worktree-label' : '') + (r.tree && r.clean ? ' muted' : '')}>
        {r.tree
          ? <span className="tree-node" aria-hidden="true">{r.isMain
            ? <HomeFilled className="home" /> : <i className={'signal ' + statusColor(r)} />}</span>
          : <i aria-hidden className={'signal ' + statusColor(r)} />}
        {organizer && !r.tree && <span className="preview-grip" aria-label={'拖动仓库：' + r.name}
          title={organizer.enabled ? '拖动排序；⌘ 点击可多选' : '清除筛选后可拖动排序'} draggable={organizer.enabled}
          onDragStart={e => organizer.start(e, 'r:' + r.id)} onDragEnd={organizer.end}><HolderOutlined aria-hidden="true" /></span>}
        <span className="row-name" title={r.name}>{r.name}</span>
        {!r.tree && r.children && <span className="tree-count" title={r.trees.length + ' 个工作树'}>{r.trees.length} 树</span>}
      </span>,
    },
    { title: '分支', key: 'branch', width: 280, ellipsis: true, shouldCellUpdate: (r, p) => r !== p, render: (_, r) => !r.cleanFold && <Branch row={r} /> },
    { title: '最近提交 / 路径', key: 'commit', className: 'commit-col', shouldCellUpdate: (r, p) => r !== p, render: (_, r) =>
      r.cleanFold ? null : r.tree ? <span className="path" title={r.path}>{shortPath(r.path)}</span>
        : <span className="commit"><span title={r.commit.subject}>{r.commit.subject || '—'}</span><time>{time(r.commit.date, checkedAt)}</time></span> },
    { title: '状态', key: 'status', width: 168, align: 'right', shouldCellUpdate: (r, p) => r !== p, render: (_, r) => r.cleanFold ? null : !r.tree || r.isMain || egoPreview ? <Status row={r} previewOverflow={!r.tree} /> :
      <div className="tree-status-actions"><Status row={r} />
        {r.ahead > 0 && !r.missing && <span className="badge quiet" title="未推送的提交会保留在本地分支">未推送</span>}
        {!deletionBlock(r) && <Button type="text" size="small" danger aria-label={'删除工作树：' + r.name}
              disabled={abPreview} title={abPreview ? '样例预览，不会删除工作树' : undefined}
              onClick={() => onDelete(r)}>删除</Button>}
      </div> },
    { title: '操作', key: 'actions', width: 132, shouldCellUpdate: (r, p) => r !== p, render: (_, r) => {
      if (r.cleanFold) return null;
      const t = r.tree ? r : r.mainTree;
      const unavailable = t.missing || !!t.error;
      return <div className="actions">
        {icon('在 SourceTree 打开', ExportOutlined, () => openExternal(t, 'sourcetree'), unavailable, '双击行')}
        {icon('在 ' + terminalName + ' 打开', CodeOutlined, () => openExternal(t, 'terminal'), unavailable, '聚焦后按 Enter')}
        {icon('在 Finder 显示', FolderOpenOutlined, () => openExternal(t, 'finder'), unavailable, '聚焦后按 Enter')}
        {icon('查看详情', InfoCircleOutlined, () => showDetails(r), false, '聚焦后按 Enter')}
      </div>;
    }},
  ], [showDetails, openExternal, terminalName, checkedAt, toggleClean, onDelete, organizer?.enabled, organizer?.start, organizer?.end]);

  // Measure event-to-DOM mutation and next animation callback separately.
  // Neither metric is advertised as physical screen presentation time.
  const onExpand = useCallback((willOpen, row) => {
    if (expandedMemory) {
      willOpen ? expandedMemory.current.add(row.rowKey) : expandedMemory.current.delete(row.rowKey);
      if (!willOpen) cleanMemory.current.delete(row.rowKey);
    }
    pending.current = { id: row.rowKey, open: willOpen, start: performance.now() };
    setExpanded(previous => willOpen ? [...previous, row.rowKey] : previous.filter(key => key !== row.rowKey));
    if (!willOpen) setShownClean(old => {
      if (!old.has(row.rowKey)) return old;
      const next = new Set(old);
      next.delete(row.rowKey);
      return next;
    });
  }, [expandedMemory, cleanMemory]);
  React.useLayoutEffect(() => {
    const event = pending.current;
    if (!event) return;
    pending.current = null;
    const commit = performance.now() - event.start;
    requestAnimationFrame(() => {
      const samples = (window.__gitBoardDisclosure ??= []);
      samples.push({ id: event.id, open: event.open, commit, nextFrame: performance.now() - event.start });
      if (samples.length > 160) samples.splice(0, samples.length - 160);
    });
  }, [expanded]);
  const attention = group.repos.filter(r => r.lost || r.conflicts || r.changed || r.remote).length;
  const critical = group.repos.filter(r => r.lost || r.conflicts).length;
  return <section className={group.loose ? "group loose" : "group"} aria-label={group.loose && !polished ? undefined : group.name}>
    {!group.loose && <div className={organizer ? 'preview-group-heading' : undefined} {...(organizer?.target('g:' + group.id, true) ?? {})}>
    <button className="group-heading" type="button" aria-expanded={opened} onClick={() => toggleGroup(group.id)}>
      {opened ? <DownOutlined className="group-chevron" /> : <RightOutlined className="group-chevron" />}
      <FolderFilled className="group-icon" />
      <strong>{group.name}</strong><span className="count">{group.repos.length}</span>
      {!!critical && <span className="badge red">{critical} 异常</span>}
      {attention > critical && <span className="badge orange">{attention - critical} 需处理</span>}
    </button>
    {organizer && <span className="preview-grip" aria-label={'拖动分组：' + group.name}
      title={organizer.enabled ? '拖动分组排序' : '清除筛选后可拖动排序'} draggable={organizer.enabled}
      onDragStart={e => organizer.start(e, 'g:' + group.id)} onDragEnd={organizer.end}><HolderOutlined aria-hidden="true" /></span>}
    </div>}
    {group.loose && polished && <div className="preview-group-heading">
      <div className="group-heading loose-heading" role="heading" aria-level={2}>
        <span className="group-chevron" aria-hidden="true" /><FolderFilled className="group-icon loose-icon" aria-hidden="true" />
        <strong>未分组</strong><span className="count">{group.repos.length}</span>
        {!!critical && <span className="badge red">{critical} 异常</span>}
        {attention > critical && <span className="badge orange">{attention - critical} 需处理</span>}
      </div>
    </div>}
    {(group.loose || opened) && <div className={group.loose && !polished ? "loose-list" : "island"}>
      <Table rowKey="rowKey" tableLayout="fixed" columns={columns} dataSource={dataSource}
        rowClassName={r => r.cleanFold ? 'worktree-row clean-fold-row' : r.tree ? 'worktree-row' + (canOrganize && statusColor(r) !== 'none' ? ' preview-tree-' + statusColor(r) : '') : 'repo-row' } showHeader={false} pagination={false}
        onRow={r => ({
          ...(!r.tree && organizer ? {
            ...organizer.target('r:' + r.id),
            'data-preview-selected': organizer.selected.has('r:' + r.id) || undefined,
            ...(polished ? {
              tabIndex: r.rowKey === entryRowId ? 0 : -1,
              onFocus: e => {
                if (e.target !== e.currentTarget) return;
                const prior = e.currentTarget.closest('.scroll-board')?.querySelector('.repo-row[tabindex="0"]');
                if (prior && prior !== e.currentTarget) prior.tabIndex = -1;
                e.currentTarget.tabIndex = 0;
              },
              onKeyDown: e => {
                if (e.target !== e.currentTarget || e.isComposing) return;
                const row = e.currentTarget;
                if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                  const repos = Array.from(row.closest('.scroll-board').querySelectorAll('.repo-row'));
                  const next = repos[repos.indexOf(row) + (e.key === 'ArrowDown' ? 1 : -1)];
                  e.preventDefault();
                  next?.focus({ preventScroll:true });
                  next?.scrollIntoView({ block:'nearest', inline:'nearest' });
                } else if (['ArrowRight', 'ArrowLeft', ' '].includes(e.key)) {
                  const disclosure = row.querySelector('.repo-toggle');
                  if (!disclosure) return;
                  e.preventDefault();
                  const isOpen = disclosure.getAttribute('aria-expanded') === 'true';
                  if (e.key === ' ' || (e.key === 'ArrowRight' && !isOpen) || (e.key === 'ArrowLeft' && isOpen)) disclosure.click();
                } else if (e.key === 'Enter') {
                  e.preventDefault();
                  showDetails(r);
                }
              },
            } : {}),
            onClick: e => {
              if (e.target.closest?.('button,a,input,[role="button"],[draggable="true"]')) return;
              if (e.metaKey || e.ctrlKey) organizer.select('r:' + r.id);
              if (polished) e.currentTarget.focus({ preventScroll:true });
            },
          } : null),
          'data-default-tree-rows': r.defaultTreeRows ?? r.children?.length,
          onDoubleClick: e => {
            if (!r.cleanFold && !e.target.closest?.('button, a, input, [role="button"]')) {
              openExternal(r.tree ? r : r.mainTree, 'sourcetree');
            }
          },
        })}
        locale={{ emptyText: organizer ? '把仓库拖到分组标题，即可移入' : '这个分组没有仓库' }} className="board-table" components={treeComponents}
        expandable={{
          expandedRowKeys: expanded,
          onExpand,
          indentSize: 16,
        }} />
    </div>}
  </section>;
});

function App() {
  const [visual, setVisual] = useState(() => {
    if (!abPreview) return canOrganize ? 'k' : 'a';
    const requested = new URLSearchParams(location.search).get('variant');
    if (requested && /^[a-k]$/.test(requested)) return requested;
    return 'k';
  });
  const previewBoard = useRef(null);
  const anchor = useRef(null);
  function chooseVisual(next) {
    const scroll = previewBoard.current;
    if (scroll && next !== visual && (['g', 'h', 'i', 'j', 'k'].includes(next) || ['g', 'h', 'i', 'j', 'k'].includes(visual))) {
      const top = scroll.getBoundingClientRect().top;
      const first = [...scroll.querySelectorAll('tr[data-row-key]')].find(row => row.getBoundingClientRect().bottom > top);
      anchor.current = { key: first?.dataset.rowKey, offset: (first?.getBoundingClientRect().top ?? top) - top,
        bottom: scroll.scrollTop > 0 && scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop <= 1 };
    }
    setVisual(next);
  }
  React.useLayoutEffect(() => {
    const saved = anchor.current;
    anchor.current = null;
    const scroll = previewBoard.current;
    if (!saved || !scroll) return;
    if (saved.bottom) scroll.scrollTop = scroll.scrollHeight;
    else if (saved.key) {
      const row = scroll.querySelector('tr[data-row-key="' + CSS.escape(saved.key) + '"]');
      if (row) scroll.scrollTop += row.getBoundingClientRect().top - scroll.getBoundingClientRect().top - saved.offset;
    }
  }, [visual]);
  const [board, setBoard] = useState(null);
  const [layout, setLayout] = useState(() => {
    if (!canOrganize) return null;
    try {
      const saved = JSON.parse(localStorage.getItem(layoutKey));
      return saved && Array.isArray(saved.root) && saved.groups && Object.values(saved.groups).every(g => Array.isArray(g.items)) ? saved : null;
    } catch { return null; }
  });
  const [newGroup, setNewGroup] = useState(null);
  const [groupError, setGroupError] = useState('');
  const [picked, setPicked] = useState(() => new Set());
  const expandedMemory = useRef(new Set());
  const cleanMemory = useRef(new Set());
  const activeDrag = useRef(null);
  const dropMark = useRef(null);
  const newGroupId = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('all');
  const [query, setQuery] = useState('');
  const [term, setTerm] = useState('');
  const [closed, setClosed] = useState(() => new Set());
  const [selected, setSelected] = useState(null);
  const [notice, setNotice] = useState(null);
  const [remoteBusy, setRemoteBusy] = useState(false);
  const [manualFetchConfirm, setManualFetchConfirm] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(null);
  const [deletePlan, setDeletePlan] = useState(null);
  const [inspectingDelete, setInspectingDelete] = useState(false);
  const [planRevision, setPlanRevision] = useState(0);
  const requestDelete = useCallback(tree => {
    setDeleteError(null);
    setDeletePlan(null);
    setDeleteTarget(tree);
  }, []);
  useEffect(() => {
    if (!deleteTarget) return;
    let cancelled = false;
    setInspectingDelete(true);
    api.inspectWorktreeRemoval(deleteTarget.repoId, deleteTarget.path, deleteTarget.missing)
      .then(result => {
        if (cancelled) return;
        if (result.ok && result.plan?.token) setDeletePlan(result.plan);
        else setDeleteError(result.ok ? { message: '无法读取完整删除清单，未删除。' } : result);
      })
      .catch(() => {
        if (!cancelled) setDeleteError({ message: '无法读取删除清单，未删除。' });
      })
      .finally(() => { if (!cancelled) setInspectingDelete(false); });
    return () => { cancelled = true; };
  }, [deleteTarget, planRevision]);
  const inspectAgain = () => {
    setDeleteError(null);
    setDeletePlan(null);
    setPlanRevision(current => current + 1);
  };
  const deleteWorktree = async () => {
    if (!deleteTarget || !deletePlan || inspectingDelete || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const result = await api.removeWorktree(deleteTarget.repoId, deleteTarget.path, deleteTarget.missing, deletePlan.token);
      if (!result.ok) {
        setDeleteError(result);
        setDeletePlan(null);
        if (result.planChanged) setPlanRevision(current => current + 1);
        return;
      }
      if (result.data) setBoard(result.data);
      else await refresh(true);
      setDeleteTarget(null);
      setDeletePlan(null);
      setNotice({ message: result.message });
    } catch {
      setDeletePlan(null);
      setDeleteError({ message: '无法确认删除结果，请刷新后检查工作树。' });
    } finally { setDeleting(false); }
  };
  const remoteAuto = board?.remote?.auto === true;
  const remoteInterval = board?.remote?.intervalMinutes ?? 15;
  const [terminalOverride, setTerminalOverride] = useState(() => localStorage.getItem('gitboard-terminal') || 'inherit');
  const terminalOptions = board?.terminal?.options || [];
  const selectedTerminal = terminalOptions.find(item => item.id === terminalOverride);
  const effectiveOverride = terminalOverride === 'auto' ? 'auto' : (selectedTerminal?.id || 'inherit');
  const activeTerminal = terminalOverride === 'auto'
    ? terminalOptions.find(option => option.id !== 'custom')
    : board?.terminal?.active;
  const terminalName = selectedTerminal?.label || activeTerminal?.label || 'Terminal';
  const [dark, setDark] = useState(() => {
    const stored = localStorage.getItem('gitboard-theme');
    return stored ? stored === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  });
  const search = useRef(null);
  const openExternal = useCallback(async (tree, target) => {
    if (tree.missing || tree.error) {
      setNotice({ error: true, message: '当前目录不可用，请刷新本地状态' });
      return;
    }
    try {
      const result = await api.open(tree.path, target, effectiveOverride);
      setNotice(result?.ok ? (target === 'sourcetree'
        ? { message: '已交给 SourceTree 打开' }
        : target === 'terminal' ? { message: '已交给 ' + result.terminal + ' 打开' }
        : result.client ? { message: '已交给 ' + result.client + ' 打开' } : null)
        : { error: true, message: result?.message || '无法打开这个目录' });
    } catch {
      setNotice({ error: true, message: '打开失败，请重试' });
    }
  }, [effectiveOverride]);
  useEffect(() => {
    if (!notice) return;
    const timeout = setTimeout(() => setNotice(null), 4500);
    return () => clearTimeout(timeout);
  }, [notice]);
  const refresh = useCallback(async (force = true) => {
    setBusy(true);
    try {
      const result = await api.snapshot(force);
      setBoard(result);
      if (!force) setClosed(new Set(result.groups.filter(g => !g.expanded).map(g => g.id)));
      setError('');
    } catch (e) {
      setError(e?.message?.split('Error: ').at(-1) || '无法读取仓库配置');
    } finally { setBusy(false); }
  }, []);

  useEffect(() => { void refresh(false); }, [refresh]);
  useEffect(() => api?.onRemoteResult?.(({ data, fetched, skipped, failed }) => {
    setBoard(data);
    setNotice({ error: failed > 0, message: `远端获取：${fetched} 成功${skipped ? `，${skipped} 无远端` : ''}${failed ? `，${failed} 失败` : ''}` });
  }), []);
  const remoteAction = useCallback(async key => {
    if (browserPreview || !board) return;
    if (key === "fetch") { setManualFetchConfirm(true); return; }
    try {
      const mode = await api.setRemoteMode(key === 'auto');
      setBoard(current => ({ ...current, remote: mode }));
      setNotice({ message: mode.auto ? `每 ${mode.intervalMinutes} 分钟获取远端` : '已切换为手动获取' });
    } catch { setNotice({ error: true, message: '无法保存远端获取设置' }); }
  }, [board]);
  const fetchNow = useCallback(async () => {
    setManualFetchConfirm(false);
    setRemoteBusy(true);
    try { await api.fetchRemote(); }
    catch { setNotice({ error: true, message: '远端获取失败，请重试' }); }
    finally { setRemoteBusy(false); }
  }, []);

  useEffect(() => {
    if (!query) { setTerm(''); return; }
    const id = setTimeout(() => setTerm(query.trim().toLocaleLowerCase()), 120);
    return () => clearTimeout(id);
  }, [query]);
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    localStorage.setItem('gitboard-theme', dark ? 'dark' : 'light');
  }, [dark]);
  useEffect(() => {
    function onKey(e) {
      if (e.defaultPrevented || e.isComposing) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        search.current?.focus({ cursor: 'all' });
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'r') { e.preventDefault(); void refresh(); }
      if (e.key === 'Escape' && !selected && newGroup === null) { setQuery(''); setStatus('all'); }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [refresh, selected, newGroup]);
  const source = board?.groups;
  const activeLayout = useMemo(() => canOrganize && source ? (abPreview ? layout ?? initialLayout(source) : reconcileLayout(layout, source)) : null, [source, layout]);
  useEffect(() => {
    if (!canOrganize || !layout) return;
    try { localStorage.setItem(layoutKey, JSON.stringify(layout)); } catch {}
  }, [layout]);
  React.useLayoutEffect(() => {
    if (!newGroupId.current) return;
    const el = previewBoard.current?.querySelector('[data-preview-target="g:' + CSS.escape(newGroupId.current) + '"]');
    if (el) { el.scrollIntoView({ block:'nearest' }); newGroupId.current = null; }
  }, [layout, status, term]);
  const stopDrag = useCallback(() => {
    activeDrag.current = null;
    dropMark.current?.removeAttribute('data-preview-drop');
    dropMark.current = null;
  }, []);
  const startDrag = useCallback((e, key) => {
    if (!activeLayout || status !== 'all' || term || query) { e.preventDefault(); return; }
    activeDrag.current = picked.has(key) ? [...picked] : [key];
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', 'gitboard-preview-order');
  }, [activeLayout, status, term, query, picked]);
  const selectForDrag = useCallback(key => {
    setPicked(old => {
      const next = new Set(old);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });
  }, []);
  const enabled = status === 'all' && !term && !query;
  const organizer = canOrganize && activeLayout ? {
    enabled, expanded: expandedMemory, clean: cleanMemory, selected: picked, select: selectForDrag,
    start: startDrag, end: stopDrag,
    target(key, isGroup = false) {
      const position = e => {
        const rect = e.currentTarget.getBoundingClientRect();
        const fraction = (e.clientY - rect.top) / rect.height;
        const reposOnly = activeDrag.current?.every(k => k.startsWith('r:'));
        return isGroup && reposOnly && fraction > .26 && fraction < .74 ? 'inside' : fraction < .5 ? 'before' : 'after';
      };
      const allowed = () => activeDrag.current && !activeDrag.current.includes(key) &&
        (activeDrag.current.every(k => k.startsWith('r:')) || isGroup || activeLayout.root.includes(key));
      return {
        'data-preview-target': key,
        onDragOver(e) {
          if (!enabled || !allowed()) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          const node = e.currentTarget;
          if (dropMark.current !== node) dropMark.current?.removeAttribute('data-preview-drop');
          dropMark.current = node;
          node.dataset.previewDrop = position(e);
        },
        onDragLeave(e) {
          if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
          if (dropMark.current === e.currentTarget) {
            dropMark.current.removeAttribute('data-preview-drop');
            dropMark.current = null;
          }
        },
        onDrop(e) {
          if (!enabled || !allowed()) return;
          e.preventDefault();
          const next = moveItems(activeLayout, activeDrag.current, key, position(e));
          stopDrag();
          if (next !== activeLayout) {
            setLayout(next);
            setPicked(new Set());
            setNotice({ message:abPreview ? '已保存样例顺序' : '已保存排列顺序' });
          }
        },
      };
    },
  } : null;
  const addRepository = async () => {
    try {
      const result = await api.addRepository();
      if (result.canceled) return;
      if (!result.ok) { setNotice({error:true, message:result.message}); return; }
      setStatus('all'); setQuery(''); setTerm(''); setBoard(result.data);
      setNotice({message:'已添加仓库'});
    } catch { setNotice({error:true, message:'添加仓库失败，请重试'}); }
  };
  const addGroup = () => {
    if (!activeLayout) return;
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2,'0')).join('');
    const next = createGroup(activeLayout, id, newGroup ?? '');
    if (next === activeLayout) { setGroupError('请输入不重复的分组名称（1–40 字）'); return; }
    newGroupId.current = id;
    setStatus('all');
    setQuery('');
    setTerm('');
    setLayout(next);
    setNewGroup(null);
  };
  const groups = useMemo(() => {
    const ordered = canOrganize && activeLayout ? materialize(activeLayout, source) : source || [];
    return ordered.map(g => ({ ...g, repos: makeRows(g) }));
  }, [source, activeLayout]);
  const allRows = useMemo(() => groups.flatMap(g => g.repos), [groups]);
  const visible = useMemo(() => {
    if (status === 'all' && !term) return groups;
    const f = status === 'attention' ? { match: r => r.conflicts || r.lost || r.changed || r.remote } : (labFilters.find(f => f.key === status) ?? filters[0]);
    return groups.map(g => ({ ...g, repos: g.repos.filter(r => f.match(r) && (!term || r.haystack.includes(term))) }))
      .filter(g => g.repos.length);
  }, [groups, status, term]);
  const entryRowId = visible.find(g => (g.loose || !closed.has(g.id)) && g.repos.length)?.repos[0]?.rowKey;
  const toggle = useCallback(id => setClosed(old => { const next = new Set(old); next.has(id) ? next.delete(id) : next.add(id); return next; }), []);
  const tokens = useMemo(() => ({
    algorithm: dark ? theme.darkAlgorithm : theme.defaultAlgorithm,
    token: { colorPrimary: '#2563eb', borderRadius: 10, colorText: dark ? '#edf3fb' : '#0f172a',
      colorBorder: dark ? '#303948' : '#d8e0ea', colorBgContainer: dark ? '#161a22' : '#ffffff',
      colorBgElevated: dark ? '#1b2330' : '#ffffff', colorTextPlaceholder: dark ? '#8799af' : '#627085',
      fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif' },
    components: { Table: { cellPaddingBlock: 10, cellPaddingInline: 10, rowHoverBg: dark ? '#242c3a' : '#f4f7fc' } },
  }), [dark]);

  return <ConfigProvider theme={tokens} wave={{ disabled: true }}>
    <main className="window" data-ab={canOrganize ? visual : undefined}>
      <header className="window-bar">
        <div className="window-title">GitBoard</div>
        {abPreview && <div className="ab-switch" role="group" aria-label="视觉版本">
          {[
            ['a', '现版'], ['b', '减法'], ['c', ''], ['d', ''], ['e', ''], ['f', ''], ['g', ''], ['h', ''], ['i', '对照'], ['j', '对位'], ['k', '精读'],
          ].map(([key, label]) => <button key={key} type="button" aria-pressed={visual === key}
              aria-label={[key.toUpperCase(), label].filter(Boolean).join(' ')} title={[key.toUpperCase(), label].filter(Boolean).join(' ')}
              onClick={() => chooseVisual(key)}>
              {key.toUpperCase()}{label && <span className="ab-variant-label"> {label}</span>}
            </button>)}
        </div>}
        <div className="window-tools">
          <Input ref={search} aria-label="搜索仓库、分组、路径或分支" className="search" prefix={<SearchOutlined />} suffix={<kbd>⌘ F</kbd>}
            placeholder="搜索仓库、分组或分支" value={query} allowClear onChange={e => setQuery(e.target.value)} />
          <Button className="local-refresh" icon={<ReloadOutlined />} loading={busy} onClick={() => void refresh()} aria-label="刷新本地">刷新本地</Button>
          {abPreview && !!board && <Button className="remote-mode" disabled title="样例预览不获取远端">
            <span>远端获取</span><span className="remote-mode-value">手动</span><DownOutlined aria-hidden="true" />
          </Button>}
          {!!board && !browserPreview && <Dropdown trigger={['click']} menu={{
            selectable: true, selectedKeys: [remoteAuto ? 'auto' : 'manual'],
            items: [
              { key: 'manual', label: '手动获取', title: '仅在你点击立即获取时运行' },
              { key: 'auto', label: '自动获取（每 ' + remoteInterval + ' 分钟）', title: '仅在 GitBoard 运行时' },
              { type: 'divider' },
              { key: 'fetch', label: '立即获取全部远端…', disabled: remoteBusy },
            ],
            onClick: ({ key }) => void remoteAction(key),
          }}>
            <Button className="remote-mode" loading={remoteBusy} aria-haspopup="menu"
              title={remoteAuto ? 'GitBoard 运行时每 ' + remoteInterval + ' 分钟获取' : '仅在你点击立即获取时运行'}
              aria-label={'远端获取：' + (remoteAuto ? '自动' : '手动')}>
              <span>远端获取</span>
              <span className="remote-mode-value" data-auto={remoteAuto}>
                {remoteAuto ? '自动 · ' + remoteInterval + ' 分钟' : '手动'}
              </span>
              <DownOutlined aria-hidden="true" />
            </Button>
          </Dropdown>}
          {organizer && !browserPreview && icon('添加仓库', PlusOutlined, () => void addRepository())}
          {organizer && icon('新建分组', FolderAddOutlined, () => { setGroupError(''); setNewGroup(''); })}
          {icon(dark ? '浅色模式' : '深色模式', dark ? SunOutlined : MoonOutlined, () => setDark(d => !d))}
        </div>
      </header>
      <div className="overview">
        {visual === 'j' || visual === 'k' ? <LabOverview rows={allRows} active={status} onChange={setStatus} showUnverified={visual === 'k'} /> : <MetricStrip rows={allRows} active={status} onChange={setStatus} />}
      </div>
      <div className="scroll-board" ref={canOrganize ? previewBoard : undefined} aria-label="Git 仓库清单">
        {error && <Alert type="error" showIcon title={error} action={<Button size="small" onClick={() => void refresh()}>重试</Button>} />}
        {!error && !board && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="读取本地仓库…" />}
        {!!board && !allRows.length && !browserPreview && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="还没有仓库">
          <Button type="primary" onClick={() => void addRepository()}>添加本地 Git 仓库</Button>
        </Empty>}
        {!!board && !visible.length && (browserPreview || !!allRows.length) && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={allRows.length ? '没有符合当前条件的仓库' : '还没有仓库'}>
          {!!allRows.length && <Button onClick={() => { setStatus('all'); setQuery(''); }}>清除筛选</Button>}
        </Empty>}
        {visible.map(g => <GroupTable key={g.id} group={g} opened={!closed.has(g.id)} toggleGroup={toggle} showDetails={setSelected} openExternal={openExternal} terminalName={terminalName} checkedAt={board.checkedAt} onDelete={requestDelete} organizer={organizer} polished={visual === 'k'} entryRowId={entryRowId} />)}
      </div>
      <footer className="footer">
        <span>{board ? '上次检查 ' + new Date(board.checkedAt).toLocaleTimeString('zh-CN', { hour12: false }) : '尚未检查'}</span>
        <span className={notice?.error ? 'footer-notice error' : 'footer-notice'} role="status">
          {notice?.message || (abPreview ? 'A/B 预览 · 仅样例数据' : browserPreview ? 'Ego 调试预览 · 仅本机只读' : '')}
        </span>
        {!!board && <Dropdown trigger={['click']} menu={{
          selectable: true, selectedKeys: [effectiveOverride],
          items: [{ key: 'auto', label: '自动检测' }, { type: 'divider' },
            ...terminalOptions.map(({ id, label }) => ({ key: id, label }))],
          onClick: ({ key }) => { setTerminalOverride(key); localStorage.setItem('gitboard-terminal', key); },
        }}>
          <Button size="small" type="text" className="footer-terminal" icon={<CodeOutlined />}
            aria-label={'默认终端：' + terminalName}>终端：{terminalName} <DownOutlined /></Button>
        </Dropdown>}
      </footer>
      {canOrganize && <Modal open={newGroup !== null} title="新建分组" onCancel={() => setNewGroup(null)}
        destroyOnHidden okText="新建" cancelText="取消" onOk={addGroup} okButtonProps={{ disabled: !newGroup?.trim() }}>
        <Input aria-label="分组名称" autoFocus maxLength={40} placeholder="分组名称" value={newGroup ?? ''}
          onChange={e => { setNewGroup(e.target.value); setGroupError(''); }} onPressEnter={addGroup} />
        {groupError && <div className="preview-group-error" role="alert">{groupError}</div>}
      </Modal>}
      <Modal open={manualFetchConfirm} title="获取全部仓库的远端更新？" onCancel={() => setManualFetchConfirm(false)}
        okText="获取远端" cancelText="取消" onOk={() => void fetchNow()}>
        只执行 Fetch，更新远端引用，不合并提交、不切换分支。
      </Modal>
      <Modal open={!!deleteTarget} title={deleteTarget?.missing ? '删除失联的工作树？' : '删除工作树？'}
        confirmLoading={deleting} okButtonProps={{ danger: true, disabled: !deletePlan || inspectingDelete }}
        okText="删除工作树" cancelText="取消" closable={!deleting} mask={{ closable: !deleting }} keyboard={!deleting}
        onCancel={() => { if (!deleting) setDeleteTarget(null); }} onOk={() => void deleteWorktree()}>
        {deleteTarget && <><p className="details-path">{deleteTarget.path}</p>
          <p>{deleteTarget.missing
            ? '确认目录确实不存在后，只清理这一条 Git 工作树登记，不会删除分支或其他工作树。'
            : '删除整个工作目录及其 Git 登记。保留本地分支和所有已提交的改动，不检查远端。'}</p>
          {inspectingDelete && <p role="status">正在读取删除清单…</p>}
          {deletePlan && !deleteTarget.missing && <section className="delete-plan" aria-label="删除清单">
            <strong>也会一起删除的本地内容</strong>
            {deletePlan.items.length ? <>
              <p>以下内容没有保存在 Git 中。目录包括里面的所有文件；链接只移除链接本身。</p>
              <ul className="delete-affected-paths" aria-label="随工作树删除的路径">
                {deletePlan.items.map(({ path, kind }, index) => <li key={index}>
                  <code>{path}</code> <span className="muted">{kind === 'link' ? '（链接）' : kind === 'directory' ? '（整个目录）' : '（文件）'}</span>
                </li>)}
              </ul>
            </> : <p>没有被 Git 忽略的额外文件或目录。</p>}
          </section>}
          {deleteError && <Alert type={deleteError.planChanged ? 'warning' : 'error'} showIcon
            title={deleteError.dirty ? '未删除：' + deleteError.message : deleteError.message}
            description={deleteError.dirty && <>
              <p>先处理未提交的内容，再重新检查。</p>
              {deleteError.dirty.paths?.length > 0 && <ul className="delete-affected-paths" aria-label="阻止删除的路径">
                {deleteError.dirty.paths.map((path, index) => <li key={index}><code>{path}</code></li>)}
              </ul>}
            </>}
            action={!deletePlan && !inspectingDelete && <Button size="small" onClick={inspectAgain}>重新检查</Button>} />}</>}
      </Modal>
      <Drawer title={selected?.name ?? '详细信息'} open={!!selected} onClose={() => setSelected(null)} size={360}>
        {selected && <div className="details">
          <div className="details-path">{selected.path}</div>
          <div className="details-actions">
            <Dropdown trigger={['click']} menu={{
              items: (board?.gitClients || []).map(client => ({
                key: client.id, label: client.installed ? client.label : client.label + '（未安装）',
                disabled: !client.installed,
              })),
              onClick: ({ key }) => openExternal(selected.tree ? selected : selected.mainTree, key),
            }}>
              <Button size="small" icon={<ExportOutlined />}>用 Git 客户端打开 <DownOutlined /></Button>
            </Dropdown>
            <Button size="small" icon={<CodeOutlined />} onClick={() => openExternal(selected.tree ? selected : selected.mainTree, 'terminal')}>在 {terminalName} 打开</Button>
            <Button size="small" onClick={() => navigator.clipboard.writeText(selected.path)}>复制完整路径</Button>
          </div>
          <section><h3>当前分支</h3><Branch row={selected} /></section>
          <section><h3>状态</h3><Status row={selected} /></section>
          {!selected.tree && <><section><h3>最近提交</h3>{selected.commit.subject || '没有提交信息'}</section>
          <section><h3>工作树 · {selected.trees.length}</h3>
            {selected.trees.map(t => <div className="details-tree" key={t.path}><span>{t.isMain ? '主工作树' : t.path.split('/').pop()}</span><code>{t.branch}</code></div>)}
          </section></>}
          <section><h3>远端引用</h3><p className="muted">领先 / 落后基于已读取的本地上游引用，不代表实时远端。</p></section>
        </div>}
      </Drawer>
    </main>
  </ConfigProvider>;
}
createRoot(document.getElementById('root')).render(<App />);
