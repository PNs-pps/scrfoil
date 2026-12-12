import React, { useEffect, useMemo, useState } from 'react';
import { FoilRoll, StaffRole, StockCutRecord } from '../types';
import { formatMeters } from '../utils/formatters';
import { calculateRollReservationMetrics } from '../utils/reservationHelpers';
import {
  canRelocateCompletedCut,
  isCrossSpecMove,
  simulateCompletedCutRelocation,
} from '../utils/rollRelocation';
import { signedTotalDeducted } from '../utils/cutDeduction';
import { FoilStatusTube } from './FoilStatusTube';
import { RollIdentityBadges } from './RollIdentityBadges';
import {
  X,
  ArrowRight,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  ShieldAlert,
  Lock,
  Search,
  AlertTriangle,
  WifiOff,
  RotateCcw,
} from 'lucide-react';

export interface ReallocateSubmitOptions {
  reason?: string;
  allowCrossSpec?: boolean;
}

interface ReallocateRollModalProps {
  isOpen: boolean;
  onClose: () => void;
  record: StockCutRecord | null;
  availableRolls: FoilRoll[];
  existingRecords?: StockCutRecord[];
  accountRole?: StaffRole;
  actorEmail?: string;
  onConfirmReallocate: (
    recordId: string,
    newRollId: string,
    options?: ReallocateSubmitOptions
  ) => Promise<void> | void;
}

const QUICK_RELOCATION_REASONS = [
  'ลงเลขม้วนผิดขณะบันทึกตัดจริง',
  'หน้างานสับเปลี่ยนใช้ม้วนสำรองแทน',
  'ระบุล็อต/เบอร์ม้วนสลับกับใบงานอื่น',
];

export const ReallocateRollModal: React.FC<ReallocateRollModalProps> = ({
  isOpen,
  onClose,
  record,
  availableRolls,
  existingRecords = [],
  accountRole = 'staff',
  actorEmail = '',
  onConfirmReallocate,
}) => {
  const [selectedNewRollId, setSelectedNewRollId] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [filterSameSpec, setFilterSameSpec] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [reason, setReason] = useState('');
  const [confirmCrossSpec, setConfirmCrossSpec] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !record?.id) return;
    setSelectedNewRollId('');
    setFilterSameSpec(true);
    setSearchQuery('');
    setReason('');
    setConfirmCrossSpec(false);
    setSubmitError(null);
  }, [isOpen, record?.id]);

  // Reset cross-spec confirmation whenever the selected target roll changes
  useEffect(() => {
    setConfirmCrossSpec(false);
    setSubmitError(null);
  }, [selectedNewRollId, filterSameSpec]);

  const isCompletedCut = Boolean(
    record && record.cutStatus !== 'reserved' && record.cutStatus !== 'cancelled'
  );
  const isAdmin = accountRole === 'admin';
  const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;

  const completedEligibility = useMemo(
    () => (record && isCompletedCut ? canRelocateCompletedCut(record) : { allowed: true }),
    [record, isCompletedCut]
  );

  const currentRoll = useMemo(
    () => (record ? availableRolls.find((r) => r.id === record.foilId) : undefined),
    [availableRolls, record]
  );

  const totalMetersNeeded = useMemo(() => {
    if (!record) return 0;
    return isCompletedCut
      ? signedTotalDeducted(record)
      : (Number(record.usedMeters) || 0) + (Number(record.ngMeters) || 0);
  }, [record, isCompletedCut]);

  const candidateRolls = useMemo(() => {
    if (!record) return [];
    const q = searchQuery.trim().toLowerCase();
    return availableRolls
      .filter((r) => {
        if (r.id === record.foilId) return false;
        if (r.status === 'depleted' || r.isZeroedOut) return false;
        if (filterSameSpec && isCrossSpecMove(record, r)) {
          return false;
        }
        if (q) {
          const hay = `${r.lotNumber} ${r.rollNumber} ${r.width} ${r.pattern}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const aSame = !isCrossSpecMove(record, a) ? 0 : 1;
        const bSame = !isCrossSpecMove(record, b) ? 0 : 1;
        if (aSame !== bSame) return aSame - bSame;
        return Number(b.remainingMeters || 0) - Number(a.remainingMeters || 0);
      });
  }, [availableRolls, record, filterSameSpec, searchQuery]);

  const selectedNewRoll = useMemo(
    () => availableRolls.find((r) => r.id === selectedNewRollId),
    [availableRolls, selectedNewRollId]
  );

  const selectedCrossSpec = Boolean(
    record && selectedNewRoll && isCrossSpecMove(record, selectedNewRoll)
  );

  const selectedNewRollMetrics = useMemo(
    () =>
      selectedNewRoll
        ? calculateRollReservationMetrics(selectedNewRoll, existingRecords)
        : null,
    [selectedNewRoll, existingRecords]
  );

  const completedSimulation = useMemo(() => {
    if (!isCompletedCut || !record || !currentRoll || !selectedNewRoll) return null;
    const sourceRecords = existingRecords.filter((r) => r.foilId === currentRoll.id);
    const targetRecords = existingRecords.filter((r) => r.foilId === selectedNewRoll.id);
    return simulateCompletedCutRelocation({
      sourceRoll: currentRoll,
      targetRoll: selectedNewRoll,
      recordToMove: record,
      sourceRollRecords: sourceRecords,
      targetRollRecords: targetRecords,
      reason: reason || 'จำลองยอด',
      allowCrossSpec: true,
      reallocatedBy: actorEmail || 'Admin',
      requireReason: false,
    });
  }, [
    isCompletedCut,
    record,
    currentRoll,
    selectedNewRoll,
    existingRecords,
    reason,
    actorEmail,
  ]);

  if (!isOpen || !record) return null;

  const trimmedReason = reason.trim();
  const canSubmitReservation = Boolean(selectedNewRollId && !isSubmitting);
  const canSubmitCompleted = Boolean(
    isAdmin &&
      isOnline &&
      completedEligibility.allowed &&
      selectedNewRollId &&
      completedSimulation?.ok &&
      trimmedReason.length > 0 &&
      (!selectedCrossSpec || confirmCrossSpec) &&
      !isSubmitting
  );

  const canSubmit = isCompletedCut ? canSubmitCompleted : canSubmitReservation;

  const handleSubmit = async () => {
    if (!canSubmit || !selectedNewRollId) return;
    setSubmitError(null);
    try {
      setIsSubmitting(true);
      await onConfirmReallocate(record.id, selectedNewRollId, {
        reason: isCompletedCut ? trimmedReason : undefined,
        allowCrossSpec: isCompletedCut ? selectedCrossSpec && confirmCrossSpec : undefined,
      });
      onClose();
    } catch (err: any) {
      console.error('Error reallocating roll:', err);
      setSubmitError(err?.message || 'เกิดข้อผิดพลาดในการย้ายม้วนฟอยล์ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-3 bg-slate-900/65 backdrop-blur-xs"
      onClick={() => {
        if (!isSubmitting) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={
          isCompletedCut ? 'ย้ายใบตัดสต๊อกจริงข้ามม้วนฟอยล์' : 'เปลี่ยนม้วนฟอยล์สำหรับ SO'
        }
        className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl overflow-hidden flex flex-col max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className={`px-5 py-4 border-b flex items-center justify-between ${
            isCompletedCut
              ? 'bg-slate-900 text-white border-slate-800'
              : 'bg-slate-50/90 text-slate-900 border-slate-200'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`p-2 rounded-xl shrink-0 ${
                isCompletedCut
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-400/30'
                  : 'bg-amber-100 text-amber-700'
              }`}
            >
              <RefreshCw className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-bold leading-tight">
                  {isCompletedCut
                    ? 'ย้ายใบตัดสต๊อกจริงไปม้วนที่ถูกต้อง'
                    : 'เปลี่ยนม้วนฟอยล์สำหรับ SO (คิวจอง)'}
                </h3>
                {isCompletedCut && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-400 text-slate-950 text-[10px] font-extrabold uppercase tracking-wider">
                    <Lock className="w-3 h-3" />
                    Admin Only
                  </span>
                )}
              </div>
              <p
                className={`text-xs font-mono mt-0.5 truncate ${
                  isCompletedCut ? 'text-slate-300' : 'text-slate-500'
                }`}
              >
                SO:{' '}
                <span className={`font-bold ${isCompletedCut ? 'text-white' : 'text-slate-800'}`}>
                  {record.soNumber || '-'}
                </span>{' '}
                · ยอดตัดสุทธิ:{' '}
                <span className="font-bold tabular-nums">{formatMeters(totalMetersNeeded)} ม.</span>
                {record.usageDate ? ` · วันที่ตัด: ${record.usageDate}` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            aria-label="ปิด"
            className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
              isCompletedCut
                ? 'text-slate-400 hover:text-white hover:bg-slate-800'
                : 'text-slate-400 hover:text-slate-700 hover:bg-slate-200/60'
            }`}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4">
          {/* Guard: Non-admin blocked for completed cut */}
          {isCompletedCut && !isAdmin && (
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 text-xs flex items-start gap-2.5">
              <Lock className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold">จำกัดสิทธิ์เฉพาะผู้ดูแลระบบ (Admin)</div>
                <p className="mt-0.5 text-rose-800">
                  การย้ายใบตัดสต๊อกจริงข้ามม้วนมีผลต่อยอดคงเหลือและสายประวัติทั้งสองม้วน กรุณาติดต่อ Admin เพื่อดำเนินการ
                </p>
              </div>
            </div>
          )}

          {/* Guard: Cycle count / invalid completed record */}
          {isCompletedCut && !completedEligibility.allowed && (
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 text-xs flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold">ไม่สามารถย้ายรายการนี้ได้</div>
                <p className="mt-0.5 text-rose-800">{completedEligibility.reason}</p>
              </div>
            </div>
          )}

          {/* Guard: Offline notice for completed cut */}
          {isCompletedCut && !isOnline && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-xs flex items-center gap-2">
              <WifiOff className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                จำเป็นต้องเชื่อมต่ออินเทอร์เน็ตเพื่อประมวลผลย้ายข้ามม้วนแบบ Atomic Transaction บนฐานข้อมูลกลาง
              </span>
            </div>
          )}

          {/* Current Source Roll */}
          <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                {isCompletedCut ? 'ม้วนเดิมที่ลงตัดผิด' : 'ม้วนฟอยล์ปัจจุบันที่ผูกจองไว้'}
              </span>
              <span
                className={`text-xs px-2 py-0.5 rounded-md font-semibold font-mono tabular-nums border ${
                  isCompletedCut
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-amber-100 text-amber-900 border-amber-200'
                }`}
              >
                {isCompletedCut
                  ? `ตัดจริงไปแล้ว ${formatMeters(totalMetersNeeded)} ม.`
                  : `ผูกยอดจอง ${formatMeters(totalMetersNeeded)} ม.`}
              </span>
            </div>
            <RollIdentityBadges
              variant="card"
              width={currentRoll?.width ?? record.width}
              pattern={currentRoll?.pattern ?? record.pattern}
              lotNumber={currentRoll?.lotNumber ?? record.lotNumber}
              rollNumber={currentRoll?.rollNumber ?? record.rollNumber}
            />
            {currentRoll && (
              <div className="mt-2.5 pt-2.5 border-t border-slate-200">
                <FoilStatusTube
                  roll={currentRoll}
                  records={existingRecords}
                  size="sm"
                  showStats={false}
                  showLabels={true}
                />
              </div>
            )}
          </div>

          <div className="flex items-center justify-center text-slate-400">
            <ArrowRight className="w-5 h-5" />
          </div>

          {/* Target Roll Picker */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-bold text-slate-800">
                เลือกม้วนฟอยล์ใหม่ที่ถูกต้อง:
              </label>
              <label className="text-xs text-slate-700 flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={filterSameSpec}
                  onChange={(e) => setFilterSameSpec(e.target.checked)}
                  className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                />
                <span>
                  เฉพาะสเปกเดียวกัน (กว้าง {record.width} มม. / {record.pattern})
                </span>
              </label>
            </div>

            {!filterSameSpec && isCompletedCut && (
              <div className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-900 flex items-center gap-2">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                <span>
                  ปลดตัวกรองสเปกแล้ว: แสดงม้วนต่างหน้ากว้าง/ต่างลายด้วย (หากเลือกต่างสเปก ระบบจะขอให้ยืนยันซ้ำก่อนบันทึก)
                </span>
              </div>
            )}

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ค้นหาล็อต เบอร์ม้วน หน้ากว้าง หรือลาย..."
                className="w-full pl-8 pr-3 py-2 text-xs rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-amber-400/50 focus:border-amber-400"
              />
            </div>

            {candidateRolls.length === 0 ? (
              <div className="p-4 bg-amber-50 rounded-xl border border-amber-200 text-xs text-amber-800 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>ไม่พบม้วนอื่นที่พร้อมใช้งานตามเงื่อนไข (ลองล้างคำค้นหา หรือปลดตัวเลือกสเปกเดียวกัน)</span>
              </div>
            ) : (
              <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
                {candidateRolls.map((r) => {
                  const rMetrics = calculateRollReservationMetrics(r, existingRecords);
                  const rollIsCrossSpec = isCrossSpecMove(record, r);
                  const hasCapacity = isCompletedCut
                    ? Number(r.remainingMeters || 0) + 0.01 >= totalMetersNeeded
                    : rMetrics.projectedRemainingMeters >= totalMetersNeeded;
                  const isDisabled = isCompletedCut && !hasCapacity;
                  const isSelected = selectedNewRollId === r.id;

                  return (
                    <button
                      type="button"
                      key={r.id}
                      disabled={isDisabled}
                      onClick={() => {
                        if (!isDisabled) setSelectedNewRollId(r.id);
                      }}
                      className={`w-full text-left p-3 rounded-xl border transition-all ${
                        isDisabled
                          ? 'border-slate-200 bg-slate-50/70 opacity-60 cursor-not-allowed'
                          : isSelected
                          ? 'border-amber-500 bg-amber-50/60 ring-2 ring-amber-400/40 cursor-pointer'
                          : 'border-slate-200 hover:border-slate-300 bg-white cursor-pointer'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <input
                            type="radio"
                            name="targetRoll"
                            disabled={isDisabled}
                            checked={isSelected}
                            onChange={() => {
                              if (!isDisabled) setSelectedNewRollId(r.id);
                            }}
                            className="text-amber-600 focus:ring-amber-500 shrink-0"
                          />
                          <RollIdentityBadges
                            variant="row"
                            width={r.width}
                            pattern={r.pattern}
                            lotNumber={r.lotNumber}
                            rollNumber={r.rollNumber}
                          />
                          {rollIsCrossSpec && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-bold shrink-0">
                              ต่างสเปก
                            </span>
                          )}
                        </div>

                        <div className="text-right shrink-0 font-mono tabular-nums">
                          {isCompletedCut ? (
                            <>
                              <span
                                className={`text-xs font-bold ${
                                  hasCapacity ? 'text-emerald-700' : 'text-rose-600'
                                }`}
                              >
                                คงเหลือ {formatMeters(r.remainingMeters)} ม.
                              </span>
                              {rMetrics.reservedMeters > 0 && (
                                <span className="block text-[10px] text-amber-700">
                                  (ติดจอง {formatMeters(rMetrics.reservedMeters)} ม.)
                                </span>
                              )}
                              {!hasCapacity && (
                                <span className="block text-[10px] text-rose-600 font-sans">
                                  เมตรไม่พอสำหรับย้าย
                                </span>
                              )}
                            </>
                          ) : (
                            <>
                              <span
                                className={`text-xs font-bold ${
                                  hasCapacity ? 'text-emerald-700' : 'text-rose-600'
                                }`}
                              >
                                ว่าง {formatMeters(rMetrics.projectedRemainingMeters)} ม.
                              </span>
                              {!hasCapacity && (
                                <span className="block text-[10px] text-rose-500 font-sans">
                                  (เมตรไม่พอ)
                                </span>
                              )}
                            </>
                          )}
                        </div>
                      </div>

                      <div className="mt-2">
                        <FoilStatusTube
                          roll={r}
                          records={existingRecords}
                          size="sm"
                          showStats={false}
                          showLabels={true}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Preview: Reservation mode */}
          {!isCompletedCut && selectedNewRoll && selectedNewRollMetrics && (
            <div className="p-3 bg-emerald-50 rounded-xl border border-emerald-200 text-xs">
              <div className="flex items-center gap-1.5 font-bold text-emerald-900 mb-1">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>
                  พร้อมย้ายยอดจอง {formatMeters(totalMetersNeeded)} ม. เข้าม้วน หน้า{' '}
                  {selectedNewRoll.width} มม. · ลาย{selectedNewRoll.pattern} · ล็อต{' '}
                  {selectedNewRoll.lotNumber} · เบอร์ #{selectedNewRoll.rollNumber}
                </span>
              </div>
              <p className="text-emerald-800 text-[11px]">
                ระบบจะคืนยอดจองให้ม้วนเดิมอัตโนมัติ และหลอดสถานะจะคำนวณใหม่ทันที (คงเหลือหลังจองใหม่{' '}
                <span className="font-mono font-bold tabular-nums">
                  {formatMeters(
                    Math.max(0, selectedNewRollMetrics.projectedRemainingMeters - totalMetersNeeded)
                  )}{' '}
                  ม.
                </span>
                )
              </p>
            </div>
          )}

          {/* Two-Roll Impact Preview + Safety Gates for Completed Cut */}
          {isCompletedCut && selectedNewRoll && completedSimulation && (
            <div className="space-y-3">
              {!completedSimulation.ok ? (
                <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-bold">ไม่สามารถย้ายไปยังม้วนที่เลือกได้</div>
                    <p className="mt-0.5">{(completedSimulation as { error: string }).error}</p>
                  </div>
                </div>
              ) : (
                <>
                  {/* Split Two-Roll Impact Table */}
                  <div className="rounded-xl border border-slate-200 overflow-hidden bg-white">
                    <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-700 flex items-center justify-between">
                      <span>สรุปผลกระทบต่อยอดสต๊อกทั้ง 2 ม้วน (คำนวณสายโซ่ย้อนหลังอัตโนมัติ)</span>
                      <span className="font-mono tabular-nums text-slate-600">
                        โอนย้าย {formatMeters(completedSimulation.movedAmount)} ม.
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
                      {/* Left: Old roll restored */}
                      <div className="p-3.5 space-y-1.5">
                        <div className="text-[11px] font-bold text-emerald-700 flex items-center justify-between">
                          <span>ม้วนเดิม (คืนสต๊อก)</span>
                          <span className="font-mono tabular-nums bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded text-emerald-800">
                            +{formatMeters(completedSimulation.movedAmount)} ม.
                          </span>
                        </div>
                        <div className="text-xs font-semibold text-slate-800">
                          ล็อต {currentRoll?.lotNumber} #{currentRoll?.rollNumber}
                        </div>
                        <div className="text-xs font-mono tabular-nums flex items-center gap-1.5">
                          <span className="text-slate-500">
                            {formatMeters(completedSimulation.sourceResult.beforeRemaining)} ม.
                          </span>
                          <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                          <span className="font-bold text-emerald-700">
                            {formatMeters(completedSimulation.sourceResult.afterRemaining)} ม.
                          </span>
                        </div>
                        {completedSimulation.sourceResult.wasRestoredFromDepleted && (
                          <div className="text-[11px] text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-2 py-1 flex items-center gap-1.5">
                            <RotateCcw className="w-3 h-3 shrink-0" />
                            <span>กู้คืนม้วนจาก "หมดสต๊อก" กลับเป็นพร้อมใช้</span>
                          </div>
                        )}
                      </div>

                      {/* Right: New roll deducted */}
                      <div className="p-3.5 space-y-1.5">
                        <div className="text-[11px] font-bold text-amber-800 flex items-center justify-between">
                          <span>ม้วนใหม่ (รับยอดตัดจริง)</span>
                          <span className="font-mono tabular-nums bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded text-amber-900">
                            -{formatMeters(completedSimulation.movedAmount)} ม.
                          </span>
                        </div>
                        <div className="text-xs font-semibold text-slate-800">
                          ล็อต {selectedNewRoll.lotNumber} #{selectedNewRoll.rollNumber}
                        </div>
                        <div className="text-xs font-mono tabular-nums flex items-center gap-1.5">
                          <span className="text-slate-500">
                            {formatMeters(completedSimulation.targetResult.beforeRemaining)} ม.
                          </span>
                          <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                          <span className="font-bold text-slate-900">
                            {formatMeters(completedSimulation.targetResult.afterRemaining)} ม.
                          </span>
                        </div>
                        {completedSimulation.targetResult.becameDepleted && (
                          <div className="text-[11px] text-rose-800 bg-rose-50 border border-rose-200 rounded-lg px-2 py-1">
                            ม้วนนี้จะใช้หมด (0 ม.) และย้ายไปคลังม้วนหมด
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Reservation squeeze warning if target has pending reservations */}
                  {completedSimulation.reservedSqueezeWarning && (
                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-950 flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                      <div>
                        <div className="font-bold">คำเตือน: ม้วนปลายทางมีคิวจองค้างอยู่</div>
                        <p className="mt-0.5 font-mono tabular-nums">
                          หลังหักยอดตัดนี้จะคงเหลือจริง{' '}
                          {formatMeters(completedSimulation.targetResult.afterRemaining)} ม. แต่มีคิวจองค้าง{' '}
                          {formatMeters(completedSimulation.targetReservedMeters)} ม. (ขาด{' '}
                          {formatMeters(Math.abs(completedSimulation.targetAfterReservations))} ม.) — กรุณาสลับคิวจองบนม้วนนี้เพิ่มเติมหลังย้ายเสร็จ
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Cross-spec confirmation gate */}
                  {selectedCrossSpec && (
                    <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-300 text-xs text-rose-950 space-y-2">
                      <div className="flex items-start gap-2">
                        <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                        <div>
                          <div className="font-bold">
                            เตือนการย้ายข้ามสเปก (ต่างหน้ากว้าง / ต่างลาย)
                          </div>
                          <p className="mt-0.5">
                            ใบตัดเดิมระบุ{' '}
                            <span className="font-bold font-mono">
                              {record.width} มม. · {record.pattern}
                            </span>{' '}
                            แต่ม้วนปลายทางคือ{' '}
                            <span className="font-bold font-mono">
                              {selectedNewRoll.width} มม. · {selectedNewRoll.pattern}
                            </span>{' '}
                            ระบบจะปรับสเปกบนใบงานนี้ให้ตรงกับม้วนปลายทาง และบันทึกประวัติสเปกเดิมไว้ใน Audit Log
                          </p>
                        </div>
                      </div>
                      <label className="flex items-center gap-2 pt-1 font-bold text-rose-900 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={confirmCrossSpec}
                          onChange={(e) => setConfirmCrossSpec(e.target.checked)}
                          className="rounded border-rose-400 text-rose-600 focus:ring-rose-500"
                        />
                        <span>ฉันตรวจสอบหน้างานแล้ว และยืนยันการย้ายใบตัดนี้ข้ามหน้ากว้าง/ลาย</span>
                      </label>
                    </div>
                  )}
                </>
              )}

              {/* Mandatory Reason Field */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-slate-800">
                    เหตุผลการย้ายใบตัดจริง <span className="text-rose-600">* (บังคับระบุ)</span>
                  </label>
                  <span className="text-[11px] text-slate-400 font-mono">
                    {trimmedReason.length}/300
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_RELOCATION_REASONS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setReason(preset)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                        reason === preset
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
                <textarea
                  rows={2}
                  maxLength={300}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="ระบุสาเหตุที่ต้องย้ายใบตัดนี้ไปม้วนใหม่ เช่น ลงเลขม้วนผิดขณะตัดงานจริง..."
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-amber-400/50 focus:border-amber-500"
                />
              </div>
            </div>
          )}

          {submitError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{submitError}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
          <span className="text-[11px] text-slate-500">
            {isCompletedCut
              ? 'คำนวณยอดต่อเนื่องใหม่ทั้ง 2 ม้วนอัตโนมัติใน Transaction เดียว'
              : 'ย้ายคิวจองข้ามม้วนโดยยังไม่หักสต๊อกจริง'}
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-200 transition-colors cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="button"
              disabled={!canSubmit}
              onClick={handleSubmit}
              className={`px-5 py-2 rounded-xl text-xs font-bold transition-colors shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                isCompletedCut
                  ? 'bg-slate-900 hover:bg-slate-800 text-white'
                  : 'bg-amber-500 hover:bg-amber-600 text-slate-950'
              }`}
            >
              {isSubmitting
                ? 'กำลังย้ายและคำนวณยอดใหม่...'
                : isCompletedCut
                ? 'ยืนยันย้ายใบตัดจริง (Admin)'
                : 'ยืนยันเปลี่ยนม้วนฟอยล์'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
