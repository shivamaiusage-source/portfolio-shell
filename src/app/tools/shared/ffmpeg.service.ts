import { Injectable, signal } from '@angular/core';
import type { FFmpeg } from '@ffmpeg/ffmpeg';

/* ============================================================
   One shared ffmpeg.wasm instance for the video tools.

   - Single-threaded core: needs no SharedArrayBuffer, so no
     COOP/COEP headers, which would break the rest of the site.
   - Self-hosted under /ffmpeg/ (copied from node_modules by
     angular.json), so no third-party CDN is involved.
   - The 31 MB .wasm is fetched here with a progress readout,
     then handed to ffmpeg as a blob URL. The HTTP cache makes
     later visits instant.
   ============================================================ */

const BASE = '/ffmpeg';

@Injectable({ providedIn: 'root' })
export class FfmpegService {
  readonly state = signal<'idle' | 'loading' | 'ready' | 'error'>('idle');
  readonly loaded = signal(0);
  readonly total = signal(0);
  readonly error = signal('');

  private instance: Promise<FFmpeg> | null = null;
  private logs: string[] = [];

  load(): Promise<FFmpeg> {
    return (this.instance ??= this.create().catch(e => {
      this.instance = null;
      this.state.set('error');
      this.error.set('Could not load the video engine: ' + errMsg(e));
      throw e;
    }));
  }

  /** Run ffmpeg; throws with the tail of ffmpeg's log on failure. */
  async exec(ff: FFmpeg, args: string[]): Promise<void> {
    this.logs = [];
    let code: number;
    try {
      code = await ff.exec(args);
    } catch (e) {
      // A WebAssembly trap leaves the engine's memory unusable: start fresh next time.
      await this.reset();
      throw new Error(`The video engine crashed (${errMsg(e)}). It has been restarted, so you can try again.`);
    }
    if (code !== 0) throw new Error(this.logs.slice(-6).join('\n') || `ffmpeg exited with code ${code}`);
  }

  /** Stop any running job. The next load() starts a fresh engine (the .wasm comes from the HTTP cache). */
  async reset() {
    const p = this.instance;
    this.instance = null;
    this.state.set('idle');
    if (p) (await p.catch(() => null))?.terminate();
  }

  private async create(): Promise<FFmpeg> {
    this.state.set('loading');
    this.error.set('');
    const [{ FFmpeg }, wasmURL] = await Promise.all([import('@ffmpeg/ffmpeg'), this.fetchWithProgress(`${BASE}/core/ffmpeg-core.wasm`)]);
    const ff = new FFmpeg();
    ff.on('log', ({ message }) => { this.logs.push(message); if (this.logs.length > 200) this.logs.shift(); });
    await ff.load({
      classWorkerURL: new URL(`${BASE}/worker.js`, location.origin).href,
      coreURL: new URL(`${BASE}/core/ffmpeg-core.js`, location.origin).href,
      wasmURL,
    });
    this.state.set('ready');
    return ff;
  }

  private async fetchWithProgress(url: string): Promise<string> {
    const res = await fetch(url);
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} for ${url}`);
    this.total.set(Number(res.headers.get('content-length')) || 31_000_000);
    const reader = res.body.getReader();
    const chunks: BlobPart[] = [];
    let n = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value as BlobPart);
      n += value.length;
      this.loaded.set(n);
    }
    return URL.createObjectURL(new Blob(chunks, { type: 'application/wasm' }));
  }
}

/** ffmpeg.wasm's worker rejects with plain strings, not Error objects. */
export function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Seconds → "m:ss.s" for display. */
export function fmtTime(s: number): string {
  if (!isFinite(s)) return '–';
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}`;
}

export function extOf(name: string): string {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(i + 1).toLowerCase() : 'mp4';
}
