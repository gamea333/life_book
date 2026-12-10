'use client';

import { AnimatePresence, motion, useReducedMotion, type Variants } from 'motion/react';
import type { ReactNode } from 'react';

/** 1 = forward (next day), -1 = back. */
export type FlipDirection = 1 | -1;

const EASE = [0.4, 0, 0.2, 1] as const;

/**
 * Turns pages like a notebook bound on the left: going forward the current page swings away
 * over the spine; going back the previous page swings in on top. Only transform and opacity
 * animate, so the browser composites it on the GPU and keeps 60 fps.
 */
const flip: Variants = {
  enter: (direction: FlipDirection) =>
    direction === 1
      ? { rotateY: 0, opacity: 0.4, scale: 0.985, zIndex: 0 }
      : { rotateY: -95, opacity: 1, scale: 1, zIndex: 1 },
  center: { rotateY: 0, opacity: 1, scale: 1, transition: { duration: 0.5, ease: EASE } },
  exit: (direction: FlipDirection) =>
    direction === 1
      ? { rotateY: -95, opacity: 1, zIndex: 1, transition: { duration: 0.5, ease: EASE } }
      : { opacity: 0.4, scale: 0.985, zIndex: 0, transition: { duration: 0.5, ease: EASE } },
};

const fade: Variants = {
  enter: { opacity: 0 },
  center: { opacity: 1, transition: { duration: 0.15 } },
  exit: { opacity: 0, transition: { duration: 0.15 } },
};

export function PageFlip({
  pageKey,
  direction,
  children,
}: {
  pageKey: string;
  direction: FlipDirection;
  children: ReactNode;
}) {
  const reduceMotion = useReducedMotion();
  return (
    <div className="relative [perspective:2000px]">
      <AnimatePresence initial={false} custom={direction} mode="popLayout">
        <motion.div
          key={pageKey}
          custom={direction}
          variants={reduceMotion ? fade : flip}
          initial="enter"
          animate="center"
          exit="exit"
          className="origin-left will-change-transform [backface-visibility:hidden] [transform-style:preserve-3d]"
        >
          {children}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
