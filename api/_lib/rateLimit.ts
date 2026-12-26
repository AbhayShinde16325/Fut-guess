import crypto from 'node:crypto';
import { getEnv } from './env.js';
import { getSupabaseAdmin } from './supabaseAdmin.js';
import { logger } from './logger.js';
import { HttpError } from './http.js';

type LocalBucket = { windowStart: number; count: number; expiresAt: number };
const localFallbackBuckets = new Map<string, LocalBucket>();
const localFallbackSecret = crypto.randomBytes(32);
const MAX_LOCAL_FALLBACK_BUCKETS = 20_000;
let lastFallbackLogAt = 0;

export function hashRateLimitKey(key: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(key).digest('hex');
}

export function normalizeClientIp(req: { headers?: Record<string, string | string[] | undefined> }): string {
  const forwarded = req.headers?.['x-forwarded-for'];
  const value = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  if (typeof value !== 'string') return 'unknown';
  const candidate = value.split(',')[0]?.trim();
  if (!candidate || candidate.length > 64 || !/^[0-9a-fA-F:.]+$/.test(candidate)) return 'unknown';
  return candidate;
}

export function evaluateRateLimit(params: { count: number; limit: number; expiresAt: number; now: number }): { allowed: boolean; retryAfterSeconds: number } {
  if (params.count <= params.limit) return { allowed: true, retryAfterSeconds: 0 };
  return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((params.expiresAt - params.now) / 1000)) };
}

function enforceLocalFallback(params: { key: string; limit: number; windowMs: number }, now: number, configuredKeyHash?: string): void {
  const windowStart = Math.floor(now / params.windowMs) * params.windowMs;
  const expiresAt = windowStart + params.windowMs;
  const keyHash = configuredKeyHash ?? crypto.createHmac('sha256', localFallbackSecret).update(params.key).digest('hex');
  const bucketKey = `${keyHash}:${windowStart}:${params.windowMs}`;
  let bucket = localFallbackBuckets.get(bucketKey);

  if (!bucket) {
    if (localFallbackBuckets.size >= MAX_LOCAL_FALLBACK_BUCKETS) {
      for (const [key, value] of localFallbackBuckets) {
        if (value.expiresAt <= now) localFallbackBuckets.delete(key);
      }
    }
    if (localFallbackBuckets.size >= MAX_LOCAL_FALLBACK_BUCKETS) {
      throw new HttpError(503, 'rate_limit_capacity', 'Request protection is temporarily at capacity. Please try again shortly.');
    }
    bucket = { windowStart, count: 0, expiresAt };
    localFallbackBuckets.set(bucketKey, bucket);
  }

  bucket.count += 1;
  const decision = evaluateRateLimit({ count: bucket.count, limit: params.limit, expiresAt, now });
  if (decision.allowed) return;

  logger.warn('api.rate_limited_local_fallback', {
    scope: params.key.split(':', 1)[0],
    limit: params.limit,
    windowMs: params.windowMs,
    retryAfterSeconds: decision.retryAfterSeconds,
  });
  throw new HttpError(429, 'rate_limited', `Too many requests. Please try again in ${decision.retryAfterSeconds}s.`, decision.retryAfterSeconds);
}

function logFallback(reason: string, scope: string): void {
  const now = Date.now();
  if (now - lastFallbackLogAt < 60_000) return;
  lastFallbackLogAt = now;
  logger.warn('api.rate_limit_local_fallback_active', { scope, reason });
}

export async function rateLimitOrThrow(params: {
  key: string;
  limit: number;
  windowMs: number;
}): Promise<void> {
  const now = Date.now();
  const windowStartMs = Math.floor(now / params.windowMs) * params.windowMs;
  const windowStart = new Date(windowStartMs).toISOString();
  const expiresAt = new Date(windowStartMs + params.windowMs).toISOString();
  // Fall back to a bounded process-local limiter if configuration or the shared
  // store is unavailable. Serverless instances have separate memory, so this is
  // a best-effort degradation layer; the database RPC remains the global limit.
  let keyHash: string;
  try {
    const secret = getEnv().RATE_LIMIT_SECRET;
    if (!secret) throw new Error('RATE_LIMIT_SECRET is not configured');
    keyHash = hashRateLimitKey(params.key, secret);
  } catch (error) {
    logger.error('api.rate_limit_config_failed', { scope: params.key.split(':', 1)[0] }, error);
    logFallback('configuration', params.key.split(':', 1)[0] ?? 'unknown');
    enforceLocalFallback(params, now);
    return;
  }
  let data: unknown;
  let error: unknown;
  try {
    const supabase = getSupabaseAdmin();
    const result = await supabase.rpc('consume_rate_limit', {
      p_key_hash: keyHash,
      p_window_start: windowStart,
      p_expires_at: expiresAt,
      p_limit: params.limit,
    });
    data = result.data;
    error = result.error;
  } catch (error) {
    logger.error('api.rate_limit_store_failed', { scope: params.key.split(':', 1)[0] }, error);
    logFallback('store', params.key.split(':', 1)[0] ?? 'unknown');
    enforceLocalFallback(params, now, keyHash);
    return;
  }
  if (error) {
    logger.error('api.rate_limit_store_failed', { scope: params.key.split(':', 1)[0] }, error);
    logFallback('store', params.key.split(':', 1)[0] ?? 'unknown');
    enforceLocalFallback(params, now, keyHash);
    return;
  }

  const row = (Array.isArray(data) ? data[0] : data) as { request_count?: number; allowed?: boolean } | null;
  const decision = evaluateRateLimit({
    count: Number(row?.request_count ?? params.limit + 1),
    limit: params.limit,
    expiresAt: windowStartMs + params.windowMs,
    now,
  });
  if (row?.allowed && decision.allowed) return;

  const retryAfterSeconds = decision.retryAfterSeconds;
  logger.warn('api.rate_limited', { scope: params.key.split(':', 1)[0], limit: params.limit, windowMs: params.windowMs, retryAfterSeconds });
  throw new HttpError(429, 'rate_limited', `Too many requests. Please try again in ${retryAfterSeconds}s.`, retryAfterSeconds);
}

export const getClientIp = normalizeClientIp;
