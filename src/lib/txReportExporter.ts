import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import PptxGenJS from 'pptxgenjs';
import {
  formatWibDateTime,
  type DashboardAnalyticsResult,
  type FreshnessMetadata,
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

const PPTX_IRD_COLORS = [
  '0F766E', // IRD-1 teal
  'C2410C', // IRD-2 orange
  '2563EB', // IRD-3 blue
  '7C3AED', // IRD-4 purple
  'DB2777', // IRD-5 pink
  '059669', // IRD-6 emerald
];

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

    // 3-Column Layout (mengikuti gaya referensi: Tren C/N per IRD | Temuan Anomali | Rekomendasi)
    const panelY = 2.25;
    const panelH = 4.85;
    const siteIrdChart = analytics.irdCnBySite[site.siteCode];
    const siteAnomalies = analytics.anomalies.filter((a) => a.siteCode === site.siteCode);

    // ── Column 1: Tren Performa Operasional (Chart C/N IRD-1, IRD-2, IRD-3, IRD-4...) ──
    slide.addShape('roundRect', {
      x: 0.5,
      y: panelY,
      w: 4.45,
      h: panelH,
      fill: { color: 'FFFFFF' },
      line: { color: 'CBD5E1', pt: 0.8 },
    });
    slide.addShape('roundRect', {
      x: 0.65,
      y: panelY + 0.14,
      w: 4.15,
      h: 0.4,
      fill: { color: '0F766E' },
    });
    slide.addText('Tren Performa Operasional', {
      x: 0.65,
      y: panelY + 0.16,
      w: 4.15,
      h: 0.36,
      fontSize: 11,
      bold: true,
      color: 'FFFFFF',
      align: 'center',
      valign: 'middle',
    });

    if (siteIrdChart && siteIrdChart.series.length > 0 && siteIrdChart.weeklyTrend.length > 0) {
      const visibleSeries = siteIrdChart.series.slice(0, 6);
      const weekLabels = siteIrdChart.weeklyTrend.map((w) => w.weekLabel);

      slide.addText(
        `C/N tiap IRD per minggu (dB, ${ctx.includeOutliers ? 'include outlier' : 'bersih'})`,
        {
          x: 0.62,
          y: panelY + 0.6,
          w: 4.2,
          h: 0.26,
          fontSize: 8.5,
          color: '475569',
          align: 'center',
        }
      );

      // Hitung min/max Y otomatis agar fluktuasi kecil terlihat jelas
      const allVals: number[] = [];
      for (const w of siteIrdChart.weeklyTrend) {
        for (const s of visibleSeries) {
          const v = w[s.key];
          if (typeof v === 'number' && Number.isFinite(v)) allVals.push(v);
        }
      }
      const rawMin = allVals.length ? Math.min(...allVals) : 0;
      const rawMax = allVals.length ? Math.max(...allVals) : 20;
      const span = rawMax - rawMin;
      const pad = span < 0.4 ? 0.2 : span * 0.2;
      const valAxisMinVal = Math.floor((rawMin - pad) * 10) / 10;
      const valAxisMaxVal = Math.ceil((rawMax + pad) * 10) / 10;

      const chartData = visibleSeries.map((s) => ({
        name: s.key,
        labels: weekLabels,
        values: siteIrdChart.weeklyTrend.map((w) => {
          const v = w[s.key];
          return typeof v === 'number' && Number.isFinite(v) ? v : null;
        }),
      }));

      slide.addChart(pptx.ChartType.line, chartData, {
        x: 0.6,
        y: panelY + 0.88,
        w: 4.25,
        h: 2.65,
        chartColors: visibleSeries.map((_, idx) => PPTX_IRD_COLORS[idx % PPTX_IRD_COLORS.length]),
        lineSize: 2,
        lineSmooth: false,
        showLegend: true,
        legendPos: 'b',
        legendFontSize: 8.5,
        catAxisLabelFontSize: 8,
        valAxisLabelFontSize: 8,
        valAxisMinVal,
        valAxisMaxVal,
        showValue: false,
      });

      const irdSummaryText = visibleSeries
        .map((s) =>
          sanitizeReportText(
            `${s.key} (${s.deviceModel || s.eqCode}): Avg ${fmtNum(s.cnAvg, ' dB')} (${fmtNum(s.cnMin)}-${fmtNum(s.cnMax)})`
          )
        )
        .join('\n');
      slide.addText(irdSummaryText, {
        x: 0.65,
        y: panelY + 3.6,
        w: 4.15,
        h: 1.15,
        fontSize: 7.8,
        color: '334155',
        valign: 'top',
      });
    } else {
      slide.addText('Tidak ada data C/N IRD pada site ini untuk periode terpilih.', {
        x: 0.7,
        y: panelY + 1.8,
        w: 4.05,
        h: 0.8,
        fontSize: 9.5,
        color: '64748B',
        align: 'center',
      });
    }

    // ── Column 2: Temuan Data Anomali ──
    slide.addShape('roundRect', {
      x: 5.13,
      y: panelY,
      w: 3.9,
      h: panelH,
      fill: { color: 'FFFFFF' },
      line: { color: 'CBD5E1', pt: 0.8 },
    });
    slide.addShape('roundRect', {
      x: 5.28,
      y: panelY + 0.14,
      w: 3.6,
      h: 0.4,
      fill: { color: 'B45309' },
    });
    slide.addText(`Temuan Data Anomali (${siteAnomalies.length})`, {
      x: 5.28,
      y: panelY + 0.16,
      w: 3.6,
      h: 0.36,
      fontSize: 10.5,
      bold: true,
      color: 'FFFFFF',
      align: 'center',
      valign: 'middle',
    });

    if (siteAnomalies.length === 0) {
      slide.addShape('roundRect', {
        x: 5.33,
        y: panelY + 0.9,
        w: 3.5,
        h: 1.1,
        fill: { color: 'ECFDF5' },
        line: { color: 'A7F3D0', pt: 0.8 },
      });
      slide.addText('Tidak ada anomali terdeteksi pada site ini selama periode terpilih.', {
        x: 5.45,
        y: panelY + 1.12,
        w: 3.26,
        h: 0.65,
        fontSize: 9.5,
        bold: true,
        color: '047857',
        align: 'center',
      });
    } else {
      const anomBulletText = siteAnomalies
        .slice(0, 6)
        .map((a) =>
          sanitizeReportText(
            `- [${a.wibTime}] ${a.anomalyType} (${a.eqCode}): ${a.parameterName} = ${a.valueDisplay}`
          )
        )
        .join('\n\n');
      slide.addText(anomBulletText, {
        x: 5.28,
        y: panelY + 0.66,
        w: 3.6,
        h: 3.7,
        fontSize: 8.2,
        color: '334155',
        valign: 'top',
      });

      if (siteAnomalies.length > 6) {
        slide.addText(`+ ${siteAnomalies.length - 6} anomali lainnya tercatat di PDF & dashboard.`, {
          x: 5.28,
          y: panelY + 4.42,
          w: 3.6,
          h: 0.3,
          fontSize: 7.8,
          italic: true,
          color: '64748B',
        });
      }
    }

    // ── Column 3: Rekomendasi ──
    slide.addShape('roundRect', {
      x: 9.21,
      y: panelY,
      w: 3.62,
      h: panelH,
      fill: { color: 'FFFFFF' },
      line: { color: 'CBD5E1', pt: 0.8 },
    });
    slide.addShape('roundRect', {
      x: 9.36,
      y: panelY + 0.14,
      w: 3.32,
      h: 0.4,
      fill: { color: '0F172A' },
    });
    slide.addText('Rekomendasi', {
      x: 9.36,
      y: panelY + 0.16,
      w: 3.32,
      h: 0.36,
      fontSize: 11,
      bold: true,
      color: 'FFFFFF',
      align: 'center',
      valign: 'middle',
    });

    const recBulletText = site.recommendations
      .slice(0, 5)
      .map((r, i) => `${i + 1}. ${sanitizeReportText(r)}`)
      .join('\n\n');
    slide.addText(recBulletText, {
      x: 9.36,
      y: panelY + 0.66,
      w: 3.32,
      h: 4.05,
      fontSize: 8.6,
      color: '334155',
      valign: 'top',
    });
  }

  const safeSite = ctx.siteCode === 'ALL' ? 'ALL-SITES' : ctx.siteCode;
  await pptx.writeFile({ fileName: `Analisa_Rented_Mux_${ctx.periodMonth}_${safeSite}.pptx` });
}
