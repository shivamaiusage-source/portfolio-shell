import { Component, effect, inject, input, signal, untracked, OnDestroy } from '@angular/core';
import { Subscription } from 'rxjs';
import { MonitoringService, MonVitalsRow } from '../services/monitoring.service';
import { PANEL_STYLES, PanelState, panelErrorState } from './panel.shared';

type Metric = 'lcp' | 'inp' | 'cls' | 'fcp' | 'ttfb';
type Rating = 'good' | 'ni' | 'poor' | 'none';

// Google's Core Web Vitals thresholds (good ≤ first, poor > second), assessed at p75.
const METRICS: { key: Metric; label: string; hint: string; good: number; poor: number; unit: 'ms' | '' }[] = [
  { key: 'lcp',  label: 'LCP',  hint: 'Largest Contentful Paint: when the main content appeared', good: 2500, poor: 4000, unit: 'ms' },
  { key: 'inp',  label: 'INP',  hint: 'Interaction to Next Paint: delay after clicks and key presses', good: 200, poor: 500, unit: 'ms' },
  { key: 'cls',  label: 'CLS',  hint: 'Cumulative Layout Shift: how much the page jumped around', good: 0.1, poor: 0.25, unit: '' },
  { key: 'fcp',  label: 'FCP',  hint: 'First Contentful Paint: first text or image on screen', good: 1800, poor: 3000, unit: 'ms' },
  { key: 'ttfb', label: 'TTFB', hint: 'Time to First Byte: server and network response time', good: 800, poor: 1800, unit: 'ms' },
];

@Component({
  selector: 'app-vitals-panel',
  standalone: true,
  template: `
    <div class="pn-card">
      <div class="pn-head">
        <div>
          <div class="pn-title">Web Vitals (75th percentile)</div>
          <div class="pn-sub">Real visits, measured in visitors' browsers. Green is good, amber needs improvement, red is poor.</div>
        </div>
        <div class="pn-days">
          @for (d of [1, 7, 30]; track d) {
            <button [class.on]="days() === d" (click)="setDays(d)">{{ d === 1 ? '24 h' : d + ' days' }}</button>
          }
        </div>
      </div>

      @switch (state()) {
        @case ('loading') { <div class="pn-state"><div class="spin"></div>Loading Web Vitals…</div> }
        @case ('unsupported') { <div class="pn-state">Web Vitals need the latest backend. Deploy the backend, then reload.</div> }
        @case ('error') { <div class="pn-state">Couldn't load Web Vitals.<button (click)="load()">Retry</button></div> }
        @default {
          @if (!overall()?.samples) {
            <div class="pn-state">No measurements yet. Vitals are sent when a visitor leaves or hides a page.</div>
          } @else {
            <div class="vt-grid">
              @for (m of metrics; track m.key) {
                <div class="vt-card" [class]="'vt-card r-' + rate(m.key, overall()![m.key])" [title]="m.hint">
                  <div class="vt-label">{{ m.label }}</div>
                  <div class="vt-value">{{ fmt(m.key, overall()![m.key]) }}</div>
                  <div class="vt-note">{{ ratingLabel(rate(m.key, overall()![m.key])) }}</div>
                </div>
              }
            </div>
            <div class="pn-sub vt-samples">
              {{ overall()!.samples }} page loads · LCP measured in {{ overall()!.lcp_samples }}, INP in {{ overall()!.inp_samples }}
              (pages left before any click have no INP; some browsers don't support every metric)
            </div>
            <div class="pn-wrap">
              <table class="pn-tbl">
                <thead><tr><th>Page</th>@for (m of metrics; track m.key) {<th class="num">{{ m.label }}</th>}<th class="num">Loads</th></tr></thead>
                <tbody>
                  @for (p of pages(); track p.path) {
                    <tr>
                      <td class="mono">{{ p.path }}</td>
                      @for (m of metrics; track m.key) {
                        <td class="num mono"><span class="dot" [class]="'dot r-' + rate(m.key, p[m.key])"></span>{{ fmt(m.key, p[m.key]) }}</td>
                      }
                      <td class="num">{{ p.samples }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
        }
      }
    </div>
  `,
  styles: [PANEL_STYLES, `
    .vt-grid { display:grid; grid-template-columns:repeat(5, 1fr); gap:12px; padding:16px 20px 8px; }
    .vt-card { border:1px solid #e8e9eb; border-radius:10px; padding:12px 14px; border-top-width:3px; }
    .vt-label { font-size:12px; color:#6b7280; font-weight:500; }
    .vt-value { font-size:22px; font-weight:600; color:#1a1a2e; margin:4px 0 2px; font-family:var(--font-mono, monospace); }
    .vt-note { font-size:11px; color:#9ca3af; }
    .vt-samples { padding:0 20px 12px; }
    .r-good { border-top-color:#1D9E75; } .r-ni { border-top-color:#D97706; }
    .r-poor { border-top-color:#DC2626; } .r-none { border-top-color:#e8e9eb; }
    .dot { display:inline-block; width:7px; height:7px; border-radius:50%; margin-right:6px; background:#d1d5db; }
    .dot.r-good { background:#1D9E75; } .dot.r-ni { background:#D97706; } .dot.r-poor { background:#DC2626; }
    @media (max-width: 900px) { .vt-grid { grid-template-columns:repeat(2, 1fr); } }
  `],
})
export class VitalsPanelComponent implements OnDestroy {
  private svc = inject(MonitoringService);
  refresh = input(0);

  readonly metrics = METRICS;
  days = signal(7);
  state = signal<PanelState>('loading');
  overall = signal<MonVitalsRow | null>(null);
  pages = signal<MonVitalsRow[]>([]);
  private sub?: Subscription;

  constructor() {
    effect(() => { this.refresh(); untracked(() => this.load(true)); });
  }

  ngOnDestroy() { this.sub?.unsubscribe(); }

  setDays(d: number) { this.days.set(d); this.load(); }

  /** background = periodic refresh: skipped while a load is running, and keeps current data visible. */
  load(background = false) {
    if (background && this.sub && !this.sub.closed) return;
    this.sub?.unsubscribe();
    if (!background || !this.overall()) this.state.set('loading');
    this.sub = this.svc.getVitals(this.days()).subscribe({
      next: r => { this.overall.set(r.overall); this.pages.set(r.pages); this.state.set('ready'); },
      error: e => { if (!background || !this.overall()) this.state.set(panelErrorState(e)); },
    });
  }

  rate(key: Metric, v: number | null): Rating {
    if (v === null || v === undefined) return 'none';
    const m = METRICS.find(x => x.key === key)!;
    return v <= m.good ? 'good' : v <= m.poor ? 'ni' : 'poor';
  }

  ratingLabel(r: Rating): string {
    return { good: 'Good', ni: 'Needs improvement', poor: 'Poor', none: 'No data' }[r];
  }

  fmt(key: Metric, v: number | null): string {
    if (v === null || v === undefined) return '–';
    if (key === 'cls') return (+v).toFixed(3);
    return v >= 1000 ? (v / 1000).toFixed(2) + ' s' : Math.round(v) + ' ms';
  }
}
