import { Component, DestroyRef, OnInit, ViewEncapsulation, inject, signal } from '@angular/core';
import { Router, RouterLink, RouterOutlet, NavigationEnd } from '@angular/router';
import { Title } from '@angular/platform-browser';
import { filter } from 'rxjs/operators';
import { findTool } from './tool-registry';

interface NetEntry { url: string; kind: 'analytics' | 'app' | 'other'; }

/* Layout for every /tools page. Also hosts the network meter: a
   PerformanceObserver that lists each fetch/XHR/beacon request made
   while a tool page is open, so "files stay in your browser" can be
   checked on the page itself instead of taken on trust.

   Styles use ViewEncapsulation.None and the `tk-` prefix so every tool
   component shares one stylesheet instead of each copying it. */
@Component({
  selector: 'app-tools-shell',
  standalone: true,
  imports: [RouterOutlet, RouterLink],
  encapsulation: ViewEncapsulation.None,
  styleUrl: './tools-shell.component.scss',
  template: `
    <!-- data-rec-mask: recorder.js leaves out element text for clicks inside this subtree -->
    <div class="tk" data-rec-mask>
      <header class="tk-top">
        <a routerLink="/" class="tk-back mono">← shivamsingh.website</a>
        <a routerLink="/tools" class="tk-brand">toolkit<span>/</span></a>
        <button class="tk-meter mono" type="button" (click)="showLog.set(!showLog())"
                [class.warn]="other().length > 0"
                title="Requests made by this page since you opened the current tool">
          <span class="tk-dot"></span>
          {{ other().length }} non-analytics {{ other().length === 1 ? 'request' : 'requests' }}
          @if (app().length) { · {{ app().length }} app {{ app().length === 1 ? 'file' : 'files' }} }
          @if (analytics().length) { · {{ analytics().length }} analytics }
        </button>
      </header>

      @if (showLog()) {
        <div class="tk-log mono">
          <p>Network requests since this tool opened. The tools themselves never send file contents or pasted text.
             "App files" are this site's own code being downloaded (for example the video engine).
             "Analytics" is the site-wide session recorder: page views and click positions; text is not recorded on these pages.</p>
          @for (e of log(); track $index) {
            <div><span [class]="'tk-tag ' + e.kind">{{ e.kind }}</span> {{ e.url }}</div>
          } @empty {
            <div>No requests yet.</div>
          }
        </div>
      }

      <main class="tk-main"><router-outlet /></main>
    </div>
  `,
})
export class ToolsShellComponent implements OnInit {
  private router = inject(Router);
  private title = inject(Title);
  private destroyRef = inject(DestroyRef);

  showLog = signal(false);
  log = signal<NetEntry[]>([]);
  analytics = () => this.log().filter(e => e.kind === 'analytics');
  app = () => this.log().filter(e => e.kind === 'app');
  other = () => this.log().filter(e => e.kind === 'other');

  /** Reset the meter for the new tool and set its tab title. Runs after
   *  SeoService (subscribed earlier at app start), so this title wins. */
  private onNavigate(url: string) {
    this.log.set([]);
    const id = url.split(/[?#]/)[0].split('/')[2];
    const tool = id ? findTool(id) : undefined;
    this.title.setTitle(tool ? `${tool.name} — Toolkit | Shivam Singh` : 'Toolkit — Browser-only file tools | Shivam Singh');
  }

  ngOnInit() {
    // The shell is created during the first navigation into /tools, after that
    // NavigationEnd has fired, so apply once now, then on every later navigation.
    this.onNavigate(this.router.url);
    const sub = this.router.events.pipe(filter(e => e instanceof NavigationEnd))
      .subscribe(e => this.onNavigate((e as NavigationEnd).urlAfterRedirects));
    this.destroyRef.onDestroy(() => sub.unsubscribe());

    if (typeof PerformanceObserver === 'undefined') return;
    const obs = new PerformanceObserver(list => {
      const fresh = list.getEntries()
        .filter((r: any) => ['fetch', 'xmlhttprequest', 'beacon'].includes(r.initiatorType))
        .map(r => ({
          url: r.name.length > 90 ? r.name.slice(0, 90) + '…' : r.name,
          kind: classify(new URL(r.name)),
        }));
      if (fresh.length) this.log.update(l => [...l, ...fresh]);
    });
    obs.observe({ type: 'resource', buffered: false });
    this.destroyRef.onDestroy(() => obs.disconnect());
  }
}

function classify(u: URL): NetEntry['kind'] {
  // recorder.js posts to api.shivamsingh.website, or to localhost:3000 in local development
  const recorderHost = u.hostname === 'api.shivamsingh.website' || (u.hostname === 'localhost' && u.port === '3000');
  if (recorderHost && u.pathname.startsWith('/api/monitoring/')) return 'analytics';
  if (u.origin === location.origin && u.pathname.startsWith('/ffmpeg/')) return 'app'; // self-hosted video engine
  return 'other';
}
