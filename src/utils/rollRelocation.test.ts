import { describe, expect, it } from 'vitest';
import { FoilRoll, StockCutRecord } from '../types';
import {
  canRelocateCompletedCut,
  isCrossSpecMove,
  simulateCompletedCutRelocation,
} from './rollRelocation';

const makeRoll = (overrides: Partial<FoilRoll> = {}): FoilRoll => ({
  id: 'roll-1',
  lotNumber: 'LOT-01',
  rollNumber: '01',
  width: 850,
  pattern: 'ขาว',
  totalMeters: 1000,
  remainingMeters: 1000,
  usedMeters: 0,
  ngMeters: 0,
  dateReceived: '2026-11-01',
  status: 'active',
  createdAt: '2026-11-01T08:00:00.000Z',
  ...overrides,
});

const makeCut = (overrides: Partial<StockCutRecord> = {}): StockCutRecord => ({
  id: 'cut-1',
  foilId: 'roll-1',
  lotNumber: 'LOT-01',
  rollNumber: '01',
  width: 850,
  pattern: 'ขาว',
  soNumber: 'SO6911001',
  cutType: 'so',
  cutStatus: 'completed',
  usedMeters: 100,
  ngMeters: 10,
  totalDeducted: 110,
  remainingBefore: 1000,
  remainingAfter: 890,
  usageDate: '2026-11-10',
  recordedDate: '2026-11-10',
  recordedBy: 'ช่าง A',
  createdAt: '2026-11-10T09:00:00.000Z',
  ...overrides,
});

describe('canRelocateCompletedCut', () => {
  it('allows normal completed cuts', () => {
    expect(canRelocateCompletedCut(makeCut())).toEqual({ allowed: true });
  });

  it('rejects cycle count adjustment records', () => {
    expect(canRelocateCompletedCut(makeCut({ id: 'cc_123', soNumber: 'นับสต๊อก 2026-11' })).allowed).toBe(false);
    expect(canRelocateCompletedCut(makeCut({ soNumber: 'นับสต๊อก ประจำเดือน' })).allowed).toBe(false);
  });

  it('rejects cancelled and reserved cuts', () => {
    expect(canRelocateCompletedCut(makeCut({ cutStatus: 'cancelled' })).allowed).toBe(false);
    expect(canRelocateCompletedCut(makeCut({ cutStatus: 'reserved' })).allowed).toBe(false);
  });
});

describe('isCrossSpecMove', () => {
  it('detects width or pattern differences accurately', () => {
    const cut = makeCut({ width: 850, pattern: 'ขาว' });
    expect(isCrossSpecMove(cut, makeRoll({ width: 850, pattern: 'ขาว' }))).toBe(false);
    expect(isCrossSpecMove(cut, makeRoll({ width: 850, pattern: 'ท้องขาว' }))).toBe(false);
    expect(isCrossSpecMove(cut, makeRoll({ width: 880, pattern: 'ขาว' }))).toBe(true);
    expect(isCrossSpecMove(cut, makeRoll({ width: 850, pattern: 'ดำ' }))).toBe(true);
  });
});

describe('simulateCompletedCutRelocation', () => {
  it('moves middle completed cut cleanly, restores source roll chain, and appends to target roll chain', () => {
    const wrongRoll = makeRoll({
      id: 'roll-wrong',
      lotNumber: 'LOT-A',
      rollNumber: '01',
      totalMeters: 1000,
      remainingMeters: 650,
      usedMeters: 330,
      ngMeters: 20,
    });
    const correctRoll = makeRoll({
      id: 'roll-right',
      lotNumber: 'LOT-A',
      rollNumber: '02',
      totalMeters: 1000,
      remainingMeters: 800,
      usedMeters: 190,
      ngMeters: 10,
    });

    const cutBefore = makeCut({
      id: 'cut-before',
      foilId: 'roll-wrong',
      soNumber: 'SO6911001',
      usedMeters: 100,
      ngMeters: 0,
      totalDeducted: 100,
      remainingBefore: 1000,
      remainingAfter: 900,
      createdAt: '2026-11-10T08:00:00.000Z',
    });
    const wrongCut = makeCut({
      id: 'cut-wrong',
      foilId: 'roll-wrong',
      soNumber: 'SO6911002',
      usedMeters: 140,
      ngMeters: 10,
      totalDeducted: 150,
      remainingBefore: 900,
      remainingAfter: 750,
      createdAt: '2026-11-10T10:00:00.000Z',
    });
    const cutAfter = makeCut({
      id: 'cut-after',
      foilId: 'roll-wrong',
      soNumber: 'SO6911003',
      usedMeters: 90,
      ngMeters: 10,
      totalDeducted: 100,
      remainingBefore: 750,
      remainingAfter: 650,
      createdAt: '2026-11-10T12:00:00.000Z',
    });

    const targetExistingCut = makeCut({
      id: 'cut-target-1',
      foilId: 'roll-right',
      lotNumber: 'LOT-A',
      rollNumber: '02',
      soNumber: 'SO6911000',
      usedMeters: 190,
      ngMeters: 10,
      totalDeducted: 200,
      remainingBefore: 1000,
      remainingAfter: 800,
      createdAt: '2026-11-09T10:00:00.000Z',
    });

    const sim = simulateCompletedCutRelocation({
      sourceRoll: wrongRoll,
      targetRoll: correctRoll,
      recordToMove: wrongCut,
      sourceRollRecords: [cutBefore, wrongCut, cutAfter],
      targetRollRecords: [targetExistingCut],
      reason: 'พนักงานเลือกเบอร์ม้วนผิดขณะบันทึกตัดสต๊อก',
      reallocatedAt: '2026-11-11T09:00:00.000Z',
      reallocatedBy: 'sorryco@gmail.com',
    });

    expect(sim.ok).toBe(true);
    if (!sim.ok) return;

    // Source roll restored from 650 -> 800 and subsequent cut shifted seamlessly!
    expect(sim.sourceResult.afterRemaining).toBe(800);
    expect(sim.sourceResult.updatedRoll.usedMeters).toBe(190);
    expect(sim.sourceResult.updatedRoll.ngMeters).toBe(10);
    expect(sim.sourceResult.updatedRecords.map((r) => [r.id, r.remainingBefore, r.remainingAfter])).toEqual([
      ['cut-before', 1000, 900],
      ['cut-after', 900, 800],
    ]);

    // Target roll appended cleanly at 800 -> 650
    expect(sim.targetResult.afterRemaining).toBe(650);
    expect(sim.targetResult.updatedRoll.usedMeters).toBe(330);
    expect(sim.targetResult.updatedRoll.ngMeters).toBe(20);
    expect(sim.targetResult.updatedRecords.map((r) => [r.id, r.remainingBefore, r.remainingAfter])).toEqual([
      ['cut-target-1', 1000, 800],
      ['cut-wrong', 800, 650],
    ]);
    expect(sim.movedRecord.foilId).toBe('roll-right');
    expect(sim.movedRecord.reallocatedFromRollId).toBe('roll-wrong');
    expect(sim.movedRecord.reallocatedReason).toBe('พนักงานเลือกเบอร์ม้วนผิดขณะบันทึกตัดสต๊อก');
  });

  it('restores a depleted source roll back to active when the wrong cut is moved out', () => {
    const depletedSource = makeRoll({
      id: 'roll-depleted',
      totalMeters: 1000,
      remainingMeters: 0,
      usedMeters: 1000,
      status: 'depleted',
    });
    const targetRoll = makeRoll({
      id: 'roll-target',
      lotNumber: 'LOT-02',
      rollNumber: '05',
      totalMeters: 1000,
      remainingMeters: 500,
      usedMeters: 500,
    });
    const cut1 = makeCut({
      id: 'c1',
      foilId: 'roll-depleted',
      usedMeters: 800,
      ngMeters: 0,
      totalDeducted: 800,
      remainingBefore: 1000,
      remainingAfter: 200,
      createdAt: '2026-11-01T10:00:00.000Z',
    });
    const wrongFinalCut = makeCut({
      id: 'c2',
      foilId: 'roll-depleted',
      usedMeters: 200,
      ngMeters: 0,
      totalDeducted: 200,
      remainingBefore: 200,
      remainingAfter: 0,
      createdAt: '2026-11-02T10:00:00.000Z',
    });
    const targetPrevCut = makeCut({
      id: 't1',
      foilId: 'roll-target',
      lotNumber: 'LOT-02',
      rollNumber: '05',
      usedMeters: 500,
      ngMeters: 0,
      totalDeducted: 500,
      remainingBefore: 1000,
      remainingAfter: 500,
      createdAt: '2026-11-01T09:00:00.000Z',
    });

    const sim = simulateCompletedCutRelocation({
      sourceRoll: depletedSource,
      targetRoll,
      recordToMove: wrongFinalCut,
      sourceRollRecords: [cut1, wrongFinalCut],
      targetRollRecords: [targetPrevCut],
      reason: 'คีย์ม้วนผิดทำให้ม้วนแรกขึ้นหมดสต๊อก',
    });

    expect(sim.ok).toBe(true);
    if (!sim.ok) return;

    expect(sim.sourceResult.wasRestoredFromDepleted).toBe(true);
    expect(sim.sourceResult.updatedRoll.status).toBe('active');
    expect(sim.sourceResult.afterRemaining).toBe(200);
    expect(sim.targetResult.afterRemaining).toBe(300);
  });

  it('requires reason and blocks cross-spec unless allowCrossSpec is true', () => {
    const sourceRoll = makeRoll({ id: 'r1', width: 850, pattern: 'ขาว', remainingMeters: 900, usedMeters: 100 });
    const diffSpecRoll = makeRoll({ id: 'r2', lotNumber: 'LOT-B', rollNumber: '02', width: 880, pattern: 'ดำ', remainingMeters: 900 });
    const wrongCut = makeCut({ id: 'c1', foilId: 'r1', width: 850, pattern: 'ขาว', usedMeters: 100, ngMeters: 0, totalDeducted: 100 });

    const missingReason = simulateCompletedCutRelocation({
      sourceRoll,
      targetRoll: makeRoll({ id: 'r3', lotNumber: 'LOT-C', rollNumber: '03' }),
      recordToMove: wrongCut,
      sourceRollRecords: [wrongCut],
      targetRollRecords: [],
      reason: '   ',
    });
    expect(missingReason.ok).toBe(false);

    const blockedCrossSpec = simulateCompletedCutRelocation({
      sourceRoll,
      targetRoll: diffSpecRoll,
      recordToMove: wrongCut,
      sourceRollRecords: [wrongCut],
      targetRollRecords: [],
      reason: 'ย้ายข้ามสเปกตามหน้างานจริง',
      allowCrossSpec: false,
    });
    expect(blockedCrossSpec.ok).toBe(false);
    if (!blockedCrossSpec.ok) {
      expect(blockedCrossSpec.crossSpec).toBe(true);
    }

    const allowedCrossSpec = simulateCompletedCutRelocation({
      sourceRoll,
      targetRoll: diffSpecRoll,
      recordToMove: wrongCut,
      sourceRollRecords: [wrongCut],
      targetRollRecords: [],
      reason: 'ย้ายข้ามสเปกตามหน้างานจริง',
      allowCrossSpec: true,
    });
    expect(allowedCrossSpec.ok).toBe(true);
    if (allowedCrossSpec.ok) {
      expect(allowedCrossSpec.crossSpec).toBe(true);
      expect(allowedCrossSpec.movedRecord.width).toBe(880);
      expect(allowedCrossSpec.movedRecord.pattern).toBe('ดำ');
    }
  });

  it('flags reservation squeeze warning when target roll has queued reservations exceeding new remaining', () => {
    const sourceRoll = makeRoll({ id: 'r1', remainingMeters: 700, usedMeters: 300 });
    const targetRoll = makeRoll({ id: 'r2', lotNumber: 'LOT-02', rollNumber: '02', remainingMeters: 500, usedMeters: 500 });
    const cutToMove = makeCut({ id: 'c1', foilId: 'r1', usedMeters: 300, ngMeters: 0, totalDeducted: 300 });
    const targetExistingCut = makeCut({
      id: 't1',
      foilId: 'r2',
      lotNumber: 'LOT-02',
      rollNumber: '02',
      usedMeters: 500,
      ngMeters: 0,
      totalDeducted: 500,
      createdAt: '2026-11-01T09:00:00.000Z',
    });
    const targetReservedCut = makeCut({
      id: 't-res',
      foilId: 'r2',
      lotNumber: 'LOT-02',
      rollNumber: '02',
      cutStatus: 'reserved',
      usedMeters: 350,
      ngMeters: 0,
      totalDeducted: 350,
      createdAt: '2026-11-05T09:00:00.000Z',
    });

    const sim = simulateCompletedCutRelocation({
      sourceRoll,
      targetRoll,
      recordToMove: cutToMove,
      sourceRollRecords: [cutToMove],
      targetRollRecords: [targetExistingCut, targetReservedCut],
      reason: 'งานจริงตัดจากม้วน #02',
    });

    expect(sim.ok).toBe(true);
    if (!sim.ok) return;
    expect(sim.targetResult.afterRemaining).toBe(200);
    expect(sim.targetReservedMeters).toBe(350);
    expect(sim.reservedSqueezeWarning).toBe(true);
    expect(sim.targetAfterReservations).toBe(-150);
  });
});
