import { Injectable, signal } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { MonoTypeOperatorFunction, Observable, defer, finalize, retry, tap, timer } from 'rxjs';
import { environment } from '../../../environments/environment.prod';

export interface MonSession {
  id: string;
  app: string;
  origin: string;
  user_agent: string;
  screen_w: number;
  screen_h: number;
  started_at: string;
  duration_ms: number;
  page_count: number;
  click_count: number;
  error_count: number;
}

export interface MonEvent {
  id: number;
  session_id: string;
  type: 'click' | 'scroll' | 'nav' | 'error' | 'dom' | 'vitals';
  ts: number;
  x: number | null;
  y: number | null;
  target: string | null;
  value: any;
}

export interface MonStats {
  total_sessions: string;
  total_clicks: string;
  total_errors: string;
  total_navigations: string;
  avg_duration_ms: string;
  freeflix_sessions: string;
  rag_sessions: string;
  monitoring_sessions: string;
  portfolio_sessions: string;
  toolkit_sessions?: string;              // newer backends only
  apps?: { app: string; sessions: number }[];
}

export interface MonErrorGroup {
  fingerprint: string;
  message: string;
  source: string | null;
  occurrences: number;
  sessions: number;
  first_ts: string;
  last_ts: string;
  apps: string[];
  latest_session: string;
}

export interface MonVitalsRow {
  path?: string;
  lcp: number | null; cls: number | null; inp: number | null; fcp: number | null; ttfb: number | null;
  samples: number; lcp_samples: number; inp_samples: number;
}

/** 'ok' = last request succeeded; 'waking' = retrying a server that is (probably)
 *  cold-starting on Render's free tier; 'down' = gave up after retries. */
export type ApiStatus = 'ok' | 'waking' | 'down';

// Render's free tier sleeps when idle; a cold start takes ~30–50 s and shows up
// as network errors or 502/503/504 meanwhile. Retry those for ~75 s, never others.
const RETRY_DELAYS = [2000, 4000, 6000, 8000, 10000, 15000, 15000, 15000];
const transient = (e: unknown) =>
  e instanceof HttpErrorResponse && (e.status === 0 || e.status === 502 || e.status === 503 || e.status === 504 || e.status === 429);

@Injectable({ providedIn: 'root' })
export class MonitoringService {
  private base = environment.apiUrl + '/monitoring';
  readonly status = signal<ApiStatus>('ok');
  private waking = 0;

  constructor(private http: HttpClient) {}

  private resilient<T>(): MonoTypeOperatorFunction<T> {
    return source => defer(() => {
      let counted = false;
      const done = () => { if (counted) { counted = false; this.waking--; } };
      return source.pipe(
        retry({
          count: RETRY_DELAYS.length,
          delay: (err, attempt) => {
            if (!transient(err)) throw err;
            if (!counted) { counted = true; this.waking++; }
            this.status.set('waking');
            return timer(RETRY_DELAYS[attempt - 1]);
          },
        }),
        tap({
          next: () => { done(); if (!this.waking) this.status.set('ok'); },
          error: err => { done(); if (transient(err)) this.status.set('down'); },
        }),
        finalize(done),
      );
    });
  }

  getStats(): Observable<MonStats> {
    return this.http.get<MonStats>(`${this.base}/stats`).pipe(this.resilient());
  }

  getSessions(filters: { app?: string; errors_only?: boolean; limit?: number; offset?: number } = {}) {
    const params: Record<string, string | number> = { limit: filters.limit || 25, offset: filters.offset || 0 };
    if (filters.app) params['app'] = filters.app;
    if (filters.errors_only) params['errors_only'] = 'true';
    return this.http.get<{ sessions: MonSession[]; total: number }>(
      `${this.base}/sessions`, { params }
    ).pipe(this.resilient());
  }

  getSessionDetail(id: string) {
    return this.http.get<{ session: MonSession; events: MonEvent[]; truncated?: boolean }>(
      `${this.base}/sessions/${id}`
    ).pipe(this.resilient());
  }

  getErrorGroups(days = 7) {
    return this.http.get<{ days: number; groups: MonErrorGroup[] }>(`${this.base}/errors`, { params: { days } })
      .pipe(this.resilient());
  }

  getVitals(days = 7) {
    return this.http.get<{ days: number; overall: MonVitalsRow; pages: MonVitalsRow[] }>(`${this.base}/vitals`, { params: { days } })
      .pipe(this.resilient());
  }
}
