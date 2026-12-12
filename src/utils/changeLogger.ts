import {
  ChangeLogAction,
  ChangeLogEntry,
  ChangeLogFieldDiff,
  ChangeLogModule,
  ChangeLogVisibilityScope,
  CycleCountSession,
  FoilRoll,
  PuSandwichCutRecord,
  StaffRole,
  StaffRoleProfile,
  StockCutRecord,
} from '../types';
import { scopeKey } from '../lib/localCache';
import { formatMeters, formatThaiDateTime, round2, todayLocalISO } from './formatters';
import { normalizeEmail } from './auth';

const CHANGE_LOGS_CACHE_BASE = 'pufoam_change_logs_v1';
const CHANGE_LOGS_PENDING_BASE = 'pufoam_change_log_pending_v1';
const MAX_CACHED_LOGS = 500;
const MAX_CHANGES_PER_ENTRY = 25;

const clip = (val: string | undefined | null, maxLen: number): string => {
  const s = (val ?? '').trim();
  if (s.length <= maxLen) return s;
  return `${s.slice(0, Math.max(0, maxLen - 1))}…`;
};

const safePrimitive = (
  val: string | number | boolean | null | undefined,
  maxLen = 160
): string | number | boolean | null => {
  if (val === undefined || val === null) return null;
  if (typeof val === 'number') return Number.isFinite(val) ? round2(val) : null;
  if (typeof val === 'boolean') return val;
  return clip(String(val), maxLen);
};

export function toLocalDateKey(isoOrDate?: string | Date): string {
  if (!isoOrDate) return todayLocalISO();
  if (isoOrDate instanceof Date) return todayLocalISO(isoOrDate);
  if (/^\d{4}-\d{2}-\d{2}$/.test(isoOrDate)) return isoOrDate;
  const d = new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return todayLocalISO();
  return todayLocalISO(d);
}

/**
 * กำหนดขอบเขตการมองเห็น Log:
 * - admin_only: ลบข้อมูล (DELETE), เปลี่ยนสิทธิ์พนักงาน (ROLE_CHANGE), ซ่อมความถูกต้องฐานข้อมูล (integrity_fix), สิทธิ์ระบบ (staff_access)
 * - staff_visible: การทำงานสต๊อกและใบงาน SO (เพิ่มม้วน, แก้ไขม้วน, ตัดสต๊อก, ย้ายม้วน, ปรับยอด, ยืนยัน, ยกเลิก, Cycle Count)
 */
export function computeVisibilityScope(
  action: ChangeLogAction,
  module: ChangeLogModule
): ChangeLogVisibilityScope {
  if (
    action === 'DELETE' ||
    action === 'ROLE_CHANGE' ||
    module === 'integrity_fix' ||
    module === 'staff_access'
  ) {
    return 'admin_only';
  }
  return 'staff_visible';
}

export function filterChangeLogsByRole(
  logs: ChangeLogEntry[],
  role: StaffRole
): ChangeLogEntry[] {
  if (role === 'admin') return logs;
  if (role === 'staff') {
    return logs.filter((entry) => entry.visibilityScope === 'staff_visible');
  }
  return [];
}

export function sanitizeFieldDiff(diff: ChangeLogFieldDiff): ChangeLogFieldDiff {
  return {
    field: clip(diff.field, 64) || 'field',
    label: clip(diff.label, 80) || 'ฟิลด์',
    changeKind: diff.changeKind,
    oldValue: safePrimitive(diff.oldValue, 160),
    newValue: safePrimitive(diff.newValue, 160),
    delta:
      typeof diff.delta === 'number' && Number.isFinite(diff.delta)
        ? round2(diff.delta)
        : null,
    unit: diff.unit ? clip(diff.unit, 20) : null,
  };
}

export interface CreateDiffFieldSpec {
  field: string;
  label: string;
  value: string | number | boolean | null | undefined;
  unit?: string;
}

export function buildCreateDiffs(specs: CreateDiffFieldSpec[]): ChangeLogFieldDiff[] {
  const result: ChangeLogFieldDiff[] = [];
  for (const s of specs) {
    if (s.value === undefined || s.value === null) continue;
    if (typeof s.value === 'string' && s.value.trim() === '') continue;
    const val = safePrimitive(s.value);
    result.push(
      sanitizeFieldDiff({
        field: s.field,
        label: s.label,
        changeKind: 'add',
        oldValue: null,
        newValue: val,
        delta: typeof val === 'number' ? round2(val) : null,
        unit: s.unit ?? null,
      })
    );
  }
  return result.slice(0, MAX_CHANGES_PER_ENTRY);
}

export function buildDeleteDiffs(specs: CreateDiffFieldSpec[]): ChangeLogFieldDiff[] {
  const result: ChangeLogFieldDiff[] = [];
  for (const s of specs) {
    if (s.value === undefined || s.value === null) continue;
    if (typeof s.value === 'string' && s.value.trim() === '') continue;
    const val = safePrimitive(s.value);
    result.push(
      sanitizeFieldDiff({
        field: s.field,
        label: s.label,
        changeKind: 'remove',
        oldValue: val,
        newValue: null,
        delta: typeof val === 'number' ? round2(-val) : null,
        unit: s.unit ?? null,
      })
    );
  }
  return result.slice(0, MAX_CHANGES_PER_ENTRY);
}

export interface UpdateFieldSpec<T> {
  field: keyof T & string;
  label: string;
  kind: 'number' | 'string' | 'boolean';
  unit?: string;
  formatBoolean?: (val: boolean) => string;
}

export function buildObjectUpdateDiffs<T extends Record<string, any>>(
  oldObj: T,
  newObj: Partial<T>,
  specs: UpdateFieldSpec<T>[]
): ChangeLogFieldDiff[] {
  const diffs: ChangeLogFieldDiff[] = [];

  for (const spec of specs) {
    if (!(spec.field in newObj) || newObj[spec.field] === undefined) continue;

    if (spec.kind === 'number') {
      const hasOld =
        oldObj[spec.field] !== undefined &&
        oldObj[spec.field] !== null &&
        oldObj[spec.field] !== '';
      const hasNew =
        newObj[spec.field] !== undefined &&
        newObj[spec.field] !== null &&
        newObj[spec.field] !== '';
      const oldN = hasOld ? round2(Number(oldObj[spec.field] ?? 0)) : 0;
      const newN = hasNew ? round2(Number(newObj[spec.field] ?? 0)) : 0;
      if (Math.abs(newN - oldN) >= 0.005 || (!hasOld && hasNew && newN !== 0)) {
        const changeKind = !hasOld && hasNew ? 'add' : 'update';
        diffs.push(
          sanitizeFieldDiff({
            field: spec.field,
            label: spec.label,
            changeKind,
            oldValue: hasOld ? oldN : null,
            newValue: newN,
            delta: round2(newN - oldN),
            unit: spec.unit ?? null,
          })
        );
      }
      continue;
    }

    if (spec.kind === 'boolean') {
      const oldB = Boolean(oldObj[spec.field]);
      const newB = Boolean(newObj[spec.field]);
      if (oldB !== newB) {
        const fmt = spec.formatBoolean ?? ((b: boolean) => (b ? 'ใช่' : 'ไม่'));
        diffs.push(
          sanitizeFieldDiff({
            field: spec.field,
            label: spec.label,
            changeKind: 'update',
            oldValue: fmt(oldB),
            newValue: fmt(newB),
            delta: null,
            unit: null,
          })
        );
      }
      continue;
    }

    // string
    const oldS = String(oldObj[spec.field] ?? '').trim();
    const newS = String(newObj[spec.field] ?? '').trim();
    if (oldS !== newS) {
      const changeKind =
        !oldS && newS ? 'add' : oldS && !newS ? 'remove' : 'update';
      diffs.push(
        sanitizeFieldDiff({
          field: spec.field,
          label: spec.label,
          changeKind,
          oldValue: oldS || null,
          newValue: newS || null,
          delta: null,
          unit: spec.unit ?? null,
        })
      );
    }
  }

  return diffs.slice(0, MAX_CHANGES_PER_ENTRY);
}

export function formatFoilRollTargetLabel(roll: {
  width?: number | string;
  pattern?: string;
  lotNumber?: string;
  rollNumber?: string;
}): string {
  const parts = [
    roll.width ? `หน้า ${roll.width} มม.` : '',
    roll.pattern ? `${roll.pattern}` : '',
    roll.lotNumber ? `ล็อต ${roll.lotNumber}` : '',
    roll.rollNumber ? `#${roll.rollNumber}` : '',
  ].filter(Boolean);
  return clip(parts.join(' · ') || 'ม้วนฟอยล์', 240);
}

// --- Domain-specific Change Builders ---

export function buildFoilRollCreateChanges(roll: FoilRoll): ChangeLogFieldDiff[] {
  return buildCreateDiffs([
    { field: 'lotNumber', label: 'ล็อต', value: roll.lotNumber },
    { field: 'rollNumber', label: 'เบอร์ม้วน', value: roll.rollNumber },
    { field: 'width', label: 'หน้ากว้าง', value: roll.width, unit: 'มม.' },
    { field: 'pattern', label: 'ลาย/สีท้อง', value: roll.pattern },
    { field: 'totalMeters', label: 'ความยาวรับเข้า', value: roll.totalMeters, unit: 'ม.' },
    { field: 'remainingMeters', label: 'คงเหลือเริ่มต้น', value: roll.remainingMeters, unit: 'ม.' },
    { field: 'dateReceived', label: 'วันที่รับเข้า', value: roll.dateReceived },
    { field: 'notes', label: 'หมายเหตุ', value: roll.notes },
  ]);
}

export function buildFoilRollUpdateChanges(
  oldRoll: FoilRoll,
  newRoll: FoilRoll
): ChangeLogFieldDiff[] {
  return buildObjectUpdateDiffs(oldRoll, newRoll, [
    { field: 'lotNumber', label: 'ล็อต', kind: 'string' },
    { field: 'rollNumber', label: 'เบอร์ม้วน', kind: 'string' },
    { field: 'width', label: 'หน้ากว้าง', kind: 'number', unit: 'มม.' },
    { field: 'pattern', label: 'ลาย/สีท้อง', kind: 'string' },
    { field: 'totalMeters', label: 'ความยาวเต็มม้วน', kind: 'number', unit: 'ม.' },
    { field: 'remainingMeters', label: 'ยอดคงเหลือ', kind: 'number', unit: 'ม.' },
    { field: 'usedMeters', label: 'ยอดใช้งานสะสม', kind: 'number', unit: 'ม.' },
    { field: 'ngMeters', label: 'ยอด NG สะสม', kind: 'number', unit: 'ม.' },
    { field: 'dateReceived', label: 'วันที่รับเข้า', kind: 'string' },
    {
      field: 'isReverseSideOnly',
      label: 'ใช้ได้เฉพาะอีกด้าน',
      kind: 'boolean',
      formatBoolean: (b) => (b ? 'ใช่ (หน้าหลักมีปัญหา)' : 'ปกติ'),
    },
    { field: 'reverseSideReason', label: 'รายละเอียดสภาพม้วน', kind: 'string' },
    { field: 'notes', label: 'หมายเหตุ', kind: 'string' },
  ]);
}

export function buildFoilRollDeleteChanges(roll: FoilRoll): ChangeLogFieldDiff[] {
  return buildDeleteDiffs([
    { field: 'lotNumber', label: 'ล็อต', value: roll.lotNumber },
    { field: 'rollNumber', label: 'เบอร์ม้วน', value: roll.rollNumber },
    { field: 'width', label: 'หน้ากว้าง', value: roll.width, unit: 'มม.' },
    { field: 'pattern', label: 'ลาย/สีท้อง', value: roll.pattern },
    { field: 'remainingMeters', label: 'คงเหลือก่อนลบ', value: roll.remainingMeters, unit: 'ม.' },
    { field: 'totalMeters', label: 'ความยาวลูกเต็ม', value: roll.totalMeters, unit: 'ม.' },
  ]);
}

export function buildCutRecordCreateChanges(
  record: StockCutRecord
): ChangeLogFieldDiff[] {
  return buildCreateDiffs([
    { field: 'soNumber', label: 'รหัส SO / เหตุผล', value: record.soNumber },
    {
      field: 'cutStatus',
      label: 'สถานะการผลิต',
      value: record.cutStatus === 'reserved' ? 'จองรอตัด' : 'ตัดจริงแล้ว',
    },
    { field: 'usedMeters', label: 'เมตรตัดใช้งาน', value: record.usedMeters, unit: 'ม.' },
    { field: 'ngMeters', label: 'เมตรเสีย (NG)', value: record.ngMeters, unit: 'ม.' },
    { field: 'totalDeducted', label: 'รวมตัดออก', value: record.totalDeducted, unit: 'ม.' },
    { field: 'remainingBefore', label: 'คงเหลือก่อนตัด', value: record.remainingBefore, unit: 'ม.' },
    { field: 'remainingAfter', label: 'คงเหลือหลังตัด', value: record.remainingAfter, unit: 'ม.' },
    { field: 'productionRound', label: 'รอบผลิต', value: record.productionRound },
    { field: 'usageDate', label: 'วันที่ใช้', value: record.usageDate },
    { field: 'notes', label: 'หมายเหตุ', value: record.notes },
  ]);
}

export function buildCutRecordUpdateChanges(
  oldRecord: StockCutRecord,
  newRecord: Partial<StockCutRecord>
): ChangeLogFieldDiff[] {
  return buildObjectUpdateDiffs(oldRecord, newRecord, [
    { field: 'soNumber', label: 'รหัส SO / เหตุผล', kind: 'string' },
    { field: 'usedMeters', label: 'เมตรตัดใช้งาน', kind: 'number', unit: 'ม.' },
    { field: 'ngMeters', label: 'เมตรเสีย (NG)', kind: 'number', unit: 'ม.' },
    { field: 'totalDeducted', label: 'ยอดตัดสุทธิ', kind: 'number', unit: 'ม.' },
    { field: 'remainingAfter', label: 'คงเหลือหลังตัด', kind: 'number', unit: 'ม.' },
    { field: 'productionRound', label: 'รอบการผลิต', kind: 'string' },
    { field: 'usageDate', label: 'วันที่ตัด', kind: 'string' },
    { field: 'recordedBy', label: 'ผู้บันทึก', kind: 'string' },
    { field: 'notes', label: 'หมายเหตุ', kind: 'string' },
  ]);
}

export function buildCutRecordDeleteChanges(
  record: StockCutRecord
): ChangeLogFieldDiff[] {
  return buildDeleteDiffs([
    { field: 'soNumber', label: 'รหัส SO / เหตุผล', value: record.soNumber },
    { field: 'usedMeters', label: 'เมตรใช้งานที่คืน', value: record.usedMeters, unit: 'ม.' },
    { field: 'ngMeters', label: 'NG ที่คืน', value: record.ngMeters, unit: 'ม.' },
    { field: 'totalDeducted', label: 'ยอดรวมที่คืนเข้าม้วน', value: record.totalDeducted, unit: 'ม.' },
    { field: 'usageDate', label: 'วันที่ตัดเดิม', value: record.usageDate },
  ]);
}

export function buildCutRecordReallocateChanges(
  oldRecord: StockCutRecord,
  newRoll: FoilRoll
): ChangeLogFieldDiff[] {
  const oldRollLabel = `${oldRecord.lotNumber} #${oldRecord.rollNumber} (${oldRecord.width} มม. · ${oldRecord.pattern})`;
  const newRollLabel = `${newRoll.lotNumber} #${newRoll.rollNumber} (${newRoll.width} มม. · ${newRoll.pattern})`;
  return [
    sanitizeFieldDiff({
      field: 'foilId',
      label: 'ม้วนฟอยล์ที่ใช้ตัด',
      changeKind: 'update',
      oldValue: oldRollLabel,
      newValue: newRollLabel,
      delta: null,
      unit: null,
    }),
    sanitizeFieldDiff({
      field: 'totalDeducted',
      label: 'ปริมาณที่โอนย้าย',
      changeKind: 'update',
      oldValue: round2(oldRecord.totalDeducted),
      newValue: round2(oldRecord.totalDeducted),
      delta: null,
      unit: 'ม.',
    }),
  ];
}

export function buildCompletedCutReallocateChanges(params: {
  oldRecord: StockCutRecord;
  sourceRollBefore: FoilRoll;
  sourceRollAfter: FoilRoll;
  targetRollBefore: FoilRoll;
  targetRollAfter: FoilRoll;
  crossSpec: boolean;
  reason: string;
}): ChangeLogFieldDiff[] {
  const {
    oldRecord,
    sourceRollBefore,
    sourceRollAfter,
    targetRollBefore,
    targetRollAfter,
    crossSpec,
    reason,
  } = params;
  const oldRollLabel = `${sourceRollBefore.lotNumber} #${sourceRollBefore.rollNumber} (${sourceRollBefore.width} มม. · ${sourceRollBefore.pattern})`;
  const newRollLabel = `${targetRollAfter.lotNumber} #${targetRollAfter.rollNumber} (${targetRollAfter.width} มม. · ${targetRollAfter.pattern})`;
  const diffs: ChangeLogFieldDiff[] = [
    sanitizeFieldDiff({
      field: 'foilId',
      label: 'ย้ายใบตัดจริงข้ามม้วน',
      changeKind: 'update',
      oldValue: oldRollLabel,
      newValue: newRollLabel,
      delta: null,
      unit: null,
    }),
    sanitizeFieldDiff({
      field: 'totalDeducted',
      label: 'ปริมาณตัดจริงที่โอนย้าย',
      changeKind: 'update',
      oldValue: round2(oldRecord.totalDeducted),
      newValue: round2(oldRecord.totalDeducted),
      delta: null,
      unit: 'ม.',
    }),
    sanitizeFieldDiff({
      field: 'sourceRemainingMeters',
      label: `คงเหลือม้วนเดิม (${sourceRollBefore.lotNumber} #${sourceRollBefore.rollNumber})`,
      changeKind: 'update',
      oldValue: round2(sourceRollBefore.remainingMeters),
      newValue: round2(sourceRollAfter.remainingMeters),
      delta: round2(
        Number(sourceRollAfter.remainingMeters || 0) - Number(sourceRollBefore.remainingMeters || 0)
      ),
      unit: 'ม.',
    }),
    sanitizeFieldDiff({
      field: 'targetRemainingMeters',
      label: `คงเหลือม้วนใหม่ (${targetRollBefore.lotNumber} #${targetRollBefore.rollNumber})`,
      changeKind: 'update',
      oldValue: round2(targetRollBefore.remainingMeters),
      newValue: round2(targetRollAfter.remainingMeters),
      delta: round2(
        Number(targetRollAfter.remainingMeters || 0) - Number(targetRollBefore.remainingMeters || 0)
      ),
      unit: 'ม.',
    }),
  ];

  if (crossSpec) {
    diffs.push(
      sanitizeFieldDiff({
        field: 'specChange',
        label: 'การย้ายข้ามสเปก',
        changeKind: 'update',
        oldValue: `${oldRecord.width} มม. · ${oldRecord.pattern}`,
        newValue: `${targetRollAfter.width} มม. · ${targetRollAfter.pattern}`,
        delta: null,
        unit: null,
      })
    );
  }

  if (reason && reason.trim()) {
    diffs.push(
      sanitizeFieldDiff({
        field: 'reallocatedReason',
        label: 'เหตุผลการย้าย',
        changeKind: 'add',
        oldValue: null,
        newValue: reason.trim(),
        delta: null,
        unit: null,
      })
    );
  }

  return diffs;
}

export function buildCutRecordConfirmChanges(
  record: StockCutRecord,
  rollBeforeRemaining?: number,
  rollAfterRemaining?: number
): ChangeLogFieldDiff[] {
  const diffs: ChangeLogFieldDiff[] = [
    sanitizeFieldDiff({
      field: 'cutStatus',
      label: 'สถานะการผลิต',
      changeKind: 'update',
      oldValue: 'จองรอตัด',
      newValue: 'ตัดจริงแล้ว',
      delta: null,
      unit: null,
    }),
  ];
  if (
    typeof rollBeforeRemaining === 'number' &&
    typeof rollAfterRemaining === 'number'
  ) {
    diffs.push(
      sanitizeFieldDiff({
        field: 'remainingMeters',
        label: 'คงเหลือของม้วน',
        changeKind: 'update',
        oldValue: round2(rollBeforeRemaining),
        newValue: round2(rollAfterRemaining),
        delta: round2(rollAfterRemaining - rollBeforeRemaining),
        unit: 'ม.',
      })
    );
  }
  return diffs;
}

export function buildCutRecordCancelChanges(
  record: StockCutRecord,
  reason?: string
): ChangeLogFieldDiff[] {
  const diffs: ChangeLogFieldDiff[] = [
    sanitizeFieldDiff({
      field: 'cutStatus',
      label: 'สถานะการผลิต',
      changeKind: 'update',
      oldValue: record.cutStatus === 'reserved' ? 'จองรอตัด' : 'ตัดจริงแล้ว',
      newValue: 'ยกเลิกแล้ว',
      delta: null,
      unit: null,
    }),
    sanitizeFieldDiff({
      field: 'totalDeducted',
      label: 'ยอดตัดรายการนี้',
      changeKind: 'remove',
      oldValue: round2(record.totalDeducted),
      newValue: 0,
      delta: round2(-Number(record.totalDeducted || 0)),
      unit: 'ม.',
    }),
  ];
  if (reason) {
    diffs.push(
      sanitizeFieldDiff({
        field: 'cancelReason',
        label: 'เหตุผลการยกเลิก',
        changeKind: 'add',
        oldValue: null,
        newValue: reason,
      })
    );
  }
  return diffs;
}

export function buildSandwichCreateChanges(
  record: PuSandwichCutRecord
): ChangeLogFieldDiff[] {
  return buildCreateDiffs([
    { field: 'soNumber', label: 'รหัส SO', value: record.soNumber },
    { field: 'coilColor', label: 'สีคอยล์', value: record.coilColor },
    { field: 'coilNumber', label: 'เบอร์คอยล์', value: record.coilNumber },
    { field: 'thickness', label: 'ความหนา', value: record.thickness },
    { field: 'steelOrigin', label: 'ชนิดเหล็ก', value: record.steelOrigin },
    { field: 'weightBefore', label: 'น้ำหนักก่อนใช้', value: record.weightBefore, unit: 'กก.' },
    { field: 'weightAfter', label: 'น้ำหนักหลังใช้', value: record.weightAfter, unit: 'กก.' },
    { field: 'weightUsed', label: 'น้ำหนักที่ใช้', value: record.weightUsed, unit: 'กก.' },
    { field: 'soLengthMeters', label: 'ความยาวตาม SO', value: record.soLengthMeters, unit: 'ม.' },
    { field: 'ngKg', label: 'NG เสียหาย (กก.)', value: record.ngKg, unit: 'กก.' },
    { field: 'ngMeters', label: 'NG เสียหาย (ม.)', value: record.ngMeters, unit: 'ม.' },
    { field: 'productionDate', label: 'วันที่ผลิต', value: record.productionDate },
    { field: 'notes', label: 'หมายเหตุ', value: record.notes },
  ]);
}

export function buildSandwichUpdateChanges(
  oldRecord: PuSandwichCutRecord,
  newRecord: PuSandwichCutRecord
): ChangeLogFieldDiff[] {
  return buildObjectUpdateDiffs(oldRecord, newRecord, [
    { field: 'soNumber', label: 'รหัส SO', kind: 'string' },
    { field: 'coilColor', label: 'สีคอยล์', kind: 'string' },
    { field: 'coilNumber', label: 'เบอร์คอยล์', kind: 'string' },
    { field: 'thickness', label: 'ความหนา', kind: 'string' },
    { field: 'steelOrigin', label: 'ชนิดเหล็ก', kind: 'string' },
    { field: 'weightBefore', label: 'น้ำหนักก่อนใช้', kind: 'number', unit: 'กก.' },
    { field: 'weightAfter', label: 'น้ำหนักหลังใช้', kind: 'number', unit: 'กก.' },
    { field: 'weightUsed', label: 'น้ำหนักที่ใช้', kind: 'number', unit: 'กก.' },
    { field: 'soLengthMeters', label: 'ความยาวตาม SO', kind: 'number', unit: 'ม.' },
    { field: 'ngKg', label: 'NG เสียหาย (กก.)', kind: 'number', unit: 'กก.' },
    { field: 'ngMeters', label: 'NG เสียหาย (ม.)', kind: 'number', unit: 'ม.' },
    { field: 'productionDate', label: 'วันที่ผลิต', kind: 'string' },
    { field: 'notes', label: 'หมายเหตุ', kind: 'string' },
  ]);
}

export function buildSandwichDeleteChanges(
  record: PuSandwichCutRecord
): ChangeLogFieldDiff[] {
  return buildDeleteDiffs([
    { field: 'soNumber', label: 'รหัส SO', value: record.soNumber },
    { field: 'coilColor', label: 'สีคอยล์', value: record.coilColor },
    { field: 'coilNumber', label: 'เบอร์คอยล์', value: record.coilNumber },
    { field: 'weightUsed', label: 'น้ำหนักที่ใช้', value: record.weightUsed, unit: 'กก.' },
    { field: 'soLengthMeters', label: 'ความยาวตาม SO', value: record.soLengthMeters, unit: 'ม.' },
  ]);
}

export function buildZeroOutChanges(
  roll: FoilRoll,
  zeroOut: boolean,
  restoredMeters?: number
): ChangeLogFieldDiff[] {
  const before = round2(roll.remainingMeters);
  const after = zeroOut ? 0 : round2(restoredMeters ?? roll.manualZeroedOriginalMeters ?? 0);
  return [
    sanitizeFieldDiff({
      field: 'remainingMeters',
      label: zeroOut ? 'ตัดยอดคงเหลือเป็น 0' : 'คืนค่ายอดคงเหลือ',
      changeKind: 'update',
      oldValue: before,
      newValue: after,
      delta: round2(after - before),
      unit: 'ม.',
    }),
    sanitizeFieldDiff({
      field: 'status',
      label: 'สถานะม้วน',
      changeKind: 'update',
      oldValue: roll.status === 'depleted' ? 'หมดม้วน' : 'พร้อมใช้',
      newValue: zeroOut || after <= 0 ? 'หมดม้วน' : 'พร้อมใช้',
    }),
  ];
}

export function buildCycleCountChanges(
  session: CycleCountSession,
  appliedCount: number,
  adjustedRollSummaries: Array<{ label: string; systemRemaining: number; physicalCount: number; variance: number }>
): ChangeLogFieldDiff[] {
  const diffs: ChangeLogFieldDiff[] = [
    sanitizeFieldDiff({
      field: 'period',
      label: 'งวดตรวจนับ',
      changeKind: 'add',
      oldValue: null,
      newValue: session.period,
    }),
    sanitizeFieldDiff({
      field: 'status',
      label: 'สถานะงวดนับ',
      changeKind: 'update',
      oldValue: 'draft',
      newValue: `${session.status} (ปรับยอด ${appliedCount} ม้วน)`,
    }),
  ];

  for (const adj of adjustedRollSummaries.slice(0, MAX_CHANGES_PER_ENTRY - 2)) {
    diffs.push(
      sanitizeFieldDiff({
        field: 'physicalCount',
        label: adj.label,
        changeKind: 'update',
        oldValue: round2(adj.systemRemaining),
        newValue: round2(adj.physicalCount),
        delta: round2(adj.variance),
        unit: 'ม.',
      })
    );
  }
  return diffs;
}

export function buildRoleChangeChanges(
  targetEmail: string,
  oldProfile: StaffRoleProfile | null,
  newProfile: StaffRoleProfile | null
): ChangeLogFieldDiff[] {
  if (!oldProfile && newProfile) {
    return buildCreateDiffs([
      { field: 'email', label: 'อีเมลพนักงาน', value: targetEmail },
      { field: 'displayName', label: 'ชื่อแสดงผล', value: newProfile.displayName || targetEmail },
      { field: 'role', label: 'ระดับสิทธิ์', value: newProfile.role },
      { field: 'isActive', label: 'สถานะใช้งาน', value: newProfile.isActive ? 'เปิดใช้งาน' : 'ปิดใช้งาน' },
    ]);
  }
  if (oldProfile && !newProfile) {
    return buildDeleteDiffs([
      { field: 'email', label: 'อีเมลที่เพิกถอนสิทธิ์', value: targetEmail },
      { field: 'role', label: 'สิทธิ์เดิม', value: oldProfile.role },
    ]);
  }
  if (oldProfile && newProfile) {
    return buildObjectUpdateDiffs(oldProfile, newProfile, [
      { field: 'displayName', label: 'ชื่อแสดงผล', kind: 'string' },
      { field: 'role', label: 'ระดับสิทธิ์', kind: 'string' },
      {
        field: 'isActive',
        label: 'สถานะสิทธิ์',
        kind: 'boolean',
        formatBoolean: (b) => (b ? 'เปิดใช้งาน' : 'ระงับ (Visitor)'),
      },
    ]);
  }
  return [];
}

export function summarizeChangeDiffs(
  action: ChangeLogAction,
  changes: ChangeLogFieldDiff[],
  fallbackTarget?: string
): string {
  if (changes.length === 0) {
    return clip(fallbackTarget || 'บันทึกการเปลี่ยนแปลงข้อมูล', 600);
  }
  const parts = changes.slice(0, 6).map((d) => {
    const unit = d.unit ? ` ${d.unit}` : '';
    const delta =
      typeof d.delta === 'number' && d.delta !== 0
        ? ` (${d.delta > 0 ? `+${d.delta}` : d.delta}${unit})`
        : '';
    if (d.changeKind === 'add') {
      return `+ ${d.label}: ${d.newValue ?? '-'}${unit}`;
    }
    if (d.changeKind === 'remove') {
      return `- ${d.label}: ${d.oldValue ?? '-'}${unit}`;
    }
    return `${d.label}: ${d.oldValue ?? '-'} → ${d.newValue ?? '-'}${unit}${delta}`;
  });
  const suffix = changes.length > 6 ? ` (+อีก ${changes.length - 6} จุด)` : '';
  return clip(`${parts.join(' | ')}${suffix}`, 600);
}

export function buildChangeLogEntry(params: {
  id?: string;
  timestamp?: string;
  action: ChangeLogAction;
  module: ChangeLogModule;
  visibilityScope?: ChangeLogVisibilityScope;
  targetId: string;
  targetLabel: string;
  actorEmail: string;
  actorName?: string;
  actorRole: StaffRole;
  changes: ChangeLogFieldDiff[];
  summary?: string;
  reason?: string;
}): ChangeLogEntry {
  const timestamp = params.timestamp || new Date().toISOString();
  const cleanEmail = normalizeEmail(params.actorEmail) || 'unknown@local';
  const actorName = clip(params.actorName || cleanEmail.split('@')[0] || 'เจ้าหน้าที่', 120);
  const visibilityScope =
    params.visibilityScope || computeVisibilityScope(params.action, params.module);
  const sanitizedChanges = (params.changes || [])
    .slice(0, MAX_CHANGES_PER_ENTRY)
    .map(sanitizeFieldDiff);
  const summary = clip(
    params.summary || summarizeChangeDiffs(params.action, sanitizedChanges, params.targetLabel),
    600
  );
  const safeId =
    (params.id || `chg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`)
      .replace(/[^a-zA-Z0-9_\-]/g, '_')
      .slice(0, 120);

  const entry: ChangeLogEntry = {
    id: safeId,
    timestamp: clip(timestamp, 64),
    dateKey: toLocalDateKey(timestamp),
    action: params.action,
    module: params.module,
    visibilityScope,
    targetId: clip(params.targetId || safeId, 128) || safeId,
    targetLabel: clip(params.targetLabel || params.targetId || '-', 240) || '-',
    actorEmail: clip(cleanEmail, 160),
    actorName,
    actorRole: params.actorRole,
    changes: sanitizedChanges,
    summary,
  };

  if (params.reason && params.reason.trim()) {
    entry.reason = clip(params.reason, 300);
  }
  return entry;
}

// --- LocalStorage Cache & Pending Offline Queue ---

export function loadStoredChangeLogs(): ChangeLogEntry[] {
  try {
    const raw = localStorage.getItem(scopeKey(CHANGE_LOGS_CACHE_BASE));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveStoredChangeLogs(logs: ChangeLogEntry[]): void {
  try {
    const trimmed = logs.slice(0, MAX_CACHED_LOGS);
    localStorage.setItem(scopeKey(CHANGE_LOGS_CACHE_BASE), JSON.stringify(trimmed));
  } catch (err) {
    console.warn('Failed to save change logs cache:', err);
  }
}

export function loadPendingChangeLogs(): ChangeLogEntry[] {
  try {
    const raw = localStorage.getItem(scopeKey(CHANGE_LOGS_PENDING_BASE));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function savePendingChangeLogs(logs: ChangeLogEntry[]): void {
  try {
    localStorage.setItem(
      scopeKey(CHANGE_LOGS_PENDING_BASE),
      JSON.stringify(logs.slice(0, MAX_CACHED_LOGS))
    );
  } catch (err) {
    console.warn('Failed to save pending change logs queue:', err);
  }
}

export function enqueuePendingChangeLog(entry: ChangeLogEntry): void {
  const current = loadPendingChangeLogs();
  if (current.some((item) => item.id === entry.id)) return;
  savePendingChangeLogs([entry, ...current]);
}

export function removePendingChangeLog(logId: string): void {
  const current = loadPendingChangeLogs();
  const next = current.filter((item) => item.id !== logId);
  if (next.length !== current.length) {
    savePendingChangeLogs(next);
  }
}

// --- Labels & CSV Export ---

export const ACTION_LABELS: Record<ChangeLogAction, string> = {
  CREATE: 'เพิ่มค่าใหม่',
  UPDATE: 'แก้ไขจุด',
  ADJUST: 'ปรับยอด',
  REALLOCATE: 'ย้ายม้วน',
  VERIFY: 'ตรวจรับรอง',
  CANCEL: 'ยกเลิกงาน',
  DELETE: 'ลบข้อมูล',
  ROLE_CHANGE: 'เปลี่ยนสิทธิ์',
};

export const MODULE_LABELS: Record<ChangeLogModule, string> = {
  foil_roll: 'ม้วนฟอยล์',
  foil_cut: 'ตัดฟอยล์ SO',
  sandwich_cut: 'งานแซนวิช PU',
  cycle_count: 'ตรวจนับสต๊อก',
  integrity_fix: 'ซ่อมความต่อเนื่อง',
  staff_access: 'สิทธิ์ผู้ใช้งาน',
};

export function exportChangeLogsToCSV(logs: ChangeLogEntry[]): { ok: boolean; count: number } {
  if (!logs || logs.length === 0) {
    return { ok: false, count: 0 };
  }

  const headers = [
    'วันเวลา',
    'รหัสวันที่',
    'ประเภทเหตุการณ์',
    'หมวดงาน',
    'ขอบเขตสิทธิ์',
    'ผู้ทำรายการ',
    'อีเมล',
    'บทบาท',
    'เป้าหมาย',
    'สรุปการเปลี่ยนแปลง',
    'รายละเอียดจุดแก้ไขและค่าที่เพิ่ม',
    'เหตุผล',
  ];

  const escapeCSV = (val: string | number | undefined | null) => {
    if (val === undefined || val === null) return '""';
    return `"${String(val).replace(/"/g, '""')}"`;
  };

  const rows = logs.map((log) => {
    const diffStr = (log.changes || [])
      .map((c) => {
        const unit = c.unit ? ` ${c.unit}` : '';
        if (c.changeKind === 'add') return `[+เพิ่ม ${c.label}]: ${c.newValue ?? '-'}${unit}`;
        if (c.changeKind === 'remove') return `[-ลบ ${c.label}]: ${c.oldValue ?? '-'}${unit}`;
        const delta =
          typeof c.delta === 'number' && c.delta !== 0
            ? ` (${c.delta > 0 ? `+${formatMeters(c.delta)}` : formatMeters(c.delta)}${unit})`
            : '';
        return `[แก้ ${c.label}]: ${c.oldValue ?? '-'} -> ${c.newValue ?? '-'}${unit}${delta}`;
      })
      .join('; ');

    return [
      escapeCSV(formatThaiDateTime(log.timestamp)),
      escapeCSV(log.dateKey),
      escapeCSV(ACTION_LABELS[log.action] || log.action),
      escapeCSV(MODULE_LABELS[log.module] || log.module),
      escapeCSV(log.visibilityScope === 'admin_only' ? 'Admin Only' : 'Staff + Admin'),
      escapeCSV(log.actorName),
      escapeCSV(log.actorEmail),
      escapeCSV(log.actorRole.toUpperCase()),
      escapeCSV(log.targetLabel),
      escapeCSV(log.summary),
      escapeCSV(diffStr),
      escapeCSV(log.reason || ''),
    ].join(',');
  });

  const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const now = new Date();
  const dateStr = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(
    now.getDate()
  ).padStart(2, '0')}`;
  a.download = `รายงานประวัติการเปลี่ยนแปลง_ChangeLog_${dateStr}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return { ok: true, count: logs.length };
}
