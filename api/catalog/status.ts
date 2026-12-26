import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getSupabaseAdmin } from '../_lib/supabaseAdmin.js';
import { getPlayerCatalogProvider } from '../_lib/env.js';
import { ensureRequestId, handleError, json, requireMethod } from '../_lib/http.js';
import { rateLimitOrThrow } from '../_lib/rateLimit.js';
import { getClientIp } from '../_lib/rateLimit.js';

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  ensureRequestId(req, res);
  try {
    requireMethod(req, ['GET']);
    await rateLimitOrThrow({ key: `catalog-status:${getClientIp(req)}`, limit: 30, windowMs: 60_000 });
    const { data, error } = await getSupabaseAdmin().rpc('get_player_catalog_coverage');
    if (error) throw error;
    json(res, 200, { provider: getPlayerCatalogProvider(), catalog: data });
  } catch (error) {
    handleError(res, error);
  }
}
