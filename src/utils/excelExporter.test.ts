import { describe, it, expect } from 'vitest';
import ExcelJS from 'exceljs';
import {
  buildMonthlyProductionRollGroups,
  buildMonthlyProductionFoilSheet,
  buildUnusedStockItems,
  buildUnusedStockSheet,
  buildExcelWorkbook,
  filterRecordsByDate,
  PATTERN_SORT_ORDER,
} from './excelExporter';
import type { FoilRoll, StockCutRecord, PuSandwichCutRecord } from '../types';

function makeRoll(partial: Partial<FoilRoll> & { id: string }): FoilRoll {
  return {
    lotNumber: 'LOT1',
    rollNumber: '01',
    width: 850,
    pattern: 'ท้องขาวเรียบ',
    totalMeters: 1000,
    remainingMeters: 500,
    usedMeters: 480,
    ngMeters: 20,
    dateReceived: '2026-11-01',
    status: 'active',
    createdAt: '2026-11-01T08:00:00Z',
    ...partial,
  };
}

function makeRec(partial: Partial<StockCutRecord> & { id: string; foilId: string }): StockCutRecord {
  return {
    lotNumber: 'LOT1',
    rollNumber: '01',
    width: 850,
    pattern: 'ท้องขาวเรียบ',
    soNumber: 'so6911001',
    cutType: 'so',
    cutStatus: 'completed',
    usedMeters: 100,
    ngMeters: 5,
    totalDeducted: 105,
    remainingBefore: 1000,
    remainingAfter: 895,
    usageDate: '2026-11-05',
    recordedDate: '2026-11-05',
    recordedBy: 'ช่างเอ',
    createdAt: '2026-11-05T09:00:00Z',
    ...partial,
  };
}

describe('buildMonthlyProductionRollGroups', () => {
  it('เรียงลำดับลูกตาม หน้ากว้าง -> ท้อง -> ล็อต -> เบอร์ และเรียงการใช้งานในลูกตามวันที่เบิกใช้', () => {
    const rolls: FoilRoll[] = [
      makeRoll({ id: 'r_900', width: 900, pattern: 'ท้องลายไม้', lotNumber: 'A1', rollNumber: '01', remainingMeters: 300 }),
      makeRoll({ id: 'r_850_b2', width: 850, pattern: 'ท้องขาวเรียบ', lotNumber: 'L2', rollNumber: '10', remainingMeters: 400 }),
      makeRoll({ id: 'r_850_b1', width: 850, pattern: 'ท้องขาวเรียบ', lotNumber: 'L2', rollNumber: '02', remainingMeters: 600 }),
      makeRoll({ id: 'r_850_pat2', width: 850, pattern: 'ท้องฟ้า', lotNumber: 'L1', rollNumber: '01', remainingMeters: 700 }),
      makeRoll({ id: 'r_830', width: 830, pattern: 'ท้องเงินเรียบ', lotNumber: 'L9', rollNumber: '05', remainingMeters: 250 }),
    ];

    const records: StockCutRecord[] = [
      makeRec({ id: 'c1', foilId: 'r_900', width: 900, pattern: 'ท้องลายไม้', lotNumber: 'A1', rollNumber: '01', soNumber: 'so6911090', usageDate: '2026-11-12', usedMeters: 200, ngMeters: 10, totalDeducted: 210 }),
      makeRec({ id: 'c2', foilId: 'r_850_b2', width: 850, pattern: 'ท้องขาวเรียบ', lotNumber: 'L2', rollNumber: '10', soNumber: 'so6911020', usageDate: '2026-11-10', usedMeters: 150, ngMeters: 0, totalDeducted: 150 }),
      makeRec({ id: 'c3', foilId: 'r_850_b1', width: 850, pattern: 'ท้องขาวเรียบ', lotNumber: 'L2', rollNumber: '02', soNumber: 'so6911015', usageDate: '2026-11-18', usedMeters: 80, ngMeters: 4, totalDeducted: 84 }),
      makeRec({ id: 'c4', foilId: 'r_850_b1', width: 850, pattern: 'ท้องขาวเรียบ', lotNumber: 'L2', rollNumber: '02', cutType: 'non_so', soNumber: '', nonSoReason: 'ทดสอบเครื่อง', usageDate: '2026-11-04', usedMeters: 15, ngMeters: 2, totalDeducted: 17 }),
      makeRec({ id: 'c5', foilId: 'r_850_pat2', width: 850, pattern: 'ท้องฟ้า', lotNumber: 'L1', rollNumber: '01', soNumber: 'so6911005', usageDate: '2026-11-02', usedMeters: 50, ngMeters: 3, totalDeducted: 53 }),
      makeRec({ id: 'c6', foilId: 'r_830', width: 830, pattern: 'ท้องเงินเรียบ', lotNumber: 'L9', rollNumber: '05', soNumber: 'ed6911001', usageDate: '2026-11-01', usedMeters: 120, ngMeters: 6, totalDeducted: 126 }),
    ];

    const groups = buildMonthlyProductionRollGroups(rolls, records);

    expect(groups.map((g) => g.rollId)).toEqual([
      'r_830',       // width 830
      'r_850_b1',    // width 850, 'ท้องขาวเรียบ' < 'ท้องฟ้า', lot L2, roll #02 < #10
      'r_850_b2',    // width 850, 'ท้องขาวเรียบ', lot L2, roll #10
      'r_850_pat2',  // width 850, 'ท้องฟ้า'
      'r_900',       // width 900
    ]);

    const r850b1 = groups[1];
    expect(r850b1.usages).toHaveLength(2);
    // วันที่เบิก 2026-11-04 (ไม่มี SO) ต้องมาก่อน 2026-11-18 (มี SO)
    expect(r850b1.usages[0]).toMatchObject({
      hasSO: false,
      workTypeLabel: 'ไม่มี SO',
      soLabel: 'ไม่มี SO (ทดสอบเครื่อง)',
      usageDate: '2026-11-04',
      usedMeters: 15,
      ngMeters: 2,
      totalDeducted: 17,
    });
    expect(r850b1.usages[1]).toMatchObject({
      hasSO: true,
      workTypeLabel: 'มี SO',
      soLabel: 'so6911015',
      usageDate: '2026-11-18',
      usedMeters: 80,
      ngMeters: 4,
      totalDeducted: 84,
    });
    expect(r850b1.totalUsedMeters).toBe(95);
    expect(r850b1.totalNgMeters).toBe(6);
    expect(r850b1.currentRemaining).toBe(600);
  });

  it('กรองรายการจอง (reserved), ยกเลิก (cancelled), และคืนยอดนับสต๊อกติดลบออก', () => {
    const rolls = [makeRoll({ id: 'r1' })];
    const records: StockCutRecord[] = [
      makeRec({ id: 'ok', foilId: 'r1', soNumber: 'so6911111', usedMeters: 50, ngMeters: 5, totalDeducted: 55 }),
      makeRec({ id: 'res', foilId: 'r1', cutStatus: 'reserved', soNumber: 'so6911222', usedMeters: 40, ngMeters: 0, totalDeducted: 40 }),
      makeRec({ id: 'can', foilId: 'r1', cutStatus: 'cancelled', soNumber: 'so6911333', usedMeters: 30, ngMeters: 0, totalDeducted: 30 }),
      makeRec({ id: 'cc_neg', foilId: 'r1', soNumber: 'นับสต๊อก 11/69', usedMeters: 0, ngMeters: 0, totalDeducted: -25 }),
    ];

    const groups = buildMonthlyProductionRollGroups(rolls, records);
    expect(groups).toHaveLength(1);
    expect(groups[0].usages).toHaveLength(1);
    expect(groups[0].usages[0].soLabel).toBe('so6911111');
  });

  it('ผสานเซลล์ หน้ากว้าง ท้อง ล็อต เบอร์ ยอดยกมา และคงเหลือ เมื่อลูกมีมากกว่า 1 แถว และไม่ผสานเมื่อมี 1 แถว', () => {
    const rolls: FoilRoll[] = [
      makeRoll({ id: 'multi', width: 830, pattern: 'กลีบบัว', lotNumber: 'VIP36', rollNumber: '02', totalMeters: 1500, remainingMeters: 200, dateReceived: '2026-10-15' }),
      makeRoll({ id: 'single', width: 850, pattern: 'ขาว', lotNumber: '69-09167', rollNumber: '05', totalMeters: 1000, remainingMeters: 500, dateReceived: '2026-11-02' }),
    ];
    const priorAndMonthRecords: StockCutRecord[] = [
      makeRec({ id: 'prev1', foilId: 'multi', width: 830, pattern: 'กลีบบัว', lotNumber: 'VIP36', rollNumber: '02', soNumber: 'so6910099', usageDate: '2026-10-20', usedMeters: 280, ngMeters: 20, totalDeducted: 300, remainingBefore: 1500, remainingAfter: 1200 }),
      makeRec({ id: 'm1', foilId: 'multi', width: 830, pattern: 'กลีบบัว', lotNumber: 'VIP36', rollNumber: '02', soNumber: 'so6911001', usageDate: '2026-11-01', usedMeters: 100, ngMeters: 0, totalDeducted: 100, remainingBefore: 1200, remainingAfter: 1100 }),
      makeRec({ id: 'm2', foilId: 'multi', width: 830, pattern: 'กลีบบัว', lotNumber: 'VIP36', rollNumber: '02', soNumber: 'so6911002', usageDate: '2026-11-02', usedMeters: 150, ngMeters: 0, totalDeducted: 150, remainingBefore: 1100, remainingAfter: 950 }),
      makeRec({ id: 's1', foilId: 'single', width: 850, pattern: 'ขาว', lotNumber: '69-09167', rollNumber: '05', soNumber: 'so6911003', usageDate: '2026-11-03', usedMeters: 500, ngMeters: 0, totalDeducted: 500, remainingBefore: 1000, remainingAfter: 500 }),
    ];
    const novRecords = priorAndMonthRecords.filter((r) => r.usageDate >= '2026-11-01');

    const wb = new ExcelJS.Workbook();
    buildMonthlyProductionFoilSheet(wb, rolls, novRecords, '2026-11-01 ถึง 2026-11-30', {
      startDate: '2026-11-01',
      allRecords: priorAndMonthRecords,
    });
    const ws = wb.getWorksheet('การผลิตประจำเดือน (ฟอยล์)')!;

    // Top Search/Filter Panel removed: table header starts directly at row 4, data starts at row 5
    expect(ws.getCell('A4').value).toBe('ลำดับลูก');
    expect(ws.getCell('A4').dataValidation).toBeUndefined();
    expect(ws.getColumn(18).hidden).toBeFalsy();

    // Header F4 is ยอดยกมาจากเดือนก่อน (ม.) right before ประเภทงาน / เลขที่ SO
    expect(ws.getCell('F4').value).toBe('ยอดยกมาจากเดือนก่อน (ม.)');
    expect(ws.getCell('G4').value).toBe('ประเภทงาน');
    expect(ws.getCell('H4').value).toBe('เลขที่ SO / งานที่ใช้');

    // Roll 1 (multi) carried forward from Oct: 1500 - 300 = 1200 (starts at row 5)
    expect(ws.getCell('F5').value).toBe(1200);
    // Roll 2 (single) received in Nov (2026-11-02) with no prior cuts: carried forward = 0 (at row 8)
    expect(ws.getCell('F8').value).toBe(0);

    // Roll 1 (2 rows: rows 5-6) -> merged vertically on A, B, C, D, E, F, N
    ['A', 'B', 'C', 'D', 'E', 'F', 'N'].forEach((col) => {
      const top = ws.getCell(`${col}5`);
      const bottom = ws.getCell(`${col}6`);
      expect(top.isMerged).toBe(true);
      expect(bottom.isMerged).toBe(true);
      expect(bottom.master.address).toBe(`${col}5`);
    });
    // Subtotal row 7 merged horizontally A7:G7
    expect(ws.getCell('A7').isMerged).toBe(true);
    expect(ws.getCell('G7').master.address).toBe('A7');
    expect((ws.getCell('J7').value as { formula?: string })?.formula).toBe('SUBTOTAL(9,J5:J6)');

    // Roll 2 (1 row: row 8) -> NO vertical merge on A8/B8/C8/D8/E8/F8/N8
    ['A', 'B', 'C', 'D', 'E', 'F', 'N'].forEach((col) => {
      expect(ws.getCell(`${col}8`).isMerged).toBe(false);
    });

    // Column A stays compact (not stretched by A1:P1 title merge)
    expect((ws.getColumn(1).width || 0)).toBeLessThanOrEqual(20);
  });

  it('คำนวณยอดยกมาจากเดือนก่อนหน้าถูกต้องทั้งกรณีตัดเดือนก่อน, ลูกเก่าเพิ่งตัดเดือนนี้ และลูกใหม่รับเข้าเดือนนี้', () => {
    const rolls: FoilRoll[] = [
      makeRoll({ id: 'r_prev', lotNumber: 'L1', rollNumber: '01', totalMeters: 2000, dateReceived: '2026-10-05', remainingMeters: 900 }),
      makeRoll({ id: 'r_old_untouched', lotNumber: 'L1', rollNumber: '02', totalMeters: 1800, dateReceived: '2026-10-20', remainingMeters: 1500 }),
      makeRoll({ id: 'r_new', lotNumber: 'L1', rollNumber: '03', totalMeters: 2000, dateReceived: '2026-11-04', remainingMeters: 1600 }),
    ];
    const allRecords: StockCutRecord[] = [
      makeRec({ id: 'c_oct', foilId: 'r_prev', rollNumber: '01', usageDate: '2026-10-18', usedMeters: 680, ngMeters: 20, totalDeducted: 700, remainingBefore: 2000, remainingAfter: 1300 }),
      makeRec({ id: 'c_nov1', foilId: 'r_prev', rollNumber: '01', usageDate: '2026-11-05', usedMeters: 390, ngMeters: 10, totalDeducted: 400, remainingBefore: 1300, remainingAfter: 900 }),
      makeRec({ id: 'c_nov2', foilId: 'r_old_untouched', rollNumber: '02', usageDate: '2026-11-07', usedMeters: 300, ngMeters: 0, totalDeducted: 300, remainingBefore: 1800, remainingAfter: 1500 }),
      makeRec({ id: 'c_nov3', foilId: 'r_new', rollNumber: '03', usageDate: '2026-11-10', usedMeters: 400, ngMeters: 0, totalDeducted: 400, remainingBefore: 2000, remainingAfter: 1600 }),
    ];

    const novOnly = allRecords.filter((r) => r.usageDate >= '2026-11-01');
    const groups = buildMonthlyProductionRollGroups(rolls, novOnly, {
      startDate: '2026-11-01',
      allRecords,
    });

    expect(groups.find((g) => g.rollId === 'r_prev')).toMatchObject({
      carriedForwardMeters: 1300,
      receivedInPeriod: false,
    });
    expect(groups.find((g) => g.rollId === 'r_old_untouched')).toMatchObject({
      carriedForwardMeters: 1800,
      receivedInPeriod: false,
    });
    expect(groups.find((g) => g.rollId === 'r_new')).toMatchObject({
      carriedForwardMeters: 0,
      receivedInPeriod: true,
    });
  });

  it('ไฮไลท์สีลูกที่หมดแล้ว (ทั้งติ๊กเป็น 0 และหมดม้วน) และแสดงข้อความว่า "หมดแล้ว"', () => {
    const rolls: FoilRoll[] = [
      makeRoll({ id: 'r_zeroed', width: 830, pattern: 'ขาว', lotNumber: 'L1', rollNumber: '01', remainingMeters: 0, isZeroedOut: true, status: 'depleted' }),
      makeRoll({ id: 'r_active', width: 830, pattern: 'ขาว', lotNumber: 'L1', rollNumber: '02', remainingMeters: 450, isZeroedOut: false, status: 'active' }),
    ];
    const records: StockCutRecord[] = [
      makeRec({ id: 'c1', foilId: 'r_zeroed', width: 830, pattern: 'ขาว', lotNumber: 'L1', rollNumber: '01', usageDate: '2026-11-05' }),
      makeRec({ id: 'c2', foilId: 'r_active', width: 830, pattern: 'ขาว', lotNumber: 'L1', rollNumber: '02', usageDate: '2026-11-06' }),
    ];

    const wb = new ExcelJS.Workbook();
    buildMonthlyProductionFoilSheet(wb, rolls, records, '2026-11-01 ถึง 2026-11-30');
    const ws = wb.getWorksheet('การผลิตประจำเดือน (ฟอยล์)')!;

    // Roll 1 (r_zeroed): row 5 data, row 6 subtotal
    expect((ws.getCell('A5').fill as ExcelJS.FillPattern)?.fgColor?.argb).toBe('FFFEE2E2');
    expect((ws.getCell('P6').fill as ExcelJS.FillPattern)?.fgColor?.argb).toBe('FFFECACA');
    expect(ws.getCell('P6').value).toBe('หมดแล้ว');

    // Roll 2 (r_active): row 7 data, row 8 subtotal
    expect(ws.getCell('P8').value).toBe('พร้อมใช้');
    expect((ws.getCell('P8').fill as ExcelJS.FillPattern)?.fgColor?.argb).toBe('FFE2E8F0');
  });

  it('เรียงลำดับหน้ากว้างน้อยไปมาก และลายท้องตามลำดับ ขาว -> ดำ -> ไม้อ่อน -> ไม้เข้ม -> เทา -> กลีบบัว', () => {
    expect(PATTERN_SORT_ORDER).toEqual(['ขาว', 'ดำ', 'ไม้อ่อน', 'ไม้เข้ม', 'เทา', 'กลีบบัว']);

    const rolls: FoilRoll[] = [
      makeRoll({ id: 'r_pink', width: 850, pattern: 'กลีบบัว', lotNumber: 'L1', rollNumber: '01' }),
      makeRoll({ id: 'r_gray', width: 850, pattern: 'เทา', lotNumber: 'L1', rollNumber: '01' }),
      makeRoll({ id: 'r_darkwood', width: 850, pattern: 'ไม้เข้ม', lotNumber: 'L1', rollNumber: '01' }),
      makeRoll({ id: 'r_lightwood', width: 850, pattern: 'ไม้อ่อน', lotNumber: 'L1', rollNumber: '01' }),
      makeRoll({ id: 'r_black', width: 850, pattern: 'ดำ', lotNumber: 'L1', rollNumber: '01' }),
      makeRoll({ id: 'r_white', width: 850, pattern: 'ขาว', lotNumber: 'L1', rollNumber: '01' }),
      makeRoll({ id: 'r_830_pink', width: 830, pattern: 'กลีบบัว', lotNumber: 'L1', rollNumber: '01' }),
      makeRoll({ id: 'r_880_white', width: 880, pattern: 'ขาว', lotNumber: 'L1', rollNumber: '01' }),
    ];

    const records: StockCutRecord[] = rolls.map((r, i) =>
      makeRec({
        id: `c_${i}`,
        foilId: r.id,
        width: r.width,
        pattern: r.pattern,
        lotNumber: r.lotNumber,
        rollNumber: r.rollNumber,
      })
    );

    const groups = buildMonthlyProductionRollGroups(rolls, records);
    expect(groups.map((g) => g.rollId)).toEqual([
      'r_830_pink',
      'r_white',
      'r_black',
      'r_lightwood',
      'r_darkwood',
      'r_gray',
      'r_pink',
      'r_880_white',
    ]);
  });
});

describe('buildUnusedStockItems & buildExcelWorkbook', () => {
  it('คัดกรองสต็อกไม่มีการเบิกใช้ถูกต้อง และเรียงตามหน้ากว้างน้อย->มาก และลายท้องมาตรฐาน', () => {
    const rolls: FoilRoll[] = [
      makeRoll({ id: 'u_pink', width: 850, pattern: 'กลีบบัว', lotNumber: 'L1', rollNumber: '01', totalMeters: 2000, remainingMeters: 2000, dateReceived: '2026-11-01' }),
      makeRoll({ id: 'u_white', width: 850, pattern: 'ขาว', lotNumber: 'L1', rollNumber: '02', totalMeters: 2000, remainingMeters: 1200, dateReceived: '2026-10-15' }),
      makeRoll({ id: 'u_830_black', width: 830, pattern: 'ดำ', lotNumber: 'L1', rollNumber: '01', totalMeters: 1500, remainingMeters: 1500, dateReceived: '2026-11-05' }),
      makeRoll({ id: 'used_in_month', width: 850, pattern: 'เทา', lotNumber: 'L2', rollNumber: '01', totalMeters: 2000, remainingMeters: 800, dateReceived: '2026-10-01' }),
      makeRoll({ id: 'depleted_roll', width: 830, pattern: 'ขาว', lotNumber: 'L3', rollNumber: '01', totalMeters: 2000, remainingMeters: 0, status: 'depleted', isZeroedOut: true, dateReceived: '2026-10-01' }),
      makeRoll({ id: 'future_roll', width: 830, pattern: 'ขาว', lotNumber: 'L4', rollNumber: '01', totalMeters: 2000, remainingMeters: 2000, dateReceived: '2026-12-05' }),
    ];

    const allRecords: StockCutRecord[] = [
      makeRec({ id: 'prev_cut', foilId: 'u_white', width: 850, pattern: 'ขาว', lotNumber: 'L1', rollNumber: '02', usageDate: '2026-10-20', usedMeters: 800, ngMeters: 0, totalDeducted: 800 }),
      makeRec({ id: 'nov_cut', foilId: 'used_in_month', width: 850, pattern: 'เทา', lotNumber: 'L2', rollNumber: '01', usageDate: '2026-11-12', usedMeters: 200, ngMeters: 0, totalDeducted: 200 }),
    ];
    const novRecords = allRecords.filter((r) => r.usageDate >= '2026-11-01' && r.usageDate <= '2026-11-30');

    const unused = buildUnusedStockItems(rolls, novRecords, {
      endDate: '2026-11-30',
      allRecords,
    });

    expect(unused.map((u) => u.rollId)).toEqual(['u_830_black', 'u_white', 'u_pink']);
    expect(unused[0].usageStatusLabel).toBe('ยังไม่เคยเบิกใช้ (ม้วนเต็ม)');
    expect(unused[1].usageStatusLabel).toBe('ไม่มีการเบิกใช้ในช่วงนี้');
    expect(unused[1].usedPriorMeters).toBe(800);

    const wb = new ExcelJS.Workbook();
    buildUnusedStockSheet(wb, rolls, novRecords, '2026-11-01 ถึง 2026-11-30', {
      endDate: '2026-11-30',
      allRecords,
    });
    const ws = wb.getWorksheet('สต็อกไม่มีการเบิกใช้')!;
    expect(ws).toBeDefined();
    expect(ws.autoFilter).toBe('A4:M4');
    expect(ws.getCell('A4').value).toBe('ลำดับ');
    expect(ws.getCell('A4').dataValidation).toBeUndefined();
    expect(ws.getCell('D5').value).toBe('ดำ');
    expect(ws.getCell('D6').value).toBe('ขาว');
    expect(ws.getCell('D7').value).toBe('กลีบบัว');
  });

  it('สร้างชีทฉบับสมบูรณ์ (all_master) เฉพาะ สต็อกไม่มีการเบิกใช้ และ การผลิตประจำเดือน ไม่มีชีทบัญชี/จัดซื้อ', () => {
    const rolls: FoilRoll[] = [
      makeRoll({ id: 'u1', width: 830, pattern: 'ขาว', remainingMeters: 1000 }),
      makeRoll({ id: 'm1', width: 850, pattern: 'ดำ', remainingMeters: 500 }),
    ];
    const records: StockCutRecord[] = [
      makeRec({ id: 'c1', foilId: 'm1', width: 850, pattern: 'ดำ', usageDate: '2026-11-10' }),
    ];
    const puRecords: PuSandwichCutRecord[] = [
      {
        id: 'pu1',
        soNumber: 'so6911888',
        coilNumber: 'C01',
        coilColor: 'ขาว',
        thickness: '0.40',
        steelOrigin: 'เหล็กนอก',
        soLengthMeters: 120,
        weightBefore: 500,
        weightAfter: 350,
        weightUsed: 150,
        ngMeters: 2,
        ngKg: 3,
        productionDate: '2026-11-10',
        recordedBy: 'ช่างบี',
        createdAt: '2026-11-10T08:00:00Z',
      },
    ];

    const masterAll = buildExcelWorkbook({
      reportType: 'all_master',
      materialFilter: 'all',
      dateRange: { startDate: '2026-11-01', endDate: '2026-11-30' },
      rolls,
      records,
      puRecords,
    });
    expect(masterAll.workbook.worksheets.map((s) => s.name)).toEqual([
      'สต็อกไม่มีการเบิกใช้',
      'การผลิตประจำเดือน (ฟอยล์)',
      'การผลิตประจำเดือน (แซนวิช)',
    ]);

    const unusedOnly = buildExcelWorkbook({
      reportType: 'unused_stock',
      materialFilter: 'all',
      dateRange: { startDate: '2026-11-01', endDate: '2026-11-30' },
      rolls,
      records,
      puRecords,
    });
    expect(unusedOnly.workbook.worksheets.map((s) => s.name)).toEqual([
      'สต็อกไม่มีการเบิกใช้',
    ]);

    const puOnly = buildExcelWorkbook({
      reportType: 'pu_sandwich',
      dateRange: { startDate: '2026-11-01', endDate: '2026-11-30' },
      rolls,
      records,
      puRecords: [
        ...puRecords,
        {
          ...puRecords[0],
          id: 'pu2',
          soNumber: 'so6911999',
          steelOrigin: 'อื่นๆ',
          customSteelOrigin: 'เหล็กพิเศษ',
          weightBefore: 800,
          weightAfter: 620,
          weightUsed: 180,
          soLengthMeters: 200,
          ngMeters: 0,
          ngKg: 0,
          recordedBy: 'ช่างซี',
          notes: 'ทดสอบงานเร่ง',
        },
      ],
    });
    expect(puOnly.workbook.worksheets.map((s) => s.name)).toEqual([
      'การผลิตประจำเดือน (แซนวิช)',
    ]);
    expect(puOnly.filename).toContain('PU_Sandwich');
    const puWs = puOnly.workbook.getWorksheet('การผลิตประจำเดือน (แซนวิช)')!;
    expect(puWs.autoFilter).toBe('A4:O4');
    expect(puWs.getCell('A4').value).toBe('ลำดับ');
    expect(puWs.getCell('E4').value).toBe('ชนิดเหล็ก');
    expect(puWs.getCell('I4').value).toBe('น้ำหนักก่อนใช้ (กก.)');
    expect(puWs.getCell('J4').value).toBe('น้ำหนักหลังใช้ (กก.)');
    expect(puWs.getCell('K4').value).toBe('น้ำหนักใช้จริง (กก.)');
    expect(puWs.getCell('A4').dataValidation).toBeUndefined();
    expect((puWs.getCell('A5').fill as ExcelJS.FillPattern)?.fgColor?.argb).toBe('FFFFFFFF');
    expect((puWs.getCell('A6').fill as ExcelJS.FillPattern)?.fgColor?.argb).toBe('FFF1F5F9');

    // Verify detail row values for PU Sandwich
    expect(puWs.getCell('E5').value).toBe('เหล็กนอก');
    expect(puWs.getCell('F5').value).toBe('so6911888');
    expect(puWs.getCell('H5').value).toBe(120);
    expect(puWs.getCell('I5').value).toBe(500);
    expect(puWs.getCell('J5').value).toBe(350);
    expect(puWs.getCell('K5').value).toBe(150);
    expect(puWs.getCell('L5').value).toBe(2);
    expect(puWs.getCell('M5').value).toBe(3);

    expect(puWs.getCell('E6').value).toBe('อื่นๆ (เหล็กพิเศษ)');
    expect(puWs.getCell('F6').value).toBe('so6911999');
    expect(puWs.getCell('O6').value).toBe('ทดสอบงานเร่ง');

    // Grand total row 7
    expect((puWs.getCell('H7').value as { formula?: string })?.formula).toBe('SUBTOTAL(9,H5:H6)');
    expect((puWs.getCell('K7').value as { formula?: string })?.formula).toBe('SUBTOTAL(9,K5:K6)');

    // Steel origin summary table starting at row 9
    expect(puWs.getCell('A9').value).toBe('สรุปตามชนิดเหล็ก');
    expect(puWs.getCell('A10').value).toBe('เหล็กนอก');
    expect(puWs.getCell('A11').value).toBe('อื่นๆ');
  });

  it('จัดการกรณีช่วงวันที่ไม่มีรายการ PU Sandwich และแปลงวันที่รูปแบบ พ.ศ. / DD-MM-YYYY / createdAt ได้ถูกต้อง', () => {
    const sample: PuSandwichCutRecord[] = [
      {
        id: 'pu_be',
        soNumber: 'so6912001',
        coilNumber: 'C10',
        coilColor: 'ขาว',
        thickness: '0.35',
        steelOrigin: 'เหล็กนอก',
        weightBefore: 1000,
        weightAfter: 800,
        weightUsed: 200,
        soLengthMeters: 220,
        productionDate: '2569-12-02',
        createdAt: '2026-12-02T09:00:00Z',
      },
      {
        id: 'pu_dmy',
        soNumber: 'so6912002',
        coilNumber: 'C11',
        coilColor: 'เทา',
        thickness: '0.40',
        steelOrigin: 'เหล็กBlue Scope',
        weightBefore: 900,
        weightAfter: 750,
        weightUsed: 150,
        soLengthMeters: 160,
        productionDate: '03/12/2026',
        createdAt: '2026-12-03T10:00:00Z',
      },
      {
        id: 'pu_created_fallback',
        soNumber: 'so6911009',
        coilNumber: 'C12',
        coilColor: 'ดำ',
        thickness: '0.35',
        steelOrigin: 'เหล็กนอก',
        weightBefore: 700,
        weightAfter: 600,
        weightUsed: 100,
        soLengthMeters: 100,
        productionDate: '',
        createdAt: '2026-11-28T08:00:00Z',
      },
    ];

    const decFiltered = filterRecordsByDate(sample, '2026-12-01', '2026-12-31');
    expect(decFiltered.map((r) => r.id)).toEqual(['pu_be', 'pu_dmy']);

    const emptyPu = buildExcelWorkbook({
      reportType: 'pu_sandwich',
      dateRange: { startDate: '2026-12-01', endDate: '2026-12-03' },
      rolls: [],
      records: [],
      puRecords: [],
    });
    const emptyWs = emptyPu.workbook.getWorksheet('การผลิตประจำเดือน (แซนวิช)')!;
    expect(String(emptyWs.getCell('A5').value || '')).toContain('ไม่พบรายการผลิต PU Sandwich ในช่วงเวลาที่เลือก');
  });

  it('แสดงสลับเฉดสีแถวในตารางฟอยล์ให้ง่ายต่อการอ่านแถวยาวทั้งคอลัมน์รายละเอียด และสร้างไฟล์ xlsx สำเร็จ', async () => {
    const rolls: FoilRoll[] = [
      makeRoll({ id: 'r1', width: 830, pattern: 'ขาว', lotNumber: 'L1', rollNumber: '01', remainingMeters: 500 }),
    ];
    const records: StockCutRecord[] = [
      makeRec({ id: 'c1', foilId: 'r1', width: 830, pattern: 'ขาว', lotNumber: 'L1', rollNumber: '01', soNumber: 'so1', usageDate: '2026-11-01' }),
      makeRec({ id: 'c2', foilId: 'r1', width: 830, pattern: 'ขาว', lotNumber: 'L1', rollNumber: '01', soNumber: 'so2', usageDate: '2026-11-02' }),
      makeRec({ id: 'c3', foilId: 'r1', width: 830, pattern: 'ขาว', lotNumber: 'L1', rollNumber: '01', soNumber: 'so3', usageDate: '2026-11-03' }),
    ];

    const wb = new ExcelJS.Workbook();
    buildMonthlyProductionFoilSheet(wb, rolls, records, '2026-11-01 ถึง 2026-11-30');
    const ws = wb.getWorksheet('การผลิตประจำเดือน (ฟอยล์)')!;

    // Row 5 (even) -> white FFFFFFFF, Row 6 (odd) -> Slate-100 FFF1F5F9, Row 7 (even) -> white FFFFFFFF
    expect((ws.getCell('H5').fill as ExcelJS.FillPattern)?.fgColor?.argb).toBe('FFFFFFFF');
    expect((ws.getCell('H6').fill as ExcelJS.FillPattern)?.fgColor?.argb).toBe('FFF1F5F9');
    expect((ws.getCell('P6').fill as ExcelJS.FillPattern)?.fgColor?.argb).toBe('FFF1F5F9');
    expect((ws.getCell('H7').fill as ExcelJS.FillPattern)?.fgColor?.argb).toBe('FFFFFFFF');

    const buf = await wb.xlsx.writeBuffer();
    expect(buf.byteLength).toBeGreaterThan(1000);
  });
});

