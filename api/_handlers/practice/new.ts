import type { VercelRequest, VercelResponse } from '@vercel/node';
import crypto from 'node:crypto';
import { z } from 'zod';
import { getCategory } from '../../../shared/categories.js';
import { getSupabaseAdmin } from '../../_lib/supabaseAdmin.js';
import { selectFootballerForTurn } from '../../_lib/game.js';
import { ensureRequestId, handleError, json, requireMethod } from '../../_lib/http.js';
import { readJsonBody } from '../../_lib/request.js';
import { getClientIp, rateLimitOrThrow } from '../../_lib/rateLimit.js';
import { logger } from '../../_lib/logger.js';

const schema = z.object({ categoryId: z.string().min(1) });

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  ensureRequestId(req, res);
  try {
    requireMethod(req, ['POST']);
    await rateLimitOrThrow({ key: `practice-new:${getClientIp(req)}`, limit: 12, windowMs: 60_000 });
    const input = schema.parse(await readJsonBody<unknown>(req));
    const category = getCategory(input.categoryId);
    if (!category) {
      json(res, 400, { error: 'Unknown category', code: 'invalid_category' });
      return;
    }

    const selected = await selectFootballerForTurn({ matchId: crypto.randomUUID(), categoryId: category.id, roundCount: 0 });
    const supabase = getSupabaseAdmin();
    const { data: stats, error: statsError } = await supabase
      .from('football_player_stats')
      .select('position, nationality')
      .eq('provider_player_id', selected.providerPlayerId)
      .eq('category_id', category.id)
      .limit(10);
    if (statsError) throw statsError;
    const position = (stats ?? []).find((row: { position: string | null }) => row.position)?.position ?? null;
    const nationality = (stats ?? []).find((row: { nationality: string | null }) => row.nationality)?.nationality ?? null;
    const challengeId = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    const { error: cleanupError } = await supabase.rpc('cleanup_practice_challenges');
    if (cleanupError) throw cleanupError;
    const { error } = await supabase.from('practice_challenges').insert({
      id: challengeId,
      category_id: category.id,
      display_name: selected.displayName,
      accepted_answers: selected.acceptedAnswers,
      image_url: selected.imageUrl,
      position,
      nationality,
      expires_at: expiresAt,
    });
    if (error) throw error;

    logger.info('practice.challenge_created', { categoryId: category.id, imageSource: selected.imageSource });
    json(res, 200, { challengeId, categoryId: category.id, categoryLabel: category.label, imageUrl: selected.imageUrl, position, nationality });
  } catch (error) {
    handleError(res, error);
  }
}
