import React, { useState, useMemo, useRef } from 'react';
import { formatMeters, todayLocalISO } from '../utils/formatters';
import { isCountableCut } from '../utils/rollAggregates';
import {
  buildChemicalStockExportData,
  ChemicalStockCSVMode,
  downloadChemicalStockCSV,
  formatChemicalStockTSV,
} from '../utils/chemicalStockExport';
import {
  StockCutRecord,
  FoilRoll,
  PuSandwichCutRecord,
} from '../types';
import {
  getPatternStyle,
  WIDTH_SPECIFICATIONS,
} from '../utils/patternStyles';
import {
  Workflow,
  Calendar,
  CheckCircle2,
  AlertTriangle,
  Layers,
  Copy,
  Check,
  User,
  ChevronLeft,
  ChevronRight,
  Factory,
  Package,
  Scissors,
  Search,
  Plus,
  BarChart3,
  Download,
  Droplets,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from 'recharts';

interface DailyProductionFlowProps {
  records: StockCutRecord[];
  rolls: FoilRoll[];
  puRecords?: PuSandwichCutRecord[];
  onOpenCutModal?: () => void;
  showToast?: (message: string, type?: 'success' | 'info' | 'error') => void;
}

export type DailyFlowItem =
  | { type: 'foil'; data: StockCutRecord; time: string; so: string }
  | { type: 'sandwich'; data: PuSandwichCutRecord; time: string; so: string };

export const DailyProductionFlow: React.FC<DailyProductionFlowProps> = ({
  records,
  puRecords = [],
  onOpenCutModal,
  showToast,
}) => {
  const todayStr = todayLocalISO();
  const [selectedDate, setSelectedDate] = useState<string>(todayStr);
  const [filterLine, setFilterLine] = useState<'all' | 'foil' | 'sandwich'>('all');
  const [chartLineView, setChartLineView] = useState<'foil' | 'sandwich'>('foil');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [copiedDaily, setCopiedDaily] = useState<boolean>(false);
  const [showCalendar, setShowCalendar] = useState(false);
  const [showChemicalExport, setShowChemicalExport] = useState(false);
  const [chemCsvMode, setChemCsvMode] = useState<ChemicalStockCSVMode>('standard');
  const [chemGroupBySO, setChemGroupBySO] = useState(true);
  const [chemIncludePu, setChemIncludePu] = useState(true);
  const [chemIncludeNg, setChemIncludeNg] = useState(false);
  const [chemIncludeNonSo, setChemIncludeNonSo] = useState(false);
  const [copiedChemical, setCopiedChemical] = useState(false);
  const flowContainerRef = useRef<HTMLDivElement>(null);

  const safePuRecords = useMemo(
    () => (Array.isArray(puRecords) ? puRecords : []),
    [puRecords]
  );

  // Available production dates sorted descending
  const availableDates = useMemo(() => {
    const dates = new Set<string>();
    dates.add(todayStr);
    records.forEach((r) => {
      const d = (r.usageDate || r.recordedDate || r.createdAt || '').slice(0, 10);
      if (d && d.length === 10) dates.add(d);
    });
    safePuRecords.forEach((r) => {
      const d = (r.productionDate || r.createdAt || '').slice(0, 10);
      if (d && d.length === 10) dates.add(d);
    });
    return Array.from(dates).sort((a, b) => b.localeCompare(a));
  }, [records, safePuRecords, todayStr]);

  // Filter foil records for selected date (exclude cycle counts / non-real cuts)
  const dayRecords = useMemo(() => {
    return records
      .filter((r) => {
        if (!isCountableCut(r)) return false;
        const d = (r.usageDate || r.recordedDate || r.createdAt || '').slice(0, 10);
        if (d !== selectedDate) return false;

        const so = String(r.soNumber || '').trim();
        const id = String(r.id || '');
        const notes = String(r.notes || '').toLowerCase();
        const reason = String(r.nonSoReason || '').toLowerCase();

        if (id.startsWith('cc_')) return false;
        if (so.includes('นับสต๊อก') || so.toLowerCase().includes('cycle count')) return false;
        if (notes.includes('cycle count') || reason.includes('cycle count')) return false;
        if (notes.includes('นับสต๊อก') || reason.includes('นับสต๊อก')) return false;

        const td = Number(r.totalDeducted);
        if (
          Number.isFinite(td) &&
          td < 0 &&
          Math.abs(Number(r.usedMeters || 0)) < 0.001 &&
          Math.abs(Number(r.ngMeters || 0)) < 0.001
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
  }, [records, selectedDate]);

  // Filter PU sandwich records for selected date
  const dayPuRecords = useMemo(() => {
    return safePuRecords
      .filter((r) => {
        const d = (r.productionDate || r.createdAt || '').slice(0, 10);
        return d === selectedDate;
      })
      .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
  }, [safePuRecords, selectedDate]);

  // Foil statistics for selected date
  const stats = useMemo(() => {
    const totalUsed = dayRecords.reduce((sum, r) => sum + (Number(r.usedMeters) || 0), 0);
    const totalNg = dayRecords.reduce((sum, r) => sum + (Number(r.ngMeters) || 0), 0);
    const totalDeducted = totalUsed + totalNg;
    const yieldRate = totalDeducted > 0 ? (totalUsed / totalDeducted) * 100 : 100;
    const ngRate = totalDeducted > 0 ? (totalNg / totalDeducted) * 100 : 0;

    const uniqueSo = Array.from(
      new Set(
        dayRecords
          .filter((r) => r.cutType !== 'non_so' && r.soNumber && r.soNumber !== 'ไม่มี SO')
          .map((r) => r.soNumber)
      )
    );
    const nonSoCount = dayRecords.filter(
      (r) => r.cutType === 'non_so' || !r.soNumber || r.soNumber === 'ไม่มี SO'
    ).length;
    const uniqueRolls = Array.from(new Set(dayRecords.map((r) => r.foilId).filter(Boolean)));

    const patternMap = new Map<string, number>();
    const widthMap = new Map<number, number>();
    dayRecords.forEach((r) => {
      const used = Number(r.usedMeters) || 0;
      patternMap.set(r.pattern || '-', (patternMap.get(r.pattern || '-') || 0) + used);
      widthMap.set(Number(r.width) || 0, (widthMap.get(Number(r.width) || 0) || 0) + used);
    });

    const widthBreakdown = Array.from(widthMap.entries())
      .map(([width, meters]) => ({
        width,
        spec: WIDTH_SPECIFICATIONS[width] || '',
        meters,
        pct: totalUsed > 0 ? (meters / totalUsed) * 100 : 0,
      }))
      .sort((a, b) => b.meters - a.meters);

    const patternBreakdown = Array.from(patternMap.entries())
      .map(([pattern, meters]) => ({
        pattern,
        meters,
        pct: totalUsed > 0 ? (meters / totalUsed) * 100 : 0,
      }))
      .sort((a, b) => b.meters - a.meters);

    return {
      totalUsed,
      totalNg,
      totalDeducted,
      yieldRate,
      ngRate,
      soCount: uniqueSo.length,
      nonSoCount,
      rollCount: uniqueRolls.length,
      patternMap,
      widthMap,
      widthBreakdown,
      patternBreakdown,
    };
  }, [dayRecords]);

  // PU Sandwich statistics for selected date
  const puStats = useMemo(() => {
    const totalKg = dayPuRecords.reduce((sum, r) => sum + (Number(r.weightUsed) || 0), 0);
    const totalNgKg = dayPuRecords.reduce((sum, r) => sum + (Number(r.ngKg) || 0), 0);
    const totalNgMeters = dayPuRecords.reduce((sum, r) => sum + (Number(r.ngMeters) || 0), 0);
    const totalSoLength = dayPuRecords.reduce((sum, r) => sum + (Number(r.soLengthMeters) || 0), 0);
    const uniqueSo = Array.from(new Set(dayPuRecords.map((r) => r.soNumber).filter(Boolean)));
    const ngPercent = totalKg > 0 ? (totalNgKg / totalKg) * 100 : 0;

    const originMap = new Map<string, { meters: number; kg: number }>();
    dayPuRecords.forEach((r) => {
      const origin = r.steelOrigin === 'อื่นๆ' ? r.customSteelOrigin || 'อื่นๆ' : r.steelOrigin || 'ไม่ระบุ';
      const prev = originMap.get(origin) || { meters: 0, kg: 0 };
      originMap.set(origin, {
        meters: prev.meters + (Number(r.soLengthMeters) || 0),
        kg: prev.kg + (Number(r.weightUsed) || 0),
      });
    });

    const originBreakdown = Array.from(originMap.entries())
      .map(([origin, val]) => ({
        origin,
        meters: val.meters,
        kg: val.kg,
        pct: totalKg > 0 ? (val.kg / totalKg) * 100 : 0,
      }))
      .sort((a, b) => b.kg - a.kg);

    return {
      count: dayPuRecords.length,
      soCount: uniqueSo.length,
      totalKg: Math.round(totalKg * 100) / 100,
      totalTons: Math.round((totalKg / 1000) * 100) / 100,
      totalNgKg: Math.round(totalNgKg * 100) / 100,
      totalNgMeters: Math.round(totalNgMeters * 100) / 100,
      totalSoLength: Math.round(totalSoLength * 100) / 100,
      ngPercent: Math.round(ngPercent * 100) / 100,
      originBreakdown,
    };
  }, [dayPuRecords]);

  // Combined chronological timeline + search filter
  const combinedFlow = useMemo<DailyFlowItem[]>(() => {
    const list: DailyFlowItem[] = [];
    if (filterLine === 'all' || filterLine === 'foil') {
      dayRecords.forEach((r) => {
        list.push({
          type: 'foil',
          data: r,
          time: r.createdAt || '',
          so: r.soNumber || '',
        });
      });
    }
    if (filterLine === 'all' || filterLine === 'sandwich') {
      dayPuRecords.forEach((p) => {
        list.push({
          type: 'sandwich',
          data: p,
          time: p.createdAt || '',
          so: p.soNumber || '',
        });
      });
    }
    list.sort((a, b) => a.time.localeCompare(b.time));

    const q = searchQuery.trim().toLowerCase();
    if (!q) return list;

    return list.filter((item) => {
      if (item.type === 'foil') {
        const r = item.data;
        return (
          String(r.soNumber || '').toLowerCase().includes(q) ||
          String(r.lotNumber || '').toLowerCase().includes(q) ||
          String(r.rollNumber || '').toLowerCase().includes(q) ||
          String(r.pattern || '').toLowerCase().includes(q) ||
          String(r.recordedBy || '').toLowerCase().includes(q) ||
          String(r.width || '').includes(q)
        );
      }
      const p = item.data;
      return (
        String(p.soNumber || '').toLowerCase().includes(q) ||
        String(p.coilColor || '').toLowerCase().includes(q) ||
        String(p.coilNumber || '').toLowerCase().includes(q) ||
        String(p.steelOrigin || '').toLowerCase().includes(q) ||
        String(p.recordedBy || '').toLowerCase().includes(q)
      );
    });
  }, [dayRecords, dayPuRecords, filterLine, searchQuery]);

  // Distinct SOs across both lines on this day
  const distinctDailySo = useMemo(() => {
    const set = new Set<string>();
    dayRecords.forEach((r) => {
      if (r.cutType !== 'non_so' && r.soNumber && r.soNumber !== 'ไม่มี SO') {
        set.add(r.soNumber);
      }
    });
    dayPuRecords.forEach((p) => {
      if (p.soNumber) set.add(p.soNumber);
    });
    return Array.from(set);
  }, [dayRecords, dayPuRecords]);

  // Thai date formatting
  const displaySelectedDate = useMemo(() => {
    try {
      const d = new Date(selectedDate + 'T12:00:00');
      return d.toLocaleDateString('th-TH', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        weekday: 'long',
      });
    } catch {
      return selectedDate;
    }
  }, [selectedDate]);

  // Chart data (Foil per cut)
  const foilChartData = useMemo<Array<{ so: string; used: number; ng: number }>>(() => {
    return dayRecords.map((r, idx) => {
      const so = r.cutType === 'non_so' || !r.soNumber ? 'ไม่มี SO' : r.soNumber;
      const round = (r.productionRound || '').trim();
      const dupCount = dayRecords.filter(
        (x) => (x.cutType === 'non_so' || !x.soNumber ? 'ไม่มี SO' : x.soNumber) === so
      ).length;
      const label = dupCount > 1 ? `${so}${round ? ` (${round})` : ` #${idx + 1}`}` : so;
      return {
        so: label,
        used: Number(r.usedMeters) || 0,
        ng: Number(r.ngMeters) || 0,
      };
    });
  }, [dayRecords]);

  // Chart data (PU Sandwich per job)
  const puChartData = useMemo<Array<{ so: string; used: number; ng: number }>>(() => {
    return dayPuRecords.map((p, idx) => {
      const so = p.soNumber || `งาน #${idx + 1}`;
      const dupCount = dayPuRecords.filter((x) => x.soNumber === p.soNumber).length;
      const label = dupCount > 1 ? `${so} #${idx + 1}` : so;
      return {
        so: label,
        used: Number(p.soLengthMeters) || 0,
        ng: Number(p.ngMeters) || 0,
      };
    });
  }, [dayPuRecords]);

  // Active chart mode based on filter + data availability
  const activeChartMode = useMemo<'foil' | 'sandwich'>(() => {
    if (filterLine === 'foil') return 'foil';
    if (filterLine === 'sandwich') return 'sandwich';
    if (foilChartData.length === 0 && puChartData.length > 0) return 'sandwich';
    return chartLineView;
  }, [filterLine, foilChartData.length, puChartData.length, chartLineView]);

  const activeChartData = activeChartMode === 'foil' ? foilChartData : puChartData;

  // Step selectedDate +/- 1 day
  const stepDay = (delta: number) => {
    const d = new Date(selectedDate + 'T12:00:00');
    d.setDate(d.getDate() + delta);
    const pad = (n: number) => String(n).padStart(2, '0');
    setSelectedDate(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
  };

  // Copy daily summary for LINE
  const handleCopyDailySummary = () => {
    if (dayRecords.length === 0 && dayPuRecords.length === 0) {
      if (showToast) showToast('ยังไม่มีรายการผลิตในวันที่เลือก', 'info');
      return;
    }

    const lines: string[] = [
      `📊 สรุปการผลิตรายวัน (Daily Production)`,
      `🏢 หลังคาเย็นสยาม (ร่มเกล้า)`,
      `📅 วันที่: ${displaySelectedDate} (${selectedDate})`,
      `📦 รวมคำสั่งซื้อทั้งหมด: ${distinctDailySo.length} SO`,
      `─────────────────────────`,
    ];

    if (dayRecords.length > 0) {
      lines.push(
        `🌀 [สายผลิตติดฟอยล์ PU]:`,
        `  • ยอดตัดลงแผ่นจริง: ${stats.totalUsed.toLocaleString('th-TH', { minimumFractionDigits: 2 })} ม.`,
        `  • เศษ NG เสีย: ${stats.totalNg.toLocaleString('th-TH', { minimumFractionDigits: 2 })} ม.`,
        `  • ประสิทธิภาพ (Yield): ${stats.yieldRate.toFixed(2)}%`,
        `  • จำนวน: ${stats.soCount} SO | เบิกฟอยล์ ${stats.rollCount} ม้วน`,
        `─────────────────────────`
      );
    }

    if (dayPuRecords.length > 0) {
      lines.push(
        `🥪 [สายผลิต PU แซนวิช (ไม่ใช้ฟอยล์)]:`,
        `  • น้ำหนักเหล็กใช้จริง: ${puStats.totalKg.toLocaleString('th-TH', { minimumFractionDigits: 2 })} กก. (${puStats.totalTons} ตัน)`,
        `  • ยอดงานผลิตตาม SO รวม: ${puStats.totalSoLength.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} เมตร`,
        `  • ยอด NG เสีย: ${puStats.totalNgKg.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} กก. (${puStats.totalNgMeters.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ม.)`,
        `  • สัดส่วน NG เสีย: ${puStats.ngPercent}%`,
        `  • จำนวน: ${puStats.soCount} SO (${puStats.count} รายการ)`,
        `─────────────────────────`
      );
    }

    lines.push(`📋 ลำดับเวลาการผลิต (Flow Timeline):`);
    combinedFlow.forEach((item, idx) => {
      if (item.type === 'foil') {
        const r = item.data;
        const sideText = r.isSilverSide ? ' [ท้องเงิน]' : r.isWhiteSide ? ' [ท้องขาว]' : '';
        lines.push(
          `${idx + 1}. [ฟอยล์] SO: ${r.soNumber || 'ไม่มี SO'} | ล็อต ${r.lotNumber} #${r.rollNumber}` +
            `\n   - ลาย ${r.pattern}${sideText} หน้า ${r.width}มม.` +
            `\n   - ตัดได้: ${r.usedMeters.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ม.` +
            (r.ngMeters > 0
              ? ` (NG: ${r.ngMeters.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ม.)`
              : '') +
            ` | โดย: ${r.recordedBy || '-'}`
        );
      } else {
        const p = item.data;
        lines.push(
          `${idx + 1}. [PU แซนวิช] SO: ${p.soNumber} | สี ${p.coilColor} #${p.coilNumber} (${p.thickness}มม.)` +
            `\n   - ชนิด: ${p.steelOrigin}` +
            (p.soLengthMeters
              ? `\n   - ผลิตได้: ${Number(p.soLengthMeters).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ม.`
              : '') +
            ` | เหล็กใช้: ${p.weightUsed.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} กก.` +
            ((p.ngMeters || 0) > 0 || (p.ngKg || 0) > 0
              ? ` (NG: ${Number(p.ngMeters || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ม. / ${Number(p.ngKg || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} กก.)`
              : '') +
            ` | โดย: ${p.recordedBy || '-'}`
        );
      }
    });

    lines.push(`─────────────────────────`);
    lines.push(`ระบบบันทึกผลการผลิต Realtime`);

    navigator.clipboard.writeText(lines.join('\n')).then(() => {
      setCopiedDaily(true);
      setTimeout(() => setCopiedDaily(false), 2500);
      if (showToast) {
        showToast('คัดลอกสรุปผลผลิตรายวัน (รวมฟอยล์ + แซนวิช) เรียบร้อยแล้ว!', 'success');
      }
    });
  };

  // Data summary for chemical stock deduction (SO + meters, excluding foil pattern)
  const chemicalSummary = useMemo(
    () =>
      buildChemicalStockExportData(records, safePuRecords, {
        startDate: selectedDate,
        endDate: selectedDate,
        groupBySO: chemGroupBySO,
        includeFoil: true,
        includePuSandwich: chemIncludePu,
        includeNgMeters: chemIncludeNg,
        includeNonSo: chemIncludeNonSo,
      }),
    [
      records,
      safePuRecords,
      selectedDate,
      chemGroupBySO,
      chemIncludePu,
      chemIncludeNg,
      chemIncludeNonSo,
    ]
  );

  const handleCopyChemicalTSV = () => {
    if (chemicalSummary.rows.length === 0) {
      if (showToast) showToast(`ไม่มีรายการผลิตที่มี SO ในวันที่ ${selectedDate}`, 'info');
      return;
    }
    const tsv = formatChemicalStockTSV(chemicalSummary.rows);
    navigator.clipboard.writeText(tsv).then(() => {
      setCopiedChemical(true);
      setTimeout(() => setCopiedChemical(false), 2500);
      if (showToast) {
        showToast(
          `คัดลอก ${chemicalSummary.rows.length} รายการ (SO + เมตร ไม่รวมท้อง) สำหรับวันที่ ${selectedDate} แล้ว`,
          'success'
        );
      }
    });
  };

  const handleDownloadChemicalCSV = () => {
    if (chemicalSummary.rows.length === 0) {
      if (showToast) showToast(`ไม่มีรายการผลิตที่มี SO ในวันที่ ${selectedDate}`, 'info');
      return;
    }
    const { filename } = downloadChemicalStockCSV(records, safePuRecords, {
      startDate: selectedDate,
      endDate: selectedDate,
      groupBySO: chemGroupBySO,
      includeFoil: true,
      includePuSandwich: chemIncludePu,
      includeNgMeters: chemIncludeNg,
      includeNonSo: chemIncludeNonSo,
      mode: chemCsvMode,
      includeHeader: true,
    });
    if (showToast) {
      showToast(`ส่งออกไฟล์ CSV: ${filename} เรียบร้อยแล้ว`, 'success');
    }
  };

  // Calendar matrix for selectedDate
  const calendarMonth = useMemo(() => {
    const base = new Date(selectedDate + 'T12:00:00');
    const y = base.getFullYear();
    const m = base.getMonth();
    const first = new Date(y, m, 1);
    const startPad = (first.getDay() + 6) % 7;
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    const prodSet = new Set(availableDates);
    const cells: { day: number | null; iso: string | null; hasProd: boolean }[] = [];
    for (let i = 0; i < startPad; i++) cells.push({ day: null, iso: null, hasProd: false });
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      cells.push({ day: d, iso, hasProd: prodSet.has(iso) });
    }
    return {
      y,
      m,
      cells,
      label: base.toLocaleDateString('th-TH', { month: 'long', year: 'numeric' }),
    };
  }, [selectedDate, availableDates]);

  const shiftCalendarMonth = (delta: number) => {
    const base = new Date(selectedDate + 'T12:00:00');
    base.setMonth(base.getMonth() + delta);
    const iso = `${base.getFullYear()}-${String(base.getMonth() + 1).padStart(2, '0')}-01`;
    const inMonth = availableDates.filter((d) => d.startsWith(iso.slice(0, 7)));
    setSelectedDate(inMonth[0] || iso);
  };

  const totalJobsCount = dayRecords.length + dayPuRecords.length;
  const foilJobShare = totalJobsCount > 0 ? Math.round((dayRecords.length / totalJobsCount) * 100) : 0;
  const sandwichJobShare = totalJobsCount > 0 ? 100 - foilJobShare : 0;

  return (
    <div ref={flowContainerRef} className="space-y-4">
      {/* Top Command Bar */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base sm:text-lg font-bold text-slate-900 tracking-tight">
                แดชบอร์ดสรุปการผลิตรายวัน
              </h2>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                · {selectedDate}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5 truncate">{displaySelectedDate}</p>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {/* Quick Date Stepper */}
            <div className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-50 p-0.5">
              <button
                type="button"
                onClick={() => stepDay(-1)}
                className="p-1.5 rounded-lg text-slate-600 hover:bg-white hover:text-slate-900 cursor-pointer transition-colors"
                title="วันก่อนหน้า"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setShowCalendar((v) => !v)}
                className="px-2.5 py-1 text-xs font-semibold text-slate-800 hover:bg-white rounded-lg cursor-pointer inline-flex items-center gap-1.5 font-mono tabular-nums"
                title="เลือกวันที่จากปฏิทิน"
              >
                <Calendar className="w-3.5 h-3.5 text-amber-600" />
                <span>{selectedDate}</span>
              </button>
              <button
                type="button"
                onClick={() => stepDay(1)}
                className="p-1.5 rounded-lg text-slate-600 hover:bg-white hover:text-slate-900 cursor-pointer transition-colors"
                title="วันถัดไป"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            {selectedDate !== todayStr && (
              <button
                type="button"
                onClick={() => setSelectedDate(todayStr)}
                className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap shrink-0"
              >
                วันนี้
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowChemicalExport((v) => !v)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors border ${
                showChemicalExport
                  ? 'bg-teal-700 text-white border-teal-700'
                  : 'bg-teal-50 hover:bg-teal-100 text-teal-900 border-teal-200'
              }`}
              title="ส่งออก CSV เฉพาะ SO และเมตร (ไม่รวมท้อง) เพื่อนำไปตัดสต็อกน้ำยา"
            >
              <Droplets className="w-3.5 h-3.5" />
              <span>CSV ตัดสต็อกน้ำยา</span>
            </button>

            <button
              type="button"
              onClick={handleCopyDailySummary}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                copiedDaily
                  ? 'bg-emerald-600 text-white'
                  : 'bg-slate-900 hover:bg-slate-800 text-white'
              }`}
            >
              {copiedDaily ? (
                <Check className="w-3.5 h-3.5" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-amber-400" />
              )}
              <span>{copiedDaily ? 'คัดลอกแล้ว' : 'คัดลอกสรุปส่ง LINE'}</span>
            </button>

            {onOpenCutModal && (
              <button
                type="button"
                onClick={onOpenCutModal}
                className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>บันทึกตัดสต๊อก</span>
              </button>
            )}
          </div>
        </div>

        {/* Collapsible Chemical Stock CSV Export Panel (SO + Meters only, no foil pattern) */}
        {showChemicalExport && (
          <div className="pt-3 border-t border-slate-200 space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <Droplets className="w-4 h-4 text-teal-700 shrink-0" />
                  <h3 className="text-xs sm:text-sm font-bold text-slate-900">
                    ส่งออก CSV ตัดสต็อกน้ำยา (SO และเมตร ไม่รวมท้อง)
                  </h3>
                  <span className="text-xs font-mono tabular-nums text-slate-500">
                    · {selectedDate} · {chemicalSummary.uniqueSoCount} SO ·{' '}
                    {formatMeters(chemicalSummary.totalMeters)} ม.
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  แยกเป็นไฟล์ CSV (UTF-8) เฉพาะเลขที่ SO และจำนวนเมตรผลิต ไม่แยกลายท้อง/ล็อต/เบอร์ม้วน
                </p>
              </div>

              <div className="flex items-center gap-2 flex-wrap shrink-0">
                <button
                  type="button"
                  onClick={handleCopyChemicalTSV}
                  disabled={chemicalSummary.rows.length === 0}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors border disabled:opacity-50 disabled:cursor-not-allowed ${
                    copiedChemical
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-white hover:bg-slate-50 text-slate-800 border-slate-300'
                  }`}
                >
                  {copiedChemical ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-teal-700" />
                  )}
                  <span>
                    {copiedChemical ? 'คัดลอก SO + เมตรแล้ว' : 'คัดลอก SO + เมตร'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={handleDownloadChemicalCSV}
                  disabled={chemicalSummary.rows.length === 0}
                  className="px-3.5 py-1.5 rounded-xl bg-teal-700 hover:bg-teal-600 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>ดาวน์โหลด CSV (.csv)</span>
                </button>
              </div>
            </div>

            {/* Export Options */}
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-slate-700 bg-slate-50 px-3 py-2 rounded-xl border border-slate-200">
              <div className="inline-flex items-center bg-white border border-slate-200 rounded-lg p-0.5 text-[11px] font-semibold">
                <button
                  type="button"
                  onClick={() => setChemCsvMode('standard')}
                  className={`px-2 py-0.5 rounded-md cursor-pointer ${
                    chemCsvMode === 'standard'
                      ? 'bg-teal-700 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  ครบ (5 คอลัมน์)
                </button>
                <button
                  type="button"
                  onClick={() => setChemCsvMode('minimal')}
                  className={`px-2 py-0.5 rounded-md cursor-pointer ${
                    chemCsvMode === 'minimal'
                      ? 'bg-teal-700 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  ย่อ (SO + เมตร)
                </button>
              </div>

              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={chemGroupBySO}
                  onChange={(e) => setChemGroupBySO(e.target.checked)}
                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                <span className="font-medium">รวมยอด SO เดียวกันเป็น 1 แถว</span>
              </label>

              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={chemIncludePu}
                  onChange={(e) => setChemIncludePu(e.target.checked)}
                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                <span className="font-medium">รวมสาย PU แซนวิชด้วย</span>
              </label>

              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={chemIncludeNg}
                  onChange={(e) => setChemIncludeNg(e.target.checked)}
                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                <span className="font-medium">รวมเมตรเสีย (NG)</span>
              </label>

              {(chemicalSummary.skippedNonSoCount > 0 || chemIncludeNonSo) && (
                <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={chemIncludeNonSo}
                    onChange={(e) => setChemIncludeNonSo(e.target.checked)}
                    className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                  />
                  <span className="font-medium">
                    รวมรายการไม่มี SO
                    {!chemIncludeNonSo && chemicalSummary.skippedNonSoCount > 0
                      ? ` (ซ่อนอยู่ ${chemicalSummary.skippedNonSoCount})`
                      : ''}
                  </span>
                </label>
              )}
            </div>

            {/* Clean Tabular Preview (Strictly No ท้อง / Pattern) */}
            {chemicalSummary.rows.length === 0 ? (
              <div className="py-5 px-4 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl">
                ไม่พบรายการผลิตที่มี SO ในวันที่ {selectedDate}
              </div>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-xl max-h-60 overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-800 text-white sticky top-0">
                    {chemCsvMode === 'minimal' ? (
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
                        <th className="px-3 py-2 text-center font-semibold">ใบงานที่รวม</th>
                      </tr>
                    )}
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {chemicalSummary.rows.map((row, idx) => (
                      <tr
                        key={`${row.date}-${row.soNumber}-${idx}`}
                        className={idx % 2 === 1 ? 'bg-slate-50' : 'bg-white'}
                      >
                        {chemCsvMode === 'minimal' ? (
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
                    {chemCsvMode === 'minimal' ? (
                      <tr>
                        <td className="px-3 py-2 text-right text-xs">
                          รวมทั้งหมด ({chemicalSummary.uniqueSoCount} SO)
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-teal-900">
                          {chemicalSummary.totalMeters.toLocaleString('th-TH', {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}{' '}
                          ม.
                        </td>
                      </tr>
                    ) : (
                      <tr>
                        <td colSpan={2} className="px-3 py-2 text-right text-xs">
                          รวมทั้งหมด ({chemicalSummary.rows.length} แถว / {chemicalSummary.uniqueSoCount} SO)
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-teal-900">
                          {chemicalSummary.totalMeters.toLocaleString('th-TH', {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}{' '}
                          ม.
                        </td>
                        <td colSpan={2} className="px-3 py-2 text-center font-mono tabular-nums text-slate-600">
                          {chemicalSummary.totalEntries} ใบงาน
                        </td>
                      </tr>
                    )}
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Collapsible Production Calendar */}
        {showCalendar && (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <div className="flex items-center justify-between mb-2">
              <button
                type="button"
                onClick={() => shiftCalendarMonth(-1)}
                className="px-2.5 py-1 text-xs font-bold text-slate-700 hover:bg-white rounded-lg border border-transparent hover:border-slate-200 cursor-pointer"
              >
                ‹ เดือนก่อน
              </button>
              <span className="text-xs font-bold text-slate-900">
                {calendarMonth.label} · มีผลิต {availableDates.length} วัน
              </span>
              <button
                type="button"
                onClick={() => shiftCalendarMonth(1)}
                className="px-2.5 py-1 text-xs font-bold text-slate-700 hover:bg-white rounded-lg border border-transparent hover:border-slate-200 cursor-pointer"
              >
                เดือนถัดไป ›
              </button>
            </div>
            <div className="grid grid-cols-7 gap-1 text-center text-[11px] text-slate-500 font-semibold mb-1">
              {['จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส', 'อา'].map((d) => (
                <div key={d}>{d}</div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {calendarMonth.cells.map((c, i) =>
                c.day == null ? (
                  <div key={`e-${i}`} className="h-8" />
                ) : (
                  <button
                    key={c.iso!}
                    type="button"
                    onClick={() => {
                      setSelectedDate(c.iso!);
                      setShowCalendar(false);
                    }}
                    className={`h-8 rounded-lg text-xs font-semibold font-mono tabular-nums cursor-pointer flex flex-col items-center justify-center transition-colors ${
                      c.iso === selectedDate
                        ? 'bg-slate-900 text-amber-300 font-bold'
                        : c.hasProd
                        ? 'bg-white text-slate-900 border border-emerald-200 hover:border-emerald-400'
                        : 'text-slate-500 hover:bg-white'
                    }`}
                    title={c.hasProd ? 'มีรายการผลิต' : undefined}
                  >
                    <span className="leading-none">{c.day}</span>
                    {c.hasProd && (
                      <span
                        className={`mt-0.5 w-1.5 h-1.5 rounded-full ${
                          c.iso === selectedDate ? 'bg-amber-400' : 'bg-emerald-500'
                        }`}
                      />
                    )}
                  </button>
                )
              )}
            </div>
          </div>
        )}

        {/* Line Filter & Search */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pt-1 border-t border-slate-100">
          <div className="inline-flex items-center bg-slate-100 p-1 rounded-xl gap-1 w-fit">
            <button
              type="button"
              onClick={() => setFilterLine('all')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer font-mono tabular-nums ${
                filterLine === 'all'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              ทุกสาย ({totalJobsCount})
            </button>
            <button
              type="button"
              onClick={() => setFilterLine('foil')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer font-mono tabular-nums ${
                filterLine === 'foil'
                  ? 'bg-amber-600 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              สายติดฟอยล์ ({dayRecords.length})
            </button>
            <button
              type="button"
              onClick={() => setFilterLine('sandwich')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer font-mono tabular-nums ${
                filterLine === 'sandwich'
                  ? 'bg-emerald-700 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              สาย PU แซนวิช ({dayPuRecords.length})
            </button>
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="ค้นหา SO, ล็อต, เบอร์, ผู้บันทึก..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-xl text-slate-800 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-slate-400"
            />
          </div>
        </div>
      </div>

      {/* KPI Dashboard Summary Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-2xl p-4 border border-slate-200 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-500">ออเดอร์ผลิตวันนี้</span>
            <span className="w-8 h-8 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
              <Factory className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-2xl font-black font-mono tabular-nums text-slate-900">
              {distinctDailySo.length}
            </span>
            <span className="text-xs text-slate-500 font-medium">SO</span>
          </div>
          <p className="text-[11px] text-slate-500 mt-2 pt-2 border-t border-slate-100 font-mono tabular-nums">
            รวม {totalJobsCount} ใบงาน · ฟอยล์ {dayRecords.length} · แซนวิช {dayPuRecords.length}
          </p>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-500">ฟอยล์ลงแผ่นจริง</span>
            <span className="w-8 h-8 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-2xl font-black font-mono tabular-nums text-emerald-700">
              {formatMeters(stats.totalUsed)}
            </span>
            <span className="text-xs text-slate-500 font-medium">ม.</span>
          </div>
          <p className="text-[11px] text-slate-500 mt-2 pt-2 border-t border-slate-100 font-mono tabular-nums">
            Yield {stats.yieldRate.toFixed(1)}% · ใช้ {stats.rollCount} ม้วน
          </p>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-500">PU แซนวิชผลิตได้</span>
            <span className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
              <Layers className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-2xl font-black font-mono tabular-nums text-slate-900">
              {formatMeters(puStats.totalSoLength)}
            </span>
            <span className="text-xs text-slate-500 font-medium">ม.</span>
          </div>
          <p className="text-[11px] text-slate-500 mt-2 pt-2 border-t border-slate-100 font-mono tabular-nums">
            เหล็ก {puStats.totalKg.toLocaleString('th-TH', { maximumFractionDigits: 1 })} กก. ({puStats.totalTons} ตัน)
          </p>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-500">ของเสีย NG ประจำวัน</span>
            <span className="w-8 h-8 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span
              className={`text-2xl font-black font-mono tabular-nums ${
                stats.totalNg + puStats.totalNgMeters > 0 ? 'text-rose-600' : 'text-slate-400'
              }`}
            >
              {formatMeters(stats.totalNg + puStats.totalNgMeters)}
            </span>
            <span className="text-xs text-slate-500 font-medium">ม.</span>
          </div>
          <p className="text-[11px] text-slate-500 mt-2 pt-2 border-t border-slate-100 font-mono tabular-nums">
            ฟอยล์ {formatMeters(stats.totalNg)} ม. ({stats.ngRate.toFixed(1)}%) · แซนวิช {puStats.totalNgKg} กก.
          </p>
        </div>
      </div>

      {/* Horizontal 4-Stage Production Flow Pipeline */}
      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Workflow className="w-4 h-4 text-amber-600 shrink-0" />
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              ขั้นตอนการผลิตรายวัน (Production Flow Summary)
            </h3>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            ฟอยล์ {foilJobShare}% · แซนวิช {sandwichJobShare}%
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {/* Stage 1: SO Intake */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 flex flex-col justify-between gap-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-mono font-bold text-slate-500">01 · รับงานผลิต</span>
              <span className="text-xs font-mono font-bold tabular-nums text-slate-900">
                {distinctDailySo.length} SO
              </span>
            </div>
            <div>
              <div className="text-sm font-bold text-slate-900">เปิดใบงานเข้าสายผลิต</div>
              <div className="text-xs text-slate-600 mt-0.5 font-mono tabular-nums">
                มี SO {stats.soCount + puStats.soCount} · ไม่มี SO {stats.nonSoCount}
              </div>
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden flex">
              <div
                className="bg-amber-500 h-full"
                style={{ width: `${foilJobShare}%` }}
              />
              <div
                className="bg-emerald-600 h-full"
                style={{ width: `${sandwichJobShare}%` }}
              />
            </div>
          </div>

          {/* Stage 2: Material Issue */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 flex flex-col justify-between gap-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-mono font-bold text-slate-500">02 · เบิกวัตถุดิบ</span>
              <Package className="w-3.5 h-3.5 text-slate-500" />
            </div>
            <div>
              <div className="text-sm font-bold text-slate-900 font-mono tabular-nums">
                {stats.rollCount} ม้วน · {puStats.count} คอยล์
              </div>
              <div className="text-xs text-slate-600 mt-0.5 font-mono tabular-nums">
                ตัดรวม {formatMeters(stats.totalDeducted)} ม. · เหล็ก {puStats.totalKg.toLocaleString('th-TH', { maximumFractionDigits: 1 })} กก.
              </div>
            </div>
            <div className="text-[11px] font-mono tabular-nums text-slate-500 flex items-center justify-between pt-1 border-t border-slate-200/70">
              <span>ม้วนฟอยล์เบิกใช้</span>
              <span className="font-bold text-slate-800">{stats.rollCount} ลูก</span>
            </div>
          </div>

          {/* Stage 3: Machine Output */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 flex flex-col justify-between gap-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-mono font-bold text-slate-500">03 · เดินเครื่องผลิต</span>
              <Scissors className="w-3.5 h-3.5 text-amber-600" />
            </div>
            <div>
              <div className="text-sm font-bold text-slate-900 font-mono tabular-nums">
                {formatMeters(stats.totalUsed + puStats.totalSoLength)} ม.
              </div>
              <div className="text-xs text-slate-600 mt-0.5 font-mono tabular-nums">
                ฟอยล์ {formatMeters(stats.totalUsed)} ม. · แซนวิช {formatMeters(puStats.totalSoLength)} ม.
              </div>
            </div>
            <div className="text-[11px] font-mono tabular-nums text-slate-500 flex items-center justify-between pt-1 border-t border-slate-200/70">
              <span>ผลผลิตลงแผ่นรวม</span>
              <span className="font-bold text-emerald-700">{totalJobsCount} รอบตัด</span>
            </div>
          </div>

          {/* Stage 4: QC & Stock Out */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 flex flex-col justify-between gap-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-mono font-bold text-slate-500">04 · คัด NG & ตัดสต๊อก</span>
              <span
                className={`text-xs font-mono font-bold tabular-nums ${
                  stats.yieldRate >= 97
                    ? 'text-emerald-600'
                    : stats.yieldRate >= 94
                    ? 'text-amber-600'
                    : 'text-rose-600'
                }`}
              >
                Yield {stats.yieldRate.toFixed(1)}%
              </span>
            </div>
            <div>
              <div className="text-sm font-bold text-slate-900 font-mono tabular-nums">
                NG ฟอยล์ {formatMeters(stats.totalNg)} ม.
              </div>
              <div className="text-xs text-slate-600 mt-0.5 font-mono tabular-nums">
                แซนวิช NG {formatMeters(puStats.totalNgMeters)} ม. ({puStats.ngPercent.toFixed(1)}%)
              </div>
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
              <div
                className={`h-full ${
                  stats.yieldRate >= 97
                    ? 'bg-emerald-600'
                    : stats.yieldRate >= 94
                    ? 'bg-amber-500'
                    : 'bg-rose-600'
                }`}
                style={{ width: `${Math.min(100, Math.max(0, stats.yieldRate))}%` }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Analytics Row: Chart + Material Breakdown */}
      {(foilChartData.length > 0 || puChartData.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left: Output & NG per Job BarChart */}
          <div className="lg:col-span-7 bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 flex flex-col justify-between space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-bold text-slate-900 text-sm sm:text-base flex items-center gap-1.5">
                  <BarChart3 className="w-4 h-4 text-emerald-600" />
                  <span>
                    กราฟยอดผลิตและ NG รายใบงาน ({activeChartMode === 'foil' ? 'สายฟอยล์' : 'PU แซนวิช'})
                  </span>
                </h3>
                <p className="text-xs text-slate-500">
                  {activeChartMode === 'foil'
                    ? 'แยกตามใบตัด · เขียว = ลงแผ่นจริง (ม.) · แดง = NG (ม.)'
                    : 'แยกตามใบงาน · เขียว = ความยาว SO (ม.) · แดง = NG (ม.)'}
                </p>
              </div>

              {filterLine === 'all' && foilChartData.length > 0 && puChartData.length > 0 && (
                <div className="inline-flex bg-slate-100 p-0.5 rounded-lg text-[11px] font-bold">
                  <button
                    type="button"
                    onClick={() => setChartLineView('foil')}
                    className={`px-2.5 py-1 rounded-md cursor-pointer ${
                      activeChartMode === 'foil'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    ฟอยล์ ({foilChartData.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartLineView('sandwich')}
                    className={`px-2.5 py-1 rounded-md cursor-pointer ${
                      activeChartMode === 'sandwich'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    แซนวิช ({puChartData.length})
                  </button>
                </div>
              )}
            </div>

            {activeChartData.length === 0 ? (
              <div className="h-56 flex items-center justify-center text-xs text-slate-400">
                ไม่มีข้อมูลกราฟสำหรับสายผลิตที่เลือกในวันนี้
              </div>
            ) : (
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={activeChartData} margin={{ top: 8, right: 8, left: -12, bottom: 20 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                    <XAxis
                      dataKey="so"
                      tick={{ fontSize: 11, fill: '#475569' }}
                      interval={0}
                      angle={-15}
                      textAnchor="end"
                    />
                    <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                    <Tooltip
                      formatter={(value: unknown) => [
                        `${Number(value || 0).toLocaleString('th-TH', { maximumFractionDigits: 2 })} ม.`,
                        '',
                      ]}
                      contentStyle={{
                        backgroundColor: '#0f172a',
                        borderRadius: '10px',
                        border: 'none',
                        color: '#fff',
                        fontSize: '12px',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                    <Bar
                      dataKey="used"
                      name={activeChartMode === 'foil' ? 'ใช้งานจริง (ม.)' : 'ความยาว SO (ม.)'}
                      fill="#16a34a"
                      radius={[4, 4, 0, 0]}
                    />
                    <Bar
                      dataKey="ng"
                      name="NG เสีย (ม.)"
                      fill="#dc2626"
                      radius={[4, 4, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* Right: Width / Pattern / Steel Distribution Dashboard */}
          <div className="lg:col-span-5 bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 space-y-4">
            <h3 className="font-bold text-slate-900 text-sm sm:text-base">
              สัดส่วนการผลิตแยกตามวัตถุดิบ
            </h3>

            {filterLine !== 'sandwich' && dayRecords.length > 0 && (
              <div className="space-y-3">
                {/* Foil by Width */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
                    <span>ฟอยล์แยกตามหน้ากว้าง</span>
                    <span className="font-mono tabular-nums text-slate-500">
                      {formatMeters(stats.totalUsed)} ม.
                    </span>
                  </div>
                  <div className="space-y-2">
                    {stats.widthBreakdown.map((item) => (
                      <div key={item.width} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-slate-800 font-mono tabular-nums">
                            {item.width} มม.
                            {item.spec ? (
                              <span className="text-slate-400 font-sans ml-1">· {item.spec}</span>
                            ) : null}
                          </span>
                          <span className="font-mono tabular-nums font-bold text-slate-900">
                            {formatMeters(item.meters)} ม.{' '}
                            <span className="text-slate-400 font-normal">
                              ({item.pct.toFixed(0)}%)
                            </span>
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className="h-full bg-amber-500 rounded-full"
                            style={{ width: `${Math.min(100, item.pct)}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Foil by Pattern */}
                <div className="space-y-2 pt-3 border-t border-slate-100">
                  <div className="text-xs font-semibold text-slate-600">ฟอยล์แยกตามลายท้อง</div>
                  <div className="space-y-2">
                    {stats.patternBreakdown.map((item) => {
                      const pStyle = getPatternStyle(item.pattern);
                      return (
                        <div key={item.pattern} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="flex items-center gap-1.5 font-medium text-slate-800">
                              <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${pStyle.dotClass}`} />
                              <span>{pStyle.name || item.pattern}</span>
                            </span>
                            <span className="font-mono tabular-nums font-bold text-slate-900">
                              {formatMeters(item.meters)} ม.{' '}
                              <span className="text-slate-400 font-normal">
                                ({item.pct.toFixed(0)}%)
                              </span>
                            </span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                            <div
                              className="h-full bg-slate-800 rounded-full"
                              style={{ width: `${Math.min(100, item.pct)}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {/* PU Sandwich Steel Origin Breakdown */}
            {(filterLine === 'sandwich' || (filterLine === 'all' && dayPuRecords.length > 0)) && (
              <div
                className={`space-y-2 ${
                  filterLine === 'all' && dayRecords.length > 0 ? 'pt-3 border-t border-slate-100' : ''
                }`}
              >
                <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
                  <span>PU แซนวิชแยกตามชนิดเหล็ก</span>
                  <span className="font-mono tabular-nums text-slate-500">
                    {puStats.totalKg.toLocaleString('th-TH', { maximumFractionDigits: 1 })} กก.
                  </span>
                </div>
                <div className="space-y-2">
                  {puStats.originBreakdown.map((item) => (
                    <div key={item.origin} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-slate-800">{item.origin}</span>
                        <span className="font-mono tabular-nums font-bold text-slate-900">
                          {item.kg.toLocaleString('th-TH', { maximumFractionDigits: 1 })} กก. ·{' '}
                          {formatMeters(item.meters)} ม.
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className="h-full bg-emerald-600 rounded-full"
                          style={{ width: `${Math.min(100, item.pct)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Detailed Chronological Production Timeline (Ledger Table) */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h3 className="font-bold text-slate-900 text-sm sm:text-base">
              ลำดับเวลาการผลิต (Production Timeline)
            </h3>
            <p className="text-xs text-slate-500">
              รายการเบิกตัดจริงตามลำดับเวลาในวันที่ {displaySelectedDate}
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums font-semibold text-slate-600">
            {combinedFlow.length} รายการ
          </span>
        </div>

        {combinedFlow.length === 0 ? (
          <div className="p-10 text-center text-slate-500 space-y-3">
            <Workflow className="w-9 h-9 text-slate-300 mx-auto stroke-1" />
            <div className="space-y-1">
              <p className="text-sm font-semibold text-slate-700">
                {searchQuery.trim()
                  ? `ไม่พบรายการที่ตรงกับ "${searchQuery}"`
                  : `ไม่มีรายการผลิตในวันที่ ${selectedDate}`}
              </p>
              <p className="text-xs text-slate-400">
                เลือกวันที่อื่นจากปฏิทินด้านบน หรือบันทึกรายการตัดสต๊อกใหม่สำหรับวันนี้
              </p>
            </div>
            {onOpenCutModal && !searchQuery.trim() && (
              <button
                type="button"
                onClick={onOpenCutModal}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold cursor-pointer transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>บันทึกตัดสต๊อกวันนี้</span>
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead className="bg-slate-50 text-slate-600 text-[11px] uppercase border-b border-slate-200 font-semibold">
                <tr>
                  <th className="px-3.5 py-2.5 text-center w-12">#</th>
                  <th className="px-3.5 py-2.5">สายผลิต</th>
                  <th className="px-3.5 py-2.5">เลขที่ SO / งาน</th>
                  <th className="px-3.5 py-2.5">ม้วน / คอยล์</th>
                  <th className="px-3.5 py-2.5">หน้ากว้าง / ชนิดเหล็ก</th>
                  <th className="px-3.5 py-2.5">ลายฟอยล์ / ความหนา</th>
                  <th className="px-3.5 py-2.5 text-right">ผลิตใช้จริง</th>
                  <th className="px-3.5 py-2.5 text-right">NG เสีย</th>
                  <th className="px-3.5 py-2.5">ผู้บันทึก</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {combinedFlow.map((item, idx) => {
                  if (item.type === 'foil') {
                    const r = item.data;
                    const pStyle = getPatternStyle(r.pattern);
                    const isNonSo = r.cutType === 'non_so' || !r.soNumber || r.soNumber === 'ไม่มี SO';
                    return (
                      <tr key={`foil-${r.id}`} className="hover:bg-slate-50 transition-colors">
                        <td className="px-3.5 py-2.5 text-center font-mono tabular-nums text-xs text-slate-400">
                          {idx + 1}
                        </td>
                        <td className="px-3.5 py-2.5 whitespace-nowrap">
                          <span className="text-xs font-bold text-amber-700">ฟอยล์</span>
                        </td>
                        <td className="px-3.5 py-2.5 font-mono text-xs font-bold text-slate-900 whitespace-nowrap">
                          {isNonSo ? (
                            <span className="text-amber-700">
                              {r.nonSoReason ? `ไม่มี SO (${r.nonSoReason})` : 'ไม่มี SO'}
                            </span>
                          ) : (
                            r.soNumber
                          )}
                        </td>
                        <td className="px-3.5 py-2.5 font-mono text-xs whitespace-nowrap">
                          <span className="inline-flex items-center gap-1.5 bg-slate-900 text-white px-2 py-0.5 rounded-md">
                            <span className="text-[10px] font-bold text-amber-400">LOT</span>
                            <span className="font-bold">{r.lotNumber}</span>
                            <span className="text-slate-500">·</span>
                            <span className="font-bold text-amber-300">#{r.rollNumber}</span>
                          </span>
                        </td>
                        <td className="px-3.5 py-2.5 font-mono tabular-nums text-xs font-semibold text-slate-700 whitespace-nowrap">
                          {r.width} มม.
                        </td>
                        <td className="px-3.5 py-2.5 text-xs whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${pStyle.dotClass}`} />
                            <span className="font-semibold text-slate-800">{pStyle.name}</span>
                            {r.isSilverSide && (
                              <span className="text-[10px] font-bold text-slate-600">· ท้องเงิน</span>
                            )}
                            {r.isWhiteSide && (
                              <span className="text-[10px] font-bold text-slate-600">· ท้องขาว</span>
                            )}
                          </div>
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-mono tabular-nums font-bold text-emerald-700 whitespace-nowrap">
                          {Number(r.usedMeters || 0).toLocaleString('th-TH', {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}{' '}
                          ม.
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-xs font-semibold text-rose-600 whitespace-nowrap">
                          {Number(r.ngMeters || 0) > 0
                            ? `${Number(r.ngMeters).toLocaleString('th-TH', {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2,
                              })} ม.`
                            : '—'}
                        </td>
                        <td className="px-3.5 py-2.5 text-xs text-slate-600 whitespace-nowrap">
                          <span className="inline-flex items-center gap-1">
                            <User className="w-3 h-3 text-slate-400" />
                            {r.recordedBy || '-'}
                          </span>
                        </td>
                      </tr>
                    );
                  }

                  const p = item.data;
                  return (
                    <tr
                      key={`sandwich-${p.id}`}
                      className="hover:bg-emerald-50/30 transition-colors"
                    >
                      <td className="px-3.5 py-2.5 text-center font-mono tabular-nums text-xs text-slate-400">
                        {idx + 1}
                      </td>
                      <td className="px-3.5 py-2.5 whitespace-nowrap">
                        <span className="text-xs font-bold text-emerald-700">PU แซนวิช</span>
                      </td>
                      <td className="px-3.5 py-2.5 font-mono text-xs font-bold text-slate-900 whitespace-nowrap">
                        {p.soNumber || 'ไม่มี SO'}
                      </td>
                      <td className="px-3.5 py-2.5 text-xs whitespace-nowrap">
                        <span className="font-semibold text-slate-900">{p.coilColor}</span>
                        <span className="font-mono text-slate-500 ml-1.5">#{p.coilNumber}</span>
                      </td>
                      <td className="px-3.5 py-2.5 text-xs text-slate-700 whitespace-nowrap">
                        {p.steelOrigin}
                        {p.customSteelOrigin ? ` (${p.customSteelOrigin})` : ''}
                      </td>
                      <td className="px-3.5 py-2.5 font-mono tabular-nums text-xs font-semibold text-slate-700 whitespace-nowrap">
                        {p.thickness} มม.
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-mono tabular-nums font-bold text-emerald-700 whitespace-nowrap">
                        {p.soLengthMeters ? (
                          <span>
                            {Number(p.soLengthMeters).toLocaleString('th-TH', {
                              minimumFractionDigits: 1,
                              maximumFractionDigits: 2,
                            })}{' '}
                            ม.
                          </span>
                        ) : (
                          <span>
                            {Number(p.weightUsed || 0).toLocaleString('th-TH', {
                              minimumFractionDigits: 2,
                            })}{' '}
                            กก.
                          </span>
                        )}
                        <span className="block text-[10px] text-slate-400 font-normal">
                          เหล็ก {Number(p.weightUsed || 0).toLocaleString('th-TH', { minimumFractionDigits: 2 })} กก.
                        </span>
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-xs font-semibold text-rose-600 whitespace-nowrap">
                        {Number(p.ngMeters || 0) > 0 || Number(p.ngKg || 0) > 0 ? (
                          <div>
                            {Number(p.ngMeters || 0) > 0
                              ? `${Number(p.ngMeters).toLocaleString('th-TH', {
                                  minimumFractionDigits: 1,
                                  maximumFractionDigits: 2,
                                })} ม.`
                              : `${Number(p.ngKg).toLocaleString('th-TH', {
                                  minimumFractionDigits: 2,
                                })} กก.`}
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-3.5 py-2.5 text-xs text-slate-600 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1">
                          <User className="w-3 h-3 text-slate-400" />
                          {p.recordedBy || '-'}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
