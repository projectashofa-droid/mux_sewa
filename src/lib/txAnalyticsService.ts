import type { SupabaseClient } from '@supabase/supabase-js';
import { formatSupabaseError } from './tomsIngestService';
import {
  classifyTomsEquipmentType,
  evaluateMetricSanity,
  inferCityFromSiteCode,
  isKnownSfnSiteCode,
} from './tomsLogsheetParser';

export type EquipmentCategoryFilter = 'ALL' | 'ENCODER' | 'IRD';
export type EquipmentCategory = 'IRD' | 'ENCODER' | 'OTHER';

export interface TxSiteRecord {
  site_code: string;
  city_name: string;
  is_sfn: boolean;
}

export interface RawMeterReadingRow {
  site_code: string;
  period_month: string;
  logged_at: string;
  eq_code: string;
  device_model: string;
  parameter_name: string;
  unit: string | null;
  raw_value?: string | null;
  numeric_value: number | null;
  clean_value?: number | null;
  is_outlier?: boolean | null;
  outlier_reason?: string | null;
  text_value: string | null;
}

export interface OutlierRecord {
  id: string;
  loggedAt: string;
  wibTime: string;
  siteCode: string;
  cityName: string;
  eqCode: string;
  deviceModel: string;
  parameterName: string;
  rawValue: string;
  numericValue: number | null;
  reason: string;
}

export interface FreshnessMetadata {
  lastUploadedAt: string | null;
  sourceFilename: string | null;
  rowCount: number;
  outlierCount: number;
  batchCount: number;
}

export interface EquipmentOption {
  key: string; // `${eqCode}::${deviceModel}`
  label: string; // `${eqCode} · ${deviceModel}`
  eqCode: string;
  deviceModel: string;
  category: EquipmentCategory;
  siteCodes: string[];
}

export interface AnalyticsKpiSummary {
  walkaroundLogs: number;
  cnAvg: number | null;
  cnMedian: number | null;
  cnMin: number | null;
  cnMax: number | null;
  cnSamples: number;
  signalQualityAvg: number | null;
  signalQualityMedian: number | null;
  signalQualityMin: number | null;
  signalQualityMax: number | null;
  signalStrengthAvg: number | null;
  totalUnlock: number; // Input Status = 1
  totalEncoderAlarm: number; // Encoder Status = 2
  totalVideoAudioNok: number; // Video / Audio = 2
  totalBitrateAnomalies: number; // Drop atau lonjakan bitrate
  outlierCount: number;
}

export interface IrdTrendPoint {
  tsLabel: string;
  loggedAt: string;
  cn: number | null;
  signalQuality: number | null;
  signalStrength: number | null;
  programOut: number | null;
}

export interface IrdCnSeriesMeta {
  key: string; // e.g. "IRD-1" (single site) or "TX-BDL-001 IRD-1" (multi site)
  shortLabel: string; // "IRD-1", "IRD-2", ...
  eqCode: string;
  deviceModel: string;
  siteCode: string;
  cnAvg: number | null;
  cnMedian: number | null;
  cnMin: number | null;
  cnMax: number | null;
  samples: number;
}

export interface IrdCnWeeklyPoint {
  weekLabel: string; // "M1", "M2", "M3", "M4"
  weekIndex: number; // 1..4
  [seriesKey: string]: string | number | null;
}

export interface IrdCnTimestampPoint {
  tsLabel: string;
  loggedAt: string;
  [seriesKey: string]: string | number | null;
}

export interface SiteIrdCnChartData {
  siteCode: string;
  series: IrdCnSeriesMeta[];
  weeklyTrend: IrdCnWeeklyPoint[];
}

export interface EncoderBitratePoint {
  tsLabel: string;
  loggedAt: string;
  [seriesKey: string]: string | number | null;
}

export interface EncoderEventPoint {
  dateLabel: string;
  unlock: number;
  encoderAlarm: number;
  videoAudioNok: number;
  bitrateAnomaly: number;
}

export interface AnomalyRecord {
  id: string;
  loggedAt: string;
  wibTime: string;
  siteCode: string;
  cityName: string;
  eqCode: string;
  deviceModel: string;
  category: EquipmentCategory;
  parameterName: string;
  valueDisplay: string;
  anomalyType:
    | 'Unlock'
    | 'Encoder Alarm'
    | 'Video/Audio Nok'
    | 'C/N Rendah'
    | 'Signal Quality Rendah'
    | 'Bitrate Drop/Lonjakan';
  severity: 'critical' | 'warning';
  note: string;
}

export interface SiteRecommendation {
  siteCode: string;
  cityName: string;
  isSfn: boolean;
  walkaroundCount: number;
  cnAvg: number | null;
  cnMin: number | null;
  signalQualityAvg: number | null;
  unlockCount: number;
  alarmCount: number;
  videoAudioNokCount: number;
  bitrateAnomalyCount: number;
  healthStatus: 'normal' | 'warning' | 'critical';
  recommendations: string[];
}

export interface DashboardAnalyticsResult {
  periodMonth: string;
  includeOutliers: boolean;
  kpi: AnalyticsKpiSummary;
  irdTrend: IrdTrendPoint[];
  irdCnSeries: IrdCnSeriesMeta[];
  irdCnWeeklyTrend: IrdCnWeeklyPoint[];
  irdCnTimestampTrend: IrdCnTimestampPoint[];
  irdCnBySite: Record<string, SiteIrdCnChartData>;
  encoderBitrateTrend: EncoderBitratePoint[];
  bitrateSeriesKeys: string[];
  encoderEventTrend: EncoderEventPoint[];
  anomalies: AnomalyRecord[];
  outliers: OutlierRecord[];
  siteRecommendations: SiteRecommendation[];
  equipmentOptions: EquipmentOption[];
  totalReadingsLoaded: number;
}

const PAD2 = (n: number) => String(n).padStart(2, '0');

function getWibWeekIndex(iso: string): number {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 1;
  const wib = new Date(d.getTime() + 7 * 60 * 60 * 1000);
  const day = wib.getUTCDate();
  return Math.min(4, Math.max(1, Math.ceil(day / 7)));
}

export function formatWibDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  // Konversi ke WIB (+07:00)
  const wib = new Date(d.getTime() + 7 * 60 * 60 * 1000);
  const dd = PAD2(wib.getUTCDate());
  const mm = PAD2(wib.getUTCMonth() + 1);
  const yy = wib.getUTCFullYear();
  const hh = PAD2(wib.getUTCHours());
  const mi = PAD2(wib.getUTCMinutes());
  return `${dd}/${mm}/${yy} ${hh}:${mi}`;
}

export function formatWibShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const wib = new Date(d.getTime() + 7 * 60 * 60 * 1000);
  return `${PAD2(wib.getUTCDate())}/${PAD2(wib.getUTCMonth() + 1)} ${PAD2(wib.getUTCHours())}:${PAD2(wib.getUTCMinutes())}`;
}

export function formatWibDateOnly(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  const wib = new Date(d.getTime() + 7 * 60 * 60 * 1000);
  return `${wib.getUTCFullYear()}-${PAD2(wib.getUTCMonth() + 1)}-${PAD2(wib.getUTCDate())}`;
}

/**
 * Mengklasifikasikan perangkat ke kategori IRD, ENCODER, atau OTHER berdasarkan
 * eq_code, device_model, dan parameter yang dimiliki.
 */
export function classifyEquipmentCategory(
  eqCode: string,
  deviceModel: string,
  parameterNames: string[]
): EquipmentCategory {
  const byModel = classifyTomsEquipmentType(eqCode, deviceModel);
  if (byModel === 'IRD') return 'IRD';
  if (byModel === 'ENCODER') return 'ENCODER';

  const paramsJoined = parameterNames.join(' | ').toLowerCase();
  const hasIrdParams =
    /\b(?:c\/n|cn|signal\s*quality|signal\s*strength|program\s*out|eb\/n0|lnb|rf\s*level)\b/i.test(
      paramsJoined
    );
  const hasEncoderParams =
    /\b(?:encoder\s*status|bitrate|bit\s*rate|video|audio|pcr|pid)\b/i.test(paramsJoined);

  if (hasIrdParams && !hasEncoderParams) return 'IRD';
  if (hasEncoderParams && !hasIrdParams) return 'ENCODER';
  if (hasIrdParams) return 'IRD';
  if (hasEncoderParams) return 'ENCODER';

  return 'OTHER';
}

function isCnParam(param: string): boolean {
  return /\b(?:c\s*\/\s*n|cn|c\/n\s*margin|mer)\b/i.test(param) && !/cn\s*lock/i.test(param);
}

function isSignalQualityParam(param: string): boolean {
  return /signal\s*quality|sig\.?\s*qual|kualitas\s*sinyal|sq\b/i.test(param);
}

function isSignalStrengthParam(param: string): boolean {
  return /signal\s*strength|sig\.?\s*str|kekuatan\s*sinyal|rf\s*level|signal\s*level/i.test(param);
}

function isProgramOutParam(param: string): boolean {
  return /program\s*out|prog\.?\s*out|service\s*out/i.test(param);
}

function isInputStatusParam(param: string): boolean {
  return /input(?:[-_\s]*\d+)?\s*status|lock\s*status|tuner\s*status|signal\s*lock/i.test(param);
}

function isEncoderStatusParam(param: string): boolean {
  return /encoder\s*status|enc\.?\s*status|alarm\s*status/i.test(param);
}

function isVideoAudioParam(param: string): boolean {
  return (
    /(?:video|audio)(?:[-_\s]*\d*)?\s*(?:quality|status|ok|nok|lock|presence|state)?/i.test(param) &&
    !/bitrate|bit\s*rate|pid|delay|level|volume/i.test(param)
  );
}

function isBitrateParam(param: string): boolean {
  return /bitrate|bit\s*rate|rate\s*\(?(?:kbps|mbps|bps)/i.test(param);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function computeMedian(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/**
 * Mengambil seluruh daftar site TX & daftar bulan tersedia dari Supabase.
 */
export async function fetchAnalyticsMetadata(supabase: SupabaseClient): Promise<{
  sites: TxSiteRecord[];
  months: string[];
}> {
  const [{ data: siteRows, error: siteErr }, { data: batchRows, error: batchErr }] =
    await Promise.all([
      supabase.from('tx_sites').select('site_code, city_name, is_sfn').order('site_code'),
      supabase.from('upload_batches').select('period_month').order('period_month', { ascending: false }),
    ]);

  if (siteErr) throw new Error(`[tx_sites.select] ${formatSupabaseError(siteErr)}`);
  if (batchErr) throw new Error(`[upload_batches.select] ${formatSupabaseError(batchErr)}`);

  const months = Array.from(
    new Set((batchRows ?? []).map((b) => b.period_month as string).filter(Boolean))
  ).sort().reverse();

  const normalizedSites: TxSiteRecord[] = ((siteRows ?? []) as TxSiteRecord[]).map((s) => {
    const inferred = inferCityFromSiteCode(s.site_code);
    const city =
      !s.city_name || /^unknown/i.test(s.city_name.trim()) ? inferred : s.city_name;
    return {
      ...s,
      city_name: city,
      is_sfn: s.is_sfn || isKnownSfnSiteCode(s.site_code),
    };
  });

  return {
    sites: normalizedSites,
    months,
  };
}

/**
 * Mengambil seluruh meter_readings untuk 1 bulan dengan paginasi .range() (1000 baris/halaman)
 * agar tidak terpotong batas 1.000 baris PostgREST.
 */
export async function fetchMeterReadingsPaginated(
  supabase: SupabaseClient,
  options: {
    periodMonth: string;
    siteCodes?: string[];
    onProgress?: (loaded: number) => void;
  }
): Promise<RawMeterReadingRow[]> {
  const pageSize = 1000;
  const allRows: RawMeterReadingRow[] = [];
  let from = 0;
  let useExtendedCols = true;

  const fullCols =
    'site_code, period_month, logged_at, eq_code, device_model, parameter_name, unit, raw_value, numeric_value, clean_value, is_outlier, outlier_reason, text_value';
  const baseCols =
    'site_code, period_month, logged_at, eq_code, device_model, parameter_name, unit, numeric_value, text_value';

  while (true) {
    let query = supabase
      .from('meter_readings')
      .select(useExtendedCols ? fullCols : baseCols)
      .eq('period_month', options.periodMonth)
      .order('logged_at', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + pageSize - 1);

    if (options.siteCodes && options.siteCodes.length > 0) {
      query = query.in('site_code', options.siteCodes);
    }

    const { data, error } = await query;
    if (error) {
      const errText = `${error.message ?? ''} ${error.code ?? ''}`;
      if (useExtendedCols && (error.code === '42703' || /column|schema cache/i.test(errText))) {
        useExtendedCols = false;
        continue;
      }
      throw new Error(`[meter_readings.select range ${from}] ${formatSupabaseError(error)}`);
    }

    const page = (data ?? []) as unknown as RawMeterReadingRow[];
    allRows.push(...page);
    options.onProgress?.(allRows.length);

    if (page.length < pageSize) break;
    from += pageSize;
  }

  return allRows;
}

/**
 * Mengambil metadata kesegaran data (last_uploaded_at, source_filename, row_count, outlier_count)
 * dari upload_batches untuk filter periode & site aktif.
 */
export async function fetchBatchFreshness(
  supabase: SupabaseClient,
  options: {
    periodMonth: string;
    siteCodes?: string[];
  }
): Promise<FreshnessMetadata> {
  const buildQuery = (withOutlierCol: boolean) => {
    let q = supabase
      .from('upload_batches')
      .select(
        withOutlierCol
          ? 'file_name, uploaded_at, processed_at, total_rows, outlier_count'
          : 'file_name, uploaded_at, processed_at, total_rows'
      )
      .eq('period_month', options.periodMonth)
      .order('uploaded_at', { ascending: false });
    if (options.siteCodes && options.siteCodes.length > 0) {
      q = q.in('site_code', options.siteCodes);
    }
    return q;
  };

  let { data, error } = await buildQuery(true);
  if (error && (error.code === '42703' || /column|schema cache/i.test(error.message ?? ''))) {
    const fallback = await buildQuery(false);
    data = fallback.data;
    error = fallback.error;
  }

  if (error || !data || data.length === 0) {
    return {
      lastUploadedAt: null,
      sourceFilename: null,
      rowCount: 0,
      outlierCount: 0,
      batchCount: 0,
    };
  }

  const rows = data as unknown as Array<{
    file_name: string;
    uploaded_at: string | null;
    processed_at: string | null;
    total_rows: number | null;
    outlier_count?: number | null;
  }>;

  const latest = rows[0];
  let rowCount = 0;
  let outlierCount = 0;
  for (const r of rows) {
    rowCount += r.total_rows ?? 0;
    outlierCount += r.outlier_count ?? 0;
  }

  return {
    lastUploadedAt: latest.processed_at ?? latest.uploaded_at ?? null,
    sourceFilename:
      rows.length === 1 ? latest.file_name : `${latest.file_name} (+${rows.length - 1} file)`,
    rowCount,
    outlierCount,
    batchCount: rows.length,
  };
}

/**
 * Mengambil jumlah walkaround_logs per site_code pada 1 bulan (menggunakan paginasi).
 */
export async function fetchWalkaroundLogsBySitePaginated(
  supabase: SupabaseClient,
  options: {
    periodMonth: string;
    siteCodes?: string[];
  }
): Promise<Map<string, number>> {
  const pageSize = 1000;
  const countBySite = new Map<string, number>();
  let from = 0;

  while (true) {
    let query = supabase
      .from('walkaround_logs')
      .select('site_code')
      .eq('period_month', options.periodMonth)
      .order('id', { ascending: true })
      .range(from, from + pageSize - 1);

    if (options.siteCodes && options.siteCodes.length > 0) {
      query = query.in('site_code', options.siteCodes);
    }

    const { data, error } = await query;
    if (error) {
      throw new Error(`[walkaround_logs.select range ${from}] ${formatSupabaseError(error)}`);
    }

    const page = (data ?? []) as { site_code: string }[];
    for (const row of page) {
      countBySite.set(row.site_code, (countBySite.get(row.site_code) ?? 0) + 1);
    }

    if (page.length < pageSize) break;
    from += pageSize;
  }

  return countBySite;
}

/**
 * Menghitung KPI, tren IRD & Encoder, daftar anomali, dan rekomendasi teknis otomatis per site.
 */
export function computeDashboardAnalytics(params: {
  periodMonth: string;
  sites: TxSiteRecord[];
  readings: RawMeterReadingRow[];
  walkaroundCountBySite: Map<string, number>;
  categoryFilter: EquipmentCategoryFilter;
  equipmentKeyFilter: string;
  includeOutliers?: boolean;
}): DashboardAnalyticsResult {
  const {
    periodMonth,
    sites,
    readings,
    walkaroundCountBySite,
    categoryFilter,
    equipmentKeyFilter,
    includeOutliers = false,
  } = params;

  const siteMap = new Map<string, TxSiteRecord>();
  for (const s of sites) {
    siteMap.set(s.site_code, s);
  }

  // 1. Katalog perangkat & klasifikasi kategori (IRD / ENCODER / OTHER)
  const eqParamsMap = new Map<string, { eqCode: string; deviceModel: string; params: Set<string>; sites: Set<string> }>();
  for (const r of readings) {
    const key = `${r.eq_code}::${r.device_model}`;
    let entry = eqParamsMap.get(key);
    if (!entry) {
      entry = {
        eqCode: r.eq_code,
        deviceModel: r.device_model,
        params: new Set(),
        sites: new Set(),
      };
      eqParamsMap.set(key, entry);
    }
    entry.params.add(r.parameter_name);
    entry.sites.add(r.site_code);
  }

  const eqCategoryMap = new Map<string, EquipmentCategory>();
  const equipmentOptions: EquipmentOption[] = [];
  for (const [key, entry] of eqParamsMap.entries()) {
    const category = classifyEquipmentCategory(
      entry.eqCode,
      entry.deviceModel,
      Array.from(entry.params)
    );
    eqCategoryMap.set(key, category);
    equipmentOptions.push({
      key,
      label: entry.deviceModel ? `${entry.eqCode} · ${entry.deviceModel}` : entry.eqCode,
      eqCode: entry.eqCode,
      deviceModel: entry.deviceModel,
      category,
      siteCodes: Array.from(entry.sites).sort(),
    });
  }
  equipmentOptions.sort((a, b) => a.label.localeCompare(b.label));

  // Filter reading berdasarkan kategori & perangkat terpilih
  const filterReadings = (rows: RawMeterReadingRow[]) =>
    rows.filter((r) => {
      const key = `${r.eq_code}::${r.device_model}`;
      const cat = eqCategoryMap.get(key) ?? 'OTHER';
      if (categoryFilter !== 'ALL' && cat !== categoryFilter) return false;
      if (equipmentKeyFilter !== 'ALL' && key !== equipmentKeyFilter) return false;
      return true;
    });

  const activeReadings = filterReadings(readings);

  // Helper agregasi 1 periode
  const aggregatePeriod = (
    rows: RawMeterReadingRow[],
    walkaroundMap: Map<string, number>,
    collectDetails: boolean
  ) => {
    let cnSum = 0;
    let cnCount = 0;
    let cnMin: number | null = null;
    let cnMax: number | null = null;
    const cnValues: number[] = [];

    let sqSum = 0;
    let sqCount = 0;
    let sqMin: number | null = null;
    let sqMax: number | null = null;
    const sqValues: number[] = [];

    let ssSum = 0;
    let ssCount = 0;

    let totalUnlock = 0;
    let totalEncoderAlarm = 0;
    let totalVideoAudioNok = 0;
    let totalBitrateAnomalies = 0;
    let outlierCount = 0;
    const outliers: OutlierRecord[] = [];

    // Pre-evaluasi sanity per baris agar konsisten dengan DB maupun data lama sebelum migrasi
    const resolveSanity = (r: RawMeterReadingRow) => {
      if (typeof r.is_outlier === 'boolean') {
        return {
          isOutlier: r.is_outlier,
          reason: r.outlier_reason ?? null,
          effectiveVal: includeOutliers
            ? r.numeric_value
            : r.is_outlier
              ? null
              : (r.clean_value ?? r.numeric_value),
        };
      }
      const sanity = evaluateMetricSanity(r.parameter_name, r.numeric_value, r.unit);
      return {
        isOutlier: sanity.isOutlier,
        reason: sanity.outlierReason,
        effectiveVal: includeOutliers ? r.numeric_value : sanity.cleanValue,
      };
    };

    // Hitung baseline median bitrate per (site_code, eq_code, parameter_name) untuk deteksi drop/lonjakan
    const bitrateSamplesBySeries = new Map<string, number[]>();
    for (const r of rows) {
      const { effectiveVal } = resolveSanity(r);
      if (effectiveVal !== null && isBitrateParam(r.parameter_name) && effectiveVal > 0) {
        const sKey = `${r.site_code}::${r.eq_code}::${r.parameter_name}`;
        const arr = bitrateSamplesBySeries.get(sKey) ?? [];
        arr.push(effectiveVal);
        bitrateSamplesBySeries.set(sKey, arr);
      }
    }
    const bitrateBaseline = new Map<string, number>();
    for (const [sKey, arr] of bitrateSamplesBySeries.entries()) {
      bitrateBaseline.set(sKey, computeMedian(arr));
    }

    const irdBucket = new Map<
      string,
      {
        loggedAt: string;
        cnSum: number;
        cnN: number;
        sqSum: number;
        sqN: number;
        ssSum: number;
        ssN: number;
        poSum: number;
        poN: number;
      }
    >();

    // Per-unit IRD C/N collector: siteCode::eqCode -> stats, weekly buckets (M1..M4), timestamp buckets
    const irdCnUnitMap = new Map<
      string,
      {
        siteCode: string;
        eqCode: string;
        deviceModel: string;
        values: number[];
        byWeek: Map<number, { sum: number; n: number }>;
        byTs: Map<string, { sum: number; n: number }>;
      }
    >();
    const allIrdCnTimestamps = new Set<string>();

    const bitrateBucket = new Map<string, { loggedAt: string; values: Map<string, { sum: number; n: number }> }>();
    const bitrateSeriesSet = new Set<string>();

    const eventByDate = new Map<
      string,
      { unlock: number; encoderAlarm: number; videoAudioNok: number; bitrateAnomaly: number }
    >();

    const anomalies: AnomalyRecord[] = [];
    const siteStats = new Map<
      string,
      {
        cnSum: number;
        cnN: number;
        cnMin: number | null;
        sqSum: number;
        sqN: number;
        unlock: number;
        alarm: number;
        vaNok: number;
        bitrateAnom: number;
      }
    >();

    const ensureSiteStat = (siteCode: string) => {
      let s = siteStats.get(siteCode);
      if (!s) {
        s = {
          cnSum: 0,
          cnN: 0,
          cnMin: null,
          sqSum: 0,
          sqN: 0,
          unlock: 0,
          alarm: 0,
          vaNok: 0,
          bitrateAnom: 0,
        };
        siteStats.set(siteCode, s);
      }
      return s;
    };

    const ensureDateEvent = (dateLabel: string) => {
      let ev = eventByDate.get(dateLabel);
      if (!ev) {
        ev = { unlock: 0, encoderAlarm: 0, videoAudioNok: 0, bitrateAnomaly: 0 };
        eventByDate.set(dateLabel, ev);
      }
      return ev;
    };

    for (let idx = 0; idx < rows.length; idx++) {
      const r = rows[idx];
      const eqKey = `${r.eq_code}::${r.device_model}`;
      const cat = eqCategoryMap.get(eqKey) ?? 'OTHER';
      const siteInfo = siteMap.get(r.site_code);
      const cityName = siteInfo?.city_name ?? 'Unknown';
      const sanity = resolveSanity(r);
      const val = sanity.effectiveVal;
      const dateLabel = formatWibDateOnly(r.logged_at);
      const sStat = ensureSiteStat(r.site_code);

      if (sanity.isOutlier) {
        outlierCount += 1;
        if (collectDetails) {
          outliers.push({
            id: `out-${idx}`,
            loggedAt: r.logged_at,
            wibTime: formatWibDateTime(r.logged_at),
            siteCode: r.site_code,
            cityName,
            eqCode: r.eq_code,
            deviceModel: r.device_model,
            parameterName: r.parameter_name,
            rawValue:
              r.raw_value ??
              (r.numeric_value !== null ? String(r.numeric_value) : (r.text_value ?? '-')),
            numericValue: r.numeric_value,
            reason: sanity.reason ?? 'Nilai di luar rentang wajar parameter',
          });
        }
        if (!includeOutliers) {
          continue;
        }
      }

      // 1. C/N (dB)
      if (val !== null && isCnParam(r.parameter_name)) {
        cnSum += val;
        cnCount += 1;
        cnValues.push(val);
        cnMin = cnMin === null ? val : Math.min(cnMin, val);
        cnMax = cnMax === null ? val : Math.max(cnMax, val);

        sStat.cnSum += val;
        sStat.cnN += 1;
        sStat.cnMin = sStat.cnMin === null ? val : Math.min(sStat.cnMin, val);

        if (collectDetails) {
          const b = irdBucket.get(r.logged_at) ?? {
            loggedAt: r.logged_at,
            cnSum: 0,
            cnN: 0,
            sqSum: 0,
            sqN: 0,
            ssSum: 0,
            ssN: 0,
            poSum: 0,
            poN: 0,
          };
          b.cnSum += val;
          b.cnN += 1;
          irdBucket.set(r.logged_at, b);

          // Kumpulkan C/N per unit IRD (IRD-1, IRD-2, IRD-3, IRD-4...)
          const unitId = `${r.site_code}::${r.eq_code}`;
          let uEntry = irdCnUnitMap.get(unitId);
          if (!uEntry) {
            uEntry = {
              siteCode: r.site_code,
              eqCode: r.eq_code,
              deviceModel: r.device_model,
              values: [],
              byWeek: new Map(),
              byTs: new Map(),
            };
            irdCnUnitMap.set(unitId, uEntry);
          }
          uEntry.values.push(val);
          const wk = getWibWeekIndex(r.logged_at);
          const wkAgg = uEntry.byWeek.get(wk) ?? { sum: 0, n: 0 };
          wkAgg.sum += val;
          wkAgg.n += 1;
          uEntry.byWeek.set(wk, wkAgg);

          const tsAgg = uEntry.byTs.get(r.logged_at) ?? { sum: 0, n: 0 };
          tsAgg.sum += val;
          tsAgg.n += 1;
          uEntry.byTs.set(r.logged_at, tsAgg);
          allIrdCnTimestamps.add(r.logged_at);

          if (val < 10) {
            anomalies.push({
              id: `cn-${idx}`,
              loggedAt: r.logged_at,
              wibTime: formatWibDateTime(r.logged_at),
              siteCode: r.site_code,
              cityName,
              eqCode: r.eq_code,
              deviceModel: r.device_model,
              category: cat,
              parameterName: r.parameter_name,
              valueDisplay: `${round2(val)} dB`,
              anomalyType: 'C/N Rendah',
              severity: val < 8 ? 'critical' : 'warning',
              note: `C/N di bawah ambang 10 dB (${round2(val)} dB).`,
            });
          }
        }
      }

      // 2. Signal Quality (%)
      if (val !== null && isSignalQualityParam(r.parameter_name)) {
        sqSum += val;
        sqCount += 1;
        sqValues.push(val);
        sqMin = sqMin === null ? val : Math.min(sqMin, val);
        sqMax = sqMax === null ? val : Math.max(sqMax, val);

        sStat.sqSum += val;
        sStat.sqN += 1;

        if (collectDetails) {
          const b = irdBucket.get(r.logged_at) ?? {
            loggedAt: r.logged_at,
            cnSum: 0,
            cnN: 0,
            sqSum: 0,
            sqN: 0,
            ssSum: 0,
            ssN: 0,
            poSum: 0,
            poN: 0,
          };
          b.sqSum += val;
          b.sqN += 1;
          irdBucket.set(r.logged_at, b);

          if (val < 60) {
            anomalies.push({
              id: `sq-${idx}`,
              loggedAt: r.logged_at,
              wibTime: formatWibDateTime(r.logged_at),
              siteCode: r.site_code,
              cityName,
              eqCode: r.eq_code,
              deviceModel: r.device_model,
              category: cat,
              parameterName: r.parameter_name,
              valueDisplay: `${round2(val)}%`,
              anomalyType: 'Signal Quality Rendah',
              severity: val < 40 ? 'critical' : 'warning',
              note: `Signal Quality di bawah 60% (${round2(val)}%).`,
            });
          }
        }
      }

      // 3. Signal Strength
      if (val !== null && isSignalStrengthParam(r.parameter_name)) {
        ssSum += val;
        ssCount += 1;

        if (collectDetails) {
          const b = irdBucket.get(r.logged_at) ?? {
            loggedAt: r.logged_at,
            cnSum: 0,
            cnN: 0,
            sqSum: 0,
            sqN: 0,
            ssSum: 0,
            ssN: 0,
            poSum: 0,
            poN: 0,
          };
          b.ssSum += val;
          b.ssN += 1;
          irdBucket.set(r.logged_at, b);
        }
      }

      // 4. Program Out (IRD)
      if (val !== null && isProgramOutParam(r.parameter_name) && collectDetails) {
        const b = irdBucket.get(r.logged_at) ?? {
          loggedAt: r.logged_at,
          cnSum: 0,
          cnN: 0,
          sqSum: 0,
          sqN: 0,
          ssSum: 0,
          ssN: 0,
          poSum: 0,
          poN: 0,
        };
        b.poSum += val;
        b.poN += 1;
        irdBucket.set(r.logged_at, b);
      }

      // 5. Total Unlock (Input Status = 1)
      if (
        isInputStatusParam(r.parameter_name) &&
        (val === 1 || (r.text_value && /\bunlock\b/i.test(r.text_value)))
      ) {
        totalUnlock += 1;
        sStat.unlock += 1;
        if (collectDetails) {
          ensureDateEvent(dateLabel).unlock += 1;
          anomalies.push({
            id: `unlock-${idx}`,
            loggedAt: r.logged_at,
            wibTime: formatWibDateTime(r.logged_at),
            siteCode: r.site_code,
            cityName,
            eqCode: r.eq_code,
            deviceModel: r.device_model,
            category: cat,
            parameterName: r.parameter_name,
            valueDisplay: val !== null ? String(val) : (r.text_value ?? 'Unlock'),
            anomalyType: 'Unlock',
            severity: 'critical',
            note: 'Terdeteksi Input Status = 1 (Unlock / kehilangan lock sinyal).',
          });
        }
      }

      // 6. Total Encoder Alarm (Encoder Status = 2)
      if (
        isEncoderStatusParam(r.parameter_name) &&
        (val === 2 || (r.text_value && /\balarm|fault|error\b/i.test(r.text_value)))
      ) {
        totalEncoderAlarm += 1;
        sStat.alarm += 1;
        if (collectDetails) {
          ensureDateEvent(dateLabel).encoderAlarm += 1;
          anomalies.push({
            id: `alarm-${idx}`,
            loggedAt: r.logged_at,
            wibTime: formatWibDateTime(r.logged_at),
            siteCode: r.site_code,
            cityName,
            eqCode: r.eq_code,
            deviceModel: r.device_model,
            category: cat,
            parameterName: r.parameter_name,
            valueDisplay: val !== null ? String(val) : (r.text_value ?? 'Alarm'),
            anomalyType: 'Encoder Alarm',
            severity: 'critical',
            note: 'Terdeteksi Encoder Status = 2 (Alarm aktif pada perangkat encoder).',
          });
        }
      }

      // 7. Total Video/Audio Nok (= 2)
      if (
        isVideoAudioParam(r.parameter_name) &&
        (val === 2 || (r.text_value && /\bnok|fail|loss\b/i.test(r.text_value)))
      ) {
        totalVideoAudioNok += 1;
        sStat.vaNok += 1;
        if (collectDetails) {
          ensureDateEvent(dateLabel).videoAudioNok += 1;
          anomalies.push({
            id: `vanok-${idx}`,
            loggedAt: r.logged_at,
            wibTime: formatWibDateTime(r.logged_at),
            siteCode: r.site_code,
            cityName,
            eqCode: r.eq_code,
            deviceModel: r.device_model,
            category: cat,
            parameterName: r.parameter_name,
            valueDisplay: val !== null ? String(val) : (r.text_value ?? 'NOK'),
            anomalyType: 'Video/Audio Nok',
            severity: 'critical',
            note: `Status ${r.parameter_name} = 2 (NOK / gangguan input video/audio).`,
          });
        }
      }

      // 8. Bitrate & Drop/Lonjakan Bitrate
      if (val !== null && isBitrateParam(r.parameter_name)) {
        const sKey = `${r.site_code}::${r.eq_code}::${r.parameter_name}`;
        const baseline = bitrateBaseline.get(sKey) ?? 0;

        if (collectDetails) {
          const seriesLabel = r.parameter_name;
          bitrateSeriesSet.add(seriesLabel);
          const b = bitrateBucket.get(r.logged_at) ?? {
            loggedAt: r.logged_at,
            values: new Map(),
          };
          const prev = b.values.get(seriesLabel) ?? { sum: 0, n: 0 };
          prev.sum += val;
          prev.n += 1;
          b.values.set(seriesLabel, prev);
          bitrateBucket.set(r.logged_at, b);
        }

        const isDrop = val <= 0 || (baseline > 0 && val < baseline * 0.75);
        const isSpike = baseline > 0 && val > baseline * 1.25;
        if (isDrop || isSpike) {
          totalBitrateAnomalies += 1;
          sStat.bitrateAnom += 1;
          if (collectDetails) {
            ensureDateEvent(dateLabel).bitrateAnomaly += 1;
            const direction = isDrop ? 'Drop' : 'Lonjakan';
            const deltaPct = baseline > 0 ? Math.round(((val - baseline) / baseline) * 100) : -100;
            anomalies.push({
              id: `br-${idx}`,
              loggedAt: r.logged_at,
              wibTime: formatWibDateTime(r.logged_at),
              siteCode: r.site_code,
              cityName,
              eqCode: r.eq_code,
              deviceModel: r.device_model,
              category: cat,
              parameterName: r.parameter_name,
              valueDisplay: `${round2(val)}${r.unit ? ` ${r.unit}` : ''}`,
              anomalyType: 'Bitrate Drop/Lonjakan',
              severity: val <= 0 || Math.abs(deltaPct) >= 50 ? 'critical' : 'warning',
              note: `${direction} bitrate ${deltaPct > 0 ? '+' : ''}${deltaPct}% vs median (${round2(baseline)}).`,
            });
          }
        }
      }
    }

    let totalWalkarounds = 0;
    for (const c of walkaroundMap.values()) totalWalkarounds += c;

    const kpi: AnalyticsKpiSummary = {
      walkaroundLogs: totalWalkarounds,
      cnAvg: cnCount > 0 ? round2(cnSum / cnCount) : null,
      cnMedian: cnValues.length > 0 ? round2(computeMedian(cnValues)) : null,
      cnMin: cnMin !== null ? round2(cnMin) : null,
      cnMax: cnMax !== null ? round2(cnMax) : null,
      cnSamples: cnCount,
      signalQualityAvg: sqCount > 0 ? round2(sqSum / sqCount) : null,
      signalQualityMedian: sqValues.length > 0 ? round2(computeMedian(sqValues)) : null,
      signalQualityMin: sqMin !== null ? round2(sqMin) : null,
      signalQualityMax: sqMax !== null ? round2(sqMax) : null,
      signalStrengthAvg: ssCount > 0 ? round2(ssSum / ssCount) : null,
      totalUnlock,
      totalEncoderAlarm,
      totalVideoAudioNok,
      totalBitrateAnomalies,
      outlierCount,
    };

    const irdTrend: IrdTrendPoint[] = Array.from(irdBucket.values())
      .sort((a, b) => a.loggedAt.localeCompare(b.loggedAt))
      .map((b) => ({
        tsLabel: formatWibShort(b.loggedAt),
        loggedAt: b.loggedAt,
        cn: b.cnN > 0 ? round2(b.cnSum / b.cnN) : null,
        signalQuality: b.sqN > 0 ? round2(b.sqSum / b.sqN) : null,
        signalStrength: b.ssN > 0 ? round2(b.ssSum / b.ssN) : null,
        programOut: b.poN > 0 ? round2(b.poSum / b.poN) : null,
      }));

    // Susun seri C/N per unit IRD (IRD-1, IRD-2, IRD-3, IRD-4...) per site & untuk filter aktif
    const unitsBySite = new Map<string, Array<(typeof irdCnUnitMap extends Map<string, infer V> ? V : never)>>();
    for (const u of irdCnUnitMap.values()) {
      const list = unitsBySite.get(u.siteCode) ?? [];
      list.push(u);
      unitsBySite.set(u.siteCode, list);
    }

    const isMultiSite = unitsBySite.size > 1;
    const irdCnSeries: IrdCnSeriesMeta[] = [];
    const irdCnBySite: Record<string, SiteIrdCnChartData> = {};
    const activeUnitLookup = new Map<string, (typeof irdCnUnitMap extends Map<string, infer V> ? V : never)>();

    const sortedSiteKeys = Array.from(unitsBySite.keys()).sort();
    for (const sc of sortedSiteKeys) {
      const siteUnits = (unitsBySite.get(sc) ?? []).sort((a, b) =>
        a.eqCode.localeCompare(b.eqCode, undefined, { numeric: true })
      );
      const siteSeries: IrdCnSeriesMeta[] = [];
      const siteWeeksPresent = new Set<number>();

      siteUnits.forEach((u, idx) => {
        const shortLabel = `IRD-${idx + 1}`;
        const key = isMultiSite ? `${sc} ${shortLabel}` : shortLabel;
        const sum = u.values.reduce((acc, v) => acc + v, 0);
        const meta: IrdCnSeriesMeta = {
          key,
          shortLabel,
          eqCode: u.eqCode,
          deviceModel: u.deviceModel,
          siteCode: sc,
          cnAvg: u.values.length > 0 ? round2(sum / u.values.length) : null,
          cnMedian: u.values.length > 0 ? round2(computeMedian(u.values)) : null,
          cnMin: u.values.length > 0 ? round2(Math.min(...u.values)) : null,
          cnMax: u.values.length > 0 ? round2(Math.max(...u.values)) : null,
          samples: u.values.length,
        };
        siteSeries.push({ ...meta, key: shortLabel });
        irdCnSeries.push(meta);
        activeUnitLookup.set(key, u);
        for (const wk of u.byWeek.keys()) siteWeeksPresent.add(wk);
      });

      const siteWeekIndices = Array.from(siteWeeksPresent).sort((a, b) => a - b);
      const siteWeeklyTrend: IrdCnWeeklyPoint[] = siteWeekIndices.map((wk) => {
        const pt: IrdCnWeeklyPoint = { weekLabel: `M${wk}`, weekIndex: wk };
        siteUnits.forEach((u, idx) => {
          const agg = u.byWeek.get(wk);
          pt[`IRD-${idx + 1}`] = agg && agg.n > 0 ? round2(agg.sum / agg.n) : null;
        });
        return pt;
      });

      irdCnBySite[sc] = {
        siteCode: sc,
        series: siteSeries,
        weeklyTrend: siteWeeklyTrend,
      };
    }

    const activeWeeksPresent = new Set<number>();
    for (const u of irdCnUnitMap.values()) {
      for (const wk of u.byWeek.keys()) activeWeeksPresent.add(wk);
    }
    const sortedActiveWeeks = Array.from(activeWeeksPresent).sort((a, b) => a - b);
    const irdCnWeeklyTrend: IrdCnWeeklyPoint[] = sortedActiveWeeks.map((wk) => {
      const pt: IrdCnWeeklyPoint = { weekLabel: `M${wk}`, weekIndex: wk };
      for (const meta of irdCnSeries) {
        const u = activeUnitLookup.get(meta.key);
        const agg = u?.byWeek.get(wk);
        pt[meta.key] = agg && agg.n > 0 ? round2(agg.sum / agg.n) : null;
      }
      return pt;
    });

    const sortedIrdTs = Array.from(allIrdCnTimestamps).sort();
    const irdCnTimestampTrend: IrdCnTimestampPoint[] = sortedIrdTs.map((ts) => {
      const pt: IrdCnTimestampPoint = { tsLabel: formatWibShort(ts), loggedAt: ts };
      for (const meta of irdCnSeries) {
        const u = activeUnitLookup.get(meta.key);
        const agg = u?.byTs.get(ts);
        pt[meta.key] = agg && agg.n > 0 ? round2(agg.sum / agg.n) : null;
      }
      return pt;
    });

    // Batasi maksimal 8 seri bitrate agar grafik tetap terbaca rapi
    const bitrateSeriesKeys = Array.from(bitrateSeriesSet).slice(0, 8);
    const encoderBitrateTrend: EncoderBitratePoint[] = Array.from(bitrateBucket.values())
      .sort((a, b) => a.loggedAt.localeCompare(b.loggedAt))
      .map((b) => {
        const pt: EncoderBitratePoint = {
          tsLabel: formatWibShort(b.loggedAt),
          loggedAt: b.loggedAt,
        };
        for (const key of bitrateSeriesKeys) {
          const v = b.values.get(key);
          pt[key] = v && v.n > 0 ? round2(v.sum / v.n) : null;
        }
        return pt;
      });

    const encoderEventTrend: EncoderEventPoint[] = Array.from(eventByDate.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([dateLabel, counts]) => ({
        dateLabel,
        ...counts,
      }));

    anomalies.sort((a, b) => b.loggedAt.localeCompare(a.loggedAt));
    outliers.sort((a, b) => b.loggedAt.localeCompare(a.loggedAt));

    // Rekomendasi teknis otomatis per site
    const relevantSiteCodes = Array.from(
      new Set([...siteStats.keys(), ...walkaroundMap.keys()])
    ).sort();

    const siteRecommendations: SiteRecommendation[] = relevantSiteCodes.map((siteCode) => {
      const info = siteMap.get(siteCode);
      const stat = siteStats.get(siteCode);
      const walkaroundCount = walkaroundMap.get(siteCode) ?? 0;
      const cnAvg = stat && stat.cnN > 0 ? round2(stat.cnSum / stat.cnN) : null;
      const cnMinVal = stat?.cnMin !== null && stat?.cnMin !== undefined ? round2(stat.cnMin) : null;
      const sqAvg = stat && stat.sqN > 0 ? round2(stat.sqSum / stat.sqN) : null;
      const unlockCount = stat?.unlock ?? 0;
      const alarmCount = stat?.alarm ?? 0;
      const videoAudioNokCount = stat?.vaNok ?? 0;
      const bitrateAnomalyCount = stat?.bitrateAnom ?? 0;

      const recs: string[] = [];
      let isCritical = false;
      let isWarning = false;

      // Kriteria CRITICAL: hanya jika ada Unlock, Encoder Alarm, Video/Audio NOK, atau C/N / Signal Quality kritis
      if (unlockCount > 0) {
        isCritical = true;
        recs.push(
          `Terdeteksi ${unlockCount}x Unlock (Input Status = 1): periksa pointing antena parabola, LNB, konektor kabel IF, dan kestabilan input SDI/ASI.`
        );
      }
      if (alarmCount > 0) {
        isCritical = true;
        recs.push(
          `Terdeteksi ${alarmCount}x Encoder Alarm (Encoder Status = 2): cek log alarm perangkat encoder, suhu chassis/fan, dan kesiapan jalur backup/failover.`
        );
      }
      if (videoAudioNokCount > 0) {
        isCritical = true;
        recs.push(
          `Terdeteksi ${videoAudioNokCount}x Video/Audio NOK (= 2): verifikasi sumber feed SDI/embed audio dari studio/IRD serta modul input encoder.`
        );
      }
      if (cnAvg !== null && cnAvg < 8) {
        isCritical = true;
        recs.push(
          `Rata-rata C/N kritis (${cnAvg} dB, min ${cnMinVal} dB): segera lakukan re-pointing dish, cek degradasi LNB/feedhorn, dan evaluasi rain-fade margin.`
        );
      } else if (cnAvg !== null && cnAvg < 11) {
        isWarning = true;
        recs.push(
          `Rata-rata C/N sedikit rendah (${cnAvg} dB, min ${cnMinVal} dB): pantau margin C/N dan jadwalkan pengecekan pointing/LNB saat pemeliharaan berkala.`
        );
      }

      if (sqAvg !== null && sqAvg < 40) {
        isCritical = true;
        recs.push(
          `Signal Quality rata-rata kritis (${sqAvg}%): segera inspeksi interferensi RF/5G C-band, filter BPF, dan redaman kabel koaksial.`
        );
      } else if (sqAvg !== null && sqAvg < 60) {
        // Tanpa Unlock/Alarm/Video-Audio NOK, Signal Quality 40-60% hanya berstatus WARNING (bukan CRITICAL)
        isWarning = true;
        recs.push(
          `Signal Quality rata-rata ${sqAvg}% (< 60%, tanpa Unlock/Alarm): lakukan monitoring tren dan cek filter BPF/konektor RF saat preventive maintenance.`
        );
      }

      if (bitrateAnomalyCount > 0) {
        isWarning = true;
        recs.push(
          `Terdeteksi ${bitrateAnomalyCount}x fluktuasi/drop Bitrate (>25% vs median): audit profil CBR/VBR encoder, statmux, dan jitter transport stream ASI/IP.`
        );
      }
      if (walkaroundCount === 0) {
        isWarning = true;
        recs.push(
          'Tidak ada baris walkaround (0 baris / empty) pada bulan ini: pastikan jadwal pencatatan TOMS di site berjalan.'
        );
      }
      if (recs.length === 0) {
        recs.push(
          'Seluruh status lock/OK/normal dan parameter IRD serta Encoder berada pada rentang wajar; pertahankan pemeliharaan preventif rutin.'
        );
      }

      const healthStatus: 'normal' | 'warning' | 'critical' = isCritical
        ? 'critical'
        : isWarning
          ? 'warning'
          : 'normal';

      return {
        siteCode,
        cityName: info?.city_name ?? 'Unknown',
        isSfn: info?.is_sfn ?? false,
        walkaroundCount,
        cnAvg,
        cnMin: cnMinVal,
        signalQualityAvg: sqAvg,
        unlockCount,
        alarmCount,
        videoAudioNokCount,
        bitrateAnomalyCount,
        healthStatus,
        recommendations: recs,
      };
    });

    return {
      kpi,
      irdTrend,
      irdCnSeries,
      irdCnWeeklyTrend,
      irdCnTimestampTrend,
      irdCnBySite,
      encoderBitrateTrend,
      bitrateSeriesKeys,
      encoderEventTrend,
      anomalies,
      outliers,
      siteRecommendations,
    };
  };

  const currentAgg = aggregatePeriod(activeReadings, walkaroundCountBySite, true);

  return {
    periodMonth,
    includeOutliers,
    kpi: currentAgg.kpi,
    irdTrend: currentAgg.irdTrend,
    irdCnSeries: currentAgg.irdCnSeries,
    irdCnWeeklyTrend: currentAgg.irdCnWeeklyTrend,
    irdCnTimestampTrend: currentAgg.irdCnTimestampTrend,
    irdCnBySite: currentAgg.irdCnBySite,
    encoderBitrateTrend: currentAgg.encoderBitrateTrend,
    bitrateSeriesKeys: currentAgg.bitrateSeriesKeys,
    encoderEventTrend: currentAgg.encoderEventTrend,
    anomalies: currentAgg.anomalies,
    outliers: currentAgg.outliers,
    siteRecommendations: currentAgg.siteRecommendations,
    equipmentOptions,
    totalReadingsLoaded: activeReadings.length,
  };
}
