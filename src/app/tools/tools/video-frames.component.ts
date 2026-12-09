import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { DropzoneComponent } from '../shared/dropzone.component';
import { EngineStatusComponent } from '../shared/engine-status.component';
import { FfmpegService, errMsg, extOf, fmtTime } from '../shared/ffmpeg.service';
import { baseName, downloadBlob, formatBytes } from '../shared/file-utils';

type Fmt = 'jpg' | 'png';
interface Frame { name: string; t: number; blob: Blob; url: string; }
const MAX_FRAMES = 300;

@Component({
  selector: 'app-video-frames',
  standalone: true,
  imports: [DropzoneComponent, EngineStatusComponent],
  styles: [`
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 10px; margin-top: 14px; }
    .grid figure { margin: 0; cursor: pointer; }
    .grid img { width: 100%; border-radius: 4px; display: block; background: #000; }
    .grid figcaption { font: 11px var(--font-mono); color: var(--text-muted); margin-top: 3px; }
    .bar { height: 6px; background: var(--border); border-radius: 3px; overflow: hidden; margin: 10px 0 4px; }
    .bar div { height: 100%; background: var(--green); transition: width .15s; }
  `],
  template: `
    <h1 class="tk-h1">Extract Frames</h1>
    <p class="tk-sub">Save still images from a video at a fixed interval, using ffmpeg compiled to WebAssembly.</p>
    <tk-engine-status />

    <div class="tk-card">
      <div class="tk-row">
        <label class="tk-label">One frame every
          <input class="tk-input" type="number" min="0.1" step="0.5" style="width:80px" [value]="every()" (input)="every.set(+$any($event.target).value)" /> s</label>
        <label class="tk-label">Max width
          <input class="tk-input" type="number" min="0" step="10" style="width:90px" placeholder="original" [value]="maxWidth() || ''"
                 (input)="maxWidth.set(+$any($event.target).value || 0)" /> px</label>
        <label class="tk-label">Format
          <select class="tk-select" [value]="fmt()" (change)="fmt.set($any($event.target).value)">
            <option value="jpg">JPEG</option><option value="png">PNG</option>
          </select>
        </label>
      </div>
      <tk-dropzone accept="video/*,.mkv,.mov" label="Choose a video" (files)="extract($event[0])" />
      @if (estimate()) { <div class="tk-muted" style="margin-top:8px">{{ estimate() }}</div> }
    </div>

    @if (busy()) {
      <div class="bar"><div [style.width.%]="progress() * 100"></div></div>
      <div class="tk-row"><span class="tk-muted">{{ status() }}</span><button class="tk-btn sm" (click)="cancel()">Cancel</button></div>
    }
    @if (error()) { <pre class="tk-error">{{ error() }}</pre> }

    @if (frames().length) {
      <div class="tk-row" style="margin-top:16px">
        <strong style="flex:1">{{ frames().length }} frames · {{ size(totalSize()) }}</strong>
        <button class="tk-btn primary" (click)="downloadZip()">{{ zipping() ? 'Zipping…' : 'Download all (.zip)' }}</button>
        <button class="tk-btn" (click)="clear()">Clear</button>
      </div>
      <div class="grid">
        @for (f of frames(); track f.name) {
          <figure (click)="download(f)" title="Click to download">
            <img [src]="f.url" [alt]="'Frame at ' + time(f.t)" loading="lazy" />
            <figcaption>{{ time(f.t) }}</figcaption>
          </figure>
        }
      </div>
    }
  `,
})
export class VideoFramesComponent implements OnDestroy {
  private ffs = inject(FfmpegService);
  every = signal(1);
  maxWidth = signal(640);
  fmt = signal<Fmt>('jpg');
  busy = signal(false);
  zipping = signal(false);
  progress = signal(0);
  status = signal('');
  error = signal('');
  estimate = signal('');
  frames = signal<Frame[]>([]);
  totalSize = computed(() => this.frames().reduce((n, f) => n + f.blob.size, 0));
  size = formatBytes;
  time = fmtTime;
  private source = 'video';

  async extract(file: File) {
    this.clear(); this.error.set(''); this.progress.set(0);
    if (!(this.every() > 0)) { this.error.set('Interval must be more than 0 seconds.'); return; }
    this.busy.set(true);
    this.source = baseName(file.name);
    const inName = `in.${extOf(file.name)}`;
    try {
      const duration = await videoDuration(file);
      const count = Math.ceil(duration / this.every());
      if (count > MAX_FRAMES) {
        throw new Error(`That would be about ${count} frames. Choose an interval of at least ${Math.ceil(duration / MAX_FRAMES * 10) / 10} s (limit ${MAX_FRAMES}).`);
      }
      this.estimate.set(`${fmtTime(duration)} video → about ${count} frames`);
      this.status.set('Loading the video engine…');
      const ff = await this.ffs.load();
      this.status.set('Reading the video…');
      await ff.writeFile(inName, new Uint8Array(await file.arrayBuffer()));

      const onProgress = ({ time }: { time: number }) => this.progress.set(Math.min(1, Math.max(0, time / 1e6 / duration)));
      ff.on('progress', onProgress);
      this.status.set('Extracting frames…');
      // Quotes keep the comma inside min() from splitting the filter chain.
      const scale = this.maxWidth() ? `,scale='min(${this.maxWidth()},iw)':-2` : '';
      const ext = this.fmt();
      // ffmpeg always writes PNG: the MJPEG encoder in the single-threaded
      // ffmpeg.wasm core crashes ("memory access out of bounds") or hangs at
      // some frame sizes. JPEG is produced afterwards with the browser's encoder.
      try {
        await this.ffs.exec(ff, ['-i', inName, '-vf', `fps=1/${this.every()}${scale}`, 'frame_%04d.png']);
      } finally {
        ff.off('progress', onProgress);
      }

      const names = (await ff.listDir('/')).filter(n => !n.isDir && n.name.startsWith('frame_')).map(n => n.name).sort();
      const out: Frame[] = [];
      for (const [i, name] of names.entries()) {
        const data = await ff.readFile(name) as Uint8Array;
        await ff.deleteFile(name);
        this.status.set(`Saving frame ${i + 1} of ${names.length}…`);
        const png = new Blob([data as BlobPart], { type: 'image/png' });
        const blob = ext === 'jpg' ? await pngToJpeg(png) : png;
        // fps=1/N emits the frame nearest to each N-second mark, starting at 0.
        out.push({ name: `${this.source}_${String(i + 1).padStart(4, '0')}.${ext}`, t: i * this.every(), blob, url: URL.createObjectURL(blob) });
      }
      await ff.deleteFile(inName);
      this.frames.set(out);
      if (!out.length) this.error.set('No frames were produced. Is this a video file?');
    } catch (e) {
      if (this.busy()) this.error.set(errMsg(e));
    } finally {
      this.busy.set(false);
    }
  }

  async cancel() {
    this.busy.set(false);
    await this.ffs.reset();
    this.error.set('Cancelled.');
  }

  download(f: Frame) { downloadBlob(f.blob, f.name); }

  async downloadZip() {
    this.zipping.set(true);
    try {
      const JSZip = (await import('jszip')).default;
      const zip = new JSZip();
      this.frames().forEach(f => zip.file(f.name, f.blob));
      downloadBlob(await zip.generateAsync({ type: 'blob' }), `${this.source}_frames.zip`);
    } finally {
      this.zipping.set(false);
    }
  }

  clear() { this.frames().forEach(f => URL.revokeObjectURL(f.url)); this.frames.set([]); }

  ngOnDestroy() {
    if (this.busy()) this.ffs.reset();
    this.clear();
  }
}

/** Duration via a detached <video> element: instant, no ffmpeg needed. */
function videoDuration(file: File): Promise<number> {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video');
    const url = URL.createObjectURL(file);
    v.preload = 'metadata';
    v.onloadedmetadata = () => { URL.revokeObjectURL(url); isFinite(v.duration) ? resolve(v.duration) : reject(new Error('Could not read the video length.')); };
    v.onerror = () => { URL.revokeObjectURL(url); reject(new Error('This browser cannot read this video file.')); };
    v.src = url;
  });
}

async function pngToJpeg(png: Blob): Promise<Blob> {
  const bmp = await createImageBitmap(png);
  const c = document.createElement('canvas');
  c.width = bmp.width; c.height = bmp.height;
  c.getContext('2d')!.drawImage(bmp, 0, 0);
  bmp.close();
  return new Promise((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('JPEG encoding failed'))), 'image/jpeg', 0.9));
}
