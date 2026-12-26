import type { VercelRequest, VercelResponse } from '@vercel/node';
import { z } from 'zod';
import { ensureRequestId, handleError, ok, requireMethod } from '../_lib/http.js';
import { readJsonBody } from '../_lib/request.js';
import { rateLimitOrThrow, getClientIp } from '../_lib/rateLimit.js';
import { logger } from '../_lib/logger.js';
import { CATEGORIES } from '../../shared/categories.js';

const schema = z.object({
  event: z.enum([
    'room_create_clicked',
    'room_join_clicked',
    'room_started_viewed',
    'match_completed_viewed',
    'match_technical_failure_viewed',
    'quota_error_viewed',
    'performance_sample',
  ]),
  categoryId: z.enum(CATEGORIES.map((category) => category.id) as [string, ...string[]]).optional(),
  mode: z.enum(['online', 'same_device']).optional(),
  route: z.enum(['home', 'play', 'practice', 'room', 'other']).optional(),
  device: z.enum(['mobile', 'desktop']).optional(),
  measurements: z.array(z.object({
    name: z.enum([
      'start_to_image_visible_ms',
      'guess_to_state_visible_ms',
      'image_load_ms',
      'image_load_failure',
      'LCP',
      'CLS',
      'INP',
    ]),
    value: z.number().finite().min(0).max(60_000),
  })).max(16).optional(),
}).superRefine((body, ctx) => {
  if (body.event === 'performance_sample' && (!body.route || !body.device || !body.measurements?.length)) {
    ctx.addIssue({ code: 'custom', message: 'Performance samples require route, device, and measurements.' });
  }
});

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  ensureRequestId(req, res);
  try {
    requireMethod(req, ['POST']);
    await rateLimitOrThrow({ key: `analytics:${getClientIp(req)}`, limit: 60, windowMs: 60_000 });
    const body = schema.parse(await readJsonBody<unknown>(req));
    if (body.event === 'performance_sample') {
      logger.info('analytics.performance_sample', { route: body.route, device: body.device, measurements: body.measurements });
    } else {
      logger.info('analytics.client_event', { event: body.event, categoryId: body.categoryId, mode: body.mode });
    }
    ok(res, { ok: true });
  } catch (err) {
    handleError(res, err);
  }
}
