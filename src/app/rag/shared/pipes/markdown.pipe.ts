import { Pipe, PipeTransform } from '@angular/core';
import { Marked, Tokens } from 'marked';

const SAFE_LINK = /^(https?:|mailto:|\/|#)/i;
const escapeAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

// Links in AI answers: web links open in a new tab; anything else (javascript:, data:, …)
// is rendered as plain text instead of a link that leads nowhere.
const markdown = new Marked({
  async: false,
  renderer: {
    link(this: any, token: Tokens.Link) {
      const text = this.parser.parseInline(token.tokens);
      if (!SAFE_LINK.test(token.href.trim())) return text;
      const title = token.title ? ` title="${escapeAttr(token.title)}"` : '';
      return `<a href="${escapeAttr(token.href)}"${title} target="_blank" rel="noopener noreferrer">${text}</a>`;
    },
  },
});

@Pipe({
  name: 'markdown',
  standalone: true
})
export class MarkdownPipe implements PipeTransform {
  /** Returns plain HTML for [innerHTML], which Angular sanitizes: AI answers (and the PDF
   *  text they quote) are untrusted, so scripts, event handlers and javascript: URLs are
   *  stripped. Never bypass the sanitizer here. */
  transform(value: string): string {
    if (!value) return '';
    return markdown.parse(value) as string;
  }
}
