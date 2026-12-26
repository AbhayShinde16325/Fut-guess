import { describe, expect, it } from 'vitest';
import { difficultyForRound } from '../api/_lib/difficulty';
import { evaluatePracticeGuess } from '../api/_lib/practice';

describe('selection difficulty rules', () => {
  it('uses easy for first 10 rounds (0-9)', () => {
    expect(difficultyForRound(0).label).toBe('easy');
    expect(difficultyForRound(9).label).toBe('easy');
    expect(difficultyForRound(9).minAppearances).toBe(20);
  });

  it('uses moderate for next 5 rounds (10-14)', () => {
    expect(difficultyForRound(10).label).toBe('moderate');
    expect(difficultyForRound(14).label).toBe('moderate');
    expect(difficultyForRound(12).maxAppearances).toBe(20);
  });

  it('uses unrecognizable after that (15+)', () => {
    expect(difficultyForRound(15).label).toBe('unrecognizable');
    expect(difficultyForRound(30).label).toBe('unrecognizable');
    expect(difficultyForRound(15).maxAppearances).toBe(8);
  });

  it('keeps preferred pages within free-plan safe range', () => {
    for (const round of [0, 5, 10, 15, 25]) {
      const d = difficultyForRound(round);
      expect(d.preferredPages.every((p) => p >= 1 && p <= 3)).toBe(true);
    }
  });
});

describe('practice challenge rules', () => {
  it('keeps the answer hidden until a correct or final guess', () => {
    expect(evaluatePracticeGuess({ answer: 'wrong', acceptedAnswers: ['lionel messi'], previousAttempts: 0 })).toEqual({
      correct: false, finished: false, attemptsUsed: 1, attemptsRemaining: 4,
    });
    expect(evaluatePracticeGuess({ answer: 'Lionel Messi', acceptedAnswers: ['lionel messi'], previousAttempts: 1 })).toEqual({
      correct: true, finished: true, attemptsUsed: 2, attemptsRemaining: 3,
    });
    expect(evaluatePracticeGuess({ answer: 'wrong', acceptedAnswers: ['lionel messi'], previousAttempts: 4 })).toMatchObject({
      correct: false, finished: true, attemptsUsed: 5, attemptsRemaining: 0,
    });
  });
});
