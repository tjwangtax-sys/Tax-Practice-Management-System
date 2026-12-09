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

// =============================================================================
// Versioned CP204 / CP204A Reminder Letter & Email Template Configuration
// =============================================================================
export interface Cp204SignBackOptionTemplate {
  en: string;
  zh?: string;
  highlight?: boolean;
}

export interface Cp204ReminderTypeTemplate {
  coverTitle: string;
  salutation: string;
  paragraphs: string[];
  bulletPoints: string[];
  penaltyTitle: string;
  penaltyText: string;
  closingSalutation: string;
  firmSignoff: string;
  picSignoff: string;
  enclosureNote: string;
  signBackToFirm: string;
  signBackToSub: string;
  signBackSubjectLines: string[];
  signBackIntro: string;
  signBackOptions: Cp204SignBackOptionTemplate[];
  signBackFooterTitle: string;
  signBackFooterNote: string;
  signBackFooterNoteZh?: string;
  signBackOnBehalf: string;
  signBackSignatureCaption: string;
  emailSubject: string;
  emailBody: string;
}

export interface Cp204ReminderTemplateConfig {
  schemaVersion: 1;
  version: string;
  updatedAt?: string;
  notes?: string;
  letterheadDataUrl?: string | null;
  availablePlaceholders?: string[];
  templates: Record<Cp204ReminderType, Cp204ReminderTypeTemplate>;
}

export const CP204_TEMPLATE_PLACEHOLDERS: string[] = [
  '{{clientName}}',
  '{{clientCode}}',
  '{{ssmNo}}',
  '{{tinNo}}',
  '{{ourRef}}',
  '{{letterDate}}',
  '{{ya}}',
  '{{fye}}',
  '{{basisPeriodStart}}',
  '{{basisPeriodEnd}}',
  '{{statutoryCp204DueDate}}',
  '{{replyDeadline15th}}',
  '{{priorYaLabel}}',
  '{{priorYaEstimate}}',
  '{{min85Threshold}}',
  '{{currentEffectiveEstimate}}',
  '{{rev6DueDate}}',
  '{{rev9DueDate}}',
  '{{rev11DueDate}}',
  '{{accountsPeriod}}',
  '{{pic}}',
  '{{contactPerson}}',
  '{{originalEstimate}}',
  '{{accountsMonthsCount}}',
  '{{activeDueDate}}',
];

function buildDefaultCp204aTypeTemplate(
  revType: 'rev6' | 'rev9' | 'rev11'
): Cp204ReminderTypeTemplate {
  const revOrdinal = revType === 'rev6' ? '6TH' : revType === 'rev9' ? '9TH' : '11TH';
  const revTitle =
    revType === 'rev6' ? '6th Month' : revType === 'rev9' ? '9th Month' : '11th Month';
  const activeDueToken =
    revType === 'rev6'
      ? '{{rev6DueDate}}'
      : revType === 'rev9'
      ? '{{rev9DueDate}}'
      : '{{rev11DueDate}}';

  return {
    coverTitle: `RE: REVISION OF ESTIMATE OF TAX PAYABLE (FORM CP204A — ${revOrdinal} MONTH) FOR YEAR OF ASSESSMENT {{ya}}`,
    salutation: 'Dear Sir / Madam,',
    paragraphs: [
      'Pursuant to Section 107C(7) of the Income Tax Act 1967 ("ITA 1967"), a company may revise its Estimate of Tax Payable (Form CP204A) in the 6th month, 9th month, and/or 11th month of the basis period for the Year of Assessment.',
      `As your company is approaching the ${revTitle} CP204A revision deadline (${activeDueToken}), please furnish us with the following documents on or before {{replyDeadline15th}} to evaluate whether an upward or downward revision is required:`,
    ],
    bulletPoints: [
      'Management Profit & Loss Statement for the {{accountsMonthsCount}}-month period from {{accountsPeriod}};',
      'Fixed Asset Listing (additions and disposals with acquisition dates & costs) for the period {{accountsPeriod}}; and',
      'Projected income / profit forecast for the remaining months up to {{basisPeriodEnd}}.',
    ],
    penaltyTitle:
      'Important Statutory Notice — 30% Variance & 10% Tax Increase (Section 107C(9)/(10) ITA 1967)',
    penaltyText:
      'Where the actual tax payable for YA {{ya}} exceeds the estimated or revised tax payable by more than 30%, a 10% tax increase (penalty) will be imposed by LHDN on the difference exceeding 30% of the actual tax payable. Timely review and revision under Form CP204A helps mitigate exposure to underestimate penalties.',
    closingSalutation: 'Yours faithfully,',
    firmSignoff: 'For and on behalf of WANG & PARTNERS PLT',
    picSignoff: 'Tax Compliance Team (PIC: {{pic}})',
    enclosureNote:
      'Encl.: Client Sign-Back / Confirmation Sheet (Page 2) — kindly complete, sign, and return on or before {{replyDeadline15th}}.',
    signBackToFirm: 'WANG & PARTNERS PLT',
    signBackToSub: 'Tax Compliance Division',
    signBackSubjectLines: [
      'Submission of Variation of Estimates - CP204A',
      'Year of Assessment {{ya}} (Financial Year Ending {{fye}})',
    ],
    signBackIntro:
      'We confirm our instruction to Wang & Partners PLT regarding the variation of estimated tax payable (Form CP204A) for YA {{ya}} (Current Effective Estimate: {{currentEffectiveEstimate}}). Please tick (✓) the applicable option below and return on or before {{replyDeadline15th}}:',
    signBackOptions: [
      {
        en: '6th Month Instalment Revision (Statutory Due: {{rev6DueDate}}) — Revise our estimated tax payable for YA {{ya}} to: RM ___________________________',
        highlight: revType === 'rev6',
      },
      {
        en: '9th Month Instalment Revision (Statutory Due: {{rev9DueDate}}) — Revise our estimated tax payable for YA {{ya}} to: RM ___________________________',
        highlight: revType === 'rev9',
      },
      {
        en: '11th Month Instalment Revision (Statutory Due: {{rev11DueDate}}) — Revise our estimated tax payable for YA {{ya}} to: RM ___________________________',
        highlight: revType === 'rev11',
      },
      {
        en: 'No amendments are required — Maintain current effective estimate of {{currentEffectiveEstimate}} for YA {{ya}}.',
        highlight: false,
      },
    ],
    signBackFooterTitle:
      'Important Statutory Notice — 30% Variance & 10% Tax Increase (Section 107C(9)/(10) ITA 1967)',
    signBackFooterNote:
      'Where the actual tax payable for YA {{ya}} exceeds the estimated or revised tax payable by more than 30%, a 10% tax increase (penalty) will be imposed by LHDN on the difference exceeding 30% of the actual tax payable.',
    signBackFooterNoteZh: '',
    signBackOnBehalf: 'For and on behalf of the Company,',
    signBackSignatureCaption: 'Authorised Signatory & Company Stamp',
    emailSubject: `{{clientName}} — Reminder: ${revTitle} Revision of Form CP204A for YA {{ya}} [Ref: {{ourRef}}]`,
    emailBody: [
      'Dear {{contactPerson}},',
      '',
      'Our Ref: {{ourRef}}',
      'Company: {{clientName}} (SSM No.: {{ssmNo}} | Tax File No.: {{tinNo}})',
      'Year of Assessment: YA {{ya}} (Basis Period: {{basisPeriodStart}} to {{basisPeriodEnd}})',
      '',
      `Please be reminded that the ${revTitle} revision window for Form CP204A (Revision of Estimate of Tax Payable) for Year of Assessment {{ya}} closes on ${activeDueToken}.`,
      '',
      'For your reference:',
      '• Current Effective Tax Estimate (YA {{ya}}): {{currentEffectiveEstimate}}',
      '• Statutory Revision Deadlines: 6th Month ({{rev6DueDate}}) | 9th Month ({{rev9DueDate}}) | 11th Month ({{rev11DueDate}})',
      '• Management Accounts / P&L & Fixed Asset Listing Period Required: {{accountsPeriod}} ({{accountsMonthsCount}} months actual) together with projected results up to {{basisPeriodEnd}}',
      '',
      'Kindly forward the above management Profit & Loss statement and Fixed Asset listing (additions/disposals) and confirm whether a revision is required on or before {{replyDeadline15th}}.',
      '',
      'Please note that under Section 107C(9)/(10) of the Income Tax Act 1967, where the actual tax payable exceeds the estimated/revised tax payable by more than 30%, a 10% tax increase will be imposed on the difference exceeding 30% of the actual tax payable.',
      '',
      'Should you have any queries, please do not hesitate to contact us.',
      '',
      'Best regards,',
      'Tax Compliance Team ({{pic}})',
      'Wang & Partners PLT',
    ].join('\n'),
  };
}

export const DEFAULT_CP204_REMINDER_TEMPLATE_CONFIG: Cp204ReminderTemplateConfig = {
  schemaVersion: 1,
  version: 'v2026-12',
  updatedAt: '2026-12-01',
  notes: 'Wang & Partners PLT standard CP204 / CP204A reminder letter & covering email template.',
  letterheadDataUrl: null,
  availablePlaceholders: CP204_TEMPLATE_PLACEHOLDERS,
  templates: {
    initial: {
      coverTitle:
        'RE: SUBMISSION OF ESTIMATE OF TAX PAYABLE (FORM CP204) FOR YEAR OF ASSESSMENT {{ya}}',
      salutation: 'Dear Sir / Madam,',
      paragraphs: [
        'Pursuant to Section 107C(2) of the Income Tax Act 1967 ("ITA 1967"), every company is required to submit its Estimate of Tax Payable (Form CP204) via e-Filing to the Inland Revenue Board of Malaysia (LHDN) not later than 30 days before the beginning of the basis period for a Year of Assessment.',
        'Under Section 107C(3) of the ITA 1967, the estimate of tax payable for YA {{ya}} shall not be less than 85% of the revised estimate (or original estimate if no revision was made) of tax payable for the immediately preceding Year of Assessment ({{priorYaLabel}}), unless the company qualifies for statutory SME exemption for newly commenced operations.',
        'To enable us to prepare and submit Form CP204 before the statutory deadline of {{statutoryCp204DueDate}}, kindly review the particulars above and return the signed Client Confirmation Sheet (Page 2) on or before {{replyDeadline15th}}.',
      ],
      bulletPoints: [],
      penaltyTitle:
        'Important Statutory Notice — 30% Variance & 10% Tax Increase (Section 107C(9)/(10) ITA 1967)',
      penaltyText:
        'Where the actual tax payable for YA {{ya}} exceeds the estimated or revised tax payable by more than 30%, a 10% tax increase (penalty) will be imposed by LHDN on the difference exceeding 30% of the actual tax payable. Timely review and revision under Form CP204A helps mitigate exposure to underestimate penalties.',
      closingSalutation: 'Yours faithfully,',
      firmSignoff: 'For and on behalf of WANG & PARTNERS PLT',
      picSignoff: 'Tax Compliance Team (PIC: {{pic}})',
      enclosureNote:
        'Encl.: Client Sign-Back / Confirmation Sheet (Page 2) — kindly complete, sign, and return on or before {{replyDeadline15th}}.',
      signBackToFirm: 'WANG & PARTNERS PLT',
      signBackToSub: 'Tax Compliance Division',
      signBackSubjectLines: [
        'Submission of Estimate of Tax Payable - CP204',
        'Year of Assessment (YA) {{ya}}',
      ],
      signBackIntro:
        'We confirm our instruction to Wang & Partners PLT to submit Form CP204 for YA {{ya}} based on the option ticked (✓) below (please return on or before {{replyDeadline15th}}):',
      signBackOptions: [
        {
          en: '100% of the prior Year of Assessment ({{priorYaLabel}}) estimate / revised estimate ({{priorYaEstimate}}), i.e. RM ________________________',
          zh: '依照上年度 ({{priorYaLabel}}) 100% 的预估税额 / 修订预估税额',
        },
        {
          en: 'Not less than 85% (≥ 85%) of the prior Year of Assessment ({{priorYaLabel}}) estimate / revised estimate (minimum {{min85Threshold}}), i.e. RM ________________________',
          zh: '不少于上年度 ({{priorYaLabel}}) 预估税额 / 修订预估税额的 85%（≥ 85%）',
        },
        {
          en: 'Higher than the prior Year of Assessment ({{priorYaLabel}}) estimate / revised estimate, i.e. RM ________________________',
          zh: '高于上年度 ({{priorYaLabel}}) 的预估税额 / 修订预估税额',
        },
        {
          en: 'Less than 85% (< 85%) of the prior Year of Assessment ({{priorYaLabel}}) estimate / revised estimate — appeal/application to LHDN with supporting documents (management accounts, financial projection & explanation), i.e. RM ________________________',
          zh: '低于上年度 ({{priorYaLabel}}) 预估税额的 85%（< 85%）— 须向内陆税收局提出上诉/申请并附上证明文件（管理账目、财务预测及原因说明）',
        },
      ],
      signBackFooterTitle:
        'Important Statutory Notice — 30% Variance & 10% Tax Increase (Section 107C(9)/(10) ITA 1967)',
      signBackFooterNote:
        'Where the actual tax payable for YA {{ya}} exceeds the estimated or revised tax payable by more than 30%, a 10% tax increase (penalty) will be imposed by LHDN on the difference exceeding 30% of the actual tax payable.',
      signBackFooterNoteZh:
        '注：根据1967年所得税法令第107C(9)/(10)条文，若实际应缴税额超出预估或修订预估税额超过30%，内陆税收局将对超出实际应缴税额30%的差额征收10%的附加税（罚款）。',
      signBackOnBehalf: 'For and on behalf of the Company,',
      signBackSignatureCaption: 'Authorised Signatory & Company Stamp',
      emailSubject:
        '{{clientName}} — Reminder: Submission of Form CP204 (Estimate of Tax Payable) for YA {{ya}} [Ref: {{ourRef}}]',
      emailBody: [
        'Dear {{contactPerson}},',
        '',
        'Our Ref: {{ourRef}}',
        'Company: {{clientName}} (SSM No.: {{ssmNo}} | Tax File No.: {{tinNo}})',
        'Year of Assessment: YA {{ya}} (Basis Period: {{basisPeriodStart}} to {{basisPeriodEnd}})',
        '',
        'Please be reminded that the submission of Form CP204 (Estimate of Tax Payable) for Year of Assessment {{ya}} is due to the Inland Revenue Board of Malaysia (LHDN) on or before {{statutoryCp204DueDate}}.',
        '',
        'For your reference:',
        '• Prior Year of Assessment ({{priorYaLabel}}) Estimate / Revised Estimate: {{priorYaEstimate}}',
        '• Statutory 85% Minimum Estimate (s.107C(3) ITA 1967): {{min85Threshold}}',
        '',
        'Kindly review the attached formal letter and revert with your signed Client Confirmation Sheet (Page 2) confirming your estimated tax payable for YA {{ya}} on or before {{replyDeadline15th}} to enable us to complete the e-CP204 submission before the statutory deadline.',
        '',
        'Please note that under Section 107C(9)/(10) of the Income Tax Act 1967, where the actual tax payable exceeds the estimated/revised tax payable by more than 30%, a 10% tax increase will be imposed on the difference exceeding 30% of the actual tax payable.',
        '',
        'Should you have any queries, please do not hesitate to contact us.',
        '',
        'Best regards,',
        'Tax Compliance Team ({{pic}})',
        'Wang & Partners PLT',
      ].join('\n'),
    },
    rev6: buildDefaultCp204aTypeTemplate('rev6'),
    rev9: buildDefaultCp204aTypeTemplate('rev9'),
    rev11: buildDefaultCp204aTypeTemplate('rev11'),
  },
};

export function cloneDefaultCp204TemplateConfig(): Cp204ReminderTemplateConfig {
  return JSON.parse(
    JSON.stringify(DEFAULT_CP204_REMINDER_TEMPLATE_CONFIG)
  ) as Cp204ReminderTemplateConfig;
}

/**
 * Builds the complete placeholder lookup map for a CP204 / CP204A reminder context.
 */
export function buildCp204PlaceholderMap(ctx: Cp204ReminderContext): Record<string, string> {
  const rmFmt = (n: number) =>
    `RM ${n.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const fyeLong = ctx.basisPeriodEnd
    ? formatIsoDateLong(ctx.basisPeriodEnd)
    : ctx.record.fye || ctx.client?.fye || '—';
  const priorYaLabel = /^\d{4}$/.test(ctx.priorYa) ? `YA ${ctx.priorYa}` : ctx.priorYa || 'Prior YA';
  const accountsPeriod =
    ctx.accountsPeriodStart && ctx.accountsPeriodEnd
      ? `${formatIsoDateLong(ctx.accountsPeriodStart)} to ${formatIsoDateLong(
          ctx.accountsPeriodEnd
        )}`
      : '—';

  return {
    clientName: ctx.clientName,
    clientNameUpper: ctx.clientName.toUpperCase(),
    clientCode: ctx.clientCode,
    ssmNo: ctx.ssmNo,
    tinNo: ctx.tinNo,
    ourRef: ctx.ourRef,
    letterDate: formatIsoDateLong(ctx.letterDateIso),
    ya: ctx.ya,
    fye: fyeLong,
    basisPeriodStart: formatIsoDateLong(ctx.basisPeriodStart),
    basisPeriodEnd: formatIsoDateLong(ctx.basisPeriodEnd),
    statutoryCp204DueDate: formatIsoDateLong(ctx.statutoryCp204DueDate),
    replyDeadline15th: formatIsoDateLong(ctx.replyDeadlineIso),
    priorYaLabel,
    priorYaEstimate:
      ctx.priorYaEstimate !== null
        ? rmFmt(ctx.priorYaEstimate)
        : 'N/A (No prior YA CP204 record)',
    min85Threshold:
      ctx.priorYaMinimum85 !== null
        ? rmFmt(ctx.priorYaMinimum85)
        : 'Subject to SME exemption / prior YA assessment',
    currentEffectiveEstimate: rmFmt(ctx.currentEstimatedTax),
    originalEstimate: rmFmt(ctx.originalEstimatedTax),
    rev6DueDate: formatIsoDateLong(ctx.rev6DueDate),
    rev9DueDate: formatIsoDateLong(ctx.rev9DueDate),
    rev11DueDate: formatIsoDateLong(ctx.rev11DueDate),
    activeDueDate: formatIsoDateLong(ctx.activeDueDate),
    accountsPeriod,
    accountsMonthsCount: String(ctx.accountsMonthsCount),
    pic: ctx.pic || 'Tax Department',
    contactPerson: ctx.contactPerson || 'Sir / Madam',
  };
}

/**
 * Replaces `{{placeholder}}` tokens in a template string with resolved values.
 */
export function interpolateCp204Template(
  template: string,
  vars: Record<string, string>
): string {
  if (!template) return '';
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, key: string) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : match
  );
}

function normalizeStringField(val: unknown, fallback: string, maxLen = 4000): string {
  if (typeof val !== 'string') return fallback;
  return val.slice(0, maxLen);
}

function normalizeStringArrayField(val: unknown, fallback: string[], maxItems = 24): string[] {
  if (!Array.isArray(val)) return [...fallback];
  return val
    .filter((item): item is string => typeof item === 'string')
    .slice(0, maxItems)
    .map((s) => s.slice(0, 2000));
}

function normalizeSignBackOptionsField(
  val: unknown,
  fallback: Cp204SignBackOptionTemplate[]
): Cp204SignBackOptionTemplate[] {
  if (!Array.isArray(val)) return fallback.map((o) => ({ ...o }));
  const cleaned: Cp204SignBackOptionTemplate[] = [];
  for (const item of val.slice(0, 12)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    if (typeof obj.en !== 'string' || !obj.en.trim()) continue;
    cleaned.push({
      en: obj.en.slice(0, 1000),
      zh: typeof obj.zh === 'string' && obj.zh.trim() ? obj.zh.slice(0, 1000) : undefined,
      highlight: Boolean(obj.highlight),
    });
  }
  return cleaned.length > 0 ? cleaned : fallback.map((o) => ({ ...o }));
}

function normalizeSingleTypeTemplate(
  raw: unknown,
  fallback: Cp204ReminderTypeTemplate
): Cp204ReminderTypeTemplate {
  if (!raw || typeof raw !== 'object') {
    return JSON.parse(JSON.stringify(fallback)) as Cp204ReminderTypeTemplate;
  }
  const obj = raw as Record<string, unknown>;
  return {
    coverTitle: normalizeStringField(obj.coverTitle, fallback.coverTitle, 500),
    salutation: normalizeStringField(obj.salutation, fallback.salutation, 200),
    paragraphs: normalizeStringArrayField(obj.paragraphs, fallback.paragraphs),
    bulletPoints: normalizeStringArrayField(obj.bulletPoints, fallback.bulletPoints),
    penaltyTitle: normalizeStringField(obj.penaltyTitle, fallback.penaltyTitle, 400),
    penaltyText: normalizeStringField(obj.penaltyText, fallback.penaltyText, 2000),
    closingSalutation: normalizeStringField(obj.closingSalutation, fallback.closingSalutation, 200),
    firmSignoff: normalizeStringField(obj.firmSignoff, fallback.firmSignoff, 300),
    picSignoff: normalizeStringField(obj.picSignoff, fallback.picSignoff, 300),
    enclosureNote: normalizeStringField(obj.enclosureNote, fallback.enclosureNote, 600),
    signBackToFirm: normalizeStringField(obj.signBackToFirm, fallback.signBackToFirm, 300),
    signBackToSub: normalizeStringField(obj.signBackToSub, fallback.signBackToSub, 300),
    signBackSubjectLines: normalizeStringArrayField(
      obj.signBackSubjectLines,
      fallback.signBackSubjectLines,
      6
    ),
    signBackIntro: normalizeStringField(obj.signBackIntro, fallback.signBackIntro, 1500),
    signBackOptions: normalizeSignBackOptionsField(obj.signBackOptions, fallback.signBackOptions),
    signBackFooterTitle: normalizeStringField(
      obj.signBackFooterTitle,
      fallback.signBackFooterTitle,
      400
    ),
    signBackFooterNote: normalizeStringField(
      obj.signBackFooterNote,
      fallback.signBackFooterNote,
      2000
    ),
    signBackFooterNoteZh:
      typeof obj.signBackFooterNoteZh === 'string'
        ? obj.signBackFooterNoteZh.slice(0, 1500)
        : fallback.signBackFooterNoteZh || '',
    signBackOnBehalf: normalizeStringField(obj.signBackOnBehalf, fallback.signBackOnBehalf, 250),
    signBackSignatureCaption: normalizeStringField(
      obj.signBackSignatureCaption,
      fallback.signBackSignatureCaption,
      250
    ),
    emailSubject: normalizeStringField(obj.emailSubject, fallback.emailSubject, 500),
    emailBody: normalizeStringField(obj.emailBody, fallback.emailBody, 8000),
  };
}

/**
 * Validates and normalizes an uploaded CP204 reminder template JSON payload, merging any
 * omitted sections/fields safely with the built-in default template.
 */
export function parseAndValidateCp204TemplateConfig(raw: unknown): {
  config?: Cp204ReminderTemplateConfig;
  error?: string;
} {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { error: 'Template JSON must be an object with "version" and "templates".' };
  }
  const obj = raw as Record<string, unknown>;
  const versionRaw = typeof obj.version === 'string' ? obj.version.trim() : '';
  if (!versionRaw) {
    return { error: 'Template JSON is missing a non-empty "version" label (e.g. "v2027-01").' };
  }

  const rawTemplates = obj.templates;
  if (!rawTemplates || typeof rawTemplates !== 'object' || Array.isArray(rawTemplates)) {
    return {
      error:
        'Template JSON must include a "templates" object containing initial, rev6, rev9, and/or rev11 sections.',
    };
  }
  const tMap = rawTemplates as Record<string, unknown>;
  const hasAnySection = (['initial', 'rev6', 'rev9', 'rev11'] as Cp204ReminderType[]).some(
    (k) => tMap[k] && typeof tMap[k] === 'object'
  );
  if (!hasAnySection) {
    return {
      error:
        'Template JSON "templates" must define at least one of: initial, rev6, rev9, or rev11.',
    };
  }

  let letterheadDataUrl: string | null = null;
  if (obj.letterheadDataUrl !== undefined && obj.letterheadDataUrl !== null && obj.letterheadDataUrl !== '') {
    if (typeof obj.letterheadDataUrl !== 'string' || !obj.letterheadDataUrl.startsWith('data:image/')) {
      return {
        error: 'Optional "letterheadDataUrl" must be a valid image Data URL (data:image/...) or null.',
      };
    }
    letterheadDataUrl = obj.letterheadDataUrl;
  }

  const defaults = DEFAULT_CP204_REMINDER_TEMPLATE_CONFIG;
  const config: Cp204ReminderTemplateConfig = {
    schemaVersion: 1,
    version: versionRaw.slice(0, 40),
    updatedAt:
      typeof obj.updatedAt === 'string' && obj.updatedAt.trim()
        ? obj.updatedAt.trim().slice(0, 32)
        : new Date().toISOString().slice(0, 10),
    notes: typeof obj.notes === 'string' ? obj.notes.trim().slice(0, 500) : undefined,
    letterheadDataUrl,
    availablePlaceholders: CP204_TEMPLATE_PLACEHOLDERS,
    templates: {
      initial: normalizeSingleTypeTemplate(tMap.initial, defaults.templates.initial),
      rev6: normalizeSingleTypeTemplate(tMap.rev6, defaults.templates.rev6),
      rev9: normalizeSingleTypeTemplate(tMap.rev9, defaults.templates.rev9),
      rev11: normalizeSingleTypeTemplate(tMap.rev11, defaults.templates.rev11),
    },
  };

  return { config };
}

/**
 * Generates the pre-filled covering email text (Subject + Body) for a CP204 / CP204A reminder
 * using the active versioned template configuration.
 */
export function buildCp204ReminderEmailText(
  ctx: Cp204ReminderContext,
  templateConfig: Cp204ReminderTemplateConfig = DEFAULT_CP204_REMINDER_TEMPLATE_CONFIG
): {
  subject: string;
  body: string;
  fullCopyText: string;
} {
  const vars = buildCp204PlaceholderMap(ctx);
  const tpl =
    templateConfig.templates?.[ctx.reminderType] ||
    DEFAULT_CP204_REMINDER_TEMPLATE_CONFIG.templates[ctx.reminderType];

  const subject = interpolateCp204Template(tpl.emailSubject, vars);
  const body = interpolateCp204Template(tpl.emailBody, vars);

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


