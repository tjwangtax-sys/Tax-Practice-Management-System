import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Save,
  Layers,
  ShieldCheck,
  Search,
  X,
  CheckCircle2,
  CalendarRange,
  Pencil,
  ExternalLink,
} from 'lucide-react';
import {
  ClientRecord,
  Cp204Instalment,
  Cp204Record,
  formatCurrencyRM,
  safeNum,
  SettingValue,
  TaxJob,
  TaxPaymentFollowUpStatus,
  TaxPaymentRecord,
} from '../../types/tpms';
import { Cp204SavePayload, TaxPaymentSavePayload } from '../../context/DataContext';
import { extractFyeMonth, extractYaYear, formatDateDDMMYYYY } from '../../lib/deadlineUtils';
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
} from '../CP204/cp204Utils';
import { ExcelColumnFilter } from '../../components/ExcelColumnFilter';
import {
  ActiveFilterChipsBar,
  buildExcelColumnFilterChips,
} from '../../components/ActiveFilterChipsBar';
import { ColumnValueGetter, useExcelTableFilters } from '../../hooks/useExcelTableFilters';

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

export type MonthlyControlStatus =
  | 'Paid/Remitted'
  | 'Lump-Sum Paid'
  | 'Self-Payment'
  | 'Pending'
  | 'Overdue/Nil';

const MONTHLY_CONTROL_STATUS_OPTIONS: MonthlyControlStatus[] = [
  'Paid/Remitted',
  'Lump-Sum Paid',
  'Self-Payment',
  'Pending',
  'Overdue/Nil',
];

interface ScheduleSlot {
  instalmentNo: number;
  dueDate: string;
  amountDue: number;
  amountPaid: number;
  paymentDate: string;
  paymentReference: string;
  paymentVerified: 'Yes' | 'No';
  followUpStatus: string;
  remarks: string;
}

interface MonthlyControlRow {
  rowKey: string;
  paymentType: 'CP204 Instalment' | 'CP500 Instalment';
  cp204Record: Cp204Record | null;
  client: ClientRecord | null;
  isTaxPaymentEngaged: boolean;
  slot: ScheduleSlot;
  schedule: ScheduleSlot[];
  cp204FullSchedule: Cp204Instalment[];
  isDerivedSchedule: boolean;
  totalInstalments: number;
  monthLabel: string; // e.g. Dec-26
  ya: string;
  yeShort: string;
  yeTwoDigit: string;
  companyName: string;
  clientId: string;
  tin: string;
  noDisplay: string; // e.g. "6" or "6-11"
  lumpSumRange: { startNo: number; endNo: number; totalPaid: number } | null;
  amountDue: number;
  amountPaid: number;
  paymentDate: string;
  paymentReference: string;
  status: MonthlyControlStatus;
  isNil: boolean;
  isOverdue: boolean;
  pic: string;
  matchedTaxPayment: TaxPaymentRecord | null;
  isLhdnVerified: boolean;
  hasEffectiveRevision: boolean;
}

interface RowBankInModalState {
  row: MonthlyControlRow;
  amountPaid: string;
  paymentDate: string;
  paymentReference: string;
  status: MonthlyControlStatus;
  saving: boolean;
}

interface LumpSumDraftState {
  row: MonthlyControlRow;
  fromNo: number;
  toNo: number;
  paymentDate: string;
  paymentReference: string;
  totalAmount: string;
  status: 'Lump-Sum Paid' | 'Paid/Remitted';
  saving: boolean;
}

interface QuickVerifyModalState {
  row: MonthlyControlRow;
  amountPaid: string;
  paymentDate: string;
  paymentReference: string;
  saving: boolean;
}

export interface MonthlyPaymentControlSheetProps {
  cp204Records: Cp204Record[];
  clients: ClientRecord[];
  jobs: TaxJob[];
  taxPayments: TaxPaymentRecord[];
  settings: SettingValue[];
  isReadOnly: boolean;
  initialMonth?: string;
  saveCp204: (record: Cp204SavePayload, existingId?: string) => Promise<string>;
  saveTaxPayment: (record: TaxPaymentSavePayload, existingId?: string) => Promise<string>;
  batchUpdateTaxPayments: (
    updates: Array<{ id: string; record: TaxPaymentSavePayload }>,
    auditSummary?: string
  ) => Promise<number>;
  onOpenClientProfile: (clientId?: string, clientName?: string) => void;
}

function formatYearMonthShort(ym: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec((ym || '').trim());
  if (!m) return ym || '—';
  const idx = Number(m[2]) - 1;
  const yy = m[1].slice(2);
  return `${MONTH_SHORT_NAMES[idx] || m[2]}-${yy}`;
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

function parseOptionalMoney(raw?: string | number | null): number {
  if (raw === null || raw === undefined) return 0;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  const cleaned = String(raw).replace(/[^0-9.-]/g, '').trim();
  if (!cleaned) return 0;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function splitAmountEvenly(total: number, count: number): number[] {
  if (count <= 0) return [];
  const safeTotal = Math.max(0, Math.round(total * 100) / 100);
  const base = Math.floor((safeTotal / count) * 100) / 100;
  const out: number[] = [];
  let running = 0;
  for (let i = 0; i < count; i++) {
    if (i === count - 1) {
      out.push(Math.max(0, Math.round((safeTotal - running) * 100) / 100));
    } else {
      out.push(base);
      running = Math.round((running + base) * 100) / 100;
    }
  }
  return out;
}

function isIndividualCp500Job(job: TaxJob): boolean {
  return (
    job.jobType === 'CP500' ||
    job.jobType === 'CP502' ||
    (job.module === 'Individual' &&
      ((job.jobType || '').toUpperCase().includes('CP500') ||
        (job.jobType || '').toUpperCase().includes('CP502')))
  );
}

function isTaxPaymentVerified(p?: TaxPaymentRecord | null): boolean {
  if (!p) return false;
  return p.verificationStatus === 'Verified' || p.followUpStatus === 'Verified Paid';
}

function normalizeLumpDateKey(raw?: string | null): string {
  const s = (raw || '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  return s.toLowerCase();
}

function normalizeLumpRefKey(raw?: string | null): string {
  return (raw || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function detectLumpSumGroup(
  schedule: ScheduleSlot[],
  target: ScheduleSlot
): { startNo: number; endNo: number; totalPaid: number } | null {
  const targetPaid = safeNum(target.amountPaid);
  const targetDate = normalizeLumpDateKey(target.paymentDate);
  const targetRef = normalizeLumpRefKey(target.paymentReference);
  const targetStatusLower = (target.followUpStatus || '').trim().toLowerCase();
  const targetRemarks = (target.remarks || '').trim();

  const sorted = [...schedule].sort((a, b) => a.instalmentNo - b.instalmentNo);
  const idx = sorted.findIndex((s) => s.instalmentNo === target.instalmentNo);

  const expandRange = (matches: (cand: ScheduleSlot) => boolean) => {
    if (idx < 0) return null;
    let left = idx;
    while (
      left > 0 &&
      sorted[left - 1].instalmentNo === sorted[left].instalmentNo - 1 &&
      matches(sorted[left - 1])
    ) {
      left -= 1;
    }
    let right = idx;
    while (
      right < sorted.length - 1 &&
      sorted[right + 1].instalmentNo === sorted[right].instalmentNo + 1 &&
      matches(sorted[right + 1])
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
  };

  // 1. Primary: Consecutive paid instalments sharing the same Bank-In Date & Payment Ref
  //    (spans seamlessly across mixed LHDN Done / Verified Paid and Paid/Remitted rows, e.g. #1-#12)
  if (targetPaid > 0 && targetDate && targetRef) {
    const byDateAndRef = expandRange(
      (cand) =>
        safeNum(cand.amountPaid) > 0 &&
        normalizeLumpDateKey(cand.paymentDate) === targetDate &&
        normalizeLumpRefKey(cand.paymentReference) === targetRef
    );
    if (byDateAndRef) return byDateAndRef;
  }

  // 2. Secondary: Consecutive paid instalments sharing the same Bank-In Date when Payment Ref is blank
  //    and marked as Lump-Sum (status or remark)
  const targetHasLumpMarker =
    targetStatusLower.includes('lump') || /lump[\s-]*sum/i.test(targetRemarks);
  if (targetPaid > 0 && targetDate && !targetRef && targetHasLumpMarker) {
    const byDateAndMarker = expandRange((cand) => {
      if (safeNum(cand.amountPaid) <= 0) return false;
      if (normalizeLumpDateKey(cand.paymentDate) !== targetDate) return false;
      const candRef = normalizeLumpRefKey(cand.paymentReference);
      if (candRef) return false;
      return (
        (cand.followUpStatus || '').trim().toLowerCase().includes('lump') ||
        /lump[\s-]*sum/i.test(cand.remarks || '')
      );
    });
    if (byDateAndMarker) return byDateAndMarker;
  }

  // 3. Fallback: Explicit remark range tag e.g. "Lump-Sum #6-11"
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

  return null;
}

function deriveControlStatus(
  slot: ScheduleSlot,
  matchedTaxPayment: TaxPaymentRecord | null,
  lumpSumRange: { startNo: number; endNo: number; totalPaid: number } | null,
  todayStr: string
): MonthlyControlStatus {
  const due = Math.max(0, safeNum(slot.amountDue));
  const paid = Math.max(0, safeNum(slot.amountPaid));
  const out = Math.max(0, Math.round((due - paid) * 100) / 100);
  const fLower = (slot.followUpStatus || '').trim().toLowerCase();

  if (isTaxPaymentVerified(matchedTaxPayment) || slot.paymentVerified === 'Yes') {
    return lumpSumRange ? 'Lump-Sum Paid' : 'Paid/Remitted';
  }
  if (
    matchedTaxPayment?.followUpStatus === 'Self-Payment' ||
    fLower === 'self-payment' ||
    fLower === 'self payment'
  ) {
    return 'Self-Payment';
  }
  if (
    fLower === 'lump-sum paid' ||
    fLower === 'revised/lump-sum' ||
    fLower.includes('lump')
  ) {
    return 'Lump-Sum Paid';
  }
  if (lumpSumRange && paid > 0) {
    return 'Lump-Sum Paid';
  }
  if (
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
    (out > 0.005 && Boolean(slot.dueDate) && slot.dueDate < todayStr)
  ) {
    return 'Overdue/Nil';
  }
  return 'Pending';
}

function getStatusPillStyle(
  status: MonthlyControlStatus,
  isNil: boolean,
  isLhdnVerified: boolean
): { label: string; className: string } {
  if (isLhdnVerified) {
    return {
      label: status === 'Lump-Sum Paid' ? 'LHDN Done · Lump-Sum' : 'LHDN Done',
      className: 'bg-emerald-50 text-emerald-800 border-emerald-300 font-semibold',
    };
  }
  switch (status) {
    case 'Paid/Remitted':
      return {
        label: 'Paid / Remitted',
        className: 'bg-emerald-50 text-emerald-800 border-emerald-200 font-semibold',
      };
    case 'Lump-Sum Paid':
      return {
        label: 'Lump-Sum Paid',
        className: 'bg-sky-50 text-sky-800 border-sky-200 font-semibold',
      };
    case 'Self-Payment':
      return {
        label: 'Self-Payment',
        className: 'bg-slate-100 text-indigo-800 border-indigo-200 font-semibold',
      };
    case 'Overdue/Nil':
      return isNil
        ? {
            label: 'Nil',
            className: 'bg-slate-100 text-slate-600 border-slate-200 font-medium',
          }
        : {
            label: 'Overdue',
            className: 'bg-rose-50 text-rose-800 border-rose-200 font-semibold',
          };
    case 'Pending':
    default:
      return {
        label: 'Pending',
        className: 'bg-amber-50 text-amber-800 border-amber-200 font-semibold',
      };
  }
}

function formatRowBankInDisplay(row: MonthlyControlRow): string {
  const hasBankIn =
    row.amountPaid > 0 || Boolean(row.paymentDate) || Boolean(row.paymentReference);
  if (!hasBankIn) return '';
  return (
    [
      row.paymentDate ? formatDateDDMMYYYY(row.paymentDate) : '',
      row.paymentReference || '',
    ]
      .filter(Boolean)
      .join(' · ') || formatCurrencyRM(row.amountPaid)
  );
}

const MONTHLY_CONTROL_EXCEL_COLUMNS: ReadonlyArray<{ key: string; label: string }> = [
  { key: 'month', label: 'Month' },
  { key: 'ya', label: 'YA' },
  { key: 'ye', label: 'YE' },
  { key: 'companyName', label: 'Company Name' },
  { key: 'taxNo', label: 'Tax No.' },
  { key: 'no', label: 'No.' },
  { key: 'amountDue', label: 'Amount Due' },
  { key: 'bankIn', label: 'Paid / Bank-In' },
  { key: 'status', label: 'Status' },
  { key: 'pic', label: 'PIC' },
];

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

function allocateLumpSumAcrossSlots(
  selectedSlots: ScheduleSlot[],
  totalAmountInput: number
): Map<number, number> {
  const result = new Map<number, number>();
  let remaining = Math.max(0, Math.round(totalAmountInput * 100) / 100);
  if (selectedSlots.length === 0) return result;

  selectedSlots.forEach((slot, idx) => {
    const due = Math.max(0, safeNum(slot.amountDue));
    if (idx === selectedSlots.length - 1) {
      result.set(slot.instalmentNo, Math.max(0, Math.round(remaining * 100) / 100));
      remaining = 0;
    } else {
      const alloc = Math.min(due, remaining);
      const rounded = Math.max(0, Math.round(alloc * 100) / 100);
      result.set(slot.instalmentNo, rounded);
      remaining = Math.max(0, Math.round((remaining - rounded) * 100) / 100);
    }
  });
  return result;
}

export const MonthlyPaymentControlSheet: React.FC<MonthlyPaymentControlSheetProps> = ({
  cp204Records,
  clients,
  jobs,
  taxPayments,
  settings,
  isReadOnly,
  initialMonth,
  saveCp204,
  saveTaxPayment,
  batchUpdateTaxPayments,
  onOpenClientProfile,
}) => {
  const todayStr = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const currentMonthStr = useMemo(() => todayStr.slice(0, 7), [todayStr]);

  const [selectedMonth, setSelectedMonth] = useState<string>(
    initialMonth && /^\d{4}-\d{2}$/.test(initialMonth) ? initialMonth : currentMonthStr
  );
  const [showNonEngaged, setShowNonEngaged] = useState<boolean>(false);
  const [typeFilter, setTypeFilter] = useState<
    'all' | 'CP204 Instalment' | 'CP500 Instalment'
  >('all');
  const [picFilter, setPicFilter] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [search, setSearch] = useState<string>('');

  useEffect(() => {
    if (initialMonth && /^\d{4}-\d{2}$/.test(initialMonth)) {
      setSelectedMonth(initialMonth);
    }
  }, [initialMonth]);

  // Clean pop-up modals for Full Schedule, Row Bank-In Edit, Lump-Sum Range, and Quick LHDN Done Verify
  const [scheduleModal, setScheduleModal] = useState<{
    rowKey: string;
    fallbackRow: MonthlyControlRow;
  } | null>(null);
  const [bankInModal, setBankInModal] = useState<RowBankInModalState | null>(null);
  const [lumpSumModal, setLumpSumModal] = useState<LumpSumDraftState | null>(null);
  const [verifyModal, setVerifyModal] = useState<QuickVerifyModalState | null>(null);

  // Fast lookup maps for existing Tax Payment Monitor instalment rows
  const taxPaymentLookups = useMemo(() => {
    const byInstKey = new Map<string, TaxPaymentRecord>();
    const byMonthKey = new Map<string, TaxPaymentRecord>();
    for (const p of taxPayments) {
      if (p.paymentType !== 'CP204 Instalment' && p.paymentType !== 'CP500 Instalment') continue;
      const normCid = normalizeClientIdKey(p.clientId);
      const yaNorm = (p.ya || '').trim();
      const instNo = extractInstalmentNumber(p.referenceCaseNo);
      if (instNo !== null) {
        const k = `${normCid}|${p.paymentType}|${yaNorm}|#${instNo}`;
        if (!byInstKey.has(k) || isTaxPaymentVerified(p)) {
          byInstKey.set(k, p);
        }
      }
      const dueYm = (p.dueDate || '').slice(0, 7);
      if (dueYm.length === 7) {
        const mk = `${normCid}|${p.paymentType}|${yaNorm}|M:${dueYm}`;
        if (!byMonthKey.has(mk) || isTaxPaymentVerified(p)) {
          byMonthKey.set(mk, p);
        }
      }
    }
    return { byInstKey, byMonthKey };
  }, [taxPayments]);

  const findMatchingTaxPayment = (
    clientId: string,
    paymentType: 'CP204 Instalment' | 'CP500 Instalment',
    ya: string,
    instalmentNo: number,
    dueDate: string
  ): TaxPaymentRecord | null => {
    const normCid = normalizeClientIdKey(clientId);
    const yaNorm = (ya || '').trim();
    const byNo = taxPaymentLookups.byInstKey.get(
      `${normCid}|${paymentType}|${yaNorm}|#${instalmentNo}`
    );
    if (byNo) return byNo;
    const dueYm = (dueDate || '').slice(0, 7);
    if (dueYm.length === 7) {
      const byM = taxPaymentLookups.byMonthKey.get(
        `${normCid}|${paymentType}|${yaNorm}|M:${dueYm}`
      );
      if (byM) return byM;
    }
    return null;
  };

  // Derive selected month's rows directly in memory from active CP204 + CP500 schedules merged with existing `taxPayments`
  // Strictly restricted to Tax Payment Service engaged clients (`taxPaymentService === 'Yes'`) unless `showNonEngaged` is checked
  const monthRows = useMemo<MonthlyControlRow[]>(() => {
    const rows: MonthlyControlRow[] = [];
    const seenTaxPaymentIds = new Set<string>();
    const monthLabel = formatYearMonthShort(selectedMonth);

    // -------------------------------------------------------------------------
    // 1. Active CP204 schedules (Corporate) merged with existing taxPayments
    // -------------------------------------------------------------------------
    for (const rec of cp204Records) {
      const matchedClient =
        findClientRecordForRow(clients, {
          clientId: rec.clientId,
          clientName: rec.clientName,
        }) || null;

      const isEngaged = matchedClient?.taxPaymentService === 'Yes';
      if (!showNonEngaged && !isEngaged) continue;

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
      const yeTwoDigit =
        formatFyeTwoDigit(resolvedFye) || (fyeMonthNum ? String(fyeMonthNum).padStart(2, '0') : '');
      const yeShort = fyeMonthNum ? MONTH_SHORT_NAMES[fyeMonthNum - 1] : yeTwoDigit || '—';

      const effectiveEstimate =
        safeNum(rec.currentEstimatedTax) > 0
          ? Math.round(safeNum(rec.currentEstimatedTax) * 100) / 100
          : computeCp204CurrentEstimatedTax(rec.originalEstimatedTax, rec.revisions);

      const storedInstalments = normalizeCp204Instalments(rec.instalments);
      let cp204FullSchedule: Cp204Instalment[] = storedInstalments;
      let isDerivedSchedule = false;

      if (cp204FullSchedule.length === 0) {
        if (effectiveEstimate <= 0) continue;
        const basisStart =
          (rec.basisPeriodStart || '').trim() ||
          computeCp204BasisDates(yaNorm, resolvedFye).basisPeriodStart;
        if (!basisStart) continue;
        cp204FullSchedule = generateTwelveCp204Instalments(basisStart, effectiveEstimate, yaNorm);
        isDerivedSchedule = true;
      }

      const effectiveClientId = (matchedClient?.clientId || rec.clientId || '').trim();
      const effectiveClientName = (matchedClient?.clientName || rec.clientName || '').trim();
      const tin = (matchedClient?.tin || '').trim();
      const pic = (rec.pic || matchedClient?.taxPic || '').trim();
      const totalInstalments =
        storedInstalments.length > 0
          ? storedInstalments.length
          : getCp204InstalmentCountForYa(yaNorm);
      const hasEffectiveRevision = (rec.revisions || []).some((r) => {
        const s = (r.reviewStatus || '').trim().toLowerCase();
        return s === 'submitted' || s === 'approved' || s.includes('self-submit');
      });

      const mergedSchedule: ScheduleSlot[] = cp204FullSchedule.map((inst) => {
        const tp = findMatchingTaxPayment(
          effectiveClientId,
          'CP204 Instalment',
          yaNorm,
          inst.instalmentNo,
          inst.dueDate
        );
        const tpVerified = isTaxPaymentVerified(tp);
        const instPaid = Math.max(0, safeNum(inst.amountPaid));
        const tpPaid = tp ? Math.max(0, safeNum(tp.amountPaid)) : 0;
        const preferTp = Boolean(tp && (tpVerified || (tpPaid > 0 && instPaid <= 0)));

        return {
          instalmentNo: inst.instalmentNo,
          dueDate: inst.dueDate || tp?.dueDate || '',
          amountDue:
            preferTp && tp && safeNum(tp.amountDue) > 0
              ? safeNum(tp.amountDue)
              : Math.max(0, safeNum(inst.amountDue)),
          amountPaid: preferTp ? tpPaid : instPaid > 0 ? instPaid : tpPaid,
          paymentDate: preferTp
            ? (tp?.paymentDate || inst.paymentDate || '').trim()
            : (inst.paymentDate || tp?.paymentDate || '').trim(),
          paymentReference: preferTp
            ? (tp?.paymentReference || inst.paymentReference || '').trim()
            : (inst.paymentReference || tp?.paymentReference || '').trim(),
          paymentVerified: tpVerified || inst.paymentVerified === 'Yes' ? 'Yes' : 'No',
          followUpStatus:
            tp?.followUpStatus === 'Self-Payment'
              ? 'Self-Payment'
              : preferTp
              ? tp?.followUpStatus || inst.followUpStatus || ''
              : inst.followUpStatus || tp?.followUpStatus || '',
          remarks: inst.remarks || tp?.remarks || '',
        };
      });

      const matchingSlots = mergedSchedule.filter(
        (slot) => (slot.dueDate || '').slice(0, 7) === selectedMonth
      );
      if (matchingSlots.length === 0) continue;

      for (const slot of matchingSlots) {
        const matchedTp = findMatchingTaxPayment(
          effectiveClientId,
          'CP204 Instalment',
          yaNorm,
          slot.instalmentNo,
          slot.dueDate
        );
        if (matchedTp) seenTaxPaymentIds.add(matchedTp.id);

        const lumpSumRange = detectLumpSumGroup(mergedSchedule, slot);
        const status = deriveControlStatus(slot, matchedTp, lumpSumRange, todayStr);
        const due = Math.max(0, safeNum(slot.amountDue));
        const paid = Math.max(0, safeNum(slot.amountPaid));
        const out = Math.max(0, Math.round((due - paid) * 100) / 100);
        const isNil = due <= 0.005;
        const isOverdue =
          status !== 'Self-Payment' &&
          !isNil &&
          out > 0.005 &&
          Boolean(slot.dueDate) &&
          slot.dueDate < todayStr;
        const noDisplay = lumpSumRange
          ? `${lumpSumRange.startNo}-${lumpSumRange.endNo}`
          : String(slot.instalmentNo);

        rows.push({
          rowKey: `CP204::${rec.id}::${slot.instalmentNo}`,
          paymentType: 'CP204 Instalment',
          cp204Record: rec,
          client: matchedClient,
          isTaxPaymentEngaged: isEngaged,
          slot,
          schedule: mergedSchedule,
          cp204FullSchedule,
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
          paymentDate: slot.paymentDate,
          paymentReference: slot.paymentReference,
          status,
          isNil,
          isOverdue,
          pic: matchedTp?.pic || pic,
          matchedTaxPayment: matchedTp,
          isLhdnVerified: isTaxPaymentVerified(matchedTp),
          hasEffectiveRevision,
        });
      }
    }

    // -------------------------------------------------------------------------
    // 2. Active Individual CP500 / CP502 bi-monthly schedules merged with taxPayments
    // -------------------------------------------------------------------------
    for (const client of clients) {
      if (client.category !== 'Individual') continue;
      const isEngaged = client.taxPaymentService === 'Yes';
      if (!showNonEngaged && !isEngaged) continue;
      if (isExcludedComplianceClientStatus(client.clientStatus)) continue;

      const normCid = normalizeClientIdKey(client.clientId);
      const yaMap = new Map<
        string,
        { ya: string; yaYear: number; cp500Original: number; cp502Revised: number; pic: string }
      >();

      for (const item of client.yaMonitoring || []) {
        const yaYear = extractYaYear(item.ya);
        if (!yaYear) continue;
        const yaKey = String(yaYear);
        const statusLower = (item.cp500Status || '').toLowerCase();
        if (
          item.cp204Exempt ||
          statusLower.includes('no cp500') ||
          statusLower.includes('n/a') ||
          statusLower.includes('exempt')
        ) {
          continue;
        }
        const orig = parseOptionalMoney(item.cp500Original);
        const rev = parseOptionalMoney(item.cp502Revised);
        const fallbackEst = orig <= 0 && rev <= 0 ? parseOptionalMoney(item.cp204Estimate) : 0;
        const resolvedOrig = orig > 0 ? orig : fallbackEst;
        if (resolvedOrig <= 0 && rev <= 0) continue;

        yaMap.set(yaKey, {
          ya: yaKey,
          yaYear,
          cp500Original: resolvedOrig,
          cp502Revised: rev,
          pic: (client.taxPic || '').trim(),
        });
      }

      for (const job of jobs) {
        if (!isIndividualCp500Job(job)) continue;
        if (normalizeClientIdKey(job.clientId) !== normCid) continue;
        if ((job.status || '').toLowerCase() === 'cancelled') continue;
        const yaYear = extractYaYear(job.ya);
        if (!yaYear) continue;
        const yaKey = String(yaYear);
        const jobAmt =
          [job.totalTax, job.finalTaxPayable, job.taxPayable, job.amountDue, job.cp204Estimate]
            .map((v) => parseOptionalMoney(v))
            .find((v) => v > 0) || 0;
        if (jobAmt <= 0) continue;

        const prev = yaMap.get(yaKey) || {
          ya: yaKey,
          yaYear,
          cp500Original: 0,
          cp502Revised: 0,
          pic: (job.taxPic || client.taxPic || '').trim(),
        };
        if (job.jobType === 'CP500' && prev.cp500Original <= 0) {
          prev.cp500Original = jobAmt;
        } else if (job.jobType === 'CP502' && prev.cp502Revised <= 0) {
          prev.cp502Revised = jobAmt;
        }
        if (!prev.pic && job.taxPic) prev.pic = job.taxPic.trim();
        yaMap.set(yaKey, prev);
      }

      for (const entry of yaMap.values()) {
        if (entry.cp500Original <= 0 && entry.cp502Revised <= 0) continue;
        const dueDates = [
          `${entry.yaYear}-03-01`,
          `${entry.yaYear}-05-01`,
          `${entry.yaYear}-07-01`,
          `${entry.yaYear}-09-01`,
          `${entry.yaYear}-11-01`,
          `${entry.yaYear + 1}-01-01`,
        ];

        const existingPerSlot = dueDates.map((d, idx) =>
          findMatchingTaxPayment(client.clientId, 'CP500 Instalment', entry.ya, idx + 1, d)
        );
        const originalShares =
          entry.cp500Original > 0 ? splitAmountEvenly(entry.cp500Original, 6) : [0, 0, 0, 0, 0, 0];

        let slotAmounts = [...originalShares];
        if (entry.cp502Revised > 0) {
          let fixedSum = 0;
          const variableIndices: number[] = [];
          for (let i = 0; i < 6; i++) {
            const ex = existingPerSlot[i];
            if (ex && (safeNum(ex.amountPaid) > 0 || isTaxPaymentVerified(ex))) {
              fixedSum +=
                safeNum(ex.amountPaid) > 0 ? safeNum(ex.amountPaid) : safeNum(ex.amountDue);
            } else if (entry.cp500Original > 0 && i < 2) {
              fixedSum += originalShares[i];
            } else {
              variableIndices.push(i);
            }
          }
          if (variableIndices.length > 0) {
            const revisedShares = splitAmountEvenly(
              Math.max(0, entry.cp502Revised - fixedSum),
              variableIndices.length
            );
            variableIndices.forEach((slotIdx, pos) => {
              slotAmounts[slotIdx] = revisedShares[pos];
            });
          }
        }

        const mergedSchedule: ScheduleSlot[] = dueDates.map((d, idx) => {
          const tp = existingPerSlot[idx];
          const computedDue = Math.round(safeNum(slotAmounts[idx]) * 100) / 100;
          return {
            instalmentNo: idx + 1,
            dueDate: tp?.dueDate || d,
            amountDue: tp && safeNum(tp.amountDue) > 0 ? safeNum(tp.amountDue) : computedDue,
            amountPaid: tp ? Math.max(0, safeNum(tp.amountPaid)) : 0,
            paymentDate: (tp?.paymentDate || '').trim(),
            paymentReference: (tp?.paymentReference || '').trim(),
            paymentVerified: isTaxPaymentVerified(tp) ? 'Yes' : 'No',
            followUpStatus: tp?.followUpStatus || '',
            remarks: tp?.remarks || '',
          };
        });

        for (let i = 0; i < mergedSchedule.length; i++) {
          const slot = mergedSchedule[i];
          if ((slot.dueDate || '').slice(0, 7) !== selectedMonth) continue;
          const matchedTp = existingPerSlot[i];
          if (slot.amountDue <= 0.005 && !matchedTp) continue;
          if (matchedTp) seenTaxPaymentIds.add(matchedTp.id);

          const lumpSumRange = detectLumpSumGroup(mergedSchedule, slot);
          const status = deriveControlStatus(slot, matchedTp, lumpSumRange, todayStr);
          const due = Math.max(0, safeNum(slot.amountDue));
          const paid = Math.max(0, safeNum(slot.amountPaid));
          const out = Math.max(0, Math.round((due - paid) * 100) / 100);
          const isNil = due <= 0.005;
          const isOverdue =
            status !== 'Self-Payment' &&
            !isNil &&
            out > 0.005 &&
            Boolean(slot.dueDate) &&
            slot.dueDate < todayStr;
          const noDisplay = lumpSumRange
            ? `${lumpSumRange.startNo}-${lumpSumRange.endNo}`
            : String(slot.instalmentNo);

          rows.push({
            rowKey: `CP500::${normCid}::${entry.ya}::${slot.instalmentNo}`,
            paymentType: 'CP500 Instalment',
            cp204Record: null,
            client,
            isTaxPaymentEngaged: isEngaged,
            slot,
            schedule: mergedSchedule,
            cp204FullSchedule: [],
            isDerivedSchedule: !matchedTp,
            totalInstalments: 6,
            monthLabel,
            ya: entry.ya,
            yeShort: 'Dec',
            yeTwoDigit: '12',
            companyName: client.clientName,
            clientId: client.clientId,
            tin: (client.tin || '').trim(),
            noDisplay,
            lumpSumRange,
            amountDue: due,
            amountPaid: paid,
            paymentDate: slot.paymentDate,
            paymentReference: slot.paymentReference,
            status,
            isNil,
            isOverdue,
            pic: matchedTp?.pic || entry.pic,
            matchedTaxPayment: matchedTp,
            isLhdnVerified: isTaxPaymentVerified(matchedTp),
            hasEffectiveRevision: entry.cp502Revised > 0,
          });
        }
      }
    }

    // -------------------------------------------------------------------------
    // 3. Standalone existing taxPayments (CP204 / CP500) due in selectedMonth
    // -------------------------------------------------------------------------
    for (const tp of taxPayments) {
      if (tp.paymentType !== 'CP204 Instalment' && tp.paymentType !== 'CP500 Instalment') continue;
      if (seenTaxPaymentIds.has(tp.id)) continue;
      if ((tp.dueDate || '').slice(0, 7) !== selectedMonth) continue;

      const matchedClient =
        findClientRecordForRow(clients, {
          clientId: tp.clientId,
          clientName: tp.clientName,
        }) || null;
      const isEngaged = matchedClient?.taxPaymentService === 'Yes';
      if (!showNonEngaged && !isEngaged) continue;

      const instNo = extractInstalmentNumber(tp.referenceCaseNo) || 1;
      const resolvedFye = matchedClient?.fye || '';
      const fyeMonthNum = extractFyeMonth(resolvedFye);
      const yeTwoDigit =
        formatFyeTwoDigit(resolvedFye) || (fyeMonthNum ? String(fyeMonthNum).padStart(2, '0') : '');
      const yeShort =
        tp.paymentType === 'CP500 Instalment'
          ? 'Dec'
          : fyeMonthNum
          ? MONTH_SHORT_NAMES[fyeMonthNum - 1]
          : yeTwoDigit || '—';

      const slot: ScheduleSlot = {
        instalmentNo: instNo,
        dueDate: tp.dueDate || '',
        amountDue: Math.max(0, safeNum(tp.amountDue)),
        amountPaid: Math.max(0, safeNum(tp.amountPaid)),
        paymentDate: (tp.paymentDate || '').trim(),
        paymentReference: (tp.paymentReference || '').trim(),
        paymentVerified: isTaxPaymentVerified(tp) ? 'Yes' : 'No',
        followUpStatus: tp.followUpStatus || '',
        remarks: tp.remarks || '',
      };
      const normTpCid = normalizeClientIdKey(matchedClient?.clientId || tp.clientId);
      const tpYaNorm = (tp.ya || '').trim();
      const siblingSlots: ScheduleSlot[] = taxPayments
        .filter(
          (cand) =>
            cand.paymentType === tp.paymentType &&
            normalizeClientIdKey(cand.clientId) === normTpCid &&
            (cand.ya || '').trim() === tpYaNorm
        )
        .map((cand) => ({
          instalmentNo: extractInstalmentNumber(cand.referenceCaseNo) || 1,
          dueDate: cand.dueDate || '',
          amountDue: Math.max(0, safeNum(cand.amountDue)),
          amountPaid: Math.max(0, safeNum(cand.amountPaid)),
          paymentDate: (cand.paymentDate || '').trim(),
          paymentReference: (cand.paymentReference || '').trim(),
          paymentVerified: (isTaxPaymentVerified(cand) ? 'Yes' : 'No') as 'Yes' | 'No',
          followUpStatus: cand.followUpStatus || '',
          remarks: cand.remarks || '',
        }))
        .sort((a, b) => a.instalmentNo - b.instalmentNo);

      const resolvedSchedule = siblingSlots.length > 0 ? siblingSlots : [slot];
      const lumpSumRange = detectLumpSumGroup(resolvedSchedule, slot);
      const status = deriveControlStatus(slot, tp, lumpSumRange, todayStr);
      const out = Math.max(0, Math.round((slot.amountDue - slot.amountPaid) * 100) / 100);
      const isNil = slot.amountDue <= 0.005;
      const isOverdue =
        status !== 'Self-Payment' &&
        !isNil &&
        out > 0.005 &&
        Boolean(slot.dueDate) &&
        slot.dueDate < todayStr;
      const totalInstalments =
        tp.paymentType === 'CP500 Instalment' ? 6 : getCp204InstalmentCountForYa(tp.ya);

      rows.push({
        rowKey: `TP::${tp.id}`,
        paymentType: tp.paymentType,
        cp204Record: null,
        client: matchedClient,
        isTaxPaymentEngaged: isEngaged,
        slot,
        schedule: resolvedSchedule,
        cp204FullSchedule: [],
        isDerivedSchedule: false,
        totalInstalments,
        monthLabel,
        ya: tpYaNorm || '—',
        yeShort,
        yeTwoDigit,
        companyName: matchedClient?.clientName || tp.clientName,
        clientId: matchedClient?.clientId || tp.clientId,
        tin: (matchedClient?.tin || '').trim(),
        noDisplay: lumpSumRange
          ? `${lumpSumRange.startNo}-${lumpSumRange.endNo}`
          : String(instNo),
        lumpSumRange,
        amountDue: slot.amountDue,
        amountPaid: slot.amountPaid,
        paymentDate: slot.paymentDate,
        paymentReference: slot.paymentReference,
        status,
        isNil,
        isOverdue,
        pic: (tp.pic || matchedClient?.taxPic || '').trim(),
        matchedTaxPayment: tp,
        isLhdnVerified: isTaxPaymentVerified(tp),
        hasEffectiveRevision: false,
      });
    }

    return rows.sort((a, b) => {
      const nameCmp = a.companyName.localeCompare(b.companyName);
      if (nameCmp !== 0) return nameCmp;
      if (a.ya !== b.ya) return a.ya.localeCompare(b.ya);
      return a.slot.instalmentNo - b.slot.instalmentNo;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cp204Records, clients, jobs, taxPayments, taxPaymentLookups, selectedMonth, showNonEngaged, todayStr]);

  const distinctPics = useMemo(() => {
    const set = new Set<string>();
    for (const r of monthRows) {
      if (r.pic) set.add(r.pic);
    }
    if (picFilter) set.add(picFilter);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [monthRows, picFilter]);

  const baseFilteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return monthRows.filter((row) => {
      if (typeFilter !== 'all' && row.paymentType !== typeFilter) return false;
      if (picFilter && row.pic !== picFilter) return false;
      if (statusFilter && row.status !== statusFilter) return false;
      if (q) {
        const hay = `${row.companyName} ${row.clientId} ${row.tin} ${row.ya} ${row.yeShort} ${row.pic} ${row.paymentReference} ${row.noDisplay} ${row.paymentType}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [monthRows, typeFilter, picFilter, statusFilter, search]);

  const excelValueGetters = useMemo<Record<string, ColumnValueGetter<MonthlyControlRow>>>(
    () => ({
      month: (row) => row.monthLabel,
      ya: (row) => row.ya,
      ye: (row) => row.yeShort,
      companyName: (row) => row.companyName,
      taxNo: (row) => row.tin,
      no: (row) => row.noDisplay,
      amountDue: (row) => formatCurrencyRM(row.amountDue),
      bankIn: (row) => formatRowBankInDisplay(row),
      status: (row) => getStatusPillStyle(row.status, row.isNil, row.isLhdnVerified).label,
      pic: (row) => row.pic,
    }),
    []
  );

  const {
    rows: visibleRows,
    columnFilters,
    sortState,
    setColumnFilter,
    setColumnSort,
    resetColumnFilters,
    hasActiveColumnFilters,
    getColumnValues,
  } = useExcelTableFilters(baseFilteredRows, excelValueGetters);

  // Clear stale Month column filter if user switches the top Month picker
  useEffect(() => {
    setColumnFilter('month', undefined);
  }, [selectedMonth, setColumnFilter]);

  const columnFilterChips = useMemo(
    () =>
      buildExcelColumnFilterChips(
        columnFilters,
        setColumnFilter,
        MONTHLY_CONTROL_EXCEL_COLUMNS,
        sortState,
        setColumnSort
      ),
    [columnFilters, setColumnFilter, sortState, setColumnSort]
  );

  const activeColumnFilterCount = useMemo(
    () =>
      Object.values(columnFilters).filter((v) => v !== undefined).length + (sortState ? 1 : 0),
    [columnFilters, sortState]
  );

  // 4-Card Summary KPIs (always derived from engaged-only list unless Show Non-Engaged is toggled on; Self-Payment excluded from Pending & Overdue)
  const kpis = useMemo(() => {
    let totalDue = 0;
    let paidAmt = 0;
    let lhdnDoneAmt = 0;
    let lhdnDoneCount = 0;
    let pendingAmt = 0;
    let pendingCount = 0;
    let lumpSumCount = 0;
    let selfPaymentCount = 0;
    let overdueNilCount = 0;
    let overdueAmt = 0;

    for (const r of monthRows) {
      totalDue += r.amountDue;
      if (r.isLhdnVerified) {
        lhdnDoneCount += 1;
        lhdnDoneAmt += r.amountPaid > 0 ? r.amountPaid : r.amountDue;
      }
      if (r.status === 'Paid/Remitted') {
        paidAmt += r.amountPaid > 0 ? r.amountPaid : r.amountDue;
      } else if (r.status === 'Lump-Sum Paid') {
        lumpSumCount += 1;
        paidAmt += r.amountPaid > 0 ? r.amountPaid : 0;
      } else if (r.status === 'Self-Payment') {
        selfPaymentCount += 1;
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
      lhdnDoneAmt: Math.round(lhdnDoneAmt * 100) / 100,
      lhdnDoneCount,
      pendingAmt: Math.round(pendingAmt * 100) / 100,
      pendingCount,
      lumpSumCount,
      selfPaymentCount,
      overdueNilCount,
      overdueAmt: Math.round(overdueAmt * 100) / 100,
    };
  }, [monthRows]);

  /**
   * Upserts/updates matching TaxPaymentRecord rows (never overwriting already-Verified rows unless `markVerified` is true).
   */
  const persistTaxPaymentRows = async (
    items: Array<{
      paymentType: 'CP204 Instalment' | 'CP500 Instalment';
      clientId: string;
      clientName: string;
      ya: string;
      pic: string;
      instalmentNo: number;
      totalInstalments: number;
      dueDate: string;
      amountDue: number;
      amountPaid: number;
      paymentDate: string;
      paymentReference: string;
      existingTaxPayment: TaxPaymentRecord | null;
      markVerified?: boolean;
      followUpStatusOverride?: TaxPaymentFollowUpStatus;
      extraRemark?: string;
    }>,
    auditLabel: string
  ): Promise<{ updated: number; created: number; skippedVerified: number }> => {
    const updatesToRun: Array<{ id: string; record: TaxPaymentSavePayload }> = [];
    const createsToRun: TaxPaymentSavePayload[] = [];
    let skippedVerified = 0;

    let maxSeq = 0;
    for (const p of taxPayments) {
      const m = /(\d+)$/.exec((p.paymentId || p.id || '').trim());
      if (m) {
        const n = Number(m[1]);
        if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
      }
    }

    const pad2 = (n: number) => String(n).padStart(2, '0');

    for (const item of items) {
      const existing =
        item.existingTaxPayment ||
        findMatchingTaxPayment(
          item.clientId,
          item.paymentType,
          item.ya,
          item.instalmentNo,
          item.dueDate
        );

      const refPrefix = item.paymentType === 'CP500 Instalment' ? 'CP500' : 'CP204';
      const refLabel = `${refPrefix} Instalment #${pad2(item.instalmentNo)}/${pad2(
        item.totalInstalments
      )}`;

      const nextAmountDue = Math.max(0, Math.round(safeNum(item.amountDue) * 100) / 100);
      const nextAmountPaid = Math.max(0, Math.round(safeNum(item.amountPaid) * 100) / 100);
      const nextPaymentDate = nextAmountPaid > 0 ? (item.paymentDate || '').trim() : '';
      const nextPaymentRef = nextAmountPaid > 0 ? (item.paymentReference || '').trim() : '';

      const nextVerificationStatus = item.markVerified
        ? 'Verified'
        : existing?.verificationStatus === 'Rejected / Mismatch'
        ? 'Not Verified'
        : existing?.verificationStatus || 'Not Verified';

      const nextFollowUpStatus: TaxPaymentFollowUpStatus = item.markVerified
        ? 'Verified Paid'
        : item.followUpStatusOverride
        ? item.followUpStatusOverride
        : deriveTaxPaymentFollowUp(
            nextAmountDue,
            nextAmountPaid,
            item.dueDate || existing?.dueDate || '',
            todayStr
          );

      if (existing) {
        if (!item.markVerified && isTaxPaymentVerified(existing)) {
          skippedVerified += 1;
          continue;
        }

        const nextRemarks = item.extraRemark
          ? existing.remarks && !existing.remarks.includes(item.extraRemark)
            ? `${existing.remarks} | ${item.extraRemark}`
            : item.extraRemark
          : existing.remarks ||
            `Updated from Monthly Control Sheet (${formatYearMonthShort(selectedMonth)})`;

        updatesToRun.push({
          id: existing.id,
          record: {
            paymentId: existing.paymentId,
            jobId: existing.jobId,
            clientId: existing.clientId,
            clientName: existing.clientName,
            paymentType: existing.paymentType,
            ya: existing.ya || item.ya,
            referenceCaseNo:
              !existing.referenceCaseNo ||
              /^CP(?:204|500) Instalment #\d{2}\/\d{2}$/i.test(existing.referenceCaseNo.trim())
                ? refLabel
                : existing.referenceCaseNo,
            dueDate: item.dueDate || existing.dueDate || '',
            amountDue: nextAmountDue,
            amountPaid: nextAmountPaid,
            paymentDate: nextPaymentDate,
            paymentReference: nextPaymentRef,
            verificationStatus: nextVerificationStatus,
            followUpStatus: nextFollowUpStatus,
            pic: existing.pic || item.pic,
            remarks: nextRemarks,
          },
        });
      } else {
        if (
          !item.markVerified &&
          item.followUpStatusOverride !== 'Self-Payment' &&
          nextAmountDue <= 0.005 &&
          nextAmountPaid <= 0.005
        ) {
          continue;
        }

        maxSeq += 1;
        const nextPaymentId = `TAXPAY-${String(maxSeq).padStart(4, '0')}`;
        createsToRun.push({
          paymentId: nextPaymentId,
          clientId: item.clientId,
          clientName: item.clientName,
          paymentType: item.paymentType,
          ya: item.ya,
          referenceCaseNo: refLabel,
          dueDate: item.dueDate || '',
          amountDue: nextAmountDue,
          amountPaid: nextAmountPaid,
          paymentDate: nextPaymentDate,
          paymentReference: nextPaymentRef,
          verificationStatus: nextVerificationStatus,
          followUpStatus: nextFollowUpStatus,
          pic: item.pic,
          remarks:
            item.extraRemark ||
            `Recorded via Monthly Control Sheet (${formatYearMonthShort(selectedMonth)})`,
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

  /**
   * Syncs CP204 instalment edit(s) back to `Cp204Record.instalments`.
   */
  const syncBackToCp204Record = async (
    rec: Cp204Record,
    baseSchedule: Cp204Instalment[],
    patchesByInstNo: Map<
      number,
      {
        amountPaid: number;
        paymentDate: string;
        paymentReference: string;
        paymentVerified?: 'Yes' | 'No';
        followUpStatus: string;
        remarkTag?: string;
      }
    >
  ) => {
    const nextInstalments = baseSchedule.map((inst) => {
      const p = patchesByInstNo.get(inst.instalmentNo);
      if (!p) return inst;
      const due = Math.max(0, safeNum(inst.amountDue));
      const paid = Math.max(0, Math.round(safeNum(p.amountPaid) * 100) / 100);
      const nextOut = Math.max(0, Math.round((due - paid) * 100) / 100);
      const nextDate = paid > 0 ? p.paymentDate.trim() : '';
      const nextRef = paid > 0 ? p.paymentReference.trim() : '';
      let nextRemarks = inst.remarks || '';
      if (p.remarkTag) {
        const cleaned = nextRemarks
          .replace(/\|?\s*Lump-Sum\s*#\d{1,2}-\d{1,2}\s*\([^)]*\)/gi, '')
          .trim();
        nextRemarks = cleaned ? `${cleaned} | ${p.remarkTag}` : p.remarkTag;
      }

      return {
        ...inst,
        amountPaid: paid,
        outstandingAmount: nextOut,
        paymentDate: nextDate,
        paymentReference: nextRef,
        paymentVerified:
          p.paymentVerified !== undefined
            ? p.paymentVerified
            : paid > 0 && nextDate
            ? inst.paymentVerified
            : 'No',
        followUpStatus: p.followUpStatus,
        remarks: nextRemarks.slice(0, 500),
      };
    });

    await saveCp204(buildCp204SavePayloadFromRecord(rec, nextInstalments), rec.id);
  };

  // Live-resolved row for the Full Schedule Modal (updates automatically after Bank-In / Lump-Sum / LHDN Done saves)
  const activeScheduleRow = useMemo<MonthlyControlRow | null>(() => {
    if (!scheduleModal) return null;
    return (
      monthRows.find((r) => r.rowKey === scheduleModal.rowKey) || scheduleModal.fallbackRow
    );
  }, [scheduleModal, monthRows]);

  const handleOpenScheduleModal = (row: MonthlyControlRow) => {
    setScheduleModal({ rowKey: row.rowKey, fallbackRow: row });
  };

  // Build a MonthlyControlRow targeted at any specific instalment slot from the full schedule modal
  const buildRowForScheduleSlot = (
    baseRow: MonthlyControlRow,
    targetSlot: ScheduleSlot
  ): MonthlyControlRow => {
    const matchedTp = findMatchingTaxPayment(
      baseRow.clientId,
      baseRow.paymentType,
      baseRow.ya,
      targetSlot.instalmentNo,
      targetSlot.dueDate
    );
    const lumpSumRange = detectLumpSumGroup(baseRow.schedule, targetSlot);
    const status = deriveControlStatus(targetSlot, matchedTp, lumpSumRange, todayStr);
    const due = Math.max(0, safeNum(targetSlot.amountDue));
    const paid = Math.max(0, safeNum(targetSlot.amountPaid));
    const out = Math.max(0, Math.round((due - paid) * 100) / 100);
    const isNil = due <= 0.005;
    const isOverdue =
      status !== 'Self-Payment' &&
      !isNil &&
      out > 0.005 &&
      Boolean(targetSlot.dueDate) &&
      targetSlot.dueDate < todayStr;
    return {
      ...baseRow,
      slot: targetSlot,
      monthLabel: formatYearMonthShort((targetSlot.dueDate || '').slice(0, 7)),
      noDisplay: lumpSumRange
        ? `${lumpSumRange.startNo}-${lumpSumRange.endNo}`
        : String(targetSlot.instalmentNo),
      lumpSumRange,
      amountDue: due,
      amountPaid: paid,
      paymentDate: targetSlot.paymentDate,
      paymentReference: targetSlot.paymentReference,
      status,
      isNil,
      isOverdue,
      matchedTaxPayment: matchedTp,
      isLhdnVerified: isTaxPaymentVerified(matchedTp),
    };
  };

  // Close topmost modal on Escape
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (verifyModal && !verifyModal.saving) {
        setVerifyModal(null);
      } else if (lumpSumModal && !lumpSumModal.saving) {
        setLumpSumModal(null);
      } else if (bankInModal && !bankInModal.saving) {
        setBankInModal(null);
      } else if (scheduleModal) {
        setScheduleModal(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [scheduleModal, bankInModal, lumpSumModal, verifyModal]);

  // Open compact Edit / Bank-In modal for a row
  const handleOpenBankInModal = (row: MonthlyControlRow) => {
    if (isReadOnly || row.isLhdnVerified) return;
    setBankInModal({
      row,
      amountPaid:
        row.amountPaid > 0
          ? row.amountPaid.toFixed(2)
          : row.amountDue > 0
          ? row.amountDue.toFixed(2)
          : '',
      paymentDate: row.paymentDate || todayStr,
      paymentReference: row.paymentReference || '',
      status:
        row.amountPaid > 0
          ? row.status
          : row.amountDue > 0
          ? 'Paid/Remitted'
          : row.status,
      saving: false,
    });
  };

  const handleSaveBankInModal = async (andMarkLhdnDone: boolean) => {
    if (!bankInModal || isReadOnly) return;
    const { row, amountPaid, paymentDate, paymentReference, status } = bankInModal;
    const isSelfPay = !andMarkLhdnDone && status === 'Self-Payment';
    const paidNum = isSelfPay
      ? Math.max(0, Math.round(safeNum(amountPaid) * 100) / 100)
      : Math.max(0, Math.round(safeNum(amountPaid) * 100) / 100);
    const cleanDate = paymentDate.trim();
    const cleanRef = paymentReference.trim();

    if (!isSelfPay && paidNum > 0 && !cleanDate) {
      showToast('Bank-In Date is required when Amount Paid > 0.', 'warning', 3200);
      return;
    }
    if (andMarkLhdnDone && (paidNum <= 0 || !cleanDate || !cleanRef)) {
      showToast(
        'Amount Paid (> 0), Bank-In Date, and Payment Reference are all required to mark LHDN Done.',
        'warning',
        3600
      );
      return;
    }

    setBankInModal((prev) => (prev ? { ...prev, saving: true } : prev));
    try {
      await persistTaxPaymentRows(
        [
          {
            paymentType: row.paymentType,
            clientId: row.clientId,
            clientName: row.companyName,
            ya: row.ya,
            pic: row.pic,
            instalmentNo: row.slot.instalmentNo,
            totalInstalments: row.totalInstalments,
            dueDate: row.slot.dueDate,
            amountDue: row.amountDue,
            amountPaid: isSelfPay ? 0 : paidNum,
            paymentDate: isSelfPay ? '' : cleanDate,
            paymentReference: isSelfPay ? '' : cleanRef,
            existingTaxPayment: row.matchedTaxPayment,
            markVerified: andMarkLhdnDone,
            followUpStatusOverride: isSelfPay ? 'Self-Payment' : undefined,
          },
        ],
        `${
          andMarkLhdnDone
            ? 'Verified Paid (LHDN Done)'
            : isSelfPay
            ? 'Marked Self-Payment'
            : 'Monthly Control Sheet Bank-In'
        }: ${row.companyName} YA ${row.ya} #${row.slot.instalmentNo}`
      );

      if (row.cp204Record && row.cp204FullSchedule.length > 0) {
        const patches = new Map([
          [
            row.slot.instalmentNo,
            {
              amountPaid: isSelfPay ? 0 : paidNum,
              paymentDate: isSelfPay ? '' : cleanDate,
              paymentReference: isSelfPay ? '' : cleanRef,
              paymentVerified: andMarkLhdnDone ? ('Yes' as const) : undefined,
              followUpStatus: andMarkLhdnDone ? 'Paid/Remitted' : status,
            },
          ],
        ]);
        await syncBackToCp204Record(row.cp204Record, row.cp204FullSchedule, patches);
      }

      setBankInModal(null);
      showToast(
        andMarkLhdnDone
          ? `Marked ${row.companyName} (#${row.slot.instalmentNo}) as Paid to LHDN Done.`
          : isSelfPay
          ? `Marked ${row.companyName} (#${row.slot.instalmentNo}) as Self-Payment.`
          : `Saved Bank-In for ${row.companyName} (#${row.slot.instalmentNo})${
              row.cp204Record ? ' & synced to CP204' : ''
            }.`,
        'success',
        3200
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Failed to save Bank-In update.',
        'error',
        4000
      );
      setBankInModal((prev) => (prev ? { ...prev, saving: false } : prev));
    }
  };

  const isSlotLhdnVerified = (row: MonthlyControlRow, slot: ScheduleSlot): boolean => {
    const matchedTp = findMatchingTaxPayment(
      row.clientId,
      row.paymentType,
      row.ya,
      slot.instalmentNo,
      slot.dueDate
    );
    return isTaxPaymentVerified(matchedTp);
  };

  const computeRangeOpenSum = (
    row: MonthlyControlRow,
    startNo: number,
    endNo: number
  ): number => {
    const rangeSlots = row.schedule.filter(
      (s) => s.instalmentNo >= startNo && s.instalmentNo <= endNo
    );
    const openSlots = rangeSlots.filter((s) => !isSlotLhdnVerified(row, s));
    const slotsToSum = openSlots.length > 0 ? openSlots : rangeSlots;
    return (
      Math.round(
        slotsToSum.reduce((sum, s) => {
          const out = Math.max(0, safeNum(s.amountDue) - safeNum(s.amountPaid));
          return sum + (out > 0.005 ? out : safeNum(s.amountDue));
        }, 0) * 100
      ) / 100
    );
  };

  // Pay Multiple Months (Lump-Sum Payment) Modal open & apply
  const handleOpenLumpSumModal = (row: MonthlyControlRow) => {
    const sorted = [...row.schedule].sort((a, b) => a.instalmentNo - b.instalmentNo);
    const firstUnpaid = sorted.find(
      (s) =>
        !isSlotLhdnVerified(row, s) &&
        Math.max(0, safeNum(s.amountDue) - safeNum(s.amountPaid)) > 0.005
    );
    const defaultFromNo = firstUnpaid
      ? firstUnpaid.instalmentNo
      : sorted[0]?.instalmentNo ?? row.slot.instalmentNo;
    const defaultToNo =
      sorted[sorted.length - 1]?.instalmentNo ?? row.slot.instalmentNo;

    const defaultTotal = computeRangeOpenSum(
      row,
      defaultFromNo,
      Math.max(defaultFromNo, defaultToNo)
    );

    setLumpSumModal({
      row,
      fromNo: defaultFromNo,
      toNo: Math.max(defaultFromNo, defaultToNo),
      paymentDate: row.paymentDate || todayStr,
      paymentReference: row.paymentReference || '',
      totalAmount: defaultTotal > 0 ? defaultTotal.toFixed(2) : '',
      status: 'Lump-Sum Paid',
      saving: false,
    });
  };

  const handleUpdateLumpSumRange = (nextFrom: number, nextTo: number) => {
    setLumpSumModal((prev) => {
      if (!prev) return prev;
      const start = Math.min(nextFrom, nextTo);
      const end = Math.max(nextFrom, nextTo);
      const nextSum = computeRangeOpenSum(prev.row, start, end);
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
    const { row, fromNo, toNo, paymentDate, paymentReference, totalAmount, status } = lumpSumModal;
    const cleanDate = paymentDate.trim();
    const cleanRef = paymentReference.trim();
    const totalNum = Math.max(0, Math.round(safeNum(totalAmount) * 100) / 100);

    if (!cleanDate) {
      showToast('Please enter a Bank-In Payment Date.', 'warning', 3000);
      return;
    }
    if (totalNum <= 0) {
      showToast('Please enter a Total Amount Paid greater than RM 0.00.', 'warning', 3000);
      return;
    }

    const sortedSchedule = [...row.schedule].sort((a, b) => a.instalmentNo - b.instalmentNo);
    const targetSlots = sortedSchedule.filter(
      (s) => s.instalmentNo >= fromNo && s.instalmentNo <= toNo
    );
    if (targetSlots.length === 0) {
      showToast('No instalments found in the selected range.', 'warning', 3000);
      return;
    }

    const openTargetSlots = targetSlots.filter((slot) => !isSlotLhdnVerified(row, slot));
    if (openTargetSlots.length === 0) {
      showToast('All instalments in the selected range are already LHDN Done.', 'warning', 3200);
      return;
    }

    const allocationMap = allocateLumpSumAcrossSlots(openTargetSlots, totalNum);
    const rangeTag =
      fromNo === toNo
        ? `Instalment #${fromNo} (${formatCurrencyRM(totalNum)})`
        : `Lump-Sum #${fromNo}-${toNo} (${formatCurrencyRM(totalNum)})`;

    setLumpSumModal((prev) => (prev ? { ...prev, saving: true } : prev));
    try {
      const taxItems = openTargetSlots.map((slot) => {
        const allocPaid = allocationMap.get(slot.instalmentNo) ?? 0;
        const matchedTp = findMatchingTaxPayment(
          row.clientId,
          row.paymentType,
          row.ya,
          slot.instalmentNo,
          slot.dueDate
        );
        return {
          paymentType: row.paymentType,
          clientId: row.clientId,
          clientName: row.companyName,
          ya: row.ya,
          pic: row.pic,
          instalmentNo: slot.instalmentNo,
          totalInstalments: row.totalInstalments,
          dueDate: slot.dueDate,
          amountDue: slot.amountDue,
          amountPaid: allocPaid,
          paymentDate: allocPaid > 0 ? cleanDate : '',
          paymentReference: allocPaid > 0 ? cleanRef : '',
          existingTaxPayment: matchedTp,
          extraRemark: rangeTag,
        };
      });

      const tpRes = await persistTaxPaymentRows(
        taxItems,
        `Pay Multiple Months ${row.companyName} YA ${row.ya} (#${fromNo}-#${toNo}, ${formatCurrencyRM(
          totalNum
        )})`
      );

      if (row.cp204Record && row.cp204FullSchedule.length > 0) {
        const patches = new Map<
          number,
          {
            amountPaid: number;
            paymentDate: string;
            paymentReference: string;
            followUpStatus: string;
            remarkTag: string;
          }
        >();
        for (const slot of openTargetSlots) {
          const allocPaid = allocationMap.get(slot.instalmentNo) ?? 0;
          patches.set(slot.instalmentNo, {
            amountPaid: allocPaid,
            paymentDate: allocPaid > 0 ? cleanDate : '',
            paymentReference: allocPaid > 0 ? cleanRef : '',
            followUpStatus: status,
            remarkTag: rangeTag,
          });
        }
        if (patches.size > 0) {
          await syncBackToCp204Record(row.cp204Record, row.cp204FullSchedule, patches);
        }
      }

      setLumpSumModal(null);

      const skippedCount = targetSlots.length - openTargetSlots.length + tpRes.skippedVerified;
      const parts = [
        `Applied ${rangeTag} for ${row.companyName}`,
        `${openTargetSlots.length} month${openTargetSlots.length === 1 ? '' : 's'} updated`,
      ];
      if (skippedCount > 0) {
        parts.push(`${skippedCount} already LHDN Done skipped`);
      }
      showToast(parts.join(' · '), 'success', 4200);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Failed to apply multi-month payment.',
        'error',
        4200
      );
      setLumpSumModal((prev) => (prev ? { ...prev, saving: false } : prev));
    }
  };

  // Quick LHDN Done Verification Modal
  const handleOpenVerifyModal = (row: MonthlyControlRow) => {
    const defaultAmt =
      row.amountPaid > 0
        ? row.amountPaid.toFixed(2)
        : row.amountDue > 0
        ? row.amountDue.toFixed(2)
        : '';
    setVerifyModal({
      row,
      amountPaid: defaultAmt,
      paymentDate: row.paymentDate || todayStr,
      paymentReference: row.paymentReference || '',
      saving: false,
    });
  };

  const handleConfirmVerifyLhdnDone = async () => {
    if (!verifyModal || isReadOnly) return;
    const { row, amountPaid, paymentDate, paymentReference } = verifyModal;
    const paidNum = Math.max(0, Math.round(safeNum(amountPaid) * 100) / 100);
    const cleanDate = paymentDate.trim();
    const cleanRef = paymentReference.trim();

    if (paidNum <= 0 || !cleanDate || !cleanRef) {
      showToast(
        'Amount Paid (> 0), Payment Date, and FPX / ByrHASiL Receipt Ref are all required to mark LHDN Done.',
        'warning',
        3800
      );
      return;
    }

    setVerifyModal((prev) => (prev ? { ...prev, saving: true } : prev));
    try {
      await persistTaxPaymentRows(
        [
          {
            paymentType: row.paymentType,
            clientId: row.clientId,
            clientName: row.companyName,
            ya: row.ya,
            pic: row.pic,
            instalmentNo: row.slot.instalmentNo,
            totalInstalments: row.totalInstalments,
            dueDate: row.slot.dueDate,
            amountDue: row.amountDue,
            amountPaid: paidNum,
            paymentDate: cleanDate,
            paymentReference: cleanRef,
            existingTaxPayment: row.matchedTaxPayment,
            markVerified: true,
          },
        ],
        `Verified Paid (LHDN Done): ${row.companyName} YA ${row.ya} #${row.slot.instalmentNo}`
      );

      if (row.cp204Record && row.cp204FullSchedule.length > 0) {
        const patches = new Map([
          [
            row.slot.instalmentNo,
            {
              amountPaid: paidNum,
              paymentDate: cleanDate,
              paymentReference: cleanRef,
              paymentVerified: 'Yes' as const,
              followUpStatus: 'Paid/Remitted',
            },
          ],
        ]);
        await syncBackToCp204Record(row.cp204Record, row.cp204FullSchedule, patches);
      }

      setVerifyModal(null);
      showToast(
        `Marked ${row.companyName} (#${row.slot.instalmentNo}) as Paid to LHDN Done.`,
        'success',
        3200
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Failed to mark payment as LHDN Done.',
        'error',
        4000
      );
      setVerifyModal((prev) => (prev ? { ...prev, saving: false } : prev));
    }
  };

  // Export Monthly Sheet (.xlsx) in exact column order:
  // Month, YA, YE, Company Name, Tax No., No., Amount, BANK IN, PIC
  const handleExportMonthlySheet = () => {
    const monthLabel = formatYearMonthShort(selectedMonth);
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

    const exportRows = visibleRows.map((row) => {
      const effectiveAmount = row.lumpSumRange
        ? row.lumpSumRange.totalPaid
        : row.amountPaid > 0
        ? row.amountPaid
        : row.amountDue;

      let bankInStr = '';
      if (row.paymentDate) {
        bankInStr = `${formatDateDDMMYYYY(row.paymentDate)}${
          row.paymentReference ? ` (${row.paymentReference})` : ''
        }`;
      } else if (row.paymentReference) {
        bankInStr = row.paymentReference;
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
      `Monthly_Payment_Control_Sheet_${selectedMonth}`,
      `Control ${monthLabel}`,
      cols,
      exportRows
    );
    showToast(
      `Exported ${exportRows.length} row(s) for ${monthLabel} (.xlsx).`,
      'success',
      2600
    );
  };

  const monthLabel = formatYearMonthShort(selectedMonth);

  return (
    <div className="space-y-3">
      {/* 4-Card Monthly Summary Strip (Engaged Clients Only by Default) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <button
          type="button"
          onClick={() => setStatusFilter('')}
          className={`text-left bg-white border rounded-lg px-3.5 py-2.5 transition-colors cursor-pointer ${
            statusFilter === ''
              ? 'border-teal-500 ring-1 ring-teal-500/20'
              : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
            DUE THIS MONTH ({monthLabel})
          </div>
          <div className="mt-0.5 font-mono tabular-nums text-base font-bold text-slate-900">
            {formatCurrencyRM(kpis.totalDue)}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {kpis.totalCount} {showNonEngaged ? 'total' : 'engaged'} instalment
            {kpis.totalCount === 1 ? '' : 's'}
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
          <div className="text-[10px] font-semibold uppercase tracking-wide text-emerald-700">
            PAID TO LHDN DONE
          </div>
          <div className="mt-0.5 font-mono tabular-nums text-base font-bold text-emerald-700">
            {formatCurrencyRM(kpis.lhdnDoneAmt)}
          </div>
          <div className="text-[11px] text-sky-700 mt-0.5 font-mono">
            Client Paid {formatCurrencyRM(kpis.paidAmt)} ({kpis.lhdnDoneCount} verified)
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
          <div className="text-[10px] font-semibold uppercase tracking-wide text-amber-700">
            PENDING FOLLOW-UP
          </div>
          <div className="mt-0.5 font-mono tabular-nums text-base font-bold text-amber-700">
            {formatCurrencyRM(kpis.pendingAmt)}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {kpis.pendingCount} pending · {kpis.lumpSumCount} lump-sum
            {kpis.selfPaymentCount > 0 ? ` · ${kpis.selfPaymentCount} self-pay` : ''}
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
          <div className="text-[10px] font-semibold uppercase tracking-wide text-rose-700">
            OVERDUE / NIL
          </div>
          <div className="mt-0.5 font-mono tabular-nums text-base font-bold text-rose-700">
            {formatCurrencyRM(kpis.overdueAmt)}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {kpis.overdueNilCount} item{kpis.overdueNilCount === 1 ? '' : 's'}
          </div>
        </button>
      </div>

      {/* Control Sheet Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {/* Month Switcher */}
          <div className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 overflow-hidden">
            <button
              type="button"
              onClick={() => setSelectedMonth((m) => shiftYearMonth(m, -1))}
              className="px-2 py-1.5 text-slate-600 hover:bg-slate-200/70 transition-colors cursor-pointer"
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
              aria-label="Select Monthly Control Sheet Month"
              className="px-2 py-1 text-xs font-semibold font-mono bg-white text-slate-900 border-x border-slate-200 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setSelectedMonth((m) => shiftYearMonth(m, 1))}
              className="px-2 py-1.5 text-slate-600 hover:bg-slate-200/70 transition-colors cursor-pointer"
              title="Next Month"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {selectedMonth !== currentMonthStr && (
            <button
              type="button"
              onClick={() => setSelectedMonth(currentMonthStr)}
              className="px-2 py-1.5 text-[11px] font-medium text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-md cursor-pointer"
            >
              This Month
            </button>
          )}

          {/* Type Filter */}
          <select
            value={typeFilter}
            onChange={(e) =>
              setTypeFilter(
                e.target.value as 'all' | 'CP204 Instalment' | 'CP500 Instalment'
              )
            }
            aria-label="Filter by Instalment Type"
            className="px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
          >
            <option value="all">CP204 &amp; CP500</option>
            <option value="CP204 Instalment">CP204 Only</option>
            <option value="CP500 Instalment">CP500 Only</option>
          </select>

          {/* Search */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search company, TIN, ref..."
              className="pl-8 pr-7 py-1.5 text-xs bg-white border border-slate-200 rounded-md w-44 sm:w-52 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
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
            className="px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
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
            className="px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
          >
            <option value="">All Statuses</option>
            {MONTHLY_CONTROL_STATUS_OPTIONS.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>

          {/* Optional Show Non-Engaged Toggle (unchecked by default) */}
          <label
            className="inline-flex items-center gap-1.5 px-2 py-1 text-xs text-slate-600 hover:text-slate-900 cursor-pointer select-none"
            title="By default, only clients with Tax Payment Service = Yes in Client Master are shown"
          >
            <input
              type="checkbox"
              checked={showNonEngaged}
              onChange={(e) => setShowNonEngaged(e.target.checked)}
              className="rounded border-slate-300 text-teal-700 focus:ring-teal-600/30"
            />
            <span>Show Non-Engaged</span>
          </label>

          {(typeFilter !== 'all' || picFilter || statusFilter || search.trim()) && (
            <button
              type="button"
              onClick={() => {
                setTypeFilter('all');
                setPicFilter('');
                setStatusFilter('');
                setSearch('');
              }}
              className="px-1.5 py-1 text-[11px] font-medium text-slate-500 hover:text-slate-900 hover:underline cursor-pointer"
            >
              Reset
            </button>
          )}

          {hasActiveColumnFilters && (
            <button
              type="button"
              onClick={resetColumnFilters}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-full cursor-pointer whitespace-nowrap"
              title="Clear all active column filters and sort"
            >
              <X className="w-3 h-3 shrink-0" />
              Clear Column Filters
              {activeColumnFilterCount > 1 && (
                <span className="font-mono text-[10px] text-teal-700">
                  ({activeColumnFilterCount})
                </span>
              )}
            </button>
          )}
        </div>

        {/* Export Button */}
        <div className="flex items-center gap-2">
          {visibleRows.length !== monthRows.length && (
            <span className="text-[11px] font-mono text-slate-500 whitespace-nowrap">
              Showing {visibleRows.length} of {monthRows.length}
            </span>
          )}
          <button
            type="button"
            onClick={handleExportMonthlySheet}
            disabled={visibleRows.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-md disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export Monthly Sheet (.xlsx)
          </button>
        </div>
      </div>

      {/* Active Column Filter / Sort Chips */}
      <ActiveFilterChipsBar
        chips={columnFilterChips}
        onClearAll={resetColumnFilters}
        label="Column Filters:"
      />

      {/* Clean Single-Line Excel-Style Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="max-h-[calc(100vh-140px)] overflow-auto relative">
          <table className="w-full text-xs border-collapse">
            <thead className="sticky top-0 z-20 bg-slate-100 border-b border-slate-200 text-slate-700">
              <tr>
                <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap w-[84px]">
                  <ExcelColumnFilter
                    columnKey="month"
                    title="Month"
                    values={getColumnValues('month')}
                    selectedValues={columnFilters.month}
                    onChangeSelected={(next) => setColumnFilter('month', next)}
                    sortDirection={sortState?.key === 'month' ? sortState.direction : null}
                    onSort={(dir) => setColumnSort('month', dir)}
                  />
                </th>
                <th className="px-2 py-2 text-center font-semibold whitespace-nowrap w-[64px]">
                  <ExcelColumnFilter
                    columnKey="ya"
                    title="YA"
                    align="center"
                    values={getColumnValues('ya')}
                    selectedValues={columnFilters.ya}
                    onChangeSelected={(next) => setColumnFilter('ya', next)}
                    sortDirection={sortState?.key === 'ya' ? sortState.direction : null}
                    onSort={(dir) => setColumnSort('ya', dir)}
                  />
                </th>
                <th className="px-2 py-2 text-center font-semibold whitespace-nowrap w-[62px]">
                  <ExcelColumnFilter
                    columnKey="ye"
                    title="YE"
                    align="center"
                    values={getColumnValues('ye')}
                    selectedValues={columnFilters.ye}
                    onChangeSelected={(next) => setColumnFilter('ye', next)}
                    sortDirection={sortState?.key === 'ye' ? sortState.direction : null}
                    onSort={(dir) => setColumnSort('ye', dir)}
                  />
                </th>
                <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap min-w-[195px]">
                  <ExcelColumnFilter
                    columnKey="companyName"
                    title="Company Name"
                    values={getColumnValues('companyName')}
                    selectedValues={columnFilters.companyName}
                    onChangeSelected={(next) => setColumnFilter('companyName', next)}
                    sortDirection={sortState?.key === 'companyName' ? sortState.direction : null}
                    onSort={(dir) => setColumnSort('companyName', dir)}
                  />
                </th>
                <th className="px-2 py-2 text-left font-semibold whitespace-nowrap w-[116px]">
                  <ExcelColumnFilter
                    columnKey="taxNo"
                    title="Tax No."
                    values={getColumnValues('taxNo')}
                    selectedValues={columnFilters.taxNo}
                    onChangeSelected={(next) => setColumnFilter('taxNo', next)}
                    sortDirection={sortState?.key === 'taxNo' ? sortState.direction : null}
                    onSort={(dir) => setColumnSort('taxNo', dir)}
                  />
                </th>
                <th className="px-2 py-2 text-center font-semibold whitespace-nowrap w-[72px]">
                  <ExcelColumnFilter
                    columnKey="no"
                    title="No."
                    align="center"
                    values={getColumnValues('no')}
                    selectedValues={columnFilters.no}
                    onChangeSelected={(next) => setColumnFilter('no', next)}
                    sortDirection={sortState?.key === 'no' ? sortState.direction : null}
                    onSort={(dir) => setColumnSort('no', dir)}
                  />
                </th>
                <th className="px-2.5 py-2 text-right font-semibold whitespace-nowrap w-[116px]">
                  <ExcelColumnFilter
                    columnKey="amountDue"
                    title="Amount Due"
                    align="right"
                    values={getColumnValues('amountDue')}
                    selectedValues={columnFilters.amountDue}
                    onChangeSelected={(next) => setColumnFilter('amountDue', next)}
                    sortDirection={sortState?.key === 'amountDue' ? sortState.direction : null}
                    onSort={(dir) => setColumnSort('amountDue', dir)}
                  />
                </th>
                <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap min-w-[155px]">
                  <ExcelColumnFilter
                    columnKey="bankIn"
                    title="Paid / Bank-In"
                    values={getColumnValues('bankIn')}
                    selectedValues={columnFilters.bankIn}
                    onChangeSelected={(next) => setColumnFilter('bankIn', next)}
                    sortDirection={sortState?.key === 'bankIn' ? sortState.direction : null}
                    onSort={(dir) => setColumnSort('bankIn', dir)}
                  />
                </th>
                <th className="px-2 py-2 text-left font-semibold whitespace-nowrap w-[126px]">
                  <ExcelColumnFilter
                    columnKey="status"
                    title="Status"
                    values={getColumnValues('status')}
                    selectedValues={columnFilters.status}
                    onChangeSelected={(next) => setColumnFilter('status', next)}
                    sortDirection={sortState?.key === 'status' ? sortState.direction : null}
                    onSort={(dir) => setColumnSort('status', dir)}
                  />
                </th>
                <th className="px-2 py-2 text-left font-semibold whitespace-nowrap w-[84px]">
                  <ExcelColumnFilter
                    columnKey="pic"
                    title="PIC"
                    values={getColumnValues('pic')}
                    selectedValues={columnFilters.pic}
                    onChangeSelected={(next) => setColumnFilter('pic', next)}
                    sortDirection={sortState?.key === 'pic' ? sortState.direction : null}
                    onSort={(dir) => setColumnSort('pic', dir)}
                  />
                </th>
                <th className="px-2.5 py-2 text-right font-semibold whitespace-nowrap w-[228px]">
                  Action
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleRows.length === 0 ? (
                <tr>
                  <td colSpan={11} className="px-4 py-12 text-center text-slate-500">
                    {monthRows.length === 0
                      ? showNonEngaged
                        ? `No active CP204 / CP500 instalments are due in ${monthLabel}.`
                        : `No Tax Payment Service engaged CP204 / CP500 instalments are due in ${monthLabel}. Switch months or check "Show Non-Engaged" above.`
                      : 'No rows match the current filters.'}
                  </td>
                </tr>
              ) : (
                visibleRows.map((row) => {
                  const statusPill = getStatusPillStyle(row.status, row.isNil, row.isLhdnVerified);

                  const clientAlertLookup = {
                    clientDocId: row.client?.id,
                    clientId: row.clientId,
                    clientName: row.companyName,
                    fallbackStatus: row.client?.clientStatus || row.cp204Record?.status,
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

                  const bankInDisplay = formatRowBankInDisplay(row);
                  const hasBankIn = Boolean(bankInDisplay);
                  const isPartialPaid =
                    row.amountPaid > 0 &&
                    row.amountDue > 0 &&
                    Math.abs(row.amountPaid - row.amountDue) > 0.01;

                  return (
                    <tr
                      key={row.rowKey}
                      onDoubleClick={(e) => {
                        if ((e.target as HTMLElement)?.closest('a, button, input, select')) return;
                        if (!isReadOnly && !row.isLhdnVerified) handleOpenBankInModal(row);
                      }}
                      className={`group transition-colors ${
                        row.isLhdnVerified
                          ? 'bg-emerald-50/25 hover:bg-emerald-50/50'
                          : 'hover:bg-slate-50/90'
                      }`}
                    >
                      {/* Month */}
                      <td
                        className="px-2.5 py-2 whitespace-nowrap font-mono text-[11px] font-medium text-slate-700"
                        title={`Due ${formatDateDDMMYYYY(row.slot.dueDate)}`}
                      >
                        {row.monthLabel}
                      </td>

                      {/* YA */}
                      <td className="px-2 py-2 text-center font-mono font-semibold text-slate-900 whitespace-nowrap">
                        {row.ya}
                      </td>

                      {/* YE */}
                      <td
                        className="px-2 py-2 text-center font-mono text-slate-700 whitespace-nowrap"
                        title={`FYE Month ${row.yeTwoDigit || '—'}`}
                      >
                        {row.yeShort}
                      </td>

                      {/* Company Name (click to view full 11/12-month or 6-instalment schedule) */}
                      <td className="px-2.5 py-2 max-w-[240px]">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <button
                            type="button"
                            onClick={() => handleOpenScheduleModal(row)}
                            className={`group/name inline-flex items-center gap-1 text-left font-medium min-w-0 hover:text-teal-800 hover:underline cursor-pointer ${clientNameClass}`}
                            title={
                              attentionHint
                                ? `${
                                    row.paymentType === 'CP500 Instalment'
                                      ? 'View full 6-instalment CP500 schedule'
                                      : 'View full 11/12-month schedule'
                                  } — ${row.companyName} (${row.clientId}) · ${attentionHint}`
                                : `${
                                    row.paymentType === 'CP500 Instalment'
                                      ? 'View full 6-instalment CP500 schedule'
                                      : 'View full 11/12-month schedule'
                                  } — ${row.companyName} (${row.clientId})`
                            }
                          >
                            <span className="truncate">{row.companyName}</span>
                            <CalendarRange className="w-3 h-3 shrink-0 text-teal-600 opacity-0 group-hover/name:opacity-100 transition-opacity" />
                          </button>
                          <span
                            className={`shrink-0 px-1.5 py-0.2 rounded text-[10px] font-semibold border leading-tight ${
                              row.paymentType === 'CP500 Instalment'
                                ? 'bg-violet-50 text-violet-700 border-violet-200'
                                : 'bg-teal-50 text-teal-800 border-teal-200'
                            }`}
                          >
                            {row.paymentType === 'CP500 Instalment' ? 'CP500' : 'CP204'}
                          </span>
                          {showNonEngaged && !row.isTaxPaymentEngaged && (
                            <span
                              className="shrink-0 px-1 py-0.2 rounded text-[9px] font-medium bg-slate-100 text-slate-500 border border-slate-200 leading-tight"
                              title="Tax Payment Service is not enabled in Client Master"
                            >
                              Non-Eng
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Tax No. */}
                      <td className="px-2 py-2 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                        {row.tin || '—'}
                      </td>

                      {/* No. (click badge to view full 11/12-month or 6-instalment schedule) */}
                      <td className="px-2 py-2 text-center whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleOpenScheduleModal(row)}
                          className={`inline-flex items-center justify-center px-1.5 py-0.5 rounded font-mono text-[11px] font-semibold border leading-none cursor-pointer transition-colors ${
                            row.lumpSumRange
                              ? 'bg-indigo-50 text-indigo-800 border-indigo-200 hover:bg-indigo-100 hover:border-indigo-400'
                              : 'bg-slate-100 text-slate-800 border-slate-200 hover:bg-teal-50 hover:text-teal-900 hover:border-teal-400'
                          }`}
                          title={
                            row.lumpSumRange
                              ? `View full 11/12-month schedule · Lump-sum #${row.lumpSumRange.startNo}–#${row.lumpSumRange.endNo} (${formatCurrencyRM(
                                  row.lumpSumRange.totalPaid
                                )})`
                              : `${
                                  row.paymentType === 'CP500 Instalment'
                                    ? 'View full 6-instalment CP500 schedule'
                                    : 'View full 11/12-month schedule'
                                } · Instalment #${row.slot.instalmentNo} of ${row.totalInstalments}`
                          }
                        >
                          {row.noDisplay}
                        </button>
                      </td>

                      {/* Amount Due */}
                      <td
                        className="px-2.5 py-2 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap"
                        title={
                          row.lumpSumRange
                            ? `Instalment Due: ${formatCurrencyRM(
                                row.amountDue
                              )} · Lump-Sum Paid (#${row.lumpSumRange.startNo}–#${
                                row.lumpSumRange.endNo
                              }): ${formatCurrencyRM(row.lumpSumRange.totalPaid)}`
                            : `Amount Due: ${formatCurrencyRM(row.amountDue)} · Paid: ${formatCurrencyRM(
                                row.amountPaid
                              )}`
                        }
                      >
                        {formatCurrencyRM(row.amountDue)}
                      </td>

                      {/* Paid / Bank-In (clean single-line display; click to edit) */}
                      <td className="px-2.5 py-2 whitespace-nowrap max-w-[195px]">
                        {hasBankIn ? (
                          <button
                            type="button"
                            disabled={isReadOnly || row.isLhdnVerified}
                            onClick={() => handleOpenBankInModal(row)}
                            className={`text-left font-mono text-[11px] truncate block max-w-full ${
                              isReadOnly || row.isLhdnVerified
                                ? 'text-slate-700 cursor-default'
                                : 'text-slate-800 hover:text-teal-800 hover:underline cursor-pointer'
                            }`}
                            title={`Paid: ${formatCurrencyRM(row.amountPaid)}${
                              row.paymentDate ? ` on ${formatDateDDMMYYYY(row.paymentDate)}` : ''
                            }${row.paymentReference ? ` · Ref: ${row.paymentReference}` : ''}`}
                          >
                            {isPartialPaid ? (
                              <span className="text-amber-700 font-semibold mr-1">
                                {formatCurrencyRM(row.amountPaid)} ·
                              </span>
                            ) : null}
                            {bankInDisplay}
                          </button>
                        ) : !isReadOnly && !row.isLhdnVerified ? (
                          <button
                            type="button"
                            onClick={() => handleOpenBankInModal(row)}
                            className="text-[11px] text-slate-400 hover:text-teal-700 hover:underline cursor-pointer"
                          >
                            + Record Bank-In
                          </button>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>

                      {/* Status (compact color-coded pill) */}
                      <td className="px-2 py-2 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] border leading-tight ${statusPill.className}`}
                        >
                          {row.isLhdnVerified && <ShieldCheck className="w-3 h-3 shrink-0" />}
                          {statusPill.label}
                        </span>
                      </td>

                      {/* PIC */}
                      <td className="px-2 py-2 text-slate-700 whitespace-nowrap truncate max-w-[76px]">
                        <span title={row.pic || '—'}>{row.pic || '—'}</span>
                      </td>

                      {/* Action */}
                      <td className="px-2.5 py-1.5 text-right whitespace-nowrap">
                        {row.isLhdnVerified ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-semibold">
                            <CheckCircle2 className="w-3 h-3" />
                            Verified
                          </span>
                        ) : !isReadOnly ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleOpenBankInModal(row)}
                              className="p-1 text-slate-500 hover:text-teal-800 hover:bg-teal-50 border border-transparent hover:border-teal-200 rounded cursor-pointer"
                              title="Edit Bank-In Date, Ref, Amount Paid & Status"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            {row.schedule.length > 1 && (
                              <button
                                type="button"
                                onClick={() => handleOpenLumpSumModal(row)}
                                className="inline-flex items-center gap-1 px-1.5 py-1 text-[11px] font-semibold text-sky-800 bg-sky-50 hover:bg-sky-100 border border-sky-200 rounded cursor-pointer"
                                title="Pay Multiple Months with one lump-sum Bank-In (e.g. #1–#12)"
                              >
                                <Layers className="w-3 h-3" />
                                Pay Multiple Months
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleOpenVerifyModal(row)}
                              className="inline-flex items-center gap-1 px-1.5 py-1 text-[11px] font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded cursor-pointer"
                              title="Verify receipt & mark Paid to LHDN Done"
                            >
                              <ShieldCheck className="w-3 h-3" />
                              LHDN Done
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400">Read-only</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Full 11/12-Month CP204 / 6-Instalment CP500 Schedule Modal */}
      {activeScheduleRow && (() => {
        const sortedSchedule = [...activeScheduleRow.schedule].sort(
          (a, b) => a.instalmentNo - b.instalmentNo
        );
        const scheduleTotalDue =
          Math.round(
            sortedSchedule.reduce((sum, s) => sum + Math.max(0, safeNum(s.amountDue)), 0) * 100
          ) / 100;
        const cp204CurrentEst = activeScheduleRow.cp204Record
          ? safeNum(activeScheduleRow.cp204Record.currentEstimatedTax) > 0
            ? Math.round(safeNum(activeScheduleRow.cp204Record.currentEstimatedTax) * 100) / 100
            : computeCp204CurrentEstimatedTax(
                activeScheduleRow.cp204Record.originalEstimatedTax,
                activeScheduleRow.cp204Record.revisions
              )
          : 0;
        const totalEstimate = cp204CurrentEst > 0 ? cp204CurrentEst : scheduleTotalDue;
        const totalPaid =
          Math.round(
            sortedSchedule.reduce((sum, s) => sum + Math.max(0, safeNum(s.amountPaid)), 0) * 100
          ) / 100;
        const remainingBalance = Math.max(
          0,
          Math.round((scheduleTotalDue - totalPaid) * 100) / 100
        );

        const slotEntries = sortedSchedule.map((slot) => {
          const slotRow = buildRowForScheduleSlot(activeScheduleRow, slot);
          const outstanding = Math.max(
            0,
            Math.round((slotRow.amountDue - slotRow.amountPaid) * 100) / 100
          );
          const isCurrentMonthSlot =
            (slot.dueDate || '').slice(0, 7) === selectedMonth ||
            slot.instalmentNo === activeScheduleRow.slot.instalmentNo;
          return { slot, slotRow, outstanding, isCurrentMonthSlot };
        });

        const verifiedCount = slotEntries.filter((e) => e.slotRow.isLhdnVerified).length;
        const paidSlotCount = slotEntries.filter(
          (e) => e.slotRow.amountPaid > 0 && e.outstanding <= 0.005
        ).length;

        const nextEditableEntry =
          slotEntries.find((e) => e.isCurrentMonthSlot && !e.slotRow.isLhdnVerified) ||
          slotEntries.find((e) => !e.slotRow.isLhdnVerified && e.outstanding > 0.005) ||
          slotEntries.find((e) => !e.slotRow.isLhdnVerified) ||
          null;

        const scheduleTypeLabel =
          activeScheduleRow.paymentType === 'CP500 Instalment'
            ? `${sortedSchedule.length}-Instalment CP500 Schedule`
            : sortedSchedule.length === 11
            ? '11-Month CP204 Schedule (Transitional YA)'
            : `${sortedSchedule.length}-Month CP204 Schedule`;

        return (
          <div
            className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) setScheduleModal(null);
            }}
          >
            <div className="bg-white rounded-xl border border-slate-200 shadow-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden">
              {/* Modal Header */}
              <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <CalendarRange className="w-4 h-4 text-teal-700 shrink-0" />
                    <h3 className="text-sm sm:text-base font-bold text-slate-900 truncate">
                      {activeScheduleRow.companyName}
                    </h3>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border leading-none ${
                        activeScheduleRow.paymentType === 'CP500 Instalment'
                          ? 'bg-violet-50 text-violet-700 border-violet-200'
                          : 'bg-teal-50 text-teal-800 border-teal-200'
                      }`}
                    >
                      {activeScheduleRow.paymentType === 'CP500 Instalment' ? 'CP500' : 'CP204'}
                    </span>
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-200/70 text-slate-700 leading-none">
                      {scheduleTypeLabel}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600">
                    <span>
                      Client ID:{' '}
                      <strong className="font-mono text-slate-800">
                        {activeScheduleRow.clientId || '—'}
                      </strong>
                    </span>
                    <span>
                      TIN:{' '}
                      <strong className="font-mono text-slate-800">
                        {activeScheduleRow.tin || '—'}
                      </strong>
                    </span>
                    <span>
                      YA:{' '}
                      <strong className="font-mono text-slate-900">
                        {activeScheduleRow.ya}
                      </strong>
                    </span>
                    <span>
                      FYE:{' '}
                      <strong className="font-mono text-slate-800">
                        {activeScheduleRow.yeShort}
                      </strong>
                    </span>
                    {activeScheduleRow.pic && (
                      <span>
                        PIC: <strong className="text-slate-800">{activeScheduleRow.pic}</strong>
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setScheduleModal(null);
                        onOpenClientProfile(
                          activeScheduleRow.clientId,
                          activeScheduleRow.companyName
                        );
                      }}
                      className="inline-flex items-center gap-1 text-teal-700 hover:text-teal-900 hover:underline font-medium cursor-pointer"
                    >
                      Open Client Profile
                      <ExternalLink className="w-3 h-3" />
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setScheduleModal(null)}
                  className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer shrink-0"
                  aria-label="Close schedule modal"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Top Summary Bar + Quick Actions */}
              <div className="px-5 py-3 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-3">
                <div className="grid grid-cols-3 gap-2.5 flex-1 min-w-[280px]">
                  <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                      Total Estimate (YA {activeScheduleRow.ya})
                    </div>
                    <div className="mt-0.5 font-mono tabular-nums text-sm font-bold text-slate-900">
                      {formatCurrencyRM(totalEstimate)}
                    </div>
                    <div className="text-[10px] text-slate-500 mt-0.5">
                      {sortedSchedule.length} instalment{sortedSchedule.length === 1 ? '' : 's'}
                      {activeScheduleRow.hasEffectiveRevision ? ' · Revised' : ''}
                    </div>
                  </div>

                  <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 px-3 py-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-emerald-700">
                      Total Paid
                    </div>
                    <div className="mt-0.5 font-mono tabular-nums text-sm font-bold text-emerald-800">
                      {formatCurrencyRM(totalPaid)}
                    </div>
                    <div className="text-[10px] text-emerald-700/80 mt-0.5">
                      {paidSlotCount}/{sortedSchedule.length} settled · {verifiedCount} LHDN Done
                    </div>
                  </div>

                  <div
                    className={`rounded-lg border px-3 py-2 ${
                      remainingBalance <= 0.005
                        ? 'border-emerald-200 bg-emerald-50/30'
                        : 'border-amber-200 bg-amber-50/40'
                    }`}
                  >
                    <div
                      className={`text-[10px] font-semibold uppercase tracking-wide ${
                        remainingBalance <= 0.005 ? 'text-emerald-700' : 'text-amber-800'
                      }`}
                    >
                      Remaining Balance
                    </div>
                    <div
                      className={`mt-0.5 font-mono tabular-nums text-sm font-bold ${
                        remainingBalance <= 0.005 ? 'text-emerald-800' : 'text-amber-900'
                      }`}
                    >
                      {formatCurrencyRM(remainingBalance)}
                    </div>
                    <div className="text-[10px] text-slate-500 mt-0.5">
                      {remainingBalance <= 0.005 ? 'Fully settled' : 'Balance across YA'}
                    </div>
                  </div>
                </div>

                {!isReadOnly && (
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {nextEditableEntry && (
                      <button
                        type="button"
                        onClick={() => handleOpenBankInModal(nextEditableEntry.slotRow)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer"
                        title={`Record or edit Bank-In for Instalment #${nextEditableEntry.slot.instalmentNo}`}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        Record Bank-In (#{nextEditableEntry.slot.instalmentNo})
                      </button>
                    )}
                    {sortedSchedule.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          handleOpenLumpSumModal(
                            nextEditableEntry ? nextEditableEntry.slotRow : activeScheduleRow
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-sky-800 bg-sky-50 hover:bg-sky-100 border border-sky-200 rounded-md cursor-pointer"
                        title="Pay Multiple Months with one lump-sum Bank-In across consecutive instalments"
                      >
                        <Layers className="w-3.5 h-3.5" />
                        Pay Multiple Months
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Full Merged Schedule Table */}
              <div className="flex-1 overflow-auto">
                <table className="w-full text-xs border-collapse">
                  <thead className="sticky top-0 z-10 bg-slate-100 border-b border-slate-200 text-slate-700">
                    <tr>
                      <th className="px-3 py-2 text-center font-semibold whitespace-nowrap w-[68px]">
                        No.
                      </th>
                      <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">
                        Due Date
                      </th>
                      <th className="px-3 py-2 text-right font-semibold whitespace-nowrap">
                        Amount Due
                      </th>
                      <th className="px-3 py-2 text-right font-semibold whitespace-nowrap">
                        Amount Paid
                      </th>
                      <th className="px-3 py-2 text-right font-semibold whitespace-nowrap">
                        Outstanding
                      </th>
                      <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">
                        Bank-In Date
                      </th>
                      <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">
                        Payment Ref
                      </th>
                      <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">
                        Status
                      </th>
                      <th className="px-3 py-2 text-right font-semibold whitespace-nowrap w-[124px]">
                        Action
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {slotEntries.map(({ slot, slotRow, outstanding, isCurrentMonthSlot }) => {
                      const pill = getStatusPillStyle(
                        slotRow.status,
                        slotRow.isNil,
                        slotRow.isLhdnVerified
                      );
                      const dueShort = formatYearMonthShort((slot.dueDate || '').slice(0, 7));

                      return (
                        <tr
                          key={slot.instalmentNo}
                          className={`transition-colors ${
                            isCurrentMonthSlot
                              ? 'bg-teal-50/50 hover:bg-teal-50/80'
                              : slotRow.isLhdnVerified
                              ? 'bg-emerald-50/20 hover:bg-emerald-50/40'
                              : 'hover:bg-slate-50/80'
                          }`}
                        >
                          <td className="px-3 py-2 text-center whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-mono text-[11px] font-semibold border leading-none ${
                                isCurrentMonthSlot
                                  ? 'bg-teal-700 text-white border-teal-700'
                                  : slotRow.lumpSumRange
                                  ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                  : 'bg-slate-100 text-slate-800 border-slate-200'
                              }`}
                            >
                              #{slot.instalmentNo}
                            </span>
                          </td>

                          <td className="px-3 py-2 whitespace-nowrap font-mono text-[11px] text-slate-700">
                            <span>{slot.dueDate ? formatDateDDMMYYYY(slot.dueDate) : '—'}</span>
                            <span className="ml-1.5 text-[10px] text-slate-400">({dueShort})</span>
                            {isCurrentMonthSlot && (
                              <span className="ml-1.5 px-1 py-0.2 rounded bg-teal-100 text-teal-800 text-[9px] font-sans font-semibold">
                                Selected
                              </span>
                            )}
                          </td>

                          <td className="px-3 py-2 text-right font-mono tabular-nums font-medium text-slate-900 whitespace-nowrap">
                            {formatCurrencyRM(slotRow.amountDue)}
                          </td>

                          <td
                            className={`px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap ${
                              slotRow.amountPaid > 0
                                ? 'font-semibold text-emerald-800'
                                : 'text-slate-400'
                            }`}
                          >
                            {slotRow.amountPaid > 0 ? formatCurrencyRM(slotRow.amountPaid) : '—'}
                          </td>

                          <td
                            className={`px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap ${
                              outstanding <= 0.005
                                ? 'text-slate-400'
                                : slotRow.isOverdue
                                ? 'font-semibold text-rose-700'
                                : 'font-medium text-amber-800'
                            }`}
                          >
                            {outstanding <= 0.005 ? 'RM 0.00' : formatCurrencyRM(outstanding)}
                          </td>

                          <td className="px-3 py-2 font-mono text-[11px] text-slate-700 whitespace-nowrap">
                            {slotRow.paymentDate ? formatDateDDMMYYYY(slotRow.paymentDate) : '—'}
                          </td>

                          <td className="px-3 py-2 font-mono text-[11px] text-slate-700 max-w-[180px]">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span
                                className="truncate"
                                title={slotRow.paymentReference || undefined}
                              >
                                {slotRow.paymentReference || '—'}
                              </span>
                              {slotRow.lumpSumRange && (
                                <span
                                  className="shrink-0 px-1 py-0.2 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 text-[9px] font-sans font-semibold"
                                  title={`Part of Lump-Sum #${slotRow.lumpSumRange.startNo}–#${slotRow.lumpSumRange.endNo} (${formatCurrencyRM(
                                    slotRow.lumpSumRange.totalPaid
                                  )})`}
                                >
                                  #{slotRow.lumpSumRange.startNo}-{slotRow.lumpSumRange.endNo}
                                </span>
                              )}
                            </div>
                          </td>

                          <td className="px-3 py-2 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] border leading-tight ${pill.className}`}
                            >
                              {slotRow.isLhdnVerified && (
                                <ShieldCheck className="w-3 h-3 shrink-0" />
                              )}
                              {pill.label}
                            </span>
                          </td>

                          <td className="px-3 py-1.5 text-right whitespace-nowrap">
                            {slotRow.isLhdnVerified ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-semibold">
                                <CheckCircle2 className="w-3 h-3" />
                                Verified
                              </span>
                            ) : !isReadOnly ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleOpenBankInModal(slotRow)}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 hover:text-teal-800 bg-white hover:bg-teal-50 border border-slate-200 hover:border-teal-300 rounded cursor-pointer"
                                  title={`Edit Bank-In for Instalment #${slot.instalmentNo}`}
                                >
                                  <Pencil className="w-3 h-3" />
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleOpenVerifyModal(slotRow)}
                                  className="p-1 text-emerald-700 hover:text-emerald-900 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded cursor-pointer"
                                  title={`Mark Instalment #${slot.instalmentNo} as Paid to LHDN Done`}
                                >
                                  <ShieldCheck className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <span className="text-[11px] text-slate-400">Read-only</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot className="sticky bottom-0 bg-slate-100 border-t border-slate-300 text-slate-900 font-semibold">
                    <tr>
                      <td colSpan={2} className="px-3 py-2 text-left text-[11px]">
                        Total ({sortedSchedule.length} Instalments)
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">
                        {formatCurrencyRM(scheduleTotalDue)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-emerald-800">
                        {formatCurrencyRM(totalPaid)}
                      </td>
                      <td
                        className={`px-3 py-2 text-right font-mono tabular-nums ${
                          remainingBalance <= 0.005 ? 'text-emerald-800' : 'text-amber-900'
                        }`}
                      >
                        {formatCurrencyRM(remainingBalance)}
                      </td>
                      <td colSpan={4} className="px-3 py-2 text-right text-[11px] font-normal text-slate-500">
                        {verifiedCount} of {sortedSchedule.length} verified Paid to LHDN Done
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              {/* Modal Footer */}
              <div className="px-5 py-2.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
                <span className="text-[11px] text-slate-500">
                  Merged live in memory from{' '}
                  {activeScheduleRow.paymentType === 'CP500 Instalment'
                    ? 'CP500 schedule'
                    : 'CP204 schedule'}{' '}
                  &amp; Tax Payment Monitor.
                </span>
                <button
                  type="button"
                  onClick={() => setScheduleModal(null)}
                  className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Compact Row Edit / Bank-In Modal */}
      {bankInModal && (
        <div className="fixed inset-0 z-[60] bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 shadow-2xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <Pencil className="w-3.5 h-3.5 text-teal-700" />
                  Update Bank-In &amp; Status
                </h3>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  <strong className="text-slate-900">{bankInModal.row.companyName}</strong> · YA{' '}
                  {bankInModal.row.ya} · Instalment #{bankInModal.row.slot.instalmentNo} (Due{' '}
                  {formatCurrencyRM(bankInModal.row.amountDue)})
                </p>
              </div>
              <button
                type="button"
                onClick={() => !bankInModal.saving && setBankInModal(null)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-medium text-slate-600">
                      Amount Paid (RM)
                    </label>
                    {bankInModal.row.amountDue > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setBankInModal((p) =>
                            p
                              ? { ...p, amountPaid: p.row.amountDue.toFixed(2) }
                              : p
                          )
                        }
                        className="text-[10px] font-medium text-teal-700 hover:underline cursor-pointer"
                      >
                        Full Due
                      </button>
                    )}
                  </div>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    value={bankInModal.amountPaid}
                    onChange={(e) =>
                      setBankInModal((p) => (p ? { ...p, amountPaid: e.target.value } : p))
                    }
                    className="w-full px-2.5 py-1.5 text-xs font-mono font-semibold text-right bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Bank-In Date
                  </label>
                  <input
                    type="date"
                    value={bankInModal.paymentDate}
                    onChange={(e) =>
                      setBankInModal((p) => (p ? { ...p, paymentDate: e.target.value } : p))
                    }
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Payment Ref / FPX Receipt No.
                </label>
                <input
                  type="text"
                  maxLength={80}
                  value={bankInModal.paymentReference}
                  onChange={(e) =>
                    setBankInModal((p) => (p ? { ...p, paymentReference: e.target.value } : p))
                  }
                  placeholder="e.g. FPX / ByrHASiL Receipt No."
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Status
                </label>
                <select
                  value={bankInModal.status}
                  onChange={(e) => {
                    const nextStatus = e.target.value as MonthlyControlStatus;
                    setBankInModal((p) =>
                      p
                        ? {
                            ...p,
                            status: nextStatus,
                            amountPaid: nextStatus === 'Self-Payment' ? '0.00' : p.amountPaid,
                          }
                        : p
                    );
                  }}
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                >
                  {MONTHLY_CONTROL_STATUS_OPTIONS.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
                {bankInModal.status === 'Self-Payment' && (
                  <p className="mt-1 text-[11px] text-indigo-700">
                    Client paid LHDN directly — excluded from Pending Collection &amp; Overdue totals.
                  </p>
                )}
              </div>
            </div>

            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
              {bankInModal.row.schedule.length > 1 ? (
                <button
                  type="button"
                  disabled={bankInModal.saving}
                  onClick={() => {
                    const targetRow = bankInModal.row;
                    setBankInModal(null);
                    handleOpenLumpSumModal(targetRow);
                  }}
                  className="text-[11px] font-semibold text-sky-700 hover:underline cursor-pointer"
                >
                  Pay Multiple Months →
                </button>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={bankInModal.saving}
                  onClick={() => setBankInModal(null)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={bankInModal.saving}
                  onClick={() => void handleSaveBankInModal(false)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md disabled:opacity-50 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  {bankInModal.saving ? 'Saving...' : 'Save'}
                </button>
                {safeNum(bankInModal.amountPaid) > 0 &&
                  Boolean(bankInModal.paymentDate.trim()) &&
                  Boolean(bankInModal.paymentReference.trim()) && (
                    <button
                      type="button"
                      disabled={bankInModal.saving}
                      onClick={() => void handleSaveBankInModal(true)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md disabled:opacity-50 cursor-pointer"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      LHDN Done
                    </button>
                  )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Pay Multiple Months (Lump-Sum Payment) Modal */}
      {lumpSumModal && (() => {
        const { row, fromNo, toNo, paymentDate, paymentReference, totalAmount, status, saving } =
          lumpSumModal;
        const sortedSchedule = [...row.schedule].sort((a, b) => a.instalmentNo - b.instalmentNo);
        const targetSlots = sortedSchedule.filter(
          (s) => s.instalmentNo >= fromNo && s.instalmentNo <= toNo
        );
        const openTargetSlots = targetSlots.filter((slot) => !isSlotLhdnVerified(row, slot));
        const targetOpenDueSum = computeRangeOpenSum(row, fromNo, toNo);
        const enteredTotal = Math.max(0, Math.round(safeNum(totalAmount) * 100) / 100);
        const allocPreview = allocateLumpSumAcrossSlots(openTargetSlots, enteredTotal);

        return (
          <div className="fixed inset-0 z-[60] bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
            <div className="bg-white rounded-xl border border-slate-200 shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 bg-sky-50/70 flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                    <Layers className="w-4 h-4 text-sky-700" />
                    Pay Multiple Months (Lump-Sum Payment)
                  </h3>
                  <p className="text-[11px] text-slate-600 mt-0.5">
                    <strong className="text-slate-900">{row.companyName}</strong> ({row.clientId}) ·
                    TIN: <span className="font-mono">{row.tin || '—'}</span> · YA{' '}
                    <span className="font-mono font-semibold">{row.ya}</span> ·{' '}
                    {row.paymentType === 'CP500 Instalment' ? 'CP500' : 'CP204'}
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

              <div className="p-5 space-y-4 overflow-y-auto">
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
                          #{s.instalmentNo} ({formatYearMonthShort((s.dueDate || '').slice(0, 7))})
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
                          #{s.instalmentNo} ({formatYearMonthShort((s.dueDate || '').slice(0, 7))})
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
                                status: e.target.value as 'Lump-Sum Paid' | 'Paid/Remitted',
                              }
                            : p
                        )
                      }
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                    >
                      <option value="Lump-Sum Paid">Lump-Sum Paid</option>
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
                        Total Amount Paid (RM) <span className="text-rose-600">*</span>
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          setLumpSumModal((p) =>
                            p ? { ...p, totalAmount: targetOpenDueSum.toFixed(2) } : p
                          )
                        }
                        className="text-[10px] font-medium text-sky-700 hover:underline cursor-pointer"
                      >
                        Match Open Due ({formatCurrencyRM(targetOpenDueSum)})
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

                <div>
                  <div className="flex items-center justify-between text-[11px] text-slate-600 mb-1.5">
                    <span className="font-semibold text-slate-800 flex items-center gap-1">
                      <CalendarRange className="w-3.5 h-3.5 text-sky-600" />
                      Months Included (#{fromNo}–#{toNo}, {openTargetSlots.length} open of{' '}
                      {targetSlots.length})
                    </span>
                    <span>
                      Open Range Total:{' '}
                      <strong className="font-mono text-slate-900">
                        {formatCurrencyRM(targetOpenDueSum)}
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
                          <th className="px-2.5 py-1.5 text-right font-semibold">Amount Applied</th>
                          <th className="px-2.5 py-1.5 text-left font-semibold">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {targetSlots.map((slot) => {
                          const isProtected = isSlotLhdnVerified(row, slot);
                          const alloc = isProtected ? 0 : allocPreview.get(slot.instalmentNo) ?? 0;
                          return (
                            <tr
                              key={slot.instalmentNo}
                              className={isProtected ? 'bg-emerald-50/30' : 'hover:bg-slate-50/70'}
                            >
                              <td className="px-2.5 py-1.5 text-center font-mono font-semibold">
                                #{slot.instalmentNo}
                              </td>
                              <td className="px-2.5 py-1.5 font-mono text-slate-600">
                                {formatDateDDMMYYYY(slot.dueDate)}
                              </td>
                              <td className="px-2.5 py-1.5 text-right font-mono text-slate-700">
                                {formatCurrencyRM(slot.amountDue)}
                              </td>
                              <td className="px-2.5 py-1.5 text-right font-mono font-semibold text-sky-800">
                                {isProtected ? '—' : formatCurrencyRM(alloc)}
                              </td>
                              <td className="px-2.5 py-1.5">
                                {isProtected ? (
                                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700">
                                    <ShieldCheck className="w-3 h-3" />
                                    Already LHDN Done (Skipped)
                                  </span>
                                ) : alloc > 0 ? (
                                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-teal-700">
                                    <CheckCircle2 className="w-3 h-3" />
                                    Will apply {formatCurrencyRM(alloc)}
                                  </span>
                                ) : (
                                  <span className="text-[10px] text-slate-400">
                                    No amount allocated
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

              <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
                <span className="text-[11px] text-slate-500">
                  Updates the payment sheet and CP204 schedule (already LHDN Done months are skipped).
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
                    disabled={
                      saving ||
                      !paymentDate.trim() ||
                      enteredTotal <= 0 ||
                      openTargetSlots.length === 0
                    }
                    onClick={() => void handleApplyLumpSum()}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-md disabled:opacity-50 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {saving ? 'Saving...' : `Pay Months #${fromNo}–#${toNo}`}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Quick Verify "LHDN Done" Modal */}
      {verifyModal && (
        <div className="fixed inset-0 z-[60] bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 shadow-2xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-emerald-50/70 flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-emerald-950 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-700" />
                  Mark Paid to LHDN Done (Verified)
                </h3>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  <strong className="text-slate-900">{verifyModal.row.companyName}</strong> · YA{' '}
                  {verifyModal.row.ya} · Instalment #{verifyModal.row.slot.instalmentNo}
                </p>
              </div>
              <button
                type="button"
                onClick={() => !verifyModal.saving && setVerifyModal(null)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3">
              <p className="text-[11px] text-slate-600">
                Confirm the remitted amount, payment date, and LHDN / FPX receipt reference to
                verify this instalment and lock it as <strong>Paid to LHDN Done</strong>.
              </p>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Amount Paid (RM) <span className="text-rose-600">*</span>
                </label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  value={verifyModal.amountPaid}
                  onChange={(e) =>
                    setVerifyModal((p) => (p ? { ...p, amountPaid: e.target.value } : p))
                  }
                  className="w-full px-2.5 py-1.5 text-xs font-mono font-semibold text-right bg-white border border-slate-200 rounded-md"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Payment Date <span className="text-rose-600">*</span>
                </label>
                <input
                  type="date"
                  value={verifyModal.paymentDate}
                  onChange={(e) =>
                    setVerifyModal((p) => (p ? { ...p, paymentDate: e.target.value } : p))
                  }
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  FPX / ByrHASiL Receipt Reference <span className="text-rose-600">*</span>
                </label>
                <input
                  type="text"
                  maxLength={80}
                  value={verifyModal.paymentReference}
                  onChange={(e) =>
                    setVerifyModal((p) => (p ? { ...p, paymentReference: e.target.value } : p))
                  }
                  placeholder="Enter LHDN / FPX Receipt No."
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md"
                />
              </div>
            </div>

            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={verifyModal.saving}
                onClick={() => setVerifyModal(null)}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  verifyModal.saving ||
                  safeNum(verifyModal.amountPaid) <= 0 ||
                  !verifyModal.paymentDate.trim() ||
                  !verifyModal.paymentReference.trim()
                }
                onClick={() => void handleConfirmVerifyLhdnDone()}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md disabled:opacity-50 cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                {verifyModal.saving ? 'Verifying...' : 'Confirm LHDN Done'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
