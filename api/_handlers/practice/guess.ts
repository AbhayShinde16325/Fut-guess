import type { VercelRequest, VercelResponse } from '@vercel/node';
import { z } from 'zod';
import { getSupabaseAdmin } from '../../_lib/supabaseAdmin.js';
import { ensureRequestId, handleError, HttpError, json, requireMethod } from '../../_lib/http.js';
import { readJsonBody } from '../../_lib/request.js';
import { getClientIp, rateLimitOrThrow } from '../../_lib/rateLimit.js';
import { evaluatePracticeGuess } from '../../_lib/practice.js';
import { logger } from '../../_lib/logger.js';

const schema = z.object({ challengeId: z.string().uuid(), answer: z.string().trim().min(1).max(80) });

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  ensureRequestId(req, res);
  try {
    requireMethod(req, ['POST']);
    const input = schema.parse(await readJsonBody<unknown>(req));
    await rateLimitOrThrow({ key: `practice-guess-ip:${getClientIp(req)}`, limit: 60, windowMs: 60_000 });
    await rateLimitOrThrow({ key: `practice-challenge:${input.challengeId}`, limit: 10, windowMs: 60_000 });

    const supabase = getSupabaseAdmin();
    const { data: challenge, error } = await supabase
      .from('practice_challenges')
      .select('id, accepted_answers, display_name, attempt_count, solved_at, expires_at')
      .eq('id', input.challengeId)
      .maybeSingle();
    if (error) throw error;
    if (!challenge || new Date(challenge.expires_at).getTime() <= Date.now()) throw new HttpError(404, 'challenge_expired', 'This practice round expired. Start a new one.');
    if (challenge.solved_at) throw new HttpError(409, 'challenge_solved', 'This practice round is already complete.');
    if (challenge.attempt_count >= 5) throw new HttpError(429, 'attempts_exhausted', 'No guesses remain for this practice round.');

    const result = evaluatePracticeGuess({
      answer: input.answer,
      acceptedAnswers: Array.isArray(challenge.accepted_answers) ? challenge.accepted_answers : [],
      previousAttempts: Number(challenge.attempt_count),
    });
    const { data: updated, error: updateError } = await supabase
      .from('practice_challenges')
      .update({ attempt_count: result.attemptsUsed, ...(result.correct ? { solved_at: new Date().toISOString() } : {}) })
      .eq('id', input.challengeId)
      .eq('attempt_count', challenge.attempt_count)
      .is('solved_at', null)
      .select('id')
      .maybeSingle();
    if (updateError) throw updateError;
    if (!updated) throw new HttpError(409, 'guess_already_processed', 'That guess was already processed.');

    logger.info('practice.guess_submitted', { correct: result.correct, attempts: result.attemptsUsed, finished: result.finished });
    json(res, 200, {
      correct: result.correct,
      finished: result.finished,
      attemptsRemaining: result.attemptsRemaining,
      ...(result.finished ? { answer: challenge.display_name } : {}),
    });
  } catch (error) {
    handleError(res, error);
  }
}
