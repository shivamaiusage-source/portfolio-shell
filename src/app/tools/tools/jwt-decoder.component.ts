import { Component, computed, signal } from '@angular/core';
import { base64ToBytes } from '../shared/base64';

interface Decoded { header: Record<string, unknown>; payload: Record<string, unknown>; signature: string; }

const TIME_CLAIMS = ['exp', 'iat', 'nbf', 'auth_time'];

@Component({
  selector: 'app-jwt-decoder',
  standalone: true,
  styles: [`
    .claims { width: 100%; border-collapse: collapse; font: 12px var(--font-mono); margin-top: 10px; }
    .claims td { padding: 5px 8px; border-bottom: 1px solid var(--border); vertical-align: top; }
    .claims td:first-child { color: var(--purple); width: 110px; }
    .status { display: inline-block; font: 12px var(--font-mono); padding: 3px 10px; border-radius: 999px; }
    .status.valid { background: var(--green-dim); color: var(--green); }
    .status.expired { background: #3b1d26; color: var(--red); }
  `],
  template: `
    <h1 class="tk-h1">JWT Decoder</h1>
    <p class="tk-sub">
      Decodes the header and claims. It does not verify the signature, because that needs the issuer’s secret or public key.
      The token is decoded on this device and never sent anywhere.
    </p>

    <textarea class="tk-textarea" style="min-height:120px" spellcheck="false" placeholder="eyJhbGciOi…"
              [value]="token()" (input)="token.set($any($event.target).value)"></textarea>

    @if (result(); as r) {
      @if (r.error) {
        <div class="tk-error">{{ r.error }}</div>
      } @else { @if (r.data; as d) {
        <div class="tk-row">
          @if (expiry(); as ex) {
            <span class="status" [class.valid]="!ex.expired" [class.expired]="ex.expired">
              {{ ex.expired ? 'Expired' : 'Not expired' }} · exp {{ ex.when }}
            </span>
          } @else { <span class="tk-muted">No exp claim</span> }
          <span class="tk-muted">alg: {{ d.header['alg'] }}</span>
        </div>
        <div class="tk-grid2">
          <div class="tk-card"><strong>Header</strong><pre class="tk-pre">{{ pretty(d.header) }}</pre></div>
          <div class="tk-card"><strong>Payload</strong><pre class="tk-pre">{{ pretty(d.payload) }}</pre></div>
        </div>
        @if (timeRows(d).length) {
          <div class="tk-card" style="margin-top:16px">
            <strong>Time claims</strong>
            <table class="claims">
              @for (row of timeRows(d); track row.k) {
                <tr><td>{{ row.k }}</td><td>{{ row.v }} → {{ row.date }}</td></tr>
              }
            </table>
          </div>
        }
      } }
    }
  `,
})
export class JwtDecoderComponent {
  token = signal('');

  result = computed(() => {
    const t = this.token().trim();
    if (!t) return null;
    try { return { data: decodeJwt(t), error: '' }; }
    catch (e) { return { data: null, error: (e as Error).message }; }
  });

  expiry = computed(() => {
    const exp = this.result()?.data?.payload['exp'];
    if (typeof exp !== 'number') return null;
    return { expired: exp * 1000 < Date.now(), when: new Date(exp * 1000).toLocaleString() };
  });

  timeRows(d: Decoded) {
    return TIME_CLAIMS.filter(k => typeof d.payload[k] === 'number')
      .map(k => ({ k, v: d.payload[k] as number, date: new Date((d.payload[k] as number) * 1000).toLocaleString() }));
  }

  pretty(o: unknown) { return JSON.stringify(o, null, 2); }
}

export function decodeJwt(token: string): Decoded {
  const parts = token.replace(/^Bearer\s+/i, '').split('.');
  if (parts.length !== 3) throw new Error(`A JWT has 3 dot-separated parts; this has ${parts.length}.`);
  const part = (s: string, name: string) => {
    try { return JSON.parse(new TextDecoder().decode(base64ToBytes(s))); }
    catch { throw new Error(`The ${name} is not valid Base64URL-encoded JSON.`); }
  };
  return { header: part(parts[0], 'header'), payload: part(parts[1], 'payload'), signature: parts[2] };
}
