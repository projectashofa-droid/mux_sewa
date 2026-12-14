import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import PptxGenJS from 'pptxgenjs';
import type { DashboardAnalyticsResult } from './txAnalyticsService';

export interface ReportFilterContext {
  periodMonth: string;
  cityName: string;
  siteCode: string;
  category: string;
  equipmentLabel: string;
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

function fmtDelta(cur: number | null, prev: number | null, suffix = ''): string {
  if (cur === null || prev === null) return '-';
  const diff = Math.round((cur - prev) * 100) / 100;
  const sign = diff > 0 ? '+' : '';
  return `${sign}${diff}${suffix}`;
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
  const { kpi, previousKpi, previousMonth } = analytics;

  // Header Banner
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 297, 25, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text('Laporan Analisa Rented Mux (TX) - TOMS', 14, 11);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(203, 213, 225);
  doc.text(
    sanitizeReportText(
      `Periode: ${ctx.periodMonth} | Kota: ${ctx.cityName} | Site: ${ctx.siteCode} | Kategori: ${ctx.category} | Perangkat: ${ctx.equipmentLabel}`
    ),
    14,
    19
  );

  // 1. Ringkasan KPI
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('1. Ringkasan KPI Operasional & Pembanding Bulan Sebelumnya', 14, 34);

  const prevHeader =
    analytics.hasPreviousMonthData && previousMonth
      ? `Bulan Lalu (${previousMonth})`
      : 'Bulan Lalu';

  autoTable(doc, {
    startY: 38,
    margin: { left: 14, right: 14 },
    head: [['Metrik KPI', `Periode ${ctx.periodMonth}`, prevHeader, 'Delta MoM']],
    body: [
      [
        'Walkaround Logs',
        fmtNum(kpi.walkaroundLogs),
        previousKpi ? fmtNum(previousKpi.walkaroundLogs) : '-',
        fmtDelta(kpi.walkaroundLogs, previousKpi?.walkaroundLogs ?? null),
      ],
      [
        'C/N Rata-rata / Min / Max (dB)',
        `${fmtNum(kpi.cnAvg, ' dB')} / ${fmtNum(kpi.cnMin, ' dB')} / ${fmtNum(kpi.cnMax, ' dB')}`,
        previousKpi ? fmtNum(previousKpi.cnAvg, ' dB') : '-',
        fmtDelta(kpi.cnAvg, previousKpi?.cnAvg ?? null, ' dB'),
      ],
      [
        'Signal Quality Rata-rata (%)',
        fmtNum(kpi.signalQualityAvg, '%'),
        previousKpi ? fmtNum(previousKpi.signalQualityAvg, '%') : '-',
        fmtDelta(kpi.signalQualityAvg, previousKpi?.signalQualityAvg ?? null, '%'),
      ],
      [
        'Total Unlock (Input Status = 1)',
        fmtNum(kpi.totalUnlock),
        previousKpi ? fmtNum(previousKpi.totalUnlock) : '-',
        fmtDelta(kpi.totalUnlock, previousKpi?.totalUnlock ?? null),
      ],
      [
        'Total Encoder Alarm (Encoder Status = 2)',
        fmtNum(kpi.totalEncoderAlarm),
        previousKpi ? fmtNum(previousKpi.totalEncoderAlarm) : '-',
        fmtDelta(kpi.totalEncoderAlarm, previousKpi?.totalEncoderAlarm ?? null),
      ],
      [
        'Total Video/Audio NOK (= 2)',
        fmtNum(kpi.totalVideoAudioNok),
        previousKpi ? fmtNum(previousKpi.totalVideoAudioNok) : '-',
        fmtDelta(kpi.totalVideoAudioNok, previousKpi?.totalVideoAudioNok ?? null),
      ],
      [
        'Fluktuasi / Drop Bitrate (>25%)',
        fmtNum(kpi.totalBitrateAnomalies),
        previousKpi ? fmtNum(previousKpi.totalBitrateAnomalies) : '-',
        fmtDelta(kpi.totalBitrateAnomalies, previousKpi?.totalBitrateAnomalies ?? null),
      ],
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
 * - Slide 2: Ringkasan KPI & Delta MoM (kartu visual, tanpa tabel raksasa)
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

  const { kpi, previousKpi, previousMonth } = analytics;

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
  if (analytics.hasPreviousMonthData && previousMonth) {
    slide2.addText(`Pembanding MoM: ${previousMonth}`, {
      x: 9.7,
      y: 0.25,
      w: 3.1,
      h: 0.4,
      fontSize: 11,
      color: 'A5B4FC',
      align: 'right',
    });
  }

  const kpiCards = [
    {
      title: 'Walkaround Logs',
      value: fmtNum(kpi.walkaroundLogs),
      sub: `Delta: ${fmtDelta(kpi.walkaroundLogs, previousKpi?.walkaroundLogs ?? null)}`,
      accent: '4F46E5',
    },
    {
      title: 'C/N Rata-rata (dB)',
      value: fmtNum(kpi.cnAvg, ' dB'),
      sub: `Min ${fmtNum(kpi.cnMin)} / Max ${fmtNum(kpi.cnMax)}`,
      accent: '0284C7',
    },
    {
      title: 'Signal Quality Avg',
      value: fmtNum(kpi.signalQualityAvg, '%'),
      sub: `Delta: ${fmtDelta(kpi.signalQualityAvg, previousKpi?.signalQualityAvg ?? null, '%')}`,
      accent: '0D9488',
    },
    {
      title: 'Total Unlock (=1)',
      value: fmtNum(kpi.totalUnlock),
      sub: `Delta: ${fmtDelta(kpi.totalUnlock, previousKpi?.totalUnlock ?? null)}`,
      accent: kpi.totalUnlock > 0 ? 'D97706' : '059669',
    },
    {
      title: 'Encoder Alarm (=2)',
      value: fmtNum(kpi.totalEncoderAlarm),
      sub: `Delta: ${fmtDelta(kpi.totalEncoderAlarm, previousKpi?.totalEncoderAlarm ?? null)}`,
      accent: kpi.totalEncoderAlarm > 0 ? 'E11D48' : '059669',
    },
    {
      title: 'Video/Audio NOK (=2)',
      value: fmtNum(kpi.totalVideoAudioNok),
      sub: `Delta: ${fmtDelta(kpi.totalVideoAudioNok, previousKpi?.totalVideoAudioNok ?? null)}`,
      accent: kpi.totalVideoAudioNok > 0 ? 'E11D48' : '059669',
    },
    {
      title: 'Anomali Bitrate (>25%)',
      value: fmtNum(kpi.totalBitrateAnomalies),
      sub: `Delta: ${fmtDelta(kpi.totalBitrateAnomalies, previousKpi?.totalBitrateAnomalies ?? null)}`,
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
