import { Component, computed, input, signal } from '@angular/core';
import { MonEvent } from '../../services/monitoring.service';
import { PageVisit, RageClick } from '../../pages/session-detail/session-insights';

/** Where the visitor clicked (heat map, per page) and which elements got the most clicks. */
@Component({
  selector: 'app-click-map',
  standalone: true,
  template: `
    <div class="card">
      <div class="head">
        <div class="title">Clicks</div>
        <div class="sub">{{ shown().length }} click{{ shown().length === 1 ? '' : 's' }}{{ page() ? ' on ' + page() : '' }}</div>
      </div>

      @if (pageOptions().length > 1) {
        <div class="tabs">
          <button [class.on]="!page()" (click)="page.set(null)">All pages</button>
          @for (p of pageOptions(); track p) {
            <button [class.on]="page() === p" (click)="page.set(p)" [title]="p">{{ p }}</button>
          }
        </div>
      }

      <div class="screen" [style.aspect-ratio]="ratio()">
        <span class="dims">{{ screenW() || '?' }}×{{ screenH() || '?' }} viewport</span>
        @for (c of shown(); track c.id; let i = $index) {
          <span class="heat" [style.left.%]="x(c)" [style.top.%]="y(c)"></span>
        }
        @for (c of shown(); track c.id; let i = $index) {
          <span class="dot" [style.left.%]="x(c)" [style.top.%]="y(c)"
                [title]="'#' + (i + 1) + ' ' + (c.target || 'unknown element') + ' (' + c.x + ', ' + c.y + ')'"></span>
        }
        @for (r of rage(); track r.at) {
          <span class="rage" [style.left.%]="pctX(r.x)" [style.top.%]="pctY(r.y)" [title]="r.count + ' rapid clicks'">{{ r.count }}×</span>
        }
        @if (!shown().length) { <span class="none">No clicks{{ page() ? ' on this page' : '' }}</span> }
      </div>

      @if (topTargets().length) {
        <div class="top">
          <div class="toph">Most clicked</div>
          @for (t of topTargets(); track t.target) {
            <div class="trow">
              <span class="tname" [title]="t.target">{{ t.target }}</span>
              <span class="tbar"><i [style.width.%]="(t.count / topTargets()[0].count) * 100"></i></span>
              <span class="tn">{{ t.count }}</span>
            </div>
          }
        </div>
      }
    </div>
  `,
  styles: [`
    :host { display:block; }
    .card { background:#fff; border:1px solid #e8e9eb; border-radius:12px; padding:16px 20px; }
    .head { display:flex; justify-content:space-between; align-items:baseline; margin-bottom:10px; }
    .title { font-size:14px; font-weight:500; color:#1a1a2e; }
    .sub { font-size:12px; color:#9ca3af; }
    .tabs { display:flex; gap:4px; flex-wrap:wrap; margin-bottom:10px; }
    .tabs button { font-size:11px; font-family:var(--font-mono); padding:3px 9px; border-radius:12px; border:1px solid #e8e9eb; background:#fff; color:#6b7280; cursor:pointer; max-width:180px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .tabs button.on { background:#EEEDFE; border-color:#7F77DD; color:#3C3489; }
    .screen { position:relative; width:100%; max-height:340px; background:linear-gradient(#f8fafc, #f1f5f9); border:1px solid #e5e7eb; border-radius:8px; overflow:hidden; }
    .dims { position:absolute; right:8px; bottom:6px; font-size:9px; color:#cbd5e1; font-family:var(--font-mono); }
    .heat { position:absolute; width:70px; height:70px; transform:translate(-50%,-50%); border-radius:50%; pointer-events:none;
            background:radial-gradient(circle, rgba(239,68,68,.35) 0%, rgba(249,115,22,.18) 40%, rgba(250,204,21,0) 70%); }
    .dot { position:absolute; width:8px; height:8px; transform:translate(-50%,-50%); border-radius:50%; background:#7F77DD; border:1.5px solid #fff; box-shadow:0 0 0 1px rgba(127,119,221,.4); cursor:default; }
    .rage { position:absolute; transform:translate(-50%,-160%); font-size:10px; font-weight:600; color:#fff; background:#D97706; padding:1px 5px; border-radius:8px; }
    .none { position:absolute; inset:0; display:flex; align-items:center; justify-content:center; font-size:12px; color:#9ca3af; }
    .top { margin-top:14px; display:flex; flex-direction:column; gap:6px; }
    .toph { font-size:11px; color:#9ca3af; text-transform:uppercase; letter-spacing:.04em; }
    .trow { display:flex; align-items:center; gap:8px; font-size:11px; }
    .tname { flex:0 1 45%; font-family:var(--font-mono); color:#374151; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .tbar { flex:1; height:6px; background:#f3f4f6; border-radius:3px; overflow:hidden; }
    .tbar i { display:block; height:100%; background:#7F77DD; border-radius:3px; }
    .tn { width:24px; text-align:right; color:#1a1a2e; font-weight:500; }
  `],
})
export class ClickMapComponent {
  clicks = input.required<MonEvent[]>();
  pages = input.required<PageVisit[]>();
  sessionStart = input.required<number>();
  screenW = input<number | null>(null);
  screenH = input<number | null>(null);
  rageClicks = input<RageClick[]>([]);
  page = signal<string | null>(null);

  ratio = computed(() => `${this.screenW() || 16} / ${this.screenH() || 9}`);
  pageOptions = computed(() => [...new Set(this.pages().map(p => p.path))]);

  private pageOf(ts: number): string {
    const rel = ts - this.sessionStart();
    return [...this.pages()].reverse().find(p => rel >= p.start)?.path || this.pages()[0]?.path || '/';
  }
  shown = computed(() => {
    const p = this.page();
    return this.clicks().filter(c => c.x !== null && c.y !== null && (!p || this.pageOf(c.ts) === p));
  });
  rage = computed(() => {
    const p = this.page();
    return this.rageClicks().filter(r => !p || this.pageOf(this.sessionStart() + r.at) === p);
  });
  topTargets = computed(() => {
    const counts = new Map<string, number>();
    for (const c of this.shown()) { const t = c.target || 'unknown element'; counts.set(t, (counts.get(t) || 0) + 1); }
    return [...counts].map(([target, count]) => ({ target, count })).sort((a, b) => b.count - a.count).slice(0, 5);
  });

  pctX(px: number) { return Math.min(99, Math.max(1, (px / (this.screenW() || 1920)) * 100)); }
  pctY(px: number) { return Math.min(99, Math.max(1, (px / (this.screenH() || 1080)) * 100)); }
  x(c: MonEvent) { return this.pctX(c.x || 0); }
  y(c: MonEvent) { return this.pctY(c.y || 0); }
}
