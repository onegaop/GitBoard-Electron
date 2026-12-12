import React from 'react';

// A compact, common optical grid for the macOS workbench. All glyphs inherit the control's color.
const shapes = {
  mark: <g strokeWidth="1.65">
    <path d="M4 4.5v7m0-2c0-2.5 8-.5 8-5" />
    <circle cx="4" cy="3.6" r="1.65" fill="var(--chrome)" />
    <circle cx="4" cy="12.4" r="1.65" fill="var(--chrome)" />
    <circle cx="12" cy="3.6" r="2.25" fill="currentColor" stroke="none" />
  </g>,
  all: <g>{[2,9.25].flatMap(x => [2,9.25].map(y =>
    <rect key={x + '-' + y} x={x} y={y} width="4.75" height="4.75" rx="1.25" />))}</g>,
  attention: <><path d="M8 2.1 14.1 8 8 13.9 1.9 8Z" fill="currentColor" opacity=".12" stroke="none"/>
    <path d="M7 2.25a1.42 1.42 0 0 1 2 0L13.75 7a1.42 1.42 0 0 1 0 2L9 13.75a1.42 1.42 0 0 1-2 0L2.25 9a1.42 1.42 0 0 1 0-2Z"/><path d="M8 5.25v3.1m0 2.1h.01" strokeWidth="1.5"/></>,
  critical: <><path d="M6.85 2.94a1.32 1.32 0 0 1 2.3 0l5.03 8.72a1.32 1.32 0 0 1-1.14 1.98H2.96a1.32 1.32 0 0 1-1.14-1.98Z"/><path d="M8 6v2.8m0 2.4h.01"/></>,
  changes: <><rect x="2.2" y="2.2" width="11.6" height="11.6" rx="2.7"/><path d="M5.8 5.8h4.4M8 3.95v3.7M5.8 10.6h4.4"/></>,
  remote: <path d="M2 5h11.5L10.8 2.3M14 11H2.5l2.7 2.7"/>,
  clean: <><circle cx="8" cy="8" r="6"/><path d="m5.1 8.1 1.95 1.95 3.85-4.1"/></>,
  unverified: <><circle cx="8" cy="8" r="6" strokeDasharray="2.9 1.81"/><path d="M6.35 6.3a1.7 1.7 0 1 1 2.6 1.45C8.27 8.19 8 8.4 8 9m0 2h.01"/></>,
  repo: <><path d="M3 12.4V4.1c0-1.1.9-2 2-2h7.5v9H5a1.45 1.45 0 0 0 0 2.9h7.5v-2.8M6 2.5v5.4"/><path d="M3 4.1c0-1.1.9-2 2-2h1v9H5a2 2 0 0 0-2 1Z" fill="currentColor" opacity=".18" stroke="none"/></>,
  commit: <><path d="M1.5 8H5m6 0h3.5"/><circle cx="8" cy="8" r="3"/></>,
  location: <><path d="M13 6.8c0 3.45-5 7.25-5 7.25S3 10.25 3 6.8a5 5 0 1 1 10 0Z"/><circle cx="8" cy="6.8" r="1.65"/></>,
  add: <path d="M8 2.75v10.5M2.75 8h10.5"/>,
  copy: <><rect x="5.4" y="5.35" width="8.45" height="8.5" rx="1.85"/><path d="M10.5 3.23a1.85 1.85 0 0 0-1.68-1.08H4A1.85 1.85 0 0 0 2.15 4v4.82a1.85 1.85 0 0 0 1.08 1.68"/></>,
  grip: <path d="M6 3.6h.01M10 3.6h.01M6 8h.01M10 8h.01M6 12.4h.01M10 12.4h.01" strokeWidth="1.9"/>,
  alert: <><circle cx="8" cy="8" r="5.9"/><path d="M8 5v3.6M8 11h.01" strokeWidth="1.6"/></>,
  clock: <><circle cx="8" cy="8" r="5.9"/><path d="M8 4.5V8l2.35 1.35"/></>,
  external: <path d="M9.4 2.35h4.25V6.6m0-4.25L7.45 8.55M6.55 3.6H4.2a1.85 1.85 0 0 0-1.85 1.85v6.35a1.85 1.85 0 0 0 1.85 1.85h6.35a1.85 1.85 0 0 0 1.85-1.85V9.45"/>,
  terminal: <><rect x="1.7" y="2.65" width="12.6" height="10.7" rx="2.15"/><path d="m4.45 5.9 2.1 2.1-2.1 2.1m4.2 0h2.7"/></>,
  folder: <path d="M1.65 4.4a1.8 1.8 0 0 1 1.8-1.8H6.1l1.6 1.65h4.85a1.8 1.8 0 0 1 1.8 1.8v5.55a1.8 1.8 0 0 1-1.8 1.8h-9.1a1.8 1.8 0 0 1-1.8-1.8ZM1.65 6.6h12.7"/>,
  group: <path d="M1.6 5.5V4a1.6 1.6 0 0 1 1.6-1.6H6l1.8 1.9h5a1.6 1.6 0 0 1 1.6 1.6v5.8a1.6 1.6 0 0 1-1.6 1.6H3.2a1.6 1.6 0 0 1-1.6-1.6ZM1.6 6.4h12.8" fill="currentColor" fillOpacity=".1"/>,
  inspector: <><rect x="1.7" y="2.65" width="12.6" height="10.7" rx="2.15"/><path d="M9.55 2.8v10.4M11.9 6h.01m-.01 2h.01"/></>,
  branch: <g strokeWidth="1.25">
    <path d="M4 4.9v6.2m0-.8c0-3.6 8 .1 8-5.7"/>
    <circle cx="4" cy="3.25" r="1.6"/><circle cx="4" cy="12.75" r="1.6"/>
    <circle cx="12" cy="3.25" r="2.05" fill="currentColor" stroke="none"/>
  </g>,
  trunk: <><path d="M8 4.25v6.3"/><circle cx="8" cy="3.5" r="2.15" fill="currentColor" stroke="none"/><circle cx="8" cy="12.1" r="1.85"/></>,
  check: <path d="m2.8 8.4 3.2 3.2 7.3-7.3" strokeWidth="1.7"/>,
  release: <><path d="M2 3.2A1.2 1.2 0 0 1 3.2 2h5L14 7.8 7.8 14 2 8.2Z"/><circle cx="5.3" cy="5.3" r=".8"/></>,
  hotfix: <path d="m9.6 1.5-7 7.3h4.5l-.7 5.7 7-8H9Z"/>,
  detached: <><circle cx="8" cy="8" r="5.7" strokeDasharray="3 2.1"/><circle cx="8" cy="8" r="1.5" fill="currentColor" stroke="none"/></>,
  tree: <><rect x="6.2" y="2.2" width="3.6" height="3" rx=".7"/><path d="M8 5.2v2.5m-4.5 2V7.7h9v2"/><rect x="1.8" y="9.7" width="3.4" height="3" rx=".7"/><rect x="10.8" y="9.7" width="3.4" height="3" rx=".7"/></>,
  home: <path d="m2.4 7.1 5.6-4.7 5.6 4.7M4 6.4v6.5h2.8v-3h2.4v3H12V6.4"/>,
  search: <><circle cx="7" cy="7" r="3.75"/><path d="m9.8 9.8 3 3"/></>,
  refresh: <path d="M12.9 6a5 5 0 1 0 .1 4m-.05-7v3.2h-3.2"/>,
  groupAdd: <path d="M8 12.8H4a1.6 1.6 0 0 1-1.6-1.6V4.7A1.6 1.6 0 0 1 4 3.1h2.5l1.2 1.2h4.2a1.6 1.6 0 0 1 1.6 1.6v2.2m-4 3.6h4.5m-2.25-2.25v4.5"/>,
  system: <><circle cx="8" cy="8" r="5.6"/><path fill="currentColor" stroke="none" d="M8 2.4a5.6 5.6 0 0 1 0 11.2z"/></>,
  moon: <path d="M11.9 9.9A5.3 5.3 0 0 1 6.1 4.1c0-.55.09-1.05.25-1.55a5.6 5.6 0 1 0 7.1 7.1c-.5.17-1 .25-1.55.25z"/>,
  sun: <><circle cx="8" cy="8" r="2.8"/><path d="M8 2v1.4m0 9.2V14M2 8h1.4m9.2 0H14M3.8 3.8l1 1m6.4 6.4 1 1m0-8.4-1 1m-6.4 6.4-1 1"/></>,
  chevron: <path d="M6 4l4 4-4 4"/>,
  down: <path d="M4 6l4 4 4-4"/>,
};
export function DesktopGlyph({ name, className }) {
  return <svg className={'desktop-glyph' + (className ? ' ' + className : '')} viewBox="0 0 16 16" width="16" height="16"
    fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"
    aria-hidden="true" focusable="false" data-glyph={name}>{shapes[name]}</svg>;
}
export const desktopIcons = Object.fromEntries(Object.keys(shapes).map(name => [name, () => <DesktopGlyph name={name} />]));
