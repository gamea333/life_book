import { describe, expect, it } from 'vitest';
import {
  checkContentLimits,
  countWords,
  ENTRY_CONTENT_MAX_BYTES,
  plainTextToTiptap,
  tiptapDocSchema,
  tiptapToPlainText,
  type TiptapDoc,
} from './tiptap';

const doc: TiptapDoc = {
  type: 'doc',
  content: [
    { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Morning' }] },
    {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'Ran ' },
        { type: 'text', text: '5 km', marks: [{ type: 'bold' }] },
        { type: 'hardBreak' },
        { type: 'text', text: 'felt great.' },
      ],
    },
    {
      type: 'taskList',
      content: [
        {
          type: 'taskItem',
          attrs: { checked: true },
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'stretch' }] }],
        },
      ],
    },
  ],
};

describe('tiptap documents', () => {
  it('turns typed lines into a valid document and back', () => {
    const typed = 'Sunset at the ghat\n\nWith Asha.';
    const made = plainTextToTiptap(typed);
    expect(tiptapDocSchema.safeParse(made).success).toBe(true);
    expect(made.content).toHaveLength(3);
    expect(tiptapToPlainText(made)).toBe(typed);
  });

  it('accepts editor documents and extracts plain text per block', () => {
    expect(tiptapDocSchema.safeParse(doc).success).toBe(true);
    expect(tiptapToPlainText(doc)).toBe('Morning\nRan 5 km\nfelt great.\nstretch');
  });

  it('rejects unknown nodes, empty text nodes and unsafe links', () => {
    const bad = [
      { type: 'doc', content: [{ type: 'iframe' }] },
      { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '' }] }] },
      { type: 'doc', content: [{ type: 'paragraph', text: 'stray' }] },
      {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: 'click',
                marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }],
              },
            ],
          },
        ],
      },
    ];
    for (const value of bad) expect(tiptapDocSchema.safeParse(value).success).toBe(false);
  });

  it('flags documents that are too deep or too large before schema validation', () => {
    let deep: unknown = { type: 'text', text: 'x' };
    for (let i = 0; i < 10_000; i++) deep = { type: 'blockquote', content: [deep] };
    expect(checkContentLimits({ type: 'doc', content: [deep] })).toBe('too_deep');

    const big = 'a'.repeat(ENTRY_CONTENT_MAX_BYTES);
    const large = {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: big }] }],
    };
    expect(checkContentLimits(large)).toBe('too_large');
    expect(checkContentLimits(doc)).toBeNull();
  });

  it('counts words across scripts', () => {
    expect(countWords('Ran 5 km, felt great.')).toBe(5);
    expect(countWords('आज मैं दौड़ा')).toBe(3);
    expect(countWords('')).toBe(0);
  });
});
