import { Component, OnInit, OnDestroy, signal, inject, computed } from '@angular/core';
import { CommonModule, NgTemplateOutlet } from '@angular/common';
import { Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { MonitoringService, MonSession, MonStats } from '../../services/monitoring.service';
import { VitalsPanelComponent } from '../../components/vitals-panel.component';
import { ErrorGroupsPanelComponent } from '../../components/error-groups-panel.component';

type View = 'overview' | 'sessions' | 'errors' | 'performance';

const APP_LIST = [
  { name: 'Portfolio',  color: '#378ADD' },
  { name: 'FreeFlix',   color: '#7F77DD' },
  { name: 'RAG',        color: '#1D9E75' },
  { name: 'Monitoring', color: '#f9e2af' },
  { name: 'Toolkit',    color: '#E8590C' },
];

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [CommonModule, NgTemplateOutlet, VitalsPanelComponent, ErrorGroupsPanelComponent],
  templateUrl: './dashboard.component.html',
  styleUrl: './dashboard.component.scss'
})
export class DashboardComponent implements OnInit, OnDestroy {
  private svc = inject(MonitoringService);
  private router = inject(Router);

  readonly PAGE_SIZE = 25;
  readonly REFRESH_MS = 30000;

  stats = signal<MonStats | null>(null);
  sessions = signal<MonSession[]>([]);
  total = signal(0);
  page = signal(0);
  isLoading = signal(true);
  loadError = signal(false);
  lastUpdated = signal<Date | null>(null);
  refreshTick = signal(0);           // child panels reload when this changes
  status = this.svc.status;
  selectedApp = signal('');
  errorsOnly = signal(false);
  activeView = signal<View>('overview');

  private refreshTimer: ReturnType<typeof setInterval> | undefined;
  private statsSub?: Subscription;
  private sessionsSub?: Subscription;
  private onVisible = () => { if (!document.hidden) this.refresh(); };

  apps = [{ label: 'All', value: '' }, ...APP_LIST.map(a => ({ label: a.name, value: a.name }))];

  viewTitle = computed(() => {
    switch (this.activeView()) {
      case 'sessions':    return 'All Sessions';
      case 'errors':      return 'Errors';
      case 'performance': return 'Performance';
      default:            return 'Overview';
    }
  });

  /** Sessions per app: from the grouped list when the backend sends it, else the fixed fields. */
  appDist = computed(() => {
    const s = this.stats();
    if (!s) return [];
    const legacy: Record<string, string | undefined> = {
      Portfolio: s.portfolio_sessions, FreeFlix: s.freeflix_sessions, RAG: s.rag_sessions,
      Monitoring: s.monitoring_sessions, Toolkit: s.toolkit_sessions,
    };
    const count = (name: string) => s.apps ? (s.apps.find(a => a.app === name)?.sessions ?? 0) : +(legacy[name] || 0);
    const known = APP_LIST.map(a => ({ name: a.name, color: a.color, count: count(a.name) }));
    const others = (s.apps || []).filter(a => !APP_LIST.some(k => k.name === a.app))
      .map(a => ({ name: a.app, color: '#9ca3af', count: a.sessions }));
    return [...known, ...others];
  });

  maxSessions = computed(() => Math.max(1, ...this.appDist().map(a => a.count)));
  pageCount = computed(() => Math.max(1, Math.ceil(this.total() / this.PAGE_SIZE)));
  rangeLabel = computed(() => {
    if (!this.total()) return '0 sessions';
    const from = this.page() * this.PAGE_SIZE + 1;
    return `${from}–${Math.min(this.total(), from + this.PAGE_SIZE - 1)} of ${this.total()}`;
  });

  ngOnInit() {
    this.loadAll();
    // Auto-refresh only while the tab is visible; catch up as soon as it is shown again.
    this.refreshTimer = setInterval(() => { if (!document.hidden) this.refresh(); }, this.REFRESH_MS);
    document.addEventListener('visibilitychange', this.onVisible);
  }

  ngOnDestroy() {
    clearInterval(this.refreshTimer);
    document.removeEventListener('visibilitychange', this.onVisible);
    this.statsSub?.unsubscribe();
    this.sessionsSub?.unsubscribe();
  }

  /** Background refresh: skipped while a previous load is still running (no overlapping requests). */
  refresh() {
    if (this.statsSub && !this.statsSub.closed) return;
    if (this.sessionsSub && !this.sessionsSub.closed) return;
    this.loadAll(true);
  }

  loadAll(background = false) {
    this.loadStats();
    this.loadSessions(background);
    this.refreshTick.update(n => n + 1);
  }

  retry() {
    this.loadError.set(false);
    this.loadAll();
  }

  loadStats() {
    this.statsSub?.unsubscribe();
    this.statsSub = this.svc.getStats().subscribe({
      next: s => { this.stats.set(s); this.lastUpdated.set(new Date()); },
      error: () => this.loadError.set(true),
    });
  }

  /** A user action (filter, page) cancels any request in flight, so stale results never overwrite newer ones. */
  loadSessions(background = false) {
    this.sessionsSub?.unsubscribe();
    if (!background) this.isLoading.set(true);
    this.sessionsSub = this.svc.getSessions({
      app: this.selectedApp() || undefined,
      errors_only: this.errorsOnly(),
      limit: this.PAGE_SIZE,
      offset: this.page() * this.PAGE_SIZE,
    }).subscribe({
      next: (res) => {
        this.sessions.set(res.sessions);
        this.total.set(res.total);
        this.isLoading.set(false);
        this.loadError.set(false);
        // Rows can disappear (retention) between pages; step back if this page is now empty.
        if (!res.sessions.length && this.page() > 0) { this.page.set(this.pageCount() - 1); this.loadSessions(); }
      },
      error: () => { this.isLoading.set(false); this.loadError.set(true); }
    });
  }

  setView(view: View) {
    this.activeView.set(view);
    this.errorsOnly.set(view === 'errors');
    this.page.set(0);
    if (view !== 'performance') this.loadSessions();
  }

  setFilter(app: string) {
    this.selectedApp.set(app);
    this.page.set(0);
    this.loadSessions();
  }

  toggleErrors() {
    this.errorsOnly.update(v => !v);
    this.page.set(0);
    this.loadSessions();
  }

  goToPage(p: number) {
    if (p < 0 || p >= this.pageCount() || p === this.page()) return;
    this.page.set(p);
    this.loadSessions();
  }

  openSession(id: string) {
    this.router.navigate(['/monitoring/session', id]);
  }

  formatDuration(ms: number): string {
    if (!ms || ms <= 0) return '0s';
    const s = Math.floor(ms / 1000);
    if (s < 60) return `${s}s`;
    return `${Math.floor(s / 60)}m ${s % 60}s`;
  }

  formatTime(iso: string): string {
    return new Date(iso).toLocaleString('en-IN', {
      day: '2-digit', month: 'short',
      hour: '2-digit', minute: '2-digit'
    });
  }

  avgDuration(): string {
    return this.formatDuration(parseFloat(this.stats()?.avg_duration_ms || '0'));
  }

  barWidth(count: number): string {
    return Math.round((count / this.maxSessions()) * 100) + '%';
  }

  appCount(name: string): number {
    return this.appDist().find(a => a.name === name)?.count ?? 0;
  }

  getBrowser(ua: string): string {
    if (ua?.includes('Edg/')) return 'Edge';
    if (ua?.includes('Chrome')) return 'Chrome';
    if (ua?.includes('Firefox')) return 'Firefox';
    if (ua?.includes('Safari')) return 'Safari';
    return 'Unknown';
  }
}
