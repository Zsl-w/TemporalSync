export const CARD_RISE_EASE = [0.22, 1, 0.36, 1] as const;

export interface CardRiseOptions {
  inView?: boolean;
  distance?: number;
  duration?: number;
  step?: number;
  maxDelay?: number;
}

export function cardRiseProps(
  reduceMotion: boolean | null,
  index = 0,
  options: CardRiseOptions = {},
) {
  if (reduceMotion) {
    return { initial: false as const };
  }
  const {
    inView = false,
    distance = 20,
    duration = 0.46,
    step = 0.055,
    maxDelay = 0.24,
  } = options;
  const delay = Math.min(Math.max(0, index) * step, maxDelay);
  const transition = { duration, delay, ease: CARD_RISE_EASE };
  if (inView) {
    return {
      initial: { opacity: 0, y: distance },
      whileInView: { opacity: 1, y: 0 },
      viewport: { once: true, amount: 'some' as const },
      transition,
    };
  }
  return {
    initial: { opacity: 0, y: distance },
    animate: { opacity: 1, y: 0 },
    transition,
  };
}
