import { Component, inject } from '@angular/core';
import { FfmpegService } from './ffmpeg.service';
import { formatBytes } from './file-utils';

/** Shows the one-time ffmpeg.wasm download. */
@Component({
  selector: 'tk-engine-status',
  standalone: true,
  styles: [`
    .bar { height: 6px; background: var(--border); border-radius: 3px; overflow: hidden; margin: 6px 0; }
    .bar div { height: 100%; background: var(--blue); transition: width .15s; }
  `],
  template: `
    @switch (ff.state()) {
      @case ('loading') {
        <div class="tk-muted">Downloading the video engine (one time, then cached): {{ size(ff.loaded()) }} of {{ size(ff.total()) }}</div>
        <div class="bar"><div [style.width.%]="ff.total() ? ff.loaded() / ff.total() * 100 : 0"></div></div>
      }
      @case ('ready') { <div class="tk-ok">Video engine ready · ffmpeg.wasm running in your browser</div> }
      @case ('error') { <div class="tk-error">{{ ff.error() }}</div> }
    }
  `,
})
export class EngineStatusComponent {
  ff = inject(FfmpegService);
  size = formatBytes;
}
