import ExcelJS from 'exceljs';
import { FoilRoll, StockCutRecord, PuSandwichCutRecord, WIDTH_SPECIFICATIONS } from '../types';
import { formatMeters, todayLocalISO } from './formatters';
import { countableRecords } from './rollAggregates';
import { signedTotalDeducted } from './cutDeduction';
import { normalizePattern, resolveStandardPattern } from './soFormatter';

export interface DateFilterRange {
  startDate: string; // YYYY-MM-DD
  endDate: string;   // YYYY-MM-DD
  label?: string;
}

export type ExportReportType = 'monthly_production' | 'pu_sandwich' | 'unused_stock' | 'all_master';
export type ExportMaterialFilter = 'all' | 'foil' | 'sandwich';

/** ลำดับมาตรฐานของลายท้องฟอยล์ในการจัดเรียงรายงาน Excel */
export const PATTERN_SORT_ORDER = ['ขาว', 'ดำ', 'ไม้อ่อน', 'ไม้เข้ม', 'เทา', 'กลีบบัว'] as const;

export function getPatternSortRank(pattern: string): number {
  const resolved = resolveStandardPattern(pattern) ?? normalizePattern((pattern || '').trim());
  const idx = PATTERN_SORT_ORDER.indexOf(resolved as (typeof PATTERN_SORT_ORDER)[number]);
  return idx >= 0 ? idx : PATTERN_SORT_ORDER.length;
}

export function compareWidthPatternLotRoll(
  a: { width: number; pattern: string; lotNumber: string; rollNumber: string },
  b: { width: number; pattern: string; lotNumber: string; rollNumber: string }
): number {
  const wA = Number(a.width) || 0;
  const wB = Number(b.width) || 0;
  if (wA !== wB) return wA - wB;

  const rankA = getPatternSortRank(a.pattern);
  const rankB = getPatternSortRank(b.pattern);
  if (rankA !== rankB) return rankA - rankB;

  const normPatA = resolveStandardPattern(a.pattern) ?? normalizePattern(a.pattern || '');
  const normPatB = resolveStandardPattern(b.pattern) ?? normalizePattern(b.pattern || '');
  const patComp = normPatA.localeCompare(normPatB, 'th');
  if (patComp !== 0) return patComp;

  const lotComp = String(a.lotNumber || '').localeCompare(String(b.lotNumber || ''), undefined, {
    numeric: true,
    sensitivity: 'base',
  });
  if (lotComp !== 0) return lotComp;

  return String(a.rollNumber || '').localeCompare(String(b.rollNumber || ''), undefined, {
    numeric: true,
    sensitivity: 'base',
  });
}

// Colors for styling
const STYLES = {
  headerBgNavy: '1E293B',       // Slate-800
  headerBgEmerald: '065F46',    // Emerald-800
  headerBgBlue: '1E40AF',       // Blue-800
  headerBgAmber: '92400E',      // Amber-800
  headerText: 'FFFFFF',
  subHeaderBg: 'F1F5F9',        // Slate-100
  zebraRowBg: 'F1F5F9',         // Slate-100 (สลับเฉดสีชัดเจนอ่านแถวยาวง่าย)
  totalRowBg: 'FEF3C7',         // Amber-100
  alertRowBg: 'FEE2E2',         // Rose-100
  borderColor: 'CBD5E1',        // Slate-300
};

/**
 * แปลงวันที่หลากหลายรูปแบบ (YYYY-MM-DD, DD/MM/YYYY, พ.ศ. 25xx-MM-DD, ISO timestamp) เป็น YYYY-MM-DD (ค.ศ.)
 */
export function normalizeComparableDate(raw?: string | null): string {
  const s = String(raw || '').trim();
  if (!s) return '';

  // รูปแบบ YYYY-MM-DD... (อาจเป็นปี พ.ศ. 25xx)
  const isoMatch = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    let year = parseInt(isoMatch[1], 10);
    if (year >= 2400) year -= 543;
    const m = isoMatch[2].padStart(2, '0');
    const d = isoMatch[3].padStart(2, '0');
    return `${year}-${m}-${d}`;
  }

  // รูปแบบ DD/MM/YYYY หรือ DD-MM-YYYY (อาจเป็นปี พ.ศ. 25xx)
  const dmyMatch = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
  if (dmyMatch) {
    let year = parseInt(dmyMatch[3], 10);
    if (year >= 2400) year -= 543;
    const m = dmyMatch[2].padStart(2, '0');
    const d = dmyMatch[1].padStart(2, '0');
    return `${year}-${m}-${d}`;
  }

  return s.slice(0, 10);
}

/**
 * Filter cutting records by date range
 */
export function filterRecordsByDate<T extends { usageDate?: string; productionDate?: string; date?: string; recordedDate?: string; createdAt?: string }>(
  items: T[],
  startDate: string,
  endDate: string
): T[] {
  if (!startDate && !endDate) return items;
  return items.filter(item => {
    const rawDate =
      item.usageDate ||
      item.productionDate ||
      item.date ||
      item.recordedDate ||
      item.createdAt;
    const dateStr = normalizeComparableDate(rawDate);
    if (!dateStr) return true;
    if (startDate && dateStr < startDate) return false;
    if (endDate && dateStr > endDate) return false;
    return true;
  });
}

/**
 * Apply borders to a cell
 */
function applyCellBorder(cell: ExcelJS.Cell, borderStyle: ExcelJS.BorderStyle = 'thin') {
  cell.border = {
    top: { style: borderStyle, color: { argb: 'FFCBD5E1' } },
    left: { style: borderStyle, color: { argb: 'FFCBD5E1' } },
    bottom: { style: borderStyle, color: { argb: 'FFCBD5E1' } },
    right: { style: borderStyle, color: { argb: 'FFCBD5E1' } },
  };
}

/**
 * Apply styling to table headers
 */
function styleHeaderRow(row: ExcelJS.Row, bgArgb: string) {
  row.height = 26;
  row.eachCell((cell) => {
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: `FF${bgArgb}` },
    };
    cell.font = {
      name: 'Tahoma',
      size: 11,
      bold: true,
      color: { argb: `FF${STYLES.headerText}` },
    };
    cell.alignment = {
      vertical: 'middle',
      horizontal: 'center',
      wrapText: true,
    };
    applyCellBorder(cell);
  });
}

const fx = (formula: string): ExcelJS.CellValue =>
  ({ formula } as unknown as ExcelJS.CellFormulaValue);

/**
 * Auto-fit column widths based on cell content
 */
function autoFitColumns(worksheet: ExcelJS.Worksheet, minWidth = 10, maxWidth = 45) {
  worksheet.columns.forEach((column, colIdx) => {
    if (column.hidden) return;
    const colNumber = colIdx + 1;
    let maxLen = 0;
    column.eachCell?.({ includeEmpty: false }, (cell) => {
      if (cell.isMerged) {
        if (cell.master && cell.master.address !== cell.address) {
          return;
        }
        const rowNum = Number(cell.row);
        const rightNeighbor = worksheet.getCell(rowNum, colNumber + 1);
        if (
          rightNeighbor.isMerged &&
          rightNeighbor.master &&
          rightNeighbor.master.address === cell.address
        ) {
          // ข้ามเซลล์ที่ผสานแนวนอนข้ามหลายคอลัมน์ (เช่น หัวรายงาน / แถวรวม) เพื่อไม่ให้คอลัมน์ A กว้างเกินจริง
          return;
        }
      }
      const val = cell.value;
      if (val !== null && val !== undefined) {
        const str =
          typeof val === 'object' && 'result' in val
            ? String(val.result ?? '')
            : typeof val === 'object' && 'formula' in val
            ? ''
            : String(val);
        if (!str) return;
        // Approx length accounting for Thai characters
        const len = Math.ceil(str.length * 1.15);
        if (len > maxLen) maxLen = len;
      }
    });
    column.width = Math.min(Math.max(maxLen + 3, minWidth), maxWidth);
  });
}

export interface MonthlyRollUsageLine {
  id: string;
  hasSO: boolean;
  workTypeLabel: string;
  soLabel: string;
  usageDate: string;
  usedMeters: number;
  ngMeters: number;
  totalDeducted: number;
  remainingBefore?: number;
  remainingAfter: number;
  recordedBy: string;
  notes: string;
  createdAt: string;
}

export interface MonthlyRollProductionGroup {
  rollId: string;
  width: number;
  pattern: string;
  lotNumber: string;
  rollNumber: string;
  totalMeters: number;
  currentRemaining: number;
  carriedForwardMeters: number;
  receivedInPeriod: boolean;
  dateReceived?: string;
  status: string;
  isZeroedOut: boolean;
  usages: MonthlyRollUsageLine[];
  totalUsedMeters: number;
  totalNgMeters: number;
  totalDeductedMeters: number;
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

function filterValidMonthlyRecords(records: StockCutRecord[]): StockCutRecord[] {
  return countableRecords(records).filter((rec) => {
    const td = Number(rec.totalDeducted);
    // กรองรายการปรับยอดติดลบจากนับสต๊อก (ที่ไม่มีเมตรตัด/NG) ออก
    if (
      Number.isFinite(td) &&
      td < 0 &&
      Math.abs(Number(rec.usedMeters || 0)) < 0.001 &&
      Math.abs(Number(rec.ngMeters || 0)) < 0.001
    ) {
      return false;
    }
    return true;
  });
}

/**
 * จัดกลุ่มการใช้งานรายลูกสำหรับการผลิตประจำเดือน
 * เรียงลำดับจาก: หน้ากว้าง (Width) -> ท้อง/ลาย (Pattern) -> ล็อต (Lot) -> เบอร์ม้วน (Roll)
 * และเรียงรายการเบิกใช้ในแต่ละลูกตามวันที่เบิกใช้ (usageDate) จากเก่าไปใหม่
 * พร้อมคำนวณยอดยกมาจากเดือนก่อนหน้า (carriedForwardMeters) ก่อนรายการ SO
 */
export function buildMonthlyProductionRollGroups(
  rolls: FoilRoll[],
  records: StockCutRecord[],
  options?: {
    startDate?: string;
    allRecords?: StockCutRecord[];
  }
): MonthlyRollProductionGroup[] {
  const validRecords = filterValidMonthlyRecords(records);
  const allValidRecords = options?.allRecords
    ? countableRecords(options.allRecords)
    : countableRecords(records);
  const startDate = options?.startDate ? options.startDate.slice(0, 10) : '';

  const groupMap = new Map<string, MonthlyRollProductionGroup>();

  validRecords.forEach((rec) => {
    const pat = normalizePattern(rec.pattern || '') || '-';
    const lot = String(rec.lotNumber || '').trim() || '-';
    const rollNo = String(rec.rollNumber || '').trim() || '-';
    const w = Number(rec.width) || 0;
    const key = rec.foilId ? `id:${rec.foilId}` : `meta:${w}|${pat}|${lot}|${rollNo}`;

    const masterRoll = rec.foilId
      ? rolls.find((r) => r.id === rec.foilId)
      : rolls.find(
          (r) =>
            Number(r.width) === w &&
            normalizePattern(r.pattern || '') === pat &&
            String(r.lotNumber || '').trim() === lot &&
            String(r.rollNumber || '').trim() === rollNo
        );

    const rawSo = String(rec.soNumber || '').trim();
    const isNonSo =
      rec.cutType === 'non_so' ||
      !rawSo ||
      rawSo === 'ไม่มี SO' ||
      rawSo === '-';
    const workTypeLabel = isNonSo ? 'ไม่มี SO' : 'มี SO';
    const soLabel = isNonSo
      ? rec.nonSoReason
        ? `ไม่มี SO (${rec.nonSoReason})`
        : rawSo && rawSo !== '-'
        ? rawSo
        : 'ไม่มี SO'
      : rawSo;

    const used = Math.abs(Number(rec.usedMeters || 0));
    const ng = Math.abs(Number(rec.ngMeters || 0));
    const totalDed = Math.abs(Number(rec.totalDeducted ?? used + ng));
    const usageDate = String(rec.usageDate || rec.recordedDate || '').slice(0, 10) || '-';
    const rawRemBefore = Number(rec.remainingBefore);

    const line: MonthlyRollUsageLine = {
      id: rec.id,
      hasSO: !isNonSo,
      workTypeLabel,
      soLabel,
      usageDate,
      usedMeters: used,
      ngMeters: ng,
      totalDeducted: totalDed,
      remainingBefore: Number.isFinite(rawRemBefore) ? rawRemBefore : undefined,
      remainingAfter: Number(rec.remainingAfter ?? 0),
      recordedBy: String(rec.recordedBy || '-').trim() || '-',
      notes: String(rec.notes || '-').trim() || '-',
      createdAt: rec.createdAt || '',
    };

    const existing = groupMap.get(key);
    if (existing) {
      existing.usages.push(line);
      existing.totalUsedMeters += used;
      existing.totalNgMeters += ng;
      existing.totalDeductedMeters += totalDed;
    } else {
      groupMap.set(key, {
        rollId: masterRoll?.id || rec.foilId || key,
        width: w || Number(masterRoll?.width) || 0,
        pattern: pat !== '-' ? pat : normalizePattern(masterRoll?.pattern || '') || '-',
        lotNumber: lot !== '-' ? lot : String(masterRoll?.lotNumber || '-').trim() || '-',
        rollNumber: rollNo !== '-' ? rollNo : String(masterRoll?.rollNumber || '-').trim() || '-',
        totalMeters: Number(masterRoll?.totalMeters || 0),
        currentRemaining: Number(masterRoll?.remainingMeters ?? 0),
        carriedForwardMeters: 0,
        receivedInPeriod: false,
        dateReceived: masterRoll?.dateReceived,
        status: masterRoll?.status || 'active',
        isZeroedOut: Boolean(masterRoll?.isZeroedOut),
        usages: [line],
        totalUsedMeters: used,
        totalNgMeters: ng,
        totalDeductedMeters: totalDed,
      });
    }
  });

  const groups = Array.from(groupMap.values());

  // เรียงลำดับลูก: หน้ากว้าง (น้อย->มาก) -> ท้อง (ขาว, ดำ, ไม้อ่อน, ไม้เข้ม, เทา, กลีบบัว) -> ล็อต -> เบอร์ม้วน
  groups.sort(compareWidthPatternLotRoll);

  // เรียงรายการใช้งานในแต่ละลูกตามวันที่เบิกใช้ตาม SO และคำนวณยอดยกมาจากเดือนก่อนหน้า
  groups.forEach((g) => {
    g.usages.sort((a, b) => {
      const dateCmp = a.usageDate.localeCompare(b.usageDate);
      if (dateCmp !== 0) return dateCmp;
      return a.createdAt.localeCompare(b.createdAt);
    });

    const firstUsage = g.usages[0];
    const firstRemBefore = firstUsage?.remainingBefore;
    const impliedFromFirst = firstUsage
      ? round2(Math.max(0, firstUsage.remainingAfter + firstUsage.totalDeducted))
      : undefined;

    if (!startDate) {
      g.receivedInPeriod = false;
      g.carriedForwardMeters = round2(
        Math.max(0, g.totalMeters || firstRemBefore || impliedFromFirst || 0)
      );
      return;
    }

    const matchesGroup = (r: StockCutRecord) => {
      if (r.foilId && !g.rollId.startsWith('meta:')) {
        return r.foilId === g.rollId;
      }
      return (
        Number(r.width) === g.width &&
        normalizePattern(r.pattern || '') === g.pattern &&
        String(r.lotNumber || '').trim() === g.lotNumber &&
        String(r.rollNumber || '').trim() === g.rollNumber
      );
    };

    const priorRecords = allValidRecords.filter((r) => {
      if (!matchesGroup(r)) return false;
      const d = String(r.usageDate || r.recordedDate || '').slice(0, 10);
      return Boolean(d && d < startDate);
    });

    if (priorRecords.length > 0) {
      const priorDeducted = priorRecords.reduce((sum, r) => sum + signedTotalDeducted(r), 0);
      g.receivedInPeriod = false;
      g.carriedForwardMeters =
        g.totalMeters > 0
          ? round2(Math.max(0, g.totalMeters - priorDeducted))
          : round2(Math.max(0, firstRemBefore ?? impliedFromFirst ?? 0));
      return;
    }

    const receivedDate = String(g.dateReceived || '').slice(0, 10);
    if (receivedDate && receivedDate >= startDate) {
      // ถ้ารับเข้าในเดือนนี้ แต่ยอดก่อนตัดใบแรกน้อยกว่ายอดเต็มม้วน (นำเข้ายอดยกมากลางทาง)
      if (
        firstRemBefore !== undefined &&
        g.totalMeters > 0 &&
        firstRemBefore < g.totalMeters - 0.5
      ) {
        g.receivedInPeriod = false;
        g.carriedForwardMeters = round2(Math.max(0, firstRemBefore));
      } else {
        g.receivedInPeriod = true;
        g.carriedForwardMeters = 0;
      }
      return;
    }

    g.receivedInPeriod = false;
    g.carriedForwardMeters =
      firstRemBefore !== undefined
        ? round2(Math.max(0, firstRemBefore))
        : g.totalMeters > 0
        ? round2(g.totalMeters)
        : round2(Math.max(0, impliedFromFirst ?? 0));
  });

  return groups;
}

/**
 * สร้างชีท "การผลิตประจำเดือน (ฟอยล์)":
 * เรียงจาก หน้ากว้าง -> ท้อง -> ล็อต -> เบอร์ ของแต่ละลูก
 * แสดงยอดที่ยกมาจากเดือนก่อนหน้าก่อนรายการ SO และแสดงว่าลูกไหนใช้กับงาน SO อะไร หรือ ไม่มี SO จำนวนเมตรเท่าไหร่ เสียเท่าไหร่ และวันที่เบิกใช้ตาม SO
 */
export function buildMonthlyProductionFoilSheet(
  workbook: ExcelJS.Workbook,
  rolls: FoilRoll[],
  records: StockCutRecord[],
  dateRangeText: string,
  options?: {
    startDate?: string;
    allRecords?: StockCutRecord[];
  }
) {
  const groups = buildMonthlyProductionRollGroups(rolls, records, options);
  const totalUsageRows = groups.reduce((s, g) => s + g.usages.length, 0);

  const ws = workbook.addWorksheet('การผลิตประจำเดือน (ฟอยล์)', {
    views: [{ state: 'frozen', ySplit: 4 }],
  });

  ws.mergeCells('A1:P1');
  const titleCell = ws.getCell('A1');
  titleCell.value = 'หลังคาเย็นสยาม ร่มเกล้า — รายงานการผลิตประจำเดือน (เรียงตาม หน้ากว้าง > ท้อง > ล็อต > เบอร์)';
  titleCell.font = { name: 'Tahoma', size: 14, bold: true, color: { argb: 'FF1E293B' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left' };
  ws.getRow(1).height = 28;

  ws.mergeCells('A2:P2');
  const subTitleCell = ws.getCell('A2');
  subTitleCell.value = `ช่วงเวลา: ${dateRangeText} | วันที่ออกรายงาน: ${todayLocalISO()} | รวม ${groups.length} ลูก (${totalUsageRows} รายการเบิกใช้)`;
  subTitleCell.font = { name: 'Tahoma', size: 10, italic: true, color: { argb: 'FF64748B' } };
  ws.getRow(2).height = 20;

  ws.getRow(3).height = 8; // Blank separator

  const headers = [
    'ลำดับลูก',
    'หน้ากว้าง (มม.)',
    'ลายท้อง',
    'ล็อต (Lot)',
    'เบอร์ม้วน',
    'ยอดยกมาจากเดือนก่อน (ม.)',
    'ประเภทงาน',
    'เลขที่ SO / งานที่ใช้',
    'วันที่เบิกใช้ตาม SO',
    'จำนวนเมตรที่ใช้ (ม.)',
    'เมตรเสีย NG (ม.)',
    'รวมตัดสุทธิ (ม.)',
    'คงเหลือหลังตัด (ม.)',
    'คงเหลือม้วนปัจจุบัน (ม.)',
    'ผู้บันทึก',
    'หมายเหตุ',
  ];

  const headerRow = ws.getRow(4);
  headerRow.values = headers;
  styleHeaderRow(headerRow, STYLES.headerBgAmber);

  let rowIndex = 5;
  const firstDataRow = 5;

  groups.forEach((group, groupIdx) => {
    const groupStartRow = rowIndex;
    const isAltGroup = groupIdx % 2 === 1;
    const isRollDepleted =
      group.isZeroedOut || group.status === 'depleted' || group.currentRemaining <= 0;
    const baseStatusText = isRollDepleted ? 'หมดแล้ว' : 'พร้อมใช้';

    group.usages.forEach((usage, usageIdx) => {
      const isFirstInRoll = usageIdx === 0;

      const row = ws.getRow(rowIndex);
      row.values = [
        isFirstInRoll ? groupIdx + 1 : '',
        isFirstInRoll ? (group.width || '-') : '',
        isFirstInRoll ? group.pattern : '',
        isFirstInRoll ? group.lotNumber : '',
        isFirstInRoll ? group.rollNumber : '',
        isFirstInRoll ? group.carriedForwardMeters : '',
        usage.workTypeLabel,
        usage.soLabel,
        usage.usageDate,
        usage.usedMeters,
        usage.ngMeters,
        usage.totalDeducted,
        usage.remainingAfter,
        isFirstInRoll ? group.currentRemaining : '',
        usage.recordedBy,
        usage.notes,
      ];

      row.height = 22;
      const isMergedRollCol = (colNumber: number) =>
        (colNumber >= 1 && colNumber <= 6) || colNumber === 14;
      const hasMultipleRowsInGroup = group.usages.length > 1;
      const isOddRowLine = usageIdx % 2 === 1;

      row.eachCell((cell, colNumber) => {
        applyCellBorder(cell);
        cell.font = { name: 'Tahoma', size: 10 };

        if (isRollDepleted) {
          // ลูกที่หมดแล้ว: สลับเฉด Rose-100 กับ Rose-50 ในแถวรายละเอียด เพื่อให้อ่านแถวยาวง่าย
          const depletedColor =
            hasMultipleRowsInGroup && !isMergedRollCol(colNumber) && isOddRowLine
              ? 'FFFFF1F2'
              : 'FFFEE2E2';
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: depletedColor },
          };
        } else if (hasMultipleRowsInGroup) {
          // ลูกที่มีหลายแถว: คอลัมน์ผสานใช้สีตามลำดับลูก, คอลัมน์รายละเอียดสลับเฉดทุกแถวเพื่อให้อ่านตามแนวนอนได้ง่าย
          const cellBg = isMergedRollCol(colNumber)
            ? isAltGroup
              ? `FF${STYLES.zebraRowBg}`
              : 'FFFFFFFF'
            : isOddRowLine
            ? `FF${STYLES.zebraRowBg}`
            : 'FFFFFFFF';
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: cellBg },
          };
        } else {
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: isAltGroup ? `FF${STYLES.zebraRowBg}` : 'FFFFFFFF' },
          };
        }

        if ([1, 2, 3, 4, 5, 7, 9, 15].includes(colNumber)) {
          cell.alignment = { vertical: 'middle', horizontal: 'center' };
        } else if ([6, 10, 11, 12, 13, 14].includes(colNumber)) {
          cell.alignment = { vertical: 'middle', horizontal: 'right' };
          if (cell.value !== '') {
            cell.numFmt = '#,##0.00';
          }
        } else {
          cell.alignment = { vertical: 'middle', horizontal: 'left' };
        }

        if (isFirstInRoll && [2, 3, 4, 5].includes(colNumber)) {
          cell.font = {
            name: 'Tahoma',
            size: 10,
            bold: true,
            color: { argb: isRollDepleted ? 'FF991B1B' : 'FF0F172A' },
          };
        }

        if (isFirstInRoll && colNumber === 6) {
          cell.font = {
            name: 'Tahoma',
            size: 10,
            bold: true,
            color: {
              argb: isRollDepleted
                ? 'FF991B1B'
                : group.carriedForwardMeters > 0
                ? 'FF1E40AF'
                : 'FF64748B',
            },
          };
        }

        if (isFirstInRoll && colNumber === 14 && isRollDepleted) {
          cell.font = { name: 'Tahoma', size: 10, bold: true, color: { argb: 'FF991B1B' } };
        }

        if (colNumber === 7) {
          cell.font = {
            name: 'Tahoma',
            size: 10,
            bold: true,
            color: { argb: usage.hasSO ? 'FF065F46' : 'FFB45309' },
          };
        }
        if (colNumber === 11 && usage.ngMeters > 0) {
          cell.font = { name: 'Tahoma', size: 10, bold: true, color: { argb: 'FFDC2626' } };
        }
      });

      rowIndex++;
    });

    const groupEndRow = rowIndex - 1;

    // ผสานเซลล์ ลำดับลูก, หน้ากว้าง, ท้อง, ล็อต, เบอร์, ยอดยกมาจากเดือนก่อน และ คงเหลือม้วนปัจจุบัน เมื่อลูกนั้นมีมากกว่า 1 แถว
    if (groupEndRow > groupStartRow) {
      ['A', 'B', 'C', 'D', 'E', 'F', 'N'].forEach((colLetter) => {
        ws.mergeCells(`${colLetter}${groupStartRow}:${colLetter}${groupEndRow}`);
        const master = ws.getCell(`${colLetter}${groupStartRow}`);
        master.alignment = {
          vertical: 'middle',
          horizontal: colLetter === 'F' || colLetter === 'N' ? 'right' : 'center',
          wrapText: true,
        };
      });
    }

    const rollStatusSummary = group.receivedInPeriod
      ? `รับใหม่ในเดือน (${formatMeters(group.totalMeters)} ม.) · ${baseStatusText}`
      : baseStatusText;

    // แถวสรุปรวมของม้วนนี้ (ใช้ SUBTOTAL(9,...) เพื่อไม่ให้ซ้ำกับ Grand Total)
    const subRow = ws.getRow(rowIndex);
    subRow.values = [
      `รวมลูกที่ ${groupIdx + 1} (${group.width || '-'} มม. · ${group.pattern} · ${group.lotNumber} #${group.rollNumber})`,
      '',
      '',
      '',
      '',
      '',
      '',
      `${group.usages.length} รายการ`,
      '',
      fx(`SUBTOTAL(9,J${groupStartRow}:J${groupEndRow})`),
      fx(`SUBTOTAL(9,K${groupStartRow}:K${groupEndRow})`),
      fx(`SUBTOTAL(9,L${groupStartRow}:L${groupEndRow})`),
      '-',
      group.currentRemaining,
      '',
      rollStatusSummary,
    ];

    ws.mergeCells(`A${rowIndex}:G${rowIndex}`);
    subRow.height = 22;
    subRow.eachCell((cell, colNumber) => {
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: isRollDepleted ? 'FFFECACA' : 'FFE2E8F0' },
      };
      cell.font = {
        name: 'Tahoma',
        size: 10,
        bold: true,
        color: { argb: isRollDepleted ? 'FF991B1B' : 'FF0F172A' },
      };
      applyCellBorder(cell, 'thin');

      if ([8, 9, 13, 15].includes(colNumber)) {
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
      } else if ([10, 11, 12, 14].includes(colNumber)) {
        cell.alignment = { vertical: 'middle', horizontal: 'right' };
        cell.numFmt = '#,##0.00';
      } else {
        cell.alignment = { vertical: 'middle', horizontal: 'left' };
      }
    });

    rowIndex++;
  });

  if (groups.length > 0) {
    const lastDataRow = rowIndex - 1;
    const totalRow = ws.getRow(rowIndex);
    totalRow.values = [
      `รวมการผลิตประจำเดือนทั้งหมด (${groups.length} ลูก / ${totalUsageRows} รายการ)`,
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      fx(`SUBTOTAL(9,J${firstDataRow}:J${lastDataRow})`),
      fx(`SUBTOTAL(9,K${firstDataRow}:K${lastDataRow})`),
      fx(`SUBTOTAL(9,L${firstDataRow}:L${lastDataRow})`),
      '-',
      '-',
      '',
      '',
    ];

    ws.mergeCells(`A${rowIndex}:I${rowIndex}`);
    totalRow.height = 26;
    totalRow.eachCell((cell, colNumber) => {
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: `FF${STYLES.totalRowBg}` },
      };
      cell.font = { name: 'Tahoma', size: 10, bold: true, color: { argb: 'FF92400E' } };
      applyCellBorder(cell, 'medium');

      if ([10, 11, 12].includes(colNumber)) {
        cell.alignment = { vertical: 'middle', horizontal: 'right' };
        cell.numFmt = '#,##0.00';
      } else if (colNumber === 1) {
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
      }
    });
  }

  autoFitColumns(ws);
}

function toSafeNumber(val: unknown, fallback = 0): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : fallback;
  if (val === null || val === undefined) return fallback;
  const cleaned = String(val).replace(/,/g, '').trim();
  if (!cleaned) return fallback;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * สร้างชีท "การผลิตประจำเดือน (แซนวิช)" เรียงตาม สีคอล์ย > ความหนา > เบอร์คอล์ย > วันที่ผลิต
 */
function buildMonthlyProductionSandwichSheet(
  workbook: ExcelJS.Workbook,
  records: PuSandwichCutRecord[],
  dateRangeText: string
) {
  const sorted = [...records].sort((a, b) => {
    const colorCmp = String(a.coilColor || '').localeCompare(String(b.coilColor || ''), 'th');
    if (colorCmp !== 0) return colorCmp;
    const thickCmp = String(a.thickness || '').localeCompare(String(b.thickness || ''), undefined, {
      numeric: true,
      sensitivity: 'base',
    });
    if (thickCmp !== 0) return thickCmp;
    const coilCmp = String(a.coilNumber || '').localeCompare(String(b.coilNumber || ''), undefined, {
      numeric: true,
      sensitivity: 'base',
    });
    if (coilCmp !== 0) return coilCmp;
    const dateA = normalizeComparableDate(a.productionDate || a.createdAt);
    const dateB = normalizeComparableDate(b.productionDate || b.createdAt);
    const dateCmp = dateA.localeCompare(dateB);
    if (dateCmp !== 0) return dateCmp;
    return String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
  });

  const ws = workbook.addWorksheet('การผลิตประจำเดือน (แซนวิช)', {
    views: [{ state: 'frozen', ySplit: 4 }],
  });

  ws.mergeCells('A1:O1');
  const titleCell = ws.getCell('A1');
  titleCell.value = 'หลังคาเย็นสยาม ร่มเกล้า — รายงานการผลิตประจำเดือน PU Sandwich';
  titleCell.font = { name: 'Tahoma', size: 14, bold: true, color: { argb: 'FF065F46' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left' };
  ws.getRow(1).height = 28;

  ws.mergeCells('A2:O2');
  const subTitleCell = ws.getCell('A2');
  subTitleCell.value = `ช่วงเวลา: ${dateRangeText} | วันที่ออกรายงาน: ${todayLocalISO()} | จำนวน: ${sorted.length} รายการ`;
  subTitleCell.font = { name: 'Tahoma', size: 10, italic: true, color: { argb: 'FF64748B' } };
  ws.getRow(2).height = 20;

  ws.getRow(3).height = 8;

  const headers = [
    'ลำดับ',
    'สีคอล์ย',
    'ความหนา (มม.)',
    'เบอร์คอล์ย',
    'ชนิดเหล็ก',
    'เลขที่ SO / งาน',
    'วันที่ผลิต / เบิกใช้',
    'ความยาวตาม SO (ม.)',
    'น้ำหนักก่อนใช้ (กก.)',
    'น้ำหนักหลังใช้ (กก.)',
    'น้ำหนักใช้จริง (กก.)',
    'NG เสีย (ม.)',
    'NG เสีย (กก.)',
    'ผู้บันทึก',
    'หมายเหตุ',
  ];

  const headerRow = ws.getRow(4);
  headerRow.values = headers;
  styleHeaderRow(headerRow, STYLES.headerBgEmerald);
  ws.autoFilter = 'A4:O4';

  const firstDataRow = 5;
  let rowIndex = 5;

  if (sorted.length === 0) {
    const emptyRow = ws.getRow(rowIndex);
    emptyRow.values = [
      `ไม่พบรายการผลิต PU Sandwich ในช่วงเวลาที่เลือก (${dateRangeText}) — กรุณาเลือกช่วงเวลาอื่น เช่น เดือนที่แล้ว หรือ ทั้งหมด`,
    ];
    ws.mergeCells(`A${rowIndex}:O${rowIndex}`);
    emptyRow.height = 28;
    emptyRow.eachCell((cell) => {
      applyCellBorder(cell);
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFFFFBEB' },
      };
      cell.font = { name: 'Tahoma', size: 10, italic: true, bold: true, color: { argb: 'FF92400E' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
    });
    autoFitColumns(ws);
    return;
  }

  const steelSummary = new Map<string, { count: number; soMeters: number; weightUsed: number; ngKg: number }>();

  sorted.forEach((rec, idx) => {
    const wBefore = toSafeNumber(rec.weightBefore, 0);
    const wAfter = toSafeNumber(rec.weightAfter, 0);
    const fallbackUsed = Math.max(0, round2(wBefore - wAfter));
    const wUsed = rec.weightUsed !== undefined && rec.weightUsed !== null
      ? toSafeNumber(rec.weightUsed, fallbackUsed)
      : fallbackUsed;
    const soMeters = toSafeNumber(rec.soLengthMeters ?? rec.lengthMeters, 0);
    const ngMeters = toSafeNumber(rec.ngMeters, 0);
    const ngKg = toSafeNumber(rec.ngKg, 0);

    const soText = String(rec.soNumber || '').trim() || 'ไม่มี SO';
    const colorText = String(rec.coilColor || '').trim() || '-';
    const thickText = String(rec.thickness || '').trim() || '-';
    const coilText = String(rec.coilNumber || '').trim() || '-';
    const originText =
      rec.steelOrigin === 'อื่นๆ' && rec.customSteelOrigin
        ? `อื่นๆ (${String(rec.customSteelOrigin).trim()})`
        : String(rec.steelOrigin || '').trim() || '-';
    const dateText =
      normalizeComparableDate(rec.productionDate || rec.createdAt) || '-';

    const originGroupKey = String(rec.steelOrigin || 'อื่นๆ').trim() || 'อื่นๆ';
    const curOrigin = steelSummary.get(originGroupKey) || { count: 0, soMeters: 0, weightUsed: 0, ngKg: 0 };
    curOrigin.count += 1;
    curOrigin.soMeters = round2(curOrigin.soMeters + soMeters);
    curOrigin.weightUsed = round2(curOrigin.weightUsed + wUsed);
    curOrigin.ngKg = round2(curOrigin.ngKg + ngKg);
    steelSummary.set(originGroupKey, curOrigin);

    const row = ws.getRow(rowIndex);
    row.values = [
      idx + 1,
      colorText,
      thickText,
      coilText,
      originText,
      soText,
      dateText,
      soMeters,
      wBefore,
      wAfter,
      wUsed,
      ngMeters,
      ngKg,
      String(rec.recordedBy || '').trim() || '-',
      String(rec.notes || '').trim() || '-',
    ];

    row.height = 22;
    row.eachCell((cell, colNumber) => {
      applyCellBorder(cell);
      cell.font = { name: 'Tahoma', size: 10 };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: idx % 2 === 1 ? `FF${STYLES.zebraRowBg}` : 'FFFFFFFF' },
      };
      if ([1, 2, 3, 4, 5, 6, 7, 14].includes(colNumber)) {
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
      } else if ([8, 9, 10, 11, 12, 13].includes(colNumber)) {
        cell.alignment = { vertical: 'middle', horizontal: 'right' };
        cell.numFmt = '#,##0.00';
      } else {
        cell.alignment = { vertical: 'middle', horizontal: 'left' };
      }

      if ([2, 4, 6].includes(colNumber)) {
        cell.font = { name: 'Tahoma', size: 10, bold: true, color: { argb: 'FF0F172A' } };
      }
      if (colNumber === 11) {
        cell.font = { name: 'Tahoma', size: 10, bold: true, color: { argb: 'FF065F46' } };
      }
      if ((colNumber === 12 && ngMeters > 0) || (colNumber === 13 && ngKg > 0)) {
        cell.font = { name: 'Tahoma', size: 10, bold: true, color: { argb: 'FFDC2626' } };
      }
    });

    rowIndex++;
  });

  const startRow = firstDataRow;
  const endRow = rowIndex - 1;
  const totalRow = ws.getRow(rowIndex);
  totalRow.values = [
    `รวมทั้งหมด (${sorted.length} รายการ)`,
    '',
    '',
    '',
    '',
    '',
    '',
    fx(`SUBTOTAL(9,H${startRow}:H${endRow})`),
    '-',
    '-',
    fx(`SUBTOTAL(9,K${startRow}:K${endRow})`),
    fx(`SUBTOTAL(9,L${startRow}:L${endRow})`),
    fx(`SUBTOTAL(9,M${startRow}:M${endRow})`),
    '',
    '',
  ];
  ws.mergeCells(`A${rowIndex}:G${rowIndex}`);
  totalRow.height = 26;
  totalRow.eachCell((cell, colNumber) => {
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: `FF${STYLES.totalRowBg}` },
    };
    cell.font = { name: 'Tahoma', size: 10, bold: true, color: { argb: 'FF065F46' } };
    applyCellBorder(cell, 'medium');
    if ([8, 11, 12, 13].includes(colNumber)) {
      cell.alignment = { vertical: 'middle', horizontal: 'right' };
      cell.numFmt = '#,##0.00';
    } else if ([9, 10].includes(colNumber)) {
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
    } else if (colNumber === 1) {
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
    }
  });
  rowIndex++;

  // สรุปแยกตามชนิดเหล็กใต้ตาราง (ไม่รวมใน SUBTOTAL หลัก)
  if (steelSummary.size > 0) {
    rowIndex++;
    const sumHeader = ws.getRow(rowIndex);
    sumHeader.values = [
      'สรุปตามชนิดเหล็ก',
      '',
      '',
      'จำนวนรายการ',
      'ความยาวตาม SO รวม (ม.)',
      'น้ำหนักใช้จริงรวม (กก.)',
      'NG เสียรวม (กก.)',
    ];
    ws.mergeCells(`A${rowIndex}:C${rowIndex}`);
    sumHeader.height = 22;
    for (let c = 1; c <= 7; c++) {
      const cell = sumHeader.getCell(c);
      applyCellBorder(cell);
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF065F46' } };
      cell.font = { name: 'Tahoma', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
      cell.alignment = { vertical: 'middle', horizontal: c <= 4 ? 'center' : 'right' };
    }
    rowIndex++;

    Array.from(steelSummary.entries()).forEach(([originName, agg], sIdx) => {
      const sRow = ws.getRow(rowIndex);
      sRow.values = [
        originName,
        '',
        '',
        agg.count,
        agg.soMeters,
        agg.weightUsed,
        agg.ngKg,
      ];
      ws.mergeCells(`A${rowIndex}:C${rowIndex}`);
      sRow.height = 20;
      for (let c = 1; c <= 7; c++) {
        const cell = sRow.getCell(c);
        applyCellBorder(cell);
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: sIdx % 2 === 1 ? `FF${STYLES.zebraRowBg}` : 'FFFFFFFF' },
        };
        cell.font = { name: 'Tahoma', size: 10, bold: c === 1 };
        if (c <= 3) {
          cell.alignment = { vertical: 'middle', horizontal: 'left' };
        } else if (c === 4) {
          cell.alignment = { vertical: 'middle', horizontal: 'center' };
          cell.numFmt = '#,##0';
        } else {
          cell.alignment = { vertical: 'middle', horizontal: 'right' };
          cell.numFmt = '#,##0.00';
        }
      }
      rowIndex++;
    });
  }

  autoFitColumns(ws);
}

export interface UnusedStockItem {
  rollId: string;
  width: number;
  spec: string;
  pattern: string;
  lotNumber: string;
  rollNumber: string;
  dateReceived: string;
  totalMeters: number;
  remainingMeters: number;
  usedPriorMeters: number;
  usageStatusLabel: string;
  stockHealthLabel: string;
  notes: string;
}

/**
 * คัดกรองรายการสต๊อกฟอยล์ที่ยังมีคงเหลือในคลัง แต่ "ไม่มีการเบิกใช้" ในช่วงเวลาที่เลือก
 * เรียงลำดับตาม หน้ากว้าง (น้อย->มาก) -> ท้อง (ขาว, ดำ, ไม้อ่อน, ไม้เข้ม, เทา, กลีบบัว) -> ล็อต -> เบอร์
 */
export function buildUnusedStockItems(
  rolls: FoilRoll[],
  filteredRecords: StockCutRecord[],
  options?: {
    endDate?: string;
    allRecords?: StockCutRecord[];
  }
): UnusedStockItem[] {
  const validInPeriod = filterValidMonthlyRecords(filteredRecords);
  const validAll = filterValidMonthlyRecords(options?.allRecords ?? filteredRecords);
  const endDate = options?.endDate ? options.endDate.slice(0, 10) : '';

  const usedInPeriodIds = new Set<string>();
  const usedInPeriodMeta = new Set<string>();
  validInPeriod.forEach((rec) => {
    if (rec.foilId) {
      usedInPeriodIds.add(rec.foilId);
    } else {
      const p = resolveStandardPattern(rec.pattern || '') ?? (normalizePattern(rec.pattern || '') || '-');
      usedInPeriodMeta.add(
        `${Number(rec.width) || 0}|${p}|${String(rec.lotNumber || '').trim()}|${String(rec.rollNumber || '').trim()}`
      );
    }
  });

  const allEverIds = new Set<string>();
  const allEverMeta = new Set<string>();
  validAll.forEach((rec) => {
    if (rec.foilId) {
      allEverIds.add(rec.foilId);
    } else {
      const p = resolveStandardPattern(rec.pattern || '') ?? (normalizePattern(rec.pattern || '') || '-');
      allEverMeta.add(
        `${Number(rec.width) || 0}|${p}|${String(rec.lotNumber || '').trim()}|${String(rec.rollNumber || '').trim()}`
      );
    }
  });

  const activeUnusedRolls = rolls.filter((roll) => {
    const rem = Number(roll.remainingMeters || 0);
    if (roll.status === 'depleted' || roll.isZeroedOut || rem <= 0) {
      return false;
    }
    if (endDate && roll.dateReceived) {
      const recDate = String(roll.dateReceived).slice(0, 10);
      if (recDate && recDate > endDate) {
        return false;
      }
    }
    if (usedInPeriodIds.has(roll.id)) {
      return false;
    }
    const p = resolveStandardPattern(roll.pattern || '') ?? (normalizePattern(roll.pattern || '') || '-');
    const metaKey = `${Number(roll.width) || 0}|${p}|${String(roll.lotNumber || '').trim()}|${String(roll.rollNumber || '').trim()}`;
    if (usedInPeriodMeta.has(metaKey)) {
      return false;
    }
    return true;
  });

  const items: UnusedStockItem[] = activeUnusedRolls.map((roll) => {
    const width = Number(roll.width) || 0;
    const pattern = normalizePattern(roll.pattern || '') || '-';
    const lotNumber = String(roll.lotNumber || '').trim() || '-';
    const rollNumber = String(roll.rollNumber || '').trim() || '-';
    const totalMeters = Number(roll.totalMeters || 0);
    const remainingMeters = Number(roll.remainingMeters || 0);
    const usedPriorMeters = round2(Math.max(0, totalMeters - remainingMeters));

    const pNorm = resolveStandardPattern(roll.pattern || '') ?? pattern;
    const metaKey = `${width}|${pNorm}|${lotNumber}|${rollNumber}`;
    const hasEverCut =
      allEverIds.has(roll.id) || allEverMeta.has(metaKey) || usedPriorMeters > 0.01;

    const usageStatusLabel = hasEverCut
      ? 'ไม่มีการเบิกใช้ในช่วงนี้'
      : 'ยังไม่เคยเบิกใช้ (ม้วนเต็ม)';

    const stockHealthLabel =
      remainingMeters <= 50
        ? 'เหลือน้อยมาก (<=50 ม.)'
        : remainingMeters <= 200
        ? 'เหลือน้อย (<=200 ม.)'
        : 'พร้อมใช้';

    return {
      rollId: roll.id,
      width,
      spec: WIDTH_SPECIFICATIONS[width] || '-',
      pattern,
      lotNumber,
      rollNumber,
      dateReceived: String(roll.dateReceived || '-').slice(0, 10) || '-',
      totalMeters,
      remainingMeters,
      usedPriorMeters,
      usageStatusLabel,
      stockHealthLabel,
      notes: String(roll.notes || '-').trim() || '-',
    };
  });

  items.sort(compareWidthPatternLotRoll);
  return items;
}

/**
 * สร้างชีท "สต็อกไม่มีการเบิกใช้"
 * เรียงจาก หน้ากว้าง (น้อย->มาก) -> ท้อง (ขาว, ดำ, ไม้อ่อน, ไม้เข้ม, เทา, กลีบบัว) -> ล็อต -> เบอร์
 */
export function buildUnusedStockSheet(
  workbook: ExcelJS.Workbook,
  rolls: FoilRoll[],
  filteredRecords: StockCutRecord[],
  dateRangeText: string,
  options?: {
    endDate?: string;
    allRecords?: StockCutRecord[];
  }
) {
  const items = buildUnusedStockItems(rolls, filteredRecords, options);

  const ws = workbook.addWorksheet('สต็อกไม่มีการเบิกใช้', {
    views: [{ state: 'frozen', ySplit: 4 }],
  });

  ws.mergeCells('A1:M1');
  const titleCell = ws.getCell('A1');
  titleCell.value =
    'หลังคาเย็นสยาม ร่มเกล้า — รายงานสต็อกไม่มีการเบิกใช้ (เรียงหน้ากว้างน้อย-มาก > ขาว ดำ ไม้อ่อน ไม้เข้ม เทา กลีบบัว)';
  titleCell.font = { name: 'Tahoma', size: 14, bold: true, color: { argb: 'FF1E40AF' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left' };
  ws.getRow(1).height = 28;

  ws.mergeCells('A2:M2');
  const subTitleCell = ws.getCell('A2');
  subTitleCell.value = `ช่วงเวลาตรวจสอบ: ${dateRangeText} | วันที่ออกรายงาน: ${todayLocalISO()} | พบสต๊อกไม่มีการเบิกใช้ ${items.length} ลูก`;
  subTitleCell.font = { name: 'Tahoma', size: 10, italic: true, color: { argb: 'FF64748B' } };
  ws.getRow(2).height = 20;

  ws.getRow(3).height = 8;

  const headers = [
    'ลำดับ',
    'หน้ากว้าง (มม.)',
    'สเปกลอน',
    'ลายท้อง',
    'ล็อต (Lot)',
    'เบอร์ม้วน',
    'วันที่รับเข้า',
    'เมตรลูกเต็ม (ม.)',
    'เมตรคงเหลือในสต๊อก (ม.)',
    'ใช้ไปแล้วก่อนช่วงนี้ (ม.)',
    'สถานะการเบิกใช้',
    'สถานะสต๊อก',
    'หมายเหตุ',
  ];

  const headerRow = ws.getRow(4);
  headerRow.values = headers;
  styleHeaderRow(headerRow, STYLES.headerBgBlue);
  ws.autoFilter = 'A4:M4';

  let rowIndex = 5;
  const firstDataRow = 5;

  items.forEach((item, idx) => {
    const isCriticalLow = item.remainingMeters <= 50;
    const isLow = !isCriticalLow && item.remainingMeters <= 200;

    const row = ws.getRow(rowIndex);
    row.values = [
      idx + 1,
      item.width || '-',
      item.spec,
      item.pattern,
      item.lotNumber,
      item.rollNumber,
      item.dateReceived,
      item.totalMeters,
      item.remainingMeters,
      item.usedPriorMeters,
      item.usageStatusLabel,
      item.stockHealthLabel,
      item.notes,
    ];

    row.height = 22;
    row.eachCell((cell, colNumber) => {
      applyCellBorder(cell);
      cell.font = { name: 'Tahoma', size: 10 };

      if (isCriticalLow) {
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: idx % 2 === 1 ? 'FFFFF1F2' : 'FFFEE2E2' },
        };
      } else if (isLow) {
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: idx % 2 === 1 ? 'FFFFFBEB' : 'FFFEF3C7' },
        };
      } else {
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: idx % 2 === 1 ? `FF${STYLES.zebraRowBg}` : 'FFFFFFFF' },
        };
      }

      if ([1, 2, 3, 4, 5, 6, 7, 11, 12].includes(colNumber)) {
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
      } else if ([8, 9, 10].includes(colNumber)) {
        cell.alignment = { vertical: 'middle', horizontal: 'right' };
        cell.numFmt = '#,##0.00';
      } else {
        cell.alignment = { vertical: 'middle', horizontal: 'left' };
      }

      if ([2, 4, 5, 6].includes(colNumber)) {
        cell.font = { name: 'Tahoma', size: 10, bold: true, color: { argb: 'FF0F172A' } };
      }
      if (colNumber === 9) {
        cell.font = {
          name: 'Tahoma',
          size: 10,
          bold: true,
          color: { argb: isCriticalLow ? 'FFDC2626' : isLow ? 'FFB45309' : 'FF065F46' },
        };
      }
      if (colNumber === 11) {
        cell.font = {
          name: 'Tahoma',
          size: 10,
          bold: true,
          color: {
            argb: item.usageStatusLabel.includes('ยังไม่เคย') ? 'FF1E40AF' : 'FF475569',
          },
        };
      }
    });

    rowIndex++;
  });

  if (items.length > 0) {
    const lastDataRow = rowIndex - 1;
    const totalRow = ws.getRow(rowIndex);
    totalRow.values = [
      `รวมสต็อกไม่มีการเบิกใช้ (${items.length} ลูก)`,
      '',
      '',
      '',
      '',
      '',
      '',
      fx(`SUBTOTAL(9,H${firstDataRow}:H${lastDataRow})`),
      fx(`SUBTOTAL(9,I${firstDataRow}:I${lastDataRow})`),
      fx(`SUBTOTAL(9,J${firstDataRow}:J${lastDataRow})`),
      '',
      '',
      '',
    ];

    ws.mergeCells(`A${rowIndex}:G${rowIndex}`);
    totalRow.height = 26;
    totalRow.eachCell((cell, colNumber) => {
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: `FF${STYLES.totalRowBg}` },
      };
      cell.font = { name: 'Tahoma', size: 10, bold: true, color: { argb: 'FF1E40AF' } };
      applyCellBorder(cell, 'medium');

      if ([8, 9, 10].includes(colNumber)) {
        cell.alignment = { vertical: 'middle', horizontal: 'right' };
        cell.numFmt = '#,##0.00';
      } else if (colNumber === 1) {
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
      }
    });
  }

  autoFitColumns(ws);
}

export function buildExcelWorkbook(options: {
  reportType: ExportReportType;
  materialFilter?: ExportMaterialFilter;
  dateRange: DateFilterRange;
  rolls: FoilRoll[];
  records: StockCutRecord[];
  puRecords: PuSandwichCutRecord[];
}): { workbook: ExcelJS.Workbook; filename: string } {
  const { reportType, materialFilter = 'all', dateRange, rolls, records, puRecords } = options;

  // Filter records by date
  const filteredFoilRecords = filterRecordsByDate(records, dateRange.startDate, dateRange.endDate);
  const filteredPuRecords = filterRecordsByDate(puRecords, dateRange.startDate, dateRange.endDate);

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'หลังคาเย็นสยาม ร่มเกล้า (PU FOAM Stock System)';
  workbook.lastModifiedBy = 'ระบบจัดการสต๊อกฟอยล์';
  workbook.created = new Date();
  workbook.modified = new Date();

  const dateRangeText = dateRange.startDate && dateRange.endDate
    ? `${dateRange.startDate} ถึง ${dateRange.endDate}`
    : dateRange.startDate
    ? `ตั้งแต่ ${dateRange.startDate}`
    : dateRange.endDate
    ? `ถึง ${dateRange.endDate}`
    : 'ข้อมูลทั้งหมด (All Time)';

  // Build appropriate sheets according to options
  if (reportType === 'monthly_production') {
    // การผลิตประจำเดือน (เรียงหน้ากว้างน้อย->มาก, ท้อง ขาว->ดำ->ไม้อ่อน->ไม้เข้ม->เทา->กลีบบัว)
    if (materialFilter === 'all' || materialFilter === 'foil') {
      buildMonthlyProductionFoilSheet(workbook, rolls, filteredFoilRecords, dateRangeText, {
        startDate: dateRange.startDate,
        allRecords: records,
      });
    }
    if (materialFilter === 'all' || materialFilter === 'sandwich') {
      buildMonthlyProductionSandwichSheet(workbook, filteredPuRecords, dateRangeText);
    }
  } else if (reportType === 'pu_sandwich') {
    // รายงานการผลิต PU Sandwich
    buildMonthlyProductionSandwichSheet(workbook, filteredPuRecords, dateRangeText);
  } else if (reportType === 'unused_stock') {
    // สต็อกไม่มีการเบิกใช้
    buildUnusedStockSheet(workbook, rolls, filteredFoilRecords, dateRangeText, {
      endDate: dateRange.endDate,
      allRecords: records,
    });
  } else {
    // ฉบับสมบูรณ์: สต็อกไม่มีการเบิกใช้ + การผลิตประจำเดือน
    if (materialFilter === 'all' || materialFilter === 'foil') {
      buildUnusedStockSheet(workbook, rolls, filteredFoilRecords, dateRangeText, {
        endDate: dateRange.endDate,
        allRecords: records,
      });
      buildMonthlyProductionFoilSheet(workbook, rolls, filteredFoilRecords, dateRangeText, {
        startDate: dateRange.startDate,
        allRecords: records,
      });
    }
    if (materialFilter === 'all' || materialFilter === 'sandwich') {
      buildMonthlyProductionSandwichSheet(workbook, filteredPuRecords, dateRangeText);
    }
  }

  // Generate filename
  const dateSuffix = todayLocalISO();
  let filename = `รายงานฉบับสมบูรณ์_สต็อกและผลิต_${dateSuffix}.xlsx`;
  if (reportType === 'monthly_production') {
    filename = `รายงานการผลิตประจำเดือน_${dateSuffix}.xlsx`;
  } else if (reportType === 'pu_sandwich') {
    filename = `รายงานการผลิต_PU_Sandwich_${dateSuffix}.xlsx`;
  } else if (reportType === 'unused_stock') {
    filename = `รายงานสต็อกไม่มีการเบิกใช้_${dateSuffix}.xlsx`;
  }

  return { workbook, filename };
}

/**
 * Main export function - generates and downloads the professional Excel report
 */
export async function generateAndDownloadExcelReport(options: {
  reportType: ExportReportType;
  materialFilter?: ExportMaterialFilter;
  dateRange: DateFilterRange;
  rolls: FoilRoll[];
  records: StockCutRecord[];
  puRecords: PuSandwichCutRecord[];
}): Promise<string> {
  const { workbook, filename } = buildExcelWorkbook(options);

  // Write buffer and trigger browser download
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], { 
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' 
  });
  
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);

  return filename;
}
