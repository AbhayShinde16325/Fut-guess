import type { VercelRequest, VercelResponse } from '@vercel/node';
import { ensureRequestId, handleError, ok, requireMethod, unauthorized } from '../../_lib/http.js';
import crypto from 'node:crypto';
import { getSupabaseAdmin } from '../../_lib/supabaseAdmin.js';
import { logger } from '../../_lib/logger.js';
import { getClientIp, rateLimitOrThrow } from '../../_lib/rateLimit.js';

function isAuthorized(req: VercelRequest): boolean {
  const cronSecret = process.env.CRON_SECRET?.trim();
  const auth = req.headers.authorization;
  if (!cronSecret || typeof auth !== 'string') return false;
  const expected = Buffer.from(`Bearer ${cronSecret}`);
  const provided = Buffer.from(auth);
  return expected.length === provided.length && crypto.timingSafeEqual(expected, provided);
}

function cronKey(req: VercelRequest): string {
  const auth = req.headers.authorization;
  return typeof auth === 'string' ? auth : 'missing';
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  ensureRequestId(req, res);
  try {
    requireMethod(req, ['GET']);
    if (!isAuthorized(req)) throw unauthorized('Unauthorized');
    await rateLimitOrThrow({ key: `cleanup-secret:${cronKey(req)}`, limit: 5, windowMs: 60_000 });
    await rateLimitOrThrow({ key: `cleanup-ip:${getClientIp(req)}`, limit: 10, windowMs: 60_000 });

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.rpc('cleanup_game_data');
    if (error) throw error;

    logger.info('maintenance.cleanup_complete', { result: data ?? null });
    ok(res, { ok: true, result: data ?? null });
  } catch (err) {
    handleError(res, err);
  }
}
