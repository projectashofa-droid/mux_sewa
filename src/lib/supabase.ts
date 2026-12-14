import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export const DEFAULT_SUPABASE_URL = 'https://dqdffbgxusdmsuhjcqxr.supabase.co';
export const TOMS_STORAGE_BUCKET = 'toms-logsheets';

const STORAGE_KEY_URL = 'toms_supabase_url';
const STORAGE_KEY_ANON = 'toms_supabase_anon_key';

export interface SupabaseConfig {
  url: string;
  anonKey: string;
}

export function getSupabaseConfig(): SupabaseConfig {
  const envUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const envAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

  const savedUrl =
    typeof window !== 'undefined' ? window.localStorage.getItem(STORAGE_KEY_URL) : null;
  const savedAnon =
    typeof window !== 'undefined' ? window.localStorage.getItem(STORAGE_KEY_ANON) : null;

  return {
    url: (savedUrl || envUrl || DEFAULT_SUPABASE_URL).trim(),
    anonKey: (savedAnon || envAnonKey || '').trim(),
  };
}

export function saveSupabaseConfig(config: SupabaseConfig): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(STORAGE_KEY_URL, config.url.trim());
  window.localStorage.setItem(STORAGE_KEY_ANON, config.anonKey.trim());
}

export function createSupabaseClient(override?: Partial<SupabaseConfig>): SupabaseClient {
  const base = getSupabaseConfig();
  const url = (override?.url ?? base.url).trim();
  const anonKey = (override?.anonKey ?? base.anonKey).trim();

  if (!url || !anonKey) {
    throw new Error(
      'Konfigurasi Supabase belum lengkap. Isi VITE_SUPABASE_ANON_KEY di .env atau masukkan Anon Key pada panel konfigurasi.'
    );
  }

  return createClient(url, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}
