import { describe, expect, it } from 'vitest';
import { paperFontClass } from './paper-fonts';

describe('paperFontClass', () => {
  it('maps theme fonts and falls back to the UI font for unknown keys', () => {
    expect(paperFontClass('caveat')).toContain('font-caveat');
    expect(paperFontClass(undefined)).toBe('font-sans');
    expect(paperFontClass('comic-sans')).toBe('font-sans');
    expect(paperFontClass('toString')).toBe('font-sans');
  });
});
