/** Diary page fonts (theme.font) and the CSS class that applies each. */
export const PAPER_FONTS = {
  inter: { label: 'Inter', className: 'font-sans' },
  caveat: { label: 'Caveat', className: 'font-caveat text-[1.35em]' },
  kalam: { label: 'Kalam', className: 'font-kalam' },
  'patrick-hand': { label: 'Patrick Hand', className: 'font-patrick-hand text-[1.15em]' },
  'homemade-apple': { label: 'Homemade Apple', className: 'font-homemade-apple text-[0.95em]' },
} as const;

export type PaperFont = keyof typeof PAPER_FONTS;

export const PAPER_COLORS = ['cream', 'white', 'kraft', 'rose'] as const;
export type PaperColor = (typeof PAPER_COLORS)[number];

export function paperFontClass(font: string | undefined): string {
  return font && Object.hasOwn(PAPER_FONTS, font)
    ? PAPER_FONTS[font as PaperFont].className
    : PAPER_FONTS.inter.className;
}
