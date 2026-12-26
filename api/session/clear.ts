import type { VercelRequest, VercelResponse } from '@vercel/node';
import { z } from 'zod';
import { clearGuestTokenCookie } from '../_lib/auth.js';
import { ensureRequestId, handleError, ok, requireMethod } from '../_lib/http.js';
import { readJsonBody } from '../_lib/request.js';
import { getClientIp, rateLimitOrThrow } from '../_lib/rateLimit.js';

const schema = z.object({ playerIds: z.array(z.string().uuid()).min(1).max(2) });

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  ensureRequestId(req, res);
  try {
    requireMethod(req, ['POST']);
    await rateLimitOrThrow({ key: `session-clear:${getClientIp(req)}`, limit: 30, windowMs: 60_000 });
    const input = schema.parse(await readJsonBody<unknown>(req));
    for (const playerId of input.playerIds) clearGuestTokenCookie(res, playerId);
    ok(res, { ok: true });
  } catch (err) {
    handleError(res, err);
  }
}
