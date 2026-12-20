import React, { useState, useEffect, useRef } from 'react';
import {
  ChangeLogAction,
  ChangeLogEntry,
  ChangeLogFieldDiff,
  ChangeLogModule,
  CycleCountSession,
  FoilRoll,
  PuSandwichCutRecord,
  SOAuditLogItem,
  StaffRole,
  StaffRoleProfile,
  StockCutRecord,
  isRollUnused,
} from './types';
import { 
  getStoredRolls, 
  saveStoredRolls, 
  getStoredCutRecords, 
  saveStoredCutRecords, 
  getStoredPuSandwichRecords,
  saveStoredPuSandwichRecords,
  resetAllDataToDefault,
  exportRollsToCSV,
  exportCutRecordsToCSV,
  exportPuSandwichRecordsToCSV
} from './utils/storage';
import { 
  loadStoredSOAuditLogs, 
  saveStoredSOAuditLogs, 
  computeCutRecordDiff, 
  computeSandwichCutDiff, 
  buildSOAuditLogItem,
  buildSOVerificationLogItem
} from './utils/auditLogger';
import {
  buildChangeLogEntry,
  buildCompletedCutReallocateChanges,
  buildCutRecordCancelChanges,
  buildCutRecordConfirmChanges,
  buildCutRecordCreateChanges,
  buildCutRecordDeleteChanges,
  buildCutRecordReallocateChanges,
  buildCutRecordUpdateChanges,
  buildCycleCountChanges,
  buildDeleteDiffs,
  buildFoilRollCreateChanges,
  buildFoilRollDeleteChanges,
  buildFoilRollUpdateChanges,
  buildRoleChangeChanges,
  buildSandwichCreateChanges,
  buildSandwichDeleteChanges,
  buildSandwichUpdateChanges,
  buildZeroOutChanges,
  filterChangeLogsByRole,
  formatFoilRollTargetLabel,
  loadPendingChangeLogs,
  loadStoredChangeLogs,
  sanitizeFieldDiff,
  saveStoredChangeLogs,
} from './utils/changeLogger';
import { 
  subscribeToFoilRolls, 
  subscribeToStockCutRecords, 
  subscribeToPuSandwichCuts,
  subscribeSOAuditLogs,
  saveSOAuditLogInFirestore,
  subscribeChangeLogs,
  saveChangeLogInFirestore,
  flushChangeLogQueue,
  subscribeStaffRoles,
  saveStaffRoleInFirestore,
  deleteStaffRoleInFirestore,
  isRecentLocalWrite,
  savePuSandwichCutToFirestore,
  savePuSandwichCutsToFirestore,
  deletePuSandwichCutFromFirestore,
  saveFoilRollToFirestore, 
  deleteFoilRollFromFirestore, 
  executeCutBatchInFirestore, 
  executeMultiRollCutBatchInFirestore,
  revertCutRecordInFirestore,
  updateStockCutRecordInFirestore,
  reconcileRollsInFirestore,
  realignRollCutChainInFirestore,
  recomputeAdjustmentsFromServer,
  separateCrossSpecRecordsInFirestore,
  uploadAllToFirestore,
  testFirestoreConnection,
  fetchAllCutRecordsFromFirestore,
  fetchCutRecordsForRollFromServer,
  fetchArchivedFoilRolls,
  saveCycleCountSession,
  applyCycleCountAdjustments,
  deleteCycleCountSession,
  saveReservationRecordInFirestore,
  confirmProductionInFirestore,
  reallocateReservationRollInFirestore,
  relocateCompletedCutRollInFirestore,
  cancelProductionInFirestore,
  fetchFoilRollFromServer,
  firebaseConfig,
  activeTarget,
  setActiveTarget,
  auth,
  signOutUser,
  subscribeToAuthState,
} from './lib/firebase';
import { Navbar } from './components/Navbar';
import { SandboxBanner } from './components/SandboxBanner';
import { FirebaseSyncBar } from './components/FirebaseSyncBar';
import { FirebaseRulesModal } from './components/FirebaseRulesModal';
import { DashboardOverview } from './components/DashboardOverview';
import { FoilRollTable } from './components/FoilRollTable';
import { CuttingHistoryTable } from './components/CuttingHistoryTable';
import { DailyProductionFlow } from './components/DailyProductionFlow';
import { AddFoilModal } from './components/AddFoilModal';
import { EditFoilModal } from './components/EditFoilModal';
import { CutStockModal } from './components/CutStockModal';
import { OfflineQueueModal } from './components/OfflineQueueModal';
import { EditSOCutModal } from './components/EditSOCutModal';
import { SODetailModal } from './components/SODetailModal';
import { RollUsageHistoryModal } from './components/RollUsageHistoryModal';
import { MonthlySummaryModal } from './components/MonthlySummaryModal';
import { ExcelExportModal } from './components/ExcelExportModal';
import { ChemicalStockCSVModal } from './components/ChemicalStockCSVModal';
import { FullstackDataHubModal } from './components/FullstackDataHubModal';
import { SOBatchImportModal } from './components/SOBatchImportModal';
import { SettingsBackupView } from './components/SettingsBackupView';
import { PuSandwichModal } from './components/PuSandwichModal';
import { PuSandwichView } from './components/PuSandwichView';
import { MobileBottomNav } from './components/MobileBottomNav';
import { PasswordPromptModal } from './components/PasswordPromptModal';
import { IntegrityCheckModal } from './components/IntegrityCheckModal';
import { SOBugInspectorModal } from './components/SOBugInspectorModal';
import { CycleCountModal } from './components/CycleCountModal';
import { CycleCountHistoryModal } from './components/CycleCountHistoryModal';
import { auditAllRollsSOHistory } from './utils/soHistoryAudit';
import {
  getUserMode,
  setUserMode as saveUserMode,
  isStaffEmail,
  hasOperatorPassword,
  resetToVisitorMode,
  resolveAccountRole,
  emailToRoleDocId,
  normalizeEmail,
  UserMode,
} from './utils/auth';
import { confirmAction } from './utils/confirmAction';
import { isSandboxActive } from './lib/sandbox';
import { archivedRollsCacheKey } from './lib/localCache';
import { createBackupSnapshot, getAutoBackupConfig, saveAutoBackupConfig, exportFullBackupJSON, getAllDueD1ScheduleSlots, markD1ScheduleSlotRun, getLastSnapshotFailure } from './utils/autoBackup';
import { getD1BackupConfig, hasD1Credentials, uploadBackupToD1 } from './utils/d1Backup';
import { trackCloudWrite, describeWriteFailure } from './utils/cloudWrite';
import {
  classifyCutFailure,
  enqueuePendingCut,
  getPendingCutRollIds,
  loadPendingCuts,
  notePendingCutAttempt,
  removePendingCut,
} from './utils/pendingCutQueue';
import {
  enqueuePendingRecordEdit,
  getPendingRecordEditIds,
  getPendingRecordEditRollIds,
  loadPendingRecordEdits,
  notePendingRecordEditAttempt,
  removePendingRecordEdit,
} from './utils/pendingRecordEditQueue';
import { summarizeBatch, BatchWriteOutcome } from './utils/batchReconcile';
import { formatMeters, round2 } from './utils/formatters';
import { checkStockIntegrity, shouldRunAutoCheck, markAutoCheckRun, getCheckState, IntegrityMismatch } from './utils/integrityCheck';
import { reservedMetersOfRoll } from './utils/rollAggregates';
import { calculateRollReservationMetrics, getReservationDeductedMeters } from './utils/reservationHelpers';
import { playFeedback } from './utils/feedback';
import { SOAuditHubView } from './components/SOAuditHubView';
import { SOReservationHubView } from './components/SOReservationHubView';
import { ReallocateRollModal, ReallocateSubmitOptions } from './components/ReallocateRollModal';
import { CancelProductionModal } from './components/CancelProductionModal';
import { getRestorableZeroedMeters } from './utils/rollZeroRestore';
import { buildStrictRollKey, hasExplicitSpecConflict } from './utils/rollIdentity';
import { CheckCircle2, AlertCircle, AlertTriangle, Sparkles, X, Workflow, RotateCcw } from 'lucide-react';

type AppTab = 'dashboard' | 'rolls' | 'history' | 'audit' | 'settings';

export default function App() {
  const [rolls, setRolls] = useState<FoilRoll[]>([]);
  const rollsRef = useRef<FoilRoll[]>([]);
  const [archivedRolls, setArchivedRolls] = useState<FoilRoll[]>(() => {
    try {
      const cached = localStorage.getItem(archivedRollsCacheKey());
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {}
    return [];
  });
  const archivedRollsRef = useRef<FoilRoll[]>(archivedRolls);
  useEffect(() => {
    archivedRollsRef.current = archivedRolls;
  }, [archivedRolls]);
  const updateArchivedRollsState = (updater: (prev: FoilRoll[]) => FoilRoll[]) => {
    const next = updater(archivedRollsRef.current);
    archivedRollsRef.current = next;
    setArchivedRolls(next);
    try {
      localStorage.setItem(archivedRollsCacheKey(), JSON.stringify(next));
    } catch {}
  };
  const [archiveLoaded, setArchiveLoaded] = useState<boolean>(() => {
    try {
      const cached = localStorage.getItem(archivedRollsCacheKey());
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) return true;
      }
    } catch {}
    return false;
  });
  const [isLoadingArchive, setIsLoadingArchive] = useState(false);
  const [records, setRecords] = useState<StockCutRecord[]>([]);
  const [puSandwichRecords, setPuSandwichRecords] = useState<PuSandwichCutRecord[]>([]);
  const [isDailyFlowOpen, setIsDailyFlowOpen] = useState(false);
  const [isExcelExportOpen, setIsExcelExportOpen] = useState(false);
  const [isChemicalCSVOpen, setIsChemicalCSVOpen] = useState(false);
  const [isFullstackModalOpen, setIsFullstackModalOpen] = useState(false);
  const [historyInitialCategory, setHistoryInitialCategory] = useState<'all' | 'foil' | 'sandwich'>('all');
  
  // Persistent activeTab so that reloading keeps the user on the exact page being viewed
  const [activeTab, setActiveTabRaw] = useState<AppTab>(() => {
    try {
      const hash = window.location.hash.replace('#', '') as string;
      if (['dashboard', 'rolls', 'history', 'audit', 'settings'].includes(hash)) {
        return hash as AppTab;
      }
      const saved = sessionStorage.getItem('scrfoil_active_tab') as string;
      if (saved && ['dashboard', 'rolls', 'history', 'audit', 'settings'].includes(saved)) {
        return saved as AppTab;
      }
    } catch {}
    return 'dashboard';
  });

  const setActiveTab = (tab: AppTab) => {
    setActiveTabRaw(tab);
    try {
      sessionStorage.setItem('scrfoil_active_tab', tab);
      window.history.replaceState(null, '', `#${tab}`);
    } catch {}
  };

  // Visitor vs Data Entry (Editor) Mode State
  // โหมดทดลอง: ถือว่าผู้ใช้เป็น staff editor ทันที จึงข้ามการถามรหัสผ่านผู้ปฏิบัติการ
  const [userMode, setUserMode] = useState<UserMode>(() => (isSandboxActive() ? 'editor' : getUserMode()));
  const [isPasswordModalOpen, setIsPasswordModalOpen] = useState(false);
  const [pendingGuardedAction, setPendingGuardedAction] = useState<(() => void) | null>(null);

  // Signed-in Google account & 3-tier RBAC directory + Change Log state
  const [currentUserEmail, setCurrentUserEmail] = useState<string | null>(auth.currentUser?.email || null);
  const [staffRoles, setStaffRoles] = useState<StaffRoleProfile[]>([]);
  const staffRolesRef = useRef<StaffRoleProfile[]>([]);
  useEffect(() => {
    staffRolesRef.current = staffRoles;
  }, [staffRoles]);

  const effectiveEmail = currentUserEmail || (isSandboxActive() ? 'ikuyisad@ikwai.com' : null);
  const accountRole: StaffRole = resolveAccountRole(effectiveEmail, staffRoles);
  const accountRoleRef = useRef<StaffRole>(accountRole);
  useEffect(() => {
    accountRoleRef.current = accountRole;
  }, [accountRole]);

  const [changeLogs, setChangeLogs] = useState<ChangeLogEntry[]>(() => loadStoredChangeLogs());
  const [isLoadingChangeLogs, setIsLoadingChangeLogs] = useState<boolean>(false);
  const [pendingChangeLogCount, setPendingChangeLogCount] = useState<number>(
    () => loadPendingChangeLogs().length
  );
  const [rbacRulesNeeded, setRbacRulesNeeded] = useState<boolean>(false);

  useEffect(() => {
    const unsub = subscribeToAuthState((user) => {
      const email = user?.email || null;
      setCurrentUserEmail(email);
      // หากอีเมลไม่ใช่ทีมงานที่ได้รับอนุญาต ให้รีเซ็ตออกจากโหมดคีย์ข้อมูลทันที
      if (email && !isStaffEmail(email, staffRolesRef.current)) {
        resetToVisitorMode();
        setUserMode('visitor');
      }
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (currentUserEmail && !isSandboxActive() && accountRole === 'visitor') {
      resetToVisitorMode();
      setUserMode('visitor');
    }
  }, [currentUserEmail, accountRole]);

  // Subscribe to Staff Roles directory (Admin reads all; non-admin reads own doc only)
  useEffect(() => {
    if (!effectiveEmail) {
      setStaffRoles([]);
      return;
    }
    const isAdminUser = accountRole === 'admin';
    const unsub = subscribeStaffRoles(
      effectiveEmail,
      isAdminUser,
      (rolesList) => {
        staffRolesRef.current = rolesList;
        setStaffRoles(rolesList);
        setRbacRulesNeeded(false);
      },
      (err) => {
        const msg = String(err?.message || '');
        if (err?.code === 'permission-denied' || /permission|insufficient/i.test(msg)) {
          setRbacRulesNeeded(true);
        }
        console.warn('Staff roles sync note:', msg || err);
      }
    );
    return unsub;
  }, [effectiveEmail, accountRole === 'admin']);

  // Subscribe to Change Logs scoped strictly by role (Admin = all, Staff = stock/SO only, Visitor = none)
  useEffect(() => {
    if (accountRole === 'visitor') {
      setIsLoadingChangeLogs(false);
      return;
    }
    setIsLoadingChangeLogs(true);
    const unsub = subscribeChangeLogs(
      accountRole,
      (cloudLogs) => {
        setIsLoadingChangeLogs(false);
        setRbacRulesNeeded(false);
        setChangeLogs((prev) => {
          const map = new Map<string, ChangeLogEntry>();
          cloudLogs.forEach((l) => map.set(l.id, l));
          const pendingIds = new Set(loadPendingChangeLogs().map((p) => p.id));
          prev.forEach((l) => {
            if (pendingIds.has(l.id) && !map.has(l.id)) map.set(l.id, l);
          });
          const merged = Array.from(map.values()).sort(
            (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
          );
          const scoped = filterChangeLogsByRole(merged, accountRole);
          saveStoredChangeLogs(scoped);
          return scoped;
        });
      },
      (err) => {
        setIsLoadingChangeLogs(false);
        const msg = String(err?.message || '');
        if (err?.code === 'permission-denied' || /permission|insufficient/i.test(msg)) {
          setRbacRulesNeeded(true);
        }
        console.warn('Change logs sync note:', msg || err);
      }
    );
    return unsub;
  }, [accountRole]);
  const handleSignOut = async () => {
    // Drop editor mode first. Otherwise signing out on a shared tablet leaves the
    // next person to pick it up still in editor mode, with the cut-stock button
    // live — which is exactly the state the password gate exists to prevent.
    resetToVisitorMode();
    setUserMode('visitor');
    setPendingGuardedAction(null);
    setIsPasswordModalOpen(false);
    try {
      await signOutUser();
    } catch (err) {
      console.warn('Sign-out notice:', err);
    }
  };

  // Firebase Realtime Sync State
  const [syncStatus, setSyncStatus] = useState<'connected' | 'syncing' | 'error' | 'offline' | 'permission-denied'>('syncing');
  const [lastSyncedTime, setLastSyncedTime] = useState<string | null>(null);
  const [isSavingToCloud, setIsSavingToCloud] = useState(false);
  const [isDoubleBackingUp, setIsDoubleBackingUp] = useState(false);
  const [lastDoubleBackupTime, setLastDoubleBackupTime] = useState<string | null>(() => getAutoBackupConfig().lastDoubleBackupTime || null);
  const [isFetchingFromCloud, setIsFetchingFromCloud] = useState(false);
  const [isFetchingFullHistory, setIsFetchingFullHistory] = useState(false);
  const [isCached, setIsCached] = useState(true);
  // True when the realtime listener detects a change that came from ANOTHER
  // device (not an echo of our own write) — prompts the user to reload so
  // they're not looking at a stale page while they keep working.
  const [externalUpdateAvailable, setExternalUpdateAvailable] = useState(false);
  // Results of the daily stock-integrity check (roll remaining vs. its own cut
  // records). null = not checked yet this session; [] = checked, all good.
  const [stockIntegrityIssues, setStockIntegrityIssues] = useState<IntegrityMismatch[] | null>(null);
  const [showIntegrityModal, setShowIntegrityModal] = useState(false);
  const [isRunningIntegrityCheck, setIsRunningIntegrityCheck] = useState(false);

  // SO History Bug Inspector State
  const [isSOBugInspectorOpen, setIsSOBugInspectorOpen] = useState(false);
  const [soBugAuditTargetRollId, setSoBugAuditTargetRollId] = useState<string | null>(null);

  // Include active rolls plus any archived rolls currently targeted by Bug Inspector
  // or showing explicit cross-spec record contamination (without triggering false
  // 200-record-window MASTER_ROLL_MISMATCH warnings on normal old archived rolls).
  const inspectorRolls = React.useMemo(() => {
    const byId = new Map<string, FoilRoll>();
    rolls.forEach((r) => byId.set(r.id, r));
    archivedRolls.forEach((r) => {
      if (byId.has(r.id)) return;
      const isTarget = soBugAuditTargetRollId === r.id;
      const hasSpecConflictInRecords = records.some(
        (rec) => rec.foilId === r.id && hasExplicitSpecConflict(r, rec)
      );
      if (isTarget || hasSpecConflictInRecords) {
        byId.set(r.id, r);
      }
    });
    return Array.from(byId.values());
  }, [rolls, archivedRolls, records, soBugAuditTargetRollId]);

  // Real-time calculation of SO bugs across all inspected rolls
  const soAuditResults = React.useMemo(() => {
    return auditAllRollsSOHistory(inspectorRolls, records);
  }, [inspectorRolls, records]);

  // ไม่นับ SPLIT_PRODUCTION_BATCH (แบ่งรอบปกติ) เป็นบัคที่ต้องแจ้งเตือนบน badge
  const soBugCount = React.useMemo(() => {
    return soAuditResults.filter((r: { issues: { type: string }[] }) =>
      r.issues.some((i: { type: string }) => i.type !== 'SPLIT_PRODUCTION_BATCH')
    ).length;
  }, [soAuditResults]);

  const handleOpenSOAudit = (rollId?: string) => {
    setSoBugAuditTargetRollId(rollId || null);
    setIsSOBugInspectorOpen(true);
    if (rollId && typeof navigator !== 'undefined' && navigator.onLine) {
      const targetRoll =
        rollsRef.current.find((r) => r.id === rollId) ??
        archivedRollsRef.current.find((r) => r.id === rollId);
      void fetchCutRecordsForRollFromServer(
        rollId,
        targetRoll
          ? {
              lotNumber: targetRoll.lotNumber,
              rollNumber: targetRoll.rollNumber,
              width: targetRoll.width,
              pattern: targetRoll.pattern,
            }
          : undefined
      )
        .then((serverRecs) => {
          if (!serverRecs || serverRecs.length === 0) return;
          commitRecords((prev) => {
            const map = new Map(prev.map((r) => [r.id, r]));
            serverRecs.forEach((r) => map.set(r.id, r));
            return Array.from(map.values()).sort((a, b) =>
              (b.createdAt || '').localeCompare(a.createdAt || '')
            );
          });
        })
        .catch(() => {});
    }
  };

  const handleOpenRollHistory = (roll: FoilRoll) => {
    setDetailRoll(roll);
    if (typeof navigator !== 'undefined' && navigator.onLine) {
      void fetchCutRecordsForRollFromServer(roll.id, {
        lotNumber: roll.lotNumber,
        rollNumber: roll.rollNumber,
        width: roll.width,
        pattern: roll.pattern,
      })
        .then((serverRecs) => {
          if (!serverRecs || serverRecs.length === 0) return;
          commitRecords((prev) => {
            const map = new Map(prev.map((r) => [r.id, r]));
            serverRecs.forEach((r) => map.set(r.id, r));
            return Array.from(map.values()).sort((a, b) =>
              (b.createdAt || '').localeCompare(a.createdAt || '')
            );
          });
        })
        .catch(() => {});
    }
  };

  const runIntegrityCheck = (isManual: boolean = false) => {
    setIsRunningIntegrityCheck(true);
    // auto: ข้ามม้วนที่ตั้งใจตัดเป็น 0; manual: แสดงทั้งหมดเพื่อตรวจสอบ
    const issues = checkStockIntegrity(rolls, records, {
      excludeZeroedOut: !isManual,
    });
    setStockIntegrityIssues(issues);
    if (!isManual) {
      markAutoCheckRun();
    }
    if (issues.length > 0) {
      setShowIntegrityModal(true);
    } else if (isManual) {
      showToast('ตรวจสอบแล้ว ยอดคงเหลือของทุกม้วนตรงกับรายการตัด SO ทั้งหมด ✅');
    }
    setIsRunningIntegrityCheck(false);
  };
  const [isRulesModalOpen, setIsRulesModalOpen] = useState(false);
  
  // Modals
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isCutModalOpen, setIsCutModalOpen] = useState(false);
  const [isPuSandwichModalOpen, setIsPuSandwichModalOpen] = useState(false);
  const [editingPuSandwich, setEditingPuSandwich] = useState<PuSandwichCutRecord | null>(null);
  const [cutModalInitialMode, setCutModalInitialMode] = useState<'so' | 'non_so'>('so');
  const [preselectedRollId, setPreselectedRollId] = useState<string | null>(null);
  const [detailRoll, setDetailRoll] = useState<FoilRoll | null>(null);
  const [editingRoll, setEditingRoll] = useState<FoilRoll | null>(null);
  // ยอดสต๊อกของม้วนตอน "เปิด" หน้าต่างแก้ไข — ใช้เป็น expectedStock ตอนบันทึก
  // เพื่อให้ Cloud ปฏิเสธการเขียนทับยอดคงเหลือถ้ามีอุปกรณ์อื่นตัดไปก่อน
  const editRollExpectedStockRef = useRef<{ remainingMeters: number; totalMeters: number } | null>(null);
  const handleOpenEditRoll = (roll: FoilRoll) => {
    editRollExpectedStockRef.current = {
      remainingMeters: roll.remainingMeters,
      totalMeters: roll.totalMeters,
    };
    setEditingRoll(roll);
  };
  const [editingCutRecord, setEditingCutRecord] = useState<StockCutRecord | null>(null);
  const [selectedSODetailRecord, setSelectedSODetailRecord] = useState<StockCutRecord | null>(null);
  const [reallocatingRecord, setReallocatingRecord] = useState<StockCutRecord | null>(null);
  const [cancellingRecord, setCancellingRecord] = useState<StockCutRecord | null>(null);
  const [isMonthlySummaryOpen, setIsMonthlySummaryOpen] = useState(false);
  const [monthlySummaryScope, setMonthlySummaryScope] = useState<'all' | 'foil' | 'sandwich'>('all');
  const [isBatchImportOpen, setIsBatchImportOpen] = useState(false);
  const [isCycleCountOpen, setIsCycleCountOpen] = useState(false);
  const [isCycleCountHistoryOpen, setIsCycleCountHistoryOpen] = useState(false);
  const [soAuditLogs, setSoAuditLogs] = useState<SOAuditLogItem[]>(() => loadStoredSOAuditLogs());

  // Error Alert Modal State
  const [errorAlert, setErrorAlert] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    detail?: string;
  }>({
    isOpen: false,
    title: '',
    message: '',
    detail: '',
  });

  // Feedback Toast (bottom-center, closable, with sound/haptic and optional undo action)
  const [toastMessage, setToastMessage] = useState<{
    text: string;
    type: 'success' | 'error' | 'info';
    action?: { label: string; onClick: () => void };
  } | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = (
    text: string,
    type: 'success' | 'error' | 'info' = 'success',
    opts?: {
      silent?: boolean;
      action?: { label: string; onClick: () => void };
      durationMs?: number;
    }
  ) => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToastMessage({ text, type, action: opts?.action });
    if (!opts?.silent) {
      playFeedback(type === 'error' ? 'error' : type === 'info' ? 'info' : 'success');
    }
    const timeout = opts?.durationMs ?? (opts?.action ? 8500 : type === 'error' ? 7000 : 4500);
    toastTimerRef.current = setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, timeout);
  };

  // True once the first server snapshot has arrived. Guards the scheduled D1
  // backup from firing against a stale localStorage cache on cold start, before
  // the device has confirmed what Cloud actually holds.
  const hasLoadedFromServerRef = useRef(false);
  // Mirror of syncStatus so the auto-backup interval can read the latest value
  // without being torn down and recreated on every sync change.
  const syncStatusRef = useRef(syncStatus);
  useEffect(() => {
    syncStatusRef.current = syncStatus;
  }, [syncStatus]);

  const userModeRef = useRef(userMode);
  useEffect(() => {
    userModeRef.current = userMode;
  }, [userMode]);

  // Realtime load & Firestore subscription (Optimized with Persistent Cache & Read limits)
  useEffect(() => {
    // 1. Initial fast local load from cache
    const loadedRolls = getStoredRolls();
    const loadedRecords = getStoredCutRecords();
    const loadedPuSandwich = getStoredPuSandwichRecords();
    setRolls(loadedRolls);
    setRecords(loadedRecords);
    setPuSandwichRecords(loadedPuSandwich);


    // 2. Realtime listener for Foil Rolls (activeOnly: false เพื่อให้ทุกบัญชีรวมทั้ง non-admin ดูม้วนที่หมดแล้วได้)
    const unsubRolls = subscribeToFoilRolls(
      (firestoreRolls) => {
        hasLoadedFromServerRef.current = true;
        // ม้วนที่มีรายการตัดค้างออฟไลน์อยู่ — ถือว่าเป็นยอดที่ authoritative ในเครื่อง
        // กัน snapshot (ที่ยังไม่เห็นการตัด) ทับยอดที่เพิ่งหักไป ใช้ได้แม้ reload เพราะอ่านจาก queue
        const pendingRollIds = getPendingCutRollIds();
        const pendingEditedRollIds = getPendingRecordEditRollIds();
        setRolls((prev: FoilRoll[]) => {
          const prevMap = new Map<string, FoilRoll>(prev.map((r: FoilRoll) => [r.id, r]));
          // เพิ่ง realign/ตัดยอด/คืนค่า หรือมีคิวค้าง — เก็บยอด local ไว้ ไม่ให้ cache เก่าเด้งกลับ (รวมถึง archived rolls ด้วย)
          const mergedServer = firestoreRolls.map((r: FoilRoll) => {
            const local =
              prevMap.get(r.id) ??
              archivedRollsRef.current.find((a) => a.id === r.id);
            if (
              (isRecentLocalWrite(r.id) || pendingRollIds.has(r.id) || pendingEditedRollIds.has(r.id)) &&
              local
            ) {
              return {
                ...r,
                remainingMeters: local.remainingMeters,
                usedMeters: local.usedMeters,
                ngMeters: local.ngMeters,
                recentCuts: local.recentCuts ?? r.recentCuts,
                isZeroedOut: local.isZeroedOut,
                manualZeroedOriginalMeters: local.manualZeroedOriginalMeters,
                status: local.status,
                depletedAt: local.depletedAt,
              };
            }
            return r;
          });

          // พร้อมใช้เท่านั้น — เหลือ 0 / depleted / zeroed ไม่นับในลิสต์หลัก
          const activeRolls = mergedServer.filter(
            (r) =>
              r.status !== 'depleted' &&
              !r.isZeroedOut &&
              Number(r.remainingMeters) > 0
          );

          // ม้วนที่หมดแล้ว — ซิงค์ให้ทุกบัญชี (admin และ non-admin) สามารถดูได้ทันที
          const depletedRolls = mergedServer.filter(
            (r) =>
              r.status === 'depleted' ||
              r.isZeroedOut ||
              Number(r.remainingMeters) <= 0
          );

          const activeIdSet = new Set(activeRolls.map((r) => r.id));
          setArchivedRolls((prevArchived) => {
            const map = new Map<string, FoilRoll>();
            prevArchived.forEach((r) => {
              if (!activeIdSet.has(r.id)) {
                map.set(r.id, r);
              }
            });
            depletedRolls.forEach((r) => map.set(r.id, r));
            const combined = Array.from(map.values());
            archivedRollsRef.current = combined;
            try {
              localStorage.setItem(archivedRollsCacheKey(), JSON.stringify(combined));
            } catch {}
            return combined;
          });
          if (depletedRolls.length > 0) {
            setArchiveLoaded(true);
          }

          // The listener covers the whole collection, so this snapshot IS the set of
          // rolls. Previously, when the server had rolls but none active, this kept
          // `prev` — leaving rolls that another device had just depleted showing as
          // available here — and "seeded" Cloud from this device's localStorage,
          // which can resurrect rolls someone deleted. (An empty snapshot served from
          // cache never reaches here; the subscription drops it.)
          const next = activeRolls;
          saveStoredRolls(next);
          return next;
        });
        setSyncStatus('connected');
        setLastSyncedTime(new Date().toLocaleTimeString('th-TH'));
      },
      (err: any) => {
        console.warn('Foil rolls sync note:', err?.message || err);
        if (err?.code === 'permission-denied' || err?.message?.includes('permission')) {
          setSyncStatus('permission-denied');
        } else {
          setSyncStatus('offline');
        }
      },
      {
        activeOnly: false,
        onFromCache: (fromCache) => {
          setIsCached(fromCache);
        },
        onExternalChange: () => setExternalUpdateAvailable(true),
      }
    );

    // 3. Realtime listener for Cut Records (Optimized with 200 records window to minimize Read quota)
    const unsubRecords = subscribeToStockCutRecords(
      (firestoreRecords, removedIds) => {
        hasLoadedFromServerRef.current = true;
        // ใบที่แก้ไขค้างออฟไลน์อยู่ — เก็บเวอร์ชันในเครื่องไว้ กัน snapshot เก่าทับกลับ
        const pendingEditIds = getPendingRecordEditIds();
        setRecords((prev) => {
          const map = new Map<string, StockCutRecord>();
          // Keep all existing historical records from local cache
          prev.forEach((r) => map.set(r.id, r));
          // Drop server-deleted ids (ยกเว้นเพิ่งเขียนเอง/มีคิวแก้ไข — กันเด้งหายตอน sync)
          (removedIds || []).forEach((id) => {
            if (!isRecentLocalWrite(id) && !pendingEditIds.has(id)) map.delete(id);
          });
          // Overlay จาก Firestore — ถ้าเพิ่ง realign/ตัด/แก้ไข เก็บยอด local ไม่ให้เด้งกลับ
          firestoreRecords.forEach((r) => {
            const local = map.get(r.id);
            // ใบที่แก้ไขค้างออฟไลน์ — เก็บเวอร์ชันในเครื่องทั้งใบ (แก้ได้ทั้ง SO/เมตร/หมายเหตุ)
            if (pendingEditIds.has(r.id) && local) {
              return;
            }
            if (isRecentLocalWrite(r.id) && local) {
              map.set(r.id, {
                ...r,
                foilId: local.foilId,
                lotNumber: local.lotNumber,
                rollNumber: local.rollNumber,
                reallocatedFromRollId: local.reallocatedFromRollId,
                reallocatedAt: local.reallocatedAt,
                remainingBefore: local.remainingBefore,
                remainingAfter: local.remainingAfter,
                usedMeters: local.usedMeters,
                ngMeters: local.ngMeters,
                totalDeducted: local.totalDeducted,
              });
            } else {
              map.set(r.id, r);
            }
          });
          const merged = Array.from(map.values());
          merged.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
          saveStoredCutRecords(merged);
          return merged;
        });
        setSyncStatus('connected');
        setLastSyncedTime(new Date().toLocaleTimeString('th-TH'));
      },
      (err: any) => {
        console.warn('Stock cut records sync note:', err?.message || err);
        if (err?.code === 'permission-denied' || err?.message?.includes('permission')) {
          setSyncStatus('permission-denied');
        }
      },
      {
        limitCount: 200,
        onFromCache: (fromCache) => {
          setIsCached(fromCache);
        },
        onExternalChange: () => setExternalUpdateAvailable(true),
        // Records pushed out of the 200-window are NOT deleted; only drop ids the
        // server confirms are gone.
        onConfirmedRemoval: (ids) => {
          setRecords((prev) => {
            const gone = new Set(ids.filter((id) => !isRecentLocalWrite(id)));
            if (gone.size === 0) return prev;
            const next = prev.filter((r) => !gone.has(r.id));
            saveStoredCutRecords(next);
            return next;
          });
        },
      }
    );

    // 4. Realtime listener for PU Sandwich Cuts (ไม่ใช้ฟอยล์)
    const unsubSandwich = subscribeToPuSandwichCuts(
      (firestoreSandwich, removedIds) => {
        setPuSandwichRecords((prev) => {
          const map = new Map<string, PuSandwichCutRecord>();
          prev.forEach((r) => map.set(r.id, r));
          (removedIds || []).forEach((id) => map.delete(id));
          firestoreSandwich.forEach((r) => map.set(r.id, r));
          const merged = Array.from(map.values());
          merged.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
          saveStoredPuSandwichRecords(merged);
          return merged;
        });
      },
      (err: any) => {
        console.warn('PU Sandwich cuts sync note:', err?.message || err);
      }
    );

    // 5. Realtime listener for SO Audit Logs
    const unsubAudit = subscribeSOAuditLogs(
      (cloudLogs) => {
        if (cloudLogs && cloudLogs.length > 0) {
          setSoAuditLogs((prev) => {
            const map = new Map<string, SOAuditLogItem>();
            cloudLogs.forEach((l) => map.set(l.id, l));
            prev.forEach((l) => {
              if (!map.has(l.id)) map.set(l.id, l);
            });
            const merged = Array.from(map.values()).sort(
              (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
            );
            saveStoredSOAuditLogs(merged);
            return merged;
          });
        }
      },
      (err: any) => {
        console.warn('SO audit logs sync note:', err?.message || err);
      }
    );

    return () => {
      unsubRolls();
      unsubRecords();
      unsubSandwich();
      unsubAudit();
    };
  }, []);

  // A local snapshot is the undo point taken before every stock cut. If it can't be
  // written (localStorage quota exhausted by a large inventory), the safety net is
  // gone and the operator has to know — otherwise they keep cutting believing every
  // action is reversible. Warn once per failure, not on every interval tick.
  const snapshotWarnedRef = useRef<string | null>(null);
  const warnIfSnapshotFailed = (result: { ok: boolean; dropped: number; error?: 'quota-exceeded' | 'unknown' }) => {
    if (result.ok) {
      snapshotWarnedRef.current = null;
      return;
    }
    const failure = getLastSnapshotFailure();
    const stamp = failure?.at || 'unknown';
    if (snapshotWarnedRef.current === stamp) return;
    snapshotWarnedRef.current = stamp;

    const quotaNote =
      result.error === 'quota-exceeded'
        ? 'พื้นที่จัดเก็บในเครื่องเต็ม (เกิน ~5 MB)'
        : 'บันทึกจุดสำรองไม่สำเร็จ';
    showToast(
      `แจ้งเตือน: ${quotaNote} — จุดสำรองก่อนตัดสต๊อกบันทึกไม่ได้` +
        (result.dropped > 0 ? ` (ลบจุดสำรองเก่าออก ${result.dropped} จุดแล้ว)` : '') +
        ' กรุณาลบจุดสำรองเก่าในหน้าตั้งค่า หรือสำรองขึ้น D1',
      'error'
    );
  };

  // Automatic Background Backup (Local Snapshots & Cloud Sync)
  //
  // Deliberately mounted ONCE (empty deps). Re-creating this timer on every
  // rolls/records/syncStatus change restarted its countdown from zero on every
  // realtime snapshot, so a busy shop could postpone the scheduled backup forever.
  // The latest data is read from refs inside each tick instead, and intervalMinutes
  // is re-read each tick so a Settings change takes effect without a reload.
  // `if (rolls.length === 0) return;` semantics are preserved by checking the ref.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;

    const runAutoBackup = () => {
      if (rollsRef.current.length === 0) return;

      const config = getAutoBackupConfig();
      if (!config.enabled) return;

      if (config.saveLocalSnapshots) {
        const { result } = createBackupSnapshot(rollsRef.current, recordsRef.current, 'scheduled');
        warnIfSnapshotFailed(result);
      }

      // Also sync to cloud if enabled, online, authenticated as editor, and already confirmed server data
      if (
        config.autoSyncCloud &&
        userModeRef.current === 'editor' &&
        hasLoadedFromServerRef.current &&
        syncStatusRef.current === 'connected'
      ) {
        uploadAllToFirestore(rollsRef.current, recordsRef.current, { createOnly: true }).catch((err) => {
          console.warn('Background auto cloud backup notice:', err);
        });
      }
    };

    const scheduleNext = () => {
      const config = getAutoBackupConfig();
      const intervalMs = Math.max(1, config.intervalMinutes || 10) * 60 * 1000;
      timer = setTimeout(() => {
        runAutoBackup();
        if (!cancelled) scheduleNext();
      }, intervalMs);
    };
    scheduleNext();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, []);

  // Cloudflare D1 scheduled backup — fixed times daily (12:30 / 17:30), using
  // the Worker URL + secret already saved in Settings > Backup. Independent
  // of the Firebase interval above. Checks right away on open and once a
  // minute after that; if the device/app was closed at 12:30 or 17:30, the
  // moment it's opened again after that time it treats the slot as still due
  // and backs up immediately (catching up on any slots missed since midnight,
  // in one upload) rather than waiting for the next scheduled time. The
  // person can also always press "สำรองขึ้น D1" in Settings on demand.
  useEffect(() => {
    if (rolls.length === 0) return;

    const checkD1Schedule = () => {
      // ห้ามสำรองจาก cache เก่าในเครื่องก่อนที่ snapshot แรกจาก server จะมา —
      // ไม่งั้นข้อมูลที่ยังไม่ยืนยันอาจถูกส่งขึ้น D1 ทับของจริง
      if (!hasLoadedFromServerRef.current) return;

      const config = getAutoBackupConfig();
      if (!config.autoSyncD1) return;

      const dueSlots = getAllDueD1ScheduleSlots();
      if (dueSlots.length === 0) return;

      const d1Config = getD1BackupConfig();
      if (!hasD1Credentials(d1Config)) return;

      uploadBackupToD1({
        rolls,
        records,
        sandwichRecords: puSandwichRecords,
        label: 'สำรองอัตโนมัติ (ตามเวลาที่ตั้งไว้)',
        reason: 'scheduled',
      })
        .then(() => {
          // ทำเครื่องหมายว่า slot นี้สำรองแล้ว "หลัง" อัปโหลดสำเร็จเท่านั้น
          // ถ้าล้มเหลว slot จะยังค้าง due และลองใหม่ในรอบถัดไป
          dueSlots.forEach(markD1ScheduleSlotRun);
          saveAutoBackupConfig({ ...getAutoBackupConfig(), lastD1AutoBackupTime: new Date().toISOString() });
        })
        .catch((err) => {
          console.warn('Scheduled D1 backup notice:', err);
          showToast('สำรองขึ้น D1 ตามเวลาอัตโนมัติไม่สำเร็จ — จะลองใหม่อีกครั้ง', 'error');
        });
    };

    checkD1Schedule();
    const intervalId = setInterval(checkD1Schedule, 60 * 1000);
    return () => clearInterval(intervalId);
  }, [rolls, records, puSandwichRecords]);

  // Automatic weekly stock-integrity check (runs by itself, once per week on the
  // first app open that week, weeks starting Monday — see src/utils/integrityCheck.ts
  // for how "automatic" works in a client-only app).
  const hasRunAutoIntegrityCheckRef = useRef(false);
  useEffect(() => {
    if (rolls.length === 0 || records.length === 0) return;
    if (hasRunAutoIntegrityCheckRef.current) return;
    if (!shouldRunAutoCheck()) return;

    hasRunAutoIntegrityCheckRef.current = true;
    // Small delay so this runs after the initial Firestore sync has settled,
    // not against a half-loaded local cache.
    const timer = setTimeout(() => {
      // ตัดม้วนที่ตั้งใจติ๊กเป็น 0 ออกจากการเตือน (เหมือนการตรวจแบบ manual=false)
      const issues = checkStockIntegrity(rolls, records, { excludeZeroedOut: true });
      setStockIntegrityIssues(issues);
      markAutoCheckRun();
      if (issues.length > 0) {
        setShowIntegrityModal(true);
      }
    }, 3000);

    return () => clearTimeout(timer);
  }, [rolls, records]);


  // Switch between user custom project and auto-provisioned cloud.
  //
  // The managed target points at a *different* Firestore database
  // (firestoreDatabaseId 'ai-studio-pufoam-...'), not the production one. Two
  // things follow:
  //   1. The choice persists in localStorage, so it survives reloads for whoever
  //      made it. Previously any visitor could flip the whole app onto the other
  //      project with one tap — including accidentally, leaving this device
  //      writing stock to the wrong database. Gate it behind staff + editor mode.
  //   2. firestore.rules in this repo is only deployed to the production
  //      database. The managed database needs its own rules deployed (same
  //      deny-by-default + isStaff) or it is effectively unprotected.
  const handleSwitchCloud = async () => {
    if (userMode !== 'editor' && !isStaffEmail(currentUserEmail, staffRolesRef.current)) {
      showToast('เฉพาะผู้ดูแลระบบเท่านั้นที่สลับ Cloud ได้ — กรุณาเข้าสู่โหมดคีย์ข้อมูลก่อน', 'error');
      return;
    }

    const nextTarget = activeTarget === 'managed' ? 'user' : 'managed';
    const nextLabel =
      nextTarget === 'managed'
        ? 'AI Studio Cloud (xenon-airport-rlxdt / ฐานข้อมูล ai-studio-pufoam-...)'
        : `โรงงาน (${firebaseConfig.projectId} / ฐานข้อมูล (default))`;

    const warn =
      nextTarget === 'managed'
        ? '⚠️ ข้อมูลสต๊อกทั้งหมดจะถูกเขียนไปยังฐานข้อมูลอีกชุดหนึ่ง (ไม่ใช่ฐานข้อมูลหลักของโรงงาน)'
        : '⚠️ ข้อมูลสต๊อกทั้งหมดจะถูกเขียนไปยังฐานข้อมูลหลักของโรงงาน';

    const ok = await confirmAction({
      title: 'สลับฐานข้อมูล',
      message: `สลับไปใช้:\n${nextLabel}\n\n${warn}`,
      confirmLabel: 'สลับฐานข้อมูล',
    });
    if (!ok) {
      return;
    }

    setActiveTarget(nextTarget);
    window.location.reload();
  };

  // Sync to local storage
  // `rollsRef` mirrors `rolls` so async handlers can commit from the newest value
  // instead of the array captured when they started. Handlers that await before
  // writing (batch import, add/update roll) would otherwise spread a stale array
  // back over state the realtime listener had already advanced, silently dropping
  // whatever arrived in between — locally and in localStorage.
  const commitRolls = (updater: (prev: FoilRoll[]) => FoilRoll[]) => {
    const next = updater(rollsRef.current);
    rollsRef.current = next;
    setRolls(next);
    saveStoredRolls(next);
  };

  const updateRollsState = (newRolls: FoilRoll[]) => {
    rollsRef.current = newRolls;
    setRolls(newRolls);
    saveStoredRolls(newRolls);
  };

  // Keep the mirror honest for the paths that bypass the two helpers above
  // (realtime listener, initial load, integrity/reset fixes).
  useEffect(() => {
    rollsRef.current = rolls;
  }, [rolls]);

  const recordsRef = useRef<StockCutRecord[]>([]);
  useEffect(() => {
    recordsRef.current = records;
  }, [records]);

  const updateRecordsState = (newRecords: StockCutRecord[]) => {
    recordsRef.current = newRecords;
    setRecords(newRecords);
    saveStoredCutRecords(newRecords);
  };

  /** Functional update against the latest records (safe to call after an await). */
  const commitRecords = (updater: (prev: StockCutRecord[]) => StockCutRecord[]) => {
    updateRecordsState(updater(recordsRef.current));
  };

  // Cuts that could not reach Cloud yet (see utils/pendingCutQueue.ts).
  const [pendingCutCount, setPendingCutCount] = useState<number>(() => loadPendingCuts().length);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [isOfflineQueueModalOpen, setIsOfflineQueueModalOpen] = useState(false);
  const cutInFlightRef = useRef(false);
  const pendingFlushRef = useRef(false);
  const recordEditFlushRef = useRef(false);
  const [pendingRecordEditCount, setPendingRecordEditCount] = useState<number>(
    () => loadPendingRecordEdits().length
  );

  // Centralized Change Log emitter (persists locally + Firestore + retry queue)
  const emitChangeLog = (params: {
    action: ChangeLogAction;
    module: ChangeLogModule;
    targetId: string;
    targetLabel: string;
    actorName?: string;
    changes: ChangeLogFieldDiff[];
    summary?: string;
    reason?: string;
  }) => {
    const actorEmail =
      normalizeEmail(currentUserEmail) ||
      normalizeEmail(auth.currentUser?.email) ||
      (isSandboxActive() ? 'ikuyisad@ikwai.com' : 'unknown@local');
    const roleForLog = resolveAccountRole(actorEmail, staffRolesRef.current);
    const entry = buildChangeLogEntry({
      action: params.action,
      module: params.module,
      targetId: params.targetId,
      targetLabel: params.targetLabel,
      actorEmail,
      actorName: params.actorName,
      actorRole: roleForLog,
      changes: params.changes,
      summary: params.summary,
      reason: params.reason,
    });

    setChangeLogs((prev) => {
      const next = filterChangeLogsByRole(
        [entry, ...prev.filter((l) => l.id !== entry.id)],
        accountRoleRef.current
      );
      saveStoredChangeLogs(next);
      return next;
    });

    void saveChangeLogInFirestore(entry).finally(() => {
      setPendingChangeLogCount(loadPendingChangeLogs().length);
    });
  };

  const handleFlushChangeLogs = async () => {
    await flushChangeLogQueue();
    setPendingChangeLogCount(loadPendingChangeLogs().length);
  };

  // Admin-only Staff Role Management
  const handleSaveStaffRole = async (input: {
    email: string;
    displayName?: string;
    role: StaffRole;
    isActive: boolean;
  }) => {
    if (accountRoleRef.current !== 'admin') {
      throw new Error('เฉพาะ Admin เท่านั้นที่จัดการสิทธิ์พนักงานได้');
    }
    const cleanEmail = normalizeEmail(input.email);
    const docId = emailToRoleDocId(cleanEmail);
    const oldProfile =
      staffRolesRef.current.find((p) => p.id === docId || normalizeEmail(p.email) === cleanEmail) ?? null;

    const saved = await saveStaffRoleInFirestore(input);
    setStaffRoles((prev) => {
      const exists = prev.some((p) => p.id === saved.id);
      const next = exists ? prev.map((p) => (p.id === saved.id ? saved : p)) : [...prev, saved];
      next.sort((a, b) => (a.email || '').localeCompare(b.email || ''));
      staffRolesRef.current = next;
      return next;
    });

    const diffs = buildRoleChangeChanges(saved.email, oldProfile, saved);
    emitChangeLog({
      action: 'ROLE_CHANGE',
      module: 'staff_access',
      targetId: saved.id,
      targetLabel: `สิทธิ์พนักงาน ${saved.email}`,
      changes: diffs.length > 0 ? diffs : buildRoleChangeChanges(saved.email, null, saved),
    });
  };

  const handleDeleteStaffRole = async (profile: StaffRoleProfile) => {
    if (accountRoleRef.current !== 'admin') {
      throw new Error('เฉพาะ Admin เท่านั้นที่เพิกถอนสิทธิ์พนักงานได้');
    }
    await deleteStaffRoleInFirestore(profile.id);
    setStaffRoles((prev) => {
      const next = prev.filter((p) => p.id !== profile.id);
      staffRolesRef.current = next;
      return next;
    });
    emitChangeLog({
      action: 'ROLE_CHANGE',
      module: 'staff_access',
      targetId: profile.id,
      targetLabel: `เพิกถอนสิทธิ์ ${profile.email}`,
      changes: buildRoleChangeChanges(profile.email, profile, null),
    });
  };

  // Manual save all data to Firebase Firestore
  const handleManualSaveToCloud = async () => {
    try {
      setIsSavingToCloud(true);
      setSyncStatus('syncing');
      const result = await uploadAllToFirestore(rolls, records);
      setSyncStatus('connected');
      setLastSyncedTime(new Date().toLocaleTimeString('th-TH'));
      const protectNote =
        result.rollsStockProtected > 0
          ? ` · คงยอดสต๊อกตาม Cloud ${result.rollsStockProtected} ม้วน (ยอดคงเหลือเปลี่ยนได้ผ่านการตัดสต๊อกเท่านั้น)`
          : '';
      const unverifiedNote =
        result.unverifiedSkipped > 0
          ? ` · ข้าม ${result.unverifiedSkipped} รายการที่อ่านสถานะจาก Cloud ไม่ได้ (ไม่ได้เขียนทับ) — ลองใหม่เมื่อสัญญาณดี`
          : '';
      const skipNote =
        result.recordsSkippedExisting > 0
          ? ` · ข้ามใบตัดที่มีอยู่แล้ว ${result.recordsSkippedExisting} ใบ`
          : '';
      showToast(
        `ซิงค์ขึ้น Cloud สำเร็จ: ม้วน ${result.rollsUploaded} · ใบตัดใหม่ ${result.recordsUploaded}${protectNote}${skipNote}${unverifiedNote}`,
        result.unverifiedSkipped > 0 ? 'info' : 'success'
      );
    } catch (err: any) {
      console.warn('Notice: Could not upload to Firestore:', err?.message || err);
      if (err?.code === 'permission-denied' || err?.message?.includes('permission')) {
        setSyncStatus('permission-denied');
        setIsRulesModalOpen(true);
        showToast('ยังไม่ได้เปิดสิทธิ์ Rules ใน Firebase Console กรุณาตั้งค่า Rules', 'info');
      } else {
        setSyncStatus('error');
        showToast('เกิดข้อผิดพลาดในการบันทึกข้อมูลขึ้น Firebase', 'info');
      }
    } finally {
      setIsSavingToCloud(false);
    }
  };

  // Perform Double Backup (Cloud Firestore + Local Snapshot + JSON File Download)
  const handleDoubleBackup = async () => {
    try {
      setIsDoubleBackingUp(true);

      // Layer 1: Local Snapshot Archive in Browser LocalStorage
      const { result: doubleBackupSnapshot } = createBackupSnapshot(rolls, records, 'double_backup');

      // Layer 2: Cloud Firestore Remote Persistence
      let cloudOk = false;
      try {
        setSyncStatus('syncing');
        await uploadAllToFirestore(rolls, records);
        setSyncStatus('connected');
        setLastSyncedTime(new Date().toLocaleTimeString('th-TH'));
        cloudOk = true;
      } catch (cErr: any) {
        console.warn('Notice: Double backup cloud sync notice:', cErr);
        if (cErr?.code === 'permission-denied') {
          setSyncStatus('permission-denied');
        }
      }

      // Physical File Export: Download Full JSON Backup
      exportFullBackupJSON(rolls, records);

      // Update configuration timestamp
      const nowIso = new Date().toISOString();
      const cfg = getAutoBackupConfig();
      saveAutoBackupConfig({ ...cfg, lastDoubleBackupTime: nowIso });
      setLastDoubleBackupTime(nowIso);

      // Report the snapshot layer honestly. A dropped snapshot means the pre-backup undo
      // point is degraded, which the operator needs to know about even when the other
      // two layers succeeded — "สำเร็จสมบูรณ์" would be a lie about local recoverability.
      const snapshotFailed = !doubleBackupSnapshot.ok;
      const snapshotNote = snapshotFailed
        ? doubleBackupSnapshot.error === 'quota-exceeded'
          ? ` (Local Snapshot เต็มโควตา — ลดจุดสำรองเก่าออก ${doubleBackupSnapshot.dropped} รายการ)`
          : ' (บันทึก Local Snapshot ไม่สำเร็จ)'
        : '';

      if (cloudOk && !snapshotFailed) {
        showToast(`สำรองข้อมูล 2 ชั้น (Double Backup) สำเร็จสมบูรณ์! ซิงค์ Cloud Firestore + เก็บ Local Snapshot + ดาวน์โหลดไฟล์สำรองเรียบร้อย`, 'success');
      } else if (cloudOk && snapshotFailed) {
        showToast(`สำรองข้อมูลขึ้น Cloud + ดาวน์โหลดไฟล์สำรองเรียบร้อย แต่ Local Snapshot ไม่สมบูรณ์${snapshotNote}`, 'info');
      } else {
        showToast(`สำรองข้อมูลสำเร็จในเครื่อง (Local Snapshot + ดาวน์โหลดไฟล์สำรอง) ส่วน Cloud อยู่ในคิวรอการเชื่อมต่อ${snapshotNote}`, 'info');
      }
    } catch (err: any) {
      showToast('เกิดข้อผิดพลาดในการทำ Double Backup กรุณาลองใหม่อีกครั้ง', 'info');
    } finally {
      setIsDoubleBackingUp(false);
    }
  };

  // Manual fetch / refresh from Firebase Firestore
  const handleManualFetchFromCloud = async () => {
    try {
      setIsFetchingFromCloud(true);
      setSyncStatus('syncing');
      const test = await testFirestoreConnection();
      if (test.error === 'permission-denied') {
        setSyncStatus('permission-denied');
        // permission-denied has two very different causes and they need opposite
        // advice. A signed-in staff account means the rules are genuinely not
        // published yet. A non-staff account means the rules are working exactly as
        // written — the staff allowlist simply does not include this person — so
        // telling them to go publish rules would send them off to change a working
        // security config in an attempt to grant themselves access.
        if (isStaffEmail(currentUserEmail, staffRolesRef.current)) {
          setIsRulesModalOpen(true);
          showToast('ยังไม่ได้เปิดสิทธิ์ Rules ใน Firebase Console', 'info');
        } else if (currentUserEmail) {
          showToast(
            `บัญชี ${currentUserEmail} ไม่มีสิทธิ์อ่านข้อมูล Cloud (Firestore Rules อนุญาตเฉพาะบัญชีทีมงาน) — ติดต่อผู้ดูแลระบบเพื่อเพิ่มอีเมลในระบบสิทธิ์`,
            'error'
          );
        } else {
          setIsRulesModalOpen(true);
          showToast('ยังไม่ได้เข้าสู่ระบบ — เข้าสู่ระบบด้วยบัญชีทีมงานก่อน หรือตรวจสิทธิ์ Rules ใน Firebase Console', 'info');
        }
      } else {
        setSyncStatus('connected');
        setLastSyncedTime(new Date().toLocaleTimeString('th-TH'));
        showToast(`ดึงข้อมูลเรียลไทม์ล่าสุดจาก Firebase สำเร็จ (${rolls.length} ม้วน, ${records.length} รายการ)`);
      }
    } catch (err: any) {
      console.warn('Notice: Could not fetch from Firestore:', err?.message || err);
      if (err?.code === 'permission-denied' || err?.message?.includes('permission')) {
        setSyncStatus('permission-denied');
        // Same split as above: only surface the rules modal to an account that could
        // legitimately pass those rules once published.
        if (isStaffEmail(currentUserEmail, staffRolesRef.current)) {
          setIsRulesModalOpen(true);
        }
        showToast(
          currentUserEmail && !isStaffEmail(currentUserEmail, staffRolesRef.current)
            ? `บัญชี ${currentUserEmail} ไม่มีสิทธิ์อ่านข้อมูล Cloud — ติดต่อผู้ดูแลระบบ`
            : 'ยังไม่ได้เปิดสิทธิ์ Rules ใน Firebase Console',
          'info'
        );
      } else {
        setSyncStatus('error');
      }
    } finally {
      setIsFetchingFromCloud(false);
    }
  };

  // On-demand fetch of all historical records from Firestore
  const handleFetchFullHistoryFromCloud = async () => {
    try {
      setIsFetchingFullHistory(true);
      showToast('กำลังดึงประวัติการตัดสต๊อกทั้งหมดจาก Cloud...', 'info');
      const allCloudRecords = await fetchAllCutRecordsFromFirestore();
      setRecords((prev) => {
        const map = new Map<string, StockCutRecord>();
        prev.forEach((r) => map.set(r.id, r));
        allCloudRecords.forEach((r) => map.set(r.id, r));
        const merged = Array.from(map.values());
        merged.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        saveStoredCutRecords(merged);
        return merged;
      });
      showToast(`ดึงประวัติย้อนหลังทั้งหมดสำเร็จ (${allCloudRecords.length} รายการ)`, 'success');
    } catch (err: any) {
      console.warn('Full history fetch notice:', err?.message || err);
      showToast('ไม่สามารถดึงประวัติทั้งหมดได้: ' + (err?.message || ''), 'info');
    } finally {
      setIsFetchingFullHistory(false);
    }
  };

  // Add new incoming roll
  const handleAddFoil = (
    newRollData: Omit<FoilRoll, 'id' | 'createdAt' | 'remainingMeters' | 'usedMeters' | 'ngMeters' | 'status'>
  ) => {
    const incomingKey = buildStrictRollKey(
      newRollData.lotNumber,
      newRollData.rollNumber,
      newRollData.width,
      newRollData.pattern
    );
    const allKnownRolls = [...rollsRef.current, ...archivedRollsRef.current];
    const duplicateRoll = allKnownRolls.find(
      (r) => buildStrictRollKey(r.lotNumber, r.rollNumber, r.width, r.pattern) === incomingKey
    );
    if (duplicateRoll) {
      showToast(
        `พบม้วนฟอยล์ซ้ำในระบบแล้ว: ล็อต ${duplicateRoll.lotNumber} #${duplicateRoll.rollNumber} (${duplicateRoll.width} มม. · ${duplicateRoll.pattern})`,
        'error'
      );
      return;
    }

    const newRoll: FoilRoll = {
      ...newRollData,
      id: `foil-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      remainingMeters: newRollData.totalMeters,
      usedMeters: 0,
      ngMeters: 0,
      status: 'active',
      isUnused: true,
      createdAt: new Date().toISOString(),
    };

    commitRolls((prev) => (prev.some((r) => r.id === newRoll.id) ? prev : [newRoll, ...prev]));

    // Save to Firestore Realtime
    void trackCloudWrite(saveFoilRollToFirestore(newRoll), undefined, (late) => {
      // Reported "queued" earlier, then Cloud refused it for good: roll it back so
      // this device does not keep a roll that will never exist on Cloud.
      console.warn('Queued new roll was rejected later:', late.message);
      setSyncStatus('permission-denied');
      commitRolls((prev) => prev.filter((r) => r.id !== newRoll.id));
      showToast(`ม้วน ${newRoll.lotNumber} #${newRoll.rollNumber} ซิงค์ขึ้น Cloud ไม่สำเร็จ — ${describeWriteFailure(late)}`, 'error');
    }).then((outcome) => {
      if (outcome.kind === 'committed') {
        setSyncStatus('connected');
        setLastSyncedTime(new Date().toLocaleTimeString('th-TH'));
        emitChangeLog({
          action: 'CREATE',
          module: 'foil_roll',
          targetId: newRoll.id,
          targetLabel: formatFoilRollTargetLabel(newRoll),
          changes: buildFoilRollCreateChanges(newRoll),
        });
        showToast(
          `เพิ่มฟอยล์รับเข้าสำเร็จ: ล็อต ${newRoll.lotNumber} #${newRoll.rollNumber} (${formatMeters(newRoll.totalMeters)} ม.) [บันทึกลง Cloud]`
        );
        return;
      }

      if (outcome.kind === 'queued') {
        // Offline: Firestore is holding this in its own durable outbox and will
        // push it when connectivity returns. Keeping the local copy is correct.
        setSyncStatus('offline');
        emitChangeLog({
          action: 'CREATE',
          module: 'foil_roll',
          targetId: newRoll.id,
          targetLabel: formatFoilRollTargetLabel(newRoll),
          changes: buildFoilRollCreateChanges(newRoll),
        });
        showToast(
          `เพิ่มฟอยล์ ${newRoll.lotNumber} #${newRoll.rollNumber} ในเครื่องแล้ว — รอสัญญาณเน็ตเพื่อซิงค์ขึ้น Cloud`,
          'info'
        );
        return;
      }

      // Terminal rejection: nothing will ever push this write, so keeping the
      // local copy would strand the roll on this device and report a phantom
      // "waiting to sync" that never resolves. Roll it back instead.
      console.warn('Save new roll to Firestore rejected permanently:', outcome.message);
      setSyncStatus('permission-denied');
      commitRolls((prev) => prev.filter((r) => r.id !== newRoll.id));
      showToast(`เพิ่มฟอยล์ไม่สำเร็จ — ${describeWriteFailure(outcome)}`, 'error');
    });
  };

  // Update existing foil roll
  const handleUpdateRoll = async (updatedRollInput: FoilRoll) => {
    const previous =
      rollsRef.current.find((r) => r.id === updatedRollInput.id) ??
      archivedRollsRef.current.find((r) => r.id === updatedRollInput.id) ??
      null;

    // อัปเดตธง "ม้วนใหม่" จากค่าจริง — EditFoilModal ไม่ได้ตั้งค่า isUnused
    // จึงต้องคำนวณใหม่ ไม่งั้นธงค้างเก่า (ม้วนที่แก้ยอดจนใช้งานแล้วยังโชว์ "เต็ม")
    // และถ้าม้วนมีการจองรอตัด (reserved) ให้ถือว่าใช้งานแล้วเช่นกัน
    const hasReservation = reservedMetersOfRoll(recordsRef.current, updatedRollInput.id) > 0;
    const updatedRoll: FoilRoll = {
      ...updatedRollInput,
      isUnused: !hasReservation && isRollUnused({ ...updatedRollInput, isUnused: undefined }),
    };

    // ยอดตอนเปิดแก้ไข — ให้ Cloud เทียบว่ายังไม่ถูกตัดไปก่อน จึงอนุญาตให้เขียนทับยอด
    const expectedStock =
      editRollExpectedStockRef.current ??
      (previous
        ? { remainingMeters: previous.remainingMeters, totalMeters: previous.totalMeters }
        : null);
    editRollExpectedStockRef.current = null;

    const isNowActive =
      updatedRoll.status !== 'depleted' &&
      !updatedRoll.isZeroedOut &&
      Number(updatedRoll.remainingMeters) > 0;

    const applyRollPartition = (target: FoilRoll) => {
      const targetActive =
        target.status !== 'depleted' &&
        !target.isZeroedOut &&
        Number(target.remainingMeters) > 0;
      if (targetActive) {
        commitRolls((prev) => {
          const exists = prev.some((r) => r.id === target.id);
          return exists ? prev.map((r) => (r.id === target.id ? target : r)) : [target, ...prev];
        });
        updateArchivedRollsState((prev) => prev.filter((r) => r.id !== target.id));
      } else {
        commitRolls((prev) => prev.filter((r) => r.id !== target.id));
        updateArchivedRollsState((prev) => {
          const exists = prev.some((r) => r.id === target.id);
          return exists ? prev.map((r) => (r.id === target.id ? target : r)) : [target, ...prev];
        });
      }
    };

    applyRollPartition(updatedRoll);

    // จับผลลัพธ์ที่ resolve ไว้ เพราะ trackCloudWrite คืนแค่ kind ไม่ใช่ค่า { stockProtected }
    let writeResult: { stockProtected: boolean } | null = null;
    const writePromise = saveFoilRollToFirestore(
      isNowActive ? { ...updatedRoll, depletedAt: '' } : updatedRoll,
      expectedStock ? { expectedStock } : undefined
    ).then((res) => {
      writeResult = res;
      return res;
    });

    const outcome = await trackCloudWrite(writePromise, undefined, (late) => {
      console.warn('Queued roll edit was rejected later:', late.message);
      setSyncStatus('permission-denied');
      if (previous) {
        applyRollPartition(previous);
      }
      showToast(`แก้ไขม้วน ${updatedRoll.lotNumber} #${updatedRoll.rollNumber} ซิงค์ขึ้น Cloud ไม่สำเร็จ — ${describeWriteFailure(late)}`, 'error');
    });

    if (outcome.kind === 'committed') {
      setSyncStatus('connected');
      setLastSyncedTime(new Date().toLocaleTimeString('th-TH'));
      if (previous) {
        const rollDiffs = buildFoilRollUpdateChanges(previous, updatedRoll);
        if (rollDiffs.length > 0) {
          emitChangeLog({
            action: 'UPDATE',
            module: 'foil_roll',
            targetId: updatedRoll.id,
            targetLabel: formatFoilRollTargetLabel(updatedRoll),
            changes: rollDiffs,
          });
        }
      }
      if (writeResult && writeResult.stockProtected) {
        // Cloud ปฏิเสธการเขียนทับยอดคงเหลือ เพราะถูกตัดไปจากอุปกรณ์อื่นแล้ว
        // บันทึกเฉพาะข้อมูลทั่วไป (ล็อต/เบอร์/หมายเหตุ) และคงยอดล่าสุดของ Cloud ไว้
        showToast(
          'ยอดคงเหลือถูกปรับจากอุปกรณ์อื่น ระบบเก็บยอดล่าสุดไว้ (แก้เฉพาะข้อมูลทั่วไป)',
          'info'
        );
      } else {
        showToast(`แก้ไขข้อมูลฟอยล์สำเร็จ: ล็อต ${updatedRoll.lotNumber} #${updatedRoll.rollNumber}`);
      }
      return;
    }

    if (outcome.kind === 'queued') {
      setSyncStatus('offline');
      if (previous) {
        const rollDiffs = buildFoilRollUpdateChanges(previous, updatedRoll);
        if (rollDiffs.length > 0) {
          emitChangeLog({
            action: 'UPDATE',
            module: 'foil_roll',
            targetId: updatedRoll.id,
            targetLabel: formatFoilRollTargetLabel(updatedRoll),
            changes: rollDiffs,
          });
        }
      }
      showToast(
        `แก้ไขม้วน ${updatedRoll.lotNumber} #${updatedRoll.rollNumber} ในเครื่องแล้ว — รอสัญญาณเน็ตเพื่อซิงค์ขึ้น Cloud`,
        'info'
      );
      return;
    }

    // Terminal rejection — restore the pre-edit values so local state matches what
    // Cloud actually holds.
    console.warn('Update foil roll in Firestore rejected permanently:', outcome.message);
    setSyncStatus('permission-denied');
    if (previous) {
      applyRollPartition(previous);
    }
    showToast(`แก้ไขไม่สำเร็จ — ${describeWriteFailure(outcome)}`, 'error');
  };

  // Add multiple incoming rolls batch
  const handleAddMultipleFoils = async (
    rollsData: Omit<FoilRoll, 'id' | 'createdAt' | 'remainingMeters' | 'usedMeters' | 'ngMeters' | 'status'>[]
  ) => {
    if (!rollsData || rollsData.length === 0) return;
    const now = new Date().toISOString();
    const newRolls: FoilRoll[] = rollsData.map((data, index) => ({
      ...data,
      id: `foil-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 6)}`,
      remainingMeters: data.totalMeters,
      usedMeters: 0,
      ngMeters: 0,
      status: 'active',
      isUnused: true,
      createdAt: now,
    }));

    commitRolls((prev) => {
      const existingIds = new Set(prev.map((r) => r.id));
      const uniqueNew = newRolls.filter((r) => !existingIds.has(r.id));
      return [...uniqueNew, ...prev];
    });

    // Save all new rolls to Firestore one at a time, so a mid-batch failure can be
    // reported precisely and attributed to specific rolls. Firestore has no
    // multi-doc atomic write outside a batch, so each roll is independent and a
    // failure does not need to abort the rest.
    const outcomes: BatchWriteOutcome[] = [];

    for (const r of newRolls) {
      const outcome = await trackCloudWrite(saveFoilRollToFirestore(r), undefined, (late) => {
        console.warn(`Queued batch roll ${r.lotNumber} #${r.rollNumber} rejected later:`, late.message);
        setSyncStatus('permission-denied');
        commitRolls((prev) => prev.filter((x) => x.id !== r.id));
        showToast(`ม้วน ${r.lotNumber} #${r.rollNumber} ซิงค์ขึ้น Cloud ไม่สำเร็จ — ${describeWriteFailure(late)}`, 'error');
      });

      if (outcome.kind === 'rejected') {
        console.warn(
          `Batch add roll ${r.lotNumber} #${r.rollNumber} rejected permanently:`,
          outcome.message
        );
        outcomes.push('rejected');
        continue;
      }

      // 'queued' means the write is sitting in Firestore's durable outbox and will
      // land by itself. It is not a failure, and dropping the roll here would
      // delete something Cloud is about to accept.
      outcomes.push(outcome.kind);
    }

    const { committed, queued, dropped } = summarizeBatch(newRolls, outcomes);

    // Reconcile against current state, never against the array captured at the top:
    // this loop awaited a network round trip per roll, so `rolls` is stale and
    // rebuilding from it would discard whatever the realtime listener delivered.
    if (dropped.length > 0) {
      const droppedIds = new Set(dropped.map((r) => r.id));
      commitRolls((prev) => prev.filter((r) => !droppedIds.has(r.id)));
    }

    const acceptedBatchRolls = [...committed, ...queued];
    acceptedBatchRolls.forEach((r) => {
      emitChangeLog({
        action: 'CREATE',
        module: 'foil_roll',
        targetId: r.id,
        targetLabel: formatFoilRollTargetLabel(r),
        changes: buildFoilRollCreateChanges(r),
      });
    });

    const numbers = (list: FoilRoll[]) => list.map((r) => r.rollNumber).join(', ');

    if (committed.length === newRolls.length) {
      setSyncStatus('connected');
      setLastSyncedTime(new Date().toLocaleTimeString('th-TH'));
      showToast(
        `เพิ่มฟอยล์หลายม้วนสำเร็จ: ${newRolls.length} ม้วน (ล็อต ${newRolls[0]?.lotNumber} เบอร์ ${numbers(newRolls)}) [บันทึกลง Cloud]`
      );
      return;
    }

    if (dropped.length === 0) {
      // Nothing was rejected; the remainder is queued. Not a failure.
      setSyncStatus('offline');
      showToast(
        `เพิ่มฟอยล์ ${newRolls.length} ม้วนในเครื่องแล้ว — รอสัญญาณเน็ตเพื่อซิงค์ขึ้น Cloud` +
          (committed.length > 0 ? ` (ขึ้น Cloud แล้ว ${committed.length} ม้วน)` : ''),
        'info'
      );
      return;
    }

    setSyncStatus('permission-denied');

    if (committed.length === 0 && queued.length === 0) {
      // Every roll was rejected outright, so the whole batch is already out of local
      // state and the operator can retry cleanly.
      showToast(
        `เพิ่มฟอยล์ไม่สำเร็จ: บันทึกขึ้น Cloud ไม่ได้ทั้ง ${newRolls.length} ม้วน ` +
          `(${numbers(dropped)}) — ยกเลิกการเพิ่มแล้ว ` +
          'ไม่มีสิทธิ์เขียนลง Cloud (Firestore Rules) — ตรวจสิทธิ์แล้วลองใหม่',
        'error'
      );
      return;
    }

    showToast(
      `เพิ่มฟอยล์บางส่วน: ขึ้น Cloud แล้ว ${committed.length} ม้วน` +
        (committed.length > 0 ? ` (${numbers(committed)})` : '') +
        (queued.length > 0 ? ` · รอซิงค์ ${queued.length} ม้วน (${numbers(queued)})` : '') +
        ` · ยกเลิก ${dropped.length} ม้วน (${numbers(dropped)}) — ไม่มีสิทธิ์เขียนลง Cloud (Firestore Rules)`,
      'error'
    );
  };

  // Auth Guard helper.
  //
  // Editor mode requires the shared operator password. Signing in with a staff
  // account is NOT enough on its own: the shop floor shares one tablet, and the
  // whole point of this gate is that opening the app must not put the cut-stock
  // button one tap away from whoever happens to pick up the device. Signing in
  // only proves an account is attached to the tablet, not that the person
  // holding it is the operator.
  //
  // Real authorization still belongs to Firestore Rules (see the header comment
  // in src/utils/auth.ts) — this gate is the UI layer on top of it.
  const requireEditorPermission = (action: () => void) => {
    // โหมดทดลอง: ถือเป็น staff editor อยู่แล้ว ไม่ต้องกรอกรหัสผ่านผู้ปฏิบัติการ
    if (isSandboxActive()) {
      action();
      return;
    }

    // ตรวจสอบสิทธิ์อีเมลเจ้าหน้าที่ก่อน: หากอีเมลที่ล็อกอินไม่มีสิทธิ์คีย์ข้อมูล ให้บล็อกตั้งแต่ก่อนเปิดหน้าตัดใบงาน
    if (!currentUserEmail || !isStaffEmail(currentUserEmail, staffRolesRef.current)) {
      setErrorAlert({
        isOpen: true,
        title: 'ไม่มีสิทธิ์เข้าถึงหน้าตัดใบงาน / คีย์ข้อมูล',
        message: `บัญชีที่เข้าสู่ระบบ (${currentUserEmail || 'ยังไม่ได้เข้าสู่ระบบ'}) ไม่มีสิทธิ์คีย์ข้อมูลหรือตัดสต๊อก`,
        detail: 'ระบบเปิดสิทธิ์การคีย์ข้อมูลเฉพาะบัญชี Admin / Staff ที่ได้รับอนุญาตในตั้งค่าเท่านั้น กรุณาสลับบัญชี หรือติดต่อ Admin',
      });
      playFeedback('error');
      return;
    }

    if (userMode === 'editor') {
      action();
      return;
    }

    if (!hasOperatorPassword()) {
      showToast(
        'เวอร์ชันนี้ยังไม่ได้ตั้งรหัสผ่านสำหรับผู้ปฏิบัติการ จึงเข้าโหมดคีย์ข้อมูลไม่ได้ — กรุณาแจ้งผู้ดูแลระบบ',
        'error'
      );
      return;
    }

    setPendingGuardedAction(() => action);
    setIsPasswordModalOpen(true);
  };

  const handleUnlockSuccess = () => {
    setUserMode('editor');
    saveUserMode('editor');
    setIsPasswordModalOpen(false);
    showToast('เข้าสู่โหมดคีย์ข้อมูล (Editor Mode) สำเร็จ สามารถแก้ไขและตัดสต๊อกได้');
    if (pendingGuardedAction) {
      pendingGuardedAction();
      setPendingGuardedAction(null);
    }
  };

  const handleLockToVisitor = () => {
    setUserMode('visitor');
    saveUserMode('visitor');
    showToast('สลับกลับสู่โหมดผู้เข้าชม (Visitor Mode: แสดงข้อมูลอย่างเดียว)', 'info');
  };

  // Cut stock handler (supports single roll batch and multi-roll import batch)
  // One cut submit at a time. Each submit mints fresh record ids, so the
  // server-side duplicate guard cannot catch a second concurrent submit of the same
  // sheet (double tap, or two import paths firing together). Serialising here is
  // what actually prevents a double deduction.
  const handleConfirmCutBatch = async (batchData: Omit<StockCutRecord, 'id' | 'createdAt'>[]): Promise<void> => {
    if (!batchData || batchData.length === 0) return;
    if (cutInFlightRef.current) {
      throw new Error('กำลังบันทึกรายการตัดก่อนหน้าอยู่ — รอให้เสร็จก่อนแล้วลองใหม่ (ป้องกันตัดซ้ำ)');
    }
    cutInFlightRef.current = true;
    try {
      await handleConfirmCutBatchInner(batchData);
    } finally {
      cutInFlightRef.current = false;
    }
  };

  const handleConfirmCutBatchInner = async (batchData: Omit<StockCutRecord, 'id' | 'createdAt'>[]): Promise<void> => {

    if (!currentUserEmail || !isStaffEmail(currentUserEmail, staffRolesRef.current)) {
      setErrorAlert({
        isOpen: true,
        title: 'ไม่มีสิทธิ์ตัดใบงาน',
        message: `บัญชี ${currentUserEmail || 'ยังไม่ได้เข้าสู่ระบบ'} ไม่มีสิทธิ์ตัดสต๊อกหรือบันทึกข้อมูลขึ้น Cloud`,
        detail: 'ระบบเปิดสิทธิ์ให้เฉพาะบัญชี Admin / Staff ที่ได้รับอนุญาตในตั้งค่าเท่านั้น',
      });
      playFeedback('error');
      throw new Error('PERMISSION_DENIED_NOT_STAFF');
    }

    // Strict math sanitization: Ensure all inputs are positive and rounded.
    // Note: remainingBefore/remainingAfter here are only used for display in
    // this device's own optimistic UI before the server confirms — the real,
    // authoritative remainingAfter is computed server-side inside the
    // transaction (see firebase.ts) against the roll's fresh remainingMeters,
    // never against this locally-cached number.
    const baseNow = Date.now();
    const createdRecords: StockCutRecord[] = batchData.map((item, idx) => {
      const safeUsed = round2(Math.abs(Number(item.usedMeters || 0)));
      const safeNg = round2(Math.abs(Number(item.ngMeters || 0)));
      const safeTotal = round2(Math.abs(Number(item.totalDeducted || (safeUsed + safeNg))));
      const safeRemBefore = Math.max(0, round2(Number(item.remainingBefore ?? 0)));
      const safeRemAfter = Math.max(0, round2(Number(item.remainingAfter ?? (safeRemBefore - safeTotal))));

      return {
        ...item,
        usedMeters: safeUsed,
        ngMeters: safeNg,
        totalDeducted: safeTotal,
        remainingBefore: safeRemBefore,
        remainingAfter: safeRemAfter,
        id: `cut-${baseNow}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
        createdAt: new Date(baseNow + idx * 100).toISOString(),
      };
    });

    const rollIdsInvolved = Array.from(new Set(createdRecords.map((r) => r.foilId)));
    const totalDeductedAll = round2(createdRecords.reduce((sum, r) => sum + r.totalDeducted, 0));
    const single = createdRecords[0];
    const cutDesc = single?.cutType === 'non_so'
      ? `รายการไม่ใช้ SO (${single.nonSoReason || 'สาขายืม/ซ่อม'})`
      : `รหัส SO ${single?.soNumber || ''}`;

    const fallbackRollsMap = new Map<string, FoilRoll>();
    rolls.forEach((r) => fallbackRollsMap.set(r.id, r));

    // หากเป็นรายการจองรอตัด (คิวผลิต) — บันทึกคิวจองโดยยังไม่หักสต๊อกม้วนฟอยล์จริง
    const isReservationBatch = createdRecords.every((r) => r.cutStatus === 'reserved');
    if (isReservationBatch) {
      commitRecords((prev) => [...prev, ...createdRecords]);
      const undoReservation = () => {
        const ids = new Set(createdRecords.map((r) => r.id));
        commitRecords((prev) => prev.filter((r) => !ids.has(r.id)));
      };
      let anyQueued = false;
      for (const rec of createdRecords) {
        // A reservation is a plain write, so Firestore's own outbox holds it offline.
        // Awaiting it directly would hang forever without a connection.
        const outcome = await trackCloudWrite(saveReservationRecordInFirestore(rec), undefined, (late) => {
          console.warn('Queued reservation rejected later:', late.message);
          setSyncStatus('permission-denied');
          commitRecords((prev) => prev.filter((r) => r.id !== rec.id));
          showToast(`คิวจอง SO ${rec.soNumber || ''} ซิงค์ขึ้น Cloud ไม่สำเร็จ — ${describeWriteFailure(late)}`, 'error');
        });
        if (outcome.kind === 'rejected') {
          undoReservation();
          setSyncStatus(outcome.reason === 'rules' ? 'permission-denied' : 'error');
          throw new Error(`จองคิวไม่สำเร็จ — ${describeWriteFailure(outcome)} (ยกเลิกการจองทั้งชุดแล้ว)`);
        }
        if (outcome.kind === 'queued') anyQueued = true;
      }
      createdRecords.forEach((rec) => {
        emitChangeLog({
          action: 'CREATE',
          module: 'foil_cut',
          targetId: rec.id,
          targetLabel: `จอง SO ${rec.soNumber || '-'} · ${formatFoilRollTargetLabel(rec)}`,
          actorName: rec.recordedBy,
          changes: buildCutRecordCreateChanges(rec),
        });
      });

      if (anyQueued) {
        setSyncStatus('offline');
        showToast('บันทึกคิวจองในเครื่องแล้ว (รอสัญญาณเพื่อซิงค์ Cloud)', 'info');
        return;
      }
      setSyncStatus('connected');
      setLastSyncedTime(new Date().toLocaleTimeString('th-TH'));
      showToast(
        createdRecords.length === 1
          ? `จองคิว SO ${single?.soNumber || ''} สำเร็จ! (${formatMeters(single.usedMeters)} ม. + NG ${formatMeters(single.ngMeters)} ม.) รอตัดจริง 🟡`
          : `บันทึกคิวจอง SO สำเร็จ ${createdRecords.length} รายการ! รวม ${formatMeters(totalDeductedAll)} ม. รอตัดจริง 🟡`,
        'success'
      );
      return;
    }

    // Local-only deduction, used when the cut is queued for later. Takes the list to
    // transform so it can be applied to the *current* rolls rather than a copy that
    // went stale while the transaction was awaited.
    const applyLocalDeduction = (list: FoilRoll[]): FoilRoll[] =>
      list.map((r) => {
        const recordsForThisRoll = createdRecords.filter((rec) => rec.foilId === r.id);
        if (recordsForThisRoll.length === 0) return r;
        const totalUsedThis = round2(recordsForThisRoll.reduce((s, rec) => s + rec.usedMeters, 0));
        const totalNgThis = round2(recordsForThisRoll.reduce((s, rec) => s + rec.ngMeters, 0));
        const totalDeductedThis = round2(recordsForThisRoll.reduce((s, rec) => s + rec.totalDeducted, 0));
        const newRemaining = Math.max(0, round2(r.remainingMeters - totalDeductedThis));
        const newUsed = round2((r.usedMeters || 0) + totalUsedThis);
        const newNg = round2((r.ngMeters || 0) + totalNgThis);

        const recent = [
          ...recordsForThisRoll.map((rec) => ({
            id: rec.id,
            soNumber: rec.soNumber || '',
            cutType: rec.cutType || 'so',
            usedMeters: rec.usedMeters,
            ngMeters: rec.ngMeters,
            totalDeducted: rec.totalDeducted,
            remainingAfter: rec.remainingAfter,
            usageDate: rec.usageDate,
            recordedDate: rec.recordedDate,
            recordedBy: rec.recordedBy,
            notes: rec.notes || '',
          })),
          ...(r.recentCuts || []),
        ].slice(0, 50);

        return {
          ...r,
          remainingMeters: newRemaining,
          usedMeters: newUsed,
          ngMeters: newNg,
          status: newRemaining <= 0 ? ('depleted' as const) : ('active' as const),
          depletedAt: newRemaining <= 0 ? (r.depletedAt || new Date().toISOString()) : undefined,
          isUnused: false,
          recentCuts: recent,
        };
      });

    // Fast-path for offline mode: deduct locally & queue immediately without network delay
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      if (!enqueuePendingCut(createdRecords, new Error('Client is offline (navigator.onLine is false)'))) {
        throw new Error(
          'ออฟไลน์อยู่และบันทึกคิวในเครื่องไม่ได้ (พื้นที่เก็บข้อมูลเต็ม) — ยังไม่ได้ตัดสต๊อก กรุณาเชื่อมต่ออินเทอร์เน็ตแล้วลองใหม่'
        );
      }
      setPendingCutCount(loadPendingCuts().length);
      createBackupSnapshot(rollsRef.current, recordsRef.current, 'before_cut');
      commitRolls(applyLocalDeduction);
      commitRecords((prev) => {
        const have = new Set(prev.map((r) => r.id));
        return [...prev, ...createdRecords.filter((r) => !have.has(r.id))];
      });
      setSyncStatus('offline');
      createdRecords.forEach((rec) => {
        emitChangeLog({
          action: 'CREATE',
          module: 'foil_cut',
          targetId: rec.id,
          targetLabel: `${rec.cutType === 'non_so' ? 'ตัดไม่ใช้ SO' : `ตัด SO ${rec.soNumber || '-'}`} · ${formatFoilRollTargetLabel(rec)}`,
          actorName: rec.recordedBy,
          changes: buildCutRecordCreateChanges(rec),
        });
      });
      showToast(
        `ตัดสต๊อกบันทึกในเครื่องทันที (ออฟไลน์) — ค้างส่ง ${loadPendingCuts().length} รายการ ระบบจะส่งขึ้น Cloud อัตโนมัติเมื่อมีเน็ต`,
        'info'
      );
      return;
    }

    try {
      const finalRollsById = new Map<string, FoilRoll>();

      if (rollIdsInvolved.length === 1) {
        const rollId = rollIdsInvolved[0];
        const finalRoll = await executeCutBatchInFirestore(
          createdRecords,
          rollId,
          fallbackRollsMap.get(rollId)
        );
        finalRollsById.set(finalRoll.id, finalRoll);
      } else if (rollIdsInvolved.length > 1) {
        const finalRolls = await executeMultiRollCutBatchInFirestore(
          createdRecords,
          fallbackRollsMap
        );
        finalRolls.forEach((r) => finalRollsById.set(r.id, r));
      }

      // ✅ Transaction committed — snapshot the PRE-deduction state BEFORE we apply
      // the deduction locally, so it is a real undo point. Taking it after the
      // commit captured the already-deducted rolls, which made "restore" a no-op.
      const { result: snapshotResult } = createBackupSnapshot(
        rollsRef.current,
        recordsRef.current,
        'before_cut'
      );

      // Sync local state to the server's authoritative roll data. Applied to the
      // CURRENT rolls/records: the transaction awaited a network round trip, so
      // anything captured before it may be stale.
      commitRolls((prev) => prev.map((r) => finalRollsById.get(r.id) || r));
      commitRecords((prev) => {
        const have = new Set(prev.map((r) => r.id));
        return [...prev, ...createdRecords.filter((r) => !have.has(r.id))];
      });

      setSyncStatus('connected');
      setLastSyncedTime(new Date().toLocaleTimeString('th-TH'));

      createdRecords.forEach((rec) => {
        emitChangeLog({
          action: 'CREATE',
          module: 'foil_cut',
          targetId: rec.id,
          targetLabel: `${rec.cutType === 'non_so' ? 'ตัดไม่ใช้ SO' : `ตัด SO ${rec.soNumber || '-'}`} · ${formatFoilRollTargetLabel(rec)}`,
          actorName: rec.recordedBy,
          changes: buildCutRecordCreateChanges(rec),
        });
      });

      // silent: เสียง/ผลลัพธ์หลักมาจาก CutStockModal (หรือ caller อื่น) — กัน feedback ซ้ำ
      if (createdRecords.length === 1) {
        showToast(
          `ตัดสต๊อกสำเร็จ! ${cutDesc} (ใช้ ${formatMeters(single.usedMeters)} ม. + NG ${formatMeters(single.ngMeters)} ม.)`,
          'success',
          { silent: true }
        );
      } else {
        showToast(
          `ตัดสต๊อกสำเร็จ ${createdRecords.length} รายการใบงาน! ยอดตัดรวม ${formatMeters(totalDeductedAll)} ม.`,
          'success',
          { silent: true }
        );
      }

      // การตัดสำเร็จ แต่จุดสำรองก่อนตัดอาจบันทึกไม่ได้ — เตือนคนละ toast
      warnIfSnapshotFailed(snapshotResult);
    } catch (err: any) {
      console.warn('Firebase transaction failed during stock cut:', err);
      const failure = classifyCutFailure(err);

      if (failure === 'shortage') {
        throw err;
      }

      if (failure === 'terminal') {
        // Cloud refused it for good (rules / auth / bad data / unexpected error).
        // Nothing was deducted anywhere, so tell the operator it did NOT happen.
        // Applying it locally would show stock that no other device and no report
        // will ever see, and nothing would ever reconcile it.
        const isPermissionError =
          err?.code === 'permission-denied' || String(err?.message || '').includes('permission');
        setSyncStatus(isPermissionError ? 'permission-denied' : 'error');
        throw new Error(
          `ตัดสต๊อกไม่สำเร็จ — ${
            isPermissionError ? 'Cloud ไม่อนุญาตให้บันทึก (สิทธิ์เจ้าหน้าที่)' : err?.message || 'บันทึกขึ้น Cloud ไม่ได้'
          } · ไม่มีการหักสต๊อก กรุณาตรวจสอบแล้วลองใหม่`
        );
      }

      // Offline / transient: keep the factory floor moving, but only if the cut is
      // durably queued for replay. If it cannot be persisted, refuse it rather than
      // let a cut exist only in memory.
      if (!enqueuePendingCut(createdRecords, err)) {
        throw new Error(
          'ออฟไลน์อยู่และบันทึกคิวในเครื่องไม่ได้ (พื้นที่เก็บข้อมูลเต็ม) — ยังไม่ได้ตัดสต๊อก กรุณาเชื่อมต่ออินเทอร์เน็ตแล้วลองใหม่'
        );
      }
      setPendingCutCount(loadPendingCuts().length);

      // Snapshot the PRE-deduction state before applying locally — same as the
      // success branch, so the queued cut has a real undo point.
      createBackupSnapshot(rollsRef.current, recordsRef.current, 'before_cut');

      commitRolls(applyLocalDeduction);
      commitRecords((prev) => {
        const have = new Set(prev.map((r) => r.id));
        return [...prev, ...createdRecords.filter((r) => !have.has(r.id))];
      });

      setSyncStatus('offline');
      createdRecords.forEach((rec) => {
        emitChangeLog({
          action: 'CREATE',
          module: 'foil_cut',
          targetId: rec.id,
          targetLabel: `${rec.cutType === 'non_so' ? 'ตัดไม่ใช้ SO' : `ตัด SO ${rec.soNumber || '-'}`} · ${formatFoilRollTargetLabel(rec)}`,
          actorName: rec.recordedBy,
          changes: buildCutRecordCreateChanges(rec),
        });
      });
      showToast(
        `ตัดสต๊อกบันทึกในเครื่องแล้ว — ยังไม่ขึ้น Cloud ระบบจะส่งให้อัตโนมัติเมื่อมีสัญญาณ (ค้างอยู่ ${loadPendingCuts().length} รายการ)`,
        'info'
      );
    }
  };

  /**
   * Replay queued cuts through the same transaction. Safe to repeat: the
   * transaction ignores record ids that already exist on the server.
   */
  const flushPendingCuts = async () => {
    if (pendingFlushRef.current) return;
    if (!auth.currentUser) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    if (loadPendingCuts().length === 0) return;

    pendingFlushRef.current = true;
    try {
      for (const entry of loadPendingCuts()) {
        const rollIds = Array.from(new Set(entry.records.map((r) => r.foilId)));
        try {
          const fallback = new Map<string, FoilRoll>();
          rollsRef.current.forEach((r) => fallback.set(r.id, r));
          const finals = new Map<string, FoilRoll>();
          if (rollIds.length === 1) {
            const fr = await executeCutBatchInFirestore(entry.records, rollIds[0], fallback.get(rollIds[0]));
            finals.set(fr.id, fr);
          } else {
            const frs = await executeMultiRollCutBatchInFirestore(entry.records, fallback);
            frs.forEach((r) => finals.set(r.id, r));
          }
          removePendingCut(entry.queueId);
          commitRolls((prev) => prev.map((r) => finals.get(r.id) || r));
          setSyncStatus('connected');
          setLastSyncedTime(new Date().toLocaleTimeString('th-TH'));
          showToast(
            `ส่งรายการตัดสต๊อกที่ค้างขึ้น Cloud สำเร็จ (${entry.records.length} รายการ)`,
            'success',
            { silent: true }
          );
        } catch (err: any) {
          const kind = classifyCutFailure(err);
          if (kind === 'retry') {
            notePendingCutAttempt(entry.queueId, err);
            break; // still offline — keep order, try again later
          }

          // The cut can never be applied (not enough stock now, or refused). Drop it
          // and undo its local effect so this device stops showing a deduction that
          // Cloud does not have, then pull the roll back from the server.
          console.warn('Pending cut dropped:', err);
          removePendingCut(entry.queueId);
          const ids = new Set(entry.records.map((r) => r.id));
          commitRecords((prev) => prev.filter((r) => !ids.has(r.id)));
          for (const rid of rollIds) {
            const fresh = await fetchFoilRollFromServer(rid);
            if (fresh) commitRolls((prev) => prev.map((r) => (r.id === fresh.id ? fresh : r)));
          }
          const soList = Array.from(new Set(entry.records.map((r) => r.soNumber).filter(Boolean))).join(', ');
          setErrorAlert({
            isOpen: true,
            title: 'รายการตัดสต๊อกที่ค้างอยู่ถูกยกเลิก',
            message: `รายการตัดที่บันทึกไว้ตอนออฟไลน์ (SO ${soList || '-'}) ไม่สามารถส่งขึ้น Cloud ได้ จึงถูกยกเลิกและคืนยอดในเครื่องแล้ว`,
            detail: `${kind === 'shortage' ? 'สต๊อกบน Cloud ไม่พอ (อาจมีเครื่องอื่นตัดไปก่อน) — ' : ''}${err?.message || ''} กรุณาตรวจสอบแล้วคีย์ใหม่หากยังต้องการตัด`,
          });
        }
      }
    } finally {
      pendingFlushRef.current = false;
      setPendingCutCount(loadPendingCuts().length);
    }
  };

  /**
   * Replay queued SO record *edits* through the same transaction the online path
   * uses. `updateStockCutRecordInFirestore` recomputes every delta against the
   * record as it exists on the server, so replaying the same edit twice is
   * idempotent and never double-deducts.
   *
   * This is the other half of the offline-edit path in `handleEditCutRecord`: the
   * queue keeps the edit from being silently reverted by the realtime listener,
   * and this flush is what actually lands it on Cloud once we are back online.
   */
  const flushPendingRecordEdits = async () => {
    if (recordEditFlushRef.current) return;
    if (!auth.currentUser) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    const edits = loadPendingRecordEdits();
    if (edits.length === 0) return;

    recordEditFlushRef.current = true;
    try {
      for (const entry of edits) {
        try {
          const { updatedRoll, updatedRecord } = await updateStockCutRecordInFirestore(
            entry.record,
            entry.record,
            entry.roll ?? undefined
          );
          removePendingRecordEdit(entry.recordId);
          commitRecords((prev) => prev.map((r) => (r.id === updatedRecord.id ? updatedRecord : r)));
          commitRolls((prev) => prev.map((r) => (r.id === updatedRoll.id ? updatedRoll : r)));
          setSyncStatus('connected');
          showToast(
            `ส่งใบแก้ไข SO ${entry.record.soNumber} ที่ค้างขึ้น Cloud สำเร็จ`,
            'success',
            { silent: true }
          );
        } catch (err: any) {
          const kind = classifyCutFailure(err);
          if (kind === 'retry') {
            notePendingRecordEditAttempt(entry.recordId, err);
            break; // still offline — keep order, try again later
          }

          // The edit can never be applied (permission, cycle-count guard, or a
          // record that no longer exists). Drop it and pull the record + roll back
          // from the server so this device stops showing an edit Cloud does not have.
          console.warn('Pending record edit dropped:', err);
          removePendingRecordEdit(entry.recordId);
          try {
            const freshRecords = await fetchCutRecordsForRollFromServer(entry.record.foilId);
            const fresh = freshRecords.find((r) => r.id === entry.recordId);
            // Touch only the edited record: other records for this roll may be
            // pending cuts that have not reached Cloud yet.
            commitRecords((prev) =>
              fresh
                ? prev.map((r) => (r.id === entry.recordId ? fresh : r))
                : prev.filter((r) => r.id !== entry.recordId)
            );
          } catch (refetchErr) {
            console.warn('Could not refresh records after dropping edit:', refetchErr);
          }
          const freshRoll = await fetchFoilRollFromServer(entry.record.foilId).catch(() => null);
          if (freshRoll) commitRolls((prev) => prev.map((r) => (r.id === freshRoll.id ? freshRoll : r)));
          setErrorAlert({
            isOpen: true,
            title: 'ใบแก้ไข SO ที่ค้างอยู่ถูกยกเลิก',
            message: `การแก้ไขใบ SO ${entry.record.soNumber || '-'} ที่บันทึกไว้ตอนออฟไลน์ไม่สามารถส่งขึ้น Cloud ได้ จึงถูกยกเลิกและดึงข้อมูลจริงกลับมาแล้ว`,
            detail: `${err?.message || ''} กรุณาตรวจสอบแล้วแก้ไขใหม่หากยังต้องการ`,
          });
        }
      }
    } finally {
      recordEditFlushRef.current = false;
      setPendingRecordEditCount(loadPendingRecordEdits().length);
    }
  };

  // Always call the latest closure from timers/event listeners.
  const flushPendingCutsRef = useRef(flushPendingCuts);
  flushPendingCutsRef.current = flushPendingCuts;
  const flushPendingRecordEditsRef = useRef(flushPendingRecordEdits);
  flushPendingRecordEditsRef.current = flushPendingRecordEdits;

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      void flushPendingCutsRef.current();
      void flushPendingRecordEditsRef.current();
      void handleFlushChangeLogs();
    };
    const handleOffline = () => {
      setIsOnline(false);
      setSyncStatus('offline');
    };

    const first = window.setTimeout(handleOnline, 3000);
    const interval = window.setInterval(() => {
      if (typeof navigator === 'undefined' || navigator.onLine) {
        void flushPendingCutsRef.current();
        void flushPendingRecordEditsRef.current();
        void handleFlushChangeLogs();
      }
    }, 30000);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(interval);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  /** ยกเลิกรายการตัดสต๊อกที่ค้างส่งในคิวออฟไลน์ และคืนสต๊อกในเครื่อง */
  const handleCancelPendingCut = async (queueId: string) => {
    const entries = loadPendingCuts();
    const entry = entries.find((e) => e.queueId === queueId);
    if (!entry) return;

    removePendingCut(queueId);
    setPendingCutCount(loadPendingCuts().length);

    // ลบประวัติการตัดสต๊อกในเครื่องที่สร้างจากชุดนี้
    const recordIds = new Set(entry.records.map((r) => r.id));
    commitRecords((prev) => prev.filter((r) => !recordIds.has(r.id)));

    // คืนยอดสต๊อกในเครื่อง
    const rollDeductions = new Map<string, { used: number; ng: number; total: number }>();
    for (const r of entry.records) {
      const cur = rollDeductions.get(r.foilId) || { used: 0, ng: 0, total: 0 };
      cur.used += Number(r.usedMeters) || 0;
      cur.ng += Number(r.ngMeters) || 0;
      cur.total += Number(r.totalDeducted) || 0;
      rollDeductions.set(r.foilId, cur);
    }

    commitRolls((prev) =>
      prev.map((roll) => {
        const ded = rollDeductions.get(roll.id);
        if (!ded) return roll;
        const restoredRemaining = round2(roll.remainingMeters + ded.total);
        const restoredUsed = Math.max(0, round2((roll.usedMeters || 0) - ded.used));
        const restoredNg = Math.max(0, round2((roll.ngMeters || 0) - ded.ng));
        return {
          ...roll,
          remainingMeters: restoredRemaining,
          usedMeters: restoredUsed,
          ngMeters: restoredNg,
          status: restoredRemaining > 0 ? ('active' as const) : roll.status,
        };
      })
    );

    // หากออนไลน์ พยายามดึงยอดล่าสุดจาก server ให้ตรงกัน
    if (typeof navigator !== 'undefined' && navigator.onLine) {
      for (const rollId of Array.from(rollDeductions.keys())) {
        try {
          const fresh = await fetchFoilRollFromServer(rollId);
          if (fresh) commitRolls((prev) => prev.map((r) => (r.id === fresh.id ? fresh : r)));
        } catch {
          // offline ignore
        }
      }
    }

    showToast('ยกเลิกรายการตัดค้างส่งและคืนสต๊อกในเครื่องเรียบร้อย', 'info');
  };

  /** ยกเลิกการแก้ไขใบ SO ที่ค้างส่งในคิวออฟไลน์ */
  const handleCancelPendingRecordEdit = async (recordId: string) => {
    const edits = loadPendingRecordEdits();
    const found = edits.find((e) => e.recordId === recordId);
    if (!found) return;

    removePendingRecordEdit(recordId);
    setPendingRecordEditCount(loadPendingRecordEdits().length);

    if (typeof navigator !== 'undefined' && navigator.onLine) {
      try {
        const freshRecords = await fetchCutRecordsForRollFromServer(found.record.foilId);
        const fresh = freshRecords.find((r) => r.id === recordId);
        if (fresh) {
          commitRecords((prev) => prev.map((r) => (r.id === recordId ? fresh : r)));
        }
        const freshRoll = await fetchFoilRollFromServer(found.record.foilId);
        if (freshRoll) commitRolls((prev) => prev.map((r) => (r.id === freshRoll.id ? freshRoll : r)));
      } catch (err) {
        console.warn('Could not refresh record after cancelling edit:', err);
      }
    }

    showToast('ยกเลิกการแก้ไขใบ SO ที่ค้างส่งเรียบร้อย', 'info');
  };

  // Backward compatible single cut handler
  const handleConfirmCut = async (cutData: Omit<StockCutRecord, 'id' | 'createdAt'>) => {
    await handleConfirmCutBatch([cutData]);
  };

  const confirmingProductionIdsRef = useRef<Set<string>>(new Set());

  /** ยืนยันว่าผลิตจริงแล้ว (หักสต๊อกม้วนฟอยล์และเปลี่ยนสถานะเป็น completed) */
  const handleConfirmProduction = async (recordId: string, soNumber: string) => {
    if (confirmingProductionIdsRef.current.has(recordId)) return;
    confirmingProductionIdsRef.current.add(recordId);
    try {
      const result = await confirmProductionInFirestore(recordId, currentUserEmail || 'ผู้ควบคุมงาน');

      const isActiveItem =
        result.roll.status !== 'depleted' &&
        !result.roll.isZeroedOut &&
        Number(result.roll.remainingMeters) > 0;

      if (isActiveItem) {
        commitRolls((prev) => {
          const exists = prev.some((r) => r.id === result.roll.id);
          return exists ? prev.map((r) => (r.id === result.roll.id ? result.roll : r)) : [result.roll, ...prev];
        });
        updateArchivedRollsState((prev) => prev.filter((r) => r.id !== result.roll.id));
      } else {
        commitRolls((prev) => prev.filter((r) => r.id !== result.roll.id));
        updateArchivedRollsState((prev) => {
          const exists = prev.some((r) => r.id === result.roll.id);
          return exists ? prev.map((r) => (r.id === result.roll.id ? result.roll : r)) : [result.roll, ...prev];
        });
      }

      // Update local records
      const prevRec = recordsRef.current.find((r) => r.id === recordId);
      commitRecords((prev) => prev.map((r) => (r.id === result.record.id ? result.record : r)));

      if (selectedSODetailRecord && selectedSODetailRecord.id === recordId) {
        setSelectedSODetailRecord(result.record);
      }

      emitChangeLog({
        action: 'VERIFY',
        module: 'foil_cut',
        targetId: result.record.id,
        targetLabel: `ยืนยันผลิต SO ${soNumber || result.record.soNumber || '-'} · ${formatFoilRollTargetLabel(result.roll)}`,
        changes: buildCutRecordConfirmChanges(
          result.record,
          prevRec?.remainingBefore ?? result.record.remainingBefore,
          result.roll.remainingMeters
        ),
      });

      showToast(`ยืนยันการผลิต SO ${soNumber} เรียบร้อย สต๊อกถูกหักตามจริงแล้ว ✅`, 'success');
    } catch (err: any) {
      console.error('handleConfirmProduction failed:', err);
      showToast(`ยืนยันการผลิตไม่สำเร็จ: ${err?.message || 'เกิดข้อผิดพลาด'}`, 'error');
    } finally {
      confirmingProductionIdsRef.current.delete(recordId);
    }
  };

  /** สลับเปลี่ยนม้วนฟอยล์สำหรับ SO (แยกระหว่างรายการจอง และใบตัดสต๊อกจริงเฉพาะ Admin) */
  const handleReallocateRoll = async (
    recordId: string,
    newRollId: string,
    options?: ReallocateSubmitOptions
  ) => {
    try {
      const record = recordsRef.current.find((r) => r.id === recordId) || records.find((r) => r.id === recordId);
      const newRoll = [...rolls, ...archivedRolls].find((r) => r.id === newRollId);
      if (!record || !newRoll) {
        const msg = 'ไม่พบข้อมูล SO หรือม้วนฟอยล์ปลายทาง';
        showToast(msg, 'error');
        throw new Error(msg);
      }

      if (record.cutStatus === 'reserved') {
        const targetMetrics = calculateRollReservationMetrics(
          newRoll,
          records.filter((r) => r.id !== recordId)
        );
        const totalDeduct = getReservationDeductedMeters(record);
        const nextRemainingBefore = targetMetrics.projectedRemainingMeters;
        const nextRemainingAfter = Math.max(0, round2(nextRemainingBefore - totalDeduct));

        const updatedRecord = await reallocateReservationRollInFirestore(recordId, newRoll, {
          remainingBefore: nextRemainingBefore,
          remainingAfter: nextRemainingAfter,
        });

        commitRecords((prev) => prev.map((r) => (r.id === updatedRecord.id ? updatedRecord : r)));

        if (selectedSODetailRecord && selectedSODetailRecord.id === recordId) {
          setSelectedSODetailRecord(updatedRecord);
        }

        emitChangeLog({
          action: 'REALLOCATE',
          module: 'foil_cut',
          targetId: record.id,
          targetLabel: `ย้ายม้วน SO ${record.soNumber || '-'}`,
          changes: buildCutRecordReallocateChanges(record, newRoll),
        });

        setReallocatingRecord(null);
        showToast(
          `เปลี่ยนม้วนฟอยล์สำหรับ SO ${record.soNumber} ไปยัง LOT ${newRoll.lotNumber} #${newRoll.rollNumber} เรียบร้อย ✅`,
          'success'
        );
        return;
      }

      // เส้นทางย้ายใบตัดสต๊อกจริง (Completed Cut Relocation — Admin Only)
      if (accountRoleRef.current !== 'admin') {
        const msg = 'จำกัดสิทธิ์เฉพาะ Admin เท่านั้นในการย้ายใบตัดสต๊อกจริงข้ามม้วน';
        showToast(msg, 'error');
        throw new Error(msg);
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        const msg = 'จำเป็นต้องเชื่อมต่ออินเทอร์เน็ตก่อนย้ายใบตัดสต๊อกจริงข้ามม้วน';
        showToast(msg, 'error');
        throw new Error(msg);
      }

      const trimmedReason = String(options?.reason || '').trim();
      if (!trimmedReason) {
        const msg = 'กรุณาระบุเหตุผลในการย้ายใบตัดสต๊อกจริง';
        showToast(msg, 'error');
        throw new Error(msg);
      }

      const actor = currentUserEmail || effectiveEmail || 'Admin';
      const res = await relocateCompletedCutRollInFirestore({
        recordId,
        targetRollId: newRollId,
        reason: trimmedReason,
        allowCrossSpec: Boolean(options?.allowCrossSpec),
        actorEmail: actor,
      });

      const syncRollPosition = (updatedRoll: FoilRoll) => {
        const isActiveRoll =
          updatedRoll.status !== 'depleted' &&
          !updatedRoll.isZeroedOut &&
          Number(updatedRoll.remainingMeters) > 0;

        if (isActiveRoll) {
          commitRolls((prev) => {
            const exists = prev.some((r) => r.id === updatedRoll.id);
            return exists
              ? prev.map((r) => (r.id === updatedRoll.id ? updatedRoll : r))
              : [updatedRoll, ...prev];
          });
          updateArchivedRollsState((prev) => prev.filter((r) => r.id !== updatedRoll.id));
        } else {
          commitRolls((prev) => prev.filter((r) => r.id !== updatedRoll.id));
          updateArchivedRollsState((prev) => {
            const exists = prev.some((r) => r.id === updatedRoll.id);
            return exists
              ? prev.map((r) => (r.id === updatedRoll.id ? updatedRoll : r))
              : [updatedRoll, ...prev];
          });
        }
      };

      syncRollPosition(res.sourceRollAfter);
      syncRollPosition(res.targetRollAfter);

      const updatedMap = new Map<string, StockCutRecord>();
      res.sourceUpdatedRecords.forEach((r) => updatedMap.set(r.id, r));
      res.targetUpdatedRecords.forEach((r) => updatedMap.set(r.id, r));

      commitRecords((prev) => prev.map((r) => updatedMap.get(r.id) || r));

      if (selectedSODetailRecord) {
        const refreshedDetail = updatedMap.get(selectedSODetailRecord.id);
        if (refreshedDetail) {
          setSelectedSODetailRecord(refreshedDetail);
        }
      }

      if (detailRoll) {
        if (detailRoll.id === res.sourceRollAfter.id) {
          setDetailRoll(res.sourceRollAfter);
        } else if (detailRoll.id === res.targetRollAfter.id) {
          setDetailRoll(res.targetRollAfter);
        }
      }

      emitChangeLog({
        action: 'REALLOCATE',
        module: 'foil_cut',
        targetId: res.movedRecord.id,
        targetLabel: `ย้ายใบตัดจริง SO ${res.movedRecord.soNumber || '-'} (${res.sourceRollBefore.lotNumber} #${res.sourceRollBefore.rollNumber} → ${res.targetRollAfter.lotNumber} #${res.targetRollAfter.rollNumber})`,
        reason: trimmedReason,
        changes: buildCompletedCutReallocateChanges({
          oldRecord: record,
          sourceRollBefore: res.sourceRollBefore,
          sourceRollAfter: res.sourceRollAfter,
          targetRollBefore: res.targetRollBefore,
          targetRollAfter: res.targetRollAfter,
          crossSpec: res.crossSpec,
          reason: trimmedReason,
        }),
      });

      const auditItem = buildSOAuditLogItem({
        recordType: 'foil',
        recordId: res.movedRecord.id,
        soNumber: res.movedRecord.soNumber || record.soNumber || '-',
        operator: actor,
        reason: trimmedReason,
        rollInfo: {
          lotNumber: res.targetRollAfter.lotNumber,
          rollNumber: res.targetRollAfter.rollNumber,
          pattern: res.targetRollAfter.pattern,
        },
        diffs: [
          {
            field: 'foilId',
            label: 'ย้ายม้วนฟอยล์ (ตัดจริง)',
            oldValue: `${res.sourceRollBefore.lotNumber} #${res.sourceRollBefore.rollNumber} (${res.sourceRollBefore.width} มม. · ${res.sourceRollBefore.pattern})`,
            newValue: `${res.targetRollAfter.lotNumber} #${res.targetRollAfter.rollNumber} (${res.targetRollAfter.width} มม. · ${res.targetRollAfter.pattern})`,
          },
          {
            field: 'sourceRemainingMeters',
            label: `ม้วนเดิม ${res.sourceRollBefore.lotNumber} #${res.sourceRollBefore.rollNumber}`,
            oldValue: round2(res.sourceRollBefore.remainingMeters),
            newValue: round2(res.sourceRollAfter.remainingMeters),
            unit: 'ม.',
            delta: round2(
              Number(res.sourceRollAfter.remainingMeters || 0) -
                Number(res.sourceRollBefore.remainingMeters || 0)
            ),
          },
          {
            field: 'targetRemainingMeters',
            label: `ม้วนใหม่ ${res.targetRollAfter.lotNumber} #${res.targetRollAfter.rollNumber}`,
            oldValue: round2(res.targetRollBefore.remainingMeters),
            newValue: round2(res.targetRollAfter.remainingMeters),
            unit: 'ม.',
            delta: round2(
              Number(res.targetRollAfter.remainingMeters || 0) -
                Number(res.targetRollBefore.remainingMeters || 0)
            ),
          },
        ],
      });
      setSoAuditLogs((prev) => {
        const next = [auditItem, ...prev];
        saveStoredSOAuditLogs(next);
        return next;
      });
      saveSOAuditLogInFirestore(auditItem);

      setReallocatingRecord(null);
      const restoreNote = res.wasSourceRestoredFromDepleted
        ? ' และกู้คืนม้วนเดิมกลับเป็นพร้อมใช้แล้ว'
        : '';
      showToast(
        `ย้ายใบตัดจริง SO ${res.movedRecord.soNumber} ไปยัง ${res.targetRollAfter.lotNumber} #${res.targetRollAfter.rollNumber}${restoreNote} เรียบร้อย ✅`,
        'success'
      );
    } catch (err: any) {
      console.error('handleReallocateRoll failed:', err);
      showToast(`ย้ายม้วนไม่สำเร็จ: ${err?.message || 'เกิดข้อผิดพลาด'}`, 'error');
      throw err;
    }
  };

  /** ยกเลิกการผลิต SO (และคืนยอดกลับม้วนฟอยล์) */
  const handleCancelProduction = async (recordId: string, reason?: string) => {
    try {
      const record = records.find((r) => r.id === recordId);
      if (!record) return;
      const result = await cancelProductionInFirestore(recordId, reason, currentUserEmail || 'ผู้ควบคุมงาน');
      
      if (result.roll) {
        setRolls((prev) => {
          const next = prev.map((r) => (r.id === result.roll!.id ? result.roll! : r));
          saveStoredRolls(next);
          return next;
        });
      }

      setRecords((prev) => {
        const next = prev.map((r) => (r.id === result.record.id ? result.record : r));
        saveStoredCutRecords(next);
        return next;
      });

      if (selectedSODetailRecord && selectedSODetailRecord.id === recordId) {
        setSelectedSODetailRecord(result.record);
      }

      emitChangeLog({
        action: 'CANCEL',
        module: 'foil_cut',
        targetId: record.id,
        targetLabel: `ยกเลิกผลิต SO ${record.soNumber || '-'} · ${formatFoilRollTargetLabel(record)}`,
        changes: buildCutRecordCancelChanges(record, reason),
        reason,
      });

      setCancellingRecord(null);
      showToast(`ยกเลิกการผลิต SO ${record.soNumber} เรียบร้อยแล้ว`, 'info');
    } catch (err: any) {
      console.error('handleCancelProduction failed:', err);
      showToast(`ยกเลิกการผลิตไม่สำเร็จ: ${err?.message || 'เกิดข้อผิดพลาด'}`, 'error');
    }
  };

  // PU Sandwich Cut Handlers (ไม่ใช้ฟอยล์)
  const handleSavePuSandwichCut = async (record: PuSandwichCutRecord) => {
    if (!currentUserEmail || !isStaffEmail(currentUserEmail, staffRolesRef.current)) {
      setErrorAlert({
        isOpen: true,
        title: 'ไม่มีสิทธิ์บันทึกตัดแซนวิช',
        message: `บัญชี ${currentUserEmail || 'ยังไม่ได้เข้าสู่ระบบ'} ไม่มีสิทธิ์บันทึกข้อมูลขึ้น Cloud`,
        detail: 'ระบบเปิดสิทธิ์ให้เฉพาะบัญชี Admin / Staff ที่ได้รับอนุญาตในตั้งค่าเท่านั้น',
      });
      playFeedback('error');
      throw new Error('PERMISSION_DENIED_NOT_STAFF');
    }

    const previous = puSandwichRecords;
    const exists = previous.some((r) => r.id === record.id);
    const updated = exists
      ? previous.map((r) => (r.id === record.id ? record : r))
      : [record, ...previous];
    setPuSandwichRecords(updated);
    saveStoredPuSandwichRecords(updated);

    const oldRecord = exists ? previous.find((r) => r.id === record.id) : undefined;

    // Audit Trail (edits only). Written only once Cloud has acknowledged the save, so
    // the log can never describe an edit that was refused and rolled back. A write
    // that is queued offline logs when it eventually lands.
    const writeAuditForEdit = () => {
      if (!oldRecord) return;
      const diffs = computeSandwichCutDiff(oldRecord, record);
      if (diffs.length === 0) return;
      const operator = currentUserEmail || record.recordedBy || 'เจ้าหน้าที่';
      const auditItem = buildSOAuditLogItem({
        recordType: 'sandwich',
        recordId: record.id,
        soNumber: record.soNumber || oldRecord.soNumber || '-',
        operator,
        diffs,
        rollInfo: {
          coilColor: record.coilColor,
          coilNumber: record.coilNumber,
        },
      });
      setSoAuditLogs((prev) => {
        const next = [auditItem, ...prev];
        saveStoredSOAuditLogs(next);
        return next;
      });
      saveSOAuditLogInFirestore(auditItem);
    };

    // Undo this save against *current* state (not the `previous` captured above,
    // which is stale after any await) and persist the result.
    const rollbackSave = () => {
      setPuSandwichRecords((cur) => {
        const next = oldRecord
          ? cur.map((r) => (r.id === record.id ? oldRecord : r))
          : cur.filter((r) => r.id !== record.id);
        saveStoredPuSandwichRecords(next);
        return next;
      });
    };

    // Firestore does not retry `permission-denied` — the record would sit in
    // localStorage forever while the UI claimed it was merely "pending". Route
    // through trackCloudWrite so a terminal rejection is reported as such and
    // the local copy is rolled back.
    const write = savePuSandwichCutToFirestore(record);
    write.then(writeAuditForEdit, () => {});

    const outcome = await trackCloudWrite(write, undefined, (late) => {
      console.warn('Queued sandwich save was rejected later:', late.message);
      setSyncStatus('permission-denied');
      rollbackSave();
      showToast(
        `SO แซนวิช ${record.soNumber} ซิงค์ขึ้น Cloud ไม่สำเร็จ — ${describeWriteFailure(late)} (ย้อนรายการในเครื่องแล้ว)`,
        'error'
      );
    });

    if (outcome.kind === 'committed') {
      setSyncStatus('connected');
      setLastSyncedTime(new Date().toLocaleTimeString('th-TH'));
      if (oldRecord) {
        const sDiffs = buildSandwichUpdateChanges(oldRecord, record);
        if (sDiffs.length > 0) {
          emitChangeLog({
            action: 'UPDATE',
            module: 'sandwich_cut',
            targetId: record.id,
            targetLabel: `SO แซนวิช ${record.soNumber || '-'} · ${record.coilColor || ''} #${record.coilNumber || ''}`.trim(),
            actorName: record.recordedBy,
            changes: sDiffs,
          });
        }
      } else {
        emitChangeLog({
          action: 'CREATE',
          module: 'sandwich_cut',
          targetId: record.id,
          targetLabel: `SO แซนวิช ${record.soNumber || '-'} · ${record.coilColor || ''} #${record.coilNumber || ''}`.trim(),
          actorName: record.recordedBy,
          changes: buildSandwichCreateChanges(record),
        });
      }
      const metersTxt = record.soLengthMeters ? ` · ${record.soLengthMeters} ม.` : '';
      showToast(
        `${exists ? 'แก้ไข' : 'บันทึก'} SO แซนวิช ${record.soNumber}${metersTxt} สำเร็จ [Cloud]`,
        'success'
      );
      return;
    }

    if (outcome.kind === 'rejected') {
      // Cloud refused it for good. Keeping the local edit would leave this device
      // showing data no other device has, so undo it.
      rollbackSave();
      setSyncStatus(outcome.reason === 'rules' ? 'permission-denied' : 'error');
      showToast(
        `บันทึก SO แซนวิช ${record.soNumber} ไม่สำเร็จ — ${describeWriteFailure(outcome)} (ย้อนรายการในเครื่องแล้ว)`,
        'error'
      );
      return;
    }

    setSyncStatus('offline');
    if (oldRecord) {
      const sDiffs = buildSandwichUpdateChanges(oldRecord, record);
      if (sDiffs.length > 0) {
        emitChangeLog({
          action: 'UPDATE',
          module: 'sandwich_cut',
          targetId: record.id,
          targetLabel: `SO แซนวิช ${record.soNumber || '-'} · ${record.coilColor || ''} #${record.coilNumber || ''}`.trim(),
          actorName: record.recordedBy,
          changes: sDiffs,
        });
      }
    } else {
      emitChangeLog({
        action: 'CREATE',
        module: 'sandwich_cut',
        targetId: record.id,
        targetLabel: `SO แซนวิช ${record.soNumber || '-'} · ${record.coilColor || ''} #${record.coilNumber || ''}`.trim(),
        actorName: record.recordedBy,
        changes: buildSandwichCreateChanges(record),
      });
    }
    showToast(`บันทึก SO แซนวิช ${record.soNumber} ในเครื่องแล้ว (รอซิงค์ Cloud)`, 'info');
  };

  /**
   * บันทึกตัดแซนวิช "หลายใบงานพร้อมกัน"
   * ต่างจาก handleSavePuSandwichCut ตรงที่ Cloud เขียนแบบ atomic (writeBatch) —
   * ทุกใบเข้าพร้อมกันหรือไม่มีใบไหนเข้าเลย จึงย้อนทั้งชุดเมื่อ Cloud ปฏิเสธ
   */
  const handleSavePuSandwichBatch = async (newRecords: PuSandwichCutRecord[]) => {
    if (!currentUserEmail || !isStaffEmail(currentUserEmail, staffRolesRef.current)) {
      setErrorAlert({
        isOpen: true,
        title: 'ไม่มีสิทธิ์บันทึกตัดแซนวิช',
        message: `บัญชี ${currentUserEmail || 'ยังไม่ได้เข้าสู่ระบบ'} ไม่มีสิทธิ์บันทึกข้อมูลขึ้น Cloud`,
        detail: 'ระบบเปิดสิทธิ์ให้เฉพาะบัญชี Admin / Staff ที่ได้รับอนุญาตในตั้งค่าเท่านั้น',
      });
      playFeedback('error');
      throw new Error('PERMISSION_DENIED_NOT_STAFF');
    }

    if (newRecords.length === 0) return;

    const previous = puSandwichRecords;
    const existingIds = new Set(previous.map((r) => r.id));
    const updated = [...newRecords.filter((r) => !existingIds.has(r.id)), ...previous];
    setPuSandwichRecords(updated);
    saveStoredPuSandwichRecords(updated);

    // ย้อนทั้งชุดโดยอิง state ปัจจุบัน (ไม่ใช่ `previous` ที่ stale หลัง await)
    const rollbackSave = () => {
      const ids = new Set(newRecords.map((r) => r.id));
      setPuSandwichRecords((cur) => {
        const next = cur.filter((r) => !ids.has(r.id));
        saveStoredPuSandwichRecords(next);
        return next;
      });
    };

    const batchLabel = `${newRecords.length} SO แซนวิช`;

    const outcome = await trackCloudWrite(savePuSandwichCutsToFirestore(newRecords), undefined, (late) => {
      console.warn('Queued sandwich batch was rejected later:', late.message);
      setSyncStatus('permission-denied');
      rollbackSave();
      showToast(
        `บันทึก ${batchLabel} ซิงค์ขึ้น Cloud ไม่สำเร็จ — ${describeWriteFailure(late)} (ย้อนรายการในเครื่องแล้ว)`,
        'error'
      );
    });

    if (outcome.kind === 'committed') {
      setSyncStatus('connected');
      setLastSyncedTime(new Date().toLocaleTimeString('th-TH'));
      newRecords.forEach((rec) => {
        emitChangeLog({
          action: 'CREATE',
          module: 'sandwich_cut',
          targetId: rec.id,
          targetLabel: `SO แซนวิช ${rec.soNumber || '-'} · ${rec.coilColor || ''} #${rec.coilNumber || ''}`.trim(),
          actorName: rec.recordedBy,
          changes: buildSandwichCreateChanges(rec),
        });
      });
      showToast(`บันทึก ${batchLabel} สำเร็จ [Cloud]`, 'success');
      return;
    }

    if (outcome.kind === 'rejected') {
      rollbackSave();
      setSyncStatus(outcome.reason === 'rules' ? 'permission-denied' : 'error');
      showToast(
        `บันทึก ${batchLabel} ไม่สำเร็จ — ${describeWriteFailure(outcome)} (ย้อนรายการในเครื่องแล้ว)`,
        'error'
      );
      return;
    }

    setSyncStatus('offline');
    newRecords.forEach((rec) => {
      emitChangeLog({
        action: 'CREATE',
        module: 'sandwich_cut',
        targetId: rec.id,
        targetLabel: `SO แซนวิช ${rec.soNumber || '-'} · ${rec.coilColor || ''} #${rec.coilNumber || ''}`.trim(),
        actorName: rec.recordedBy,
        changes: buildSandwichCreateChanges(rec),
      });
    });
    showToast(`บันทึก ${batchLabel} ในเครื่องแล้ว (รอซิงค์ Cloud)`, 'info');
  };

  const handleDeletePuSandwichCut = async (id: string) => {
    const previous = puSandwichRecords;
    const deletedRecord = previous.find((r) => r.id === id);
    const updated = previous.filter((r) => r.id !== id);
    setPuSandwichRecords(updated);
    saveStoredPuSandwichRecords(updated);

    const outcome = await trackCloudWrite(deletePuSandwichCutFromFirestore(id));

    if (outcome.kind === 'committed') {
      if (deletedRecord) {
        emitChangeLog({
          action: 'DELETE',
          module: 'sandwich_cut',
          targetId: deletedRecord.id,
          targetLabel: `ลบ SO แซนวิช ${deletedRecord.soNumber || '-'}`,
          changes: buildSandwichDeleteChanges(deletedRecord),
        });
      }
      showToast('ลบรายการตัด SO แซนวิชเรียบร้อย');
      return;
    }

    // A rejected delete is worse than a failed save: the row is gone on this
    // device and reappears on the next sync. Put it back and say why.
    if (outcome.kind === 'rejected') {
      setPuSandwichRecords(previous);
      saveStoredPuSandwichRecords(previous);
      setSyncStatus(outcome.reason === 'rules' ? 'permission-denied' : 'error');
      showToast(
        `ลบรายการแซนวิชไม่สำเร็จ — ${describeWriteFailure(outcome)} (คืนรายการไว้ในเครื่องแล้ว)`,
        'error'
      );
      return;
    }

    setSyncStatus('offline');
    if (deletedRecord) {
      emitChangeLog({
        action: 'DELETE',
        module: 'sandwich_cut',
        targetId: deletedRecord.id,
        targetLabel: `ลบ SO แซนวิช ${deletedRecord.soNumber || '-'}`,
        changes: buildSandwichDeleteChanges(deletedRecord),
      });
    }
    showToast('ลบรายการแซนวิชในเครื่องแล้ว (รอซิงค์ Cloud)', 'info');
  };

  // Toggle zero out for low stock rolls (<= 50m) & restore if clicked by mistake
  const handleToggleZeroOut = (rollId: string, zeroOut: boolean) => {
    const targetRoll =
      rollsRef.current.find((r) => r.id === rollId) ??
      archivedRollsRef.current.find((r) => r.id === rollId) ??
      rolls.find((r) => r.id === rollId) ??
      archivedRolls.find((r) => r.id === rollId);

    if (!targetRoll) {
      showToast('ไม่พบม้วนฟอยล์ที่เลือก — รีเฟรชหน้าแล้วลองใหม่', 'error');
      return;
    }

    let updatedTargetRoll: FoilRoll;
    let restoredMeters = 0;

    if (zeroOut) {
      const originalMeters =
        targetRoll.isZeroedOut &&
        typeof targetRoll.manualZeroedOriginalMeters === 'number' &&
        targetRoll.manualZeroedOriginalMeters > 0
          ? targetRoll.manualZeroedOriginalMeters
          : targetRoll.remainingMeters;
      updatedTargetRoll = {
        ...targetRoll,
        isZeroedOut: true,
        manualZeroedOriginalMeters: originalMeters,
        remainingMeters: 0,
        status: 'depleted' as const,
        depletedAt: new Date().toISOString(),
      };
    } else {
      restoredMeters = getRestorableZeroedMeters(targetRoll, recordsRef.current);
      updatedTargetRoll = {
        ...targetRoll,
        isZeroedOut: false,
        manualZeroedOriginalMeters: 0,
        remainingMeters: restoredMeters,
        status: restoredMeters > 0 ? ('active' as const) : ('depleted' as const),
        depletedAt: restoredMeters > 0 ? '' : targetRoll.depletedAt,
      };
    }

    const applyRollPlacement = (rollItem: FoilRoll) => {
      const isActiveItem =
        rollItem.status !== 'depleted' &&
        !rollItem.isZeroedOut &&
        Number(rollItem.remainingMeters) > 0;
      if (isActiveItem) {
        commitRolls((prev) => {
          const exists = prev.some((r) => r.id === rollItem.id);
          return exists ? prev.map((r) => (r.id === rollItem.id ? rollItem : r)) : [rollItem, ...prev];
        });
        updateArchivedRollsState((prev) => prev.filter((r) => r.id !== rollItem.id));
      } else {
        commitRolls((prev) => prev.filter((r) => r.id !== rollItem.id));
        updateArchivedRollsState((prev) => {
          const exists = prev.some((r) => r.id === rollItem.id);
          return exists ? prev.map((r) => (r.id === rollItem.id ? rollItem : r)) : [rollItem, ...prev];
        });
      }
      setDetailRoll((prevDetail) => (prevDetail && prevDetail.id === rollItem.id ? rollItem : prevDetail));
    };

    applyRollPlacement(updatedTargetRoll);

    const rollLabel = `${targetRoll.lotNumber || ''} #${targetRoll.rollNumber || ''}`.trim();
    const undoAction = zeroOut
      ? {
          label: `คืนค่า (${formatMeters(updatedTargetRoll.manualZeroedOriginalMeters ?? 0)} ม.)`,
          onClick: () => handleToggleZeroOut(rollId, false),
        }
      : undefined;

    void trackCloudWrite(saveFoilRollToFirestore(updatedTargetRoll), undefined, (late) => {
      console.warn('Queued zero-out update rejected later:', late.message);
      setSyncStatus('permission-denied');
      applyRollPlacement(targetRoll);
      showToast(`${zeroOut ? 'ตัดยอด' : 'คืนค่ายอด'}สล็อต ${rollLabel} ซิงค์ขึ้น Cloud ไม่สำเร็จ — ${describeWriteFailure(late)}`, 'error');
    }).then((outcome) => {
      const actionText = zeroOut ? 'ตัดยอด' : 'คืนค่ายอด';

      if (outcome.kind === 'committed') {
        setSyncStatus('connected');
        setLastSyncedTime(new Date().toLocaleTimeString('th-TH'));
        emitChangeLog({
          action: 'ADJUST',
          module: 'foil_roll',
          targetId: targetRoll.id,
          targetLabel: formatFoilRollTargetLabel(targetRoll),
          changes: buildZeroOutChanges(targetRoll, zeroOut, restoredMeters),
        });
        showToast(
          zeroOut
            ? `ตัดยอดคงเหลือสล็อต ${rollLabel} เป็น 0 เมตรเรียบร้อย [ซิงค์ Cloud]`
            : `คืนค่ายอดคงเหลือสล็อต ${rollLabel} กลับมาที่ ${formatMeters(restoredMeters)} เมตร เรียบร้อยแล้ว [ซิงค์ Cloud]`,
          zeroOut ? 'info' : 'success',
          undoAction ? { action: undoAction, durationMs: 9000 } : undefined
        );
        return;
      }

      if (outcome.kind === 'queued') {
        setSyncStatus('offline');
        emitChangeLog({
          action: 'ADJUST',
          module: 'foil_roll',
          targetId: targetRoll.id,
          targetLabel: formatFoilRollTargetLabel(targetRoll),
          changes: buildZeroOutChanges(targetRoll, zeroOut, restoredMeters),
        });
        showToast(
          zeroOut
            ? `${actionText}สล็อต ${rollLabel} เป็น 0 ในเครื่องแล้ว — รอซิงค์ขึ้น Cloud`
            : `คืนค่ายอดสล็อต ${rollLabel} เป็น ${formatMeters(restoredMeters)} ม. ในเครื่องแล้ว — รอซิงค์ขึ้น Cloud`,
          'info',
          undoAction ? { action: undoAction, durationMs: 9000 } : undefined
        );
        return;
      }

      // Terminal rejection: restore the pre-zero-out values.
      console.warn('Zero-out update rejected permanently:', outcome.message);
      setSyncStatus('permission-denied');
      applyRollPlacement(targetRoll);
      showToast(`${actionText}ไม่สำเร็จ — ${describeWriteFailure(outcome)}`, 'error');
    });
  };

  // Delete / Void a cutting record and restore stock
  const handleDeleteRecord = async (recordId: string) => {
    const targetRecord = records.find((r) => r.id === recordId);
    if (!targetRecord) return;

    // ใบปรับยอดจากนับสต๊อก — ห้ามลบจากประวัติตัด ต้องใช้เมนู Cycle Count
    const td = Number(targetRecord.totalDeducted);
    const isCycleCountAdj =
      String(targetRecord.id || '').startsWith('cc_') ||
      String(targetRecord.soNumber || '').trim().startsWith('นับสต๊อก') ||
      (Number.isFinite(td) &&
        td < 0 &&
        Math.abs(Number(targetRecord.usedMeters || 0)) < 0.001 &&
        Math.abs(Number(targetRecord.ngMeters || 0)) < 0.001);
    if (isCycleCountAdj) {
      setErrorAlert({
        isOpen: true,
        title: 'ไม่สามารถลบจากประวัติตัดได้',
        message:
          'รายการนี้เป็นใบปรับยอดจากนับสต๊อก (Cycle Count)',
        detail:
          'กรุณาไปที่เมนู ประวัตินับสต๊อก → ลบงวดนั้น ระบบจะคืนยอดม้วนและลบใบปรับยอดให้อัตโนมัติอย่างถูกต้อง',
      });
      throw new Error('CYCLE_COUNT_DELETE_BLOCKED');
    }

    // STRICT DIRECTIVE: run the revert as a transaction against the roll's
    // FRESH server state first, and only update local UI once it actually
    // commits. Passing just the ids (not a pre-computed roll object) means
    // the restore math happens on the server against whatever the roll's true
    // remaining meters are right now — safe even if another device cut more
    // from this same roll after this record was created.
    try {
      const finalRoll = await revertCutRecordInFirestore(recordId, targetRecord.foilId);

      // Functional updates: the revert awaited a round trip, so mapping over the
      // render-time arrays would discard any record/roll the listener delivered meanwhile.
      commitRecords((prev) => prev.filter((r) => r.id !== recordId));

      if (finalRoll) {
        commitRolls((prev) => prev.map((r) => (r.id === finalRoll.id ? finalRoll : r)));
        showToast(`ยกเลิกรายการ SO ${targetRecord.soNumber} และคืนยอด ${targetRecord.totalDeducted.toLocaleString()} เมตร เข้าม้วนเรียบร้อย [ซิงค์ Cloud]`, 'info');
      } else {
        // Roll no longer exists — the orphaned/duplicate record was still
        // removed, but there was no roll left to restore the meters into.
        showToast(`ลบรายการซ้ำ SO ${targetRecord.soNumber} ออกแล้ว (ม้วนต้นทางถูกลบไปก่อนหน้านี้ จึงไม่มีสต๊อกให้คืนยอด) [ซิงค์ Cloud]`, 'info');
      }

      emitChangeLog({
        action: 'DELETE',
        module: 'foil_cut',
        targetId: targetRecord.id,
        targetLabel: `ลบใบตัด SO ${targetRecord.soNumber || '-'} · ${formatFoilRollTargetLabel(targetRecord)}`,
        changes: buildCutRecordDeleteChanges(targetRecord),
      });
    } catch (err: any) {
      console.error('Firebase error while deleting/reverting cut record:', err);
      const isPermissionError = err?.code === 'permission-denied' || err?.message?.includes('permission');
      if (isPermissionError) {
        setSyncStatus('permission-denied');
      }
      setErrorAlert({
        isOpen: true,
        title: 'ลบรายการไม่สำเร็จ',
        message: isPermissionError
          ? 'ไม่มีสิทธิ์ลบข้อมูลนี้ใน Firebase'
          : (err?.message || 'ไม่สามารถลบรายการตัด SO นี้ได้'),
        detail: isPermissionError
          ? 'กฎความปลอดภัย (Security Rules) ของ Firestore กำลังปฏิเสธการลบข้อมูล กรุณาตรวจสอบสิทธิ์การลบ (delete) ในหน้า Rules แล้วลองใหม่อีกครั้ง ข้อมูลเดิมยังไม่ถูกเปลี่ยนแปลง'
          : 'กรุณาตรวจสอบสัญญาณอินเทอร์เน็ตหรือสถานะ Cloud แล้วลองใหม่อีกครั้ง ข้อมูลเดิมยังไม่ถูกเปลี่ยนแปลง',
      });
      // STRICT: re-throw so callers (e.g. the duplicate-record delete confirm
      // dialog in SOBugInspectorModal) know the delete actually failed instead
      // of assuming success and closing as if the duplicate had been removed.
      throw err;
    }
  };

  /** แก้ไขข้อมูลใบตัด SO แล้วปรับยอดม้วน + realign ห่วงโซ่ remaining ของม้วนนั้น */
  const handleUpdateCutRecord = async (
    updatedRecord: StockCutRecord,
    oldRecord: StockCutRecord
  ) => {
    if (!currentUserEmail || !isStaffEmail(currentUserEmail, staffRolesRef.current)) {
      setErrorAlert({
        isOpen: true,
        title: 'ไม่มีสิทธิ์แก้ไขประวัติ SO',
        message: `บัญชี ${currentUserEmail || 'ยังไม่ได้เข้าสู่ระบบ'} ไม่มีสิทธิ์แก้ไขข้อมูล`,
        detail: 'ระบบเปิดสิทธิ์ให้เฉพาะบัญชี Admin / Staff ที่ได้รับอนุญาตในตั้งค่าเท่านั้น',
      });
      playFeedback('error');
      throw new Error('PERMISSION_DENIED_NOT_STAFF');
    }

    const matchingRoll =
      rollsRef.current.find((r) => r.id === updatedRecord.foilId) ??
      archivedRollsRef.current.find((r) => r.id === updatedRecord.foilId);

    try {
      const { updatedRoll, updatedRecord: finalRec } =
        await updateStockCutRecordInFirestore(
          updatedRecord,
          oldRecord,
          matchingRoll,
          oldRecord
        );

      let resolvedUpdatedRoll = updatedRoll;
      let nextRecords = records.map((r) =>
        r.id === finalRec.id ? finalRec : r
      );

      // จัดห่วงโซ่ remainingBefore/After ของทุกใบในม้วนนี้ใหม่หลังแก้เมตร
      const rollRecordIds = nextRecords
        .filter((r) => r.foilId === finalRec.foilId)
        .map((r) => r.id);
      if (rollRecordIds.length > 0 && !updatedRoll.isZeroedOut) {
        try {
          const { updatedRoll: realignedRoll, updatedRecords: realignedRecs } =
            await realignRollCutChainInFirestore(finalRec.foilId, rollRecordIds);
          resolvedUpdatedRoll = realignedRoll;
          const byId = new Map(realignedRecs.map((r) => [r.id, r]));
          nextRecords = nextRecords.map((r) => byId.get(r.id) || r);
        } catch (alignErr: any) {
          console.warn(
            'Realign after SO edit failed (ยอดม้วนอัปเดตแล้ว):',
            alignErr?.message || alignErr
          );
        }
      }

      updateRecordsState(nextRecords);
      const isUpdatedRollActive =
        resolvedUpdatedRoll.status !== 'depleted' &&
        !resolvedUpdatedRoll.isZeroedOut &&
        Number(resolvedUpdatedRoll.remainingMeters) > 0;
      if (isUpdatedRollActive) {
        commitRolls((prev) => {
          const exists = prev.some((r) => r.id === resolvedUpdatedRoll.id);
          return exists
            ? prev.map((r) => (r.id === resolvedUpdatedRoll.id ? resolvedUpdatedRoll : r))
            : [resolvedUpdatedRoll, ...prev];
        });
        updateArchivedRollsState((prev) => prev.filter((r) => r.id !== resolvedUpdatedRoll.id));
      } else {
        commitRolls((prev) => prev.filter((r) => r.id !== resolvedUpdatedRoll.id));
        updateArchivedRollsState((prev) => {
          const exists = prev.some((r) => r.id === resolvedUpdatedRoll.id);
          return exists
            ? prev.map((r) => (r.id === resolvedUpdatedRoll.id ? resolvedUpdatedRoll : r))
            : [resolvedUpdatedRoll, ...prev];
        });
      }

      // SO Audit Trail: Record Diff (no delete logging per user specification)
      const diffs = computeCutRecordDiff(oldRecord, updatedRecord);
      if (diffs.length > 0) {
        const operator = currentUserEmail || updatedRecord.recordedBy || 'เจ้าหน้าที่';
        const auditItem = buildSOAuditLogItem({
          recordType: 'foil',
          recordId: finalRec.id,
          soNumber: finalRec.soNumber || oldRecord.soNumber || '-',
          operator,
          diffs,
          rollInfo: {
            lotNumber: matchingRoll?.lotNumber || oldRecord.lotNumber,
            rollNumber: matchingRoll?.rollNumber || oldRecord.rollNumber,
            width: matchingRoll?.width || oldRecord.width,
            pattern: matchingRoll?.pattern || oldRecord.pattern,
          },
        });
        setSoAuditLogs((prev) => {
          const next = [auditItem, ...prev];
          saveStoredSOAuditLogs(next);
          return next;
        });
        saveSOAuditLogInFirestore(auditItem);
      }

      const cutDiffs = buildCutRecordUpdateChanges(oldRecord, finalRec);
      if (cutDiffs.length > 0) {
        emitChangeLog({
          action: 'UPDATE',
          module: 'foil_cut',
          targetId: finalRec.id,
          targetLabel: `แก้ไข SO ${finalRec.soNumber || oldRecord.soNumber || '-'} · ${formatFoilRollTargetLabel(matchingRoll || finalRec)}`,
          actorName: finalRec.recordedBy,
          changes: cutDiffs,
        });
      }

      setEditingCutRecord(null);
      const finalRoll = resolvedUpdatedRoll;
      showToast(
        `แก้ไขใบ SO ${finalRec.soNumber} สำเร็จ (ใช้ ${formatMeters(finalRec.usedMeters)} ม. + NG ${formatMeters(finalRec.ngMeters)} ม.) คงเหลือม้วน ${formatMeters(finalRoll.remainingMeters)} ม. · จัดห่วงโซ่ประวัติแล้ว [Cloud]`,
        'success'
      );
    } catch (err: any) {
      console.warn('Update cut record failed, checking fallback:', err);

      // แยก "ผิดพลาดถาวร" ออกจาก "ออฟไลน์ชั่วคราว" ให้ชัดเจน:
      // permission / rules / validation (เช่น ห้ามแก้ใบปรับยอดจากนับสต๊อก,
      // ยอดตัดเพิ่มเกินคงเหลือ) จะไม่มีวันสำเร็จถ้าลองใหม่ จึงต้องไม่ตกไปที่
      // offline fallback แล้วขึ้น "รอซิงค์ Cloud" ทั้งที่ไม่มีอะไรถูกซิงค์
      const message = String(err?.message || '');
      const failure = classifyCutFailure(err);
      const isNonRecoverable =
        err?.code === 'permission-denied' ||
        err?.code === 'failed-precondition' ||
        failure === 'terminal' ||
        failure === 'shortage' ||
        /ไม่สามารถ|ห้าม|เกิน|ไม่พอ|permission/i.test(message);

      if (isNonRecoverable) {
        const isPermissionError = err?.code === 'permission-denied' || /permission/i.test(message);
        setSyncStatus(isPermissionError ? 'permission-denied' : 'error');
        playFeedback('error');
        showToast(
          `แก้ไขใบ SO ไม่สำเร็จ — ${err?.message || 'Cloud ปฏิเสธการแก้ไข'} · ไม่ได้เปลี่ยนข้อมูลในเครื่อง`,
          'error'
        );
        throw err;
      }

      // Genuine offline/transient. Recompute the roll from the LATEST local state
      // (the failed transaction awaited a round trip, so `matchingRoll` may be stale),
      // then persist the edit durably BEFORE claiming success.
      //
      // Note: `markLocalWrite` is module-private in firebase.ts and is not exported,
      // so we cannot flag the recent write directly. Instead the edit lives in
      // pendingRecordEditQueue, and the realtime-merge guard skips records/rolls with
      // a queued edit until the flush replays it (see getPendingRecordEditIds /
      // getPendingRecordEditRollIds). A replay/flush reconciles this with Cloud.
      const currentRoll = rollsRef.current.find((r) => r.id === updatedRecord.foilId) ?? matchingRoll;

      const oldUsed = Math.abs(Number(oldRecord.usedMeters || 0));
      const oldNg = Math.abs(Number(oldRecord.ngMeters || 0));
      const oldTotal = Math.abs(Number(oldRecord.totalDeducted) || (oldUsed + oldNg));
      const newUsed = Math.abs(Number(updatedRecord.usedMeters || 0));
      const newNg = Math.abs(Number(updatedRecord.ngMeters || 0));
      const newTotal = round2(newUsed + newNg);
      const deltaTotal = round2(newTotal - oldTotal);
      const deltaUsed = round2(newUsed - oldUsed);
      const deltaNg = round2(newNg - oldNg);

      let finalRoll = currentRoll;
      if (currentRoll) {
        const nextRemaining = round2(Math.max(0, Number(currentRoll.remainingMeters || 0) - deltaTotal));
        const nextUsedVal = round2(Math.max(0, Number(currentRoll.usedMeters || 0) + deltaUsed));
        const nextNgVal = round2(Math.max(0, Number(currentRoll.ngMeters || 0) + deltaNg));
        finalRoll = {
          ...currentRoll,
          remainingMeters: nextRemaining,
          usedMeters: nextUsedVal,
          ngMeters: nextNgVal,
          status: nextRemaining > 0 ? ('active' as const) : ('depleted' as const),
        };
      }

      const finalRec: StockCutRecord = {
        ...updatedRecord,
        usedMeters: newUsed,
        ngMeters: newNg,
        totalDeducted: newTotal,
        remainingAfter: finalRoll ? finalRoll.remainingMeters : updatedRecord.remainingAfter,
      };

      // ต้องบันทึกคิวได้จริงก่อนจึงจะถือว่าสำเร็จ — ถ้าเก็บในเครื่องไม่ได้เลย
      // การแก้ไขจะหายไปเงียบ ๆ จึงต้องปฏิเสธและแจ้ง error ไม่ใช่ขึ้นว่ารอซิงค์
      if (!enqueuePendingRecordEdit({ record: finalRec, roll: finalRoll }, err)) {
        throw new Error(
          'ออฟไลน์อยู่และบันทึกคิวแก้ไขในเครื่องไม่ได้ (พื้นที่เก็บข้อมูลเต็ม) — ยังไม่ได้บันทึกการแก้ไข กรุณาเชื่อมต่ออินเทอร์เน็ตแล้วลองใหม่'
        );
      }

      commitRecords((prev) => prev.map((r) => (r.id === finalRec.id ? finalRec : r)));
      if (finalRoll) {
        commitRolls((prev) => prev.map((r) => (r.id === finalRoll!.id ? finalRoll! : r)));
      }
      setPendingRecordEditCount(loadPendingRecordEdits().length);
      createBackupSnapshot(rollsRef.current, recordsRef.current, 'realign_chain');
      const cutDiffs = buildCutRecordUpdateChanges(oldRecord, finalRec);
      if (cutDiffs.length > 0) {
        emitChangeLog({
          action: 'UPDATE',
          module: 'foil_cut',
          targetId: finalRec.id,
          targetLabel: `แก้ไข SO ${finalRec.soNumber || oldRecord.soNumber || '-'} · ${formatFoilRollTargetLabel(matchingRoll || finalRec)}`,
          actorName: finalRec.recordedBy,
          changes: cutDiffs,
        });
      }

      setEditingCutRecord(null);
      setSyncStatus('offline');
      showToast(
        `แก้ไขใบ SO ${finalRec.soNumber} บันทึกในเครื่องแล้ว — รอสัญญาณเน็ตเพื่อซิงค์ขึ้น Cloud`,
        'info'
      );
    }
  };

  /** ตรวจรับรองความถูกต้องของรายการ SO (Mark as Verified) */
  const handleVerifyRecord = async (
    recordType: 'foil' | 'sandwich',
    recordId: string,
    soNumber: string,
    rollInfo?: any
  ) => {
    const verifier = currentUserEmail || 'เจ้าหน้าที่';
    const now = new Date().toISOString();

    // ตรวจรับรองแล้วต้องแม่นยำ: ถ้า Cloud ปฏิเสธ ต้องย้อนสถานะในเครื่องกลับ
    // ไม่ใช่ขึ้นว่าสำเร็จทั้งที่จริงไม่ถูกบันทึก (ของเดิมกลืน error แล้ว toast สำเร็จเสมอ)
    let committed = false;
    let rejectedMessage: string | null = null;

    if (recordType === 'foil') {
      const previous = records.find((r) => r.id === recordId) ?? null;
      const verifiedFields = {
        verificationStatus: 'verified' as const,
        verifiedBy: verifier,
        verifiedAt: now,
      };
      commitRecords((prev) =>
        prev.map((r) => (r.id === recordId ? { ...r, ...verifiedFields } : r))
      );

      // ย้อนกลับเฉพาะฟิลด์รับรอง ไม่ทับข้อมูลที่อุปกรณ์อื่นอาจแก้ระหว่างรอ Cloud
      const revertVerify = () =>
        commitRecords((prev) =>
          prev.map((r) =>
            r.id === recordId
              ? {
                  ...r,
                  verificationStatus: previous!.verificationStatus,
                  verifiedBy: previous!.verifiedBy,
                  verifiedAt: previous!.verifiedAt,
                }
              : r
          )
        );

      if (previous) {
        const matchingRoll = rolls.find((r) => r.id === previous.foilId);
        const outcome = await trackCloudWrite(
          updateStockCutRecordInFirestore(
            { ...previous, ...verifiedFields },
            previous,
            matchingRoll,
            previous
          ),
          undefined,
          (late) => {
            console.warn('Queued verify log rejected later:', late.message);
            setSyncStatus('permission-denied');
            revertVerify();
            showToast(`รับรอง SO ${soNumber} ซิงค์ขึ้น Cloud ไม่สำเร็จ — ${describeWriteFailure(late)}`, 'error');
          }
        );
        committed = outcome.kind === 'committed';
        if (outcome.kind === 'rejected') {
          rejectedMessage = describeWriteFailure(outcome);
          setSyncStatus(outcome.reason === 'permission' || outcome.reason === 'rules' ? 'permission-denied' : 'error');
          revertVerify();
        } else if (outcome.kind === 'queued') {
          setSyncStatus('offline');
        }
      } else {
        committed = true;
      }
    } else {
      const previous = puSandwichRecords.find((r) => r.id === recordId) ?? null;
      const verifiedFields = {
        verificationStatus: 'verified' as const,
        verifiedBy: verifier,
        verifiedAt: now,
      };
      setPuSandwichRecords((prev) => {
        const next = prev.map((r) => (r.id === recordId ? { ...r, ...verifiedFields } : r));
        saveStoredPuSandwichRecords(next);
        return next;
      });

      // ย้อนกลับเฉพาะฟิลด์รับรอง ไม่ทับข้อมูลที่อุปกรณ์อื่นอาจแก้ระหว่างรอ Cloud
      const revertVerify = () =>
        setPuSandwichRecords((prev) => {
          const next = prev.map((r) =>
            r.id === recordId
              ? {
                  ...r,
                  verificationStatus: previous!.verificationStatus,
                  verifiedBy: previous!.verifiedBy,
                  verifiedAt: previous!.verifiedAt,
                }
              : r
          );
          saveStoredPuSandwichRecords(next);
          return next;
        });

      if (previous) {
        const outcome = await trackCloudWrite(
          savePuSandwichCutToFirestore({ ...previous, ...verifiedFields }),
          undefined,
          (late) => {
            console.warn('Queued verify sandwich rejected later:', late.message);
            setSyncStatus('permission-denied');
            revertVerify();
            showToast(`รับรอง SO ${soNumber} ซิงค์ขึ้น Cloud ไม่สำเร็จ — ${describeWriteFailure(late)}`, 'error');
          }
        );
        committed = outcome.kind === 'committed';
        if (outcome.kind === 'rejected') {
          rejectedMessage = describeWriteFailure(outcome);
          setSyncStatus(outcome.reason === 'permission' || outcome.reason === 'rules' ? 'permission-denied' : 'error');
          revertVerify();
        } else if (outcome.kind === 'queued') {
          setSyncStatus('offline');
        }
      } else {
        committed = true;
      }
    }

    if (rejectedMessage) {
      // การตรวจรับรองถูกย้อนกลับแล้ว — ไม่บันทึก audit log ว่า verified
      playFeedback('error');
      showToast(`รับรองความถูกต้อง SO: ${soNumber} ไม่สำเร็จ — ${rejectedMessage}`, 'error');
      return;
    }

    // สร้างบันทึก Audit Event (VERIFY)
    const verifyAuditItem = buildSOVerificationLogItem({
      recordType,
      recordId,
      soNumber,
      verifiedBy: verifier,
      rollInfo,
    });

    setSoAuditLogs((prev) => {
      const next = [verifyAuditItem, ...prev];
      saveStoredSOAuditLogs(next);
      return next;
    });
    saveSOAuditLogInFirestore(verifyAuditItem).catch(() => {});

    emitChangeLog({
      action: 'VERIFY',
      module: recordType === 'foil' ? 'foil_cut' : 'sandwich_cut',
      targetId: recordId,
      targetLabel: `ตรวจรับรอง SO ${soNumber || '-'}`,
      changes: [
        sanitizeFieldDiff({
          field: 'verificationStatus',
          label: 'สถานะตรวจรับรอง',
          changeKind: 'update',
          oldValue: 'รอตรวจ',
          newValue: 'รับรองแล้ว',
          delta: null,
          unit: null,
        }),
      ],
    });

    if (committed) {
      showToast(`รับรองความถูกต้อง SO: ${soNumber} เรียบร้อยแล้ว`, 'success');
    } else {
      // queued (offline) — บันทึกในเครื่องแล้ว รอซิงค์ขึ้น Cloud
      showToast(`รับรองความถูกต้อง SO: ${soNumber} ในเครื่องแล้ว — รอสัญญาณเน็ตเพื่อซิงค์ขึ้น Cloud`, 'info');
    }
  };

  // Delete a roll
  const handleDeleteRoll = async (rollId: string) => {
    // เก็บม้วนเดิมไว้ย้อนกลับ — ของเดิมกลืน error แล้วขึ้นว่าลบสำเร็จเสมอ
    const previous = rollsRef.current.find((r) => r.id === rollId) ?? null;
    const rollLabel = previous ? `${previous.lotNumber} #${previous.rollNumber}` : rollId;

    // ย้อนกลับด้วย commitRolls เพื่อไม่ให้ทับการเปลี่ยนแปลงที่ listener ส่งมาระหว่าง await
    const reinsert = () => {
      if (!previous) return;
      commitRolls((prev) => (prev.some((r) => r.id === previous.id) ? prev : [previous, ...prev]));
    };

    commitRolls((prev) => prev.filter((r) => r.id !== rollId));

    const outcome = await trackCloudWrite(deleteFoilRollFromFirestore(rollId), undefined, (late) => {
      console.warn('Queued roll delete rejected later:', late.message);
      setSyncStatus('permission-denied');
      reinsert();
      showToast(`ลบม้วน ${rollLabel} ซิงค์ขึ้น Cloud ไม่สำเร็จ — ${describeWriteFailure(late)}`, 'error');
    });

    if (outcome.kind === 'committed') {
      setSyncStatus('connected');
      setLastSyncedTime(new Date().toLocaleTimeString('th-TH'));
      if (previous) {
        emitChangeLog({
          action: 'DELETE',
          module: 'foil_roll',
          targetId: rollId,
          targetLabel: formatFoilRollTargetLabel(previous),
          changes: buildFoilRollDeleteChanges(previous),
        });
      }
      showToast(`ลบม้วนฟอยล์ ${rollLabel} ออกจากรายการและ Cloud แล้ว`, 'success');
      return;
    }

    if (outcome.kind === 'queued') {
      // Delete is a plain write, so Firestore's outbox will push it when online.
      setSyncStatus('offline');
      if (previous) {
        emitChangeLog({
          action: 'DELETE',
          module: 'foil_roll',
          targetId: rollId,
          targetLabel: formatFoilRollTargetLabel(previous),
          changes: buildFoilRollDeleteChanges(previous),
        });
      }
      showToast(`ลบม้วน ${rollLabel} ในเครื่องแล้ว — รอสัญญาณเน็ตเพื่อซิงค์ขึ้น Cloud`, 'info');
      return;
    }

    // Terminal rejection: Cloud will never delete it, so keep the roll locally.
    console.warn('Delete roll from Firestore rejected permanently:', outcome.message);
    setSyncStatus('permission-denied');
    reinsert();
    showToast(`ลบม้วน ${rollLabel} ไม่สำเร็จ — ${describeWriteFailure(outcome)}`, 'error');
  };

  // Reconcile and fix a single roll's remaining stock based on authoritative SO cut slips
  const handleFixRoll = async (
    rollId: string,
    expectedRemaining: number,
    sumUsed?: number,
    sumNg?: number
  ) => {
    const prevRoll =
      rollsRef.current.find((r) => r.id === rollId) ??
      archivedRollsRef.current.find((r) => r.id === rollId) ??
      null;
    try {
      // The proposal from the integrity screen was computed from cached records.
      // Recompute from the full record set on Cloud so a partial cache cannot set
      // the roll to a wrong figure. Throws (no write) if Cloud cannot be read.
      const verified = await recomputeAdjustmentsFromServer([{
        rollId,
        expectedRemaining,
        sumUsed,
        sumNg,
      }]);
      const updated = await reconcileRollsInFirestore(verified);

      if (updated && updated.length > 0) {
        let realignedRoll: FoilRoll | null = null;
        const realignedById = new Map<string, StockCutRecord>();

        // STRICT: fixing the roll's aggregate remaining meters is not enough —
        // each individual ใบงาน (cut slip) still carries its own, possibly-wrong
        // remainingBefore/remainingAfter. Re-chain every cut record for this
        // roll too, so ใบงานที่ 1's "หลังตัด" always equals ใบงานที่ 2's "ก่อนตัด", etc.
        if (!updated[0].isZeroedOut) {
          const rollRecordIds = recordsRef.current.filter((r) => r.foilId === rollId).map((r) => r.id);
          if (rollRecordIds.length > 0) {
            try {
              const { updatedRoll: realignedRollRes, updatedRecords } = await realignRollCutChainInFirestore(rollId, rollRecordIds);
              realignedRoll = realignedRollRes;
              updatedRecords.forEach((r) => realignedById.set(r.id, r));
            } catch (realignErr) {
              console.warn('Notice: chain realign after single-roll fix failed:', realignErr);
            }
          }
        }

        // Functional commits so anything the listener delivered during the awaits
        // above is not clobbered by the render-time snapshot.
        const finalRoll = realignedRoll || updated[0];
        const isFinalRollActive =
          finalRoll.status !== 'depleted' &&
          !finalRoll.isZeroedOut &&
          Number(finalRoll.remainingMeters) > 0;
        if (isFinalRollActive) {
          commitRolls((prev) => {
            const exists = prev.some((r) => r.id === rollId);
            return exists ? prev.map((r) => (r.id === rollId ? finalRoll : r)) : [finalRoll, ...prev];
          });
          updateArchivedRollsState((prev) => prev.filter((r) => r.id !== rollId));
        } else {
          commitRolls((prev) => prev.filter((r) => r.id !== rollId));
          updateArchivedRollsState((prev) => {
            const exists = prev.some((r) => r.id === rollId);
            return exists ? prev.map((r) => (r.id === rollId ? finalRoll : r)) : [finalRoll, ...prev];
          });
        }
        setDetailRoll((prevDetail) => (prevDetail && prevDetail.id === rollId ? finalRoll : prevDetail));

        if (realignedById.size > 0) {
          commitRecords((prev) => prev.map((r) => realignedById.get(r.id) ?? r));
        }

        const fixDiffs = prevRoll ? buildFoilRollUpdateChanges(prevRoll, finalRoll) : [];
        emitChangeLog({
          action: 'ADJUST',
          module: 'integrity_fix',
          targetId: finalRoll.id,
          targetLabel: formatFoilRollTargetLabel(finalRoll),
          changes:
            fixDiffs.length > 0
              ? fixDiffs
              : [
                  sanitizeFieldDiff({
                    field: 'remainingMeters',
                    label: 'ปรับยอดคงเหลือตามใบตัด',
                    changeKind: 'update',
                    oldValue: prevRoll?.remainingMeters ?? null,
                    newValue: finalRoll.remainingMeters,
                    delta: prevRoll ? round2(finalRoll.remainingMeters - prevRoll.remainingMeters) : null,
                    unit: 'ม.',
                  }),
                ],
        });

        const nextRolls = rollsRef.current;
        const nextRecords = recordsRef.current;
        showToast(`ปรับปรุงยอดคงเหลือม้วนล็อต ${finalRoll.lotNumber} #${finalRoll.rollNumber} เป็น ${formatMeters(finalRoll.remainingMeters)} ม. สำเร็จ ✅`);
        const newIssues = checkStockIntegrity(nextRolls, nextRecords);
        setStockIntegrityIssues(newIssues);
      }
    } catch (err: any) {
      console.error('Failed to reconcile roll:', err);
      showToast(`ไม่สามารถปรับปรุงยอดได้: ${err?.message || err}`, 'info');
    }
  };

  // Separate cross-spec records attached to a roll back to their rightful matching rolls
  const handleSeparateCrossSpec = async (rollId: string) => {
    try {
      const combinedMap = new Map<string, FoilRoll>();
      [...rollsRef.current, ...archivedRollsRef.current].forEach((r) => {
        if (!combinedMap.has(r.id)) combinedMap.set(r.id, r);
      });
      const allKnownRolls = Array.from(combinedMap.values());

      const result = await separateCrossSpecRecordsInFirestore(rollId, allKnownRolls);

      if (result.separatedCount === 0) {
        if (result.unresolvedRecords.length > 0) {
          showToast(
            `พบใบตัดต่างหน้ากว้าง/ลาย ${result.unresolvedRecords.length} รายการ แต่ยังไม่พบม้วนปลายทางที่ตรงกัน (ล็อต + เบอร์ + หน้ากว้าง + ลาย)`,
            'error'
          );
        } else {
          showToast('ไม่พบใบตัดต่างหน้ากว้าง/ลายที่ปนอยู่ในม้วนนี้', 'info');
        }
        return;
      }

      const movedById = new Map(result.movedRecords.map((r) => [r.id, r]));
      if (movedById.size > 0) {
        commitRecords((prev) => prev.map((r) => movedById.get(r.id) ?? r));
      }

      const affectedIds = Array.from(new Set([rollId, ...result.targetRollIds]));
      for (const affectedId of affectedIds) {
        try {
          const serverRoll = await fetchFoilRollFromServer(affectedId);
          if (!serverRoll) continue;

          const serverRecs = await fetchCutRecordsForRollFromServer(affectedId, {
            lotNumber: serverRoll.lotNumber,
            rollNumber: serverRoll.rollNumber,
            width: serverRoll.width,
            pattern: serverRoll.pattern,
          });
          if (serverRecs.length > 0) {
            commitRecords((prev) => {
              const map = new Map(prev.map((r) => [r.id, r]));
              serverRecs.forEach((r) => map.set(r.id, r));
              return Array.from(map.values()).sort((a, b) =>
                (b.createdAt || '').localeCompare(a.createdAt || '')
              );
            });
          }

          if (!serverRoll.isZeroedOut) {
            try {
              const verified = await recomputeAdjustmentsFromServer([
                {
                  rollId: affectedId,
                  expectedRemaining: Number(serverRoll.remainingMeters || 0),
                  force: serverRoll.status === 'depleted' || Number(serverRoll.remainingMeters || 0) <= 0,
                },
              ]);
              await reconcileRollsInFirestore(verified);
            } catch (recErr) {
              console.warn(`Reconcile after cross-spec separation skipped for roll ${affectedId}:`, recErr);
            }

            if (serverRecs.length > 0) {
              try {
                const { updatedRecords } = await realignRollCutChainInFirestore(
                  affectedId,
                  serverRecs.map((r) => r.id)
                );
                if (updatedRecords.length > 0) {
                  const recMap = new Map(updatedRecords.map((r) => [r.id, r]));
                  commitRecords((prev) => prev.map((r) => recMap.get(r.id) ?? r));
                }
              } catch (chainErr) {
                console.warn(`Chain realign after cross-spec separation skipped for roll ${affectedId}:`, chainErr);
              }
            }
          }

          const freshAfter = (await fetchFoilRollFromServer(affectedId)) || serverRoll;
          const isActiveItem =
            freshAfter.status !== 'depleted' &&
            !freshAfter.isZeroedOut &&
            Number(freshAfter.remainingMeters) > 0;
          if (isActiveItem) {
            commitRolls((prev) => {
              const exists = prev.some((r) => r.id === affectedId);
              return exists ? prev.map((r) => (r.id === affectedId ? freshAfter : r)) : [freshAfter, ...prev];
            });
            updateArchivedRollsState((prev) => prev.filter((r) => r.id !== affectedId));
          } else {
            commitRolls((prev) => prev.filter((r) => r.id !== affectedId));
            updateArchivedRollsState((prev) => {
              const exists = prev.some((r) => r.id === affectedId);
              return exists ? prev.map((r) => (r.id === affectedId ? freshAfter : r)) : [freshAfter, ...prev];
            });
          }
          setDetailRoll((prevDetail) => (prevDetail && prevDetail.id === affectedId ? freshAfter : prevDetail));
        } catch (affectedErr) {
          console.warn(`Post-separation refresh error for roll ${affectedId}:`, affectedErr);
        }
      }

      if (selectedSODetailRecord && movedById.has(selectedSODetailRecord.id)) {
        setSelectedSODetailRecord(movedById.get(selectedSODetailRecord.id)!);
      }

      setStockIntegrityIssues(checkStockIntegrity(rollsRef.current, recordsRef.current));
      emitChangeLog({
        action: 'REALLOCATE',
        module: 'integrity_fix',
        targetId: rollId,
        targetLabel: `แยกใบตัดข้ามสเปก (${result.separatedCount} ใบ)`,
        changes: [
          sanitizeFieldDiff({
            field: 'separatedCount',
            label: 'จำนวนใบตัดที่ย้ายกลับม้วนถูกสเปก',
            changeKind: 'update',
            oldValue: 0,
            newValue: result.separatedCount,
            delta: result.separatedCount,
            unit: 'ใบ',
          }),
        ],
      });
      const unresolvedNote =
        result.unresolvedRecords.length > 0
          ? ` (ยังเหลือที่ไม่พบม้วนปลายทาง ${result.unresolvedRecords.length} รายการ)`
          : '';
      showToast(
        `แยกใบตัดข้ามหน้ากว้าง/ลาย ${result.separatedCount} รายการกลับม้วนที่ถูกต้องเรียบร้อยแล้ว ✅${unresolvedNote}`,
        'success'
      );
    } catch (err: any) {
      console.error('handleSeparateCrossSpec failed:', err);
      showToast(`ไม่สามารถแยกใบตัดข้ามสเปกได้: ${err?.message || err}`, 'error');
    }
  };

  // Reconcile and fix multiple rolls automatically with user consent
  const handleFixMultipleRolls = async (
    adjustments: Array<{ rollId: string; expectedRemaining: number; sumUsed: number; sumNg: number }>
  ) => {
    const prevRollsMap = new Map<string, FoilRoll>(
      [...rollsRef.current, ...archivedRollsRef.current].map((r) => [r.id, r])
    );
    try {
      const verified = await recomputeAdjustmentsFromServer(adjustments);
      const updated = await reconcileRollsInFirestore(verified);
      if (updated && updated.length > 0) {
        const updatedMap = new Map(updated.map((r) => [r.id, r]));
        const realignedRolls = new Map<string, FoilRoll>();
        const realignedRecords = new Map<string, StockCutRecord>();

        // STRICT: same as the single-roll fix — also re-chain every roll's own
        // cut records so ใบงานที่ 1, 2, 3... ก่อนตัด/หลังตัด stay continuous,
        // not just the roll-level total.
        for (const roll of updated) {
          if (roll.isZeroedOut) continue;
          const rollRecordIds = recordsRef.current.filter((r) => r.foilId === roll.id).map((r) => r.id);
          if (rollRecordIds.length === 0) continue;
          try {
            const { updatedRoll: realignedRoll, updatedRecords } = await realignRollCutChainInFirestore(roll.id, rollRecordIds);
            realignedRolls.set(realignedRoll.id, realignedRoll);
            updatedRecords.forEach((r) => realignedRecords.set(r.id, r));
          } catch (realignErr) {
            console.warn(`Notice: chain realign after bulk fix failed for roll ${roll.id}:`, realignErr);
          }
        }

        // Functional commits against the latest refs (the awaits above may have let
        // the realtime listener deliver newer records/rolls).
        commitRolls((prev) =>
          prev.map((r) => realignedRolls.get(r.id) ?? updatedMap.get(r.id) ?? r)
        );
        if (realignedRecords.size > 0) {
          commitRecords((prev) => prev.map((r) => realignedRecords.get(r.id) ?? r));
        }

        const batchDiffs = updated.slice(0, 20).map((u) => {
          const finalR = realignedRolls.get(u.id) ?? u;
          const oldR = prevRollsMap.get(u.id);
          return sanitizeFieldDiff({
            field: finalR.id,
            label: formatFoilRollTargetLabel(finalR),
            changeKind: 'update',
            oldValue: oldR?.remainingMeters ?? null,
            newValue: finalR.remainingMeters,
            delta: oldR ? round2(finalR.remainingMeters - oldR.remainingMeters) : null,
            unit: 'ม.',
          });
        });
        emitChangeLog({
          action: 'ADJUST',
          module: 'integrity_fix',
          targetId: `batch_${Date.now()}`,
          targetLabel: `ปรับปรุงยอดหลายม้วน (${updated.length} ม้วน)`,
          changes: batchDiffs,
        });

        const nextRolls = rollsRef.current;
        const nextRecords = recordsRef.current;
        showToast(`ปรับปรุงยอดคงเหลือตามใบตัด SO อัตโนมัติสำเร็จ ${updated.length} ม้วน เรียบร้อยแล้ว ✅`);
        const newIssues = checkStockIntegrity(nextRolls, nextRecords);
        setStockIntegrityIssues(newIssues);
      }
    } catch (err: any) {
      console.error('Failed to auto-reconcile multiple rolls:', err);
      showToast(`ไม่สามารถปรับปรุงยอดอัตโนมัติได้: ${err?.message || err}`, 'info');
    }
  };

  // Realign sequential cut chain for a specific roll in Firestore
  const handleRealignChain = async (
    rollId: string,
    recordIds: string[]
  ): Promise<{ updatedRecords: StockCutRecord[] }> => {
    const prevRoll =
      rollsRef.current.find((r) => r.id === rollId) ??
      archivedRollsRef.current.find((r) => r.id === rollId) ??
      null;
    try {
      const { updatedRoll, updatedRecords } = await realignRollCutChainInFirestore(rollId, recordIds);

      // Functional commits: the realign awaited a round trip, so the render-time
      // arrays may be missing changes the listener delivered in the meantime.
      const updatedMap = new Map(updatedRecords.map((r) => [r.id, r]));
      commitRolls((prev) => prev.map((r) => (r.id === updatedRoll.id ? updatedRoll : r)));
      commitRecords((prev) => {
        const mapped = prev.map((r) => (updatedMap.has(r.id) ? updatedMap.get(r.id)! : r));
        // ถ้ามี record จาก server ที่ไม่อยู่ใน state ให้เติมเข้าไป
        const have = new Set(mapped.map((r) => r.id));
        updatedRecords.forEach((r) => {
          if (!have.has(r.id)) {
            mapped.push(r);
            have.add(r.id);
          }
        });
        return mapped;
      });

      const nextRolls = rollsRef.current;
      const nextRecords = recordsRef.current;
      const { result: realignSnapshot } = createBackupSnapshot(nextRolls, nextRecords, 'realign_chain');

      const chainDiffs = prevRoll ? buildFoilRollUpdateChanges(prevRoll, updatedRoll) : [];
      emitChangeLog({
        action: 'ADJUST',
        module: 'integrity_fix',
        targetId: rollId,
        targetLabel: `จัดเรียงห่วงโซ่ ${formatFoilRollTargetLabel(updatedRoll)}`,
        changes:
          chainDiffs.length > 0
            ? chainDiffs
            : [
                sanitizeFieldDiff({
                  field: 'remainingMeters',
                  label: 'จัดเรียงห่วงโซ่คงเหลือใหม่',
                  changeKind: 'update',
                  oldValue: prevRoll?.remainingMeters ?? null,
                  newValue: updatedRoll.remainingMeters,
                  delta: prevRoll ? round2(updatedRoll.remainingMeters - prevRoll.remainingMeters) : null,
                  unit: 'ม.',
                }),
              ],
      });

      const newIssues = checkStockIntegrity(nextRolls, nextRecords);
      setStockIntegrityIssues(newIssues);

      const snapshotSuffix = realignSnapshot.ok
        ? ''
        : realignSnapshot.error === 'quota-exceeded'
          ? ' (เตือน: เก็บ Local Snapshot ไม่ได้ — พื้นที่จัดเก็บเต็ม)'
          : ' (เตือน: เก็บ Local Snapshot ไม่สำเร็จ)';

      showToast(
        `ปรับยอดก่อนตัด–หลังตัดของล็อต ${updatedRoll.lotNumber} #${updatedRoll.rollNumber} ให้ต่อเนื่องแล้ว (คงเหลือ ${formatMeters(updatedRoll.remainingMeters)} ม.)${snapshotSuffix}`,
        realignSnapshot.ok ? 'success' : 'info'
      );
      // คืนค่าให้ modal ประวัติม้วนอัปเดตตารางทันที (ไม่รอ snapshot)
      return { updatedRecords };
    } catch (err: any) {
      console.error('Failed to realign roll cut chain:', err);
      const raw = String(err?.message || err || '');
      const isPermission = /permission|insufficient/i.test(raw) || err?.code === 'permission-denied';
      showToast(
        isPermission
          ? 'ปรับยอดไม่สำเร็จ: สิทธิ์ Firestore ไม่พอ — ตรวจ Rules แล้ว Publish ใหม่'
          : `ไม่สามารถปรับยอดความต่อเนื่องได้: ${raw}`,
        'info'
      );
      throw err;
    }
  };

  // Reset to default sample
  const handleResetData = async () => {
    if (
      await confirmAction({
        title: 'รีเซ็ตข้อมูลทั้งหมด',
        message:
          'ข้อมูลสต๊อกทั้งหมดจะถูกลบและแทนที่ด้วยชุดตัวอย่างเริ่มต้นของโรงงาน\nระบบจะบันทึกจุดสำรองไว้ก่อนลบ\n\nต้องการดำเนินการต่อหรือไม่?',
        confirmLabel: 'รีเซ็ตข้อมูล',
      })
    ) {
      const { result: snapshotResult } = createBackupSnapshot(rolls, records, 'before_reset');
      const { rolls: initR, records: initC } = resetAllDataToDefault();
      setRolls(initR);
      setRecords(initC);
      // รีเซ็ตลบข้อมูลจริงทั้งชุด — ถ้าจุดสำรองบันทึกไม่ได้ ห้ามบอกว่า "บันทึกไว้แล้ว"
      if (snapshotResult.ok) {
        showToast('รีเซ็ตข้อมูลตัวอย่างเรียบร้อย (บันทึกจุดสำรองก่อนรีเซ็ตไว้แล้ว)', 'info');
      } else {
        showToast(
          'รีเซ็ตข้อมูลตัวอย่างเรียบร้อย แต่บันทึกจุดสำรองก่อนรีเซ็ตไม่สำเร็จ — ข้อมูลเดิมกู้คืนจาก Cloud ไม่ได้ กรุณาสำรองขึ้น D1 ทันที',
          'error'
        );
      }
    }
  };

  // Trigger quick cut from a specific roll
  const handleOpenCutForRoll = (rollId: string) => {
    setPreselectedRollId(rollId);
    setCutModalInitialMode('so');
    setIsCutModalOpen(true);
  };

  const handleSaveCycleCount = async (session: CycleCountSession, applyAdjustments: boolean) => {
    await saveCycleCountSession(session);
    if (applyAdjustments) {
      const toAdjust = session.lines
        .filter((l) => l.adjusted && Math.abs(l.variance) > 0.001)
        .map((l) => ({
          rollId: l.rollId,
          physicalCount: l.physicalCount,
          systemRemaining: l.systemRemaining,
          lotNumber: l.lotNumber,
          rollNumber: l.rollNumber,
          width: l.width,
          pattern: l.pattern,
          reason: l.reason,
          countedAt: l.countedAt,
        }));
      if (toAdjust.length > 0) {
        const { updatedRolls, createdRecords, conflicts, failures } = await applyCycleCountAdjustments(toAdjust, {
          period: session.period,
          countedBy: session.countedBy,
        });
        const unapplied = new Set<string>([
          ...conflicts.map((c) => c.rollId),
          ...failures.map((f) => f.rollId),
        ]);
        // เก็บ id ใบปรับยอดไว้ใน session เพื่อตอนลบประวัติจะคืนยอด + ลบใบนับสต๊อกได้
        // Merge with ids from earlier applies of the same session (overwriting lost
        // them), and always persist whatever WAS applied even if a later line
        // failed — otherwise those adjustments could never be undone from history.
        if (createdRecords.length > 0 || unapplied.size > 0) {
          const adjustmentRecordIds = Array.from(
            new Set([...(session.adjustmentRecordIds || []), ...createdRecords.map((r) => r.id)])
          );
          await saveCycleCountSession({
            ...session,
            // Lines that were not applied go back to "not adjusted" and the session
            // stays a draft, so the operator recounts them instead of believing
            // the roll was corrected.
            lines: session.lines.map((l) => (unapplied.has(l.rollId) ? { ...l, adjusted: false } : l)),
            status: unapplied.size > 0 ? 'draft' : session.status,
            completedAt: unapplied.size > 0 ? undefined : session.completedAt,
            adjustmentRecordIds,
            updatedAt: new Date().toISOString(),
          });
        }
        if (updatedRolls.length > 0) {
          setRolls((prev) => {
            const byId = new Map(prev.map((r) => [r.id, r]));
            updatedRolls.forEach((u) => {
              if (u.status === 'active' && u.remainingMeters > 0) {
                byId.set(u.id, u);
              } else {
                byId.delete(u.id);
              }
            });
            const next = Array.from(byId.values());
            saveStoredRolls(next);
            return next;
          });
          if (updatedRolls.some((u) => u.status === 'depleted' || u.remainingMeters <= 0)) {
            setArchiveLoaded(false);
          }
        }
        if (createdRecords.length > 0) {
          setRecords((prev) => {
            const byId = new Map(prev.map((r) => [r.id, r]));
            createdRecords.forEach((r) => byId.set(r.id, r));
            const merged = Array.from(byId.values()).sort((a, b) =>
              (b.createdAt || '').localeCompare(a.createdAt || '')
            );
            saveStoredCutRecords(merged);
            return merged;
          });

          const appliedLineSummaries = toAdjust
            .filter((l) => !unapplied.has(l.rollId))
            .map((l) => ({
              label: `${l.lotNumber} #${l.rollNumber} (${l.width} มม. · ${l.pattern})`,
              systemRemaining: l.systemRemaining,
              physicalCount: l.physicalCount,
              variance: round2(l.physicalCount - l.systemRemaining),
            }));
          emitChangeLog({
            action: 'ADJUST',
            module: 'cycle_count',
            targetId: session.id,
            targetLabel: `ตรวจนับสต๊อกงวด ${session.period}`,
            actorName: session.countedBy,
            changes: buildCycleCountChanges(session, createdRecords.length, appliedLineSummaries),
          });
        }

        if (conflicts.length > 0 || failures.length > 0) {
          const label = (id: string) => {
            const r = rolls.find((x) => x.id === id);
            return r ? `${r.lotNumber} #${r.rollNumber}` : id;
          };
          const lines = [
            ...conflicts.map((c) =>
              c.reason === 'cut_after_count'
                ? `${label(c.rollId)} — มีการตัดสต๊อกหลังจากนับ ยอดนับจริงจึงไม่ตรงกับม้วนแล้ว`
                : `${label(c.rollId)} — ยอดบน Cloud เปลี่ยนไปแล้ว (นับเทียบกับ ${c.countedAgainst} ม. แต่ตอนนี้เหลือ ${c.serverRemaining} ม.)`
            ),
            ...failures.map((f) => `${label(f.rollId)} — ${f.message}`),
          ];
          setErrorAlert({
            isOpen: true,
            title: `ปรับยอดจากนับสต๊อกไม่ครบ (${unapplied.size} ม้วนยังไม่ถูกปรับ)`,
            message: `ปรับสำเร็จ ${createdRecords.length} ม้วน ส่วนม้วนต่อไปนี้ไม่ได้ปรับ และไม่มีการเปลี่ยนยอด — งวดนี้ยังเป็นแบบร่าง กรุณานับใหม่`,
            detail: lines.join('\n'),
          });
          playFeedback('error');
        }
      }
    }
  };

  /** ลบประวัติ Cycle Count แล้วคืนยอดม้วน + ลบใบนับสต๊อก */
  const handleDeleteCycleCountSession = async (session: CycleCountSession) => {
    const { restoredRolls, deletedRecordIds } = await deleteCycleCountSession(session);
    if (restoredRolls.length > 0) {
      setRolls((prev) => {
        const byId = new Map(prev.map((r) => [r.id, r]));
        restoredRolls.forEach((u) => {
          if (u.status === 'active' && u.remainingMeters > 0) {
            byId.set(u.id, u);
          } else if (u.remainingMeters <= 0) {
            byId.delete(u.id);
          } else {
            byId.set(u.id, u);
          }
        });
        const next = Array.from(byId.values());
        saveStoredRolls(next);
        return next;
      });
    }
    if (deletedRecordIds.length > 0) {
      setRecords((prev) => {
        const next = prev.filter((r) => !deletedRecordIds.includes(r.id));
        saveStoredCutRecords(next);
        return next;
      });
    }
    emitChangeLog({
      action: 'DELETE',
      module: 'cycle_count',
      targetId: session.id,
      targetLabel: `ลบงวดตรวจนับสต๊อก ${session.period}`,
      changes: buildDeleteDiffs([
        { field: 'period', label: 'งวดตรวจนับ', value: session.period },
        { field: 'deletedRecordIds', label: 'ใบปรับยอดที่ลบคืน', value: deletedRecordIds.length, unit: 'ใบ' },
        { field: 'restoredRolls', label: 'ม้วนที่คืนยอด', value: restoredRolls.length, unit: 'ม้วน' },
      ]),
    });
  };

  // Aggregate metrics
  const totalRemainingMeters = rolls.reduce((sum, r) => sum + r.remainingMeters, 0);
  const activeRollsCount = rolls.filter((r) => r.remainingMeters > 0).length;

  return (
    <div className="min-h-screen bg-[#F4F6F9] text-slate-900 flex flex-col antialiased selection:bg-amber-200">
      {/* แถบเตือนโหมดทดลอง — แสดงเฉพาะเมื่อเปิดโหมดทดลองบนเครื่องนี้ */}
      <SandboxBanner />

      {/* External update banner: another device changed data — offer a reload
          so this device doesn't keep working on a stale page. */}
      {externalUpdateAvailable && (
        <div className="sticky top-0 z-[60] bg-blue-700 text-white px-4 py-2.5 flex items-center justify-center gap-3 text-xs sm:text-sm font-medium shadow-md animate-in slide-in-from-top duration-200">
          <span className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-amber-400 animate-ping shrink-0" />
            <span>🔄 มีการตัดสต๊อก/อัปเดตข้อมูลใหม่จากเครื่องอื่น (ดึงอ่านค่า Realtime เรียบร้อยแล้ว)</span>
          </span>
          <button
            onClick={() => {
              try {
                sessionStorage.setItem('scrfoil_active_tab', activeTab);
              } catch {}
              window.location.reload();
            }}
            className="bg-white text-blue-800 font-bold px-3 py-1 rounded-lg hover:bg-blue-50 transition-all text-xs shrink-0 shadow-xs cursor-pointer active:scale-95"
          >
            รีโหลดหน้านี้ ({activeTab === 'dashboard' ? 'แดชบอร์ด' : activeTab === 'rolls' ? 'ม้วนฟอยล์' : activeTab === 'history' ? 'ประวัติ' : 'ตั้งค่า'})
          </button>
          <button
            onClick={() => setExternalUpdateAvailable(false)}
            className="text-blue-200 hover:text-white shrink-0 p-1 cursor-pointer transition-colors"
            title="ปิดข้อความแจ้งเตือน"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Toast Notification */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[90] w-[min(94vw,32rem)] animate-in fade-in slide-in-from-bottom-4 duration-200"
        >
          <div
            className={`px-4 py-3 rounded-2xl shadow-2xl border text-sm font-medium flex items-center gap-2.5 ${
              toastMessage.type === 'success'
                ? 'bg-emerald-600 text-white border-emerald-500'
                : toastMessage.type === 'error'
                  ? 'bg-rose-600 text-white border-rose-500'
                  : 'bg-white text-slate-800 border-slate-200'
            }`}
          >
            {toastMessage.type === 'success' ? (
              <CheckCircle2 className="w-5 h-5 text-white shrink-0" />
            ) : toastMessage.type === 'error' ? (
              <AlertTriangle className="w-5 h-5 text-white shrink-0" />
            ) : (
              <AlertCircle className="w-5 h-5 text-slate-500 shrink-0" />
            )}
            <span className="flex-1 leading-snug">{toastMessage.text}</span>
            {toastMessage.action && (
              <button
                type="button"
                onClick={() => {
                  const act = toastMessage.action;
                  if (toastTimerRef.current) {
                    clearTimeout(toastTimerRef.current);
                    toastTimerRef.current = null;
                  }
                  setToastMessage(null);
                  act?.onClick();
                }}
                className={`shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-bold transition-all active:scale-95 cursor-pointer shadow-xs ${
                  toastMessage.type === 'info'
                    ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                    : 'bg-white text-slate-900 hover:bg-slate-100'
                }`}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{toastMessage.action.label}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (toastTimerRef.current) {
                  clearTimeout(toastTimerRef.current);
                  toastTimerRef.current = null;
                }
                setToastMessage(null);
              }}
              className={`shrink-0 p-1 rounded-lg transition-colors cursor-pointer ${
                toastMessage.type === 'info'
                  ? 'hover:bg-slate-100 text-slate-500'
                  : 'hover:bg-white/15 text-white/90'
              }`}
              aria-label="ปิด"
              title="ปิด"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Firebase Central Cloud Sync Bar */}
      <FirebaseSyncBar
        syncStatus={syncStatus}
        lastSyncedTime={lastSyncedTime}
        onManualSaveToCloud={handleManualSaveToCloud}
        onManualFetchFromCloud={handleManualFetchFromCloud}
        isSaving={isSavingToCloud}
        isFetching={isFetchingFromCloud}
        rollsCount={rolls.length}
        recordsCount={records.length}
        projectId={firebaseConfig.projectId}
        isManagedTarget={activeTarget === 'managed'}
        isCached={isCached}
        onOpenRulesModal={() => setIsRulesModalOpen(true)}
        onSwitchCloud={handleSwitchCloud}
        onNavigateToSettings={() => setActiveTab('settings')}
      />

      {/* Navigation Header */}
      <Navbar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        onOpenAddModal={() => requireEditorPermission(() => setIsAddModalOpen(true))}
        onOpenCutModal={(mode = 'so') => {
          requireEditorPermission(() => {
            setPreselectedRollId(null);
            setCutModalInitialMode(mode);
            setIsCutModalOpen(true);
          });
        }}
        onOpenPuSandwichModal={() => requireEditorPermission(() => {
          // Clear any record left over from a previous edit so this button always
          // opens an empty form instead of silently overwriting that record.
          setEditingPuSandwich(null);
          setIsPuSandwichModalOpen(true);
        })}
        puSandwichCount={puSandwichRecords.length}
        totalRemainingMeters={totalRemainingMeters}
        activeRollsCount={activeRollsCount}
        onResetData={() => requireEditorPermission(handleResetData)}
        onExportRolls={() => exportRollsToCSV(rolls)}
        onExportHistory={() => exportCutRecordsToCSV(records)}
        hasPermissionNotice={syncStatus === 'permission-denied'}
        userMode={userMode}
        onUnlockEditor={() => requireEditorPermission(() => {})}
        onLockVisitor={handleLockToVisitor}
        onOpenSOAudit={() => handleOpenSOAudit()}
        soBugCount={soBugCount}
        currentUserEmail={currentUserEmail}
        onSignOut={handleSignOut}
        onOpenExcelExport={() => setIsExcelExportOpen(true)}
        onOpenChemicalCSVExport={() => setIsChemicalCSVOpen(true)}
        onOpenFullstackHub={() => setIsFullstackModalOpen(true)}
        isOnline={isOnline}
        pendingCutCount={pendingCutCount}
        onOpenOfflineQueue={() => setIsOfflineQueueModalOpen(true)}
      />

      {(pendingCutCount > 0 || pendingRecordEditCount > 0) && (
        <div
          role="status"
          className="bg-amber-100 border-b border-amber-300 text-amber-900 text-sm px-4 py-2 flex flex-wrap items-center justify-between gap-2"
        >
          <span className="flex-1 min-w-[240px]">
            {pendingCutCount > 0 &&
              `⚠️ มีรายการตัดสต๊อก ${pendingCutCount} รายการที่ยังไม่ขึ้น Cloud — ยอดบนเครื่องอื่นยังไม่เปลี่ยน ระบบจะส่งให้อัตโนมัติเมื่อมีสัญญาณ`}
            {pendingCutCount > 0 && pendingRecordEditCount > 0 && ' · '}
            {pendingRecordEditCount > 0 &&
              `มีใบแก้ไข SO ${pendingRecordEditCount} รายการที่ยังไม่ขึ้น Cloud — ระบบจะส่งให้อัตโนมัติเมื่อมีสัญญาณ`}
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setIsOfflineQueueModalOpen(true)}
              className="px-3 py-1 rounded-lg bg-white border border-amber-300 text-amber-900 text-xs font-bold hover:bg-amber-50 cursor-pointer shadow-xs transition-colors"
            >
              ดูรายการค้างส่ง
            </button>
            <button
              type="button"
              onClick={() => {
                void flushPendingCuts();
                void flushPendingRecordEdits();
              }}
              className="px-3 py-1 rounded-lg bg-amber-600 text-white text-xs font-bold hover:bg-amber-700 cursor-pointer shadow-xs transition-colors"
            >
              ส่งขึ้น Cloud ตอนนี้
            </button>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 py-3 sm:py-5 pb-20 md:pb-8">
        {activeTab === 'dashboard' && (
          <DashboardOverview
            rolls={rolls}
            records={records}
            puRecords={puSandwichRecords}
            archivedRolls={archivedRolls}
            archiveLoaded={archiveLoaded}
            onLoadArchive={async () => {
              if (isLoadingArchive || (archiveLoaded && archivedRolls.length > 0)) return;
              setIsLoadingArchive(true);
              try {
                const archived = await fetchArchivedFoilRolls();
                setArchivedRolls(archived);
                setArchiveLoaded(true);
              } catch (err) {
                console.warn('Dashboard archive load:', err);
              } finally {
                setIsLoadingArchive(false);
              }
            }}
            onOpenCutModal={(rollId) => {
              requireEditorPermission(() => {
                setPreselectedRollId(rollId || null);
                setCutModalInitialMode('so');
                setIsCutModalOpen(true);
              });
            }}
            onOpenAddModal={() => requireEditorPermission(() => setIsAddModalOpen(true))}
            onOpenPuSandwichModal={() => requireEditorPermission(() => {
              setEditingPuSandwich(null);
              setIsPuSandwichModalOpen(true);
            })}
            onOpenDailyFlow={() => setIsDailyFlowOpen(true)}
            onViewAllRolls={() => setActiveTab('rolls')}
            onViewAllHistory={(category) => {
              setHistoryInitialCategory(category || 'all');
              setActiveTab('history');
            }}
            onOpenMonthlySummary={(scope) => {
              setMonthlySummaryScope(scope || 'all');
              setIsMonthlySummaryOpen(true);
            }}
            onOpenCycleCount={() => requireEditorPermission(() => setIsCycleCountOpen(true))}
            onOpenBatchImport={() => requireEditorPermission(() => setIsBatchImportOpen(true))}
            onDoubleBackup={handleDoubleBackup}
            isDoubleBackingUp={isDoubleBackingUp}
            lastDoubleBackupTime={lastDoubleBackupTime}
            showToast={showToast}
            onOpenExcelExport={() => setIsExcelExportOpen(true)}
            onOpenChemicalCSVExport={() => setIsChemicalCSVOpen(true)}
          />
        )}

        {activeTab === 'rolls' && (
          <FoilRollTable
            rolls={rolls}
            records={records}
            archivedRolls={archivedRolls}
            archiveLoaded={archiveLoaded}
            isLoadingArchive={isLoadingArchive}
            onLoadArchive={async () => {
              if (isLoadingArchive) return;
              setIsLoadingArchive(true);
              try {
                const archived = await fetchArchivedFoilRolls();
                setArchivedRolls(archived);
                setArchiveLoaded(true);
                showToast(`โหลดคลังข้อมูลเก่าแล้ว ${archived.length} ม้วน`, 'info');
              } catch (err: any) {
                showToast(err?.message || 'โหลดคลังข้อมูลเก่าไม่สำเร็จ', 'info');
              } finally {
                setIsLoadingArchive(false);
              }
            }}
            onOpenCutModal={(rollId) => requireEditorPermission(() => handleOpenCutForRoll(rollId))}
            onOpenAddModal={() => requireEditorPermission(() => setIsAddModalOpen(true))}
            onViewRollHistory={(roll) => handleOpenRollHistory(roll)}
            onDeleteRoll={(rollId) => requireEditorPermission(() => handleDeleteRoll(rollId))}
            onExportRolls={() => exportRollsToCSV(rolls)}
            onToggleZeroOut={(rollId, zeroOut) => requireEditorPermission(() => handleToggleZeroOut(rollId, zeroOut))}
            onOpenBatchImport={() => requireEditorPermission(() => setIsBatchImportOpen(true))}
            onUpdateRoll={(updatedRoll) => requireEditorPermission(() => handleUpdateRoll(updatedRoll))}
            onEditRoll={(roll) => requireEditorPermission(() => handleOpenEditRoll(roll))}
            userMode={userMode}
            onRequestUnlock={() => requireEditorPermission(() => {})}
          />
        )}

        {activeTab === 'history' && (
          <CuttingHistoryTable
            records={records}
            rolls={[...rolls, ...archivedRolls]}
            puRecords={puSandwichRecords}
            initialCategory={historyInitialCategory}
            onDeleteRecord={(recId) => requireEditorPermission(() => {
              handleDeleteRecord(recId).catch(() => {});
            })}
            onEditRecord={(rec) =>
              requireEditorPermission(() => setEditingCutRecord(rec))
            }
            onDeleteSandwichRecord={(recId) => requireEditorPermission(() => handleDeletePuSandwichCut(recId))}
            onEditSandwichRecord={(rec) => requireEditorPermission(() => {
              setEditingPuSandwich(rec);
              setIsPuSandwichModalOpen(true);
            })}
            onOpenCutModal={() => {
              requireEditorPermission(() => {
                setPreselectedRollId(null);
                setCutModalInitialMode('so');
                setIsCutModalOpen(true);
              });
            }}
            onOpenPuSandwichModal={() => requireEditorPermission(() => {
              setEditingPuSandwich(null);
              setIsPuSandwichModalOpen(true);
            })}
            userMode={userMode}
            accountRole={accountRole}
            onRequestUnlock={(action) => requireEditorPermission(typeof action === 'function' ? action : () => {})}
            auditLogs={soAuditLogs}
            onVerifyRecord={(rec) => {
              void handleVerifyRecord('foil', rec.id, rec.soNumber, {
                lotNumber: rec.lotNumber,
                rollNumber: rec.rollNumber,
                pattern: rec.pattern,
              });
            }}
            onConfirmProduction={handleConfirmProduction}
            onReallocateRoll={(rec) => setReallocatingRecord(rec)}
            onCancelProduction={(rec) => setCancellingRecord(rec)}
            onFixRoll={handleFixRoll}
            onSeparateCrossSpec={handleSeparateCrossSpec}
            onNavigateToAuditHub={() => setActiveTab('audit')}
          />
        )}

        {activeTab === 'audit' && (
          <SOReservationHubView
            rolls={[...rolls, ...archivedRolls]}
            records={records}
            onOpenCutModal={(rollId) => {
              requireEditorPermission(() => {
                setPreselectedRollId(rollId || null);
                setCutModalInitialMode('so');
                setIsCutModalOpen(true);
              });
            }}
            onConfirmProduction={handleConfirmProduction}
            onOpenReallocateModal={(rec) => setReallocatingRecord(rec)}
            onOpenCancelModal={(rec) => setCancellingRecord(rec)}
            onViewSODetail={(rec) => setSelectedSODetailRecord(rec)}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsBackupView
            rolls={rolls}
            records={records}
            syncStatus={syncStatus}
            lastSyncedTime={lastSyncedTime}
            projectId={firebaseConfig.projectId}
            isManagedTarget={activeTarget === 'managed'}
            onSwitchCloud={handleSwitchCloud}
            onManualSaveToCloud={async () => {
              requireEditorPermission(handleManualSaveToCloud);
            }}
            onManualFetchFromCloud={handleManualFetchFromCloud}
            onRestoreData={(newRolls, newRecords) => {
              requireEditorPermission(() => {
                void (async () => {
                  // กู้คืนในเครื่องก่อน แล้วถามว่าจะอัปโหลดขึ้น Cloud ด้วยไหม
                  // มิฉะนั้น listener จะซิงค์ข้อมูลเก่าจาก Cloud กลับมาทับการกู้คืนในไม่ช้า
                  updateRollsState(newRolls);
                  updateRecordsState(newRecords);

                  const ok = await confirmAction({
                    title: 'กู้คืนข้อมูล',
                    message:
                      'กู้คืนข้อมูลในเครื่องแล้ว ต้องการอัปโหลดขึ้น Cloud เพื่อให้ทุกเครื่องเห็นและไม่ถูกทับกลับหรือไม่?',
                    confirmLabel: 'อัปโหลดขึ้น Cloud',
                    tone: 'primary',
                  });

                  if (!ok) {
                    showToast(
                      'กู้คืนข้อมูลในเครื่องแล้ว (ไม่ได้อัปโหลดขึ้น Cloud) — ข้อมูลอาจถูกทับกลับเมื่อซิงค์จาก Cloud',
                      'info'
                    );
                    return;
                  }

                  try {
                    const result = await uploadAllToFirestore(newRolls, newRecords);
                    const protectNote =
                      result.rollsStockProtected > 0
                        ? ` · คงยอดสต๊อกตาม Cloud ${result.rollsStockProtected} ม้วน`
                        : '';
                    const skipNote =
                      result.recordsSkippedExisting > 0
                        ? ` · ข้ามใบตัดที่มีอยู่แล้ว ${result.recordsSkippedExisting} ใบ`
                        : '';
                    showToast(
                      `อัปโหลดข้อมูลที่กู้คืนขึ้น Cloud สำเร็จ (${result.rollsUploaded} ม้วน / ${result.recordsUploaded} รายการ)${protectNote}${skipNote}`,
                      'success'
                    );
                  } catch (err: any) {
                    showToast(
                      `อัปโหลดข้อมูลที่กู้คืนขึ้น Cloud ไม่สำเร็จ — ${err?.message || err} · ข้อมูลที่กู้คืนอยู่ในเครื่องนี้เท่านั้น`,
                      'error'
                    );
                  }
                })();
              });
            }}
            onResetData={() => requireEditorPermission(handleResetData)}
            showToast={showToast}
            userMode={userMode}
            onRequestUnlock={() => requireEditorPermission(() => {})}
            onDoubleBackup={() => requireEditorPermission(handleDoubleBackup)}
            isDoubleBackingUp={isDoubleBackingUp}
            lastDoubleBackupTime={lastDoubleBackupTime}
            onFetchFullHistory={handleFetchFullHistoryFromCloud}
            isFetchingFullHistory={isFetchingFullHistory}
            isCached={isCached}
            onRunIntegrityCheck={() => requireEditorPermission(() => runIntegrityCheck(true))}
            isRunningIntegrityCheck={isRunningIntegrityCheck}
            integrityCheckState={getCheckState()}
            onOpenSOAudit={() => handleOpenSOAudit()}
            onOpenCycleCount={() => requireEditorPermission(() => setIsCycleCountOpen(true))}
            onOpenCycleCountHistory={() => setIsCycleCountHistoryOpen(true)}
            onOpenExcelExport={() => setIsExcelExportOpen(true)}
            onOpenFullstackHub={() => setIsFullstackModalOpen(true)}
            onApplyFullstackData={(data) => {
              if (data.rolls) updateRollsState(data.rolls);
              if (data.cutRecords) updateRecordsState(data.cutRecords);
              if (data.puSandwichCuts) {
                setPuSandwichRecords(data.puSandwichCuts);
                saveStoredPuSandwichRecords(data.puSandwichCuts);
              }
            }}
            currentUserEmail={effectiveEmail}
            accountRole={accountRole}
            changeLogs={changeLogs}
            isLoadingChangeLogs={isLoadingChangeLogs}
            pendingChangeLogCount={pendingChangeLogCount}
            onFlushChangeLogs={handleFlushChangeLogs}
            staffRoles={staffRoles}
            onSaveStaffRole={handleSaveStaffRole}
            onDeleteStaffRole={handleDeleteStaffRole}
            rbacRulesNeeded={rbacRulesNeeded}
            onOpenFirebaseRules={() => setIsRulesModalOpen(true)}
          />
        )}
      </main>

      {/* Footer */}
      <footer className="border-t border-slate-200 bg-white py-4 mt-auto">
        <div className="max-w-7xl mx-auto px-4 text-center text-xs text-slate-500 flex flex-col sm:flex-row items-center justify-between gap-2 font-mono">
          <div>
            หลังคาเย็นสยาม (ร่มเกล้า) • ระบบตัดสต๊อกฟอยล์ โดย นอต
          </div>
          <div className="flex items-center gap-2">
            <span>รองรับคำสั่งซื้อรูปแบบ <strong className="text-amber-700">soxxyyzzz</strong> และตัดไม่ใช้ SO</span>
            <span className="text-slate-300">•</span>
            <span>Realtime Cloud Sync</span>
          </div>
        </div>
      </footer>

      {/* Modals */}
      <AddFoilModal
        isOpen={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
        onAddFoil={handleAddFoil}
        onAddMultipleFoils={handleAddMultipleFoils}
        existingRolls={[...rolls, ...archivedRolls]}
      />

      <PuSandwichModal
        isOpen={isPuSandwichModalOpen}
        onClose={() => {
          setIsPuSandwichModalOpen(false);
          setEditingPuSandwich(null);
        }}
        editingRecord={editingPuSandwich}
        records={puSandwichRecords}
        currentUserEmail={effectiveEmail}
        staffRoles={staffRoles}
        onSaveCut={handleSavePuSandwichCut}
        onSaveBatch={handleSavePuSandwichBatch}
        onDeleteRecord={(recId) => requireEditorPermission(() => handleDeletePuSandwichCut(recId))}
      />

      <CutStockModal
        isOpen={isCutModalOpen}
        onClose={() => {
          setIsCutModalOpen(false);
          setPreselectedRollId(null);
        }}
        availableRolls={rolls}
        existingRecords={records}
        preselectedRollId={preselectedRollId}
        initialCutMode={cutModalInitialMode}
        currentUserEmail={effectiveEmail}
        staffRoles={staffRoles}
        onConfirmCut={handleConfirmCut}
        onConfirmCutBatch={handleConfirmCutBatch}
        onRollRefreshed={(fresh) => {
          setRolls((prev) => {
            const next = prev.map((r) => (r.id === fresh.id ? { ...r, ...fresh } : r));
            saveStoredRolls(next);
            return next;
          });
        }}
        onOpenOfflineQueue={() => setIsOfflineQueueModalOpen(true)}
      />

      {/* Offline Queue Inspector Modal */}
      <OfflineQueueModal
        isOpen={isOfflineQueueModalOpen}
        onClose={() => setIsOfflineQueueModalOpen(false)}
        isOnline={isOnline}
        onFlushPendingCuts={flushPendingCuts}
        onCancelPendingCut={handleCancelPendingCut}
        onCancelPendingRecordEdit={handleCancelPendingRecordEdit}
        rolls={[...rolls, ...archivedRolls]}
      />

      {/* Daily Production Flow Modal (กดจากแดชบอร์ดแล้วแสดงเป็นป๊อปอัพ) */}
      {isDailyFlowOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-slate-950/75 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 max-w-5xl w-full max-h-[92dvh] flex flex-col overflow-hidden animate-in zoom-in-95">
            <div className="px-5 py-3.5 bg-gradient-to-r from-slate-950 via-slate-900 to-slate-900 text-white flex items-center justify-between shrink-0 border-b border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-amber-400 text-slate-950 flex items-center justify-center font-bold">
                  <Workflow className="w-4 h-4 stroke-[2.4]" />
                </div>
                <div>
                  <h3 className="text-base font-bold">ผังการผลิตรายวัน (Daily Production Flow)</h3>
                  <p className="text-[11px] text-slate-300">ติดตามยอดผลิตจริง, แผนลำดับตัด SO และสัดส่วนฟอยล์ vs PU แซนวิช</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsDailyFlowOpen(false)}
                className="p-1.5 rounded-xl hover:bg-white/10 text-slate-400 hover:text-white transition-colors cursor-pointer"
                title="ปิดหน้าต่างผังผลิตรายวัน"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3 sm:p-5">
              <DailyProductionFlow
                records={records}
                rolls={rolls}
                puRecords={puSandwichRecords}
                onOpenCutModal={() => {
                  setIsDailyFlowOpen(false);
                  requireEditorPermission(() => {
                    setPreselectedRollId(null);
                    setCutModalInitialMode('so');
                    setIsCutModalOpen(true);
                  });
                }}
                showToast={(msg, type) =>
                  showToast(msg, type === 'error' ? 'error' : type === 'info' ? 'info' : 'success')
                }
              />
            </div>
          </div>
        </div>
      )}

      {/* Edit existing SO cut record */}
      <EditSOCutModal
        isOpen={Boolean(editingCutRecord)}
        onClose={() => setEditingCutRecord(null)}
        record={editingCutRecord}
        roll={
          editingCutRecord
            ? [...rolls, ...archivedRolls].find((r) => r.id === editingCutRecord.foilId) || null
            : null
        }
        onSave={handleUpdateCutRecord}
      />

      {/* Comprehensive Roll Usage History Modal */}
      {detailRoll && (
        <RollUsageHistoryModal
          roll={[...rolls, ...archivedRolls].find((r) => r.id === detailRoll.id) || detailRoll}
          records={records}
          onClose={() => setDetailRoll(null)}
          onOpenCutForThisRoll={handleOpenCutForRoll}
          onEditRoll={(roll) => requireEditorPermission(() => handleOpenEditRoll(roll))}
          onEditCutRecord={(rec) => requireEditorPermission(() => setEditingCutRecord(rec))}
          onFixRoll={handleFixRoll}
          onRealignChain={handleRealignChain}
          onSeparateCrossSpec={handleSeparateCrossSpec}
          onToggleZeroOut={(rollId, zeroOut) => requireEditorPermission(() => handleToggleZeroOut(rollId, zeroOut))}
          canEdit={userMode === 'editor'}
          accountRole={accountRole}
          onReallocateRoll={(rec) => setReallocatingRecord(rec)}
          onOpenFullAudit={(rollId) => handleOpenSOAudit(rollId)}
        />
      )}

      {/* Edit Foil Roll Modal */}
      {editingRoll && (
        <EditFoilModal
          isOpen={Boolean(editingRoll)}
          roll={[...rolls, ...archivedRolls].find((r) => r.id === editingRoll.id) || editingRoll}
          records={records}
          onClose={() => setEditingRoll(null)}
          onSave={handleUpdateRoll}
        />
      )}

      {/* Monthly Summary Report Modal */}
      <MonthlySummaryModal
        isOpen={isMonthlySummaryOpen}
        onClose={() => setIsMonthlySummaryOpen(false)}
        rolls={rolls}
        records={records}
        sandwichRecords={puSandwichRecords}
        initialScope={monthlySummaryScope}
        onOpenRollHistory={(rollId) => {
          const target = [...rolls, ...archivedRolls].find((r) => r.id === rollId);
          if (target) {
            setIsMonthlySummaryOpen(false);
            handleOpenRollHistory(target);
          }
        }}
      />

      {/* Excel Professional Export Modal for Accounting and Purchasing */}
      <ExcelExportModal
        isOpen={isExcelExportOpen}
        onClose={() => setIsExcelExportOpen(false)}
        rolls={[...rolls, ...archivedRolls]}
        records={records}
        puRecords={puSandwichRecords}
      />

      {/* Standalone Chemical Stock CSV Export Modal (separate from Excel) */}
      <ChemicalStockCSVModal
        isOpen={isChemicalCSVOpen}
        onClose={() => setIsChemicalCSVOpen(false)}
        records={records}
        puRecords={puSandwichRecords}
        showToast={(msg, type) =>
          showToast(msg, type === 'error' ? 'error' : type === 'info' ? 'info' : 'success')
        }
      />

      {/* Full-Stack Data Hub Modal */}
      <FullstackDataHubModal
        isOpen={isFullstackModalOpen}
        onClose={() => setIsFullstackModalOpen(false)}
        rolls={rolls}
        cutRecords={records}
        puRecords={puSandwichRecords}
        onApplyData={(data) => {
          if (data.rolls) updateRollsState(data.rolls);
          if (data.cutRecords) updateRecordsState(data.cutRecords);
          if (data.puSandwichCuts) {
            setPuSandwichRecords(data.puSandwichCuts);
            saveStoredPuSandwichRecords(data.puSandwichCuts);
          }
        }}
        onSyncComplete={(data) => {
          showToast(`ซิงค์ข้อมูลกับ Backend สำเร็จ (${data?.serverCounts?.rolls ?? 0} ม้วน, ${data?.serverCounts?.cutRecords ?? 0} รายการตัด)`, 'success');
        }}
      />

      {/* Batch Import SO Modal */}
      <SOBatchImportModal
        isOpen={isBatchImportOpen}
        onClose={() => setIsBatchImportOpen(false)}
        rolls={rolls}
        onConfirmBatchCut={handleConfirmCutBatch}
      />

      {/* Global Error Alert Modal */}
      {errorAlert.isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-xs animate-in fade-in">
          <div 
            id="modal-global-error"
            className="bg-white rounded-2xl shadow-2xl border border-rose-200 max-w-md w-full overflow-hidden p-6 space-y-4 animate-in zoom-in-95 duration-150"
          >
            <div className="flex items-start gap-3.5">
              <div className="w-12 h-12 rounded-xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                <AlertCircle className="w-6 h-6 stroke-[2.5]" />
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="text-base font-bold text-slate-900 leading-tight">
                  {errorAlert.title}
                </h3>
                <p className="text-sm font-semibold text-rose-600 mt-1">
                  {errorAlert.message}
                </p>
                {errorAlert.detail && (
                  <p className="text-xs text-slate-600 mt-2 leading-relaxed bg-slate-50 p-2.5 rounded-lg border border-slate-100">
                    {errorAlert.detail}
                  </p>
                )}
              </div>
            </div>

            <div className="pt-2 flex justify-end">
              <button
                type="button"
                onClick={() => setErrorAlert({ isOpen: false, title: '', message: '', detail: '' })}
                className="px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs shadow-xs transition-colors cursor-pointer"
              >
                รับทราบ / ตกลง
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Stock Integrity Auto-Reconciliation Modal */}
      {showIntegrityModal && stockIntegrityIssues && (
        <IntegrityCheckModal
          isOpen={showIntegrityModal}
          onClose={() => setShowIntegrityModal(false)}
          mismatches={stockIntegrityIssues}
          checkedAt={getCheckState().lastCheckedAt || new Date().toISOString()}
          onFixRoll={handleFixRoll}
          onFixMultipleRolls={handleFixMultipleRolls}
          canEdit={userMode === 'editor'}
          onOpenSOAudit={(rollId) => handleOpenSOAudit(rollId)}
        />
      )}

      {/* Roll SO Diagnostics & Bug Inspector Modal */}
      <SOBugInspectorModal
        isOpen={isSOBugInspectorOpen}
        onClose={() => {
          setIsSOBugInspectorOpen(false);
          setSoBugAuditTargetRollId(null);
        }}
        rolls={inspectorRolls}
        records={records}
        initialRollId={soBugAuditTargetRollId}
        onFixRoll={handleFixRoll}
        onFixMultipleRolls={handleFixMultipleRolls}
        onRealignChain={handleRealignChain}
        onSeparateCrossSpec={handleSeparateCrossSpec}
        onDeleteRecord={handleDeleteRecord}
        canEdit={userMode === 'editor'}
      />

      {/* Physical Cycle Count Modal */}
      <CycleCountModal
        isOpen={isCycleCountOpen}
        onClose={() => setIsCycleCountOpen(false)}
        rolls={rolls}
        onSaveSession={handleSaveCycleCount}
        showToast={showToast}
        canEdit={userMode === 'editor'}
      />

      {/* Cycle Count History / Compare Modal */}
      <CycleCountHistoryModal
        isOpen={isCycleCountHistoryOpen}
        onClose={() => setIsCycleCountHistoryOpen(false)}
        showToast={showToast}
        canEdit={userMode === 'editor'}
        onRequestUnlock={() => requireEditorPermission(() => {})}
        onDeleteSession={handleDeleteCycleCountSession}
      />

      {/* Firebase Rules Configuration Guide Modal */}
      <FirebaseRulesModal
        isOpen={isRulesModalOpen}
        onClose={() => setIsRulesModalOpen(false)}
        projectId={firebaseConfig.projectId}
        onRetry={() => {
          setIsRulesModalOpen(false);
          handleManualFetchFromCloud();
        }}
        onSwitchToManagedCloud={handleSwitchCloud}
        currentIsManaged={activeTarget === 'managed'}
      />

      {/* Root SO Detail Modal (เปิดจากคิวจอง ประวัติตัด หรือหน้าอื่นๆ) */}
      {selectedSODetailRecord && (
        <SODetailModal
          record={selectedSODetailRecord}
          rolls={[...rolls, ...archivedRolls]}
          records={records}
          onClose={() => setSelectedSODetailRecord(null)}
          onDeleteRecord={(recId) => requireEditorPermission(() => handleDeleteRecord(recId))}
          onEditRecord={(rec) => requireEditorPermission(() => setEditingCutRecord(rec))}
          onConfirmProduction={handleConfirmProduction}
          onReallocateRoll={(rec) => setReallocatingRecord(rec)}
          onCancelProduction={(rec) => setCancellingRecord(rec)}
          onFixRoll={handleFixRoll}
          onSeparateCrossSpec={handleSeparateCrossSpec}
          userMode={userMode}
          accountRole={accountRole}
          onRequestUnlock={() => requireEditorPermission(() => {})}
          auditLogs={soAuditLogs}
          onVerifyRecord={(rec) => {
            void handleVerifyRecord('foil', rec.id, rec.soNumber, {
              lotNumber: rec.lotNumber,
              rollNumber: rec.rollNumber,
              pattern: rec.pattern,
            });
          }}
        />
      )}

      {/* Modal สลับเปลี่ยนม้วนฟอยล์สำหรับ SO / ย้ายใบตัดจริง (Admin Only) */}
      {reallocatingRecord && (
        <ReallocateRollModal
          isOpen={!!reallocatingRecord}
          record={reallocatingRecord}
          availableRolls={[...rolls, ...archivedRolls]}
          existingRecords={records}
          accountRole={accountRole}
          actorEmail={currentUserEmail || effectiveEmail || ''}
          onClose={() => setReallocatingRecord(null)}
          onConfirmReallocate={handleReallocateRoll}
        />
      )}

      {/* Modal ยกเลิกการผลิต SO */}
      {cancellingRecord && (
        <CancelProductionModal
          isOpen={!!cancellingRecord}
          record={cancellingRecord}
          roll={[...rolls, ...archivedRolls].find((r) => r.id === cancellingRecord.foilId)}
          onClose={() => setCancellingRecord(null)}
          onConfirmCancel={handleCancelProduction}
        />
      )}

      {/* Mobile Bottom Navigation for Android & iOS Phones */}
      <MobileBottomNav
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        onOpenCutModal={(mode = 'so') => {
          requireEditorPermission(() => {
            setPreselectedRollId(null);
            setCutModalInitialMode(mode);
            setIsCutModalOpen(true);
          });
        }}
        hasPermissionNotice={syncStatus === 'permission-denied'}
      />

      {/* Password Prompt Modal for Data Entry Mode */}
      <PasswordPromptModal
        isOpen={isPasswordModalOpen}
        onClose={() => {
          setIsPasswordModalOpen(false);
          setPendingGuardedAction(null);
        }}
        onSuccess={handleUnlockSuccess}
      />
    </div>
  );
}
