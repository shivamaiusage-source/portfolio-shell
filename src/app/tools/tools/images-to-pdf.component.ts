import { Component, OnDestroy, OnInit, signal } from '@angular/core';
import { DropzoneComponent } from '../shared/dropzone.component';
import { downloadBlob, formatBytes } from '../shared/file-utils';

type PageSize = 'fit' | 'a4' | 'letter';
interface Item { id: number; file: File; url: string; }

// PDF points (1/72 inch)
const SIZES: Record<Exclude<PageSize, 'fit'>, [number, number]> = { a4: [595.28, 841.89], letter: [612, 792] };
const MARGIN = 36; // 0.5 inch

const loadPdfLib = () => import('pdf-lib');

@Component({
  selector: 'app-images-to-pdf',
  standalone: true,
  imports: [DropzoneComponent],
  styles: [`.thumb { width: 40px; height: 40px; object-fit: cover; border-radius: 4px; }`],
  template: `
    <h1 class="tk-h1">Images to PDF</h1>
    <p class="tk-sub">One image per page. PNGs are embedded as-is; other formats are converted to high-quality JPEG first.</p>

    <tk-dropzone accept="image/*" [multiple]="true" label="Choose images" (files)="add($event)" />

    @if (items().length) {
      <ul class="tk-list">
        @for (it of items(); track it.id; let i = $index, last = $last) {
          <li>
            <img class="thumb" [src]="it.url" alt="" />
            <span class="grow">{{ it.file.name }}</span>
            <span class="tk-muted">{{ size(it.file.size) }}</span>
            <button class="tk-btn sm" [disabled]="i === 0" (click)="move(i, -1)" aria-label="Move up">↑</button>
            <button class="tk-btn sm" [disabled]="last" (click)="move(i, 1)" aria-label="Move down">↓</button>
            <button class="tk-btn sm" (click)="remove(it)" aria-label="Remove">✕</button>
          </li>
        }
      </ul>
      <div class="tk-row">
        <label class="tk-label">Page size
          <select class="tk-select" [value]="pageSize()" (change)="pageSize.set($any($event.target).value)">
            <option value="fit">Same as image</option><option value="a4">A4</option><option value="letter">US Letter</option>
          </select>
        </label>
        <button class="tk-btn primary" [disabled]="busy()" (click)="build()">
          {{ busy() ? 'Building…' : 'Create PDF (' + items().length + ' pages)' }}
        </button>
        <button class="tk-btn" (click)="clear()">Clear</button>
        @if (done()) { <span class="tk-ok">{{ done() }}</span> }
      </div>
    }
    @if (error()) { <div class="tk-error">{{ error() }}</div> }
  `,
})
export class ImagesToPdfComponent implements OnInit, OnDestroy {
  items = signal<Item[]>([]);
  pageSize = signal<PageSize>('fit');
  busy = signal(false);
  error = signal('');
  done = signal('');
  size = formatBytes;
  private nextId = 0;

  ngOnInit() { loadPdfLib(); }

  add(files: File[]) {
    this.done.set('');
    this.items.update(l => [...l, ...files.map(file => ({ id: this.nextId++, file, url: URL.createObjectURL(file) }))]);
  }
  move(i: number, d: number) {
    this.items.update(l => { const c = [...l]; [c[i], c[i + d]] = [c[i + d], c[i]]; return c; });
  }
  remove(it: Item) { URL.revokeObjectURL(it.url); this.items.update(l => l.filter(x => x !== it)); }
  clear() { this.items().forEach(i => URL.revokeObjectURL(i.url)); this.items.set([]); }
  ngOnDestroy() { this.clear(); }

  async build() {
    this.busy.set(true); this.error.set(''); this.done.set('');
    try {
      const { PDFDocument } = await loadPdfLib();
      const pdf = await PDFDocument.create();
      for (const it of this.items()) {
        const img = it.file.type === 'image/png'
          ? await pdf.embedPng(await it.file.arrayBuffer())
          : await pdf.embedJpg(await toJpeg(it.file));
        if (this.pageSize() === 'fit') {
          pdf.addPage([img.width, img.height]).drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
        } else {
          // Rotate the page to match the image's orientation, then scale to fit inside the margins.
          let [w, h] = SIZES[this.pageSize() as 'a4' | 'letter'];
          if (img.width > img.height) [w, h] = [h, w];
          const s = Math.min((w - 2 * MARGIN) / img.width, (h - 2 * MARGIN) / img.height, 1);
          const dw = img.width * s, dh = img.height * s;
          pdf.addPage([w, h]).drawImage(img, { x: (w - dw) / 2, y: (h - dh) / 2, width: dw, height: dh });
        }
      }
      const bytes = await pdf.save();
      downloadBlob(new Blob([bytes as BlobPart], { type: 'application/pdf' }), 'images.pdf');
      this.done.set(`images.pdf · ${pdf.getPageCount()} pages · ${formatBytes(bytes.length)}`);
    } catch (e) {
      this.error.set('Could not build the PDF: ' + (e as Error).message);
    } finally {
      this.busy.set(false);
    }
  }
}

/** Decode any browser-supported image (applying EXIF rotation) and re-encode as JPEG. */
async function toJpeg(file: File): Promise<ArrayBuffer> {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const c = document.createElement('canvas');
  c.width = bmp.width; c.height = bmp.height;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  const blob = await new Promise<Blob>((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error(`cannot encode ${file.name}`))), 'image/jpeg', 0.92));
  return blob.arrayBuffer();
}
