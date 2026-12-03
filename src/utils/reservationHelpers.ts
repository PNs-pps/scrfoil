import { FoilRoll, StockCutRecord } from '../types';
import { round2 } from './formatters';
import { isRecordSpecCompatibleWithRoll } from './rollIdentity';

export interface RollReservationMetrics {
  totalMeters: number;
  remainingMeters: number;
  reservedMeters: number;
  projectedRemainingMeters: number;
  usedMeters: number;
  usedPercent: number;
  reservedPercent: number;
  availablePercent: number;
  reservedCount: number;
}

export interface ReservationChainEntry {
  recordId: string;
  foilId: string;
  remainingBefore: number;
  remainingAfter: number;
  deducted: number;
  queuePosition: number;
}

export interface RollReservationChain {
  entries: ReservationChainEntry[];
  byRecordId: Map<string, ReservationChainEntry>;
  physicalRemainingMeters: number;
  totalReservedMeters: number;
  projectedRemainingMeters: number;
}

/**
 * คำนวณยอดเมตรที่หักจากรายการจอง/ตัดอย่างปลอดภัย (รองรับทั้ง totalDeducted และ usedMeters + ngMeters)
 */
export const getReservationDeductedMeters = (r: StockCutRecord): number => {
  const sumParts = round2(Math.abs(Number(r.usedMeters) || 0) + Math.abs(Number(r.ngMeters) || 0));
  if (r.totalDeducted !== undefined && r.totalDeducted !== null && !Number.isNaN(Number(r.totalDeducted))) {
    const td = round2(Math.abs(Number(r.totalDeducted)));
    if (td > 0 || sumParts === 0) return td;
  }
  return sumParts;
};

/**
 * เรียงลำดับคิวจองในม้วนเดียวกันตามลำดับเวลาที่สร้างก่อน-หลังอย่างเสถียร
 */
const compareReservationQueueOrder = (a: StockCutRecord, b: StockCutRecord): number => {
  const createdA = (a.createdAt || '').trim();
  const createdB = (b.createdAt || '').trim();
  if (createdA && createdB) {
    const timeA = Date.parse(createdA);
    const timeB = Date.parse(createdB);
    if (!Number.isNaN(timeA) && !Number.isNaN(timeB) && timeA !== timeB) {
      return timeA - timeB;
    }
    const lexCreated = createdA.localeCompare(createdB);
    if (lexCreated !== 0) return lexCreated;
  } else if (createdA !== createdB) {
    return createdA ? 1 : -1;
  }

  const dateA = (a.usageDate || a.recordedDate || '').trim();
  const dateB = (b.usageDate || b.recordedDate || '').trim();
  const dateCmp = dateA.localeCompare(dateB);
  if (dateCmp !== 0) return dateCmp;

  return String(a.id || '').localeCompare(String(b.id || ''));
};

/**
 * คำนวณยอดคงเหลือก่อน-หลังแบบต่อเนื่องสำหรับรายการจองรอตัด (cutStatus === 'reserved') ของม้วนหนึ่ง ๆ
 * โดยเริ่มจากยอดคงเหลือจริงปัจจุบันของม้วน แล้วหักต่อเนื่องตามลำดับคิวทีละใบงาน
 */
export const computeRollReservationChain = (
  roll: FoilRoll,
  records: StockCutRecord[] = []
): RollReservationChain => {
  const physicalRemainingMeters = roll.isZeroedOut
    ? 0
    : Math.max(0, round2(Number(roll.remainingMeters) || 0));

  const rollReservations = records
    .filter(
      (r) =>
        r.foilId === roll.id &&
        r.cutStatus === 'reserved' &&
        isRecordSpecCompatibleWithRoll(roll, r)
    )
    .sort(compareReservationQueueOrder);

  const entries: ReservationChainEntry[] = [];
  const byRecordId = new Map<string, ReservationChainEntry>();

  let runningBalance = physicalRemainingMeters;
  let totalReservedMeters = 0;

  rollReservations.forEach((r, idx) => {
    const deducted = getReservationDeductedMeters(r);
    const remainingBefore = round2(runningBalance);
    const remainingAfter = Math.max(0, round2(remainingBefore - deducted));
    runningBalance = remainingAfter;
    totalReservedMeters = round2(totalReservedMeters + deducted);

    const entry: ReservationChainEntry = {
      recordId: r.id,
      foilId: roll.id,
      remainingBefore,
      remainingAfter,
      deducted,
      queuePosition: idx + 1,
    };
    entries.push(entry);
    byRecordId.set(r.id, entry);
  });

  const projectedRemainingMeters = Math.max(0, round2(physicalRemainingMeters - totalReservedMeters));

  return {
    entries,
    byRecordId,
    physicalRemainingMeters,
    totalReservedMeters,
    projectedRemainingMeters,
  };
};

/**
 * สร้าง Map ของยอดคงเหลือแบบต่อเนื่อง (recordId -> ReservationChainEntry) สำหรับรายการจองทั้งหมดทุกม้วน
 */
export const buildReservationChainMap = (
  rolls: FoilRoll[] = [],
  records: StockCutRecord[] = []
): Map<string, ReservationChainEntry> => {
  const result = new Map<string, ReservationChainEntry>();
  if (!rolls.length || !records.length) return result;

  const reservedByFoilId = new Map<string, StockCutRecord[]>();
  records.forEach((r) => {
    if (r.cutStatus !== 'reserved' || !r.foilId) return;
    const list = reservedByFoilId.get(r.foilId);
    if (list) {
      list.push(r);
    } else {
      reservedByFoilId.set(r.foilId, [r]);
    }
  });

  if (reservedByFoilId.size === 0) return result;

  rolls.forEach((roll) => {
    const rollReservations = reservedByFoilId.get(roll.id);
    if (!rollReservations || rollReservations.length === 0) return;
    const chain = computeRollReservationChain(roll, rollReservations);
    chain.byRecordId.forEach((entry, recordId) => {
      result.set(recordId, entry);
    });
  });

  return result;
};

/**
 * คำนวณสถานะความยาวและการจองของม้วนฟอยล์แบบไดนามิกจากรายการ Records
 */
export const calculateRollReservationMetrics = (
  roll: FoilRoll,
  records: StockCutRecord[] = []
): RollReservationMetrics => {
  const total = Number(roll.totalMeters) || 0;
  const remaining = roll.isZeroedOut ? 0 : Math.max(0, round2(Number(roll.remainingMeters) || 0));

  // ค้นหารายการที่รอตัด (reserved) ของม้วนนี้ (ต้องตรงหน้ากว้าง/ลายของม้วนด้วย)
  const rollReservations = records.filter(
    (r) =>
      r.foilId === roll.id &&
      r.cutStatus === 'reserved' &&
      isRecordSpecCompatibleWithRoll(roll, r)
  );

  const reservedCount = rollReservations.length;
  const reservedMeters = round2(
    rollReservations.reduce((sum, r) => sum + getReservationDeductedMeters(r), 0)
  );

  const projectedRemainingMeters = Math.max(0, round2(remaining - reservedMeters));
  const usedMeters = Math.max(0, round2(total - remaining));

  let usedPercent = 0;
  let reservedPercent = 0;
  let availablePercent = 0;

  if (total > 0) {
    usedPercent = Math.min(100, (usedMeters / total) * 100);
    reservedPercent = Math.min(100 - usedPercent, (reservedMeters / total) * 100);
    availablePercent = Math.max(0, 100 - usedPercent - reservedPercent);
  }

  return {
    totalMeters: total,
    remainingMeters: remaining,
    reservedMeters,
    projectedRemainingMeters,
    usedMeters,
    usedPercent,
    reservedPercent,
    availablePercent,
    reservedCount,
  };
};

/**
 * ตรวจสอบสถานะของ Record ว่าเป็นรอตัด (จอง) หรือไม่
 */
export const isRecordReserved = (r: StockCutRecord): boolean => {
  return r.cutStatus === 'reserved';
};

/**
 * ตรวจสอบสถานะของ Record ว่าผลิตจริงแล้ว (ตัดจริง) หรือไม่
 */
export const isRecordCompleted = (r: StockCutRecord): boolean => {
  return !r.cutStatus || r.cutStatus === 'completed';
};

/**
 * ตรวจสอบสถานะของ Record ว่ายกเลิกแล้วหรือไม่
 */
export const isRecordCancelled = (r: StockCutRecord): boolean => {
  return r.cutStatus === 'cancelled';
};
