import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { reprocessBatchFromStorage } from '../src/lib/tomsIngestService.ts';
import {
  computeDashboardAnalytics,
  fetchMeterReadingsPaginated,
  fetchWalkaroundLogsBySitePaginated,
} from '../src/lib/txAnalyticsService.ts';

function loadEnvFile(envPath: string): Record<string, string> {
  const result: Record<string, string> = {};
  if (!fs.existsSync(envPath)) return result;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    const val = line.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
    result[key] = val;
  }
  return result;
}

async function main() {
  const targetSite = (process.argv[2] || 'TX-BDL-001').toUpperCase();
  const env = loadEnvFile(path.resolve(process.cwd(), '.env'));
  const url = process.env.VITE_SUPABASE_URL || env.VITE_SUPABASE_URL;
  const anonKey = process.env.VITE_SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY;

  if (!url || !anonKey) {
    console.error('VITE_SUPABASE_URL atau VITE_SUPABASE_ANON_KEY tidak ditemukan di .env');
    process.exit(1);
  }

  const supabase = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  console.log(`Mencari batch di upload_batches untuk site ${targetSite}...`);
  const { data: batches, error } = await supabase
    .from('upload_batches')
    .select('id, site_code, period_month, file_name, storage_path, status')
    .eq('site_code', targetSite)
    .order('period_month', { ascending: false });

  if (error) {
    console.error('Gagal mengambil daftar batch:', error.message);
    process.exit(1);
  }

  if (!batches || batches.length === 0) {
    console.log(`Tidak ada batch ditemukan untuk ${targetSite}.`);
    process.exit(0);
  }

  for (const b of batches) {
    console.log(`\n=== Re-sync ${b.site_code} (${b.period_month}) | ${b.storage_path} ===`);
    const res = await reprocessBatchFromStorage(supabase, b.id, {
      onProgress: (ev) => console.log(`  [${ev.stage}] ${ev.detail}`),
    });

    console.log(
      `Hasil: status=${res.status}, city=${res.cityName}, isSfn=${res.isSfn}, rows=${res.totalRows}, readings=${res.totalReadings}, eqBlocks=${res.equipmentBlocks.length}`
    );
    for (const eq of res.equipmentBlocks) {
      console.log(
        `  - ${eq.eqCode} · ${eq.deviceModel} [${eq.equipmentType}] (${eq.parameters.length} kolom): ${eq.parameters.join(', ')}`
      );
    }
    if (res.warnings.length > 0) {
      console.log('  Warnings:', res.warnings);
    }
    if (res.errorMessage) {
      console.error('  ERROR:', res.errorMessage);
    }

    // Verifikasi hasil analisa langsung dari Supabase setelah re-sync
    const [readings, walkaroundMap] = await Promise.all([
      fetchMeterReadingsPaginated(supabase, {
        periodMonth: res.periodMonth,
        siteCodes: [res.siteCode],
      }),
      fetchWalkaroundLogsBySitePaginated(supabase, {
        periodMonth: res.periodMonth,
        siteCodes: [res.siteCode],
      }),
    ]);

    const analytics = computeDashboardAnalytics({
      periodMonth: res.periodMonth,
      previousMonth: null,
      sites: [{ site_code: res.siteCode, city_name: res.cityName, is_sfn: res.isSfn }],
      readings,
      walkaroundCountBySite: walkaroundMap,
      categoryFilter: 'ALL',
      equipmentKeyFilter: 'ALL',
    });

    const siteRec = analytics.siteRecommendations[0];
    console.log('  Analisa Pasca Re-sync:', {
      healthStatus: siteRec?.healthStatus,
      walkaroundLogs: analytics.kpi.walkaroundLogs,
      cnAvg: analytics.kpi.cnAvg,
      cnMin: analytics.kpi.cnMin,
      cnMax: analytics.kpi.cnMax,
      signalQualityAvg: analytics.kpi.signalQualityAvg,
      totalUnlock: analytics.kpi.totalUnlock,
      totalEncoderAlarm: analytics.kpi.totalEncoderAlarm,
      totalVideoAudioNok: analytics.kpi.totalVideoAudioNok,
      totalBitrateAnomalies: analytics.kpi.totalBitrateAnomalies,
      totalAnomalies: analytics.anomalies.length,
    });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
