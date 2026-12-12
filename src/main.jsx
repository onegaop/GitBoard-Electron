import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Alert, Button, ConfigProvider, Drawer, Dropdown, Empty, Input, Modal, Popover, Table, theme } from 'antd';
import {
  AppstoreOutlined, BranchesOutlined, CheckCircleOutlined, CodeOutlined, CopyOutlined, DownOutlined,
  WarningOutlined, ExportOutlined, FolderOpenOutlined, FolderFilled, InfoCircleOutlined, MoonOutlined, ReloadOutlined, RightOutlined,
  SearchOutlined, SunOutlined, SwapOutlined, EditOutlined, HomeFilled, FolderAddOutlined, HolderOutlined, PlusOutlined,
} from '@ant-design/icons';
import 'antd/dist/reset.css';
import './styles.css';
import './desktop-workbench.css';
import { BoardPreview, BranchNotice, BranchTools, branchSymbol } from './desktop-branch.jsx';
import { DesktopGlyph, desktopIcons } from './workbench-glyphs.jsx';
import { deletionBlock, formatRepositoryOverview, formatWorktreeOverview } from './worktree-overview.mjs';
import { initialLayout, createGroup, moveItems, materialize, reconcileLayout, previewLayoutKey, localLayoutKey } from '../dev/ab-layout.mjs';

const abPreview = import.meta.env.MODE === 'ab';
if (abPreview) {
  void import('../dev/ab-preview.css');
}
const egoPreview = import.meta.env.DEV && import.meta.env.MODE === 'ego';
const browserPreview = abPreview || egoPreview;
const canOrganize = abPreview || !browserPreview;
const desktopWorkbench = !browserPreview && Boolean(window.gitBoard);
const systemTheme = matchMedia('(prefers-color-scheme: dark)');
const appearanceOptions = [
  { key: 'system', label: '跟随系统', glyph: 'system' },
  { key: 'light', label: '浅色', glyph: 'sun' },
  { key: 'dark', label: '深色', glyph: 'moon' },
];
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
const aliasesKey = 'gitboard-repository-aliases-v1';
function readAliases() {
  try {
    const saved = JSON.parse(localStorage.getItem(aliasesKey));
    return new Map(Object.entries(saved ?? {}).filter(([, value]) => typeof value === 'string' && value.trim()));
  } catch { return new Map(); }
}

function makeRows(group, aliases) {
  return group.repos.map(repo => {
    const main = repo.mainTree;
    const row = { ...repo, alias: aliases.get(String(repo.id)), branch: main.branch, rowKey: repo.id };
    if (repo.trees.length > 1) row.children = [...repo.trees].sort((a, b) => treeRank(a) - treeRank(b)).map(w => ({
      ...w, rowKey: repo.id + ':' + w.path, name: w.isMain ? '主工作树' : w.path.split('/').pop() || w.path,
      tree: true, changed: w.staged + w.unstaged + w.untracked, remote: Boolean(w.ahead || w.behind),
      clean: !w.detached && !!w.upstream && !w.missing && !w.error && !w.conflicts && !w.staged && !w.unstaged && !w.untracked && !w.ahead && !w.behind,
      fetchAt: repo.fetchAt, repoId: repo.id,
    }));
    return { ...row, haystack: [row.alias, row.name, row.path, row.branch, group.name, ...repo.trees.flatMap(w => [w.path, w.branch])].join('\0').toLocaleLowerCase() };
  });
}
function statusBadge([color, label, detail]) {
  if (desktopWorkbench) {
    const count = label.match(/^(.+) (\d+)$/);
    return <span key={label} className={'badge desktop-status ' + color} title={detail}>
      {color === 'red' && <DesktopGlyph name="alert" />}
      {count ? <><span>{count[1]}</span> <b>{count[2]}</b></> : label}
    </span>;
  }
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
function ChangeCounts({ items }) {
  return <dl className="change-counts">
    {items.map(({ label, count }) => <div key={label} data-zero={!count || undefined}>
      <dt>{label}</dt><dd>{count}</dd>
    </div>)}
  </dl>;
}

function Status({ row, previewOverflow = false, detail = false }) {
  const tree = row.tree ? row : row.mainTree;
  const chips = [];
  let breakdown;
  if (row.lost || row.missing || row.error) chips.push(['red', row.tree ? (row.missing ? '目录失联' : '读取失败') : '失联 ' + row.lost]);
  if (row.conflicts) chips.push(['red', '冲突 ' + row.conflicts]);
  if (row.changed) {
    const sources = row.tree ? [row] : (row.trees ?? [tree]);
    const counts = ['staged', 'unstaged', 'untracked'].map(key =>
      sources.reduce((sum, item) => sum + (item?.[key] || 0), 0));
    breakdown = ['已暂存', '未暂存', '未跟踪'].map((label, i) => ({ label, count: counts[i] }));
    const description = breakdown.filter(item => item.count)
      .map(item => item.label + ' ' + item.count).join(' · ');
    chips.push(['orange uncommitted', '未提交 ' + row.changed, description || undefined]);
  }
  if (tree.ahead || tree.behind) chips.push(['blue', [tree.ahead ? '↑' + tree.ahead : '', tree.behind ? '↓' + tree.behind : ''].filter(Boolean).join(' ')]);
  else if (!row.tree && row.remote) chips.push(['blue', '附属差异']);
  else if (!chips.length && !tree.missing && !tree.error) {
    if (!tree.upstream) chips.push(['quiet', '无上游']);
    else if (!tree.divergent || !row.fetchAt) chips.push(['quiet', '未获取']);
  }
  if (desktopWorkbench) {
    if (previewOverflow && chips.length > 2) return <StatusOverflow rowName={row.alias || row.name} chips={chips} />;
    if (!chips.length && detail) return <span className="muted">无本地改动</span>;
    return <>
      <div className="badges">{chips.map(chip => {
        if (detail || !breakdown || chip[0] !== 'orange uncommitted') return statusBadge(chip);
        return <BoardPreview key={chip[1]} placement="topRight"
          content={<div className="change-preview">
            <strong>{row.name}</strong>
            {row.tree ? <span>当前工作树</span> :
              row.trees?.length > 1 && <span>全部 {row.trees.length} 棵工作树</span>}
            {!row.tree && row.trees?.length > 1 && <ul className="change-sources">
              {row.trees.slice(0, 5).map(t => <li key={t.path}>
                <span>{t.isMain ? '主工作树' : t.path.split('/').pop()}</span>
                <b>{t.missing || t.error ? '未读取' : t.staged + t.unstaged + t.untracked}</b>
              </li>)}
              {row.trees.length > 5 && <li>其余 {row.trees.length - 5} 棵请查看详情</li>}
            </ul>}
            <ChangeCounts items={breakdown} />
          </div>}>
          {statusBadge(chip.slice(0, 2))}
        </BoardPreview>;
      })}</div>
      {detail && breakdown && <ChangeCounts items={breakdown} />}
    </>;
  }
  const uncommitted = chips.find(([color]) => color === 'orange uncommitted');
  const others = chips.filter(chip => chip !== uncommitted);
  const summarize = previewOverflow && chips.length > 2;
  return <>
    <div className={'badges' + (summarize ? ' lab-full-badges' : '')}>
      {uncommitted && <div className="uncommitted-line">{statusBadge(uncommitted)}</div>}
      {others.map(statusBadge)}
    </div>
    {summarize && <StatusOverflow rowName={row.alias || row.name} chips={chips} />}
  </>;
}
// Table cells are memoized independently of search. Match against the entire
// branch so a query spanning the namespace and ticket keeps both text styles.
const BoardQuery = React.createContext('');
function SearchHit({ text, start = 0, end = text.length }) {
  const query = React.useContext(BoardQuery);
  const index = query ? text.toLocaleLowerCase().indexOf(query) : -1;
  const from = Math.max(index, start);
  const to = Math.min(index + query.length, end);
  if (index < 0 || from >= to) return text.slice(start, end);
  return <>{text.slice(start, from)}<mark>{text.slice(from, to)}</mark>{text.slice(to, end)}</>;
}

function Branch({ row, onRead, checkedAt, full = false }) {
  const t = row.tree ? row : row.mainTree;
  if (!row.branch || row.branch === '—') return <span className="muted">—</span>;
  const neutral = t.detached || row.branch === 'main' || row.branch === 'master';
  const className = 'branch ' + (neutral ? 'main' : 'feature') + (full ? ' branch-full' : '');
  const slash = !neutral && desktopWorkbench ? row.branch.indexOf('/') : -1;
  const suffix = row.branch.slice(slash + 1);
  // Keep issue IDs together when a narrow window wraps a feature branch.
  const ticket = desktopWorkbench && suffix.match(/^[A-Z][A-Z0-9]{1,10}-\d{1,10}(?=[-_/]|$)/)?.[0];
  const symbol = desktopWorkbench && branchSymbol(row.branch, t.detached);
  const content = <>{desktopWorkbench ? <DesktopGlyph name={symbol} /> : <BranchesOutlined aria-hidden="true" />}
    <span className="branch-text">
      {slash >= 0 && <span className="branch-prefix"><SearchHit text={row.branch} end={slash + 1} /></span>}
      {ticket && <span className="branch-ticket"><SearchHit text={row.branch} start={slash + 1} end={slash + 1 + ticket.length} /></span>}
      <SearchHit text={row.branch} start={slash + 1 + (ticket?.length || 0)} />
    </span></>;
  if (!onRead) return <span className={className} title={row.branch}>{content}</span>;
  const read = <button type="button" title={row.branch} className={className + ' branch-read'} aria-label={'查看完整分支：' + row.branch}
    onClick={() => onRead(row)}>{content}</button>;
  if (t.detached) return read;
  return <BranchTools key={row.branch} row={row} commitAge={row.commit?.date && time(row.commit.date, checkedAt)}>
    {read}
  </BranchTools>;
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
const WorkbenchOverview = React.memo(function WorkbenchOverview({ rows, active, onChange, visibleTrees }) {
  const counts = useMemo(() => Object.fromEntries([
    ...labFilters.map(f => [f.key, rows.filter(f.match).length]),
    ['attention', rows.filter(attentionMatch).length],
    ['trees', rows.reduce((n, row) => n + row.trees.length, 0)],
  ]), [rows]);
  const views = [filters[0], { key: 'attention', name: '需处理', color: 'orange' }, ...filters.slice(1), checkFilter];
  return <section className="workbench-overview" aria-label="仓库概览">
    <nav className="workbench-filters" aria-label="仓库状态筛选">
      {views.map(({key, name, color}) => (
        <button key={key} type="button" data-tone={color} data-filter={key}
          aria-pressed={active === key} onClick={() => onChange(key)}>
          <span>{name}</span><b className="workbench-count" data-empty={counts[key] === 0 || undefined}>{counts[key]}</b>
        </button>
      ))}
    </nav>
    <span className="workbench-summary" title={rows.length + ' 个仓库，共 ' + counts.trees + ' 棵工作树'}>
      <DesktopGlyph name="tree" /> <b>{visibleTrees !== counts.trees ? visibleTrees + ' / ' : ''}{counts.trees}</b> 棵工作树
    </span>
  </section>;
});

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
    {desktopWorkbench ? <DesktopGlyph name="chevron" /> : <RightOutlined className="disclosure-glyph" style={{ transform: expanded ? 'rotate(90deg)' : undefined }} />}
  </button>;
}
const treeComponents = { ExpandIcon: WorktreeExpandIcon };

function focusBoardRow(row) {
  if (!row) return;
  const target = row.querySelector('.clean-fold-toggle') ?? row;
  target.focus({ preventScroll: true });
  row.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

// macOS may deliver Edit → Copy instead of a keydown. Only claim the
// command on a focused board row, never for text or a nested control.
function copyFocusedBranch(e) {
  if (!desktopWorkbench || e.target !== document.activeElement ||
      !e.target.matches('tr.repo-row,tr.worktree-row') || window.getSelection()?.toString()) return;
  const copy = e.target.querySelector('.branch-copy');
  if (!copy) return;
  e.preventDefault();
  if (!e.repeat) copy.click();
}

function navigateRow(e, record, showDetails) {
  const row = e.currentTarget;
  if (e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.nativeEvent.isComposing &&
      e.key.toLowerCase() === 'c') return copyFocusedBranch(e);
  if (e.nativeEvent.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
  const isControl = e.target !== row;
  if (isControl && (!desktopWorkbench || !e.target.matches('.repo-toggle,.tree-count,.clean-fold-toggle,.branch-copy,.branch-read'))) return;
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    e.preventDefault();
    const rows = Array.from(row.closest('.scroll-board').querySelectorAll(desktopWorkbench ? '.repo-row,.worktree-row' : '.repo-row'));
    focusBoardRow(rows[rows.indexOf(row) + (e.key === 'ArrowDown' ? 1 : -1)]);
  } else if (record.tree && e.key === 'ArrowLeft' && !record.cleanFold) {
    e.preventDefault();
    let parent = row.previousElementSibling;
    while (parent?.matches('.worktree-row')) parent = parent.previousElementSibling;
    focusBoardRow(parent);
  } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || (!isControl && e.key === ' ')) {
    const disclosure = row.querySelector('.repo-toggle,.clean-fold-toggle');
    if (!disclosure) return;
    e.preventDefault();
    const open = disclosure.getAttribute('aria-expanded') === 'true';
    if (e.key === ' ' || (open ? e.key === 'ArrowLeft' : e.key === 'ArrowRight')) disclosure.click();
    else if (desktopWorkbench && open && row.nextElementSibling?.matches('.worktree-row')) focusBoardRow(row.nextElementSibling);
  } else if (!isControl && e.key === 'Enter') {
    e.preventDefault();
    showDetails(record);
  }
}

const GroupTable = React.memo(function GroupTable({ group, term, opened, toggleGroup, showDetails, renameRepo, openExternal, gitClient, terminalName, checkedAt, onDelete, organizer, polished, entryRowId, onRowFocus, onCopyGroup, onCopyRepository }) {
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
  // A linked branch match is visible only for this search. Keep manual expansion separate.
  const [dismissed, setDismissed] = useState(() => new Set());
  React.useLayoutEffect(() => { setDismissed(old => old.size ? new Set() : old); }, [term]);
  const dataSource = useMemo(() => group.repos.map(repo => {
    if (!repo.children) return repo;
    const linkedMatch = !!term && ![repo.alias, repo.name, repo.path, repo.branch, group.name]
      .some(value => value?.toLocaleLowerCase().includes(term));
    const fold = row => !row.isMain && row.clean && !(linkedMatch &&
      [row.path, row.branch].some(value => value?.toLocaleLowerCase().includes(term)));
    const quiet = repo.children.filter(fold);
    if (!quiet.length) return linkedMatch ? { ...repo, linkedMatch } : repo;
    const visible = repo.children.filter(row => !fold(row));
    const reveal = shownClean.has(repo.rowKey);
    return { ...repo, linkedMatch, treeCount: repo.children.length, defaultTreeRows: visible.length + 1,
      children: [...visible, { rowKey: 'clean-fold:' + repo.rowKey, tree: true, cleanFold: true,
        repoKey: repo.rowKey, count: quiet.length, reveal }, ...(reveal ? quiet : [])] };
  }), [group.repos, group.name, shownClean, term]);
  const displayedKeys = term ? [...new Set([...expanded, ...dataSource
    .filter(repo => repo.linkedMatch && !dismissed.has(repo.rowKey)).map(repo => repo.rowKey)])] : expanded;
  const pending = useRef(null);
  const columns = useMemo(() => [
    {
      // Drag availability and handlers also depend on search/filter state, not just the row.
      title: '仓库', key: 'repo', width: 242, ellipsis: true,
      render: (_, r) => r.cleanFold ? <button type="button" className="worktree-label clean-fold-toggle"
        aria-expanded={r.reveal} aria-label={(r.reveal ? '收起' : '展开') + ' ' + r.count + ' 个干净工作树'}
        onClick={() => toggleClean(r.repoKey)}>
        <span className="tree-node" aria-hidden="true">{desktopWorkbench ? <DesktopGlyph name={r.reveal ? "down" : "chevron"} /> : r.reveal ? <DownOutlined /> : <RightOutlined />}</span>
        <span className="clean-fold-text">{r.reveal ? '收起' : '展开'} {r.count} 个干净工作树</span>
      </button> : <span className={'repo-label' + (r.tree ? ' worktree-label' : '') + (r.tree && r.clean ? ' muted' : '')}>
        {r.tree
          ? <span className="tree-node" aria-hidden="true">{r.isMain
            ? (desktopWorkbench ? <DesktopGlyph name="home" className="home" /> : <HomeFilled className="home" />) : <i className={'signal ' + statusColor(r)} />}</span>
          : <i aria-hidden className={'signal ' + statusColor(r)} />}
        {organizer && !r.tree && <span className="preview-grip" aria-label={'拖动仓库：' + (r.alias || r.name)}
          title={organizer.enabled ? '拖动排序；⌘ 点击可多选' : '清除筛选后可拖动排序'} draggable={organizer.enabled}
          onDragStart={e => organizer.start(e, 'r:' + r.id)} onDragEnd={organizer.end}>{desktopWorkbench ? <DesktopGlyph name="grip" /> : <HolderOutlined aria-hidden="true" />}</span>}
        {desktopWorkbench && !r.tree ? <Dropdown trigger={['contextMenu']} menu={{
          items: [{ key: 'rename', label: '修改显示名称…', icon: <EditOutlined /> }],
          onClick: () => renameRepo(r),
        }}>
          <span className="row-name" title={r.alias ? r.alias + '\n原名：' + r.name : r.name}>
            <SearchHit text={r.alias || r.name} />
          </span>
        </Dropdown> : <span className="row-name" title={desktopWorkbench && r.tree ? r.path : r.name}><SearchHit text={r.name} /></span>}
        {!r.tree && r.children && (desktopWorkbench
          ? <button type="button" className="tree-count" title={'展开或收起 ' + r.trees.length + ' 棵工作树'}
              aria-label={'切换工作树列表，共 ' + r.trees.length + ' 棵'}
              onClick={e => e.currentTarget.closest('tr').querySelector('.repo-toggle')?.click()}>
              <DesktopGlyph name="tree" />{r.trees.length}
            </button>
          : <span className="tree-count" title={r.trees.length + ' 个工作树'}>{r.trees.length} 树</span>)}
      </span>,
    },
    { title: '分支', key: 'branch', width: 280, ellipsis: true, shouldCellUpdate: (r, p) => r !== p, render: (_, r) => !r.cleanFold && <Branch row={r} checkedAt={checkedAt} onRead={desktopWorkbench ? showDetails : undefined} /> },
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
    { title: '操作', key: 'actions', width: onCopyRepository ? 168 : 132, render: (_, r) => {
      if (r.cleanFold) return null;
      const t = r.tree ? r : r.mainTree;
      const unavailable = t.missing || !!t.error;
      return <div className="actions">
        {onCopyRepository && !r.tree && icon('复制仓库概况：' + (r.alias || r.name), desktopWorkbench ? desktopIcons.copy : CopyOutlined, () => void onCopyRepository(r))}
        {icon(gitClient ? '在 ' + gitClient.label + ' 打开' : '未检测到 Git 客户端', desktopWorkbench ? desktopIcons.external : ExportOutlined, () => openExternal(t, gitClient.id), unavailable || !gitClient, '双击行')}
        {icon('在 ' + terminalName + ' 打开', desktopWorkbench ? desktopIcons.terminal : CodeOutlined, () => openExternal(t, 'terminal'), unavailable, '聚焦后按 Enter')}
        {icon('在 Finder 显示', desktopWorkbench ? desktopIcons.folder : FolderOpenOutlined, () => openExternal(t, 'finder'), unavailable, '聚焦后按 Enter')}
        {icon('查看详情', desktopWorkbench ? desktopIcons.inspector : InfoCircleOutlined, () => showDetails(r), false, '聚焦后按 Enter')}
      </div>;
    }},
  ], [showDetails, renameRepo, openExternal, gitClient, terminalName, checkedAt, toggleClean, onDelete, onCopyRepository, organizer?.enabled, organizer?.start, organizer?.end]);

  // Measure event-to-DOM mutation and next animation callback separately.
  // Neither metric is advertised as physical screen presentation time.
  const onExpand = useCallback((willOpen, row) => {
    if (row.linkedMatch && !willOpen) setDismissed(old => new Set(old).add(row.rowKey));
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
      {desktopWorkbench ? <DesktopGlyph name={opened ? 'down' : 'chevron'} className="group-chevron" />
        : opened ? <DownOutlined className="group-chevron" /> : <RightOutlined className="group-chevron" />}
      {desktopWorkbench ? <DesktopGlyph name="group" className="group-icon" /> : <FolderFilled className="group-icon" />}
      <strong><SearchHit text={group.name} /></strong><span className="count" aria-label={group.repos.length + ' 个仓库'}>{group.repos.length}</span>
      {!!critical && <span className="badge red">{critical} 异常</span>}
      {attention > critical && <span className="badge orange">{attention - critical} 需处理</span>}
    </button>
    {organizer && <span className="preview-grip" aria-label={'拖动分组：' + group.name}
      title={organizer.enabled ? '拖动分组排序' : '清除筛选后可拖动排序'} draggable={organizer.enabled}
      onDragStart={e => organizer.start(e, 'g:' + group.id)} onDragEnd={organizer.end}>{desktopWorkbench ? <DesktopGlyph name="grip" /> : <HolderOutlined aria-hidden="true" />}</span>}
    {onCopyGroup && <Button type="text" size="small" className="copy-worktree-overview" icon={desktopWorkbench ? <DesktopGlyph name="copy" /> : <CopyOutlined />} aria-label="复制工作树概况"
      title="复制组内全部仓库与工作树（含当前筛选隐藏的条目）"
      onClick={() => void onCopyGroup(group.id)}>复制工作树概况</Button>}
    </div>}
    {group.loose && polished && !desktopWorkbench && <div className="preview-group-heading">
      <div className="group-heading loose-heading" role="heading" aria-level={2}>
        <span className="group-chevron" aria-hidden="true" /><FolderFilled className="group-icon loose-icon" aria-hidden="true" />
        <strong>未分组</strong><span className="count">{group.repos.length}</span>
        {!!critical && <span className="badge red">{critical} 异常</span>}
        {attention > critical && <span className="badge orange">{attention - critical} 需处理</span>}
      </div>
    </div>}
    {(group.loose || opened) && <div className={group.loose && (!polished || desktopWorkbench) ? "loose-list" : "island"}>
      <Table rowKey="rowKey" tableLayout="fixed" columns={columns} dataSource={dataSource}
        rowClassName={r => r.cleanFold ? 'worktree-row clean-fold-row' : r.tree ? 'worktree-row' + (canOrganize && statusColor(r) !== 'none' ? ' preview-tree-' + statusColor(r) : '') : 'repo-row' } showHeader={false} pagination={false}
        onRow={r => ({
          ...(!r.tree && organizer ? {
            ...organizer.target('r:' + r.id),
            'data-preview-selected': organizer.selected.has('r:' + r.id) || undefined,
            ...(polished ? {
              tabIndex: r.rowKey === entryRowId ? 0 : -1,
              onFocus: e => {
                if (e.target === e.currentTarget) onRowFocus(r.rowKey);
              },
              onKeyDown: e => navigateRow(e, r, showDetails),
            } : {}),
            onClick: e => {
              if (e.target.closest?.('button,a,input,[role="button"],[draggable="true"]')) return;
              if (e.metaKey || e.ctrlKey) organizer.select('r:' + r.id);
              if (polished) e.currentTarget.focus({ preventScroll:true });
            },
          } : null),
          ...(desktopWorkbench && r.tree ? {
            tabIndex: r.cleanFold ? undefined : -1,
            onKeyDown: e => navigateRow(e, r, showDetails),
            onClick: e => {
              if (!r.cleanFold && !e.target.closest('button,a,input')) e.currentTarget.focus({ preventScroll:true });
            },
          } : {}),
          'data-default-tree-rows': r.defaultTreeRows ?? r.children?.length,
          onDoubleClick: e => {
            if (gitClient && !r.cleanFold && !e.target.closest?.('button, a, input, [role="button"]')) {
              openExternal(r.tree ? r : r.mainTree, gitClient.id);
            }
          },
        })}
        locale={{ emptyText: organizer ? '把仓库拖到分组标题，即可移入' : '这个分组没有仓库' }} className="board-table" components={treeComponents}
        expandable={{
          expandedRowKeys: displayedKeys,
          onExpand,
          indentSize: 16,
        }} />
    </div>}
  </section>;
});

function RenameRepository({ repo, aliases, onSave, onCancel }) {
  const [draft, setDraft] = useState(repo.alias || repo.name);
  const [failed, setFailed] = useState(false);
  const input = useRef(null);
  const save = () => {
    const name = draft.trim();
    if (!name) return;
    const next = new Map(aliases);
    if (name === repo.name) next.delete(String(repo.id));
    else next.set(String(repo.id), name);
    try { localStorage.setItem(aliasesKey, JSON.stringify(Object.fromEntries(next))); }
    catch { setFailed(true); return; }
    onSave(next);
  };
  return <Modal open width={390} centered title="修改显示名称" onCancel={onCancel}
    afterOpenChange={open => { if (open) input.current?.focus({ cursor: 'all' }); }}
    okText="保存" cancelText="取消" onOk={save} okButtonProps={{ disabled: !draft.trim() }}
    footer={(_, { CancelBtn, OkBtn }) => <div className="rename-actions">
      <Button type="link" disabled={draft === repo.name} onClick={() => setDraft(repo.name)}>恢复原名</Button>
      <CancelBtn /><OkBtn />
    </div>}>
    <Input ref={input} aria-label="仓库显示名称" maxLength={60} value={draft}
      onChange={e => setDraft(e.target.value)}
      onPressEnter={e => { if (!e.nativeEvent.isComposing) save(); }} />
    <div className="rename-original">原名：{repo.name} · 仅修改本机看板显示</div>
    {failed && <div role="alert">无法保存显示名称，请检查本机存储空间。</div>}
  </Modal>;
}

function App() {
  const [visual, setVisual] = useState(() => {
    if (!abPreview) return canOrganize ? 'k' : 'a';
    const requested = new URLSearchParams(location.search).get('variant');
    if (requested && /^[a-k]$/.test(requested)) return requested;
    return 'k';
  });
  const previewBoard = useRef(null);
  useEffect(() => {
    if (!desktopWorkbench) return;
    const syncFocus = () => document.documentElement.toggleAttribute('data-inactive', !document.hasFocus());
    syncFocus();
    window.addEventListener('focus', syncFocus);
    window.addEventListener('blur', syncFocus);
    return () => {
      window.removeEventListener('focus', syncFocus);
      window.removeEventListener('blur', syncFocus);
    };
  }, []);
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
  const [aliases, setAliases] = useState(() => desktopWorkbench ? readAliases() : new Map());
  const [renaming, setRenaming] = useState(null);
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
  const [delayedTerm, setDelayedTerm] = useState('');
  const term = desktopWorkbench ? query.trim().toLocaleLowerCase() : delayedTerm;
  const [closed, setClosed] = useState(() => new Set());
  const [activeRow, setActiveRow] = useState(null);
  // Keep the inspector populated during its exit, without delaying focus return.
  const [exitingRow, setExitingRow] = useState(null);
  const selected = activeRow ?? exitingRow;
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
        if (result.data) setBoard(result.data);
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
      if (result.data) setBoard(result.data);
      if (!result.ok) {
        setDeleteError(result);
        setDeletePlan(null);
        if (result.planChanged) setPlanRevision(current => current + 1);
        return;
      }
      setDeleteTarget(null);
      setDeletePlan(null);
      setNotice(result.data ? { message: result.message } :
        { error: true, message: result.message + '；没能重新检查此仓库，请点刷新本地' });
    } catch {
      setDeletePlan(null);
      setDeleteError({ message: '无法确认删除结果，请刷新后检查工作树。' });
    } finally { setDeleting(false); }
  };
  const remoteAuto = board?.remote?.auto === true;
  const remoteInterval = board?.remote?.intervalMinutes ?? 15;
  const [preferredClient, setPreferredClient] = useState(() => localStorage.getItem('gitboard-client') || 'auto');
  const clients = board?.gitClients || [];
  const chosenClient = clients.find(client => client.installed && client.id === preferredClient);
  const gitClient = desktopWorkbench ? chosenClient || clients.find(client => client.installed)
    : { id: 'sourcetree', label: 'SourceTree' };
  const gitClientItems = clients.map(({ id, label, installed }) => ({
    key: id, label: installed ? label : label + '（未安装）', disabled: !installed,
  }));
  const [terminalOverride, setTerminalOverride] = useState(() => localStorage.getItem('gitboard-terminal') || 'inherit');
  const terminalOptions = board?.terminal?.options || [];
  const selectedTerminal = terminalOptions.find(item => item.id === terminalOverride);
  const effectiveOverride = terminalOverride === 'auto' ? 'auto' : (selectedTerminal?.id || 'inherit');
  const activeTerminal = terminalOverride === 'auto'
    ? terminalOptions.find(option => option.id !== 'custom')
    : board?.terminal?.active;
  const terminalName = selectedTerminal?.label || activeTerminal?.label || 'Terminal';
  const [appearance, setAppearance] = useState(() => {
    const stored = localStorage.getItem('gitboard-theme');
    if (stored === 'light' || stored === 'dark') return stored;
    return desktopWorkbench ? 'system' : systemTheme.matches ? 'dark' : 'light';
  });
  const [systemDark, setSystemDark] = useState(systemTheme.matches);
  useEffect(() => {
    const sync = () => setSystemDark(systemTheme.matches);
    systemTheme.addEventListener('change', sync);
    sync();
    return () => systemTheme.removeEventListener('change', sync);
  }, []);
  const dark = appearance === 'system' ? systemDark : appearance === 'dark';
  const currentAppearance = appearanceOptions.find(option => option.key === appearance);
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
    if (desktopWorkbench) return;
    if (!query) { setDelayedTerm(''); return; }
    const id = setTimeout(() => setDelayedTerm(query.trim().toLocaleLowerCase()), 120);
    return () => clearTimeout(id);
  }, [query]);
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  }, [dark]);
  useEffect(() => {
    localStorage.setItem('gitboard-theme', appearance);
  }, [appearance]);
  useEffect(() => {
    function onKey(e) {
      if (e.defaultPrevented || e.isComposing || renaming || activeRow || newGroup !== null || deleteTarget || manualFetchConfirm) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        search.current?.focus({ cursor: 'all' });
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'r') { e.preventDefault(); void refresh(); }
      if (e.key === 'Escape') {
        setQuery('');
        if (!query || !desktopWorkbench) setStatus('all');
        if (desktopWorkbench && (query || status !== 'all') && e.target.closest?.('.scroll-board')) {
          search.current?.focus({ preventScroll:true });
        }
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [refresh, renaming, activeRow, newGroup, deleteTarget, manualFetchConfirm, query, status]);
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
      setStatus('all'); setQuery(''); setDelayedTerm(''); setBoard(result.data);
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
    setDelayedTerm('');
    setLayout(next);
    setNewGroup(null);
  };
  const groups = useMemo(() => {
    const ordered = canOrganize && activeLayout ? materialize(activeLayout, source) : source || [];
    return ordered.map(g => ({ ...g, repos: makeRows(g, aliases) }));
  }, [source, activeLayout, aliases]);
  const copyGroup = useCallback(async groupId => {
    const group = groups.find(candidate => candidate.id === groupId);
    if (!group || !api?.copyWorktreeOverview) return;
    try {
      await api.copyWorktreeOverview(formatWorktreeOverview(group, board.checkedAt));
      setNotice({ message: '已复制「' + group.name + '」全部工作树概况' });
    } catch {
      setNotice({ error: true, message: '复制工作树概况失败' });
    }
  }, [groups, board?.checkedAt]);
  const copyRepository = useCallback(async repo => {
    try {
      await api.copyWorktreeOverview(formatRepositoryOverview(repo, board?.checkedAt));
      setNotice({ message: '已复制「' + (repo.alias || repo.name) + '」工作树概况' });
    } catch {
      setNotice({ error: true, message: '复制仓库概况失败' });
    }
  }, [board?.checkedAt]);
  const allRows = useMemo(() => groups.flatMap(g => g.repos), [groups]);
  useEffect(() => {
    setActiveRow(current => {
      if (!current) return null;
      const repo = allRows.find(row => row.id === (current.tree ? current.repoId : current.id));
      return (current.tree ? repo?.children?.find(row => row.rowKey === current.rowKey) : repo) ?? null;
    });
  }, [allRows]);
  const visible = useMemo(() => {
    if (status === 'all' && !term) return groups;
    const f = status === 'attention' ? { match: attentionMatch } : (labFilters.find(f => f.key === status) ?? filters[0]);
    return groups.map(g => ({ ...g, repos: g.repos.filter(r => f.match(r) && (!term || r.haystack.includes(term))) }))
      .filter(g => g.repos.length);
  }, [groups, status, term]);
  const visibleTrees = useMemo(() => visible.reduce((total, group) =>
    total + group.repos.reduce((count, row) => count + row.trees.length, 0), 0), [visible]);
  const filtering = desktopWorkbench && (status !== 'all' || !!term);
  // Result groups start open. Clearing a search returns to the user's original folds.
  const [closedResults, setClosedResults] = useState(() => new Set());
  const collapsed = filtering ? closedResults : closed;
  const [focusedRepo, setFocusedRepo] = useState(null);
  const openRepos = useMemo(() => visible.flatMap(group =>
    group.loose || !collapsed.has(group.id) ? group.repos : []), [visible, collapsed]);
  const entryRowId = openRepos.some(row => row.rowKey === focusedRepo) ? focusedRepo : openRepos[0]?.rowKey;
  const toggle = useCallback(id => {
    const update = filtering ? setClosedResults : setClosed;
    update(old => {
      const next = new Set(old);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }, [filtering]);
  // The browser may already have clamped scrollTop when a short result list commits.
  const lastUnfilteredScroll = useRef(0);
  const originalScroll = useRef(null);
  React.useLayoutEffect(() => {
    const board = previewBoard.current;
    if (!desktopWorkbench || !board) return;
    setClosedResults(old => old.size ? new Set() : old);
    if (filtering) {
      originalScroll.current ??= lastUnfilteredScroll.current;
      board.scrollTop = 0;
    } else if (originalScroll.current !== null) {
      board.scrollTop = originalScroll.current;
      originalScroll.current = null;
    }
  }, [term, status, filtering]);
  const tokens = useMemo(() => ({
    algorithm: dark ? theme.darkAlgorithm : theme.defaultAlgorithm,
    token: { colorPrimary: '#2563eb', borderRadius: 10, colorText: dark ? '#edf3fb' : '#0f172a',
      colorBorder: dark ? '#303948' : '#d8e0ea', colorBgContainer: dark ? '#161a22' : '#ffffff',
      colorBgElevated: dark ? '#1b2330' : '#ffffff', colorTextPlaceholder: dark ? '#8799af' : '#627085',
      ...(desktopWorkbench && {
        colorPrimary: dark ? '#9fc5b6' : '#236456',
        colorText: dark ? '#f0eee8' : '#232522',
        colorBorder: dark ? '#494743' : '#deded8',
        colorBgContainer: dark ? '#242320' : '#fcfbf8',
        colorBgElevated: dark ? '#2c2b28' : '#fffefa',
        colorTextPlaceholder: dark ? '#aaa9a2' : '#716f69',
      }),
      fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif' },
    components: { Table: { cellPaddingBlock: 10, cellPaddingInline: 10, rowHoverBg: dark ? '#242c3a' : '#f4f7fc' } },
  }), [dark]);

  return <ConfigProvider theme={tokens} wave={{ disabled: true }}>
    <main className="window" data-workbench={desktopWorkbench ? "" : undefined} data-repo-copy={!browserPreview && api?.copyWorktreeOverview ? "" : undefined} data-ab={canOrganize ? visual : undefined} data-native-titlebar={!browserPreview && api?.nativeTitlebar ? "" : undefined}>
      <header className="window-bar">
        <div className="window-title">{desktopWorkbench && <span className="workbench-mark"><DesktopGlyph name="mark" /></span>}GitBoard</div>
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
          <Input ref={search} aria-label="搜索仓库、分组、路径或分支" className="search" prefix={desktopWorkbench ? <DesktopGlyph name="search" /> : <SearchOutlined />} suffix={<kbd>⌘ F</kbd>}
            placeholder={desktopWorkbench ? "搜索仓库或分支" : "搜索仓库、分组或分支"}
            onKeyDown={e => {
              if (!desktopWorkbench || e.nativeEvent.isComposing || !['ArrowDown', 'Enter'].includes(e.key)) return;
              const first = previewBoard.current?.querySelector('.repo-row');
              if (!first) return;
              e.preventDefault();
              focusBoardRow(first);
            }} value={query} allowClear onChange={e => setQuery(e.target.value)} />
          <Button className="local-refresh" icon={desktopWorkbench ? <DesktopGlyph name="refresh" /> : <ReloadOutlined />} loading={busy} onClick={() => void refresh()} aria-label="刷新本地">刷新本地</Button>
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
              <DesktopGlyph name="down" />
            </Button>
          </Dropdown>}
          {organizer && !browserPreview && icon('添加仓库', desktopWorkbench ? desktopIcons.add : PlusOutlined, () => void addRepository())}
          {organizer && icon('新建分组', desktopWorkbench ? desktopIcons.groupAdd : FolderAddOutlined, () => { setGroupError(''); setNewGroup(''); })}
          {desktopWorkbench ? <Dropdown trigger={['click']} placement="bottomRight" menu={{
            selectable: true, selectedKeys: [appearance],
            items: appearanceOptions.map(({ key, label, glyph }) => ({ key, label, icon: <DesktopGlyph name={glyph} /> })),
            onClick: ({ key }) => setAppearance(key),
          }}>
            <Button type="text" className="icon-button" aria-haspopup="menu"
              aria-label={'外观：' + currentAppearance.label} title={'外观：' + currentAppearance.label}
              icon={<DesktopGlyph name={currentAppearance.glyph} />} />
          </Dropdown> : icon(dark ? '浅色模式' : '深色模式', dark ? SunOutlined : MoonOutlined,
            () => setAppearance(dark ? 'light' : 'dark'))}
        </div>
      </header>
      <div className="overview">
        {desktopWorkbench ? <WorkbenchOverview rows={allRows} visibleTrees={visibleTrees} active={status} onChange={setStatus} /> : visual === 'j' || visual === 'k' ? <LabOverview rows={allRows} active={status} onChange={setStatus} showUnverified={visual === 'k'} /> : <MetricStrip rows={allRows} active={status} onChange={setStatus} />}
      </div>
      <div className="scroll-board" ref={canOrganize ? previewBoard : undefined} aria-label="Git 仓库清单" onCopy={copyFocusedBranch}
        onScroll={desktopWorkbench && !filtering ? e => { lastUnfilteredScroll.current = e.currentTarget.scrollTop; } : undefined}>
        {error && <Alert type="error" showIcon title={error} action={<Button size="small" onClick={() => void refresh()}>重试</Button>} />}
        {!error && !board && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="读取本地仓库…" />}
        {!!board && !allRows.length && !browserPreview && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="还没有仓库">
          <Button type="primary" onClick={() => void addRepository()}>添加本地 Git 仓库</Button>
        </Empty>}
        {!!board && !visible.length && (browserPreview || !!allRows.length) && <Empty
          className={desktopWorkbench ? 'empty-result' : undefined}
          image={desktopWorkbench ? <DesktopGlyph name={term ? 'search' : status} /> : Empty.PRESENTED_IMAGE_SIMPLE}
          description={allRows.length ? '没有符合当前条件的仓库' : '还没有仓库'}>
          {!!allRows.length && <Button onClick={() => {
            setStatus('all');
            setQuery('');
            if (desktopWorkbench) search.current?.focus({ preventScroll:true });
          }}>清除筛选</Button>}
        </Empty>}
        <BranchNotice.Provider value={setNotice}>
          <BoardQuery.Provider value={desktopWorkbench ? term : ''}>
            {visible.map(g => <GroupTable key={g.id} group={g} term={desktopWorkbench ? term : ''} opened={!collapsed.has(g.id)} toggleGroup={toggle} showDetails={setActiveRow} renameRepo={setRenaming} openExternal={openExternal} gitClient={gitClient} terminalName={terminalName} checkedAt={board.checkedAt} onDelete={requestDelete} organizer={organizer} polished={visual === 'k'} entryRowId={entryRowId} onRowFocus={setFocusedRepo} onCopyGroup={!browserPreview && api?.copyWorktreeOverview ? copyGroup : undefined}
              onCopyRepository={!browserPreview && api?.copyWorktreeOverview ? copyRepository : undefined} />)}
          </BoardQuery.Provider>
        </BranchNotice.Provider>
      </div>
      <footer className="footer">
        <span>{desktopWorkbench && <DesktopGlyph name="clock" />}{board ? '上次检查 ' + new Date(board.checkedAt).toLocaleTimeString('zh-CN', { hour12: false }) : '尚未检查'}</span>
        <span className={notice?.error ? 'footer-notice error' : 'footer-notice'} role="status">
          {notice?.message || (abPreview ? 'A/B 预览 · 仅样例数据' : browserPreview ? 'Ego 调试预览 · 仅本机只读' : '')}
        </span>
        {desktopWorkbench && !notice?.message && <span className="row-shortcuts" aria-hidden="true">
          <span><kbd>↑</kbd><kbd>↓</kbd>浏览</span>
          <span className="context-shortcut">
            <span className="search-shortcut"><kbd>⌘ F</kbd>搜索仓库</span>
            <span className="tree-shortcut"><kbd>←</kbd><kbd>→</kbd>收放工作树</span>
            <span className="parent-shortcut"><kbd>←</kbd>返回仓库</span>
          </span>
          <span className="copy-shortcut"><kbd>⌘ C</kbd>复制分支</span>
          <span><kbd>↵</kbd>详情</span>
        </span>}
        <div className="footer-apps">
          {desktopWorkbench && board && <Dropdown trigger={['click']} placement="topRight" menu={{
            selectable: true, selectedKeys: [chosenClient?.id || 'auto'],
            items: [{ key: 'auto', label: '自动检测' }, { type: 'divider' }, ...gitClientItems],
            onClick: ({ key }) => {
              setPreferredClient(key);
              localStorage.setItem('gitboard-client', key);
            },
          }}>
            <Button size="small" type="text" className="footer-terminal footer-client" icon={<DesktopGlyph name="external" />}
              title="设置双击仓库、工作树及行内打开按钮使用的 Git 客户端"
              aria-label={'默认 Git 客户端：' + (gitClient?.label || '未安装')}>
              Git 客户端：{gitClient?.label || '未安装'} <DownOutlined />
            </Button>
          </Dropdown>}
          {!!board && <Dropdown trigger={['click']} menu={{
            selectable: true, selectedKeys: [effectiveOverride],
            items: [{ key: 'auto', label: '自动检测' }, { type: 'divider' },
              ...terminalOptions.map(({ id, label }) => ({ key: id, label }))],
            onClick: ({ key }) => { setTerminalOverride(key); localStorage.setItem('gitboard-terminal', key); },
          }}>
            <Button size="small" type="text" className="footer-terminal" icon={desktopWorkbench ? <DesktopGlyph name="terminal" /> : <CodeOutlined />}
              aria-label={'默认终端：' + terminalName}>终端：{terminalName} <DownOutlined /></Button>
          </Dropdown>}
        </div>
      </footer>
      {renaming && <RenameRepository repo={renaming} aliases={aliases} onCancel={() => setRenaming(null)}
        onSave={next => { setAliases(next); setRenaming(null); }} />}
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
            : '删除整个工作目录及其 Git 登记，不检查远端，也不会删除本地分支。'}</p>
          {deletePlan?.preservesDetachedHistory && <p>删除前会把游离 HEAD 的提交保留在此仓库的恢复引用（<code>refs/gitboard/recovery/…</code>），不会创建或删除分支。</p>}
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
      <Drawer rootClassName={desktopWorkbench ? 'desktop-inspector' : undefined} title={desktopWorkbench && selected
        ? <span className="inspector-title"><DesktopGlyph name={selected.tree ? 'tree' : 'repo'} />
            <span title={selected.name}>{selected.alias || selected.name}</span>
            {!selected.tree && icon('修改显示名称', EditOutlined, () => setRenaming(selected))}
          </span>
        : selected?.name ?? '详细信息'} open={!!activeRow} size={desktopWorkbench ? 408 : 360}
        onClose={() => {
          if (desktopWorkbench && activeRow) setExitingRow(activeRow);
          setActiveRow(null);
        }}
        afterOpenChange={open => { if (!open) setExitingRow(null); }}>
        {selected && <div className="details" data-desktop={desktopWorkbench || undefined}>
          <div className="details-path">{desktopWorkbench && <DesktopGlyph name="location" />}<span>{desktopWorkbench ? selected.path.split('/').map((part, i) =>
            <React.Fragment key={i}>{i > 0 && <><wbr />/</>}{part}</React.Fragment>) : selected.path}</span></div>
          <div className="details-actions">
            <Dropdown trigger={['click']} menu={{
              items: gitClientItems,
              onClick: ({ key }) => openExternal(selected.tree ? selected : selected.mainTree, key),
            }}>
              <Button size="small" icon={desktopWorkbench ? <DesktopGlyph name="external" /> : <ExportOutlined />}>用 Git 客户端打开 {desktopWorkbench ? <DesktopGlyph name="down" /> : <DownOutlined />}</Button>
            </Dropdown>
            <Button size="small" icon={desktopWorkbench ? <DesktopGlyph name="terminal" /> : <CodeOutlined />} onClick={() => openExternal(selected.tree ? selected : selected.mainTree, 'terminal')}>在 {terminalName} 打开</Button>
            <Button size="small" icon={desktopWorkbench ? <DesktopGlyph name="copy" /> : undefined} onClick={() => navigator.clipboard.writeText(selected.path)}>复制完整路径</Button>
          </div>
          <section className="details-branch"><h3>当前分支</h3><Branch row={selected} full={desktopWorkbench} /></section>
          <section className="details-status"><h3>{desktopWorkbench && !selected.tree && selected.trees.length > 1 ? '仓库状态 · 全部工作树' : '状态'}</h3><Status row={selected} detail /></section>
          {!selected.tree && <><section className="details-commit"><h3>{desktopWorkbench && <DesktopGlyph name="commit" />}最近提交
            {desktopWorkbench && selected.commit.date && <time>{time(selected.commit.date, board.checkedAt)}</time>}
          </h3>{selected.commit.subject || '没有提交信息'}</section>
          <section className="details-worktrees"><h3>{desktopWorkbench && <DesktopGlyph name="tree" />}工作树 · {selected.trees.length}</h3>
            {selected.trees.map(t => <div className="details-tree" key={t.path}><span title={t.path}>{desktopWorkbench && <DesktopGlyph name={t.isMain ? 'home' : 'tree'} />}{t.isMain ? '主工作树' : t.path.split('/').pop()}</span><code>{t.branch}</code>
              {desktopWorkbench && (t.staged + t.unstaged + t.untracked > 0) &&
                <b className="tree-changes">未提交 {t.staged + t.unstaged + t.untracked}</b>}
            </div>)}
          </section></>}
          <section><h3>{desktopWorkbench && <DesktopGlyph name="remote" />}远端引用</h3><p className="muted">领先 / 落后基于已读取的本地上游引用，不代表实时远端。</p></section>
        </div>}
      </Drawer>
    </main>
  </ConfigProvider>;
}
createRoot(document.getElementById('root')).render(<App />);
