import { Component, OnDestroy, OnInit, signal } from '@angular/core';
import { DropzoneComponent } from '../shared/dropzone.component';
import { baseName, downloadBlob, formatBytes } from '../shared/file-utils';

type Level = 'strong' | 'balanced' | 'light';
const LEVELS: Record<Level, { dpi: number; quality: number; label: string }> = {
  strong:   { dpi: 72,  quality: 0.5,  label: 'Strong · 72 dpi, smallest file, fine on screens' },
  balanced: { dpi: 110, quality: 0.65, label: 'Balanced · 110 dpi, good for reading and email' },
  light:    { dpi: 150, quality: 0.8,  label: 'Light · 150 dpi, good for printing' },
};

const loadPdfLib = () => import('pdf-lib');
let pdfjsPromise: Promise<typeof import('pdfjs-dist')> | null = null;
const loadPdfjs = () => (pdfjsPromise ??= import('pdfjs-dist').then(pdfjs => {
  polyfillPromiseTry();
  pdfjs.GlobalWorkerOptions.workerPort = new Worker(new URL('./pdf.worker', import.meta.url), { type: 'module' });
  return pdfjs;
}));

@Component({
  selector: 'app-pdf-compress',
  standalone: true,
  imports: [DropzoneComponent],
  styles: [`
    .bar { height: 6px; background: var(--border); border-radius: 3px; overflow: hidden; margin: 10px 0 4px; }
    .bar div { height: 100%; background: var(--green); transition: width .15s; }
  `],
  template: `
    <h1 class="tk-h1">Compress PDF</h1>
    <p class="tk-sub">
      Redraws every page as a compressed image at a lower resolution. This shrinks scanned documents and photo-heavy PDFs a lot.
      Text becomes part of the image, so it can no longer be selected or searched. PDFs that are mostly text often don’t get smaller.
    </p>

    <div class="tk-card">
      @for (l of levelKeys; track l) {
        <label class="tk-label" style="margin:6px 0"><input type="radio" name="lvl" [checked]="level() === l" (change)="level.set(l)" /> {{ levels[l].label }}</label>
      }
      <label class="tk-label" style="margin:6px 0"><input type="checkbox" [checked]="gray()" (change)="gray.set(!gray())" /> Convert to greyscale (smaller still)</label>
      <div style="margin-top:12px">
        <tk-dropzone accept="application/pdf,.pdf" label="Choose a PDF to compress" (files)="compress($event[0])" />
      </div>
    </div>

    @if (busy()) {
      <div class="bar"><div [style.width.%]="progress() * 100"></div></div>
      <div class="tk-muted">{{ status() }}</div>
    }
    @if (result(); as r) {
      <div class="tk-card" style="margin-top:16px">
        <div class="tk-row">
          <strong style="flex:1">{{ r.name }}</strong>
          <span class="tk-muted">{{ r.pages }} pages · {{ size(r.before) }} → {{ size(r.after) }}</span>
          <span [style.color]="r.after < r.before ? 'var(--green)' : 'var(--yellow)'">{{ pct(r) }}</span>
          <button class="tk-btn sm primary" (click)="download()">Download</button>
        </div>
        @if (r.after >= r.before) {
          <div class="tk-error">The compressed copy is not smaller. This PDF is mostly text or vector graphics, so keep the original.</div>
        }
      </div>
    }
    @if (error()) { <div class="tk-error">{{ error() }}</div> }
  `,
})
export class PdfCompressComponent implements OnInit, OnDestroy {
  levels = LEVELS;
  levelKeys = Object.keys(LEVELS) as Level[];
  level = signal<Level>('balanced');
  gray = signal(false);
  busy = signal(false);
  progress = signal(0);
  status = signal('');
  error = signal('');
  result = signal<{ name: string; pages: number; before: number; after: number; blob: Blob } | null>(null);
  size = formatBytes;
  private cancelled = false;

  ngOnInit() { loadPdfjs(); loadPdfLib(); }
  ngOnDestroy() { this.cancelled = true; }

  pct(r: { before: number; after: number }) {
    const d = Math.round((1 - r.after / r.before) * 100);
    return d >= 0 ? `−${d}%` : `+${-d}%`;
  }

  async compress(file: File) {
    this.busy.set(true); this.error.set(''); this.result.set(null); this.progress.set(0);
    this.status.set('Opening PDF…');
    const { dpi, quality } = LEVELS[this.level()];
    try {
      const [pdfjs, { PDFDocument }] = await Promise.all([loadPdfjs(), loadPdfLib()]);
      const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
      const src = await task.promise;
      const out = await PDFDocument.create();

      for (let n = 1; n <= src.numPages; n++) {
        if (this.cancelled) return;
        this.status.set(`Page ${n} of ${src.numPages}`);
        const page = await src.getPage(n);
        const pts = page.getViewport({ scale: 1 });            // page size in PDF points (rotation applied)
        const vp = page.getViewport({ scale: dpi / 72 });      // render size in pixels
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d', { willReadFrequently: this.gray() })!;
        canvas.width = Math.ceil(vp.width); canvas.height = Math.ceil(vp.height);
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvas, canvasContext: ctx, viewport: vp }).promise;
        if (this.gray()) toGray(ctx, canvas.width, canvas.height);

        const jpg = await new Promise<Blob>((res, rej) => canvas.toBlob(b => (b ? res(b) : rej(new Error('encode failed'))), 'image/jpeg', quality));
        const img = await out.embedJpg(await jpg.arrayBuffer());
        out.addPage([pts.width, pts.height]).drawImage(img, { x: 0, y: 0, width: pts.width, height: pts.height });
        page.cleanup();
        canvas.width = canvas.height = 0; // free the bitmap memory
        this.progress.set(n / src.numPages);
        await new Promise(r => setTimeout(r)); // let the progress bar paint between pages
      }
      await task.destroy(); // pdf.js 6: teardown lives on the loading task

      const bytes = await out.save();
      this.result.set({
        name: `${baseName(file.name)}_compressed.pdf`, pages: out.getPageCount(),
        before: file.size, after: bytes.length, blob: new Blob([bytes as BlobPart], { type: 'application/pdf' }),
      });
    } catch (e) {
      const msg = String((e as Error).message ?? e);
      this.error.set(/password/i.test(msg) ? 'This PDF is password-protected.' : 'Could not compress this PDF: ' + msg);
    } finally {
      this.busy.set(false);
    }
  }

  download() { const r = this.result()!; downloadBlob(r.blob, r.name); }
}

function toGray(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const img = ctx.getImageData(0, 0, w, h), d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    d[i] = d[i + 1] = d[i + 2] = y;
  }
  ctx.putImageData(img, 0, 0);
}

/** zone.js replaces the global Promise with ZoneAwarePromise, which has no
 *  Promise.try (ES2025). pdf.js calls it when an image is shared by several
 *  pages, and without this the render of the second page never settles. */
function polyfillPromiseTry() {
  const P = Promise as unknown as { try?: unknown; new <T>(ex: (res: (v: T) => void) => void): Promise<T> };
  if (typeof P.try === 'function') return;
  Object.defineProperty(Promise, 'try', {
    configurable: true, writable: true,
    value: function <T>(this: typeof P, fn: (...a: unknown[]) => T, ...args: unknown[]) {
      return new this<T>(resolve => resolve(fn(...args))); // a throw in fn rejects the promise
    },
  });
}
