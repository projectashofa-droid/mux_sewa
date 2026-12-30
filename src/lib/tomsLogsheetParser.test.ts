import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import {
  classifyTomsEquipmentType,
  ENCODER_COLUMN_COUNT,
  evaluateMetricSanity,
  IRD_COLUMN_COUNT,
  normalizeNumericValue,
  normalizeWibTimestamp,
  parseEquipmentHeaderLabel,
  parseTomsLogsheetBuffer,
  sanitizeCityCandidate,
} from './tomsLogsheetParser';

function createWorkbookBuffer(
  aoa: unknown[][],
  merges?: XLSX.Range[]
): Uint8Array {
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  if (merges) {
    ws['!merges'] = merges;
  }
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Logsheet');
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as Uint8Array;
}

describe('normalizeWibTimestamp', () => {
  it('normalizes d/m/yyyy, HH.MM.SS WIB format to ISO +07:00', () => {
    expect(normalizeWibTimestamp('1/11/2026, 08.00.00')).toBe('2026-11-01T08:00:00+07:00');
    expect(normalizeWibTimestamp('25/11/2026, 23.59.59')).toBe('2026-11-25T23:59:59+07:00');
    expect(normalizeWibTimestamp('5/11/2026 07:15:30 WIB')).toBe('2026-11-05T07:15:30+07:00');
  });

  it('returns null for non-timestamp footer text', () => {
    expect(normalizeWibTimestamp('Rata-rata')).toBeNull();
    expect(normalizeWibTimestamp('')).toBeNull();
  });
});

describe('normalizeNumericValue', () => {
  it('normalizes 18.25, 73., and "3,161." -> 3.161 properly', () => {
    expect(normalizeNumericValue(18.25).numericValue).toBe(18.25);
    expect(normalizeNumericValue('73.').numericValue).toBe(73);
    expect(normalizeNumericValue('"3,161."').numericValue).toBe(3.161);
    expect(normalizeNumericValue('3,161.').numericValue).toBe(3.161);
    expect(normalizeNumericValue('18,25').numericValue).toBe(18.25);
    expect(normalizeNumericValue('3,161.50').numericValue).toBe(3161.5);
    expect(normalizeNumericValue('3.161,50').numericValue).toBe(3161.5);
    expect(normalizeNumericValue('1,234,567.').numericValue).toBe(1234567);
  });

  it('preserves non-numeric status strings as textValue', () => {
    const res = normalizeNumericValue('NORMAL');
    expect(res.numericValue).toBeNull();
    expect(res.textValue).toBe('NORMAL');
  });
});

describe('classifyTomsEquipmentType', () => {
  it('identifies Encoder (13-col) and IRD (6-col) device models accurately', () => {
    expect(classifyTomsEquipmentType('EQ-001', 'Dexing NDS3242A')).toBe('ENCODER');
    expect(classifyTomsEquipmentType('EQ-002', 'Dibsys 3711')).toBe('ENCODER');
    expect(classifyTomsEquipmentType('EQ-003', 'ACEWAVE ACW P210 D')).toBe('ENCODER');
    expect(classifyTomsEquipmentType('EQ-004', 'Yongwentech YW600')).toBe('ENCODER');
    expect(classifyTomsEquipmentType('EQ-005', 'Yongwentec YRIV600')).toBe('ENCODER');

    expect(classifyTomsEquipmentType('EQ-006', 'Dexing NDS3975C')).toBe('IRD');
    expect(classifyTomsEquipmentType('EQ-007', 'ACEWAVE ACW D/DIP')).toBe('IRD');
    expect(classifyTomsEquipmentType('EQ-008', 'Harmonic ProView 8100')).toBe('IRD');
  });
});

describe('parseEquipmentHeaderLabel', () => {
  it('cleans glued Waktu (WIB) from EQ-... labels (TX-MTR-001 case)', () => {
    const parsed1 = parseEquipmentHeaderLabel('Waktu (WIB) EQ-MTR-001 · GatesAir Maxiva ULXTE');
    expect(parsed1).toEqual({
      eqCode: 'EQ-MTR-001',
      deviceModel: 'GatesAir Maxiva ULXTE',
      cleanedLabel: 'EQ-MTR-001 · GatesAir Maxiva ULXTE',
      hadGluedTimestampLabel: true,
    });

    const parsed2 = parseEquipmentHeaderLabel('EQ-MTR-002Waktu (WIB) · Eaton 93PM');
    expect(parsed2).toEqual({
      eqCode: 'EQ-MTR-002',
      deviceModel: 'Eaton 93PM',
      cleanedLabel: 'EQ-MTR-002 · Eaton 93PM',
      hadGluedTimestampLabel: true,
    });
  });
});

describe('parseTomsLogsheetBuffer', () => {
  it('parses standard TOMS logsheet (TX-BDL-001) with merged EQ blocks, WIB timestamps & numeric normalization', () => {
    const buf = createWorkbookBuffer(
      [
        ['TX-BDL-001 - Bandar Lampung (SFN)'],
        ['Periode: 2026-11-01 s/d 2026-11-25'],
        ['', 'EQ-TX-001 · Rohde & Schwarz THU9', '', '', 'EQ-UPS-001 · Eaton 93PM', ''],
        [
          'Waktu (WIB)',
          'Forward Power (W)',
          'Reflected Power (W)',
          'MER (dB)',
          'Load (%)',
          'Status',
        ],
        ['1/11/2026, 08.00.00', '"3,161."', '18.25', '73.', '42.', 'NORMAL'],
        ['2/11/2026, 14.30.05', '3,200.', '15.5', '34.2', '45', 'OK'],
      ],
      [
        { s: { r: 2, c: 1 }, e: { r: 2, c: 3 } },
        { s: { r: 2, c: 4 }, e: { r: 2, c: 5 } },
      ]
    );

    const parsed = parseTomsLogsheetBuffer(buf, 'logsheet_TX-BDL-001_2026-11-01_2026-11-25.xlsx');

    expect(parsed.siteCode).toBe('TX-BDL-001');
    expect(parsed.cityName).toBe('Bandar Lampung');
    expect(parsed.isSfn).toBe(true);
    expect(parsed.periodMonth).toBe('2026-11');
    expect(parsed.status).toBe('completed');
    expect(parsed.totalRows).toBe(2);
    expect(parsed.equipmentBlocks).toHaveLength(2);
    expect(parsed.equipmentBlocks[0].eqCode).toBe('EQ-TX-001');
    expect(parsed.equipmentBlocks[0].deviceModel).toBe('Rohde & Schwarz THU9');

    expect(parsed.walkaroundLogs[0].loggedAt).toBe('2026-11-01T08:00:00+07:00');
    expect(parsed.walkaroundLogs[1].loggedAt).toBe('2026-11-02T14:30:05+07:00');

    const fwd = parsed.meterReadings.find(
      (r) => r.loggedAt === '2026-11-01T08:00:00+07:00' && r.parameterName === 'Forward Power (W)'
    );
    expect(fwd?.numericValue).toBe(3.161);
    expect(fwd?.unit).toBe('W');

    const mer = parsed.meterReadings.find(
      (r) => r.loggedAt === '2026-11-01T08:00:00+07:00' && r.parameterName === 'MER (dB)'
    );
    expect(mer?.numericValue).toBe(73);

    const status = parsed.meterReadings.find(
      (r) => r.loggedAt === '2026-11-01T08:00:00+07:00' && r.parameterName === 'Status'
    );
    expect(status?.numericValue).toBeNull();
    expect(status?.textValue).toBe('NORMAL');
  });

  it('handles 0-row file (TX-PMS-001) as status "empty" without throwing', () => {
    const buf = createWorkbookBuffer([
      ['TX-PMS-001 - Pematangsiantar (Non-SFN)'],
      ['Periode: 2026-11-01 s/d 2026-11-25'],
      ['', 'EQ-TX-010 · NEC TBU-3000'],
      ['Waktu (WIB)', 'Forward Power (W)'],
    ]);

    const parsed = parseTomsLogsheetBuffer(buf, 'logsheet_TX-PMS-001_2026-11-01_2026-11-25.xlsx');

    expect(parsed.siteCode).toBe('TX-PMS-001');
    expect(parsed.cityName).toBe('Pematangsiantar');
    expect(parsed.isSfn).toBe(false);
    expect(parsed.status).toBe('empty');
    expect(parsed.totalRows).toBe(0);
    expect(parsed.totalReadings).toBe(0);
    expect(parsed.warnings.some((w) => w.includes('empty'))).toBe(true);
  });

  it('cleans glued Waktu (WIB) in TX-MTR-001 before splitting eq_code and device_model', () => {
    const buf = createWorkbookBuffer(
      [
        ['TX-MTR-001 · Mataram · SFN'],
        ['', 'Waktu (WIB) EQ-MTR-001 · GatesAir Maxiva', ''],
        ['Waktu (WIB)', 'Output Power (W)', 'Temp (°C)'],
        ['10/11/2026, 09.15.00', '1,500.', '31.5'],
      ],
      [{ s: { r: 1, c: 1 }, e: { r: 1, c: 2 } }]
    );

    const parsed = parseTomsLogsheetBuffer(buf, 'logsheet_TX-MTR-001_2026-11-01_2026-11-25.xlsx');

    expect(parsed.siteCode).toBe('TX-MTR-001');
    expect(parsed.cityName).toBe('Mataram');
    expect(parsed.equipmentBlocks).toHaveLength(1);
    expect(parsed.equipmentBlocks[0].eqCode).toBe('EQ-MTR-001');
    expect(parsed.equipmentBlocks[0].deviceModel).toBe('GatesAir Maxiva');
    expect(parsed.equipmentBlocks[0].hadGluedTimestampLabel).toBe(true);
    expect(parsed.warnings.some((w) => w.includes('Waktu (WIB)'))).toBe(true);
    expect(parsed.totalReadings).toBe(2);
  });

  it('keeps multiple TX sites in the same city distinct by site_code (TX-PLK-001 vs TX-PLK-002)', () => {
    const buf1 = createWorkbookBuffer([
      ['TX-PLK-001 - Palangkaraya (SFN)'],
      ['', 'EQ-PLK-01 · Rohde & Schwarz'],
      ['Waktu (WIB)', 'Forward Power (W)'],
      ['1/11/2026, 08.00.00', '2,500.'],
    ]);
    const buf2 = createWorkbookBuffer([
      ['TX-PLK-002 - Palangkaraya (SFN)'],
      ['', 'EQ-PLK-02 · GatesAir'],
      ['Waktu (WIB)', 'Forward Power (W)'],
      ['1/11/2026, 08.00.00', '1,800.'],
    ]);

    const p1 = parseTomsLogsheetBuffer(buf1, 'logsheet_TX-PLK-001_2026-11-01_2026-11-25.xlsx');
    const p2 = parseTomsLogsheetBuffer(buf2, 'logsheet_TX-PLK-002_2026-11-01_2026-11-25.xlsx');

    expect(p1.cityName).toBe('Palangkaraya 1');
    expect(p2.cityName).toBe('Palangkaraya 2');
    expect(p1.siteCode).toBe('TX-PLK-001');
    expect(p2.siteCode).toBe('TX-PLK-002');
    expect(p1.siteCode).not.toBe(p2.siteCode);
  });

  it('never captures "s/d · ... · diekspor ..." into cityName', () => {
    expect(sanitizeCityCandidate('2026-11-01 s/d 2026-11-25 · diekspor 26/11/2026')).toBeNull();
    expect(sanitizeCityCandidate('Bandar Lampung · 2026-11-01 s/d 2026-11-25 · diekspor 26/11/2026')).toBe('Bandar Lampung');

    const buf = createWorkbookBuffer([
      ['TX-BDL-001 · 2026-11-01 s/d 2026-11-25 · diekspor 26/11/2026 10:00 WIB'],
      ['', 'EQ-IRD-001 · Sencore MRD'],
      ['Waktu (WIB)', 'C/N (dB)'],
      ['1/11/2026, 08.00.00', '13.5'],
    ]);

    const parsed = parseTomsLogsheetBuffer(buf, 'logsheet_TX-BDL-001_2026-11-01_2026-11-25.xlsx');
    expect(parsed.cityName).toBe('Bandar Lampung');
    expect(parsed.cityName).not.toMatch(/s\/d|diekspor/i);
    expect(parsed.rawHeaderTitle).not.toMatch(/s\/d|diekspor/i);
  });

  it('maps 13 columns per ENCODER and 6 columns per IRD sequentially after "Oleh" without column shift', () => {
    const encoderParams = [
      'Input Status',
      'Encoder Status',
      'Video 1',
      'Audio 1',
      'Bitrate 1',
      'Video 2',
      'Audio 2',
      'Bitrate 2',
      'Video 3',
      'Audio 3',
      'Bitrate 3',
      'Video 4',
      'Audio 4',
    ];
    const irdParams = [
      'Input Status',
      'C/N (dB)',
      'Signal Quality (%)',
      'Signal Strength',
      'Program Out',
      'BER',
    ];
    expect(encoderParams).toHaveLength(ENCODER_COLUMN_COUNT);
    expect(irdParams).toHaveLength(IRD_COLUMN_COUNT);

    const encRowVals = ['0', '0', '0', '0', '"3,161."', '0', '0', '3,200.', '0', '0', '3,100.', '0', '0'];
    const irdRowVals = ['0', '13.4', '73.', '-42.5', '4', '0'];

    const buf = createWorkbookBuffer([
      ['TX-BDL-001 · Bandar Lampung · SFN'],
      ['EQ-BDL-ENC1 · Dexing NDS3242A', 'EQ-BDL-IRD1 · Dexing NDS3975C'],
      ['Waktu (WIB)', 'Oleh', ...encoderParams, ...irdParams],
      ['1/11/2026, 08.00.00', 'Budi', ...encRowVals, ...irdRowVals],
    ]);

    const parsed = parseTomsLogsheetBuffer(buf, 'logsheet_TX-BDL-001_2026-11-01_2026-11-25.xlsx');

    expect(parsed.equipmentBlocks).toHaveLength(2);
    expect(parsed.equipmentBlocks[0].eqCode).toBe('EQ-BDL-ENC1');
    expect(parsed.equipmentBlocks[0].equipmentType).toBe('ENCODER');
    expect(parsed.equipmentBlocks[0].parameters).toHaveLength(13);

    expect(parsed.equipmentBlocks[1].eqCode).toBe('EQ-BDL-IRD1');
    expect(parsed.equipmentBlocks[1].equipmentType).toBe('IRD');
    expect(parsed.equipmentBlocks[1].parameters).toHaveLength(6);

    const br1 = parsed.meterReadings.find(
      (r) => r.eqCode === 'EQ-BDL-ENC1' && r.parameterName === 'Bitrate 1'
    );
    expect(br1?.numericValue).toBe(3.161);

    const cn = parsed.meterReadings.find(
      (r) => r.eqCode === 'EQ-BDL-IRD1' && r.parameterName === 'C/N (dB)'
    );
    expect(cn?.numericValue).toBe(13.4);

    const sq = parsed.meterReadings.find(
      (r) => r.eqCode === 'EQ-BDL-IRD1' && r.parameterName === 'Signal Quality (%)'
    );
    expect(sq?.numericValue).toBe(73);
  });

  it('flags C/N outside 0-45 dB as outlier while preserving rawValue and setting cleanValue=null', () => {
    expect(evaluateMetricSanity('C/N (dB)', 14.5, 'dB')).toEqual({
      cleanValue: 14.5,
      isOutlier: false,
      outlierReason: null,
    });
    const highCn = evaluateMetricSanity('C/N (dB)', 1825, 'dB');
    expect(highCn.isOutlier).toBe(true);
    expect(highCn.cleanValue).toBeNull();
    expect(highCn.outlierReason).toMatch(/0.*45/);

    const negCn = evaluateMetricSanity('C/N (dB)', -2, 'dB');
    expect(negCn.isOutlier).toBe(true);
    expect(negCn.cleanValue).toBeNull();

    const buf = createWorkbookBuffer([
      ['TX-BDL-001 · Bandar Lampung'],
      ['', 'EQ-IRD-001 · Dexing NDS3975C'],
      ['Waktu (WIB)', 'C/N (dB)'],
      ['1/11/2026, 08.00.00', '14.2'],
      ['1/11/2026, 12.00.00', '1825'],
    ]);
    const parsed = parseTomsLogsheetBuffer(buf, 'logsheet_TX-BDL-001_2026-11-01_2026-11-25.xlsx');
    expect(parsed.outlierCount).toBe(1);
    const outlierRow = parsed.meterReadings.find((r) => r.isOutlier);
    expect(outlierRow?.rawValue).toBe('1825');
    expect(outlierRow?.cleanValue).toBeNull();
    expect(outlierRow?.numericValue).toBe(1825);
  });
});
