/// <reference lib="webworker" />
/* Runs the user's regex off the main thread. A catastrophic pattern such as
   (a+)+$ can then only hang this worker, which the page terminates after a
   time limit, instead of freezing the whole tab. */

export interface RegexRequest { id: number; pattern: string; flags: string; text: string; replacement: string | null; }
export interface RegexMatch { index: number; end: number; text: string; groups: (string | undefined)[]; named: Record<string, string | undefined> | null; }
export interface RegexResponse { id: number; matches: RegexMatch[]; truncated: boolean; replaced: string | null; error: string; }

const MAX_MATCHES = 1000;

addEventListener('message', ({ data }: MessageEvent<RegexRequest>) => {
  const res: RegexResponse = { id: data.id, matches: [], truncated: false, replaced: null, error: '' };
  try {
    // Always iterate with 'g' so we can list every match; 'y' is kept if the user chose it.
    const re = new RegExp(data.pattern, data.flags.includes('g') ? data.flags : data.flags + 'g');
    for (const m of data.text.matchAll(re)) {
      if (res.matches.length >= MAX_MATCHES) { res.truncated = true; break; }
      res.matches.push({
        index: m.index!, end: m.index! + m[0].length, text: m[0],
        groups: m.slice(1), named: m.groups ? { ...m.groups } : null,
      });
      if (!data.flags.includes('g')) break; // without 'g', JS only matches once
    }
    if (data.replacement !== null) res.replaced = data.text.replace(new RegExp(data.pattern, data.flags), data.replacement);
  } catch (e) {
    res.error = (e as Error).message;
  }
  postMessage(res);
});
