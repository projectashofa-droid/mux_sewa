import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CloudUpload,
  Cpu,
  Database,
  Eye,
  FileSpreadsheet,
  Filter,
  FolderOpen,
  Loader2,
  Radio,
  RefreshCw,
  RotateCcw,
  Settings2,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  createSupabaseClient,
  DEFAULT_SUPABASE_URL,
  getSupabaseConfig,
  saveSupabaseConfig,
  TOMS_STORAGE_BUCKET,
} from './lib/supabase';
import {
  fetchStoredBatchSummaries,
  reprocessBatchFromStorage,
  uploadAndProcessTomsFile,
  type FileProcessResult,
  type StoredBatchSummary,
  type UploadProgressEvent,
} from './lib/tomsIngestService';
import {
  extractMetadataFromFileName,
  inferCityFromSiteCode,
  parseTomsLogsheetBuffer,
  sanitizeCityCandidate,
  type EquipmentBlock,
} from './lib/tomsLogsheetParser';
import TxAnalyticsDashboard from './components/TxAnalyticsDashboard';

type ActiveTab = 'upload' | 'dashboard';

function cleanDisplayCity(cityName: string, siteCode?: string): string {
  if (!cityName || /^unknown/i.test(cityName.trim())) {
    return siteCode ? inferCityFromSiteCode(siteCode) : '-';
  }
  if (/\b(?:s\/d|diekspor|exported)\b/i.test(cityName)) {
    return sanitizeCityCandidate(cityName) ?? (siteCode ? inferCityFromSiteCode(siteCode) : 'Perlu Re-sync');
  }
  return cityName;
}

function StatusBadge({ status }: { status: 'completed' | 'empty' | 'failed' | 'processing' }) {
  if (status === 'completed') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-emerald-300 ring-1 ring-emerald-500/30">
        <CheckCircle2 className="h-3.5 w-3.5" />
        Completed
      </span>
    );
  }
  if (status === 'empty') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-medium text-amber-300 ring-1 ring-amber-500/30">
        <AlertTriangle className="h-3.5 w-3.5" />
        Empty (0 baris)
      </span>
    );
  }
  if (status === 'processing') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2.5 py-0.5 text-xs font-medium text-sky-300 ring-1 ring-sky-500/30">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        Processing
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2.5 py-0.5 text-xs font-medium text-rose-300 ring-1 ring-rose-500/30">
      <XCircle className="h-3.5 w-3.5" />
      Failed
    </span>
  );
}

export default function App() {
  const initialConfig = useMemo(() => getSupabaseConfig(), []);
  const [activeTab, setActiveTab] = useState<ActiveTab>('upload');

  const [supabaseUrl, setSupabaseUrl] = useState(initialConfig.url || DEFAULT_SUPABASE_URL);
  const [supabaseAnonKey, setSupabaseAnonKey] = useState(initialConfig.anonKey);
  const [showSettings, setShowSettings] = useState(!initialConfig.anonKey);
  const [configSavedMsg, setConfigSavedMsg] = useState<string | null>(null);

  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [overrideMonth, setOverrideMonth] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [isProcessing, setIsProcessing] = useState(false);
  const [activeProgress, setActiveProgress] = useState<UploadProgressEvent | null>(null);
  const [sessionResults, setSessionResults] = useState<FileProcessResult[]>([]);
  const [expandedCards, setExpandedCards] = useState<Record<string, boolean>>({});
  const [lastRunMode, setLastRunMode] = useState<'supabase' | 'preview' | 'resync' | null>(null);

  // Dashboard / Stored Batch History
  const [storedBatches, setStoredBatches] = useState<StoredBatchSummary[]>([]);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [resyncingBatchId, setResyncingBatchId] = useState<string | null>(null);
  const [isBulkResyncing, setIsBulkResyncing] = useState(false);
  const [filterMonth, setFilterMonth] = useState('ALL');
  const [filterCity, setFilterCity] = useState('ALL');
  const [filterSite, setFilterSite] = useState('ALL');

  const isConfigured = Boolean(supabaseUrl.trim() && supabaseAnonKey.trim());

  const handleSaveConfig = () => {
    saveSupabaseConfig({ url: supabaseUrl, anonKey: supabaseAnonKey });
    setConfigSavedMsg('Konfigurasi Supabase tersimpan di browser.');
    setTimeout(() => setConfigSavedMsg(null), 3000);
    setShowSettings(false);
  };

  const loadHistory = useCallback(async () => {
    if (!supabaseUrl.trim() || !supabaseAnonKey.trim()) return;
    setIsLoadingHistory(true);
    setHistoryError(null);
    try {
      const client = createSupabaseClient({ url: supabaseUrl, anonKey: supabaseAnonKey });
      const data = await fetchStoredBatchSummaries(client);
      setStoredBatches(data);
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsLoadingHistory(false);
    }
  }, [supabaseUrl, supabaseAnonKey]);

  useEffect(() => {
    if (isConfigured) {
      void loadHistory();
    }
  }, [isConfigured, loadHistory]);

  const addFiles = (incoming: FileList | File[]) => {
    const valid = Array.from(incoming).filter((f) => /\.(xlsx|xls)$/i.test(f.name));
    if (!valid.length) return;
    setSelectedFiles((prev) => {
      const existingNames = new Set(prev.map((p) => p.name));
      const merged = [...prev];
      for (const f of valid) {
        if (!existingNames.has(f.name)) {
          merged.push(f);
        }
      }
      return merged;
    });
  };

  const removeQueuedFile = (name: string) => {
    setSelectedFiles((prev) => prev.filter((f) => f.name !== name));
  };

  const handleUploadAndProcess = async () => {
    if (!selectedFiles.length) return;
    if (!isConfigured) {
      setShowSettings(true);
      return;
    }

    setIsProcessing(true);
    setLastRunMode('supabase');
    setSessionResults([]);

    const client = createSupabaseClient({ url: supabaseUrl, anonKey: supabaseAnonKey });
    const results: FileProcessResult[] = [];

    for (const file of selectedFiles) {
      const res = await uploadAndProcessTomsFile(client, file, {
        overridePeriodMonth: overrideMonth || undefined,
        onProgress: (ev) => setActiveProgress(ev),
      });
      results.push(res);
      setSessionResults([...results]);
    }

    setActiveProgress(null);
    setIsProcessing(false);
    void loadHistory();
  };

  const handleLocalPreviewParse = async () => {
    if (!selectedFiles.length) return;
    setIsProcessing(true);
    setLastRunMode('preview');
    setSessionResults([]);

    const results: FileProcessResult[] = [];
    for (const file of selectedFiles) {
      const startedAt = performance.now();
      setActiveProgress({
        fileName: file.name,
        stage: 'parsing',
        detail: 'Mem-parse file secara lokal (dry-run tanpa upload)...',
      });
      try {
        const buf = await file.arrayBuffer();
        const parsed = parseTomsLogsheetBuffer(buf, file.name);
        const folderMonth =
          overrideMonth && /^\d{4}-\d{2}$/.test(overrideMonth)
            ? overrideMonth
            : parsed.periodMonth;
        results.push({
          fileName: file.name,
          storagePath: `${folderMonth}/${file.name}`,
          batchId: null,
          siteCode: parsed.siteCode,
          cityName: parsed.cityName,
          isSfn: parsed.isSfn,
          periodMonth: parsed.periodMonth,
          periodStart: parsed.periodStart,
          periodEnd: parsed.periodEnd,
          status: parsed.status,
          totalRows: parsed.totalRows,
          totalReadings: parsed.totalReadings,
          equipmentBlocks: parsed.equipmentBlocks,
          warnings: parsed.warnings,
          errorMessage: null,
          durationMs: Math.round(performance.now() - startedAt),
        });
      } catch (err) {
        results.push({
          fileName: file.name,
          storagePath: '-',
          batchId: null,
          siteCode: extractMetadataFromFileName(file.name).siteCode ?? 'UNKNOWN',
          cityName: '-',
          isSfn: false,
          periodMonth: extractMetadataFromFileName(file.name).periodMonth ?? '-',
          periodStart: null,
          periodEnd: null,
          status: 'failed',
          totalRows: 0,
          totalReadings: 0,
          equipmentBlocks: [],
          warnings: [],
          errorMessage: err instanceof Error ? err.message : String(err),
          durationMs: Math.round(performance.now() - startedAt),
        });
      }
      setSessionResults([...results]);
    }

    setActiveProgress(null);
    setIsProcessing(false);
  };

  const handleResyncSingleBatch = async (batchId: string) => {
    if (!isConfigured || isProcessing || isBulkResyncing) return;
    setResyncingBatchId(batchId);
    setLastRunMode('resync');
    try {
      const client = createSupabaseClient({ url: supabaseUrl, anonKey: supabaseAnonKey });
      const res = await reprocessBatchFromStorage(client, batchId, {
        onProgress: (ev) => setActiveProgress(ev),
      });
      setSessionResults((prev) => [res, ...prev.filter((r) => r.batchId !== batchId)]);
      await loadHistory();
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : String(err));
    } finally {
      setResyncingBatchId(null);
      setActiveProgress(null);
    }
  };

  const failedBatchesCount = useMemo(
    () => storedBatches.filter((b) => b.status === 'failed' || b.status === 'processing').length,
    [storedBatches]
  );

  const handleResyncAllFailed = async () => {
    if (!isConfigured || isProcessing || isBulkResyncing) return;
    const targets = storedBatches.filter(
      (b) => b.status === 'failed' || b.status === 'processing'
    );
    if (!targets.length) return;

    setIsBulkResyncing(true);
    setLastRunMode('resync');
    setSessionResults([]);
    const client = createSupabaseClient({ url: supabaseUrl, anonKey: supabaseAnonKey });
    const results: FileProcessResult[] = [];

    for (const batch of targets) {
      setResyncingBatchId(batch.id);
      try {
        const res = await reprocessBatchFromStorage(client, batch.id, {
          onProgress: (ev) => setActiveProgress(ev),
        });
        results.push(res);
        setSessionResults([...results]);
      } catch (err) {
        results.push({
          fileName: batch.file_name,
          storagePath: batch.storage_path,
          batchId: batch.id,
          siteCode: batch.site_code,
          cityName: cleanDisplayCity(batch.city_name),
          isSfn: batch.is_sfn,
          periodMonth: batch.period_month,
          periodStart: batch.period_start,
          periodEnd: batch.period_end,
          status: 'failed',
          totalRows: batch.total_rows,
          totalReadings: batch.total_readings,
          equipmentBlocks: batch.equipment_catalog ?? [],
          warnings: batch.warnings ?? [],
          errorMessage: err instanceof Error ? err.message : String(err),
          durationMs: 0,
        });
        setSessionResults([...results]);
      }
    }

    setResyncingBatchId(null);
    setActiveProgress(null);
    setIsBulkResyncing(false);
    await loadHistory();
  };

  const toggleExpand = (key: string) => {
    setExpandedCards((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // Summary metrics for current upload/resync session
  const sessionStats = useMemo(() => {
    return sessionResults.reduce(
      (acc, r) => {
        acc.total += 1;
        if (r.status === 'completed') acc.completed += 1;
        if (r.status === 'empty') acc.empty += 1;
        if (r.status === 'failed') acc.failed += 1;
        acc.rows += r.totalRows;
        acc.readings += r.totalReadings;
        return acc;
      },
      { total: 0, completed: 0, empty: 0, failed: 0, rows: 0, readings: 0 }
    );
  }, [sessionResults]);

  // Distinct filter options from stored Supabase batches
  const availableMonths = useMemo(
    () => Array.from(new Set(storedBatches.map((b) => b.period_month))).sort().reverse(),
    [storedBatches]
  );
  const availableCities = useMemo(
    () =>
      Array.from(new Set(storedBatches.map((b) => cleanDisplayCity(b.city_name, b.site_code)))).sort(),
    [storedBatches]
  );
  const availableSites = useMemo(() => {
    const filteredByCity =
      filterCity === 'ALL'
        ? storedBatches
        : storedBatches.filter((b) => cleanDisplayCity(b.city_name, b.site_code) === filterCity);
    return Array.from(new Set(filteredByCity.map((b) => b.site_code))).sort();
  }, [storedBatches, filterCity]);

  const filteredStoredBatches = useMemo(() => {
    return storedBatches.filter((b) => {
      if (filterMonth !== 'ALL' && b.period_month !== filterMonth) return false;
      if (filterCity !== 'ALL' && cleanDisplayCity(b.city_name, b.site_code) !== filterCity) return false;
      if (filterSite !== 'ALL' && b.site_code !== filterSite) return false;
      return true;
    });
  }, [storedBatches, filterMonth, filterCity, filterSite]);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* Top Navbar */}
      <header className="border-b border-slate-800/80 bg-slate-900/70 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-500/20 text-indigo-400 ring-1 ring-indigo-500/30">
              <Radio className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-semibold tracking-tight text-white">
                Analisa Rented Mux (TX)
              </h1>
              <p className="text-xs text-slate-400">
                TOMS Logsheet Ingestion &amp; Analytics &bull; Bucket{' '}
                <code className="rounded bg-slate-800 px-1.5 py-0.5 text-indigo-300">
                  {TOMS_STORAGE_BUCKET}
                </code>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {/* Navigation Tabs */}
            <nav className="flex items-center rounded-xl border border-slate-800 bg-slate-950 p-1">
              <button
                type="button"
                onClick={() => setActiveTab('upload')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  activeTab === 'upload'
                    ? 'bg-indigo-600 text-white shadow'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <CloudUpload className="h-3.5 w-3.5" />
                Upload &amp; Riwayat Batch
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('dashboard')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  activeTab === 'dashboard'
                    ? 'bg-indigo-600 text-white shadow'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <BarChart3 className="h-3.5 w-3.5" />
                Dashboard Analisa TX
              </button>
            </nav>

            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ring-1 ${
                isConfigured
                  ? 'bg-emerald-500/10 text-emerald-300 ring-emerald-500/30'
                  : 'bg-amber-500/10 text-amber-300 ring-amber-500/30'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  isConfigured ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
              {isConfigured ? 'Connected' : 'Anon Key Kosong'}
            </span>

            <button
              type="button"
              onClick={() => setShowSettings((s) => !s)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700"
            >
              <Settings2 className="h-3.5 w-3.5" />
              Konfigurasi
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
        {/* Supabase Config Drawer */}
        {showSettings && (
          <section className="rounded-2xl border border-indigo-500/30 bg-slate-900/90 p-5 shadow-lg">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
                <Database className="h-4 w-4 text-indigo-400" />
                Koneksi Proyek Supabase (dqdffbgxusdmsuhjcqxr)
              </h2>
              {configSavedMsg && (
                <span className="text-xs font-medium text-emerald-400">{configSavedMsg}</span>
              )}
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-400">
                  Supabase Project URL
                </label>
                <input
                  type="url"
                  value={supabaseUrl}
                  onChange={(e) => setSupabaseUrl(e.target.value)}
                  placeholder="https://dqdffbgxusdmsuhjcqxr.supabase.co"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-400">
                  Supabase Anon Key (atau set VITE_SUPABASE_ANON_KEY di .env)
                </label>
                <input
                  type="password"
                  value={supabaseAnonKey}
                  onChange={(e) => setSupabaseAnonKey(e.target.value)}
                  placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-slate-400">
                Jalankan migrasi{' '}
                <code className="text-indigo-300">20261211000001_init_toms_rented_mux.sql</code> dan{' '}
                <code className="text-indigo-300">
                  20261211000002_fix_rls_view_and_batch_sync.sql
                </code>{' '}
                di SQL Editor Supabase.
              </p>
              <button
                type="button"
                onClick={handleSaveConfig}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-indigo-500"
              >
                Simpan Konfigurasi
              </button>
            </div>
          </section>
        )}

        {activeTab === 'dashboard' ? (
          <TxAnalyticsDashboard
            supabaseUrl={supabaseUrl}
            supabaseAnonKey={supabaseAnonKey}
            isConfigured={isConfigured}
          />
        ) : (
          <>
            {/* Manual Upload Section */}
            <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 shadow-xl">
              <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
                <div>
                  <h2 className="text-base font-semibold text-white">
                    Upload Manual Logsheet Bulanan TOMS (.xlsx)
                  </h2>
                  <p className="mt-1 text-xs text-slate-400">
                    File diupload ke{' '}
                    <code className="text-indigo-300">
                      {TOMS_STORAGE_BUCKET}/&lt;YYYY-MM&gt;/&lt;nama_file&gt;
                    </code>
                    , dibaca kembali dari Storage, dinormalisasi (WIB &rarr; ISO +07:00, angka,
                    label <code className="text-slate-300">EQ-...</code>), lalu di-upsert ke
                    PostgreSQL dan status batch difinalisasi ke <code>completed</code> /{' '}
                    <code>empty</code>.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <label className="text-xs text-slate-400" htmlFor="override-month">
                    Override Folder Bulan (opsional):
                  </label>
                  <input
                    id="override-month"
                    type="month"
                    value={overrideMonth}
                    onChange={(e) => setOverrideMonth(e.target.value)}
                    className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
                  />
                  {overrideMonth && (
                    <button
                      type="button"
                      onClick={() => setOverrideMonth('')}
                      className="text-xs text-slate-400 hover:text-slate-200"
                    >
                      Auto
                    </button>
                  )}
                </div>
              </div>

              {/* Dropzone */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  addFiles(e.dataTransfer.files);
                }}
                onClick={() => fileInputRef.current?.click()}
                className={`cursor-pointer rounded-xl border-2 border-dashed p-8 text-center transition ${
                  isDragging
                    ? 'border-indigo-400 bg-indigo-500/10'
                    : 'border-slate-700 bg-slate-950/60 hover:border-indigo-500/60 hover:bg-slate-950'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx,.xls"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files) addFiles(e.target.files);
                    e.target.value = '';
                  }}
                />
                <CloudUpload className="mx-auto h-10 w-10 text-indigo-400" />
                <p className="mt-3 text-sm font-medium text-slate-200">
                  Seret &amp; lepas file Excel TOMS di sini, atau klik untuk memilih file
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Mendukung multi-upload sekaligus (contoh:{' '}
                  <code>logsheet_TX-BDL-001_2026-11-01_2026-11-25.xlsx</code>,{' '}
                  <code>TX-PMS-001</code> 0 baris, <code>TX-MTR-001</code>,{' '}
                  <code>TX-PLK-001/002</code>)
                </p>
              </div>

              {/* Queued Files */}
              {selectedFiles.length > 0 && (
                <div className="mt-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-300">
                      Antrean File ({selectedFiles.length} file)
                    </span>
                    <button
                      type="button"
                      disabled={isProcessing}
                      onClick={() => setSelectedFiles([])}
                      className="text-xs text-rose-400 hover:text-rose-300 disabled:opacity-50"
                    >
                      Kosongkan Antrean
                    </button>
                  </div>

                  <div className="max-h-56 divide-y divide-slate-800 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/70">
                    {selectedFiles.map((file) => {
                      const meta = extractMetadataFromFileName(file.name);
                      const targetFolder = overrideMonth || meta.periodMonth || 'auto-detect';
                      return (
                        <div
                          key={file.name}
                          className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs"
                        >
                          <div className="flex min-w-0 items-center gap-3">
                            <FileSpreadsheet className="h-4 w-4 shrink-0 text-emerald-400" />
                            <div className="min-w-0">
                              <p className="truncate font-medium text-slate-200">{file.name}</p>
                              <p className="text-[11px] text-slate-400">
                                Site:{' '}
                                <span className="text-indigo-300">{meta.siteCode ?? 'auto'}</span>{' '}
                                &bull; Target Storage:{' '}
                                <code className="text-slate-300">
                                  {targetFolder}/{file.name}
                                </code>{' '}
                                &bull; {(file.size / 1024).toFixed(1)} KB
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={isProcessing}
                            onClick={() => removeQueuedFile(file.name)}
                            className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-rose-400 disabled:opacity-40"
                            title="Hapus file"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  {/* Action Buttons */}
                  <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
                    <button
                      type="button"
                      disabled={isProcessing || isBulkResyncing}
                      onClick={handleLocalPreviewParse}
                      className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-700 disabled:opacity-50"
                    >
                      <Eye className="h-4 w-4" />
                      Preview Parse Lokal (Tanpa Upload)
                    </button>
                    <button
                      type="button"
                      disabled={isProcessing || isBulkResyncing}
                      onClick={handleUploadAndProcess}
                      className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-xs font-semibold text-white shadow-lg shadow-indigo-600/20 transition hover:bg-indigo-500 disabled:opacity-50"
                    >
                      {isProcessing ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <CloudUpload className="h-4 w-4" />
                      )}
                      Upload ke Storage &amp; Proses Upsert ({selectedFiles.length})
                    </button>
                  </div>
                </div>
              )}

              {/* Active Progress Banner */}
              {activeProgress && (
                <div className="mt-4 flex items-center gap-3 rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-4 py-3 text-xs text-indigo-200">
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin text-indigo-400" />
                  <div className="min-w-0">
                    <span className="font-semibold text-white">{activeProgress.fileName}</span>
                    <span className="mx-2 text-indigo-400">&bull;</span>
                    <span>{activeProgress.detail}</span>
                  </div>
                </div>
              )}
            </section>

            {/* Processing Summary for Current Batch */}
            {sessionResults.length > 0 && (
              <section className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-6 shadow-xl">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-semibold text-white">
                      Ringkasan Hasil Pemrosesan{' '}
                      {lastRunMode === 'preview' && (
                        <span className="ml-2 rounded-md bg-sky-500/15 px-2 py-0.5 text-xs font-medium text-sky-300">
                          Mode Preview Lokal
                        </span>
                      )}
                      {lastRunMode === 'resync' && (
                        <span className="ml-2 rounded-md bg-indigo-500/15 px-2 py-0.5 text-xs font-medium text-indigo-300">
                          Hasil Re-sync dari Storage
                        </span>
                      )}
                    </h2>
                    <p className="text-xs text-slate-400">
                      Detail hasil ekstraksi metadata, blok perangkat EQ-..., dan jumlah baris yang
                      diproses per file.
                    </p>
                  </div>
                </div>

                {/* KPI Cards */}
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                  <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5">
                    <p className="text-[11px] text-slate-400">Total File</p>
                    <p className="mt-1 text-xl font-bold text-white">{sessionStats.total}</p>
                  </div>
                  <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-3.5">
                    <p className="text-[11px] text-emerald-300">Completed</p>
                    <p className="mt-1 text-xl font-bold text-emerald-400">
                      {sessionStats.completed}
                    </p>
                  </div>
                  <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-3.5">
                    <p className="text-[11px] text-amber-300">Empty (0 baris)</p>
                    <p className="mt-1 text-xl font-bold text-amber-400">{sessionStats.empty}</p>
                  </div>
                  <div className="rounded-xl border border-rose-500/20 bg-rose-500/5 p-3.5">
                    <p className="text-[11px] text-rose-300">Failed</p>
                    <p className="mt-1 text-xl font-bold text-rose-400">{sessionStats.failed}</p>
                  </div>
                  <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5">
                    <p className="text-[11px] text-slate-400">Walkaround Logs</p>
                    <p className="mt-1 text-xl font-bold text-indigo-300">
                      {sessionStats.rows.toLocaleString('id-ID')}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5">
                    <p className="text-[11px] text-slate-400">Meter Readings</p>
                    <p className="mt-1 text-xl font-bold text-sky-300">
                      {sessionStats.readings.toLocaleString('id-ID')}
                    </p>
                  </div>
                </div>

                {/* Per-File Result Cards */}
                <div className="space-y-3">
                  {sessionResults.map((res, idx) => {
                    const cardKey = `${res.fileName}-${idx}`;
                    const isExpanded = Boolean(expandedCards[cardKey]);
                    const displayCity = cleanDisplayCity(res.cityName);
                    return (
                      <div
                        key={cardKey}
                        className="rounded-xl border border-slate-800 bg-slate-950/80 transition hover:border-slate-700"
                      >
                        <div
                          onClick={() => toggleExpand(cardKey)}
                          className="flex cursor-pointer flex-wrap items-center justify-between gap-4 p-4"
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="rounded-md bg-indigo-500/20 px-2 py-0.5 font-mono text-xs font-semibold text-indigo-300">
                                {res.siteCode}
                              </span>
                              <span className="text-sm font-semibold text-white">
                                {displayCity}
                              </span>
                              {res.isSfn && (
                                <span className="rounded-md bg-purple-500/20 px-2 py-0.5 text-[11px] font-semibold text-purple-300 ring-1 ring-purple-500/30">
                                  SFN
                                </span>
                              )}
                              <span className="rounded-md bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-slate-300">
                                {res.periodMonth}
                              </span>
                              <StatusBadge status={res.status} />
                            </div>
                            <p className="truncate text-xs text-slate-400">
                              <FolderOpen className="mr-1 inline h-3.5 w-3.5 text-slate-500" />
                              <code>{res.storagePath}</code> &bull; {res.durationMs} ms
                            </p>
                          </div>

                          <div className="flex items-center gap-5 text-xs">
                            <div className="text-right">
                              <p className="text-slate-400">Perangkat</p>
                              <p className="font-semibold text-slate-100">
                                {res.equipmentBlocks.length} EQ
                              </p>
                            </div>
                            <div className="text-right">
                              <p className="text-slate-400">Walkaround</p>
                              <p className="font-semibold text-indigo-300">
                                {res.totalRows.toLocaleString('id-ID')}
                              </p>
                            </div>
                            <div className="text-right">
                              <p className="text-slate-400">Readings</p>
                              <p className="font-semibold text-sky-300">
                                {res.totalReadings.toLocaleString('id-ID')}
                              </p>
                            </div>
                            {isExpanded ? (
                              <ChevronUp className="h-4 w-4 text-slate-400" />
                            ) : (
                              <ChevronDown className="h-4 w-4 text-slate-400" />
                            )}
                          </div>
                        </div>

                        {isExpanded && (
                          <div className="space-y-3 border-t border-slate-800/80 px-4 py-4 text-xs">
                            {res.errorMessage && (
                              <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-rose-200">
                                <strong>Error Detail:</strong> {res.errorMessage}
                              </div>
                            )}

                            {res.warnings.length > 0 && (
                              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-amber-200">
                                <p className="mb-1 font-semibold">Catatan / Kasus Khusus:</p>
                                <ul className="list-disc space-y-0.5 pl-4">
                                  {res.warnings.map((w, i) => (
                                    <li key={i}>{w}</li>
                                  ))}
                                </ul>
                              </div>
                            )}

                            <div>
                              <p className="mb-2 flex items-center gap-1.5 font-semibold text-slate-300">
                                <Cpu className="h-3.5 w-3.5 text-indigo-400" />
                                Daftar Blok Perangkat ({res.equipmentBlocks.length})
                              </p>
                              {res.equipmentBlocks.length === 0 ? (
                                <p className="text-slate-500">
                                  Tidak ada blok perangkat EQ-... terdeteksi pada file ini.
                                </p>
                              ) : (
                                <div className="grid gap-2 md:grid-cols-2">
                                  {res.equipmentBlocks.map((eq: EquipmentBlock) => (
                                    <div
                                      key={eq.eqCode}
                                      className="rounded-lg border border-slate-800 bg-slate-900/90 p-3"
                                    >
                                      <div className="flex flex-wrap items-center gap-2">
                                        <span className="font-mono font-semibold text-indigo-300">
                                          {eq.eqCode}
                                        </span>
                                        <span className="text-slate-400">&middot;</span>
                                        <span className="font-medium text-slate-100">
                                          {eq.deviceModel || '(Model tidak tercantum)'}
                                        </span>
                                        {eq.hadGluedTimestampLabel && (
                                          <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                                            Waktu (WIB) dibersihkan
                                          </span>
                                        )}
                                      </div>
                                      <p className="mt-1.5 text-[11px] text-slate-400">
                                        Parameter ({eq.parameters.length}):{' '}
                                        {eq.parameters.join(', ') || '-'}
                                      </p>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Stored Batches in Supabase with Month / City / Site Filter & Re-sync */}
            <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 shadow-xl">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="flex items-center gap-2 text-base font-semibold text-white">
                    <Database className="h-4 w-4 text-indigo-400" />
                    Riwayat Batch Tersimpan di Supabase ({storedBatches.length})
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-400">
                    Gunakan tombol <strong>Re-sync Batch</strong> untuk memproses ulang file yang
                    sudah ada di bucket <code>{TOMS_STORAGE_BUCKET}</code> tanpa upload ulang.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {failedBatchesCount > 0 && (
                    <button
                      type="button"
                      disabled={!isConfigured || isProcessing || isBulkResyncing}
                      onClick={() => void handleResyncAllFailed()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-200 ring-1 ring-amber-500/40 transition hover:bg-amber-500/25 disabled:opacity-50"
                    >
                      {isBulkResyncing ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RotateCcw className="h-3.5 w-3.5" />
                      )}
                      Re-sync Semua Failed ({failedBatchesCount})
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={!isConfigured || isLoadingHistory}
                    onClick={() => void loadHistory()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700 disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${isLoadingHistory ? 'animate-spin' : ''}`} />
                    Muat Ulang
                  </button>
                </div>
              </div>

              {/* Filter Controls */}
              <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                <span className="flex items-center gap-1.5 text-xs font-medium text-slate-400">
                  <Filter className="h-3.5 w-3.5" />
                  Filter:
                </span>

                <select
                  value={filterMonth}
                  onChange={(e) => setFilterMonth(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
                >
                  <option value="ALL">Semua Bulan ({availableMonths.length})</option>
                  {availableMonths.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>

                <select
                  value={filterCity}
                  onChange={(e) => {
                    setFilterCity(e.target.value);
                    setFilterSite('ALL');
                  }}
                  className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
                >
                  <option value="ALL">Semua Kota ({availableCities.length})</option>
                  {availableCities.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>

                <select
                  value={filterSite}
                  onChange={(e) => setFilterSite(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
                >
                  <option value="ALL">Semua TX Site ({availableSites.length})</option>
                  {availableSites.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>

                {(filterMonth !== 'ALL' || filterCity !== 'ALL' || filterSite !== 'ALL') && (
                  <button
                    type="button"
                    onClick={() => {
                      setFilterMonth('ALL');
                      setFilterCity('ALL');
                      setFilterSite('ALL');
                    }}
                    className="text-xs text-indigo-400 hover:text-indigo-300"
                  >
                    Reset Filter
                  </button>
                )}
              </div>

              {historyError && (
                <div className="mb-4 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
                  {historyError}
                </div>
              )}

              <div className="overflow-x-auto rounded-xl border border-slate-800">
                <table className="min-w-full divide-y divide-slate-800 text-left text-xs">
                  <thead className="bg-slate-950/80 text-slate-400">
                    <tr>
                      <th className="px-4 py-3 font-medium">TX Site</th>
                      <th className="px-4 py-3 font-medium">Kota</th>
                      <th className="px-4 py-3 font-medium">Periode</th>
                      <th className="px-4 py-3 font-medium">Storage Path</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                      <th className="px-4 py-3 text-right font-medium">EQ</th>
                      <th className="px-4 py-3 text-right font-medium">Rows</th>
                      <th className="px-4 py-3 text-right font-medium">Readings</th>
                      <th className="px-4 py-3 text-right font-medium">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70 bg-slate-950/40">
                    {!isConfigured ? (
                      <tr>
                        <td colSpan={9} className="px-4 py-8 text-center text-slate-500">
                          Masukkan Anon Key Supabase untuk menampilkan riwayat batch tersimpan.
                        </td>
                      </tr>
                    ) : filteredStoredBatches.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="px-4 py-8 text-center text-slate-500">
                          Belum ada data batch yang sesuai dengan filter.
                        </td>
                      </tr>
                    ) : (
                      filteredStoredBatches.map((batch) => {
                        const isThisResyncing = resyncingBatchId === batch.id;
                        return (
                          <tr key={batch.id} className="hover:bg-slate-900/60">
                            <td className="whitespace-nowrap px-4 py-3">
                              <span className="font-mono font-semibold text-indigo-300">
                                {batch.site_code}
                              </span>
                              {batch.is_sfn && (
                                <span className="ml-1.5 rounded bg-purple-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-purple-300">
                                  SFN
                                </span>
                              )}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-slate-200">
                              {cleanDisplayCity(batch.city_name, batch.site_code)}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 font-mono text-slate-300">
                              {batch.period_month}
                            </td>
                            <td className="max-w-xs truncate px-4 py-3 font-mono text-[11px] text-slate-400">
                              <div>{batch.storage_path}</div>
                              {batch.error_message && (
                                <div
                                  className="mt-0.5 truncate text-[10px] text-rose-400"
                                  title={batch.error_message}
                                >
                                  Error: {batch.error_message}
                                </div>
                              )}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3">
                              <StatusBadge status={batch.status} />
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-right text-slate-300">
                              {batch.equipment_count}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-right font-medium text-indigo-300">
                              {batch.total_rows.toLocaleString('id-ID')}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-right font-medium text-sky-300">
                              {batch.total_readings.toLocaleString('id-ID')}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-right">
                              <button
                                type="button"
                                disabled={isProcessing || isBulkResyncing || isThisResyncing}
                                onClick={() => void handleResyncSingleBatch(batch.id)}
                                className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-1 text-[11px] font-medium text-indigo-200 transition hover:bg-indigo-500/20 disabled:opacity-40"
                                title="Proses ulang file dari Supabase Storage tanpa upload ulang"
                              >
                                {isThisResyncing ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <RotateCcw className="h-3 w-3" />
                                )}
                                Re-sync Batch
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
