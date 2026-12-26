export const easeOut = [0.23, 1, 0.32, 1] as const;

export const uiTransition = {
  duration: 0.22,
  ease: easeOut,
};

export const feedbackTransition = {
  duration: 0.18,
  ease: easeOut,
};

export const surfaceVariants = {
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -8 },
};
