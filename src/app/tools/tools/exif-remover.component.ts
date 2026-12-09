import { Component, OnDestroy, signal } from '@angular/core';
import { DropzoneComponent } from '../shared/dropzone.component';
import { downloadBlob, formatBytes } from '../shared/file-utils';
import { MetaReport, readMetadata, stripMetadata } from '../shared/exif';

interface Entry {
  file: File; url: string; report?: MetaReport; error?: string;
  cleaned?: { blob: Blob; removed: string[] };
}

@Component({
  selector: 'app-exif-remover',
  standalone: true,
  imports: [DropzoneComponent],
  styles: [`
    .entry { display: grid; grid-template-columns: 96px 1fr; gap: 16px; margin-top: 14px; }
    .entry img { width: 96px; height: 96px; object-fit: cover; border-radius: 6px; }
    .meta { width: 100%; border-collapse: collapse; font: 12px var(--font-mono); margin: 8px 0; }
    .meta td { padding: 4px 8px; border-bottom: 1px solid var(--border); }
    .meta td:first-child { color: var(--text-muted); width: 160px; }
    .meta tr.sensitive td:last-child { color: var(--red); }
  `],
  template: `
    <h1 class="tk-h1">EXIF Remover</h1>
    <p class="tk-sub">
      See what a photo reveals (GPS location, camera, date) and remove it. Metadata blocks are cut out of the file directly,
      so the image itself is not re-compressed. The rotation flag is kept so photos stay upright.
    </p>

    <tk-dropzone accept="image/jpeg,image/png,.jpg,.jpeg,.png" [multiple]="true" label="Choose JPEG or PNG photos" (files)="add($event)" />

    @for (e of entries(); track e.url) {
      <div class="tk-card entry">
        <img [src]="e.url" alt="" />
        <div>
          <strong>{{ e.file.name }}</strong> <span class="tk-muted">· {{ size(e.file.size) }}</span>
          @if (e.error) {
            <div class="tk-error">{{ e.error }}</div>
          } @else if (e.report) {
            @if (e.report.blocks.length) {
              <div class="tk-muted">Found: {{ e.report.blocks.join(', ') }}</div>
              @if (e.report.fields.length) {
                <table class="meta">
                  @for (f of e.report.fields; track $index) {
                    <tr [class.sensitive]="f.sensitive"><td>{{ f.label }}</td><td>{{ f.value }}</td></tr>
                  }
                </table>
              }
            } @else {
              <div class="tk-ok">No metadata found. This file is already clean.</div>
            }
            @if (e.cleaned) {
              <div class="tk-row">
                <span class="tk-ok">Removed {{ e.cleaned.removed.join(', ') || 'nothing' }} · {{ size(e.file.size) }} → {{ size(e.cleaned.blob.size) }}</span>
                <button class="tk-btn sm primary" (click)="download(e)">Download clean copy</button>
              </div>
            }
          }
        </div>
      </div>
    }
  `,
})
export class ExifRemoverComponent implements OnDestroy {
  entries = signal<Entry[]>([]);
  size = formatBytes;

  async add(files: File[]) {
    for (const file of files) {
      const e: Entry = { file, url: URL.createObjectURL(file) };
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        e.report = readMetadata(bytes);
        if (e.report.blocks.length) {
          const { bytes: out, removed } = stripMetadata(bytes);
          e.cleaned = { blob: new Blob([out as BlobPart], { type: file.type || 'image/jpeg' }), removed };
        }
      } catch (err) {
        e.error = (err as Error).message;
      }
      this.entries.update(l => [...l, e]);
    }
  }

  download(e: Entry) {
    const dot = e.file.name.lastIndexOf('.');
    const name = dot > 0 ? `${e.file.name.slice(0, dot)}_clean${e.file.name.slice(dot)}` : `${e.file.name}_clean`;
    downloadBlob(e.cleaned!.blob, name);
  }

  ngOnDestroy() { this.entries().forEach(e => URL.revokeObjectURL(e.url)); }
}
