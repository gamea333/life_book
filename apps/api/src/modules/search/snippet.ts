export const SNIPPET_CHARS = 200;

/** Words of a search, without web-search operators or quotes, for locating a match. */
export function searchTerms(query: string): string[] {
  return query
    .toLowerCase()
    .replace(/["()]/g, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^-/, ''))
    .filter((w) => w.length >= 2 && w !== 'or');
}

/**
 * About `size` characters of `text` around the first word searched for, cut at word boundaries
 * and marked with an ellipsis where text was left out. Without a match (a semantic hit), the start.
 */
export function makeSnippet(text: string, query: string, size = SNIPPET_CHARS): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= size) return flat;
  const lower = flat.toLowerCase();
  const positions = searchTerms(query)
    .map((term) => lower.indexOf(term))
    .filter((i) => i >= 0);
  const match = positions.length > 0 ? Math.min(...positions) : 0;

  let start = Math.max(0, Math.min(match - Math.floor(size / 4), flat.length - size));
  if (start > 0) {
    const space = flat.indexOf(' ', start);
    start = space >= 0 && space < match ? space + 1 : start;
  }
  let end = Math.min(flat.length, start + size);
  if (end < flat.length) {
    const space = flat.lastIndexOf(' ', end);
    if (space > start) end = space;
  }
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`;
}
