import { Component, OnInit, signal } from '@angular/core';
import { DropzoneComponent } from '../shared/dropzone.component';
import { downloadBlob, formatBytes } from '../shared/file-utils';

interface Item { id: number; file: File; pages: number | null; error?: string; }

// pdf-lib (~500 KB) is imported dynamically so it lands in this tool's
// lazy chunk only, never in the portfolio's initial bundle.
const loadPdfLib = () => import('pdf-lib');

@Component({
  selector: 'app-pdf-merge',
  standalone: true,
  imports: [DropzoneComponent],
  template: `
    <h1 class="tk-h1">Merge PDF</h1>
    <p class="tk-sub">Add PDFs, put them in order, and merge. Pages are copied as-is, so text stays selectable.</p>

    <tk-dropzone accept="application/pdf,.pdf" [multiple]="true" label="Choose PDF files" (files)="add($event)" />

    @if (items().length) {
      <ul class="tk-list">
        @for (it of items(); track it.id; let i = $index, last = $last) {
          <li>
            <span class="tk-muted">{{ i + 1 }}.</span>
            <span class="grow">{{ it.file.name }}</span>
            <span class="tk-muted">
              @if (it.error) { <span class="tk-error">{{ it.error }}</span> }
              @else { {{ it.pages ?? '…' }} pages · {{ size(it.file.size) }} }
            </span>
            <button class="tk-btn sm" [disabled]="i === 0" (click)="move(i, -1)" aria-label="Move up">↑</button>
            <button class="tk-btn sm" [disabled]="last" (click)="move(i, 1)" aria-label="Move down">↓</button>
            <button class="tk-btn sm" (click)="remove(it.id)" aria-label="Remove">✕</button>
          </li>
        }
      </ul>
      <div class="tk-row">
        <button class="tk-btn primary" [disabled]="!canMerge() || busy()" (click)="merge()">
          {{ busy() ? 'Merging…' : 'Merge ' + validCount() + ' PDFs' }}
        </button>
        <button class="tk-btn" (click)="items.set([])">Clear</button>
        @if (done()) { <span class="tk-ok">{{ done() }}</span> }
      </div>
    }
    @if (error()) { <div class="tk-error">{{ error() }}</div> }
  `,
})
export class PdfMergeComponent implements OnInit {
  items = signal<Item[]>([]);
  busy = signal(false);
  error = signal('');
  done = signal('');
  private nextId = 0;
  size = formatBytes;

  // Warm the chunk as soon as the tool opens, so merging still works if the
  // user then goes offline.
  ngOnInit() { loadPdfLib(); }

  validCount = () => this.items().filter(i => !i.error).length;
  canMerge = () => this.validCount() >= 2 && this.items().every(i => i.pages !== null || i.error);

  async add(files: File[]) {
    this.done.set('');
    const fresh = files.map(file => ({ id: this.nextId++, file, pages: null as number | null }));
    this.items.update(l => [...l, ...fresh]);
    const { PDFDocument } = await loadPdfLib();
    for (const it of fresh) {
      try {
        const doc = await PDFDocument.load(await it.file.arrayBuffer(), { ignoreEncryption: false });
        this.patch(it.id, { pages: doc.getPageCount() });
      } catch (e) {
        const msg = /encrypt/i.test(String(e)) ? 'Password-protected' : 'Not a readable PDF';
        this.patch(it.id, { pages: 0, error: msg });
      }
    }
  }

  move(i: number, d: number) {
    this.items.update(l => { const c = [...l]; [c[i], c[i + d]] = [c[i + d], c[i]]; return c; });
  }
  remove(id: number) { this.items.update(l => l.filter(i => i.id !== id)); }

  async merge() {
    this.busy.set(true); this.error.set(''); this.done.set('');
    try {
      const { PDFDocument } = await loadPdfLib();
      const out = await PDFDocument.create();
      for (const it of this.items().filter(i => !i.error)) {
        const src = await PDFDocument.load(await it.file.arrayBuffer());
        const pages = await out.copyPages(src, src.getPageIndices());
        pages.forEach(p => out.addPage(p));
      }
      const bytes = await out.save();
      downloadBlob(new Blob([bytes as BlobPart], { type: 'application/pdf' }), 'merged.pdf');
      this.done.set(`merged.pdf · ${out.getPageCount()} pages · ${formatBytes(bytes.length)}`);
    } catch (e) {
      this.error.set('Merge failed: ' + (e as Error).message);
    } finally {
      this.busy.set(false);
    }
  }

  private patch(id: number, p: Partial<Item>) {
    this.items.update(l => l.map(i => (i.id === id ? { ...i, ...p } : i)));
  }
}
