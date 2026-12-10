/** Same rule the API enforces on stored links (packages/shared tiptap schema). */
export const SAFE_LINK = /^(https?:|mailto:)/i;

/**
 * Normalises what the user typed as a link: bare domains get https://, other schemes
 * (javascript:, data:, …) are refused with null, and empty means "remove the link".
 */
export function normaliseLink(input: string): string | null {
  const value = input.trim();
  if (!value) return '';
  if (SAFE_LINK.test(value)) return value;
  if (/^[a-z][a-z\d+.-]*:/i.test(value)) return null;
  return `https://${value}`;
}
