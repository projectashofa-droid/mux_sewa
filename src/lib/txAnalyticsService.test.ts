import { describe, expect, it } from 'vitest';
import {
  classifyEquipmentCategory,
  computeDashboardAnalytics,
  type RawMeterReadingRow,
  type TxSiteRecord,
} from './txAnalyticsService';

describe('classifyEquipmentCategory', () => {
  it('classifies IRD and Encoder equipment accurately', () => {
    expect(
      classifyEquipmentCategory('EQ-IRD-01', 'Harmonic ProView 7100', ['C/N (dB)', 'Signal Quality (%)'])
    ).toBe('IRD');
    expect(
      classifyEquipmentCategory('EQ-ENC-01', 'Ateme Titan Live', ['Encoder Status', 'Bitrate Prg 1 (Mbps)'])
    ).toBe('ENCODER');
  });
});

describe('computeDashboardAnalytics', () => {
  it('computes IRD/Encoder KPIs, anomalies, and per-site recommendations for active period only', () => {
    const sites: TxSiteRecord[] = [
      { site_code: 'TX-PLK-001', city_name: 'Palangkaraya', is_sfn: true },
      { site_code: 'TX-PLK-002', city_name: 'Palangkaraya', is_sfn: false },
    ];

    const readings: RawMeterReadingRow[] = [
      // IRD readings
      {
        site_code: 'TX-PLK-001',
        period_month: '2026-11',
        logged_at: '2026-11-01T01:00:00Z',
        eq_code: 'EQ-IRD-01',
        device_model: 'Sencore MRD',
        parameter_name: 'C/N (dB)',
        unit: 'dB',
        numeric_value: 14.0,
        text_value: null,
      },
      {
        site_code: 'TX-PLK-001',
        period_month: '2026-11',
        logged_at: '2026-11-02T01:00:00Z',
        eq_code: 'EQ-IRD-01',
        device_model: 'Sencore MRD',
        parameter_name: 'C/N (dB)',
        unit: 'dB',
        numeric_value: 8.0, // Low C/N anomaly
        text_value: null,
      },
      {
        site_code: 'TX-PLK-001',
        period_month: '2026-11',
        logged_at: '2026-11-02T01:00:00Z',
        eq_code: 'EQ-IRD-01',
        device_model: 'Sencore MRD',
        parameter_name: 'Signal Quality (%)',
        unit: '%',
        numeric_value: 85,
        text_value: null,
      },
      // Encoder readings: Unlock (=1), Alarm (=2), Video/Audio NOK (=2), Bitrate drop
      {
        site_code: 'TX-PLK-001',
        period_month: '2026-11',
        logged_at: '2026-11-02T01:00:00Z',
        eq_code: 'EQ-ENC-01',
        device_model: 'Harmonic Electra',
        parameter_name: 'Input Status',
        unit: null,
        numeric_value: 1,
        text_value: null,
      },
      {
        site_code: 'TX-PLK-001',
        period_month: '2026-11',
        logged_at: '2026-11-02T01:00:00Z',
        eq_code: 'EQ-ENC-01',
        device_model: 'Harmonic Electra',
        parameter_name: 'Encoder Status',
        unit: null,
        numeric_value: 2,
        text_value: null,
      },
      {
        site_code: 'TX-PLK-001',
        period_month: '2026-11',
        logged_at: '2026-11-02T01:00:00Z',
        eq_code: 'EQ-ENC-01',
        device_model: 'Harmonic Electra',
        parameter_name: 'Video Status',
        unit: null,
        numeric_value: 2,
        text_value: null,
      },
      {
        site_code: 'TX-PLK-001',
        period_month: '2026-11',
        logged_at: '2026-11-01T01:00:00Z',
        eq_code: 'EQ-ENC-01',
        device_model: 'Harmonic Electra',
        parameter_name: 'Bitrate Prg 1 (Mbps)',
        unit: 'Mbps',
        numeric_value: 4.0,
        text_value: null,
      },
      {
        site_code: 'TX-PLK-001',
        period_month: '2026-11',
        logged_at: '2026-11-01T07:00:00Z',
        eq_code: 'EQ-ENC-01',
        device_model: 'Harmonic Electra',
        parameter_name: 'Bitrate Prg 1 (Mbps)',
        unit: 'Mbps',
        numeric_value: 4.1,
        text_value: null,
      },
      {
        site_code: 'TX-PLK-001',
        period_month: '2026-11',
        logged_at: '2026-11-02T01:00:00Z',
        eq_code: 'EQ-ENC-01',
        device_model: 'Harmonic Electra',
        parameter_name: 'Bitrate Prg 1 (Mbps)',
        unit: 'Mbps',
        numeric_value: 1.0, // >25% drop vs median 4.0
        text_value: null,
      },
    ];

    const result = computeDashboardAnalytics({
      periodMonth: '2026-11',
      sites,
      readings,
      walkaroundCountBySite: new Map([['TX-PLK-001', 3]]),
      categoryFilter: 'ALL',
      equipmentKeyFilter: 'ALL',
    });

    expect(result.kpi.walkaroundLogs).toBe(3);
    expect(result.kpi.cnAvg).toBe(11);
    expect(result.kpi.cnMin).toBe(8);
    expect(result.kpi.cnMax).toBe(14);
    expect(result.kpi.signalQualityAvg).toBe(85);
    expect(result.kpi.totalUnlock).toBe(1);
    expect(result.kpi.totalEncoderAlarm).toBe(1);
    expect(result.kpi.totalVideoAudioNok).toBe(1);
    expect(result.kpi.totalBitrateAnomalies).toBe(1);

    expect(result.anomalies).toHaveLength(5);
    expect(result.siteRecommendations[0].siteCode).toBe('TX-PLK-001');
    expect(result.siteRecommendations[0].healthStatus).toBe('critical');
  });

  it('marks site as WARNING (not CRITICAL) when Signal Quality < 60% but Unlock/Alarm/VA NOK are 0, and NORMAL when >= 60%', () => {
    const sites: TxSiteRecord[] = [
      { site_code: 'TX-BDL-001', city_name: 'Bandar Lampung', is_sfn: true },
      { site_code: 'TX-PTK-001', city_name: 'Pontianak', is_sfn: false },
    ];

    const readings: RawMeterReadingRow[] = [
      // TX-BDL-001: SQ 55% (<60%) tapi Unlock=0, Alarm=0, V/A NOK=0 -> harus WARNING (bukan CRITICAL)
      {
        site_code: 'TX-BDL-001',
        period_month: '2026-11',
        logged_at: '2026-11-01T01:00:00Z',
        eq_code: 'EQ-IRD-01',
        device_model: 'Dexing NDS3975C',
        parameter_name: 'C/N (dB)',
        unit: 'dB',
        numeric_value: 13.2,
        text_value: null,
      },
      {
        site_code: 'TX-BDL-001',
        period_month: '2026-11',
        logged_at: '2026-11-01T01:00:00Z',
        eq_code: 'EQ-IRD-01',
        device_model: 'Dexing NDS3975C',
        parameter_name: 'Signal Quality (%)',
        unit: '%',
        numeric_value: 55,
        text_value: null,
      },
      // TX-PTK-001: semua normal -> NORMAL
      {
        site_code: 'TX-PTK-001',
        period_month: '2026-11',
        logged_at: '2026-11-01T01:00:00Z',
        eq_code: 'EQ-IRD-02',
        device_model: 'Harmonic ProView 8100',
        parameter_name: 'C/N (dB)',
        unit: 'dB',
        numeric_value: 14.5,
        text_value: null,
      },
      {
        site_code: 'TX-PTK-001',
        period_month: '2026-11',
        logged_at: '2026-11-01T01:00:00Z',
        eq_code: 'EQ-IRD-02',
        device_model: 'Harmonic ProView 8100',
        parameter_name: 'Signal Quality (%)',
        unit: '%',
        numeric_value: 92,
        text_value: null,
      },
    ];

    const res = computeDashboardAnalytics({
      periodMonth: '2026-11',
      sites,
      readings,
      walkaroundCountBySite: new Map([
        ['TX-BDL-001', 1],
        ['TX-PTK-001', 1],
      ]),
      categoryFilter: 'ALL',
      equipmentKeyFilter: 'ALL',
    });

    const bdl = res.siteRecommendations.find((s) => s.siteCode === 'TX-BDL-001');
    const ptk = res.siteRecommendations.find((s) => s.siteCode === 'TX-PTK-001');

    expect(bdl?.healthStatus).toBe('warning');
    expect(ptk?.healthStatus).toBe('normal');
  });

  it('excludes C/N outliers (>45 dB) from KPI avg/median/min/max by default and includes them when includeOutliers=true', () => {
    const sites: TxSiteRecord[] = [
      { site_code: 'TX-BDL-001', city_name: 'Bandar Lampung', is_sfn: true },
    ];
    const readings: RawMeterReadingRow[] = [
      {
        site_code: 'TX-BDL-001',
        period_month: '2026-11',
        logged_at: '2026-11-01T01:00:00Z',
        eq_code: 'EQ-IRD-01',
        device_model: 'Dexing NDS3975C',
        parameter_name: 'C/N (dB)',
        unit: 'dB',
        raw_value: '12',
        numeric_value: 12,
        text_value: null,
      },
      {
        site_code: 'TX-BDL-001',
        period_month: '2026-11',
        logged_at: '2026-11-01T07:00:00Z',
        eq_code: 'EQ-IRD-01',
        device_model: 'Dexing NDS3975C',
        parameter_name: 'C/N (dB)',
        unit: 'dB',
        raw_value: '14',
        numeric_value: 14,
        text_value: null,
      },
      {
        site_code: 'TX-BDL-001',
        period_month: '2026-11',
        logged_at: '2026-11-01T13:00:00Z',
        eq_code: 'EQ-IRD-01',
        device_model: 'Dexing NDS3975C',
        parameter_name: 'C/N (dB)',
        unit: 'dB',
        raw_value: '16',
        numeric_value: 16,
        text_value: null,
      },
      {
        site_code: 'TX-BDL-001',
        period_month: '2026-11',
        logged_at: '2026-11-01T19:00:00Z',
        eq_code: 'EQ-IRD-01',
        device_model: 'Dexing NDS3975C',
        parameter_name: 'C/N (dB)',
        unit: 'dB',
        raw_value: '1825',
        numeric_value: 1825, // Outlier > 45 dB
        text_value: null,
      },
    ];

    const cleanRes = computeDashboardAnalytics({
      periodMonth: '2026-11',
      sites,
      readings,
      walkaroundCountBySite: new Map([['TX-BDL-001', 4]]),
      categoryFilter: 'ALL',
      equipmentKeyFilter: 'ALL',
      includeOutliers: false,
    });

    expect(cleanRes.outliers).toHaveLength(1);
    expect(cleanRes.kpi.outlierCount).toBe(1);
    expect(cleanRes.kpi.cnAvg).toBe(14);
    expect(cleanRes.kpi.cnMedian).toBe(14);
    expect(cleanRes.kpi.cnMin).toBe(12);
    expect(cleanRes.kpi.cnMax).toBe(16);

    const auditRes = computeDashboardAnalytics({
      periodMonth: '2026-11',
      sites,
      readings,
      walkaroundCountBySite: new Map([['TX-BDL-001', 4]]),
      categoryFilter: 'ALL',
      equipmentKeyFilter: 'ALL',
      includeOutliers: true,
    });

    expect(auditRes.outliers).toHaveLength(1);
    expect(auditRes.kpi.cnMax).toBe(1825);
    expect(auditRes.kpi.cnAvg).toBeGreaterThan(400);
  });

  it('builds dynamic per-IRD C/N weekly series (IRD-1, IRD-2, IRD-3) across M1-M4', () => {
    const sites: TxSiteRecord[] = [
      { site_code: 'TX-BDL-001', city_name: 'Bandar Lampung', is_sfn: true },
    ];
    const readings: RawMeterReadingRow[] = [
      // M1 (day 2)
      {
        site_code: 'TX-BDL-001',
        period_month: '2026-11',
        logged_at: '2026-11-02T01:00:00Z',
        eq_code: 'EQ-IRD-01',
        device_model: 'Dibsys 3711',
        parameter_name: 'C/N (dB)',
        unit: 'dB',
        numeric_value: 18.0,
        text_value: null,
      },
      {
        site_code: 'TX-BDL-001',
        period_month: '2026-11',
        logged_at: '2026-11-02T01:00:00Z',
        eq_code: 'EQ-IRD-02',
        device_model: 'Dibsys 3711',
        parameter_name: 'C/N (dB)',
        unit: 'dB',
        numeric_value: 18.1,
        text_value: null,
      },
      {
        site_code: 'TX-BDL-001',
        period_month: '2026-11',
        logged_at: '2026-11-02T01:00:00Z',
        eq_code: 'EQ-IRD-03',
        device_model: 'Dexing NDS3975C',
        parameter_name: 'C/N (dB)',
        unit: 'dB',
        numeric_value: 18.05,
        text_value: null,
      },
      // M3 (day 16)
      {
        site_code: 'TX-BDL-001',
        period_month: '2026-11',
        logged_at: '2026-11-16T01:00:00Z',
        eq_code: 'EQ-IRD-01',
        device_model: 'Dibsys 3711',
        parameter_name: 'C/N (dB)',
        unit: 'dB',
        numeric_value: 18.12,
        text_value: null,
      },
      {
        site_code: 'TX-BDL-001',
        period_month: '2026-11',
        logged_at: '2026-11-16T01:00:00Z',
        eq_code: 'EQ-IRD-02',
        device_model: 'Dibsys 3711',
        parameter_name: 'C/N (dB)',
        unit: 'dB',
        numeric_value: 18.2,
        text_value: null,
      },
    ];

    const res = computeDashboardAnalytics({
      periodMonth: '2026-11',
      sites,
      readings,
      walkaroundCountBySite: new Map([['TX-BDL-001', 2]]),
      categoryFilter: 'ALL',
      equipmentKeyFilter: 'ALL',
    });

    expect(res.irdCnSeries.map((s) => s.key)).toEqual(['IRD-1', 'IRD-2', 'IRD-3']);
    expect(res.irdCnWeeklyTrend.map((w) => w.weekLabel)).toEqual(['M1', 'M3']);
    expect(res.irdCnWeeklyTrend[0]['IRD-1']).toBe(18);
    expect(res.irdCnWeeklyTrend[0]['IRD-2']).toBe(18.1);
    expect(res.irdCnWeeklyTrend[0]['IRD-3']).toBe(18.05);
    expect(res.irdCnWeeklyTrend[1]['IRD-2']).toBe(18.2);
    expect(res.irdCnBySite['TX-BDL-001'].series).toHaveLength(3);
  });
});
