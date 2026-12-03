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
 * Filter cutting records by date range
 */
export function filterRecordsByDate<T extends { usageDate?: string; productionDate?: string; date?: string; recordedDate?: string }>(
  items: T[],
  startDate: string,
  endDate: string
): T[] {
  if (!startDate && !endDate) return items;
  return items.filter(item => {
    const d = item.usageDate || item.productionDate || item.date || item.recordedDate;
    if (!d) return true;
    const dateStr = d.slice(0, 10);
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

function colNumToLetter(colNum: number): string {
  let n = colNum;
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function populateFilterDropdown(
  ws: ExcelJS.Worksheet,
  targetCell: ExcelJS.Cell,
  listColNumber: number,
  headerLabel: string,
  values: (string | number)[],
  options?: { isNumeric?: boolean }
) {
  const isNumeric = Boolean(options?.isNumeric);
  const col = ws.getColumn(listColNumber);
  col.hidden = true;

  ws.getCell(1, listColNumber).value = headerLabel;
  ws.getCell(2, listColNumber).value = 'ทั้งหมด';

  const seen = new Set<string>();
  const uniqueValues: (string | number)[] = [];
  values.forEach((v) => {
    const key = String(v).trim();
    if (!key || seen.has(key)) return;
    seen.add(key);
    uniqueValues.push(isNumeric ? Number(v) : key);
  });

  uniqueValues.forEach((val, idx) => {
    const c = ws.getCell(idx + 3, listColNumber);
    c.value = val;
    if (!isNumeric) {
      c.numFmt = '@';
    }
  });

  const lastRow = Math.max(2, uniqueValues.length + 2);
  const colLetter = colNumToLetter(listColNumber);
  targetCell.value = 'ทั้งหมด';
  if (!isNumeric) {
    targetCell.numFmt = '@';
  }
  targetCell.dataValidation = {
    type: 'list',
    allowBlank: true,
    formulae: [`=$${colLetter}$2:$${colLetter}$${lastRow}`],
    showErrorMessage: false,
  };
}

function styleSearchBanner(ws: ExcelJS.Worksheet, range: string, titleText: string, bgArgb = '312E81') {
  ws.mergeCells(range);
  const rowNum = Number(range.match(/\d+/)?.[0] || 4);
  const row = ws.getRow(rowNum);
  row.height = 22;
  const firstCol = range.split(':')[0];
  const cell = ws.getCell(firstCol);
  cell.value = titleText;
  cell.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: `FF${bgArgb}` },
  };
  cell.font = { name: 'Tahoma', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
  cell.alignment = { vertical: 'middle', horizontal: 'left' };
  const maxColLetter = range.split(':')[1].replace(/\d+/g, '');
  const maxColNum = maxColLetter.split('').reduce((acc, ch) => acc * 26 + ch.charCodeAt(0) - 64, 0);
  for (let colNum = 1; colNum <= maxColNum; colNum++) {
    const c = ws.getCell(rowNum, colNum);
    c.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: `FF${bgArgb}` },
    };
    applyCellBorder(c, 'thin');
  }
}

function styleSearchLabelCell(cell: ExcelJS.Cell, text: string, isResult = false) {
  cell.value = text;
  cell.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: isResult ? 'FFECFDF5' : 'FFE0E7FF' },
  };
  cell.font = {
    name: 'Tahoma',
    size: 9,
    bold: true,
    color: { argb: isResult ? 'FF065F46' : 'FF1E1B4B' },
  };
  cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  applyCellBorder(cell, 'thin');
}

function styleSearchInputCell(cell: ExcelJS.Cell) {
  cell.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFFEF9C3' }, // Amber/Yellow-100: ช่องเลือกค้นหา
  };
  cell.font = { name: 'Tahoma', size: 10, bold: true, color: { argb: 'FF1E293B' } };
  cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  cell.border = {
    top: { style: 'medium', color: { argb: 'FF6366F1' } },
    left: { style: 'medium', color: { argb: 'FF6366F1' } },
    bottom: { style: 'medium', color: { argb: 'FF6366F1' } },
    right: { style: 'medium', color: { argb: 'FF6366F1' } },
  };
}

function styleSearchResultCell(cell: ExcelJS.Cell, numFmt = '#,##0.00', align: 'right' | 'center' = 'right') {
  cell.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFF0FDF4' },
  };
  cell.font = { name: 'Tahoma', size: 10, bold: true, color: { argb: 'FF065F46' } };
  cell.alignment = { vertical: 'middle', horizontal: align };
  cell.numFmt = numFmt;
  cell.border = {
    top: { style: 'medium', color: { argb: 'FF10B981' } },
    left: { style: 'medium', color: { argb: 'FF10B981' } },
    bottom: { style: 'medium', color: { argb: 'FF10B981' } },
    right: { style: 'medium', color: { argb: 'FF10B981' } },
  };
}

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
    views: [{ state: 'frozen', ySplit: 8 }],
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

  // =========================================================================
  // ตารางค้นหา / เลือกดูข้อมูลเฉพาะส่วน (แถว 4-6 แยกจากตารางหลัก)
  // =========================================================================
  styleSearchBanner(
    ws,
    'A4:P4',
    '🔍 ตารางค้นหา / เลือกดูข้อมูลเฉพาะส่วน (คลิกเลือกค่าในช่องสีเหลืองแถวที่ 6 เพื่อดูสรุปผลทันที)',
    '312E81'
  );

  ws.getRow(5).height = 24;
  ws.mergeCells('A5:B5');
  styleSearchLabelCell(ws.getCell('A5'), 'หน้ากว้าง (มม.)');
  styleSearchLabelCell(ws.getCell('C5'), 'ลายท้อง');
  styleSearchLabelCell(ws.getCell('D5'), 'ล็อต (Lot)');
  styleSearchLabelCell(ws.getCell('E5'), 'เบอร์ม้วน');
  styleSearchLabelCell(ws.getCell('F5'), 'สถานะม้วน');
  styleSearchLabelCell(ws.getCell('G5'), 'ประเภทงาน');
  ws.mergeCells('H5:I5');
  styleSearchLabelCell(ws.getCell('H5'), 'เลขที่ SO / งาน');

  styleSearchLabelCell(ws.getCell('J5'), 'ใช้รวมตามค้นหา (ม.)', true);
  styleSearchLabelCell(ws.getCell('K5'), 'NG ตามค้นหา (ม.)', true);
  styleSearchLabelCell(ws.getCell('L5'), 'ตัดสุทธิตามค้นหา (ม.)', true);
  styleSearchLabelCell(ws.getCell('M5'), 'รายการที่พบ', true);
  styleSearchLabelCell(ws.getCell('N5'), 'คงเหลือม้วนที่ตรง (ม.)', true);
  ws.mergeCells('O5:P5');
  styleSearchLabelCell(ws.getCell('O5'), 'อัตรา NG (%)', true);

  ws.getRow(6).height = 24;
  ws.mergeCells('A6:B6');
  ws.mergeCells('H6:I6');
  ws.mergeCells('O6:P6');
  ['A6', 'C6', 'D6', 'E6', 'F6', 'G6', 'H6'].forEach((addr) => {
    styleSearchInputCell(ws.getCell(addr));
  });
  // Ensure borders across merged input/result ranges
  applyCellBorder(ws.getCell('B6'), 'medium');
  applyCellBorder(ws.getCell('I6'), 'medium');

  ws.getRow(7).height = 10; // ช่องว่างแยกตารางค้นหาออกจากตารางหลัก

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

  const headerRow = ws.getRow(8);
  headerRow.values = headers;
  styleHeaderRow(headerRow, STYLES.headerBgAmber);

  let rowIndex = 9;
  const firstDataRow = 9;

  const widthOptions: number[] = [];
  const patternOptions: string[] = [];
  const lotOptions: string[] = [];
  const rollOptions: string[] = [];
  const soOptions: string[] = [];

  groups.forEach((group, groupIdx) => {
    const groupStartRow = rowIndex;
    const isAltGroup = groupIdx % 2 === 1;
    const isRollDepleted =
      group.isZeroedOut || group.status === 'depleted' || group.currentRemaining <= 0;
    const baseStatusText = isRollDepleted ? 'หมดแล้ว' : 'พร้อมใช้';

    if (group.width > 0) widthOptions.push(group.width);
    if (group.pattern) patternOptions.push(group.pattern);
    if (group.lotNumber) lotOptions.push(group.lotNumber);
    if (group.rollNumber) rollOptions.push(group.rollNumber);

    group.usages.forEach((usage, usageIdx) => {
      const isFirstInRoll = usageIdx === 0;
      if (usage.soLabel) soOptions.push(usage.soLabel);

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

      // คอลัมน์ซ่อน R..AB สำหรับตารางค้นหาด้านบน (ไม่ผสานเซลล์เพื่อให้ COUNTIFS/SUMIFS แม่นยำ)
      ws.getCell(rowIndex, 18).value = Number(group.width) || 0;
      ws.getCell(rowIndex, 19).value = `K:${group.pattern}`;
      ws.getCell(rowIndex, 20).value = `K:${group.lotNumber}`;
      ws.getCell(rowIndex, 21).value = `K:${group.rollNumber}`;
      ws.getCell(rowIndex, 22).value = `K:${baseStatusText}`;
      ws.getCell(rowIndex, 23).value = `K:${usage.workTypeLabel}`;
      ws.getCell(rowIndex, 24).value = `K:${usage.soLabel}`;
      ws.getCell(rowIndex, 25).value = isFirstInRoll ? group.currentRemaining : 0;
      ws.getCell(rowIndex, 26).value = usage.usedMeters;
      ws.getCell(rowIndex, 27).value = usage.ngMeters;
      ws.getCell(rowIndex, 28).value = usage.totalDeducted;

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

  const searchEndRow = Math.max(firstDataRow, rowIndex - 1);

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

  // ซ่อนคอลัมน์ตัวช่วย R..AB
  for (let c = 18; c <= 28; c++) {
    ws.getColumn(c).hidden = true;
  }

  // เติมรายการ Dropdown ค้นหาในคอลัมน์ซ่อน AC..AI
  populateFilterDropdown(
    ws,
    ws.getCell('A6'),
    29,
    'หน้ากว้าง',
    [...widthOptions].sort((a, b) => a - b),
    { isNumeric: true }
  );
  populateFilterDropdown(
    ws,
    ws.getCell('C6'),
    30,
    'ลายท้อง',
    [...patternOptions].sort((a, b) => {
      const ra = getPatternSortRank(a);
      const rb = getPatternSortRank(b);
      return ra !== rb ? ra - rb : a.localeCompare(b, 'th');
    })
  );
  populateFilterDropdown(
    ws,
    ws.getCell('D6'),
    31,
    'ล็อต',
    [...lotOptions].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
  );
  populateFilterDropdown(
    ws,
    ws.getCell('E6'),
    32,
    'เบอร์ม้วน',
    [...rollOptions].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
  );
  populateFilterDropdown(ws, ws.getCell('F6'), 33, 'สถานะม้วน', ['พร้อมใช้', 'หมดแล้ว']);
  populateFilterDropdown(ws, ws.getCell('G6'), 34, 'ประเภทงาน', ['มี SO', 'ไม่มี SO']);
  populateFilterDropdown(
    ws,
    ws.getCell('H6'),
    35,
    'SO',
    [...soOptions].sort((a, b) => a.localeCompare(b, 'th', { numeric: true }))
  );

  // สูตรคำนวณผลลัพธ์ในตารางค้นหาแถว 6
  const criteria7 = [
    `R${firstDataRow}:R${searchEndRow},IF($A$6="ทั้งหมด",">=-1",$A$6)`,
    `S${firstDataRow}:S${searchEndRow},IF($C$6="ทั้งหมด","*","K:"&$C$6)`,
    `T${firstDataRow}:T${searchEndRow},IF($D$6="ทั้งหมด","*","K:"&$D$6)`,
    `U${firstDataRow}:U${searchEndRow},IF($E$6="ทั้งหมด","*","K:"&$E$6)`,
    `V${firstDataRow}:V${searchEndRow},IF($F$6="ทั้งหมด","*","K:"&$F$6)`,
    `W${firstDataRow}:W${searchEndRow},IF($G$6="ทั้งหมด","*","K:"&$G$6)`,
    `X${firstDataRow}:X${searchEndRow},IF($H$6="ทั้งหมด","*","K:"&$H$6)`,
  ].join(',');

  const rollCriteria5 = [
    `R${firstDataRow}:R${searchEndRow},IF($A$6="ทั้งหมด",">=-1",$A$6)`,
    `S${firstDataRow}:S${searchEndRow},IF($C$6="ทั้งหมด","*","K:"&$C$6)`,
    `T${firstDataRow}:T${searchEndRow},IF($D$6="ทั้งหมด","*","K:"&$D$6)`,
    `U${firstDataRow}:U${searchEndRow},IF($E$6="ทั้งหมด","*","K:"&$E$6)`,
    `V${firstDataRow}:V${searchEndRow},IF($F$6="ทั้งหมด","*","K:"&$F$6)`,
  ].join(',');

  ws.getCell('J6').value = fx(`SUMIFS(Z${firstDataRow}:Z${searchEndRow},${criteria7})`);
  styleSearchResultCell(ws.getCell('J6'), '#,##0.00', 'right');

  ws.getCell('K6').value = fx(`SUMIFS(AA${firstDataRow}:AA${searchEndRow},${criteria7})`);
  styleSearchResultCell(ws.getCell('K6'), '#,##0.00', 'right');

  ws.getCell('L6').value = fx(`SUMIFS(AB${firstDataRow}:AB${searchEndRow},${criteria7})`);
  styleSearchResultCell(ws.getCell('L6'), '#,##0.00', 'right');

  ws.getCell('M6').value = fx(`COUNTIFS(${criteria7})`);
  styleSearchResultCell(ws.getCell('M6'), '#,##0 "รายการ"', 'center');

  ws.getCell('N6').value = fx(`SUMIFS(Y${firstDataRow}:Y${searchEndRow},${rollCriteria5})`);
  styleSearchResultCell(ws.getCell('N6'), '#,##0.00', 'right');

  ws.getCell('O6').value = fx('IF(L6>0,K6/L6,0)');
  styleSearchResultCell(ws.getCell('O6'), '0.0%', 'center');
  applyCellBorder(ws.getCell('P6'), 'medium');

  autoFitColumns(ws);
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
    return String(a.productionDate || '').localeCompare(String(b.productionDate || ''));
  });

  const ws = workbook.addWorksheet('การผลิตประจำเดือน (แซนวิช)', {
    views: [{ state: 'frozen', ySplit: 8 }],
  });

  ws.mergeCells('A1:L1');
  const titleCell = ws.getCell('A1');
  titleCell.value = 'หลังคาเย็นสยาม ร่มเกล้า — รายงานการผลิตประจำเดือน PU Sandwich';
  titleCell.font = { name: 'Tahoma', size: 14, bold: true, color: { argb: 'FF065F46' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left' };
  ws.getRow(1).height = 28;

  ws.mergeCells('A2:L2');
  const subTitleCell = ws.getCell('A2');
  subTitleCell.value = `ช่วงเวลา: ${dateRangeText} | วันที่ออกรายงาน: ${todayLocalISO()} | จำนวน: ${sorted.length} รายการ`;
  subTitleCell.font = { name: 'Tahoma', size: 10, italic: true, color: { argb: 'FF64748B' } };
  ws.getRow(2).height = 20;

  ws.getRow(3).height = 8;

  // ตารางค้นหา / เลือกดูข้อมูลเฉพาะส่วน (แถว 4-6 แยกจากตารางหลัก)
  styleSearchBanner(
    ws,
    'A4:L4',
    '🔍 ตารางค้นหา / เลือกดูข้อมูล PU Sandwich (คลิกเลือกค่าในช่องสีเหลืองแถวที่ 6 เพื่อดูสรุปผลทันที)',
    '065F46'
  );

  ws.getRow(5).height = 24;
  ws.mergeCells('A5:B5');
  styleSearchLabelCell(ws.getCell('A5'), 'สีคอล์ย');
  styleSearchLabelCell(ws.getCell('C5'), 'ความหนา (มม.)');
  styleSearchLabelCell(ws.getCell('D5'), 'เบอร์คอล์ย');
  ws.mergeCells('E5:F5');
  styleSearchLabelCell(ws.getCell('E5'), 'เลขที่ SO / งาน');
  styleSearchLabelCell(ws.getCell('G5'), 'ความยาว SO รวม (ม.)', true);
  styleSearchLabelCell(ws.getCell('H5'), 'NG รวม (ม.)', true);
  styleSearchLabelCell(ws.getCell('I5'), 'น้ำหนักใช้รวม (กก.)', true);
  styleSearchLabelCell(ws.getCell('J5'), 'NG รวม (กก.)', true);
  ws.mergeCells('K5:L5');
  styleSearchLabelCell(ws.getCell('K5'), 'จำนวนรายการที่พบ', true);

  ws.getRow(6).height = 24;
  ws.mergeCells('A6:B6');
  ws.mergeCells('E6:F6');
  ws.mergeCells('K6:L6');
  ['A6', 'C6', 'D6', 'E6'].forEach((addr) => {
    styleSearchInputCell(ws.getCell(addr));
  });
  applyCellBorder(ws.getCell('B6'), 'medium');
  applyCellBorder(ws.getCell('F6'), 'medium');

  ws.getRow(7).height = 10;

  const headers = [
    'ลำดับ',
    'สีคอล์ย',
    'ความหนา (มม.)',
    'เบอร์คอล์ย',
    'เลขที่ SO / งาน',
    'วันที่ผลิต / เบิกใช้',
    'ความยาวตาม SO (ม.)',
    'NG เสีย (ม.)',
    'น้ำหนักใช้จริง (กก.)',
    'NG เสีย (กก.)',
    'ผู้บันทึก',
    'หมายเหตุ',
  ];

  const headerRow = ws.getRow(8);
  headerRow.values = headers;
  styleHeaderRow(headerRow, STYLES.headerBgEmerald);
  ws.autoFilter = 'A8:L8';

  const firstDataRow = 9;
  let rowIndex = 9;

  const colorOpts: string[] = [];
  const thickOpts: string[] = [];
  const coilOpts: string[] = [];
  const soOpts: string[] = [];

  sorted.forEach((rec, idx) => {
    const wUsed = Number(rec.weightUsed ?? Number(rec.weightBefore || 0) - Number(rec.weightAfter || 0));
    const soText = String(rec.soNumber || '').trim() || 'ไม่มี SO';
    const colorText = rec.coilColor || '-';
    const thickText = rec.thickness || '-';
    const coilText = rec.coilNumber || '-';

    colorOpts.push(colorText);
    thickOpts.push(thickText);
    coilOpts.push(coilText);
    soOpts.push(soText);

    const row = ws.getRow(rowIndex);
    row.values = [
      idx + 1,
      colorText,
      thickText,
      coilText,
      soText,
      String(rec.productionDate || rec.createdAt || '').slice(0, 10) || '-',
      Number(rec.soLengthMeters || 0),
      Number(rec.ngMeters || 0),
      wUsed,
      Number(rec.ngKg || 0),
      rec.recordedBy || '-',
      rec.notes || '-',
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
      if ([1, 2, 3, 4, 5, 6, 11].includes(colNumber)) {
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
      } else if ([7, 8, 9, 10].includes(colNumber)) {
        cell.alignment = { vertical: 'middle', horizontal: 'right' };
        cell.numFmt = '#,##0.00';
      } else {
        cell.alignment = { vertical: 'middle', horizontal: 'left' };
      }
    });

    // คอลัมน์ซ่อน N..Q สำหรับ COUNTIFS/SUMIFS ที่แม่นยำ
    ws.getCell(rowIndex, 14).value = `K:${colorText}`;
    ws.getCell(rowIndex, 15).value = `K:${thickText}`;
    ws.getCell(rowIndex, 16).value = `K:${coilText}`;
    ws.getCell(rowIndex, 17).value = `K:${soText}`;

    rowIndex++;
  });

  const searchEndRow = Math.max(firstDataRow, rowIndex - 1);

  if (sorted.length > 0) {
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
      fx(`SUBTOTAL(9,G${startRow}:G${endRow})`),
      fx(`SUBTOTAL(9,H${startRow}:H${endRow})`),
      fx(`SUBTOTAL(9,I${startRow}:I${endRow})`),
      fx(`SUBTOTAL(9,J${startRow}:J${endRow})`),
      '',
      '',
    ];
    ws.mergeCells(`A${rowIndex}:F${rowIndex}`);
    totalRow.height = 26;
    totalRow.eachCell((cell, colNumber) => {
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: `FF${STYLES.totalRowBg}` },
      };
      cell.font = { name: 'Tahoma', size: 10, bold: true, color: { argb: 'FF065F46' } };
      applyCellBorder(cell, 'medium');
      if ([7, 8, 9, 10].includes(colNumber)) {
        cell.alignment = { vertical: 'middle', horizontal: 'right' };
        cell.numFmt = '#,##0.00';
      } else if (colNumber === 1) {
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
      }
    });
  }

  for (let c = 14; c <= 17; c++) {
    ws.getColumn(c).hidden = true;
  }

  populateFilterDropdown(ws, ws.getCell('A6'), 19, 'สีคอล์ย', [...colorOpts].sort((a, b) => a.localeCompare(b, 'th')));
  populateFilterDropdown(
    ws,
    ws.getCell('C6'),
    20,
    'ความหนา',
    [...thickOpts].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
  );
  populateFilterDropdown(
    ws,
    ws.getCell('D6'),
    21,
    'เบอร์คอล์ย',
    [...coilOpts].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
  );
  populateFilterDropdown(
    ws,
    ws.getCell('E6'),
    22,
    'SO',
    [...soOpts].sort((a, b) => a.localeCompare(b, 'th', { numeric: true }))
  );

  const puCriteria = [
    `N${firstDataRow}:N${searchEndRow},IF($A$6="ทั้งหมด","*","K:"&$A$6)`,
    `O${firstDataRow}:O${searchEndRow},IF($C$6="ทั้งหมด","*","K:"&$C$6)`,
    `P${firstDataRow}:P${searchEndRow},IF($D$6="ทั้งหมด","*","K:"&$D$6)`,
    `Q${firstDataRow}:Q${searchEndRow},IF($E$6="ทั้งหมด","*","K:"&$E$6)`,
  ].join(',');

  ws.getCell('G6').value = fx(`SUMIFS(G${firstDataRow}:G${searchEndRow},${puCriteria})`);
  styleSearchResultCell(ws.getCell('G6'), '#,##0.00', 'right');

  ws.getCell('H6').value = fx(`SUMIFS(H${firstDataRow}:H${searchEndRow},${puCriteria})`);
  styleSearchResultCell(ws.getCell('H6'), '#,##0.00', 'right');

  ws.getCell('I6').value = fx(`SUMIFS(I${firstDataRow}:I${searchEndRow},${puCriteria})`);
  styleSearchResultCell(ws.getCell('I6'), '#,##0.00', 'right');

  ws.getCell('J6').value = fx(`SUMIFS(J${firstDataRow}:J${searchEndRow},${puCriteria})`);
  styleSearchResultCell(ws.getCell('J6'), '#,##0.00', 'right');

  ws.getCell('K6').value = fx(`COUNTIFS(${puCriteria})`);
  styleSearchResultCell(ws.getCell('K6'), '#,##0 "รายการ"', 'center');
  applyCellBorder(ws.getCell('L6'), 'medium');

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
    views: [{ state: 'frozen', ySplit: 8 }],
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

  // ตารางค้นหา / เลือกดูสต็อกไม่มีการเบิกใช้ (แถว 4-6 แยกจากตารางหลัก)
  styleSearchBanner(
    ws,
    'A4:M4',
    '🔍 ตารางค้นหา / เลือกดูสต็อกไม่มีการเบิกใช้ (คลิกเลือกค่าในช่องสีเหลืองแถวที่ 6 เพื่อดูสรุปผลทันที)',
    '1E40AF'
  );

  ws.getRow(5).height = 24;
  ws.mergeCells('A5:B5');
  styleSearchLabelCell(ws.getCell('A5'), 'หน้ากว้าง (มม.)');
  styleSearchLabelCell(ws.getCell('C5'), 'สเปกลอน');
  styleSearchLabelCell(ws.getCell('D5'), 'ลายท้อง');
  ws.mergeCells('E5:F5');
  styleSearchLabelCell(ws.getCell('E5'), 'ล็อต (Lot)');
  styleSearchLabelCell(ws.getCell('G5'), 'สถานะการเบิกใช้');
  styleSearchLabelCell(ws.getCell('H5'), 'เมตรเต็มรวม (ม.)', true);
  styleSearchLabelCell(ws.getCell('I5'), 'คงเหลือรวม (ม.)', true);
  styleSearchLabelCell(ws.getCell('J5'), 'ใช้ก่อนช่วงนี้ (ม.)', true);
  ws.mergeCells('K5:L5');
  styleSearchLabelCell(ws.getCell('K5'), 'สถานะสต๊อก');
  styleSearchLabelCell(ws.getCell('M5'), 'จำนวนม้วนที่พบ', true);

  ws.getRow(6).height = 24;
  ws.mergeCells('A6:B6');
  ws.mergeCells('E6:F6');
  ws.mergeCells('K6:L6');
  ['A6', 'C6', 'D6', 'E6', 'G6', 'K6'].forEach((addr) => {
    styleSearchInputCell(ws.getCell(addr));
  });
  applyCellBorder(ws.getCell('B6'), 'medium');
  applyCellBorder(ws.getCell('F6'), 'medium');
  applyCellBorder(ws.getCell('L6'), 'medium');

  ws.getRow(7).height = 10;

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

  const headerRow = ws.getRow(8);
  headerRow.values = headers;
  styleHeaderRow(headerRow, STYLES.headerBgBlue);
  ws.autoFilter = 'A8:M8';

  let rowIndex = 9;
  const firstDataRow = 9;

  const widthOpts: number[] = [];
  const specOpts: string[] = [];
  const patternOpts: string[] = [];
  const lotOpts: string[] = [];

  items.forEach((item, idx) => {
    const isCriticalLow = item.remainingMeters <= 50;
    const isLow = !isCriticalLow && item.remainingMeters <= 200;

    if (item.width > 0) widthOpts.push(item.width);
    if (item.spec && item.spec !== '-') specOpts.push(item.spec);
    if (item.pattern) patternOpts.push(item.pattern);
    if (item.lotNumber) lotOpts.push(item.lotNumber);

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

    // คอลัมน์ซ่อน O..T สำหรับสูตร COUNTIFS/SUMIFS
    ws.getCell(rowIndex, 15).value = Number(item.width) || 0;
    ws.getCell(rowIndex, 16).value = `K:${item.spec}`;
    ws.getCell(rowIndex, 17).value = `K:${item.pattern}`;
    ws.getCell(rowIndex, 18).value = `K:${item.lotNumber}`;
    ws.getCell(rowIndex, 19).value = `K:${item.usageStatusLabel}`;
    ws.getCell(rowIndex, 20).value = `K:${item.stockHealthLabel}`;

    rowIndex++;
  });

  const searchEndRow = Math.max(firstDataRow, rowIndex - 1);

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

  for (let c = 15; c <= 20; c++) {
    ws.getColumn(c).hidden = true;
  }

  populateFilterDropdown(
    ws,
    ws.getCell('A6'),
    22,
    'หน้ากว้าง',
    [...widthOpts].sort((a, b) => a - b),
    { isNumeric: true }
  );
  populateFilterDropdown(ws, ws.getCell('C6'), 23, 'สเปกลอน', [...specOpts]);
  populateFilterDropdown(
    ws,
    ws.getCell('D6'),
    24,
    'ลายท้อง',
    [...patternOpts].sort((a, b) => {
      const ra = getPatternSortRank(a);
      const rb = getPatternSortRank(b);
      return ra !== rb ? ra - rb : a.localeCompare(b, 'th');
    })
  );
  populateFilterDropdown(
    ws,
    ws.getCell('E6'),
    25,
    'ล็อต',
    [...lotOpts].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
  );
  populateFilterDropdown(ws, ws.getCell('G6'), 26, 'สถานะการเบิกใช้', [
    'ยังไม่เคยเบิกใช้ (ม้วนเต็ม)',
    'ไม่มีการเบิกใช้ในช่วงนี้',
  ]);
  populateFilterDropdown(ws, ws.getCell('K6'), 27, 'สถานะสต๊อก', [
    'พร้อมใช้',
    'เหลือน้อย (<=200 ม.)',
    'เหลือน้อยมาก (<=50 ม.)',
  ]);

  const unusedCriteria = [
    `O${firstDataRow}:O${searchEndRow},IF($A$6="ทั้งหมด",">=-1",$A$6)`,
    `P${firstDataRow}:P${searchEndRow},IF($C$6="ทั้งหมด","*","K:"&$C$6)`,
    `Q${firstDataRow}:Q${searchEndRow},IF($D$6="ทั้งหมด","*","K:"&$D$6)`,
    `R${firstDataRow}:R${searchEndRow},IF($E$6="ทั้งหมด","*","K:"&$E$6)`,
    `S${firstDataRow}:S${searchEndRow},IF($G$6="ทั้งหมด","*","K:"&$G$6)`,
    `T${firstDataRow}:T${searchEndRow},IF($K$6="ทั้งหมด","*","K:"&$K$6)`,
  ].join(',');

  ws.getCell('H6').value = fx(`SUMIFS(H${firstDataRow}:H${searchEndRow},${unusedCriteria})`);
  styleSearchResultCell(ws.getCell('H6'), '#,##0.00', 'right');

  ws.getCell('I6').value = fx(`SUMIFS(I${firstDataRow}:I${searchEndRow},${unusedCriteria})`);
  styleSearchResultCell(ws.getCell('I6'), '#,##0.00', 'right');

  ws.getCell('J6').value = fx(`SUMIFS(J${firstDataRow}:J${searchEndRow},${unusedCriteria})`);
  styleSearchResultCell(ws.getCell('J6'), '#,##0.00', 'right');

  ws.getCell('M6').value = fx(`COUNTIFS(${unusedCriteria})`);
  styleSearchResultCell(ws.getCell('M6'), '#,##0 "ลูก"', 'center');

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
