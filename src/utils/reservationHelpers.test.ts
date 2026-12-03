import { describe, it, expect } from 'vitest';
import { FoilRoll, StockCutRecord } from '../types';
import {
  buildReservationChainMap,
  calculateRollReservationMetrics,
  computeRollReservationChain,
  getReservationDeductedMeters,
} from './reservationHelpers';

const makeRoll = (overrides: Partial<FoilRoll> = {}): FoilRoll => ({
  id: 'roll-1',
  lotNumber: '69-09167',
  rollNumber: '01',
  width: 1120,
  pattern: 'ขาว',
  totalMeters: 1000,
  remainingMeters: 1000,
  usedMeters: 0,
  ngMeters: 0,
  status: 'active',
  dateReceived: '2026-11-01',
  createdAt: '2026-11-01T00:00:00.000Z',
  ...overrides,
});

const makeRecord = (overrides: Partial<StockCutRecord> = {}): StockCutRecord => ({
  id: 'rec-1',
  foilId: 'roll-1',
  lotNumber: '69-09167',
  rollNumber: '01',
  width: 1120,
  pattern: 'ขาว',
  soNumber: 'so6911578',
  cutType: 'so',
  cutStatus: 'reserved',
  usedMeters: 100,
  ngMeters: 0,
  totalDeducted: 100,
  remainingBefore: 1000,
  remainingAfter: 900,
  usageDate: '2026-12-01',
  recordedDate: '2026-12-01',
  recordedBy: 'นอต',
  notes: '',
  createdAt: '2026-12-01T01:00:00.000Z',
  ...overrides,
});

describe('reservationHelpers chaining', () => {
  it('chains consecutive reservations on the same roll continuously', () => {
    const roll = makeRoll({ id: 'roll-a', remainingMeters: 1000 });
    const records: StockCutRecord[] = [
      makeRecord({
        id: 'rec-2',
        foilId: 'roll-a',
        soNumber: 'so6911592',
        usedMeters: 30,
        totalDeducted: 30,
        // Simulate legacy bug where stored snapshot started at 1000
        remainingBefore: 1000,
        remainingAfter: 970,
        createdAt: '2026-12-01T02:00:00.000Z',
      }),
      makeRecord({
        id: 'rec-1',
        foilId: 'roll-a',
        soNumber: 'so6911578',
        usedMeters: 300,
        totalDeducted: 300,
        remainingBefore: 1000,
        remainingAfter: 700,
        createdAt: '2026-12-01T01:00:00.000Z',
      }),
      makeRecord({
        id: 'rec-3',
        foilId: 'roll-a',
        soNumber: 'so6911600',
        usedMeters: 390,
        ngMeters: 10,
        totalDeducted: 400,
        remainingBefore: 1000,
        remainingAfter: 600,
        createdAt: '2026-12-01T03:00:00.000Z',
      }),
    ];

    const chain = computeRollReservationChain(roll, records);
    expect(chain.physicalRemainingMeters).toBe(1000);
    expect(chain.totalReservedMeters).toBe(730);
    expect(chain.projectedRemainingMeters).toBe(270);
    expect(chain.entries).toHaveLength(3);

    expect(chain.entries[0]).toMatchObject({
      recordId: 'rec-1',
      queuePosition: 1,
      remainingBefore: 1000,
      deducted: 300,
      remainingAfter: 700,
    });
    expect(chain.entries[1]).toMatchObject({
      recordId: 'rec-2',
      queuePosition: 2,
      remainingBefore: 700,
      deducted: 30,
      remainingAfter: 670,
    });
    expect(chain.entries[2]).toMatchObject({
      recordId: 'rec-3',
      queuePosition: 3,
      remainingBefore: 670,
      deducted: 400,
      remainingAfter: 270,
    });

    const metrics = calculateRollReservationMetrics(roll, records);
    expect(metrics.reservedMeters).toBe(730);
    expect(metrics.projectedRemainingMeters).toBe(270);
  });

  it('re-chains automatically when an earlier reservation is cancelled or confirmed', () => {
    const roll = makeRoll({ id: 'roll-b', remainingMeters: 700 });
    const records: StockCutRecord[] = [
      // First job already confirmed -> deducted physically from roll (remainingMeters = 700)
      makeRecord({
        id: 'rec-1',
        foilId: 'roll-b',
        soNumber: 'so6911578',
        cutStatus: 'completed',
        usedMeters: 300,
        totalDeducted: 300,
        remainingBefore: 1000,
        remainingAfter: 700,
        createdAt: '2026-12-01T01:00:00.000Z',
      }),
      // Cancelled reservation should be ignored
      makeRecord({
        id: 'rec-2',
        foilId: 'roll-b',
        soNumber: 'so6911580',
        cutStatus: 'cancelled',
        usedMeters: 50,
        totalDeducted: 50,
        createdAt: '2026-12-01T01:30:00.000Z',
      }),
      makeRecord({
        id: 'rec-3',
        foilId: 'roll-b',
        soNumber: 'so6911592',
        cutStatus: 'reserved',
        usedMeters: 30,
        totalDeducted: 30,
        createdAt: '2026-12-01T02:00:00.000Z',
      }),
      makeRecord({
        id: 'rec-4',
        foilId: 'roll-b',
        soNumber: 'so6911595',
        cutStatus: 'reserved',
        usedMeters: 120,
        totalDeducted: 120,
        createdAt: '2026-12-01T03:00:00.000Z',
      }),
    ];

    const chain = computeRollReservationChain(roll, records);
    expect(chain.entries).toHaveLength(2);
    expect(chain.byRecordId.get('rec-3')).toMatchObject({
      queuePosition: 1,
      remainingBefore: 700,
      remainingAfter: 670,
    });
    expect(chain.byRecordId.get('rec-4')).toMatchObject({
      queuePosition: 2,
      remainingBefore: 670,
      remainingAfter: 550,
    });
    expect(chain.projectedRemainingMeters).toBe(550);
  });

  it('excludes cross-spec contaminated records and builds chain map across multiple rolls', () => {
    const roll1 = makeRoll({ id: 'r1', width: 1120, pattern: 'ขาว', remainingMeters: 500 });
    const roll2 = makeRoll({ id: 'r2', width: 1000, pattern: 'ดำ', remainingMeters: 800 });

    const records: StockCutRecord[] = [
      makeRecord({
        id: 'r1-ok',
        foilId: 'r1',
        width: 1120,
        pattern: 'ขาว',
        usedMeters: 100,
        totalDeducted: 100,
        createdAt: '2026-12-01T01:00:00.000Z',
      }),
      // Incompatible spec on r1 -> must not affect r1's reservation chain
      makeRecord({
        id: 'r1-bad-spec',
        foilId: 'r1',
        width: 1000,
        pattern: 'ดำ',
        usedMeters: 200,
        totalDeducted: 200,
        createdAt: '2026-12-01T01:30:00.000Z',
      }),
      makeRecord({
        id: 'r2-ok-1',
        foilId: 'r2',
        width: 1000,
        pattern: 'ดำ',
        usedMeters: 150,
        totalDeducted: 150,
        createdAt: '2026-12-01T02:00:00.000Z',
      }),
      makeRecord({
        id: 'r2-ok-2',
        foilId: 'r2',
        width: 1000,
        pattern: 'ดำ',
        usedMeters: 50,
        ngMeters: 5,
        totalDeducted: 55,
        createdAt: '2026-12-01T02:30:00.000Z',
      }),
    ];

    const map = buildReservationChainMap([roll1, roll2], records);
    expect(map.get('r1-ok')).toMatchObject({ remainingBefore: 500, remainingAfter: 400, queuePosition: 1 });
    expect(map.has('r1-bad-spec')).toBe(false);
    expect(map.get('r2-ok-1')).toMatchObject({ remainingBefore: 800, remainingAfter: 650, queuePosition: 1 });
    expect(map.get('r2-ok-2')).toMatchObject({ remainingBefore: 650, remainingAfter: 595, queuePosition: 2 });
  });

  it('derives deducted meters from usedMeters + ngMeters when totalDeducted is zero/missing', () => {
    const rec = makeRecord({ usedMeters: 45, ngMeters: 5, totalDeducted: 0 });
    expect(getReservationDeductedMeters(rec)).toBe(50);
  });
});
