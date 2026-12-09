import { Component, OnInit, computed, signal } from '@angular/core';
import { DropzoneComponent } from '../shared/dropzone.component';
import { baseName, downloadBlob, formatBytes } from '../shared/file-utils';
import { parsePageRanges, rangeLabel } from '../shared/page-ranges';

type Mode = 'ranges' | 'extract' | 'each';

const loadPdfLib = () => import('pdf-lib');
const loadZip = () => import('jszip').then(m => m.default);

@Component({
  selector: 'app-pdf-split',
  standalone: true,
  imports: [DropzoneComponent],
  template: `
    <h1 class="tk-h1">Split PDF</h1>
    <p class="tk-sub">Pull pages out of a PDF. Several output files are bundled into one .zip.</p>

    @if (!file()) {
      <tk-dropzone accept="application/pdf,.pdf" label="Choose a PDF" (files)="open($event[0])" />
    } @else {
      <div class="tk-card">
        <div class="tk-row">
          <strong style="flex:1">{{ file()!.name }}</strong>
          <span class="tk-muted">{{ pageCount() }} pages · {{ size(file()!.size) }}</span>
          <button class="tk-btn sm" (click)="reset()">Change file</button>
        </div>

        <div class="tk-row">
          <label class="tk-label"><input type="radio" name="mode" [checked]="mode() === 'ranges'" (change)="mode.set('ranges')" /> One file per range</label>
          <label class="tk-label"><input type="radio" name="mode" [checked]="mode() === 'extract'" (change)="mode.set('extract')" /> Selected pages into one file</label>
          <label class="tk-label"><input type="radio" name="mode" [checked]="mode() === 'each'" (change)="mode.set('each')" /> Every page separately</label>
        </div>

        @if (mode() !== 'each') {
          <div class="tk-row">
            <input class="tk-input" style="flex:1" placeholder="e.g. 1-3, 5, 8-" [value]="ranges()"
                   (input)="ranges.set($any($event.target).value)" />
          </div>
          <div class="tk-muted">Pages are numbered from 1. “8-” means page 8 to the end.</div>
        }

        @if (plan().error) { <div class="tk-error">{{ plan().error }}</div> }
        @else { <div class="tk-ok">{{ plan().summary }}</div> }

        <div class="tk-row">
          <button class="tk-btn primary" [disabled]="!!plan().error || busy()" (click)="split()">
            {{ busy() ? 'Splitting…' : 'Split and download' }}
          </button>
          @if (done()) { <span class="tk-ok">{{ done() }}</span> }
        </div>
      </div>
    }
    @if (error()) { <div class="tk-error">{{ error() }}</div> }
  `,
})
export class PdfSplitComponent implements OnInit {
  file = signal<File | null>(null);
  pageCount = signal(0);
  mode = signal<Mode>('ranges');
  ranges = signal('');
  busy = signal(false);
  error = signal('');
  done = signal('');
  size = formatBytes;

  ngOnInit() { loadPdfLib(); loadZip(); }

  /** Groups of 0-based pages to write; each group becomes one output PDF. */
  plan = computed<{ groups: number[][]; summary: string; error: string }>(() => {
    const n = this.pageCount();
    if (this.mode() === 'each') {
      const groups = Array.from({ length: n }, (_, i) => [i]);
      return { groups, summary: `${n} files, one page each, in a .zip`, error: '' };
    }
    try {
      const groups = parsePageRanges(this.ranges(), n);
      if (this.mode() === 'extract') {
        const pages = groups.flat();
        return { groups: [pages], summary: `1 file with ${pages.length} page(s)`, error: '' };
      }
      return {
        groups,
        summary: groups.length === 1 ? `1 file: pages ${rangeLabel(groups[0])}` : `${groups.length} files in a .zip: ${groups.map(rangeLabel).join(', ')}`,
        error: '',
      };
    } catch (e) {
      return { groups: [], summary: '', error: (e as Error).message };
    }
  });

  async open(file: File) {
    this.error.set(''); this.done.set('');
    try {
      const { PDFDocument } = await loadPdfLib();
      const doc = await PDFDocument.load(await file.arrayBuffer());
      this.pageCount.set(doc.getPageCount());
      this.ranges.set(doc.getPageCount() > 1 ? `1-${Math.ceil(doc.getPageCount() / 2)}, ${Math.ceil(doc.getPageCount() / 2) + 1}-` : '1');
      this.file.set(file);
    } catch (e) {
      this.error.set(/encrypt/i.test(String(e)) ? 'This PDF is password-protected.' : 'Could not read this file as a PDF.');
    }
  }

  reset() { this.file.set(null); this.pageCount.set(0); this.done.set(''); }

  async split() {
    const { groups } = this.plan();
    const file = this.file()!;
    this.busy.set(true); this.error.set(''); this.done.set('');
    try {
      const { PDFDocument } = await loadPdfLib();
      const src = await PDFDocument.load(await file.arrayBuffer());
      const name = baseName(file.name);
      const outputs: { name: string; bytes: Uint8Array }[] = [];
      for (const g of groups) {
        const out = await PDFDocument.create();
        (await out.copyPages(src, g)).forEach(p => out.addPage(p));
        const label = this.mode() === 'extract' ? 'selected' : `p${rangeLabel(g)}`;
        outputs.push({ name: `${name}_${label}.pdf`, bytes: await out.save() });
      }

      if (outputs.length === 1) {
        downloadBlob(new Blob([outputs[0].bytes as BlobPart], { type: 'application/pdf' }), outputs[0].name);
        this.done.set(`${outputs[0].name} · ${formatBytes(outputs[0].bytes.length)}`);
      } else {
        const JSZip = await loadZip();
        const zip = new JSZip();
        outputs.forEach(o => zip.file(o.name, o.bytes));
        const blob = await zip.generateAsync({ type: 'blob' });
        downloadBlob(blob, `${name}_split.zip`);
        this.done.set(`${name}_split.zip · ${outputs.length} files · ${formatBytes(blob.size)}`);
      }
    } catch (e) {
      this.error.set('Split failed: ' + (e as Error).message);
    } finally {
      this.busy.set(false);
    }
  }
}
