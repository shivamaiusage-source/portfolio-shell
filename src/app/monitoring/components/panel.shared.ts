import { HttpErrorResponse } from '@angular/common/http';

/** Styles shared by the monitoring panels (kept separate from dashboard.component.scss,
 *  which is close to the component style budget). */
export const PANEL_STYLES = `
  :host { display: block; }
  .pn-card { background:#fff; border:1px solid #e8e9eb; border-radius:12px; overflow:hidden; }
  .pn-head { display:flex; align-items:center; justify-content:space-between; gap:12px; padding:16px 20px; border-bottom:1px solid #e8e9eb; flex-wrap:wrap; }
  .pn-title { font-size:14px; font-weight:500; color:#1a1a2e; }
  .pn-sub { font-size:12px; color:#9ca3af; margin-top:2px; }
  .pn-days { display:flex; gap:4px; }
  .pn-days button { font-size:12px; padding:4px 10px; border-radius:6px; border:1px solid #e8e9eb; background:#fff; color:#6b7280; cursor:pointer; }
  .pn-days button.on { background:#185FA5; border-color:#185FA5; color:#fff; }
  .pn-state { padding:40px 20px; text-align:center; color:#6b7280; font-size:13px; display:flex; flex-direction:column; align-items:center; gap:10px; }
  .pn-state button { font-size:12px; color:#185FA5; background:none; border:1px solid #BFDBFE; border-radius:6px; padding:4px 12px; cursor:pointer; }
  .pn-tbl { width:100%; border-collapse:collapse; font-size:12px; }
  .pn-tbl th { text-align:left; font-weight:500; color:#9ca3af; padding:10px 20px; border-bottom:1px solid #f3f4f6; white-space:nowrap; }
  .pn-tbl td { padding:10px 20px; border-bottom:1px solid #f3f4f6; color:#374151; vertical-align:top; }
  .pn-wrap { overflow-x:auto; }
  .mono { font-family:var(--font-mono, monospace); }
  .num { text-align:right; white-space:nowrap; }
  .spin { width:20px; height:20px; border:2px solid #e8e9eb; border-top-color:#185FA5; border-radius:50%; animation:pn-spin .7s linear infinite; }
  @keyframes pn-spin { to { transform: rotate(360deg); } }
`;

export type PanelState = 'loading' | 'ready' | 'error' | 'unsupported';

/** 404 means the backend predates this endpoint (frontend deployed first). */
export const panelErrorState = (err: unknown): PanelState =>
  err instanceof HttpErrorResponse && err.status === 404 ? 'unsupported' : 'error';

export function timeAgo(ts: number | string): string {
  const s = Math.max(0, Math.round((Date.now() - Number(ts)) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}
