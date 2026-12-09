import { Component, OnDestroy, signal } from '@angular/core';
import { DropzoneComponent } from '../shared/dropzone.component';
import { baseName, downloadBlob, formatBytes } from '../shared/file-utils';

type Format = 'image/jpeg' | 'image/webp' | 'image/png';
const EXT: Record<Format, string> = { 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/png': 'png' };

interface Result {
  name: string; before: number; after: number;
  w: number; h: number; blob: Blob; url: string;
}

@Component({
  selector: 'app-image-compress',
  standalone: true,
  imports: [DropzoneComponent],
  styles: [`
    .thumb { width: 48px; height: 48px; object-fit: cover; border-radius: 4px; background: var(--bg); }
    .save { color: var(--green); } .grew { color: var(--yellow); }
  `],
  template: `
    <h1 class="tk-h1">Compress, Resize & Convert Image</h1>
    <p class="tk-sub">
      Re-encodes images with the browser’s Canvas API. A side effect is that EXIF metadata such as GPS location is removed.
    </p>

    <div class="tk-card">
      <div class="tk-row">
        <label class="tk-label">Format
          <select class="tk-select" [value]="format()" (change)="format.set($any($event.target).value)">
            <option value="image/jpeg">JPEG</option><option value="image/webp">WebP</option><option value="image/png">PNG (lossless)</option>
          </select>
        </label>
        <label class="tk-label">Quality {{ quality() }}%
          <input type="range" min="30" max="95" [value]="quality()" [disabled]="format() === 'image/png'"
                 (input)="quality.set(+$any($event.target).value)" />
        </label>
        <label class="tk-label">Max width (px)
          <input class="tk-input" type="number" min="0" style="width:100px" placeholder="original"
                 [value]="maxWidth() || ''" (input)="maxWidth.set(+$any($event.target).value || 0)" />
        </label>
      </div>
      <tk-dropzone accept="image/*" [multiple]="true" label="Choose images" (files)="process($event)" />
    </div>

    @if (busy()) { <div class="tk-muted" style="margin-top:12px">Processing…</div> }
    @if (error()) { <div class="tk-error">{{ error() }}</div> }

    @if (results().length) {
      <ul class="tk-list">
        @for (r of results(); track r.url) {
          <li>
            <img class="thumb" [src]="r.url" alt="" />
            <span class="grow">{{ r.name }} <span class="tk-muted">· {{ r.w }}×{{ r.h }}</span></span>
            <span class="tk-muted">{{ size(r.before) }} → {{ size(r.after) }}</span>
            <span [class]="r.after <= r.before ? 'save' : 'grew'">{{ pct(r) }}</span>
            <button class="tk-btn sm" (click)="download(r)">Download</button>
          </li>
        }
      </ul>
      <div class="tk-row">
        <button class="tk-btn" (click)="downloadAll()">Download all</button>
        <button class="tk-btn" (click)="clear()">Clear</button>
      </div>
    }
  `,
})
export class ImageCompressComponent implements OnDestroy {
  format = signal<Format>('image/webp');
  quality = signal(80);
  maxWidth = signal(0);
  busy = signal(false);
  error = signal('');
  results = signal<Result[]>([]);
  size = formatBytes;

  async process(files: File[]) {
    this.busy.set(true); this.error.set('');
    const failed: string[] = [];
    for (const f of files) {
      try {
        const r = await compressImage(f, this.format(), this.quality() / 100, this.maxWidth());
        this.results.update(l => [...l, r]);
      } catch {
        failed.push(f.name);
      }
    }
    if (failed.length) this.error.set(`Could not decode: ${failed.join(', ')}`);
    this.busy.set(false);
  }

  pct(r: Result) {
    const d = Math.round((1 - r.after / r.before) * 100);
    return d >= 0 ? `−${d}%` : `+${-d}%`;
  }

  download(r: Result) { downloadBlob(r.blob, r.name); }
  downloadAll() { this.results().forEach((r, i) => setTimeout(() => this.download(r), i * 250)); }

  clear() { this.results().forEach(r => URL.revokeObjectURL(r.url)); this.results.set([]); }
  ngOnDestroy() { this.clear(); }
}

export async function compressImage(file: File, type: Format, quality: number, maxWidth: number): Promise<Result> {
  // imageOrientation applies the EXIF rotation before we draw, so phone photos stay upright.
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = maxWidth && bmp.width > maxWidth ? maxWidth / bmp.width : 1;
  const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);

  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  if (type === 'image/jpeg') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); } // JPEG has no alpha
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();

  const blob = await new Promise<Blob>((res, rej) =>
    canvas.toBlob(b => (b ? res(b) : rej(new Error('encode failed'))), type, quality));
  return {
    name: `${baseName(file.name)}.${EXT[type]}`,
    before: file.size, after: blob.size, w, h, blob, url: URL.createObjectURL(blob),
  };
}
