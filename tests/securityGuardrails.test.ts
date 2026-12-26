import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { safeError } from '../api/_lib/logger';
import { evaluateRateLimit, hashRateLimitKey, normalizeClientIp } from '../api/_lib/rateLimit';
import { api } from '../src/lib/api';
import { readJsonBody } from '../api/_lib/request';
import { HttpError } from '../api/_lib/http';
import { isAllowedImageUrl, verifyImageUrl } from '../api/_lib/imageCache';
import { isAnswerCorrect } from '../api/_lib/answers';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('security guardrails', () => {
  it('requires distinct operational secrets of sufficient length', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://example.supabase.co');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-role-test-key');
    vi.stubEnv('API_FOOTBALL_KEY', 'football-test-key');
    vi.stubEnv('RATE_LIMIT_SECRET', 'a'.repeat(40));
    vi.stubEnv('ADMIN_BACKFILL_SECRET', 'b'.repeat(40));
    vi.stubEnv('CRON_SECRET', 'c'.repeat(40));
    const { getEnv: getValidEnv } = await import('../api/_lib/env');
    expect(getValidEnv().RATE_LIMIT_SECRET).toBe('a'.repeat(40));

    vi.resetModules();
    vi.stubEnv('ADMIN_BACKFILL_SECRET', 'a'.repeat(40));
    const { getEnv: getInvalidEnv } = await import('../api/_lib/env');
    expect(() => getInvalidEnv()).toThrow(/must be distinct/);
  });

  it('allows core gameplay configuration without API-Football import credentials', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://example.supabase.co');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-role-test-key');
    const { getEnv: getCoreEnv, getApiFootballKey } = await import('../api/_lib/env');
    expect(getCoreEnv().API_FOOTBALL_KEY).toBeUndefined();
    expect(() => getApiFootballKey()).toThrow(/required only for API-Football imports/);
  });

  it('accepts bounded JSON request bodies', async () => {
    await expect(readJsonBody({ headers: { 'content-type': 'application/json' }, body: { ok: true } } as never)).resolves.toEqual({ ok: true });
  });

  it('rejects non-JSON and oversized request bodies', async () => {
    await expect(readJsonBody({ headers: { 'content-type': 'text/plain' }, body: '{}' } as never)).rejects.toMatchObject({ status: 415 });
    await expect(readJsonBody({ headers: { 'content-type': 'application/json', 'content-length': '70000' }, body: '{}' } as never)).rejects.toMatchObject({ status: 413 });
    await expect(readJsonBody({ headers: { 'content-type': 'application/json' }, body: 'x'.repeat(70_000) } as never)).rejects.toBeInstanceOf(HttpError);
  });

  it('stores only secret-keyed HMACs for rate-limit identifiers', () => {
    const identifier = 'submit-player:private-player-id';
    const digest = hashRateLimitKey(identifier, 'test-secret-key');

    expect(digest).toMatch(/^[a-f0-9]{64}$/);
    expect(digest).not.toContain(identifier);
    expect(hashRateLimitKey(identifier, 'different-secret-key')).not.toBe(digest);
  });

  it('uses only a normalized forwarded address for IP-based limits', () => {
    expect(normalizeClientIp({ headers: { 'x-forwarded-for': '203.0.113.10, 10.0.0.1', 'x-real-ip': '198.51.100.2' } })).toBe('203.0.113.10');
    expect(normalizeClientIp({ headers: { 'x-real-ip': '198.51.100.2' } })).toBe('unknown');
    expect(normalizeClientIp({ headers: { 'x-forwarded-for': 'attacker-controlled-value' } })).toBe('unknown');
  });

  it('keeps guest credentials out of request bodies and uses same-origin cookies', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    await api.getState({ roomCode: 'ABC123', playerId: 'player-id' });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/rooms/state');
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('same-origin');
    expect(init.body).toBe(JSON.stringify({ roomCode: 'ABC123', playerId: 'player-id' }));
    expect(init.body).not.toContain('guestToken');
  });

  it('redacts secret fields from structured log errors', () => {
    const result = safeError({
      message: 'operation failed',
      guestToken: 'guest-bearer-value',
      authorization: 'Bearer private-value',
      code: 'db_failure',
      details: 'should not be retained',
    });

    expect(result).toEqual({
      name: 'ErrorObject',
      message: 'operation failed',
      code: 'db_failure',
    });
    expect(JSON.stringify(result)).not.toContain('guest-bearer-value');
    expect(JSON.stringify(result)).not.toContain('private-value');
  });

  it('redacts sensitive fields recursively in structured log fields', () => {
    const serialized = JSON.stringify(safeError({
      message: 'failed',
      metadata: { authorization: 'Bearer private', guestToken: 'secret', requestId: 'safe-id' },
    }));
    expect(serialized).not.toContain('private');
    expect(serialized).not.toContain('secret');
    expect(serialized).not.toContain('requestId');
  });

  it('redacts secrets embedded in error messages', () => {
    const result = safeError(new Error('Authorization: Bearer very-secret-value'));
    expect(result.message).not.toContain('very-secret-value');
  });

  it('revokes privileged RPCs from public client roles and pins their search paths', () => {
    const securityMigration = readFileSync(path.resolve(process.cwd(), 'supabase/migrations/0011_security_hardening.sql'), 'utf8');
    const limiterMigration = readFileSync(path.resolve(process.cwd(), 'supabase/migrations/0013_rate_limit_function_acl.sql'), 'utf8');
    const functions = [
      'reserve_api_request',
      'create_match_shell',
      'commit_match_turn',
      'submit_answer_atomic',
      'claim_timeout_atomic',
      'leave_room_atomic',
      'fail_match_technical_atomic',
      'request_rematch_atomic',
      'accept_rematch_atomic',
      'cleanup_game_data',
    ];

    for (const name of functions) {
      expect(securityMigration).toContain(`revoke all on function public.${name}`);
      expect(securityMigration).toContain(`alter function public.${name}`);
      expect(securityMigration).toContain(`grant execute on function public.${name}`);
    }
    for (const name of ['consume_rate_limit', 'cleanup_expired_rate_limits']) {
      expect(limiterMigration).toContain(`revoke all on function public.${name}`);
      expect(limiterMigration).toContain(`alter function public.${name}`);
      expect(limiterMigration).toContain(`grant execute on function public.${name}`);
    }
    expect(securityMigration.match(/set search_path = pg_catalog, public/g)).toHaveLength(functions.length);
    expect(limiterMigration.match(/set search_path = pg_catalog, public/g)).toHaveLength(2);
  });

  it('uses DB-side unique-player selection and reports catalog coverage', () => {
    const catalogMigration = readFileSync(path.resolve(process.cwd(), 'supabase/migrations/0015_catalog_selection_and_coverage.sql'), 'utf8');
    expect(catalogMigration).toContain("p_provider = 'all' or s.provider = p_provider");
    expect(catalogMigration).toContain('group by s.provider, s.provider_player_id');
    expect(catalogMigration).toContain('order by random()');
    expect(catalogMigration).toContain('jsonb_array_elements_text(c.accepted_answers)');
    expect(catalogMigration).toContain('get_player_catalog_coverage');
  });

  it('only verifies images from supported HTTPS providers with image content types', async () => {
    expect(isAllowedImageUrl('https://img.a.transfermarkt.technology/player/1.jpg')).toBe(true);
    expect(isAllowedImageUrl('https://attacker.example/player.jpg')).toBe(false);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), { status: 200, headers: { 'content-type': 'image/png', 'content-length': '8' } })));
    await expect(verifyImageUrl('https://media.api-sports.io/football/players/1.png')).resolves.toBe(true);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 200, headers: { 'content-type': 'text/html' } })));
    await expect(verifyImageUrl('https://media.api-sports.io/football/players/1.png')).resolves.toBe(false);
  });

  it('passes every stored normalized name token to answer validation', () => {
    expect(isAnswerCorrect(' Kylian Mbappé ', ['kylian mbappe'])).toBe(true);
    expect(isAnswerCorrect('doue', ['guela doue', 'guela', 'doue'])).toBe(true);
    const migration = readFileSync(path.resolve(process.cwd(), 'supabase/migrations/0018_single_name_acceptance.sql'), 'utf8');
    expect(migration).toContain('jsonb_array_elements_text(c.accepted_answers)');
    expect(migration).not.toContain('ac.owners = 1');
  });

  it('resolves overdue turns independently and safely through the existing timeout RPC', () => {
    const migration = readFileSync(path.resolve(process.cwd(), 'supabase/migrations/0014_health_and_timeout_sweeper.sql'), 'utf8');
    expect(migration).toContain('for update skip locked');
    expect(migration).toContain('public.claim_timeout_atomic');
    expect(migration).toContain('expire-overdue-football-matches');
    expect(migration).toContain('public.health_check()');
  });

  it('publishes only safe match-change signals and provides a bounded image warmup query', () => {
    const migration = readFileSync(path.resolve(process.cwd(), 'supabase/migrations/0019_match_signals_and_image_warmup.sql'), 'utf8');
    expect(migration).toContain('public.match_change_signals');
    expect(migration).toContain('supabase_realtime add table public.match_change_signals');
    expect(migration).toContain('public.get_image_warmup_candidates');
    expect(migration).toContain('least(p_limit, 500)');
    expect(migration).not.toContain('current_accepted_answers');
  });

  it('allows requests up to the configured rate limit', () => {
    expect(evaluateRateLimit({ count: 10, limit: 10, expiresAt: 61_000, now: 60_000 })).toEqual({
      allowed: true,
      retryAfterSeconds: 0,
    });
  });

  it('rejects requests over the limit with a bounded retry interval', () => {
    expect(evaluateRateLimit({ count: 11, limit: 10, expiresAt: 62_500, now: 60_000 })).toEqual({
      allowed: false,
      retryAfterSeconds: 3,
    });
  });

  it('never returns a zero-second retry interval after expiry', () => {
    expect(evaluateRateLimit({ count: 11, limit: 10, expiresAt: 60_000, now: 61_000 })).toEqual({
      allowed: false,
      retryAfterSeconds: 1,
    });
  });
});
