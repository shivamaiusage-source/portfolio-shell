import { Component, computed, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CATEGORY_LABELS, TOOLS, ToolCategory } from '../tool-registry';

@Component({
  selector: 'app-tools-hub',
  standalone: true,
  imports: [RouterLink],
  styles: [`
    .hub-filters { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 24px; }
    .chip { font: 12px var(--font-mono); padding: 6px 12px; border-radius: 999px; cursor: pointer;
            background: var(--bg2); color: var(--text-muted); border: 1px solid var(--border); }
    .chip.on { color: var(--bg); background: var(--green); border-color: var(--green); }
    .search { flex: 1; min-width: 200px; }
    .cat { font: 12px var(--font-mono); color: var(--text-muted); margin: 28px 0 10px; text-transform: uppercase; letter-spacing: .08em; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 14px; }
    .tool { display: block; text-decoration: none; color: inherit; transition: var(--transition); position: relative; }
    a.tool:hover { border-color: var(--green); transform: translateY(-2px); }
    .tool.planned { opacity: .55; }
    .tool h3 { font-size: 15px; margin-bottom: 6px; }
    .tool p { font-size: 12.5px; color: var(--text-muted); margin-bottom: 10px; }
    .libs { font: 11px var(--font-mono); color: var(--blue); }
    .badge { position: absolute; top: 14px; right: 14px; font: 10px var(--font-mono); color: var(--yellow); }
  `],
  template: `
    <h1 class="tk-h1">Browser-only file toolkit</h1>
    <p class="tk-sub">
      PDF, image and developer tools that run entirely on your device. The tools never send your files or pasted text anywhere.
      Check it yourself with the request counter at the top right, or turn Wi-Fi off once a tool has loaded.
      (This site also runs my own session recorder, which logs clicks and up to 30 characters of the clicked element’s text.)
    </p>

    <div class="hub-filters">
      <input class="tk-input search" placeholder="Search tools…" [value]="q()" (input)="q.set($any($event.target).value)" />
      <button class="chip" [class.on]="cat() === null" (click)="cat.set(null)">All</button>
      @for (c of categories; track c) {
        <button class="chip" [class.on]="cat() === c" (click)="cat.set(c)">{{ labels[c] }}</button>
      }
    </div>

    @for (group of groups(); track group.cat) {
      <div class="cat">{{ labels[group.cat] }} · {{ group.tools.length }}</div>
      <div class="grid">
        @for (t of group.tools; track t.id) {
          @if (t.status === 'live') {
            <a class="tk-card tool" [routerLink]="['/tools', t.id]">
              <h3>{{ t.name }}</h3><p>{{ t.description }}</p>
              <div class="libs">{{ t.libs.join(' · ') }}</div>
            </a>
          } @else {
            <div class="tk-card tool planned" aria-disabled="true">
              <span class="badge">planned</span>
              <h3>{{ t.name }}</h3><p>{{ t.description }}</p>
              <div class="libs">{{ t.libs.join(' · ') }}</div>
            </div>
          }
        }
      </div>
    } @empty {
      <p class="tk-muted">No tools match “{{ q() }}”.</p>
    }
  `,
})
export class ToolsHubComponent {
  labels = CATEGORY_LABELS;
  categories = Object.keys(CATEGORY_LABELS) as ToolCategory[];
  q = signal('');
  cat = signal<ToolCategory | null>(null);

  groups = computed(() => {
    const q = this.q().trim().toLowerCase();
    const matches = TOOLS.filter(t =>
      (this.cat() === null || t.category === this.cat()) &&
      (!q || `${t.name} ${t.description} ${t.libs.join(' ')}`.toLowerCase().includes(q)));
    return this.categories
      .map(cat => ({
        cat,
        // live tools first within each category
        tools: matches.filter(t => t.category === cat).sort((a, b) => +(a.status !== 'live') - +(b.status !== 'live')),
      }))
      .filter(g => g.tools.length);
  });
}
