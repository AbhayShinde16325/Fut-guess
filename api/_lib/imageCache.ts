import { getSupabaseAdmin } from './supabaseAdmin.js';
import { getEnv } from './env.js';
import { logger } from './logger.js';

const ALLOWED_IMAGE_HOSTS = new Set([
  'media.api-sports.io',
  'img.a.transfermarkt.technology',
]);

export type CachedImage = { imageUrl: string; storagePath: string };

export function isAllowedImageUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && ALLOWED_IMAGE_HOSTS.has(parsed.hostname);
  } catch {
    return false;
  }
}

function isValidImageBuffer(imageBuffer: Buffer): boolean {
  const isPng = imageBuffer.length >= 8 && imageBuffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const isJpeg = imageBuffer.length >= 3 && imageBuffer[0] === 0xff && imageBuffer[1] === 0xd8 && imageBuffer[2] === 0xff;
  const isWebp = imageBuffer.length >= 12 && imageBuffer.toString('ascii', 0, 4) === 'RIFF' && imageBuffer.toString('ascii', 8, 12) === 'WEBP';
  return isPng || isJpeg || isWebp;
}

export async function verifyImageUrl(url: string): Promise<boolean> {
  if (!isAllowedImageUrl(url)) return false;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3000);
  try {
    const response = await fetch(url, { method: 'GET', signal: controller.signal, redirect: 'error' });
    const contentType = response.headers.get('content-type');
    const contentLength = Number(response.headers.get('content-length'));
    if (!response.ok || !contentType || !/^image\/(jpeg|png|webp)(?:;|$)/i.test(contentType) ||
      (Number.isFinite(contentLength) && contentLength > 5 * 1024 * 1024) || !response.body) return false;
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 5 * 1024 * 1024) {
        await reader.cancel().catch(() => {});
        return false;
      }
      chunks.push(value);
    }
    return bytes > 0 && isValidImageBuffer(Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)), bytes));
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

export async function verifyStoredImageUrl(url: string): Promise<boolean> {
  try {
    const project = new URL(getEnv().SUPABASE_URL);
    const image = new URL(url);
    if (image.origin !== project.origin || !image.pathname.startsWith('/storage/v1/object/public/player-images/')) return false;
  } catch {
    return false;
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2500);
  try {
    const response = await fetch(url, { method: 'HEAD', signal: controller.signal, redirect: 'error' });
    const contentType = response.headers.get('content-type');
    return response.ok && !!contentType && /^image\/(jpeg|png|webp)(?:;|$)/i.test(contentType);
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

function extFromContentType(contentType: string | null): string {
  const ct = (contentType ?? '').toLowerCase();
  if (ct.includes('png')) return 'png';
  if (ct.includes('webp')) return 'webp';
  return 'jpg';
}

export async function getCachedImage(providerPlayerId: string): Promise<CachedImage | null> {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('image_cache')
    .select('storage_path, public_url')
    .eq('provider_player_id', providerPlayerId)
    .eq('status', 'cached')
    .maybeSingle();

  if (error) {
    logger.warn('image_cache.lookup_failed', { providerPlayerId }, error);
    return null;
  }
  if (!data?.public_url) return null;
  return { imageUrl: data.public_url as string, storagePath: (data.storage_path as string) ?? '' };
}

async function getCacheTotalBytes(): Promise<number> {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.from('image_cache').select('bytes');
  if (error) throw error;
  return (data ?? []).reduce((sum: number, row: { bytes: number | string }) => sum + Number(row.bytes || 0), 0);
}

export async function markImageCacheFailure(providerPlayerId: string, sourceUrl: string | null, reason: string): Promise<void> {
  const supabase = getSupabaseAdmin();
  const now = new Date().toISOString();

  await supabase
    .from('image_cache')
    .update({
      status: 'failed',
      last_error: reason,
      last_attempt_at: now,
      updated_at: now,
      ...(sourceUrl ? { source_url: sourceUrl } : {}),
    })
    .eq('provider_player_id', providerPlayerId);

  await supabase
    .from('football_players')
    .update({
      image_status: 'failed',
      image_cached_url: null,
      image_storage_path: null,
      image_last_error: reason,
      image_last_attempt_at: now,
      ...(sourceUrl ? { photo_source_url: sourceUrl } : {}),
      updated_at: now,
    })
    .eq('provider_player_id', providerPlayerId);
}

export async function cachePlayerImage(params: {
  providerPlayerId: string;
  sourceUrl: string;
}): Promise<{ cached: boolean; imageUrl?: string; sourceVerified?: boolean; reason?: string }> {
  const env = getEnv();
  if (process.env.IMAGE_CACHE_ENABLED === 'false') {
    const verified = await verifyImageUrl(params.sourceUrl);
    return verified
      ? { cached: false, imageUrl: params.sourceUrl, sourceVerified: true, reason: 'cache_disabled' }
      : { cached: false, reason: 'source_unavailable' };
  }
  if (!isAllowedImageUrl(params.sourceUrl)) {
    return { cached: false, reason: 'invalid_image_host' };
  }

  const existing = await getCachedImage(params.providerPlayerId);
  if (existing) {
    // Keep catalog in sync for rows cached before catalog/image_status existed.
    const supabase = getSupabaseAdmin();
    const now = new Date().toISOString();
    await supabase
      .from('football_players')
      .update({
        image_cached_url: existing.imageUrl,
        image_storage_path: existing.storagePath || null,
        image_status: 'cached',
        image_last_error: null,
        image_last_attempt_at: now,
        photo_source_url: params.sourceUrl,
        updated_at: now,
      })
      .eq('provider_player_id', params.providerPlayerId);
    return { cached: true, imageUrl: existing.imageUrl, reason: 'already_cached' };
  }

  const startedAt = Date.now();
    logger.info('image_cache.upload_started');

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetch(params.sourceUrl, { method: 'GET', signal: controller.signal, redirect: 'error' });
    if (!res.ok) {
      logger.warn('image_cache.fetch_failed', { status: res.status });
      return { cached: false, reason: 'fetch_failed' };
    }

    const contentType = res.headers.get('content-type');
    if (!contentType || !/^image\/(jpeg|png|webp)(?:;|$)/i.test(contentType)) {
      await res.body?.cancel().catch(() => {});
      return { cached: false, reason: 'not_image' };
    }

    const maxBytes = 5 * 1024 * 1024;
    const contentLength = Number(res.headers.get('content-length'));
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      await res.body?.cancel().catch(() => {});
      return { cached: false, reason: 'invalid_size' };
    }

    if (!res.body) return { cached: false, reason: 'empty_body' };
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel().catch(() => {});
        return { cached: false, reason: 'invalid_size' };
      }
      chunks.push(value);
    }
    if (bytes <= 0) return { cached: false, reason: 'invalid_size' };
    const imageBuffer = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)), bytes);
    if (!isValidImageBuffer(imageBuffer)) return { cached: false, reason: 'invalid_image_bytes' };

    const total = await getCacheTotalBytes();
    if (total + bytes > env.APP_IMAGE_CACHE_MAX_BYTES) {
      logger.warn('image_cache.budget_exceeded', { total, bytes, max: env.APP_IMAGE_CACHE_MAX_BYTES });
      return { cached: false, imageUrl: params.sourceUrl, sourceVerified: true, reason: 'budget_exceeded' };
    }

    const ext = extFromContentType(contentType);
    const path = `players/${params.providerPlayerId}.${ext}`;
    const supabase = getSupabaseAdmin();

    const { error: uploadError } = await supabase.storage
      .from('player-images')
      .upload(path, imageBuffer, {
        contentType,
        upsert: true,
        cacheControl: '31536000',
      });

    if (uploadError) {
      logger.warn('image_cache.upload_failed', { code: uploadError.statusCode ?? 'storage_error' });
      return { cached: false, imageUrl: params.sourceUrl, sourceVerified: true, reason: 'upload_failed' };
    }

    const { data: publicData } = supabase.storage.from('player-images').getPublicUrl(path);
    const publicUrl = publicData.publicUrl;

    const now = new Date().toISOString();
    const { error: insertError } = await supabase.from('image_cache').upsert({
      provider_player_id: params.providerPlayerId,
      storage_path: path,
      public_url: publicUrl,
      source_url: params.sourceUrl,
      bytes,
      content_type: contentType,
      status: 'cached',
      last_error: null,
      last_attempt_at: now,
      updated_at: now,
      created_at: now,
    });

    if (insertError) {
      logger.warn('image_cache.row_upsert_failed', { code: insertError.code ?? 'database_error' });
      return { cached: false, imageUrl: params.sourceUrl, sourceVerified: true, reason: 'row_upsert_failed' };
    }

    // Keep normalized player catalog in sync (if present).
    const { error: playerUpdateError } = await supabase
      .from('football_players')
      .update({
        image_cached_url: publicUrl,
        image_storage_path: path,
        image_status: 'cached',
        image_last_error: null,
        image_last_attempt_at: now,
        photo_source_url: params.sourceUrl,
        updated_at: now,
      })
      .eq('provider_player_id', params.providerPlayerId);
    if (playerUpdateError) {
      logger.warn('image_cache.player_row_update_failed', { code: playerUpdateError.code ?? 'database_error' });
    }

    logger.info('image_cache.upload_success', { bytes, durationMs: Date.now() - startedAt });
    return { cached: true, imageUrl: publicUrl, reason: 'uploaded' };
  } catch (err) {
    logger.warn('image_cache.error', {}, err);
    return { cached: false, reason: 'error' };
  } finally {
    clearTimeout(timeout);
  }
}
