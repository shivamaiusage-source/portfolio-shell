import { Component, ElementRef, OnInit, computed, effect, signal, viewChild } from '@angular/core';
import { downloadBlob } from '../shared/file-utils';

type Kind = 'text' | 'wifi';
type Ecc = 'L' | 'M' | 'Q' | 'H';
const loadQr = () => import('qrcode').then(m => m.default ?? m);

@Component({
  selector: 'app-qr-generator',
  standalone: true,
  styles: [`
    .wrap { display: grid; grid-template-columns: 1fr 300px; gap: 20px; align-items: start; }
    @media (max-width: 760px) { .wrap { grid-template-columns: 1fr; } }
    .preview { display: flex; flex-direction: column; align-items: center; gap: 10px; }
    canvas { max-width: 100%; border-radius: 6px; }
    .field { display: flex; flex-direction: column; gap: 4px; margin-bottom: 10px; }
  `],
  template: `
    <h1 class="tk-h1">QR Code Generator</h1>
    <p class="tk-sub">QR codes for links, text and Wi-Fi logins. Download as PNG, or as SVG for print.</p>

    <div class="wrap">
      <div class="tk-card">
        <div class="tk-row">
          <label class="tk-label"><input type="radio" name="kind" [checked]="kind() === 'text'" (change)="kind.set('text')" /> Text / URL</label>
          <label class="tk-label"><input type="radio" name="kind" [checked]="kind() === 'wifi'" (change)="kind.set('wifi')" /> Wi-Fi</label>
        </div>

        @if (kind() === 'text') {
          <textarea class="tk-textarea" style="min-height:110px" placeholder="https://shivamsingh.website" [value]="text()"
                    (input)="text.set($any($event.target).value)"></textarea>
        } @else {
          <div class="field"><span class="tk-label">Network name (SSID)</span>
            <input class="tk-input" [value]="ssid()" (input)="ssid.set($any($event.target).value)" /></div>
          <div class="field"><span class="tk-label">Password</span>
            <input class="tk-input" [value]="wifiPass()" (input)="wifiPass.set($any($event.target).value)" /></div>
          <div class="tk-row">
            <select class="tk-select" [value]="security()" (change)="security.set($any($event.target).value)">
              <option value="WPA">WPA/WPA2/WPA3</option><option value="WEP">WEP</option><option value="nopass">No password</option>
            </select>
            <label class="tk-label"><input type="checkbox" [checked]="hidden()" (change)="hidden.set(!hidden())" /> Hidden network</label>
          </div>
        }

        <div class="tk-row">
          <label class="tk-label">Error correction
            <select class="tk-select" [value]="ecc()" (change)="ecc.set($any($event.target).value)">
              <option value="L">L · 7%</option><option value="M">M · 15%</option><option value="Q">Q · 25%</option><option value="H">H · 30%</option>
            </select>
          </label>
          <label class="tk-label">Colour <input type="color" [value]="fg()" (input)="fg.set($any($event.target).value)" /></label>
          <label class="tk-label">Background <input type="color" [value]="bg()" (input)="bg.set($any($event.target).value)" /></label>
        </div>
        <div class="tk-muted">Payload: <code>{{ payload() || '—' }}</code></div>
        @if (error()) { <div class="tk-error">{{ error() }}</div> }
      </div>

      <div class="tk-card preview">
        <canvas #canvas aria-label="QR code preview"></canvas>
        @if (version()) { <div class="tk-muted">Version {{ version() }} · {{ modules() }}×{{ modules() }} modules</div> }
        <div class="tk-row">
          <button class="tk-btn primary" [disabled]="!payload() || !!error()" (click)="downloadPng()">PNG</button>
          <button class="tk-btn" [disabled]="!payload() || !!error()" (click)="downloadSvg()">SVG</button>
        </div>
      </div>
    </div>
  `,
})
export class QrGeneratorComponent implements OnInit {
  canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  kind = signal<Kind>('text');
  text = signal('https://shivamsingh.website/tools');
  ssid = signal('');
  wifiPass = signal('');
  security = signal<'WPA' | 'WEP' | 'nopass'>('WPA');
  hidden = signal(false);
  ecc = signal<Ecc>('M');
  fg = signal('#11111b');
  bg = signal('#ffffff');
  error = signal('');
  version = signal(0);
  modules = signal(0);

  payload = computed(() => this.kind() === 'text'
    ? this.text()
    : this.ssid() ? wifiPayload(this.ssid(), this.wifiPass(), this.security(), this.hidden()) : '');

  constructor() {
    effect(() => {
      const opts = { text: this.payload(), ecc: this.ecc(), fg: this.fg(), bg: this.bg() };
      this.render(opts);
    });
  }

  ngOnInit() { loadQr(); }

  private async render({ text, ecc, fg, bg }: { text: string; ecc: Ecc; fg: string; bg: string }) {
    const QR = await loadQr();
    const c = this.canvas().nativeElement;
    if (!text) { c.getContext('2d')?.clearRect(0, 0, c.width, c.height); this.version.set(0); return; }
    try {
      const qr = QR.create(text, { errorCorrectionLevel: ecc });
      this.version.set(qr.version); this.modules.set(qr.modules.size);
      await QR.toCanvas(c, text, { errorCorrectionLevel: ecc, width: 260, margin: 2, color: { dark: fg, light: bg } });
      this.error.set('');
    } catch (e) {
      this.version.set(0);
      this.error.set('Too much data for a QR code at this error-correction level. ' + (e as Error).message);
    }
  }

  async downloadPng() {
    const QR = await loadQr();
    // Render a larger copy for print quality rather than scaling up the preview.
    const big = document.createElement('canvas');
    await QR.toCanvas(big, this.payload(), { errorCorrectionLevel: this.ecc(), width: 1024, margin: 2, color: { dark: this.fg(), light: this.bg() } });
    big.toBlob(b => b && downloadBlob(b, 'qr-code.png'), 'image/png');
  }

  async downloadSvg() {
    const QR = await loadQr();
    const svg = await QR.toString(this.payload(), { type: 'svg', errorCorrectionLevel: this.ecc(), margin: 2, color: { dark: this.fg(), light: this.bg() } });
    downloadBlob(new Blob([svg], { type: 'image/svg+xml' }), 'qr-code.svg');
  }
}

/** Wi-Fi QR format understood by iOS and Android cameras. Special characters must be backslash-escaped. */
export function wifiPayload(ssid: string, pass: string, sec: 'WPA' | 'WEP' | 'nopass', hidden: boolean): string {
  const esc = (s: string) => s.replace(/([\\;,:"])/g, '\\$1');
  return `WIFI:T:${sec};S:${esc(ssid)};${sec === 'nopass' ? '' : `P:${esc(pass)};`}${hidden ? 'H:true;' : ''};`;
}
