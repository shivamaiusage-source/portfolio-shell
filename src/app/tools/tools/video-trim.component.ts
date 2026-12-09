import { Component, ElementRef, OnDestroy, inject, signal, viewChild } from '@angular/core';
import { DropzoneComponent } from '../shared/dropzone.component';
import { EngineStatusComponent } from '../shared/engine-status.component';
import { FfmpegService, extOf, fmtTime } from '../shared/ffmpeg.service';
import { baseName, downloadBlob, formatBytes } from '../shared/file-utils';

type Mode = 'fast' | 'precise';
const MIME: Record<string, string> = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska' };

@Component({
  selector: 'app-video-trim',
  standalone: true,
  imports: [DropzoneComponent, EngineStatusComponent],
  styles: [`
    video { width: 100%; max-height: 360px; background: #000; border-radius: 6px; }
    .t { width: 110px; }
    .bar { height: 6px; background: var(--border); border-radius: 3px; overflow: hidden; margin: 10px 0 4px; }
    .bar div { height: 100%; background: var(--green); transition: width .15s; }
  `],
  template: `
    <h1 class="tk-h1">Trim Video</h1>
    <p class="tk-sub">Cut a clip out of a video with ffmpeg compiled to WebAssembly. The video never leaves your device.</p>
    <tk-engine-status />

    @if (!file()) {
      <tk-dropzone accept="video/*,.mkv,.mov" label="Choose a video" (files)="open($event[0])" />
    } @else {
      <div class="tk-card">
        <video #player [src]="url()" controls (loadedmetadata)="onMeta()"></video>
        <div class="tk-row">
          <strong style="flex:1">{{ file()!.name }}</strong>
          <span class="tk-muted">{{ fmt(duration()) }} · {{ size(file()!.size) }}</span>
          <button class="tk-btn sm" [disabled]="busy()" (click)="close()">Change video</button>
        </div>
        <div class="tk-row">
          <label class="tk-label">Start (s) <input class="tk-input t" type="number" min="0" step="0.1" [value]="start()" (input)="start.set(+$any($event.target).value)" /></label>
          <button class="tk-btn sm" (click)="start.set(now())">Use current time</button>
          <label class="tk-label">End (s) <input class="tk-input t" type="number" min="0" step="0.1" [value]="end()" (input)="end.set(+$any($event.target).value)" /></label>
          <button class="tk-btn sm" (click)="end.set(now())">Use current time</button>
          <span class="tk-muted">Clip length {{ fmt(end() - start()) }}</span>
        </div>
        <div class="tk-row">
          <label class="tk-label"><input type="radio" name="mode" [checked]="mode() === 'fast'" (change)="mode.set('fast')" /> Fast: no re-encoding, cuts at the nearest keyframe</label>
          <label class="tk-label"><input type="radio" name="mode" [checked]="mode() === 'precise'" (change)="mode.set('precise')" /> Precise: re-encodes to MP4 (H.264), slower</label>
        </div>
        @if (rangeError()) { <div class="tk-error">{{ rangeError() }}</div> }
        <div class="tk-row">
          <button class="tk-btn primary" [disabled]="busy() || !!rangeError()" (click)="trim()">{{ busy() ? 'Working…' : 'Trim' }}</button>
          @if (busy()) { <button class="tk-btn" (click)="cancel()">Cancel</button> }
        </div>
        @if (busy()) {
          <div class="bar"><div [style.width.%]="progress() * 100"></div></div>
          <div class="tk-muted">{{ status() }}</div>
        }
      </div>
    }

    @if (result(); as r) {
      <div class="tk-card" style="margin-top:16px">
        <video [src]="r.url" controls></video>
        <div class="tk-row">
          <strong style="flex:1">{{ r.name }}</strong>
          <span class="tk-muted">{{ size(r.blob.size) }}</span>
          <button class="tk-btn sm primary" (click)="download()">Download</button>
        </div>
      </div>
    }
    @if (error()) { <pre class="tk-error">{{ error() }}</pre> }
  `,
})
export class VideoTrimComponent implements OnDestroy {
  private ffs = inject(FfmpegService);
  player = viewChild<ElementRef<HTMLVideoElement>>('player');
  file = signal<File | null>(null);
  url = signal('');
  duration = signal(0);
  start = signal(0);
  end = signal(0);
  mode = signal<Mode>('fast');
  busy = signal(false);
  progress = signal(0);
  status = signal('');
  error = signal('');
  result = signal<{ name: string; blob: Blob; url: string } | null>(null);
  fmt = fmtTime;
  size = formatBytes;

  open(f: File) {
    this.close();
    this.file.set(f);
    this.url.set(URL.createObjectURL(f));
    this.ffs.load().catch(() => {}); // start the engine download while the user picks times
  }

  onMeta() {
    const d = this.player()!.nativeElement.duration;
    this.duration.set(d);
    this.start.set(0);
    this.end.set(Math.round(Math.min(d, 10) * 10) / 10);
  }

  now() { return Math.round((this.player()?.nativeElement.currentTime ?? 0) * 10) / 10; }

  rangeError() {
    if (this.start() < 0) return 'Start cannot be negative.';
    if (this.end() <= this.start()) return 'End must be after start.';
    if (this.duration() && this.start() >= this.duration()) return 'Start is past the end of the video.';
    return '';
  }

  async trim() {
    const f = this.file()!;
    this.busy.set(true); this.error.set(''); this.clearResult(); this.progress.set(0);
    const inExt = extOf(f.name);
    const outExt = this.mode() === 'precise' ? 'mp4' : inExt;
    const inName = `in.${inExt}`, outName = `out.${outExt}`;
    const len = Math.min(this.end(), this.duration() || Infinity) - this.start();
    try {
      this.status.set('Loading the video engine…');
      const ff = await this.ffs.load();
      this.status.set('Reading the video…');
      await ff.writeFile(inName, new Uint8Array(await f.arrayBuffer()));
      const onProgress = ({ time }: { time: number }) => this.progress.set(Math.min(1, Math.max(0, time / 1e6 / len)));
      ff.on('progress', onProgress);
      this.status.set(this.mode() === 'fast' ? 'Cutting…' : 'Re-encoding…');
      const ss = ['-ss', this.start().toFixed(3), '-i', inName, '-t', len.toFixed(3)];
      try {
        await this.ffs.exec(ff, this.mode() === 'fast'
          ? [...ss, '-map', '0', '-c', 'copy', '-avoid_negative_ts', 'make_zero', outName]
          : [...ss, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', outName]);
      } finally {
        ff.off('progress', onProgress);
      }
      const data = await ff.readFile(outName) as Uint8Array;
      await Promise.all([ff.deleteFile(inName), ff.deleteFile(outName)]);
      const blob = new Blob([data as BlobPart], { type: MIME[outExt] ?? 'video/mp4' });
      this.result.set({ name: `${baseName(f.name)}_trim.${outExt}`, blob, url: URL.createObjectURL(blob) });
    } catch (e) {
      if (this.busy()) this.error.set('Trim failed. ffmpeg said:\n' + (e as Error).message);
    } finally {
      this.busy.set(false);
    }
  }

  async cancel() {
    this.busy.set(false);
    this.status.set('');
    await this.ffs.reset();
    this.error.set('Cancelled.');
  }

  download() { const r = this.result()!; downloadBlob(r.blob, r.name); }

  close() {
    if (this.url()) URL.revokeObjectURL(this.url());
    this.url.set(''); this.file.set(null); this.clearResult(); this.error.set('');
  }
  private clearResult() { const r = this.result(); if (r) URL.revokeObjectURL(r.url); this.result.set(null); }

  ngOnDestroy() {
    if (this.busy()) this.ffs.reset(); // don't leave a job running in the background
    this.close();
  }
}
