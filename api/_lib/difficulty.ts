export type DifficultyTier = {
  minAppearances: number;
  maxAppearances?: number;
  preferredPages: number[];
  label: 'easy' | 'moderate' | 'unrecognizable';
};

export function difficultyForRound(roundCount: number): DifficultyTier {
  // Total correct guesses so far (roundCount): 0-based progression.
  // First 10 easy, next 5 moderate, then unrecognizable.
  // NOTE: API-Football free plan allows player pages 1-3 only.
  if (roundCount <= 9) {
    return { minAppearances: 20, preferredPages: [1, 1, 2, 3], label: 'easy' };
  }
  if (roundCount <= 14) {
    return { minAppearances: 5, maxAppearances: 20, preferredPages: [1, 2, 3], label: 'moderate' };
  }
  return { minAppearances: 0, maxAppearances: 8, preferredPages: [2, 3, 1], label: 'unrecognizable' };
}
