import React, { useState, useMemo } from 'react';
import { 
  X, 
  FileSpreadsheet, 
  Download, 
  CheckCircle2, 
  Layers, 
  Package,
  Factory,
  Sparkles,
  ArrowLeft
} from 'lucide-react';
import { FoilRoll, StockCutRecord, PuSandwichCutRecord } from '../types';
import { 
  generateAndDownloadExcelReport, 
  buildUnusedStockItems,
  filterRecordsByDate,
  ExportReportType, 
  DateFilterRange 
} from '../utils/excelExporter';
import { todayLocalISO } from '../utils/formatters';

interface ExcelExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  rolls: FoilRoll[];
  records: StockCutRecord[];
  puRecords?: PuSandwichCutRecord[];
}

type PresetPeriod = 'today' | 'yesterday' | 'last7days' | 'thisMonth' | 'lastMonth' | 'pickMonth' | 'all' | 'custom';

const THAI_MONTH_OPTIONS = [
  { value: '01', label: 'มกราคม' },
  { value: '02', label: 'กุมภาพันธ์' },
  { value: '03', label: 'มีนาคม' },
  { value: '04', label: 'เมษายน' },
  { value: '05', label: 'พฤษภาคม' },
  { value: '06', label: 'มิถุนายน' },
  { value: '07', label: 'กรกฎาคม' },
  { value: '08', label: 'สิงหาคม' },
  { value: '09', label: 'กันยายน' },
  { value: '10', label: 'ตุลาคม' },
  { value: '11', label: 'พฤศจิกายน' },
  { value: '12', label: 'ธันวาคม' },
];

export const ExcelExportModal: React.FC<ExcelExportModalProps> = ({
  isOpen,
  onClose,
  rolls,
  records,
  puRecords = [],
}) => {
  const today = todayLocalISO();
  const nowInitial = new Date();

  // Selected report type
  const [reportType, setReportType] = useState<ExportReportType>('monthly_production');
  const [presetPeriod, setPresetPeriod] = useState<PresetPeriod>('thisMonth');
  const [pickedYear, setPickedYear] = useState<number>(nowInitial.getFullYear());
  const [pickedMonth, setPickedMonth] = useState<string>(String(nowInitial.getMonth() + 1).padStart(2, '0'));

  // Custom date range state
  const [customStartDate, setCustomStartDate] = useState(() => {
    const d = new Date();
    d.setDate(1); // First day of current month
    // toISOString() is UTC: on a Thai device before 07:00 on the 1st it yields the
    // last day of the previous month.
    return todayLocalISO(d);
  });
  const [customEndDate, setCustomEndDate] = useState(today);

  const [isExporting, setIsExporting] = useState(false);
  const [exportedFilename, setExportedFilename] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const availableYears = useMemo(() => {
    const curr = new Date().getFullYear();
    const ys = new Set<number>([curr, curr - 1, curr + 1]);
    records.forEach((r) => {
      const d = r.usageDate || r.recordedDate || r.createdAt;
      if (d && d.length >= 4) {
        let y = parseInt(d.slice(0, 4), 10);
        if (y >= 2400) y -= 543;
        if (!Number.isNaN(y) && y > 2000) ys.add(y);
      }
    });
    puRecords.forEach((r) => {
      const d = r.productionDate || r.createdAt;
      if (d && d.length >= 4) {
        let y = parseInt(d.slice(0, 4), 10);
        if (y >= 2400) y -= 543;
        if (!Number.isNaN(y) && y > 2000) ys.add(y);
      }
    });
    return Array.from(ys).sort((a, b) => b - a);
  }, [records, puRecords]);

  // Compute calculated date range based on preset
  const computedDateRange = useMemo<DateFilterRange>(() => {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');

    if (presetPeriod === 'today') {
      return { startDate: today, endDate: today, label: 'วันนี้' };
    }
    if (presetPeriod === 'yesterday') {
      const y = new Date(now);
      y.setDate(y.getDate() - 1);
      const yStr = `${y.getFullYear()}-${pad(y.getMonth() + 1)}-${pad(y.getDate())}`;
      return { startDate: yStr, endDate: yStr, label: 'เมื่อวาน' };
    }
    if (presetPeriod === 'last7days') {
      const past = new Date(now);
      past.setDate(past.getDate() - 6);
      const pastStr = `${past.getFullYear()}-${pad(past.getMonth() + 1)}-${pad(past.getDate())}`;
      return { startDate: pastStr, endDate: today, label: '7 วันล่าสุด' };
    }
    if (presetPeriod === 'thisMonth') {
      const startStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`;
      return { startDate: startStr, endDate: today, label: 'เดือนนี้' };
    }
    if (presetPeriod === 'lastMonth') {
      const prevMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const lastDayOfPrev = new Date(now.getFullYear(), now.getMonth(), 0);
      const startStr = `${prevMonth.getFullYear()}-${pad(prevMonth.getMonth() + 1)}-01`;
      const endStr = `${lastDayOfPrev.getFullYear()}-${pad(lastDayOfPrev.getMonth() + 1)}-${pad(lastDayOfPrev.getDate())}`;
      return { startDate: startStr, endDate: endStr, label: 'เดือนที่แล้ว' };
    }
    if (presetPeriod === 'pickMonth') {
      const monthIdx = Math.max(0, parseInt(pickedMonth, 10) - 1);
      const lastDay = new Date(pickedYear, monthIdx + 1, 0);
      const startStr = `${pickedYear}-${pickedMonth}-01`;
      const endStr = `${lastDay.getFullYear()}-${pad(lastDay.getMonth() + 1)}-${pad(lastDay.getDate())}`;
      const monthLabel = THAI_MONTH_OPTIONS.find((m) => m.value === pickedMonth)?.label || pickedMonth;
      return { startDate: startStr, endDate: endStr, label: `เดือน ${monthLabel} ${pickedYear + 543}` };
    }
    if (presetPeriod === 'all') {
      return { startDate: '', endDate: '', label: 'ทั้งหมด' };
    }
    return { startDate: customStartDate, endDate: customEndDate, label: 'กำหนดเอง' };
  }, [presetPeriod, today, customStartDate, customEndDate, pickedYear, pickedMonth]);

  // Preview counts based on current filters
  const previewData = useMemo(() => {
    const filteredFoil = filterRecordsByDate(records, computedDateRange.startDate, computedDateRange.endDate);
    const filteredPu = filterRecordsByDate(puRecords, computedDateRange.startDate, computedDateRange.endDate);
    const foilCount = filteredFoil.length;
    const puCount = filteredPu.length;
    const unusedStockCount = buildUnusedStockItems(rolls, filteredFoil, {
      endDate: computedDateRange.endDate,
      allRecords: records,
    }).length;

    return { foilCount, puCount, unusedStockCount };
  }, [records, puRecords, rolls, computedDateRange]);

  if (!isOpen) return null;

  const handleDownload = async () => {
    try {
      setIsExporting(true);
      setExportedFilename(null);
      setExportError(null);

      const filename = await generateAndDownloadExcelReport({
        reportType,
        materialFilter: reportType === 'monthly_production' ? 'foil' : 'all',
        dateRange: computedDateRange,
        rolls,
        records,
        puRecords,
      });

      setExportedFilename(filename);
    } catch (err) {
      console.error('Export Excel failed:', err);
      setExportError('เกิดข้อผิดพลาดในการสร้างไฟล์ Excel กรุณาลองใหม่อีกครั้ง');
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-200">
      <div 
        className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl overflow-hidden flex flex-col max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 bg-linear-to-r from-emerald-800 via-teal-800 to-slate-900 text-white flex items-center justify-between gap-2.5 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-medium text-xs transition-colors cursor-pointer shrink-0"
              title="ย้อนกลับ / ปิด"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>ย้อนกลับ</span>
            </button>
            <div className="p-2 rounded-xl bg-white/10 text-emerald-300 shrink-0">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-white leading-tight truncate">
                ส่งออกรายงาน Excel สำเร็จรูป
              </h2>
              <p className="text-[11px] sm:text-xs text-emerald-200/90 mt-0.5 truncate">
                รายงานการผลิตประจำเดือน สต็อกไม่มีการเบิกใช้ และฉบับสมบูรณ์
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-emerald-200 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
            title="ปิดหน้าต่าง"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content Body */}
        <div className="p-5 overflow-y-auto space-y-5 text-slate-800 text-sm">

          {/* Section 1: เลือกรูปแบบรายงาน */}
          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
              1. เลือกประเภทรายงานที่ต้องการ
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">

              {/* การผลิตประจำเดือน (ฟอยล์) */}
              <button
                type="button"
                onClick={() => setReportType('monthly_production')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between ${
                  reportType === 'monthly_production'
                    ? 'border-amber-600 bg-amber-50/80 text-amber-950 ring-2 ring-amber-600/20 shadow-xs'
                    : 'border-slate-200 hover:border-slate-300 hover:bg-slate-50 text-slate-700'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="p-1.5 rounded-lg bg-amber-100 text-amber-800">
                      <Layers className="w-4 h-4" />
                    </span>
                    {reportType === 'monthly_production' && (
                      <CheckCircle2 className="w-4 h-4 text-amber-600" />
                    )}
                  </div>
                  <div className="font-bold text-xs sm:text-sm">การผลิตประจำเดือน (ฟอยล์)</div>
                  <div className="text-[11px] text-slate-500 mt-1 leading-snug">
                    เรียงหน้ากว้างน้อย&rarr;มาก &bull; ท้อง (ขาว, ดำ, ไม้อ่อน, ไม้เข้ม, เทา, กลีบบัว) แสดงรายลูก SO / ไม่มี SO และวันที่เบิกใช้
                  </div>
                </div>
              </button>

              {/* รายงานการผลิต PU Sandwich */}
              <button
                type="button"
                onClick={() => setReportType('pu_sandwich')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between ${
                  reportType === 'pu_sandwich'
                    ? 'border-emerald-600 bg-emerald-50/80 text-emerald-950 ring-2 ring-emerald-600/20 shadow-xs'
                    : 'border-slate-200 hover:border-slate-300 hover:bg-slate-50 text-slate-700'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="p-1.5 rounded-lg bg-emerald-100 text-emerald-800">
                      <Factory className="w-4 h-4" />
                    </span>
                    {reportType === 'pu_sandwich' && (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    )}
                  </div>
                  <div className="font-bold text-xs sm:text-sm">รายงานการผลิต PU Sandwich</div>
                  <div className="text-[11px] text-slate-500 mt-1 leading-snug">
                    สรุปงาน PU Sandwich เรียงตามสีคอล์ย ความหนา เบอร์คอล์ย เลขที่ SO ความยาว น้ำหนักเหล็ก และ NG
                  </div>
                </div>
              </button>

              {/* สต็อกไม่มีการเบิกใช้ */}
              <button
                type="button"
                onClick={() => setReportType('unused_stock')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between ${
                  reportType === 'unused_stock'
                    ? 'border-blue-600 bg-blue-50/70 text-blue-950 ring-2 ring-blue-600/20 shadow-xs'
                    : 'border-slate-200 hover:border-slate-300 hover:bg-slate-50 text-slate-700'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="p-1.5 rounded-lg bg-blue-100 text-blue-800">
                      <Package className="w-4 h-4" />
                    </span>
                    {reportType === 'unused_stock' && (
                      <CheckCircle2 className="w-4 h-4 text-blue-600" />
                    )}
                  </div>
                  <div className="font-bold text-xs sm:text-sm">สต็อกไม่มีการเบิกใช้</div>
                  <div className="text-[11px] text-slate-500 mt-1 leading-snug">
                    ม้วนฟอยล์คงเหลือที่ไม่มีการเบิกใช้ในช่วงที่เลือก เรียงหน้ากว้างน้อย&rarr;มาก และลายท้องมาตรฐาน
                  </div>
                </div>
              </button>

              {/* ฉบับสมบูรณ์ (สต็อกไม่มีการเบิกใช้ + การผลิตประจำเดือน) */}
              <button
                type="button"
                onClick={() => setReportType('all_master')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between ${
                  reportType === 'all_master'
                    ? 'border-slate-800 bg-slate-100/80 text-slate-950 ring-2 ring-slate-800/15 shadow-xs'
                    : 'border-slate-200 hover:border-slate-300 hover:bg-slate-50 text-slate-700'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="p-1.5 rounded-lg bg-slate-200 text-slate-800">
                      <Sparkles className="w-4 h-4" />
                    </span>
                    {reportType === 'all_master' && (
                      <CheckCircle2 className="w-4 h-4 text-slate-900" />
                    )}
                  </div>
                  <div className="font-bold text-xs sm:text-sm">ฉบับสมบูรณ์ (Master)</div>
                  <div className="text-[11px] text-slate-500 mt-1 leading-snug">
                    รวมชีทสต็อกไม่มีการเบิกใช้ + การผลิตประจำเดือน (ฟอยล์ และ PU Sandwich) ในไฟล์เดียว
                  </div>
                </div>
              </button>
            </div>
          </div>

          {/* Section 2: ช่วงเวลา (Date Range) */}
          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
              2. เลือกช่วงเวลาของข้อมูล
            </label>
            <div className="flex flex-wrap gap-1.5 mb-2.5">
              {[
                { key: 'today', label: 'วันนี้' },
                { key: 'yesterday', label: 'เมื่อวาน' },
                { key: 'last7days', label: '7 วันล่าสุด' },
                { key: 'thisMonth', label: 'เดือนนี้' },
                { key: 'lastMonth', label: 'เดือนที่แล้ว' },
                { key: 'pickMonth', label: 'เลือกเดือน/ปี...' },
                { key: 'all', label: 'ทั้งหมด' },
                { key: 'custom', label: 'กำหนดเอง...' },
              ].map(preset => (
                <button
                  key={preset.key}
                  type="button"
                  onClick={() => setPresetPeriod(preset.key as PresetPeriod)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                    presetPeriod === preset.key
                      ? 'bg-slate-900 text-white font-bold shadow-2xs'
                      : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            {/* Pick Month / Year Selector */}
            {presetPeriod === 'pickMonth' && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">เลือกเดือน</label>
                  <select
                    value={pickedMonth}
                    onChange={(e) => setPickedMonth(e.target.value)}
                    className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-slate-800 font-semibold"
                  >
                    {THAI_MONTH_OPTIONS.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label} ({m.value})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">เลือกปี พ.ศ.</label>
                  <select
                    value={pickedYear}
                    onChange={(e) => setPickedYear(Number(e.target.value))}
                    className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-slate-800 font-semibold"
                  >
                    {availableYears.map((yr) => (
                      <option key={yr} value={yr}>
                        พ.ศ. {yr + 543} ({yr})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {/* Custom Date Range Picker */}
            {presetPeriod === 'custom' && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">ตั้งแต่วันที่</label>
                  <input
                    type="date"
                    value={customStartDate}
                    onChange={(e) => setCustomStartDate(e.target.value)}
                    className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">ถึงวันที่</label>
                  <input
                    type="date"
                    value={customEndDate}
                    onChange={(e) => setCustomEndDate(e.target.value)}
                    className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-slate-800"
                  />
                </div>
              </div>
            )}
          </div>

          {/* สรุปพรีวิวข้อมูลที่จะส่งออก */}
          <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200 text-xs">
            <div className="font-bold text-slate-800 mb-1 flex items-center justify-between">
              <span>ข้อมูลที่จะถูกส่งออก:</span>
              <span className="text-[11px] font-normal text-slate-500">
                {computedDateRange.label} ({computedDateRange.startDate || 'แรกเริ่ม'} ~ {computedDateRange.endDate || 'ปัจจุบัน'})
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2 mt-2">
              <div className="bg-white p-2 rounded-lg border border-slate-200 text-center">
                <div className="text-[11px] text-slate-500">ประวัติเบิกฟอยล์</div>
                <div className="text-sm font-bold text-slate-900 font-mono mt-0.5">
                  {reportType === 'monthly_production' || reportType === 'all_master'
                    ? `${previewData.foilCount} รายการ`
                    : '-'}
                </div>
              </div>
              <div className="bg-white p-2 rounded-lg border border-slate-200 text-center">
                <div className="text-[11px] text-slate-500">ประวัติ PU Sandwich</div>
                <div className="text-sm font-bold text-emerald-700 font-mono mt-0.5">
                  {reportType === 'pu_sandwich' || reportType === 'all_master'
                    ? `${previewData.puCount} รายการ`
                    : '-'}
                </div>
              </div>
              <div className="bg-white p-2 rounded-lg border border-slate-200 text-center">
                <div className="text-[11px] text-slate-500">สต็อกไม่มีการเบิกใช้</div>
                <div className="text-sm font-bold text-blue-700 font-mono mt-0.5">
                  {reportType === 'unused_stock' || reportType === 'all_master'
                    ? `${previewData.unusedStockCount} ลูก`
                    : '-'}
                </div>
              </div>
            </div>

            {(reportType === 'pu_sandwich' || reportType === 'all_master') &&
              previewData.puCount === 0 &&
              puRecords.length > 0 && (
                <div className="mt-2.5 p-2.5 bg-amber-50 border border-amber-200 rounded-lg text-[11px] text-amber-900 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    ไม่พบรายการ PU Sandwich ในช่วง <strong>"{computedDateRange.label}"</strong> (มีข้อมูลในระบบทั้งหมด {puRecords.length} รายการ)
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPresetPeriod('lastMonth')}
                      className="px-2.5 py-1 rounded-md bg-amber-200/80 hover:bg-amber-300 text-amber-950 font-bold transition-colors cursor-pointer"
                    >
                      ดูเดือนที่แล้ว
                    </button>
                    <button
                      type="button"
                      onClick={() => setPresetPeriod('all')}
                      className="px-2.5 py-1 rounded-md bg-slate-900 hover:bg-slate-800 text-white font-bold transition-colors cursor-pointer"
                    >
                      ดูทั้งหมด
                    </button>
                  </div>
                </div>
              )}
          </div>

          {/* Download Success / Error Notice */}
          {exportError && (
            <div className="p-3 bg-rose-50 border border-rose-300 rounded-xl flex items-center gap-2.5 text-xs text-rose-900 animate-in fade-in">
              <X className="w-4 h-4 text-rose-600 shrink-0" />
              <span className="font-semibold">{exportError}</span>
            </div>
          )}

          {exportedFilename && (
            <div className="p-3 bg-emerald-50 border border-emerald-300 rounded-xl flex items-center gap-2.5 text-xs text-emerald-900 animate-in fade-in">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
              <div>
                <span className="font-bold">ส่งออกรายงานสำเร็จแล้ว!</span>
                <span className="block text-[11px] text-emerald-700">
                  ดาวน์โหลดไฟล์: <code className="font-mono bg-emerald-100 px-1 py-0.5 rounded">{exportedFilename}</code>
                </span>
              </div>
            </div>
          )}

        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-200 transition-colors cursor-pointer"
          >
            ปิด
          </button>

          <button
            type="button"
            onClick={handleDownload}
            disabled={isExporting}
            className="px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-600 active:scale-[0.98] text-white text-xs sm:text-sm font-bold flex items-center gap-2 shadow-xs transition-all cursor-pointer disabled:opacity-50"
          >
            {isExporting ? (
              <>
                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                <span>กำลังสร้างไฟล์ Excel...</span>
              </>
            ) : (
              <>
                <Download className="w-4 h-4" />
                <span>ดาวน์โหลดรายงาน Excel</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
