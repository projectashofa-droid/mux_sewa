import * as XLSX from 'xlsx';

export type TomsEquipmentType = 'ENCODER' | 'IRD' | 'UNKNOWN';

export const ENCODER_COLUMN_COUNT = 13;
export const IRD_COLUMN_COUNT = 6;

export interface EquipmentBlock {
  eqCode: string;
  deviceModel: string;
  equipmentType: TomsEquipmentType;
  rawLabel: string;
  cleanedLabel: string;
  hadGluedTimestampLabel: boolean;
  parameters: string[];
}

export interface ParsedWalkaroundLog {
  siteCode: string;
  periodMonth: string;
  loggedAt: string; // ISO 8601 with +07:00 offset
  rawTimestamp: string;
  operatorName: string | null;
  shift: string | null;
  notes: string | null;
  rowNumber: number; // 1-based Excel row number
}

export interface ParsedMeterReading {
  siteCode: string;
  periodMonth: string;
  loggedAt: string; // ISO 8601 with +07:00 offset
  eqCode: string;
  deviceModel: string;
  parameterName: string;
  unit: string | null;
  numericValue: number | null;
  cleanValue: number | null;
  isOutlier: boolean;
  outlierReason: string | null;
  textValue: string | null;
  rawValue: string;
}

export interface ParsedTomsLogsheet {
  fileName: string;
  sheetName: string;
  siteCode: string;
  cityName: string;
  isSfn: boolean;
  rawHeaderTitle: string | null;
  periodMonth: string; // YYYY-MM
  periodStart: string | null; // YYYY-MM-DD
  periodEnd: string | null; // YYYY-MM-DD
  status: 'completed' | 'empty';
  equipmentBlocks: EquipmentBlock[];
  walkaroundLogs: ParsedWalkaroundLog[];
  meterReadings: ParsedMeterReading[];
  totalRows: number;
  totalReadings: number;
  outlierCount: number;
  warnings: string[];
}

interface ColumnMapping {
  colIndex: number;
  kind: 'timestamp' | 'operator' | 'shift' | 'notes' | 'meter' | 'ignore';
  eqCode?: string;
  deviceModel?: string;
  parameterName?: string;
  unit?: string | null;
}

const EXACT_SITE_CITY_MAP: Record<string, string> = {
  'TX-PLK-001': 'Palangkaraya 1',
  'TX-PLK-002': 'Palangkaraya 2',
  'TX-PTK-001': 'Pontianak 1',
  'TX-PTK-002': 'Pontianak 2',
};

const SFN_CITY_CODES = new Set(['BKT', 'KRS', 'KTM', 'SGR', 'SLK']);

const CITY_FALLBACK_MAP: Record<string, string> = {
  AMQ: 'Ambon',
  BDG: 'Bandung',
  BDL: 'Bandar Lampung',
  BJM: 'Banjarmasin',
  BKL: 'Bengkulu',
  BKT: 'Bukittinggi',
  BNA: 'Banda Aceh',
  BPN: 'Balikpapan',
  BTM: 'Batam',
  CBN: 'Cirebon',
  CLG: 'Cilegon',
  DPS: 'Denpasar',
  GTO: 'Gorontalo',
  JBI: 'Jambi',
  JBR: 'Jember',
  JKT: 'Jakarta',
  JMB: 'Jambi',
  JYP: 'Jayapura',
  KDI: 'Kendari',
  KDR: 'Kediri',
  KND: 'Kendari',
  KPG: 'Kupang',
  KRS: 'Karangasem',
  KTK: 'Kualatungkal',
  KTM: 'Kintamani',
  MDC: 'Manado',
  MDN: 'Medan',
  MGL: 'Magelang',
  MKS: 'Makassar',
  MLG: 'Malang',
  MND: 'Manado',
  MNK: 'Manokwari',
  MRK: 'Merauke',
  MTR: 'Mataram',
  PBL: 'Palembang',
  PDG: 'Padang',
  PKB: 'Pekanbaru',
  PKL: 'Pekalongan',
  PKP: 'Pangkalpinang',
  PKU: 'Pekanbaru',
  PLB: 'Palembang',
  PLK: 'Palangkaraya 1',
  PLM: 'Palembang',
  PLU: 'Palu',
  PMS: 'Pematang Siantar',
  PNN: 'Painan',
  PTK: 'Pontianak 1',
  PWT: 'Purwokerto',
  SBY: 'Surabaya',
  SGR: 'Singaraja',
  SKB: 'Sukabumi',
  SLK: 'Solok',
  SLO: 'Solo',
  SMD: 'Samarinda',
  SMG: 'Semarang',
  SOE: 'Soe',
  SOQ: 'Sorong',
  SRG: 'Serang',
  TGL: 'Tegal',
  TNA: 'Ternate',
  TPG: 'Tanjungpinang',
  TRT: 'Ternate',
  TSM: 'Tasikmalaya',
  UPG: 'Makassar',
  YGY: 'Yogyakarta',
};

const MONTH_NAME_MAP: Record<string, string> = {
  januari: '01',
  january: '01',
  jan: '01',
  februari: '02',
  february: '02',
  feb: '02',
  maret: '03',
  march: '03',
  mar: '03',
  april: '04',
  apr: '04',
  mei: '05',
  may: '05',
  juni: '06',
  june: '06',
  jun: '06',
  juli: '07',
  july: '07',
  jul: '07',
  agustus: '08',
  august: '08',
  agu: '08',
  aug: '08',
  september: '09',
  sep: '09',
  sept: '09',
  oktober: '10',
  october: '10',
  okt: '10',
  oct: '10',
  november: '11',
  nov: '11',
  desember: '12',
  december: '12',
  des: '12',
  dec: '12',
};

const PAD2 = (n: number): string => String(n).padStart(2, '0');

/**
 * Mengidentifikasi tipe perangkat TOMS (ENCODER = 13 kolom, IRD = 6 kolom)
 * berdasarkan device_model / eq_code.
 */
export function classifyTomsEquipmentType(
  eqCode: string,
  deviceModel: string
): TomsEquipmentType {
  const combined = `${eqCode} ${deviceModel}`.replace(/\s+/g, ' ').trim();

  // Model IRD spesifik (6 kolom)
  if (
    /\b(?:nds\s*3975c?|acw[\s-]*d\s*\/\s*dip|acw[\s-]*d\b|proview\s*8100|proview|ird|receiver|decoder|sencore\s*mrd|wellav\s*ird|ericsson\s*rx|tandberg\s*rx)\b/i.test(
      combined
    )
  ) {
    return 'IRD';
  }

  // Model Encoder spesifik (13 kolom)
  if (
    /\b(?:nds\s*3242a?|dibsys\s*3711|dibsys|acw[\s-]*p210\s*d?|p210\s*d|yongwentech?\s*yw\s*600|yw\s*600|yongwentech?\s*yriv\s*600|yriv\s*600|yongwentec|encoder|enc\b|mux|multiplexer|electra|titan|enensys)\b/i.test(
      combined
    )
  ) {
    return 'ENCODER';
  }

  return 'UNKNOWN';
}

/**
 * Membersihkan label perangkat EQ-... yang menempel dengan "Waktu (WIB)"
 * (kasus khusus seperti TX-MTR-001), lalu memisahkan eq_code dan device_model.
 */
export function parseEquipmentHeaderLabel(rawLabel: string): {
  eqCode: string;
  deviceModel: string;
  cleanedLabel: string;
  hadGluedTimestampLabel: boolean;
} | null {
  const normalizedRaw = rawLabel.replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim();
  if (!normalizedRaw) return null;

  const gluedRegex = /waktu\s*\(?\s*wib\s*\)?/gi;
  const hadGluedTimestampLabel = gluedRegex.test(normalizedRaw);

  // Hapus "Waktu (WIB)" yang menempel baik sebelum, sesudah, maupun di tengah label EQ
  let cleaned = normalizedRaw
    .replace(/waktu\s*\(?\s*wib\s*\)?/gi, ' ')
    .replace(/^[\s·•|\-–—:/,]+/, '')
    .replace(/[\s·•|\-–—:/,]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Pastikan ada pola EQ-...
  const eqMatch = cleaned.match(/\b(EQ-[A-Z0-9_-]+)/i);
  if (!eqMatch) return null;

  const eqCode = eqMatch[1].toUpperCase();
  const afterEqIndex = (eqMatch.index ?? 0) + eqMatch[1].length;
  const remainder = cleaned
    .slice(afterEqIndex)
    .replace(/^[\s·•|\-–—:/]+/, '')
    .trim();

  // Jika ada teks sebelum EQ- yang tersisa (jarang, kecuali prefix non-WIB), abaikan
  const deviceModel = remainder;
  cleaned = deviceModel ? `${eqCode} · ${deviceModel}` : eqCode;

  return {
    eqCode,
    deviceModel,
    cleanedLabel: cleaned,
    hadGluedTimestampLabel,
  };
}

/**
 * Normalisasi timestamp WIB (misal "1/11/2026, 08.00.00" atau "25/11/2026 14:30:05"
 * atau serial date Excel) ke format ISO 8601 dengan offset +07:00.
 */
export function normalizeWibTimestamp(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;

  // 1. Native Date object
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const y = value.getFullYear();
    const m = PAD2(value.getMonth() + 1);
    const d = PAD2(value.getDate());
    const hh = PAD2(value.getHours());
    const mm = PAD2(value.getMinutes());
    const ss = PAD2(value.getSeconds());
    return `${y}-${m}-${d}T${hh}:${mm}:${ss}+07:00`;
  }

  // 2. Excel serial date number (e.g. 46327.333333)
  if (typeof value === 'number' && Number.isFinite(value) && value > 20000 && value < 90000) {
    const parsed = XLSX.SSF.parse_date_code(value);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      return `${parsed.y}-${PAD2(parsed.m)}-${PAD2(parsed.d)}T${PAD2(parsed.H)}:${PAD2(parsed.M)}:${PAD2(Math.floor(parsed.S))}+07:00`;
    }
  }

  const str = String(value)
    .replace(/^["']+|["']+$/g, '')
    .replace(/\s*WIB\s*$/i, '')
    .trim();

  if (!str) return null;

  // 3. Format WIB TOMS: d/m/yyyy, HH.MM.SS (atau separator -, :, spasi, opsional detik)
  const dmyMatch = str.match(
    /^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})(?:[\s,T]+(\d{1,2})[.:](\d{2})(?:[.:](\d{2}))?)?$/
  );
  if (dmyMatch) {
    const day = Number(dmyMatch[1]);
    const month = Number(dmyMatch[2]);
    const year = Number(dmyMatch[3]);
    const hour = dmyMatch[4] !== undefined ? Number(dmyMatch[4]) : 0;
    const minute = dmyMatch[5] !== undefined ? Number(dmyMatch[5]) : 0;
    const second = dmyMatch[6] !== undefined ? Number(dmyMatch[6]) : 0;

    if (
      month >= 1 &&
      month <= 12 &&
      day >= 1 &&
      day <= 31 &&
      hour >= 0 &&
      hour <= 23 &&
      minute >= 0 &&
      minute <= 59 &&
      second >= 0 &&
      second <= 59
    ) {
      return `${year}-${PAD2(month)}-${PAD2(day)}T${PAD2(hour)}:${PAD2(minute)}:${PAD2(second)}+07:00`;
    }
  }

  // 4. Format ISO / YYYY-MM-DD HH.MM.SS atau HH:MM:SS
  const ymdMatch = str.match(
    /^(\d{4})[/\-.](\d{1,2})[/\-.](\d{1,2})(?:[\s,T]+(\d{1,2})[.:](\d{2})(?:[.:](\d{2}))?)?(?:Z|[+-]\d{2}:?\d{2})?$/
  );
  if (ymdMatch) {
    const year = Number(ymdMatch[1]);
    const month = Number(ymdMatch[2]);
    const day = Number(ymdMatch[3]);
    const hour = ymdMatch[4] !== undefined ? Number(ymdMatch[4]) : 0;
    const minute = ymdMatch[5] !== undefined ? Number(ymdMatch[5]) : 0;
    const second = ymdMatch[6] !== undefined ? Number(ymdMatch[6]) : 0;

    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${PAD2(month)}-${PAD2(day)}T${PAD2(hour)}:${PAD2(minute)}:${PAD2(second)}+07:00`;
    }
  }

  return null;
}

/**
 * Normalisasi nilai angka dari TOMS logsheet seperti:
 *  - 18.25 -> 18.25
 *  - 73. -> 73
 *  - "3,161." -> 3.161 (koma desimal lokal Indonesia + trailing dot dari TOMS)
 *  - "18,25" -> 18.25
 *  - "3,161.50" -> 3161.5 (format ribuan US dengan desimal eksplisit)
 *  - "3.161,50" -> 3161.5 (format ribuan ID/EU dengan desimal eksplisit)
 *  - "1,234,567." -> 1234567 (multi-koma ribuan)
 *  - "NORMAL" / "-" -> numericValue: null, textValue: "NORMAL" / null
 */
export function normalizeNumericValue(value: unknown): {
  numericValue: number | null;
  textValue: string | null;
  rawValue: string;
} {
  if (value === null || value === undefined) {
    return { numericValue: null, textValue: null, rawValue: '' };
  }

  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      return { numericValue: null, textValue: null, rawValue: String(value) };
    }
    return { numericValue: value, textValue: null, rawValue: String(value) };
  }

  const rawValue = String(value).trim();
  if (!rawValue || rawValue === '-' || rawValue === '—' || rawValue.toLowerCase() === 'n/a') {
    return { numericValue: null, textValue: null, rawValue };
  }

  // Buang tanda kutip pembungkus dan spasi internal (misal `"3,161."` -> `3,161.`)
  const stripped = rawValue.replace(/^["']+|["']+$/g, '').replace(/\s+/g, '');

  // Jika hanya karakter angka, tanda +/-, koma, dan titik
  if (/^[+-]?[\d.,]+$/.test(stripped)) {
    let normalized: string;

    // 1. Format ribuan US dengan desimal eksplisit: 3,161.50 -> 3161.50
    if (/^[+-]?\d{1,3}(,\d{3})+\.\d+$/.test(stripped)) {
      normalized = stripped.replace(/,/g, '');
    }
    // 2. Format ribuan ID/EU dengan desimal eksplisit: 3.161,50 -> 3161.50
    else if (/^[+-]?\d{1,3}(\.\d{3})+,\d+$/.test(stripped)) {
      normalized = stripped.replace(/\./g, '').replace(',', '.');
    } else {
      // Buang titik atau koma menggantung di akhir (misal "73." -> "73", "3,161." -> "3,161")
      const cleaned = stripped.replace(/[.,]+$/, '');
      const commaCount = (cleaned.match(/,/g) ?? []).length;
      const dotCount = (cleaned.match(/\./g) ?? []).length;

      if (commaCount > 0 && dotCount > 0) {
        const lastComma = cleaned.lastIndexOf(',');
        const lastDot = cleaned.lastIndexOf('.');
        normalized =
          lastDot > lastComma
            ? cleaned.replace(/,/g, '')
            : cleaned.replace(/\./g, '').replace(',', '.');
      } else if (commaCount >= 2) {
        // Multi-koma: pemisah ribuan (misal 1,234,567)
        normalized = cleaned.replace(/,/g, '');
      } else if (commaCount === 1) {
        // Koma tunggal (misal "3,161." -> "3,161" -> 3.161, "18,25" -> 18.25)
        normalized = cleaned.replace(',', '.');
      } else if (dotCount >= 2) {
        // Multi-titik: pemisah ribuan (misal 1.234.567)
        normalized = cleaned.replace(/\./g, '');
      } else {
        normalized = cleaned;
      }
    }

    const parsed = Number(normalized);
    if (Number.isFinite(parsed)) {
      return { numericValue: parsed, textValue: null, rawValue };
    }
  }

  return { numericValue: null, textValue: rawValue, rawValue };
}

/**
 * Validasi rentang kewajaran parameter (Outlier & Sanity Guard):
 * - C/N (dB) / MER: wajib 0–45 dB
 * - Signal Quality (%) / Signal Strength (%): 0–100%
 * - Bitrate (Mbps): 0–100 Mbps
 * - Input Status (0=lock, 1=unlock): {0, 1}
 * - Encoder Status (1=Normal, 2=Alarm) / Video-Audio Quality (1=Ok, 2=Nok): {1, 2}
 * - Temperature (°C): 1–150 °C
 */
export function evaluateMetricSanity(
  parameterName: string,
  numericValue: number | null,
  unit?: string | null
): { isOutlier: boolean; cleanValue: number | null; outlierReason: string | null } {
  if (numericValue === null || !Number.isFinite(numericValue)) {
    return { isOutlier: false, cleanValue: null, outlierReason: null };
  }

  const p = parameterName.trim().replace(/\s+/g, ' ');
  const u = (unit ?? '').trim().toLowerCase();

  // 1. C/N (dB) / MER di luar 0-45 dB
  if (/\b(?:c\s*\/\s*n|cn|mer)\b/i.test(p) && !/lock/i.test(p)) {
    if (numericValue < 0 || numericValue > 45) {
      return {
        isOutlier: true,
        cleanValue: null,
        outlierReason: `C/N di luar rentang wajar 0-45 dB (${numericValue})`,
      };
    }
  }

  // 2. Signal Quality (%) di luar 0-100%
  if (/signal\s*quality|kualitas\s*sinyal/i.test(p)) {
    if (numericValue < 0 || numericValue > 100) {
      return {
        isOutlier: true,
        cleanValue: null,
        outlierReason: `Signal Quality di luar rentang 0-100% (${numericValue})`,
      };
    }
  }

  // 3. Signal Strength (%) di luar 0-100%
  if (/signal\s*strength/i.test(p) && (u === '%' || /\(\s*%\s*\)/.test(p))) {
    if (numericValue < 0 || numericValue > 100) {
      return {
        isOutlier: true,
        cleanValue: null,
        outlierReason: `Signal Strength (%) di luar rentang 0-100% (${numericValue})`,
      };
    }
  }

  // 4. Bitrate (Mbps) di luar 0-100 Mbps
  if (/bitrate|bit\s*rate/i.test(p) && (/mbps/i.test(p) || u === 'mbps')) {
    if (numericValue < 0 || numericValue > 100) {
      return {
        isOutlier: true,
        cleanValue: null,
        outlierReason: `Bitrate (Mbps) di luar rentang wajar 0-100 Mbps (${numericValue})`,
      };
    }
  }

  // 5. Status kode diskret (0/1 atau 1/2)
  if (/input(?:[-_\s]*\d+)?\s*status/i.test(p) && /0\s*=\s*lock/i.test(p)) {
    if (numericValue !== 0 && numericValue !== 1) {
      return {
        isOutlier: true,
        cleanValue: null,
        outlierReason: `Input Status tidak valid (harus 0/1, tercatat ${numericValue})`,
      };
    }
  }
  if (
    (/encoder\s*status/i.test(p) && /1\s*=\s*normal/i.test(p)) ||
    (/(?:video|audio)(?:[-_\s]*\d*)?\s*(?:quality|status)/i.test(p) && /1\s*=\s*ok/i.test(p))
  ) {
    if (numericValue !== 1 && numericValue !== 2) {
      return {
        isOutlier: true,
        cleanValue: null,
        outlierReason: `Kode status tidak valid (harus 1/2, tercatat ${numericValue})`,
      };
    }
  }

  // 6. Suhu (°C) di luar 1-150 °C
  if (/temp|termperature/i.test(p) && (/[°⁰]c/i.test(p) || u.includes('c'))) {
    if (numericValue < 1 || numericValue > 150) {
      return {
        isOutlier: true,
        cleanValue: null,
        outlierReason: `Suhu di luar rentang wajar 1-150 deg C (${numericValue})`,
      };
    }
  }

  return { isOutlier: false, cleanValue: numericValue, outlierReason: null };
}

/**
 * Ekstrak nama parameter dan satuan opsional, misal "Forward Power (W)" -> { name: "Forward Power (W)", unit: "W" }
 */
function extractUnit(parameterName: string): string | null {
  const match = parameterName.match(/\(([^()]+)\)\s*$/);
  return match ? match[1].trim() : null;
}

/**
 * Ekstrak metadata dari nama file, misal:
 * logsheet_TX-BDL-001_2026-11-01_2026-11-25.xlsx
 */
export function extractMetadataFromFileName(fileName: string): {
  siteCode: string | null;
  periodMonth: string | null;
  periodStart: string | null;
  periodEnd: string | null;
} {
  const baseName = fileName.split(/[\\/]/).pop() ?? fileName;
  const siteMatch = baseName.match(/\b(TX-[A-Z0-9]+-[A-Z0-9]+)\b/i);
  const dateMatches = [...baseName.matchAll(/(\d{4}-\d{2}-\d{2})/g)].map((m) => m[1]);
  const monthOnlyMatch = baseName.match(/\b(\d{4}-\d{2})\b/);

  const periodStart = dateMatches[0] ?? null;
  const periodEnd = dateMatches[1] ?? dateMatches[0] ?? null;
  const periodMonth = periodStart
    ? periodStart.slice(0, 7)
    : monthOnlyMatch
      ? monthOnlyMatch[1]
      : null;

  return {
    siteCode: siteMatch ? siteMatch[1].toUpperCase() : null,
    periodMonth,
    periodStart,
    periodEnd,
  };
}

export function inferCityFromSiteCode(siteCode: string): string {
  const upper = siteCode.toUpperCase().trim();
  if (EXACT_SITE_CITY_MAP[upper]) {
    return EXACT_SITE_CITY_MAP[upper];
  }
  const parts = upper.split('-');
  if (parts.length >= 2) {
    const code = parts[1];
    if (CITY_FALLBACK_MAP[code]) {
      return CITY_FALLBACK_MAP[code];
    }
  }
  return 'Unknown City';
}

export function isKnownSfnSiteCode(siteCode: string): boolean {
  const parts = siteCode.toUpperCase().trim().split('-');
  return parts.length >= 2 && SFN_CITY_CODES.has(parts[1]);
}

function detectSfnFlag(texts: string[], siteCode?: string): boolean {
  if (siteCode && isKnownSfnSiteCode(siteCode)) {
    return true;
  }
  const joined = texts.join(' ');
  if (/\b(?:non[\s-]*sfn|mfn)\b/i.test(joined)) {
    return false;
  }
  return /\bSFN\b/i.test(joined);
}

function extractPeriodMonthFromHeader(texts: string[]): {
  periodMonth: string | null;
  periodStart: string | null;
  periodEnd: string | null;
} {
  const joined = texts.join(' | ');

  // Cari YYYY-MM-DD
  const isoDates = [...joined.matchAll(/\b(\d{4}-\d{2}-\d{2})\b/g)].map((m) => m[1]);
  if (isoDates.length > 0) {
    return {
      periodMonth: isoDates[0].slice(0, 7),
      periodStart: isoDates[0],
      periodEnd: isoDates[1] ?? isoDates[0],
    };
  }

  // Cari DD/MM/YYYY
  const dmyDates = [...joined.matchAll(/\b(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})\b/g)];
  if (dmyDates.length > 0) {
    const toIso = (m: RegExpMatchArray) => `${m[3]}-${PAD2(Number(m[2]))}-${PAD2(Number(m[1]))}`;
    const start = toIso(dmyDates[0]);
    const end = dmyDates[1] ? toIso(dmyDates[1]) : start;
    return {
      periodMonth: start.slice(0, 7),
      periodStart: start,
      periodEnd: end,
    };
  }

  // Cari YYYY-MM
  const ymMatch = joined.match(/\b(\d{4}-\d{2})\b/);
  if (ymMatch) {
    return { periodMonth: ymMatch[1], periodStart: null, periodEnd: null };
  }

  // Cari nama bulan + tahun (misal "November 2026" atau "Nov 2026")
  const monthNameRegex = new RegExp(
    `\\b(${Object.keys(MONTH_NAME_MAP).join('|')})\\s+(\\d{4})\\b`,
    'i'
  );
  const monthNameMatch = joined.match(monthNameRegex);
  if (monthNameMatch) {
    const mm = MONTH_NAME_MAP[monthNameMatch[1].toLowerCase()];
    return { periodMonth: `${monthNameMatch[2]}-${mm}`, periodStart: null, periodEnd: null };
  }

  return { periodMonth: null, periodStart: null, periodEnd: null };
}

/**
 * Membersihkan kandidat nama kota dari teks metadata/ekspor TOMS
 * seperti "s/d", "diekspor ...", tanggal, kode TX/EQ, dan flag SFN.
 */
export function sanitizeCityCandidate(raw: string): string | null {
  if (!raw) return null;

  // Potong segala teks mulai dari indikator periode/ekspor/tanggal
  let cleaned = raw
    .replace(/\r?\n/g, ' ')
    .replace(/\b(?:s\/d|s\.d\.?|diekspor|exported|periode|period|tanggal|date)\b.*$/i, '')
    .replace(/\b\d{4}-\d{2}(?:-\d{2})?\b.*$/g, '')
    .replace(/\b\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4}\b.*$/g, '')
    .replace(/\bTX-[A-Z0-9-]+\b/gi, '')
    .replace(/\bEQ-[A-Z0-9_-]+\b/gi, '')
    .replace(/\(?\b(?:non[\s-]*)?sfn\b\)?/gi, '')
    .replace(/\b(?:mfn|logsheet|walkaround|toms|rented\s*mux|wib|wita|wit|harian|bulanan)\b/gi, '')
    .replace(/^[\s·•\-–—|:/(),.]+/, '')
    .replace(/[\s·•\-–—|:/(),.]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned || cleaned.length < 2 || cleaned.length > 45) return null;

  // Tolak jika masih mengandung angka, pola s/d, atau kata kunci non-kota
  if (/\d/.test(cleaned)) return null;
  if (/^(?:s\/d|sd|diekspor|export|site|kota|city|lokasi|wilayah|status|waktu|bulan|tahun|all|none|n\/a|-)$/i.test(cleaned)) {
    return null;
  }
  if (!/^[A-Za-z][A-Za-z\s.'-]*$/.test(cleaned)) {
    return null;
  }

  return cleaned;
}

function extractCityFromHeaderRows(headerTexts: string[], siteCode: string): string {
  // 1. Cek label eksplisit: "Kota: Bandar Lampung" atau "Lokasi: Palangkaraya"
  for (const text of headerTexts) {
    const explicitCity = text.match(/\b(?:kota|city|lokasi|wilayah)\s*[:=-]\s*([^|·•;\n]+)/i);
    if (explicitCity) {
      const candidate = sanitizeCityCandidate(explicitCity[1]);
      if (candidate) return candidate;
    }
  }

  // 2. Cek segmen tepat setelah siteCode, berhenti pada separator (·, •, |, ;, —, –)
  for (const text of headerTexts) {
    const siteRegex = new RegExp(`${siteCode}\\s*[\\-–—·•|:/]+\\s*([^|·•;—–\\n]+)`, 'i');
    const inlineMatch = text.match(siteRegex);
    if (inlineMatch) {
      const candidate = sanitizeCityCandidate(inlineMatch[1]);
      if (candidate) return candidate;
    }
  }

  // 3. Cek segmen lain di baris yang memuat siteCode (misal "Bandar Lampung · TX-BDL-001 · SFN")
  for (const text of headerTexts) {
    if (!new RegExp(`\\b${siteCode}\\b`, 'i').test(text)) continue;
    const segments = text.split(/[|·•;—–]+/);
    for (const seg of segments) {
      if (/\b(?:s\/d|diekspor|exported|periode|logsheet|walkaround)\b/i.test(seg)) continue;
      if (new RegExp(`\\b${siteCode}\\b`, 'i').test(seg)) continue;
      const candidate = sanitizeCityCandidate(seg);
      if (candidate) return candidate;
    }
  }

  return inferCityFromSiteCode(siteCode);
}

/**
 * Mengisi sel hasil merge dari ws['!merges'] ke grid 2D agar header grup EQ-...
 * tetap terpetakan ke seluruh kolom parameter di bawahnya.
 */
function buildExpandedGrid(sheet: XLSX.WorkSheet): unknown[][] {
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    raw: true,
    defval: '',
  });

  const merges = sheet['!merges'] ?? [];
  for (const merge of merges) {
    const startVal = rows[merge.s.r]?.[merge.s.c];
    if (startVal === undefined || startVal === null || startVal === '') continue;

    for (let r = merge.s.r; r <= merge.e.r; r++) {
      if (!rows[r]) rows[r] = [];
      for (let c = merge.s.c; c <= merge.e.c; c++) {
        if (rows[r][c] === undefined || rows[r][c] === null || rows[r][c] === '') {
          rows[r][c] = startVal;
        }
      }
    }
  }

  return rows;
}

/**
 * Mendeteksi baris header grup peralatan (EQ-...) dan baris header parameter/Waktu (WIB).
 */
function findTableHeaderRows(grid: unknown[][]): {
  equipmentRowIndices: number[];
  paramRowIdx: number;
  dataStartRowIdx: number;
} {
  const equipmentRowIndices: number[] = [];
  let waktuRowIdx = -1;

  const maxScan = Math.min(grid.length, 40);
  for (let r = 0; r < maxScan; r++) {
    const row = grid[r] ?? [];
    const cells = row.map((c) => String(c ?? '').trim());

    if (cells.some((c) => /\bEQ-[A-Z0-9_-]+/i.test(c))) {
      equipmentRowIndices.push(r);
    }

    // Prioritaskan baris yang punya sel "Waktu (WIB)" (dan/atau "Oleh") sebagai baris header tabel
    const hasExactWaktu = cells.some((c) => /^waktu(?:\s*\(?\s*wib\s*\)?)?$/i.test(c));
    const hasOleh = cells.some((c) => /^(?:oleh|operator|petugas|pic|user)$/i.test(c));
    if (waktuRowIdx === -1 && (hasExactWaktu || (hasOleh && cells.some((c) => /waktu/i.test(c))))) {
      waktuRowIdx = r;
    }
  }

  // Fallback jika "Waktu (WIB)" menempel dengan EQ-... di baris yang sama
  if (waktuRowIdx === -1) {
    for (let r = 0; r < maxScan; r++) {
      const row = grid[r] ?? [];
      const cells = row.map((c) => String(c ?? '').trim());
      if (cells.some((c) => /waktu\s*\(?\s*wib\s*\)?/i.test(c))) {
        const nextRow = grid[r + 1] ?? [];
        const nextHasData = nextRow.some((c) => normalizeWibTimestamp(c) !== null);
        const nextHasExactWaktu = nextRow.some((c) =>
          /^waktu(?:\s*\(?\s*wib\s*\)?)?$/i.test(String(c ?? '').trim())
        );
        if (nextHasExactWaktu) {
          waktuRowIdx = r + 1;
        } else if (!nextHasData && nextRow.filter((c) => String(c ?? '').trim() !== '').length > 1) {
          waktuRowIdx = r + 1;
        } else {
          waktuRowIdx = r;
        }
        break;
      }
    }
  }

  if (waktuRowIdx !== -1) {
    return {
      equipmentRowIndices,
      paramRowIdx: waktuRowIdx,
      dataStartRowIdx: waktuRowIdx + 1,
    };
  }

  // Kasus tanpa "Waktu (WIB)" namun ada baris EQ-...
  if (equipmentRowIndices.length > 0) {
    const lastEqRow = equipmentRowIndices[equipmentRowIndices.length - 1];
    const nextRow = grid[lastEqRow + 1] ?? [];
    const nextRowNonEmpty = nextRow.filter((c) => String(c ?? '').trim() !== '').length;
    const nextRowHasTimestampData = nextRow.some((c) => normalizeWibTimestamp(c) !== null);

    if (nextRowNonEmpty > 0 && !nextRowHasTimestampData) {
      return {
        equipmentRowIndices,
        paramRowIdx: lastEqRow + 1,
        dataStartRowIdx: lastEqRow + 2,
      };
    }

    return {
      equipmentRowIndices,
      paramRowIdx: lastEqRow,
      dataStartRowIdx: lastEqRow + 1,
    };
  }

  return {
    equipmentRowIndices: [],
    paramRowIdx: -1,
    dataStartRowIdx: grid.length,
  };
}

/**
 * Mengekstrak daftar terurut blok perangkat EQ-... · <Model> dari baris-baris header
 * sebelum/pada baris "Waktu (WIB)", termasuk memecah sel yang berisi banyak EQ.
 */
function extractOrderedEquipmentBlocks(
  grid: unknown[][],
  maxRowInclusive: number,
  warnings: string[]
): EquipmentBlock[] {
  const seen = new Map<string, EquipmentBlock>();
  const limit = Math.min(grid.length - 1, maxRowInclusive);

  for (let r = 0; r <= limit; r++) {
    const row = grid[r] ?? [];
    for (let c = 0; c < row.length; c++) {
      const rawCell = String(row[c] ?? '').trim();
      if (!rawCell || !/\bEQ-[A-Z0-9_-]+/i.test(rawCell)) continue;

      // Pecah jika satu sel berisi beberapa EQ dipisah newline, '|', atau ';'
      const pieces = rawCell
        .split(/\r?\n|\||;/)
        .map((p) => p.trim())
        .filter((p) => /\bEQ-[A-Z0-9_-]+/i.test(p));

      for (const piece of pieces) {
        const parsedEq = parseEquipmentHeaderLabel(piece);
        if (!parsedEq) continue;
        if (seen.has(parsedEq.eqCode)) continue;

        if (parsedEq.hadGluedTimestampLabel) {
          warnings.push(
            `Label "${piece}" menempel dengan "Waktu (WIB)" — dibersihkan menjadi "${parsedEq.cleanedLabel}".`
          );
        }

        const equipmentType = classifyTomsEquipmentType(parsedEq.eqCode, parsedEq.deviceModel);
        seen.set(parsedEq.eqCode, {
          eqCode: parsedEq.eqCode,
          deviceModel: parsedEq.deviceModel,
          equipmentType,
          rawLabel: piece,
          cleanedLabel: parsedEq.cleanedLabel,
          hadGluedTimestampLabel: parsedEq.hadGluedTimestampLabel,
          parameters: [],
        });
      }
    }
  }

  return Array.from(seen.values());
}

/**
 * Menentukan lebar kolom (13 untuk ENCODER, 6 untuk IRD) jika tipe perangkat UNKNOWN
 * dengan melihat nama parameter pada posisi kursor saat ini.
 */
function inferBlockWidthFromParameters(
  metricCols: { colIndex: number; parameterName: string }[],
  cursor: number
): { width: number; inferredType: TomsEquipmentType } {
  const sample6 = metricCols
    .slice(cursor, cursor + IRD_COLUMN_COUNT)
    .map((m) => m.parameterName)
    .join(' | ');
  if (/\b(?:c\/n|cn|signal\s*quality|signal\s*strength|program\s*out)\b/i.test(sample6)) {
    return { width: IRD_COLUMN_COUNT, inferredType: 'IRD' };
  }
  return { width: ENCODER_COLUMN_COUNT, inferredType: 'ENCODER' };
}

/**
 * Parser utama file Excel logsheet TOMS (.xlsx / .xls).
 */
export function parseTomsLogsheetBuffer(
  buffer: ArrayBuffer | Uint8Array,
  fileName: string
): ParsedTomsLogsheet {
  const warnings: string[] = [];
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: false });

  if (!workbook.SheetNames.length) {
    throw new Error(`Workbook "${fileName}" tidak memiliki worksheet.`);
  }

  const sheetName = workbook.SheetNames[0];
  const sheet = workbook.Sheets[sheetName];
  const grid = buildExpandedGrid(sheet);

  const { equipmentRowIndices, paramRowIdx, dataStartRowIdx } = findTableHeaderRows(grid);
  const firstEqRowIdx = equipmentRowIndices.length > 0 ? equipmentRowIndices[0] : -1;
  const eqRowDirectlyAboveParam =
    paramRowIdx > 0 && equipmentRowIndices.includes(paramRowIdx - 1) ? paramRowIdx - 1 : -1;

  // Kumpulkan semua teks metadata header (baris sebelum tabel dimulai)
  const metadataEndRow =
    paramRowIdx !== -1
      ? paramRowIdx
      : firstEqRowIdx !== -1
        ? firstEqRowIdx
        : Math.min(grid.length, 10);

  const headerTexts: string[] = [];
  for (let r = 0; r < metadataEndRow; r++) {
    const row = grid[r] ?? [];
    const line = row
      .map((c) => String(c ?? '').trim())
      .filter(Boolean)
      .join(' | ');
    if (line) headerTexts.push(line);
  }

  const fileMeta = extractMetadataFromFileName(fileName);

  // 1. Ekstrak siteCode (prioritas header -> nama file)
  const headerSiteMatch = headerTexts.join(' ').match(/\b(TX-[A-Z0-9]+-[A-Z0-9]+)\b/i);
  const siteCode = (headerSiteMatch?.[1] ?? fileMeta.siteCode ?? 'TX-UNK-000').toUpperCase();
  if (siteCode === 'TX-UNK-000') {
    warnings.push('Site code TX-... tidak ditemukan di header maupun nama file; menggunakan TX-UNK-000.');
  }

  // 2. Ekstrak cityName & flag SFN
  const upperSite = siteCode.toUpperCase();
  const cityName = EXACT_SITE_CITY_MAP[upperSite] ?? extractCityFromHeaderRows(headerTexts, siteCode);
  const isSfn = detectSfnFlag([...headerTexts, fileName], siteCode);
  const rawHeaderTitle = `${siteCode} · ${cityName}${isSfn ? ' (SFN)' : ''}`;

  // 3. Ekstrak periode bulan (prioritas nama file -> header -> fallback nanti dari baris data)
  const headerPeriod = extractPeriodMonthFromHeader(headerTexts);
  let periodMonth = fileMeta.periodMonth ?? headerPeriod.periodMonth ?? '';
  const periodStart = fileMeta.periodStart ?? headerPeriod.periodStart;
  const periodEnd = fileMeta.periodEnd ?? headerPeriod.periodEnd;

  // 4. Petakan kolom perangkat (EQ-... · <Model>) dan kolom parameter
  const equipmentMap = new Map<string, EquipmentBlock>();
  const columnMappings: ColumnMapping[] = [];

  if (paramRowIdx !== -1) {
    const paramRow = grid[paramRowIdx] ?? [];
    const orderedHeaderBlocks = extractOrderedEquipmentBlocks(grid, paramRowIdx, warnings);

    // Identifikasi kolom non-metrik pada paramRow: Waktu (WIB), Oleh/Operator, Shift, Catatan
    let tsColIdx = -1;
    let opColIdx = -1;
    const metricCols: { colIndex: number; parameterName: string }[] = [];

    for (let c = 0; c < paramRow.length; c++) {
      const rawParamCell = String(paramRow[c] ?? '').trim();
      if (!rawParamCell) {
        columnMappings.push({ colIndex: c, kind: 'ignore' });
        continue;
      }

      const isTimestampParam =
        /^waktu(?:\s*\(?\s*wib\s*\)?)?$/i.test(rawParamCell) ||
        /^timestamp$/i.test(rawParamCell) ||
        /^tanggal/i.test(rawParamCell);

      if (isTimestampParam && tsColIdx === -1) {
        tsColIdx = c;
        columnMappings.push({ colIndex: c, kind: 'timestamp' });
        continue;
      }

      if (/^(?:oleh|operator|petugas|pic|user)$/i.test(rawParamCell)) {
        if (opColIdx === -1) opColIdx = c;
        columnMappings.push({ colIndex: c, kind: 'operator' });
        continue;
      }
      if (/^durasi(?:\s*\([^)]*\))?$/i.test(rawParamCell)) {
        columnMappings.push({ colIndex: c, kind: 'ignore' });
        continue;
      }
      if (/^shift$/i.test(rawParamCell)) {
        columnMappings.push({ colIndex: c, kind: 'shift' });
        continue;
      }
      if (/^(?:catatan|keterangan|notes?|remarks?)$/i.test(rawParamCell)) {
        columnMappings.push({ colIndex: c, kind: 'notes' });
        continue;
      }

      // Kolom metrik (berada di sebelah kanan "Oleh" / "Waktu (WIB)")
      const boundary = Math.max(tsColIdx, opColIdx);
      if (boundary === -1 || c > boundary) {
        metricCols.push({ colIndex: c, parameterName: rawParamCell });
      }
      columnMappings.push({ colIndex: c, kind: 'ignore' });
    }

    if (tsColIdx === -1 && columnMappings.length > 0) {
      tsColIdx = 0;
      columnMappings[0] = { colIndex: 0, kind: 'timestamp' };
    }

    // Hitung total lebar ekspektasi (13 per ENCODER, 6 per IRD) untuk daftar EQ header
    const expectedTotalWidth = orderedHeaderBlocks.reduce((sum, blk) => {
      if (blk.equipmentType === 'ENCODER') return sum + ENCODER_COLUMN_COUNT;
      if (blk.equipmentType === 'IRD') return sum + IRD_COLUMN_COUNT;
      return sum;
    }, 0);
    const allBlocksTyped =
      orderedHeaderBlocks.length > 0 &&
      orderedHeaderBlocks.every((b) => b.equipmentType !== 'UNKNOWN');

    // Cek apakah baris tepat di atas paramRow memiliki label EQ-... yang sejajar di atas metricCols
    const directEqRow = eqRowDirectlyAboveParam !== -1 ? (grid[eqRowDirectlyAboveParam] ?? []) : [];
    const directEqAlignedCount = metricCols.filter((mc) => {
      const cell = String(directEqRow[mc.colIndex] ?? '').trim();
      return Boolean(cell && /\bEQ-[A-Z0-9_-]+/i.test(cell));
    }).length;

    // Gunakan pemetaan blok sekuensial (13 kolom ENCODER / 6 kolom IRD) jika:
    //  1) Total lebar ekspektasi (13/6) cocok tepat dengan jumlah metricCols, ATAU
    //  2) EQ-... berada di header sebelum "Waktu (WIB)" (tidak sejajar kolom di eqRowDirectlyAboveParam)
    const useTypedBlockMapping =
      orderedHeaderBlocks.length > 0 &&
      metricCols.length > 0 &&
      ((allBlocksTyped && expectedTotalWidth === metricCols.length) ||
        directEqAlignedCount < metricCols.length);

    if (useTypedBlockMapping) {
      let cursor = 0;

      for (const blk of orderedHeaderBlocks) {
        if (cursor >= metricCols.length) {
          equipmentMap.set(blk.eqCode, blk);
          continue;
        }

        // Deteksi lebar blok berdasarkan signature header kolom aktual di posisi kursor
        // terlebih dahulu (C/N -> 6 kolom IRD, Input-1 Status -> 13 kolom ENCODER)
        // agar tidak pernah bergeser meski model perangkat dipakai sebagai IRD/Encoder.
        const currentHeader = metricCols[cursor]?.parameterName ?? '';
        const next6Joined = metricCols
          .slice(cursor, cursor + IRD_COLUMN_COUNT)
          .map((m) => m.parameterName)
          .join(' | ');
        const next13Joined = metricCols
          .slice(cursor, cursor + ENCODER_COLUMN_COUNT)
          .map((m) => m.parameterName)
          .join(' | ');

        let width: number;
        if (
          /^c\s*\/\s*n\b/i.test(currentHeader) ||
          (/c\s*\/\s*n/i.test(next6Joined) && /signal\s*quality/i.test(next6Joined))
        ) {
          width = IRD_COLUMN_COUNT;
          blk.equipmentType = 'IRD';
        } else if (
          /^input[-_\s]*1\b/i.test(currentHeader) ||
          (/input[-_\s]*1/i.test(next13Joined) && /encoder\s*status/i.test(next13Joined))
        ) {
          width = ENCODER_COLUMN_COUNT;
          blk.equipmentType = 'ENCODER';
        } else if (blk.equipmentType === 'ENCODER') {
          width = ENCODER_COLUMN_COUNT;
        } else if (blk.equipmentType === 'IRD') {
          width = IRD_COLUMN_COUNT;
        } else {
          const inferred = inferBlockWidthFromParameters(metricCols, cursor);
          width = inferred.width;
          blk.equipmentType = inferred.inferredType;
        }

        const slice = metricCols.slice(cursor, cursor + width);
        const paramNameCount = new Map<string, number>();

        for (const mc of slice) {
          const prevCount = paramNameCount.get(mc.parameterName) ?? 0;
          paramNameCount.set(mc.parameterName, prevCount + 1);
          const uniqueParamName =
            prevCount === 0 ? mc.parameterName : `${mc.parameterName} (${prevCount + 1})`;

          if (!blk.parameters.includes(uniqueParamName)) {
            blk.parameters.push(uniqueParamName);
          }

          columnMappings[mc.colIndex] = {
            colIndex: mc.colIndex,
            kind: 'meter',
            eqCode: blk.eqCode,
            deviceModel: blk.deviceModel,
            parameterName: uniqueParamName,
            unit: extractUnit(mc.parameterName),
          };
        }

        equipmentMap.set(blk.eqCode, blk);
        cursor += width;
      }

      if (cursor < metricCols.length) {
        warnings.push(
          `Terdapat ${metricCols.length - cursor} kolom metrik tersisa setelah memetakan ${orderedHeaderBlocks.length} blok perangkat (Encoder=13 kolom, IRD=6 kolom).`
        );
      }
    } else if (eqRowDirectlyAboveParam !== -1) {
      // Fallback: pemetaan langsung berbasis sel merged tepat di atas baris parameter
      let activeEquipment: EquipmentBlock | null = null;
      const paramNameCountByEq = new Map<string, Map<string, number>>();

      for (const mc of metricCols) {
        const rawEqCell = String(directEqRow[mc.colIndex] ?? '').trim();
        const parsedEq = rawEqCell ? parseEquipmentHeaderLabel(rawEqCell) : null;

        if (parsedEq) {
          let blk = equipmentMap.get(parsedEq.eqCode);
          if (!blk) {
            blk = {
              eqCode: parsedEq.eqCode,
              deviceModel: parsedEq.deviceModel,
              equipmentType: classifyTomsEquipmentType(parsedEq.eqCode, parsedEq.deviceModel),
              rawLabel: rawEqCell,
              cleanedLabel: parsedEq.cleanedLabel,
              hadGluedTimestampLabel: parsedEq.hadGluedTimestampLabel,
              parameters: [],
            };
            equipmentMap.set(parsedEq.eqCode, blk);
          }
          activeEquipment = blk;
        }

        if (activeEquipment) {
          let counts = paramNameCountByEq.get(activeEquipment.eqCode);
          if (!counts) {
            counts = new Map();
            paramNameCountByEq.set(activeEquipment.eqCode, counts);
          }
          const prevCount = counts.get(mc.parameterName) ?? 0;
          counts.set(mc.parameterName, prevCount + 1);
          const uniqueParamName =
            prevCount === 0 ? mc.parameterName : `${mc.parameterName} (${prevCount + 1})`;

          if (!activeEquipment.parameters.includes(uniqueParamName)) {
            activeEquipment.parameters.push(uniqueParamName);
          }

          columnMappings[mc.colIndex] = {
            colIndex: mc.colIndex,
            kind: 'meter',
            eqCode: activeEquipment.eqCode,
            deviceModel: activeEquipment.deviceModel,
            parameterName: uniqueParamName,
            unit: extractUnit(mc.parameterName),
          };
        }
      }
    } else {
      // Simpan metadata perangkat meski tidak ada baris metrik (misal file 0 baris)
      for (const blk of orderedHeaderBlocks) {
        equipmentMap.set(blk.eqCode, blk);
      }
    }
  }

  // 5. Parse baris data walkaround & meter readings
  const walkaroundMap = new Map<string, ParsedWalkaroundLog>();
  const readingMap = new Map<string, ParsedMeterReading>();

  const tsCol = columnMappings.find((m) => m.kind === 'timestamp')?.colIndex ?? 0;
  const opCol = columnMappings.find((m) => m.kind === 'operator')?.colIndex;
  const shiftCol = columnMappings.find((m) => m.kind === 'shift')?.colIndex;
  const notesCol = columnMappings.find((m) => m.kind === 'notes')?.colIndex;
  const meterCols = columnMappings.filter((m) => m.kind === 'meter');

  for (let r = dataStartRowIdx; r < grid.length; r++) {
    const row = grid[r] ?? [];
    const isRowCompletelyEmpty = row.every((cell) => String(cell ?? '').trim() === '');
    if (isRowCompletelyEmpty) continue;

    const rawTsCell = row[tsCol];
    const normalizedIso = normalizeWibTimestamp(rawTsCell);
    if (!normalizedIso) {
      // Skip baris footer/summary seperti "Rata-rata", "Total", atau teks non-timestamp
      continue;
    }

    if (!periodMonth) {
      periodMonth = normalizedIso.slice(0, 7);
    }

    const rowPeriodMonth = periodMonth || normalizedIso.slice(0, 7);
    const rawTsText = String(rawTsCell ?? '').trim();

    const walkaroundLog: ParsedWalkaroundLog = {
      siteCode,
      periodMonth: rowPeriodMonth,
      loggedAt: normalizedIso,
      rawTimestamp: rawTsText,
      operatorName: opCol !== undefined ? String(row[opCol] ?? '').trim() || null : null,
      shift: shiftCol !== undefined ? String(row[shiftCol] ?? '').trim() || null : null,
      notes: notesCol !== undefined ? String(row[notesCol] ?? '').trim() || null : null,
      rowNumber: r + 1,
    };

    // Deduplikasi dalam 1 file berdasarkan (siteCode, loggedAt) agar batch .upsert() tidak kena conflict
    walkaroundMap.set(`${siteCode}::${normalizedIso}`, walkaroundLog);

    for (const col of meterCols) {
      const cellVal = row[col.colIndex];
      const { numericValue, textValue, rawValue } = normalizeNumericValue(cellVal);

      // Abaikan sel yang benar-benar kosong
      if (numericValue === null && textValue === null) continue;

      const eqCode = col.eqCode!;
      const parameterName = col.parameterName!;
      const readingKey = `${siteCode}::${normalizedIso}::${eqCode}::${parameterName}`;
      const sanity = evaluateMetricSanity(parameterName, numericValue, col.unit);

      readingMap.set(readingKey, {
        siteCode,
        periodMonth: rowPeriodMonth,
        loggedAt: normalizedIso,
        eqCode,
        deviceModel: col.deviceModel ?? '',
        parameterName,
        unit: col.unit ?? null,
        numericValue,
        cleanValue: sanity.cleanValue,
        isOutlier: sanity.isOutlier,
        outlierReason: sanity.outlierReason,
        textValue,
        rawValue,
      });
    }
  }

  // Fallback terakhir untuk periodMonth jika file 0 baris dan tidak ada tanggal di nama file/header
  if (!periodMonth) {
    const now = new Date();
    periodMonth = `${now.getFullYear()}-${PAD2(now.getMonth() + 1)}`;
    warnings.push(
      `Periode bulan tidak ditemukan pada nama file/header; menggunakan bulan berjalan (${periodMonth}).`
    );
  }

  const walkaroundLogs = Array.from(walkaroundMap.values());
  const meterReadings = Array.from(readingMap.values());
  const equipmentBlocks = Array.from(equipmentMap.values());
  const outlierCount = meterReadings.filter((r) => r.isOutlier).length;

  const status: 'completed' | 'empty' = walkaroundLogs.length === 0 ? 'empty' : 'completed';
  if (status === 'empty') {
    warnings.push(
      `File ${siteCode} memiliki 0 baris data walkaround; tetap dicatat di upload_batches dengan status "empty".`
    );
  }
  if (outlierCount > 0) {
    warnings.push(
      `Terdeteksi ${outlierCount} entri outlier (nilai di luar rentang wajar, misal C/N di luar 0-45 dB); disimpan di raw_value dengan is_outlier=true.`
    );
  }

  return {
    fileName,
    sheetName,
    siteCode,
    cityName,
    isSfn,
    rawHeaderTitle,
    periodMonth,
    periodStart,
    periodEnd,
    status,
    equipmentBlocks,
    walkaroundLogs,
    meterReadings,
    totalRows: walkaroundLogs.length,
    totalReadings: meterReadings.length,
    outlierCount,
    warnings,
  };
}
