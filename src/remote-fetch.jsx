import React, { useEffect, useState } from 'react';
import { Button, Dropdown, Modal } from 'antd';
import { DesktopGlyph } from './workbench-glyphs.jsx';

const labels = { waiting: '等待中', running: '获取中', fetched: '成功', failed: '失败', skipped: '跳过' };
const phases = { checking: '正在检查仓库', fetching: '正在获取远端', refreshing: '正在刷新看板', done: '远端获取完成', error: '无法完成检查或刷新' };

function FetchReport({ task, aliases, completed, close }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (task.ended) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [task.ended]);
  const seconds = Math.max(0, Math.floor(((task.ended || now) - task.started) / 1000));
  const { rows, phase } = task;
  const count = status => rows.filter(row => row.status === status).length;
  const order = ['running', 'failed', 'waiting', 'skipped', 'fetched'];
  const sorted = rows.slice().sort((a,b) => order.indexOf(a.status) - order.indexOf(b.status));
  return <section className="fetch-report" aria-label="远端获取明细">
    <header><strong>{phases[phase]}</strong>
      <span>{rows.length ? completed + ' / ' + rows.length + ' · ' : ''}{seconds} 秒</span>
      <Button type="text" size="small" onClick={close}>{task.ended ? '关闭' : '收起'}</Button>
    </header>
    {rows.length > 0 && <>
      <progress value={completed} max={rows.length} aria-label="已处理仓库" />
      <div className="fetch-summary" role="status">
        <span>成功 {count('fetched')}</span><span data-alert={!!count('failed')}>失败 {count('failed')}</span>
        <span>跳过 {count('skipped')}</span>
        {!task.ended && <span>获取中 {count('running')}</span>}
      </div>
      <ul tabIndex={0}>{sorted.map(row => {
        const name = aliases.get(String(row.id)) || row.name;
        return <li key={row.id} data-status={row.status}>
          <span title={name === row.name ? name : name + ' · ' + row.name}>{name}</span>
          <small>{labels[row.status]}{row.reason ? ' · ' + row.reason : ''}</small>
        </li>;
      })}</ul>
    </>}
    {phase === 'done' && !rows.length && <div>没有可获取的仓库</div>}
    {phase === 'error' && <div>请刷新本地看板，检查仓库状态。</div>}
  </section>;
}

export function RemoteFetch({ api, aliases, auto, interval, setMode, confirm, setConfirm }) {
  const [task, setTask] = useState(null);
  const [panel, setPanel] = useState(null);
  const busy = !!task && !task.ended;
  const completed = task?.rows.filter(row => !['waiting', 'running'].includes(row.status)).length;
  useEffect(() => {
    const unsubscribe = api.onFetchProgress(setTask);
    api.lastManualFetch().then(saved => { if (saved) setTask(current => current || saved); });
    return unsubscribe;
  }, [api]);
  useEffect(() => {
    if (!panel) return;
    const escape = e => {
      if (e.key === 'Escape') { e.preventDefault(); setPanel(null); }
    };
    window.addEventListener('keydown', escape, true);
    return () => window.removeEventListener('keydown', escape, true);
  }, [panel]);
  const start = async () => {
    setConfirm(false);
    if (busy) return;
    setTask({ phase: 'checking', rows: [], started: Date.now() });
    setPanel('report');
    try { await api.fetchRemote(); }
    catch { setTask(current => ({ ...current, phase: 'error', ended: Date.now() })); }
  };
  const value = busy ? (task.rows.length ? completed + '/' + task.rows.length : '准备中')
    : auto ? '自动 · ' + interval + ' 分钟' : '手动';
  return <>
    <Dropdown trigger={['click']} placement="bottomRight" open={!!panel}
      onOpenChange={(open, info) => {
        if (info.source !== 'menu') setPanel(open ? (busy ? 'report' : 'menu') : null);
      }}
      popupRender={menu => panel === 'report' && task
        ? <FetchReport task={task} aliases={aliases} completed={completed} close={() => setPanel(null)} /> : menu}
      menu={{
        selectable: true, selectedKeys: [auto ? 'auto' : 'manual'],
        items: [
          { key: 'manual', label: '手动获取', title: '仅在你点击立即获取时运行' },
          { key: 'auto', label: '自动获取（每 ' + interval + ' 分钟）', title: '仅在 GitBoard 运行时' },
          { type: 'divider' },
          { key: 'fetch', label: '立即获取全部远端…', disabled: busy },
          ...(task ? [{ key: 'report', label: '查看上次手动获取结果' }] : []),
        ],
        onClick: ({ key }) => {
          setPanel(key === 'report' ? 'report' : null);
          if (key === 'fetch') setConfirm(true);
          else if (key !== 'report') setMode(key);
        },
      }}>
      <Button className="remote-mode" data-scheduled={auto} aria-haspopup="menu"
        title={busy ? '查看获取进度' : auto ? 'GitBoard 运行时每 ' + interval + ' 分钟获取' : '仅在你点击立即获取时运行'}
        aria-label={'远端获取：' + (busy ? value : auto ? '自动' : '手动')}>
        <span>{busy ? '获取中' : '远端获取'}</span>
        <span className="remote-mode-value" data-auto={busy || auto}>{value}</span>
        <DesktopGlyph name="down" />
      </Button>
    </Dropdown>
    <Modal open={confirm} title="获取全部仓库的远端更新？" onCancel={() => setConfirm(false)}
      okText="获取远端" cancelText="取消" onOk={start}>
      只执行 Fetch，更新远端引用，不合并提交、不切换分支。
    </Modal>
  </>;
}
