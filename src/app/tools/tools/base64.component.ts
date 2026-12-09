import { Component, signal } from '@angular/core';
import { DropzoneComponent } from '../shared/dropzone.component';
import { formatBytes } from '../shared/file-utils';
import { base64ToBytes, bytesToBase64 } from '../shared/base64';

@Component({
  selector: 'app-base64',
  standalone: true,
  imports: [DropzoneComponent],
  template: `
    <h1 class="tk-h1">Base64 Encode / Decode</h1>
    <p class="tk-sub">UTF-8 safe, so emoji and non-Latin text survive the round trip. Supports Base64URL (used in JWTs).</p>

    <div class="tk-row">
      <button class="tk-btn primary" (click)="encode()">Encode →</button>
      <button class="tk-btn" (click)="decode()">← Decode</button>
      <label class="tk-label"><input type="checkbox" [checked]="urlSafe()" (change)="urlSafe.set(!urlSafe())" /> URL-safe (Base64URL)</label>
    </div>

    <div class="tk-grid2">
      <textarea class="tk-textarea" spellcheck="false" placeholder="Plain text"
                [value]="plain()" (input)="plain.set($any($event.target).value)"></textarea>
      <textarea class="tk-textarea" spellcheck="false" placeholder="Base64"
                [value]="encoded()" (input)="encoded.set($any($event.target).value)"></textarea>
    </div>
    @if (error()) { <div class="tk-error">{{ error() }}</div> }

    <h3 style="margin:28px 0 10px">Encode a file</h3>
    <tk-dropzone label="Choose a file to encode" (files)="encodeFile($event[0])" />
    @if (fileInfo()) { <div class="tk-ok">{{ fileInfo() }} — the result is in the Base64 box.</div> }
  `,
})
export class Base64Component {
  plain = signal('');
  encoded = signal('');
  urlSafe = signal(false);
  error = signal('');
  fileInfo = signal('');

  encode() {
    this.error.set('');
    this.encoded.set(bytesToBase64(new TextEncoder().encode(this.plain()), this.urlSafe()));
  }

  decode() {
    this.error.set('');
    try {
      this.plain.set(new TextDecoder('utf-8', { fatal: true }).decode(base64ToBytes(this.encoded())));
    } catch (e) {
      this.error.set(e instanceof TypeError
        ? 'Decoded bytes are not valid UTF-8 text (is this a binary file?)'
        : 'Not valid Base64: ' + (e as Error).message);
    }
  }

  async encodeFile(file: File) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    this.encoded.set(bytesToBase64(bytes, this.urlSafe()));
    this.fileInfo.set(`${file.name} (${formatBytes(file.size)})`);
  }
}
