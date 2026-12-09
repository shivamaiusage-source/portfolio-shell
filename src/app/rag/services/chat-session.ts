import { WritableSignal, signal } from '@angular/core';
import { ChatMessage, Source } from './rag.service';

/** Previous messages sent with each question so follow-ups work (the backend keeps the last 10). */
const HISTORY_TURNS = 10;
/** Render's free tier sleeps when idle; a cold start takes ~30–50 s. Retry connection failures this long. */
const WAKE_RETRY_DELAYS = [2000, 3000, 5000, 8000, 10000, 12000, 15000];

let nextId = 1;
export const newMessage = (m: Omit<ChatMessage, 'id' | 'timestamp'>): ChatMessage =>
  ({ id: nextId++, timestamp: new Date(), ...m });

interface StreamHandlers {
  onMeta(meta: { sources?: Source[] }): void;
  onModel(model: string, switched: boolean): void;
  onDelta(text: string): void;
}

class HttpFailure extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/**
 * POSTs a question and reads the Server-Sent Events answer.
 * Retries while the server is waking up (network error / 502–504) but only before any
 * answer text arrived. Also accepts a plain JSON answer, from a backend without streaming.
 */
async function streamAnswer(url: string, body: object, h: StreamHandlers, signal: AbortSignal, onWaking: (w: boolean) => void) {
  let res: Response | null = null;
  for (let attempt = 0; ; attempt++) {
    try {
      res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, stream: true }), signal });
      if (![502, 503, 504].includes(res.status)) break;
    } catch (err) {
      if (signal.aborted) throw err;
    }
    if (attempt >= WAKE_RETRY_DELAYS.length) throw new HttpFailure(0, "Couldn't reach the server. Please try again in a minute.");
    onWaking(true);
    await new Promise(r => setTimeout(r, WAKE_RETRY_DELAYS[attempt]));
  }
  onWaking(false);

  const type = res.headers.get('content-type') || '';
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new HttpFailure(res.status, data?.error || 'Something went wrong. Please try again.');
  }
  if (!type.includes('event-stream')) { // older backend: whole answer as JSON
    const data = await res.json();
    h.onMeta({ sources: data.sources });
    if (data.model) h.onModel(data.model, !!data.switched);
    h.onDelta(data.answer || '');
    return;
  }

  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const handle = (block: string) => {
    let event = 'message', data = '';
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data += line.slice(5).trim();
    }
    if (!data) return; // comments / heartbeats
    const payload = JSON.parse(data);
    if (event === 'meta') h.onMeta(payload);
    else if (event === 'model') h.onModel(payload.model, payload.switched);
    else if (event === 'delta') h.onDelta(payload.text);
    else if (event === 'done' && payload.model) h.onModel(payload.model, payload.switched);
    else if (event === 'error') throw new HttpFailure(500, payload.error);
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
    let sep;
    while ((sep = buffer.indexOf('\n\n')) >= 0) {
      handle(buffer.slice(0, sep));
      buffer = buffer.slice(sep + 2);
    }
  }
  if (buffer.trim()) handle(buffer);
}

/** State and actions of one chat (used by the portfolio and PDF chat pages). */
export class ChatSession {
  readonly isTyping = signal(false);
  readonly waking = signal(false);
  readonly currentModel = signal('Gemini 3.1 Flash Lite');
  readonly modelSwitched = signal(false);
  private abort: AbortController | null = null;

  constructor(
    readonly messages: WritableSignal<ChatMessage[]>,
    private url: string,
    private extraBody: () => object = () => ({}),
  ) {}

  private patch(id: number, change: Partial<ChatMessage> | ((m: ChatMessage) => Partial<ChatMessage>)) {
    this.messages.update(list => list.map(m => m.id === id ? { ...m, ...(typeof change === 'function' ? change(m) : change) } : m));
  }

  /** Conversation memory: earlier questions and complete answers (no greetings, errors or partial answers). */
  private history(): { role: 'user' | 'assistant'; content: string }[] {
    return this.messages()
      .filter(m => !m.info && !m.error && !m.streaming && !m.stopped && m.content)
      .slice(-HISTORY_TURNS)
      .map(m => ({ role: m.role, content: m.content }));
  }

  send(question: string) {
    const q = question.trim();
    if (!q || this.isTyping()) return;
    const history = this.history();
    this.messages.update(list => [...list, newMessage({ role: 'user', content: q })]);
    this.run(q, history);
  }

  /** Ask the last question again, replacing its answer. */
  regenerate() {
    if (this.isTyping()) return;
    const list = this.messages();
    const lastAnswer = list.length - 1;
    if (lastAnswer < 1 || list[lastAnswer].role !== 'assistant' || list[lastAnswer - 1].role !== 'user') return;
    const question = list[lastAnswer - 1].content;
    this.messages.set(list.slice(0, lastAnswer));
    const history = this.history().slice(0, -1); // without the question itself
    this.run(question, history);
  }

  stop() { this.abort?.abort(); }

  private async run(question: string, history: object[]) {
    const answer = newMessage({ role: 'assistant', content: '', streaming: true });
    this.messages.update(list => [...list, answer]);
    this.isTyping.set(true);
    this.abort = new AbortController();
    try {
      await streamAnswer(this.url, { question, history, ...this.extraBody() }, {
        onMeta: meta => this.patch(answer.id, { sources: meta.sources?.length ? meta.sources : undefined }),
        onModel: (model, switched) => this.setModel(model, switched),
        onDelta: text => this.patch(answer.id, m => ({ content: m.content + text })),
      }, this.abort.signal, w => this.waking.set(w));
      this.patch(answer.id, { streaming: false });
    } catch (err: any) {
      if (this.abort.signal.aborted) {
        this.patch(answer.id, m => ({ streaming: false, stopped: true, content: m.content || '_Stopped._' }));
      } else {
        const message = err instanceof HttpFailure ? err.message : 'Something went wrong. Please try again.';
        // Keep any text that already arrived; say clearly that it was cut short.
        this.patch(answer.id, m => ({ streaming: false, error: true,
          content: m.content ? `${m.content}\n\n_⚠️ The answer was interrupted: ${message}_` : message }));
      }
    } finally {
      this.waking.set(false);
      this.isTyping.set(false);
      this.abort = null;
    }
  }

  private setModel(model: string, switched: boolean) {
    const prev = this.currentModel();
    this.currentModel.set(model);
    if (switched && model !== prev) {
      this.modelSwitched.set(true);
      setTimeout(() => this.modelSwitched.set(false), 3000);
    }
  }
}

/** Copies text, with a fallback for browsers/contexts without the async clipboard API. */
export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; }
  catch {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}
