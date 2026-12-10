import type { DiaryTheme } from '@lifebook/shared';
import type { ComponentProps, CSSProperties } from 'react';
import { cn } from '@/lib/class-names';
import { paperFontClass } from './paper-fonts';

/** Height of one ruled line; text line-height matches it so writing sits on the lines. */
const LINE = '2rem';

const RULINGS: Record<NonNullable<DiaryTheme['lines']>, CSSProperties> = {
  lined: {
    backgroundImage: `linear-gradient(to right, transparent 3.25rem, var(--paper-margin) 3.25rem, var(--paper-margin) calc(3.25rem + 1px), transparent calc(3.25rem + 1px)), repeating-linear-gradient(to bottom, transparent 0, transparent calc(${LINE} - 1px), var(--paper-line) calc(${LINE} - 1px), var(--paper-line) ${LINE})`,
    backgroundPosition: '0 0, 0 1.5rem',
  },
  dotted: {
    backgroundImage: 'radial-gradient(circle, var(--paper-line) 1.2px, transparent 1.3px)',
    backgroundSize: `1.25rem 1.25rem`,
    backgroundPosition: '0.6rem 0.6rem',
  },
  blank: {},
};

interface PaperProps extends ComponentProps<'div'> {
  theme?: DiaryTheme | undefined;
}

/** A diary page surface: paper colour, ruling and handwriting font from the diary theme. */
export function Paper({ theme = {}, className, style, children, ...props }: PaperProps) {
  const lines = theme.lines ?? 'lined';
  return (
    <div
      data-paper={theme.paper ?? 'cream'}
      className={cn(
        'bg-paper text-paper-ink relative rounded-lg shadow-[0_1px_2px_rgb(0_0_0/0.08),0_8px_24px_-12px_rgb(0_0_0/0.25)]',
        lines === 'lined' ? 'pt-6 pr-6 pb-8 pl-16' : 'p-8',
        paperFontClass(theme.font),
        className,
      )}
      style={{ lineHeight: LINE, ...RULINGS[lines], ...style }}
      {...props}
    >
      {children}
    </div>
  );
}
