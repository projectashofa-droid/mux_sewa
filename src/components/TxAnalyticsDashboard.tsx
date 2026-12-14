import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Filter,
  Loader2,
  Presentation,
  Radio,
  RefreshCw,
  ShieldAlert,
  TrendingUp,
  Wrench,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { createSupabaseClient } from '../lib/supabase';
import {
  computeDashboardAnalytics,
  fetchAnalyticsMetadata,
  fetchMeterReadingsPaginated,
  fetchWalkaroundLogsBySitePaginated,
  getPreviousMonth,
  type EquipmentCategoryFilter,
  type RawMeterReadingRow,
  type TxSiteRecord,
} from '../lib/txAnalyticsService';
import { exportAnalyticsToPdf, exportAnalyticsToPptx } from '../lib/txReportExporter';

interface Props {
  supabaseUrl: string;
  supabaseAnonKey: string;
  isConfigured: boolean;
}

const LINE_COLORS = [
  '#818cf8',
  '#38bdf8',
  '#34d399',
  '#fbbf24',
  '#f472b6',
  '#a78bfa',
  '#fb923c',
  '#2dd4bf',
];

function DeltaBadge({
  current,
  previous,
  prevMonth,
  suffix = '',
  lowerIsBetter = false,
}: {
  current: number | null;
  previous: number | null;
  prevMonth: string | null;
  suffix?: string;
  lowerIsBetter?: boolean;
}) {
  if (current === null || previous === null || !prevMonth) return null;
  const diff = Math.round((current - previous) * 100) / 100;
  if (diff === 0) {
    return (
      <span className="mt-1 inline-flex items-center gap-0.5 text-[11px] text-slate-400">
        Stabil vs {prevMonth}
      </span>
    );
  }
  const isGood = lowerIsBetter ? diff < 0 : diff > 0;
  return (
    <span
      className={`mt-1 inline-flex items-center gap-0.5 text-[11px] font-medium ${
        isGood ? 'text-emerald-400' : 'text-rose-400'
      }`}
    >
      {diff > 0 ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownRight className="h-3 w-3" />}
      {diff > 0 ? `+${diff}` : diff}
      {suffix} vs {prevMonth}
    </span>
  );
}

export default function TxAnalyticsDashboard({
  supabaseUrl,
  supabaseAnonKey,
  isConfigured,
}: Props) {
  const [sites, setSites] = useState<TxSiteRecord[]>([]);
  const [months, setMonths] = useState<string[]>([]);

  const [selectedMonth, setSelectedMonth] = useState<string>('');
  const [selectedCity, setSelectedCity] = useState<string>('ALL');
  const [selectedSite, setSelectedSite] = useState<string>('ALL');
  const [selectedCategory, setSelectedCategory] = useState<EquipmentCategoryFilter>('ALL');
  const [selectedEquipment, setSelectedEquipment] = useState<string>('ALL');

  const [readings, setReadings] = useState<RawMeterReadingRow[]>([]);
  const [walkaroundCountBySite, setWalkaroundCountBySite] = useState<Map<string, number>>(
    new Map()
  );
  const [prevReadings, setPrevReadings] = useState<RawMeterReadingRow[]>([]);
  const [prevWalkaroundCountBySite, setPrevWalkaroundCountBySite] = useState<Map<string, number>>(
    new Map()
  );

  const [isLoadingMeta, setIsLoadingMeta] = useState(false);
  const [isLoadingData, setIsLoadingData] = useState(false);
  const [loadingStatus, setLoadingStatus] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isExportingPptx, setIsExportingPptx] = useState(false);

  const [anomalyTypeFilter, setAnomalyTypeFilter] = useState<string>('ALL');
  const [anomalyPage, setAnomalyPage] = useState<number>(1);
  const ANOMALY_PAGE_SIZE = 20;

  // 1. Load metadata (sites & available months)
  const loadMeta = useCallback(async () => {
    if (!isConfigured) return;
    setIsLoadingMeta(true);
    setErrorMsg(null);
    try {
      const client = createSupabaseClient({ url: supabaseUrl, anonKey: supabaseAnonKey });
      const meta = await fetchAnalyticsMetadata(client);
      setSites(meta.sites);
      setMonths(meta.months);
      setSelectedMonth((prev) => (prev && meta.months.includes(prev) ? prev : (meta.months[0] ?? '')));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setIsLoadingMeta(false);
    }
  }, [isConfigured, supabaseUrl, supabaseAnonKey]);

  useEffect(() => {
    void loadMeta();
  }, [loadMeta]);

  const availableCities = useMemo(
    () => Array.from(new Set(sites.map((s) => s.city_name))).sort(),
    [sites]
  );

  const availableSitesForCity = useMemo(() => {
    const filtered =
      selectedCity === 'ALL' ? sites : sites.filter((s) => s.city_name === selectedCity);
    return filtered.sort((a, b) => a.site_code.localeCompare(b.site_code));
  }, [sites, selectedCity]);

  const targetSiteCodes = useMemo(() => {
    if (selectedSite !== 'ALL') return [selectedSite];
    if (selectedCity !== 'ALL') return availableSitesForCity.map((s) => s.site_code);
    return undefined;
  }, [selectedSite, selectedCity, availableSitesForCity]);

  // 2. Load paginated data for selectedMonth & previousMonth
  const loadPeriodData = useCallback(async () => {
    if (!isConfigured || !selectedMonth) return;
    setIsLoadingData(true);
    setErrorMsg(null);
    setLoadingStatus(`Memuat meter_readings ${selectedMonth}...`);

    try {
      const client = createSupabaseClient({ url: supabaseUrl, anonKey: supabaseAnonKey });
      const prevMonth = getPreviousMonth(selectedMonth);
      const hasPrevInDb = Boolean(prevMonth && months.includes(prevMonth));

      const [curReadings, curWalkarounds] = await Promise.all([
        fetchMeterReadingsPaginated(client, {
          periodMonth: selectedMonth,
          siteCodes: targetSiteCodes,
          onProgress: (n) =>
            setLoadingStatus(`Memuat ${selectedMonth}... ${n.toLocaleString('id-ID')} readings`),
        }),
        fetchWalkaroundLogsBySitePaginated(client, {
          periodMonth: selectedMonth,
          siteCodes: targetSiteCodes,
        }),
      ]);

      setReadings(curReadings);
      setWalkaroundCountBySite(curWalkarounds);

      if (hasPrevInDb && prevMonth) {
        setLoadingStatus(`Memuat pembanding bulan sebelumnya (${prevMonth})...`);
        const [pReadings, pWalkarounds] = await Promise.all([
          fetchMeterReadingsPaginated(client, {
            periodMonth: prevMonth,
            siteCodes: targetSiteCodes,
          }),
          fetchWalkaroundLogsBySitePaginated(client, {
            periodMonth: prevMonth,
            siteCodes: targetSiteCodes,
          }),
        ]);
        setPrevReadings(pReadings);
        setPrevWalkaroundCountBySite(pWalkarounds);
      } else {
        setPrevReadings([]);
        setPrevWalkaroundCountBySite(new Map());
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setIsLoadingData(false);
      setLoadingStatus('');
    }
  }, [isConfigured, selectedMonth, supabaseUrl, supabaseAnonKey, targetSiteCodes, months]);

  useEffect(() => {
    void loadPeriodData();
  }, [loadPeriodData]);

  // Reset pagination when filters change
  useEffect(() => {
    setAnomalyPage(1);
  }, [selectedMonth, selectedCity, selectedSite, selectedCategory, selectedEquipment, anomalyTypeFilter]);

  const previousMonth = useMemo(
    () => (selectedMonth ? getPreviousMonth(selectedMonth) : null),
    [selectedMonth]
  );

  // 3. Compute Analytics
  const analytics = useMemo(() => {
    return computeDashboardAnalytics({
      periodMonth: selectedMonth || '-',
      previousMonth,
      sites,
      readings,
      walkaroundCountBySite,
      previousReadings: prevReadings,
      previousWalkaroundCountBySite: prevWalkaroundCountBySite,
      categoryFilter: selectedCategory,
      equipmentKeyFilter: selectedEquipment,
    });
  }, [
    selectedMonth,
    previousMonth,
    sites,
    readings,
    walkaroundCountBySite,
    prevReadings,
    prevWalkaroundCountBySite,
    selectedCategory,
    selectedEquipment,
  ]);

  const filteredEquipmentOptions = useMemo(() => {
    if (selectedCategory === 'ALL') return analytics.equipmentOptions;
    return analytics.equipmentOptions.filter((e) => e.category === selectedCategory);
  }, [analytics.equipmentOptions, selectedCategory]);

  const filteredAnomalies = useMemo(() => {
    if (anomalyTypeFilter === 'ALL') return analytics.anomalies;
    return analytics.anomalies.filter((a) => a.anomalyType === anomalyTypeFilter);
  }, [analytics.anomalies, anomalyTypeFilter]);

  const totalAnomalyPages = Math.max(1, Math.ceil(filteredAnomalies.length / ANOMALY_PAGE_SIZE));
  const pagedAnomalies = useMemo(() => {
    const start = (anomalyPage - 1) * ANOMALY_PAGE_SIZE;
    return filteredAnomalies.slice(start, start + ANOMALY_PAGE_SIZE);
  }, [filteredAnomalies, anomalyPage]);

  const selectedEquipmentLabel = useMemo(() => {
    if (selectedEquipment === 'ALL') return 'Semua Perangkat';
    return (
      analytics.equipmentOptions.find((e) => e.key === selectedEquipment)?.label ?? selectedEquipment
    );
  }, [selectedEquipment, analytics.equipmentOptions]);

  const handleExportPdf = () => {
    exportAnalyticsToPdf(analytics, {
      periodMonth: selectedMonth || '-',
      cityName: selectedCity === 'ALL' ? 'Semua Kota' : selectedCity,
      siteCode: selectedSite === 'ALL' ? 'ALL' : selectedSite,
      category: selectedCategory,
      equipmentLabel: selectedEquipmentLabel,
    });
  };

  const handleExportPptx = async () => {
    setIsExportingPptx(true);
    try {
      await exportAnalyticsToPptx(analytics, {
        periodMonth: selectedMonth || '-',
        cityName: selectedCity === 'ALL' ? 'Semua Kota' : selectedCity,
        siteCode: selectedSite === 'ALL' ? 'ALL' : selectedSite,
        category: selectedCategory,
        equipmentLabel: selectedEquipmentLabel,
      });
    } finally {
      setIsExportingPptx(false);
    }
  };

  if (!isConfigured) {
    return (
      <div className="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-8 text-center">
        <ShieldAlert className="mx-auto h-10 w-10 text-amber-400" />
        <h3 className="mt-3 text-base font-semibold text-white">
          Konfigurasi Supabase Diperlukan
        </h3>
        <p className="mt-1 text-xs text-slate-400">
          Klik tombol <strong>Konfigurasi Supabase</strong> di pojok kanan atas dan masukkan Anon
          Key proyek <code>dqdffbgxusdmsuhjcqxr</code> untuk memuat Dashboard Analisa TX.
        </p>
      </div>
    );
  }

  const { kpi, previousKpi } = analytics;

  return (
    <div className="space-y-6">
      {/* Filter & Export Toolbar */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 shadow-xl">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold text-white">
              <TrendingUp className="h-4 w-4 text-indigo-400" />
              Dashboard Analisa Rented Mux (TX) Multi-Bulan
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Query terpaginasi otomatis (&gt;1.000 baris) &bull; Total dimuat:{' '}
              <span className="font-semibold text-indigo-300">
                {analytics.totalReadingsLoaded.toLocaleString('id-ID')}
              </span>{' '}
              meter readings
              {analytics.hasPreviousMonthData && previousMonth && (
                <span className="ml-2 rounded bg-indigo-500/15 px-2 py-0.5 text-[11px] text-indigo-300">
                  Pembanding MoM: {previousMonth}
                </span>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isLoadingData || isLoadingMeta}
              onClick={() => void loadPeriodData()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isLoadingData ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              disabled={isLoadingData || !selectedMonth}
              onClick={handleExportPdf}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/20 disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              Export PDF
            </button>
            <button
              type="button"
              disabled={isLoadingData || isExportingPptx || !selectedMonth}
              onClick={() => void handleExportPptx()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/20 disabled:opacity-50"
            >
              {isExportingPptx ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Presentation className="h-3.5 w-3.5" />
              )}
              Export PPTX
            </button>
          </div>
        </div>

        {/* Filter Selectors */}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-400">
              Bulan (period_month)
            </label>
            <select
              value={selectedMonth}
              onChange={(e) => {
                setSelectedMonth(e.target.value);
                setSelectedEquipment('ALL');
              }}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
            >
              {months.length === 0 && <option value="">Belum ada bulan</option>}
              {months.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-400">
              Kota (city_name)
            </label>
            <select
              value={selectedCity}
              onChange={(e) => {
                setSelectedCity(e.target.value);
                setSelectedSite('ALL');
                setSelectedEquipment('ALL');
              }}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
            >
              <option value="ALL">Semua Kota ({availableCities.length})</option>
              {availableCities.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-400">
              TX Site (site_code unik)
            </label>
            <select
              value={selectedSite}
              onChange={(e) => {
                setSelectedSite(e.target.value);
                setSelectedEquipment('ALL');
              }}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
            >
              <option value="ALL">Semua TX Site ({availableSitesForCity.length})</option>
              {availableSitesForCity.map((s) => (
                <option key={s.site_code} value={s.site_code}>
                  {s.site_code} — {s.city_name}
                  {s.is_sfn ? ' (SFN)' : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-400">
              Kategori Perangkat
            </label>
            <select
              value={selectedCategory}
              onChange={(e) => {
                setSelectedCategory(e.target.value as EquipmentCategoryFilter);
                setSelectedEquipment('ALL');
              }}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
            >
              <option value="ALL">Semua (IRD &amp; Encoder)</option>
              <option value="IRD">IRD / Receiver</option>
              <option value="ENCODER">Encoder / Mux</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-400">
              Perangkat (EQ · Model)
            </label>
            <select
              value={selectedEquipment}
              onChange={(e) => setSelectedEquipment(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
            >
              <option value="ALL">Semua Perangkat ({filteredEquipmentOptions.length})</option>
              {filteredEquipmentOptions.map((eq) => (
                <option key={eq.key} value={eq.key}>
                  [{eq.category}] {eq.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {isLoadingData && (
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-4 py-2.5 text-xs text-indigo-200">
            <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />
            <span>{loadingStatus || 'Memuat data dari Supabase...'}</span>
          </div>
        )}

        {errorMsg && (
          <div className="mt-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
            {errorMsg}
          </div>
        )}
      </section>

      {/* KPI Cards */}
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
        <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-4">
          <p className="text-[11px] font-medium text-slate-400">Walkaround Logs</p>
          <p className="mt-1.5 text-2xl font-bold text-white">
            {kpi.walkaroundLogs.toLocaleString('id-ID')}
          </p>
          <DeltaBadge
            current={kpi.walkaroundLogs}
            previous={previousKpi?.walkaroundLogs ?? null}
            prevMonth={previousMonth}
          />
        </div>

        <div className="rounded-xl border border-indigo-500/25 bg-indigo-500/5 p-4">
          <p className="text-[11px] font-medium text-indigo-300">C/N Avg (dB)</p>
          <p className="mt-1.5 text-2xl font-bold text-indigo-200">
            {kpi.cnAvg !== null ? `${kpi.cnAvg} dB` : '-'}
          </p>
          <p className="mt-0.5 text-[10px] text-slate-400">
            Min: {kpi.cnMin !== null ? `${kpi.cnMin}` : '-'} &bull; Max:{' '}
            {kpi.cnMax !== null ? `${kpi.cnMax}` : '-'}
          </p>
          <DeltaBadge
            current={kpi.cnAvg}
            previous={previousKpi?.cnAvg ?? null}
            prevMonth={previousMonth}
            suffix=" dB"
          />
        </div>

        <div className="rounded-xl border border-sky-500/25 bg-sky-500/5 p-4">
          <p className="text-[11px] font-medium text-sky-300">Signal Quality Avg</p>
          <p className="mt-1.5 text-2xl font-bold text-sky-200">
            {kpi.signalQualityAvg !== null ? `${kpi.signalQualityAvg}%` : '-'}
          </p>
          <p className="mt-0.5 text-[10px] text-slate-400">
            Min: {kpi.signalQualityMin !== null ? `${kpi.signalQualityMin}%` : '-'}
          </p>
          <DeltaBadge
            current={kpi.signalQualityAvg}
            previous={previousKpi?.signalQualityAvg ?? null}
            prevMonth={previousMonth}
            suffix="%"
          />
        </div>

        <div className="rounded-xl border border-amber-500/25 bg-amber-500/5 p-4">
          <p className="text-[11px] font-medium text-amber-300">Total Unlock (Status=1)</p>
          <p className="mt-1.5 text-2xl font-bold text-amber-300">
            {kpi.totalUnlock.toLocaleString('id-ID')}
          </p>
          <DeltaBadge
            current={kpi.totalUnlock}
            previous={previousKpi?.totalUnlock ?? null}
            prevMonth={previousMonth}
            lowerIsBetter
          />
        </div>

        <div className="rounded-xl border border-rose-500/25 bg-rose-500/5 p-4">
          <p className="text-[11px] font-medium text-rose-300">Encoder Alarm (=2)</p>
          <p className="mt-1.5 text-2xl font-bold text-rose-300">
            {kpi.totalEncoderAlarm.toLocaleString('id-ID')}
          </p>
          <DeltaBadge
            current={kpi.totalEncoderAlarm}
            previous={previousKpi?.totalEncoderAlarm ?? null}
            prevMonth={previousMonth}
            lowerIsBetter
          />
        </div>

        <div className="rounded-xl border border-rose-500/25 bg-rose-500/5 p-4">
          <p className="text-[11px] font-medium text-rose-300">Video/Audio NOK (=2)</p>
          <p className="mt-1.5 text-2xl font-bold text-rose-300">
            {kpi.totalVideoAudioNok.toLocaleString('id-ID')}
          </p>
          <DeltaBadge
            current={kpi.totalVideoAudioNok}
            previous={previousKpi?.totalVideoAudioNok ?? null}
            prevMonth={previousMonth}
            lowerIsBetter
          />
        </div>

        <div className="rounded-xl border border-purple-500/25 bg-purple-500/5 p-4">
          <p className="text-[11px] font-medium text-purple-300">Drop/Lonjakan Bitrate</p>
          <p className="mt-1.5 text-2xl font-bold text-purple-300">
            {kpi.totalBitrateAnomalies.toLocaleString('id-ID')}
          </p>
          <DeltaBadge
            current={kpi.totalBitrateAnomalies}
            previous={previousKpi?.totalBitrateAnomalies ?? null}
            prevMonth={previousMonth}
            lowerIsBetter
          />
        </div>
      </section>

      {/* Charts Grid */}
      <section className="grid gap-6 lg:grid-cols-2">
        {/* IRD Trend Chart */}
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 shadow-xl">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
                <Radio className="h-4 w-4 text-sky-400" />
                Tren Metrik IRD (C/N, Signal Quality, Signal Strength, Program Out)
              </h3>
              <p className="text-[11px] text-slate-400">
                Agregasi per timestamp WIB ({analytics.irdTrend.length} titik waktu)
              </p>
            </div>
          </div>

          {analytics.irdTrend.length === 0 ? (
            <div className="flex h-64 items-center justify-center text-xs text-slate-500">
              Tidak ada data metrik IRD pada filter yang dipilih.
            </div>
          ) : (
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={analytics.irdTrend}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                  <XAxis dataKey="tsLabel" stroke="#64748b" tick={{ fontSize: 10 }} />
                  <YAxis stroke="#64748b" tick={{ fontSize: 10 }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderColor: '#334155',
                      fontSize: '12px',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Line
                    type="monotone"
                    dataKey="cn"
                    name="C/N (dB)"
                    stroke="#818cf8"
                    strokeWidth={2}
                    dot={false}
                    connectNulls
                  />
                  <Line
                    type="monotone"
                    dataKey="signalQuality"
                    name="Signal Quality (%)"
                    stroke="#38bdf8"
                    strokeWidth={2}
                    dot={false}
                    connectNulls
                  />
                  <Line
                    type="monotone"
                    dataKey="signalStrength"
                    name="Signal Strength"
                    stroke="#34d399"
                    strokeWidth={1.5}
                    dot={false}
                    connectNulls
                  />
                  <Line
                    type="monotone"
                    dataKey="programOut"
                    name="Program Out"
                    stroke="#fbbf24"
                    strokeWidth={1.5}
                    dot={false}
                    connectNulls
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Encoder Bitrate Trend Chart */}
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 shadow-xl">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
                <Activity className="h-4 w-4 text-emerald-400" />
                Tren Bitrate Encoder per Program
              </h3>
              <p className="text-[11px] text-slate-400">
                Menampilkan hingga 8 parameter bitrate ({analytics.bitrateSeriesKeys.length} seri)
              </p>
            </div>
          </div>

          {analytics.encoderBitrateTrend.length === 0 || analytics.bitrateSeriesKeys.length === 0 ? (
            <div className="flex h-64 items-center justify-center text-xs text-slate-500">
              Tidak ada data bitrate encoder pada filter yang dipilih.
            </div>
          ) : (
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={analytics.encoderBitrateTrend}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                  <XAxis dataKey="tsLabel" stroke="#64748b" tick={{ fontSize: 10 }} />
                  <YAxis stroke="#64748b" tick={{ fontSize: 10 }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderColor: '#334155',
                      fontSize: '12px',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  {analytics.bitrateSeriesKeys.map((seriesKey, idx) => (
                    <Line
                      key={seriesKey}
                      type="monotone"
                      dataKey={seriesKey}
                      name={seriesKey}
                      stroke={LINE_COLORS[idx % LINE_COLORS.length]}
                      strokeWidth={1.8}
                      dot={false}
                      connectNulls
                    />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </section>

      {/* Daily Unlock, Alarm, Video/Audio NOK & Bitrate Anomalies Chart */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 shadow-xl">
        <div className="mb-4">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
            <AlertOctagon className="h-4 w-4 text-rose-400" />
            Distribusi Harian Unlock, Encoder Alarm, Video/Audio NOK &amp; Anomali Bitrate
          </h3>
          <p className="text-[11px] text-slate-400">
            Jumlah kejadian per tanggal (WIB) untuk mengidentifikasi pola gangguan berulang.
          </p>
        </div>

        {analytics.encoderEventTrend.length === 0 ? (
          <div className="flex h-52 items-center justify-center text-xs text-emerald-400">
            <CheckCircle2 className="mr-2 h-4 w-4" />
            Tidak ada kejadian Unlock, Alarm, Video/Audio NOK, atau Anomali Bitrate pada periode
            ini.
          </div>
        ) : (
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={analytics.encoderEventTrend}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                <XAxis dataKey="dateLabel" stroke="#64748b" tick={{ fontSize: 10 }} />
                <YAxis stroke="#64748b" tick={{ fontSize: 10 }} allowDecimals={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    borderColor: '#334155',
                    fontSize: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <Bar dataKey="unlock" name="Unlock (=1)" stackId="a" fill="#fbbf24" />
                <Bar dataKey="encoderAlarm" name="Encoder Alarm (=2)" stackId="a" fill="#f43f5e" />
                <Bar dataKey="videoAudioNok" name="Video/Audio NOK (=2)" stackId="a" fill="#fb7185" />
                <Bar dataKey="bitrateAnomaly" name="Bitrate Drop/Spike" stackId="a" fill="#a78bfa" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>

      {/* Automatic Technical Recommendations per Site */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 shadow-xl">
        <div className="mb-4">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
            <Wrench className="h-4 w-4 text-amber-400" />
            Ringkasan Rekomendasi Teknis Otomatis per Site ({analytics.siteRecommendations.length}{' '}
            Site)
          </h3>
          <p className="text-[11px] text-slate-400">
            Diagnosis otomatis berdasarkan ambang C/N, Signal Quality, Unlock, Encoder Alarm,
            Video/Audio NOK, dan stabilitas Bitrate.
          </p>
        </div>

        {analytics.siteRecommendations.length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-500">
            Belum ada data site untuk periode yang dipilih.
          </p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {analytics.siteRecommendations.map((site) => (
              <div
                key={site.siteCode}
                className={`rounded-xl border p-4 ${
                  site.healthStatus === 'critical'
                    ? 'border-rose-500/30 bg-rose-500/5'
                    : site.healthStatus === 'warning'
                      ? 'border-amber-500/30 bg-amber-500/5'
                      : 'border-emerald-500/20 bg-slate-950/60'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-indigo-500/20 px-2 py-0.5 font-mono text-xs font-semibold text-indigo-300">
                      {site.siteCode}
                    </span>
                    <span className="text-sm font-semibold text-white">{site.cityName}</span>
                    {site.isSfn && (
                      <span className="rounded bg-purple-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-purple-300">
                        SFN
                      </span>
                    )}
                  </div>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                      site.healthStatus === 'critical'
                        ? 'bg-rose-500/20 text-rose-300'
                        : site.healthStatus === 'warning'
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'bg-emerald-500/20 text-emerald-300'
                    }`}
                  >
                    {site.healthStatus}
                  </span>
                </div>

                <div className="mt-2.5 flex flex-wrap gap-3 text-[11px] text-slate-400">
                  <span>Logs: {site.walkaroundCount}</span>
                  <span>C/N: {site.cnAvg !== null ? `${site.cnAvg} dB` : '-'}</span>
                  <span>SQ: {site.signalQualityAvg !== null ? `${site.signalQualityAvg}%` : '-'}</span>
                  <span>Unlock: {site.unlockCount}</span>
                  <span>Alarm: {site.alarmCount}</span>
                  <span>V/A NOK: {site.videoAudioNokCount}</span>
                  <span>Bitrate Anom: {site.bitrateAnomalyCount}</span>
                </div>

                <ul className="mt-3 list-disc space-y-1 pl-4 text-xs text-slate-200">
                  {site.recommendations.map((rec, i) => (
                    <li key={i}>{rec}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Anomalies Table */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 shadow-xl">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
              <AlertTriangle className="h-4 w-4 text-rose-400" />
              Daftar Anomali Terdeteksi ({filteredAnomalies.length.toLocaleString('id-ID')})
            </h3>
            <p className="text-[11px] text-slate-400">
              Menampilkan kejadian Unlock, Encoder Alarm, Video/Audio NOK, C/N rendah, Signal
              Quality rendah, dan drop/lonjakan Bitrate.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <Filter className="h-3.5 w-3.5 text-slate-400" />
            <select
              value={anomalyTypeFilter}
              onChange={(e) => setAnomalyTypeFilter(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
            >
              <option value="ALL">Semua Tipe Anomali</option>
              <option value="Unlock">Unlock (=1)</option>
              <option value="Encoder Alarm">Encoder Alarm (=2)</option>
              <option value="Video/Audio Nok">Video/Audio NOK (=2)</option>
              <option value="C/N Rendah">C/N Rendah (&lt;10 dB)</option>
              <option value="Signal Quality Rendah">Signal Quality Rendah (&lt;60%)</option>
              <option value="Bitrate Drop/Lonjakan">Bitrate Drop/Lonjakan</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto rounded-xl border border-slate-800">
          <table className="min-w-full divide-y divide-slate-800 text-left text-xs">
            <thead className="bg-slate-950/80 text-slate-400">
              <tr>
                <th className="px-3.5 py-3 font-medium">Waktu (WIB)</th>
                <th className="px-3.5 py-3 font-medium">Site &amp; Kota</th>
                <th className="px-3.5 py-3 font-medium">Perangkat</th>
                <th className="px-3.5 py-3 font-medium">Anomali</th>
                <th className="px-3.5 py-3 font-medium">Parameter</th>
                <th className="px-3.5 py-3 font-medium">Nilai</th>
                <th className="px-3.5 py-3 font-medium">Keterangan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 bg-slate-950/40">
              {pagedAnomalies.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    <FileSpreadsheet className="mx-auto mb-2 h-5 w-5 text-slate-600" />
                    Tidak ada anomali pada filter yang dipilih.
                  </td>
                </tr>
              ) : (
                pagedAnomalies.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-900/60">
                    <td className="whitespace-nowrap px-3.5 py-2.5 font-mono text-[11px] text-slate-300">
                      {a.wibTime}
                    </td>
                    <td className="whitespace-nowrap px-3.5 py-2.5">
                      <span className="font-mono font-semibold text-indigo-300">{a.siteCode}</span>
                      <span className="ml-1.5 text-slate-400">{a.cityName}</span>
                    </td>
                    <td className="whitespace-nowrap px-3.5 py-2.5 text-slate-300">
                      <span className="font-mono text-slate-200">{a.eqCode}</span>
                      {a.deviceModel && (
                        <span className="ml-1 text-[11px] text-slate-400">· {a.deviceModel}</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3.5 py-2.5">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          a.severity === 'critical'
                            ? 'bg-rose-500/20 text-rose-300'
                            : 'bg-amber-500/20 text-amber-300'
                        }`}
                      >
                        {a.anomalyType}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-3.5 py-2.5 text-slate-300">
                      {a.parameterName}
                    </td>
                    <td className="whitespace-nowrap px-3.5 py-2.5 font-mono font-semibold text-white">
                      {a.valueDisplay}
                    </td>
                    <td className="px-3.5 py-2.5 text-[11px] text-slate-400">{a.note}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Controls */}
        {totalAnomalyPages > 1 && (
          <div className="mt-3 flex items-center justify-between text-xs text-slate-400">
            <span>
              Halaman {anomalyPage} dari {totalAnomalyPages}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={anomalyPage <= 1}
                onClick={() => setAnomalyPage((p) => Math.max(1, p - 1))}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1 hover:bg-slate-700 disabled:opacity-40"
              >
                Sebelumnya
              </button>
              <button
                type="button"
                disabled={anomalyPage >= totalAnomalyPages}
                onClick={() => setAnomalyPage((p) => Math.min(totalAnomalyPages, p + 1))}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1 hover:bg-slate-700 disabled:opacity-40"
              >
                Berikutnya
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
