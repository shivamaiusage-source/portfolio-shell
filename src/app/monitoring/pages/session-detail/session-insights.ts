import { MonEvent, MonSession } from '../../services/monitoring.service';

/* Turns a session's raw events into things a person can read at a glance.
   Pure functions: no Angular, easy to reason about and test. */

export const APP_COLORS: Record<string, string> = {
  Portfolio: '#378ADD', FreeFlix: '#7F77DD', RAG: '#1D9E75', Monitoring: '#D4A72C', Toolkit: '#E8590C',
};
export const TYPE_META: Record<string, { label: string; color: string; icon: string }> = {
  nav:    { label: 'Page views', color: '#378ADD', icon: 'ti-arrow-right' },
  click:  { label: 'Clicks',     color: '#7F77DD', icon: 'ti-click' },
  scroll: { label: 'Scrolls',    color: '#1D9E75', icon: 'ti-arrows-down-up' },
  error:  { label: 'Errors',     color: '#E24B4A', icon: 'ti-alert-circle' },
  vitals: { label: 'Web Vitals', color: '#D97706', icon: 'ti-gauge' },
  dom:    { label: 'Page changes', color: '#9ca3af', icon: 'ti-layout' },
};

export interface PageVisit {
  index: number;
  path: string;
  app: string;
  start: number;          // ms since session start
  end: number;
  durationMs: number;
  clicks: number;
  maxScroll: number | null;
  errors: number;
}

export interface Device { browser: string; os: string; type: 'Desktop' | 'Tablet' | 'Mobile'; screen: string; }

export interface RageClick { at: number; count: number; target: string | null; x: number; y: number; }

export interface ErrorGroup { message: string; source: string | null; count: number; firstAt: number; page: string; stack: string | null; }

export type Rating = 'good' | 'ni' | 'poor';
export interface VitalScore { key: string; label: string; value: string; rating: Rating; hint: string; }

export interface Insights {
  start: number;
  durationMs: number;
  pages: PageVisit[];
  device: Device;
  clicksPerMin: number;
  maxScroll: number | null;
  rageClicks: RageClick[];
  errors: ErrorGroup[];
  vitals: VitalScore[];
  activity: { buckets: Record<string, number[]>; bucketMs: number; max: number };
  story: string[];
}

export function formatMs(ms: number): string {
  if (!ms || ms < 1000) return ms > 0 ? `${Math.round(ms)}ms` : '0s';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m ${s % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

export function parseDevice(ua: string | null | undefined, w?: number | null, h?: number | null): Device {
  ua = ua || '';
  const ver = (re: RegExp) => (ua!.match(re)?.[1] || '').split('.')[0];
  let browser = 'Unknown';
  if (/Edg\//.test(ua)) browser = `Edge ${ver(/Edg\/([\d.]+)/)}`;
  else if (/OPR\//.test(ua)) browser = `Opera ${ver(/OPR\/([\d.]+)/)}`;
  else if (/Firefox\//.test(ua)) browser = `Firefox ${ver(/Firefox\/([\d.]+)/)}`;
  else if (/Chrome\//.test(ua)) browser = `Chrome ${ver(/Chrome\/([\d.]+)/)}`;
  else if (/Safari\//.test(ua)) browser = `Safari ${ver(/Version\/([\d.]+)/)}`;
  browser = browser.trim();

  let os = 'Unknown';
  if (/Android/.test(ua)) os = 'Android';
  else if (/iPhone|iPad|iPod/.test(ua)) os = 'iOS';
  else if (/Windows/.test(ua)) os = 'Windows';
  else if (/Mac OS X|Macintosh/.test(ua)) os = 'macOS';
  else if (/CrOS/.test(ua)) os = 'ChromeOS';
  else if (/Linux/.test(ua)) os = 'Linux';

  const narrow = Math.min(w || 9999, h || 9999);
  const type: Device['type'] = /iPad|Tablet/.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua)) ? 'Tablet'
    : /Mobi|iPhone|Android/.test(ua) || narrow < 500 ? 'Mobile' : 'Desktop';
  return { browser, os, type, screen: w && h ? `${w}×${h}` : 'unknown' };
}

const VITALS: { key: string; label: string; good: number; poor: number; hint: string; fmt: (v: number) => string }[] = [
  { key: 'lcp', label: 'LCP', good: 2500, poor: 4000, hint: 'Main content appeared', fmt: v => (v / 1000).toFixed(2) + 's' },
  { key: 'inp', label: 'INP', good: 200, poor: 500, hint: 'Delay after clicks', fmt: v => Math.round(v) + 'ms' },
  { key: 'cls', label: 'CLS', good: 0.1, poor: 0.25, hint: 'Layout jumping', fmt: v => v.toFixed(3) },
  { key: 'fcp', label: 'FCP', good: 1800, poor: 3000, hint: 'First content on screen', fmt: v => (v / 1000).toFixed(2) + 's' },
  { key: 'ttfb', label: 'TTFB', good: 800, poor: 1800, hint: 'Server response', fmt: v => Math.round(v) + 'ms' },
];
export const rate = (v: number, good: number, poor: number): Rating => v <= good ? 'good' : v <= poor ? 'ni' : 'poor';

/** Three or more clicks within a second, close together: the visitor was probably frustrated. */
function findRageClicks(clicks: MonEvent[], start: number): RageClick[] {
  const out: RageClick[] = [];
  let i = 0;
  while (i < clicks.length) {
    let j = i + 1;
    while (j < clicks.length && clicks[j].ts - clicks[j - 1].ts <= 1000
      && Math.abs((clicks[j].x ?? 0) - (clicks[i].x ?? 0)) <= 40 && Math.abs((clicks[j].y ?? 0) - (clicks[i].y ?? 0)) <= 40) j++;
    if (j - i >= 3) out.push({ at: clicks[i].ts - start, count: j - i, target: clicks[i].target, x: clicks[i].x ?? 0, y: clicks[i].y ?? 0 });
    i = j;
  }
  return out;
}

export function analyse(session: MonSession, events: MonEvent[]): Insights {
  const start = events[0]?.ts ?? 0;
  const lastTs = events[events.length - 1]?.ts ?? start;
  const durationMs = Math.max(session.duration_ms || 0, lastTs - start);
  const end = start + durationMs;

  // ── Pages: each nav starts a visit that lasts until the next nav (or the session end)
  const navs = events.filter(e => e.type === 'nav');
  const pages: PageVisit[] = navs.map((n, i) => {
    const s = n.ts, e = navs[i + 1]?.ts ?? Math.max(end, s);
    const inside = events.filter(x => x.ts >= s && x.ts < (navs[i + 1] ? e : Infinity));
    const depths = inside.filter(x => x.type === 'scroll' && typeof x.value?.depth === 'number').map(x => x.value.depth as number);
    return {
      index: i, path: n.target || '/', app: n.value?.app || session.app,
      start: s - start, end: e - start, durationMs: Math.max(0, e - s),
      clicks: inside.filter(x => x.type === 'click').length,
      maxScroll: depths.length ? Math.min(100, Math.max(...depths)) : null,
      errors: inside.filter(x => x.type === 'error').length,
    };
  });
  const pageAt = (ts: number) => [...pages].reverse().find(p => ts - start >= p.start)?.path || pages[0]?.path || '/';

  // ── Errors grouped by message + source
  const errMap = new Map<string, ErrorGroup>();
  for (const e of events.filter(x => x.type === 'error')) {
    const message = e.value?.message || '(no message)';
    const key = message + '|' + (e.target || '');
    const g = errMap.get(key);
    if (g) g.count++;
    else errMap.set(key, { message, source: e.target, count: 1, firstAt: e.ts - start, page: pageAt(e.ts), stack: e.value?.stack || null });
  }
  const errors = [...errMap.values()].sort((a, b) => b.count - a.count);

  // ── Web Vitals: the latest measurement of the session
  const v = [...events].reverse().find(e => e.type === 'vitals')?.value;
  const vitals: VitalScore[] = v ? VITALS.filter(m => typeof v[m.key] === 'number')
    .map(m => ({ key: m.key, label: m.label, hint: m.hint, value: m.fmt(v[m.key]), rating: rate(v[m.key], m.good, m.poor) })) : [];

  // ── Activity over time, per type (for the swimlane chart)
  const BUCKETS = 40;
  const bucketMs = Math.max(1000, durationMs / BUCKETS);
  const buckets: Record<string, number[]> = {};
  for (const e of events) {
    const b = Math.min(BUCKETS - 1, Math.floor((e.ts - start) / bucketMs));
    (buckets[e.type] ||= new Array(BUCKETS).fill(0))[b]++;
  }
  const max = Math.max(1, ...Object.entries(buckets).filter(([t]) => t !== 'dom').flatMap(([, a]) => a));

  const clicks = events.filter(e => e.type === 'click' && e.x !== null);
  const rageClicks = findRageClicks(clicks, start);
  const allDepths = pages.map(p => p.maxScroll).filter((d): d is number => d !== null);
  const maxScroll = allDepths.length ? Math.max(...allDepths) : null;
  const device = parseDevice(session.user_agent, session.screen_w, session.screen_h);
  const clickCount = events.filter(e => e.type === 'click').length;
  const clicksPerMin = durationMs >= 10000 ? Math.round((clickCount / (durationMs / 60000)) * 10) / 10 : clickCount;

  const insights: Insights = { start, durationMs, pages, device, clicksPerMin, maxScroll, rageClicks, errors, vitals,
    activity: { buckets, bucketMs, max }, story: [] };
  insights.story = tellStory(insights, clickCount);
  return insights;
}

/** A few plain-English sentences summarising the visit. */
function tellStory(i: Insights, clickCount: number): string[] {
  const s: string[] = [];
  const d = i.device;
  const pages = i.pages.length;
  s.push(`${d.type} visitor on ${d.browser}${d.os !== 'Unknown' ? ' (' + d.os + ')' : ''} stayed ${formatMs(i.durationMs)} and viewed ${pages} page${pages === 1 ? '' : 's'}.`);
  if (pages > 1) {
    const top = [...i.pages].sort((a, b) => b.durationMs - a.durationMs)[0];
    s.push(`Most time was spent on ${top.path} (${formatMs(top.durationMs)}).`);
  }
  if (clickCount === 0) s.push('They did not click anything — possibly just reading, or they left quickly.');
  else s.push(`${clickCount} click${clickCount === 1 ? '' : 's'}${i.maxScroll !== null ? `, scrolled up to ${i.maxScroll}% of a page` : ''}.`);
  if (i.rageClicks.length) s.push(`⚠ ${i.rageClicks.length} burst${i.rageClicks.length === 1 ? '' : 's'} of rapid repeated clicks — something may not have responded.`);
  const errCount = i.errors.reduce((n, e) => n + e.count, 0);
  if (errCount) s.push(`⚠ ${errCount} JavaScript error${errCount === 1 ? '' : 's'} (${i.errors.length} distinct), first on ${[...i.errors].sort((a, b) => a.firstAt - b.firstAt)[0].page}.`);
  const poor = i.vitals.filter(v => v.rating === 'poor');
  if (poor.length) s.push(`⚠ Slow experience: ${poor.map(v => `${v.label} ${v.value}`).join(', ')}.`);
  else if (i.vitals.length && i.vitals.every(v => v.rating === 'good')) s.push('Page performance was good on every measured metric.');
  if (pages === 1 && clickCount === 0 && i.durationMs < 10000) s.push('Looks like a bounce: one page, under 10 seconds, no interaction.');
  return s;
}
