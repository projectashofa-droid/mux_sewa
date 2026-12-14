import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';

function loadEnv(envPath) {
  const out = {};
  for (const raw of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i === -1) continue;
    out[line.slice(0, i).trim()] = line.slice(i + 1).trim().replace(/^["']|["']$/g, '');
  }
  return out;
}

const EXACT_MAP = {
  'TX-PLK-001': { city: 'Palangkaraya 1', sfn: false },
  'TX-PLK-002': { city: 'Palangkaraya 2', sfn: false },
  'TX-PTK-001': { city: 'Pontianak 1', sfn: false },
  'TX-PTK-002': { city: 'Pontianak 2', sfn: false },
};

const PREFIX_MAP = {
  BDL: { city: 'Bandar Lampung', sfn: false },
  BKT: { city: 'Bukittinggi', sfn: true },
  CLG: { city: 'Cilegon', sfn: false },
  DPS: { city: 'Denpasar', sfn: false },
  JBI: { city: 'Jambi', sfn: false },
  KND: { city: 'Kendari', sfn: false },
  KRS: { city: 'Karangasem', sfn: true },
  KTK: { city: 'Kualatungkal', sfn: false },
  MND: { city: 'Manado', sfn: false },
  MNK: { city: 'Manokwari', sfn: false },
  MRK: { city: 'Merauke', sfn: false },
  MTR: { city: 'Mataram', sfn: false },
  PDG: { city: 'Padang', sfn: false },
  PKB: { city: 'Pekanbaru', sfn: false },
  PLK: { city: 'Palangkaraya 1', sfn: false },
  PMS: { city: 'Pematang Siantar', sfn: false },
  PNN: { city: 'Painan', sfn: false },
  PTK: { city: 'Pontianak 1', sfn: false },
  SGR: { city: 'Singaraja', sfn: true },
  SLK: { city: 'Solok', sfn: true },
  SOE: { city: 'Soe', sfn: false },
  TRT: { city: 'Ternate', sfn: false },
};

const env = loadEnv(path.resolve(process.cwd(), '.env'));
const supabase = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const { data: sites, error } = await supabase
  .from('tx_sites')
  .select('site_code, city_name, is_sfn')
  .order('site_code');

if (error) {
  console.error('Error fetch tx_sites:', error.message);
  process.exit(1);
}

let updated = 0;
for (const site of sites ?? []) {
  const upper = site.site_code.toUpperCase();
  const prefix = upper.split('-')[1];
  const mapped = EXACT_MAP[upper] ?? PREFIX_MAP[prefix];
  if (!mapped) {
    console.log(`SKIP (tidak ada di map): ${site.site_code} (${site.city_name})`);
    continue;
  }

  const nextSfn = mapped.sfn ? true : site.is_sfn;
  const nextTitle = `${upper} · ${mapped.city}${nextSfn ? ' (SFN)' : ''}`;

  if (site.city_name !== mapped.city || site.is_sfn !== nextSfn) {
    const { error: updErr } = await supabase
      .from('tx_sites')
      .update({
        city_name: mapped.city,
        is_sfn: nextSfn,
        raw_header_title: nextTitle,
      })
      .eq('site_code', site.site_code);

    if (updErr) {
      console.error(`ERROR update ${site.site_code}:`, updErr.message);
    } else {
      console.log(`UPDATED: ${site.site_code}: "${site.city_name}" -> "${mapped.city}"${nextSfn ? ' (SFN)' : ''}`);
      updated++;
    }
  } else {
    console.log(`OK: ${site.site_code} -> ${site.city_name}${site.is_sfn ? ' (SFN)' : ''}`);
  }
}

console.log(`\nSelesai! Total diupdate: ${updated} dari ${sites?.length ?? 0} site.`);
