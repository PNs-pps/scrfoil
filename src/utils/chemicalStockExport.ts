import { PuSandwichCutRecord, StockCutRecord } from '../types';
import { isCycleCountRecord } from './cutDeduction';
import { round2 } from './formatters';
import { isCountableCut } from './rollAggregates';

export interface ChemicalStockExportOptions {
  startDate?: string;
  endDate?: string;
  /** รวมรายการที่มี SO เดียวกันในวันเดียวกันเป็น 1 แถว (ค่าเริ่มต้น: true) */
  groupBySO?: boolean;
  /** รวมงานสายติดฟอยล์ (ค่าเริ่มต้น: true) */
  includeFoil?: boolean;
  /** รวมงานสาย PU Sandwich (ค่าเริ่มต้น: true) */
  includePuSandwich?: boolean;
  /** รวมเมตรเสีย NG เข้าไปในยอดเมตรสำหรับตัดน้ำยา (ค่าเริ่มต้น: false) */
  includeNgMeters?: boolean;
  /** รวมรายการที่ไม่มี SO ด้วยหรือไม่ (ค่าเริ่มต้น: false) */
  includeNonSo?: boolean;
}

export interface ChemicalStockExportRow {
  date: string;
  soNumber: string;
  meters: number;
  producedMeters: number;
  ngMeters: number;
  lineSummary: string;
  entryCount: number;
  isNonSo: boolean;
}

export interface ChemicalStockExportSummary {
  rows: ChemicalStockExportRow[];
  totalMeters: number;
  totalProducedMeters: number;
  totalNgMeters: number;
  uniqueSoCount: number;
  totalEntries: number;
  skippedNonSoCount: number;
}

/**
 * แปลงวันที่หลากหลายรูปแบบ (YYYY-MM-DD, DD/MM/YYYY, พ.ศ. 25xx-MM-DD, ISO) เป็น YYYY-MM-DD (ค.ศ.)
 */
export function normalizeExportDate(raw?: string | null): string {
  const s = String(raw || '').trim();
  if (!s) return '';

  const isoMatch = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    let year = parseInt(isoMatch[1], 10);
    if (year >= 2400) year -= 543;
    return `${year}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
  }

  const dmyMatch = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
  if (dmyMatch) {
    let year = parseInt(dmyMatch[3], 10);
    if (year >= 2400) year -= 543;
    return `${year}-${dmyMatch[2].padStart(2, '0')}-${dmyMatch[1].padStart(2, '0')}`;
  }

  return s.slice(0, 10);
}

function isDateWithinRange(dateStr: string, startDate?: string, endDate?: string): boolean {
  if (!startDate && !endDate) return true;
  if (!dateStr) return false;
  if (startDate && dateStr < startDate) return false;
  if (endDate && dateStr > endDate) return false;
  return true;
}

function isValidProductionFoilRecord(rec: StockCutRecord): boolean {
  if (!isCountableCut(rec)) return false;
  if (isCycleCountRecord(rec)) return false;

  const so = String(rec.soNumber || '').trim();
  const notes = String(rec.notes || '').toLowerCase();
  const reason = String(rec.nonSoReason || '').toLowerCase();

  if (so.includes('นับสต๊อก') || so.toLowerCase().includes('cycle count')) return false;
  if (notes.includes('นับสต๊อก') || reason.includes('นับสต๊อก')) return false;
  if (notes.includes('cycle count') || reason.includes('cycle count')) return false;

  const td = Number(rec.totalDeducted);
  if (
    Number.isFinite(td) &&
    td < 0 &&
    Math.abs(Number(rec.usedMeters || 0)) < 0.001 &&
    Math.abs(Number(rec.ngMeters || 0)) < 0.001
  ) {
    return false;
  }
  return true;
}

function resolveSoLabel(
  rawSo: string | undefined,
  cutType?: string,
  nonSoReason?: string
): { soLabel: string; soKey: string; isNonSo: boolean } {
  const clean = String(rawSo || '').trim();
  const isNonSo =
    cutType === 'non_so' ||
    !clean ||
    clean === 'ไม่มี SO' ||
    clean === '-';

  if (isNonSo) {
    const label = nonSoReason
      ? `ไม่มี SO (${nonSoReason.trim()})`
      : clean && clean !== '-' && clean !== 'ไม่มี SO'
      ? clean
      : 'ไม่มี SO';
    return {
      soLabel: label,
      soKey: `non_so:${label.toLowerCase()}`,
      isNonSo: true,
    };
  }

  return {
    soLabel: clean,
    soKey: clean.toLowerCase(),
    isNonSo: false,
  };
}

/**
 * สร้างรายการข้อมูลการผลิตสำหรับนำไปตัดสต็อกน้ำยา (เฉพาะวันที่ผลิต, SO และเมตร — ไม่รวมลายท้อง/ม้วน/ล็อต)
 */
export function buildChemicalStockExportData(
  records: StockCutRecord[],
  puRecords: PuSandwichCutRecord[] = [],
  options: ChemicalStockExportOptions = {}
): ChemicalStockExportSummary {
  const {
    startDate = '',
    endDate = '',
    groupBySO = true,
    includeFoil = true,
    includePuSandwich = true,
    includeNgMeters = false,
    includeNonSo = false,
  } = options;

  let skippedNonSoCount = 0;

  interface RawEntry {
    date: string;
    soLabel: string;
    soKey: string;
    producedMeters: number;
    ngMeters: number;
    meters: number;
    line: 'ฟอยล์' | 'PU แซนวิช';
    isNonSo: boolean;
    sortTime: string;
  }

  const rawEntries: RawEntry[] = [];

  if (includeFoil) {
    for (const rec of records) {
      if (!isValidProductionFoilRecord(rec)) continue;
      const dateStr = normalizeExportDate(rec.usageDate || rec.recordedDate || rec.createdAt);
      if (!isDateWithinRange(dateStr, startDate, endDate)) continue;

      const { soLabel, soKey, isNonSo } = resolveSoLabel(
        rec.soNumber,
        rec.cutType,
        rec.nonSoReason
      );
      if (isNonSo && !includeNonSo) {
        skippedNonSoCount++;
        continue;
      }

      const producedMeters = round2(Math.abs(Number(rec.usedMeters || 0)));
      const ngMeters = round2(Math.abs(Number(rec.ngMeters || 0)));
      const meters = round2(producedMeters + (includeNgMeters ? ngMeters : 0));
      if (meters <= 0) continue;

      rawEntries.push({
        date: dateStr,
        soLabel,
        soKey,
        producedMeters,
        ngMeters,
        meters,
        line: 'ฟอยล์',
        isNonSo,
        sortTime: rec.createdAt || '',
      });
    }
  }

  if (includePuSandwich) {
    for (const pu of puRecords) {
      const dateStr = normalizeExportDate(pu.productionDate || pu.createdAt);
      if (!isDateWithinRange(dateStr, startDate, endDate)) continue;

      const { soLabel, soKey, isNonSo } = resolveSoLabel(pu.soNumber);
      if (isNonSo && !includeNonSo) {
        skippedNonSoCount++;
        continue;
      }

      const producedMeters = round2(Math.abs(Number(pu.soLengthMeters ?? pu.lengthMeters ?? 0)));
      const ngMeters = round2(Math.abs(Number(pu.ngMeters || 0)));
      const meters = round2(producedMeters + (includeNgMeters ? ngMeters : 0));
      if (meters <= 0) continue;

      rawEntries.push({
        date: dateStr,
        soLabel,
        soKey,
        producedMeters,
        ngMeters,
        meters,
        line: 'PU แซนวิช',
        isNonSo,
        sortTime: pu.createdAt || '',
      });
    }
  }

  let rows: ChemicalStockExportRow[];

  if (groupBySO) {
    const grouped = new Map<
      string,
      {
        date: string;
        soNumber: string;
        meters: number;
        producedMeters: number;
        ngMeters: number;
        lines: Set<string>;
        entryCount: number;
        isNonSo: boolean;
      }
    >();

    for (const entry of rawEntries) {
      const key = `${entry.date}|${entry.soKey}`;
      const prev = grouped.get(key);
      if (prev) {
        prev.meters = round2(prev.meters + entry.meters);
        prev.producedMeters = round2(prev.producedMeters + entry.producedMeters);
        prev.ngMeters = round2(prev.ngMeters + entry.ngMeters);
        prev.lines.add(entry.line);
        prev.entryCount += 1;
      } else {
        grouped.set(key, {
          date: entry.date,
          soNumber: entry.soLabel,
          meters: entry.meters,
          producedMeters: entry.producedMeters,
          ngMeters: entry.ngMeters,
          lines: new Set([entry.line]),
          entryCount: 1,
          isNonSo: entry.isNonSo,
        });
      }
    }

    rows = Array.from(grouped.values()).map((g) => ({
      date: g.date,
      soNumber: g.soNumber,
      meters: g.meters,
      producedMeters: g.producedMeters,
      ngMeters: g.ngMeters,
      lineSummary:
        g.lines.size > 1 ? 'ฟอยล์ + แซนวิช' : Array.from(g.lines)[0] || '-',
      entryCount: g.entryCount,
      isNonSo: g.isNonSo,
    }));

    rows.sort((a, b) => {
      const dateCmp = a.date.localeCompare(b.date);
      if (dateCmp !== 0) return dateCmp;
      if (a.isNonSo !== b.isNonSo) return a.isNonSo ? 1 : -1;
      return a.soNumber.localeCompare(b.soNumber, undefined, {
        numeric: true,
        sensitivity: 'base',
      });
    });
  } else {
    rawEntries.sort((a, b) => {
      const dateCmp = a.date.localeCompare(b.date);
      if (dateCmp !== 0) return dateCmp;
      const timeCmp = a.sortTime.localeCompare(b.sortTime);
      if (timeCmp !== 0) return timeCmp;
      return a.soLabel.localeCompare(b.soLabel, undefined, {
        numeric: true,
        sensitivity: 'base',
      });
    });

    rows = rawEntries.map((entry) => ({
      date: entry.date,
      soNumber: entry.soLabel,
      meters: entry.meters,
      producedMeters: entry.producedMeters,
      ngMeters: entry.ngMeters,
      lineSummary: entry.line,
      entryCount: 1,
      isNonSo: entry.isNonSo,
    }));
  }

  const totalMeters = round2(rows.reduce((sum, r) => sum + r.meters, 0));
  const totalProducedMeters = round2(rows.reduce((sum, r) => sum + r.producedMeters, 0));
  const totalNgMeters = round2(rows.reduce((sum, r) => sum + r.ngMeters, 0));
  const uniqueSoCount = new Set(
    rows.filter((r) => !r.isNonSo).map((r) => r.soNumber.toLowerCase())
  ).size;
  const totalEntries = rows.reduce((sum, r) => sum + r.entryCount, 0);

  return {
    rows,
    totalMeters,
    totalProducedMeters,
    totalNgMeters,
    uniqueSoCount,
    totalEntries,
    skippedNonSoCount,
  };
}

export type ChemicalStockCSVMode = 'standard' | 'minimal';

function escapeCsvCell(value: string | number): string {
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * สร้างไฟล์ CSV (UTF-8 BOM) สำหรับนำไปตัดสต็อกน้ำยา (ไม่มีคอลัมน์ท้องฟอยล์ / ล็อต / เบอร์ม้วน)
 * - standard: วันที่ผลิต, เลขที่ SO, จำนวนเมตร (ม.), สายผลิต, จำนวนใบงานที่รวม
 * - minimal: เลขที่ SO, จำนวนเมตร (ม.)
 */
export function formatChemicalStockCSV(
  rows: ChemicalStockExportRow[],
  options?: { mode?: ChemicalStockCSVMode; includeHeader?: boolean }
): string {
  const mode = options?.mode ?? 'standard';
  const includeHeader = options?.includeHeader ?? true;

  const lines: string[] = [];
  if (includeHeader) {
    lines.push(
      mode === 'minimal'
        ? ['เลขที่ SO', 'จำนวนเมตร (ม.)'].map(escapeCsvCell).join(',')
        : ['วันที่ผลิต', 'เลขที่ SO', 'จำนวนเมตร (ม.)', 'สายผลิต', 'จำนวนใบงานที่รวม']
            .map(escapeCsvCell)
            .join(',')
    );
  }

  for (const r of rows) {
    const metersStr = r.meters.toFixed(2);
    if (mode === 'minimal') {
      lines.push([r.soNumber, metersStr].map(escapeCsvCell).join(','));
    } else {
      lines.push(
        [r.date || '-', r.soNumber, metersStr, r.lineSummary, r.entryCount]
          .map(escapeCsvCell)
          .join(',')
      );
    }
  }

  return '\uFEFF' + lines.join('\r\n');
}

/**
 * สร้างและดาวน์โหลดไฟล์ CSV ตัดสต็อกน้ำยา (SO และเมตร ไม่รวมท้อง)
 */
export function downloadChemicalStockCSV(
  records: StockCutRecord[],
  puRecords: PuSandwichCutRecord[] = [],
  options: ChemicalStockExportOptions & {
    mode?: ChemicalStockCSVMode;
    includeHeader?: boolean;
    filenameSuffix?: string;
  } = {}
): { filename: string; summary: ChemicalStockExportSummary } {
  const { mode = 'standard', includeHeader = true, filenameSuffix, ...dataOptions } = options;
  const summary = buildChemicalStockExportData(records, puRecords, dataOptions);
  const csvContent = formatChemicalStockCSV(summary.rows, { mode, includeHeader });

  const dateTag =
    filenameSuffix ||
    (dataOptions.startDate && dataOptions.startDate === dataOptions.endDate
      ? dataOptions.startDate
      : dataOptions.startDate && dataOptions.endDate
      ? `${dataOptions.startDate}_ถึง_${dataOptions.endDate}`
      : dataOptions.startDate || dataOptions.endDate || 'ทั้งหมด');

  const filename = `ตัดสต็อกน้ำยา_SO_เมตร_${dateTag}.csv`;
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);

  return { filename, summary };
}

/**
 * สร้างข้อความ Tab-Separated (SO \t เมตร) สำหรับวางลง Excel / Google Sheets ตัดสต็อกน้ำยาได้ทันที
 * (ไม่มีคอลัมน์ท้องฟอยล์)
 */
export function formatChemicalStockTSV(
  rows: ChemicalStockExportRow[],
  options?: { includeHeader?: boolean }
): string {
  const lines = rows.map((r) => `${r.soNumber}\t${r.meters.toFixed(2)}`);
  if (options?.includeHeader) {
    lines.unshift('เลขที่ SO\tจำนวนเมตร (ม.)');
  }
  return lines.join('\n');
}
