import React, { useContext, useEffect, useState } from 'react';
import { Popover } from 'antd';
import { DesktopGlyph } from './workbench-glyphs.jsx';

export const BranchNotice = React.createContext(null);

// An actual pointer movement arms the preview. Scrolling new rows under a
// stationary cursor must neither open a card nor leave one floating behind.
export function BoardPreview({ children, content, placement, delay = 300 }) {
  const [phase, setPhase] = useState('idle');
  useEffect(() => {
    if (phase === 'idle') return;
    const dismiss = () => setPhase('idle');
    const timer = phase === 'waiting' ? setTimeout(() => setPhase('open'), delay) : null;
    window.addEventListener('scroll', dismiss, true);
    window.addEventListener('pointerdown', dismiss, true);
    window.addEventListener('keydown', dismiss, true);
    window.addEventListener('blur', dismiss);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('scroll', dismiss, true);
      window.removeEventListener('pointerdown', dismiss, true);
      window.removeEventListener('keydown', dismiss, true);
      window.removeEventListener('blur', dismiss);
    };
  }, [phase, delay]);

  return <Popover destroyOnHidden trigger={[]} open={phase === 'open'} placement={placement} arrow={false} content={content}>
    {React.cloneElement(children, {
      title: phase === 'idle' ? children.props.title : undefined,
      onMouseMove: e => {
        if (!e.buttons && phase === 'idle') setPhase('waiting');
      },
      onMouseLeave: () => setPhase('idle'),
      onMouseDown: () => setPhase('idle'),
    })}
  </Popover>;
}

export function branchSymbol(branch, detached) {
  if (detached) return 'detached';
  if (branch === 'master' || branch === 'main') return 'trunk';
  if (branch.startsWith('release/')) return 'release';
  if (branch.startsWith('hotfix/')) return 'hotfix';
  return 'branch';
}

export function BranchTools({ row, children, commitAge }) {
  const notify = useContext(BranchNotice);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1250);
    return () => clearTimeout(timer);
  }, [copied]);

  async function copy() {
    try {
      await window.gitBoard.copyBranch(row.branch);
      setCopied(true);
      notify({ message: '已复制分支 ' + row.branch });
    } catch {
      setCopied(false);
      notify({ error:true, message:'复制分支失败，请重试' });
    }
  }

  const preview = <div className="branch-preview">
    <code>{row.branch}</code>
    <div><DesktopGlyph name={row.tree ? 'tree' : 'repo'} />{row.name}</div>
    {row.commit?.subject && <div><DesktopGlyph name="commit" /><span>{row.commit.subject}</span>
      {commitAge && <time>{commitAge}</time>}</div>}
  </div>;
  return <span className="branch-tools">
    {row.branch.length >= 20
      ? <BoardPreview placement="topLeft" delay={450} content={preview}>{children}</BoardPreview>
      : children}
    <button type="button" className="branch-copy" data-copied={copied || undefined}
      aria-label={'复制分支名：' + row.branch} title={copied ? '已复制' : '复制分支名（⌘C）'}
      onClick={copy}><DesktopGlyph name={copied ? 'check' : 'copy'} /></button>
  </span>;
}
