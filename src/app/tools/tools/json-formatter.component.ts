import { Component, signal } from '@angular/core';

type Indent = '2' | '4' | 'tab';

@Component({
  selector: 'app-json-formatter',
  standalone: true,
  template: `
    <h1 class="tk-h1">JSON Formatter</h1>
    <p class="tk-sub">Format, minify and validate JSON. Errors show the exact line and column.</p>

    <div class="tk-row">
      <button class="tk-btn primary" (click)="format()">Format</button>
      <button class="tk-btn" (click)="minify()">Minify</button>
      <label class="tk-label">Indent
        <select class="tk-select" [value]="indent()" (change)="indent.set($any($event.target).value)">
          <option value="2">2 spaces</option><option value="4">4 spaces</option><option value="tab">Tab</option>
        </select>
      </label>
      <label class="tk-label"><input type="checkbox" [checked]="sortKeys()" (change)="sortKeys.set(!sortKeys())" /> Sort keys</label>
      <button class="tk-btn" [disabled]="!output()" (click)="copy()">{{ copied() ? 'Copied' : 'Copy output' }}</button>
    </div>

    <div class="tk-grid2">
      <textarea class="tk-textarea" spellcheck="false" placeholder='Paste JSON, e.g. {"a":1}'
                [value]="input()" (input)="input.set($any($event.target).value)"></textarea>
      <textarea class="tk-textarea" spellcheck="false" readonly placeholder="Output" [value]="output()"></textarea>
    </div>
    @if (error()) { <div class="tk-error">{{ error() }}</div> }
    @else if (output()) { <div class="tk-ok">Valid JSON · {{ output().length }} chars</div> }
  `,
})
export class JsonFormatterComponent {
  input = signal('');
  output = signal('');
  error = signal('');
  indent = signal<Indent>('2');
  sortKeys = signal(false);
  copied = signal(false);

  format() { this.run(this.indent() === 'tab' ? '\t' : Number(this.indent())); }
  minify() { this.run(0); }

  private run(space: string | number) {
    const parsed = parseJson(this.input());
    if (!parsed.ok) { this.error.set(parsed.error); this.output.set(''); return; }
    this.error.set('');
    const value = this.sortKeys() ? sortDeep(parsed.value) : parsed.value;
    this.output.set(JSON.stringify(value, null, space || undefined));
  }

  async copy() {
    await navigator.clipboard.writeText(this.output());
    this.copied.set(true);
    setTimeout(() => this.copied.set(false), 1200);
  }
}

/** JSON.parse, plus the line:column of the first syntax error. Engines differ
 *  (newer V8 no longer reports a position), so locate it ourselves. */
export function parseJson(text: string): { ok: true; value: unknown } | { ok: false; error: string } {
  if (!text.trim()) return { ok: false, error: 'Input is empty.' };
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (e) {
    const pos = locateJsonError(text);
    const before = text.slice(0, pos).split('\n');
    const where = `line ${before.length}, column ${before[before.length - 1].length + 1}`;
    const near = text.slice(pos, pos + 12).replace(/\s+/g, ' ');
    return { ok: false, error: `Syntax error at ${where}${near ? ` near “${near}”` : ' (unexpected end of input)'}` };
  }
}

/** Minimal JSON grammar walker. Only runs after JSON.parse has failed, to
 *  find the index of the first character that breaks the grammar. */
export function locateJsonError(s: string): number {
  let i = 0;
  const ws = () => { while (i < s.length && ' \t\n\r'.includes(s[i])) i++; };
  const fail = (): never => { throw i; };
  const lit = (w: string) => { if (s.startsWith(w, i)) i += w.length; else fail(); };
  const str = () => {
    i++; // opening quote
    while (i < s.length && s[i] !== '"') {
      if (s[i] < ' ') fail();
      if (s[i] === '\\') {
        i++;
        if (s[i] === 'u') { if (!/^[0-9a-fA-F]{4}$/.test(s.slice(i + 1, i + 5))) fail(); i += 4; }
        else if (!'"\\/bfnrt'.includes(s[i] ?? 'x')) fail();
      }
      i++;
    }
    if (s[i] !== '"') fail();
    i++;
  };
  const num = () => {
    const m = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/.exec(s.slice(i));
    if (!m) fail();
    i += m![0].length;
  };
  const value = (): void => {
    ws();
    const c = s[i];
    if (c === '{') {
      i++; ws();
      if (s[i] === '}') { i++; return; }
      for (;;) {
        ws(); if (s[i] !== '"') fail(); str();
        ws(); if (s[i] !== ':') fail(); i++;
        value(); ws();
        if (s[i] === ',') { i++; continue; }
        if (s[i] === '}') { i++; return; }
        fail();
      }
    }
    if (c === '[') {
      i++; ws();
      if (s[i] === ']') { i++; return; }
      for (;;) {
        value(); ws();
        if (s[i] === ',') { i++; continue; }
        if (s[i] === ']') { i++; return; }
        fail();
      }
    }
    if (c === '"') return str();
    if (c === 't') return lit('true');
    if (c === 'f') return lit('false');
    if (c === 'n') return lit('null');
    if (c === '-' || (c >= '0' && c <= '9')) return num();
    fail();
  };
  try {
    value(); ws();
    return i < s.length ? i : s.length; // trailing garbage, or parse disagreed
  } catch (pos) {
    return Math.min(pos as number, s.length);
  }
}

function sortDeep(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortDeep);
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.keys(v).sort().map(k => [k, sortDeep((v as Record<string, unknown>)[k])]));
  }
  return v;
}
