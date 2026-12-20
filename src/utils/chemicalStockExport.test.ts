import { describe, it, expect } from 'vitest';
import {
  buildChemicalStockExportData,
  formatChemicalStockCSV,
  formatChemicalStockTSV,
} from './chemicalStockExport';
import type { PuSandwichCutRecord, StockCutRecord } from '../types';

function makeFoilCut(
  partial: Partial<StockCutRecord> & { id: string }
): StockCutRecord {
  return {
    foilId: 'roll_1',
    lotNumber: 'LOT-A',
    rollNumber: '01',
    width: 850,
    pattern: 'ขาว',
    soNumber: 'so6912001',
    cutType: 'so',
    cutStatus: 'completed',
    usedMeters: 100,
    ngMeters: 5,
    totalDeducted: 105,
    remainingBefore: 1000,
    remainingAfter: 895,
    usageDate: '2026-12-15',
    recordedDate: '2026-12-15',
    recordedBy: 'ช่างเอ',
    createdAt: '2026-12-15T08:00:00Z',
    ...partial,
  };
}

function makePuCut(
  partial: Partial<PuSandwichCutRecord> & { id: string }
): PuSandwichCutRecord {
  return {
    soNumber: 'so6912002',
    productionDate: '2026-12-15',
    coilColor: 'ขาว',
    thickness: '0.40',
    coilNumber: 'C01',
    weightBefore: 500,
    weightAfter: 350,
    steelOrigin: 'เหล็กนอก',
    weightUsed: 150,
    soLengthMeters: 180,
    ngMeters: 4,
    ngKg: 6,
    recordedBy: 'ช่างบี',
    createdAt: '2026-12-15T09:00:00Z',
    ...partial,
  };
}

describe('buildChemicalStockExportData & CSV export', () => {
  it('รวมยอดผลิตเฉพาะวันที่เลือก (SO และเมตร ไม่รวมท้อง) และกรอง reserved/cancelled/cycle count ออก', () => {
    const records: StockCutRecord[] = [
      makeFoilCut({
        id: 'c1',
        soNumber: 'so6912578',
        pattern: 'ขาว',
        usedMeters: 120.5,
        ngMeters: 5,
        usageDate: '2026-12-15',
      }),
      makeFoilCut({
        id: 'c2',
        soNumber: 'SO6912578',
        pattern: 'ดำ',
        rollNumber: '02',
        usedMeters: 79.5,
        ngMeters: 3,
        usageDate: '2026-12-15',
      }),
      makeFoilCut({
        id: 'c3',
        soNumber: 'so6912592',
        pattern: 'ไม้เข้ม',
        usedMeters: 55.25,
        ngMeters: 2,
        usageDate: '2569-12-15',
      }),
      makeFoilCut({
        id: 'c4_nonso',
        cutType: 'non_so',
        soNumber: '',
        nonSoReason: 'สาขายืม',
        usedMeters: 30,
        ngMeters: 0,
        usageDate: '2026-12-15',
      }),
      makeFoilCut({
        id: 'c5_res',
        cutStatus: 'reserved',
        soNumber: 'so6912999',
        usedMeters: 80,
        ngMeters: 0,
        usageDate: '2026-12-15',
      }),
      makeFoilCut({
        id: 'c6_can',
        cutStatus: 'cancelled',
        soNumber: 'so6912998',
        usedMeters: 90,
        ngMeters: 0,
        usageDate: '2026-12-15',
      }),
      makeFoilCut({
        id: 'cc_123',
        soNumber: 'นับสต๊อก 12/69',
        usedMeters: 0,
        ngMeters: 0,
        totalDeducted: -12,
        usageDate: '2026-12-15',
      }),
      makeFoilCut({
        id: 'c7_other_day',
        soNumber: 'so6912111',
        usedMeters: 200,
        usageDate: '2026-12-14',
      }),
    ];

    const puRecords: PuSandwichCutRecord[] = [
      makePuCut({
        id: 'pu1',
        soNumber: 'so6912600',
        soLengthMeters: 150,
        ngMeters: 4,
        productionDate: '15/12/2026',
      }),
      makePuCut({
        id: 'pu_other_day',
        soNumber: 'so6912601',
        soLengthMeters: 300,
        productionDate: '2026-12-16',
      }),
    ];

    const summary = buildChemicalStockExportData(records, puRecords, {
      startDate: '2026-12-15',
      endDate: '2026-12-15',
    });

    expect(summary.skippedNonSoCount).toBe(1);
    expect(summary.uniqueSoCount).toBe(3);
    expect(summary.totalEntries).toBe(4);
    expect(summary.totalMeters).toBe(405.25);
    expect(summary.rows).toEqual([
      {
        date: '2026-12-15',
        soNumber: 'so6912578',
        meters: 200,
        producedMeters: 200,
        ngMeters: 8,
        lineSummary: 'ฟอยล์',
        entryCount: 2,
        isNonSo: false,
      },
      {
        date: '2026-12-15',
        soNumber: 'so6912592',
        meters: 55.25,
        producedMeters: 55.25,
        ngMeters: 2,
        lineSummary: 'ฟอยล์',
        entryCount: 1,
        isNonSo: false,
      },
      {
        date: '2026-12-15',
        soNumber: 'so6912600',
        meters: 150,
        producedMeters: 150,
        ngMeters: 4,
        lineSummary: 'PU แซนวิช',
        entryCount: 1,
        isNonSo: false,
      },
    ]);

    const tsv = formatChemicalStockTSV(summary.rows);
    expect(tsv).toBe('so6912578\t200.00\nso6912592\t55.25\nso6912600\t150.00');
  });

  it('รองรับตัวเลือก includeNgMeters, includePuSandwich, includeNonSo และ groupBySO: false', () => {
    const records: StockCutRecord[] = [
      makeFoilCut({
        id: 'c1',
        soNumber: 'so6912578',
        pattern: 'ขาว',
        usedMeters: 100,
        ngMeters: 5,
        createdAt: '2026-12-15T08:00:00Z',
      }),
      makeFoilCut({
        id: 'c2',
        soNumber: 'so6912578',
        pattern: 'ดำ',
        usedMeters: 50,
        ngMeters: 2,
        createdAt: '2026-12-15T09:00:00Z',
      }),
      makeFoilCut({
        id: 'c3',
        cutType: 'non_so',
        soNumber: '',
        nonSoReason: 'ซ่อมพ่นกาว',
        usedMeters: 25,
        ngMeters: 0,
        createdAt: '2026-12-15T10:00:00Z',
      }),
    ];
    const puRecords: PuSandwichCutRecord[] = [
      makePuCut({
        id: 'pu1',
        soNumber: 'so6912578',
        soLengthMeters: 40,
        ngMeters: 3,
      }),
    ];

    const withNgAndNonSo = buildChemicalStockExportData(records, puRecords, {
      startDate: '2026-12-15',
      endDate: '2026-12-15',
      includeNgMeters: true,
      includeNonSo: true,
      groupBySO: true,
    });

    expect(withNgAndNonSo.rows).toHaveLength(2);
    expect(withNgAndNonSo.rows[0]).toMatchObject({
      soNumber: 'so6912578',
      meters: 200,
      lineSummary: 'ฟอยล์ + แซนวิช',
      entryCount: 3,
    });
    expect(withNgAndNonSo.rows[1]).toMatchObject({
      soNumber: 'ไม่มี SO (ซ่อมพ่นกาว)',
      meters: 25,
      isNonSo: true,
    });

    const ungroupedNoPu = buildChemicalStockExportData(records, puRecords, {
      startDate: '2026-12-15',
      endDate: '2026-12-15',
      groupBySO: false,
      includePuSandwich: false,
    });
    expect(ungroupedNoPu.rows).toHaveLength(2);
    expect(ungroupedNoPu.rows.map((r) => r.meters)).toEqual([100, 50]);
  });

  it('สร้าง CSV (UTF-8 BOM) ทั้งแบบ standard และ minimal โดยไม่มีคอลัมน์ท้อง และ escape อักขระพิเศษถูกต้อง', () => {
    const rows = [
      {
        date: '2026-12-15',
        soNumber: 'so6912578',
        meters: 120.5,
        producedMeters: 120.5,
        ngMeters: 0,
        lineSummary: 'ฟอยล์',
        entryCount: 2,
        isNonSo: false,
      },
      {
        date: '2026-12-15',
        soNumber: 'ไม่มี SO ("พิเศษ, ด่วน")',
        meters: 25,
        producedMeters: 25,
        ngMeters: 0,
        lineSummary: 'ฟอยล์',
        entryCount: 1,
        isNonSo: true,
      },
    ];

    const standardCsv = formatChemicalStockCSV(rows, { mode: 'standard', includeHeader: true });
    expect(standardCsv.startsWith('\uFEFF')).toBe(true);
    expect(standardCsv).not.toContain('ท้อง');
    const standardLines = standardCsv.slice(1).split('\r\n');
    expect(standardLines).toEqual([
      'วันที่ผลิต,เลขที่ SO,จำนวนเมตร (ม.),สายผลิต,จำนวนใบงานที่รวม',
      '2026-12-15,so6912578,120.50,ฟอยล์,2',
      '2026-12-15,"ไม่มี SO (""พิเศษ, ด่วน"")",25.00,ฟอยล์,1',
    ]);

    const minimalNoHeader = formatChemicalStockCSV(rows, { mode: 'minimal', includeHeader: false });
    expect(minimalNoHeader.startsWith('\uFEFF')).toBe(true);
    expect(minimalNoHeader.slice(1).split('\r\n')).toEqual([
      'so6912578,120.50',
      '"ไม่มี SO (""พิเศษ, ด่วน"")",25.00',
    ]);
  });
});
