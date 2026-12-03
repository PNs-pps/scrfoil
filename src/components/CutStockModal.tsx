import React, { useState, useEffect, useRef, useMemo } from 'react';
import { FoilRoll, StockCutRecord, FoilWidth, WIDTH_SPECIFICATIONS, StaffRoleProfile } from '../types';
import {
  getCurrentThaiYearBE2Digits,
  getCurrentMonth2Digits,
  normalizePattern,
  validateStrictSONumber,
  isValidStrictSONumber,
} from '../utils/soFormatter';
import { getRecentOperators, saveRecentOperator } from '../utils/storage';
import { formatMeters, round2, todayLocalISO } from '../utils/formatters';
import { playSuccessFeedback, playErrorFeedback } from '../utils/feedback';
import { fetchFoilRollFromServer } from '../lib/firebase';
import { isStaffEmail } from '../utils/auth';
import { 
  X, 
  Scissors, 
  AlertTriangle, 
  AlertCircle,
  User, 
  Calendar, 
  Layers, 
  PlusCircle, 
  Trash2, 
  CheckCircle2,
  Check,
  Building2,
  Wrench,
  ArrowRight,
  ShieldAlert,
  Lock,
  Calculator,
  Clock,
  SlidersHorizontal,
  ChevronDown,
  WifiOff,
  Database,
} from 'lucide-react';
import { TouchNumpad, TouchNumpadTarget, SoToolbarConfig } from './TouchNumpad';
import { FoilStatusTube } from './FoilStatusTube';
import { RollIdentityBadges } from './RollIdentityBadges';
import { loadPendingCuts } from '../utils/pendingCutQueue';
import { calculateRollReservationMetrics, RollReservationMetrics } from '../utils/reservationHelpers';

interface CutOrderItem {
  id: string;
  cutType: 'so' | 'non_so';
  soNumber: string;
  productionRound?: string;
  roundNumber?: number;
  isSilverSide?: boolean;
  isWhiteSide?: boolean;
  nonSoReasonType: string;
  branchName: string;
  customNonSoReason: string;
  usedMeters: string;
  ngMeters: string;
  notes: string;
}

interface CutStockModalProps {
  isOpen: boolean;
  onClose: () => void;
  availableRolls: FoilRoll[];
  existingRecords?: StockCutRecord[];
  preselectedRollId?: string | null;
  initialCutMode?: 'so' | 'non_so';
  currentUserEmail?: string | null;
  staffRoles?: StaffRoleProfile[];
  onConfirmCut?: (record: Omit<StockCutRecord, 'id' | 'createdAt'>) => Promise<void> | void;
  onConfirmCutBatch: (records: Omit<StockCutRecord, 'id' | 'createdAt'>[]) => Promise<void> | void;
  /** อัปเดตม้วนใน state หลักหลังดึงยอดจาก server ก่อนยืนยันตัด */
  onRollRefreshed?: (roll: FoilRoll) => void;
  /** เปิดดูคิวตัดสต๊อกออฟไลน์ที่ค้างส่ง */
  onOpenOfflineQueue?: () => void;
}

export interface DuplicateAlertInfo {
  orderIndex: number;
  soNumber: string;
  usedMeters: number;
  existingDate: string;
  existingRecordedBy?: string;
}

export const CutStockModal: React.FC<CutStockModalProps> = ({
  isOpen,
  onClose,
  availableRolls,
  existingRecords = [],
  preselectedRollId,
  initialCutMode = 'so',
  currentUserEmail,
  staffRoles = [],
  onConfirmCut,
  onConfirmCutBatch,
  onRollRefreshed,
  onOpenOfflineQueue,
}) => {
  const isStaff = isStaffEmail(currentUserEmail, staffRoles);
  const today = todayLocalISO();
  const defaultSoPrefix = `so${getCurrentThaiYearBE2Digits()}${getCurrentMonth2Digits()}`;

  const [selectedFoilId, setSelectedFoilId] = useState<string>('');
  const [filterWidth, setFilterWidth] = useState<string>('all');
  const [filterPattern, setFilterPattern] = useState<string>('all');

  const [productionMode, setProductionMode] = useState<'immediate' | 'reservation'>('reservation');
  const [usageDate, setUsageDate] = useState<string>(today);
  const [recordedDate, setRecordedDate] = useState<string>(today);
  const [recordedBy, setRecordedBy] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [showSoWarningMarks, setShowSoWarningMarks] = useState<boolean>(false);
  const [openSoWarningTipId, setOpenSoWarningTipId] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [duplicatePromptModal, setDuplicatePromptModal] = useState<DuplicateAlertInfo[] | null>(null);
  /** ขั้นตอนยืนยันก่อนบันทึกจริง */
  const [showConfirmSummary, setShowConfirmSummary] = useState(false);
  /** ผลลัพธ์หลัง Firebase ตอบกลับ — ต้องกดปิดเอง */
  const [cutResult, setCutResult] = useState<{
    ok: boolean;
    title: string;
    message: string;
    remainingAfter?: number;
    totalDeducted?: number;
  } | null>(null);
  const [isRefreshingStock, setIsRefreshingStock] = useState(false);
  /** แจ้งเมื่อยอด server ต่างจากที่หน้าจอแสดง */
  const [stockSyncNote, setStockSyncNote] = useState<string | null>(null);

  // References to input elements for focus navigation
  const usedMetersInputRefs = useRef<{ [orderId: string]: HTMLInputElement | null }>({});
  const ngMetersInputRefs = useRef<{ [orderId: string]: HTMLInputElement | null }>({});
  const soInputRefs = useRef<{ [orderId: string]: HTMLInputElement | null }>({});

  const createEmptyOrder = (index: number, mode: 'so' | 'non_so' = 'so'): CutOrderItem => ({
    id: `order-item-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 6)}`,
    cutType: mode,
    soNumber: mode === 'so' ? defaultSoPrefix : '',
    productionRound: '',
    roundNumber: undefined,
    isSilverSide: false,
    isWhiteSide: false,
    nonSoReasonType: 'สาขายืม',
    branchName: '',
    customNonSoReason: '',
    usedMeters: '',
    ngMeters: '0',
    notes: '',
  });

  const [orders, setOrders] = useState<CutOrderItem[]>([
    createEmptyOrder(1, initialCutMode === 'non_so' ? 'non_so' : 'so')
  ]);

  // Tablet Numpad State
  const [showTabletNumpad, setShowTabletNumpad] = useState<boolean>(() => {
    try {
      return localStorage.getItem('pufoam_tablet_numpad_enabled') === 'true';
    } catch {
      return false;
    }
  });
  const [activeNumpadTargetId, setActiveNumpadTargetId] = useState<string>('');

  const numpadTargets: TouchNumpadTarget[] = useMemo(() => {
    const list: TouchNumpadTarget[] = [];
    // เรียงตามลำดับกรอกต่อใบ: รหัส SO (ถ้าเป็น SO) -> เมตรที่ใช้ -> NG ของใบเดียวกัน
    orders.forEach((o, idx) => {
      const labelPrefix = orders.length > 1 ? `ใบที่ ${idx + 1}` : 'ม้วนนี้';
      if (o.cutType === 'so') {
        list.push({
          id: `so-${o.id}`,
          label: `${labelPrefix} รหัส SO`,
          value: o.soNumber,
          unit: '',
          isAccent: false,
          isText: true,
        });
      }
      list.push({
        id: `used-${o.id}`,
        label: `${labelPrefix} เมตรที่ใช้`,
        value: o.usedMeters,
        unit: 'ม.',
        isAccent: false,
        isText: false,
      });
      list.push({
        id: `ng-${o.id}`,
        label: `${labelPrefix} เสีย NG`,
        value: o.ngMeters,
        unit: 'ม.',
        isAccent: true,
        isText: false,
      });
    });
    return list;
  }, [orders]);

  // Order management: สร้างใบงาน SO ใหม่ และโฟกัสไปที่ช่องกรอก SO ทันที
  const handleAddOrder = () => {
    const newOrder = createEmptyOrder(orders.length + 1, 'so');
    pendingFocusOrderIdRef.current = newOrder.id;
    setOrders(prev => [...prev, newOrder]);
    setActiveNumpadTargetId(`used-${newOrder.id}`);

    // Robust multi-tier focus trigger with requestAnimationFrame polling
    const tryFocus = (attempt = 0) => {
      const el = soInputRefs.current[newOrder.id];
      if (el) {
        focusAndSelect(el);
      } else if (attempt < 12) {
        requestAnimationFrame(() => tryFocus(attempt + 1));
      }
    };
    requestAnimationFrame(() => tryFocus(0));
  };

  const handleRemoveOrder = (orderId: string) => {
    if (orders.length <= 1) return;
    setOrders(prev => prev.filter(o => o.id !== orderId));
  };

  const handleUpdateOrder = (orderId: string, updates: Partial<CutOrderItem>) => {
    setOrders(prev => prev.map(o => o.id === orderId ? { ...o, ...updates } : o));
  };

  const handleNumpadValueChange = (targetId: string, val: string) => {
    if (targetId.startsWith('so-')) {
      const orderId = targetId.replace('so-', '');
      handleUpdateOrder(orderId, { soNumber: val });
    } else if (targetId.startsWith('used-')) {
      const orderId = targetId.replace('used-', '');
      handleUpdateOrder(orderId, { usedMeters: val });
    } else if (targetId.startsWith('ng-')) {
      const orderId = targetId.replace('ng-', '');
      handleUpdateOrder(orderId, { ngMeters: val });
    }
  };

  // SO Toolbar configuration for TouchNumpad (5-control toolbar: 1. ลำดับ SO, 2. ช่องกรอก SO, 3. กรอกเมตร, 4. NG, 5. เพิ่ม SO)
  const soToolbarConfig: SoToolbarConfig = useMemo(() => {
    let activeIndex = 0;
    let activeField: 'soNumber' | 'meters' | 'ngMeters' | 'other' = 'meters';

    if (activeNumpadTargetId) {
      if (activeNumpadTargetId.startsWith('so-')) {
        activeField = 'soNumber';
        const id = activeNumpadTargetId.replace('so-', '');
        const idx = orders.findIndex((o) => o.id === id);
        if (idx >= 0) activeIndex = idx;
      } else if (activeNumpadTargetId.startsWith('used-')) {
        activeField = 'meters';
        const id = activeNumpadTargetId.replace('used-', '');
        const idx = orders.findIndex((o) => o.id === id);
        if (idx >= 0) activeIndex = idx;
      } else if (activeNumpadTargetId.startsWith('ng-')) {
        activeField = 'ngMeters';
        const id = activeNumpadTargetId.replace('ng-', '');
        const idx = orders.findIndex((o) => o.id === id);
        if (idx >= 0) activeIndex = idx;
      }
    }

    return {
      rows: orders.map((o) => ({
        id: o.id,
        soNumber: o.soNumber,
        meters: o.usedMeters,
        ngMeters: o.ngMeters,
      })),
      activeRowIndex: activeIndex,
      activeField,
      onSelectRowIndex: (idx: number) => {
        if (orders[idx]) {
          const prefix = activeField === 'soNumber' ? 'so' : activeField === 'ngMeters' ? 'ng' : 'used';
          setActiveNumpadTargetId(`${prefix}-${orders[idx].id}`);
        }
      },
      onSelectField: (field: 'soNumber' | 'meters' | 'ngMeters') => {
        const cur = orders[activeIndex] || orders[0];
        if (cur) {
          const prefix = field === 'soNumber' ? 'so' : field === 'meters' ? 'used' : 'ng';
          setActiveNumpadTargetId(`${prefix}-${cur.id}`);
        }
      },
      onAddRow: handleAddOrder,
    };
  }, [orders, activeNumpadTargetId, handleAddOrder]);

  const handleNextNumpadTarget = () => {
    if (!activeNumpadTargetId) {
      if (orders[0]) setActiveNumpadTargetId(`so-${orders[0].id}`);
      return;
    }

    if (activeNumpadTargetId.startsWith('so-')) {
      const orderId = activeNumpadTargetId.replace('so-', '');
      setActiveNumpadTargetId(`used-${orderId}`);
    } else if (activeNumpadTargetId.startsWith('used-')) {
      const orderId = activeNumpadTargetId.replace('used-', '');
      setActiveNumpadTargetId(`ng-${orderId}`);
    } else if (activeNumpadTargetId.startsWith('ng-')) {
      const orderId = activeNumpadTargetId.replace('ng-', '');
      const idx = orders.findIndex((o) => o.id === orderId);
      if (idx >= 0 && idx + 1 < orders.length) {
        setActiveNumpadTargetId(`so-${orders[idx + 1].id}`);
      } else {
        handleAddOrder();
      }
    } else {
      if (orders[0]) setActiveNumpadTargetId(`used-${orders[0].id}`);
    }
  };

  const recentOperators = getRecentOperators();

  const prevIsOpenRef = useRef(false);
  const isSubmittingRef = useRef(false);

  // Reset or initialize on open - ensure background availableRolls updates do NOT reset user typing or jump rolls
  useEffect(() => {
    const isOpening = isOpen && !prevIsOpenRef.current;
    prevIsOpenRef.current = isOpen;

    if (isOpening) {
      const initMode = initialCutMode === 'non_so' ? 'non_so' : 'so';
      const initialOrder = createEmptyOrder(1, initMode);
      setOrders([initialOrder]);
      setError(null);
      setShowSoWarningMarks(false);
      setOpenSoWarningTipId(null);
      setShowConfirmSummary(false);
      setCutResult(null);
      isSubmittingRef.current = false;
      setIsSubmitting(false);
      setDuplicatePromptModal(null);
      setStockSyncNote(null);
      setIsRefreshingStock(false);

      if (preselectedRollId && availableRolls.some(r => r.id === preselectedRollId)) {
        const found = availableRolls.find(r => r.id === preselectedRollId);
        if (found) {
          setSelectedFoilId(found.id);
          setFilterWidth(String(found.width));
          setFilterPattern(normalizePattern(found.pattern));
        }
      } else {
        const firstActive = availableRolls.find(r => r.remainingMeters > 0);
        if (firstActive) {
          setSelectedFoilId(firstActive.id);
          setFilterWidth(String(firstActive.width));
          setFilterPattern(normalizePattern(firstActive.pattern));
        } else if (availableRolls.length > 0) {
          setSelectedFoilId(availableRolls[0].id);
          setFilterWidth(String(availableRolls[0].width));
          setFilterPattern(normalizePattern(availableRolls[0].pattern));
        }
      }

      if (!recordedBy && recentOperators.length > 0) {
        setRecordedBy(recentOperators[0]);
      }

      // Auto-focus SO input on modal open
      setTimeout(() => {
        const firstId = initialOrder.id;
        const el = soInputRefs.current[firstId];
        if (el) {
          el.focus();
          // Place cursor at end so user can type the suffix immediately
          const len = el.value.length;
          el.setSelectionRange(len, len);
        }
      }, 150);
    } else if (isOpen && preselectedRollId) {
      const found = availableRolls.find(r => r.id === preselectedRollId);
      if (found && selectedFoilId !== found.id) {
        setSelectedFoilId(found.id);
        setFilterWidth(String(found.width));
        setFilterPattern(normalizePattern(found.pattern));
      }
    }
  }, [isOpen, preselectedRollId, initialCutMode]);

  // Filter cascades with robust normalization
  const availableWidths: FoilWidth[] = Array.from<FoilWidth>(new Set(availableRolls.map(r => Number(r.width))))
    .sort((a, b) => Number(a) - Number(b));

  const rollsFilteredByWidth = availableRolls.filter(r => 
    filterWidth === 'all' ? true : String(r.width) === filterWidth || Number(r.width) === Number(filterWidth)
  );
  const availablePatternsForSelectedWidth = Array.from(new Set(rollsFilteredByWidth.map(r => normalizePattern(r.pattern))));

  const candidateRolls = useMemo(() => {
    return rollsFilteredByWidth
      .filter(r => filterPattern === 'all' ? true : normalizePattern(r.pattern) === normalizePattern(filterPattern))
      .sort((a, b) => {
        const lotA = (a.lotNumber || '').trim();
        const lotB = (b.lotNumber || '').trim();
        const lotComp = lotA.localeCompare(lotB, undefined, { numeric: true, sensitivity: 'base' });
        if (lotComp !== 0) return lotComp;
        const rollA = (a.rollNumber || '').trim();
        const rollB = (b.rollNumber || '').trim();
        return rollA.localeCompare(rollB, undefined, { numeric: true, sensitivity: 'base' });
      });
  }, [rollsFilteredByWidth, filterPattern]);

  // Precompute reservation metrics for all available rolls so dropdown & chaining stay accurate
  const rollMetricsById = useMemo(() => {
    const map = new Map<string, RollReservationMetrics>();
    availableRolls.forEach((r) => {
      map.set(r.id, calculateRollReservationMetrics(r, existingRecords));
    });
    return map;
  }, [availableRolls, existingRecords]);

  // Current selected roll: always resolves to selectedFoilId if valid, or preselectedRollId, or candidate roll
  const currentRoll = useMemo(() => {
    if (selectedFoilId) {
      const found = availableRolls.find(r => r.id === selectedFoilId);
      if (found) return found;
    }
    if (preselectedRollId) {
      const found = availableRolls.find(r => r.id === preselectedRollId);
      if (found) return found;
    }
    return (
      candidateRolls.find((r) => {
        const m = rollMetricsById.get(r.id);
        return productionMode === 'reservation'
          ? (m ? m.projectedRemainingMeters > 0 : r.remainingMeters > 0)
          : r.remainingMeters > 0;
      }) ||
      candidateRolls.find(r => r.remainingMeters > 0) ||
      candidateRolls[0] ||
      availableRolls[0] ||
      null
    );
  }, [selectedFoilId, preselectedRollId, availableRolls, candidateRolls, rollMetricsById, productionMode]);

  // Ensure current roll is always included in the roll dropdown options
  const displayedRolls = useMemo(() => {
    if (!currentRoll) return candidateRolls;
    if (candidateRolls.some(r => r.id === currentRoll.id)) return candidateRolls;
    return [currentRoll, ...candidateRolls];
  }, [candidateRolls, currentRoll]);

  const handleSelectRoll = (rollId: string) => {
    setSelectedFoilId(rollId);
    const r = availableRolls.find(roll => roll.id === rollId);
    if (r) {
      setFilterWidth(String(r.width));
      setFilterPattern(normalizePattern(r.pattern));
    }
  };

  // Handlers for step-by-step selection
  const handleWidthChange = (newWidth: string) => {
    setFilterWidth(newWidth);
    const matchingRolls = availableRolls.filter(r => newWidth === 'all' || String(r.width) === newWidth || Number(r.width) === Number(newWidth));
    const validPatterns = Array.from(new Set(matchingRolls.map(r => normalizePattern(r.pattern))));
    let nextPattern = filterPattern;
    if (filterPattern !== 'all' && !validPatterns.includes(filterPattern)) {
      nextPattern = validPatterns[0] || 'all';
      setFilterPattern(nextPattern);
    }
    const eligibleRolls = matchingRolls.filter(r => nextPattern === 'all' || normalizePattern(r.pattern) === normalizePattern(nextPattern));
    const firstActive =
      eligibleRolls.find((r) => {
        const m = rollMetricsById.get(r.id);
        return productionMode === 'reservation'
          ? (m ? m.projectedRemainingMeters > 0 : r.remainingMeters > 0)
          : r.remainingMeters > 0;
      }) ||
      eligibleRolls.find(r => r.remainingMeters > 0) ||
      eligibleRolls[0];
    if (firstActive) {
      setSelectedFoilId(firstActive.id);
    }
  };

  const handlePatternChange = (newPattern: string) => {
    setFilterPattern(newPattern);
    const eligibleRolls = rollsFilteredByWidth.filter(r => newPattern === 'all' || normalizePattern(r.pattern) === normalizePattern(newPattern));
    const firstActive =
      eligibleRolls.find((r) => {
        const m = rollMetricsById.get(r.id);
        return productionMode === 'reservation'
          ? (m ? m.projectedRemainingMeters > 0 : r.remainingMeters > 0)
          : r.remainingMeters > 0;
      }) ||
      eligibleRolls.find(r => r.remainingMeters > 0) ||
      eligibleRolls[0];
    if (firstActive) {
      setSelectedFoilId(firstActive.id);
    }
  };

  const pendingFocusOrderIdRef = useRef<string | null>(null);

  // Helper to reliably focus, scroll into view, and select text without throwing on numeric inputs
  const focusAndSelect = (el: HTMLInputElement | null) => {
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    el.focus();
    try {
      if (el.type === 'text') {
        const len = el.value.length;
        el.setSelectionRange(len, len);
      } else {
        el.select();
      }
    } catch {
      // Safe fallback if browser restricts selection
    }
  };

  // Focus newly added order's SO input as soon as it mounts in the DOM
  useEffect(() => {
    if (pendingFocusOrderIdRef.current) {
      const targetId = pendingFocusOrderIdRef.current;
      const el = soInputRefs.current[targetId];
      if (el) {
        focusAndSelect(el);
        pendingFocusOrderIdRef.current = null;
      }
    }
  }, [orders]);

  // Calculation logic:
  // - โหมดตัดทันที: เริ่มจากยอดคงเหลือจริงของม้วน (physicalRemaining)
  // - โหมดจองรอตัด: เริ่มต่อเนื่องต่อท้ายคิวจองเดิมที่มีอยู่ในม้วน (projectedRemainingBefore = physicalRemaining - existingReservedMeters)
  const currentRollMetrics = currentRoll ? rollMetricsById.get(currentRoll.id) : undefined;
  const physicalRemaining = currentRoll ? round2(Math.max(0, Number(currentRoll.remainingMeters || 0))) : 0;
  const existingReservedMeters = currentRollMetrics ? currentRollMetrics.reservedMeters : 0;
  const existingReservedCount = currentRollMetrics ? currentRollMetrics.reservedCount : 0;
  const projectedRemainingBefore = Math.max(0, round2(physicalRemaining - existingReservedMeters));
  const remainingBefore = productionMode === 'reservation' ? projectedRemainingBefore : physicalRemaining;

  const orderCalculations = orders.map((order) => {
    const rawUsed = parseFloat(order.usedMeters);
    const rawNg = parseFloat(order.ngMeters);
    // Convert to absolute positive numbers and round to 2 decimals
    const numUsed = round2(Math.abs(isNaN(rawUsed) ? 0 : rawUsed));
    const numNg = round2(Math.abs(isNaN(rawNg) ? 0 : rawNg));
    const total = round2(numUsed + numNg);

    let identifier = '';
    if (order.cutType === 'so') {
      identifier = order.soNumber.trim();
    } else {
      if (order.nonSoReasonType === 'สาขายืม') {
        const branch = order.branchName.trim() || 'สาขา';
        identifier = `สาขายืม (${branch})`;
      } else if (order.nonSoReasonType === 'ซ่อมฟอยล์พ่นกาว') {
        identifier = 'ซ่อมฟอยล์พ่นกาว';
      } else if (order.nonSoReasonType === 'ทดสอบไลน์ผลิต / ตัวอย่าง') {
        identifier = 'ทดสอบเครื่อง/ตัวอย่าง';
      } else {
        identifier = order.customNonSoReason.trim() || 'ตัดใช้งานทั่วไป (ไม่ใช้ SO)';
      }
    }

    return {
      numUsed,
      numNg,
      total,
      identifier,
    };
  });

  // Formula: remainingMeters สุทธิ = remainingMeters เดิม - (cutMeters + ngMeters)
  const totalDeductedAll = round2(orderCalculations.reduce((sum, item) => sum + item.total, 0));
  const remainingAfter = Math.max(0, round2(remainingBefore - totalDeductedAll));
  const isOverCut = totalDeductedAll > remainingBefore;

  // ตัดแถวว่างท้ายสุดที่เกิดจากกด Enter อัตโนมัติ (เฉพาะแถวที่ยังไม่ได้แก้ SO และไม่มีเมตร/หมายเหตุ)
  const effectiveOrdersForSubmit = useMemo(() => {
    if (orders.length > 1) {
      const lastIdx = orders.length - 1;
      const last = orders[lastIdx];
      const lastCalc = orderCalculations[lastIdx];
      const lastSo = last.soNumber.trim();
      const isUntouchedTrailing =
        lastCalc &&
        lastCalc.numUsed <= 0 &&
        lastCalc.numNg <= 0 &&
        (!last.notes || !last.notes.trim()) &&
        (last.cutType !== 'so' || lastSo === '' || lastSo === defaultSoPrefix);
      if (isUntouchedTrailing) {
        return orders.slice(0, -1);
      }
    }
    return orders;
  }, [orders, orderCalculations, defaultSoPrefix]);

  const hasIncompleteSoOrder = useMemo(() => {
    return effectiveOrdersForSubmit.some(
      (ord) => ord.cutType === 'so' && !isValidStrictSONumber(ord.soNumber)
    );
  }, [effectiveOrdersForSubmit]);

  useEffect(() => {
    if (!hasIncompleteSoOrder) {
      setShowSoWarningMarks(false);
      setOpenSoWarningTipId(null);
    }
  }, [hasIncompleteSoOrder]);

  // Detect if any order is an exact duplicate of a previously recorded cut on this roll
  // (Same SO Number and same used meters)
  const exactDuplicates = useMemo<DuplicateAlertInfo[]>(() => {
    if (!currentRoll || !existingRecords || existingRecords.length === 0) return [];
    const dups: DuplicateAlertInfo[] = [];

    orders.forEach((ord, idx) => {
      if (ord.cutType !== 'so') return;
      const soClean = ord.soNumber.trim().toUpperCase();
      const used = parseFloat(ord.usedMeters);
      if (!soClean || isNaN(used) || used <= 0) return;

      const found = existingRecords.find(
        (r) =>
          r.foilId === currentRoll.id &&
          (r.soNumber || '').trim().toUpperCase() === soClean &&
          Math.abs(Number(r.usedMeters || 0) - used) < 0.05
      );

      if (found) {
        dups.push({
          orderIndex: idx,
          soNumber: soClean,
          usedMeters: used,
          existingDate: found.usageDate || found.recordedDate || '',
          existingRecordedBy: found.recordedBy,
        });
      }
    });

    return dups;
  }, [currentRoll, existingRecords, orders]);

  // ตรวจสอบคิวตัดสต๊อกค้างส่งของม้วนนี้และในเครื่องทั้งหมด
  const pendingEntries = useMemo(() => {
    if (!isOpen) return [];
    return loadPendingCuts();
  }, [isOpen, showConfirmSummary]);

  const pendingForCurrentRoll = useMemo(() => {
    if (!currentRoll) return [];
    return pendingEntries.flatMap((entry) =>
      (entry.records || [])
        .filter((r) => r && r.foilId === currentRoll.id)
        .map((r) => ({
          ...r,
          enqueuedAt: entry.enqueuedAt,
          queueId: entry.queueId,
          attempts: entry.attempts,
          lastError: entry.lastError,
        }))
    );
  }, [pendingEntries, currentRoll]);

  const totalPendingDeductedCurrentRoll = useMemo(() => {
    return round2(pendingForCurrentRoll.reduce((sum, r) => sum + (Number(r.totalDeducted) || 0), 0));
  }, [pendingForCurrentRoll]);

  const executeCutSubmission = async () => {
    if (!currentRoll || isSubmittingRef.current) return;

    if (!isStaff) {
      setCutResult({
        ok: false,
        title: 'ไม่มีสิทธิ์ตัดใบงาน',
        message: `บัญชี ${currentUserEmail || 'ยังไม่ได้เข้าสู่ระบบ'} ไม่มีสิทธิ์ตัดสต๊อกหรือบันทึกข้อมูลขึ้น Cloud (กรุณาติดต่อ Admin เพื่อเพิ่มสิทธิ์ Staff)`,
      });
      return;
    }

    for (let i = 0; i < orders.length; i++) {
      const ord = orders[i];
      if (ord.cutType === 'so') {
        const soCheck = validateStrictSONumber(ord.soNumber);
        if (!soCheck.isValid) {
          setCutResult({
            ok: false,
            title: 'รหัส SO ไม่ครบถ้วน',
            message: `ใบสั่งซื้อที่ ${i + 1}: ${soCheck.error}`,
          });
          return;
        }
      }
    }

    isSubmittingRef.current = true;
    // Save operator to recent list
    saveRecentOperator(recordedBy.trim());

    setIsSubmitting(true);
    setShowConfirmSummary(false);
    try {
      let effectiveStartBalance = remainingBefore;

      // เช็คยอด server อีกครั้งก่อน commit เฉพาะเมื่อต่อเน็ตอยู่ (พร้อม timeout 1.2 วินาที กันค้าง)
      const isOnline = typeof navigator === 'undefined' || navigator.onLine;
      if (currentRoll && isOnline) {
        try {
          const fresh = await Promise.race([
            fetchFoilRollFromServer(currentRoll.id),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 1200)),
          ]);
          if (fresh) {
            const serverRem = round2(Math.max(0, Number(fresh.remainingMeters || 0)));
            const serverAvailable =
              productionMode === 'reservation'
                ? Math.max(0, round2(serverRem - existingReservedMeters))
                : serverRem;
            const need = round2(
              orderCalculations.reduce((s, c) => s + Math.abs(Number(c.total) || 0), 0)
            );
            if (need > serverAvailable + 0.05) {
              if (productionMode === 'reservation' && existingReservedMeters > 0) {
                throw new Error(
                  `สต๊อกว่างไม่พอจอง! ม้วนนี้เหลือจริงบนเซิร์ฟเวอร์ ${formatMeters(serverRem)} ม. (จองค้างไว้แล้ว ${formatMeters(existingReservedMeters)} ม. · เหลือว่าง ${formatMeters(serverAvailable)} ม.) แต่ระบุจอง ${formatMeters(need)} ม.`
                );
              }
              throw new Error(
                `สต๊อกไม่พอ! ยอดล่าสุดบนเซิร์ฟเวอร์เหลือ ${formatMeters(serverRem)} ม. แต่ต้องใช้ ${formatMeters(need)} ม. (อาจมีเครื่องอื่นตัดไปแล้ว)`
              );
            }
            effectiveStartBalance = serverAvailable;
            if (onRollRefreshed) onRollRefreshed(fresh);
          }
        } catch (fetchErr: any) {
          if (
            fetchErr?.message?.includes('สต๊อกไม่พอ') ||
            fetchErr?.message?.includes('สต๊อกว่างไม่พอจอง')
          ) {
            throw fetchErr;
          }
          // ถ้าเป็น network error หรือ timeout ให้ข้ามไปตัดแบบ offline ได้ทันที
        }
      }

      // Build batch records with progressive remaining balances anchored to effectiveStartBalance
      let currentBalance = effectiveStartBalance;
      const batchRecords: Omit<StockCutRecord, 'id' | 'createdAt'>[] = [];

      for (let i = 0; i < orders.length; i++) {
        const ord = orders[i];
        const calc = orderCalculations[i];
        const remBeforeThis = currentBalance;
        const remAfterThis = Math.max(0, round2(remBeforeThis - calc.total));
        currentBalance = remAfterThis;

        const roundText = (ord.productionRound || '').trim();
        let parsedRound: number | undefined;
        const roundMatch = roundText.match(/\d+/);
        if (roundMatch) parsedRound = parseInt(roundMatch[0], 10);

        batchRecords.push({
          foilId: currentRoll.id,
          lotNumber: currentRoll.lotNumber,
          rollNumber: currentRoll.rollNumber,
          width: currentRoll.width,
          pattern: currentRoll.pattern,
          isSilverSide: !!ord.isSilverSide,
          isWhiteSide: !!ord.isWhiteSide,
          soNumber: calc.identifier,
          cutType: ord.cutType,
          cutStatus: productionMode === 'reservation' ? 'reserved' : 'completed',
          nonSoReason: ord.cutType === 'non_so' ? (ord.notes.trim() || calc.identifier) : '',
          productionRound: ord.cutType === 'so' && roundText ? roundText : undefined,
          roundNumber: ord.cutType === 'so' ? parsedRound : undefined,
          usedMeters: Math.abs(calc.numUsed),
          ngMeters: Math.abs(calc.numNg),
          ngHeadTailMeters: Math.abs(calc.numNg),
          totalDeducted: Math.abs(calc.total),
          remainingBefore: Math.max(0, remBeforeThis),
          remainingAfter: Math.max(0, remAfterThis),
          usageDate: usageDate || today,
          recordedDate: recordedDate || today,
          recordedBy: recordedBy.trim(),
          notes: ord.notes.trim(),
        });
      }

      if (onConfirmCutBatch) {
        await onConfirmCutBatch(batchRecords);
      } else if (onConfirmCut && batchRecords.length > 0) {
        for (const r of batchRecords) {
          await onConfirmCut(r);
        }
      }
      playSuccessFeedback();
      const isRes = productionMode === 'reservation';
      const isOfflineNow = typeof navigator !== 'undefined' && !navigator.onLine;
      setCutResult({
        ok: true,
        title: isOfflineNow
          ? 'ตัดสต๊อกสำเร็จ (โหมดออฟไลน์)'
          : isRes
            ? 'จองม้วนฟอยล์สำเร็จ'
            : 'ตัดสต๊อกสำเร็จ',
        message:
          batchRecords.length === 1
            ? `บันทึก SO ${batchRecords[0].soNumber} เรียบร้อย (${isRes ? 'คิวจองรอตัด' : 'ตัดจริง'} ${formatMeters(batchRecords[0].usedMeters)} ม.` +
              (batchRecords[0].ngMeters > 0
                ? ` + NG ${formatMeters(batchRecords[0].ngMeters)} ม.`
                : '') +
              `)` +
              (isOfflineNow ? ' • บันทึกลงเครื่องแล้ว ระบบจะส่งขึ้นคลาวด์อัตโนมัติเมื่อมีเน็ต' : '')
            : `บันทึก ${batchRecords.length} รายการใบงาน (${isRes ? 'จองรอตัด' : 'ตัดจริง'}) ยอดรวม ${formatMeters(
                batchRecords.reduce((s, r) => s + r.totalDeducted, 0)
              )} ม.` +
              (isOfflineNow ? ' • บันทึกลงเครื่องแล้ว ระบบจะส่งขึ้นคลาวด์อัตโนมัติเมื่อมีเน็ต' : ''),
        remainingAfter: batchRecords[batchRecords.length - 1]?.remainingAfter,
        totalDeducted: batchRecords.reduce((s, r) => s + r.totalDeducted, 0),
      });
    } catch (err: any) {
      console.error('Cut stock batch submission failed:', err);
      playErrorFeedback();
      setCutResult({
        ok: false,
        title: 'ตัดสต๊อกไม่สำเร็จ',
        message: err?.message || 'บันทึกไม่สำเร็จ กรุณาตรวจสอบการเชื่อมต่อ หรือสิทธิ์ Firebase',
      });
      setError(err?.message || 'บันทึกไม่สำเร็จ กรุณาตรวจสอบการเชื่อมต่อ');
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || isSubmittingRef.current) return; // hard guard against double-submit on flaky network / double-tap
    setError(null);

    if (!isStaff) {
      setError(`บัญชีปัจจุบัน (${currentUserEmail || 'ยังไม่ได้เข้าสู่ระบบ'}) ไม่มีสิทธิ์ตัดสต๊อกหรือคีย์ข้อมูล — กรุณาติดต่อ Admin เพื่อเปิดสิทธิ์ Staff`);
      return;
    }

    if (!currentRoll) {
      setError('กรุณาเลือกม้วนฟอยล์ที่ต้องการตัดสต๊อก');
      return;
    }

    if (!recordedBy.trim()) {
      setError('กรุณาระบุชื่อผู้บันทึก');
      return;
    }

    // ตัดแถวว่างที่เกิดจากการกด Enter บนช่อง NG รายการสุดท้ายออกอัตโนมัติ (เฉพาะแถวที่ยังไม่ได้แก้ SO และไม่มีเมตร)
    let candidateOrders = [...orders];
    if (candidateOrders.length > 1) {
      const lastIdx = candidateOrders.length - 1;
      const last = candidateOrders[lastIdx];
      const lastCalc = orderCalculations[lastIdx];
      const lastSo = last.soNumber.trim();
      if (
        lastCalc &&
        lastCalc.numUsed <= 0 &&
        lastCalc.numNg <= 0 &&
        (!last.notes || !last.notes.trim()) &&
        (last.cutType !== 'so' || lastSo === '' || lastSo === defaultSoPrefix)
      ) {
        candidateOrders = candidateOrders.slice(0, -1);
      }
    }

    // Validate each order line
    for (let i = 0; i < candidateOrders.length; i++) {
      const ord = candidateOrders[i];
      const calc = orderCalculations[i];

      if (ord.cutType === 'so') {
        const soCheck = validateStrictSONumber(ord.soNumber);
        if (!soCheck.isValid) {
          setError(null);
          setShowSoWarningMarks(true);
          setOpenSoWarningTipId(null);
          return;
        }
      }

      if (calc.numUsed <= 0 && calc.numNg <= 0) {
        setError(`ใบสั่งซื้อที่ ${i + 1}: กรุณาระบุจำนวนเมตรที่ใช้ หรือ NG ที่เสีย`);
        return;
      }
    }

    if (candidateOrders.length !== orders.length) {
      setOrders(candidateOrders);
    }

    if (totalDeductedAll <= 0) {
      setError('กรุณาระบุจำนวนเมตรตัดใช้งานอย่างน้อยหนึ่งรายการ');
      return;
    }

    // Over-cut validation: Strictly prevent submission if cutMeters + ngMeters > remainingMeters
    if (isOverCut) {
      setError('ไม่สามารถตัดเกินจำนวนคงเหลือในม้วนได้');
      return;
    }

    // If exact duplicates exist and user has not yet consented via prompt, show the prompt modal!
    if (exactDuplicates.length > 0) {
      setDuplicatePromptModal(exactDuplicates);
      return;
    }

    // ดึงยอดคงเหลือจาก server ก่อนเปิดหน้าต่างยืนยัน (เฉพาะเมื่อออนไลน์ พร้อม timeout 1.2 วินาที)
    setIsRefreshingStock(true);
    setStockSyncNote(null);
    try {
      const isOnline = typeof navigator === 'undefined' || navigator.onLine;
      if (isOnline) {
        const fresh = await Promise.race([
          fetchFoilRollFromServer(currentRoll.id),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 1200)),
        ]);
        if (fresh) {
          const localRem = round2(Math.max(0, Number(currentRoll.remainingMeters || 0)));
          const serverRem = round2(Math.max(0, Number(fresh.remainingMeters || 0)));
          const serverAvailable =
            productionMode === 'reservation'
              ? Math.max(0, round2(serverRem - existingReservedMeters))
              : serverRem;
          if (Math.abs(localRem - serverRem) > 0.05) {
            setStockSyncNote(
              `ยอดคงเหลือบนเซิร์ฟเวอร์อัปเดตเป็น ${formatMeters(serverRem)} ม. (หน้าจอเคยแสดง ${formatMeters(localRem)} ม. — อาจมีเครื่องอื่นตัดม้วนนี้ไปแล้ว)`
            );
          }
          if (onRollRefreshed) onRollRefreshed(fresh);
          // ถ้าตัดเกินยอดว่างหลังหักจองบน server แล้ว ห้ามเปิดยืนยัน
          if (totalDeductedAll > serverAvailable + 0.05) {
            setError(
              productionMode === 'reservation' && existingReservedMeters > 0
                ? `สต๊อกว่างไม่พอจองตามยอดล่าสุดบนเซิร์ฟเวอร์ (เหลือจริง ${formatMeters(serverRem)} ม. - จองค้างแล้ว ${formatMeters(existingReservedMeters)} ม. = เหลือว่าง ${formatMeters(serverAvailable)} ม. แต่ระบุ ${formatMeters(totalDeductedAll)} ม.) กรุณาลดจำนวนหรือเลือกม้วนอื่น`
                : `สต๊อกไม่พอตามยอดล่าสุดบนเซิร์ฟเวอร์ (เหลือ ${formatMeters(serverRem)} ม. แต่ระบุตัด ${formatMeters(totalDeductedAll)} ม.) กรุณาลดจำนวนแล้วลองใหม่`
            );
            setIsRefreshingStock(false);
            return;
          }
        }
      }
    } catch {
      // offline — ใช้ยอดหน้าจอต่อ transaction ฝั่ง server จะกันอีกชั้น
    }
    setIsRefreshingStock(false);
    setShowConfirmSummary(true);
  };

  /** Ctrl/Cmd+Enter จากจุดโฟกัสใดก็ได้ในโมดัล → เดียวกับกดปุ่มบันทึก (form submit เดียวกัน)
   *  Enter ปกติในช่องกรอก (ไม่มี Enter flow ของตัวเอง เช่น หมายเหตุ) → กันฟอร์ม submit พลาด */
  const handleModalKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      e.currentTarget.querySelector('form')?.requestSubmit();
      return;
    }
    if (e.key !== 'Enter') return;
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
      e.preventDefault();
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/65 backdrop-blur-xs">
      <div 
        id="modal-cut-stock"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cut-stock-title"
        onKeyDown={handleModalKeyDown}
        className="bg-white w-full max-w-2xl rounded-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[94dvh] animate-in fade-in zoom-in-95 duration-150"
      >
        {/* Header */}
        <div className="px-6 py-4 bg-amber-500 text-slate-950 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-slate-950/15 border border-slate-950/20 flex items-center justify-center text-slate-950" aria-hidden="true">
              <Scissors className="w-5 h-5 stroke-[2.3]" />
            </div>
            <div>
              <h2 id="cut-stock-title" className="text-base font-bold leading-tight">
                ตัดสต็อกฟอยล์
              </h2>
              <p className="text-xs text-slate-900/80">
                หลังคาเย็นสยาม (ร่มเกล้า) • บันทึกตัดยอด SO ลงสต๊อก
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const next = !showTabletNumpad;
                setShowTabletNumpad(next);
                try {
                  localStorage.setItem('pufoam_tablet_numpad_enabled', String(next));
                } catch {}
                if (next && orders[0]) {
                  setActiveNumpadTargetId(`used-${orders[0].id}`);
                }
              }}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer shadow-2xs ${
                showTabletNumpad
                  ? 'bg-slate-950 text-amber-300 ring-2 ring-slate-900'
                  : 'bg-amber-400 hover:bg-amber-300 text-slate-950 border border-slate-950/20'
              }`}
              title="เปิด/ปิด แป้นพิมพ์ตัวเลขแท็บเล็ตขนาดใหญ่"
            >
              <Calculator className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">แป้นตัวเลขแท็บเล็ต</span>
              <span className="sm:hidden">Numpad</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              aria-label={isSubmitting ? 'กำลังบันทึก กรุณารอสักครู่' : 'ปิดหน้าต่าง'}
              className="text-slate-900/70 hover:text-slate-950 p-2 rounded-lg hover:bg-slate-950/10 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed min-w-[44px] min-h-[44px] flex items-center justify-center"
              title={isSubmitting ? 'กำลังบันทึก กรุณารอสักครู่...' : 'ปิด'}
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Scrollable Form Body */}
        <form onSubmit={handleSubmit} className="p-4 sm:p-6 overflow-y-auto space-y-4 flex-1 text-sm">
          {/* Mode Selector: จองรอตัด (คิวผลิต) vs ตัดทันที (ผลิตจริงแล้ว) */}
          <div className="flex items-center gap-2 p-1.5 bg-slate-100 rounded-xl border border-slate-200">
            <button
              type="button"
              onClick={() => setProductionMode('reservation')}
              className={`flex-1 py-2.5 px-3 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-2 cursor-pointer ${
                productionMode === 'reservation'
                  ? 'bg-amber-400 text-slate-950 shadow-xs ring-1 ring-amber-500/30'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Clock className="w-4 h-4 text-amber-950" />
              <span>จองรอตัด (คิวผลิต)</span>
              <span className="text-[10px] px-1.5 py-0.2 rounded bg-amber-100 text-amber-950 font-mono">
                🟡 รอตัด
              </span>
            </button>
            <button
              type="button"
              onClick={() => setProductionMode('immediate')}
              className={`flex-1 py-2.5 px-3 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-2 cursor-pointer ${
                productionMode === 'immediate'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Scissors className="w-4 h-4 text-white" />
              <span>ตัดทันที (ผลิตจริงแล้ว)</span>
              <span className="text-[10px] px-1.5 py-0.2 rounded bg-emerald-700 text-emerald-100 font-mono">
                🟢 ตัดจริง
              </span>
            </button>
          </div>

          {!isStaff && (
            <div className="p-3.5 bg-rose-50 border border-rose-300 rounded-xl text-rose-900 flex items-start gap-2.5 animate-in fade-in">
              <ShieldAlert className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
              <div className="text-xs space-y-0.5">
                <div className="font-bold text-rose-950 text-sm">
                  ไม่มีสิทธิ์ตัดใบงาน / คีย์ข้อมูล (เฉพาะบัญชีที่ได้รับอนุญาต)
                </div>
                <p className="text-rose-800 leading-relaxed">
                  บัญชีที่เข้าสู่ระบบปัจจุบัน ({currentUserEmail || 'ยังไม่ได้เข้าสู่ระบบ'}) ไม่มีสิทธิ์บันทึกข้อมูลตัดสต๊อกขึ้น Cloud ระบบเปิดสิทธิ์ให้เฉพาะบัญชี Admin / Staff ที่ได้รับอนุญาตในตั้งค่า
                </p>
              </div>
            </div>
          )}

          {error && (
            <div role="alert" className="p-3.5 bg-rose-50 border border-rose-300 text-rose-900 rounded-xl text-xs flex items-start gap-2.5 font-medium animate-in fade-in">
              <AlertCircle className="w-5 h-5 shrink-0 text-rose-600 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                <p className="font-bold text-rose-950 text-sm">{error}</p>
                {error.includes('กรุณาตรวจสอบการเชื่อมต่อ') && (
                  <p className="text-rose-800 text-[11px] leading-relaxed">
                    ระบบได้ระงับการบันทึกและไม่ได้หักสต๊อก ยอดคงเหลือเดิมยังไม่เปลี่ยนแปลง กรุณาตรวจสอบสัญญาณอินเทอร์เน็ตหรือสถานะ Firebase แล้วลองใหม่อีกครั้ง
                  </p>
                )}
              </div>
            </div>
          )}

          {/* 1. ส่วนเลือกม้วนฟอยล์ด้านบน */}
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {/* Width Filter */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  หน้ากว้าง (มม.)
                </label>
                <select
                  value={filterWidth}
                  onChange={(e) => handleWidthChange(e.target.value)}
                  className="w-full px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-xs font-semibold text-slate-900 focus:border-amber-500 cursor-pointer"
                >
                  <option value="all">ทุกขนาด ({availableWidths.length})</option>
                  {availableWidths.map(w => (
                    <option key={w} value={String(w)}>
                      {w} มม. {WIDTH_SPECIFICATIONS[w] ? `(${WIDTH_SPECIFICATIONS[w]})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              {/* Pattern Filter */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  ลายฟอยล์
                </label>
                <select
                  value={filterPattern}
                  onChange={(e) => handlePatternChange(e.target.value)}
                  className="w-full px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-xs font-semibold text-slate-900 focus:border-amber-500 cursor-pointer"
                >
                  <option value="all">ทุกลาย ({availablePatternsForSelectedWidth.length})</option>
                  {availablePatternsForSelectedWidth.map(p => (
                    <option key={p} value={p}>{p}</option>
                  ))}
                </select>
              </div>

              {/* Roll Selection */}
              <div>
                <label htmlFor="select-foil-roll" className="block text-xs font-semibold text-slate-700 mb-1">
                  เลือกม้วนฟอยล์ <span className="text-rose-500">*</span>
                </label>
                <select
                  id="select-foil-roll"
                  value={currentRoll?.id || selectedFoilId}
                  onChange={(e) => handleSelectRoll(e.target.value)}
                  required
                  className="w-full px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-xs font-bold font-mono text-slate-900 focus:border-amber-500 cursor-pointer"
                >
                  {displayedRolls.length === 0 ? (
                    <option value="">ไม่มีม้วนฟอยล์ที่ตรงเงื่อนไข</option>
                  ) : (
                    displayedRolls.map((r) => {
                      const m = rollMetricsById.get(r.id);
                      const reservedMeters = m?.reservedMeters ?? 0;
                      const availMeters = m?.projectedRemainingMeters ?? r.remainingMeters;
                      const isDepleted = r.remainingMeters <= 0;
                      const isFullyReserved = productionMode === 'reservation' && !isDepleted && availMeters <= 0;
                      const disabledOption = r.id !== currentRoll?.id && (isDepleted || isFullyReserved);
                      return (
                        <option
                          key={r.id}
                          value={r.id}
                          disabled={disabledOption}
                        >
                          [หน้า {r.width} มม. · ลาย{r.pattern}] ล็อต {r.lotNumber} · เบอร์ #{r.rollNumber} · เหลือ {formatMeters(r.remainingMeters)} ม.
                          {reservedMeters > 0 ? ` (จอง ${formatMeters(reservedMeters)} · ว่าง ${formatMeters(availMeters)} ม.)` : ''}
                          {r.isReverseSideOnly ? ' [ใช้เฉพาะอีกด้าน]' : ''}
                          {isDepleted ? ' (หมด)' : isFullyReserved ? ' (จองเต็ม)' : ''}
                        </option>
                      );
                    })
                  )}
                </select>
              </div>
            </div>

            {/* Selected Roll Highlight — ป้ายกำกับแยก หน้ากว้าง · ลาย · ล็อต · เบอร์ ชัดเจน */}
            {currentRoll && (
              <div className="p-3 bg-amber-50 border-2 border-amber-400 rounded-xl space-y-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <RollIdentityBadges
                    variant="card"
                    showWidthDesc={true}
                    width={currentRoll.width}
                    pattern={currentRoll.pattern}
                    lotNumber={currentRoll.lotNumber}
                    rollNumber={currentRoll.rollNumber}
                  />
                  {currentRoll.isReverseSideOnly && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500 text-slate-950 font-bold text-xs shadow-xs border border-amber-600">
                      <span>ใช้ได้เฉพาะอีกด้าน (หน้าหลักเสีย)</span>
                    </span>
                  )}
                </div>

                {/* คำเตือนฟอยล์เก่า / สภาพม้วน */}
                {currentRoll.isReverseSideOnly && (
                  <div className="p-2.5 bg-amber-100/90 border border-amber-300 rounded-lg flex items-start gap-2 text-amber-950 text-xs">
                    <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-bold">คำเตือน:</span> ม้วนนี้ถูกตั้งเป็น <strong>ฟอยล์เก่า / มีปัญหา</strong> หน้าหลักใช้ไม่ได้ ใช้ได้เฉพาะอีกด้านเท่านั้น (เช่น ท้องเงิน)
                      {currentRoll.reverseSideReason && (
                        <div className="text-amber-800 font-medium mt-0.5">
                          สภาพ: {currentRoll.reverseSideReason}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* แถว 3: หลอดไทม์ไลน์สถานะ 3 สี & ข้อมูล 3 ค่า (จอง / เหลือจริง / ผลิตแล้วจะเหลือ) */}
                <div className="w-full pt-1">
                  <FoilStatusTube roll={currentRoll} records={existingRecords} size="md" showStats={true} />
                </div>
              </div>
            )}
          </div>

          {/* ข้อมูลช่างผู้บันทึก & วันที่ตัดฟอยล์ (กำหนดครั้งเดียวสำหรับชุดใบงานนี้) */}
          <div className="p-3.5 bg-gradient-to-r from-slate-50 via-slate-50 to-amber-50/50 border border-slate-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs shadow-2xs">
            <div className="flex-1">
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="input-operator" className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                  <User className="w-3.5 h-3.5 text-amber-600" />
                  <span>ช่างผู้บันทึก / ผู้ตัดฟอยล์</span>
                  <span className="text-rose-500">*</span>
                </label>
                {recentOperators.length > 0 && (
                  <span className="text-[10px] text-slate-400">เลือกเร็ว:</span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <input
                  id="input-operator"
                  type="text"
                  required
                  value={recordedBy}
                  onChange={(e) => setRecordedBy(e.target.value)}
                  placeholder="เช่น สมชาย, ช่างคุมเครื่อง"
                  className="flex-1 px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:border-amber-500 text-slate-900 font-medium"
                />
                {recentOperators.length > 0 && (
                  <div className="hidden sm:flex items-center gap-1">
                    {recentOperators.slice(0, 3).map((op) => (
                      <button
                        key={op}
                        type="button"
                        onClick={() => setRecordedBy(op)}
                        className={`text-[10px] px-2 py-1 rounded-md border font-medium transition-colors cursor-pointer ${
                          recordedBy === op
                            ? 'bg-amber-500 text-slate-950 border-amber-600 font-bold'
                            : 'bg-white hover:bg-amber-100 hover:text-amber-900 text-slate-600 border-slate-200'
                        }`}
                      >
                        {op}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="w-full sm:w-44">
              <label htmlFor="input-usage-date" className="block text-xs font-bold text-slate-800 mb-1 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-amber-600" />
                <span>วันที่ตัดใช้งาน</span>
              </label>
              <input
                id="input-usage-date"
                type="date"
                value={usageDate}
                onChange={(e) => setUsageDate(e.target.value)}
                className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:border-amber-500 text-slate-900 font-mono font-medium"
              />
            </div>
          </div>

          {/* 2. ฟอร์มกรอก SO: ลูปความเร็วสูง SO > เมตร > NG > สร้าง SO ใหม่ */}
          <div className="space-y-3">
            {orders.map((order, index) => {
              const orderCalc = orderCalculations[index];
              return (
                <div 
                  key={order.id}
                  className="p-4 rounded-xl border border-slate-200 bg-white shadow-xs space-y-3"
                >
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                    <div className="flex items-center gap-2">
                      <span className="w-5 h-5 rounded-full bg-amber-100 text-amber-900 font-mono font-bold text-xs flex items-center justify-center">
                        {index + 1}
                      </span>
                      <span className="font-bold text-slate-800 text-xs">
                        ใบสั่งซื้อ {orders.length > 1 ? `#${index + 1}` : ''}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      {/* Mode Toggle */}
                      <div className="flex items-center bg-slate-100 p-0.5 rounded-lg border border-slate-200 text-xs">
                        <button
                          type="button"
                          onClick={() => {
                            handleUpdateOrder(order.id, { 
                              cutType: 'so',
                              soNumber: order.soNumber || defaultSoPrefix
                            });
                          }}
                          className={`px-2.5 py-1 rounded-md transition-all cursor-pointer font-medium ${
                            order.cutType === 'so'
                              ? 'bg-white text-slate-900 shadow-xs font-bold'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          มีรหัส SO
                        </button>
                        <button
                          type="button"
                          onClick={() => handleUpdateOrder(order.id, { cutType: 'non_so' })}
                          className={`px-2.5 py-1 rounded-md transition-all cursor-pointer font-medium ${
                            order.cutType === 'non_so'
                              ? 'bg-white text-purple-800 shadow-xs font-bold'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          ไม่ใช้ SO
                        </button>
                      </div>

                      {orders.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveOrder(order.id)}
                          className="p-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                          title="ลบใบสั่งซื้อนี้"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* ลูปกรอกข้อมูลตัดฟอยล์แบบตรงจุด: SO > เมตร > NG */}
                  {order.cutType === 'so' ? (
                    <div className="space-y-3">
                      {/* ช่อง 1: เลขที่ใบสั่งซื้อ / SO พร้อมตัวเลือกท้องพิเศษในบรรทัดเดียวกัน */}
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label 
                            htmlFor={`input-so-${order.id}`}
                            className="text-xs font-bold text-slate-800 flex items-center gap-1.5"
                          >
                            <span className="w-4 h-4 rounded-full bg-amber-500 text-slate-950 font-black text-[10px] flex items-center justify-center">1</span>
                            <span>เลขที่ใบสั่งซื้อ / SO</span>
                            <span className="text-rose-500">*</span>
                          </label>
                          <span className="text-[11px] text-slate-500 hidden sm:inline">
                            ตัวเลือกท้องพิเศษ (ฟอยล์)
                          </span>
                        </div>
                        <div className="flex items-center gap-2 sm:gap-3 flex-wrap sm:flex-nowrap">
                          {(() => {
                            const soCheck = validateStrictSONumber(order.soNumber);
                            const showMark = showSoWarningMarks && !soCheck.isValid;
                            return (
                              <div className="flex-1 min-w-[180px]">
                                <div className="relative">
                                  <input
                                    id={`input-so-${order.id}`}
                                    ref={(el) => { soInputRefs.current[order.id] = el; }}
                                    type="text"
                                    value={order.soNumber}
                                    onChange={(e) => handleUpdateOrder(order.id, { soNumber: e.target.value })}
                                    onFocus={() => {
                                      setActiveNumpadTargetId(`so-${order.id}`);
                                    }}
                                    onClick={() => {
                                      setActiveNumpadTargetId(`so-${order.id}`);
                                    }}
                                    onKeyDown={(e) => {
                                      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                                        e.preventDefault();
                                        e.currentTarget.form?.requestSubmit();
                                        return;
                                      }
                                      if (e.key === 'Enter' && !e.shiftKey && !e.altKey) {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        const target = usedMetersInputRefs.current[order.id];
                                        if (target) {
                                          focusAndSelect(target);
                                        }
                                      }
                                    }}
                                    placeholder={`เช่น ${defaultSoPrefix}500 หรือ ed${defaultSoPrefix.slice(2)}500`}
                                    className={`w-full px-3 ${showMark ? 'pr-10' : ''} py-2 text-sm font-mono font-bold text-slate-900 bg-white border rounded-lg focus:border-amber-500 focus:ring-2 focus:ring-amber-400/40 placeholder:text-slate-400 placeholder:font-normal transition-all ${
                                      showTabletNumpad && activeNumpadTargetId === `so-${order.id}`
                                        ? 'border-amber-500 ring-2 ring-amber-400/80 bg-amber-50/20'
                                        : showMark
                                          ? 'border-rose-500 ring-2 ring-rose-200 bg-rose-50/20'
                                          : 'border-slate-300'
                                    }`}
                                  />
                                  {showMark && (
                                    <button
                                      type="button"
                                      onClick={() => setOpenSoWarningTipId((prev) => (prev === order.id ? null : order.id))}
                                      aria-label="ดูคำอธิบายรหัสใบงานไม่ครบ"
                                      className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-rose-600 hover:bg-rose-500 text-white font-black text-xs flex items-center justify-center shadow-xs cursor-pointer transition-transform active:scale-95"
                                    >
                                      !
                                    </button>
                                  )}
                                </div>
                                {showMark && openSoWarningTipId === order.id && (
                                  <div className="mt-1.5 p-2.5 rounded-xl bg-rose-50 border border-rose-300 text-rose-900 text-[11px] leading-relaxed shadow-sm flex items-start justify-between gap-2 animate-in fade-in duration-150">
                                    <div>
                                      <p className="font-bold text-rose-950">{soCheck.error}</p>
                                      <p className="text-rose-700 mt-0.5">
                                        ต้องมีอักษรภาษาอังกฤษ 2 ตัว (เช่น <span className="font-mono font-bold">so</span> หรือ <span className="font-mono font-bold">ed</span> ใบงานซ่อมสินค้า) + ตัวเลข 7 ตัว ({soCheck.letterCount}/2 อักษร · {soCheck.digitCount}/7 เลข)
                                      </p>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => setOpenSoWarningTipId(null)}
                                      className="text-rose-500 hover:text-rose-800 p-0.5 cursor-pointer shrink-0"
                                      aria-label="ปิดคำอธิบาย"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                )}
                              </div>
                            );
                          })()}

                          {/* กล่องติ๊กเลือกเช็คบ็อกซ์ท้องพิเศษข้างช่อง SO */}
                          <div className="flex items-center gap-2 shrink-0 self-start">
                            <label className={`flex items-center gap-1.5 px-3 py-2 rounded-lg border cursor-pointer select-none transition-all text-xs font-bold ${
                              order.isSilverSide 
                                ? 'bg-slate-900 text-amber-300 border-slate-900 shadow-xs ring-1 ring-slate-800' 
                                : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
                            }`}>
                              <input
                                type="checkbox"
                                checked={Boolean(order.isSilverSide)}
                                onChange={(e) =>
                                  handleUpdateOrder(order.id, {
                                    isSilverSide: e.target.checked,
                                    isWhiteSide: e.target.checked ? false : order.isWhiteSide,
                                  })
                                }
                                className="w-4 h-4 rounded text-amber-500 focus:ring-amber-400 cursor-pointer"
                              />
                              <span>ท้องเงิน</span>
                            </label>

                            <label className={`flex items-center gap-1.5 px-3 py-2 rounded-lg border cursor-pointer select-none transition-all text-xs font-bold ${
                              order.isWhiteSide 
                                ? 'bg-slate-900 text-white border-slate-900 shadow-xs ring-1 ring-slate-800' 
                                : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
                            }`}>
                              <input
                                type="checkbox"
                                checked={Boolean(order.isWhiteSide)}
                                onChange={(e) =>
                                  handleUpdateOrder(order.id, {
                                    isWhiteSide: e.target.checked,
                                    isSilverSide: e.target.checked ? false : order.isSilverSide,
                                  })
                                }
                                className="w-4 h-4 rounded text-slate-900 focus:ring-slate-700 cursor-pointer"
                              />
                              <span className="flex items-center gap-1.5">
                                <span className={`w-2 h-2 rounded-full ${order.isWhiteSide ? 'bg-white ring-1 ring-white/80' : 'bg-slate-300'}`} />
                                <span>ท้องขาว</span>
                              </span>
                            </label>
                          </div>
                        </div>
                      </div>

                      {/* ช่อง 2 & 3: จำนวนเมตรที่ใช้ & NG หัวท้าย (อยู่เรียงติดกันทันที ไม่ถูกคั่นด้วยรอบหรือหมายเหตุ) */}
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label 
                              htmlFor={`input-used-${order.id}`}
                              className="text-xs font-bold text-slate-800 flex items-center gap-1.5"
                            >
                              <span className="w-4 h-4 rounded-full bg-amber-500 text-slate-950 font-black text-[10px] flex items-center justify-center">2</span>
                              <span>จำนวนเมตรที่ใช้ (ม.)</span>
                              <span className="text-rose-500">*</span>
                            </label>
                          </div>
                          <div className="relative">
                            <input
                              id={`input-used-${order.id}`}
                              ref={(el) => { usedMetersInputRefs.current[order.id] = el; }}
                              type="number"
                              step="0.01"
                              min="0"
                              value={order.usedMeters}
                              onChange={(e) => handleUpdateOrder(order.id, { usedMeters: e.target.value })}
                              onFocus={() => {
                                setActiveNumpadTargetId(`used-${order.id}`);
                              }}
                              onClick={() => {
                                setActiveNumpadTargetId(`used-${order.id}`);
                              }}
                              onKeyDown={(e) => {
                                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                                  e.preventDefault();
                                  e.currentTarget.form?.requestSubmit();
                                  return;
                                }
                                if (e.key === 'Enter' && !e.shiftKey && !e.altKey) {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  // ต่อใบ: เมตร -> NG ของใบเดียวกัน
                                  const target = ngMetersInputRefs.current[order.id];
                                  if (target) {
                                    focusAndSelect(target);
                                  }
                                }
                              }}
                              placeholder="เช่น 150.00"
                              required
                              className={`w-full px-3 py-2 text-base font-bold font-mono text-slate-900 bg-white border rounded-lg focus:border-amber-500 focus:ring-2 focus:ring-amber-400/40 placeholder:text-slate-400 placeholder:font-normal transition-all ${
                                showTabletNumpad && (activeNumpadTargetId === `used-${order.id}` || (!activeNumpadTargetId && index === 0))
                                  ? 'border-amber-500 ring-2 ring-amber-400/80 bg-amber-50/20'
                                  : 'border-slate-300'
                              }`}
                            />
                            <span className="absolute right-3 top-2.5 text-xs text-slate-400 font-mono">ม.</span>
                          </div>
                        </div>

                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label 
                              htmlFor={`input-ng-${order.id}`}
                              className="text-xs font-bold text-slate-800 flex items-center gap-1.5"
                            >
                              <span className="w-4 h-4 rounded-full bg-rose-500 text-white font-black text-[10px] flex items-center justify-center">3</span>
                              <span>NG หัวท้าย (ม.)</span>
                            </label>
                          </div>
                          <div className="relative">
                            <input
                              id={`input-ng-${order.id}`}
                              ref={(el) => { ngMetersInputRefs.current[order.id] = el; }}
                              type="number"
                              step="0.01"
                              min="0"
                              value={order.ngMeters}
                              onChange={(e) => handleUpdateOrder(order.id, { ngMeters: e.target.value })}
                              onFocus={() => {
                                setActiveNumpadTargetId(`ng-${order.id}`);
                              }}
                              onClick={() => {
                                setActiveNumpadTargetId(`ng-${order.id}`);
                              }}
                              onKeyDown={(e) => {
                                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                                  e.preventDefault();
                                  e.currentTarget.form?.requestSubmit();
                                  return;
                                }
                                if (e.key === 'Enter' && !e.shiftKey && !e.altKey) {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  // ลูปอัตโนมัติ: SO > เมตร > NG > สร้าง SO ใหม่ > เมตร > NG
                                  const nextOrder = orders[index + 1];
                                  if (nextOrder) {
                                    const target = nextOrder.cutType === 'so'
                                      ? soInputRefs.current[nextOrder.id]
                                      : usedMetersInputRefs.current[nextOrder.id];
                                    if (target) {
                                      focusAndSelect(target);
                                    }
                                  } else {
                                    handleAddOrder();
                                  }
                                }
                              }}
                              placeholder="0.00"
                              className={`w-full px-3 py-2 text-base font-bold font-mono text-rose-600 bg-white border rounded-lg focus:border-rose-400 focus:ring-2 focus:ring-rose-300/50 placeholder:text-slate-400 placeholder:font-normal transition-all ${
                                showTabletNumpad && activeNumpadTargetId === `ng-${order.id}`
                                  ? 'border-rose-500 ring-2 ring-rose-400/80 bg-rose-50/20'
                                  : 'border-slate-300'
                              }`}
                            />
                            <span className="absolute right-3 top-2.5 text-xs text-slate-400 font-mono">ม.</span>
                          </div>
                        </div>
                      </div>

                      {/* ตัวเลือกเสริม (รอบผลิต / หมายเหตุ): พับเก็บได้ ไม่บังทางลูปตัดเร็ว */}
                      <details 
                        className="pt-2 border-t border-slate-100 text-xs group"
                        open={Boolean(order.productionRound || order.notes)}
                      >
                        <summary className="cursor-pointer list-none flex items-center justify-between py-1 px-2 rounded-lg bg-slate-50 hover:bg-slate-100 text-slate-600 transition-colors select-none">
                          <span className="flex items-center gap-1.5 font-medium">
                            <SlidersHorizontal className="w-3.5 h-3.5 text-slate-400" />
                            <span>ตัวเลือกเสริม (รอบผลิต / หมายเหตุ)</span>
                          </span>
                          <div className="flex items-center gap-1.5">
                            {order.productionRound && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 font-bold text-[10px]">
                                {order.productionRound}
                              </span>
                            )}
                            {order.notes && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 font-medium text-[10px]">
                                มีหมายเหตุ
                              </span>
                            )}
                            <ChevronDown className="w-3.5 h-3.5 text-slate-400 transition-transform group-open:rotate-180" />
                          </div>
                        </summary>

                        <div className="pt-2.5 space-y-2.5 pl-1 pr-1">
                          {/* รอบผลิต */}
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[10px] font-semibold text-slate-500 mr-0.5">รอบผลิต:</span>
                            {['รอบ 1', 'รอบ 2', 'รอบ 3', 'รอบ 4'].map((r) => (
                              <button
                                key={r}
                                type="button"
                                onClick={() =>
                                  handleUpdateOrder(order.id, {
                                    productionRound: order.productionRound === r ? '' : r,
                                  })
                                }
                                className={`px-2 py-0.5 rounded-md text-[10px] font-bold border transition-colors cursor-pointer ${
                                  order.productionRound === r
                                    ? 'bg-amber-500 text-slate-950 border-amber-600'
                                    : 'bg-white text-slate-600 border-slate-200 hover:border-amber-300'
                                }`}
                              >
                                {r}
                              </button>
                            ))}
                            <input
                              type="text"
                              value={
                                ['รอบ 1', 'รอบ 2', 'รอบ 3', 'รอบ 4'].includes(order.productionRound || '')
                                  ? ''
                                  : order.productionRound || ''
                              }
                              onChange={(e) =>
                                handleUpdateOrder(order.id, { productionRound: e.target.value })
                              }
                              placeholder="อื่นๆ"
                              className="w-16 px-1.5 py-0.5 text-[10px] border border-slate-200 rounded-md font-mono"
                            />
                          </div>

                          {/* หมายเหตุเพิ่มเติม */}
                          <div>
                            <input
                              type="text"
                              value={order.notes}
                              onChange={(e) => handleUpdateOrder(order.id, { notes: e.target.value })}
                              placeholder="หมายเหตุเพิ่มเติม (ถ้ามี)"
                              className="w-full px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:border-amber-500"
                            />
                          </div>
                        </div>
                      </details>
                    </div>
                  ) : (
                    /* Non-SO Reason selector */
                    <div className="space-y-3">
                      <div className="p-2.5 bg-purple-50/60 border border-purple-200 rounded-lg space-y-2">
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                          {['สาขายืม', 'ซ่อมฟอยล์พ่นกาว', 'ทดสอบไลน์ผลิต / ตัวอย่าง', 'อื่นๆ'].map((type) => (
                            <button
                              key={type}
                              type="button"
                              onClick={() => handleUpdateOrder(order.id, { nonSoReasonType: type })}
                              className={`px-2 py-1 rounded-md border text-xs font-medium text-center transition-all cursor-pointer ${
                                order.nonSoReasonType === type
                                  ? 'bg-purple-700 text-white border-purple-800 font-semibold shadow-2xs'
                                  : 'bg-white text-slate-700 border-slate-200 hover:bg-purple-50'
                              }`}
                            >
                              {type}
                            </button>
                          ))}
                        </div>

                        {order.nonSoReasonType === 'สาขายืม' && (
                          <div className="flex items-center gap-2">
                            <Building2 className="w-4 h-4 text-purple-600 shrink-0" />
                            <input
                              type="text"
                              value={order.branchName}
                              onChange={(e) => handleUpdateOrder(order.id, { branchName: e.target.value })}
                              placeholder="ระบุชื่อสาขาที่ยืม เช่น สาขาพัทยา, สาขานิคมฯ"
                              className="flex-1 px-3 py-1.5 text-xs bg-white border border-purple-300 rounded-lg focus:border-purple-600"
                            />
                          </div>
                        )}

                        {order.nonSoReasonType === 'อื่นๆ' && (
                          <div className="flex items-center gap-2">
                            <Wrench className="w-4 h-4 text-purple-600 shrink-0" />
                            <input
                              type="text"
                              value={order.customNonSoReason}
                              onChange={(e) => handleUpdateOrder(order.id, { customNonSoReason: e.target.value })}
                              placeholder="ระบุเหตุผลการตัด เช่น เคลมเปลี่ยนม้วน, ตัวอย่าง"
                              className="flex-1 px-3 py-1.5 text-xs bg-white border border-purple-300 rounded-lg focus:border-purple-600"
                            />
                          </div>
                        )}
                      </div>

                      {/* จำนวนเมตร & NG สำหรับ Non-SO */}
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label 
                            htmlFor={`input-used-${order.id}`}
                            className="block text-xs font-semibold text-slate-700 mb-1"
                          >
                            จำนวนเมตรที่ใช้ (ม.) <span className="text-rose-500">*</span>
                          </label>
                          <div className="relative">
                            <input
                              id={`input-used-${order.id}`}
                              ref={(el) => { usedMetersInputRefs.current[order.id] = el; }}
                              type="number"
                              step="0.01"
                              min="0"
                              value={order.usedMeters}
                              onChange={(e) => handleUpdateOrder(order.id, { usedMeters: e.target.value })}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && !e.shiftKey && !e.altKey) {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  const target = ngMetersInputRefs.current[order.id];
                                  if (target) focusAndSelect(target);
                                }
                              }}
                              placeholder="เช่น 150.00"
                              required
                              className="w-full px-3 py-2 text-base font-bold font-mono text-slate-900 bg-white border border-slate-300 rounded-lg focus:border-amber-500"
                            />
                            <span className="absolute right-3 top-2.5 text-xs text-slate-400">ม.</span>
                          </div>
                        </div>

                        <div>
                          <label 
                            htmlFor={`input-ng-${order.id}`}
                            className="block text-xs font-semibold text-slate-700 mb-1"
                          >
                            NG หัวท้าย (ยอดรวม) (ม.)
                          </label>
                          <div className="relative">
                            <input
                              id={`input-ng-${order.id}`}
                              ref={(el) => { ngMetersInputRefs.current[order.id] = el; }}
                              type="number"
                              step="0.01"
                              min="0"
                              value={order.ngMeters}
                              onChange={(e) => handleUpdateOrder(order.id, { ngMeters: e.target.value })}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && !e.shiftKey && !e.altKey) {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  const nextOrder = orders[index + 1];
                                  if (nextOrder) {
                                    const target = nextOrder.cutType === 'so'
                                      ? soInputRefs.current[nextOrder.id]
                                      : usedMetersInputRefs.current[nextOrder.id];
                                    if (target) focusAndSelect(target);
                                  } else {
                                    handleAddOrder();
                                  }
                                }
                              }}
                              placeholder="0.00"
                              className="w-full px-3 py-2 text-base font-bold font-mono text-rose-600 bg-white border border-slate-300 rounded-lg focus:border-rose-400"
                            />
                            <span className="absolute right-3 top-2.5 text-xs text-slate-400">ม.</span>
                          </div>
                        </div>
                      </div>

                      {/* หมายเหตุ */}
                      <input
                        type="text"
                        value={order.notes}
                        onChange={(e) => handleUpdateOrder(order.id, { notes: e.target.value })}
                        placeholder="หมายเหตุเพิ่มเติม (ถ้ามี)"
                        className="w-full px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:border-amber-500"
                      />
                    </div>
                  )}

                  {/* Duplicate Alert */}
                  {(() => {
                    const dupAlert = exactDuplicates.find((d) => d.orderIndex === index);
                    if (!dupAlert) return null;
                    return (
                      <div className="p-3 bg-amber-50/95 border border-amber-300 rounded-xl flex items-start gap-2.5 text-amber-950 text-xs animate-in fade-in">
                        <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                        <div className="space-y-1 flex-1">
                          <div className="flex items-center justify-between flex-wrap gap-1 font-bold text-amber-900">
                            <span>⚠️ แจ้งเตือน: พบการตัด SO นี้ยอดเมตรเท่ากันในม้วนนี้แล้ว!</span>
                            <span className="px-1.5 py-0.5 bg-amber-200 text-amber-900 rounded font-mono text-[10px]">
                              เคยตัด {dupAlert.usedMeters} ม. ({dupAlert.existingDate || 'เร็วๆ นี้'})
                            </span>
                          </div>
                          <p className="text-[11px] text-amber-800 leading-relaxed">
                            <strong>หากคุณเพิ่งกดยืนยันแล้วประวัติไม่ขึ้น จึงมากรอกซ้ำ:</strong> กรุณาอย่ากดบันทึกซ้ำซ้อน เพราะจะทำให้ระบบตัดสต๊อกเบิ้ล 2 รอบ
                            <br />
                            <span className="text-slate-600">
                              (หมายเหตุ: ใบงานบางครั้งมีการแบ่งรอบการผลิต หากเป็นการแบ่งรอบผลิตจริงที่ใช้เมตรเท่ากัน สามารถบันทึกต่อได้)
                            </span>
                          </p>
                        </div>
                      </div>
                    );
                  })()}

                  {/* Single Item Total */}
                  <div className="text-right text-xs font-mono pt-1 text-slate-500">
                    ตัดใบนี้: <strong className="text-slate-900">{formatMeters(orderCalc.total)}</strong> ม.
                  </div>
                </div>
              );
            })}

            {/* Add Next Order Button */}
            <button
              type="button"
              onClick={handleAddOrder}
              className="w-full py-2.5 px-3 border border-dashed border-slate-300 hover:border-amber-500 bg-slate-50 hover:bg-amber-50/50 text-slate-700 hover:text-amber-900 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer shadow-2xs"
            >
              <PlusCircle className="w-4 h-4 text-amber-600" />
              <span>+ เพิ่มใบสั่งซื้อ / SO ถัดไป</span>
            </button>
          </div>

          {/* 3. กล่องสรุปยอดคงเหลือสุทธิ + ปุ่มบันทึกด้านล่าง */}
          <div className="p-4 bg-slate-900 text-white rounded-xl space-y-3">
            <div className="grid grid-cols-3 gap-2 text-center text-xs">
              <div className="p-2 bg-slate-800 rounded-lg">
                <span className="text-slate-400 block text-[11px]">
                  {productionMode === 'reservation' && existingReservedMeters > 0
                    ? 'คงเหลือว่าง (หลังหักจอง)'
                    : 'ยอดคงเหลือเดิม'}
                </span>
                <span className="font-mono font-bold text-white text-sm">
                  {formatMeters(remainingBefore)} <span className="text-[10px] font-normal text-slate-400">ม.</span>
                </span>
                {productionMode === 'reservation' && existingReservedMeters > 0 && (
                  <span className="block text-[10px] text-amber-300 font-mono mt-0.5">
                    จริง {formatMeters(physicalRemaining)} - จอง {formatMeters(existingReservedMeters)} ({existingReservedCount} คิว)
                  </span>
                )}
              </div>

              <div className="p-2 bg-slate-800 rounded-lg">
                <span className="text-slate-400 block text-[11px]">
                  {productionMode === 'reservation' ? 'รวมจองเพิ่ม (ใช้+NG)' : 'รวมตัดออก (ใช้+NG)'}
                </span>
                <span className="font-mono font-bold text-amber-400 text-sm">
                  -{formatMeters(totalDeductedAll)} <span className="text-[10px] font-normal text-slate-400">ม.</span>
                </span>
              </div>

              <div className={`p-2 rounded-lg ${isOverCut ? 'bg-rose-950 border border-rose-600' : 'bg-slate-800'}`}>
                <span className="text-slate-400 block text-[11px]">
                  {productionMode === 'reservation' ? 'ว่างหลังจองชุดนี้' : 'คงเหลือสุทธิ'}
                </span>
                <span className={`font-mono font-bold text-sm ${isOverCut ? 'text-rose-400' : 'text-emerald-400'}`}>
                  {formatMeters(remainingAfter)} <span className="text-[10px] font-normal text-slate-400">ม.</span>
                </span>
              </div>
            </div>

            {/* Over-cut Alert Message */}
            {isOverCut && (
              <div className="p-2.5 bg-rose-900/80 border border-rose-500 text-rose-200 rounded-lg text-xs flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 text-rose-300" />
                <span className="font-semibold">
                  {productionMode === 'reservation' && existingReservedMeters > 0
                    ? `ไม่สามารถจองเกินยอดว่างหลังหักคิวเดิมได้ (เหลือจริง ${formatMeters(physicalRemaining)} ม. · จองค้างไว้ ${formatMeters(existingReservedMeters)} ม. · ว่าง ${formatMeters(remainingBefore)} ม. แต่ระบุ ${formatMeters(totalDeductedAll)} ม.)`
                    : `ไม่สามารถตัดเกินจำนวนคงเหลือในม้วนได้ (ม้วนนี้เหลือ ${formatMeters(remainingBefore)} ม. แต่ระบุตัดรวม ${formatMeters(totalDeductedAll)} ม.)`}
                </span>
              </div>
            )}
          </div>

          {/* Touch Numpad for Tablet */}
          {showTabletNumpad && numpadTargets.length > 0 && (
            <div className="pt-1">
              <TouchNumpad
                targets={numpadTargets}
                activeTargetId={activeNumpadTargetId || numpadTargets[0]?.id || ''}
                onSelectTarget={(id) => setActiveNumpadTargetId(id)}
                onValueChange={handleNumpadValueChange}
                onClose={() => setShowTabletNumpad(false)}
                onNextTarget={handleNextNumpadTarget}
                soToolbar={soToolbarConfig}
              />
            </div>
          )}

          {/* Footer Action Buttons */}
          <div className="pt-2 flex items-center justify-between gap-3">
            <div>
              {onOpenOfflineQueue && (pendingEntries.length > 0 || (typeof navigator !== 'undefined' && !navigator.onLine)) && (
                <button
                  type="button"
                  onClick={onOpenOfflineQueue}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-300 transition-colors cursor-pointer"
                  title="เปิดดูรายการตัดสต๊อกค้างส่งในเครื่อง"
                >
                  <Database className="w-3.5 h-3.5 text-amber-700" />
                  <span>คิวค้างส่ง ({pendingEntries.length})</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={onClose}
                disabled={isSubmitting}
                aria-label="ปิดหน้าต่าง"
                className="px-4 py-2 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 text-xs sm:text-sm font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                ยกเลิก
              </button>

              <div className="relative flex items-center gap-2">
                {showSoWarningMarks && hasIncompleteSoOrder && (
                  <>
                    <button
                      type="button"
                      onClick={() => setOpenSoWarningTipId((prev) => (prev === 'footer' ? null : 'footer'))}
                      aria-label="ดูคำอธิบายรหัสใบงานไม่ครบ"
                      className="w-8 h-8 rounded-full bg-rose-600 hover:bg-rose-500 text-white font-black text-sm flex items-center justify-center shadow-sm ring-2 ring-rose-200 cursor-pointer shrink-0 transition-transform active:scale-95"
                    >
                      !
                    </button>
                    {openSoWarningTipId === 'footer' && (
                      <div className="absolute bottom-full right-0 mb-2 w-72 sm:w-80 p-3 rounded-xl bg-white border border-rose-300 text-rose-900 text-[11px] leading-relaxed shadow-xl z-20 animate-in fade-in duration-150">
                        <div className="flex items-start justify-between gap-2">
                          <div className="space-y-1">
                            <p className="font-bold text-rose-950">ยังตัดสต๊อกไม่ได้: กรอกรหัสใบงานไม่ครบ</p>
                            {effectiveOrdersForSubmit.map((ord, idx) => {
                              if (ord.cutType !== 'so') return null;
                              const check = validateStrictSONumber(ord.soNumber);
                              if (check.isValid) return null;
                              return (
                                <p key={ord.id} className="text-rose-800">
                                  • ใบที่ {idx + 1} (<span className="font-mono font-bold">{ord.soNumber.trim() || '-'}</span>): {check.error}
                                </p>
                              );
                            })}
                            <p className="text-slate-600 pt-1 border-t border-rose-100">
                              ต้องเป็นอักษรอังกฤษ 2 ตัว (เช่น <span className="font-mono font-bold">so</span> หรือ <span className="font-mono font-bold">ed</span> ใบงานซ่อมสินค้า) + เลข 7 ตัว
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setOpenSoWarningTipId(null)}
                            className="text-rose-500 hover:text-rose-800 p-0.5 cursor-pointer shrink-0"
                            aria-label="ปิดคำอธิบาย"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                )}

                <button
                  type="submit"
                  disabled={isSubmitting || isRefreshingStock || isOverCut || totalDeductedAll <= 0 || !isStaff}
                  className={`px-5 py-2.5 rounded-lg font-bold text-xs sm:text-sm flex items-center gap-2 transition-all shadow-xs active:scale-[0.98] ${
                    isSubmitting || isRefreshingStock || isOverCut || totalDeductedAll <= 0 || !isStaff
                      ? 'bg-slate-200 text-slate-500 cursor-not-allowed border border-slate-300'
                      : 'bg-amber-500 hover:bg-amber-400 text-slate-950 cursor-pointer'
                  }`}
                >
                  {!isStaff ? (
                    <>
                      <Lock className="w-4 h-4 stroke-[2.5]" />
                      <span>ไม่มีสิทธิ์ตัดใบงาน (เฉพาะเจ้าหน้าที่)</span>
                    </>
                  ) : isSubmitting || isRefreshingStock ? (
                    <>
                      <div className="w-4 h-4 border-2 border-slate-900/30 border-t-slate-900 rounded-full animate-spin" />
                      <span>
                        {isRefreshingStock ? 'กำลังดึงยอดล่าสุดจากเซิร์ฟเวอร์...' : 'กำลังบันทึกลง Firebase...'}
                      </span>
                    </>
                  ) : (
                    <>
                      {productionMode === 'reservation' ? (
                        <Clock className="w-4 h-4 stroke-[2.5]" />
                      ) : (
                        <Scissors className="w-4 h-4 stroke-[2.5]" />
                      )}
                      <span>
                        {productionMode === 'reservation'
                          ? `บันทึกคิวจองรอตัด (${formatMeters(totalDeductedAll)} ม.)`
                          : `ตรวจสอบก่อนตัดสต๊อก (${formatMeters(totalDeductedAll)} ม.)`}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </form>
      </div>

      {/* ========== ยืนยันก่อนตัด (สรุป) ========== */}
      {showConfirmSummary && currentRoll && !cutResult && (
        <div className="fixed inset-0 z-[85] flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 shadow-2xl border border-amber-200 space-y-4 animate-in zoom-in-95 duration-150 max-h-[90dvh] overflow-y-auto">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-100 border border-amber-300 flex items-center justify-center shrink-0">
                <Scissors className="w-5 h-5 text-amber-800" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900 leading-tight">ยืนยันก่อนตัดสต๊อก</h3>
                <p className="text-xs text-slate-500 mt-0.5">ตรวจสอบสรุปด้านล่างก่อนบันทึกลงคลาวด์กลาง</p>
              </div>
            </div>

            {/* แจ้งเตือนเมื่ออยู่ในโหมดออฟไลน์ */}
            {typeof navigator !== 'undefined' && !navigator.onLine && (
              <div className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl bg-slate-900 text-white text-xs border border-slate-700 shadow-xs">
                <WifiOff className="w-4 h-4 text-rose-400 shrink-0" />
                <div className="flex-1">
                  <div className="font-bold text-rose-300">โหมดออฟไลน์ (ไม่มีเน็ต)</div>
                  <div className="text-[11px] text-slate-300">ระบบจะตัดสต๊อกในเครื่องทันที และเข้าคิวส่งขึ้น Cloud อัตโนมัติเมื่อมีสัญญาณ</div>
                </div>
              </div>
            )}

            {/* ตรวจสอบรายการค้างส่งของม้วนนี้ก่อนกดยืนยันตัด */}
            {pendingForCurrentRoll.length > 0 && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-bold text-amber-900">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>ม้วนนี้มีรายการค้างส่งในเครื่อง ({pendingForCurrentRoll.length} รายการ)</span>
                  </div>
                  <span className="font-mono font-bold text-amber-900 bg-amber-200/80 px-2 py-0.5 rounded-md text-[11px]">
                    รอส่ง {formatMeters(totalPendingDeductedCurrentRoll)} ม.
                  </span>
                </div>
                <div className="text-[11px] text-amber-800 leading-snug">
                  มีรายการตัดที่บันทึกไว้ตอนออฟไลน์กำลังรอส่งขึ้น Cloud ตรวจสอบเพื่อป้องกันตัดซ้ำ:
                </div>
                <div className="max-h-24 overflow-y-auto space-y-1 rounded-lg border border-amber-200 bg-white/90 p-2">
                  {pendingForCurrentRoll.map((p, idx) => (
                    <div
                      key={`${p.queueId}-${idx}`}
                      className="flex items-center justify-between text-[11px] text-slate-700 font-mono py-0.5 border-b border-slate-100 last:border-0"
                    >
                      <span className="font-semibold text-slate-900 truncate mr-2">
                        {p.soNumber || p.nonSoReason || 'ไม่ระบุ SO'}
                      </span>
                      <span className="text-slate-600 shrink-0">
                        ตัด {formatMeters(p.totalDeducted)} ม.{' '}
                        <span className="text-slate-400 font-sans">({p.recordedBy || 'ช่าง'})</span>
                      </span>
                    </div>
                  ))}
                </div>
                {onOpenOfflineQueue && (
                  <button
                    type="button"
                    onClick={onOpenOfflineQueue}
                    className="w-full text-center py-1 text-[11px] font-bold text-amber-900 hover:text-amber-950 underline cursor-pointer"
                  >
                    คลิกเพื่อตรวจสอบหรือจัดการคิวค้างส่งทั้งหมด
                  </button>
                )}
              </div>
            )}

            {pendingEntries.length > 0 && pendingForCurrentRoll.length === 0 && (
              <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-100 border border-slate-200 text-xs text-slate-700">
                <span className="text-[11px] text-slate-600">
                  มีคิวตัดค้างส่งม้วนอื่น {pendingEntries.length} รายการในเครื่อง
                </span>
                {onOpenOfflineQueue && (
                  <button
                    type="button"
                    onClick={onOpenOfflineQueue}
                    className="font-bold text-amber-800 hover:underline text-[11px] cursor-pointer"
                  >
                    ตรวจดูคิว
                  </button>
                )}
              </div>
            )}

            {stockSyncNote && (
              <div className="flex items-start gap-2 px-3 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950">
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 mt-0.5" />
                <span className="leading-relaxed font-medium">{stockSyncNote}</span>
              </div>
            )}

            <div className="bg-slate-50 rounded-xl border border-slate-200 p-3.5 space-y-2.5 text-sm">
              <div className="flex justify-between items-center gap-2">
                <span className="text-slate-500 text-xs shrink-0">ล็อต / เบอร์ม้วน</span>
                <div className="flex flex-wrap items-center justify-end gap-1.5">
                  <span className="inline-flex items-center gap-1 bg-slate-900 text-amber-300 px-2 py-1 rounded-md">
                    <span className="text-[11px] font-bold uppercase text-amber-200/90">ล็อต</span>
                    <span className="lot-number-display text-sm font-bold text-white">{currentRoll.lotNumber}</span>
                  </span>
                  <span className="inline-flex items-center gap-1 bg-white border-2 border-amber-400 text-slate-900 px-2 py-1 rounded-md">
                    <span className="text-[11px] font-bold uppercase text-amber-700">เบอร์</span>
                    <span className="lot-number-display text-sm font-bold">#{currentRoll.rollNumber}</span>
                  </span>
                </div>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500 text-xs">ลาย / กว้าง</span>
                <span className="font-semibold text-slate-800 text-xs text-right">
                  {currentRoll.pattern} · {currentRoll.width} มม.
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200">
                <div className="text-center flex-1">
                  <div className="text-[10px] text-slate-400 uppercase">ก่อนตัด</div>
                  <div className="font-mono font-bold text-slate-800">{formatMeters(remainingBefore)} ม.</div>
                </div>
                <ArrowRight className="w-4 h-4 text-amber-500 shrink-0" />
                <div className="text-center flex-1">
                  <div className="text-[10px] text-rose-500 uppercase">ตัดออก</div>
                  <div className="font-mono font-bold text-rose-600">-{formatMeters(totalDeductedAll)} ม.</div>
                </div>
                <ArrowRight className="w-4 h-4 text-emerald-500 shrink-0" />
                <div className="text-center flex-1">
                  <div className="text-[10px] text-emerald-600 uppercase">หลังตัด</div>
                  <div className="font-mono font-bold text-emerald-700">{formatMeters(remainingAfter)} ม.</div>
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">
                รายการใบงาน ({orders.length})
              </div>
              {orders.map((ord, i) => {
                const calc = orderCalculations[i];
                return (
                  <div
                    key={ord.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-white border border-slate-200 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 font-mono truncate">
                        {calc.identifier || `รายการ ${i + 1}`}
                      </div>
                      {ord.cutType === 'non_so' && (
                        <div className="text-[10px] text-slate-400">ไม่ใช้ SO</div>
                      )}
                    </div>
                    <div className="text-right shrink-0 font-mono">
                      <span className="text-slate-800 font-semibold">ใช้ {formatMeters(calc.numUsed)}</span>
                      {calc.numNg > 0 && (
                        <span className="text-rose-600 ml-1">+NG {formatMeters(calc.numNg)}</span>
                      )}
                      <span className="text-slate-400"> ม.</span>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => setShowConfirmSummary(false)}
                className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl transition-colors cursor-pointer disabled:opacity-50"
              >
                กลับไปแก้
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => executeCutSubmission()}
                className="px-4 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs rounded-xl shadow-xs transition-colors cursor-pointer flex items-center gap-2 disabled:opacity-60"
              >
                {isSubmitting ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-slate-900/30 border-t-slate-900 rounded-full animate-spin" />
                    กำลังบันทึก...
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    ยืนยันตัด
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========== ผลลัพธ์สำเร็จ / ผิดพลาด (ต้องกดปิดเอง) ========== */}
      {cutResult && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-sm animate-in fade-in">
          <div
            className={`bg-white rounded-2xl max-w-sm w-full p-6 shadow-2xl border space-y-4 animate-in zoom-in-95 duration-150 ${
              cutResult.ok ? 'border-emerald-300' : 'border-rose-300'
            }`}
          >
            <div className="flex flex-col items-center text-center gap-3">
              <div
                className={`w-14 h-14 rounded-full flex items-center justify-center ${
                  cutResult.ok
                    ? 'bg-emerald-100 border-2 border-emerald-400'
                    : 'bg-rose-100 border-2 border-rose-400'
                }`}
              >
                {cutResult.ok ? (
                  <CheckCircle2 className="w-8 h-8 text-emerald-600" />
                ) : (
                  <AlertTriangle className="w-8 h-8 text-rose-600" />
                )}
              </div>
              <div>
                <h3
                  className={`text-lg font-bold leading-tight ${
                    cutResult.ok ? 'text-emerald-800' : 'text-rose-800'
                  }`}
                >
                  {cutResult.title}
                </h3>
                <p className="text-sm text-slate-600 mt-2 leading-relaxed">{cutResult.message}</p>
              </div>
              {cutResult.ok && cutResult.remainingAfter !== undefined && (
                <div className="w-full bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-sm space-y-1">
                  {cutResult.totalDeducted !== undefined && (
                    <div className="flex justify-between">
                      <span className="text-slate-500">ยอดตัดรวม</span>
                      <span className="font-mono font-bold text-rose-600">
                        -{formatMeters(cutResult.totalDeducted)} ม.
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span className="text-slate-500">คงเหลือม้วน</span>
                    <span className="font-mono font-bold text-emerald-700">
                      {formatMeters(cutResult.remainingAfter)} ม.
                    </span>
                  </div>
                </div>
              )}
            </div>

            <div className="flex flex-col gap-2 pt-1">
              {cutResult.ok ? (
                <button
                  type="button"
                  onClick={() => {
                    setCutResult(null);
                    onClose();
                  }}
                  className="w-full px-4 py-3 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm rounded-xl transition-colors cursor-pointer"
                >
                  ปิดหน้าต่าง
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setCutResult(null);
                      setShowConfirmSummary(true);
                    }}
                    className="w-full px-4 py-3 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-sm rounded-xl transition-colors cursor-pointer"
                  >
                    ลองใหม่
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCutResult(null);
                      setShowConfirmSummary(false);
                    }}
                    className="w-full px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs rounded-xl transition-colors cursor-pointer"
                  >
                    กลับไปแก้ข้อมูล
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Warning Modal when Duplicate SO with same meters is detected */}
      {duplicatePromptModal && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 shadow-2xl border border-amber-300 space-y-4 animate-in zoom-in-95 duration-150">
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-6 h-6 stroke-[2.5]" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900 leading-tight">
                  แจ้งเตือน: พบการตัด SO เดียวกัน ยอดเมตรเท่ากัน!
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  กรุณาตรวจสอบว่าเกิดจากการกดบันทึกซ้ำหรือไม่
                </p>
              </div>
            </div>

            <div className="bg-amber-50/90 p-3.5 rounded-xl border border-amber-200 text-xs text-amber-950 space-y-2">
              <p className="font-semibold leading-relaxed">
                ในบางกรณีที่กดบันทึกแล้วประวัติไม่ขึ้นทันที ผู้ใช้อาจเผลอกรอกซ้ำ ซึ่งจะทำให้ระบบตัดยอดสต๊อกเบิ้ล 2 รอบ
              </p>
              <div className="bg-white p-2.5 rounded-lg border border-amber-200 space-y-1.5 font-mono text-[11px]">
                {duplicatePromptModal.map((d, i) => (
                  <div key={i} className="flex justify-between items-center text-slate-800">
                    <span className="font-bold text-slate-900">SO {d.soNumber}</span>
                    <span className="text-rose-600 font-bold">
                      ใช้ {formatMeters(d.usedMeters)} ม. (เคยบันทึกเมื่อ {d.existingDate || 'เร็วๆ นี้'})
                    </span>
                  </div>
                ))}
              </div>
              <p className="text-[11px] text-slate-600 leading-relaxed">
                <strong>ใบงานบางครั้งการทำงานมีการแบ่งรอบการผลิต:</strong> หากใบงานนี้เป็นการตัดแบ่งรอบผลิตใหม่จริง ให้กดยืนยันเพื่อบันทึกต่อได้
              </p>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setDuplicatePromptModal(null)}
                className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl transition-colors cursor-pointer"
              >
                ยกเลิก (ไม่บันทึกซ้ำ)
              </button>
              <button
                type="button"
                onClick={() => {
                  setDuplicatePromptModal(null);
                  setShowConfirmSummary(true);
                }}
                className="px-4 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs rounded-xl shadow-xs transition-colors cursor-pointer"
              >
                ✓ ยืนยันว่าเป็นการแบ่งรอบผลิตจริง (บันทึก)
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
