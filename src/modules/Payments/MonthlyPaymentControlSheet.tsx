import React, { useEffect, useMemo, useState } from 'react';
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
  CalendarRange,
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
  | 'Pending'
  | 'Revised/Lump-Sum'
  | 'Overdue/Nil';

const MONTHLY_CONTROL_STATUS_OPTIONS: MonthlyControlStatus[] = [
  'Paid/Remitted',
  'Pending',
  'Revised/Lump-Sum',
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

interface InlineRowEdit {
  amountPaid: string;
  paymentDate: string;
  paymentReference: string;
  status: MonthlyControlStatus;
}

interface LumpSumDraftState {
  row: MonthlyControlRow;
  fromNo: number;
  toNo: number;
  paymentDate: string;
  paymentReference: string;
  totalAmount: string;
  status: 'Revised/Lump-Sum' | 'Paid/Remitted';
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

function detectLumpSumGroup(
  schedule: ScheduleSlot[],
  target: ScheduleSlot
): { startNo: number; endNo: number; totalPaid: number } | null {
  const targetPaid = safeNum(target.amountPaid);
  const targetDate = (target.paymentDate || '').trim();
  const targetRef = (target.paymentReference || '').trim().toLowerCase();
  const targetStatusLower = (target.followUpStatus || '').trim().toLowerCase();
  const targetRemarks = (target.remarks || '').trim();

  // 1. Check explicit remark range tag e.g. "Lump-Sum #6-11"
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

  // 2. Detect consecutive paid instalments sharing identical paymentDate + paymentRef (or Lump-Sum status)
  if (targetPaid <= 0 || !targetDate) return null;
  const hasGroupingKey = Boolean(targetRef) || targetStatusLower.includes('lump');
  if (!hasGroupingKey) return null;

  const sorted = [...schedule].sort((a, b) => a.instalmentNo - b.instalmentNo);
  const idx = sorted.findIndex((s) => s.instalmentNo === target.instalmentNo);
  if (idx < 0) return null;

  const matchesGroup = (cand: ScheduleSlot): boolean => {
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
    return lumpSumRange ? 'Revised/Lump-Sum' : 'Paid/Remitted';
  }
  if (fLower === 'revised/lump-sum' || fLower.includes('lump') || fLower.includes('revised')) {
    return 'Revised/Lump-Sum';
  }
  if (lumpSumRange && paid > 0) {
    return 'Revised/Lump-Sum';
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

function getStatusSelectClasses(status: MonthlyControlStatus, isNil: boolean): string {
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

  // Inline edits keyed by rowKey
  const [editsByRowKey, setEditsByRowKey] = useState<Record<string, InlineRowEdit>>({});
  const [savingRowKeys, setSavingRowKeys] = useState<Record<string, boolean>>({});
  const [savingAll, setSavingAll] = useState<boolean>(false);

  // Quick Lump-Sum Modal & Quick LHDN Done Verify Modal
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

      // Merge each CP204 instalment slot with any matching taxPayment record (verified taxPayments take priority)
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
          followUpStatus: preferTp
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
        const isOverdue = !isNil && out > 0.005 && Boolean(slot.dueDate) && slot.dueDate < todayStr;
        const noDisplay = lumpSumRange
          ? `${lumpSumRange.startNo}-${lumpSumRange.endNo}`
          : String(slot.instalmentNo);

        rows.push({
          rowKey: `CP204::${rec.id}::${slot.instalmentNo}`,
          paymentType: 'CP204 Instalment',
          cp204Record: rec,
          client: matchedClient,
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
          const isOverdue = !isNil && out > 0.005 && Boolean(slot.dueDate) && slot.dueDate < todayStr;
          const noDisplay = lumpSumRange
            ? `${lumpSumRange.startNo}-${lumpSumRange.endNo}`
            : String(slot.instalmentNo);

          rows.push({
            rowKey: `CP500::${normCid}::${entry.ya}::${slot.instalmentNo}`,
            paymentType: 'CP500 Instalment',
            cp204Record: null,
            client,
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
    //    not already merged above (e.g. manually recorded instalment entries)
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
      const lumpSumRange = detectLumpSumGroup([slot], slot);
      const status = deriveControlStatus(slot, tp, lumpSumRange, todayStr);
      const out = Math.max(0, Math.round((slot.amountDue - slot.amountPaid) * 100) / 100);
      const isNil = slot.amountDue <= 0.005;
      const isOverdue = !isNil && out > 0.005 && Boolean(slot.dueDate) && slot.dueDate < todayStr;
      const totalInstalments =
        tp.paymentType === 'CP500 Instalment' ? 6 : getCp204InstalmentCountForYa(tp.ya);

      rows.push({
        rowKey: `TP::${tp.id}`,
        paymentType: tp.paymentType,
        cp204Record: null,
        client: matchedClient,
        slot,
        schedule: [slot],
        cp204FullSchedule: [],
        isDerivedSchedule: false,
        totalInstalments,
        monthLabel,
        ya: (tp.ya || '').trim() || '—',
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
  }, [cp204Records, clients, jobs, taxPayments, taxPaymentLookups, selectedMonth, todayStr]);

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

  // 4-Card Summary KPIs
  const kpis = useMemo(() => {
    let totalDue = 0;
    let paidAmt = 0;
    let paidCount = 0;
    let lhdnDoneAmt = 0;
    let lhdnDoneCount = 0;
    let pendingAmt = 0;
    let pendingCount = 0;
    let lumpSumCount = 0;
    let overdueNilCount = 0;
    let overdueAmt = 0;

    for (const r of monthRows) {
      totalDue += r.amountDue;
      if (r.isLhdnVerified) {
        lhdnDoneCount += 1;
        lhdnDoneAmt += r.amountPaid > 0 ? r.amountPaid : r.amountDue;
      }
      if (r.status === 'Paid/Remitted') {
        paidCount += 1;
        paidAmt += r.amountPaid > 0 ? r.amountPaid : r.amountDue;
      } else if (r.status === 'Revised/Lump-Sum') {
        lumpSumCount += 1;
        paidAmt += r.amountPaid > 0 ? r.amountPaid : 0;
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
      lhdnDoneAmt: Math.round(lhdnDoneAmt * 100) / 100,
      lhdnDoneCount,
      pendingAmt: Math.round(pendingAmt * 100) / 100,
      pendingCount,
      lumpSumCount,
      overdueNilCount,
      overdueAmt: Math.round(overdueAmt * 100) / 100,
    };
  }, [monthRows]);

  const getEffectiveEdit = (row: MonthlyControlRow): InlineRowEdit => {
    const existing = editsByRowKey[row.rowKey];
    if (existing) return existing;
    return {
      amountPaid: row.amountPaid > 0 ? row.amountPaid.toFixed(2) : '',
      paymentDate: row.paymentDate,
      paymentReference: row.paymentReference,
      status: row.status,
    };
  };

  const patchRowEdit = (row: MonthlyControlRow, patch: Partial<InlineRowEdit>) => {
    if (row.isLhdnVerified) return;
    setEditsByRowKey((prev) => {
      const cur = prev[row.rowKey] || {
        amountPaid: row.amountPaid > 0 ? row.amountPaid.toFixed(2) : '',
        paymentDate: row.paymentDate,
        paymentReference: row.paymentReference,
        status: row.status,
      };
      const next: InlineRowEdit = { ...cur, ...patch };

      // 1. Entering Bank-In Date on unpaid row auto-fills Amount Paid = Due & Paid/Remitted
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

      // 2. Switching Status to Paid/Remitted auto-fills Amount Paid & today's Date if blank
      if (patch.status === 'Paid/Remitted') {
        if (safeNum(next.amountPaid) <= 0 && row.amountDue > 0) {
          next.amountPaid = row.amountDue.toFixed(2);
        }
        if (!next.paymentDate.trim()) {
          next.paymentDate = todayStr;
        }
      }

      // 3. Entering Amount Paid > 0 auto-defaults Payment Date to today if blank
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
    () => monthRows.filter((r) => Boolean(editsByRowKey[r.rowKey]) && !r.isLhdnVerified),
    [monthRows, editsByRowKey]
  );

  /**
   * Upserts/updates matching TaxPaymentRecord rows (never overwriting already-Verified rows unless `forceVerify` is true for explicit LHDN Done action).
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
        : deriveTaxPaymentFollowUp(
            nextAmountDue,
            nextAmountPaid,
            item.dueDate || existing?.dueDate || '',
            todayStr
          );

      if (existing) {
        // Hard guard: never overwrite already-verified rows on regular inline/lump-sum saves
        if (!item.markVerified && isTaxPaymentVerified(existing)) {
          skippedVerified += 1;
          continue;
        }

        const nextRemarks = item.extraRemark
          ? existing.remarks && !existing.remarks.includes(item.extraRemark)
            ? `${existing.remarks} | ${item.extraRemark}`
            : item.extraRemark
          : existing.remarks || `Updated from Monthly Control Sheet (${formatYearMonthShort(selectedMonth)})`;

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
        // Do not create RM 0 Nil rows in Tax Payment Monitor
        if (!item.markVerified && nextAmountDue <= 0.005 && nextAmountPaid <= 0.005) continue;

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

  // Save a single inline edited row
  const handleSaveSingleRow = async (row: MonthlyControlRow) => {
    const edit = editsByRowKey[row.rowKey];
    if (!edit || isReadOnly || row.isLhdnVerified) return;

    const amountPaid = Math.max(0, Math.round(safeNum(edit.amountPaid) * 100) / 100);
    const paymentDate = (edit.paymentDate || '').trim();
    const paymentReference = (edit.paymentReference || '').trim();

    if (amountPaid > 0 && !paymentDate) {
      showToast(
        `${row.companyName} (#${row.slot.instalmentNo}): Bank-In Date is required when Amount Paid > 0.`,
        'warning',
        3600
      );
      return;
    }

    setSavingRowKeys((prev) => ({ ...prev, [row.rowKey]: true }));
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
            amountPaid,
            paymentDate,
            paymentReference,
            existingTaxPayment: row.matchedTaxPayment,
          },
        ],
        `Monthly Control Sheet update: ${row.companyName} YA ${row.ya} #${row.slot.instalmentNo}`
      );

      // Sync unverified payment update back to CP204 record's instalments array
      if (row.cp204Record && row.cp204FullSchedule.length > 0) {
        const patches = new Map([
          [
            row.slot.instalmentNo,
            {
              amountPaid,
              paymentDate,
              paymentReference,
              followUpStatus: edit.status,
            },
          ],
        ]);
        await syncBackToCp204Record(row.cp204Record, row.cp204FullSchedule, patches);
      }

      clearRowEdit(row.rowKey);
      showToast(
        `Saved ${row.companyName} (#${row.slot.instalmentNo})${
          row.cp204Record ? ' & synced to CP204 schedule' : ''
        }.`,
        'success',
        3000
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Failed to save payment update.',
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

  // Batch save all dirty inline rows
  const handleSaveAllDirtyRows = async () => {
    if (dirtyRows.length === 0 || isReadOnly) return;

    for (const row of dirtyRows) {
      const edit = editsByRowKey[row.rowKey];
      const amountPaid = Math.max(0, Math.round(safeNum(edit.amountPaid) * 100) / 100);
      if (amountPaid > 0 && !(edit.paymentDate || '').trim()) {
        showToast(
          `${row.companyName} (#${row.slot.instalmentNo}): Bank-In Date is required when Amount Paid > 0.`,
          'warning',
          4000
        );
        return;
      }
    }

    setSavingAll(true);
    try {
      const taxItems = dirtyRows.map((row) => {
        const edit = editsByRowKey[row.rowKey];
        return {
          paymentType: row.paymentType,
          clientId: row.clientId,
          clientName: row.companyName,
          ya: row.ya,
          pic: row.pic,
          instalmentNo: row.slot.instalmentNo,
          totalInstalments: row.totalInstalments,
          dueDate: row.slot.dueDate,
          amountDue: row.amountDue,
          amountPaid: Math.max(0, Math.round(safeNum(edit.amountPaid) * 100) / 100),
          paymentDate: (edit.paymentDate || '').trim(),
          paymentReference: (edit.paymentReference || '').trim(),
          existingTaxPayment: row.matchedTaxPayment,
        };
      });

      const tpRes = await persistTaxPaymentRows(
        taxItems,
        `Monthly Control Sheet batch save (${formatYearMonthShort(selectedMonth)}, ${
          dirtyRows.length
        } item(s))`
      );

      // Group CP204 rows by cp204Record.id and sync back to each CP204 record once
      const cp204Groups = new Map<
        string,
        {
          rec: Cp204Record;
          baseSchedule: Cp204Instalment[];
          patches: Map<
            number,
            {
              amountPaid: number;
              paymentDate: string;
              paymentReference: string;
              followUpStatus: string;
            }
          >;
        }
      >();

      for (const row of dirtyRows) {
        if (!row.cp204Record || row.cp204FullSchedule.length === 0) continue;
        const edit = editsByRowKey[row.rowKey];
        const grp = cp204Groups.get(row.cp204Record.id) || {
          rec: row.cp204Record,
          baseSchedule: row.cp204FullSchedule,
          patches: new Map(),
        };
        grp.patches.set(row.slot.instalmentNo, {
          amountPaid: Math.max(0, Math.round(safeNum(edit.amountPaid) * 100) / 100),
          paymentDate: (edit.paymentDate || '').trim(),
          paymentReference: (edit.paymentReference || '').trim(),
          followUpStatus: edit.status,
        });
        cp204Groups.set(row.cp204Record.id, grp);
      }

      for (const grp of cp204Groups.values()) {
        await syncBackToCp204Record(grp.rec, grp.baseSchedule, grp.patches);
      }

      setEditsByRowKey({});
      showToast(
        `Saved ${dirtyRows.length} instalment(s) (${tpRes.updated} updated, ${tpRes.created} created${
          cp204Groups.size > 0 ? ` · synced ${cp204Groups.size} CP204 schedule(s)` : ''
        }).`,
        'success',
        4000
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Failed to save changes.',
        'error',
        4200
      );
    } finally {
      setSavingAll(false);
    }
  };

  // Quick Lump-Sum Modal open & apply
  const handleOpenLumpSumModal = (row: MonthlyControlRow) => {
    const sorted = [...row.schedule].sort((a, b) => a.instalmentNo - b.instalmentNo);
    const clickedNo = row.slot.instalmentNo;
    const unpaidFromClicked = sorted.filter(
      (s) =>
        s.instalmentNo >= clickedNo &&
        Math.max(0, safeNum(s.amountDue) - safeNum(s.amountPaid)) > 0.005
    );
    const defaultFromNo = row.lumpSumRange?.startNo || clickedNo;
    const defaultToNo =
      row.lumpSumRange?.endNo ||
      (unpaidFromClicked.length > 0
        ? unpaidFromClicked[unpaidFromClicked.length - 1].instalmentNo
        : sorted[sorted.length - 1]?.instalmentNo || clickedNo);

    const rangeSlots = sorted.filter(
      (s) => s.instalmentNo >= defaultFromNo && s.instalmentNo <= defaultToNo
    );
    const defaultTotal =
      Math.round(
        rangeSlots.reduce((sum, s) => {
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
      const rangeSlots = prev.row.schedule.filter(
        (s) => s.instalmentNo >= start && s.instalmentNo <= end
      );
      const nextSum =
        Math.round(
          rangeSlots.reduce((sum, s) => {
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
    const { row, fromNo, toNo, paymentDate, paymentReference, totalAmount, status } = lumpSumModal;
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
    const targetSlots = sortedSchedule.filter(
      (s) => s.instalmentNo >= fromNo && s.instalmentNo <= toNo
    );
    if (targetSlots.length === 0) {
      showToast('No instalments found in the selected range.', 'warning', 3000);
      return;
    }

    const allocationMap = allocateLumpSumAcrossSlots(targetSlots, totalNum);
    const rangeTag =
      fromNo === toNo
        ? `Instalment #${fromNo} (${formatCurrencyRM(totalNum)})`
        : `Lump-Sum #${fromNo}-${toNo} (${formatCurrencyRM(totalNum)})`;

    setLumpSumModal((prev) => (prev ? { ...prev, saving: true } : prev));
    try {
      const taxItems = targetSlots.map((slot) => {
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
        `Monthly Control Sheet Lump-Sum ${row.companyName} YA ${row.ya} (#${fromNo}-#${toNo}, ${formatCurrencyRM(
          totalNum
        )})`
      );

      // Sync unverified CP204 slots back to CP204Record.instalments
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
        for (const slot of targetSlots) {
          const matchedTp = findMatchingTaxPayment(
            row.clientId,
            row.paymentType,
            row.ya,
            slot.instalmentNo,
            slot.dueDate
          );
          if (isTaxPaymentVerified(matchedTp)) continue;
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

      clearRowEdit(row.rowKey);
      setLumpSumModal(null);

      const parts = [
        `Applied ${rangeTag} for ${row.companyName}`,
        `${tpRes.updated} updated, ${tpRes.created} created`,
      ];
      if (tpRes.skippedVerified > 0) {
        parts.push(`${tpRes.skippedVerified} LHDN Done row(s) preserved`);
      }
      showToast(parts.join(' · '), 'success', 4200);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Failed to apply lump-sum allocation.',
        'error',
        4200
      );
      setLumpSumModal((prev) => (prev ? { ...prev, saving: false } : prev));
    }
  };

  // Quick LHDN Done Verification Modal
  const handleOpenVerifyModal = (row: MonthlyControlRow) => {
    const edit = getEffectiveEdit(row);
    const defaultAmt =
      safeNum(edit.amountPaid) > 0
        ? safeNum(edit.amountPaid).toFixed(2)
        : row.amountDue > 0
        ? row.amountDue.toFixed(2)
        : '';
    setVerifyModal({
      row,
      amountPaid: defaultAmt,
      paymentDate: edit.paymentDate.trim() || row.paymentDate || todayStr,
      paymentReference: edit.paymentReference.trim() || row.paymentReference || '',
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

      clearRowEdit(row.rowKey);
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
      {/* 4-Card Monthly Summary Strip */}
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
      <div className="bg-white border border-slate-200 rounded-lg p-3 flex flex-wrap items-center justify-between gap-2.5">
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
              This Month ({formatYearMonthShort(currentMonthStr)})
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
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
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
            {MONTHLY_CONTROL_STATUS_OPTIONS.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>

          {(typeFilter !== 'all' || picFilter || statusFilter || search.trim()) && (
            <button
              type="button"
              onClick={() => {
                setTypeFilter('all');
                setPicFilter('');
                setStatusFilter('');
                setSearch('');
              }}
              className="px-2 py-1.5 text-[11px] font-medium text-slate-600 hover:text-slate-900 hover:underline cursor-pointer"
            >
              Reset
            </button>
          )}
        </div>

        {/* Right Actions */}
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
                {savingAll ? 'Saving...' : `Save All Changes (${dirtyRows.length})`}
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

      {/* Info Line */}
      <div className="px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-600 flex flex-wrap items-center justify-between gap-2">
        <span>
          Live monthly view for <strong className="text-slate-900">{monthLabel}</strong> derived
          directly from active CP204 &amp; CP500 schedules merged with recorded tax payments —{' '}
          <strong className="text-slate-900">{filteredRows.length}</strong> of{' '}
          <strong className="text-slate-900">{monthRows.length}</strong> shown. Saving inline edits,
          Lump-Sum allocations, or LHDN Done automatically updates both Tax Payment Monitor and the
          client&apos;s CP204 instalment schedule.
        </span>
      </div>

      {/* Excel-Style Monthly Control Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="max-h-[calc(100vh-140px)] overflow-auto relative">
          <table className="w-full text-xs border-collapse">
            <thead className="sticky top-0 z-20 bg-slate-100 border-b border-slate-200 text-slate-700">
              <tr>
                <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap w-[76px]">
                  Month
                </th>
                <th className="px-2 py-2 text-center font-semibold whitespace-nowrap w-[52px]">
                  YA
                </th>
                <th className="px-2 py-2 text-center font-semibold whitespace-nowrap w-[52px]">
                  YE
                </th>
                <th className="sticky left-0 z-30 bg-slate-100 px-2.5 py-2 text-left font-semibold whitespace-nowrap min-w-[200px] max-w-[240px] shadow-[inset_-1px_0_0_#e2e8f0]">
                  Company Name
                </th>
                <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap min-w-[114px]">
                  Tax No.
                </th>
                <th className="px-2 py-2 text-center font-semibold whitespace-nowrap w-[72px]">
                  No.
                </th>
                <th className="px-2.5 py-2 text-right font-semibold whitespace-nowrap min-w-[136px]">
                  Amount
                </th>
                <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap min-w-[238px]">
                  BANK IN
                </th>
                <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap min-w-[146px]">
                  Status
                </th>
                <th className="px-2.5 py-2 text-left font-semibold whitespace-nowrap w-[80px]">
                  PIC
                </th>
                <th className="sticky right-0 z-30 bg-slate-100 px-2.5 py-2 text-right font-semibold whitespace-nowrap border-l border-slate-200 shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.08)] min-w-[178px]">
                  Action
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={11} className="px-4 py-12 text-center text-slate-500">
                    {monthRows.length === 0
                      ? `No active CP204 / CP500 instalments are due in ${monthLabel}. Use the month switcher above to inspect another month.`
                      : 'No rows match the current Type, PIC, Status, or Search filter.'}
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => {
                  const isDirty = Boolean(editsByRowKey[row.rowKey]) && !row.isLhdnVerified;
                  const isSaving = Boolean(savingRowKeys[row.rowKey]) || savingAll;
                  const edit = getEffectiveEdit(row);
                  const editPaidNum = Math.max(0, safeNum(edit.amountPaid));
                  const missingDateWarning =
                    !row.isLhdnVerified && editPaidNum > 0 && !edit.paymentDate.trim();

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

                  return (
                    <tr
                      key={row.rowKey}
                      className={`group align-top transition-colors ${
                        row.isLhdnVerified
                          ? 'bg-emerald-50/20 hover:bg-emerald-50/40'
                          : isDirty
                          ? 'bg-amber-50/40 hover:bg-amber-50/70'
                          : 'hover:bg-slate-50/80'
                      }`}
                    >
                      {/* Month */}
                      <td className="px-2.5 py-2 whitespace-nowrap font-mono text-[11px] text-slate-700">
                        <div className="font-semibold">{row.monthLabel}</div>
                        <div className="text-[10px] text-slate-400">
                          {formatDateDDMMYYYY(row.slot.dueDate)}
                        </div>
                      </td>

                      {/* YA */}
                      <td className="px-2 py-2 text-center font-mono font-semibold text-slate-900 whitespace-nowrap">
                        {row.ya}
                      </td>

                      {/* YE */}
                      <td className="px-2 py-2 text-center whitespace-nowrap">
                        <span
                          className="font-mono text-slate-800 font-medium"
                          title={`FYE Month ${row.yeTwoDigit || '—'}`}
                        >
                          {row.yeShort}
                        </span>
                      </td>

                      {/* Company Name */}
                      <td
                        className={`sticky left-0 z-10 px-2.5 py-2 min-w-[200px] max-w-[240px] shadow-[inset_-1px_0_0_#e2e8f0] ${
                          row.isLhdnVerified
                            ? 'bg-emerald-50/40 group-hover:bg-emerald-50/70'
                            : isDirty
                            ? 'bg-amber-50/90 group-hover:bg-amber-50'
                            : 'bg-white group-hover:bg-slate-50'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => onOpenClientProfile(row.clientId, row.companyName)}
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
                          <span
                            className={`px-1 py-0.2 rounded font-sans font-semibold border ${
                              row.paymentType === 'CP500 Instalment'
                                ? 'bg-violet-50 text-violet-700 border-violet-200'
                                : 'bg-teal-50 text-teal-800 border-teal-200'
                            }`}
                          >
                            {row.paymentType === 'CP500 Instalment' ? 'CP500' : 'CP204'}
                          </span>
                          {row.hasEffectiveRevision && (
                            <span className="px-1 py-0.2 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 font-sans font-semibold">
                              Rev
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Tax No. */}
                      <td className="px-2.5 py-2 font-mono text-[11px] text-slate-700 whitespace-nowrap">
                        {row.tin || '—'}
                      </td>

                      {/* No. */}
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
                              : `Instalment #${row.slot.instalmentNo} of ${row.totalInstalments}`
                          }
                        >
                          {row.noDisplay}
                        </span>
                        <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                          #{row.slot.instalmentNo}/{row.totalInstalments}
                        </div>
                      </td>

                      {/* Amount */}
                      <td className="px-2.5 py-1.5 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1 mb-1">
                          <span className="text-[10px] text-slate-400">Due</span>
                          <span className="font-mono tabular-nums font-semibold text-slate-900">
                            {formatCurrencyRM(row.amountDue)}
                          </span>
                        </div>
                        {isReadOnly || row.isLhdnVerified ? (
                          <div className="font-mono tabular-nums text-[11px] text-emerald-700 font-semibold">
                            Paid {formatCurrencyRM(row.amountPaid)}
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

                      {/* BANK IN */}
                      <td className="px-2.5 py-1.5 whitespace-nowrap">
                        {isReadOnly || row.isLhdnVerified ? (
                          <div className="font-mono text-[11px] text-slate-800">
                            <div>
                              {row.paymentDate ? formatDateDDMMYYYY(row.paymentDate) : '—'}
                            </div>
                            {row.paymentReference && (
                              <div
                                className="text-[10px] text-slate-500 truncate max-w-[210px]"
                                title={row.paymentReference}
                              >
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
                                aria-label={`Payment Ref for ${row.companyName}`}
                                className="w-[116px] px-1.5 py-1 text-[11px] font-mono bg-white border border-slate-200 rounded focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                              />
                            </div>
                            {missingDateWarning && (
                              <span className="text-[10px] text-rose-600">
                                Bank-In Date required
                              </span>
                            )}
                          </div>
                        )}
                      </td>

                      {/* Status */}
                      <td className="px-2.5 py-1.5 whitespace-nowrap">
                        <div className="flex flex-col gap-1">
                          {isReadOnly || row.isLhdnVerified ? (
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
                                  status: e.target.value as MonthlyControlStatus,
                                })
                              }
                              aria-label={`Status for ${row.companyName}`}
                              className={`w-full px-2 py-1 text-[11px] rounded border focus:outline-none focus:ring-2 focus:ring-teal-600/20 ${getStatusSelectClasses(
                                edit.status,
                                row.isNil
                              )}`}
                            >
                              {MONTHLY_CONTROL_STATUS_OPTIONS.map((st) => (
                                <option key={st} value={st} className="bg-white text-slate-800">
                                  {st}
                                </option>
                              ))}
                            </select>
                          )}

                          {row.isLhdnVerified && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700">
                              <ShieldCheck className="w-3 h-3 shrink-0" />
                              LHDN Done
                            </span>
                          )}
                        </div>
                      </td>

                      {/* PIC */}
                      <td className="px-2.5 py-2 text-slate-700 whitespace-nowrap truncate max-w-[84px]">
                        <span title={row.pic || '—'}>{row.pic || '—'}</span>
                      </td>

                      {/* Action */}
                      <td
                        className={`sticky right-0 z-10 px-2.5 py-1.5 text-right whitespace-nowrap border-l border-slate-100 shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.08)] ${
                          row.isLhdnVerified
                            ? 'bg-emerald-50/40 group-hover:bg-emerald-50/70'
                            : isDirty
                            ? 'bg-amber-50/90 group-hover:bg-amber-50'
                            : 'bg-white group-hover:bg-slate-50'
                        }`}
                      >
                        {row.isLhdnVerified ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-semibold">
                            <CheckCircle2 className="w-3 h-3" />
                            Verified
                          </span>
                        ) : !isReadOnly ? (
                          <div className="inline-flex items-center gap-1">
                            {isDirty && (
                              <>
                                <button
                                  type="button"
                                  disabled={isSaving}
                                  onClick={() => void handleSaveSingleRow(row)}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded disabled:opacity-50 cursor-pointer"
                                  title="Save inline edits & sync to CP204"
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
                            {row.schedule.length > 1 && (
                              <button
                                type="button"
                                disabled={isSaving}
                                onClick={() => handleOpenLumpSumModal(row)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-indigo-800 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded disabled:opacity-50 cursor-pointer"
                                title="Allocate one lump-sum Bank-In across consecutive instalments (e.g. #6-#11)"
                              >
                                <Layers className="w-3 h-3" />
                                Lump-Sum
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={isSaving}
                              onClick={() => handleOpenVerifyModal(row)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded disabled:opacity-50 cursor-pointer"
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

      {/* Quick Lump-Sum Range Modal */}
      {lumpSumModal && (() => {
        const { row, fromNo, toNo, paymentDate, paymentReference, totalAmount, status, saving } =
          lumpSumModal;
        const sortedSchedule = [...row.schedule].sort((a, b) => a.instalmentNo - b.instalmentNo);
        const targetSlots = sortedSchedule.filter(
          (s) => s.instalmentNo >= fromNo && s.instalmentNo <= toNo
        );
        const targetDueSum =
          Math.round(targetSlots.reduce((sum, s) => sum + safeNum(s.amountDue), 0) * 100) / 100;
        const enteredTotal = Math.max(0, Math.round(safeNum(totalAmount) * 100) / 100);
        const allocPreview = allocateLumpSumAcrossSlots(targetSlots, enteredTotal);

        return (
          <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
            <div className="bg-white rounded-xl border border-slate-200 shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 bg-indigo-50/60 flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                    <Layers className="w-4 h-4 text-indigo-700" />
                    Lump-Sum Bank-In (Consecutive Instalments)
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
                        className="text-[10px] font-medium text-indigo-700 hover:underline cursor-pointer"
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

                <div>
                  <div className="flex items-center justify-between text-[11px] text-slate-600 mb-1.5">
                    <span className="font-semibold text-slate-800 flex items-center gap-1">
                      <CalendarRange className="w-3.5 h-3.5 text-indigo-600" />
                      Allocation Preview (#{fromNo}–#{toNo}, {targetSlots.length} row
                      {targetSlots.length === 1 ? '' : 's'})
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
                          <th className="px-2.5 py-1.5 text-right font-semibold">New Paid</th>
                          <th className="px-2.5 py-1.5 text-left font-semibold">Sync Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {targetSlots.map((slot) => {
                          const alloc = allocPreview.get(slot.instalmentNo) ?? 0;
                          const matchedTp = findMatchingTaxPayment(
                            row.clientId,
                            row.paymentType,
                            row.ya,
                            slot.instalmentNo,
                            slot.dueDate
                          );
                          const isProtected = isTaxPaymentVerified(matchedTp);
                          return (
                            <tr key={slot.instalmentNo} className="hover:bg-slate-50/70">
                              <td className="px-2.5 py-1.5 text-center font-mono font-semibold">
                                #{slot.instalmentNo}
                              </td>
                              <td className="px-2.5 py-1.5 font-mono text-slate-600">
                                {formatDateDDMMYYYY(slot.dueDate)}
                              </td>
                              <td className="px-2.5 py-1.5 text-right font-mono text-slate-700">
                                {formatCurrencyRM(slot.amountDue)}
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
                                    Create &amp; sync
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
                  Saves to Tax Payment Monitor &amp; syncs back to CP204 schedule (skips LHDN Done).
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
                    {saving ? 'Applying...' : `Apply Lump-Sum (#${fromNo}–#${toNo})`}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Quick Verify "LHDN Done" Modal */}
      {verifyModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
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
