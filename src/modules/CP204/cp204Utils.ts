import {
  ClientRecord,
  CP204_REVISION_STATUS_OPTIONS,
  CP204_SUBMISSION_STATUS_FALLBACK,
  Cp204Instalment,
  Cp204Record,
  Cp204Revision,
  Cp204RevisionMonth,
  Cp204RevisionStatus,
  Cp204Status,
  safeNum,
  TaxJob,
} from '../../types/tpms';
import { addCalendarDays, extractFyeMonth, extractYaYear } from '../../lib/deadlineUtils';
import { normalizeClientIdKey } from '../../lib/jobUtils';

export const CP204_SUBMISSION_FILTERS = [
  'Follow-up required',
  'Up to date',
  'On hold',
  'CP204 submitted; revisions not recorded',
  'CP204 record missing',
] as const;

export type Cp204SubmissionFilter = (typeof CP204_SUBMISSION_FILTERS)[number];

const REVISION_MONTH_ORDER: Record<Cp204RevisionMonth, number> = {
  '6': 6,
  '9': 9,
  '11': 11,
};

/**
 * Generates sequential IDs like CP204-0001, TAXPAY-0001, COR-0001.
 */
export function generateNextSequentialId(prefix: string, existingIds: string[]): string {
  const regex = new RegExp(`^${prefix}-(\\d+)$`, 'i');
  let maxNum = 0;
  for (const id of existingIds) {
    const m = regex.exec((id || '').trim());
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  return `${prefix}-${String(maxNum + 1).padStart(4, '0')}`;
}

/**
 * Normalizes a CP204 initial submission status string while preserving all custom
 * Controlled Values (e.g. "SME Exempted", "NSME -Follow Up", "NSME -Inactive",
 * "NSME -Over Due", "Pending Submission", "Self-submit by Client", "Resigned").
 * Never coerces unrecognized non-empty statuses to "In Progress".
 */
export function normalizeCp204Status(
  raw: unknown,
  fallback: Cp204Status = 'In Progress'
): Cp204Status {
  const s = String(raw ?? '').trim();
  if (!s) return fallback;
  const lower = s.toLowerCase().replace(/\s+/g, ' ');

  const exact = CP204_SUBMISSION_STATUS_FALLBACK.find((opt) => opt.toLowerCase() === lower);
  if (exact) return exact;

  if (
    lower === 'client self-submit' ||
    lower === 'client self submit' ||
    lower === 'self-submit' ||
    lower === 'self submit' ||
    lower === 'self-submit by client' ||
    lower === 'self submit by client' ||
    lower.includes('self-submit') ||
    lower.includes('self submit')
  ) {
    return 'Self-submit by Client';
  }
  if (lower === 'sme exempted' || lower === 'sme exempt') return 'SME Exempted';
  if (lower === 'pending submission') return 'Pending Submission';
  if (lower === 'submitted' || lower === 'filed') return 'Submitted';
  if (lower === 'in progress') return 'In Progress';
  if (lower === 'resigned') return 'Resigned';

  return s.slice(0, 100);
}

/**
 * Normalizes a CP204A revision status string (preserving "Self-submit by Client",
 * "SME Exempted", "NSME -*", "Reviewed - No Revision Required", "Pending", "Not Required",
 * and any custom Controlled Values verbatim without coercing to "In Progress").
 */
export function normalizeCp204RevisionStatus(
  raw: unknown,
  fallback: Cp204RevisionStatus = 'In Progress'
): Cp204RevisionStatus {
  const s = String(raw ?? '').trim();
  if (!s) return fallback;
  const lower = s.toLowerCase().replace(/\s+/g, ' ');

  const exact = CP204_REVISION_STATUS_OPTIONS.find((opt) => opt.toLowerCase() === lower);
  if (exact) return exact;

  if (
    lower === 'client self-submit' ||
    lower === 'client self submit' ||
    lower === 'self-submit' ||
    lower === 'self submit' ||
    lower === 'self-submit by client' ||
    lower === 'self submit by client' ||
    lower.includes('self-submit') ||
    lower.includes('self submit')
  ) {
    return 'Self-submit by Client';
  }
  if (
    lower.includes('no revision') ||
    lower === 'reviewed - no revision required' ||
    lower === 'reviewed - no revision'
  ) {
    return 'Reviewed - No Revision Required';
  }
  if (lower === 'not required' || lower === 'n/a' || lower === 'na' || lower === 'not applicable') {
    return 'Not Required';
  }
  if (lower === 'sme exempted' || lower === 'sme exempt') return 'SME Exempted';
  if (lower === 'pending submission') return 'Pending Submission';
  if (lower === 'pending') return 'Pending';
  if (lower === 'pending review') return 'Pending Review';
  if (lower === 'submitted' || lower === 'filed') return 'Submitted';
  if (lower === 'approved') return 'Approved';
  if (lower === 'completed') return 'Completed';
  if (lower === 'on hold') return 'On Hold';
  if (lower === 'in progress') return 'In Progress';
  if (lower === 'resigned') return 'Resigned';

  return s.slice(0, 100);
}

/**
 * Returns true if a CP204A revision status is effective for deriving Current Estimated Tax
 * (Submitted, Approved, or Self-submit by Client).
 */
export function isEffectiveRevisionStatus(status?: string | null): boolean {
  const norm = (status || '').trim().toLowerCase();
  return (
    norm === 'submitted' ||
    norm === 'approved' ||
    norm === 'self-submit by client' ||
    norm === 'client self-submit' ||
    norm === 'self-submit' ||
    norm === 'self submit'
  );
}

/**
 * Normalizes CP204A revisions and deterministically computes variance = proposedEstimatedTax - previousEstimatedTax.
 */
export function normalizeCp204Revisions(revisions?: Cp204Revision[]): Cp204Revision[] {
  if (!Array.isArray(revisions)) return [];
  return revisions.slice(0, 20).map((r, idx) => {
    const prev = safeNum(r.previousEstimatedTax);
    const prop = safeNum(r.proposedEstimatedTax);
    const month: Cp204RevisionMonth =
      r.revisionMonth === '9' || r.revisionMonth === '11' ? r.revisionMonth : '6';
    return {
      revisionId: (r.revisionId || `REV-${month}-${idx + 1}`).trim().slice(0, 40),
      revisionMonth: month,
      previousEstimatedTax: prev,
      proposedEstimatedTax: prop,
      variance: Math.round((prop - prev) * 100) / 100,
      reason: (r.reason || '').trim().slice(0, 500),
      reviewStatus: normalizeCp204RevisionStatus(r.reviewStatus, 'In Progress'),
      pic: (r.pic || '').trim().slice(0, 120),
      reviewer: (r.reviewer || '').trim().slice(0, 120),
      submissionDeadline: (r.submissionDeadline || '').trim().slice(0, 20),
      submissionDate: (r.submissionDate || '').trim().slice(0, 20),
      acknowledgementUrl: (r.acknowledgementUrl || '').trim().slice(0, 500),
      remarks: (r.remarks || '').trim().slice(0, 1000),
    };
  });
}

/**
 * Derives currentEstimatedTax from originalEstimatedTax plus revisions ONLY when
 * reviewStatus is 'Submitted', 'Approved', or 'Self-submit by Client'.
 */
export function computeCp204CurrentEstimatedTax(
  originalEstimatedTax: number,
  revisions?: Cp204Revision[]
): number {
  let current = safeNum(originalEstimatedTax);
  const sorted = [...normalizeCp204Revisions(revisions)].sort(
    (a, b) => REVISION_MONTH_ORDER[a.revisionMonth] - REVISION_MONTH_ORDER[b.revisionMonth]
  );
  for (const rev of sorted) {
    if (isEffectiveRevisionStatus(rev.reviewStatus)) {
      current = safeNum(rev.proposedEstimatedTax);
    }
  }
  return current;
}

/**
 * Normalizes instalments and computes outstandingAmount = Math.max(0, amountDue - amountPaid).
 */
export function normalizeCp204Instalments(instalments?: Cp204Instalment[]): Cp204Instalment[] {
  if (!Array.isArray(instalments)) return [];
  return instalments.slice(0, 36).map((inst, idx) => {
    const due = Math.max(0, safeNum(inst.amountDue));
    const paid = Math.max(0, safeNum(inst.amountPaid));
    const outstanding = Math.max(0, Math.round((due - paid) * 100) / 100);
    return {
      instalmentId: (inst.instalmentId || `INST-${idx + 1}`).trim().slice(0, 40),
      instalmentNo: Math.max(1, Math.min(36, Math.round(safeNum(inst.instalmentNo || idx + 1)))),
      dueDate: (inst.dueDate || '').trim().slice(0, 20),
      amountDue: due,
      amountPaid: paid,
      paymentDate: (inst.paymentDate || '').trim().slice(0, 20),
      paymentReference: (inst.paymentReference || '').trim().slice(0, 80),
      paymentVerified: inst.paymentVerified === 'Yes' ? 'Yes' : 'No',
      outstandingAmount: outstanding,
      followUpStatus: (inst.followUpStatus || (outstanding === 0 && due > 0 ? 'Paid' : 'Pending'))
        .trim()
        .slice(0, 60),
      remarks: (inst.remarks || '').trim().slice(0, 500),
    };
  });
}

/**
 * Enforces instalment business rules:
 * - paymentDate is required if amountPaid > 0
 * - paymentVerified === 'Yes' is blocked unless amountPaid > 0 and paymentDate is filled
 */
export function validateCp204Instalments(instalments: Cp204Instalment[]): string | null {
  for (const inst of instalments) {
    const paid = safeNum(inst.amountPaid);
    const hasPaymentDate = Boolean((inst.paymentDate || '').trim());
    if (paid > 0 && !hasPaymentDate) {
      return `Instalment #${inst.instalmentNo}: Payment Date is required when Amount Paid is greater than 0.`;
    }
    if (inst.paymentVerified === 'Yes' && (paid <= 0 || !hasPaymentDate)) {
      return `Instalment #${inst.instalmentNo}: Payment cannot be marked Verified unless Amount Paid > 0 and Payment Date is filled.`;
    }
  }
  return null;
}

/**
 * Computes default 12-month Malaysian basis period & statutory CP204 due date
 * (30 days before basis period start per s.107C ITA 1967) from YA + FYE.
 */
export function computeCp204BasisDates(ya?: string, fye?: string): {
  basisPeriodStart: string;
  basisPeriodEnd: string;
  statutoryCp204DueDate: string;
} {
  const year = extractYaYear(ya);
  const fyeMonth = extractFyeMonth(fye);
  if (!year || !fyeMonth) {
    return { basisPeriodStart: '', basisPeriodEnd: '', statutoryCp204DueDate: '' };
  }
  const endDt = new Date(Date.UTC(year, fyeMonth, 0));
  const startDt = new Date(Date.UTC(year - 1, fyeMonth, 1));
  const fmt = (d: Date) =>
    `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(
      d.getUTCDate()
    ).padStart(2, '0')}`;
  const basisPeriodStart = fmt(startDt);
  const basisPeriodEnd = fmt(endDt);
  const statutoryCp204DueDate = addCalendarDays(basisPeriodStart, -30);
  return { basisPeriodStart, basisPeriodEnd, statutoryCp204DueDate };
}

/**
 * Computes default revision submission deadline (end of 6th, 9th, or 11th month of basis period).
 */
export function computeRevisionDeadline(
  basisPeriodStart: string | undefined,
  month: Cp204RevisionMonth
): string {
  if (!basisPeriodStart || !/^\d{4}-\d{2}-\d{2}$/.test(basisPeriodStart)) return '';
  const [y, m] = basisPeriodStart.split('-').map(Number);
  const offset = Number(month);
  // End of Nth month from basisPeriodStart
  const target = new Date(Date.UTC(y, m - 1 + offset, 0));
  return `${target.getUTCFullYear()}-${String(target.getUTCMonth() + 1).padStart(2, '0')}-${String(
    target.getUTCDate()
  ).padStart(2, '0')}`;
}

/**
 * Returns the statutory number of CP204 monthly instalments for a given YA:
 * 11 instalments when normalized YA is '2027', and 12 instalments for other YAs (e.g. '2026').
 */
export function getCp204InstalmentCountForYa(ya?: string | null): 11 | 12 {
  const yaYear = extractYaYear(ya);
  return yaYear === 2027 ? 11 : 12;
}

/**
 * Splits a CP204 estimated tax amount across `count` instalments using LHDN's exact schedule rule
 * for both 11-instalment (YA 2027) and 12-instalment (other YAs) schedules:
 * - Floors each earlier instalment (`1` through `count - 1`) to whole Ringgit (`Math.floor(total / count)`).
 * - Sets the final instalment (`count`) to the exact remaining balance
 *   (`Math.max(0, Math.round((total - baseAmt * (count - 1)) * 100) / 100)`) so the sum equals `total`.
 */
export function splitCp204InstalmentAmounts(totalAmount: number, count: number): number[] {
  if (count <= 0) return [];
  const total = Math.max(0, Math.round(safeNum(totalAmount) * 100) / 100);
  if (total === 0) return Array.from({ length: count }, () => 0);

  const baseAmt = total > 0 ? Math.floor(total / count) : 0;
  const finalAmt = Math.max(0, Math.round((total - baseAmt * (count - 1)) * 100) / 100);

  return Array.from({ length: count }, (_, idx) => (idx === count - 1 ? finalAmt : baseAmt));
}

/**
 * Generates a CP204 monthly instalment schedule starting from the 2nd month of the basis period
 * (due 15th of each month). Uses 11 instalments for YA 2027 and 12 instalments for all other YAs,
 * flooring earlier instalments to whole Ringgit and placing the exact remaining balance on the last.
 */
export function generateTwelveCp204Instalments(
  basisPeriodStart: string | undefined,
  currentEstimatedTax: number,
  ya?: string
): Cp204Instalment[] {
  const count = getCp204InstalmentCountForYa(ya);
  const amounts = splitCp204InstalmentAmounts(currentEstimatedTax, count);

  let startYear = new Date().getFullYear();
  let startMonth = 1;
  if (basisPeriodStart && /^\d{4}-\d{2}-\d{2}$/.test(basisPeriodStart)) {
    const parts = basisPeriodStart.split('-').map(Number);
    startYear = parts[0];
    startMonth = parts[1];
  }

  return Array.from({ length: count }, (_, idx) => {
    // 1st instalment due on 15th of 2nd month of basis period
    const dueDt = new Date(Date.UTC(startYear, startMonth - 1 + idx + 1, 15));
    const dueDate = `${dueDt.getUTCFullYear()}-${String(dueDt.getUTCMonth() + 1).padStart(
      2,
      '0'
    )}-${String(dueDt.getUTCDate()).padStart(2, '0')}`;
    const amt = amounts[idx] ?? 0;
    return {
      instalmentId: `INST-${String(idx + 1).padStart(2, '0')}`,
      instalmentNo: idx + 1,
      dueDate,
      amountDue: amt,
      amountPaid: 0,
      paymentDate: '',
      paymentReference: '',
      paymentVerified: 'No',
      outstandingAmount: amt,
      followUpStatus: 'Pending',
      remarks: '',
    };
  });
}

/**
 * Returns the latest revision matching a given month ('6' | '9' | '11').
 */
export function getRevisionForMonth(
  record: Cp204Record,
  month: Cp204RevisionMonth
): Cp204Revision | undefined {
  const matches = (record.revisions || []).filter((r) => r.revisionMonth === month);
  return matches.length > 0 ? matches[matches.length - 1] : undefined;
}

/**
 * Classifies a CP204 record into the summary Submission Status filter buckets.
 */
export function classifyCp204SubmissionStatus(
  record: Cp204Record,
  todayStr: string
): Exclude<Cp204SubmissionFilter, 'CP204 record missing'> {
  const statusNorm = (record.status || '').trim().toLowerCase();
  if (statusNorm === 'on hold') return 'On hold';

  if (
    statusNorm.includes('sme exempt') ||
    statusNorm.includes('inactive') ||
    statusNorm === 'resigned'
  ) {
    return 'Up to date';
  }

  const hasRevisionPending = (record.revisions || []).some((r) => {
    const revNorm = (r.reviewStatus || '').trim().toLowerCase();
    return (
      revNorm === 'in progress' ||
      revNorm === 'pending review' ||
      revNorm === 'pending submission' ||
      revNorm === 'pending' ||
      revNorm.includes('follow up') ||
      revNorm.includes('over due') ||
      revNorm.includes('overdue')
    );
  });
  const hasOverdueInstalment = (record.instalments || []).some(
    (inst) => inst.outstandingAmount > 0 && Boolean(inst.dueDate) && inst.dueDate < todayStr
  );

  if (
    statusNorm === 'in progress' ||
    statusNorm === 'pending review' ||
    statusNorm === 'pending submission' ||
    statusNorm.includes('follow up') ||
    statusNorm.includes('over due') ||
    statusNorm.includes('overdue') ||
    hasRevisionPending ||
    hasOverdueInstalment
  ) {
    return 'Follow-up required';
  }

  if (
    (statusNorm === 'submitted' ||
      statusNorm === 'self-submit by client' ||
      statusNorm === 'client self-submit' ||
      statusNorm === 'completed') &&
    (record.revisions || []).length === 0
  ) {
    return 'CP204 submitted; revisions not recorded';
  }

  return 'Up to date';
}

export type Cp204YaSequence = '1st' | '2nd' | '';

function normalizeFirstSecondSequence(raw?: string | null): Cp204YaSequence {
  const norm = (raw ?? '').trim().toLowerCase();
  if (!norm) return '';
  if (norm === '1' || norm.startsWith('1st') || norm.startsWith('first')) return '1st';
  if (norm === '2' || norm.startsWith('2nd') || norm.startsWith('second')) return '2nd';
  return '';
}

/**
 * Builds a fast lookup map of `normalizedClientId::yaYear` -> `'1st' | '2nd'`
 * from Corporate / Form C jobs that already have `yaSequence` recorded.
 */
export function buildCorporateJobYaSequenceMap(jobs: TaxJob[]): Map<string, '1st' | '2nd'> {
  const map = new Map<string, '1st' | '2nd'>();
  for (const job of jobs) {
    const seq = normalizeFirstSecondSequence(job.yaSequence);
    if (!seq) continue;
    const isCorp =
      job.module === 'Corporate' ||
      job.jobType === 'Form C' ||
      job.jobType === 'MITRS';
    const clientKey = normalizeClientIdKey(job.clientId);
    const yaYear = extractYaYear(job.ya);
    if (!clientKey || yaYear === null) continue;
    const mapKey = `${clientKey}::${yaYear}`;
    // Corporate / Form C jobs take priority over any other module
    if (isCorp || !map.has(mapKey)) {
      map.set(mapKey, seq);
    }
  }
  return map;
}

/**
 * Resolves whether a CP204 row (`clientId` + `ya`) is the company's 1st or 2nd YA by checking:
 *  1. The linked Client Master record (`firstYa` / `firstYA` and `secondYa`, or `firstYa + 1` for 2nd), and
 *  2. Any matching Corporate Job (`clientId` + `ya`) with `yaSequence` (`1st` or `2nd`) recorded.
 */
export function resolveCp204YaSequence(
  rowYa: string | undefined | null,
  matchedClient?: ClientRecord | null,
  corporateJobYaSeqMap?: Map<string, '1st' | '2nd'>,
  clientId?: string | null
): Cp204YaSequence {
  const yaYear = extractYaYear(rowYa);
  if (yaYear === null) return '';

  // 1. Check linked Client Master (firstYa / firstYA & secondYa)
  if (matchedClient) {
    const firstYaNum = extractYaYear(matchedClient.firstYa || matchedClient.firstYA);
    const secondYaNum = extractYaYear(matchedClient.secondYa);

    if (firstYaNum !== null && yaYear === firstYaNum) {
      return '1st';
    }
    if (
      (secondYaNum !== null && yaYear === secondYaNum) ||
      (firstYaNum !== null && yaYear === firstYaNum + 1)
    ) {
      return '2nd';
    }
  }

  // 2. Fallback to matching Corporate Job yaSequence (1st or 2nd)
  if (corporateJobYaSeqMap) {
    const effectiveClientId = clientId || matchedClient?.clientId || '';
    const clientKey = normalizeClientIdKey(effectiveClientId);
    if (clientKey) {
      const fromJob = corporateJobYaSeqMap.get(`${clientKey}::${yaYear}`);
      if (fromJob) return fromJob;
    }
  }

  return '';
}

// =============================================================================
// Safe Recalculation of Unpaid Instalments for CP204A Revisions
// =============================================================================
export interface RecalculateUnpaidInstalmentsResult {
  instalments: Cp204Instalment[];
  lockedCount: number;
  unpaidCount: number;
  lockedTotal: number;
  remainingBalance: number;
  excessPaid: number;
}

/**
 * Keeps all instalment rows where `amountPaid > 0` or `paymentVerified === 'Yes'` untouched,
 * subtracts their total from `currentEstimatedTax`, and redistributes the remaining balance
 * across all unpaid rows using `splitCp204InstalmentAmounts()`.
 */
export function recalculateUnpaidCp204Instalments(
  instalments: Cp204Instalment[],
  currentEstimatedTax: number
): RecalculateUnpaidInstalmentsResult {
  const normalized = normalizeCp204Instalments(instalments);
  const targetTotal = Math.max(0, Math.round(safeNum(currentEstimatedTax) * 100) / 100);

  const lockedIndices = new Set<number>();
  const unpaidIndices: number[] = [];
  let lockedTotal = 0;

  normalized.forEach((inst, idx) => {
    const paid = safeNum(inst.amountPaid);
    const due = safeNum(inst.amountDue);
    const isLocked = paid > 0 || inst.paymentVerified === 'Yes';
    if (isLocked) {
      lockedIndices.add(idx);
      lockedTotal += Math.max(paid, due);
    } else {
      unpaidIndices.push(idx);
    }
  });

  lockedTotal = Math.round(lockedTotal * 100) / 100;
  const rawDiff = Math.round((targetTotal - lockedTotal) * 100) / 100;
  const remainingBalance = Math.max(0, rawDiff);
  const excessPaid = rawDiff < 0 ? Math.abs(rawDiff) : 0;

  if (unpaidIndices.length === 0) {
    return {
      instalments: normalized,
      lockedCount: lockedIndices.size,
      unpaidCount: 0,
      lockedTotal,
      remainingBalance,
      excessPaid,
    };
  }

  const splitAmounts = splitCp204InstalmentAmounts(remainingBalance, unpaidIndices.length);
  const unpaidAmountMap = new Map<number, number>();
  unpaidIndices.forEach((rowIdx, pos) => {
    unpaidAmountMap.set(rowIdx, splitAmounts[pos] ?? 0);
  });

  const nextInstalments = normalized.map((inst, idx) => {
    if (lockedIndices.has(idx)) {
      return inst;
    }
    const newDue = unpaidAmountMap.get(idx) ?? 0;
    return {
      ...inst,
      amountDue: newDue,
      outstandingAmount: newDue,
    };
  });

  return {
    instalments: nextInstalments,
    lockedCount: lockedIndices.size,
    unpaidCount: unpaidIndices.length,
    lockedTotal,
    remainingBalance,
    excessPaid,
  };
}

// =============================================================================
// CP204 / CP204A Monthly Reminder Letter & Covering Email Helpers
// =============================================================================
export type Cp204ReminderType = 'initial' | 'rev6' | 'rev9' | 'rev11';

export const CP204_REMINDER_TYPE_OPTIONS: Array<{
  value: Cp204ReminderType;
  label: string;
  shortLabel: string;
}> = [
  { value: 'initial', label: 'Initial CP204', shortLabel: 'Initial CP204' },
  { value: 'rev6', label: '6th Month CP204A', shortLabel: '6th Mth CP204A' },
  { value: 'rev9', label: '9th Month CP204A', shortLabel: '9th Mth CP204A' },
  { value: 'rev11', label: '11th Month CP204A', shortLabel: '11th Mth CP204A' },
];

export interface Cp204MonthlyTimelineTarget {
  type: Cp204ReminderType;
  label: string;
  shortLabel: string;
  offsetMonths: number;
  targetFyeMonth: number; // 1..12
  targetFyeMonthStr: string; // '01'..'12'
  targetYa: string; // e.g. '2028' or '2027'
}

/**
 * Computes the 4 CP204 / CP204A Timeline targets (Initial CP204, 6th/9th/11th Month CP204A)
 * for a given YYYY-MM reminder month, aligned 1-to-1 with "Current Month Focus — CP204 / CP204A Timeline"
 * in DashboardView.tsx:
 *   - Initial CP204:     reminderMonth + 13 months → (targetFyeMonth, targetYa)
 *   - 6th Month CP204A:  reminderMonth +  6 months → (targetFyeMonth, targetYa)
 *   - 9th Month CP204A:  reminderMonth +  3 months → (targetFyeMonth, targetYa)
 *   - 11th Month CP204A: reminderMonth +  1 month  → (targetFyeMonth, targetYa)
 */
export function computeCp204MonthlyTimelineTargets(
  yearMonth: string
): Record<Cp204ReminderType, Cp204MonthlyTimelineTarget> | null {
  const m = /^(\d{4})-(\d{2})$/.exec((yearMonth || '').trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month1Based = Number(m[2]);
  if (!Number.isFinite(year) || month1Based < 1 || month1Based > 12) return null;

  const addMonths = (delta: number) => {
    const zeroBased = year * 12 + (month1Based - 1) + delta;
    const targetYear = Math.floor(zeroBased / 12);
    const targetMonth = (((zeroBased % 12) + 12) % 12) + 1;
    return { targetYear, targetMonth };
  };

  const defs: Array<{
    type: Cp204ReminderType;
    label: string;
    shortLabel: string;
    offsetMonths: number;
  }> = [
    { type: 'initial', label: 'Initial CP204', shortLabel: 'Initial', offsetMonths: 13 },
    { type: 'rev6', label: '6th Month CP204A', shortLabel: '6th Mth', offsetMonths: 6 },
    { type: 'rev9', label: '9th Month CP204A', shortLabel: '9th Mth', offsetMonths: 3 },
    { type: 'rev11', label: '11th Month CP204A', shortLabel: '11th Mth', offsetMonths: 1 },
  ];

  const out = {} as Record<Cp204ReminderType, Cp204MonthlyTimelineTarget>;
  for (const d of defs) {
    const { targetYear, targetMonth } = addMonths(d.offsetMonths);
    out[d.type] = {
      type: d.type,
      label: d.label,
      shortLabel: d.shortLabel,
      offsetMonths: d.offsetMonths,
      targetFyeMonth: targetMonth,
      targetFyeMonthStr: String(targetMonth).padStart(2, '0'),
      targetYa: String(targetYear),
    };
  }
  return out;
}

const LONG_MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export function formatIsoDateLong(iso?: string | null): string {
  const raw = (iso || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw || '—';
  const [y, m, d] = raw.split('-').map(Number);
  const monthName = LONG_MONTH_NAMES[m - 1] || '';
  if (!monthName) return raw;
  return `${d} ${monthName} ${y}`;
}

/**
 * Computes the end date of the management accounts / P&L & Fixed Asset listing period
 * for a CP204A revision: end of month (N - 1) of the basis period (i.e. 5th, 8th, or 10th month).
 */
export function computeCp204aAccountsPeriod(
  basisPeriodStart: string | undefined,
  revisionMonth: Cp204RevisionMonth
): { periodStart: string; periodEnd: string; monthsCount: number } {
  const monthsCount = Number(revisionMonth) - 1;
  if (!basisPeriodStart || !/^\d{4}-\d{2}-\d{2}$/.test(basisPeriodStart)) {
    return { periodStart: '', periodEnd: '', monthsCount };
  }
  const [y, m] = basisPeriodStart.split('-').map(Number);
  const endDt = new Date(Date.UTC(y, m - 1 + monthsCount, 0));
  const periodEnd = `${endDt.getUTCFullYear()}-${String(endDt.getUTCMonth() + 1).padStart(
    2,
    '0'
  )}-${String(endDt.getUTCDate()).padStart(2, '0')}`;
  return {
    periodStart: basisPeriodStart,
    periodEnd,
    monthsCount,
  };
}

/**
 * Computes the 15th-of-month reply deadline for a given statutory submission due date.
 * If the statutory due date falls before the 15th (e.g. 1st/2nd of month for Initial CP204),
 * uses the 15th of the preceding month so the reply deadline always precedes the LHDN due date.
 */
export function computeCp204ReplyDeadline15th(dueDateIso?: string | null): string {
  const raw = (dueDateIso || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return '';
  const [y, m, d] = raw.split('-').map(Number);
  const target = d < 15 ? new Date(Date.UTC(y, m - 2, 15)) : new Date(Date.UTC(y, m - 1, 15));
  return `${target.getUTCFullYear()}-${String(target.getUTCMonth() + 1).padStart(2, '0')}-15`;
}

export interface Cp204ReminderContext {
  record: Cp204Record;
  client: ClientRecord | null;
  reminderType: Cp204ReminderType;
  ourRef: string;
  letterDateIso: string;
  clientCode: string;
  clientName: string;
  ssmNo: string;
  tinNo: string;
  clientEmail: string;
  clientCcEmail: string;
  contactPerson: string;
  clientAddress: string;
  pic: string;
  fyeMonthTwoDigit: string;
  ya: string;
  priorYa: string;
  basisPeriodStart: string;
  basisPeriodEnd: string;
  statutoryCp204DueDate: string;
  rev6DueDate: string;
  rev9DueDate: string;
  rev11DueDate: string;
  activeDueDate: string;
  replyDeadlineIso: string;
  originalEstimatedTax: number;
  currentEstimatedTax: number;
  priorYaEstimate: number | null;
  priorYaMinimum85: number | null;
  accountsPeriodStart: string;
  accountsPeriodEnd: string;
  accountsMonthsCount: number;
}

/**
 * Resolves all deadlines (initial + 6th/9th/11th month CP204A) for a CP204 record using
 * stored dates first and deterministic statutory basis-period calculations as fallback.
 */
export function resolveCp204ReminderDeadlines(
  record: Cp204Record,
  client?: ClientRecord | null
): {
  basisPeriodStart: string;
  basisPeriodEnd: string;
  statutoryCp204DueDate: string;
  rev6DueDate: string;
  rev9DueDate: string;
  rev11DueDate: string;
} {
  const effectiveFye = record.fye || client?.fye || '';
  const computed = computeCp204BasisDates(record.ya, effectiveFye);
  const basisPeriodStart = record.basisPeriodStart || computed.basisPeriodStart;
  const basisPeriodEnd = record.basisPeriodEnd || computed.basisPeriodEnd;
  const statutoryCp204DueDate = record.statutoryCp204DueDate || computed.statutoryCp204DueDate;

  const rev6Rec = getRevisionForMonth(record, '6');
  const rev9Rec = getRevisionForMonth(record, '9');
  const rev11Rec = getRevisionForMonth(record, '11');

  const rev6DueDate =
    record.revision6thDueDate ||
    rev6Rec?.submissionDeadline ||
    computeRevisionDeadline(basisPeriodStart, '6');
  const rev9DueDate =
    record.revision9thDueDate ||
    rev9Rec?.submissionDeadline ||
    computeRevisionDeadline(basisPeriodStart, '9');
  const rev11DueDate =
    record.revision11thDueDate ||
    rev11Rec?.submissionDeadline ||
    computeRevisionDeadline(basisPeriodStart, '11');

  return {
    basisPeriodStart,
    basisPeriodEnd,
    statutoryCp204DueDate,
    rev6DueDate,
    rev9DueDate,
    rev11DueDate,
  };
}

/**
 * Finds the prior YA's CP204 record for the same client from in-memory `allCp204Records`.
 */
export function findPriorYaCp204Record(
  record: Cp204Record,
  allCp204Records: Cp204Record[]
): Cp204Record | null {
  const currentYaNum = extractYaYear(record.ya);
  if (!currentYaNum) return null;
  const priorYaNum = currentYaNum - 1;
  const targetClientKey = normalizeClientIdKey(record.clientId);
  const targetNameKey = (record.clientName || '').trim().toLowerCase();

  for (const candidate of allCp204Records) {
    if (candidate.id === record.id) continue;
    if (extractYaYear(candidate.ya) !== priorYaNum) continue;
    const candClientKey = normalizeClientIdKey(candidate.clientId);
    if (targetClientKey && candClientKey && targetClientKey === candClientKey) {
      return candidate;
    }
    if (targetNameKey && (candidate.clientName || '').trim().toLowerCase() === targetNameKey) {
      return candidate;
    }
  }
  return null;
}

/**
 * Picks the most relevant default reminder type for a single CP204 row based on today's date
 * and recorded statuses.
 */
export function detectDefaultReminderType(
  record: Cp204Record,
  client: ClientRecord | null,
  todayIso: string
): Cp204ReminderType {
  const deadlines = resolveCp204ReminderDeadlines(record, client);
  const statusNorm = (record.status || '').trim().toLowerCase();
  const initialDone =
    statusNorm === 'submitted' ||
    statusNorm === 'completed' ||
    statusNorm === 'self-submit by client' ||
    statusNorm === 'sme exempted';

  if (!initialDone) return 'initial';

  const candidates: Array<{ type: Cp204ReminderType; due: string; month: Cp204RevisionMonth }> = [
    { type: 'rev6', due: deadlines.rev6DueDate, month: '6' },
    { type: 'rev9', due: deadlines.rev9DueDate, month: '9' },
    { type: 'rev11', due: deadlines.rev11DueDate, month: '11' },
  ];

  // Prefer the first upcoming unsubmitted revision window
  for (const c of candidates) {
    const rev = getRevisionForMonth(record, c.month);
    const revDone = rev && isEffectiveRevisionStatus(rev.reviewStatus);
    if (!revDone && c.due && c.due >= todayIso) {
      return c.type;
    }
  }

  // Fallback to the first unsubmitted revision window
  for (const c of candidates) {
    const rev = getRevisionForMonth(record, c.month);
    if (!rev || !isEffectiveRevisionStatus(rev.reviewStatus)) {
      return c.type;
    }
  }

  return 'rev11';
}

/**
 * Builds the complete auto-filled reminder letter & email context for a CP204 record.
 */
export function buildCp204ReminderContext(
  record: Cp204Record,
  client: ClientRecord | null,
  allCp204Records: Cp204Record[],
  reminderType: Cp204ReminderType,
  letterDateIso: string
): Cp204ReminderContext {
  const deadlines = resolveCp204ReminderDeadlines(record, client);
  const fyeMonthNum = extractFyeMonth(record.fye || client?.fye);
  const fyeMonthTwoDigit = fyeMonthNum ? String(fyeMonthNum).padStart(2, '0') : '00';
  const yaYear = extractYaYear(record.ya);
  const yaDisplay = yaYear ? String(yaYear) : (record.ya || '').trim() || '—';
  const priorYa = yaYear ? String(yaYear - 1) : 'Prior YA';

  const clientCode = (client?.clientId || record.clientId || 'CLIENT').trim();
  const picRaw = (record.pic || client?.taxPic || 'TAX').trim();
  const picRefToken = picRaw.replace(/\s+/g, '') || 'TAX';
  const ourRef = `TJ/${clientCode}/${picRefToken}/${fyeMonthTwoDigit}/${yaDisplay}`;

  const activeDueDate =
    reminderType === 'initial'
      ? deadlines.statutoryCp204DueDate
      : reminderType === 'rev6'
      ? deadlines.rev6DueDate
      : reminderType === 'rev9'
      ? deadlines.rev9DueDate
      : deadlines.rev11DueDate;

  const replyDeadlineIso = computeCp204ReplyDeadline15th(activeDueDate);

  const priorRec = findPriorYaCp204Record(record, allCp204Records);
  const priorYaEstimate = priorRec
    ? computeCp204CurrentEstimatedTax(priorRec.originalEstimatedTax, priorRec.revisions)
    : null;
  const priorYaMinimum85 =
    priorYaEstimate !== null ? Math.round(priorYaEstimate * 0.85 * 100) / 100 : null;

  const revMonth: Cp204RevisionMonth =
    reminderType === 'rev9' ? '9' : reminderType === 'rev11' ? '11' : '6';
  const accountsPeriod = computeCp204aAccountsPeriod(deadlines.basisPeriodStart, revMonth);

  return {
    record,
    client,
    reminderType,
    ourRef,
    letterDateIso,
    clientCode,
    clientName: (client?.clientName || record.clientName || '').trim(),
    ssmNo: (client?.companyNo || '').trim() || '—',
    tinNo: (client?.tin || '').trim() || '—',
    clientEmail: (client?.email || '').trim(),
    clientCcEmail: (client?.ccEmail || '').trim(),
    contactPerson: (client?.contactPerson || '').trim(),
    clientAddress: (client?.correspondenceAddress || client?.registeredAddress || '').trim(),
    pic: picRaw,
    fyeMonthTwoDigit,
    ya: yaDisplay,
    priorYa,
    basisPeriodStart: deadlines.basisPeriodStart,
    basisPeriodEnd: deadlines.basisPeriodEnd,
    statutoryCp204DueDate: deadlines.statutoryCp204DueDate,
    rev6DueDate: deadlines.rev6DueDate,
    rev9DueDate: deadlines.rev9DueDate,
    rev11DueDate: deadlines.rev11DueDate,
    activeDueDate,
    replyDeadlineIso,
    originalEstimatedTax: safeNum(record.originalEstimatedTax),
    currentEstimatedTax: computeCp204CurrentEstimatedTax(
      record.originalEstimatedTax,
      record.revisions
    ),
    priorYaEstimate,
    priorYaMinimum85,
    accountsPeriodStart: accountsPeriod.periodStart,
    accountsPeriodEnd: accountsPeriod.periodEnd,
    accountsMonthsCount: accountsPeriod.monthsCount,
  };
}

/**
 * Generates the pre-filled covering email text (Subject + Body) for a CP204 / CP204A reminder.
 */
export function buildCp204ReminderEmailText(ctx: Cp204ReminderContext): {
  subject: string;
  body: string;
  fullCopyText: string;
} {
  const rmFmt = (n: number) =>
    `RM ${n.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const greetingName = ctx.contactPerson || 'Sir / Madam';
  const basisRange = `${formatIsoDateLong(ctx.basisPeriodStart)} to ${formatIsoDateLong(
    ctx.basisPeriodEnd
  )}`;
  const dueDateLong = formatIsoDateLong(ctx.activeDueDate);
  const replyByLong = formatIsoDateLong(ctx.replyDeadlineIso);

  const isInitial = ctx.reminderType === 'initial';
  const revLabel =
    ctx.reminderType === 'rev6'
      ? '6th Month'
      : ctx.reminderType === 'rev9'
      ? '9th Month'
      : '11th Month';

  const subject = isInitial
    ? `${ctx.clientName} — Reminder: Submission of Form CP204 (Estimate of Tax Payable) for YA ${ctx.ya} [Ref: ${ctx.ourRef}]`
    : `${ctx.clientName} — Reminder: ${revLabel} Revision of Form CP204A for YA ${ctx.ya} [Ref: ${ctx.ourRef}]`;

  const bodyLines: string[] = [
    `Dear ${greetingName},`,
    '',
    `Our Ref: ${ctx.ourRef}`,
    `Company: ${ctx.clientName} (SSM No.: ${ctx.ssmNo} | Tax File No.: ${ctx.tinNo})`,
    `Year of Assessment: YA ${ctx.ya} (Basis Period: ${basisRange})`,
    '',
  ];

  if (isInitial) {
    bodyLines.push(
      `Please be reminded that the submission of Form CP204 (Estimate of Tax Payable) for Year of Assessment ${ctx.ya} is due to the Inland Revenue Board of Malaysia (LHDN) on or before ${dueDateLong}.`,
      ''
    );
    if (ctx.priorYaEstimate !== null && ctx.priorYaMinimum85 !== null) {
      bodyLines.push(
        `For your reference:`,
        `• Prior YA (${ctx.priorYa}) Estimate / Revised Estimate: ${rmFmt(ctx.priorYaEstimate)}`,
        `• Statutory 85% Minimum Estimate (s.107C(3) ITA 1967): ${rmFmt(ctx.priorYaMinimum85)}`,
        ''
      );
    } else {
      bodyLines.push(
        `Note: Under Section 107C(3) of the Income Tax Act 1967, the tax estimate for YA ${ctx.ya} shall not be less than 85% of the revised estimate (or original estimate, if no revision) for YA ${ctx.priorYa}, unless statutory SME exemption applies.`,
        ''
      );
    }
    bodyLines.push(
      `Kindly review the attached formal letter and revert with your confirmed estimated tax payable for YA ${ctx.ya} on or before ${replyByLong} to enable us to complete the e-CP204 submission before the statutory deadline.`
    );
  } else {
    const accountsRange = `${formatIsoDateLong(ctx.accountsPeriodStart)} to ${formatIsoDateLong(
      ctx.accountsPeriodEnd
    )}`;
    bodyLines.push(
      `Please be reminded that the ${revLabel} revision window for Form CP204A (Revision of Estimate of Tax Payable) for Year of Assessment ${ctx.ya} closes on ${dueDateLong}.`,
      '',
      `For your reference:`,
      `• Current Effective Tax Estimate (YA ${ctx.ya}): ${rmFmt(ctx.currentEstimatedTax)}`,
      `• Statutory Revision Deadlines: 6th Month (${formatIsoDateLong(
        ctx.rev6DueDate
      )}) | 9th Month (${formatIsoDateLong(ctx.rev9DueDate)}) | 11th Month (${formatIsoDateLong(
        ctx.rev11DueDate
      )})`,
      `• Management Accounts / P&L & Fixed Asset Listing Period Required: ${accountsRange} (${ctx.accountsMonthsCount} months actual) together with projected results up to ${formatIsoDateLong(
        ctx.basisPeriodEnd
      )}`,
      '',
      `Kindly forward the above management Profit & Loss statement and Fixed Asset listing (additions/disposals) and confirm whether a revision is required on or before ${replyByLong}.`
    );
  }

  bodyLines.push(
    '',
    `Please note that under Section 107C(9)/(10) of the Income Tax Act 1967, where the actual tax payable exceeds the estimated/revised tax payable by more than 30%, a 10% tax increase will be imposed on the difference exceeding 30% of the actual tax payable.`,
    '',
    `Should you have any queries, please do not hesitate to contact us.`,
    '',
    `Best regards,`,
    `Tax Compliance Team (${ctx.pic || 'Tax Department'})`,
    `Wang & Partners PLT`
  );

  const body = bodyLines.join('\n');
  const headerLines: string[] = [];
  if (ctx.clientEmail) headerLines.push(`To: ${ctx.clientEmail}`);
  if (ctx.clientCcEmail) headerLines.push(`CC: ${ctx.clientCcEmail}`);
  headerLines.push(`Subject: ${subject}`, '');

  return {
    subject,
    body,
    fullCopyText: `${headerLines.join('\n')}${body}`,
  };
}

