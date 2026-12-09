import { Component, inject, signal, ViewChild, ElementRef, effect } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RagService, ChatMessage } from '../../services/rag.service';
import { ChatSession, copyText, newMessage } from '../../services/chat-session';
import { MarkdownPipe } from '../../shared/pipes/markdown.pipe';
import { ModelStatusComponent } from '../../components/model-status/model-status.component';

@Component({
  selector: 'app-pdf-chat',
  standalone: true,
  imports: [CommonModule, FormsModule, MarkdownPipe, ModelStatusComponent],
  templateUrl: './pdf-chat.component.html',
  styleUrl: './pdf-chat.component.scss'
})
export class PdfChatComponent {
  @ViewChild('scroller') scroller?: ElementRef<HTMLElement>;
  @ViewChild('input') input?: ElementRef<HTMLTextAreaElement>;
  @ViewChild('fileInput') fileInput!: ElementRef;

  rag = inject(RagService);

  question = '';
  isUploading = signal(false);
  uploadProgress = signal('');
  uploadError = signal('');
  currentDoc = signal<any>(null);
  isDragging = signal(false);
  messages = signal<ChatMessage[]>([]);
  copiedId = signal<number | null>(null);

  // Questions are asked about the current document only.
  chat = new ChatSession(this.messages, `${this.rag.apiUrl}/chat`, () => ({
    sessionId: this.rag.getSessionId(),
    documentId: this.currentDoc()?.documentId,
  }));

  constructor() {
    effect(() => { this.messages(); queueMicrotask(() => this.autoScroll()); });
  }

  private autoScroll() {
    const el = this.scroller?.nativeElement;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 160) el.scrollTop = el.scrollHeight;
  }

  onDragOver(e: DragEvent) { e.preventDefault(); this.isDragging.set(true); }
  onDragLeave() { this.isDragging.set(false); }

  onDrop(e: DragEvent) {
    e.preventDefault();
    this.isDragging.set(false);
    const file = e.dataTransfer?.files[0];
    if (file) this.handleFile(file);
  }

  onFileSelect(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = ''; // allow choosing the same file again
    if (file) this.handleFile(file);
  }

  handleFile(file: File) {
    this.uploadError.set('');
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) { this.uploadError.set('Please upload a PDF file only.'); return; }
    if (file.size > 10 * 1024 * 1024) { this.uploadError.set('File too large. Maximum size is 10 MB.'); return; }
    this.uploadPdf(file);
  }

  uploadPdf(file: File) {
    this.isUploading.set(true);
    this.uploadProgress.set(`Reading ${file.name}…`);
    this.messages.set([]);

    this.rag.uploadPdf(file).subscribe({
      next: (res) => {
        this.isUploading.set(false);
        this.currentDoc.set(res);
        this.uploadProgress.set('');
        this.messages.set([newMessage({
          role: 'assistant', info: true,
          content: `✅ **${res.filename}** uploaded successfully!\n\n📄 **${res.pageCount} pages** · **${res.chunksProcessed} sections** indexed\n\nAsk me anything about this document — follow-up questions work too.`,
        })]);
      },
      error: (err) => {
        this.isUploading.set(false);
        this.uploadProgress.set('');
        this.uploadError.set(err.status === 0
          ? "Couldn't reach the server. It may be waking up (free hosting) — try again in a minute."
          : err.error?.error || 'Upload failed. Please try again.');
      }
    });
  }

  send() {
    if (!this.currentDoc()) return;
    this.chat.send(this.question);
    if (this.chat.isTyping()) this.clearInput();
    setTimeout(() => { const el = this.scroller?.nativeElement; if (el) el.scrollTop = el.scrollHeight; });
  }

  /** Clears the box. Also resets the element itself: with event coalescing, a fast paste + Enter
   *  can happen before Angular saw the typed text, and then ngModel sees no change to '' at all. */
  private clearInput() {
    this.question = '';
    if (this.input) this.input.nativeElement.value = '';
  }

  async copy(msg: ChatMessage) {
    if (await copyText(msg.content)) {
      this.copiedId.set(msg.id);
      setTimeout(() => this.copiedId.set(null), 1500);
    }
  }

  isLastAnswer(msg: ChatMessage): boolean {
    const list = this.messages();
    return list[list.length - 1] === msg && msg.role === 'assistant' && !msg.info;
  }

  onKeydown(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); this.send(); }
  }

  resetDoc() {
    this.chat.stop();
    this.currentDoc.set(null);
    this.messages.set([]);
    this.uploadProgress.set('');
    this.uploadError.set('');
  }
}
