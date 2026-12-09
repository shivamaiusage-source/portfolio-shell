import { Component, OnInit, inject, signal, ViewChild, ElementRef, effect } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RagService, ChatMessage } from '../../services/rag.service';
import { ChatSession, copyText, newMessage } from '../../services/chat-session';
import { MarkdownPipe } from '../../shared/pipes/markdown.pipe';
import { ModelStatusComponent } from '../../components/model-status/model-status.component';

@Component({
  selector: 'app-portfolio-chat',
  standalone: true,
  imports: [CommonModule, FormsModule, MarkdownPipe, ModelStatusComponent],
  templateUrl: './portfolio-chat.component.html',
  styleUrl: './portfolio-chat.component.scss'
})
export class PortfolioChatComponent implements OnInit {
  @ViewChild('scroller') scroller?: ElementRef<HTMLElement>;
  @ViewChild('input') input?: ElementRef<HTMLTextAreaElement>;

  rag = inject(RagService);
  chat = new ChatSession(this.rag.portfolioMessages, `${this.rag.apiUrl}/portfolio`);
  question = '';
  copiedId = signal<number | null>(null);

  suggestions = [
    "Tell me about FreeFlix",
    "What is Shivam's tech stack?",
    "How does the HLS streaming pipeline work?",
    "Why Cloudflare R2 over AWS S3?",
    "What did Shivam build at Songdew?",
    "Tell me about the RAG system",
    "What is the Toolkit?",
    "Why Angular over React?"
  ];

  constructor() {
    // Follow the answer while it streams, unless the visitor scrolled up to read.
    effect(() => { this.chat.messages(); queueMicrotask(() => this.autoScroll()); });
  }

  ngOnInit() {
    if (this.rag.portfolioMessages().length === 0) {
      this.rag.addPortfolioMessage(newMessage({
        role: 'assistant', info: true,
        content: `Hi! I'm Shivam's AI portfolio assistant 👋\n\nI can answer questions about his projects, tech stack, and experience. Try asking me anything!`,
      }));
    }
  }

  private autoScroll() {
    const el = this.scroller?.nativeElement;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 160) el.scrollTop = el.scrollHeight;
  }

  send() {
    this.chat.send(this.question);
    if (this.chat.isTyping()) this.clearInput();
    setTimeout(() => { const el = this.scroller?.nativeElement; if (el) el.scrollTop = el.scrollHeight; });
  }

  useSuggestion(s: string) { this.question = s; this.send(); }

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
    const list = this.chat.messages();
    return list[list.length - 1] === msg && msg.role === 'assistant' && !msg.info;
  }

  onKeydown(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); this.send(); }
  }
}
