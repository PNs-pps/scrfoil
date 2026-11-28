import React, { useMemo, useState } from 'react';
import {
  ChangeLogAction,
  ChangeLogEntry,
  ChangeLogFieldDiff,
  ChangeLogModule,
  StaffRole,
} from '../types';
import {
  ACTION_LABELS,
  exportChangeLogsToCSV,
  filterChangeLogsByRole,
  MODULE_LABELS,
} from '../utils/changeLogger';
import {
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  Filter,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Shield,
  SlidersHorizontal,
  Trash2,
  UserCheck,
} from 'lucide-react';

interface ChangeLogViewProps {
  logs: ChangeLogEntry[];
  currentRole: StaffRole;
  isLoading?: boolean;
  pendingCount?: number;
  onFlushPending?: () => Promise<void>;
  rbacRulesNeeded?: boolean;
  onOpenFirebaseRules?: () => void;
  showToast?: (text: string, type?: 'success' | 'error' | 'info') => void;
}

type ActionTab = 'all' | 'create' | 'update' | 'adjust' | 'admin';

function formatLogTimestamp(iso: string): { date: string; time: string } {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return { date: iso.slice(0, 10) || '-', time: '' };
  }
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const thaiYear = d.getFullYear() + 543;
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return {
    date: `${day}/${month}/${thaiYear}`,
    time: `${hh}:${mm}:${ss}`,
  };
}

function getActionTone(action: ChangeLogAction): string {
  switch (action) {
    case 'CREATE':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'UPDATE':
      return 'bg-amber-50 text-amber-900 border-amber-200';
    case 'ADJUST':
    case 'REALLOCATE':
      return 'bg-sky-50 text-sky-800 border-sky-200';
    case 'VERIFY':
      return 'bg-teal-50 text-teal-800 border-teal-200';
    case 'CANCEL':
    case 'DELETE':
      return 'bg-rose-50 text-rose-800 border-rose-200';
    case 'ROLE_CHANGE':
      return 'bg-slate-900 text-amber-300 border-slate-800';
    default:
      return 'bg-slate-100 text-slate-800 border-slate-200';
  }
}

function formatDiffValue(val: ChangeLogFieldDiff['oldValue'], unit?: string | null): string {
  if (val === null || val === undefined || val === '') return '—';
  const u = unit ? ` ${unit}` : '';
  if (typeof val === 'number') {
    return `${val.toLocaleString('th-TH', { maximumFractionDigits: 2 })}${u}`;
  }
  return `${String(val)}${u}`;
}

function formatDiffDelta(delta: number | null | undefined, unit?: string | null): string | null {
  if (typeof delta !== 'number' || !Number.isFinite(delta) || delta === 0) return null;
  const sign = delta > 0 ? '+' : '';
  const u = unit ? ` ${unit}` : '';
  return `${sign}${delta.toLocaleString('th-TH', { maximumFractionDigits: 2 })}${u}`;
}

export const ChangeLogView: React.FC<ChangeLogViewProps> = ({
  logs,
  currentRole,
  isLoading = false,
  pendingCount = 0,
  onFlushPending,
  rbacRulesNeeded = false,
  onOpenFirebaseRules,
  showToast,
}) => {
  const [actionTab, setActionTab] = useState<ActionTab>('all');
  const [moduleFilter, setModuleFilter] = useState<'all' | ChangeLogModule>('all');
  const [actorFilter, setActorFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [isFlushing, setIsFlushing] = useState(false);

  if (currentRole === 'visitor') {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-3">
        <div className="w-12 h-12 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center mx-auto">
          <Lock className="w-6 h-6" />
        </div>
        <h4 className="text-base font-bold text-slate-900">
          จำกัดสิทธิ์การเข้าถึงประวัติการเปลี่ยนแปลง (Visitor)
        </h4>
        <p className="text-xs text-slate-600 max-w-md mx-auto leading-relaxed">
          บัญชีผู้เข้าชม (Visitor) สามารถอ่านดูข้อมูลสต๊อกทั่วไปได้อย่างเดียว
          ไม่สามารถเปิดดู Change Log หรือแก้ไขข้อมูลได้
        </p>
      </div>
    );
  }

  const scopedLogs = useMemo(
    () => filterChangeLogsByRole(logs, currentRole),
    [logs, currentRole]
  );

  const actorOptions = useMemo(() => {
    const map = new Map<string, string>();
    scopedLogs.forEach((l) => {
      if (l.actorEmail && !map.has(l.actorEmail)) {
        map.set(l.actorEmail, l.actorName ? `${l.actorName} (${l.actorEmail})` : l.actorEmail);
      }
    });
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [scopedLogs]);

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedLogs.filter((entry) => {
      if (actionTab === 'create' && entry.action !== 'CREATE') return false;
      if (actionTab === 'update' && entry.action !== 'UPDATE' && entry.action !== 'VERIFY') {
        return false;
      }
      if (
        actionTab === 'adjust' &&
        entry.action !== 'ADJUST' &&
        entry.action !== 'REALLOCATE' &&
        entry.action !== 'CANCEL'
      ) {
        return false;
      }
      if (
        actionTab === 'admin' &&
        entry.action !== 'DELETE' &&
        entry.action !== 'ROLE_CHANGE' &&
        entry.visibilityScope !== 'admin_only'
      ) {
        return false;
      }

      if (moduleFilter !== 'all' && entry.module !== moduleFilter) return false;
      if (currentRole === 'admin' && actorFilter !== 'all' && entry.actorEmail !== actorFilter) {
        return false;
      }
      if (startDate && entry.dateKey < startDate) return false;
      if (endDate && entry.dateKey > endDate) return false;

      if (q) {
        const hay = [
          entry.targetLabel,
          entry.summary,
          entry.actorEmail,
          entry.actorName,
          entry.reason || '',
          ...(entry.changes || []).map((c) => `${c.label} ${c.oldValue ?? ''} ${c.newValue ?? ''}`),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [scopedLogs, actionTab, moduleFilter, actorFilter, currentRole, startDate, endDate, searchQuery]);

  const stats = useMemo(() => {
    let addedFields = 0;
    let editedFields = 0;
    let adminOnlyCount = 0;
    filteredLogs.forEach((l) => {
      if (l.visibilityScope === 'admin_only') adminOnlyCount += 1;
      (l.changes || []).forEach((c) => {
        if (c.changeKind === 'add') addedFields += 1;
        else if (c.changeKind === 'update') editedFields += 1;
      });
    });
    return {
      totalEvents: filteredLogs.length,
      addedFields,
      editedFields,
      adminOnlyCount,
    };
  }, [filteredLogs]);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleExportCSV = () => {
    const res = exportChangeLogsToCSV(filteredLogs);
    if (!res.ok) {
      showToast?.('ไม่มีรายการ Change Log ในตัวกรองปัจจุบันสำหรับส่งออก', 'info');
      return;
    }
    showToast?.(`ส่งออกประวัติ Change Log สำเร็จ (${res.count} รายการ)`, 'success');
  };

  const handleFlush = async () => {
    if (!onFlushPending) return;
    setIsFlushing(true);
    try {
      await onFlushPending();
      showToast?.('ส่งคิว Change Log ที่ค้างซิงค์ขึ้น Cloud เรียบร้อย', 'success');
    } catch {
      showToast?.('ยังไม่สามารถส่งคิว Change Log ขึ้น Cloud ได้ในขณะนี้', 'error');
    } finally {
      setIsFlushing(false);
    }
  };

  const clearFilters = () => {
    setActionTab('all');
    setModuleFilter('all');
    setActorFilter('all');
    setSearchQuery('');
    setStartDate('');
    setEndDate('');
  };

  return (
    <div className="space-y-4">
      {rbacRulesNeeded && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5 text-xs text-amber-950">
            <div className="font-bold flex items-center gap-1.5">
              <Shield className="w-4 h-4 text-amber-700 shrink-0" />
              <span>ยังไม่ได้อัปเดต Firestore Rules สำหรับ Change Log / Staff Roles บนฐานข้อมูลหลัก</span>
            </div>
            <p className="text-[11px] text-amber-900/90 leading-relaxed">
              ประวัติการเปลี่ยนแปลงยังคงถูกบันทึกไว้ในเครื่องนี้ชั่วคราว หากต้องการซิงค์กับ Cloud กรุณาคัดลอกโค้ด Rules ชุดล่าสุดไปกด Publish ใน Firebase Console
            </p>
          </div>
          {onOpenFirebaseRules && (
            <button
              type="button"
              onClick={onOpenFirebaseRules}
              className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold shrink-0 cursor-pointer transition-colors"
            >
              เปิดดูโค้ด Rules เพื่ออัปเดต
            </button>
          )}
        </div>
      )}

      {/* Scope & Actions Header */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-base sm:text-lg font-bold text-slate-900">
                บันทึกการเปลี่ยนแปลงทั้งหมด (Change Log)
              </h3>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold border ${
                  currentRole === 'admin'
                    ? 'bg-slate-900 text-amber-300 border-slate-800'
                    : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                }`}
              >
                {currentRole === 'admin' ? (
                  <Shield className="w-3 h-3" />
                ) : (
                  <UserCheck className="w-3 h-3" />
                )}
                <span>{currentRole === 'admin' ? 'สิทธิ์ Admin (ดูทั้งระบบ)' : 'สิทธิ์ Staff (เฉพาะงานสต๊อก/SO)'}</span>
              </span>
            </div>
            <p className="text-xs text-slate-600">
              {currentRole === 'admin'
                ? 'แสดงประวัติวันเวลา จุดที่แก้ไข (ก่อน → หลัง) การเพิ่มค่าใหม่ ย้ายม้วน ปรับยอด ลบรายการ และเปลี่ยนสิทธิ์พนักงานทั้งหมด'
                : 'แสดงประวัติการรับเข้าม้วน ตัดฟอยล์ SO งานแซนวิช ปรับยอด และนับสต๊อก (ซ่อนรายการลบและตั้งค่าสิทธิ์ผู้ดูแล)'}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {pendingCount > 0 && onFlushPending && (
              <button
                type="button"
                onClick={handleFlush}
                disabled={isFlushing}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 text-xs font-bold cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isFlushing ? 'animate-spin' : ''}`} />
                <span>รอซิงค์ {pendingCount} รายการ</span>
              </button>
            )}
            {currentRole === 'admin' && (
              <button
                type="button"
                onClick={handleExportCSV}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer transition-colors"
              >
                <Download className="w-3.5 h-3.5 text-amber-400" />
                <span>ส่งออก CSV</span>
              </button>
            )}
          </div>
        </div>

        {/* Summary Metrics Strip (Single-elevation flat cells) */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2 border-t border-slate-100">
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
            <div className="text-[11px] font-medium text-slate-500">เหตุการณ์ที่แสดง</div>
            <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {stats.totalEvents.toLocaleString('th-TH')}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-emerald-50/60 border border-emerald-200/80">
            <div className="text-[11px] font-medium text-emerald-800">จุดที่เพิ่มค่าใหม่</div>
            <div className="text-lg font-bold font-mono tabular-nums text-emerald-900 mt-0.5">
              +{stats.addedFields.toLocaleString('th-TH')}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-amber-50/60 border border-amber-200/80">
            <div className="text-[11px] font-medium text-amber-900">จุดที่แก้ไขค่า</div>
            <div className="text-lg font-bold font-mono tabular-nums text-amber-950 mt-0.5">
              {stats.editedFields.toLocaleString('th-TH')}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
            <div className="text-[11px] font-medium text-slate-500">
              {currentRole === 'admin' ? 'เหตุการณ์ระดับ Admin' : 'ขอบเขตการมองเห็น'}
            </div>
            <div className="text-sm sm:text-base font-bold font-mono tabular-nums text-slate-900 mt-1">
              {currentRole === 'admin' ? `${stats.adminOnlyCount} รายการ` : 'สต๊อก & SO'}
            </div>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="space-y-3 pt-2 border-t border-slate-100">
          {/* Action Filter Tabs */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 text-xs">
            {(
              [
                { id: 'all', label: 'ทั้งหมด' },
                { id: 'create', label: '+ เพิ่มค่าใหม่' },
                { id: 'update', label: 'แก้ไขจุด' },
                { id: 'adjust', label: 'ปรับยอด / ย้ายม้วน' },
                ...(currentRole === 'admin'
                  ? [{ id: 'admin' as const, label: 'ลบ / เปลี่ยนสิทธิ์ (Admin)' }]
                  : []),
              ] as Array<{ id: ActionTab; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActionTab(tab.id)}
                className={`px-3 py-1.5 rounded-lg font-semibold whitespace-nowrap cursor-pointer border transition-colors ${
                  actionTab === tab.id
                    ? 'bg-slate-900 text-amber-300 border-slate-900'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Search & Dropdown Controls */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
            <div className="relative lg:col-span-2">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ค้นหา SO, ล็อต, เบอร์ม้วน, จุดที่แก้ไข หรืออีเมล..."
                className="w-full pl-8 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:bg-white focus:border-amber-400"
              />
            </div>

            <select
              value={moduleFilter}
              onChange={(e) => setModuleFilter(e.target.value as 'all' | ChangeLogModule)}
              className="px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl text-slate-800 focus:outline-none focus:border-amber-400"
              aria-label="กรองตามหมวดงาน"
            >
              <option value="all">ทุกหมวดงาน</option>
              <option value="foil_roll">{MODULE_LABELS.foil_roll}</option>
              <option value="foil_cut">{MODULE_LABELS.foil_cut}</option>
              <option value="sandwich_cut">{MODULE_LABELS.sandwich_cut}</option>
              <option value="cycle_count">{MODULE_LABELS.cycle_count}</option>
              {currentRole === 'admin' && (
                <>
                  <option value="integrity_fix">{MODULE_LABELS.integrity_fix}</option>
                  <option value="staff_access">{MODULE_LABELS.staff_access}</option>
                </>
              )}
            </select>

            {currentRole === 'admin' ? (
              <select
                value={actorFilter}
                onChange={(e) => setActorFilter(e.target.value)}
                className="px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl text-slate-800 focus:outline-none focus:border-amber-400"
                aria-label="กรองตามผู้ทำรายการ"
              >
                <option value="all">พนักงานทุกคน</option>
                {actorOptions.map(([email, label]) => (
                  <option key={email} value={email}>
                    {label}
                  </option>
                ))}
              </select>
            ) : (
              <div className="px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl text-slate-500 flex items-center gap-1.5">
                <Filter className="w-3.5 h-3.5 text-slate-400" />
                <span>เฉพาะงานสต๊อก & SO</span>
              </div>
            )}

            <div className="flex items-center gap-1.5">
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                title="ตั้งแต่วันที่"
                className="w-full px-2 py-2 text-[11px] font-mono bg-slate-50 border border-slate-200 rounded-xl text-slate-800"
              />
              <span className="text-slate-400 text-xs">-</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                title="ถึงวันที่"
                className="w-full px-2 py-2 text-[11px] font-mono bg-slate-50 border border-slate-200 rounded-xl text-slate-800"
              />
            </div>
          </div>

          {(actionTab !== 'all' ||
            moduleFilter !== 'all' ||
            actorFilter !== 'all' ||
            searchQuery ||
            startDate ||
            endDate) && (
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>พบ {filteredLogs.length} รายการตามเงื่อนไข</span>
              <button
                type="button"
                onClick={clearFilters}
                className="text-amber-700 hover:text-amber-900 font-semibold cursor-pointer"
              >
                ล้างตัวกรองทั้งหมด
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Log List Container */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        {isLoading && filteredLogs.length === 0 ? (
          <div className="divide-y divide-slate-100">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="p-4 animate-pulse flex items-center justify-between gap-4">
                <div className="space-y-2 flex-1">
                  <div className="h-3.5 bg-slate-200 rounded w-1/3" />
                  <div className="h-3 bg-slate-100 rounded w-2/3" />
                </div>
                <div className="h-6 w-20 bg-slate-100 rounded" />
              </div>
            ))}
          </div>
        ) : filteredLogs.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <SlidersHorizontal className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-sm font-bold text-slate-800">
              ยังไม่มีรายการบันทึกการเปลี่ยนแปลงในตัวกรองนี้
            </p>
            <p className="text-xs text-slate-500">
              ทุกการเพิ่มม้วน แก้ไขข้อมูล ตัดสต๊อก ปรับยอด หรือเปลี่ยนสิทธิ์จะถูกบันทึกไว้ที่นี่โดยอัตโนมัติ
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {filteredLogs.map((entry) => {
              const isExpanded = expandedIds.has(entry.id);
              const ts = formatLogTimestamp(entry.timestamp);
              const changes = entry.changes || [];
              return (
                <div key={entry.id} className="transition-colors hover:bg-slate-50/70">
                  <button
                    type="button"
                    onClick={() => toggleExpand(entry.id)}
                    className="w-full text-left px-4 py-3.5 flex items-start gap-3 cursor-pointer"
                  >
                    <div className="pt-0.5 text-slate-400 shrink-0">
                      {isExpanded ? (
                        <ChevronDown className="w-4 h-4 text-slate-700" />
                      ) : (
                        <ChevronRight className="w-4 h-4" />
                      )}
                    </div>

                    <div className="flex-1 min-w-0 space-y-1.5">
                      {/* Top line: Action badge + Timestamp + Metadata separated cleanly by · */}
                      <div className="flex items-center flex-wrap gap-x-2 gap-y-1 text-xs">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-bold ${getActionTone(
                            entry.action
                          )}`}
                        >
                          {entry.action === 'CREATE' && <Plus className="w-3 h-3" />}
                          {entry.action === 'DELETE' && <Trash2 className="w-3 h-3" />}
                          <span>{ACTION_LABELS[entry.action] || entry.action}</span>
                        </span>

                        <span className="font-mono tabular-nums text-[11px] font-semibold text-slate-700 inline-flex items-center gap-1">
                          <Clock className="w-3 h-3 text-slate-400" />
                          {ts.date} {ts.time}
                        </span>

                        <span className="text-slate-300">·</span>
                        <span className="font-semibold text-slate-700">
                          {MODULE_LABELS[entry.module] || entry.module}
                        </span>

                        <span className="text-slate-300">·</span>
                        <span className="text-slate-600 truncate">
                          โดย <strong className="text-slate-900">{entry.actorName}</strong>{' '}
                          <span className="font-mono text-[11px] text-slate-500">
                            ({entry.actorEmail} · {entry.actorRole.toUpperCase()})
                          </span>
                        </span>

                        {entry.visibilityScope === 'admin_only' && (
                          <>
                            <span className="text-slate-300">·</span>
                            <span className="text-[11px] font-bold text-rose-700">
                              Admin Only
                            </span>
                          </>
                        )}
                      </div>

                      {/* Target & Summary */}
                      <div className="text-xs sm:text-sm font-bold text-slate-900">
                        {entry.targetLabel}
                      </div>
                      <div className="text-xs text-slate-600 leading-relaxed break-words">
                        {entry.summary}
                      </div>
                      {entry.reason && (
                        <div className="text-[11px] text-slate-500">
                          เหตุผล: {entry.reason}
                        </div>
                      )}
                    </div>

                    <div className="shrink-0 text-right">
                      <span className="font-mono tabular-nums text-[11px] font-semibold text-slate-600">
                        {changes.length} จุด
                      </span>
                    </div>
                  </button>

                  {/* Expanded Field-Level Diff Table */}
                  {isExpanded && (
                    <div className="px-4 pb-4 pl-11">
                      <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
                        {changes.length === 0 ? (
                          <div className="p-3 text-xs text-slate-500">
                            ไม่มีรายละเอียดความต่างระดับฟิลด์สำหรับรายการนี้
                          </div>
                        ) : (
                          <table className="w-full text-xs text-left border-collapse">
                            <thead>
                              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600">
                                <th className="py-2 px-3 font-bold">จุดที่แก้ไข / ฟิลด์</th>
                                <th className="py-2 px-3 font-bold">การกระทำ</th>
                                <th className="py-2 px-3 font-bold text-right">ค่าเดิม</th>
                                <th className="py-2 px-3 font-bold text-right">ค่าใหม่</th>
                                <th className="py-2 px-3 font-bold text-right">ผลต่าง</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {changes.map((diff, idx) => {
                                const deltaStr = formatDiffDelta(diff.delta, diff.unit);
                                return (
                                  <tr key={`${entry.id}-${diff.field}-${idx}`}>
                                    <td className="py-2 px-3 font-semibold text-slate-800">
                                      {diff.label}
                                      <span className="ml-1.5 font-mono text-[10px] text-slate-400">
                                        ({diff.field})
                                      </span>
                                    </td>
                                    <td className="py-2 px-3 whitespace-nowrap">
                                      {diff.changeKind === 'add' && (
                                        <span className="font-bold text-emerald-700">+ เพิ่มค่า</span>
                                      )}
                                      {diff.changeKind === 'update' && (
                                        <span className="font-bold text-amber-800">แก้ไขค่า</span>
                                      )}
                                      {diff.changeKind === 'remove' && (
                                        <span className="font-bold text-rose-700">- นำออก</span>
                                      )}
                                    </td>
                                    <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-500">
                                      {formatDiffValue(diff.oldValue, diff.unit)}
                                    </td>
                                    <td className="py-2 px-3 text-right font-mono tabular-nums font-bold text-slate-900">
                                      {formatDiffValue(diff.newValue, diff.unit)}
                                    </td>
                                    <td
                                      className={`py-2 px-3 text-right font-mono tabular-nums font-bold ${
                                        diff.delta && diff.delta > 0
                                          ? 'text-emerald-700'
                                          : diff.delta && diff.delta < 0
                                          ? 'text-rose-700'
                                          : 'text-slate-400'
                                      }`}
                                    >
                                      {deltaStr || '—'}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
