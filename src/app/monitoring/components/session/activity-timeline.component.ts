import { Component, computed, input, output, signal } from '@angular/core';
import { APP_COLORS, Insights, TYPE_META, formatMs } from '../../pages/session-detail/session-insights';

const LANES = ['nav', 'click', 'scroll', 'error', 'vitals', 'dom'];

/** One lane per event type over the session's time; bar height = how much happened.
 *  Clicking a column selects that moment so the event log can jump to it. */
@Component({
  selector: 'app-activity-timeline',
  standalone: true,
  template: `
    <div class="card">
      <div class="head">
        <div class="title">Activity over time</div>
        <div class="sub">Click a column to see those events · each column ≈ {{ fmt(data().activity.bucketMs) }}</div>
      </div>

      <div class="chart">
        <!-- page band: which page was open when -->
        <div class="lane">
          <div class="lname">Page</div>
          <div class="band">
            @for (p of data().pages; track p.index) {
              <div class="pseg" [style.left.%]="pct(p.start)" [style.width.%]="pct(p.end - p.start)"
                   [style.background]="appColor(p.app)" [title]="p.path + ' (' + fmt(p.durationMs) + ')'"></div>
            }
          </div>
        </div>

        @for (lane of lanes(); track lane) {
          <div class="lane">
            <div class="lname"><i class="ti" [class]="meta(lane).icon" [style.color]="meta(lane).color"></i>{{ meta(lane).label }}</div>
            <div class="cols">
              @for (n of data().activity.buckets[lane]; track $index) {
                <button class="col" [class.sel]="selected() === $index" (click)="pick($index)"
                        [title]="n + ' ' + meta(lane).label.toLowerCase() + ' around ' + clock($index)">
                  @if (n) { <i [style.height.%]="height(n, lane)" [style.background]="meta(lane).color"></i> }
                </button>
              }
            </div>
          </div>
        }

        @if (data().rageClicks.length) {
          <div class="lane">
            <div class="lname rage"><i class="ti ti-mood-angry"></i>Rage clicks</div>
            <div class="band marks">
              @for (r of data().rageClicks; track r.at) {
                <span class="mark" [style.left.%]="pct(r.at)" [title]="r.count + ' rapid clicks on ' + (r.target || 'an element') + ' at ' + clockMs(r.at)">⚡</span>
              }
            </div>
          </div>
        }

        <div class="lane axis">
          <div class="lname"></div>
          <div class="ticks">
            @for (t of ticks(); track t) { <span>{{ t }}</span> }
          </div>
        </div>
      </div>
    </div>
  `,
  styles: [`
    :host { display:block; }
    .card { background:#fff; border:1px solid #e8e9eb; border-radius:12px; padding:16px 20px; }
    .head { display:flex; justify-content:space-between; align-items:baseline; gap:10px; flex-wrap:wrap; margin-bottom:12px; }
    .title { font-size:14px; font-weight:500; color:#1a1a2e; }
    .sub { font-size:11px; color:#9ca3af; }
    .chart { display:flex; flex-direction:column; gap:4px; }
    .lane { display:flex; align-items:stretch; gap:10px; }
    .lname { width:96px; flex-shrink:0; font-size:11px; color:#6b7280; display:flex; align-items:center; gap:5px; }
    .lname i { font-size:13px; }
    .rage { color:#B45309; }
    .band { flex:1; position:relative; height:12px; background:#f3f4f6; border-radius:4px; overflow:hidden; }
    .pseg { position:absolute; top:0; bottom:0; opacity:.75; border-right:1px solid #fff; }
    .marks { overflow:visible; background:transparent; height:18px; }
    .mark { position:absolute; transform:translateX(-50%); font-size:13px; cursor:default; }
    .cols { flex:1; display:flex; gap:1px; height:26px; align-items:flex-end; background:#fafafa; border-radius:4px; }
    .col { flex:1; height:100%; display:flex; align-items:flex-end; padding:0; border:0; background:transparent; cursor:pointer; border-radius:2px; }
    .col:hover, .col.sel { background:#EFF6FF; }
    .col i { display:block; width:100%; border-radius:2px 2px 0 0; min-height:3px; }
    .axis .ticks { flex:1; display:flex; justify-content:space-between; font-size:10px; color:#9ca3af; font-family:var(--font-mono); padding-top:2px; }
    @media (max-width: 600px) { .lname { width:70px; font-size:10px; } }
  `],
})
export class ActivityTimelineComponent {
  data = input.required<Insights>();
  /** Emits the selected time range (ms since session start), or null to clear. */
  range = output<{ from: number; to: number } | null>();
  selected = signal<number | null>(null);

  lanes = computed(() => LANES.filter(l => this.data().activity.buckets[l]?.some(n => n > 0)));
  ticks = computed(() => [0, 1, 2, 3, 4].map(i => this.clockMs((this.span() / 4) * i)));
  private span = computed(() => Math.max(1, this.data().activity.bucketMs * 40));

  meta(t: string) { return TYPE_META[t] || TYPE_META['dom']; }
  appColor(app: string) { return APP_COLORS[app] || '#9ca3af'; }
  pct(ms: number) { return Math.max(0, Math.min(100, (ms / this.span()) * 100)); }
  height(n: number, lane: string) {
    // DOM changes are far more frequent than anything else: scale that lane on its own.
    const max = lane === 'dom' ? Math.max(...this.data().activity.buckets['dom']) : this.data().activity.max;
    return Math.max(12, Math.round((n / Math.max(1, max)) * 100));
  }
  fmt(ms: number) { return formatMs(ms); }
  clock(bucket: number) { return this.clockMs(bucket * this.data().activity.bucketMs); }
  clockMs(ms: number) { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }

  pick(bucket: number) {
    if (this.selected() === bucket) { this.selected.set(null); this.range.emit(null); return; }
    this.selected.set(bucket);
    const w = this.data().activity.bucketMs;
    this.range.emit({ from: bucket * w, to: (bucket + 1) * w });
  }
  clear() { this.selected.set(null); }
}
