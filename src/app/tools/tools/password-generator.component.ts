import { Component, computed, signal } from '@angular/core';

const SETS = {
  lower: 'abcdefghijklmnopqrstuvwxyz',
  upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  digits: '0123456789',
  symbols: '!@#$%^&*()-_=+[]{};:,.?/~',
} as const;
type SetName = keyof typeof SETS;
const AMBIGUOUS = /[Il1O0o|`'"]/g;

@Component({
  selector: 'app-password-generator',
  standalone: true,
  styles: [`
    .pw { display: flex; align-items: center; gap: 10px; font: 16px var(--font-mono); padding: 10px 12px;
          background: var(--bg3); border: 1px solid var(--border); border-radius: var(--radius); margin-bottom: 8px; }
    .pw span { flex: 1; word-break: break-all; }
    .meter { height: 6px; border-radius: 3px; background: var(--border); overflow: hidden; margin: 8px 0 4px; }
    .meter div { height: 100%; transition: width .2s; }
  `],
  template: `
    <h1 class="tk-h1">Password Generator</h1>
    <p class="tk-sub">Uses the browser’s cryptographic random source (crypto.getRandomValues) with rejection sampling, so every character is equally likely.</p>

    <div class="tk-card">
      <div class="tk-row">
        <label class="tk-label">Length {{ length() }}
          <input type="range" min="8" max="64" [value]="length()" (input)="length.set(+$any($event.target).value); generate()" />
        </label>
      </div>
      <div class="tk-row">
        @for (s of setNames; track s) {
          <label class="tk-label"><input type="checkbox" [checked]="sets()[s]" (change)="toggle(s)" /> {{ s }}</label>
        }
        <label class="tk-label"><input type="checkbox" [checked]="noAmbiguous()" (change)="noAmbiguous.set(!noAmbiguous()); generate()" /> avoid look-alikes (I l 1 O 0)</label>
      </div>
      <div class="meter"><div [style.width.%]="strength().pct" [style.background]="strength().color"></div></div>
      <div class="tk-muted">{{ entropy() }} bits of entropy · {{ strength().label }} · pool of {{ pool().length }} characters</div>
      <div class="tk-row"><button class="tk-btn primary" [disabled]="!pool().length" (click)="generate()">Generate</button></div>
    </div>

    <div style="margin-top:16px">
      @for (p of passwords(); track $index) {
        <div class="pw"><span>{{ p }}</span>
          <button class="tk-btn sm" (click)="copy(p, $index)">{{ copiedIdx() === $index ? 'Copied' : 'Copy' }}</button></div>
      }
    </div>
  `,
})
export class PasswordGeneratorComponent {
  setNames = Object.keys(SETS) as SetName[];
  length = signal(20);
  sets = signal<Record<SetName, boolean>>({ lower: true, upper: true, digits: true, symbols: true });
  noAmbiguous = signal(false);
  passwords = signal<string[]>([]);
  copiedIdx = signal(-1);

  /** Each enabled set, with look-alikes removed if requested. */
  activeSets = computed(() => this.setNames
    .filter(s => this.sets()[s])
    .map(s => this.noAmbiguous() ? SETS[s].replace(AMBIGUOUS, '') : SETS[s]));
  pool = computed(() => this.activeSets().join(''));
  entropy = computed(() => this.pool().length ? Math.floor(this.length() * Math.log2(this.pool().length)) : 0);
  strength = computed(() => {
    const e = this.entropy();
    if (e < 50) return { label: 'weak', color: 'var(--red)', pct: Math.max(10, e) };
    if (e < 80) return { label: 'fair', color: 'var(--yellow)', pct: e };
    if (e < 110) return { label: 'strong', color: 'var(--green)', pct: Math.min(100, e) };
    return { label: 'very strong', color: 'var(--green)', pct: 100 };
  });

  constructor() { this.generate(); }

  toggle(s: SetName) { this.sets.update(v => ({ ...v, [s]: !v[s] })); this.generate(); }

  generate() {
    if (!this.pool().length) { this.passwords.set([]); return; }
    this.passwords.set(Array.from({ length: 5 }, () => makePassword(this.length(), this.activeSets())));
  }

  async copy(p: string, i: number) {
    await navigator.clipboard.writeText(p);
    this.copiedIdx.set(i); setTimeout(() => this.copiedIdx.set(-1), 1200);
  }
}

/** Unbiased random integer in [0, max) from the CSPRNG (rejection sampling avoids modulo bias). */
export function randomInt(max: number): number {
  const limit = Math.floor(0x1_0000_0000 / max) * max;
  const buf = new Uint32Array(1);
  do crypto.getRandomValues(buf); while (buf[0] >= limit);
  return buf[0] % max;
}

/** Random password with at least one character from every chosen set, then shuffled. */
export function makePassword(length: number, sets: string[]): string {
  const pool = sets.join('');
  const chars = sets.slice(0, length).map(s => s[randomInt(s.length)]);
  while (chars.length < length) chars.push(pool[randomInt(pool.length)]);
  for (let i = chars.length - 1; i > 0; i--) { // Fisher–Yates with the CSPRNG
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}
