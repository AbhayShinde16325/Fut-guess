import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getSupabaseAdmin } from '../_lib/supabaseAdmin';
import { getPlayerCatalogProvider } from '../_lib/env';
import { ensureRequestId, handleError, json, requireMethod } from '../_lib/http';
import { rateLimitOrThrow } from '../_lib/rateLimit';
import { getClientIp } from '../_lib/rateLimit';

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
