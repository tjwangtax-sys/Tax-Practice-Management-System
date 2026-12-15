import React, { useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Save,
  RotateCcw,
  Layers,
  ShieldCheck,
  Search,
  X,
  CheckCircle2,
  ExternalLink,
  CalendarRange,
} from 'lucide-react';
import {
  ClientRecord,
  Cp204Instalment,
  Cp204Record,
  formatCurrencyRM,
  safeNum,
  SettingValue,
  TaxPaymentFollowUpStatus,
  TaxPaymentRecord,
} from '../../types/tpms';
import { Cp204SavePayload, TaxPaymentSavePayload } from '../../context/DataContext';
import { extractFyeMonth, formatDateDDMMYYYY } from '../../lib/deadlineUtils';
import {
  findClientRecordForRow,
  formatFyeTwoDigit,
  getClientAttentionHintByLookup,
  getClientNameHighlightClassByLookup,
  isExcludedComplianceClientStatus,
  normalizeClientIdKey,
} from '../../lib/jobUtils';
import { exportToExcel } from '../../lib/exportUtils';
import { showToast } from '../../lib/toast';
import {
  computeCp204BasisDates,
  computeCp204CurrentEstimatedTax,
  generateTwelveCp204Instalments,
  getCp204InstalmentCountForYa,
  normalizeCp204Instalments,
} from './cp204Utils';

const MONTH_SHORT_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

export type MonthlySheetStatus =
  | 'Paid/Remitted'
  | 'Pending'
  | 'Revised/Lump-Sum'
  | 'Overdue/Nil';

const MONTHLY_SHEET_STATUS_OPTIONS: MonthlySheetStatus[] = [
  'Paid/Remitted',
  'Pending',
  'Revised/Lump-Sum',
  'Overdue/Nil',
];

interface MonthlyInstalmentRow {
  rowKey: string;
  record: Cp204Record;
  client: ClientRecord | null;
  instalment: Cp204Instalment;
  schedule: Cp204Instalment[];
  isDerivedSchedule: boolean;
  totalInstalments: number;
  monthLabel: string;
  ya: string;
  yeShort: string;
  yeTwoDigit: string;
  companyName: string;
  clientId: string;
  tin: string;
  noDisplay: string;
  lumpSumRange: { startNo: number; endNo: number; totalPaid: number } | null;
  amountDue: number;
  amountPaid: number;
  paymentDate: string;
  paymentReference: string;
  status: MonthlySheetStatus;
  isNil: boolean;
  isOverdue: boolean;
  pic: string;
  matchedTaxPayment: TaxPaymentRecord | null;
  isLhdnVerified: boolean;
  hasEffectiveRevision: boolean;
}

interface InlineRowEdit {
  amountPaid: string;
  paymentDate: string;
  paymentReference: string;
  status: MonthlySheetStatus;
}

interface LumpSumDraftState {
  row: MonthlyInstalmentRow;
  fromNo: number;
  toNo: number;
  paymentDate: string;
  paymentReference: string;
  totalAmount: string;
  status: 'Revised/Lump-Sum' | 'Paid/Remitted';
  saving: boolean;
}

export interface Cp204MonthlyInstalmentSheetProps {
  cp204Records: Cp204Record[];
  clients: ClientRecord[];
  taxPayments: TaxPaymentRecord[];
  settings: SettingValue[];
  isReadOnly: boolean;
  saveCp204: (record: Cp204SavePayload, existingId?: string) => Promise<string>;
  saveTaxPayment: (record: TaxPaymentSavePayload, existingId?: string) => Promise<string>;
  batchUpdateTaxPayments: (
    updates: Array<{ id: string; record: TaxPaymentSavePayload }>,
    auditSummary?: string
  ) => Promise<number>;
  onOpenClientProfile: (
    ref: { clientId?: string; clientName?: string },
    directClient?: ClientRecord
  ) => void;
  onOpenAdvancedInstalments: (recordId: string) => void;
}

function formatYearMonthLabel(ym: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec((ym || '').trim());
  if (!m) return ym || '—';
  const idx = Number(m[2]) - 1;
  return `${MONTH_SHORT_NAMES[idx] || m[2]} ${m[1]}`;
}

function shiftYearMonth(ym: string, deltaMonths: number): string {
  const m = /^(\d{4})-(\d{2})$/.exec((ym || '').trim());
  const now = new Date();
  const baseYear = m ? Number(m[1]) : now.getFullYear();
  const baseMonth = m ? Number(m[2]) - 1 : now.getMonth();
  const total = baseYear * 12 + baseMonth + deltaMonths;
  const nextYear = Math.floor(total / 12);
  const nextMonth = (((total % 12) + 12) % 12) + 1;
  return `${nextYear}-${String(nextMonth).padStart(2, '0')}`;
}

function extractInstalmentNumber(ref?: string): number | null {
  if (!ref) return null;
  const m =
    /#0*(\d{1,2})(?:\s*\/\s*\d{1,2})?/i.exec(ref) ||
    /instalment\s*(?:no\.?\s*)?0*(\d{1,2})/i.exec(ref);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n >= 1 && n <= 36 ? n : null;
}

function isTaxPaymentVerified(p?: TaxPaymentRecord | null): boolean {
  if (!p) return false;
  return p.verificationStatus === 'Verified' || p.followUpStatus === 'Verified Paid';
}

function detectLumpSumGroup(
  schedule: Cp204Instalment[],
  target: Cp204Instalment
): { startNo: number; endNo: number; totalPaid: number } | null {
  const targetPaid = safeNum(target.amountPaid);
  const targetDate = (target.paymentDate || '').trim();
  const targetRef = (target.paymentReference || '').trim().toLowerCase();
  const targetStatusLower = (target.followUpStatus || '').trim().toLowerCase();
  const targetRemarks = (target.remarks || '').trim();

  // Check explicit remark range tag e.g. "Lump-Sum #6-11"
  const tagMatch = /lump[\s-]*sum\s*#?(\d{1,2})\s*[-–to]+\s*#?(\d{1,2})/i.exec(targetRemarks);
  if (tagMatch) {
    const startNo = Math.min(Number(tagMatch[1]), Number(tagMatch[2]));
    const endNo = Math.max(Number(tagMatch[1]), Number(tagMatch[2]));
    if (
      endNo > startNo &&
      target.instalmentNo >= startNo &&
      target.instalmentNo <= endNo
    ) {
      const members = schedule.filter(
        (s) => s.instalmentNo >= startNo && s.instalmentNo <= endNo
      );
      const totalPaid =
        Math.round(
          members.reduce((sum, m) => sum + (safeNum(m.amountPaid) || safeNum(m.amountDue)), 0) *
            100
        ) / 100;
      return { startNo, endNo, totalPaid };
    }
  }

  // Otherwise detect consecutive paid instalments sharing identical paymentDate + paymentRef (or Lump-Sum status)
  if (targetPaid <= 0 || !targetDate) return null;
  const hasGroupingKey =
    Boolean(targetRef) || targetStatusLower.includes('lump');
  if (!hasGroupingKey) return null;

  const sorted = [...schedule].sort((a, b) => a.instalmentNo - b.instalmentNo);
  const idx = sorted.findIndex((s) => s.instalmentNo === target.instalmentNo);
  if (idx < 0) return null;

  const matchesGroup = (cand: Cp204Instalment): boolean => {
    if (safeNum(cand.amountPaid) <= 0) return false;
    if ((cand.paymentDate || '').trim() !== targetDate) return false;
    if (targetRef) {
      return (cand.paymentReference || '').trim().toLowerCase() === targetRef;
    }
    return (cand.followUpStatus || '').trim().toLowerCase().includes('lump');
  };

  let left = idx;
  while (
    left > 0 &&
    sorted[left - 1].instalmentNo === sorted[left].instalmentNo - 1 &&
    matchesGroup(sorted[left - 1])
  ) {
    left -= 1;
  }

  let right = idx;
  while (
    right < sorted.length - 1 &&
    sorted[right + 1].instalmentNo === sorted[right].instalmentNo + 1 &&
    matchesGroup(sorted[right + 1])
  ) {
    right += 1;
  }

  if (right > left) {
    const members = sorted.slice(left, right + 1);
    const totalPaid =
      Math.round(members.reduce((sum, m) => sum + safeNum(m.amountPaid), 0) * 100) / 100;
    return {
      startNo: sorted[left].instalmentNo,
      endNo: sorted[right].instalmentNo,
      totalPaid,
    };
  }

  return null;
}

function deriveMonthlySheetStatus(
  inst: Cp204Instalment,
  matchedTaxPayment: TaxPaymentRecord | null,
  lumpSumRange: { startNo: number; endNo: number; totalPaid: number } | null,
  todayStr: string
): MonthlySheetStatus {
  const due = Math.max(0, safeNum(inst.amountDue));
  const paid = Math.max(0, safeNum(inst.amountPaid));
  const out = Math.max(0, Math.round((due - paid) * 100) / 100);
  const fLower = (inst.followUpStatus || '').trim().toLowerCase();

  if (fLower === 'revised/lump-sum' || fLower.includes('lump') || fLower.includes('revised')) {
    return 'Revised/Lump-Sum';
  }
  if (lumpSumRange && paid > 0) {
    return 'Revised/Lump-Sum';
  }
  if (
    isTaxPaymentVerified(matchedTaxPayment) ||
    inst.paymentVerified === 'Yes' ||
    fLower === 'paid/remitted' ||
    fLower === 'paid' ||
    fLower === 'verified paid' ||
    fLower === 'paid - pending verification' ||
    (due > 0 && out <= 0.005)
  ) {
    return 'Paid/Remitted';
  }
  if (
    due <= 0.005 ||
    fLower === 'overdue/nil' ||
    fLower === 'overdue' ||
    fLower === 'nil' ||
    (out > 0.005 && Boolean(inst.dueDate) && inst.dueDate < todayStr)
  ) {
    return 'Overdue/Nil';
  }
  return 'Pending';
}

function getStatusSelectClasses(status: MonthlySheetStatus, isNil: boolean): string {
  switch (status) {
    case 'Paid/Remitted':
      return 'bg-emerald-50 text-emerald-800 border-emerald-300 font-semibold';
    case 'Revised/Lump-Sum':
      return 'bg-indigo-50 text-indigo-800 border-indigo-300 font-semibold';
    case 'Overdue/Nil':
      return isNil
        ? 'bg-slate-100 text-slate-600 border-slate-300 font-medium'
        : 'bg-rose-50 text-rose-800 border-rose-300 font-semibold';
    case 'Pending':
    default:
      return 'bg-amber-50 text-amber-800 border-amber-300 font-semibold';
  }
}

function buildCp204SavePayloadFromRecord(
  rec: Cp204Record,
  nextInstalments: Cp204Instalment[]
): Cp204SavePayload {
  return {
    cp204Id: rec.cp204Id,
    clientId: rec.clientId,
    clientName: rec.clientName,
    ya: rec.ya,
    fye: rec.fye,
    basisPeriodStart: rec.basisPeriodStart,
    basisPeriodEnd: rec.basisPeriodEnd,
    originalEstimatedTax: rec.originalEstimatedTax,
    originalSubmissionDate: rec.originalSubmissionDate,
    currentEstimatedTax: rec.currentEstimatedTax,
    statutoryCp204DueDate: rec.statutoryCp204DueDate,
    revision6thDueDate: rec.revision6thDueDate,
    revision9thDueDate: rec.revision9thDueDate,
    revision11thDueDate: rec.revision11thDueDate,
    linkedJobId: rec.linkedJobId,
    pic: rec.pic,
    reviewer: rec.reviewer,
    status: rec.status,
    acknowledgementUrl: rec.acknowledgementUrl,
    remarks: rec.remarks,
    revisions: rec.revisions || [],
    instalments: nextInstalments,
  };
}

function deriveTaxPaymentFollowUp(
  amountDue: number,
  amountPaid: number,
  dueDate: string,
  todayStr: string
): TaxPaymentFollowUpStatus {
  if (amountDue > 0 && amountPaid >= amountDue - 0.005) {
    return 'Paid - Pending Verification';
  }
  if (amountPaid > 0) {
    return 'Partially Paid';
  }
  if (dueDate && dueDate < todayStr) {
    return 'Overdue';
  }
  return 'Pending';
}

function allocateLumpSumAcrossRows(
  selectedRows: Cp204Instalment[],
  totalAmountInput: number
): Map<number, number> {
  const result = new Map<number, number>();
  let remaining = Math.max(0, Math.round(totalAmountInput * 100) / 100);
  if (selectedRows.length === 0) return result;

  selectedRows.forEach((inst, idx) => {
    const due = Math.max(0, safeNum(inst.amountDue));
    if (idx === selectedRows.length - 1) {
      // Place any remaining balance on the final selected row so total allocated matches input
      result.set(inst.instalmentNo, Math.max(0, Math.round(remaining * 100) / 100));
      remaining = 0;
    } else {
      const alloc = Math.min(due, remaining);
      const rounded = Math.max(0, Math.round(alloc * 100) / 100);
      result.set(inst.instalmentNo, rounded);
      remaining = Math.max(0, Math.round((remaining - rounded) * 100) / 100);
    }
  });
  return result;
}

export const Cp204MonthlyInstalmentSheet: React.FC<Cp204MonthlyInstalmentSheetProps> = ({
  cp204Records,
  clients,
  taxPayments,
  settings,
  isReadOnly,
  saveCp204,
  saveTaxPayment,
  batchUpdateTaxPayments,
  onOpenClientProfile,
  onOpenAdvancedInstalments,
}) => {
  const todayStr = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const currentMonthStr = useMemo(() => todayStr.slice(0, 7), [todayStr]);

  const [selectedMonth, setSelectedMonth] = useState<string>(currentMonthStr);
  const [picFilter, setPicFilter] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [search, setSearch] = useState<string>('');

  // Inline edits keyed by rowKey (`${record.id}::${instalmentNo}`)
  const [editsByRowKey, setEditsByRowKey] = useState<Record<string, InlineRowEdit>>({});
  const [savingRowKeys, setSavingRowKeys] = useState<Record<string, boolean>>({});
  const [savingAll, setSavingAll] = useState<boolean>(false);

  // Quick Lump-Sum Modal state
  const [lumpSumModal, setLumpSumModal] = useState<LumpSumDraftState | null>(null);

  // Fast lookup maps for Tax Payment Monitor rows (CP204 Instalment)
  const taxPaymentLookups = useMemo(() => {
    const byInstKey = new Map<string, TaxPaymentRecord>();
    const byMonthKey = new Map<string, TaxPaymentRecord>();
    for (const p of taxPayments) {
      if (p.paymentType !== 'CP204 Instalment') continue;
      const normCid = normalizeClientIdKey(p.clientId);
      const yaNorm = (p.ya || '').trim();
      const instNo = extractInstalmentNumber(p.referenceCaseNo);
      if (instNo !== null) {
        const k = `${normCid}|${yaNorm}|#${instNo}`;
        if (!byInstKey.has(k) || isTaxPaymentVerified(p)) {
          byInstKey.set(k, p);
        }
      }
      const dueYm = (p.dueDate || '').slice(0, 7);
      if (dueYm.length === 7) {
        const mk = `${normCid}|${yaNorm}|M:${dueYm}`;
        if (!byMonthKey.has(mk) || isTaxPaymentVerified(p)) {
          byMonthKey.set(mk, p);
        }
      }
    }
    return { byInstKey, byMonthKey };
  }, [taxPayments]);

  const findMatchingTaxPayment = (
    clientId: string,
    ya: string,
    instalmentNo: number,
    dueDate: string
  ): TaxPaymentRecord | null => {
    const normCid = normalizeClientIdKey(clientId);
    const yaNorm = (ya || '').trim();
    const byNo = taxPaymentLookups.byInstKey.get(`${normCid}|${yaNorm}|#${instalmentNo}`);
    if (byNo) return byNo;
    const dueYm = (dueDate || '').slice(0, 7);
    if (dueYm.length === 7) {
      const byM = taxPaymentLookups.byMonthKey.get(`${normCid}|${yaNorm}|M:${dueYm}`);
      if (byM) return byM;
    }
    return null;
  };

  // Build all active in-scope CP204 instalments due in `selectedMonth`
  const monthRows = useMemo<MonthlyInstalmentRow[]>(() => {
    const rows: MonthlyInstalmentRow[] = [];
    const monthLabel = formatYearMonthLabel(selectedMonth);

    for (const rec of cp204Records) {
      const matchedClient =
        findClientRecordForRow(clients, {
          clientId: rec.clientId,
          clientName: rec.clientName,
        }) || null;

      // Active in-scope corporate filter
      if (matchedClient && isExcludedComplianceClientStatus(matchedClient.clientStatus)) {
        continue;
      }
      const recStatusLower = (rec.status || '').trim().toLowerCase();
      if (
        recStatusLower.includes('exempt') ||
        recStatusLower.includes('inactive') ||
        recStatusLower === 'resigned'
      ) {
        continue;
      }

      const yaNorm = (rec.ya || '').trim();
      const resolvedFye = (rec.fye || matchedClient?.fye || '').trim();
      const fyeMonthNum = extractFyeMonth(resolvedFye);
      const yeTwoDigit = formatFyeTwoDigit(resolvedFye) || (fyeMonthNum ? String(fyeMonthNum).padStart(2, '0') : '');
      const yeShort = fyeMonthNum ? MONTH_SHORT_NAMES[fyeMonthNum - 1] : yeTwoDigit || '—';

      const effectiveEstimate =
        safeNum(rec.currentEstimatedTax) > 0
          ? Math.round(safeNum(rec.currentEstimatedTax) * 100) / 100
          : computeCp204CurrentEstimatedTax(rec.originalEstimatedTax, rec.revisions);

      const storedInstalments = normalizeCp204Instalments(rec.instalments);
      let schedule: Cp204Instalment[] = storedInstalments;
      let isDerivedSchedule = false;

      if (schedule.length === 0) {
        if (effectiveEstimate <= 0) continue;
        const basisStart =
          (rec.basisPeriodStart || '').trim() ||
          computeCp204BasisDates(yaNorm, resolvedFye).basisPeriodStart;
        if (!basisStart) continue;
        schedule = generateTwelveCp204Instalments(basisStart, effectiveEstimate, yaNorm);
        isDerivedSchedule = true;
      }

      const matchingInstalments = schedule.filter(
        (inst) => (inst.dueDate || '').slice(0, 7) === selectedMonth
      );
      if (matchingInstalments.length === 0) continue;

      const totalInstalments =
        storedInstalments.length > 0
          ? storedInstalments.length
          : getCp204InstalmentCountForYa(yaNorm);
      const effectiveClientId = (matchedClient?.clientId || rec.clientId || '').trim();
      const effectiveClientName = (matchedClient?.clientName || rec.clientName || '').trim();
      const tin = (matchedClient?.tin || '').trim();
      const pic = (rec.pic || matchedClient?.taxPic || '').trim();
      const hasEffectiveRevision = (rec.revisions || []).some((r) => {
        const s = (r.reviewStatus || '').trim().toLowerCase();
        return s === 'submitted' || s === 'approved' || s.includes('self-submit');
      });

      for (const inst of matchingInstalments) {
        const matchedTaxPay = findMatchingTaxPayment(
          effectiveClientId,
          yaNorm,
          inst.instalmentNo,
          inst.dueDate
        );
        const lumpSumRange = detectLumpSumGroup(schedule, inst);
        const status = deriveMonthlySheetStatus(inst, matchedTaxPay, lumpSumRange, todayStr);
        const due = Math.max(0, safeNum(inst.amountDue));
        const paid = Math.max(0, safeNum(inst.amountPaid));
        const out = Math.max(0, Math.round((due - paid) * 100) / 100);
        const isNil = due <= 0.005;
        const isOverdue = !isNil && out > 0.005 && Boolean(inst.dueDate) && inst.dueDate < todayStr;
        const noDisplay = lumpSumRange
          ? `${lumpSumRange.startNo}-${lumpSumRange.endNo}`
          : String(inst.instalmentNo);

        rows.push({
          rowKey: `${rec.id}::${inst.instalmentNo}`,
          record: rec,
          client: matchedClient,
          instalment: inst,
          schedule,
          isDerivedSchedule,
          totalInstalments,
          monthLabel,
          ya: yaNorm,
          yeShort,
          yeTwoDigit,
          companyName: effectiveClientName,
          clientId: effectiveClientId,
          tin,
          noDisplay,
          lumpSumRange,
          amountDue: due,
          amountPaid: paid,
          paymentDate: (inst.paymentDate || '').trim(),
          paymentReference: (inst.paymentReference || '').trim(),
          status,
          isNil,
          isOverdue,
          pic,
          matchedTaxPayment: matchedTaxPay,
          isLhdnVerified: isTaxPaymentVerified(matchedTaxPay),
          hasEffectiveRevision,
        });
      }
    }

    return rows.sort((a, b) => {
      const nameCmp = a.companyName.localeCompare(b.companyName);
      if (nameCmp !== 0) return nameCmp;
      if (a.ya !== b.ya) return a.ya.localeCompare(b.ya);
      return a.instalment.instalmentNo - b.instalment.instalmentNo;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cp204Records, clients, taxPaymentLookups, selectedMonth, todayStr]);

  const distinctPics = useMemo(() => {
    const set = new Set<string>();
    for (const r of monthRows) {
      if (r.pic) set.add(r.pic);
    }
    if (picFilter) set.add(picFilter);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [monthRows, picFilter]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return monthRows.filter((row) => {
      if (picFilter && row.pic !== picFilter) return false;
      if (statusFilter && row.status !== statusFilter) return false;
      if (q) {
        const hay = `${row.companyName} ${row.clientId} ${row.tin} ${row.ya} ${row.yeShort} ${row.pic} ${row.paymentReference} ${row.noDisplay}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [monthRows, picFilter, statusFilter, search]);

  // Monthly KPI summary (based on all in-scope rows for selectedMonth)
  const kpis = useMemo(() => {
    let totalDue = 0;
    let paidAmt = 0;
    let paidCount = 0;
    let lhdnDoneCount = 0;
    let pendingAmt = 0;
    let pendingCount = 0;
    let lumpSumCount = 0;
    let lumpSumAmt = 0;
    let overdueNilCount = 0;
    let overdueAmt = 0;

    for (const r of monthRows) {
      totalDue += r.amountDue;
      if (r.isLhdnVerified) lhdnDoneCount += 1;
      if (r.status === 'Paid/Remitted') {
        paidCount += 1;
        paidAmt += r.amountPaid > 0 ? r.amountPaid : r.amountDue;
      } else if (r.status === 'Revised/Lump-Sum') {
        lumpSumCount += 1;
        lumpSumAmt += r.amountPaid > 0 ? r.amountPaid : r.amountDue;
      } else if (r.status === 'Overdue/Nil') {
        overdueNilCount += 1;
        overdueAmt += Math.max(0, r.amountDue - r.amountPaid);
      } else {
        pendingCount += 1;
        pendingAmt += Math.max(0, r.amountDue - r.amountPaid);
      }
    }

    return {
      totalCount: monthRows.length,
      totalDue: Math.round(totalDue * 100) / 100,
      paidAmt: Math.round(paidAmt * 100) / 100,
      paidCount,
      lhdnDoneCount,
      pendingAmt: Math.round(pendingAmt * 100) / 100,
      pendingCount,
      lumpSumCount,
      lumpSumAmt: Math.round(lumpSumAmt * 100) / 100,
      overdueNilCount,
      overdueAmt: Math.round(overdueAmt * 100) / 100,
    };
  }, [monthRows]);

  const getEffectiveEdit = (row: MonthlyInstalmentRow): InlineRowEdit => {
    const existing = editsByRowKey[row.rowKey];
    if (existing) return existing;
    return {
      amountPaid: row.amountPaid > 0 ? row.amountPaid.toFixed(2) : '',
      paymentDate: row.paymentDate,
      paymentReference: row.paymentReference,
      status: row.status,
    };
  };

  const patchRowEdit = (
    row: MonthlyInstalmentRow,
    patch: Partial<InlineRowEdit>
  ) => {
    setEditsByRowKey((prev) => {
      const cur = prev[row.rowKey] || {
        amountPaid: row.amountPaid > 0 ? row.amountPaid.toFixed(2) : '',
        paymentDate: row.paymentDate,
        paymentReference: row.paymentReference,
        status: row.status,
      };
      const next: InlineRowEdit = { ...cur, ...patch };

      // Smart Excel-like ergonomics:
      // 1. Entering a Bank-In Date on an unpaid row auto-fills Amount Paid = Amount Due & Paid/Remitted
      if (
        patch.paymentDate !== undefined &&
        patch.paymentDate.trim() !== '' &&
        safeNum(cur.amountPaid) <= 0 &&
        row.amountDue > 0 &&
        patch.amountPaid === undefined
      ) {
        next.amountPaid = row.amountDue.toFixed(2);
        if (next.status === 'Pending' || next.status === 'Overdue/Nil') {
          next.status = 'Paid/Remitted';
        }
      }

      // 2. Switching Status to Paid/Remitted on an unpaid row auto-fills Amount Paid & Payment Date
      if (patch.status === 'Paid/Remitted') {
        if (safeNum(next.amountPaid) <= 0 && row.amountDue > 0) {
          next.amountPaid = row.amountDue.toFixed(2);
        }
        if (!next.paymentDate.trim()) {
          next.paymentDate = todayStr;
        }
      }

      // 3. Entering Amount Paid > 0 auto-defaults Payment Date to today if empty and updates Status
      if (patch.amountPaid !== undefined) {
        const numPaid = Math.max(0, safeNum(patch.amountPaid));
        if (numPaid > 0 && !next.paymentDate.trim()) {
          next.paymentDate = todayStr;
        }
        if (
          numPaid >= row.amountDue - 0.005 &&
          row.amountDue > 0 &&
          (next.status === 'Pending' || next.status === 'Overdue/Nil')
        ) {
          next.status = 'Paid/Remitted';
        }
      }

      return { ...prev, [row.rowKey]: next };
    });
  };

  const clearRowEdit = (rowKey: string) => {
    setEditsByRowKey((prev) => {
      if (!(rowKey in prev)) return prev;
      const copy = { ...prev };
      delete copy[rowKey];
      return copy;
    });
  };

  const dirtyRows = useMemo(
    () => monthRows.filter((r) => Boolean(editsByRowKey[r.rowKey])),
    [monthRows, editsByRowKey]
  );

  /**
   * Synchronizes updated CP204 instalment(s) to Tax Payment Monitor:
   * - Updates existing unverified rows via `batchUpdateTaxPayments` (or `saveTaxPayment` for 1 row).
   * - Creates missing rows via `saveTaxPayment` (only when amountDue > 0 or amountPaid > 0).
   * - NEVER overwrites any TaxPaymentRecord already marked Verified / LHDN Done.
   */
  const syncInstalmentsToTaxPaymentMonitor = async (
    items: Array<{
      record: Cp204Record;
      client: ClientRecord | null;
      instalment: Cp204Instalment;
      totalInstalments: number;
      extraRemark?: string;
    }>,
    auditLabel: string
  ): Promise<{ updated: number; created: number; skippedVerified: number }> => {
    const updatesToRun: Array<{ id: string; record: TaxPaymentSavePayload }> = [];
    const createsToRun: TaxPaymentSavePayload[] = [];
    let skippedVerified = 0;

    // Precompute max sequential TAXPAY number once to avoid collisions when creating multiple rows
    let maxSeq = 0;
    for (const p of taxPayments) {
      const m = /(\d+)$/.exec((p.paymentId || p.id || '').trim());
      if (m) {
        const n = Number(m[1]);
        if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
      }
    }

    const totalPad = (n: number) => String(n).padStart(2, '0');

    for (const item of items) {
      const { record, client, instalment, totalInstalments, extraRemark } = item;
      const clientId = (client?.clientId || record.clientId || '').trim();
      const clientName = (client?.clientName || record.clientName || '').trim();
      const yaNorm = (record.ya || '').trim();
      const pic = (record.pic || client?.taxPic || '').trim();
      const refLabel = `CP204 Instalment #${totalPad(instalment.instalmentNo)}/${totalPad(
        totalInstalments
      )}`;

      const existing = findMatchingTaxPayment(
        clientId,
        yaNorm,
        instalment.instalmentNo,
        instalment.dueDate
      );

      if (existing) {
        // Hard protection guard: never overwrite LHDN Done / Verified rows
        if (isTaxPaymentVerified(existing)) {
          skippedVerified += 1;
          continue;
        }

        const nextAmountDue = Math.max(0, Math.round(safeNum(instalment.amountDue) * 100) / 100);
        const nextAmountPaid = Math.max(0, Math.round(safeNum(instalment.amountPaid) * 100) / 100);
        const nextPaymentDate =
          nextAmountPaid > 0 ? (instalment.paymentDate || '').trim() : '';
        const nextPaymentRef =
          nextAmountPaid > 0 ? (instalment.paymentReference || '').trim() : '';
        const nextFollowUp = deriveTaxPaymentFollowUp(
          nextAmountDue,
          nextAmountPaid,
          instalment.dueDate || existing.dueDate || '',
          todayStr
        );
        const nextRemarks = extraRemark
          ? existing.remarks && !existing.remarks.includes(extraRemark)
            ? `${existing.remarks} | ${extraRemark}`
            : extraRemark
          : existing.remarks || `Synced from CP204 Monthly Sheet (${record.cp204Id || yaNorm})`;

        updatesToRun.push({
          id: existing.id,
          record: {
            paymentId: existing.paymentId,
            jobId: existing.jobId,
            clientId: existing.clientId,
            clientName: existing.clientName,
            paymentType: 'CP204 Instalment',
            ya: existing.ya || yaNorm,
            referenceCaseNo:
              !existing.referenceCaseNo ||
              /^CP204 Instalment #\d{2}\/1[12]$/i.test(existing.referenceCaseNo.trim())
                ? refLabel
                : existing.referenceCaseNo,
            dueDate: instalment.dueDate || existing.dueDate || '',
            amountDue: nextAmountDue,
            amountPaid: nextAmountPaid,
            paymentDate: nextPaymentDate,
            paymentReference: nextPaymentRef,
            verificationStatus:
              existing.verificationStatus === 'Rejected / Mismatch'
                ? 'Not Verified'
                : existing.verificationStatus || 'Not Verified',
            followUpStatus: nextFollowUp,
            pic: existing.pic || pic,
            remarks: nextRemarks,
          },
        });
      } else {
        const nextAmountDue = Math.max(0, Math.round(safeNum(instalment.amountDue) * 100) / 100);
        const nextAmountPaid = Math.max(0, Math.round(safeNum(instalment.amountPaid) * 100) / 100);
        // Do not create RM 0 Nil records in Tax Payment Monitor
        if (nextAmountDue <= 0.005 && nextAmountPaid <= 0.005) continue;

        maxSeq += 1;
        const nextPaymentId = `TAXPAY-${String(maxSeq).padStart(4, '0')}`;
        const nextPaymentDate =
          nextAmountPaid > 0 ? (instalment.paymentDate || '').trim() : '';
        const nextPaymentRef =
          nextAmountPaid > 0 ? (instalment.paymentReference || '').trim() : '';
        const nextFollowUp = deriveTaxPaymentFollowUp(
          nextAmountDue,
          nextAmountPaid,
          instalment.dueDate || '',
          todayStr
        );

        createsToRun.push({
          paymentId: nextPaymentId,
          clientId,
          clientName,
          paymentType: 'CP204 Instalment',
          ya: yaNorm,
          referenceCaseNo: refLabel,
          dueDate: instalment.dueDate || '',
          amountDue: nextAmountDue,
          amountPaid: nextAmountPaid,
          paymentDate: nextPaymentDate,
          paymentReference: nextPaymentRef,
          verificationStatus: 'Not Verified',
          followUpStatus: nextFollowUp,
          pic,
          remarks:
            extraRemark ||
            `Synced from CP204 Monthly Instalment Sheet (${record.cp204Id || yaNorm})`,
        });
      }
    }

    if (updatesToRun.length === 1) {
      await saveTaxPayment(updatesToRun[0].record, updatesToRun[0].id);
    } else if (updatesToRun.length > 1) {
      await batchUpdateTaxPayments(updatesToRun, auditLabel);
    }

    for (const payload of createsToRun) {
      await saveTaxPayment(payload);
    }

    return {
      updated: updatesToRun.length,
      created: createsToRun.length,
      skippedVerified,
    };
  };

  const applyInlineEditToInstalment = (
    inst: Cp204Instalment,
    edit: InlineRowEdit
  ): Cp204Instalment => {
    const amountDue = Math.max(0, safeNum(inst.amountDue));
    const amountPaid = Math.max(0, Math.round(safeNum(edit.amountPaid) * 100) / 100);
    const paymentDate = (edit.paymentDate || '').trim();
    const paymentReference = (edit.paymentReference || '').trim();
    const outstandingAmount = Math.max(0, Math.round((amountDue - amountPaid) * 100) / 100);

    return {
      ...inst,
      amountPaid,
      outstandingAmount,
      paymentDate,
      paymentReference,
      paymentVerified: amountPaid > 0 && paymentDate ? inst.paymentVerified : 'No',
      followUpStatus: edit.status,
    };
  };

  // Save a single edited row
  const handleSaveSingleRow = async (row: MonthlyInstalmentRow) => {
    const edit = editsByRowKey[row.rowKey];
    if (!edit || isReadOnly) return;

    const amountPaid = Math.max(0, Math.round(safeNum(edit.amountPaid) * 100) / 100);
    const paymentDate = (edit.paymentDate || '').trim();
    if (amountPaid > 0 && !paymentDate) {
      showToast(
        `${row.companyName} (#${row.instalment.instalmentNo}): Payment Date is required when Amount Paid > 0.`,
        'warning',
        3600
      );
      return;
    }

    setSavingRowKeys((prev) => ({ ...prev, [row.rowKey]: true }));
    try {
      const updatedInst = applyInlineEditToInstalment(row.instalment, edit);
      const nextSchedule = row.schedule.map((s) =>
        s.instalmentNo === row.instalment.instalmentNo ? updatedInst : s
      );

      await saveCp204(buildCp204SavePayloadFromRecord(row.record, nextSchedule), row.record.id);

      const syncRes = await syncInstalmentsToTaxPaymentMonitor(
        [
          {
            record: row.record,
            client: row.client,
            instalment: updatedInst,
            totalInstalments: row.totalInstalments,
          },
        ],
        `Synced CP204 Monthly Sheet update for ${row.companyName} YA ${row.ya} #${row.instalment.instalmentNo}`
      );

      clearRowEdit(row.rowKey);

      const syncNote =
        syncRes.skippedVerified > 0
          ? ' (Tax Payment Monitor row already Verified/LHDN Done — left untouched)'
          : syncRes.updated > 0
          ? ' & updated Tax Payment Monitor'
          : syncRes.created > 0
          ? ' & added to Tax Payment Monitor'
          : '';
      showToast(
        `Saved ${row.companyName} (#${row.instalment.instalmentNo})${syncNote}.`,
        'success',
        3200
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Failed to save instalment update.',
        'error',
        4000
      );
    } finally {
      setSavingRowKeys((prev) => {
        const copy = { ...prev };
        delete copy[row.rowKey];
        return copy;
      });
    }
  };

  // Save all dirty inline edits in one batch (grouped safely by CP204 record)
  const handleSaveAllDirtyRows = async () => {
    if (dirtyRows.length === 0 || isReadOnly) return;

    // Validate all rows first
    for (const row of dirtyRows) {
      const edit = editsByRowKey[row.rowKey];
      const amountPaid = Math.max(0, Math.round(safeNum(edit.amountPaid) * 100) / 100);
      if (amountPaid > 0 && !(edit.paymentDate || '').trim()) {
        showToast(
          `${row.companyName} (#${row.instalment.instalmentNo}): Payment Date is required when Amount Paid > 0.`,
          'warning',
          4000
        );
        return;
      }
    }

    setSavingAll(true);
    try {
      // Group edits by CP204 record ID
      const byRecordId = new Map<string, MonthlyInstalmentRow[]>();
      for (const row of dirtyRows) {
        const list = byRecordId.get(row.record.id) || [];
        list.push(row);
        byRecordId.set(row.record.id, list);
      }

      const taxSyncItems: Array<{
        record: Cp204Record;
        client: ClientRecord | null;
        instalment: Cp204Instalment;
        totalInstalments: number;
      }> = [];

      for (const [, recRows] of byRecordId.entries()) {
        const first = recRows[0];
        const editedByInstNo = new Map<number, Cp204Instalment>();
        for (const r of recRows) {
          const updatedInst = applyInlineEditToInstalment(r.instalment, editsByRowKey[r.rowKey]);
          editedByInstNo.set(r.instalment.instalmentNo, updatedInst);
          taxSyncItems.push({
            record: r.record,
            client: r.client,
            instalment: updatedInst,
            totalInstalments: r.totalInstalments,
          });
        }
        const nextSchedule = first.schedule.map(
          (s) => editedByInstNo.get(s.instalmentNo) || s
        );
        await saveCp204(
          buildCp204SavePayloadFromRecord(first.record, nextSchedule),
          first.record.id
        );
      }

      const syncRes = await syncInstalmentsToTaxPaymentMonitor(
        taxSyncItems,
        `CP204 Monthly Instalment Sheet batch save (${formatYearMonthLabel(selectedMonth)}, ${
          dirtyRows.length
        } instalment(s))`
      );

      setEditsByRowKey({});

      const parts: string[] = [`Saved ${dirtyRows.length} instalment(s)`];
      if (syncRes.updated > 0 || syncRes.created > 0) {
        parts.push(
          `Tax Payment Monitor: ${syncRes.updated} updated, ${syncRes.created} created`
        );
      }
      if (syncRes.skippedVerified > 0) {
        parts.push(`${syncRes.skippedVerified} LHDN Done row(s) preserved`);
      }
      showToast(parts.join(' · '), 'success', 4200);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Failed to save monthly sheet changes.',
        'error',
        4200
      );
    } finally {
      setSavingAll(false);
    }
  };

  // Open quick Lump-Sum modal for a row (e.g. #6-#11)
  const handleOpenLumpSumModal = (row: MonthlyInstalmentRow) => {
    const sorted = [...row.schedule].sort((a, b) => a.instalmentNo - b.instalmentNo);
    const clickedNo = row.instalment.instalmentNo;
    const unpaidFromClicked = sorted.filter(
      (s) =>
        s.instalmentNo >= clickedNo &&
        Math.max(0, safeNum(s.amountDue) - safeNum(s.amountPaid)) > 0.005
    );
    const defaultToNo =
      row.lumpSumRange?.endNo ||
      (unpaidFromClicked.length > 0
        ? unpaidFromClicked[unpaidFromClicked.length - 1].instalmentNo
        : sorted[sorted.length - 1]?.instalmentNo || clickedNo);
    const defaultFromNo = row.lumpSumRange?.startNo || clickedNo;

    const rangeRows = sorted.filter(
      (s) => s.instalmentNo >= defaultFromNo && s.instalmentNo <= defaultToNo
    );
    const defaultTotal =
      Math.round(
        rangeRows.reduce((sum, s) => {
          const out = Math.max(0, safeNum(s.amountDue) - safeNum(s.amountPaid));
          return sum + (out > 0.005 ? out : safeNum(s.amountDue));
        }, 0) * 100
      ) / 100;

    const edit = editsByRowKey[row.rowKey];
    setLumpSumModal({
      row,
      fromNo: defaultFromNo,
      toNo: Math.max(defaultFromNo, defaultToNo),
      paymentDate: edit?.paymentDate || row.paymentDate || todayStr,
      paymentReference: edit?.paymentReference || row.paymentReference || '',
      totalAmount: defaultTotal > 0 ? defaultTotal.toFixed(2) : '',
      status: 'Revised/Lump-Sum',
      saving: false,
    });
  };

  const handleUpdateLumpSumRange = (nextFrom: number, nextTo: number) => {
    setLumpSumModal((prev) => {
      if (!prev) return prev;
      const start = Math.min(nextFrom, nextTo);
      const end = Math.max(nextFrom, nextTo);
      const rangeRows = prev.row.schedule.filter(
        (s) => s.instalmentNo >= start && s.instalmentNo <= end
      );
      const nextSum =
        Math.round(
          rangeRows.reduce((sum, s) => {
            const out = Math.max(0, safeNum(s.amountDue) - safeNum(s.amountPaid));
            return sum + (out > 0.005 ? out : safeNum(s.amountDue));
          }, 0) * 100
        ) / 100;
      return {
        ...prev,
        fromNo: start,
        toNo: end,
        totalAmount: nextSum > 0 ? nextSum.toFixed(2) : '',
      };
    });
  };

  const handleApplyLumpSum = async () => {
    if (!lumpSumModal || isReadOnly) return;
    const { row, fromNo, toNo, paymentDate, paymentReference, totalAmount, status } =
      lumpSumModal;
    const cleanDate = paymentDate.trim();
    const cleanRef = paymentReference.trim();
    const totalNum = Math.max(0, Math.round(safeNum(totalAmount) * 100) / 100);

    if (!cleanDate) {
      showToast('Please enter a Bank-In Payment Date.', 'warning', 3000);
      return;
    }
    if (totalNum <= 0) {
      showToast('Please enter a Lump-Sum Amount greater than RM 0.00.', 'warning', 3000);
      return;
    }

    const sortedSchedule = [...row.schedule].sort((a, b) => a.instalmentNo - b.instalmentNo);
    const targetRows = sortedSchedule.filter(
      (s) => s.instalmentNo >= fromNo && s.instalmentNo <= toNo
    );
    if (targetRows.length === 0) {
      showToast('No instalments found in the selected range.', 'warning', 3000);
      return;
    }

    const allocationMap = allocateLumpSumAcrossRows(targetRows, totalNum);
    const rangeTag =
      fromNo === toNo
        ? `Instalment #${fromNo} (${formatCurrencyRM(totalNum)})`
        : `Lump-Sum #${fromNo}-${toNo} (${formatCurrencyRM(totalNum)})`;

    const updatedInstalmentsByNo = new Map<number, Cp204Instalment>();
    for (const inst of targetRows) {
      const allocPaid = allocationMap.get(inst.instalmentNo) ?? 0;
      const due = Math.max(0, safeNum(inst.amountDue));
      const nextOut = Math.max(0, Math.round((due - allocPaid) * 100) / 100);
      const cleanedOldRemark = (inst.remarks || '')
        .replace(/\|?\s*Lump-Sum\s*#\d{1,2}-\d{1,2}\s*\([^)]*\)/gi, '')
        .trim();
      const nextRemark = cleanedOldRemark ? `${cleanedOldRemark} | ${rangeTag}` : rangeTag;

      updatedInstalmentsByNo.set(inst.instalmentNo, {
        ...inst,
        amountPaid: allocPaid,
        outstandingAmount: nextOut,
        paymentDate: allocPaid > 0 ? cleanDate : inst.paymentDate,
        paymentReference: allocPaid > 0 ? cleanRef : inst.paymentReference,
        followUpStatus: status,
        remarks: nextRemark.slice(0, 500),
      });
    }

    const nextSchedule = row.schedule.map(
      (s) => updatedInstalmentsByNo.get(s.instalmentNo) || s
    );

    setLumpSumModal((prev) => (prev ? { ...prev, saving: true } : prev));
    try {
      await saveCp204(buildCp204SavePayloadFromRecord(row.record, nextSchedule), row.record.id);

      const syncItems = Array.from(updatedInstalmentsByNo.values()).map((inst) => ({
        record: row.record,
        client: row.client,
        instalment: inst,
        totalInstalments: row.totalInstalments,
        extraRemark: rangeTag,
      }));

      const syncRes = await syncInstalmentsToTaxPaymentMonitor(
        syncItems,
        `CP204 Lump-Sum ${row.companyName} YA ${row.ya} (#${fromNo}-#${toNo}, ${formatCurrencyRM(
          totalNum
        )})`
      );

      // Clear any pending inline edits for affected rows on this record
      setEditsByRowKey((prev) => {
        const copy = { ...prev };
        for (const instNo of updatedInstalmentsByNo.keys()) {
          delete copy[`${row.record.id}::${instNo}`];
        }
        return copy;
      });

      setLumpSumModal(null);

      const msgParts = [
        `Applied ${rangeTag} for ${row.companyName}`,
        `Tax Payment Monitor: ${syncRes.updated} updated, ${syncRes.created} created`,
      ];
      if (syncRes.skippedVerified > 0) {
        msgParts.push(`${syncRes.skippedVerified} LHDN Done row(s) preserved`);
      }
      showToast(msgParts.join(' · '), 'success', 4500);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Failed to apply lump-sum update.',
        'error',
        4200
      );
      setLumpSumModal((prev) => (prev ? { ...prev, saving: false } : prev));
    }
  };

  // Export Monthly Sheet (.xlsx) in exact column order:
  // Month, YA, YE, Company Name, Tax No., No., Amount, BANK IN, PIC
  const handleExportMonthlySheet = () => {
    const monthLabel = formatYearMonthLabel(selectedMonth);
    const cols = [
      { key: 'month', label: 'Month' },
      { key: 'ya', label: 'YA' },
      { key: 'ye', label: 'YE' },
      { key: 'companyName', label: 'Company Name' },
      { key: 'taxNo', label: 'Tax No.' },
      { key: 'no', label: 'No.' },
      { key: 'amount', label: 'Amount' },
      { key: 'bankIn', label: 'BANK IN' },
      { key: 'pic', label: 'PIC' },
    ];

    const exportRows = filteredRows.map((row) => {
      const edit = editsByRowKey[row.rowKey];
      const effectivePaid = edit ? Math.max(0, safeNum(edit.amountPaid)) : row.amountPaid;
      const effectiveDate = edit ? edit.paymentDate.trim() : row.paymentDate;
      const effectiveRef = edit ? edit.paymentReference.trim() : row.paymentReference;
      const effectiveAmount = row.lumpSumRange
        ? row.lumpSumRange.totalPaid
        : effectivePaid > 0
        ? effectivePaid
        : row.amountDue;

      let bankInStr = '';
      if (effectiveDate) {
        bankInStr = `${formatDateDDMMYYYY(effectiveDate)}${
          effectiveRef ? ` (${effectiveRef})` : ''
        }`;
      } else if (effectiveRef) {
        bankInStr = effectiveRef;
      }

      return {
        month: row.monthLabel,
        ya: row.ya,
        ye: row.yeShort,
        companyName: row.companyName,
        taxNo: row.tin,
        no: row.noDisplay,
        amount: Math.round(effectiveAmount * 100) / 100,
        bankIn: bankInStr,
        pic: row.pic,
      };
    });

    exportToExcel(
      `CP204_Monthly_Instalment_Sheet_${selectedMonth}`,
      `CP204 ${monthLabel}`,
      cols,
      exportRows
    );
    showToast(
      `Exported ${exportRows.length} row(s) for ${monthLabel} (.xlsx).`,
      'success',
      2600
    );
  };

  const monthLabel = formatYearMonthLabel(selectedMonth);

  return (
    <div className="space-y-3.5">
      {/* Compact Monthly Control Summary Cards (Click to Filter by Status) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => setStatusFilter('')}
          className={`text-left bg-white border rounded-lg px-3.5 py-2.5 transition-colors cursor-pointer ${
            statusFilter === ''
              ? 'border-teal-500 ring-1 ring-teal-500/20'
              : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Due in {monthLabel}
          </div>
          <div className="mt-0.5 font-mono tabular-nums text-base font-bold text-slate-900">
            {formatCurrencyRM(kpis.totalDue)}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {kpis.totalCount} active instalment{kpis.totalCount === 1 ? '' : 's'}
          </div>
        </button>

        <button
          type="button"
          onClick={() =>
            setStatusFilter((prev) => (prev === 'Paid/Remitted' ? '' : 'Paid/Remitted'))
          }
          className={`text-left bg-white border rounded-lg px-3.5 py-2.5 transition-colors cursor-pointer ${
            statusFilter === 'Paid/Remitted'
              ? 'border-emerald-500 ring-1 ring-emerald-500/20 bg-emerald-50/30'
              : 'border-slate-200 hover:border-emerald-300'
          }`}
        >
          <div className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700">
            Paid / Remitted
          </div>
          <div className="mt-0.5 font-mono tabular-nums text-base font-bold text-emerald-700">
            {formatCurrencyRM(kpis.paidAmt)}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {kpis.paidCount} paid · {kpis.lhdnDoneCount} LHDN Done
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter((prev) => (prev === 'Pending' ? '' : 'Pending'))}
          className={`text-left bg-white border rounded-lg px-3.5 py-2.5 transition-colors cursor-pointer ${
            statusFilter === 'Pending'
              ? 'border-amber-500 ring-1 ring-amber-500/20 bg-amber-50/30'
              : 'border-slate-200 hover:border-amber-300'
          }`}
        >
          <div className="text-[11px] font-semibold uppercase tracking-wide text-amber-700">
            Pending Follow-Up
          </div>
          <div className="mt-0.5 font-mono tabular-nums text-base font-bold text-amber-700">
            {formatCurrencyRM(kpis.pendingAmt)}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {kpis.pendingCount} pending · {kpis.lumpSumCount} revised/lump-sum
          </div>
        </button>

        <button
          type="button"
          onClick={() =>
            setStatusFilter((prev) => (prev === 'Overdue/Nil' ? '' : 'Overdue/Nil'))
          }
          className={`text-left bg-white border rounded-lg px-3.5 py-2.5 transition-colors cursor-pointer ${
            statusFilter === 'Overdue/Nil'
              ? 'border-rose-500 ring-1 ring-rose-500/20 bg-rose-50/30'
              : 'border-slate-200 hover:border-rose-300'
          }`}
        >
          <div className="text-[11px] font-semibold uppercase tracking-wide text-rose-700">
            Overdue / Nil
          </div>
          <div className="mt-0.5 font-mono tabular-nums text-base font-bold text-rose-700">
            {formatCurrencyRM(kpis.overdueAmt)}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {kpis.overdueNilCount} item{kpis.overdueNilCount === 1 ? '' : 's'}
          </div>
        </button>
      </div>

      {/* Excel Control Sheet Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-3 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          {/* Month Selector with Prev / Next / Today */}
          <div className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 overflow-hidden">
            <button
              type="button"
              onClick={() => setSelectedMonth((m) => shiftYearMonth(m, -1))}
              className="px-2 py-1.5 text-slate-600 hover:bg-slate-200/70 transition-colors"
              title="Previous Month"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <input
              type="month"
              value={selectedMonth}
              onChange={(e) => {
                if (e.target.value) setSelectedMonth(e.target.value);
              }}
              aria-label="Select Instalment Month"
              className="px-2 py-1 text-xs font-semibold font-mono bg-white text-slate-900 border-x border-slate-200 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setSelectedMonth((m) => shiftYearMonth(m, 1))}
              className="px-2 py-1.5 text-slate-600 hover:bg-slate-200/70 transition-colors"
              title="Next Month"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {selectedMonth !== currentMonthStr && (
            <button
              type="button"
              onClick={() => setSelectedMonth(currentMonthStr)}
              className="px-2 py-1.5 text-[11px] font-medium text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-md"
            >
              This Month ({formatYearMonthLabel(currentMonthStr)})
            </button>
          )}

          {/* Search */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search company, TIN, ref..."
              className="pl-8 pr-7 py-1.5 text-xs bg-white border border-slate-200 rounded-md w-48 sm:w-56 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          {/* PIC Filter */}
          <select
            value={picFilter}
            onChange={(e) => setPicFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
          >
            <option value="">All PIC</option>
            {distinctPics.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>

          {/* Status Filter */}
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
          >
            <option value="">All Statuses</option>
            {MONTHLY_SHEET_STATUS_OPTIONS.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>

          {(picFilter || statusFilter || search.trim()) && (
            <button
              type="button"
              onClick={() => {
                setPicFilter('');
                setStatusFilter('');
                setSearch('');
              }}
              className="px-2 py-1.5 text-[11px] font-medium text-slate-600 hover:text-slate-900 hover:underline"
            >
              Reset
            </button>
          )}
        </div>

        {/* Right Actions: Save All & Export */}
        <div className="flex flex-wrap items-center gap-2">
          {!isReadOnly && dirtyRows.length > 0 && (
            <>
              <button
                type="button"
                disabled={savingAll}
                onClick={() => setEditsByRowKey({})}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md disabled:opacity-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Discard ({dirtyRows.length})
              </button>
              <button
                type="button"
                disabled={savingAll}
                onClick={() => void handleSaveAllDirtyRows()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md disabled:opacity-50 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                {savingAll ? 'Saving & Syncing...' : `Save All Changes (${dirtyRows.length})`}
              </button>
            </>
          )}

          <button
            type="button"
            onClick={handleExportMonthlySheet}
            disabled={filteredRows.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-md disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export Monthly Sheet (.xlsx)
          </button>
        </div>
      </div>

      {/* Helper Banner */}
      <div className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-600 flex flex-wrap items-center justify-between gap-2">
        <span>
          Showing <strong className="text-slate-900">{filteredRows.length}</strong> of{' '}
          <strong className="text-slate-900">{monthRows.length}</strong> active CP204 instalment
          {monthRows.length === 1 ? '' : 's'} due in{' '}
          <strong className="text-slate-900">{monthLabel}</strong>. Inline saves automatically
          update the CP204 schedule and sync unverified rows to Tax Payment Monitor (rows already
          marked <strong className="text-emerald-700">LHDN Done</strong> are never overwritten).
        </span>
      </div>

      {/* Excel-Style Monthly Control Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="max-h-[calc(100vh-120px)] overflow-auto relative">
          <table className="w-full text-xs border-collapse">
            <thead className="sticky top-0 z-20 bg-slate-100 border-b border-slate-200 text-slate-700">
              <tr>
                <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap w-[78px]">
                  Month
                </th>
                <th className="px-2 py-2 text-center font-semibold whitespace-nowrap w-[54px]">
                  YA
                </th>
                <th className="px-2 py-2 text-center font-semibold whitespace-nowrap w-[54px]">
                  YE
                </th>
                <th className="sticky left-0 z-30 bg-slate-100 px-2.5 py-2 text-left font-semibold whitespace-nowrap min-w-[200px] max-w-[240px] shadow-[inset_-1px_0_0_#e2e8f0]">
                  Company Name
                </th>
                <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap min-w-[116px]">
                  Tax No. (TIN)
                </th>
                <th className="px-2 py-2 text-center font-semibold whitespace-nowrap w-[74px]">
                  No.
                </th>
                <th className="px-2.5 py-2 text-right font-semibold whitespace-nowrap min-w-[138px]">
                  Amount (RM)
                </th>
                <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap min-w-[235px]">
                  Bank-In (Date &amp; Ref)
                </th>
                <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap min-w-[146px]">
                  Status
                </th>
                <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap w-[84px]">
                  PIC
                </th>
                <th className="sticky right-0 z-30 bg-slate-100 px-2.5 py-2 text-right font-semibold whitespace-nowrap border-l border-slate-200 shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.08)] min-w-[136px]">
                  Action
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={11} className="px-4 py-12 text-center text-slate-500">
                    {monthRows.length === 0
                      ? `No active in-scope CP204 instalments are due in ${monthLabel}. Use the month arrows above to switch months.`
                      : 'No instalments match the current PIC, Status, or Search filter.'}
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => {
                  const isDirty = Boolean(editsByRowKey[row.rowKey]);
                  const isSaving = Boolean(savingRowKeys[row.rowKey]) || savingAll;
                  const edit = getEffectiveEdit(row);
                  const editPaidNum = Math.max(0, safeNum(edit.amountPaid));
                  const missingDateWarning = editPaidNum > 0 && !edit.paymentDate.trim();

                  const clientAlertLookup = {
                    clientDocId: row.client?.id,
                    clientId: row.clientId,
                    clientName: row.companyName,
                    fallbackStatus: row.client?.clientStatus || row.record.status,
                  };
                  const clientNameClass = getClientNameHighlightClassByLookup(
                    clients,
                    clientAlertLookup,
                    settings
                  );
                  const attentionHint = getClientAttentionHintByLookup(
                    clients,
                    clientAlertLookup,
                    settings
                  );

                  return (
                    <tr
                      key={row.rowKey}
                      className={`group align-top transition-colors ${
                        isDirty ? 'bg-amber-50/40 hover:bg-amber-50/70' : 'hover:bg-slate-50/80'
                      }`}
                    >
                      {/* Month */}
                      <td className="px-2.5 py-2 whitespace-nowrap font-mono text-[11px] text-slate-700">
                        <div>{row.monthLabel}</div>
                        <div className="text-[10px] text-slate-400">
                          Due {formatDateDDMMYYYY(row.instalment.dueDate)}
                        </div>
                      </td>

                      {/* YA */}
                      <td className="px-2 py-2 text-center font-mono font-semibold text-slate-900 whitespace-nowrap">
                        {row.ya}
                      </td>

                      {/* YE (month) */}
                      <td className="px-2 py-2 text-center whitespace-nowrap">
                        <span
                          className="font-mono text-slate-800 font-medium"
                          title={`FYE Month ${row.yeTwoDigit || '—'}`}
                        >
                          {row.yeShort}
                        </span>
                        {row.yeTwoDigit && (
                          <div className="text-[10px] font-mono text-slate-400">
                            {row.yeTwoDigit}
                          </div>
                        )}
                      </td>

                      {/* Company Name (sticky left) */}
                      <td
                        className={`sticky left-0 z-10 px-2.5 py-2 min-w-[200px] max-w-[240px] shadow-[inset_-1px_0_0_#e2e8f0] ${
                          isDirty
                            ? 'bg-amber-50/90 group-hover:bg-amber-50'
                            : 'bg-white group-hover:bg-slate-50'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            onOpenClientProfile(
                              { clientId: row.clientId, clientName: row.companyName },
                              row.client || undefined
                            )
                          }
                          className={`text-left font-medium leading-snug line-clamp-2 hover:underline cursor-pointer block ${clientNameClass}`}
                          title={
                            attentionHint
                              ? `${row.companyName} — ${attentionHint}`
                              : `${row.companyName} — Open Client Profile`
                          }
                        >
                          {row.companyName}
                        </button>
                        <div className="flex items-center gap-1.5 mt-0.5 text-[10px] font-mono text-slate-400">
                          <span>{row.clientId}</span>
                          {row.hasEffectiveRevision && (
                            <span className="px-1 py-0.2 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 font-sans font-semibold">
                              CP204A
                            </span>
                          )}
                          {row.isDerivedSchedule && (
                            <span
                              className="px-1 py-0.2 rounded bg-slate-100 text-slate-500 border border-slate-200 font-sans"
                              title="Derived from CP204 estimate; saving will materialize the monthly schedule"
                            >
                              Auto-Sched
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Tax No. (TIN) */}
                      <td className="px-2.5 py-2 font-mono text-[11px] text-slate-700 whitespace-nowrap">
                        {row.tin || '—'}
                      </td>

                      {/* No. (Instalment # or range e.g. 6-11) */}
                      <td className="px-2 py-2 text-center whitespace-nowrap">
                        <span
                          className={`inline-flex items-center justify-center px-2 py-0.5 rounded font-mono text-[11px] font-semibold border ${
                            row.lumpSumRange
                              ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                              : 'bg-slate-100 text-slate-800 border-slate-200'
                          }`}
                          title={
                            row.lumpSumRange
                              ? `Lump-sum range #${row.lumpSumRange.startNo} to #${row.lumpSumRange.endNo} (Total ${formatCurrencyRM(
                                  row.lumpSumRange.totalPaid
                                )})`
                              : `Instalment #${row.instalment.instalmentNo} of ${row.totalInstalments}`
                          }
                        >
                          {row.noDisplay}
                        </span>
                        <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                          #{row.instalment.instalmentNo}/{row.totalInstalments}
                        </div>
                      </td>

                      {/* Amount (Due + Inline Amount Paid) */}
                      <td className="px-2.5 py-1.5 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1 mb-1">
                          <span className="text-[10px] text-slate-400">Due</span>
                          <span className="font-mono tabular-nums font-semibold text-slate-900">
                            {formatCurrencyRM(row.amountDue)}
                          </span>
                        </div>
                        {isReadOnly ? (
                          <div className="font-mono tabular-nums text-[11px] text-emerald-700">
                            Paid: {formatCurrencyRM(row.amountPaid)}
                          </div>
                        ) : (
                          <div className="flex items-center justify-end gap-1">
                            <span className="text-[10px] text-slate-400">Paid</span>
                            <input
                              type="number"
                              step="0.01"
                              min={0}
                              value={edit.amountPaid}
                              onChange={(e) =>
                                patchRowEdit(row, { amountPaid: e.target.value })
                              }
                              placeholder={row.amountDue.toFixed(2)}
                              aria-label={`Amount Paid for ${row.companyName}`}
                              className="w-24 px-1.5 py-1 text-[11px] font-mono text-right bg-white border border-slate-200 rounded focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                            />
                          </div>
                        )}
                        {row.lumpSumRange && (
                          <div className="text-[10px] font-mono text-indigo-700 mt-0.5">
                            Sum: {formatCurrencyRM(row.lumpSumRange.totalPaid)}
                          </div>
                        )}
                      </td>

                      {/* Bank-In (Payment Date & Ref) */}
                      <td className="px-2.5 py-1.5 whitespace-nowrap">
                        {isReadOnly ? (
                          <div className="font-mono text-[11px] text-slate-700">
                            <div>{row.paymentDate ? formatDateDDMMYYYY(row.paymentDate) : '—'}</div>
                            {row.paymentReference && (
                              <div className="text-[10px] text-slate-500 truncate max-w-[200px]">
                                {row.paymentReference}
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="flex flex-col gap-1">
                            <div className="flex items-center gap-1">
                              <input
                                type="date"
                                value={edit.paymentDate}
                                onChange={(e) =>
                                  patchRowEdit(row, { paymentDate: e.target.value })
                                }
                                aria-label={`Bank-In Date for ${row.companyName}`}
                                className={`w-[118px] px-1.5 py-1 text-[11px] font-mono bg-white border rounded focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700 ${
                                  missingDateWarning
                                    ? 'border-rose-400 bg-rose-50/40'
                                    : 'border-slate-200'
                                }`}
                              />
                              <input
                                type="text"
                                maxLength={80}
                                value={edit.paymentReference}
                                onChange={(e) =>
                                  patchRowEdit(row, { paymentReference: e.target.value })
                                }
                                placeholder="Bank-In / FPX Ref"
                                aria-label={`Payment Reference for ${row.companyName}`}
                                className="w-[116px] px-1.5 py-1 text-[11px] font-mono bg-white border border-slate-200 rounded focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                              />
                            </div>
                            {missingDateWarning && (
                              <span className="text-[10px] text-rose-600">
                                Payment Date required
                              </span>
                            )}
                          </div>
                        )}
                      </td>

                      {/* Status (Color-Coded) */}
                      <td className="px-2.5 py-1.5 whitespace-nowrap">
                        <div className="flex flex-col gap-1">
                          {isReadOnly ? (
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] border w-fit ${getStatusSelectClasses(
                                row.status,
                                row.isNil
                              )}`}
                            >
                              {row.status === 'Overdue/Nil'
                                ? row.isNil
                                  ? 'Nil'
                                  : 'Overdue'
                                : row.status}
                            </span>
                          ) : (
                            <select
                              value={edit.status}
                              onChange={(e) =>
                                patchRowEdit(row, {
                                  status: e.target.value as MonthlySheetStatus,
                                })
                              }
                              aria-label={`Status for ${row.companyName}`}
                              className={`w-full px-2 py-1 text-[11px] rounded border focus:outline-none focus:ring-2 focus:ring-teal-600/20 ${getStatusSelectClasses(
                                edit.status,
                                row.isNil
                              )}`}
                            >
                              {MONTHLY_SHEET_STATUS_OPTIONS.map((st) => (
                                <option key={st} value={st} className="bg-white text-slate-800">
                                  {st}
                                </option>
                              ))}
                            </select>
                          )}

                          {row.isLhdnVerified && (
                            <span
                              className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-700"
                              title="Already marked Paid to LHDN Done (Verified) in Tax Payment Monitor — protected from auto-overwrite"
                            >
                              <ShieldCheck className="w-3 h-3 shrink-0" />
                              LHDN Done (Protected)
                            </span>
                          )}
                        </div>
                      </td>

                      {/* PIC */}
                      <td className="px-2.5 py-2 text-slate-700 whitespace-nowrap truncate max-w-[90px]">
                        <span title={row.pic || '—'}>{row.pic || '—'}</span>
                      </td>

                      {/* Action (sticky right) */}
                      <td
                        className={`sticky right-0 z-10 px-2.5 py-1.5 text-right whitespace-nowrap border-l border-slate-100 shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.08)] ${
                          isDirty
                            ? 'bg-amber-50/90 group-hover:bg-amber-50'
                            : 'bg-white group-hover:bg-slate-50'
                        }`}
                      >
                        <div className="inline-flex items-center gap-1">
                          {!isReadOnly && isDirty && (
                            <>
                              <button
                                type="button"
                                disabled={isSaving}
                                onClick={() => void handleSaveSingleRow(row)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded disabled:opacity-50 cursor-pointer"
                                title="Save & sync to Tax Payment Monitor"
                              >
                                <Save className="w-3 h-3" />
                                Save
                              </button>
                              <button
                                type="button"
                                disabled={isSaving}
                                onClick={() => clearRowEdit(row.rowKey)}
                                className="p-1 text-slate-500 hover:text-slate-800 hover:bg-slate-200/70 rounded"
                                title="Reset edits"
                              >
                                <RotateCcw className="w-3 h-3" />
                              </button>
                            </>
                          )}
                          {!isReadOnly && (
                            <button
                              type="button"
                              disabled={isSaving}
                              onClick={() => handleOpenLumpSumModal(row)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-indigo-800 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded disabled:opacity-50 cursor-pointer"
                              title="Apply one Bank-In date/ref and lump-sum total across consecutive instalments (e.g. #6-#11)"
                            >
                              <Layers className="w-3 h-3" />
                              Lump-Sum
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onOpenAdvancedInstalments(row.record.id)}
                            className="p-1 text-slate-500 hover:text-teal-800 hover:bg-teal-50 rounded"
                            title="Open full CP204 Instalments Tracker"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Quick Lump-Sum Modal (e.g. #6-#11) */}
      {lumpSumModal && (() => {
        const { row, fromNo, toNo, paymentDate, paymentReference, totalAmount, status, saving } =
          lumpSumModal;
        const sortedSchedule = [...row.schedule].sort((a, b) => a.instalmentNo - b.instalmentNo);
        const targetRows = sortedSchedule.filter(
          (s) => s.instalmentNo >= fromNo && s.instalmentNo <= toNo
        );
        const targetDueSum =
          Math.round(targetRows.reduce((sum, s) => sum + safeNum(s.amountDue), 0) * 100) / 100;
        const enteredTotal = Math.max(0, Math.round(safeNum(totalAmount) * 100) / 100);
        const allocPreview = allocateLumpSumAcrossRows(targetRows, enteredTotal);

        return (
          <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
            <div className="bg-white rounded-xl border border-slate-200 shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
              {/* Header */}
              <div className="px-5 py-3.5 border-b border-slate-200 bg-indigo-50/60 flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                    <Layers className="w-4 h-4 text-indigo-700" />
                    Lump-Sum Bank-In (Multiple Consecutive Instalments)
                  </h3>
                  <p className="text-[11px] text-slate-600 mt-0.5">
                    <strong className="text-slate-900">{row.companyName}</strong> ({row.clientId}) ·
                    TIN: <span className="font-mono">{row.tin || '—'}</span> · YA{' '}
                    <span className="font-mono font-semibold">{row.ya}</span> · YE {row.yeShort}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => !saving && setLumpSumModal(null)}
                  className="p-1 text-slate-400 hover:text-slate-700 rounded"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Body */}
              <div className="p-5 space-y-4 overflow-y-auto">
                {/* Range Controls */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      From Instalment #
                    </label>
                    <select
                      value={fromNo}
                      onChange={(e) => handleUpdateLumpSumRange(Number(e.target.value), toNo)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md"
                    >
                      {sortedSchedule.map((s) => (
                        <option key={s.instalmentNo} value={s.instalmentNo}>
                          #{s.instalmentNo} ({formatYearMonthLabel((s.dueDate || '').slice(0, 7))})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      To Instalment #
                    </label>
                    <select
                      value={toNo}
                      onChange={(e) => handleUpdateLumpSumRange(fromNo, Number(e.target.value))}
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md"
                    >
                      {sortedSchedule.map((s) => (
                        <option key={s.instalmentNo} value={s.instalmentNo}>
                          #{s.instalmentNo} ({formatYearMonthLabel((s.dueDate || '').slice(0, 7))})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Bank-In Date <span className="text-rose-600">*</span>
                    </label>
                    <input
                      type="date"
                      value={paymentDate}
                      onChange={(e) =>
                        setLumpSumModal((p) => (p ? { ...p, paymentDate: e.target.value } : p))
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Status
                    </label>
                    <select
                      value={status}
                      onChange={(e) =>
                        setLumpSumModal((p) =>
                          p
                            ? {
                                ...p,
                                status: e.target.value as 'Revised/Lump-Sum' | 'Paid/Remitted',
                              }
                            : p
                        )
                      }
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                    >
                      <option value="Revised/Lump-Sum">Revised/Lump-Sum</option>
                      <option value="Paid/Remitted">Paid/Remitted</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Payment Ref / Bank-In Ref
                    </label>
                    <input
                      type="text"
                      maxLength={80}
                      value={paymentReference}
                      onChange={(e) =>
                        setLumpSumModal((p) =>
                          p ? { ...p, paymentReference: e.target.value } : p
                        )
                      }
                      placeholder="e.g. FPX / ByrHASiL Receipt No."
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-[11px] font-medium text-slate-600">
                        Total Lump-Sum Amount (RM) <span className="text-rose-600">*</span>
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          setLumpSumModal((p) =>
                            p ? { ...p, totalAmount: targetDueSum.toFixed(2) } : p
                          )
                        }
                        className="text-[10px] font-medium text-indigo-700 hover:underline"
                      >
                        Match Due ({formatCurrencyRM(targetDueSum)})
                      </button>
                    </div>
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      value={totalAmount}
                      onChange={(e) =>
                        setLumpSumModal((p) => (p ? { ...p, totalAmount: e.target.value } : p))
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono font-semibold text-right bg-white border border-slate-200 rounded-md"
                    />
                  </div>
                </div>

                {/* Live Allocation & Tax Payment Monitor Sync Preview */}
                <div>
                  <div className="flex items-center justify-between text-[11px] text-slate-600 mb-1.5">
                    <span className="font-semibold text-slate-800 flex items-center gap-1">
                      <CalendarRange className="w-3.5 h-3.5 text-indigo-600" />
                      Affected Instalments (#{fromNo}–#{toNo}, {targetRows.length} row
                      {targetRows.length === 1 ? '' : 's'})
                    </span>
                    <span>
                      Scheduled Due:{' '}
                      <strong className="font-mono text-slate-900">
                        {formatCurrencyRM(targetDueSum)}
                      </strong>
                    </span>
                  </div>
                  <div className="border border-slate-200 rounded-lg overflow-hidden max-h-56 overflow-y-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
                        <tr>
                          <th className="px-2.5 py-1.5 text-center font-semibold">No.</th>
                          <th className="px-2.5 py-1.5 text-left font-semibold">Due Date</th>
                          <th className="px-2.5 py-1.5 text-right font-semibold">Amount Due</th>
                          <th className="px-2.5 py-1.5 text-right font-semibold">
                            New Paid Alloc.
                          </th>
                          <th className="px-2.5 py-1.5 text-left font-semibold">
                            Tax Payment Sync
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {targetRows.map((inst) => {
                          const alloc = allocPreview.get(inst.instalmentNo) ?? 0;
                          const matchedTp = findMatchingTaxPayment(
                            row.clientId,
                            row.ya,
                            inst.instalmentNo,
                            inst.dueDate
                          );
                          const isProtected = isTaxPaymentVerified(matchedTp);
                          return (
                            <tr key={inst.instalmentNo} className="hover:bg-slate-50/70">
                              <td className="px-2.5 py-1.5 text-center font-mono font-semibold">
                                #{inst.instalmentNo}
                              </td>
                              <td className="px-2.5 py-1.5 font-mono text-slate-600">
                                {formatDateDDMMYYYY(inst.dueDate)}
                              </td>
                              <td className="px-2.5 py-1.5 text-right font-mono text-slate-700">
                                {formatCurrencyRM(inst.amountDue)}
                              </td>
                              <td className="px-2.5 py-1.5 text-right font-mono font-semibold text-indigo-800">
                                {formatCurrencyRM(alloc)}
                              </td>
                              <td className="px-2.5 py-1.5">
                                {isProtected ? (
                                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700">
                                    <ShieldCheck className="w-3 h-3" />
                                    Protected (LHDN Done)
                                  </span>
                                ) : matchedTp ? (
                                  <span className="inline-flex items-center gap-1 text-[10px] font-medium text-sky-700">
                                    <CheckCircle2 className="w-3 h-3" />
                                    Update {matchedTp.paymentId}
                                  </span>
                                ) : (
                                  <span className="text-[10px] font-medium text-teal-700">
                                    Create new row
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>

              {/* Footer */}
              <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
                <span className="text-[11px] text-slate-500">
                  Updates CP204 instalments &amp; syncs unverified Tax Payment Monitor rows.
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => setLumpSumModal(null)}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={saving || !paymentDate.trim() || enteredTotal <= 0}
                    onClick={() => void handleApplyLumpSum()}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-md disabled:opacity-50 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {saving ? 'Applying & Syncing...' : `Apply Lump-Sum (#${fromNo}–#${toNo})`}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
