/**
 * Normalize a footballer name/answer for comparison.
 * - Unicode NFKD + strip diacritics
 * - lowercase
 * - remove punctuation/symbols (keep letters, numbers, spaces)
 * - collapse whitespace
 */
export function normalizeAnswer(input: string): string {
  return input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildAcceptedAnswers(parts: Array<string | null | undefined>): string[] {
  const set = new Set<string>();
  for (const part of parts) {
    if (!part) continue;
    const normalized = normalizeAnswer(part);
    if (normalized) set.add(normalized);

    // Also add a version without middle initials/dots remnants already handled, and
    // first+last token variant when there are >2 tokens.
    const tokens = normalized.split(' ').filter(Boolean);
    if (tokens.length >= 2) {
      const first = tokens[0]!;
      const last = tokens[tokens.length - 1]!;
      const firstLast = `${first} ${last}`;
      if (firstLast.trim()) set.add(firstLast);

      // Single-name answers are allowed; catalog selection removes aliases
      // shared by multiple players in the active category/provider pool.
      for (const token of tokens) set.add(token);
    }
    // Single-token short/common names can be useful (e.g. "Neymar", "Ronaldinho")
    if (tokens.length === 1) {
      set.add(tokens[0]!);
    }
  }
  return Array.from(set);
}

export function isAnswerCorrect(answer: string, acceptedAnswers: string[]): boolean {
  const normalized = normalizeAnswer(answer);
  if (!normalized) return false;
  if (acceptedAnswers.includes(normalized)) return true;

  const submitted = normalized.split(' ');
  // Accept the commonly spoken surname suffix ("De Bruyne") even when the
  // catalog's canonical spelling includes a first name ("Kevin De Bruyne").
  if (submitted.length > 1 && acceptedAnswers.some((candidate) => {
    const tokens = normalizeAnswer(candidate).split(' ');
    return tokens.length > submitted.length && tokens.slice(-submitted.length).join(' ') === normalized;
  })) return true;

  // Match against the end of a stored name variant so a surname or the usual
  // surname prefix remains valid. Permit a small typo budget in one token;
  // short/common names stay exact-only to avoid accepting unrelated players.
  return acceptedAnswers.some((candidate) => {
    const accepted = normalizeAnswer(candidate).split(' ');
    if (submitted.length > accepted.length) return false;

    const start = accepted.length - submitted.length;
    let fuzzyTokens = 0;
    for (let offset = 0; offset < submitted.length; offset += 1) {
      const guessToken = submitted[offset]!;
      const acceptedToken = accepted[start + offset]!;
      if (guessToken === acceptedToken) continue;
      const maxEdits = Math.max(guessToken.length, acceptedToken.length) >= 10 ? 2 : 1;
      if (guessToken.length < 5 || acceptedToken.length < 5 ||
          editDistanceAtMost(guessToken, acceptedToken, maxEdits) > maxEdits || ++fuzzyTokens > 1) {
        return false;
      }
    }
    return fuzzyTokens === 1;
  });
}

function editDistanceAtMost(left: string, right: string, maximum: number): number {
  if (Math.abs(left.length - right.length) > maximum) return maximum + 1;

  // Damerau-Levenshtein distance counts substitutions, insertions, deletions,
  // and adjacent transpositions (e.g. "brunye" for "bruyne") as one edit.
  const rows = left.length + 1;
  const columns = right.length + 1;
  const distance = Array.from({ length: rows }, () => Array<number>(columns).fill(0));
  for (let i = 0; i < rows; i += 1) distance[i]![0] = i;
  for (let j = 0; j < columns; j += 1) distance[0]![j] = j;

  for (let i = 1; i < rows; i += 1) {
    let rowMinimum = maximum + 1;
    for (let j = 1; j < columns; j += 1) {
      const substitutionCost = left[i - 1] === right[j - 1] ? 0 : 1;
      let value = Math.min(
        distance[i - 1]![j]! + 1,
        distance[i]![j - 1]! + 1,
        distance[i - 1]![j - 1]! + substitutionCost,
      );
      if (i > 1 && j > 1 && left[i - 1] === right[j - 2] && left[i - 2] === right[j - 1]) {
        value = Math.min(value, distance[i - 2]![j - 2]! + 1);
      }
      distance[i]![j] = value;
      rowMinimum = Math.min(rowMinimum, value);
    }
    if (rowMinimum > maximum) return maximum + 1;
  }
  return distance[left.length]![right.length]!;
}
