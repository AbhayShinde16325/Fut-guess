import { getSupabaseAdmin } from './supabaseAdmin.js';
import { getEnv } from './env.js';
import { HttpError } from './http.js';
import { logger } from './logger.js';

export type QuotaReservation = {
  allowed: boolean;
  requestCount: number;
  remaining: number;
  effectiveLimit: number;
};

export function getEffectiveDailyLimit(): number {
  const env = getEnv();
  return Math.max(1, env.API_FOOTBALL_DAILY_LIMIT - env.API_FOOTBALL_DAILY_SAFETY_BUFFER);
}

export async function reserveApiFootballRequest(): Promise<QuotaReservation> {
  const supabase = getSupabaseAdmin();
  const effectiveLimit = getEffectiveDailyLimit();

  const { data, error } = await supabase.rpc('reserve_api_request', {
    daily_limit: effectiveLimit,
  });

  if (error) {
    // If RPC isn't installed yet, fail safe (do not burn quota blindly).
    logger.error('api_quota.reserve_failed', { effectiveLimit }, error);
    throw new HttpError(503, 'quota_check_failed', 'Could not verify API quota. Please try again later.');
  }

  const row = Array.isArray(data) ? data[0] : data;
  const reservation: QuotaReservation = {
    allowed: Boolean(row?.allowed),
    requestCount: Number(row?.request_count ?? 0),
    remaining: Number(row?.remaining ?? 0),
    effectiveLimit,
  };

  logger.info('api_quota.reserve_result', reservation);

  if (!reservation.allowed) {
    throw new HttpError(503, 'daily_api_quota_reached', 'Daily football data limit reached. Please try again later.');
  }

  return reservation;
}

export async function getApiFootballDailyUsage(): Promise<{ requestCount: number; remaining: number; effectiveLimit: number }> {
  const supabase = getSupabaseAdmin();
  const effectiveLimit = getEffectiveDailyLimit();
  const today = new Date().toISOString().slice(0, 10);
  const { data, error } = await supabase
    .from('api_request_daily')
    .select('request_count')
    .eq('request_date', today)
    .maybeSingle();
  if (error) {
    logger.warn('api_quota.read_failed', { today }, error as unknown as Error);
    return { requestCount: 0, remaining: effectiveLimit, effectiveLimit };
  }
  const requestCount = Number((data as { request_count?: number } | null)?.request_count ?? 0);
  return { requestCount, remaining: Math.max(effectiveLimit - requestCount, 0), effectiveLimit };
}
