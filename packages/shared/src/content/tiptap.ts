import { z } from 'zod';

/**
 * Text entry content: a Tiptap (ProseMirror) JSON document, restricted to the nodes and marks
 * the editor uses (docs/SPEC.md ENT-2). Validated on write, stored encrypted.
 */

export const ENTRY_CONTENT_MAX_BYTES = 200 * 1024;
export const ENTRY_CONTENT_MAX_DEPTH = 32;

export const TIPTAP_NODE_TYPES = [
  'paragraph',
  'text',
  'heading',
  'bulletList',
  'orderedList',
  'listItem',
  'taskList',
  'taskItem',
  'blockquote',
  'codeBlock',
  'horizontalRule',
  'hardBreak',
] as const;

export const TIPTAP_MARK_TYPES = [
  'bold',
  'italic',
  'underline',
  'strike',
  'code',
  'highlight',
  'link',
] as const;

type AttrValue = string | number | boolean | null;

export interface TiptapMark {
  type: (typeof TIPTAP_MARK_TYPES)[number];
  attrs?: Record<string, AttrValue> | undefined;
}

export interface TiptapNode {
  type: (typeof TIPTAP_NODE_TYPES)[number];
  attrs?: Record<string, AttrValue> | undefined;
  content?: TiptapNode[] | undefined;
  marks?: TiptapMark[] | undefined;
  text?: string | undefined;
}

export interface TiptapDoc {
  type: 'doc';
  content: TiptapNode[];
}

const attrsSchema = z.record(
  z.string().max(64),
  z.union([z.string().max(2048), z.number(), z.boolean(), z.null()]),
);

const SAFE_LINK = /^(https?:|mailto:)/i;

const markSchema = z
  .object({ type: z.enum(TIPTAP_MARK_TYPES), attrs: attrsSchema.optional() })
  .refine(
    (mark) =>
      mark.type !== 'link' ||
      (typeof mark.attrs?.href === 'string' && SAFE_LINK.test(mark.attrs.href)),
    'Links must use http, https or mailto',
  );

export const tiptapNodeSchema: z.ZodType<TiptapNode> = z.lazy(() =>
  z
    .object({
      type: z.enum(TIPTAP_NODE_TYPES),
      attrs: attrsSchema.optional(),
      content: z.array(tiptapNodeSchema).optional(),
      marks: z.array(markSchema).max(16).optional(),
      text: z.string().optional(),
    })
    .refine(
      (node) =>
        node.type === 'text'
          ? Boolean(node.text) && node.content === undefined
          : node.text === undefined && node.marks === undefined,
      'Text nodes need non-empty text and no children; other nodes have no text or marks',
    ),
);

export const tiptapDocSchema: z.ZodType<TiptapDoc> = z
  .object({ type: z.literal('doc'), content: z.array(tiptapNodeSchema) })
  .meta({ description: 'Tiptap JSON document', id: 'TiptapDoc' });

// Runs in Node, browsers and React Native, so no Buffer.
const utf8 = new TextEncoder();

export type ContentLimitViolation = 'too_deep' | 'too_large';

/**
 * Cheap structural guard that must run before schema validation: rejects documents nested too
 * deeply (which would exhaust the stack in recursive validators) or larger than the size limit.
 * Iterative, so hostile input cannot overflow the stack here either.
 */
export function checkContentLimits(content: unknown): ContentLimitViolation | null {
  const stack: { value: unknown; depth: number }[] = [{ value: content, depth: 0 }];
  while (stack.length > 0) {
    const { value, depth } = stack.pop() as { value: unknown; depth: number };
    if (depth > ENTRY_CONTENT_MAX_DEPTH * 2 + 2) return 'too_deep';
    if (value !== null && typeof value === 'object') {
      for (const child of Object.values(value)) stack.push({ value: child, depth: depth + 1 });
    }
  }
  return utf8.encode(JSON.stringify(content)).byteLength > ENTRY_CONTENT_MAX_BYTES
    ? 'too_large'
    : null;
}

const TEXTBLOCKS = new Set<TiptapNode['type']>(['paragraph', 'heading', 'codeBlock']);

function nodeText(node: TiptapNode): string {
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'hardBreak') return '\n';
  const children = node.content ?? [];
  const separator = TEXTBLOCKS.has(node.type) ? '' : '\n';
  return children.map(nodeText).join(separator);
}

/** Plain text of a document: one line per block. Used for word counts, search and AI input. */
export function tiptapToPlainText(doc: TiptapDoc): string {
  return doc.content
    .map(nodeText)
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** A document with one paragraph per line of `text`; the reverse of `tiptapToPlainText`. */
export function plainTextToTiptap(text: string): TiptapDoc {
  return {
    type: 'doc',
    content: text
      .split(/\r?\n/)
      .map((line) =>
        line
          ? { type: 'paragraph', content: [{ type: 'text', text: line }] }
          : { type: 'paragraph' },
      ),
  };
}

const wordSegmenter = new Intl.Segmenter('und', { granularity: 'word' });

/** Word count that also works for scripts without spaces between words. */
export function countWords(text: string): number {
  let count = 0;
  for (const segment of wordSegmenter.segment(text)) if (segment.isWordLike) count++;
  return count;
}
