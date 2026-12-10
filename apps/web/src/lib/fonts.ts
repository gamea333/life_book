import { Caveat, Homemade_Apple, Inter, Kalam, Patrick_Hand } from 'next/font/google';

/** UI font, preloaded. */
export const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });

// Handwriting fonts for diary pages (theme.font). Not preloaded: fetched when a page uses them.
const caveat = Caveat({ subsets: ['latin'], variable: '--font-caveat-face', preload: false });
const kalam = Kalam({
  subsets: ['latin'],
  weight: ['400', '700'],
  variable: '--font-kalam-face',
  preload: false,
});
const patrickHand = Patrick_Hand({
  subsets: ['latin'],
  weight: '400',
  variable: '--font-patrick-hand-face',
  preload: false,
});
const homemadeApple = Homemade_Apple({
  subsets: ['latin'],
  weight: '400',
  variable: '--font-homemade-apple-face',
  preload: false,
});

/** CSS variable classes for every font; put on <html>. */
export const fontVariables = [inter, caveat, kalam, patrickHand, homemadeApple]
  .map((font) => font.variable)
  .join(' ');
