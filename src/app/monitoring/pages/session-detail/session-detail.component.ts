import { Component, OnInit, signal, inject, computed, ElementRef, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { MonitoringService, MonSession, MonEvent } from '../../services/monitoring.service';
import { Insights, TYPE_META, analyse, formatMs } from './session-insights';
import { SessionJourneyComponent } from '../../components/session/session-journey.component';
import { ActivityTimelineComponent } from '../../components/session/activity-timeline.component';
import { ClickMapComponent } from '../../components/session/click-map.component';
import { SessionHealthComponent } from '../../components/session/session-health.component';

type Filter = 'all' | 'click' | 'nav' | 'scroll' | 'error' | 'vitals' | 'dom';

@Component({
  selector: 'app-session-detail',
  standalone: true,
  imports: [CommonModule, SessionJourneyComponent, ActivityTimelineComponent, ClickMapComponent, SessionHealthComponent],
  templateUrl: './session-detail.component.html',
  styleUrl: './session-detail.component.scss'
})
export class SessionDetailComponent implements OnInit {
  private route  = inject(ActivatedRoute);
  private router = inject(Router);
  private svc    = inject(MonitoringService);
  @ViewChild('evList') evList?: ElementRef<HTMLElement>;
  @ViewChild(ActivityTimelineComponent) timeline?: ActivityTimelineComponent;

  session   = signal<MonSession | null>(null);
  events    = signal<MonEvent[]>([]);
  isLoading = signal(true);
  loadError = signal(false);
  truncated = signal(false);
  status = this.svc.status;
  copied = signal(false);

  // Event log controls
  activeFilter = signal<Filter>('all');
  search = signal('');
  range = signal<{ from: number; to: number } | null>(null);

  insights = computed<Insights | null>(() => {
    const s = this.session();
    return s && this.events().length ? analyse(s, this.events()) : null;
  });
  start = computed(() => this.events()[0]?.ts ?? 0);
  clicks = computed(() => this.events().filter(e => e.type === 'click'));

  /** Filter chips with how many events each would show. */
  filters = computed(() => {
    const count = (t: string) => this.events().filter(e => e.type === t).length;
    const chips: { key: Filter; label: string; n: number }[] = [{ key: 'all', label: 'All', n: this.events().length }];
    for (const t of ['nav', 'click', 'scroll', 'error', 'vitals', 'dom'] as Filter[]) {
      const n = count(t);
      if (n) chips.push({ key: t, label: TYPE_META[t].label, n });
    }
    return chips;
  });

  filteredEvents = computed(() => {
    const f = this.activeFilter(), q = this.search().trim().toLowerCase(), r = this.range(), start = this.start();
    return this.events().filter(e =>
      (f === 'all' || e.type === f) &&
      (!r || (e.ts - start >= r.from && e.ts - start < r.to)) &&
      (!q || this.describe(e).toLowerCase().includes(q) || (e.target || '').toLowerCase().includes(q)));
  });

  ngOnInit() { this.load(); }

  load() {
    const id = this.route.snapshot.paramMap.get('id')!;
    this.isLoading.set(true);
    this.loadError.set(false);
    this.svc.getSessionDetail(id).subscribe({
      next: (res) => {
        this.session.set(res.session);
        // ts is a BIGINT column, which Postgres sends as a string: make it a number once, here.
        this.events.set(res.events.map(e => ({ ...e, ts: Number(e.ts) })));
        this.truncated.set(!!res.truncated);
        this.isLoading.set(false);
      },
      // 404 = no such session; anything else = the server could not be reached
      error: (err) => { this.loadError.set(err?.status !== 404); this.isLoading.set(false); }
    });
  }

  goBack() { this.router.navigate(['/monitoring']); }

  setFilter(f: Filter) { this.activeFilter.set(f); }

  onRange(r: { from: number; to: number } | null) {
    this.range.set(r);
    this.evList?.nativeElement.scrollTo({ top: 0 });
  }
  clearRange() { this.range.set(null); this.timeline?.clear(); }

  async copyId() {
    try { await navigator.clipboard.writeText(this.session()!.id); this.copied.set(true); setTimeout(() => this.copied.set(false), 1500); } catch {}
  }

  // ── Event log helpers ──
  meta(type: string) { return TYPE_META[type] || TYPE_META['dom']; }

  /** One readable line per event. */
  describe(e: MonEvent): string {
    switch (e.type) {
      case 'nav': return `Opened ${e.target || '/'}`;
      case 'click': return `Clicked ${e.target || 'an element'}`;
      case 'scroll': return `Scrolled to ${e.value?.depth ?? '?'}% of the page`;
      case 'error': return e.value?.message || 'JavaScript error';
      case 'vitals': return this.vitalsLine(e.value) || 'Page speed measured';
      case 'dom': return `Page content changed (${e.value?.mutations ?? '?'} updates)`;
      default: return e.type;
    }
  }

  /** True where a new page starts in the (time-ordered) list: used for separators. */
  isNewPage(i: number): boolean {
    const list = this.filteredEvents();
    return list[i].type === 'nav' && i > 0;
  }

  vitalsLine(v: any): string {
    if (!v) return '';
    const parts: string[] = [];
    if (v.lcp != null) parts.push(`LCP ${(v.lcp / 1000).toFixed(2)}s`);
    if (v.cls != null) parts.push(`CLS ${(+v.cls).toFixed(3)}`);
    if (v.inp != null) parts.push(`INP ${Math.round(v.inp)}ms`);
    if (v.fcp != null) parts.push(`FCP ${(v.fcp / 1000).toFixed(2)}s`);
    if (v.ttfb != null) parts.push(`TTFB ${Math.round(v.ttfb)}ms`);
    return parts.join(' · ');
  }

  formatTs(ts: number): string {
    const diff = Math.max(0, Math.round((ts - this.start()) / 1000));
    return `${Math.floor(diff / 60)}:${String(diff % 60).padStart(2, '0')}`;
  }
  clockMs(ms: number): string { return this.formatTs(this.start() + ms); }

  formatDuration(ms: number): string { return formatMs(ms); }

  formatTime(iso: string): string {
    return new Date(iso).toLocaleString('en-IN', {
      day: '2-digit', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit'
    });
  }
}
