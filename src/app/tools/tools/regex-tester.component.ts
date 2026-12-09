import { Component, OnDestroy, OnInit, computed, effect, signal } from '@angular/core';
import type { RegexMatch, RegexRequest, RegexResponse } from './regex.worker';

const TIMEOUT_MS = 1500;
const FLAGS = [
  { f: 'g', label: 'global' }, { f: 'i', label: 'ignore case' }, { f: 'm', label: 'multiline' },
  { f: 's', label: 'dotAll' }, { f: 'u', label: 'unicode' }, { f: 'y', label: 'sticky' },
];

@Component({
  selector: 'app-regex-tester',
  standalone: true,
  styles: [`
    .pattern { display: flex; align-items: center; gap: 4px; font: 15px var(--font-mono); }
    .pattern input { flex: 1; font-size: 15px; }
    .slash { color: var(--text-muted); }
    .hl { white-space: pre-wrap; word-break: break-word; min-height: 160px; }
    .hl mark { background: #3b4a2e; color: var(--green); border-radius: 2px; outline: 1px solid #5a7a3e; }
    .hl mark:nth-of-type(even) { background: #2e3d55; color: var(--blue); outline-color: #45638f; }
    .matches { width: 100%; border-collapse: collapse; font: 12px var(--font-mono); }
    .matches td, .matches th { padding: 4px 8px; border-bottom: 1px solid var(--border); text-align: left; vertical-align: top; }
    .matches th { color: var(--text-muted); font-weight: 400; }
    .g { color: var(--purple); }
  `],
  template: `
    <h1 class="tk-h1">Regex Tester</h1>
    <p class="tk-sub">
      JavaScript regular expressions with live highlighting and capture groups. Matching runs in a Web Worker
      with a {{ timeout / 1000 }}s limit, so a runaway pattern cannot freeze the page.
    </p>

    <div class="tk-card">
      <div class="pattern">
        <span class="slash">/</span>
        <input class="tk-input" spellcheck="false" placeholder="pattern, e.g. (\\w+)@(\\w+)\\.com" [value]="pattern()"
               (input)="pattern.set($any($event.target).value)" />
        <span class="slash">/{{ flags() }}</span>
      </div>
      <div class="tk-row">
        @for (fl of flagDefs; track fl.f) {
          <label class="tk-label"><input type="checkbox" [checked]="flags().includes(fl.f)" (change)="toggle(fl.f)" />
            {{ fl.f }} <span class="tk-muted">{{ fl.label }}</span></label>
        }
      </div>
      @if (state().error) { <div class="tk-error">{{ state().error }}</div> }
    </div>

    <div class="tk-grid2" style="margin-top:16px">
      <div>
        <div class="tk-label" style="margin-bottom:6px">Test string</div>
        <textarea class="tk-textarea" style="min-height:160px" spellcheck="false" [value]="text()"
                  (input)="text.set($any($event.target).value)"></textarea>
      </div>
      <div>
        <div class="tk-label" style="margin-bottom:6px">
          {{ state().running ? 'Matching…' : state().matches.length + (state().truncated ? '+' : '') + ' match' + (state().matches.length === 1 ? '' : 'es') }}
        </div>
        <div class="tk-pre hl">@for (seg of segments(); track $index) {@if (seg.m) {<mark>{{ seg.t }}</mark>} @else {<span>{{ seg.t }}</span>}}</div>
      </div>
    </div>

    <div class="tk-card" style="margin-top:16px">
      <div class="tk-row">
        <label class="tk-label">Replace with
          <input class="tk-input" style="width:240px" placeholder="e.g. $2: $1  or  $<name>" [value]="replacement()"
                 (input)="replacement.set($any($event.target).value)" />
        </label>
      </div>
      @if (state().replaced !== null) { <pre class="tk-pre">{{ state().replaced }}</pre> }
    </div>

    @if (state().matches.length) {
      <div class="tk-card" style="margin-top:16px; overflow:auto">
        <table class="matches">
          <tr><th>#</th><th>index</th><th>match</th><th>groups</th></tr>
          @for (m of state().matches.slice(0, 200); track $index) {
            <tr>
              <td>{{ $index + 1 }}</td><td>{{ m.index }}–{{ m.end }}</td><td>{{ m.text }}</td>
              <td>
                @for (g of m.groups; track $index) { <span class="g">\${{ $index + 1 }}</span>={{ g ?? 'undefined' }}&nbsp; }
                @if (m.named) { @for (k of keys(m.named); track k) { <span class="g">{{ k }}</span>={{ m.named[k] ?? 'undefined' }}&nbsp; } }
              </td>
            </tr>
          }
        </table>
        @if (state().matches.length > 200) { <div class="tk-muted">Showing the first 200 matches.</div> }
      </div>
    }
  `,
})
export class RegexTesterComponent implements OnInit, OnDestroy {
  pattern = signal('(\\w+)@(?<domain>\\w+)\\.com');
  flags = signal('g');
  text = signal('Contact ana@example.com or raj@test.com,\nnot bob@site.org.');
  replacement = signal('');
  state = signal<{ matches: RegexMatch[]; truncated: boolean; replaced: string | null; error: string; running: boolean }>(
    { matches: [], truncated: false, replaced: null, error: '', running: false });

  flagDefs = FLAGS;
  timeout = TIMEOUT_MS;
  private worker?: Worker;
  private reqId = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private debounce?: ReturnType<typeof setTimeout>;

  constructor() {
    // Re-run (debounced) whenever an input changes.
    effect(() => {
      const req = { pattern: this.pattern(), flags: this.flags(), text: this.text(), replacement: this.replacement() || null };
      clearTimeout(this.debounce);
      this.debounce = setTimeout(() => this.run(req), 120);
    });
  }

  ngOnInit() { this.spawn(); }
  ngOnDestroy() { clearTimeout(this.timer); clearTimeout(this.debounce); this.worker?.terminate(); }

  toggle(f: string) {
    this.flags.update(fl => fl.includes(f) ? fl.replace(f, '') : FLAGS.map(x => x.f).filter(x => fl.includes(x) || x === f).join(''));
  }

  keys(o: Record<string, unknown>) { return Object.keys(o); }

  /** Split the test string into plain / matched pieces for highlighting. */
  segments = computed(() => {
    const t = this.text(), out: { t: string; m: boolean }[] = [];
    let pos = 0;
    for (const m of this.state().matches) {
      if (m.end === m.index) continue; // zero-width matches have nothing to highlight
      if (m.index > pos) out.push({ t: t.slice(pos, m.index), m: false });
      out.push({ t: t.slice(m.index, m.end), m: true });
      pos = m.end;
    }
    if (pos < t.length) out.push({ t: t.slice(pos), m: false });
    return out;
  });

  private spawn() {
    this.worker?.terminate();
    this.worker = new Worker(new URL('./regex.worker', import.meta.url), { type: 'module' });
    this.worker.onmessage = ({ data }: MessageEvent<RegexResponse>) => {
      if (data.id !== this.reqId) return; // stale result from an older request
      clearTimeout(this.timer);
      this.state.set({ ...data, running: false });
    };
  }

  private run(r: Omit<RegexRequest, 'id'>) {
    if (!r.pattern) {
      this.state.set({ matches: [], truncated: false, replaced: null, error: '', running: false });
      return;
    }
    const id = ++this.reqId;
    this.state.update(s => ({ ...s, running: true }));
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      // Worker is stuck in catastrophic backtracking: kill it and start fresh.
      this.spawn();
      this.state.set({ matches: [], truncated: false, replaced: null, running: false,
        error: `Stopped after ${TIMEOUT_MS / 1000}s. This pattern backtracks catastrophically on this input (look for nested quantifiers like (a+)+).` });
    }, TIMEOUT_MS);
    this.worker!.postMessage({ ...r, id } satisfies RegexRequest);
  }
}
