import { Component, computed, input } from '@angular/core';
import { APP_COLORS, PageVisit, formatMs } from '../../pages/session-detail/session-insights';

/** Pages visited in order, with the time spent on each (bar) and what happened there. */
@Component({
  selector: 'app-session-journey',
  standalone: true,
  template: `
    <div class="card">
      <div class="head">
        <div class="title">Journey</div>
        <div class="sub">{{ pages().length }} page{{ pages().length === 1 ? '' : 's' }} · time on each page</div>
      </div>

      @if (!pages().length) {
        <div class="empty">No page views recorded in this session.</div>
      } @else {
        <!-- Share of the session spent on each page -->
        <div class="strip" role="img" [attr.aria-label]="'Time per page: ' + summary()">
          @for (p of pages(); track p.index) {
            <div class="seg" [style.flex-grow]="weight(p)" [style.background]="color(p.app)"
                 [title]="p.path + ' — ' + fmt(p.durationMs)">
              @if (share(p) > 12) { <span>{{ fmt(p.durationMs) }}</span> }
            </div>
          }
        </div>

        <ol class="steps">
          @for (p of pages(); track p.index) {
            <li class="step">
              <span class="num" [style.background]="color(p.app)">{{ p.index + 1 }}</span>
              <div class="main">
                <div class="row1">
                  <span class="path" [title]="p.path">{{ p.path }}</span>
                  <span class="app" [style.color]="color(p.app)">{{ p.app }}</span>
                </div>
                <div class="bar"><i [style.width.%]="share(p)" [style.background]="color(p.app)"></i></div>
                <div class="facts">
                  <span title="Time on page"><b>{{ fmt(p.durationMs) }}</b> on page</span>
                  <span title="Clicks on this page">{{ p.clicks }} click{{ p.clicks === 1 ? '' : 's' }}</span>
                  @if (p.maxScroll !== null) {
                    <span class="scroll" title="Deepest scroll on this page">
                      <span class="gauge"><i [style.width.%]="p.maxScroll"></i></span>{{ p.maxScroll }}% scrolled
                    </span>
                  }
                  @if (p.errors) { <span class="err">{{ p.errors }} error{{ p.errors === 1 ? '' : 's' }}</span> }
                  <span class="at">at {{ clock(p.start) }}</span>
                </div>
              </div>
            </li>
          }
        </ol>
      }
    </div>
  `,
  styles: [`
    :host { display:block; }
    .card { background:#fff; border:1px solid #e8e9eb; border-radius:12px; padding:16px 20px; }
    .head { display:flex; justify-content:space-between; align-items:baseline; margin-bottom:12px; gap:10px; flex-wrap:wrap; }
    .title { font-size:14px; font-weight:500; color:#1a1a2e; }
    .sub, .empty { font-size:12px; color:#9ca3af; }
    .strip { display:flex; height:26px; border-radius:7px; overflow:hidden; gap:2px; margin-bottom:14px; }
    .seg { min-width:4px; display:flex; align-items:center; justify-content:center; color:#fff; font-size:10px; font-family:var(--font-mono); opacity:.9; }
    .seg:hover { opacity:1; }
    .steps { list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:10px; }
    .step { display:flex; gap:10px; align-items:flex-start; }
    .num { width:22px; height:22px; border-radius:50%; color:#fff; font-size:11px; display:flex; align-items:center; justify-content:center; flex-shrink:0; margin-top:1px; }
    .main { flex:1; min-width:0; }
    .row1 { display:flex; justify-content:space-between; gap:8px; }
    .path { font-family:var(--font-mono); font-size:12px; color:#1a1a2e; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .app { font-size:11px; font-weight:500; flex-shrink:0; }
    .bar { height:4px; background:#f3f4f6; border-radius:2px; margin:5px 0; overflow:hidden; }
    .bar i { display:block; height:100%; border-radius:2px; }
    .facts { display:flex; flex-wrap:wrap; gap:4px 14px; font-size:11px; color:#6b7280; align-items:center; }
    .facts b { color:#1a1a2e; font-weight:500; }
    .scroll { display:inline-flex; align-items:center; gap:5px; }
    .gauge { width:36px; height:5px; background:#e5e7eb; border-radius:3px; overflow:hidden; display:inline-block; }
    .gauge i { display:block; height:100%; background:#1D9E75; }
    .err { color:#A32D2D; font-weight:500; }
    .at { color:#9ca3af; font-family:var(--font-mono); font-size:10px; margin-left:auto; }
  `],
})
export class SessionJourneyComponent {
  pages = input.required<PageVisit[]>();
  durationMs = input.required<number>();

  private total = computed(() => Math.max(1, this.pages().reduce((n, p) => n + p.durationMs, 0)));
  summary = computed(() => this.pages().map(p => `${p.path} ${formatMs(p.durationMs)}`).join(', '));

  share(p: PageVisit) { return Math.round((p.durationMs / this.total()) * 100); }
  weight(p: PageVisit) { return Math.max(p.durationMs, this.total() * 0.01); }
  color(app: string) { return APP_COLORS[app] || '#9ca3af'; }
  fmt(ms: number) { return formatMs(ms); }
  clock(ms: number) { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }
}
