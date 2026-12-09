import { Component, input, signal } from '@angular/core';
import { ErrorGroup, VitalScore, formatMs } from '../../pages/session-detail/session-insights';

/** Page speed (Web Vitals with ratings) and the session's JavaScript errors, grouped. */
@Component({
  selector: 'app-session-health',
  standalone: true,
  template: `
    <div class="card">
      <div class="title">Page speed</div>
      @if (vitals().length) {
        <div class="vitals">
          @for (v of vitals(); track v.key) {
            <div class="vital" [class]="'vital r-' + v.rating" [title]="v.hint">
              <div class="vl">{{ v.label }}</div>
              <div class="vv">{{ v.value }}</div>
              <div class="vr">{{ label(v.rating) }}</div>
            </div>
          }
        </div>
        <div class="note">Measured once per page load, in the visitor's browser.</div>
      } @else {
        <div class="empty">No speed measurements (recorded when the visitor leaves or hides the page).</div>
      }

      <div class="title errs-title">
        Errors
        @if (errors().length) { <span class="badge">{{ total() }}</span> }
      </div>
      @if (!errors().length) {
        <div class="ok"><i class="ti ti-circle-check"></i> No JavaScript errors in this session.</div>
      } @else {
        @for (e of errors(); track e.message + e.source; let i = $index) {
          <div class="err">
            <button class="err-head" (click)="toggle(i)" [attr.aria-expanded]="open() === i">
              <span class="msg">{{ e.message }}</span>
              @if (e.count > 1) { <span class="times">×{{ e.count }}</span> }
            </button>
            <div class="meta">{{ e.source || 'unknown source' }} · on {{ e.page }} · at {{ clock(e.firstAt) }}</div>
            @if (open() === i) {
              <pre class="stack">{{ e.stack || 'No stack trace was captured.' }}</pre>
            }
          </div>
        }
      }
    </div>
  `,
  styles: [`
    :host { display:block; }
    .card { background:#fff; border:1px solid #e8e9eb; border-radius:12px; padding:16px 20px; }
    .title { font-size:14px; font-weight:500; color:#1a1a2e; margin-bottom:10px; display:flex; align-items:center; gap:8px; }
    .errs-title { margin-top:18px; }
    .badge { font-size:11px; background:#FCEBEB; color:#A32D2D; border-radius:10px; padding:1px 8px; }
    .vitals { display:grid; grid-template-columns:repeat(auto-fill, minmax(88px, 1fr)); gap:8px; }
    .vital { border:1px solid #e8e9eb; border-top:3px solid #e8e9eb; border-radius:8px; padding:8px 10px; }
    .vital.r-good { border-top-color:#1D9E75; } .vital.r-ni { border-top-color:#D97706; } .vital.r-poor { border-top-color:#DC2626; }
    .vl { font-size:11px; color:#6b7280; font-weight:500; }
    .vv { font-size:16px; font-weight:600; color:#1a1a2e; font-family:var(--font-mono); margin:2px 0; }
    .vr { font-size:10px; color:#9ca3af; }
    .r-good .vr { color:#0F6E56; } .r-ni .vr { color:#92400E; } .r-poor .vr { color:#A32D2D; }
    .note, .empty { font-size:11px; color:#9ca3af; margin-top:6px; }
    .ok { font-size:12px; color:#0F6E56; display:flex; align-items:center; gap:6px; }
    .err { border:1px solid #F7D4D4; background:#FFF8F8; border-radius:8px; padding:8px 10px; margin-bottom:6px; }
    .err-head { all:unset; cursor:pointer; display:flex; gap:8px; align-items:flex-start; width:100%; }
    .msg { flex:1; font-family:var(--font-mono); font-size:12px; color:#A32D2D; word-break:break-word; }
    .times { font-size:11px; font-weight:600; color:#A32D2D; background:#FCEBEB; border-radius:8px; padding:0 6px; }
    .meta { font-size:10px; color:#9ca3af; margin-top:3px; font-family:var(--font-mono); word-break:break-all; }
    .stack { margin:8px 0 0; font-size:10px; line-height:1.5; white-space:pre-wrap; word-break:break-all; color:#4b5563; background:#fff; border:1px solid #f3f4f6; border-radius:6px; padding:8px; max-height:180px; overflow:auto; }
  `],
})
export class SessionHealthComponent {
  vitals = input<VitalScore[]>([]);
  errors = input<ErrorGroup[]>([]);
  open = signal<number | null>(null);

  total() { return this.errors().reduce((n, e) => n + e.count, 0); }
  toggle(i: number) { this.open.update(o => o === i ? null : i); }
  label(r: string) { return r === 'good' ? 'Good' : r === 'ni' ? 'Needs work' : 'Poor'; }
  clock(ms: number) { return formatMs(ms) + ' in'; }
}
