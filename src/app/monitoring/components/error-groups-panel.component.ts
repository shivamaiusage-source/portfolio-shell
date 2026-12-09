import { Component, effect, inject, input, output, signal, untracked, OnDestroy } from '@angular/core';
import { Subscription } from 'rxjs';
import { MonitoringService, MonErrorGroup } from '../services/monitoring.service';
import { PANEL_STYLES, PanelState, panelErrorState, timeAgo } from './panel.shared';

@Component({
  selector: 'app-error-groups-panel',
  standalone: true,
  template: `
    <div class="pn-card">
      <div class="pn-head">
        <div>
          <div class="pn-title">Error groups</div>
          <div class="pn-sub">Identical errors (same message and source; numbers ignored) counted together.</div>
        </div>
        <div class="pn-days">
          @for (d of [1, 7, 30]; track d) {
            <button [class.on]="days() === d" (click)="setDays(d)">{{ d === 1 ? '24 h' : d + ' days' }}</button>
          }
        </div>
      </div>

      @switch (state()) {
        @case ('loading') { <div class="pn-state"><div class="spin"></div>Loading errors…</div> }
        @case ('unsupported') { <div class="pn-state">Error grouping needs the latest backend. Deploy the backend, then reload.</div> }
        @case ('error') { <div class="pn-state">Couldn't load error groups.<button (click)="load()">Retry</button></div> }
        @default {
          @if (!groups().length) {
            <div class="pn-state">No JavaScript errors in this period.</div>
          } @else {
            <div class="pn-wrap">
              <table class="pn-tbl">
                <thead><tr><th>Error</th><th class="num">Count</th><th class="num">Sessions</th><th>Last seen</th><th>Apps</th><th></th></tr></thead>
                <tbody>
                  @for (g of groups(); track g.fingerprint) {
                    <tr>
                      <td>
                        <div class="eg-msg">{{ g.message }}</div>
                        <div class="eg-src mono">{{ g.source || 'unknown source' }} · first seen {{ ago(g.first_ts) }}</div>
                      </td>
                      <td class="num"><b>{{ g.occurrences }}</b></td>
                      <td class="num">{{ g.sessions }}</td>
                      <td class="eg-when">{{ ago(g.last_ts) }}</td>
                      <td>{{ g.apps.join(', ') }}</td>
                      <td><button class="eg-open" (click)="openSession.emit(g.latest_session)">Latest session →</button></td>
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
    :host { margin-bottom: 4px; }
    .eg-msg { color:#A32D2D; font-family:var(--font-mono, monospace); font-size:12px; word-break:break-word; max-width:520px; }
    .eg-src { color:#9ca3af; font-size:11px; margin-top:3px; word-break:break-all; }
    .eg-when { white-space:nowrap; }
    .eg-open { font-size:11px; padding:4px 10px; border-radius:6px; border:1px solid #e8e9eb; background:#fff; color:#6b7280; cursor:pointer; white-space:nowrap; }
    .eg-open:hover { border-color:#185FA5; color:#185FA5; }
  `],
})
export class ErrorGroupsPanelComponent implements OnDestroy {
  private svc = inject(MonitoringService);
  refresh = input(0);
  openSession = output<string>();

  days = signal(7);
  state = signal<PanelState>('loading');
  groups = signal<MonErrorGroup[]>([]);
  private sub?: Subscription;
  private loaded = false;

  constructor() {
    effect(() => { this.refresh(); untracked(() => this.load(true)); });
  }

  ngOnDestroy() { this.sub?.unsubscribe(); }

  setDays(d: number) { this.days.set(d); this.load(); }

  load(background = false) {
    if (background && this.sub && !this.sub.closed) return;
    this.sub?.unsubscribe();
    if (!background || !this.loaded) this.state.set('loading');
    this.sub = this.svc.getErrorGroups(this.days()).subscribe({
      next: r => { this.groups.set(r.groups); this.loaded = true; this.state.set('ready'); },
      error: e => { if (!background || !this.loaded) this.state.set(panelErrorState(e)); },
    });
  }

  ago(ts: string | number) { return timeAgo(ts); }
}
