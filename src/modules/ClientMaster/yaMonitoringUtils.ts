import {
  ClientRecord,
  Cp204Record,
  TaxJob,
  TaxPaymentRecord,
  YaMonitoringItem,
  formatCurrencyRM,
  safeNum,
} from '../../types/tpms';
import {
  DeadlineStage,
  analyzeJobDeadlines,
  extractYaYear,
  formatDateDDMMYYYY,
  formatOverdueLabel,
  getDeadlineStageBadge,
  getOverdueDays,
  isIndividualCp500Job,
  isIsoDateString,
  normalizeClientIdKey,
} from '../../lib/jobUtils';
import {
  computeCp204CurrentEstimatedTax,
  getCp204InstalmentCountForYa,
  isEffectiveRevisionStatus,
  normalizeCp204Instalments,
  normalizeCp204Revisions,
} from '../CP204/cp204Utils';
import { printHtml } from '../../lib/exportUtils';

export interface YaPaymentSummary {
  instalmentsPaidTotal: number;
  instalmentsVerifiedCount: number;
  instalmentsTotalCount: number;
  instalmentsSelfPayCount: number;
  latestInstalmentPaymentDate: string;
  latestInstalmentPaymentRef: string;
  balanceTaxPaidTotal: number;
  balanceTaxDueTotal: number;
  balanceTaxPaymentDate: string;
  balanceTaxPaymentRef: string;
  balanceTaxVerified: boolean;
  balanceTaxSelfPayment: boolean;
  hasBalanceTaxPaymentRecord: boolean;
  hasAnyPaymentActivity: boolean;
}

export interface ConsolidatedYaRow {
  rowKey: string;
  ya: string;
  yaSortNum: number;
  yaSequence: string;
  source: 'Linked' | 'Manual / Prior Agent';
  hasLinkedRecords: boolean;
  manualItem?: YaMonitoringItem;
  // Form C / Corporate (or Individual) pillar
  formType: string;
  finalDeadline: string;
  deadlineStage: DeadlineStage | null;
  overdueDays: number;
  formCSubmittedDate: string;
  formCStatus: string;
  mitrsStatus: string;
  jobStatus: string;
  // CP204 / CP204A (Corporate) or CP500 / CP502 (Individual) pillar
  cp204Mode: 'amount' | 'sme-exempt' | 'na';
  cp204Estimate: number | null;
  cp204Label: string; // e.g., "Original CP204", "CP204A (9th Mth)", "Original CP500", "CP502 Revised (30 Jun)"
  cp204Status: string;
  cp500Original?: number | null;
  cp502Revised?: number | null;
  cp502SubmissionDate?: string;
  // Balance Tax & Section 107C / 107B variance check
  totalTax: number | null;
  cp204Payment: number | null;
  underEstimatePenalty: number | null;
  finalTaxPayable: number | null;
  hasSection107CVariance: boolean;
  variancePct: number | null;
  // Auto-linked Tax Payments summary (Instalments & Balance Tax)
  paymentSummary: YaPaymentSummary;
  cp204PaymentFromLiveSync?: boolean;
  // Form E pillar
  formEStatus: string;
  formESubmissionDate: string;
  hasFormE: boolean;
  // Combined notes
  remarks: string;
}

export interface ClientPrintSummary {
  clientId: string;
  clientName: string;
  category?: ClientRecord['category'];
  tin: string;
  companyNo: string;
  fye: string;
  smeStatus: string;
  taxPic: string;
  clientStatus: string;
}

export function normalizeYaKey(raw?: string | null): string {
  const s = (raw ?? '').trim();
  if (!s) return '';
  const yr = extractYaYear(s);
  return yr !== null ? String(yr) : s;
}

function parseOptionalMoney(raw?: string | number | null): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  const cleaned = raw.replace(/[^0-9.-]/g, '').trim();
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function createEmptyPaymentSummary(): YaPaymentSummary {
  return {
    instalmentsPaidTotal: 0,
    instalmentsVerifiedCount: 0,
    instalmentsTotalCount: 0,
    instalmentsSelfPayCount: 0,
    latestInstalmentPaymentDate: '',
    latestInstalmentPaymentRef: '',
    balanceTaxPaidTotal: 0,
    balanceTaxDueTotal: 0,
    balanceTaxPaymentDate: '',
    balanceTaxPaymentRef: '',
    balanceTaxVerified: false,
    balanceTaxSelfPayment: false,
    hasBalanceTaxPaymentRecord: false,
    hasAnyPaymentActivity: false,
  };
}

function extractInstalmentNoFromRef(ref?: string): number | null {
  if (!ref) return null;
  const m =
    /#0*(\d{1,2})(?:\s*\/\s*\d{1,2})?/i.exec(ref) ||
    /instalment\s*(?:no\.?\s*)?0*(\d{1,2})/i.exec(ref);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n >= 1 && n <= 36 ? n : null;
}

function isTaxPaymentVerifiedRecord(p?: TaxPaymentRecord | null): boolean {
  if (!p) return false;
  return p.verificationStatus === 'Verified' || p.followUpStatus === 'Verified Paid';
}

function isBalanceTaxPaymentRecord(p: TaxPaymentRecord): boolean {
  if (
    p.paymentType === 'Form C Balance Tax' ||
    p.paymentType === 'Form C Balance' ||
    p.paymentType === 'Final Tax'
  ) {
    return true;
  }
  if (p.paymentType === 'Other Tax Payment') {
    const hay = `${p.referenceCaseNo || ''} ${p.remarks || ''}`.toLowerCase();
    return /\b(balance\s*tax|form\s*(?:b|be|c|m)\b|final\s*tax)/i.test(hay);
  }
  return false;
}

function getLatestApprovedRevisionLabel(rec: Cp204Record): string {
  const revs = normalizeCp204Revisions(rec.revisions);
  const effectiveRevs = revs
    .filter((r) => isEffectiveRevisionStatus(r.reviewStatus))
    .sort((a, b) => Number(b.revisionMonth) - Number(a.revisionMonth));
  if (effectiveRevs.length > 0) {
    const m = effectiveRevs[0].revisionMonth;
    const suffix = m === '6' ? '6th' : m === '9' ? '9th' : '11th';
    return `CP204A (${suffix} Mth)`;
  }
  return 'Original CP204';
}

function isSmeExemptText(text: string): boolean {
  const norm = text.toLowerCase();
  return (
    norm.includes('sme exempt') ||
    norm.includes('sme 2-yr exempt') ||
    norm.includes('sme 2 yr exempt') ||
    norm.includes('sme 2-year exempt') ||
    norm.includes('exempt (sme)')
  );
}

function isFormEJob(j: TaxJob): boolean {
  return j.module === 'Form E' || j.jobType === 'Form E';
}

function isPrimaryReturnJob(j: TaxJob, category: ClientRecord['category']): boolean {
  if (isIndividualCp500Job(j)) {
    return false;
  }
  if (j.module === 'Corporate' || j.jobType === 'Form C' || j.jobType === 'MITRS') {
    return true;
  }
  if (
    category === 'Individual' &&
    (j.module === 'Individual' ||
      ['Form B', 'Form BE', 'Form M', 'Form MT', 'Form TP', 'Form TF', 'Form P'].includes(
        j.jobType || ''
      ))
  ) {
    return true;
  }
  return false;
}

function pickLatestJobByUpdated(candidates: TaxJob[]): TaxJob | undefined {
  if (candidates.length === 0) return undefined;
  return [...candidates].sort((a, b) => {
    const aSub =
      (a.submissionStatus || a.status || '').toLowerCase().includes('submit') ||
      (a.status || '').toLowerCase() === 'completed'
        ? 1
        : 0;
    const bSub =
      (b.submissionStatus || b.status || '').toLowerCase().includes('submit') ||
      (b.status || '').toLowerCase() === 'completed'
        ? 1
        : 0;
    if (aSub !== bSub) return bSub - aSub;
    const aSec = a.updatedAt?.seconds ?? a.createdAt?.seconds ?? 0;
    const bSec = b.updatedAt?.seconds ?? b.createdAt?.seconds ?? 0;
    return bSec - aSec;
  })[0];
}

function extractCp500JobAmount(job?: TaxJob): number | null {
  if (!job) return null;
  const candidates = [
    job.totalTax,
    job.finalTaxPayable,
    job.taxPayable,
    job.amountDue,
    job.cp204Estimate,
  ];
  for (const raw of candidates) {
    if (raw !== undefined && raw !== null && Number.isFinite(Number(raw)) && Number(raw) > 0) {
      return Number(raw);
    }
  }
  return null;
}

function pickBestPrimaryJob(candidates: TaxJob[]): TaxJob | undefined {
  if (candidates.length === 0) return undefined;
  return [...candidates].sort((a, b) => {
    // Prefer Form C over MITRS-only stub
    const aIsFormC = a.jobType === 'Form C' ? 1 : 0;
    const bIsFormC = b.jobType === 'Form C' ? 1 : 0;
    if (aIsFormC !== bIsFormC) return bIsFormC - aIsFormC;
    const aDone = a.status === 'Completed' ? 1 : 0;
    const bDone = b.status === 'Completed' ? 1 : 0;
    if (aDone !== bDone) return bDone - aDone;
    const aSec = a.updatedAt?.seconds ?? a.createdAt?.seconds ?? 0;
    const bSec = b.updatedAt?.seconds ?? b.createdAt?.seconds ?? 0;
    return bSec - aSec;
  })[0];
}

function pickBestFormEJob(candidates: TaxJob[]): TaxJob | undefined {
  if (candidates.length === 0) return undefined;
  return [...candidates].sort((a, b) => {
    const aSub =
      (a.formEStatus || a.submissionStatus || a.status || '').toLowerCase().includes('submit') ||
      (a.status || '').toLowerCase() === 'completed'
        ? 1
        : 0;
    const bSub =
      (b.formEStatus || b.submissionStatus || b.status || '').toLowerCase().includes('submit') ||
      (b.status || '').toLowerCase() === 'completed'
        ? 1
        : 0;
    if (aSub !== bSub) return bSub - aSub;
    const aSec = a.updatedAt?.seconds ?? a.createdAt?.seconds ?? 0;
    const bSec = b.updatedAt?.seconds ?? b.createdAt?.seconds ?? 0;
    return bSec - aSec;
  })[0];
}

export function buildConsolidatedYaSchedule(params: {
  clientDocId?: string;
  clientId: string;
  category: ClientRecord['category'];
  fye: string;
  smeStatus: string;
  firstYa: string;
  secondYa: string;
  manualItems: YaMonitoringItem[];
  jobs: TaxJob[];
  cp204Records: Cp204Record[];
  taxPayments?: TaxPaymentRecord[];
}): ConsolidatedYaRow[] {
  const {
    clientDocId,
    clientId,
    category,
    fye,
    smeStatus,
    firstYa,
    secondYa,
    manualItems,
    jobs,
    cp204Records,
    taxPayments = [],
  } = params;

  const isIndividual = category === 'Individual';
  const normClientId = normalizeClientIdKey(clientId);
  const firstYaKey = normalizeYaKey(firstYa);
  const secondYaKey = normalizeYaKey(secondYa);
  const isSmeClient = (smeStatus || '').trim().toLowerCase() === 'sme';
  const todayIso = new Date().toISOString().slice(0, 10);

  const jobMatchesClient = (j: TaxJob): boolean => {
    if (clientDocId && j.clientDocId && j.clientDocId === clientDocId) return true;
    if (normClientId && normalizeClientIdKey(j.clientId) === normClientId) return true;
    return false;
  };

  const cp204MatchesClient = (r: Cp204Record): boolean => {
    if (!normClientId) return false;
    return normalizeClientIdKey(r.clientId) === normClientId;
  };

  const taxPaymentMatchesClient = (p: TaxPaymentRecord): boolean => {
    if (!normClientId) return false;
    return normalizeClientIdKey(p.clientId) === normClientId;
  };

  // Group live records by normalized YA
  const primaryJobsByYa = new Map<string, TaxJob[]>();
  const formEJobsByYa = new Map<string, TaxJob[]>();
  const cp204JobsByYa = new Map<string, TaxJob>();
  const cp204RecordsByYa = new Map<string, Cp204Record>();
  const cp500JobsByYa = new Map<string, TaxJob[]>();
  const instalmentPaymentsByYa = new Map<string, TaxPaymentRecord[]>();
  const balancePaymentsByYa = new Map<string, TaxPaymentRecord[]>();
  const manualByYa = new Map<string, YaMonitoringItem>();
  const blankYaManuals: YaMonitoringItem[] = [];

  for (const j of jobs) {
    if (!jobMatchesClient(j)) continue;
    const yaKey = normalizeYaKey(j.ya);
    if (!yaKey) continue;

    if (isFormEJob(j)) {
      const list = formEJobsByYa.get(yaKey) ?? [];
      list.push(j);
      formEJobsByYa.set(yaKey, list);
    } else if (isIndividualCp500Job(j)) {
      const list = cp500JobsByYa.get(yaKey) ?? [];
      list.push(j);
      cp500JobsByYa.set(yaKey, list);
    } else if (j.module === 'CP204' || j.jobType === 'CP204' || j.jobType === 'CP204A') {
      if (!cp204JobsByYa.has(yaKey)) cp204JobsByYa.set(yaKey, j);
    } else if (isPrimaryReturnJob(j, category)) {
      const list = primaryJobsByYa.get(yaKey) ?? [];
      list.push(j);
      primaryJobsByYa.set(yaKey, list);
    }
  }

  for (const rec of cp204Records) {
    if (!cp204MatchesClient(rec)) continue;
    const yaKey = normalizeYaKey(rec.ya);
    if (!yaKey) continue;
    const existing = cp204RecordsByYa.get(yaKey);
    if (!existing) {
      cp204RecordsByYa.set(yaKey, rec);
    } else {
      const existingSec = existing.updatedAt?.seconds ?? existing.createdAt?.seconds ?? 0;
      const nextSec = rec.updatedAt?.seconds ?? rec.createdAt?.seconds ?? 0;
      if (nextSec >= existingSec) cp204RecordsByYa.set(yaKey, rec);
    }
  }

  for (const p of taxPayments) {
    if (!taxPaymentMatchesClient(p)) continue;
    const yaKey = normalizeYaKey(p.ya);
    if (!yaKey) continue;
    if (p.paymentType === 'CP204 Instalment' || p.paymentType === 'CP500 Instalment') {
      const list = instalmentPaymentsByYa.get(yaKey) ?? [];
      list.push(p);
      instalmentPaymentsByYa.set(yaKey, list);
    } else if (isBalanceTaxPaymentRecord(p)) {
      const list = balancePaymentsByYa.get(yaKey) ?? [];
      list.push(p);
      balancePaymentsByYa.set(yaKey, list);
    }
  }

  for (const m of manualItems) {
    const yaKey = normalizeYaKey(m.ya);
    if (!yaKey) {
      blankYaManuals.push(m);
    } else if (!manualByYa.has(yaKey)) {
      manualByYa.set(yaKey, m);
    }
  }

  const allYaKeys = new Set<string>([
    ...primaryJobsByYa.keys(),
    ...formEJobsByYa.keys(),
    ...cp204JobsByYa.keys(),
    ...cp204RecordsByYa.keys(),
    ...(isIndividual ? [...cp500JobsByYa.keys()] : []),
    ...instalmentPaymentsByYa.keys(),
    ...balancePaymentsByYa.keys(),
    ...manualByYa.keys(),
  ]);

  const rows: ConsolidatedYaRow[] = [];

  for (const yaKey of allYaKeys) {
    const primaryJob = pickBestPrimaryJob(primaryJobsByYa.get(yaKey) ?? []);
    const formEJob = pickBestFormEJob(formEJobsByYa.get(yaKey) ?? []);
    const cp204Rec = cp204RecordsByYa.get(yaKey);
    const cp204Job = cp204JobsByYa.get(yaKey);
    const cp500Jobs = isIndividual ? cp500JobsByYa.get(yaKey) ?? [] : [];
    const yaInstalmentPayments = instalmentPaymentsByYa.get(yaKey) ?? [];
    const cp500Payments = isIndividual
      ? yaInstalmentPayments.filter((p) => p.paymentType === 'CP500 Instalment')
      : [];
    const yaBalancePayments = balancePaymentsByYa.get(yaKey) ?? [];
    const manual = manualByYa.get(yaKey);

    const hasLinkedRecords = Boolean(
      primaryJob ||
        formEJob ||
        cp204Rec ||
        cp204Job ||
        yaInstalmentPayments.length > 0 ||
        yaBalancePayments.length > 0 ||
        (isIndividual && cp500Jobs.length > 0)
    );
    const source: 'Linked' | 'Manual / Prior Agent' = hasLinkedRecords
      ? 'Linked'
      : 'Manual / Prior Agent';

    // YA Sequence
    let yaSequence = (primaryJob?.yaSequence || manual?.yaSequence || '').trim();
    if (!yaSequence && !isIndividual) {
      if (firstYaKey && yaKey === firstYaKey) yaSequence = '1st';
      else if (secondYaKey && yaKey === secondYaKey) yaSequence = '2nd';
    }

    // Form C & MITRS
    let finalDeadline = '';
    let deadlineStage: DeadlineStage | null = null;
    let overdueDays = 0;
    let formCSubmittedDate = '';
    let formCStatus = '';
    let mitrsStatus = '';
    let jobStatus = '';
    let formType = category === 'Individual' ? 'Form B' : 'Form C';

    if (primaryJob) {
      const effectiveFye = (primaryJob.fye || primaryJob.companyFye || fye || '').trim();
      const analysis = analyzeJobDeadlines(
        effectiveFye && !primaryJob.fye ? { ...primaryJob, fye: effectiveFye } : primaryJob
      );
      finalDeadline =
        analysis.finalApplicableDeadline ||
        primaryJob.finalApplicableDeadline ||
        primaryJob.dueDate ||
        '';
      deadlineStage = getDeadlineStageBadge(analysis.winningRule);
      overdueDays = getOverdueDays(finalDeadline, primaryJob.status, todayIso);
      formCSubmittedDate =
        primaryJob.formCSubmissionDate || primaryJob.submissionDate || '';
      formCStatus = (primaryJob.formCStatus || primaryJob.submissionStatus || '').trim();
      mitrsStatus = (primaryJob.mitrsStatus || '').trim();
      jobStatus = (primaryJob.status || '').trim();
      formType = primaryJob.jobType || primaryJob.formType || formType;
    } else if (manual) {
      finalDeadline = (manual.filingDueDate || '').trim();
      formCSubmittedDate = (manual.submissionDate || '').trim();
      formCStatus = (manual.yaStatus || '').trim();
      mitrsStatus = (manual.mitrsStatus || '').trim();
      jobStatus = (manual.yaStatus || '').trim();
      formType = manual.formType || formType;
      const statusLower = jobStatus.toLowerCase();
      const isManualClosed =
        statusLower === 'filed' ||
        statusLower === 'submitted' ||
        statusLower === 'completed' ||
        statusLower.includes('exempt');
      if (finalDeadline && !isManualClosed) {
        overdueDays = getOverdueDays(finalDeadline, jobStatus, todayIso);
      }
    }

    // CP204 / CP204A Estimate (Corporate) OR CP500 / CP502 Estimate (Individual)
    let cp204Mode: 'amount' | 'sme-exempt' | 'na' = 'na';
    let cp204Estimate: number | null = null;
    let cp204Label = '';
    let cp204Status = '';
    let cp500Original: number | null = null;
    let cp502Revised: number | null = null;
    let cp502SubmissionDate = '';
    let cp500PaymentsTotalPaid = 0;

    const cp502Job = isIndividual
      ? pickLatestJobByUpdated(cp500Jobs.filter((j) => j.jobType === 'CP502' || j.formType === 'CP502'))
      : undefined;
    const cp500Job = isIndividual
      ? pickLatestJobByUpdated(cp500Jobs.filter((j) => j.jobType === 'CP500' || j.formType === 'CP500'))
      : undefined;

    if (isIndividual) {
      const cp500PaymentsTotalDue =
        Math.round(
          cp500Payments.reduce((sum, p) => sum + Math.max(0, safeNum(p.amountDue)), 0) * 100
        ) / 100;
      cp500PaymentsTotalPaid =
        Math.round(
          cp500Payments.reduce((sum, p) => sum + Math.max(0, safeNum(p.amountPaid)), 0) * 100
        ) / 100;

      const jobOrigAmt = extractCp500JobAmount(cp500Job);
      const jobRevAmt = extractCp500JobAmount(cp502Job);
      const manualOrigAmt = parseOptionalMoney(manual?.cp500Original);
      const manualRevAmt = parseOptionalMoney(manual?.cp502Revised);
      const manualFallbackAmt = parseOptionalMoney(manual?.cp204Estimate);

      cp500Original =
        jobOrigAmt !== null
          ? jobOrigAmt
          : cp500PaymentsTotalDue > 0
          ? cp500PaymentsTotalDue
          : manualOrigAmt !== null && manualOrigAmt > 0
          ? manualOrigAmt
          : null;

      cp502Revised =
        jobRevAmt !== null
          ? jobRevAmt
          : manualRevAmt !== null && manualRevAmt > 0
          ? manualRevAmt
          : null;

      cp502SubmissionDate =
        (cp502Job?.submissionDate || cp502Job?.completedDate || '').trim() ||
        (manual?.cp502SubmissionDate || '').trim();

      const resolvedCp500Status = (
        cp502Job?.submissionStatus ||
        cp502Job?.status ||
        cp500Job?.submissionStatus ||
        cp500Job?.status ||
        manual?.cp500Status ||
        ''
      ).trim();
      cp204Status = resolvedCp500Status;

      if (cp502Revised !== null && cp502Revised > 0) {
        cp204Mode = 'amount';
        cp204Estimate = cp502Revised;
        cp204Label = 'CP502 Revised (30 Jun)';
      } else if (cp500Original !== null && cp500Original > 0) {
        cp204Mode = 'amount';
        cp204Estimate = cp500Original;
        cp204Label = 'Original CP500';
      } else if (manualFallbackAmt !== null && manualFallbackAmt > 0) {
        cp204Mode = 'amount';
        cp204Estimate = manualFallbackAmt;
        cp204Label = 'Original CP500';
      } else if (cp502Job) {
        cp204Label = 'CP502 Revised (30 Jun)';
      } else if (cp500Job || cp500Payments.length > 0) {
        cp204Label = 'Original CP500';
      }
    } else {
      const isFirstOrSecondYa =
        yaSequence.toLowerCase().startsWith('1') ||
        yaSequence.toLowerCase().startsWith('2') ||
        (Boolean(firstYaKey) && yaKey === firstYaKey) ||
        (Boolean(secondYaKey) && yaKey === secondYaKey);

      if (cp204Rec) {
        cp204Status = (cp204Rec.status || '').trim();
        const computedLatest = computeCp204CurrentEstimatedTax(
          cp204Rec.originalEstimatedTax,
          cp204Rec.revisions
        );
        const effectiveEst =
          safeNum(cp204Rec.currentEstimatedTax) > 0
            ? safeNum(cp204Rec.currentEstimatedTax)
            : computedLatest;

        if (
          effectiveEst <= 0 &&
          isSmeExemptText(`${cp204Rec.status || ''} ${cp204Rec.remarks || ''}`)
        ) {
          cp204Mode = 'sme-exempt';
          cp204Label = 'SME Exempt';
        } else {
          cp204Mode = 'amount';
          cp204Estimate = effectiveEst;
          cp204Label = getLatestApprovedRevisionLabel(cp204Rec);
        }
      } else if (cp204Job) {
        cp204Status = (cp204Job.status || '').trim();
        const jobEst =
          safeNum(cp204Job.cp204Revised11th) ||
          safeNum(cp204Job.cp204Revised9th) ||
          safeNum(cp204Job.cp204Revised6th) ||
          safeNum(cp204Job.cp204Estimate);
        if (jobEst <= 0 && isSmeExemptText(`${cp204Job.status || ''} ${cp204Job.remarks || ''}`)) {
          cp204Mode = 'sme-exempt';
          cp204Label = 'SME Exempt';
        } else if (jobEst > 0) {
          cp204Mode = 'amount';
          cp204Estimate = jobEst;
          cp204Label = cp204Job.cp204Revised11th
            ? 'CP204A (11th Mth)'
            : cp204Job.cp204Revised9th
            ? 'CP204A (9th Mth)'
            : cp204Job.cp204Revised6th
            ? 'CP204A (6th Mth)'
            : 'Original CP204';
        }
      } else if (manual) {
        if (manual.cp204Exempt) {
          cp204Mode = 'sme-exempt';
          cp204Label = 'SME Exempt';
        } else {
          const parsedManualCp = parseOptionalMoney(manual.cp204Estimate);
          if (parsedManualCp !== null) {
            cp204Mode = 'amount';
            cp204Estimate = parsedManualCp;
            cp204Label = 'Prior Agent';
          } else if (isSmeClient && isFirstOrSecondYa) {
            cp204Mode = 'sme-exempt';
            cp204Label = 'SME 2-Yr Exempt';
          }
        }
      } else if (isSmeClient && isFirstOrSecondYa) {
        cp204Mode = 'sme-exempt';
        cp204Label = 'SME 2-Yr Exempt';
      }
    }

    // Total Tax, Less CP204/CP500 Payment, Under Estimate Penalty, Balance Tax Payable & Section 107C(10)/107B(4) >30% Variance Check
    let totalTax: number | null = null;
    let cp204Payment: number | null = null;
    let underEstimatePenalty: number | null = null;
    let finalTaxPayable: number | null = null;

    if (primaryJob) {
      if (
        primaryJob.totalTax !== undefined &&
        primaryJob.totalTax !== null &&
        Number.isFinite(Number(primaryJob.totalTax)) &&
        Number(primaryJob.totalTax) > 0
      ) {
        totalTax = Number(primaryJob.totalTax);
      }
      if (
        primaryJob.cp204Payment !== undefined &&
        primaryJob.cp204Payment !== null &&
        Number.isFinite(Number(primaryJob.cp204Payment)) &&
        Number(primaryJob.cp204Payment) > 0
      ) {
        cp204Payment = Number(primaryJob.cp204Payment);
      }
      if (
        primaryJob.underEstimatePenalty !== undefined &&
        primaryJob.underEstimatePenalty !== null &&
        Number.isFinite(Number(primaryJob.underEstimatePenalty)) &&
        Number(primaryJob.underEstimatePenalty) > 0
      ) {
        underEstimatePenalty = Number(primaryJob.underEstimatePenalty);
      }
      const rawTax = primaryJob.finalTaxPayable ?? primaryJob.taxPayable;
      if (rawTax !== undefined && rawTax !== null && Number.isFinite(Number(rawTax))) {
        finalTaxPayable = Number(rawTax);
      }
    } else if (manual) {
      const parsedTotal = parseOptionalMoney(manual.totalTax);
      if (parsedTotal !== null && parsedTotal > 0) totalTax = parsedTotal;
      const parsedCp204Pay = parseOptionalMoney(manual.cp204Payment);
      if (parsedCp204Pay !== null && parsedCp204Pay > 0) cp204Payment = parsedCp204Pay;
      const parsedPenalty = parseOptionalMoney(manual.underEstimatePenalty);
      if (parsedPenalty !== null && parsedPenalty > 0) underEstimatePenalty = parsedPenalty;
      finalTaxPayable = parseOptionalMoney(manual.taxPayable);
    }

    // Aggregate merged instalment payments (CP204 / CP500) + Balance Tax payments for this YA
    const mergedInstalmentSlots = new Map<
      string,
      {
        instNo: number;
        dueMonth: string;
        amountPaid: number;
        paymentDate: string;
        paymentRef: string;
        isVerified: boolean;
        isSelfPayment: boolean;
      }
    >();

    const cp204StoredInstalments = cp204Rec ? normalizeCp204Instalments(cp204Rec.instalments) : [];
    for (const inst of cp204StoredInstalments) {
      mergedInstalmentSlots.set(`#${inst.instalmentNo}`, {
        instNo: inst.instalmentNo,
        dueMonth: (inst.dueDate || '').slice(0, 7),
        amountPaid: Math.max(0, safeNum(inst.amountPaid)),
        paymentDate: (inst.paymentDate || '').trim(),
        paymentRef: (inst.paymentReference || '').trim(),
        isVerified: inst.paymentVerified === 'Yes',
        isSelfPayment: (inst.followUpStatus || '').trim().toLowerCase() === 'self-payment',
      });
    }

    for (const tp of yaInstalmentPayments) {
      const parsedInstNo = extractInstalmentNoFromRef(tp.referenceCaseNo);
      const dueYm = (tp.dueDate || '').slice(0, 7);
      let slotKey = parsedInstNo !== null ? `#${parsedInstNo}` : '';
      if (!slotKey && dueYm.length === 7) {
        for (const [k, v] of mergedInstalmentSlots.entries()) {
          if (v.dueMonth === dueYm) {
            slotKey = k;
            break;
          }
        }
      }
      if (!slotKey) {
        slotKey = `tp:${tp.id}`;
      }

      const existing = mergedInstalmentSlots.get(slotKey);
      const tpPaid = Math.max(0, safeNum(tp.amountPaid));
      const tpVerified = isTaxPaymentVerifiedRecord(tp);
      const tpSelfPay = tp.followUpStatus === 'Self-Payment';
      const tpDate = (tp.paymentDate || '').trim();
      const tpRef = (tp.paymentReference || '').trim();

      if (existing) {
        const preferTp =
          tpVerified || (tpPaid > 0 && existing.amountPaid <= 0) || tpPaid > existing.amountPaid;
        existing.amountPaid = preferTp ? tpPaid : Math.max(existing.amountPaid, tpPaid);
        existing.isVerified = existing.isVerified || tpVerified;
        existing.isSelfPayment = existing.isSelfPayment || tpSelfPay;
        if (preferTp) {
          existing.paymentDate = tpDate || existing.paymentDate;
          existing.paymentRef = tpRef || existing.paymentRef;
        } else {
          existing.paymentDate = existing.paymentDate || tpDate;
          existing.paymentRef = existing.paymentRef || tpRef;
        }
      } else {
        mergedInstalmentSlots.set(slotKey, {
          instNo: parsedInstNo ?? 99,
          dueMonth: dueYm,
          amountPaid: tpPaid,
          paymentDate: tpDate,
          paymentRef: tpRef,
          isVerified: tpVerified,
          isSelfPayment: tpSelfPay,
        });
      }
    }

    let instalmentsPaidTotal = 0;
    let instalmentsVerifiedCount = 0;
    let instalmentsSelfPayCount = 0;
    let latestInstalmentPaymentDate = '';
    let latestInstalmentPaymentRef = '';
    let latestInstalmentNo = -1;

    for (const slot of mergedInstalmentSlots.values()) {
      instalmentsPaidTotal += slot.amountPaid;
      if (slot.isVerified) instalmentsVerifiedCount += 1;
      if (slot.isSelfPayment) instalmentsSelfPayCount += 1;
      if (slot.amountPaid > 0 && (slot.paymentDate || slot.paymentRef)) {
        const isLaterDate =
          slot.paymentDate &&
          (!latestInstalmentPaymentDate || slot.paymentDate > latestInstalmentPaymentDate);
        const isSameDateBetter =
          slot.paymentDate === latestInstalmentPaymentDate &&
          ((Boolean(slot.paymentRef) && !latestInstalmentPaymentRef) ||
            slot.instNo >= latestInstalmentNo);
        if (isLaterDate || isSameDateBetter || (!latestInstalmentPaymentDate && !latestInstalmentPaymentRef)) {
          latestInstalmentPaymentDate = slot.paymentDate;
          latestInstalmentPaymentRef = slot.paymentRef;
          latestInstalmentNo = slot.instNo;
        }
      }
    }
    instalmentsPaidTotal = Math.round(instalmentsPaidTotal * 100) / 100;

    const instalmentsTotalCount = cp204Rec
      ? cp204StoredInstalments.length > 0
        ? cp204StoredInstalments.length
        : getCp204InstalmentCountForYa(yaKey)
      : isIndividual
      ? mergedInstalmentSlots.size > 0 || cp500Jobs.length > 0
        ? Math.max(6, mergedInstalmentSlots.size)
        : 0
      : mergedInstalmentSlots.size;

    let balanceTaxPaidTotal = 0;
    let balanceTaxDueTotal = 0;
    let balanceTaxPaymentDate = '';
    let balanceTaxPaymentRef = '';
    for (const bp of yaBalancePayments) {
      const paid = Math.max(0, safeNum(bp.amountPaid));
      balanceTaxPaidTotal += paid;
      balanceTaxDueTotal += Math.max(0, safeNum(bp.amountDue));
      const bDate = (bp.paymentDate || '').trim();
      const bRef = (bp.paymentReference || '').trim();
      if (paid > 0 || bDate || bRef) {
        if (
          !balanceTaxPaymentDate ||
          (bDate && bDate > balanceTaxPaymentDate) ||
          (bDate === balanceTaxPaymentDate && bRef && !balanceTaxPaymentRef)
        ) {
          balanceTaxPaymentDate = bDate || balanceTaxPaymentDate;
          balanceTaxPaymentRef = bRef || balanceTaxPaymentRef;
        }
      }
    }
    balanceTaxPaidTotal = Math.round(balanceTaxPaidTotal * 100) / 100;
    balanceTaxDueTotal = Math.round(balanceTaxDueTotal * 100) / 100;
    const balanceTaxVerified =
      yaBalancePayments.length > 0 && yaBalancePayments.every((p) => isTaxPaymentVerifiedRecord(p));
    const balanceTaxSelfPayment =
      yaBalancePayments.length > 0 && yaBalancePayments.some((p) => p.followUpStatus === 'Self-Payment');

    const paymentSummary: YaPaymentSummary = {
      instalmentsPaidTotal,
      instalmentsVerifiedCount,
      instalmentsTotalCount,
      instalmentsSelfPayCount,
      latestInstalmentPaymentDate,
      latestInstalmentPaymentRef,
      balanceTaxPaidTotal,
      balanceTaxDueTotal,
      balanceTaxPaymentDate,
      balanceTaxPaymentRef,
      balanceTaxVerified,
      balanceTaxSelfPayment,
      hasBalanceTaxPaymentRecord: yaBalancePayments.length > 0,
      hasAnyPaymentActivity:
        instalmentsPaidTotal > 0 ||
        instalmentsVerifiedCount > 0 ||
        instalmentsSelfPayCount > 0 ||
        balanceTaxPaidTotal > 0 ||
        yaBalancePayments.length > 0,
    };

    // Live fallback for both Corporate (CP204) and Individual (CP500): use linked instalment paid total when cp204Payment is not manually entered on the job
    let cp204PaymentFromLiveSync = false;
    const effectiveLinkedInstalmentPaid =
      instalmentsPaidTotal > 0 ? instalmentsPaidTotal : cp500PaymentsTotalPaid;
    if (cp204Payment === null && effectiveLinkedInstalmentPaid > 0) {
      cp204Payment = effectiveLinkedInstalmentPaid;
      cp204PaymentFromLiveSync = true;
    }
    if (
      finalTaxPayable === null &&
      totalTax !== null &&
      cp204Payment !== null
    ) {
      finalTaxPayable = Number((totalTax - cp204Payment + (underEstimatePenalty ?? 0)).toFixed(2));
    }

    // Section 107C(10) (Corporate) / Section 107B(4) (Individual) >30% variance check
    const effectiveActualTax =
      totalTax !== null && totalTax > 0
        ? totalTax
        : isIndividual && finalTaxPayable !== null && finalTaxPayable > 0
        ? finalTaxPayable + (cp204Payment ?? 0)
        : null;

    const hasSection107CVariance = Boolean(
      cp204Mode === 'amount' &&
        cp204Estimate !== null &&
        cp204Estimate > 0 &&
        effectiveActualTax !== null &&
        effectiveActualTax > 0 &&
        (effectiveActualTax - cp204Estimate) / effectiveActualTax > 0.3
    );

    const variancePct =
      hasSection107CVariance &&
      cp204Estimate !== null &&
      effectiveActualTax !== null &&
      effectiveActualTax > 0
        ? Math.round(((effectiveActualTax - cp204Estimate) / effectiveActualTax) * 1000) / 10
        : null;

    // Form E (Employer Return)
    let formEStatus = '';
    let formESubmissionDate = '';
    let hasFormE = false;

    if (formEJob) {
      hasFormE = true;
      const rawStatus = (
        formEJob.formEStatus ||
        formEJob.submissionStatus ||
        formEJob.status ||
        'Pending'
      ).trim();
      const lower = rawStatus.toLowerCase();
      if (lower === 'completed' || lower === 'submitted to lhdn' || lower === 'submitted') {
        formEStatus = 'Submitted';
      } else {
        formEStatus = rawStatus || 'Pending';
      }
      formESubmissionDate = formEJob.submissionDate || formEJob.completedDate || '';
    } else if (manual && (manual.formEStatus || '').trim()) {
      hasFormE = true;
      formEStatus = (manual.formEStatus || '').trim();
      formESubmissionDate = (manual.formESubmissionDate || '').trim();
    }

    // Combined Remarks
    const remarkParts: string[] = [];
    const pushUnique = (label: string, text?: string) => {
      const t = (text ?? '').trim();
      if (!t) return;
      if (!remarkParts.some((p) => p.toLowerCase().includes(t.toLowerCase()))) {
        remarkParts.push(label ? `${label}: ${t}` : t);
      }
    };

    if (primaryJob?.remarks) pushUnique('', primaryJob.remarks);
    if (cp204Rec?.remarks) pushUnique('CP204', cp204Rec.remarks);
    if (cp502Job?.remarks) pushUnique('CP502', cp502Job.remarks);
    if (cp500Job?.remarks) pushUnique('CP500', cp500Job.remarks);
    if (formEJob?.remarks) pushUnique('Form E', formEJob.remarks);
    if (manual?.remarks) pushUnique(hasLinkedRecords ? 'Prior Note' : '', manual.remarks);

    const yaNum = extractYaYear(yaKey) ?? (parseInt(yaKey, 10) || 0);

    rows.push({
      rowKey: `ya_${yaKey}`,
      ya: yaKey,
      yaSortNum: yaNum,
      yaSequence,
      source,
      hasLinkedRecords,
      manualItem: manual,
      formType,
      finalDeadline,
      deadlineStage,
      overdueDays,
      formCSubmittedDate,
      formCStatus,
      mitrsStatus,
      jobStatus,
      cp204Mode,
      cp204Estimate,
      cp204Label,
      cp204Status,
      cp500Original,
      cp502Revised,
      cp502SubmissionDate,
      totalTax,
      cp204Payment,
      underEstimatePenalty,
      finalTaxPayable,
      hasSection107CVariance,
      variancePct,
      paymentSummary,
      cp204PaymentFromLiveSync,
      formEStatus,
      formESubmissionDate,
      hasFormE,
      remarks: remarkParts.join(' · '),
    });
  }

  // Sort descending by YA (newest year first)
  rows.sort((a, b) => {
    if (b.yaSortNum !== a.yaSortNum) return b.yaSortNum - a.yaSortNum;
    return b.ya.localeCompare(a.ya);
  });

  // Include any brand-new manual rows with blank YA at top so user can fill them in
  for (const m of blankYaManuals) {
    const manualOrig = parseOptionalMoney(m.cp500Original);
    const manualRev = parseOptionalMoney(m.cp502Revised);
    const manualCp = parseOptionalMoney(m.cp204Estimate);
    const blankEst = isIndividual
      ? manualRev !== null && manualRev > 0
        ? manualRev
        : manualOrig !== null && manualOrig > 0
        ? manualOrig
        : manualCp
      : manualCp;
    const blankLabel = isIndividual
      ? manualRev !== null && manualRev > 0
        ? 'CP502 Revised (30 Jun)'
        : manualOrig !== null && manualOrig > 0
        ? 'Original CP500'
        : ''
      : m.cp204Exempt
      ? 'SME Exempt'
      : 'Prior Agent';

    rows.unshift({
      rowKey: `manual_${m.id}`,
      ya: '',
      yaSortNum: 9999,
      yaSequence: m.yaSequence || '',
      source: 'Manual / Prior Agent',
      hasLinkedRecords: false,
      manualItem: m,
      formType: m.formType || (isIndividual ? 'Form B' : 'Form C'),
      finalDeadline: m.filingDueDate || '',
      deadlineStage: null,
      overdueDays: 0,
      formCSubmittedDate: m.submissionDate || '',
      formCStatus: m.yaStatus || '',
      mitrsStatus: m.mitrsStatus || '',
      jobStatus: m.yaStatus || '',
      cp204Mode:
        !isIndividual && m.cp204Exempt
          ? 'sme-exempt'
          : blankEst !== null && blankEst > 0
          ? 'amount'
          : 'na',
      cp204Estimate: blankEst,
      cp204Label: blankLabel,
      cp204Status: isIndividual ? m.cp500Status || '' : '',
      cp500Original: manualOrig,
      cp502Revised: manualRev,
      cp502SubmissionDate: m.cp502SubmissionDate || '',
      totalTax: parseOptionalMoney(m.totalTax),
      cp204Payment: parseOptionalMoney(m.cp204Payment),
      underEstimatePenalty: parseOptionalMoney(m.underEstimatePenalty),
      finalTaxPayable: parseOptionalMoney(m.taxPayable),
      hasSection107CVariance: false,
      variancePct: null,
      paymentSummary: createEmptyPaymentSummary(),
      cp204PaymentFromLiveSync: false,
      formEStatus: m.formEStatus || '',
      formESubmissionDate: m.formESubmissionDate || '',
      hasFormE: Boolean((m.formEStatus || '').trim()),
      remarks: m.remarks || '',
    });
  }

  return rows;
}

function escapeHtml(val: unknown): string {
  const s = val === null || val === undefined ? '' : String(val);
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function pillHtml(
  label: string,
  bg: string,
  border: string,
  color: string
): string {
  return `<span style="display:inline-block;padding:1.5px 5px;border-radius:9999px;font-size:8px;font-weight:700;line-height:1.25;background:${bg};border:0.75px solid ${border};color:${color};white-space:nowrap;">${escapeHtml(
    label
  )}</span>`;
}

function statusPillHtml(status: string): string {
  const norm = status.trim().toLowerCase();
  if (!norm) return '';
  if (
    norm === 'completed' ||
    norm === 'filed' ||
    norm === 'submitted' ||
    norm === 'submitted to lhdn' ||
    norm === 'self-submit' ||
    norm === 'self submit'
  ) {
    return pillHtml(status, '#d1fae5', '#6ee7b7', '#047857');
  }
  if (norm === 'pending mitrs' || norm === 'in progress') {
    return pillHtml(status, '#e0f2fe', '#7dd3fc', '#0369a1');
  }
  if (norm === 'manager review' || norm === 'pending docs') {
    return pillHtml(status, '#fef3c7', '#fcd34d', '#b45309');
  }
  if (norm === 'client approval') {
    return pillHtml(status, '#ede9fe', '#c4b5fd', '#6d28d9');
  }
  return pillHtml(status, '#f1f5f9', '#cbd5e1', '#475569');
}

/**
 * Opens a clean printable A4 Landscape Client Multi-Year Compliance History schedule
 * via iframe-safe printHtml (no window.open).
 */
export function printClientComplianceHistory(
  clientInfo: ClientPrintSummary,
  rows: ConsolidatedYaRow[]
): void {
  const isIndividual = clientInfo.category === 'Individual';
  const generatedAt = new Date().toLocaleString('en-MY', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  const rowsHtml =
    rows.length === 0
      ? `<tr><td colspan="7" style="text-align:center;padding:18px;color:#64748b;">No YA compliance history recorded for this client.</td></tr>`
      : rows
          .map((row) => {
            // Col 1: YA & Sequence + Source
            const yaCol = `
              <div style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-weight:700;font-size:10.5px;color:#0f172a;">
                YA ${escapeHtml(row.ya || '—')}
                ${
                  !isIndividual && row.yaSequence
                    ? ` ${pillHtml(row.yaSequence, '#e0f2fe', '#bae6fd', '#0369a1')}`
                    : ''
                }
              </div>
              <div style="margin-top:3px;">
                ${
                  row.source === 'Linked'
                    ? pillHtml('Linked', '#f0fdfa', '#99f6e4', '#0f766e')
                    : pillHtml('Manual / Prior Agent', '#fef3c7', '#fde68a', '#92400e')
                }
              </div>
            `;

            // Col 2: Form C & MITRS OR Personal Return (B / BE / M)
            const dueStr = row.finalDeadline ? formatDateDDMMYYYY(row.finalDeadline) : '—';
            const subStr = row.formCSubmittedDate
              ? formatDateDDMMYYYY(row.formCSubmittedDate)
              : '—';
            const formCCol = `
              ${
                isIndividual && row.formType
                  ? `<div style="margin-bottom:2px;">${pillHtml(
                      row.formType,
                      '#f1f5f9',
                      '#cbd5e1',
                      '#334155'
                    )}</div>`
                  : ''
              }
              <div><strong>Due:</strong> <span class="mono">${escapeHtml(dueStr)}</span>${
                row.deadlineStage
                  ? ` ${pillHtml(row.deadlineStage, '#f0fdfa', '#99f6e4', '#115e59')}`
                  : ''
              }${
                row.overdueDays > 0
                  ? ` ${pillHtml(formatOverdueLabel(row.overdueDays), '#fee2e2', '#fca5a5', '#b91c1c')}`
                  : ''
              }</div>
              <div style="margin-top:2px;"><strong>Submitted:</strong> <span class="mono">${escapeHtml(
                subStr
              )}</span></div>
              <div style="margin-top:3px;display:flex;flex-wrap:wrap;gap:3px;align-items:center;">
                ${row.jobStatus ? statusPillHtml(row.jobStatus) : ''}
                ${
                  !isIndividual && row.mitrsStatus
                    ? pillHtml(
                        `MITRS: ${row.mitrsStatus}`,
                        row.mitrsStatus.toLowerCase().includes('submit') ? '#d1fae5' : '#f1f5f9',
                        row.mitrsStatus.toLowerCase().includes('submit') ? '#6ee7b7' : '#cbd5e1',
                        row.mitrsStatus.toLowerCase().includes('submit') ? '#047857' : '#475569'
                      )
                    : ''
                }
              </div>
            `;

            // Col 3: CP204 / CP204A Estimate OR CP500 / CP502 Estimate
            let cp204Col = '<span style="color:#94a3b8;">—</span>';
            if (row.cp204Mode === 'amount' && row.cp204Estimate !== null) {
              cp204Col = `
                <div class="mono" style="font-weight:700;color:#0f172a;">${escapeHtml(
                  formatCurrencyRM(row.cp204Estimate)
                )}</div>
                ${
                  row.cp204Label
                    ? `<div style="font-size:8px;color:#64748b;margin-top:2px;">${escapeHtml(
                        row.cp204Label
                      )}</div>`
                    : ''
                }
                ${
                  isIndividual &&
                  row.cp502Revised &&
                  row.cp500Original &&
                  row.cp500Original !== row.cp502Revised
                    ? `<div class="mono" style="font-size:7.5px;color:#64748b;margin-top:1px;">Orig CP500: ${escapeHtml(
                        formatCurrencyRM(row.cp500Original)
                      )}</div>`
                    : ''
                }
                ${
                  isIndividual && row.cp502SubmissionDate
                    ? `<div class="mono" style="font-size:7.5px;color:#0369a1;margin-top:1px;">CP502 Sub: ${escapeHtml(
                        formatDateDDMMYYYY(row.cp502SubmissionDate)
                      )}</div>`
                    : ''
                }
              `;
            } else if (row.cp204Mode === 'sme-exempt') {
              cp204Col = pillHtml(row.cp204Label || 'SME Exempt', '#ecfdf5', '#a7f3d0', '#065f46');
            } else if (isIndividual && (row.cp204Label || row.cp204Status)) {
              cp204Col = `
                ${
                  row.cp204Label
                    ? `<div style="font-size:8px;font-weight:600;color:#334155;">${escapeHtml(
                        row.cp204Label
                      )}</div>`
                    : ''
                }
                ${row.cp204Status ? `<div style="margin-top:2px;">${statusPillHtml(row.cp204Status)}</div>` : ''}
              `;
            } else {
              cp204Col = pillHtml('N/A', '#f1f5f9', '#cbd5e1', '#64748b');
            }

            // Col 4: Balance Tax & s.107C / s.107B Check
            const hasAnyTax =
              row.finalTaxPayable !== null ||
              (row.totalTax !== null && row.totalTax > 0) ||
              (row.cp204Payment !== null && row.cp204Payment > 0) ||
              (row.underEstimatePenalty !== null && row.underEstimatePenalty > 0);
            const finalTaxCol = hasAnyTax
              ? `
                <div class="mono" style="font-weight:700;color:#0f172a;">${escapeHtml(
                  row.finalTaxPayable !== null ? formatCurrencyRM(row.finalTaxPayable) : '—'
                )}</div>
                ${
                  row.totalTax !== null && row.totalTax > 0
                    ? `<div class="mono" style="font-size:8px;color:#475569;margin-top:2px;">Total Tax: ${escapeHtml(
                        formatCurrencyRM(row.totalTax)
                      )}</div>`
                    : ''
                }
                ${
                  row.cp204Payment !== null && row.cp204Payment > 0
                    ? `<div class="mono" style="font-size:8px;color:#0f766e;margin-top:1px;">${
                        isIndividual ? 'Less CP500' : 'Less CP204'
                      }: ${escapeHtml(formatCurrencyRM(row.cp204Payment))}</div>`
                    : ''
                }
                ${
                  row.underEstimatePenalty !== null && row.underEstimatePenalty > 0
                    ? `<div class="mono" style="font-size:8px;color:#b45309;margin-top:1px;">+ Penalty: ${escapeHtml(
                        formatCurrencyRM(row.underEstimatePenalty)
                      )}</div>`
                    : ''
                }
                ${
                  row.hasSection107CVariance
                    ? `<div style="margin-top:3px;">${pillHtml(
                        `>30% Var${row.variancePct ? ` (${row.variancePct}%)` : ''}`,
                        '#fef3c7',
                        '#f59e0b',
                        '#92400e'
                      )}</div>`
                    : ''
                }
              `
              : '<span style="color:#94a3b8;">—</span>';

            // Col 5: Tax Payments (Instalments & Balance)
            const ps = row.paymentSummary;
            const paymentParts: string[] = [];
            if (ps.instalmentsPaidTotal > 0 || ps.instalmentsVerifiedCount > 0) {
              paymentParts.push(
                `<div class="mono" style="font-weight:700;color:#0f172a;">${
                  isIndividual ? 'CP500' : 'CP204'
                }: ${escapeHtml(formatCurrencyRM(ps.instalmentsPaidTotal))}</div>`
              );
              if (ps.instalmentsTotalCount > 0) {
                const allDone = ps.instalmentsVerifiedCount >= ps.instalmentsTotalCount;
                paymentParts.push(
                  `<div style="margin-top:2px;">${pillHtml(
                    `${ps.instalmentsVerifiedCount}/${ps.instalmentsTotalCount} LHDN Done`,
                    allDone ? '#d1fae5' : '#e0f2fe',
                    allDone ? '#6ee7b7' : '#7dd3fc',
                    allDone ? '#047857' : '#0369a1'
                  )}</div>`
                );
              }
              if (ps.latestInstalmentPaymentDate || ps.latestInstalmentPaymentRef) {
                const meta = [
                  ps.latestInstalmentPaymentDate
                    ? formatDateDDMMYYYY(ps.latestInstalmentPaymentDate)
                    : '',
                  ps.latestInstalmentPaymentRef,
                ]
                  .filter(Boolean)
                  .join(' · ');
                paymentParts.push(
                  `<div class="mono" style="font-size:7.5px;color:#64748b;margin-top:1px;">Last: ${escapeHtml(
                    meta
                  )}</div>`
                );
              }
            }
            if (ps.instalmentsSelfPayCount > 0) {
              paymentParts.push(
                `<div style="margin-top:2px;">${pillHtml(
                  `${ps.instalmentsSelfPayCount} Self-Pay`,
                  '#eef2ff',
                  '#c7d2fe',
                  '#3730a3'
                )}</div>`
              );
            }
            if (ps.balanceTaxPaidTotal > 0 || ps.hasBalanceTaxPaymentRecord) {
              const balLine =
                ps.balanceTaxPaidTotal > 0
                  ? `Bal Paid: ${formatCurrencyRM(ps.balanceTaxPaidTotal)}`
                  : ps.balanceTaxSelfPayment
                  ? 'Bal: Self-Payment'
                  : `Bal Due: ${formatCurrencyRM(ps.balanceTaxDueTotal)}`;
              paymentParts.push(
                `<div class="mono" style="font-size:8px;font-weight:600;color:${
                  ps.balanceTaxVerified ? '#047857' : '#334155'
                };margin-top:3px;">${escapeHtml(balLine)}${
                  ps.balanceTaxVerified ? ' ✓' : ''
                }</div>`
              );
              if (ps.balanceTaxPaymentDate || ps.balanceTaxPaymentRef) {
                const balMeta = [
                  ps.balanceTaxPaymentDate ? formatDateDDMMYYYY(ps.balanceTaxPaymentDate) : '',
                  ps.balanceTaxPaymentRef,
                ]
                  .filter(Boolean)
                  .join(' · ');
                paymentParts.push(
                  `<div class="mono" style="font-size:7.5px;color:#64748b;">${escapeHtml(
                    balMeta
                  )}</div>`
                );
              }
            }
            const taxPaymentsCol =
              paymentParts.length > 0
                ? paymentParts.join('')
                : '<span style="color:#94a3b8;">—</span>';

            // Col 6: Form E
            let formECol = '<span style="color:#94a3b8;">—</span>';
            if (row.hasFormE) {
              const datePart =
                row.formESubmissionDate && isIsoDateString(row.formESubmissionDate)
                  ? ` (${formatDateDDMMYYYY(row.formESubmissionDate)})`
                  : row.formESubmissionDate
                  ? ` (${row.formESubmissionDate})`
                  : '';
              const label =
                row.formEStatus.toLowerCase() === 'submitted'
                  ? `Submitted${datePart}`
                  : `${row.formEStatus}${datePart}`;
              formECol = statusPillHtml(label);
            }

            // Col 7: Remarks
            const remarksCol = row.remarks
              ? escapeHtml(row.remarks)
              : '<span style="color:#94a3b8;">—</span>';

            return `
              <tr>
                <td>${yaCol}</td>
                <td>${formCCol}</td>
                <td style="text-align:right;">${cp204Col}</td>
                <td style="text-align:right;">${finalTaxCol}</td>
                <td>${taxPaymentsCol}</td>
                <td>${formECol}</td>
                <td>${remarksCol}</td>
              </tr>
            `;
          })
          .join('');

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Client Compliance History — ${escapeHtml(clientInfo.clientName || clientInfo.clientId)}</title>
  <style>
    @page { size: A4 landscape; margin: 12mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      color: #0f172a;
      margin: 0;
      padding: 0;
      font-size: 9.5px;
      line-height: 1.35;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      border-bottom: 2px solid #0f766e;
      padding-bottom: 7px;
      margin-bottom: 10px;
    }
    .title {
      font-size: 14px;
      font-weight: 700;
      color: #0f172a;
      margin: 0;
    }
    .subtitle {
      font-size: 9.5px;
      color: #475569;
      margin-top: 2px;
    }
    .meta {
      text-align: right;
      font-size: 8.5px;
      color: #475569;
    }
    .profile-grid {
      display: grid;
      grid-template-columns: repeat(6, 1fr);
      gap: 8px;
      padding: 8px 10px;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      margin-bottom: 12px;
    }
    .profile-item-label {
      font-size: 8px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: #64748b;
    }
    .profile-item-val {
      font-size: 10px;
      font-weight: 600;
      color: #0f172a;
      margin-top: 2px;
      word-break: break-word;
    }
    .mono {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-variant-numeric: tabular-nums;
    }
    table {
      width: 100%;
      border-collapse: collapse;
    }
    th {
      background: #f1f5f9;
      color: #334155;
      font-size: 8.5px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      text-align: left;
      padding: 6px 7px;
      border: 1px solid #cbd5e1;
    }
    td {
      padding: 6px 7px;
      border: 1px solid #e2e8f0;
      vertical-align: top;
      font-size: 9px;
    }
    tr:nth-child(even) td {
      background: #fcfdfe;
    }
    .footer-note {
      margin-top: 10px;
      font-size: 8px;
      color: #64748b;
      display: flex;
      justify-content: space-between;
    }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <h1 class="title">Client Multi-Year Tax Compliance History</h1>
      <div class="subtitle">${
        isIndividual
          ? 'Consolidated Personal Return (Form B / BE / M), CP500 / CP502 Estimate &amp; Section 107B Variance, and Form E Schedule'
          : 'Consolidated Form C / MITRS, CP204 / CP204A Estimate &amp; Section 107C Variance, and Form E Schedule'
      }</div>
    </div>
    <div class="meta">
      <div><strong>TJW Group · TPMS</strong></div>
      <div>Printed: ${escapeHtml(generatedAt)} · ${rows.length} YA Record(s)</div>
    </div>
  </div>

  <div class="profile-grid">
    <div style="grid-column: span 2;">
      <div class="profile-item-label">Client Name</div>
      <div class="profile-item-val">${escapeHtml(clientInfo.clientName || '—')} <span class="mono" style="color:#475569;font-weight:500;">(${escapeHtml(clientInfo.clientId || '—')})</span></div>
    </div>
    <div>
      <div class="profile-item-label">TIN</div>
      <div class="profile-item-val mono">${escapeHtml(clientInfo.tin || '—')}</div>
    </div>
    <div>
      <div class="profile-item-label">${isIndividual ? 'IC / Passport No.' : 'SSM / Company No.'}</div>
      <div class="profile-item-val mono">${escapeHtml(clientInfo.companyNo || '—')}</div>
    </div>
    <div>
      <div class="profile-item-label">${isIndividual ? 'Category' : 'FYE'}</div>
      <div class="profile-item-val mono">${
        isIndividual
          ? 'Individual'
          : escapeHtml(clientInfo.fye ? `Month ${clientInfo.fye}` : '—')
      }</div>
    </div>
    <div>
      <div class="profile-item-label">Status / PIC</div>
      <div class="profile-item-val">${escapeHtml(clientInfo.clientStatus || '—')}${clientInfo.taxPic ? ` · ${escapeHtml(clientInfo.taxPic)}` : ''}</div>
    </div>
  </div>

  <table>
    <thead>
      <tr>
        <th style="width:10%;">YA &amp; Source</th>
        <th style="width:22%;">${isIndividual ? 'Personal Return (B / BE / M)' : 'Form C &amp; MITRS'}</th>
        <th style="width:13%;text-align:right;">${isIndividual ? 'CP500 / CP502 Est.' : 'CP204 / CP204A Est.'}</th>
        <th style="width:14%;text-align:right;">${isIndividual ? 'Balance Tax &amp; s.107B' : 'Balance Tax &amp; s.107C'}</th>
        <th style="width:17%;">Tax Payments (Inst. &amp; Bal)</th>
        <th style="width:10%;">Form E</th>
        <th style="width:14%;">Remarks</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
    </tbody>
  </table>

  <div class="footer-note">
    <span>${
      isIndividual
        ? 'Section 107B(4) Variance Check flags YAs where (Total Tax − CP500 / CP502 Estimate) / Total Tax &gt; 30%.'
        : 'Section 107C(10) Variance Check flags YAs where (Total Tax − CP204 Estimate) / Total Tax &gt; 30%.'
    }</span>
    <span>Confidential — For Partner Review &amp; Client Compliance Meetings</span>
  </div>
</body>
</html>`;

  printHtml(html);
}
