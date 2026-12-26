import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getSupabaseAdmin } from './_lib/supabaseAdmin.js';
import { logger } from './_lib/logger.js';
import { ensureRequestId } from './_lib/http.js';
import { getEnv } from './_lib/env.js';

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  const requestId = ensureRequestId(req, res);
  if (req.method !== 'GET') {
    res.status(405).json({ ok: false, error: 'Method not allowed' });
    return;
  }

  const started = Date.now();
  let dbOk = false;
  let configOk = false;
  let schemaOk = false;
  let rpcOk = false;
  let timeoutSweeperOk = false;
  let practiceCleanupOk = false;
  let rateLimitCleanupOk = false;
  let matchSignalsOk = false;
  let imageWarmupOk = false;

  try { getEnv(); configOk = true; } catch (error) { logger.error('health.configuration_invalid', { requestId }, error); }

  try {
    // Lightweight DB check
    const supabase = getSupabaseAdmin();
    const { error } = await supabase.from('rooms').select('id').limit(1);
    if (error) throw error;
    dbOk = true;
    const { data: health, error: healthError } = await supabase.rpc('health_check');
    if (healthError) throw healthError;
    schemaOk = Boolean(health?.schemaOk);
    rpcOk = Boolean(health?.rpcOk);
    timeoutSweeperOk = Boolean(health?.timeoutSweeperOk);
    practiceCleanupOk = Boolean(health?.practiceCleanupOk);
    rateLimitCleanupOk = Boolean(health?.rateLimitCleanupOk);
    const [signals, warmup] = await Promise.all([
      supabase.from('match_change_signals').select('match_id').limit(0),
      supabase.rpc('get_image_warmup_candidates', { p_category_id: 'europe-top5', p_provider: 'all', p_limit: 1 }),
    ]);
    matchSignalsOk = !signals.error;
    imageWarmupOk = !warmup.error;
  } catch (error) {
    logger.error('health.schema_probe_failed', { requestId }, error);
  }

  const body = {
    ok: dbOk && configOk && schemaOk && rpcOk && timeoutSweeperOk && practiceCleanupOk && rateLimitCleanupOk && matchSignalsOk && imageWarmupOk,
    requestId,
    service: 'fut-guess',
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.round(process.uptime()),
    checks: {
      config: { ok: configOk },
      db: { ok: dbOk },
      schema: { ok: schemaOk },
      rpcs: { ok: rpcOk },
      timeoutSweeper: { ok: timeoutSweeperOk },
      practiceCleanup: { ok: practiceCleanupOk },
      rateLimitCleanup: { ok: rateLimitCleanupOk },
      matchSignals: { ok: matchSignalsOk },
      imageWarmup: { ok: imageWarmupOk },
    },
    durationMs: Date.now() - started,
  };

  res.status(body.ok ? 200 : 503).json(body);
}
