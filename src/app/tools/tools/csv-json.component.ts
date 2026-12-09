import { Component, OnInit, signal } from '@angular/core';
import { DropzoneComponent } from '../shared/dropzone.component';
import { baseName, downloadBlob } from '../shared/file-utils';

type Direction = 'csv2json' | 'json2csv';
const loadPapa = () => import('papaparse').then(m => m.default);

@Component({
  selector: 'app-csv-json',
  standalone: true,
  imports: [DropzoneComponent],
  template: `
    <h1 class="tk-h1">CSV ⇄ JSON</h1>
    <p class="tk-sub">Convert spreadsheets to JSON and back. The delimiter (comma, semicolon, tab, pipe) is detected automatically.</p>

    <div class="tk-row">
      <label class="tk-label"><input type="radio" name="dir" [checked]="dir() === 'csv2json'" (change)="setDir('csv2json')" /> CSV → JSON</label>
      <label class="tk-label"><input type="radio" name="dir" [checked]="dir() === 'json2csv'" (change)="setDir('json2csv')" /> JSON → CSV</label>
      @if (dir() === 'csv2json') {
        <label class="tk-label"><input type="checkbox" [checked]="header()" (change)="header.set(!header())" /> First row is a header</label>
        <label class="tk-label"><input type="checkbox" [checked]="typed()" (change)="typed.set(!typed())" /> Convert numbers and booleans</label>
      }
    </div>

    <div class="tk-row">
      <button class="tk-btn primary" (click)="convert()">Convert</button>
      <button class="tk-btn" [disabled]="!output()" (click)="download()">Download .{{ dir() === 'csv2json' ? 'json' : 'csv' }}</button>
      <button class="tk-btn" [disabled]="!output()" (click)="copy()">{{ copied() ? 'Copied' : 'Copy' }}</button>
    </div>

    <div class="tk-grid2">
      <div>
        <textarea class="tk-textarea" spellcheck="false" [placeholder]="dir() === 'csv2json' ? 'name,age\\nAna,31' : '[{&quot;name&quot;:&quot;Ana&quot;,&quot;age&quot;:31}]'"
                  [value]="input()" (input)="input.set($any($event.target).value)"></textarea>
        <tk-dropzone [accept]="dir() === 'csv2json' ? '.csv,.tsv,.txt,text/csv' : '.json,application/json'"
                     [label]="'…or open a ' + (dir() === 'csv2json' ? 'CSV' : 'JSON') + ' file'" (files)="load($event[0])" />
      </div>
      <textarea class="tk-textarea" spellcheck="false" readonly placeholder="Output" [value]="output()"></textarea>
    </div>
    @if (info()) { <div class="tk-ok">{{ info() }}</div> }
    @for (w of warnings(); track $index) { <div class="tk-error">{{ w }}</div> }
  `,
})
export class CsvJsonComponent implements OnInit {
  dir = signal<Direction>('csv2json');
  header = signal(true);
  typed = signal(true);
  input = signal('');
  output = signal('');
  info = signal('');
  warnings = signal<string[]>([]);
  copied = signal(false);
  private fileBase = 'data';

  ngOnInit() { loadPapa(); }

  setDir(d: Direction) {
    if (d === this.dir()) return;
    // Swap so the previous output becomes the new input: an easy round trip.
    this.dir.set(d);
    this.input.set(this.output());
    this.output.set(''); this.info.set(''); this.warnings.set([]);
  }

  async load(f: File) {
    this.fileBase = baseName(f.name);
    this.input.set(await f.text());
    this.convert();
  }

  async convert() {
    this.info.set(''); this.warnings.set([]); this.output.set('');
    const Papa = await loadPapa();
    if (this.dir() === 'csv2json') {
      const r = Papa.parse(this.input().trim(), { header: this.header(), dynamicTyping: this.typed(), skipEmptyLines: true });
      this.output.set(JSON.stringify(r.data, null, 2));
      const delim = r.meta.delimiter === '\t' ? 'tab' : `“${r.meta.delimiter}”`;
      this.info.set(`${r.data.length} rows · delimiter ${delim}${r.meta.fields ? ` · ${r.meta.fields.length} columns` : ''}`);
      this.warnings.set(r.errors.slice(0, 5).map(e => `Row ${(e.row ?? 0) + 1}: ${e.message}`));
    } else {
      let data: unknown;
      try { data = JSON.parse(this.input()); }
      catch (e) { this.warnings.set(['Input is not valid JSON: ' + (e as Error).message]); return; }
      if (!Array.isArray(data)) data = [data];
      const rows = (data as unknown[]).map(flattenRow);
      // Union of keys across all rows, in first-seen order, so no column is lost.
      const fields = [...new Set(rows.flatMap(r => Object.keys(r)))];
      this.output.set(Papa.unparse({ fields, data: rows.map(r => fields.map(f => r[f] ?? '')) }));
      this.info.set(`${rows.length} rows · ${fields.length} columns`);
    }
  }

  download() {
    const json = this.dir() === 'csv2json';
    downloadBlob(new Blob([this.output()], { type: json ? 'application/json' : 'text/csv' }), `${this.fileBase}.${json ? 'json' : 'csv'}`);
  }

  async copy() {
    await navigator.clipboard.writeText(this.output());
    this.copied.set(true); setTimeout(() => this.copied.set(false), 1200);
  }
}

/** Nested objects become dot-path columns (address.city); arrays are kept as JSON text. */
export function flattenRow(v: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const walk = (o: unknown, prefix: string) => {
    if (o && typeof o === 'object' && !Array.isArray(o)) {
      for (const [k, val] of Object.entries(o)) walk(val, prefix ? `${prefix}.${k}` : k);
    } else {
      out[prefix || 'value'] = Array.isArray(o) ? JSON.stringify(o) : o;
    }
  };
  walk(v, '');
  return out;
}
