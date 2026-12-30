import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';
import { TOMS_STORAGE_BUCKET } from './supabase';
import {
  extractMetadataFromFileName,
  parseTomsLogsheetBuffer,
  type EquipmentBlock,
  type ParsedTomsLogsheet,
} from './tomsLogsheetParser';

export interface FileProcessResult {
  fileName: string;
  storagePath: string;
  batchId: string | null;
  siteCode: string;
  cityName: string;
  isSfn: boolean;
  periodMonth: string;
  periodStart: string | null;
  periodEnd: string | null;
  status: 'completed' | 'empty' | 'failed';
  totalRows: number;
  totalReadings: number;
  outlierCount: number;
  sourceFileHash: string | null;
  equipmentBlocks: EquipmentBlock[];
  warnings: string[];
  errorMessage: string | null;
  durationMs: number;
}

export interface StoredBatchSummary {
  id: string;
  site_code: string;
  city_name: string;
  is_sfn: boolean;
  period_month: string;
  period_start: string | null;
  period_end: string | null;
  file_name: string;
  storage_bucket: string;
  storage_path: string;
  status: 'processing' | 'completed' | 'empty' | 'failed';
  total_rows: number;
  total_readings: number;
  equipment_count: number;
  equipment_catalog: EquipmentBlock[];
  warnings: string[];
  error_message: string | null;
  uploaded_at: string;
  processed_at: string | null;
  source_file_hash?: string | null;
  outlier_count?: number;
}

export interface UploadProgressEvent {
  fileName: string;
  stage:
    | 'detecting'
    | 'uploading_storage'
    | 'downloading_storage'
    | 'parsing'
    | 'upserting_db'
    | 'done'
    | 'failed';
  detail: string;
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export function formatSupabaseError(error: PostgrestError | { message: string; code?: string; details?: string; hint?: string }): string {
  const parts = [error.message];
  if (error.code) parts.push(`code=${error.code}`);
  if (error.details) parts.push(`details=${error.details}`);
  if (error.hint) parts.push(`hint=${error.hint}`);
  return parts.join(' | ');
}

async function withRetry<T>(fn: () => Promise<T>, maxAttempts = 2): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient = /timeout|fetch|network|502|503|504|520|429|ECONNRESET/i.test(msg);
      if (!isTransient || attempt === maxAttempts) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 600 * attempt));
    }
  }
  throw lastErr;
}

/**
 * Menentukan folder bulan (YYYY-MM) untuk Supabase Storage path `<YYYY-MM>/<fileName>`.
 */
async function resolvePeriodMonthForUpload(
  file: File,
  overridePeriodMonth?: string
): Promise<string> {
  if (overridePeriodMonth && /^\d{4}-\d{2}$/.test(overridePeriodMonth.trim())) {
    return overridePeriodMonth.trim();
  }

  const fromName = extractMetadataFromFileName(file.name);
  if (fromName.periodMonth) {
    return fromName.periodMonth;
  }

  const buffer = await file.arrayBuffer();
  const quickParsed = parseTomsLogsheetBuffer(buffer, file.name);
  return quickParsed.periodMonth;
}

async function computeSha256Hex(buffer: ArrayBuffer): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const hashBuf = await crypto.subtle.digest('SHA-256', buffer);
    return Array.from(new Uint8Array(hashBuf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return '';
}

function isMissingColumnError(error: { message?: string; code?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === '42703' ||
    error.code === 'PGRST204' ||
    /column .* does not exist|Could not find the '.*' column/i.test(error.message ?? '')
  );
}

/**
 * Helper inti: melakukan upsert tx_sites, upload_batches ('processing' -> 'completed'|'empty'),
 * walkaround_logs, dan meter_readings secara transaksional/idempoten per chunk.
 */
async function ingestParsedLogsheetToDb(
  supabase: SupabaseClient,
  parsed: ParsedTomsLogsheet,
  storageBucket: string,
  storagePath: string,
  safeFileName: string,
  sourceFileHash: string,
  report: (stage: UploadProgressEvent['stage'], detail: string) => void
): Promise<{
  batchId: string;
  finalStatus: 'completed' | 'empty';
  upsertedRows: number;
  upsertedReadings: number;
  outlierCount: number;
}> {
  // 1. Upsert tx_sites
  report('upserting_db', `Upsert master site ${parsed.siteCode} (${parsed.cityName})...`);
  const { error: siteError } = await supabase.from('tx_sites').upsert(
    {
      site_code: parsed.siteCode,
      city_name: parsed.cityName,
      is_sfn: parsed.isSfn,
      raw_header_title: parsed.rawHeaderTitle,
    },
    { onConflict: 'site_code' }
  );
  if (siteError) {
    throw new Error(`[tx_sites.upsert] ${formatSupabaseError(siteError)}`);
  }

  // 2. Upsert upload_batches dengan status awal 'processing' (+ source_file_hash & outlier_count)
  const batchBasePayload = {
    site_code: parsed.siteCode,
    period_month: parsed.periodMonth,
    period_start: parsed.periodStart,
    period_end: parsed.periodEnd,
    file_name: safeFileName,
    storage_bucket: storageBucket,
    storage_path: storagePath,
    status: 'processing',
    total_rows: 0,
    total_readings: 0,
    equipment_count: parsed.equipmentBlocks.length,
    equipment_catalog: parsed.equipmentBlocks,
    warnings: parsed.warnings,
    error_message: null,
    processed_at: null,
  };

  let batchRes = await supabase
    .from('upload_batches')
    .upsert(
      { ...batchBasePayload, source_file_hash: sourceFileHash || null, outlier_count: parsed.outlierCount },
      { onConflict: 'storage_path' }
    )
    .select('id')
    .single();

  let hasFreshnessCols = true;
  if (isMissingColumnError(batchRes.error)) {
    hasFreshnessCols = false;
    batchRes = await supabase
      .from('upload_batches')
      .upsert(batchBasePayload, { onConflict: 'storage_path' })
      .select('id')
      .single();
  }

  const { data: batchRow, error: batchError } = batchRes;

  if (batchError || !batchRow) {
    throw new Error(
      `[upload_batches.upsert] ${batchError ? formatSupabaseError(batchError) : 'Tidak menerima ID batch dari Supabase'}`
    );
  }
  const batchId = batchRow.id as string;

  let upsertedRows = 0;
  let upsertedReadings = 0;

  try {
    // 3. Upsert walkaround_logs & meter_readings jika ada baris data
    if (parsed.walkaroundLogs.length > 0) {
      // Deduplikasi berdasarkan (site_code, epoch_ms) agar aman terhadap konflik dalam 1 chunk
      const uniqueLogsByEpoch = new Map<string, (typeof parsed.walkaroundLogs)[number]>();
      for (const log of parsed.walkaroundLogs) {
        const tsMs = new Date(log.loggedAt).getTime();
        if (!Number.isFinite(tsMs)) continue;
        uniqueLogsByEpoch.set(`${log.siteCode}::${tsMs}`, log);
      }
      const dedupedLogs = Array.from(uniqueLogsByEpoch.values());

      // Idempotency: hapus walkaround_logs & meter_readings lama pada rentang tanggal/bulan yang sama
      // agar re-upload file periode yang sama tidak menyisakan baris duplikat/usang
      report(
        'upserting_db',
        `Sinkronisasi idempotent ${parsed.siteCode} (${parsed.periodStart ?? parsed.periodMonth} s/d ${parsed.periodEnd ?? parsed.periodMonth})...`
      );
      if (parsed.periodStart && parsed.periodEnd) {
        const rangeStartIso = `${parsed.periodStart}T00:00:00+07:00`;
        const rangeEndIso = `${parsed.periodEnd}T23:59:59+07:00`;
        await supabase
          .from('meter_readings')
          .delete()
          .eq('site_code', parsed.siteCode)
          .gte('logged_at', rangeStartIso)
          .lte('logged_at', rangeEndIso);
        await supabase
          .from('walkaround_logs')
          .delete()
          .eq('site_code', parsed.siteCode)
          .gte('logged_at', rangeStartIso)
          .lte('logged_at', rangeEndIso);
      }

      const logIdByKey = new Map<string, string>();
      const walkaroundChunks = chunkArray(dedupedLogs, 250);

      for (let i = 0; i < walkaroundChunks.length; i++) {
        const chunk = walkaroundChunks[i];
        report(
          'upserting_db',
          `Upsert walkaround_logs ${parsed.siteCode} (batch ${i + 1}/${walkaroundChunks.length})...`
        );

        const payload = chunk.map((log) => ({
          batch_id: batchId,
          site_code: log.siteCode,
          period_month: log.periodMonth,
          logged_at: log.loggedAt,
          raw_timestamp: log.rawTimestamp,
          operator_name: log.operatorName,
          shift: log.shift,
          notes: log.notes,
          row_number: log.rowNumber,
        }));

        const upsertedLogs = await withRetry(async () => {
          const { data, error } = await supabase
            .from('walkaround_logs')
            .upsert(payload, { onConflict: 'site_code,logged_at' })
            .select('id, site_code, logged_at');
          if (error) {
            throw new Error(
              `[walkaround_logs.upsert chunk ${i + 1}/${walkaroundChunks.length}] ${formatSupabaseError(error)}`
            );
          }
          return data ?? [];
        });

        for (const row of upsertedLogs) {
          const tsMs = new Date(row.logged_at).getTime();
          logIdByKey.set(`${row.site_code}::${tsMs}`, row.id);
        }
        upsertedRows += upsertedLogs.length;
      }

      // 4. Hapus meter_readings lama untuk site & bulan ini agar kolom yang sebelumnya bergeser/false-positive tergantikan bersih
      report(
        'upserting_db',
        `Membersihkan meter_readings lama ${parsed.siteCode} (${parsed.periodMonth}) sebelum sinkronisasi...`
      );
      const { error: deleteOldReadingsErr } = await supabase
        .from('meter_readings')
        .delete()
        .eq('site_code', parsed.siteCode)
        .eq('period_month', parsed.periodMonth);

      if (deleteOldReadingsErr) {
        throw new Error(
          `[meter_readings.delete_stale] ${formatSupabaseError(deleteOldReadingsErr)}`
        );
      }

      // 5. Upsert meter_readings dengan deduplikasi berbasis epoch ms
      if (parsed.meterReadings.length > 0) {
        const dedupedReadingsMap = new Map<
          string,
          {
            walkaround_log_id: string;
            batch_id: string;
            site_code: string;
            period_month: string;
            logged_at: string;
            eq_code: string;
            device_model: string;
            parameter_name: string;
            unit: string | null;
            numeric_value: number | null;
            clean_value: number | null;
            is_outlier: boolean;
            outlier_reason: string | null;
            text_value: string | null;
            raw_value: string;
          }
        >();

        for (const reading of parsed.meterReadings) {
          const tsMs = new Date(reading.loggedAt).getTime();
          if (!Number.isFinite(tsMs)) continue;
          const walkaroundLogId = logIdByKey.get(`${reading.siteCode}::${tsMs}`);
          if (!walkaroundLogId) continue;

          const dedupKey = `${reading.siteCode}::${tsMs}::${reading.eqCode}::${reading.parameterName}`;
          dedupedReadingsMap.set(dedupKey, {
            walkaround_log_id: walkaroundLogId,
            batch_id: batchId,
            site_code: reading.siteCode,
            period_month: reading.periodMonth,
            logged_at: reading.loggedAt,
            eq_code: reading.eqCode,
            device_model: reading.deviceModel,
            parameter_name: reading.parameterName,
            unit: reading.unit,
            numeric_value: reading.numericValue,
            clean_value: reading.cleanValue,
            is_outlier: reading.isOutlier,
            outlier_reason: reading.outlierReason,
            text_value: reading.textValue,
            raw_value: reading.rawValue,
          });
        }

        const readingPayloads = Array.from(dedupedReadingsMap.values());
        const readingChunks = chunkArray(readingPayloads, 300);
        let hasOutlierCols = hasFreshnessCols;

        for (let i = 0; i < readingChunks.length; i++) {
          const chunk = readingChunks[i];
          report(
            'upserting_db',
            `Upsert meter_readings ${parsed.siteCode} (batch ${i + 1}/${readingChunks.length})...`
          );

          await withRetry(async () => {
            const payloadToSend = hasOutlierCols
              ? chunk
              : chunk.map(({ clean_value: _c, is_outlier: _o, outlier_reason: _r, ...rest }) => rest);
            const { error } = await supabase
              .from('meter_readings')
              .upsert(payloadToSend, { onConflict: 'site_code,logged_at,eq_code,parameter_name' });
            if (isMissingColumnError(error) && hasOutlierCols) {
              hasOutlierCols = false;
              const fallback = chunk.map(
                ({ clean_value: _c, is_outlier: _o, outlier_reason: _r, ...rest }) => rest
              );
              const { error: fbErr } = await supabase
                .from('meter_readings')
                .upsert(fallback, { onConflict: 'site_code,logged_at,eq_code,parameter_name' });
              if (fbErr) {
                throw new Error(
                  `[meter_readings.upsert chunk ${i + 1}/${readingChunks.length}] ${formatSupabaseError(fbErr)}`
                );
              }
              return;
            }
            if (error) {
              throw new Error(
                `[meter_readings.upsert chunk ${i + 1}/${readingChunks.length}] ${formatSupabaseError(error)}`
              );
            }
          });
          upsertedReadings += chunk.length;
        }
      }
    }

    // 5. Finalisasi status batch di upload_batches menjadi 'completed' atau 'empty'
    const finalStatus: 'completed' | 'empty' = upsertedRows === 0 ? 'empty' : 'completed';
    const finalizeBase = {
      site_code: parsed.siteCode,
      period_month: parsed.periodMonth,
      period_start: parsed.periodStart,
      period_end: parsed.periodEnd,
      status: finalStatus,
      total_rows: upsertedRows,
      total_readings: upsertedReadings,
      equipment_count: parsed.equipmentBlocks.length,
      equipment_catalog: parsed.equipmentBlocks,
      warnings: parsed.warnings,
      error_message: null,
      uploaded_at: new Date().toISOString(),
      processed_at: new Date().toISOString(),
    };
    const { error: finalizeError } = await supabase
      .from('upload_batches')
      .update(
        hasFreshnessCols
          ? { ...finalizeBase, source_file_hash: sourceFileHash || null, outlier_count: parsed.outlierCount }
          : finalizeBase
      )
      .eq('id', batchId);

    if (finalizeError) {
      throw new Error(`[upload_batches.finalize] ${formatSupabaseError(finalizeError)}`);
    }

    return { batchId, finalStatus, upsertedRows, upsertedReadings, outlierCount: parsed.outlierCount };
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    await supabase
      .from('upload_batches')
      .update({
        status: 'failed',
        total_rows: upsertedRows,
        total_readings: upsertedReadings,
        error_message: errorMessage,
        processed_at: new Date().toISOString(),
      })
      .eq('id', batchId);
    throw err;
  }
}

/**
 * Alur end-to-end 1 file logsheet TOMS:
 * 1. Upload manual ke Supabase Storage bucket `toms-logsheets` (`<YYYY-MM>/<nama_file>`).
 * 2. Baca kembali file dari Supabase Storage.
 * 3. Parse header metadata, blok EQ-..., normalisasi WIB & angka.
 * 4. Upsert ke `tx_sites`, `upload_batches`, `walkaround_logs`, `meter_readings`.
 */
export async function uploadAndProcessTomsFile(
  supabase: SupabaseClient,
  file: File,
  options?: {
    overridePeriodMonth?: string;
    onProgress?: (event: UploadProgressEvent) => void;
  }
): Promise<FileProcessResult> {
  const startedAt = performance.now();
  const report = (stage: UploadProgressEvent['stage'], detail: string) => {
    options?.onProgress?.({ fileName: file.name, stage, detail });
  };

  let storagePath = '';
  let parsed: ParsedTomsLogsheet | null = null;

  try {
    report('detecting', 'Mendeteksi periode bulan (YYYY-MM)...');
    const folderMonth = await resolvePeriodMonthForUpload(file, options?.overridePeriodMonth);
    const safeFileName = file.name.replace(/[/\\]/g, '_');
    storagePath = `${folderMonth}/${safeFileName}`;

    // 1. Upload ke Supabase Storage bucket `toms-logsheets`
    report('uploading_storage', `Mengupload ke bucket ${TOMS_STORAGE_BUCKET}/${storagePath}...`);
    const { error: uploadError } = await supabase.storage
      .from(TOMS_STORAGE_BUCKET)
      .upload(storagePath, file, {
        upsert: true,
        contentType:
          file.type || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });

    if (uploadError) {
      throw new Error(`[storage.upload] (${storagePath}) ${uploadError.message}`);
    }

    // 2. Baca kembali file dari Supabase Storage
    report('downloading_storage', `Membaca file dari Storage (${storagePath})...`);
    const { data: downloadedBlob, error: downloadError } = await supabase.storage
      .from(TOMS_STORAGE_BUCKET)
      .download(storagePath);

    if (downloadError || !downloadedBlob) {
      throw new Error(
        `[storage.download] (${storagePath}) ${downloadError?.message ?? 'File kosong dari Storage'}`
      );
    }

    // 3. Parse Excel buffer + hitung SHA-256 hash
    report('parsing', 'Mengekstrak metadata TX, blok EQ-..., validasi outlier & hash file...');
    const arrayBuffer = await downloadedBlob.arrayBuffer();
    const sourceFileHash = await computeSha256Hex(arrayBuffer);
    parsed = parseTomsLogsheetBuffer(arrayBuffer, safeFileName);

    // 4. Upsert ke PostgreSQL & finalisasi status batch
    const { batchId, finalStatus, upsertedRows, upsertedReadings, outlierCount } =
      await ingestParsedLogsheetToDb(
        supabase,
        parsed,
        TOMS_STORAGE_BUCKET,
        storagePath,
        safeFileName,
        sourceFileHash,
        report
      );

    report('done', finalStatus === 'empty' ? 'Selesai (0 baris -> status empty)' : 'Selesai');

    return {
      fileName: safeFileName,
      storagePath,
      batchId,
      siteCode: parsed.siteCode,
      cityName: parsed.cityName,
      isSfn: parsed.isSfn,
      periodMonth: parsed.periodMonth,
      periodStart: parsed.periodStart,
      periodEnd: parsed.periodEnd,
      status: finalStatus,
      totalRows: upsertedRows,
      totalReadings: upsertedReadings,
      outlierCount,
      sourceFileHash: sourceFileHash || null,
      equipmentBlocks: parsed.equipmentBlocks,
      warnings: parsed.warnings,
      errorMessage: null,
      durationMs: Math.round(performance.now() - startedAt),
    };
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    report('failed', errorMessage);

    const fallbackMeta = extractMetadataFromFileName(file.name);
    return {
      fileName: file.name,
      storagePath,
      batchId: null,
      siteCode: parsed?.siteCode ?? fallbackMeta.siteCode ?? 'UNKNOWN',
      cityName: parsed?.cityName ?? '-',
      isSfn: parsed?.isSfn ?? false,
      periodMonth: parsed?.periodMonth ?? fallbackMeta.periodMonth ?? '-',
      periodStart: parsed?.periodStart ?? fallbackMeta.periodStart,
      periodEnd: parsed?.periodEnd ?? fallbackMeta.periodEnd,
      status: 'failed',
      totalRows: parsed?.totalRows ?? 0,
      totalReadings: parsed?.totalReadings ?? 0,
      outlierCount: parsed?.outlierCount ?? 0,
      sourceFileHash: null,
      equipmentBlocks: parsed?.equipmentBlocks ?? [],
      warnings: parsed?.warnings ?? [],
      errorMessage,
      durationMs: Math.round(performance.now() - startedAt),
    };
  }
}

/**
 * Memproses ulang (Re-sync) batch yang file mentahnya sudah tersimpan di bucket `toms-logsheets`
 * tanpa perlu upload ulang. Memperbarui city_name, walkaround_logs, meter_readings, dan status batch.
 */
export async function reprocessBatchFromStorage(
  supabase: SupabaseClient,
  batchId: string,
  options?: {
    onProgress?: (event: UploadProgressEvent) => void;
  }
): Promise<FileProcessResult> {
  const startedAt = performance.now();

  const { data: batch, error: fetchError } = await supabase
    .from('upload_batches')
    .select('id, file_name, storage_bucket, storage_path, site_code, period_month')
    .eq('id', batchId)
    .single();

  if (fetchError || !batch) {
    throw new Error(
      `[reprocess.fetch_batch] ${fetchError ? formatSupabaseError(fetchError) : `Batch ${batchId} tidak ditemukan`}`
    );
  }

  const bucket = batch.storage_bucket || TOMS_STORAGE_BUCKET;
  const storagePath = batch.storage_path as string;
  const fileName = batch.file_name as string;

  const report = (stage: UploadProgressEvent['stage'], detail: string) => {
    options?.onProgress?.({ fileName, stage, detail });
  };

  let parsed: ParsedTomsLogsheet | null = null;

  try {
    report('downloading_storage', `Mengunduh ulang dari ${bucket}/${storagePath}...`);
    const { data: downloadedBlob, error: downloadError } = await supabase.storage
      .from(bucket)
      .download(storagePath);

    if (downloadError || !downloadedBlob) {
      throw new Error(
        `[storage.download] (${bucket}/${storagePath}) ${downloadError?.message ?? 'File tidak ditemukan di Storage'}`
      );
    }

    report('parsing', `Mem-parse ulang ${fileName}...`);
    const arrayBuffer = await downloadedBlob.arrayBuffer();
    const sourceFileHash = await computeSha256Hex(arrayBuffer);
    parsed = parseTomsLogsheetBuffer(arrayBuffer, fileName);

    const { finalStatus, upsertedRows, upsertedReadings, outlierCount } =
      await ingestParsedLogsheetToDb(
        supabase,
        parsed,
        bucket,
        storagePath,
        fileName,
        sourceFileHash,
        report
      );

    report('done', `Re-sync selesai (${finalStatus})`);

    return {
      fileName,
      storagePath,
      batchId,
      siteCode: parsed.siteCode,
      cityName: parsed.cityName,
      isSfn: parsed.isSfn,
      periodMonth: parsed.periodMonth,
      periodStart: parsed.periodStart,
      periodEnd: parsed.periodEnd,
      status: finalStatus,
      totalRows: upsertedRows,
      totalReadings: upsertedReadings,
      outlierCount,
      sourceFileHash: sourceFileHash || null,
      equipmentBlocks: parsed.equipmentBlocks,
      warnings: parsed.warnings,
      errorMessage: null,
      durationMs: Math.round(performance.now() - startedAt),
    };
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    report('failed', errorMessage);

    return {
      fileName,
      storagePath,
      batchId,
      siteCode: parsed?.siteCode ?? (batch.site_code as string) ?? 'UNKNOWN',
      cityName: parsed?.cityName ?? '-',
      isSfn: parsed?.isSfn ?? false,
      periodMonth: parsed?.periodMonth ?? (batch.period_month as string) ?? '-',
      periodStart: parsed?.periodStart ?? null,
      periodEnd: parsed?.periodEnd ?? null,
      status: 'failed',
      totalRows: parsed?.totalRows ?? 0,
      totalReadings: parsed?.totalReadings ?? 0,
      outlierCount: parsed?.outlierCount ?? 0,
      sourceFileHash: null,
      equipmentBlocks: parsed?.equipmentBlocks ?? [],
      warnings: parsed?.warnings ?? [],
      errorMessage,
      durationMs: Math.round(performance.now() - startedAt),
    };
  }
}

/**
 * Mengambil seluruh riwayat batch dari view `v_upload_batch_summaries` dengan paginasi
 * agar tidak terpotong batas 1.000 baris PostgREST.
 */
export async function fetchStoredBatchSummaries(
  supabase: SupabaseClient,
  filters?: {
    periodMonth?: string;
    cityName?: string;
    siteCode?: string;
  }
): Promise<StoredBatchSummary[]> {
  const pageSize = 1000;
  const allRows: StoredBatchSummary[] = [];
  let from = 0;

  while (true) {
    let query = supabase
      .from('v_upload_batch_summaries')
      .select('*')
      .order('processed_at', { ascending: false, nullsFirst: false })
      .range(from, from + pageSize - 1);

    if (filters?.periodMonth && filters.periodMonth !== 'ALL') {
      query = query.eq('period_month', filters.periodMonth);
    }
    if (filters?.cityName && filters.cityName !== 'ALL') {
      query = query.eq('city_name', filters.cityName);
    }
    if (filters?.siteCode && filters.siteCode !== 'ALL') {
      query = query.eq('site_code', filters.siteCode);
    }

    const { data, error } = await query;
    if (error) {
      throw new Error(`[v_upload_batch_summaries.select] ${formatSupabaseError(error)}`);
    }

    const batch = (data ?? []) as StoredBatchSummary[];
    allRows.push(...batch);
    if (batch.length < pageSize) break;
    from += pageSize;
  }

  return allRows;
}
