import { isAnswerCorrect } from './answers.js';

export function evaluatePracticeGuess(params: {
  answer: string;
  acceptedAnswers: string[];
  previousAttempts: number;
  maxAttempts?: number;
}): { correct: boolean; finished: boolean; attemptsUsed: number; attemptsRemaining: number } {
  const maxAttempts = params.maxAttempts ?? 5;
  const attemptsUsed = Math.min(maxAttempts, Math.max(0, params.previousAttempts) + 1);
  const correct = isAnswerCorrect(params.answer, params.acceptedAnswers);
  return {
    correct,
    finished: correct || attemptsUsed >= maxAttempts,
    attemptsUsed,
    attemptsRemaining: Math.max(0, maxAttempts - attemptsUsed),
  };
}
