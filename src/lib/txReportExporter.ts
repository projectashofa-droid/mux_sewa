import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import PptxGenJS from 'pptxgenjs';
import {
  formatWibDateTime,
  type DashboardAnalyticsResult,
  type FreshnessMetadata,
  type IrdCnSeriesMeta,
  type IrdCnWeeklyPoint,
} from './txAnalyticsService';

export interface ReportFilterContext {
  periodMonth: string;
  cityName: string;
  siteCode: string;
  category: string;
  equipmentLabel: string;
  freshness?: FreshnessMetadata | null;
  includeOutliers?: boolean;
}

/**
 * Membersihkan teks agar aman di font standar Helvetica jsPDF (WinAnsi/ASCII)
 * tanpa notasi LaTeX mentah atau karakter Unicode yang berubah jadi simbol acak.
 */
export function sanitizeReportText(text: string): string {
  return text
    .replace(/\$\$?/g, '')
    .replace(/\\rightarrow|\\to/g, '->')
    .replace(/\\geq|\\ge/g, '>=')
    .replace(/\\leq|\\le/g, '<=')
    .replace(/\\times/g, 'x')
    .replace(/[·•]/g, '-')
    .replace(/[—–]/g, '-')
    .replace(/→/g, '->')
    .replace(/≥/g, '>=')
    .replace(/≤/g, '<=')
    .replace(/°/g, ' deg ')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function fmtNum(val: number | null, suffix = ''): string {
  if (val === null || val === undefined) return '-';
  return `${val.toLocaleString('id-ID')}${suffix}`;
}

const PDF_IRD_COLORS: Array<[number, number, number]> = [
  [15, 118, 110], // IRD-1 teal
  [194, 65, 12],  // IRD-2 orange
  [37, 99, 235],  // IRD-3 blue
  [124, 58, 237], // IRD-4 purple
  [219, 39, 119], // IRD-5 pink
  [5, 150, 105],  // IRD-6 emerald
];

/**
 * Menggambar grafik vektor C/N tiap IRD per minggu (M1-M4) langsung ke dokumen jsPDF.
 */
function drawIrdCnWeeklyChartOnPdf(
  doc: jsPDF,
  opts: {
    x: number;
    y: number;
    w: number;
    h: number;
    subtitle: string;
    series: IrdCnSeriesMeta[];
    weeklyTrend: IrdCnWeeklyPoint[];
  }
): void {
  const { x, y, w, h, subtitle, series, weeklyTrend } = opts;
  const visibleSeries = series.slice(0, 6);
  if (visibleSeries.length === 0 || weeklyTrend.length === 0) return;

  // Card border & background
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.35);
  doc.roundedRect(x, y, w, h, 2.5, 2.5, 'FD');

  // Teal Header Bar (mengikuti gaya referensi Tren Performa Operasional)
  doc.setFillColor(15, 118, 110);
  doc.roundedRect(x + 3, y + 3, w - 6, 8, 1.5, 1.5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(255, 255, 255);
  doc.text('Tren Performa Operasional - C/N tiap IRD per Minggu', x + w / 2, y + 8.3, {
    align: 'center',
  });

  // Subtitle
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text(sanitizeReportText(subtitle), x + w / 2, y + 15, { align: 'center' });

  // Collect all numeric values for auto-scaled Y axis
  const allVals: number[] = [];
  for (const pt of weeklyTrend) {
    for (const s of visibleSeries) {
      const v = pt[s.key];
      if (typeof v === 'number' && Number.isFinite(v)) allVals.push(v);
    }
  }
  if (allVals.length === 0) return;

  const rawMin = Math.min(...allVals);
  const rawMax = Math.max(...allVals);
  const span = rawMax - rawMin;
  const pad = span < 0.4 ? 0.25 : span * 0.18;
  const yMin = Math.floor((rawMin - pad) * 10) / 10;
  const yMax = Math.ceil((rawMax + pad) * 10) / 10;
  const yRange = Math.max(0.2, yMax - yMin);

  const plotX = x + 16;
  const plotY = y + 19;
  const plotW = w - 24;
  const plotH = h - 38;

  // Gridlines & Y-axis labels (5 steps)
  const steps = 4;
  doc.setFontSize(7.2);
  doc.setTextColor(100, 116, 139);
  for (let i = 0; i <= steps; i++) {
    const frac = i / steps;
    const gy = plotY + plotH - frac * plotH;
    const valLabel = (yMin + frac * yRange).toFixed(1);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.25);
    doc.line(plotX, gy, plotX + plotW, gy);
    doc.text(valLabel, plotX - 2, gy + 1.2, { align: 'right' });
  }

  // X-axis baseline & M1..M4 labels
  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.35);
  doc.line(plotX, plotY + plotH, plotX + plotW, plotY + plotH);

  const nPts = weeklyTrend.length;
  const getX = (idx: number) =>
    nPts === 1 ? plotX + plotW / 2 : plotX + (idx / (nPts - 1)) * plotW;
  const getY = (val: number) => plotY + plotH - ((val - yMin) / yRange) * plotH;

  weeklyTrend.forEach((pt, idx) => {
    const px = getX(idx);
    doc.setTextColor(71, 85, 105);
    doc.setFontSize(7.8);
    doc.text(pt.weekLabel, px, plotY + plotH + 4.5, { align: 'center' });
  });

  // Draw each IRD series line + circle markers
  visibleSeries.forEach((s, sIdx) => {
    const [r, g, b] = PDF_IRD_COLORS[sIdx % PDF_IRD_COLORS.length];
    doc.setDrawColor(r, g, b);
    doc.setFillColor(r, g, b);
    doc.setLineWidth(0.75);

    const coords: Array<{ cx: number; cy: number }> = [];
    weeklyTrend.forEach((pt, pIdx) => {
      const val = pt[s.key];
      if (typeof val === 'number' && Number.isFinite(val)) {
        coords.push({ cx: getX(pIdx), cy: getY(val) });
      }
    });

    for (let i = 1; i < coords.length; i++) {
      doc.line(coords[i - 1].cx, coords[i - 1].cy, coords[i].cx, coords[i].cy);
    }
    for (const c of coords) {
      doc.circle(c.cx, c.cy, 1.15, 'F');
    }
  });

  // Legend row at bottom of card
  const legendY = y + h - 7.5;
  const colW = Math.min(44, (w - 12) / visibleSeries.length);
  const startX = x + (w - colW * visibleSeries.length) / 2;

  visibleSeries.forEach((s, sIdx) => {
    const [r, g, b] = PDF_IRD_COLORS[sIdx % PDF_IRD_COLORS.length];
    const lx = startX + sIdx * colW;
    doc.setFillColor(r, g, b);
    doc.circle(lx + 2, legendY - 0.8, 1.2, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.3);
    doc.setTextColor(30, 41, 59);
    const labelText = sanitizeReportText(
      `${s.key}${s.cnAvg !== null ? ` (${s.cnAvg} dB)` : ''}`
    );
    doc.text(labelText, lx + 4.8, legendY);
  });
}

function statusPalette(status: 'normal' | 'warning' | 'critical'): {
  hexBg: string;
  hexText: string;
  rgbText: [number, number, number];
} {
  if (status === 'critical') {
    return { hexBg: 'FFE4E6', hexText: 'BE123C', rgbText: [190, 18, 60] };
  }
  if (status === 'warning') {
    return { hexBg: 'FEF3C7', hexText: 'B45309', rgbText: [180, 83, 9] };
  }
  return { hexBg: 'D1FAE5', hexText: '047857', rgbText: [4, 120, 87] };
}

/**
 * Export laporan analisa TX ke format PDF rapi (tanpa notasi mentah/LaTeX).
 */
export function exportAnalyticsToPdf(
  analytics: DashboardAnalyticsResult,
  ctx: ReportFilterContext
): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const { kpi } = analytics;

  // Header Banner
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 297, 30, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text('Laporan Analisa Rented Mux (TX) - TOMS', 14, 10);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(203, 213, 225);
  doc.text(
    sanitizeReportText(
      `Periode: ${ctx.periodMonth} | Kota: ${ctx.cityName} | Site: ${ctx.siteCode} | Kategori: ${ctx.category} | Perangkat: ${ctx.equipmentLabel}`
    ),
    14,
    17
  );

  const freshnessText = sanitizeReportText(
    `Last Uploaded: ${ctx.freshness?.lastUploadedAt ? `${formatWibDateTime(ctx.freshness.lastUploadedAt)} WIB` : '-'} | Source: ${ctx.freshness?.sourceFilename ?? '-'} | Rows: ${ctx.freshness?.rowCount ?? kpi.walkaroundLogs} | Outliers: ${analytics.outliers.length} (${ctx.includeOutliers ? 'Include Outlier' : 'Clean Value'})`
  );
  doc.setFontSize(8);
  doc.setTextColor(148, 163, 184);
  doc.text(freshnessText, 14, 24);

  // 1. Ringkasan KPI
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('1. Ringkasan KPI Operasional', 14, 38);

  autoTable(doc, {
    startY: 42,
    margin: { left: 14, right: 14 },
    head: [['Metrik KPI', `Periode ${ctx.periodMonth}`]],
    body: [
      ['Walkaround Logs', fmtNum(kpi.walkaroundLogs)],
      [
        'C/N Avg / Median / Min / Max (dB)',
        `${fmtNum(kpi.cnAvg, ' dB')} / ${fmtNum(kpi.cnMedian, ' dB')} / ${fmtNum(kpi.cnMin, ' dB')} / ${fmtNum(kpi.cnMax, ' dB')}`,
      ],
      [
        'Signal Quality Avg / Median / Min / Max (%)',
        `${fmtNum(kpi.signalQualityAvg, '%')} / ${fmtNum(kpi.signalQualityMedian, '%')} / ${fmtNum(kpi.signalQualityMin, '%')} / ${fmtNum(kpi.signalQualityMax, '%')}`,
      ],
      ['Total Unlock (Input Status = 1)', fmtNum(kpi.totalUnlock)],
      ['Total Encoder Alarm (Encoder Status = 2)', fmtNum(kpi.totalEncoderAlarm)],
      ['Total Video/Audio NOK (= 2)', fmtNum(kpi.totalVideoAudioNok)],
      ['Fluktuasi / Drop Bitrate (>25%)', fmtNum(kpi.totalBitrateAnomalies)],
    ],
    theme: 'grid',
    headStyles: { fillColor: [51, 65, 85], textColor: 255, fontSize: 8.5 },
    styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 2.5 },
  });

  // 1b. Grafik Vektor C/N tiap IRD per Minggu (M1-M4) di halaman pertama
  if (analytics.irdCnSeries.length > 0 && analytics.irdCnWeeklyTrend.length > 0) {
    const chartY = 112;
    drawIrdCnWeeklyChartOnPdf(doc, {
      x: 14,
      y: chartY,
      w: 269,
      h: 86,
      subtitle: `C/N tiap IRD per minggu (dB, ${ctx.includeOutliers ? 'termasuk outlier' : 'bersih'}) - ${analytics.irdCnSeries.length} unit IRD`,
      series: analytics.irdCnSeries,
      weeklyTrend: analytics.irdCnWeeklyTrend,
    });
  }

  // 2. Ringkasan Status & Rekomendasi Teknis per Site
  doc.addPage();
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('2. Status Kesehatan & Rekomendasi Teknis per Site TX', 14, 15);

  autoTable(doc, {
    startY: 20,
    margin: { left: 14, right: 14 },
    head: [
      [
        'Site',
        'Kota',
        'SFN',
        'Status',
        'Logs',
        'C/N Avg',
        'SQ Avg',
        'Unlock',
        'Alarm',
        'V/A NOK',
        'Bitrate',
        'Rekomendasi Teknis',
      ],
    ],
    body: analytics.siteRecommendations.map((s) => [
      s.siteCode,
      sanitizeReportText(s.cityName),
      s.isSfn ? 'Ya' : 'Tidak',
      s.healthStatus.toUpperCase(),
      String(s.walkaroundCount),
      fmtNum(s.cnAvg, ' dB'),
      fmtNum(s.signalQualityAvg, '%'),
      String(s.unlockCount),
      String(s.alarmCount),
      String(s.videoAudioNokCount),
      String(s.bitrateAnomalyCount),
      sanitizeReportText(s.recommendations.join(' | ')),
    ]),
    theme: 'grid',
    headStyles: { fillColor: [30, 41, 59], textColor: 255, fontSize: 8 },
    styles: { font: 'helvetica', fontSize: 7.5, cellPadding: 2, overflow: 'linebreak' },
    columnStyles: {
      0: { cellWidth: 23, fontStyle: 'bold' },
      1: { cellWidth: 26 },
      2: { cellWidth: 11 },
      3: { cellWidth: 18, fontStyle: 'bold' },
      4: { cellWidth: 12 },
      5: { cellWidth: 17 },
      6: { cellWidth: 15 },
      7: { cellWidth: 13 },
      8: { cellWidth: 13 },
      9: { cellWidth: 15 },
      10: { cellWidth: 14 },
      11: { cellWidth: 92 },
    },
    didParseCell: (hookData) => {
      if (hookData.section === 'body' && hookData.column.index === 3) {
        const raw = String(hookData.cell.raw ?? '').toLowerCase();
        const key = raw === 'critical' ? 'critical' : raw === 'warning' ? 'warning' : 'normal';
        hookData.cell.styles.textColor = statusPalette(key).rgbText;
      }
    },
  });

  // 3. Daftar Anomali (hanya jika ada anomali, atau tampilkan ringkasan bersih)
  doc.addPage();
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(
    `3. Daftar Anomali Terdeteksi (${Math.min(analytics.anomalies.length, 80)} dari ${analytics.anomalies.length})`,
    14,
    15
  );

  if (analytics.anomalies.length === 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(4, 120, 87);
    doc.text('Tidak ada anomali terdeteksi pada periode dan filter yang dipilih.', 14, 26);
  } else {
    autoTable(doc, {
      startY: 20,
      margin: { left: 14, right: 14 },
      head: [['Waktu (WIB)', 'Site', 'Kota', 'Perangkat', 'Tipe', 'Parameter', 'Nilai', 'Catatan']],
      body: analytics.anomalies.slice(0, 80).map((a) => [
        a.wibTime,
        a.siteCode,
        sanitizeReportText(a.cityName),
        sanitizeReportText(`${a.eqCode}${a.deviceModel ? ` - ${a.deviceModel}` : ''}`),
        sanitizeReportText(a.anomalyType),
        sanitizeReportText(a.parameterName),
        sanitizeReportText(a.valueDisplay),
        sanitizeReportText(a.note),
      ]),
      theme: 'striped',
      headStyles: { fillColor: [159, 18, 57], textColor: 255, fontSize: 8 },
      styles: { font: 'helvetica', fontSize: 7.5, cellPadding: 2, overflow: 'linebreak' },
      columnStyles: {
        0: { cellWidth: 26 },
        1: { cellWidth: 22 },
        2: { cellWidth: 24 },
        3: { cellWidth: 38 },
        4: { cellWidth: 28 },
        5: { cellWidth: 34 },
        6: { cellWidth: 20 },
        7: { cellWidth: 77 },
      },
    });
  }

  const safeSite = ctx.siteCode === 'ALL' ? 'ALL-SITES' : ctx.siteCode;
  doc.save(`Analisa_Rented_Mux_${ctx.periodMonth}_${safeSite}.pdf`);
}

/**
 * Export laporan analisa TX ke format PowerPoint (.pptx):
 * - Slide 1: Cover
 * - Slide 2: Ringkasan KPI Operasional (kartu visual, tanpa tabel raksasa)
 * - Slide 3..N: 1 slide padat & rapi per Site/Kota (KPI site + Rekomendasi + Top 5 Anomali)
 */
export async function exportAnalyticsToPptx(
  analytics: DashboardAnalyticsResult,
  ctx: ReportFilterContext
): Promise<void> {
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE'; // 13.33 x 7.5 in
  pptx.author = 'Analisa Rented Mux (TX)';
  pptx.title = `Analisa Rented Mux ${ctx.periodMonth}`;

  const { kpi } = analytics;

  // -------------------------------------------------------------------------
  // Slide 1: Cover
  // -------------------------------------------------------------------------
  const slide1 = pptx.addSlide();
  slide1.background = { color: '0F172A' };
  slide1.addShape('rect', { x: 0, y: 0, w: 0.25, h: 7.5, fill: { color: '4F46E5' } });
  slide1.addText('LAPORAN ANALISA RENTED MUX (TX)', {
    x: 0.9,
    y: 1.9,
    w: 11.5,
    h: 0.9,
    fontSize: 32,
    bold: true,
    color: 'FFFFFF',
  });
  slide1.addText(
    sanitizeReportText(`Periode ${ctx.periodMonth}  |  Kota: ${ctx.cityName}  |  Site: ${ctx.siteCode}`),
    {
      x: 0.9,
      y: 2.95,
      w: 11.5,
      h: 0.55,
      fontSize: 16,
      color: '818CF8',
    }
  );
  slide1.addText(
    sanitizeReportText(
      `Kategori: ${ctx.category}  |  Perangkat: ${ctx.equipmentLabel}  |  Total Site: ${analytics.siteRecommendations.length}  |  Readings: ${analytics.totalReadingsLoaded.toLocaleString('id-ID')}`
    ),
    {
      x: 0.9,
      y: 3.65,
      w: 11.5,
      h: 0.5,
      fontSize: 12,
      color: '94A3B8',
    }
  );
  slide1.addText(
    sanitizeReportText(
      `Last Uploaded: ${ctx.freshness?.lastUploadedAt ? `${formatWibDateTime(ctx.freshness.lastUploadedAt)} WIB` : '-'}  |  Source: ${ctx.freshness?.sourceFilename ?? '-'}  |  Rows: ${ctx.freshness?.rowCount ?? kpi.walkaroundLogs}  |  Outliers: ${analytics.outliers.length} (${ctx.includeOutliers ? 'Include Outlier' : 'Clean Value'})`
    ),
    {
      x: 0.9,
      y: 4.35,
      w: 11.5,
      h: 0.45,
      fontSize: 10.5,
      color: '64748B',
    }
  );

  // -------------------------------------------------------------------------
  // Slide 2: Ringkasan KPI Operasional (Kartu Visual)
  // -------------------------------------------------------------------------
  const slide2 = pptx.addSlide();
  slide2.background = { color: 'F8FAFC' };
  slide2.addShape('rect', { x: 0, y: 0, w: 13.33, h: 0.9, fill: { color: '0F172A' } });
  slide2.addText(`Ringkasan KPI Operasional - ${ctx.periodMonth}`, {
    x: 0.5,
    y: 0.18,
    w: 9.0,
    h: 0.55,
    fontSize: 20,
    bold: true,
    color: 'FFFFFF',
  });

  const kpiCards = [
    {
      title: 'Walkaround Logs',
      value: fmtNum(kpi.walkaroundLogs),
      sub: `Periode ${ctx.periodMonth}`,
      accent: '4F46E5',
    },
    {
      title: 'C/N Rata-rata (dB)',
      value: fmtNum(kpi.cnAvg, ' dB'),
      sub: `Med ${fmtNum(kpi.cnMedian)} | Min ${fmtNum(kpi.cnMin)} / Max ${fmtNum(kpi.cnMax)}`,
      accent: '0284C7',
    },
    {
      title: 'Signal Quality Avg',
      value: fmtNum(kpi.signalQualityAvg, '%'),
      sub: `Med ${fmtNum(kpi.signalQualityMedian, '%')} | Min ${fmtNum(kpi.signalQualityMin, '%')} / Max ${fmtNum(kpi.signalQualityMax, '%')}`,
      accent: '0D9488',
    },
    {
      title: 'Total Unlock (=1)',
      value: fmtNum(kpi.totalUnlock),
      sub: 'Input Status = 1',
      accent: kpi.totalUnlock > 0 ? 'D97706' : '059669',
    },
    {
      title: 'Encoder Alarm (=2)',
      value: fmtNum(kpi.totalEncoderAlarm),
      sub: 'Encoder Status = 2',
      accent: kpi.totalEncoderAlarm > 0 ? 'E11D48' : '059669',
    },
    {
      title: 'Video/Audio NOK (=2)',
      value: fmtNum(kpi.totalVideoAudioNok),
      sub: 'Video / Audio = 2',
      accent: kpi.totalVideoAudioNok > 0 ? 'E11D48' : '059669',
    },
    {
      title: 'Anomali Bitrate (>25%)',
      value: fmtNum(kpi.totalBitrateAnomalies),
      sub: 'Deviasi >25% vs median',
      accent: kpi.totalBitrateAnomalies > 0 ? '7C3AED' : '059669',
    },
  ];

  // Baris atas: 4 kartu, baris bawah: 3 kartu
  kpiCards.forEach((card, i) => {
    const isTop = i < 4;
    const col = isTop ? i : i - 4;
    const cardW = isTop ? 2.9 : 3.95;
    const gap = 0.24;
    const x = 0.5 + col * (cardW + gap);
    const y = isTop ? 1.35 : 3.65;
    const h = 1.95;

    slide2.addShape('roundRect', {
      x,
      y,
      w: cardW,
      h,
      fill: { color: 'FFFFFF' },
      line: { color: 'CBD5E1', pt: 1 },
    });
    slide2.addShape('rect', { x, y, w: cardW, h: 0.1, fill: { color: card.accent } });
    slide2.addText(card.title, {
      x: x + 0.18,
      y: y + 0.22,
      w: cardW - 0.36,
      h: 0.35,
      fontSize: 11,
      bold: true,
      color: '475569',
    });
    slide2.addText(card.value, {
      x: x + 0.18,
      y: y + 0.65,
      w: cardW - 0.36,
      h: 0.65,
      fontSize: 26,
      bold: true,
      color: '0F172A',
    });
    slide2.addText(card.sub, {
      x: x + 0.18,
      y: y + 1.4,
      w: cardW - 0.36,
      h: 0.35,
      fontSize: 10,
      color: '64748B',
    });
  });

  // Ringkasan distribusi status site di bagian bawah Slide 2
  const normalCount = analytics.siteRecommendations.filter((s) => s.healthStatus === 'normal').length;
  const warnCount = analytics.siteRecommendations.filter((s) => s.healthStatus === 'warning').length;
  const critCount = analytics.siteRecommendations.filter((s) => s.healthStatus === 'critical').length;
  slide2.addShape('roundRect', {
    x: 0.5,
    y: 6.0,
    w: 12.33,
    h: 0.85,
    fill: { color: 'EFF6FF' },
    line: { color: 'BFDBFE', pt: 1 },
  });
  slide2.addText(
    `Ringkasan Status Site (${analytics.siteRecommendations.length} site):   NORMAL: ${normalCount}   |   WARNING: ${warnCount}   |   CRITICAL: ${critCount}`,
    {
      x: 0.7,
      y: 6.18,
      w: 11.9,
      h: 0.5,
      fontSize: 13,
      bold: true,
      color: '1E3A8A',
      align: 'center',
    }
  );

  // -------------------------------------------------------------------------
  // Slide 3..N: 1 Slide Padat & Ringkas per Site/Kota
  // -------------------------------------------------------------------------
  for (const site of analytics.siteRecommendations) {
    const slide = pptx.addSlide();
    slide.background = { color: 'F8FAFC' };
    const palette = statusPalette(site.healthStatus);

    // Header Bar
    slide.addShape('rect', { x: 0, y: 0, w: 13.33, h: 0.9, fill: { color: '0F172A' } });
    slide.addText(
      sanitizeReportText(
        `${site.siteCode} - ${site.cityName}${site.isSfn ? ' (SFN)' : ''}  |  ${ctx.periodMonth}`
      ),
      {
        x: 0.5,
        y: 0.18,
        w: 9.8,
        h: 0.55,
        fontSize: 19,
        bold: true,
        color: 'FFFFFF',
      }
    );
    slide.addShape('roundRect', {
      x: 10.9,
      y: 0.2,
      w: 1.9,
      h: 0.48,
      fill: { color: palette.hexBg },
    });
    slide.addText(site.healthStatus.toUpperCase(), {
      x: 10.9,
      y: 0.22,
      w: 1.9,
      h: 0.44,
      fontSize: 12,
      bold: true,
      color: palette.hexText,
      align: 'center',
      valign: 'middle',
    });

    // Metric Strip (6 pills)
    const pills = [
      { label: 'Walkaround', value: String(site.walkaroundCount) },
      { label: 'C/N Avg / Min', value: `${fmtNum(site.cnAvg, ' dB')} / ${fmtNum(site.cnMin)}` },
      { label: 'Signal Quality', value: fmtNum(site.signalQualityAvg, '%') },
      { label: 'Unlock (=1)', value: String(site.unlockCount) },
      { label: 'Enc Alarm (=2)', value: String(site.alarmCount) },
      { label: 'V/A NOK | Bitrate', value: `${site.videoAudioNokCount} | ${site.bitrateAnomalyCount}` },
    ];
    pills.forEach((pill, idx) => {
      const pw = 1.92;
      const px = 0.5 + idx * (pw + 0.16);
      slide.addShape('roundRect', {
        x: px,
        y: 1.15,
        w: pw,
        h: 0.95,
        fill: { color: 'FFFFFF' },
        line: { color: 'CBD5E1', pt: 0.8 },
      });
      slide.addText(pill.label, {
        x: px + 0.1,
        y: 1.22,
        w: pw - 0.2,
        h: 0.28,
        fontSize: 9,
        color: '64748B',
      });
      slide.addText(pill.value, {
        x: px + 0.1,
        y: 1.52,
        w: pw - 0.2,
        h: 0.45,
        fontSize: 13,
        bold: true,
        color: '0F172A',
      });
    });

    // Left Panel: Rekomendasi Teknis Otomatis
    slide.addShape('roundRect', {
      x: 0.5,
      y: 2.35,
      w: 5.75,
      h: 4.65,
      fill: { color: 'FFFFFF' },
      line: { color: 'CBD5E1', pt: 0.8 },
    });
    slide.addText('Rekomendasi Teknis Otomatis', {
      x: 0.72,
      y: 2.52,
      w: 5.3,
      h: 0.4,
      fontSize: 13,
      bold: true,
      color: '1E293B',
    });
    const recBulletText = site.recommendations
      .slice(0, 5)
      .map((r) => `- ${sanitizeReportText(r)}`)
      .join('\n\n');
    slide.addText(recBulletText, {
      x: 0.72,
      y: 3.0,
      w: 5.3,
      h: 3.8,
      fontSize: 10.5,
      color: '334155',
      valign: 'top',
    });

    // Right Panel: Ringkasan Anomali Site (maks 5 baris agar tidak terpotong)
    const siteAnomalies = analytics.anomalies.filter((a) => a.siteCode === site.siteCode);
    slide.addShape('roundRect', {
      x: 6.48,
      y: 2.35,
      w: 6.35,
      h: 4.65,
      fill: { color: 'FFFFFF' },
      line: { color: 'CBD5E1', pt: 0.8 },
    });
    slide.addText(`Ringkasan Anomali Site (${siteAnomalies.length} kejadian)`, {
      x: 6.7,
      y: 2.52,
      w: 5.9,
      h: 0.4,
      fontSize: 13,
      bold: true,
      color: '1E293B',
    });

    if (siteAnomalies.length === 0) {
      slide.addShape('roundRect', {
        x: 6.75,
        y: 3.25,
        w: 5.8,
        h: 1.2,
        fill: { color: 'ECFDF5' },
        line: { color: 'A7F3D0', pt: 0.8 },
      });
      slide.addText('Tidak ada anomali terdeteksi pada site ini selama periode terpilih.', {
        x: 6.95,
        y: 3.55,
        w: 5.4,
        h: 0.6,
        fontSize: 11,
        bold: true,
        color: '047857',
        align: 'center',
      });
    } else {
      const topAnomRows: PptxGenJS.TableRow[] = [
        [
          { text: 'Waktu WIB', options: { bold: true, fill: { color: '1E293B' }, color: 'FFFFFF' } },
          { text: 'Perangkat', options: { bold: true, fill: { color: '1E293B' }, color: 'FFFFFF' } },
          { text: 'Tipe', options: { bold: true, fill: { color: '1E293B' }, color: 'FFFFFF' } },
          { text: 'Nilai', options: { bold: true, fill: { color: '1E293B' }, color: 'FFFFFF' } },
        ],
        ...siteAnomalies.slice(0, 5).map((a) => [
          { text: a.wibTime },
          { text: sanitizeReportText(a.eqCode) },
          { text: sanitizeReportText(a.anomalyType), options: { bold: true } },
          { text: sanitizeReportText(`${a.parameterName}: ${a.valueDisplay}`) },
        ]),
      ];

      slide.addTable(topAnomRows, {
        x: 6.68,
        y: 3.02,
        w: 5.95,
        fontSize: 8.5,
        border: { type: 'solid', pt: 0.5, color: 'E2E8F0' },
        colW: [1.35, 1.15, 1.35, 2.1],
      });

      if (siteAnomalies.length > 5) {
        slide.addText(
          `+ ${siteAnomalies.length - 5} anomali lainnya tercatat pada laporan PDF & dashboard.`,
          {
            x: 6.7,
            y: 6.45,
            w: 5.9,
            h: 0.35,
            fontSize: 9,
            italic: true,
            color: '64748B',
          }
        );
      }
    }
  }

  const safeSite = ctx.siteCode === 'ALL' ? 'ALL-SITES' : ctx.siteCode;
  await pptx.writeFile({ fileName: `Analisa_Rented_Mux_${ctx.periodMonth}_${safeSite}.pptx` });
}
