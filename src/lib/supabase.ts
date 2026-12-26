import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let client: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient | null {
  const url = (import.meta.env.VITE_SUPABASE_URL || __CLIENT_SUPABASE_URL__ || '').trim();
  const key = (import.meta.env.VITE_SUPABASE_ANON_KEY || __CLIENT_SUPABASE_ANON_KEY__ || '').trim();
  if (!url || !key) return null;
  if (client) return client;
  client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return client;
}
