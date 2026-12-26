import { z } from 'zod';

const serverEnvSchema = z.object({
  SUPABASE_URL: z.string().url(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  API_FOOTBALL_KEY: z.string().min(1).optional(),
  RATE_LIMIT_SECRET: z.string().min(32).optional(),
  ADMIN_BACKFILL_SECRET: z.string().min(32).optional(),
  CRON_SECRET: z.string().min(32).optional(),
  PLAYER_CATALOG_PROVIDER: z.enum(['all', 'transfermarkt', 'api-football']).default('all'),
  APP_IMAGE_CACHE_MAX_BYTES: z.coerce.number().int().positive().default(524_288_000),
  APP_TURN_SECONDS: z.coerce.number().int().min(5).max(120).default(30),
  API_FOOTBALL_DAILY_LIMIT: z.coerce.number().int().min(1).max(100000).default(100),
  API_FOOTBALL_DAILY_SAFETY_BUFFER: z.coerce.number().int().min(0).max(1000).default(5),
}).superRefine((env, ctx) => {
  const secrets = [env.RATE_LIMIT_SECRET, env.ADMIN_BACKFILL_SECRET, env.CRON_SECRET].filter((secret): secret is string => Boolean(secret));
  if (new Set(secrets).size !== secrets.length) {
    ctx.addIssue({ code: 'custom', path: ['RATE_LIMIT_SECRET'], message: 'Rate-limit, backfill, and cron secrets must be distinct' });
  }
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

let cached: ServerEnv | null = null;

export function getEnv(): ServerEnv {
  if (cached) return cached;
  const parsed = serverEnvSchema.safeParse({
    SUPABASE_URL: process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    API_FOOTBALL_KEY: process.env.API_FOOTBALL_KEY,
    RATE_LIMIT_SECRET: process.env.RATE_LIMIT_SECRET,
    ADMIN_BACKFILL_SECRET: process.env.ADMIN_BACKFILL_SECRET,
    CRON_SECRET: process.env.CRON_SECRET,
    PLAYER_CATALOG_PROVIDER: process.env.PLAYER_CATALOG_PROVIDER,
    APP_IMAGE_CACHE_MAX_BYTES: process.env.APP_IMAGE_CACHE_MAX_BYTES,
    APP_TURN_SECONDS: process.env.APP_TURN_SECONDS,
    API_FOOTBALL_DAILY_LIMIT: process.env.API_FOOTBALL_DAILY_LIMIT,
    API_FOOTBALL_DAILY_SAFETY_BUFFER: process.env.API_FOOTBALL_DAILY_SAFETY_BUFFER,
  });
  if (!parsed.success) {
    const message = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid server environment: ${message}`);
  }
  cached = parsed.data;
  return cached;
}

export function getTurnSeconds(): number {
  return getEnv().APP_TURN_SECONDS;
}

export function getApiFootballKey(): string {
  const key = getEnv().API_FOOTBALL_KEY?.trim();
  if (!key) throw new Error('API_FOOTBALL_KEY is required only for API-Football imports');
  return key;
}

export function getPlayerCatalogProvider(): 'all' | 'transfermarkt' | 'api-football' {
  return getEnv().PLAYER_CATALOG_PROVIDER;
}
