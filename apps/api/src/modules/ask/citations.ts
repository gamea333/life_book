/**
 * Keeps only citations that point at a real source (scenario I6). Markers such as [3] or [1, 4]
 * for sources that do not exist are removed from the text; the valid numbers are returned in the
 * order they first appear.
 */
export function validateCitations(
  answer: string,
  sourceCount: number,
): { text: string; cited: number[] } {
  const cited: number[] = [];
  const text = answer
    // Some models write 【1】 for [1].
    .replace(/【(\d+(?:\s*,\s*\d+)*)】/g, '[$1]')
    .replace(/\[(\d+(?:\s*,\s*\d+)*)\]/g, (_, group: string) => {
      const valid = group
        .split(',')
        .map((n) => Number(n.trim()))
        .filter((n) => Number.isInteger(n) && n >= 1 && n <= sourceCount);
      for (const n of valid) if (!cited.includes(n)) cited.push(n);
      return valid.length > 0 ? `[${valid.join(', ')}]` : '';
    })
    .replace(/[ \t]+([.,;:!?])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
  return { text, cited };
}
