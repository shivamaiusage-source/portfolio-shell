import { Component, input, output, signal } from '@angular/core';

/** Click-or-drop file picker. Emits the chosen files; never reads them itself. */
@Component({
  selector: 'tk-dropzone',
  standalone: true,
  template: `
    <label class="tk-drop" [class.over]="over()"
           (dragover)="$event.preventDefault(); over.set(true)"
           (dragleave)="over.set(false)"
           (drop)="onDrop($event)">
      <input type="file" [accept]="accept()" [multiple]="multiple()" (change)="onPick($event)" />
      <strong>{{ label() }}</strong><br />
      <span class="tk-muted">or drag and drop here · processed on this device</span>
    </label>
  `,
})
export class DropzoneComponent {
  accept = input('');
  multiple = input(false);
  label = input('Choose files');
  files = output<File[]>();
  over = signal(false);

  onPick(e: Event) {
    const el = e.target as HTMLInputElement;
    if (el.files?.length) this.files.emit(Array.from(el.files));
    el.value = ''; // allow picking the same file again
  }

  onDrop(e: DragEvent) {
    e.preventDefault();
    this.over.set(false);
    const list = Array.from(e.dataTransfer?.files ?? []);
    const accepted = this.accept()
      ? list.filter(f => this.accept().split(',').some(a => matches(f, a.trim())))
      : list;
    if (accepted.length) this.files.emit(this.multiple() ? accepted : accepted.slice(0, 1));
  }
}

function matches(f: File, rule: string): boolean {
  if (rule.startsWith('.')) return f.name.toLowerCase().endsWith(rule.toLowerCase());
  if (rule.endsWith('/*')) return f.type.startsWith(rule.slice(0, -1));
  return f.type === rule;
}
