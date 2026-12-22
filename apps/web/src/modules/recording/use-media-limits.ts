import { mediaLimitsFor } from '@lifebook/shared';
import { useIsGuest } from '../guest/use-is-guest';
import type { MediaLimits } from './capture-rules';

const LIMITS = {
  guest: {
    audio: mediaLimitsFor('audio', { guest: true }),
    video: mediaLimitsFor('video', { guest: true }),
  },
  account: {
    audio: mediaLimitsFor('audio', { guest: false }),
    video: mediaLimitsFor('video', { guest: false }),
  },
} satisfies Record<string, MediaLimits>;

/** Recording limits of the signed-in user; guests of the demo have smaller ones (DEMO-2). */
export function useMediaLimits(): MediaLimits {
  return useIsGuest() ? LIMITS.guest : LIMITS.account;
}
