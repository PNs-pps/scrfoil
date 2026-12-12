import React, { useState, useEffect } from 'react';
import { confirmAction } from '../utils/confirmAction';
import { useModalA11y } from '../hooks/useModalA11y';
import { StockCutRecord, FoilRoll, WIDTH_SPECIFICATIONS, SOAuditLogItem, StaffRole } from '../types';
import { 
  X, 
  ArrowLeft, 
  Calendar, 
  User, 
  FileText, 
  Layers, 
  Scissors, 
  AlertTriangle, 
  CheckCircle2, 
  ChevronRight,
  Clock,
  Tag,
  Copy,
  Check,
  Trash2,
  Lock,
  Pencil,
  History,
  ArrowRight,
  ShieldCheck,
  RefreshCw,
  Ban
} from 'lucide-react';
import { formatMeters, isRollDepleted, getRollDepletionDate, formatThaiDate, formatThaiDateTime, round2 } from '../utils/formatters';
import { getPatternStyle } from '../utils/patternStyles';
import {
  doesRecordBelongToRoll,
  findContaminatedRecordsForRoll,
  findMatchingRollForRecord,
  hasExplicitSpecConflict,
  isRecordSpecCompatibleWithRoll,
  normalizeLotRollPart,
} from '../utils/rollIdentity';
import { UserMode } from '../utils/auth';
import { computeRollReservationChain } from '../utils/reservationHelpers';
import { canRelocateCompletedCut } from '../utils/rollRelocation';
import { FoilStatusTube } from './FoilStatusTube';
import { RollIdentityBadges } from './RollIdentityBadges';

interface SODetailModalProps {
  record: StockCutRecord | null;
  rolls: FoilRoll[];
  records: StockCutRecord[];
  onClose: () => void;
  onDeleteRecord?: (recordId: string) => void;
  onEditRecord?: (record: StockCutRecord) => void;
  onVerifyRecord?: (record: StockCutRecord) => void;
  onConfirmProduction?: (recordId: string, soNumber: string) => Promise<void> | void;
  onReallocateRoll?: (record: StockCutRecord) => void;
  onCancelProduction?: (record: StockCutRecord) => void;
  onFixRoll?: (rollId: string, expectedRemaining: number, sumUsed?: number, sumNg?: number) => Promise<void> | void;
  onSeparateCrossSpec?: (rollId: string) => Promise<void> | void;
  userMode?: UserMode;
  accountRole?: StaffRole;
  onRequestUnlock?: () => void;
  auditLogs?: SOAuditLogItem[];
}

export const SODetailModal: React.FC<SODetailModalProps> = ({
  record,
  rolls,
  records,
  onClose,
  onDeleteRecord,
  onEditRecord,
  onVerifyRecord,
  onConfirmProduction,
  onReallocateRoll,
  onCancelProduction,
  onFixRoll,
  onSeparateCrossSpec,
  userMode = 'visitor',
  accountRole = 'staff',
  onRequestUnlock,
  auditLogs = [],
}) => {
  const [currentView, setCurrentView] = useState<'so' | 'roll'>('so');
  const [copied, setCopied] = useState(false);
  const [isFixingRoll, setIsFixingRoll] = useState(false);
  const [isSeparating, setIsSeparating] = useState(false);
  const [fixSuccess, setFixSuccess] = useState(false);

  // Filter audit logs specifically for this SO cut record
  const soAuditHistory = React.useMemo(() => {
    if (!record || !auditLogs) return [];
    return auditLogs.filter(
      (l) => l.recordId === record.id || (l.soNumber && l.soNumber === record.soNumber)
    );
  }, [record, auditLogs]);

  const reservationChainEntry = React.useMemo(() => {
    if (!record || record.cutStatus !== 'reserved') return null;
    const roll = findMatchingRollForRecord(rolls, record);
    if (!roll) return null;
    return computeRollReservationChain(roll, records).byRecordId.get(record.id) ?? null;
  }, [record, rolls, records]);

  // MUST be called unconditionally every render to obey Rules of Hooks
  const panelRef = useModalA11y(Boolean(record), onClose, 'รายละเอียด SO');

  useEffect(() => {
    if (record) {
      setCurrentView('so');
      setCopied(false);
    }
  }, [record]);

  if (!record) return null;

  // Find the matching foil roll strictly (id + width/pattern verification; never mix different specs)
  const matchedRoll = findMatchingRollForRecord(rolls, record);
  const hasRecordRollSpecConflict = Boolean(matchedRoll && hasExplicitSpecConflict(matchedRoll, record));

  const patternStyle = getPatternStyle(record.pattern);

  const knownRollIds = React.useMemo(() => new Set(rolls.map((r) => r.id)), [rolls]);

  // All cuts for this roll: STRICTLY require same roll + same width + same pattern
  const rollCuts = React.useMemo(() => {
    const list = matchedRoll
      ? records.filter((r) => doesRecordBelongToRoll(matchedRoll, r, knownRollIds))
      : records.filter(
          (r) =>
            (record.foilId ? r.foilId === record.foilId : true) &&
            r.lotNumber === record.lotNumber &&
            r.rollNumber === record.rollNumber &&
            isRecordSpecCompatibleWithRoll(
              { width: record.width, pattern: record.pattern },
              r
            )
        );
    return list.sort((a, b) => {
      const da = a.usageDate || a.recordedDate || a.createdAt || '';
      const db = b.usageDate || b.recordedDate || b.createdAt || '';
      return String(db).localeCompare(String(da));
    });
  }, [records, matchedRoll, record, knownRollIds]);

  // Detect any cross-spec contaminated cuts that had their foilId rewritten onto matchedRoll
  const contaminatedCuts = React.useMemo(() => {
    if (!matchedRoll) return [];
    return findContaminatedRecordsForRoll(matchedRoll, records);
  }, [matchedRoll, records]);

  // Actual countable cuts (excluding reserved and cancelled)
  const actualRollCuts = React.useMemo(() => {
    return rollCuts.filter((r) => r.cutStatus !== 'reserved' && r.cutStatus !== 'cancelled');
  }, [rollCuts]);

  const liveUsedMeters = React.useMemo(() => {
    return round2(actualRollCuts.reduce((sum, r) => sum + Math.abs(Number(r.usedMeters || 0)), 0));
  }, [actualRollCuts]);

  const liveNgMeters = React.useMemo(() => {
    return round2(actualRollCuts.reduce((sum, r) => sum + Math.abs(Number(r.ngMeters || 0)), 0));
  }, [actualRollCuts]);

  const liveTotalDeducted = React.useMemo(() => {
    return round2(
      actualRollCuts.reduce((sum, r) => {
        const rawTotal = Number(r.totalDeducted);
        const deducted = Number.isFinite(rawTotal)
          ? rawTotal
          : Math.abs(Number(r.usedMeters || 0)) + Math.abs(Number(r.ngMeters || 0));
        return sum + deducted;
      }, 0)
    );
  }, [actualRollCuts]);

  const currentRollTotal = matchedRoll
    ? Number(matchedRoll.totalMeters || 1000)
    : (record.remainingBefore || record.remainingAfter + record.totalDeducted || 1000);

  // Raw and clamped expected remaining based on spec-matched cuts
  const rawExpectedRemaining = React.useMemo(() => {
    return round2(currentRollTotal - liveTotalDeducted);
  }, [currentRollTotal, liveTotalDeducted]);

  const expectedRemaining = React.useMemo(() => {
    return round2(Math.max(0, rawExpectedRemaining));
  }, [rawExpectedRemaining]);

  const hasNegativeBalance = React.useMemo(() => {
    return (
      rawExpectedRemaining < -0.01 ||
      actualRollCuts.some(
        (c) => Number(c.remainingBefore) < -0.01 || Number(c.remainingAfter) < -0.01
      )
    );
  }, [rawExpectedRemaining, actualRollCuts]);

  const wouldAutoZeroScrapRoll = Boolean(
    matchedRoll &&
      !matchedRoll.isZeroedOut &&
      Number(matchedRoll.remainingMeters || 0) > 0 &&
      rawExpectedRemaining <= 0
  );

  const syncLockedReason =
    contaminatedCuts.length > 0
      ? `พบใบตัดต่างหน้ากว้าง/ลายปนอยู่ในม้วนนี้ ${contaminatedCuts.length} ใบ — ล็อกการอัปเดตอัตโนมัติจนกว่าจะแยกกลับม้วนที่ถูกต้อง`
      : wouldAutoZeroScrapRoll
        ? `🔒 ล็อกห้ามปรับม้วนที่ยังเหลือเศษ (${formatMeters(Number(matchedRoll?.remainingMeters || 0))} ม.) เป็น 0 อัตโนมัติ (คำนวณได้ ${formatMeters(rawExpectedRemaining)} ม.)`
        : hasNegativeBalance
          ? `🔒 พบยอดคำนวณหรือยอดหลังตัดติดลบ (${formatMeters(rawExpectedRemaining)} ม.) — ล็อกการอัปเดตอัตโนมัติ กรุณาตรวจสอบประวัติก่อน`
          : null;

  // Check if roll inventory state has discrepancy with cut history
  const isMismatch = React.useMemo(() => {
    if (!matchedRoll || actualRollCuts.length === 0) return false;
    const actualRem = Number(matchedRoll.remainingMeters || 0);
    const actualUsed = Number(matchedRoll.usedMeters || 0);
    return Math.abs(actualRem - expectedRemaining) > 0.05 || Math.abs(actualUsed - liveUsedMeters) > 0.05;
  }, [matchedRoll, actualRollCuts, expectedRemaining, liveUsedMeters]);

  // If the roll is zeroed out, it is 0. Otherwise, show live spec-matched remaining (unless locked by anomaly, then prefer roll's stored remaining if scrap > 0)
  const currentRollRemaining = matchedRoll?.isZeroedOut
    ? 0
    : actualRollCuts.length > 0 && !syncLockedReason
      ? expectedRemaining
      : (matchedRoll ? Number(matchedRoll.remainingMeters || 0) : record.remainingAfter);

  const displayUsedMeters = actualRollCuts.length > 0
    ? liveUsedMeters
    : (matchedRoll ? Number(matchedRoll.usedMeters || 0) : record.usedMeters);

  const displayNgMeters = actualRollCuts.length > 0
    ? liveNgMeters
    : (matchedRoll ? Number(matchedRoll.ngMeters || 0) : record.ngMeters);

  const rawPercentLeft = currentRollTotal > 0 ? (currentRollRemaining / currentRollTotal) * 100 : 0;
  const roundedPercentLeft = Math.round(rawPercentLeft);
  const rollPercentLeftLabel =
    currentRollRemaining > 0 && roundedPercentLeft === 0
      ? '<1'
      : String(Math.max(0, Math.min(100, roundedPercentLeft)));
  const rollPercentBarWidth =
    currentRollRemaining > 0
      ? Math.max(1, Math.min(100, roundedPercentLeft))
      : 0;

  const handleSyncRoll = async () => {
    if (!matchedRoll || !onFixRoll || syncLockedReason) return;
    setIsFixingRoll(true);
    try {
      await onFixRoll(matchedRoll.id, expectedRemaining, liveUsedMeters, liveNgMeters);
      setFixSuccess(true);
      setTimeout(() => setFixSuccess(false), 3000);
    } finally {
      setIsFixingRoll(false);
    }
  };

  const handleSeparateContaminated = async () => {
    if (!matchedRoll || !onSeparateCrossSpec) return;
    setIsSeparating(true);
    try {
      await onSeparateCrossSpec(matchedRoll.id);
    } finally {
      setIsSeparating(false);
    }
  };

  const handleCopyLine = () => {
    const sideText = record.isSilverSide ? ' [ท้องเงิน]' : record.isWhiteSide ? ' [ท้องขาว]' : '';
    const dateText = record.usageDate || record.recordedDate || (record.createdAt ? record.createdAt.slice(0, 10) : '');
    const text = [
      `📋 รายละเอียดตัดฟอยล์ SO: ${record.soNumber}`,
      `📅 วันที่ตัด: ${dateText}`,
      `🏷️ ม้วน: ล็อต ${record.lotNumber} | เบอร์ #${record.rollNumber}`,
      `📐 หน้ากว้าง: ${record.width} มม. (${WIDTH_SPECIFICATIONS[record.width] || ''})`,
      `🎨 ลายฟอยล์: ${record.pattern}${sideText}`,
      `✂️ ยอดตัดใช้งาน: ${formatMeters(record.usedMeters)} ม.` +
        (record.ngMeters > 0 ? ` (NG เสีย: ${formatMeters(record.ngMeters)} ม.)` : ''),
      `📉 รวมตัดออกสุทธิ: ${formatMeters(record.totalDeducted)} ม.`,
      `📊 คงเหลือในม้วน: ${formatMeters(record.remainingAfter)} ม.`,
      `👤 ผู้บันทึก: ${record.recordedBy || '-'}`,
      record.notes ? `📝 หมายเหตุ: ${record.notes}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  return (
    <div 
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/65 backdrop-blur-xs animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className="bg-white w-full max-w-lg rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92dvh] animate-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Header: ปุ้มย้อนกลับเหลือไว้แค่ซ้ายบนของหน้าต่าง */}
        <div className="px-4 sm:px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 min-w-0">
            {/* ปุ้มย้อนกลับซ้ายบน */}
            {currentView === 'roll' ? (
              <button
                type="button"
                onClick={() => setCurrentView('so')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs shadow-xs transition-transform active:scale-95 cursor-pointer shrink-0"
                title="ย้อนกลับไปหน้าข้อมูล SO"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>ย้อนกลับ</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onClose}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white font-medium text-xs transition-colors cursor-pointer shrink-0"
                title="ย้อนกลับ / ปิดหน้าต่าง"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>ย้อนกลับ</span>
              </button>
            )}
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-white leading-tight truncate">
                {currentView === 'so' ? (
                  <span>ใบสั่งผลิต SO: <strong className="text-amber-400 font-mono">{record.soNumber}</strong></span>
                ) : (
                  <span>รายละเอียดม้วนฟอยล์ที่ใช้</span>
                )}
              </h2>
              <p className="text-[11px] text-slate-300 truncate">
                {currentView === 'so'
                  ? `วันที่: ${record.usageDate || '-'} • บันทึก: ${record.recordedDate || '-'}`
                  : `หน้า ${matchedRoll?.width ?? record.width} มม. · ลาย${matchedRoll?.pattern ?? record.pattern} · ล็อต ${matchedRoll?.lotNumber ?? record.lotNumber} · เบอร์ #${matchedRoll?.rollNumber ?? record.rollNumber}`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {currentView === 'so' && (
              <button
                type="button"
                onClick={handleCopyLine}
                title="คัดลอกเพื่อส่ง LINE"
                className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
              >
                {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
              title="ปิด"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-4">
          {currentView === 'so' ? (
            /* VIEW 1: SO Cut Record Details */
            <div className="space-y-4">
              {/* SO Highlight Banner */}
              <div className="bg-gradient-to-r from-amber-50 to-orange-50/60 p-4 rounded-2xl border border-amber-200">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="text-[10px] font-bold text-amber-700 uppercase tracking-wider block">
                      รหัสคำสั่งผลิต (SO)
                    </span>
                    <span className="font-mono font-black text-2xl text-amber-950 tracking-tight">
                      {record.soNumber}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="text-[10px] font-semibold text-slate-500 block">วันที่ใช้งาน / วันที่ตัด</span>
                    <span className="font-mono font-bold text-slate-900 text-sm flex items-center justify-end gap-1">
                      <Calendar className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      <span>{formatThaiDate(record.usageDate || record.recordedDate) || '-'}</span>
                    </span>
                    {(record.usageDate || record.recordedDate) && (
                      <span className="text-[10px] font-mono text-slate-400 block">
                        ({record.usageDate || record.recordedDate})
                      </span>
                    )}
                  </div>
                </div>

                {record.notes && (
                  <div className="mt-2.5 pt-2.5 border-t border-amber-200/70 text-xs text-amber-900 bg-amber-100/50 p-2 rounded-xl">
                    <span className="font-bold">หมายเหตุ:</span> {record.notes}
                  </div>
                )}

                {/* Production Status Badge (เขียว: ตัดจริง / เหลือง: รอตัด) */}
                <div className="mt-2.5 pt-2 border-t border-amber-200/70 flex flex-wrap items-center justify-between gap-2 text-xs">
                  {record.cutStatus === 'reserved' ? (
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-100 text-amber-950 font-bold border border-amber-300">
                        <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
                        <span>สถานะ: 🟡 รอตัด (คิวจองฟอยล์)</span>
                      </span>
                      <span className="text-[11px] text-amber-800">
                        กันสต๊อกไว้แล้ว รอกดยืนยันเมื่อผลิตจริง
                      </span>
                    </div>
                  ) : record.cutStatus === 'cancelled' ? (
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-100 text-slate-700 font-bold border border-slate-300">
                        <Ban className="w-3.5 h-3.5 text-rose-500" />
                        <span>สถานะ: ยกเลิกการผลิตแล้ว</span>
                      </span>
                      {record.cancelReason && (
                        <span className="text-[11px] text-slate-500">
                          (เหตุผล: {record.cancelReason})
                        </span>
                      )}
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-100 text-emerald-950 font-bold border border-emerald-300">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                        <span>สถานะ: 🟢 ตัดจริง (ผลิตแล้ว)</span>
                      </span>
                      {record.confirmedAt && (
                        <span className="text-[11px] text-slate-500 font-mono">
                          (ยืนยัน {formatThaiDate(record.confirmedAt)})
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {/* หลอดไทม์ไลน์สถานะ 3 สีสำหรับม้วนที่ผูกไว้ */}
                {matchedRoll && (
                  <div className="mt-3 pt-2.5 border-t border-amber-200/60 bg-white/70 p-2.5 rounded-xl">
                    <span className="text-[10px] font-bold text-slate-600 block mb-1">
                      สถานะม้วน: หน้า {matchedRoll.width} มม. · ลาย{matchedRoll.pattern} · ล็อต {matchedRoll.lotNumber} · เบอร์ #{matchedRoll.rollNumber}
                    </span>
                    <FoilStatusTube roll={matchedRoll} records={records} size="sm" showStats={true} />
                  </div>
                )}
              </div>

              {/* Cutting Amounts Grid */}
              <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs space-y-3">
                <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                  <Scissors className="w-3.5 h-3.5 text-amber-600" />
                  <span>ข้อมูลยอดตัดสต๊อก</span>
                </h3>

                <div className="grid grid-cols-2 gap-3 text-center">
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <span className="text-[11px] text-slate-500 block">เมตรที่ใช้จริง</span>
                    <span className="font-mono font-extrabold text-slate-900 text-lg">
                      {formatMeters(record.usedMeters)}{' '}
                      <span className="text-xs font-normal text-slate-500">ม.</span>
                    </span>
                  </div>

                  <div className="p-3 rounded-xl bg-rose-50/70 border border-rose-200">
                    <span className="text-[11px] text-rose-700 font-semibold block">เศษ NG เสีย</span>
                    <span className="font-mono font-extrabold text-rose-600 text-lg">
                      {formatMeters(record.ngMeters)}{' '}
                      <span className="text-xs font-normal text-slate-500">ม.</span>
                    </span>
                  </div>
                </div>

                {/* Remaining Flow */}
                {(() => {
                  const displayRemBefore = reservationChainEntry
                    ? reservationChainEntry.remainingBefore
                    : record.remainingBefore;
                  const displayRemAfter = reservationChainEntry
                    ? reservationChainEntry.remainingAfter
                    : record.remainingAfter;
                  return (
                    <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-xs font-mono space-y-1.5">
                      <div className="flex items-center justify-between">
                        <div>
                          <span className="text-slate-400 block text-[10px]">
                            {reservationChainEntry ? 'คงเหลือก่อนตัด (ตามคิวจอง)' : 'คงเหลือก่อนตัด'}
                          </span>
                          <span className="font-bold text-slate-700">
                            {displayRemBefore !== undefined ? `${formatMeters(displayRemBefore)} ม.` : '-'}
                          </span>
                        </div>
                        <div className="text-slate-300 font-sans">➔</div>
                        <div className="text-right">
                          <span className="text-slate-400 block text-[10px]">
                            {reservationChainEntry ? 'คงเหลือหลังตัด (ต่อเนื่อง)' : 'คงเหลือหลังตัด'}
                          </span>
                          <span className={`font-bold text-sm ${reservationChainEntry ? 'text-amber-700' : 'text-emerald-700'}`}>
                            {formatMeters(displayRemAfter)} ม.
                          </span>
                        </div>
                      </div>
                      {reservationChainEntry && (
                        <div className="text-[10px] font-sans font-semibold text-amber-800 bg-amber-100/70 px-2 py-0.5 rounded border border-amber-200 text-center">
                          คิวจองลำดับที่ #{reservationChainEntry.queuePosition} ในม้วนนี้ (คำนวณต่อเนื่องอัตโนมัติ)
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>

              {/* FOIL ROLL USED SECTION - CLICKABLE TO VIEW FULL ROLL DETAILS */}
              <div className="bg-white rounded-2xl border-2 border-amber-300 shadow-sm p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-amber-600" />
                    <span>ม้วนฟอยล์ที่ใช้ในใบงานนี้</span>
                  </h3>
                  <span className="text-[10px] font-bold text-amber-700 bg-amber-100 px-2 py-0.5 rounded-full animate-pulse">
                    คลิกเพื่อดูละเอียด
                  </span>
                </div>

                {/* Interactive Card */}
                <button
                  type="button"
                  onClick={() => setCurrentView('roll')}
                  className="w-full text-left p-3.5 rounded-xl bg-gradient-to-r from-amber-50/80 via-white to-amber-50/40 border border-amber-200/90 hover:border-amber-400 hover:shadow-md transition-all cursor-pointer group active:scale-[0.99]"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="space-y-1.5 min-w-0">
                      <RollIdentityBadges
                        variant="card"
                        showWidthDesc={true}
                        width={record.width}
                        pattern={record.pattern}
                        lotNumber={record.lotNumber}
                        rollNumber={record.rollNumber}
                      />
                    </div>

                    <div className="flex items-center gap-1 text-amber-800 font-bold text-xs bg-amber-200/80 group-hover:bg-amber-300 px-3 py-2 rounded-xl transition-colors shrink-0 shadow-2xs">
                      <span>ดูข้อมูลม้วนนี้</span>
                      <ChevronRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
                    </div>
                  </div>
                </button>

                {record.reallocatedFromRollId && (
                  <div className="p-2.5 rounded-xl bg-amber-50/80 border border-amber-200 text-[11px] text-amber-950 flex items-start gap-2">
                    <RefreshCw className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-bold">เคยย้ายข้ามม้วน:</span>{' '}
                      จากม้วนเดิม{' '}
                      <span className="font-mono font-semibold">
                        {record.reallocatedFromLotNumber
                          ? `ล็อต ${record.reallocatedFromLotNumber} #${record.reallocatedFromRollNumber || '-'}`
                          : record.reallocatedFromRollId}
                        {record.reallocatedFromWidth && record.reallocatedFromPattern
                          ? ` (${record.reallocatedFromWidth} มม. · ${record.reallocatedFromPattern})`
                          : ''}
                      </span>
                      {record.reallocatedReason && (
                        <div className="text-amber-800 mt-0.5">
                          เหตุผล: {record.reallocatedReason}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Recorded Info Footer */}
              <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200 text-xs text-slate-600 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 truncate">
                  <User className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span className="text-[11px]">
                    ผู้บันทึก: <strong className="text-slate-900">{record.recordedBy || '-'}</strong>
                  </span>
                </div>
                <div className="text-[10px] text-slate-400 font-mono shrink-0">
                  {record.recordedDate || record.createdAt ? `เวลา: ${record.recordedDate || record.createdAt}` : ''}
                </div>
              </div>

              {/* SO Audit Revision History Section */}
              {soAuditHistory.length > 0 && (
                <div className="p-4 bg-amber-50/70 rounded-2xl border border-amber-200/80 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-amber-950">
                      <History className="w-4 h-4 text-amber-700" />
                      <span>ประวัติการแก้ไข SO นี้ ({soAuditHistory.length} ครั้ง)</span>
                    </div>
                    <span className="text-[10px] font-mono text-amber-800 bg-amber-100 px-2 py-0.5 rounded-full font-bold">
                      Audit Trail
                    </span>
                  </div>

                  <div className="space-y-2 max-h-48 overflow-y-auto">
                    {soAuditHistory.map((log) => (
                      <div key={log.id} className="p-2.5 bg-white rounded-xl border border-amber-200/70 text-xs space-y-1.5 shadow-2xs">
                        <div className="flex items-center justify-between gap-1 text-[11px] text-slate-500">
                          <span className="font-semibold text-slate-700 flex items-center gap-1">
                            <User className="w-3 h-3 text-slate-400" />
                            <span>{log.operator || '-'}</span>
                          </span>
                          <span className="font-mono text-[10px] text-slate-400">
                            {formatThaiDateTime(log.timestamp)}
                          </span>
                        </div>
                        <div className="grid grid-cols-1 gap-1">
                          {log.diffs.map((diff, dIdx) => (
                            <div key={dIdx} className="flex items-center justify-between gap-1.5 text-[11px] bg-slate-50 p-1.5 rounded-lg border border-slate-100">
                              <span className="font-bold text-slate-700">{diff.label}:</span>
                              <div className="flex items-center gap-1">
                                <span className="line-through text-rose-600 bg-rose-50 px-1.5 py-0.2 rounded font-mono">
                                  {String(diff.oldValue ?? '-')} {diff.unit || ''}
                                </span>
                                <ArrowRight className="w-3 h-3 text-slate-400" />
                                <span className="font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.2 rounded font-mono">
                                  {String(diff.newValue ?? '-')} {diff.unit || ''}
                                </span>
                                {diff.delta !== undefined && (
                                  <span className="font-mono text-[10px] font-bold px-1 rounded bg-amber-100 text-amber-900">
                                    {diff.delta > 0 ? `+${diff.delta}` : diff.delta} {diff.unit || ''}
                                  </span>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Action Buttons: Confirm Production, Reallocate Roll, Cancel, Edit & Delete */}
              <div className="pt-2 flex items-center justify-end gap-2 flex-wrap">
                {/* 1. ปุ่มกดยืนยันว่าผลิตจริงแล้ว (สำหรับรายการรอตัด) */}
                {onConfirmProduction && record.cutStatus === 'reserved' && (
                  <button
                    type="button"
                    onClick={async () => {
                      if (userMode === 'visitor') {
                        onRequestUnlock?.();
                        return;
                      }
                      await onConfirmProduction(record.id, record.soNumber);
                      onClose();
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-xs cursor-pointer transition-colors active:scale-95"
                    title="กดยืนยันว่าผลิตจริงแล้ว เพื่อหักสต๊อกฟอยล์และเปลี่ยนสถานะเป็นตัดจริง"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>กดยืนยันว่าผลิตจริงแล้ว</span>
                  </button>
                )}

                {/* 2. ปุ่มเปลี่ยนม้วนจอง (สำหรับรายการรอตัด) หรือย้ายลูกฟอยล์ตัดจริง (เฉพาะ Admin) */}
                {onReallocateRoll && record.cutStatus === 'reserved' && (
                  <button
                    type="button"
                    onClick={() => {
                      if (userMode === 'visitor') {
                        onRequestUnlock?.();
                        return;
                      }
                      onReallocateRoll(record);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-950 font-bold text-xs border border-amber-300 transition-colors cursor-pointer active:scale-95"
                    title="สลับเปลี่ยนม้วนฟอยล์ที่ผูกไว้กับ SO นี้"
                  >
                    <RefreshCw className="w-3.5 h-3.5 text-amber-700" />
                    <span>เปลี่ยนฟอยล์</span>
                  </button>
                )}

                {onReallocateRoll &&
                  accountRole === 'admin' &&
                  record.cutStatus !== 'reserved' &&
                  record.cutStatus !== 'cancelled' &&
                  canRelocateCompletedCut(record).allowed && (
                    <button
                      type="button"
                      onClick={() => {
                        if (userMode === 'visitor') {
                          onRequestUnlock?.();
                          return;
                        }
                        onReallocateRoll(record);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs border border-slate-700 transition-colors cursor-pointer active:scale-95 shadow-xs"
                      title="ย้ายใบตัดจริงไปม้วนที่ถูกต้อง พร้อมคืนยอดม้วนเดิมและคำนวณสายโซ่ใหม่ (เฉพาะ Admin)"
                    >
                      <RefreshCw className="w-3.5 h-3.5 text-amber-300" />
                      <span>ย้ายลูกฟอยล์ (ตัดจริง)</span>
                    </button>
                  )}

                {/* 3. ปุ่มยกเลิกการผลิต */}
                {onCancelProduction && (
                  <button
                    type="button"
                    onClick={() => {
                      if (userMode === 'visitor') {
                        onRequestUnlock?.();
                        return;
                      }
                      onCancelProduction(record);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-800 font-bold text-xs border border-rose-300 transition-colors cursor-pointer active:scale-95"
                    title="ยกเลิกการผลิต และคืนยอดจองกลับม้วนฟอยล์"
                  >
                    <Ban className="w-3.5 h-3.5 text-rose-600" />
                    <span>ยกเลิกการผลิต</span>
                  </button>
                )}

                {onEditRecord && (
                  <button
                    type="button"
                    onClick={() => {
                      if (userMode === 'visitor') {
                        onRequestUnlock?.();
                        return;
                      }
                      onClose();
                      onEditRecord(record);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs shadow-xs cursor-pointer transition-colors"
                    title="แก้ไขข้อมูลใบงาน SO นี้"
                  >
                    {userMode === 'visitor' ? <Lock className="w-3.5 h-3.5" /> : <Pencil className="w-3.5 h-3.5" />}
                    <span>แก้ไขใบงาน SO</span>
                  </button>
                )}

                {onDeleteRecord && (
                  <button
                    type="button"
                    onClick={async () => {
                      if (userMode === 'visitor') {
                        onRequestUnlock?.();
                        return;
                      }
                      if (
                        await confirmAction({
                          title: 'ยกเลิกรายการตัดสต๊อก',
                          message: `ต้องการยกเลิกรายการตัดสต๊อก SO: ${record.soNumber} หรือไม่?\n(ระบบจะคืนยอด ${record.totalDeducted.toLocaleString()} เมตร กลับเข้าม้วนฟอยล์อัตโนมัติ)`,
                          confirmLabel: 'ยกเลิกรายการ',
                        })
                      ) {
                        onDeleteRecord(record.id);
                        onClose();
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold text-xs border border-rose-200 cursor-pointer transition-colors"
                  >
                    {userMode === 'visitor' ? <Lock className="w-3.5 h-3.5" /> : <Trash2 className="w-3.5 h-3.5" />}
                    <span>ยกเลิกรายการนี้ (คืนยอดเข้าม้วน)</span>
                  </button>
                )}
              </div>
            </div>
          ) : (
            /* VIEW 2: FULL DETAILS OF THIS FOIL ROLL */
            <div className="space-y-4 animate-in fade-in slide-in-from-right-4 duration-200">
              {/* Roll Overview Card */}
              <div className="bg-slate-50 rounded-2xl border border-slate-200 p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-2">
                    <RollIdentityBadges
                      variant="card"
                      showWidthDesc={true}
                      width={matchedRoll?.width ?? record.width}
                      pattern={matchedRoll?.pattern ?? record.pattern}
                      lotNumber={matchedRoll?.lotNumber ?? record.lotNumber}
                      rollNumber={matchedRoll?.rollNumber ?? record.rollNumber}
                    />
                    {(record.isSilverSide || record.isWhiteSide || matchedRoll?.dateReceived) && (
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        {record.isSilverSide && (
                          <span className="inline-flex items-center gap-1.5 font-bold text-slate-900 bg-gradient-to-r from-slate-200 via-zinc-100 to-slate-200 px-2.5 py-0.5 rounded-lg border border-slate-400 shadow-2xs">
                            <span className="w-2.5 h-2.5 rounded-full bg-gradient-to-br from-slate-400 via-white to-slate-600 ring-1 ring-slate-500 shadow-xs shrink-0" />
                            <span>ท้องเงิน</span>
                          </span>
                        )}
                        {record.isWhiteSide && (
                          <span className="inline-flex items-center gap-1.5 font-bold text-slate-900 bg-gradient-to-r from-white via-slate-50 to-slate-100 px-2.5 py-0.5 rounded-lg border border-slate-400 shadow-2xs">
                            <span className="w-2.5 h-2.5 rounded-full bg-white ring-1 ring-slate-400 shadow-xs shrink-0" />
                            <span>ท้องขาว</span>
                          </span>
                        )}
                        {matchedRoll?.dateReceived && (
                          <span className="text-[11px] text-slate-500 font-mono">
                            รับเข้า: {matchedRoll.dateReceived}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Status Badge */}
                  {currentRollRemaining <= 0 ? (
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-slate-200 text-slate-700 shrink-0">
                      หมดแล้ว
                    </span>
                  ) : currentRollRemaining <= 50 ? (
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-rose-100 text-rose-800 border border-rose-300 animate-pulse shrink-0">
                      ใกล้หมด (≤ 50 ม.)
                    </span>
                  ) : currentRollRemaining <= 200 ? (
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-900 border border-amber-300 shrink-0">
                      เหลือน้อย (≤ 200 ม.)
                    </span>
                  ) : (
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-300 shrink-0">
                      พร้อมใช้
                    </span>
                  )}
                </div>

                {/* Spec conflict warning when record was contaminated onto wrong roll */}
                {hasRecordRollSpecConflict && matchedRoll && (
                  <div className="p-3 bg-rose-50 border border-rose-300 rounded-xl text-rose-900 text-xs flex flex-col gap-2">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                      <span>
                        <strong>พบใบตัดผูกผิดสเปกม้วน:</strong> ใบตัดนี้ระบุ <strong>หน้า {record.width} มม. ลาย{record.pattern}</strong> แต่รหัสม้วนไปผูกอยู่กับ <strong>หน้า {matchedRoll.width} มม. ลาย{matchedRoll.pattern}</strong>
                      </span>
                    </div>
                  </div>
                )}

                {/* Cross-spec contamination quarantine alert + recovery button */}
                {contaminatedCuts.length > 0 && matchedRoll && (
                  <div className="p-3 bg-rose-50 border border-rose-300 rounded-xl text-rose-950 text-xs space-y-2">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                      <div className="flex-1">
                        <span className="font-bold block">
                          ตรวจพบใบตัดต่างหน้ากว้าง/ลายปนอยู่ในม้วนนี้ ({contaminatedCuts.length} รายการ) — กันออกจากการคำนวณแล้ว
                        </span>
                        <span className="text-[11px] text-rose-800 block mt-0.5">
                          ตัวอย่าง: {contaminatedCuts.slice(0, 3).map((c) => `${c.soNumber} (${c.width} มม. ${c.pattern})`).join(', ')}
                        </span>
                      </div>
                    </div>
                    {onSeparateCrossSpec && (
                      <button
                        type="button"
                        disabled={isSeparating}
                        onClick={handleSeparateContaminated}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs shadow-xs transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${isSeparating ? 'animate-spin' : ''}`} />
                        <span>{isSeparating ? 'กำลังแยกใบตัด...' : 'แยกใบตัดต่างหน้ากว้างกลับม้วนที่ถูกต้อง'}</span>
                      </button>
                    )}
                  </div>
                )}

                {/* Alert banner if roll inventory diverges from cut history (respects Zero-Lock) */}
                {(isMismatch || syncLockedReason) && matchedRoll && (
                  <div className={`flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5 p-3 rounded-xl text-xs border ${
                    syncLockedReason
                      ? 'bg-rose-50 border-rose-300 text-rose-950'
                      : 'bg-amber-50 border-amber-300 text-amber-900'
                  }`}>
                    <div className="flex items-start gap-2">
                      <AlertTriangle className={`w-4 h-4 shrink-0 mt-0.5 ${syncLockedReason ? 'text-rose-600' : 'text-amber-600'}`} />
                      <span>
                        {syncLockedReason
                          ? syncLockedReason
                          : `ยอดในฐานข้อมูล (${formatMeters(Number(matchedRoll.remainingMeters || 0))} ม.) ไม่ตรงกับประวัติการตัด (${formatMeters(expectedRemaining)} ม.)`}
                      </span>
                    </div>
                    {onFixRoll && !syncLockedReason && (
                      <button
                        type="button"
                        disabled={isFixingRoll}
                        onClick={handleSyncRoll}
                        className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-xs shadow-xs transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${isFixingRoll ? 'animate-spin' : ''}`} />
                        <span>{isFixingRoll ? 'กำลังอัปเดต...' : '🔄 อัปเดตยอดม้วนนี้'}</span>
                      </button>
                    )}
                  </div>
                )}
                {fixSuccess && (
                  <div className="p-2.5 bg-emerald-50 border border-emerald-300 rounded-xl text-emerald-800 text-xs font-semibold flex items-center gap-1.5">
                    <Check className="w-4 h-4 text-emerald-600" />
                    <span>อัปเดตยอดคงเหลือม้วนในฐานข้อมูลเรียบร้อยแล้ว</span>
                  </div>
                )}

                {/* Meter Stats Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center pt-2">
                  <div className="p-2.5 bg-white rounded-xl border border-slate-200">
                    <span className="text-[10px] text-slate-400 block font-medium">เมตรลูกเต็ม</span>
                    <span className="font-mono font-bold text-slate-900 text-sm">
                      {formatMeters(currentRollTotal)} ม.
                    </span>
                  </div>
                  <div className="p-2.5 bg-white rounded-xl border border-slate-200">
                    <span className="text-[10px] text-slate-400 block font-medium">ใช้สะสม</span>
                    <span className="font-mono font-bold text-blue-700 text-sm">
                      {formatMeters(displayUsedMeters)} ม.
                    </span>
                  </div>
                  <div className="p-2.5 bg-white rounded-xl border border-slate-200">
                    <span className="text-[10px] text-slate-400 block font-medium">NG สะสม</span>
                    <span className="font-mono font-bold text-rose-600 text-sm">
                      {formatMeters(displayNgMeters)} ม.
                    </span>
                  </div>
                  <div className="p-2.5 bg-white rounded-xl border border-slate-200">
                    <span className="text-[10px] text-slate-400 block font-medium">คงเหลือปัจจุบัน</span>
                    <span className="font-mono font-extrabold text-emerald-700 text-sm">
                      {formatMeters(currentRollRemaining)} ม.
                    </span>
                  </div>
                </div>

                {/* Progress bar */}
                <div className="space-y-1 pt-1">
                  <div className="flex justify-between text-[11px] font-mono text-slate-500">
                    <span>คงเหลือในม้วน</span>
                    <span className="font-bold text-slate-800">{rollPercentLeftLabel}%</span>
                  </div>
                  <div className="w-full bg-slate-200 rounded-full h-2 overflow-hidden">
                    <div
                      className={`h-2 rounded-full transition-all ${
                        currentRollRemaining <= 50
                          ? 'bg-rose-500'
                          : currentRollRemaining <= 200
                          ? 'bg-amber-500'
                          : 'bg-emerald-500'
                      }`}
                      style={{ width: `${rollPercentBarWidth}%` }}
                    />
                  </div>
                </div>

                {matchedRoll?.notes && (
                  <p className="text-xs text-slate-500 bg-white p-2 rounded-lg border border-slate-200">
                    <span className="font-semibold">หมายเหตุม้วน:</span> {matchedRoll.notes}
                  </p>
                )}
              </div>

              {/* Complete Cutting Timeline for this roll */}
              <div className="space-y-2">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-amber-600" />
                    <span>ประวัติการตัดของม้วนนี้ ({rollCuts.length} ครั้ง)</span>
                  </h4>
                  <div className="flex items-center gap-2">
                    {matchedRoll && isRollDepleted(matchedRoll) && (
                      <span className="text-[10px] font-bold text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-md inline-flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3 text-rose-600" />
                        <span>ม้วนหมดแล้ว: วันที่ {formatThaiDate(getRollDepletionDate(matchedRoll, records))}</span>
                      </span>
                    )}
                    <span className="text-[10px] text-slate-400 font-mono">
                      เรียงตามลำดับล่าสุด
                    </span>
                  </div>
                </div>

                <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white overflow-hidden max-h-56 overflow-y-auto">
                  {rollCuts.length === 0 ? (
                    <div className="p-4 text-center text-xs text-slate-400">
                      ไม่มีประวัติการตัดอื่น
                    </div>
                  ) : (
                    rollCuts.map((cut) => {
                      const isCurrentCut = cut.id === record.id;
                      const refLot = matchedRoll?.lotNumber ?? record.lotNumber;
                      const refRoll = matchedRoll?.rollNumber ?? record.rollNumber;
                      const lotRollConflict =
                        (normalizeLotRollPart(cut.lotNumber) !== '' &&
                          normalizeLotRollPart(cut.lotNumber) !== normalizeLotRollPart(refLot)) ||
                        (normalizeLotRollPart(cut.rollNumber) !== '' &&
                          normalizeLotRollPart(cut.rollNumber) !== normalizeLotRollPart(refRoll));
                      return (
                        <div
                          key={cut.id}
                          className={`p-3 text-xs flex items-center justify-between gap-2 transition-colors ${
                            isCurrentCut ? 'bg-amber-50/80 font-semibold' : 'hover:bg-slate-50'
                          }`}
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono font-bold text-amber-950 bg-amber-100 px-1.5 py-0.5 rounded text-[11px]">
                                {cut.soNumber}
                              </span>
                              {isCurrentCut && (
                                <span className="text-[11px] font-bold text-amber-800 bg-amber-200/90 px-1.5 py-0.2 rounded">
                                  ใบงานปัจจุบัน
                                </span>
                              )}
                              <span className="font-mono text-slate-500 text-[10px]">
                                {cut.usageDate || cut.recordedDate || '-'}
                              </span>
                            </div>
                            <RollIdentityBadges
                              variant="row"
                              width={cut.width ?? matchedRoll?.width ?? record.width}
                              pattern={cut.pattern ?? matchedRoll?.pattern ?? record.pattern}
                              lotNumber={cut.lotNumber ?? refLot}
                              rollNumber={cut.rollNumber ?? refRoll}
                              isSpecVerified={Boolean(cut.width && cut.pattern)}
                              hasLotRollConflict={lotRollConflict}
                            />
                            <div className="text-[11px] text-slate-500 truncate">
                              ผู้บันทึก: {cut.recordedBy || '-'}
                            </div>
                          </div>

                          <div className="text-right font-mono shrink-0">
                            <span className="font-bold text-slate-900 block">
                              -{formatMeters(cut.totalDeducted)} ม.
                            </span>
                            <span className={`text-[10px] ${Number(cut.remainingAfter) < 0 ? 'text-rose-600 font-bold' : 'text-slate-400'}`}>
                              เหลือ {formatMeters(cut.remainingAfter)} ม.
                            </span>
                            {Number(cut.remainingAfter) < 0 ? (
                              <span className="text-[9px] font-bold text-rose-700 bg-rose-50 px-1 py-0.2 rounded border border-rose-300 block mt-0.5">
                                ⚠️ ยอดติดลบผิดปกติ
                              </span>
                            ) : Number(cut.remainingAfter) === 0 ? (
                              <span className="text-[9px] font-bold text-rose-700 bg-rose-50 px-1 py-0.2 rounded border border-rose-200 block mt-0.5">
                                🏁 หมดม้วน
                              </span>
                            ) : null}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
