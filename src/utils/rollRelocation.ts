import { CutHistoryItem, FoilRoll, StockCutRecord } from '../types';
import { isCycleCountRecord, signedTotalDeducted } from './cutDeduction';
import { round2, todayLocalISO } from './formatters';
import { reservedMetersOfRoll } from './rollAggregates';
import {
  isRecordSpecCompatibleWithRoll,
  normalizePatternForMatch,
} from './rollIdentity';
import { sortRollRecordsInCutOrder } from './soHistoryAudit';

export interface RelocationEligibilityResult {
  allowed: boolean;
  reason?: string;
}

export interface RollChainRecomputeResult {
  ok: true;
  updatedRoll: FoilRoll;
  updatedRecords: StockCutRecord[];
  historyItems: CutHistoryItem[];
  beforeRemaining: number;
  afterRemaining: number;
  minStepBalance: number;
  wasRestoredFromDepleted: boolean;
  becameDepleted: boolean;
}

export interface RollChainRecomputeError {
  ok: false;
  error: string;
}

export interface CompletedCutRelocationSimulationSuccess {
  ok: true;
  crossSpec: boolean;
  movedAmount: number;
  movedRecord: StockCutRecord;
  movedHistoryItem: CutHistoryItem;
  sourceResult: RollChainRecomputeResult;
  targetResult: RollChainRecomputeResult;
  targetReservedMeters: number;
  reservedSqueezeWarning: boolean;
  targetAfterReservations: number;
}

export interface CompletedCutRelocationSimulationError {
  ok: false;
  error: string;
  crossSpec?: boolean;
}

export type CompletedCutRelocationSimulationResult =
  | CompletedCutRelocationSimulationSuccess
  | CompletedCutRelocationSimulationError;

/**
 * ตรวจสอบว่าใบตัดสต๊อกใบนี้มีสิทธิ์ย้ายแบบ "ใบตัดจริง (Completed)" ได้หรือไม่
 * - ไม่อนุญาตให้ย้ายรายการ Cycle Count (cc_ / นับสต๊อก)
 * - ไม่อนุญาตให้ย้ายรายการที่ยกเลิกแล้ว (cancelled)
 * - ไม่อนุญาตให้ใช้เส้นทางย้ายตัดจริงกับรายการจอง (reserved) ซึ่งควรใช้เปลี่ยนม้วนจองตามปกติ
 */
export function canRelocateCompletedCut(
  record: StockCutRecord | null | undefined
): RelocationEligibilityResult {
  if (!record) {
    return { allowed: false, reason: 'ไม่พบข้อมูลรายการตัดสต๊อก' };
  }
  if (isCycleCountRecord(record)) {
    return {
      allowed: false,
      reason: 'รายการปรับยอดจากตรวจนับสต๊อก (Cycle Count) ไม่สามารถย้ายข้ามม้วนได้',
    };
  }
  if (record.cutStatus === 'cancelled') {
    return {
      allowed: false,
      reason: 'รายการที่ถูกยกเลิกแล้วไม่สามารถย้ายม้วนได้',
    };
  }
  if (record.cutStatus === 'reserved') {
    return {
      allowed: false,
      reason: 'รายการนี้ยังอยู่ในสถานะจองรอตัด กรุณาใช้ฟังก์ชันเปลี่ยนม้วนจองตามปกติ',
    };
  }
  const deduct = signedTotalDeducted(record);
  if (!Number.isFinite(deduct) || deduct <= 0) {
    return {
      allowed: false,
      reason: 'ยอดตัดสุทธิของรายการนี้ต้องมากกว่า 0 ม. จึงจะย้ายข้ามม้วนได้',
    };
  }
  return { allowed: true };
}

/**
 * ตรวจว่าเป้าหมายอยู่คนละสเปก (หน้ากว้างหรือลายต่างกัน) กับใบตัดหรือไม่
 */
export function isCrossSpecMove(
  record: Pick<StockCutRecord, 'width' | 'pattern'>,
  targetRoll: Pick<FoilRoll, 'width' | 'pattern'>
): boolean {
  const recWidth = Number(record.width || 0);
  const targetWidth = Number(targetRoll.width || 0);
  const recPattern = normalizePatternForMatch(record.pattern);
  const targetPattern = normalizePatternForMatch(targetRoll.pattern);

  if (recWidth > 0 && targetWidth > 0 && recWidth !== targetWidth) {
    return true;
  }
  if (recPattern && targetPattern && recPattern !== targetPattern) {
    return true;
  }
  return false;
}

function compareCutChronology(a: StockCutRecord, b: StockCutRecord): number {
  const createdA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
  const createdB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
  if (createdA > 0 && createdB > 0 && Math.abs(createdA - createdB) > 2000) {
    return createdA - createdB;
  }
  if (createdA > 0 && createdB > 0 && createdA !== createdB) {
    return createdA - createdB;
  }
  const dateA = new Date(a.usageDate || a.recordedDate || 0).getTime();
  const dateB = new Date(b.usageDate || b.recordedDate || 0).getTime();
  if (Number.isFinite(dateA) && Number.isFinite(dateB) && dateA !== dateB) {
    return dateA - dateB;
  }
  return String(a.id || '').localeCompare(String(b.id || ''));
}

/**
 * แทรกใบตัดที่ย้ายเข้ามาลงในลำดับการตัดเดิมของม้วนปลายทางตามเวลาจริง
 * โดยไม่ใช้ remainingBefore/remainingAfter เก่าจากม้วนต้นทางมาแทรกแซงลำดับ
 */
export function insertRecordChronologically(
  sortedExistingTargetRecords: StockCutRecord[],
  movedRecord: StockCutRecord
): StockCutRecord[] {
  const result = [...sortedExistingTargetRecords];
  const insertAt = result.findIndex(
    (existing) => compareCutChronology(movedRecord, existing) < 0
  );
  if (insertAt === -1) {
    result.push(movedRecord);
  } else {
    result.splice(insertAt, 0, movedRecord);
  }
  return result;
}

export function buildCutHistoryItemFromRecord(
  rec: StockCutRecord,
  roll: Pick<FoilRoll, 'id' | 'lotNumber' | 'rollNumber' | 'width' | 'pattern'>
): CutHistoryItem {
  const safeUsed = Math.abs(Number(rec.usedMeters || 0));
  const safeNg = Math.abs(Number(rec.ngMeters || 0));
  const signedTotal = signedTotalDeducted(rec);
  const isStockIn = signedTotal < 0 && safeUsed === 0 && safeNg === 0;

  return {
    id: rec.id,
    soNumber: rec.soNumber || '',
    cutMeters: isStockIn ? signedTotal : safeUsed,
    usedMeters: isStockIn ? 0 : safeUsed,
    ngMeters: isStockIn ? 0 : safeNg,
    totalDeducted: signedTotal,
    remainingBefore: rec.remainingBefore,
    remainingAfter: rec.remainingAfter,
    cutDate: rec.usageDate || rec.recordedDate || todayLocalISO(),
    usageDate: rec.usageDate || rec.recordedDate || todayLocalISO(),
    recordedDate: rec.recordedDate || todayLocalISO(),
    recordedBy: rec.recordedBy || 'ช่างคุมเครื่อง',
    notes: rec.notes || '',
    createdAt: rec.createdAt || new Date().toISOString(),
    cutType: rec.cutType || 'so',
    nonSoReason: rec.nonSoReason || '',
    productionRound: rec.productionRound || '',
    roundNumber: rec.roundNumber,
    cutStatus: rec.cutStatus || 'completed',
    rollId: roll.id,
    lotNumber: roll.lotNumber,
    rollNumber: roll.rollNumber,
    width: roll.width,
    pattern: roll.pattern,
    isSilverSide: rec.isSilverSide,
    isWhiteSide: rec.isWhiteSide,
  };
}

/**
 * คำนวณสายโซ่ remainingBefore -> remainingAfter, ยอดสะสม และสถานะของม้วน 1 ลูกใหม่ทั้งหมด
 * ใช้ทั้งสำหรับการจำลองก่อนกดย้ายและการบันทึกจริงใน Transaction
 */
export function recomputeRollChainState(
  roll: FoilRoll,
  orderedCountableRecords: StockCutRecord[],
  options?: {
    movedRecordId?: string;
    clearZeroedOutIfRestored?: boolean;
  }
): RollChainRecomputeResult | RollChainRecomputeError {
  const beforeRemaining = round2(Number(roll.remainingMeters || 0));
  const totalMeters = Number(roll.totalMeters || 0);
  let runningBalance = totalMeters;
  let minStepBalance = runningBalance;
  let totalUsed = 0;
  let totalNg = 0;

  const updatedRecords: StockCutRecord[] = [];
  const historyItems: CutHistoryItem[] = [];

  for (const rec of orderedCountableRecords) {
    const safeUsed = Math.abs(Number(rec.usedMeters || 0));
    const safeNg = Math.abs(Number(rec.ngMeters || 0));
    const signedTotal = signedTotalDeducted(rec);
    const isStockIn = signedTotal < 0 && safeUsed === 0 && safeNg === 0;

    totalUsed = round2(totalUsed + safeUsed);
    totalNg = round2(totalNg + safeNg);

    const stepBefore = runningBalance;
    const stepAfter = round2(stepBefore - signedTotal);
    runningBalance = stepAfter;
    if (stepAfter < minStepBalance) {
      minStepBalance = stepAfter;
    }

    const isMoved = options?.movedRecordId && rec.id === options.movedRecordId;
    const updatedRec: StockCutRecord = {
      ...rec,
      foilId: roll.id,
      lotNumber: roll.lotNumber,
      rollNumber: roll.rollNumber,
      width: isMoved ? roll.width : rec.width ?? roll.width,
      pattern: isMoved ? roll.pattern : rec.pattern || roll.pattern,
      usedMeters: isStockIn ? 0 : safeUsed,
      ngMeters: isStockIn ? 0 : safeNg,
      totalDeducted: signedTotal,
      remainingBefore: stepBefore,
      remainingAfter: stepAfter,
    };

    updatedRecords.push(updatedRec);
    historyItems.push(buildCutHistoryItemFromRecord(updatedRec, roll));
  }

  if (minStepBalance < -0.05 || runningBalance < -0.05) {
    const minStr = round2(Math.min(minStepBalance, runningBalance));
    return {
      ok: false,
      error: `ยอดคงเหลือของม้วน ${roll.lotNumber} #${roll.rollNumber} จะติดลบ (${minStr} ม.) — ม้วนปลายทางมีความยาวไม่พอหรือลำดับตัดเกินความยาวม้วน`,
    };
  }

  const finalRemaining = round2(Math.max(0, runningBalance));
  const shouldRestoreZeroed =
    Boolean(options?.clearZeroedOutIfRestored) && finalRemaining > 0;
  const keepZeroedOut = shouldRestoreZeroed ? false : Boolean(roll.isZeroedOut);
  const nextRemaining = keepZeroedOut ? 0 : finalRemaining;
  const nextStatus: FoilRoll['status'] =
    keepZeroedOut || nextRemaining <= 0 ? 'depleted' : 'active';

  const wasDepleted =
    roll.status === 'depleted' || Boolean(roll.isZeroedOut) || beforeRemaining <= 0;
  const wasRestoredFromDepleted = wasDepleted && nextStatus === 'active' && nextRemaining > 0;
  const becameDepleted = !wasDepleted && nextStatus === 'depleted';

  const updatedRoll: FoilRoll = {
    ...roll,
    remainingMeters: nextRemaining,
    usedMeters: totalUsed,
    ngMeters: totalNg,
    status: nextStatus,
    isZeroedOut: keepZeroedOut,
    manualZeroedOriginalMeters: keepZeroedOut ? roll.manualZeroedOriginalMeters : undefined,
    isUnused: totalUsed <= 0 && totalNg <= 0 && nextRemaining >= totalMeters,
    recentCuts: updatedRecords.slice(-50).map((r) => ({
      id: r.id,
      soNumber: r.soNumber || '',
      cutType: r.cutType || 'so',
      productionRound: r.productionRound || '',
      roundNumber: r.roundNumber,
      usedMeters: r.usedMeters,
      ngMeters: r.ngMeters,
      totalDeducted: r.totalDeducted,
      remainingAfter: r.remainingAfter ?? 0,
      usageDate: r.usageDate,
      recordedDate: r.recordedDate,
      recordedBy: r.recordedBy,
      notes: r.notes,
    })),
  };

  return {
    ok: true,
    updatedRoll,
    updatedRecords,
    historyItems,
    beforeRemaining,
    afterRemaining: nextRemaining,
    minStepBalance,
    wasRestoredFromDepleted,
    becameDepleted,
  };
}

/**
 * จำลองและตรวจสอบความถูกต้องครบทั้ง 2 ม้วนก่อนย้ายใบตัดสต๊อกจริง
 * ใช้ได้ทั้งใน UI (Preview 2 ฝั่งแบบ Real-time) และก่อน commit ใน Firestore Transaction
 */
export function simulateCompletedCutRelocation(params: {
  sourceRoll: FoilRoll;
  targetRoll: FoilRoll;
  recordToMove: StockCutRecord;
  sourceRollRecords: StockCutRecord[];
  targetRollRecords: StockCutRecord[];
  reason: string;
  allowCrossSpec?: boolean;
  reallocatedAt?: string;
  reallocatedBy?: string;
  requireReason?: boolean;
}): CompletedCutRelocationSimulationResult {
  const {
    sourceRoll,
    targetRoll,
    recordToMove,
    sourceRollRecords,
    targetRollRecords,
    reason,
    allowCrossSpec = false,
    reallocatedAt = new Date().toISOString(),
    reallocatedBy = 'Admin',
    requireReason = true,
  } = params;

  const eligibility = canRelocateCompletedCut(recordToMove);
  if (!eligibility.allowed) {
    return { ok: false, error: eligibility.reason || 'ไม่สามารถย้ายรายการนี้ได้' };
  }

  if (sourceRoll.id === targetRoll.id) {
    return { ok: false, error: 'ม้วนปลายทางต้องไม่ใช่ม้วนเดียวกับม้วนเดิม' };
  }

  if (targetRoll.isZeroedOut) {
    return {
      ok: false,
      error: `ม้วนปลายทาง ${targetRoll.lotNumber} #${targetRoll.rollNumber} ถูกปิดยอดเป็น 0 แล้ว กรุณาคืนค่ายอดก่อนย้ายเข้า`,
    };
  }

  const trimmedReason = String(reason || '').trim();
  if (requireReason && !trimmedReason) {
    return { ok: false, error: 'กรุณาระบุเหตุผลในการย้ายใบตัดสต๊อกจริงทุกครั้ง' };
  }

  const crossSpec = isCrossSpecMove(recordToMove, targetRoll);
  if (crossSpec && !allowCrossSpec) {
    return {
      ok: false,
      crossSpec: true,
      error: `ม้วนปลายทางมีสเปกต่างจากใบตัด (${recordToMove.width} มม. ${recordToMove.pattern} → ${targetRoll.width} มม. ${targetRoll.pattern}) กรุณายืนยันการย้ายข้ามสเปกก่อนดำเนินการ`,
    };
  }

  const movedAmount = signedTotalDeducted(recordToMove);
  const targetRemainingNow = round2(Number(targetRoll.remainingMeters || 0));
  if (targetRemainingNow + 0.01 < movedAmount) {
    return {
      ok: false,
      crossSpec,
      error: `ม้วนปลายทาง ${targetRoll.lotNumber} #${targetRoll.rollNumber} คงเหลือ ${round2(
        targetRemainingNow
      )} ม. ไม่เพียงพอสำหรับยอดตัด ${movedAmount} ม.`,
    };
  }

  // 1) ม้วนต้นทาง: ถอดใบที่ย้ายออก แล้วเรียงและคำนวณสายโซ่ใหม่
  const sourceRemainingCountable = sourceRollRecords.filter(
    (r) =>
      r.id !== recordToMove.id &&
      r.cutStatus !== 'reserved' &&
      r.cutStatus !== 'cancelled' &&
      isRecordSpecCompatibleWithRoll(sourceRoll, r)
  );
  const sortedSourceRecords = sortRollRecordsInCutOrder(
    sourceRemainingCountable,
    Number(sourceRoll.totalMeters || 1000)
  );
  const sourceResult = recomputeRollChainState(sourceRoll, sortedSourceRecords, {
    clearZeroedOutIfRestored: true,
  });
  if (sourceResult.ok === false) {
    return { ok: false, crossSpec, error: sourceResult.error };
  }

  // 2) ม้วนปลายทาง: แทรกใบที่ย้ายเข้าตามเวลาจริง แล้วคำนวณสายโซ่ใหม่
  const targetExistingCountable = targetRollRecords.filter(
    (r) =>
      r.id !== recordToMove.id &&
      r.cutStatus !== 'reserved' &&
      r.cutStatus !== 'cancelled' &&
      isRecordSpecCompatibleWithRoll(targetRoll, r)
  );
  const sortedExistingTarget = sortRollRecordsInCutOrder(
    targetExistingCountable,
    Number(targetRoll.totalMeters || 1000)
  );

  const movedBase: StockCutRecord = {
    ...recordToMove,
    foilId: targetRoll.id,
    lotNumber: targetRoll.lotNumber,
    rollNumber: targetRoll.rollNumber,
    width: targetRoll.width,
    pattern: targetRoll.pattern,
    reallocatedFromRollId: sourceRoll.id,
    reallocatedFromLotNumber: sourceRoll.lotNumber,
    reallocatedFromRollNumber: sourceRoll.rollNumber,
    reallocatedFromWidth: recordToMove.width ?? sourceRoll.width,
    reallocatedFromPattern: recordToMove.pattern || sourceRoll.pattern,
    reallocatedReason: trimmedReason || undefined,
    reallocatedBy,
    reallocatedAt,
  };

  const orderedTargetRecords = insertRecordChronologically(
    sortedExistingTarget,
    movedBase
  );
  const targetResult = recomputeRollChainState(targetRoll, orderedTargetRecords, {
    movedRecordId: recordToMove.id,
  });
  if (targetResult.ok === false) {
    return { ok: false, crossSpec, error: targetResult.error };
  }

  const movedRecord = targetResult.updatedRecords.find((r) => r.id === recordToMove.id);
  const movedHistoryItem = targetResult.historyItems.find((h) => h.id === recordToMove.id);
  if (!movedRecord || !movedHistoryItem) {
    return { ok: false, crossSpec, error: 'ไม่สามารถคำนวณข้อมูลใบตัดบนม้วนปลายทางได้' };
  }

  const targetReservedMeters = round2(
    reservedMetersOfRoll(
      targetRollRecords.filter((r) => r.id !== recordToMove.id),
      targetRoll.id
    )
  );
  const targetAfterReservations = round2(targetResult.afterRemaining - targetReservedMeters);

  return {
    ok: true,
    crossSpec,
    movedAmount,
    movedRecord,
    movedHistoryItem,
    sourceResult,
    targetResult,
    targetReservedMeters,
    reservedSqueezeWarning: targetReservedMeters > 0 && targetAfterReservations < 0,
    targetAfterReservations,
  };
}
