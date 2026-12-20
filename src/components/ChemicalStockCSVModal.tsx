import React, { useMemo, useState } from 'react';
import {
  X,
  ArrowLeft,
  Droplets,
  Download,
  Copy,
  Check,
  CheckCircle2,
  Calendar,
} from 'lucide-react';
import { PuSandwichCutRecord, StockCutRecord } from '../types';
import {
  buildChemicalStockExportData,
  ChemicalStockCSVMode,
  downloadChemicalStockCSV,
  formatChemicalStockTSV,
} from '../utils/chemicalStockExport';
import { formatMeters, todayLocalISO } from '../utils/formatters';

interface ChemicalStockCSVModalProps {
  isOpen: boolean;
  onClose: () => void;
  records: StockCutRecord[];
  puRecords?: PuSandwichCutRecord[];
  showToast?: (message: string, type?: 'success' | 'info' | 'error') => void;
}

type DateMode = 'today' | 'yesterday' | 'single' | 'range';

function getYesterdayISO(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return todayLocalISO(d);
}

export const ChemicalStockCSVModal: React.FC<ChemicalStockCSVModalProps> = ({
  isOpen,
  onClose,
  records,
  puRecords = [],
  showToast,
}) => {
  const today = todayLocalISO();
  const [dateMode, setDateMode] = useState<DateMode>('today');
  const [singleDate, setSingleDate] = useState<string>(today);
  const [rangeStart, setRangeStart] = useState<string>(today);
  const [rangeEnd, setRangeEnd] = useState<string>(today);

  const [csvMode, setCsvMode] = useState<ChemicalStockCSVMode>('standard');
  const [includeHeader, setIncludeHeader] = useState<boolean>(true);
  const [groupBySO, setGroupBySO] = useState<boolean>(true);
  const [includePuSandwich, setIncludePuSandwich] = useState<boolean>(true);
  const [includeNgMeters, setIncludeNgMeters] = useState<boolean>(false);
  const [includeNonSo, setIncludeNonSo] = useState<boolean>(false);

  const [copiedTsv, setCopiedTsv] = useState<boolean>(false);
  const [exportedFilename, setExportedFilename] = useState<string | null>(null);

  const dateRange = useMemo(() => {
    if (dateMode === 'today') {
      return { startDate: today, endDate: today, label: `วันนี้ (${today})` };
    }
    if (dateMode === 'yesterday') {
      const y = getYesterdayISO();
      return { startDate: y, endDate: y, label: `เมื่อวาน (${y})` };
    }
    if (dateMode === 'single') {
      const d = singleDate || today;
      return { startDate: d, endDate: d, label: `วันที่ ${d}` };
    }
    const start = rangeStart || today;
    const end = rangeEnd || start;
    const [orderedStart, orderedEnd] = start <= end ? [start, end] : [end, start];
    return {
      startDate: orderedStart,
      endDate: orderedEnd,
      label:
        orderedStart === orderedEnd
          ? `วันที่ ${orderedStart}`
          : `${orderedStart} ถึง ${orderedEnd}`,
    };
  }, [dateMode, today, singleDate, rangeStart, rangeEnd]);

  const summary = useMemo(
    () =>
      buildChemicalStockExportData(records, puRecords, {
        startDate: dateRange.startDate,
        endDate: dateRange.endDate,
        groupBySO,
        includeFoil: true,
        includePuSandwich,
        includeNgMeters,
        includeNonSo,
      }),
    [
      records,
      puRecords,
      dateRange.startDate,
      dateRange.endDate,
      groupBySO,
      includePuSandwich,
      includeNgMeters,
      includeNonSo,
    ]
  );

  if (!isOpen) return null;

  const handleCopyTSV = () => {
    if (summary.rows.length === 0) return;
    const tsv = formatChemicalStockTSV(summary.rows);
    navigator.clipboard.writeText(tsv).then(() => {
      setCopiedTsv(true);
      setTimeout(() => setCopiedTsv(false), 2500);
      if (showToast) {
        showToast(
          `คัดลอก ${summary.rows.length} รายการ (SO + เมตร ไม่รวมท้อง) เรียบร้อยแล้ว`,
          'success'
        );
      }
    });
  };

  const handleDownloadCSV = () => {
    if (summary.rows.length === 0) return;
    const { filename } = downloadChemicalStockCSV(records, puRecords, {
      startDate: dateRange.startDate,
      endDate: dateRange.endDate,
      groupBySO,
      includeFoil: true,
      includePuSandwich,
      includeNgMeters,
      includeNonSo,
      mode: csvMode,
      includeHeader,
    });
    setExportedFilename(filename);
    if (showToast) {
      showToast(`ดาวน์โหลดไฟล์ CSV: ${filename} เรียบร้อยแล้ว`, 'success');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl overflow-hidden flex flex-col max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 bg-linear-to-r from-teal-900 via-teal-800 to-slate-900 text-white flex items-center justify-between gap-2.5 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-medium text-xs transition-colors cursor-pointer shrink-0 whitespace-nowrap"
              title="ย้อนกลับ / ปิด"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>ย้อนกลับ</span>
            </button>
            <div className="p-2 rounded-xl bg-white/10 text-teal-200 shrink-0">
              <Droplets className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-white leading-tight truncate">
                ส่งออก CSV ตัดสต็อกน้ำยา
              </h2>
              <p className="text-[11px] sm:text-xs text-teal-100/90 mt-0.5 truncate">
                แยกออกจากรายงาน Excel · ส่งออกเฉพาะ SO และเมตร ไม่รวมลายท้อง
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-teal-100 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
            title="ปิดหน้าต่าง"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 text-slate-800 text-sm">
          {/* 1. Date selection */}
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
              <Calendar className="w-3.5 h-3.5 text-teal-700" />
              <span>1. เลือกวันที่ผลิตที่ต้องการส่งออก</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { key: 'today', label: 'วันนี้' },
                  { key: 'yesterday', label: 'เมื่อวาน' },
                  { key: 'single', label: 'เลือกวันเดียว' },
                  { key: 'range', label: 'ช่วงวันที่' },
                ] as const
              ).map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    setDateMode(item.key);
                    setExportedFilename(null);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    dateMode === item.key
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {dateMode === 'single' && (
              <div className="pt-1">
                <input
                  type="date"
                  value={singleDate}
                  onChange={(e) => {
                    setSingleDate(e.target.value);
                    setExportedFilename(null);
                  }}
                  className="w-full sm:w-56 px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 font-mono"
                />
              </div>
            )}

            {dateMode === 'range' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1 text-xs">
                <div>
                  <label className="block text-slate-600 font-medium mb-1">ตั้งแต่วันที่</label>
                  <input
                    type="date"
                    value={rangeStart}
                    onChange={(e) => {
                      setRangeStart(e.target.value);
                      setExportedFilename(null);
                    }}
                    className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-slate-900 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 font-medium mb-1">ถึงวันที่</label>
                  <input
                    type="date"
                    value={rangeEnd}
                    onChange={(e) => {
                      setRangeEnd(e.target.value);
                      setExportedFilename(null);
                    }}
                    className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-slate-900 font-mono"
                  />
                </div>
              </div>
            )}
          </div>

          {/* 2. CSV Structure & Options */}
          <div className="space-y-2.5 pt-2 border-t border-slate-100">
            <div className="text-xs font-bold text-slate-700">2. รูปแบบคอลัมน์ในไฟล์ CSV</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setCsvMode('standard')}
                className={`p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                  csvMode === 'standard'
                    ? 'border-teal-600 bg-teal-50/70 text-teal-950'
                    : 'border-slate-200 hover:border-slate-300 text-slate-700'
                }`}
              >
                <div className="text-xs font-bold">แบบมาตรฐาน (5 คอลัมน์)</div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  วันที่ผลิต, เลขที่ SO, จำนวนเมตร, สายผลิต, จำนวนใบงาน
                </div>
              </button>
              <button
                type="button"
                onClick={() => setCsvMode('minimal')}
                className={`p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                  csvMode === 'minimal'
                    ? 'border-teal-600 bg-teal-50/70 text-teal-950'
                    : 'border-slate-200 hover:border-slate-300 text-slate-700'
                }`}
              >
                <div className="text-xs font-bold">แบบย่อ (2 คอลัมน์)</div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  เฉพาะ เลขที่ SO และ จำนวนเมตร (ม.)
                </div>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-700 pt-1">
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={groupBySO}
                  onChange={(e) => setGroupBySO(e.target.checked)}
                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                <span>รวมยอด SO ซ้ำเป็น 1 แถว</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includePuSandwich}
                  onChange={(e) => setIncludePuSandwich(e.target.checked)}
                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                <span>รวมสาย PU แซนวิช</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeNgMeters}
                  onChange={(e) => setIncludeNgMeters(e.target.checked)}
                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                <span>รวมเมตรเสีย (NG)</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeHeader}
                  onChange={(e) => setIncludeHeader(e.target.checked)}
                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                <span>ใส่หัวตารางใน CSV</span>
              </label>
              {(summary.skippedNonSoCount > 0 || includeNonSo) && (
                <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={includeNonSo}
                    onChange={(e) => setIncludeNonSo(e.target.checked)}
                    className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                  />
                  <span>
                    รวมรายการไม่มี SO
                    {!includeNonSo && summary.skippedNonSoCount > 0
                      ? ` (ซ่อน ${summary.skippedNonSoCount})`
                      : ''}
                  </span>
                </label>
              )}
            </div>
          </div>

          {/* 3. Summary & Preview */}
          <div className="space-y-2 pt-2 border-t border-slate-100">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-slate-700">
                ตัวอย่างข้อมูลที่จะส่งออก ({dateRange.label})
              </span>
              <span className="font-mono tabular-nums text-slate-600">
                {summary.uniqueSoCount} SO ·{' '}
                <strong className="text-teal-800">{formatMeters(summary.totalMeters)} ม.</strong>
              </span>
            </div>

            {summary.rows.length === 0 ? (
              <div className="py-6 px-4 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl">
                ไม่พบรายการผลิตที่มี SO ในช่วง {dateRange.label}
              </div>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-xl max-h-60 overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-800 text-white sticky top-0">
                    {csvMode === 'minimal' ? (
                      <tr>
                        <th className="px-3 py-2 font-semibold">เลขที่ SO</th>
                        <th className="px-3 py-2 text-right font-semibold">จำนวนเมตร (ม.)</th>
                      </tr>
                    ) : (
                      <tr>
                        <th className="px-3 py-2 text-center font-semibold">วันที่ผลิต</th>
                        <th className="px-3 py-2 font-semibold">เลขที่ SO</th>
                        <th className="px-3 py-2 text-right font-semibold">จำนวนเมตร (ม.)</th>
                        <th className="px-3 py-2 text-center font-semibold">สายผลิต</th>
                        <th className="px-3 py-2 text-center font-semibold">ใบงาน</th>
                      </tr>
                    )}
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {summary.rows.map((row, idx) => (
                      <tr
                        key={`${row.date}-${row.soNumber}-${idx}`}
                        className={idx % 2 === 1 ? 'bg-slate-50' : 'bg-white'}
                      >
                        {csvMode === 'minimal' ? (
                          <>
                            <td className="px-3 py-1.5 font-mono font-bold text-slate-900">
                              {row.soNumber}
                            </td>
                            <td className="px-3 py-1.5 text-right font-mono tabular-nums font-bold text-teal-800">
                              {row.meters.toLocaleString('th-TH', {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2,
                              })}
                            </td>
                          </>
                        ) : (
                          <>
                            <td className="px-3 py-1.5 text-center font-mono tabular-nums text-slate-600">
                              {row.date}
                            </td>
                            <td className="px-3 py-1.5 font-mono font-bold text-slate-900">
                              {row.soNumber}
                            </td>
                            <td className="px-3 py-1.5 text-right font-mono tabular-nums font-bold text-teal-800">
                              {row.meters.toLocaleString('th-TH', {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2,
                              })}
                            </td>
                            <td className="px-3 py-1.5 text-center text-slate-600">
                              {row.lineSummary}
                            </td>
                            <td className="px-3 py-1.5 text-center font-mono tabular-nums text-slate-500">
                              {row.entryCount}
                            </td>
                          </>
                        )}
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-amber-50 border-t border-amber-200 font-bold text-slate-900">
                    {csvMode === 'minimal' ? (
                      <tr>
                        <td className="px-3 py-2 text-right">รวมทั้งหมด ({summary.uniqueSoCount} SO)</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-teal-900">
                          {summary.totalMeters.toLocaleString('th-TH', {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}{' '}
                          ม.
                        </td>
                      </tr>
                    ) : (
                      <tr>
                        <td colSpan={2} className="px-3 py-2 text-right">
                          รวมทั้งหมด ({summary.rows.length} แถว / {summary.uniqueSoCount} SO)
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-teal-900">
                          {summary.totalMeters.toLocaleString('th-TH', {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}{' '}
                          ม.
                        </td>
                        <td colSpan={2} className="px-3 py-2 text-center font-mono tabular-nums text-slate-600">
                          {summary.totalEntries} ใบงาน
                        </td>
                      </tr>
                    )}
                  </tfoot>
                </table>
              </div>
            )}
          </div>

          {exportedFilename && (
            <div className="p-3 bg-emerald-50 border border-emerald-300 rounded-xl flex items-center gap-2.5 text-xs text-emerald-900">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <div className="min-w-0">
                <span className="font-bold">ส่งออกไฟล์ CSV สำเร็จแล้ว</span>
                <span className="block text-[11px] text-emerald-700 truncate">
                  {exportedFilename}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2.5 flex-wrap shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-200 transition-colors cursor-pointer whitespace-nowrap"
          >
            ปิด
          </button>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={handleCopyTSV}
              disabled={summary.rows.length === 0}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 border transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed ${
                copiedTsv
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-white hover:bg-slate-100 text-slate-800 border-slate-300'
              }`}
            >
              {copiedTsv ? (
                <Check className="w-4 h-4" />
              ) : (
                <Copy className="w-4 h-4 text-teal-700" />
              )}
              <span>{copiedTsv ? 'คัดลอกแล้ว' : 'คัดลอก SO + เมตร'}</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadCSV}
              disabled={summary.rows.length === 0}
              className="px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-600 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Download className="w-4 h-4" />
              <span>ดาวน์โหลด CSV (.csv)</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
