/**
 * Parse a page-range string such as "1-3, 5, 8-" into groups of 0-based
 * page indices. Pages are 1-based in the input. "8-" means "8 to the end".
 * Throws with a readable message on bad input.
 */
export function parsePageRanges(input: string, pageCount: number): number[][] {
  const parts = input.split(',').map(p => p.trim()).filter(Boolean);
  if (!parts.length) throw new Error('Enter at least one page or range, e.g. 1-3, 5');

  return parts.map(part => {
    const m = /^(\d+)?\s*(-)?\s*(\d+)?$/.exec(part);
    if (!m || (!m[1] && !m[3])) throw new Error(`“${part}” is not a page or range.`);
    const start = m[1] ? Number(m[1]) : 1;
    const end = m[2] ? (m[3] ? Number(m[3]) : pageCount) : start;
    if (start < 1 || end < 1) throw new Error(`Pages start at 1 (“${part}”).`);
    if (start > pageCount || end > pageCount) throw new Error(`“${part}” is past the last page (${pageCount}).`);
    if (start > end) throw new Error(`“${part}” runs backwards.`);
    return Array.from({ length: end - start + 1 }, (_, i) => start - 1 + i);
  });
}

/** Label for a group of 0-based indices, e.g. [0,1,2] → "1-3". */
export function rangeLabel(group: number[]): string {
  return group.length === 1 ? `${group[0] + 1}` : `${group[0] + 1}-${group[group.length - 1] + 1}`;
}
