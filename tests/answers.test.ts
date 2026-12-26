import { describe, expect, it } from 'vitest';
import { buildAcceptedAnswers, isAnswerCorrect, normalizeAnswer } from '../api/_lib/answers';

describe('answer matching', () => {
  it('normalizes accents, punctuation, and spacing', () => {
    expect(normalizeAnswer('  Kylian  Mbappé ')).toBe('kylian mbappe');
    expect(normalizeAnswer('T. Partey')).toBe('t partey');
  });

  it('accepts full name and common variants', () => {
    const accepted = buildAcceptedAnswers(['Thomas Partey', 'Thomas Teye Partey', 'Thomas', 'Partey']);
    expect(isAnswerCorrect('partey', accepted)).toBe(true);
    expect(isAnswerCorrect('thomas partey', accepted)).toBe(true);
    expect(isAnswerCorrect('PARTEY', accepted)).toBe(true);
  });

  it('accepts a single given or family name, including accent-normalized surnames', () => {
    const accepted = buildAcceptedAnswers(['Lionel Messi']);
    expect(accepted).toContain('lionel');
    expect(accepted).toContain('messi');
    expect(isAnswerCorrect('Lionel', accepted)).toBe(true);
    expect(isAnswerCorrect('MESSI', accepted)).toBe(true);
    expect(isAnswerCorrect('doue', buildAcceptedAnswers(['Guéla Doué']))).toBe(true);
    expect(isAnswerCorrect('de brunye', buildAcceptedAnswers(['Kevin De Bruyne']))).toBe(true);
    expect(isAnswerCorrect('brunye', buildAcceptedAnswers(['Kevin De Bruyne']))).toBe(true);
    expect(isAnswerCorrect('de bruyne', buildAcceptedAnswers(['Kevin De Bruyne']))).toBe(true);
  });

  it('accepts common spelling mistakes while keeping fuzzy matching bounded', () => {
    const bruyne = buildAcceptedAnswers(['Kevin De Bruyne']);
    expect(isAnswerCorrect('de brunye', bruyne)).toBe(true); // adjacent transposition
    expect(isAnswerCorrect('keven de bruyne', bruyne)).toBe(true); // substitution
    expect(isAnswerCorrect('keviin de bruyne', bruyne)).toBe(true); // insertion
    expect(isAnswerCorrect('de bruynee', bruyne)).toBe(true); // extra character
    expect(isAnswerCorrect('ronaldo', bruyne)).toBe(false);
    expect(isAnswerCorrect('saka', buildAcceptedAnswers(['Bukayo Saka']))).toBe(true);
    expect(isAnswerCorrect('sakae', buildAcceptedAnswers(['Bukayo Saka']))).toBe(false); // short aliases exact-only
    expect(isAnswerCorrect('de bruyneee', bruyne)).toBe(false); // over typo budget

    const longName = buildAcceptedAnswers(['Robert Lewandowski']);
    expect(isAnswerCorrect('lewandowsky', longName)).toBe(true);
    expect(isAnswerCorrect('lewandowsxxy', longName)).toBe(false);
  });

  it('keeps short single-name aliases available for category-level uniqueness filtering', () => {
    const accepted = buildAcceptedAnswers(['João Félix']);
    expect(accepted).toContain('joao');
    expect(accepted).toContain('felix');
  });

  it('accepts surname for initialed names', () => {
    const accepted = buildAcceptedAnswers(['T. Partey', 'Thomas Partey']);
    expect(isAnswerCorrect('partey', accepted)).toBe(true);
  });

  it('rejects wrong names', () => {
    const accepted = buildAcceptedAnswers(['Lionel Messi']);
    expect(isAnswerCorrect('ronaldo', accepted)).toBe(false);
    expect(isAnswerCorrect('de bruyneee', buildAcceptedAnswers(['Kevin De Bruyne']))).toBe(false);
    expect(isAnswerCorrect('', accepted)).toBe(false);
  });
});
