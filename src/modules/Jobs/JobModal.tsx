import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  Save,
  Lock,
  History,
  RotateCcw,
  AlertTriangle,
  CalendarClock,
  ShieldAlert,
  Plus,
  Trash2,
  FileCheck2,
  Mail,
  ChevronDown,
  ChevronRight,
} from 'lucide-react';
import {
  ClientRecord,
  DocumentProvidedItem,
  DocumentProvidedStatus,
  FYE_MONTHS,
  JOB_TYPES,
  JobModule,
  JobType,
  TaxJob,
  formatCurrencyRM,
  isPartnershipCategory,
  safeNum,
} from '../../types/tpms';
import {
  AUDIT_TYPE_OPTIONS,
  FYE_MONTH_LABELS,
  analyzeJobDeadlines,
  applyMalaysianJobRules,
  buildClientLookupMap,
  createDefaultComplianceChecklist,
  createDefaultDocumentsProvided,
  extractFyeMonth,
  extractYaYear,
  findMatchedClient,
  formatDateDDMMYYYY,
  formatDisplayDate,
  formatFyeTwoDigit,
  formatOverdueLabel,
  getClientEffectiveEmployerENumber,
  getDeadlineStageBadge,
  getDefaultIndividualJobType,
  getIndividualIncomeTypeBadges,
  getOverdueDays,
  getPrimaryOperatingBusiness,
  getStagePillClasses,
  hasIndividualBusinessIncomeSource,
  inferModuleFromJobType,
  isFormCJob,
  isIndividualCp500JobType,
  isIsoDateString,
  normalizeClientIdKey,
  normalizeComplianceChecklist,
  resolveJobDisplayFye,
} from '../../lib/jobUtils';
import { computeCp204CurrentEstimatedTax } from '../CP204/cp204Utils';
import { useAuth } from '../../context/AuthContext';
import { JobSavePayload, useData } from '../../context/DataContext';
import { StatusPill } from '../../components/StatusPill';
import { ClientSelectorField } from '../../components/ClientSelectorField';
import {
  buildDynamicSelectOptions,
  buildGroupedJobStatusOptions,
} from '../../lib/settingsDropdown';
import { useStaffOptions } from '../../hooks/useStaffOptions';

export type JobModalTab =
  | 'basic'
  | 'deadlines'
  | 'documents'
  | 'progress'
  | 'submission'
  | 'remarks'
  | 'audit';

interface JobModalProps {
  open: boolean;
  job: TaxJob | null;
  defaultModule: JobModule;
  defaultJobType?: JobType;
  lockModule?: boolean;
  initialTab?: JobModalTab;
  prefill?: Partial<JobSavePayload>;
  zIndexClass?: string;
  onSaved?: (saved: { jobCode: string; module: JobModule; jobType?: JobType }) => void;
  onClose: () => void;
}

const YA_SEQUENCE_SUGGESTIONS = ['1st', '2nd', '3rd', '4th', '5th', 'Ongoing'];

const FORM_C_STATUS_FALLBACK = [
  'Pending',
  'In Progress',
  'Prepared',
  'Manager Review',
  'Client Approval',
  'Submitted',
  'Not Applicable',
];

const MITRS_STATUS_FALLBACK = [
  'Pending',
  'Submitted',
  'Self-Submit',
  'Not Applicable',
];

const SUBMISSION_SUBSTATUS_OPTIONS = [
  'Pending',
  'In Progress',
  'Prepared',
  'Manager Review',
  'Client Approval',
  'Submitted',
  'Not Applicable',
];

const NON_CP204_JOB_TYPES = JOB_TYPES.filter(
  (jt) => jt !== 'CP204' && jt !== 'CP204A' && jt !== 'CP204B'
);

const INDIVIDUAL_FORM_TYPES: JobType[] = [
  'Form BE',
  'Form B',
  'Form M',
  'Form TP',
  'Form TF',
  'Form P',
  'CP500',
  'CP502',
];
const ADHOC_TASK_TYPES: JobType[] = [
  'Tax Audit',
  'RPGT / CKHT',
  'Tax Appeal',
  'Tax Refund',
  'Tax Residency',
  'ROS',
  'Other',
];

const ADHOC_PREFIX_MAP: Partial<Record<JobType, string>> = {
  'Tax Audit': 'AUD',
  'RPGT / CKHT': 'RPGT',
  'Tax Appeal': 'APPL',
  'Tax Refund': 'RFND',
  'Tax Residency': 'RES',
  ROS: 'ROS',
  Other: 'ADHOC',
};

const ADHOC_AUTO_CODE_REGEX = /^(AUD|RPGT|APPL|RFND|RES|ROS|ADHOC)-(\d{4})-(\d{3})$/i;

function formatAdhocJobCode(
  jobType: JobType,
  year?: string,
  existingCode?: string
): string {
  const prefix = ADHOC_PREFIX_MAP[jobType] ?? 'ADHOC';
  const parsedYear = extractYaYear(year);
  const yr = String(parsedYear ?? new Date().getFullYear());
  const match = (existingCode || '').trim().match(ADHOC_AUTO_CODE_REGEX);
  const suffix = match ? match[3] : String(Math.floor(100 + Math.random() * 900));
  return `${prefix}-${yr}-${suffix}`;
}

function formatJobTypeOptionLabel(jt: JobType): string {
  switch (jt) {
    case 'Form TP':
      return 'Form TP (Deceased Person / Trust Body)';
    case 'Form TF':
      return 'Form TF (Association / Pertubuhan)';
    case 'CP500':
      return 'CP500 (Bi-Monthly Instalment)';
    case 'CP502':
      return 'CP502 (Instalment Revision)';
    case 'ROS':
      return 'ROS (Registrar of Societies Annual Return)';
    default:
      return jt;
  }
}

function isUntouchedDefaultDocs(docs: DocumentProvidedItem[] | undefined): boolean {
  if (!docs || docs.length === 0) return true;
  return docs.every((d) => !d.isCustom && d.status === 'Pending' && !d.receivedDate && !d.notes);
}

const BILLING_STATUS_OPTIONS = [
  'Unbilled WIP',
  'Ready for Billing',
  'Billed / Invoiced',
  'Paid',
  'Waived / Complimentary',
];

function computeNonCorporateDeadlines(
  module: JobModule,
  jobType: JobType | undefined,
  ya?: string,
  withBusinessIncome = false
): { statutory: string; grace: string } {
  const yaYear = extractYaYear(ya);
  if (!yaYear) return { statutory: '', grace: '' };
  if (jobType === 'CP502') {
    return { statutory: `${yaYear}-06-30`, grace: '' };
  }
  if (jobType === 'CP500') {
    return { statutory: '', grace: '' };
  }
  if (module === 'Form E' || jobType === 'Form E') {
    return { statutory: `${yaYear + 1}-03-31`, grace: `${yaYear + 1}-04-30` };
  }
  if (module === 'Individual' || jobType === 'Form TP' || jobType === 'Form TF') {
    if (jobType === 'Form BE') {
      return { statutory: `${yaYear + 1}-04-30`, grace: `${yaYear + 1}-05-15` };
    }
    if (jobType === 'Form TP' || jobType === 'Form TF') {
      return withBusinessIncome
        ? { statutory: `${yaYear + 1}-06-30`, grace: `${yaYear + 1}-07-15` }
        : { statutory: `${yaYear + 1}-04-30`, grace: `${yaYear + 1}-05-15` };
    }
    return { statutory: `${yaYear + 1}-06-30`, grace: `${yaYear + 1}-07-15` };
  }
  return { statutory: '', grace: '' };
}

function defaultJobTypeForModule(module: JobModule): JobType {
  switch (module) {
    case 'Corporate':
      return 'Form C';
    case 'Individual':
      return 'Form BE';
    case 'Form E':
      return 'Form E';
    case 'Ad Hoc':
      return 'Tax Audit';
    default:
      return 'Form C';
  }
}

function createEmptyJob(
  module: JobModule,
  overrideJobType?: JobType,
  prefill?: Partial<JobSavePayload>
): JobSavePayload {
  const safeModule: JobModule =
    overrideJobType === 'CP500' || overrideJobType === 'CP502'
      ? 'Individual'
      : module === 'CP204'
      ? 'Corporate'
      : module;
  const yr = String(extractYaYear(prefill?.ya) ?? new Date().getFullYear());
  const todayIso = new Date().toISOString().slice(0, 10);
  const jobType = overrideJobType ?? prefill?.jobType ?? defaultJobTypeForModule(safeModule);
  const initialDeadlines =
    safeModule === 'Individual' || safeModule === 'Form E'
      ? computeNonCorporateDeadlines(safeModule, jobType, yr)
      : { statutory: '', grace: '' };
  const initialJobCode =
    prefill?.jobCode ||
    (safeModule === 'Ad Hoc'
      ? formatAdhocJobCode(jobType, yr)
      : `${jobType.replace(/[^A-Z0-9]/gi, '').slice(0, 4).toUpperCase()}-${yr}-${String(
          Math.floor(100 + Math.random() * 900)
        )}`);
  return applyMalaysianJobRules({
    jobCode: initialJobCode,
    module: safeModule,
    jobType,
    clientDocId: prefill?.clientDocId ?? '',
    clientId: prefill?.clientId ?? '',
    clientName: prefill?.clientName ?? '',
    groupId: prefill?.groupId ?? '',
    fye: prefill?.fye ?? '12',
    ya: prefill?.ya || yr,
    taxPic: prefill?.taxPic ?? '',
    previousPic: '',
    reviewer: prefill?.reviewer ?? '',
    status:
      safeModule === 'Tax Payment Monitor'
        ? 'Unpaid'
        : safeModule === 'Correspondence'
        ? 'Open Query'
        : 'Not Started',
    statusDate: todayIso,
    priority: 'Normal',
    dueDate: prefill?.dueDate ?? '',
    completedDate: '',
    internalDeadline: prefill?.internalDeadline ?? '',
    originalStatutoryDeadline: initialDeadlines.statutory,
    ssmEot1: '',
    ssmEot2: '',
    ssmEot3: '',
    lhdnEot1: initialDeadlines.grace,
    lhdnEot2: '',
    lhdnEot3: '',
    finalApplicableDeadline: '',
    auditType: '',
    auditBookInDate: '',
    auditReportReceivedDate: '',
    formCStatus: '',
    formCDueDate: '',
    formCSubmissionDate: '',
    formCSubmissionReference: '',
    mitrsStatus: '',
    mitrsDueDate: '',
    mitrsSubmissionDate: '',
    mitrsSubmissionReference: '',
    dateDocumentsRequested: '',
    dateDocumentsReceived: '',
    draftDate: '',
    reviewDate: '',
    clientConfirmationDate: '',
    yaStatus: '',
    auditor: '',
    accountsStatus: '',
    accountBookInDate: '',
    accountReturnDate: '',
    accountReturnStatus: '',
    submissionStatus: '',
    submissionReference: '',
    personNo: '',
    yaSequence: '',
    totalTax: 0,
    cp204Payment: 0,
    underEstimatePenalty: 0,
    finalTaxPayable: 0,
    finalTaxPayableDate: '',
    taxPaymentDate: '',
    taxPaymentStatus: '',
    trackTaxPayment: prefill?.trackTaxPayment ?? false,
    formEStatus: safeModule === 'Form E' ? 'Pending' : '',
    cp8dStatus: safeModule === 'Form E' ? 'Pending' : '',
    formEaStatus: safeModule === 'Form E' ? 'Pending' : '',
    complianceChecklist: createDefaultComplianceChecklist(),
    documentFollowups: [],
    documentsProvided: createDefaultDocumentsProvided(safeModule, jobType),
    feeAmount: 0,
    billedAmount: 0,
    billingStatus: 'Unbilled WIP',
    hoursSpent: 0,
    remarks: prefill?.remarks ?? '',
    serviceDescription: prefill?.serviceDescription ?? '',
    actionNotes: prefill?.actionNotes ?? '',
    letterRefNo: prefill?.letterRefNo ?? '',
    formType: jobType,
    submissionDate: '',
    eFilingAckNo: '',
    taxPayable: 0,
    taxRefundable: 0,
  });
}

export const JobModal: React.FC<JobModalProps> = ({
  open,
  job,
  defaultModule,
  defaultJobType,
  lockModule = false,
  initialTab = 'basic',
  prefill,
  zIndexClass = 'z-50',
  onSaved,
  onClose,
}) => {
  const { isReadOnly, hasFullOperationalAccess, role } = useAuth();
  const {
    clients,
    jobs,
    staff,
    cp204Records,
    correspondenceRecords,
    saveJob,
    getSettingsByGroup,
    getHistoryForJob,
  } = useData();

  const [tab, setTab] = useState<JobModalTab>(initialTab);
  const [form, setForm] = useState<JobSavePayload>(() =>
    createEmptyJob(defaultModule, defaultJobType, prefill)
  );
  const [auditRemarks, setAuditRemarks] = useState('');
  const [customDocTitle, setCustomDocTitle] = useState('');
  const [showLinkedCorr, setShowLinkedCorr] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const clientLookup = useMemo(() => buildClientLookupMap(clients), [clients]);

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setError(null);
    setAuditRemarks('');
    setCustomDocTitle('');
    setShowLinkedCorr(false);
    if (job) {
      const lookup = buildClientLookupMap(clients);
      const displayFye = resolveJobDisplayFye(job, lookup);
      const linkedClient = findMatchedClient(job, lookup);
      const resolvedTrackTaxPayment =
        job.trackTaxPayment !== undefined
          ? Boolean(job.trackTaxPayment)
          : linkedClient?.taxPaymentService === 'Yes';
      setForm(
        applyMalaysianJobRules({
          jobCode: job.jobCode ?? '',
          module: job.module,
          jobType: job.jobType ?? defaultJobTypeForModule(job.module),
          clientDocId: job.clientDocId ?? '',
          clientId: job.clientId ?? '',
          clientName: job.clientName ?? '',
          groupId: job.groupId ?? '',
          fye: formatFyeTwoDigit(displayFye) || displayFye,
          ya: job.ya ?? '',
          taxPic: job.taxPic ?? '',
          previousPic: job.previousPic ?? '',
          reviewer: job.reviewer ?? '',
          status: job.status ?? 'Not Started',
          statusDate: job.statusDate ?? '',
          priority: job.priority ?? 'Normal',
          dueDate: job.dueDate ?? '',
          completedDate: job.completedDate ?? '',
          internalDeadline: job.internalDeadline ?? '',
          originalStatutoryDeadline: job.originalStatutoryDeadline ?? '',
          ssmEot1: job.ssmEot1 ?? '',
          ssmEot2: job.ssmEot2 ?? '',
          ssmEot3: job.ssmEot3 ?? '',
          lhdnEot1: job.lhdnEot1 ?? '',
          lhdnEot2: job.lhdnEot2 ?? '',
          lhdnEot3: job.lhdnEot3 ?? '',
          finalApplicableDeadline: job.finalApplicableDeadline ?? '',
          auditType: job.auditType ?? '',
          auditBookInDate: job.auditBookInDate ?? '',
          auditReportReceivedDate: job.auditReportReceivedDate ?? '',
          formCStatus: job.formCStatus ?? '',
          formCDueDate: job.formCDueDate ?? '',
          formCSubmissionDate: job.formCSubmissionDate ?? '',
          formCSubmissionReference: job.formCSubmissionReference ?? '',
          mitrsStatus: job.mitrsStatus ?? '',
          mitrsDueDate: job.mitrsDueDate ?? '',
          mitrsSubmissionDate: job.mitrsSubmissionDate ?? '',
          mitrsSubmissionReference: job.mitrsSubmissionReference ?? '',
          dateDocumentsRequested: job.dateDocumentsRequested ?? '',
          dateDocumentsReceived: job.dateDocumentsReceived ?? '',
          draftDate: job.draftDate ?? '',
          reviewDate: job.reviewDate ?? '',
          clientConfirmationDate: job.clientConfirmationDate ?? '',
          yaStatus: job.yaStatus ?? '',
          auditor: job.auditor ?? '',
          accountsStatus: job.accountsStatus ?? '',
          accountBookInDate: job.accountBookInDate ?? '',
          accountReturnDate: job.accountReturnDate ?? '',
          accountReturnStatus: job.accountReturnStatus ?? '',
          submissionStatus: job.submissionStatus ?? '',
          submissionReference: job.submissionReference ?? '',
          personNo: job.personNo ?? '',
          yaSequence: job.yaSequence ?? '',
          totalTax: job.totalTax ?? 0,
          cp204Payment: job.cp204Payment ?? 0,
          underEstimatePenalty: job.underEstimatePenalty ?? 0,
          finalTaxPayable: job.finalTaxPayable ?? job.taxPayable ?? 0,
          finalTaxPayableDate: job.finalTaxPayableDate ?? '',
          taxPaymentDate: job.taxPaymentDate ?? '',
          taxPaymentStatus: job.taxPaymentStatus ?? '',
          trackTaxPayment: resolvedTrackTaxPayment,
          formEStatus: job.formEStatus ?? '',
          cp8dStatus: job.cp8dStatus ?? '',
          formEaStatus: job.formEaStatus ?? '',
          complianceChecklist: normalizeComplianceChecklist(job.complianceChecklist),
          documentFollowups: Array.isArray(job.documentFollowups) ? job.documentFollowups : [],
          documentsProvided:
            Array.isArray(job.documentsProvided) && job.documentsProvided.length > 0
              ? job.documentsProvided
              : createDefaultDocumentsProvided(
                  job.module,
                  job.jobType ?? defaultJobTypeForModule(job.module)
                ),
          feeAmount: job.feeAmount ?? 0,
          billedAmount: job.billedAmount ?? 0,
          billingStatus: job.billingStatus ?? 'Unbilled WIP',
          hoursSpent: job.hoursSpent ?? 0,
          remarks: job.remarks ?? '',
          serviceDescription: job.serviceDescription ?? '',
          actionNotes: job.actionNotes ?? '',
          formType: job.formType ?? '',
          submissionDate: job.submissionDate ?? '',
          eFilingAckNo: job.eFilingAckNo ?? '',
          taxPayable: job.taxPayable ?? 0,
          taxRefundable: job.taxRefundable ?? 0,
          paymentType: job.paymentType ?? '',
          installmentNo: job.installmentNo ?? '',
          amountDue: job.amountDue ?? 0,
          amountPaid: job.amountPaid ?? 0,
          paymentDate: job.paymentDate ?? '',
          receiptNo: job.receiptNo ?? '',
          correspondenceType: job.correspondenceType ?? '',
          letterRefNo: job.letterRefNo ?? '',
          letterDate: job.letterDate ?? '',
          responseDueDate: job.responseDueDate ?? '',
          responseSentDate: job.responseSentDate ?? '',
        }, {
          hasBusinessSource: hasIndividualBusinessIncomeSource(linkedClient),
        })
      );
    } else {
      const lookup = buildClientLookupMap(clients);
      const matchedPrefillClient = prefill?.clientId
        ? findMatchedClient({ clientId: prefill.clientId }, lookup)
        : null;
      const mergedPrefill: Partial<JobSavePayload> | undefined = prefill
        ? {
            ...prefill,
            clientDocId: prefill.clientDocId || matchedPrefillClient?.id || '',
            clientId: matchedPrefillClient?.clientId || prefill.clientId || '',
            clientName: prefill.clientName || matchedPrefillClient?.clientName || '',
            groupId: prefill.groupId || matchedPrefillClient?.groupId || '',
            fye:
              prefill.fye ||
              (matchedPrefillClient?.fye
                ? formatFyeTwoDigit(matchedPrefillClient.fye) ||
                  matchedPrefillClient.fye
                : '12'),
            taxPic: prefill.taxPic || matchedPrefillClient?.taxPic || '',
            trackTaxPayment:
              prefill.trackTaxPayment !== undefined
                ? prefill.trackTaxPayment
                : matchedPrefillClient?.taxPaymentService === 'Yes',
          }
        : undefined;
      setForm(createEmptyJob(defaultModule, defaultJobType, mergedPrefill));
    }
  }, [open, job, defaultModule, defaultJobType, initialTab]); // eslint-disable-line react-hooks/exhaustive-deps

  // Backfill Company FYE if clients finish loading after modal opens and FYE is still blank
  useEffect(() => {
    if (!open || !job) return;
    setForm((prev) => {
      if (extractFyeMonth(prev.fye) !== null) return prev;
      const resolvedFye = resolveJobDisplayFye(
        {
          fye: prev.fye,
          companyFye: job.companyFye,
          clientDocId: prev.clientDocId || job.clientDocId,
          clientId: prev.clientId || job.clientId,
        },
        clientLookup
      );
      const normalized = formatFyeTwoDigit(resolvedFye) || resolvedFye;
      if (!normalized) return prev;
      const matched = findMatchedClient(prev, clientLookup);
      return applyMalaysianJobRules(
        { ...prev, fye: normalized },
        { hasBusinessSource: hasIndividualBusinessIncomeSource(matched) }
      );
    });
  }, [open, job, clientLookup]);

  // Live recalculated view of statutory deadlines & Form C/MITRS auto-status
  const matchedFormClient = useMemo(
    () => findMatchedClient(form, clientLookup),
    [form, clientLookup]
  );
  const formHasBusinessSource = useMemo(
    () => hasIndividualBusinessIncomeSource(matchedFormClient),
    [matchedFormClient]
  );
  const liveForm = useMemo(
    () => applyMalaysianJobRules(form, { hasBusinessSource: formHasBusinessSource }),
    [form, formHasBusinessSource]
  );
  const deadlineAnalysis = useMemo(() => analyzeJobDeadlines(liveForm), [liveForm]);
  const stageBadge = useMemo(
    () => getDeadlineStageBadge(deadlineAnalysis.winningRule),
    [deadlineAnalysis.winningRule]
  );
  const overdueDays = useMemo(
    () => getOverdueDays(deadlineAnalysis.finalApplicableDeadline, liveForm.status),
    [deadlineAnalysis.finalApplicableDeadline, liveForm.status]
  );
  const jobAuditLog = useMemo(() => (job ? getHistoryForJob(job.id) : []), [job, getHistoryForJob]);

  // Section 107C(10) helper: check matching CP204/CP204A estimate for this Client ID + YA
  const s107cPenaltyHint = useMemo(() => {
    const totalTaxVal = safeNum(liveForm.totalTax);
    if (totalTaxVal <= 0) return null;

    const normClient = normalizeClientIdKey(liveForm.clientId);
    const yaYr = extractYaYear(liveForm.ya);
    const yaStr = yaYr !== null ? String(yaYr) : (liveForm.ya || '').trim();
    if (!normClient || !yaStr) return null;

    const matchingRecs = cp204Records.filter((rec) => {
      if (normalizeClientIdKey(rec.clientId) !== normClient) return false;
      const recYaYr = extractYaYear(rec.ya);
      const recYaStr = recYaYr !== null ? String(recYaYr) : (rec.ya || '').trim();
      return recYaStr === yaStr;
    });
    if (matchingRecs.length === 0) return null;

    const latestRec = [...matchingRecs].sort((a, b) => {
      const aSec = a.updatedAt?.seconds ?? a.createdAt?.seconds ?? 0;
      const bSec = b.updatedAt?.seconds ?? b.createdAt?.seconds ?? 0;
      return bSec - aSec;
    })[0];

    const computedEst = computeCp204CurrentEstimatedTax(
      latestRec.originalEstimatedTax,
      latestRec.revisions
    );
    const cp204Est =
      safeNum(latestRec.currentEstimatedTax) > 0
        ? safeNum(latestRec.currentEstimatedTax)
        : computedEst;

    if (cp204Est <= 0) return null;

    const diff = totalTaxVal - cp204Est;
    const varianceRatio = diff / totalTaxVal;
    if (varianceRatio <= 0.3) return null;

    // ITA 1967 s.107C(10): 10% penalty on the understatement exceeding 30% of actual tax payable
    const excessOver30 = diff - 0.3 * totalTaxVal;
    const estimatedPenalty = Math.max(0, Math.round(excessOver30 * 0.1 * 100) / 100);
    const variancePct = Math.round(varianceRatio * 1000) / 10;

    return {
      cp204Est,
      estimatedPenalty,
      variancePct,
    };
  }, [liveForm.totalTax, liveForm.clientId, liveForm.ya, cp204Records]);

  // CP204 paid instalments helper for matching Client ID + YA
  const cp204PaidHint = useMemo(() => {
    const normClient = normalizeClientIdKey(liveForm.clientId);
    const yaYr = extractYaYear(liveForm.ya);
    const yaStr = yaYr !== null ? String(yaYr) : (liveForm.ya || '').trim();
    if (!normClient || !yaStr) return null;

    const matchingRecs = cp204Records.filter((rec) => {
      if (normalizeClientIdKey(rec.clientId) !== normClient) return false;
      const recYaYr = extractYaYear(rec.ya);
      const recYaStr = recYaYr !== null ? String(recYaYr) : (rec.ya || '').trim();
      return recYaStr === yaStr;
    });
    if (matchingRecs.length === 0) return null;

    const latestRec = [...matchingRecs].sort((a, b) => {
      const aSec = a.updatedAt?.seconds ?? a.createdAt?.seconds ?? 0;
      const bSec = b.updatedAt?.seconds ?? b.createdAt?.seconds ?? 0;
      return bSec - aSec;
    })[0];

    const instList = Array.isArray(latestRec.instalments) ? latestRec.instalments : [];
    const totalPaid =
      Math.round(instList.reduce((sum, inst) => sum + Math.max(0, safeNum(inst.amountPaid)), 0) * 100) /
      100;
    if (totalPaid <= 0) return null;

    const paidCount = instList.filter((inst) => safeNum(inst.amountPaid) > 0).length;
    return {
      totalPaid,
      paidCount,
      totalCount: instList.length,
    };
  }, [liveForm.clientId, liveForm.ya, cp204Records]);

  // Shared PIC & Reviewer dropdown list across all TPMS modules
  const staffAssignOptions = useStaffOptions([liveForm.taxPic, liveForm.reviewer]);

  const matchedClientRecord = useMemo(
    () => findMatchedClient(liveForm, clientLookup),
    [liveForm, clientLookup]
  );

  const linkedCorrespondence = useMemo(() => {
    const codeKey = (job?.jobCode || liveForm.jobCode || '').trim().toLowerCase();
    const idKey = (job?.id || '').trim().toLowerCase();
    if (!codeKey && !idKey) return [];
    return correspondenceRecords
      .filter((c) => {
        const linked = (c.jobId || '').trim().toLowerCase();
        if (!linked) return false;
        return (Boolean(codeKey) && linked === codeKey) || (Boolean(idKey) && linked === idKey);
      })
      .sort((a, b) => (b.dateReceived || '').localeCompare(a.dateReceived || ''));
  }, [correspondenceRecords, job?.jobCode, job?.id, liveForm.jobCode]);

  if (!open) return null;

  const isCompletedLocked = Boolean(
    job &&
      job.status === 'Completed' &&
      !hasFullOperationalAccess &&
      (role === 'Staff' || role === 'Reviewer')
  );
  const effectiveReadOnly = isReadOnly || isCompletedLocked;

  const isFormC = isFormCJob(liveForm);
  const isFormE = liveForm.module === 'Form E' || liveForm.jobType === 'Form E';
  const modalVariant: 'corporate' | 'individual' | 'forme' | 'adhoc' =
    liveForm.module === 'Individual' ||
    liveForm.jobType === 'Form TP' ||
    liveForm.jobType === 'Form TF' ||
    liveForm.jobType === 'Form P' ||
    liveForm.jobType === 'CP500' ||
    liveForm.jobType === 'CP502'
      ? 'individual'
      : isFormE
      ? 'forme'
      : liveForm.module === 'Ad Hoc' || liveForm.jobType === 'ROS'
      ? 'adhoc'
      : 'corporate';
  const isNonCorporateModal = modalVariant !== 'corporate';

  const statusGroup =
    liveForm.module === 'Tax Payment Monitor'
      ? 'PAYMENT_STATUS'
      : liveForm.module === 'Correspondence'
      ? 'CORRESPONDENCE_STATUS'
      : 'JOB_STATUS';

  const jobTypeOptions = buildDynamicSelectOptions(
    getSettingsByGroup('JOB_TYPE').filter(
      (s) => !['CP204', 'CP204A', 'CP204B'].includes(s.displayName.trim().toUpperCase())
    ),
    NON_CP204_JOB_TYPES,
    liveForm.jobType || 'Form C'
  );

  const effectiveJobModule: string =
    liveForm.module === 'Tax Payment Monitor' ||
    liveForm.module === 'Correspondence' ||
    liveForm.module === 'CP204'
      ? liveForm.module
      : modalVariant === 'individual'
      ? 'Individual'
      : modalVariant === 'forme'
      ? 'Form E'
      : modalVariant === 'adhoc'
      ? 'Ad Hoc'
      : 'Corporate';

  const activeTaskType: string =
    (liveForm.jobType || liveForm.formType || '').trim() || (isFormC ? 'Form C' : '');

  const statusOptionGroups = (() => {
    const specific = getSettingsByGroup(statusGroup);
    const general = getSettingsByGroup('JOB_STATUS');
    const combinedSettings = statusGroup === 'JOB_STATUS' ? general : [...specific, ...general];
    const fallback = [
      'Not Started',
      'Pending Docs',
      'In Progress',
      'Manager Review',
      'Client Approval',
      'Pending MITRS',
      'Submitted to LHDN',
      'Completed',
      'On Hold',
    ];
    return buildGroupedJobStatusOptions({
      activeSettings: combinedSettings,
      fallbackDefaults: fallback,
      currentValue: liveForm.status,
      targetModule: effectiveJobModule,
      targetTaskType: activeTaskType,
      ensureValues: !isNonCorporateModal ? ['Pending MITRS'] : [],
      excludeValues: isNonCorporateModal ? ['Pending MITRS'] : [],
    });
  })();

  const priorityOptions = buildDynamicSelectOptions(
    getSettingsByGroup('PRIORITY'),
    ['Urgent', 'High', 'Normal', 'Low'],
    liveForm.priority
  );

  const auditTypeOptions = buildDynamicSelectOptions(
    getSettingsByGroup('AUDIT TYPE'),
    [...AUDIT_TYPE_OPTIONS],
    liveForm.auditType
  );

  const formCStatusOptions = buildDynamicSelectOptions(
    getSettingsByGroup('FORM C SUBMISSION STATUS'),
    FORM_C_STATUS_FALLBACK,
    liveForm.formCStatus
  );

  const mitrsStatusOptions = buildDynamicSelectOptions(
    getSettingsByGroup('MITRS SUBMISSION STATUS'),
    MITRS_STATUS_FALLBACK,
    liveForm.mitrsStatus
  );

  const patchForm = (
    partial: Partial<JobSavePayload>,
    recomputeBaseDeadlines = false,
    triggerSubmissionAutoStatus = false
  ) => {
    setForm((prev) => {
      const merged = { ...prev, ...partial };
      const matched = findMatchedClient(merged, clientLookup);
      return applyMalaysianJobRules(merged, {
        forceRecomputeBaseDeadlines: recomputeBaseDeadlines,
        applySubmissionAutoStatus: triggerSubmissionAutoStatus,
        hasBusinessSource: hasIndividualBusinessIncomeSource(matched),
      });
    });
  };

  const patchTaxReconciliation = (
    partial: Partial<Pick<JobSavePayload, 'totalTax' | 'cp204Payment' | 'underEstimatePenalty'>>
  ) => {
    setForm((prev) => {
      const nextTotal =
        partial.totalTax !== undefined ? safeNum(partial.totalTax) : safeNum(prev.totalTax);
      const nextCp204 =
        partial.cp204Payment !== undefined
          ? safeNum(partial.cp204Payment)
          : safeNum(prev.cp204Payment);
      const nextPenalty =
        partial.underEstimatePenalty !== undefined
          ? safeNum(partial.underEstimatePenalty)
          : safeNum(prev.underEstimatePenalty);
      const nextBalance = Number((nextTotal - nextCp204 + nextPenalty).toFixed(2));
      const matched = findMatchedClient(prev, clientLookup);
      return applyMalaysianJobRules(
        {
          ...prev,
          ...partial,
          finalTaxPayable: nextBalance,
          taxPayable: nextBalance,
        },
        { hasBusinessSource: hasIndividualBusinessIncomeSource(matched) }
      );
    });
  };

  const handleRecomputeDeadlines = () => {
    if (effectiveReadOnly) return;
    setForm((prev) => {
      const matchedClient = findMatchedClient(prev, clientLookup);
      let nextFye = prev.fye || '';
      if (extractFyeMonth(nextFye) === null) {
        if (matchedClient?.fye) {
          nextFye = formatFyeTwoDigit(matchedClient.fye) || matchedClient.fye.trim();
        }
      }
      return applyMalaysianJobRules(
        { ...prev, fye: nextFye },
        {
          forceRecomputeBaseDeadlines: true,
          hasBusinessSource: hasIndividualBusinessIncomeSource(matchedClient),
        }
      );
    });
  };

  const handleSelectClient = (found: ClientRecord | null) => {
    if (!found) {
      patchForm({ clientDocId: '', clientId: '', clientName: '' });
      return;
    }
    const normalizedClientFye = found.fye
      ? formatFyeTwoDigit(found.fye) || found.fye.trim()
      : form.fye;
    const fyeChanged = Boolean(normalizedClientFye && normalizedClientFye !== form.fye);
    let rosSuggestedDue = '';
    if (
      form.module === 'Ad Hoc' &&
      form.jobType === 'ROS' &&
      !form.internalDeadline &&
      found.lastAgmDate &&
      isIsoDateString(found.lastAgmDate)
    ) {
      const agmDt = new Date(`${found.lastAgmDate}T00:00:00`);
      if (!Number.isNaN(agmDt.getTime())) {
        agmDt.setDate(agmDt.getDate() + 60);
        rosSuggestedDue = `${agmDt.getFullYear()}-${String(agmDt.getMonth() + 1).padStart(
          2,
          '0'
        )}-${String(agmDt.getDate()).padStart(2, '0')}`;
      }
    }
    const isExplicitCp500Job = isIndividualCp500JobType(form.jobType);
    const shouldAutoSelectPartnership =
      !job &&
      !isExplicitCp500Job &&
      isPartnershipCategory(found.category) &&
      !(lockModule && (form.module === 'Form E' || form.module === 'Ad Hoc'));
    const shouldAutoSelectIndividual =
      !job &&
      !isExplicitCp500Job &&
      found.category === 'Individual' &&
      (form.module === 'Individual' ||
        (!lockModule && form.module !== 'Form E' && form.module !== 'Ad Hoc'));
    const autoCategoryPatch: Partial<JobSavePayload> = shouldAutoSelectPartnership
      ? (() => {
          const autoType: JobType = 'Form P';
          const dl = computeNonCorporateDeadlines('Individual', autoType, form.ya, false);
          const nextDocs = isUntouchedDefaultDocs(form.documentsProvided)
            ? createDefaultDocumentsProvided('Individual', autoType)
            : form.documentsProvided;
          return {
            module: 'Individual' as JobModule,
            jobType: autoType,
            formType: autoType,
            originalStatutoryDeadline: dl.statutory,
            lhdnEot1: dl.grace,
            documentsProvided: nextDocs,
          };
        })()
      : shouldAutoSelectIndividual
      ? (() => {
          const autoType = getDefaultIndividualJobType(found);
          const hasBiz = hasIndividualBusinessIncomeSource(found);
          const dl = computeNonCorporateDeadlines('Individual', autoType, form.ya, hasBiz);
          const nextDocs = isUntouchedDefaultDocs(form.documentsProvided)
            ? createDefaultDocumentsProvided('Individual', autoType)
            : form.documentsProvided;
          return {
            module: 'Individual' as JobModule,
            jobType: autoType,
            formType: autoType,
            originalStatutoryDeadline: dl.statutory,
            lhdnEot1: dl.grace,
            documentsProvided: nextDocs,
          };
        })()
      : !job && form.jobType === 'Form TP'
      ? (() => {
          const dl = computeNonCorporateDeadlines(
            'Individual',
            'Form TP',
            form.ya,
            hasIndividualBusinessIncomeSource(found)
          );
          return {
            originalStatutoryDeadline: dl.statutory,
            lhdnEot1: dl.grace,
          };
        })()
      : {};
    const isNewFormE = !job && (form.module === 'Form E' || form.jobType === 'Form E');
    const operatingBiz =
      isNewFormE && found.category === 'Individual' ? getPrimaryOperatingBusiness(found) : null;
    const resolvedEmployerOrClientName = operatingBiz?.businessName || found.clientName;
    patchForm(
      {
        clientDocId: found.id,
        clientId: found.clientId,
        clientName: resolvedEmployerOrClientName,
        groupId: found.groupId || form.groupId,
        fye: normalizedClientFye,
        taxPic: found.taxPic || form.taxPic,
        auditor: found.auditor || form.auditor,
        personNo: found.personNo || form.personNo,
        trackTaxPayment: found.taxPaymentService === 'Yes',
        ...autoCategoryPatch,
        ...(rosSuggestedDue ? { internalDeadline: rosSuggestedDue } : {}),
      },
      fyeChanged && !shouldAutoSelectIndividual && !shouldAutoSelectPartnership
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (effectiveReadOnly) return;
    if (!liveForm.jobCode.trim() || !liveForm.clientId.trim() || !liveForm.clientName.trim()) {
      setError('Job ID, Client ID, and Client Name are required.');
      setTab('basic');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const normalizedFye = formatFyeTwoDigit(liveForm.fye);
      const payloadToSave = { ...liveForm, fye: normalizedFye || liveForm.fye };
      await saveJob(
        payloadToSave,
        job?.id,
        auditRemarks.trim() || undefined
      );
      onSaved?.({
        jobCode: payloadToSave.jobCode,
        module: payloadToSave.module,
        jobType: payloadToSave.jobType,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save job.');
    } finally {
      setSaving(false);
    }
  };

  const inputCls =
    'w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700 disabled:bg-slate-50 disabled:text-slate-500';
  const labelCls = 'block text-[11px] font-medium text-slate-600 mb-1';

  const documentsList: DocumentProvidedItem[] =
    liveForm.documentsProvided && liveForm.documentsProvided.length > 0
      ? liveForm.documentsProvided
      : createDefaultDocumentsProvided(liveForm.module, liveForm.jobType);
  const docsReceivedCount = documentsList.filter((d) => d.status === 'Received').length;
  const docsApplicableCount = documentsList.filter((d) => d.status !== 'N/A').length;
  const docsPendingCount = documentsList.filter((d) => d.status === 'Pending').length;
  const docsNaCount = documentsList.filter((d) => d.status === 'N/A').length;
  const docsCountBadge = `(${docsReceivedCount}/${docsApplicableCount})`;

  const updateDocumentItem = (
    docId: string,
    patch: Partial<DocumentProvidedItem>
  ) => {
    const todayIso = new Date().toISOString().slice(0, 10);
    const nextList = documentsList.map((d) => {
      if (d.id !== docId) return d;
      const updated = { ...d, ...patch };
      if (patch.status === 'Received' && !updated.receivedDate) {
        updated.receivedDate = todayIso;
      }
      return updated;
    });
    patchForm({ documentsProvided: nextList });
  };

  const removeDocumentItem = (docId: string) => {
    const nextList = documentsList.filter((d) => d.id !== docId);
    patchForm({ documentsProvided: nextList });
  };

  const handleAddCustomDocument = () => {
    const trimmed = customDocTitle.trim();
    if (!trimmed || effectiveReadOnly) return;
    const newItem: DocumentProvidedItem = {
      id: `doc_custom_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      item: trimmed.slice(0, 160),
      status: 'Pending',
      receivedDate: '',
      notes: '',
      isCustom: true,
    };
    patchForm({ documentsProvided: [...documentsList, newItem] });
    setCustomDocTitle('');
  };

  const handleResetDefaultDocuments = () => {
    if (effectiveReadOnly) return;
    patchForm({
      documentsProvided: createDefaultDocumentsProvided(liveForm.module, liveForm.jobType),
    });
  };

  const TABS: ReadonlyArray<{ id: JobModalTab; label: string }> =
    modalVariant === 'individual'
      ? [
          { id: 'basic', label: '1. Basic & Deadline' },
          { id: 'documents', label: `2. Documents Provided ${docsCountBadge}` },
          { id: 'submission', label: '3. Tax Return & Payment' },
          { id: 'remarks', label: '4. Fee & Remarks' },
          { id: 'audit', label: `5. Audit Trail${job ? ` (${jobAuditLog.length})` : ''}` },
        ]
      : modalVariant === 'forme'
      ? [
          { id: 'basic', label: '1. Employer & Deadline' },
          { id: 'documents', label: `2. Documents Provided ${docsCountBadge}` },
          { id: 'submission', label: '3. Form E & CP8D Submission' },
          { id: 'remarks', label: '4. Fee & Remarks' },
          { id: 'audit', label: `5. Audit Trail${job ? ` (${jobAuditLog.length})` : ''}` },
        ]
      : modalVariant === 'adhoc'
      ? [
          { id: 'basic', label: '1. Engagement Details' },
          { id: 'documents', label: `2. Documents Provided ${docsCountBadge}` },
          { id: 'submission', label: '3. Progress & Deliverables' },
          { id: 'remarks', label: '4. Fee & Remarks' },
          { id: 'audit', label: `5. Audit Trail${job ? ` (${jobAuditLog.length})` : ''}` },
        ]
      : [
          { id: 'basic', label: 'Basic' },
          { id: 'deadlines', label: 'Deadlines' },
          { id: 'documents', label: `Documents Provided ${docsCountBadge}` },
          { id: 'progress', label: 'Progress & Submission' },
          { id: 'submission', label: 'Tax Submission' },
          { id: 'remarks', label: 'Remarks' },
          { id: 'audit', label: `Audit Trail${job ? ` (${jobAuditLog.length})` : ''}` },
        ];

  const activeTab: JobModalTab = TABS.some((t) => t.id === tab) ? tab : 'basic';

  const renderDocumentsProvidedTab = () => {
    const pct =
      docsApplicableCount > 0 ? Math.round((docsReceivedCount / docsApplicableCount) * 100) : 100;
    return (
      <div className="space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg bg-slate-50 border border-slate-200">
          <div className="flex items-center gap-2">
            <FileCheck2 className="w-4 h-4 text-teal-700 shrink-0" />
            <div>
              <div className="text-xs font-semibold text-slate-900">
                Documents Provided Checklist{' '}
                <span className="font-mono text-teal-700">{docsCountBadge}</span>
              </div>
              <div className="text-[11px] text-slate-500">
                {docsReceivedCount} Received · {docsPendingCount} Pending
                {docsNaCount > 0 ? ` · ${docsNaCount} N/A` : ''}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <div className="w-28 h-2 bg-slate-200 rounded-full overflow-hidden">
              <div
                className="h-full bg-teal-600 transition-all"
                style={{ width: `${pct}%` }}
              />
            </div>
            <span className="text-[11px] font-mono font-semibold text-slate-700">{pct}%</span>
            {!effectiveReadOnly && (
              <button
                type="button"
                onClick={handleResetDefaultDocuments}
                className="text-[11px] font-medium text-slate-500 hover:text-teal-700 hover:underline"
                title="Reset to default document checklist for this job category"
              >
                Reset Defaults
              </button>
            )}
          </div>
        </div>

        <div className="border border-slate-200 rounded-lg overflow-x-auto bg-white">
          <table className="w-full text-xs border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="w-8 px-2.5 py-2 text-center font-semibold">#</th>
                <th className="px-3 py-2 text-left font-semibold min-w-[230px]">Document Item</th>
                <th className="px-2.5 py-2 text-left font-semibold w-[125px]">Status</th>
                <th className="px-2.5 py-2 text-left font-semibold w-[140px]">Received Date</th>
                <th className="px-2.5 py-2 text-left font-semibold min-w-[180px]">Notes</th>
                {!effectiveReadOnly && (
                  <th className="w-9 px-2 py-2 text-center font-semibold" aria-label="Remove" />
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {documentsList.length === 0 ? (
                <tr>
                  <td
                    colSpan={effectiveReadOnly ? 5 : 6}
                    className="px-4 py-8 text-center text-xs text-slate-500"
                  >
                    No document checklist items yet. Add a custom document below or click Reset Defaults.
                  </td>
                </tr>
              ) : (
                documentsList.map((docItem, index) => {
                  const statusColorCls =
                    docItem.status === 'Received'
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : docItem.status === 'N/A'
                      ? 'bg-slate-100 text-slate-500 border-slate-200'
                      : 'bg-amber-50 text-amber-800 border-amber-200';
                  return (
                    <tr
                      key={docItem.id}
                      className={docItem.status === 'N/A' ? 'bg-slate-50/50' : 'hover:bg-slate-50/70'}
                    >
                      <td className="px-2.5 py-2 text-center font-mono text-[11px] text-slate-400">
                        {index + 1}
                      </td>
                      <td className="px-3 py-2">
                        {docItem.isCustom && !effectiveReadOnly ? (
                          <input
                            type="text"
                            maxLength={160}
                            value={docItem.item}
                            onChange={(e) =>
                              updateDocumentItem(docItem.id, { item: e.target.value })
                            }
                            className="w-full px-2 py-1 text-xs bg-white border border-slate-200 rounded focus:outline-none focus:border-teal-600"
                          />
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`font-medium ${
                                docItem.status === 'N/A'
                                  ? 'line-through text-slate-400'
                                  : 'text-slate-800'
                              }`}
                            >
                              {docItem.item}
                            </span>
                            {docItem.isCustom && (
                              <span className="px-1.5 py-0.2 rounded text-[10px] font-medium bg-sky-50 text-sky-700 border border-sky-200">
                                Custom
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="px-2.5 py-2">
                        <select
                          disabled={effectiveReadOnly}
                          value={docItem.status}
                          onChange={(e) =>
                            updateDocumentItem(docItem.id, {
                              status: e.target.value as DocumentProvidedStatus,
                            })
                          }
                          className={`w-full px-2 py-1 text-xs font-medium rounded border focus:outline-none focus:ring-2 focus:ring-teal-600/20 disabled:opacity-70 ${statusColorCls}`}
                        >
                          <option value="Pending">Pending</option>
                          <option value="Received">Received</option>
                          <option value="N/A">N/A</option>
                        </select>
                      </td>
                      <td className="px-2.5 py-2">
                        <input
                          type="date"
                          disabled={effectiveReadOnly || docItem.status === 'N/A'}
                          value={docItem.receivedDate || ''}
                          onChange={(e) =>
                            updateDocumentItem(docItem.id, { receivedDate: e.target.value })
                          }
                          className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-200 rounded focus:outline-none focus:border-teal-600 disabled:bg-slate-50 disabled:text-slate-400"
                        />
                      </td>
                      <td className="px-2.5 py-2">
                        <input
                          type="text"
                          maxLength={250}
                          disabled={effectiveReadOnly}
                          value={docItem.notes || ''}
                          onChange={(e) =>
                            updateDocumentItem(docItem.id, { notes: e.target.value })
                          }
                          placeholder="e.g. Via WhatsApp / Partial"
                          className="w-full px-2 py-1 text-xs bg-white border border-slate-200 rounded focus:outline-none focus:border-teal-600 disabled:bg-slate-50 disabled:text-slate-500"
                        />
                      </td>
                      {!effectiveReadOnly && (
                        <td className="px-2 py-2 text-center">
                          <button
                            type="button"
                            onClick={() => removeDocumentItem(docItem.id)}
                            className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                            title="Remove document item"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {!effectiveReadOnly && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <input
              type="text"
              maxLength={160}
              value={customDocTitle}
              onChange={(e) => setCustomDocTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddCustomDocument();
                }
              }}
              placeholder="Enter custom document name (e.g. Hire Purchase Schedule, Donation Receipt)..."
              className="flex-1 min-w-[240px] px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
            />
            <button
              type="button"
              onClick={handleAddCustomDocument}
              disabled={!customDocTitle.trim()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-md disabled:opacity-50 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Custom Document
            </button>
          </div>
        )}
      </div>
    );
  };

  const billingStatusOptions = buildDynamicSelectOptions(
    getSettingsByGroup('BILLING_STATUS'),
    BILLING_STATUS_OPTIONS,
    liveForm.billingStatus
  );

  const renderAuditTrailTable = () => (
    <div className="space-y-2.5">
      <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
        <History className="w-3.5 h-3.5 text-teal-700" />
        <span>Job Change &amp; Handover History ({jobAuditLog.length})</span>
      </div>
      {!job || jobAuditLog.length === 0 ? (
        <div className="p-6 rounded-lg border border-dashed border-slate-200 text-center text-xs text-slate-500">
          {job
            ? 'No audit log entries recorded yet for this job.'
            : 'Audit trail entries will be recorded automatically once this job is created.'}
        </div>
      ) : (
        <div className="max-h-72 overflow-y-auto border border-slate-200 rounded-lg">
          <table className="w-full text-[11px] border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
              <tr>
                <th className="px-2.5 py-1.5 text-left font-semibold">Date</th>
                <th className="px-2.5 py-1.5 text-left font-semibold">Transition</th>
                <th className="px-2.5 py-1.5 text-left font-semibold">User</th>
                <th className="px-2.5 py-1.5 text-left font-semibold">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {jobAuditLog.slice(0, 30).map((h) => (
                <tr key={h.id}>
                  <td className="px-2.5 py-1.5 font-mono text-slate-600 whitespace-nowrap">
                    {h.timestamp?.toDate
                      ? h.timestamp.toDate().toLocaleDateString('en-MY', {
                          day: '2-digit',
                          month: 'short',
                          year: 'numeric',
                        })
                      : 'Just now'}
                  </td>
                  <td className="px-2.5 py-1.5 text-slate-700 whitespace-nowrap">
                    {h.action === 'PIC_HANDOVER' ? (
                      <span className="inline-flex items-center gap-1">
                        <span className="px-1.5 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200 text-[10px] font-semibold">
                          PIC Handover
                        </span>
                        <span>
                          {h.oldStatus || 'Unassigned'} → {h.newStatus || 'Unassigned'}
                        </span>
                      </span>
                    ) : h.oldStatus ? (
                      `${h.oldStatus} → ${h.newStatus}`
                    ) : (
                      h.newStatus
                    )}
                  </td>
                  <td className="px-2.5 py-1.5 text-slate-600 whitespace-nowrap">{h.user}</td>
                  <td className="px-2.5 py-1.5 text-slate-600">{h.remarks}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );

  const getCorrStatusColor = (st: string): string | undefined => {
    switch (st) {
      case 'Completed':
        return '#047857';
      case 'In Progress':
        return '#0369a1';
      case 'Pending':
        return '#d97706';
      case 'No Action Required':
        return '#64748b';
      case 'Cancelled':
        return '#94a3b8';
      default:
        return undefined;
    }
  };

  const renderLinkedCorrespondenceSection = (collapsible: boolean) => {
    const isExpanded = !collapsible || showLinkedCorr;
    const count = linkedCorrespondence.length;

    return (
      <div className="pt-3 border-t border-slate-200">
        {collapsible ? (
          <button
            type="button"
            onClick={() => setShowLinkedCorr((prev) => !prev)}
            className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 hover:bg-slate-100/80 border border-slate-200 text-left transition-colors"
          >
            <span className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800">
              {isExpanded ? (
                <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
              )}
              <Mail className="w-3.5 h-3.5 text-teal-700" />
              <span>Linked Correspondence ({count})</span>
            </span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                count > 0
                  ? 'bg-teal-50 text-teal-700 border border-teal-200'
                  : 'bg-slate-100 text-slate-500 border border-slate-200'
              }`}
            >
              {count > 0 ? `${count} linked` : 'None'}
            </span>
          </button>
        ) : (
          <div className="flex items-center justify-between gap-2 mb-2">
            <h4 className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
              <Mail className="w-3.5 h-3.5 text-teal-700" />
              Linked Correspondence ({count})
            </h4>
            <span className="text-[11px] text-slate-500">
              Letters &amp; notices linked to{' '}
              <span className="font-mono font-semibold text-slate-700">
                {job?.jobCode || liveForm.jobCode || 'this job'}
              </span>
            </span>
          </div>
        )}

        {isExpanded && (
          <div className={collapsible ? 'mt-2' : ''}>
            {count === 0 ? (
              <div className="p-4 rounded-lg border border-dashed border-slate-200 bg-slate-50/50 text-center text-xs text-slate-500">
                No correspondence linked to this job yet. Link letters or notices in the
                Correspondence register by selecting this Job ID.
              </div>
            ) : (
              <div className="max-h-60 overflow-auto border border-slate-200 rounded-lg bg-white">
                <table className="w-full text-[11px] border-collapse">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
                    <tr>
                      <th className="px-2.5 py-1.5 text-left font-semibold whitespace-nowrap">
                        Corr. ID
                      </th>
                      <th className="px-2.5 py-1.5 text-left font-semibold whitespace-nowrap">
                        Date Received
                      </th>
                      <th className="px-2.5 py-1.5 text-left font-semibold whitespace-nowrap">
                        Category / Letter Type
                      </th>
                      <th className="px-2.5 py-1.5 text-left font-semibold min-w-[180px]">
                        Subject &amp; Ref No.
                      </th>
                      <th className="px-2.5 py-1.5 text-left font-semibold whitespace-nowrap">
                        Due Date
                      </th>
                      <th className="px-2.5 py-1.5 text-left font-semibold whitespace-nowrap">
                        PIC
                      </th>
                      <th className="px-2.5 py-1.5 text-left font-semibold whitespace-nowrap">
                        Action Status
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {linkedCorrespondence.map((c) => (
                      <tr key={c.id} className="hover:bg-slate-50/70 align-top">
                        <td className="px-2.5 py-1.5 font-mono font-semibold text-slate-800 whitespace-nowrap">
                          {c.correspondenceId || '—'}
                        </td>
                        <td className="px-2.5 py-1.5 font-mono text-slate-600 whitespace-nowrap">
                          {formatDateDDMMYYYY(c.dateReceived) || '—'}
                        </td>
                        <td className="px-2.5 py-1.5 text-slate-700 whitespace-nowrap">
                          <span className="font-medium text-slate-800">{c.category || '—'}</span>
                          {c.letterType && (
                            <span className="text-slate-500"> · {c.letterType}</span>
                          )}
                        </td>
                        <td className="px-2.5 py-1.5 text-slate-800">
                          <div className="font-medium leading-snug">{c.letterSubject || '—'}</div>
                          {c.letterReferenceNo && (
                            <div className="text-[10px] font-mono text-slate-500 mt-0.5">
                              Ref: {c.letterReferenceNo}
                            </div>
                          )}
                        </td>
                        <td className="px-2.5 py-1.5 font-mono text-slate-700 whitespace-nowrap">
                          {formatDateDDMMYYYY(c.dueDate) || '—'}
                        </td>
                        <td className="px-2.5 py-1.5 text-slate-700 whitespace-nowrap">
                          {c.pic || '—'}
                        </td>
                        <td className="px-2.5 py-1.5 whitespace-nowrap">
                          <StatusPill
                            group="CORRESPONDENCE_STATUS"
                            value={c.actionStatus}
                            customColor={getCorrStatusColor(c.actionStatus)}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className={`fixed inset-0 ${zIndexClass} flex items-center justify-center p-3 sm:p-5 no-print`}>
      <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]" onClick={onClose} />
      <div className="relative z-10 w-full max-w-4xl max-h-[90vh] bg-white border border-slate-200 rounded-xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="shrink-0 px-5 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <h3 className="font-display font-bold text-base text-slate-900 truncate">
              {job ? `Job ${job.jobCode}` : `New ${liveForm.module} Job`}
            </h3>
            <StatusPill group={statusGroup} value={liveForm.status} />
            {liveForm.jobType && (
              <span className="text-xs font-mono text-slate-500">· {liveForm.jobType}</span>
            )}
            {overdueDays > 0 && (
              <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-semibold leading-none">
                {formatOverdueLabel(overdueDays)}
              </span>
            )}
            {effectiveReadOnly && (
              <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                <Lock className="w-3 h-3" />
                {isCompletedLocked ? 'Completed (Manager/Admin to reopen)' : 'Read-Only'}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded text-slate-500 hover:bg-slate-200/70"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Category-Tailored Compact Tabs */}
        <div className="px-5 pt-1.5 border-b border-slate-200 bg-white flex items-center gap-1 overflow-x-auto shrink-0">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-3.5 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === t.id
                  ? 'border-teal-700 text-teal-800 bg-teal-50/40'
                  : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="flex-1 flex flex-col min-h-0 overflow-hidden"
        >
          <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
            {error && (
              <div className="p-2.5 rounded bg-rose-50 border border-rose-200 text-xs text-rose-800">
                {error}
              </div>
            )}

            <datalist id="job-ya-seq-list">
              {YA_SEQUENCE_SUGGESTIONS.map((seq) => (
                <option key={seq} value={seq} />
              ))}
            </datalist>

            {/* ==================== NON-CORPORATE MODAL VIEWS (Individual, Form E, Ad Hoc) ==================== */}
            {isNonCorporateModal && activeTab === 'basic' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label className={labelCls}>Job ID *</label>
                    <input
                      required
                      maxLength={40}
                      disabled={effectiveReadOnly}
                      value={liveForm.jobCode}
                      onChange={(e) => patchForm({ jobCode: e.target.value })}
                      className={`${inputCls} font-mono`}
                    />
                  </div>
                  <div className="sm:col-span-2 lg:col-span-3">
                    <ClientSelectorField
                      clients={clients}
                      value={liveForm.clientId}
                      onSelectClient={handleSelectClient}
                      disabled={effectiveReadOnly}
                      label={
                        modalVariant === 'forme'
                          ? 'Employer Selector (Search by Client ID, Company Name, SSM No. or TIN) *'
                          : 'Client Selector (Search by ID, Name, IC/SSM No. or TIN) *'
                      }
                    />
                  </div>

                  <div>
                    <label className={labelCls}>Client ID *</label>
                    <input
                      required
                      maxLength={40}
                      disabled={effectiveReadOnly}
                      value={liveForm.clientId}
                      onChange={(e) => {
                        const nextClientId = e.target.value;
                        const matched = findMatchedClient({ clientId: nextClientId }, clientLookup);
                        if (matched) {
                          const isExplicitCp500 = isIndividualCp500JobType(form.jobType);
                          const shouldAutoPartnership =
                            !job &&
                            !isExplicitCp500 &&
                            isPartnershipCategory(matched.category) &&
                            matched.id !== form.clientDocId &&
                            !(lockModule && (form.module === 'Form E' || form.module === 'Ad Hoc'));
                          const shouldAutoIndiv =
                            !job &&
                            !isExplicitCp500 &&
                            matched.category === 'Individual' &&
                            matched.id !== form.clientDocId &&
                            (form.module === 'Individual' ||
                              (!lockModule && form.module !== 'Form E' && form.module !== 'Ad Hoc'));
                          const autoPatch: Partial<JobSavePayload> = shouldAutoPartnership
                            ? (() => {
                                const autoType: JobType = 'Form P';
                                const dl = computeNonCorporateDeadlines(
                                  'Individual',
                                  autoType,
                                  form.ya,
                                  false
                                );
                                const nextDocs = isUntouchedDefaultDocs(form.documentsProvided)
                                  ? createDefaultDocumentsProvided('Individual', autoType)
                                  : form.documentsProvided;
                                return {
                                  module: 'Individual' as JobModule,
                                  jobType: autoType,
                                  formType: autoType,
                                  originalStatutoryDeadline: dl.statutory,
                                  lhdnEot1: dl.grace,
                                  documentsProvided: nextDocs,
                                };
                              })()
                            : shouldAutoIndiv
                            ? (() => {
                                const autoType = getDefaultIndividualJobType(matched);
                                const dl = computeNonCorporateDeadlines(
                                  'Individual',
                                  autoType,
                                  form.ya,
                                  hasIndividualBusinessIncomeSource(matched)
                                );
                                const nextDocs = isUntouchedDefaultDocs(form.documentsProvided)
                                  ? createDefaultDocumentsProvided('Individual', autoType)
                                  : form.documentsProvided;
                                return {
                                  module: 'Individual' as JobModule,
                                  jobType: autoType,
                                  formType: autoType,
                                  originalStatutoryDeadline: dl.statutory,
                                  lhdnEot1: dl.grace,
                                  documentsProvided: nextDocs,
                                };
                              })()
                            : !job && form.jobType === 'Form TP'
                            ? (() => {
                                const dl = computeNonCorporateDeadlines(
                                  'Individual',
                                  'Form TP',
                                  form.ya,
                                  hasIndividualBusinessIncomeSource(matched)
                                );
                                return {
                                  originalStatutoryDeadline: dl.statutory,
                                  lhdnEot1: dl.grace,
                                };
                              })()
                            : {};
                          const isNewFormEMatch =
                            !job && (form.module === 'Form E' || form.jobType === 'Form E');
                          const matchedOperatingBiz =
                            isNewFormEMatch && matched.category === 'Individual'
                              ? getPrimaryOperatingBusiness(matched)
                              : null;
                          patchForm({
                            clientId: nextClientId,
                            clientDocId: matched.id,
                            clientName:
                              liveForm.clientName ||
                              matchedOperatingBiz?.businessName ||
                              matched.clientName,
                            taxPic: liveForm.taxPic || matched.taxPic,
                            ...autoPatch,
                          });
                        } else {
                          patchForm({ clientId: nextClientId });
                        }
                      }}
                      className={`${inputCls} font-mono`}
                    />
                  </div>

                  {modalVariant === 'forme' ? (
                    <>
                      <div className="sm:col-span-2">
                        <label className={labelCls}>Employer Name *</label>
                        <input
                          required
                          maxLength={200}
                          disabled={effectiveReadOnly}
                          value={liveForm.clientName}
                          onChange={(e) => patchForm({ clientName: e.target.value })}
                          className={inputCls}
                        />
                      </div>
                      <div>
                        <label className={labelCls}>E Number (Client Master)</label>
                        <div className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md text-slate-700 truncate">
                          {getClientEffectiveEmployerENumber(matchedClientRecord) || '— Not set —'}
                        </div>
                      </div>
                    </>
                  ) : (
                    <div className="sm:col-span-2 lg:col-span-3">
                      <label className={labelCls}>Client Name *</label>
                      <input
                        required
                        maxLength={200}
                        disabled={effectiveReadOnly}
                        value={liveForm.clientName}
                        onChange={(e) => patchForm({ clientName: e.target.value })}
                        className={inputCls}
                      />
                    </div>
                  )}

                  {modalVariant === 'individual' && (
                    <>
                      <div>
                        <label className={labelCls}>YA *</label>
                        <input
                          maxLength={16}
                          disabled={effectiveReadOnly}
                          value={liveForm.ya}
                          onChange={(e) => {
                            const nextYa = e.target.value;
                            const isTpTfBiz =
                              (liveForm.jobType === 'Form TP' || liveForm.jobType === 'Form TF') &&
                              (liveForm.originalStatutoryDeadline || '').endsWith('-06-30');
                            const dl = computeNonCorporateDeadlines(
                              'Individual',
                              liveForm.jobType || 'Form BE',
                              nextYa,
                              isTpTfBiz
                            );
                            patchForm(
                              {
                                ya: nextYa,
                                originalStatutoryDeadline: dl.statutory,
                                lhdnEot1: dl.grace,
                              },
                              false
                            );
                          }}
                          placeholder="2025"
                          className={`${inputCls} font-mono tabular-nums`}
                        />
                      </div>
                      <div>
                        <label className={labelCls}>Form Type *</label>
                        <select
                          disabled={effectiveReadOnly}
                          value={liveForm.jobType || 'Form BE'}
                          onChange={(e) => {
                            const nextType = e.target.value as JobType;
                            const hasBiz =
                              nextType === 'Form TP'
                                ? hasIndividualBusinessIncomeSource(matchedClientRecord)
                                : false;
                            const dl = computeNonCorporateDeadlines(
                              'Individual',
                              nextType,
                              liveForm.ya,
                              hasBiz
                            );
                            const nextDocs = isUntouchedDefaultDocs(form.documentsProvided)
                              ? createDefaultDocumentsProvided('Individual', nextType)
                              : form.documentsProvided;
                            patchForm(
                              {
                                jobType: nextType,
                                formType: nextType,
                                originalStatutoryDeadline: dl.statutory,
                                lhdnEot1: dl.grace,
                                documentsProvided: nextDocs,
                              },
                              false
                            );
                          }}
                          className={inputCls}
                        >
                          {INDIVIDUAL_FORM_TYPES.map((ft) => (
                            <option key={ft} value={ft}>
                              {formatJobTypeOptionLabel(ft)}
                            </option>
                          ))}
                        </select>
                        {(matchedClientRecord?.category === 'Individual' ||
                          isPartnershipCategory(matchedClientRecord?.category)) && (
                          <div className="mt-1 flex flex-wrap items-center gap-1">
                            <span className="text-[10px] text-slate-500">Client profile:</span>
                            {isPartnershipCategory(matchedClientRecord?.category) ? (
                              <span
                                title="Partnership entity — defaults to Form P"
                                className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold leading-none bg-violet-50 text-violet-700 border border-violet-200"
                              >
                                Partnership (Form P)
                              </span>
                            ) : (
                              getIndividualIncomeTypeBadges(matchedClientRecord).map((b) => (
                                <span
                                  key={b.key}
                                  title={b.fullLabel}
                                  className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold leading-none ${b.pillClasses}`}
                                >
                                  {b.label}
                                </span>
                              ))
                            )}
                          </div>
                        )}
                      </div>
                    </>
                  )}

                  {modalVariant === 'forme' && (
                    <div>
                      <label className={labelCls}>YA *</label>
                      <input
                        maxLength={16}
                        disabled={effectiveReadOnly}
                        value={liveForm.ya}
                        onChange={(e) => {
                          const nextYa = e.target.value;
                          const dl = computeNonCorporateDeadlines('Form E', 'Form E', nextYa);
                          patchForm(
                            {
                              ya: nextYa,
                              originalStatutoryDeadline: dl.statutory,
                              lhdnEot1: dl.grace,
                            },
                            false
                          );
                        }}
                        placeholder="2025"
                        className={`${inputCls} font-mono tabular-nums`}
                      />
                    </div>
                  )}

                  {modalVariant === 'adhoc' && (
                    <>
                      <div>
                        <label className={labelCls}>Engagement / Task Type *</label>
                        <select
                          disabled={effectiveReadOnly}
                          value={liveForm.jobType || 'Tax Audit'}
                          onChange={(e) => {
                            const nextType = e.target.value as JobType;
                            const nextDocs = isUntouchedDefaultDocs(form.documentsProvided)
                              ? createDefaultDocumentsProvided('Ad Hoc', nextType)
                              : form.documentsProvided;
                            const shouldSyncCode =
                              !job &&
                              ADHOC_AUTO_CODE_REGEX.test((liveForm.jobCode || '').trim());
                            patchForm({
                              jobType: nextType,
                              formType: nextType,
                              documentsProvided: nextDocs,
                              ...(shouldSyncCode
                                ? {
                                    jobCode: formatAdhocJobCode(
                                      nextType,
                                      liveForm.ya,
                                      liveForm.jobCode
                                    ),
                                  }
                                : {}),
                            });
                          }}
                          className={inputCls}
                        >
                          {ADHOC_TASK_TYPES.map((t) => (
                            <option key={t} value={t}>
                              {formatJobTypeOptionLabel(t)}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="sm:col-span-2 lg:col-span-3">
                        <label className={labelCls}>Service / Task Description</label>
                        <input
                          maxLength={240}
                          disabled={effectiveReadOnly}
                          value={liveForm.serviceDescription || ''}
                          onChange={(e) => patchForm({ serviceDescription: e.target.value })}
                          placeholder="e.g. ROS Annual Return Filing / LHDN Field Audit YA 2022–2024 / CKHT 1A Disposal"
                          className={inputCls}
                        />
                      </div>
                    </>
                  )}

                  <div>
                    <label className={labelCls}>PIC</label>
                    <select
                      disabled={effectiveReadOnly}
                      value={(liveForm.taxPic || '').trim() === '-' ? '' : liveForm.taxPic || ''}
                      onChange={(e) => patchForm({ taxPic: e.target.value })}
                      className={inputCls}
                    >
                      {staffAssignOptions.map((opt) => (
                        <option key={`nc-pic-${opt.value || '__blank__'}`} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    {liveForm.previousPic && (
                      <p className="mt-1 text-[10px] text-slate-500">
                        Prev: <span className="font-medium text-slate-700">{liveForm.previousPic}</span>
                      </p>
                    )}
                  </div>
                  <div>
                    <label className={labelCls}>Reviewer</label>
                    <select
                      disabled={effectiveReadOnly}
                      value={(liveForm.reviewer || '').trim() === '-' ? '' : liveForm.reviewer || ''}
                      onChange={(e) => patchForm({ reviewer: e.target.value })}
                      className={inputCls}
                    >
                      {staffAssignOptions.map((opt) => (
                        <option key={`nc-rev-${opt.value || '__blank__'}`} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className={labelCls}>Overall Status</label>
                    <select
                      disabled={effectiveReadOnly}
                      value={liveForm.status}
                      onChange={(e) =>
                        patchForm({
                          status: e.target.value,
                          statusDate: liveForm.statusDate || new Date().toISOString().slice(0, 10),
                        })
                      }
                      className={inputCls}
                    >
                      {statusOptionGroups.map((grp) => (
                        <optgroup key={grp.label} label={grp.label}>
                          {grp.options.map((s) => (
                            <option key={s.value} value={s.value}>
                              {s.label}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                  </div>

                  {modalVariant === 'adhoc' && (
                    <>
                      <div>
                        <label className={labelCls}>
                          Target Due Date
                          {liveForm.jobType === 'ROS' && (
                            <span className="ml-1.5 inline-block text-[10px] font-medium text-teal-700">
                              (Due within 60 days after AGM)
                            </span>
                          )}
                        </label>
                        <input
                          type="date"
                          disabled={effectiveReadOnly}
                          value={liveForm.internalDeadline || ''}
                          onChange={(e) => patchForm({ internalDeadline: e.target.value })}
                          className={`${inputCls} font-mono tabular-nums`}
                        />
                        {liveForm.jobType === 'ROS' && (
                          <p className="mt-1 text-[10px] text-teal-700 font-medium">
                            Due within 60 days after AGM
                            {matchedClientRecord?.lastAgmDate && (
                              <span className="ml-1 font-mono text-slate-600">
                                · Client Last AGM:{' '}
                                {formatDateDDMMYYYY(matchedClientRecord.lastAgmDate)}
                              </span>
                            )}
                          </p>
                        )}
                      </div>
                      <div>
                        <label className={labelCls}>YA (Optional)</label>
                        <input
                          maxLength={16}
                          disabled={effectiveReadOnly}
                          value={liveForm.ya}
                          onChange={(e) => patchForm({ ya: e.target.value })}
                          placeholder="e.g. 2025"
                          className={`${inputCls} font-mono tabular-nums`}
                        />
                      </div>
                    </>
                  )}
                </div>

                {/* Statutory & e-Filing Deadline Card for Individual and Form E */}
                {(modalVariant === 'individual' || modalVariant === 'forme') && (() => {
                  const isTpOrTf =
                    modalVariant === 'individual' &&
                    (liveForm.jobType === 'Form TP' || liveForm.jobType === 'Form TF');
                  const isTpTfBusiness =
                    isTpOrTf && (liveForm.originalStatutoryDeadline || '').endsWith('-06-30');
                  const isCp502 = liveForm.jobType === 'CP502';
                  const isCp500 = liveForm.jobType === 'CP500';
                  const statutoryHint =
                    modalVariant === 'forme'
                      ? '(31 Mar)'
                      : isCp502
                      ? '(30 Jun of YA)'
                      : isCp500
                      ? '(Bi-Monthly Instalments)'
                      : liveForm.jobType === 'Form BE' || (isTpOrTf && !isTpTfBusiness)
                      ? '(30 Apr)'
                      : '(30 Jun)';
                  const graceHint =
                    modalVariant === 'forme'
                      ? '(30 Apr)'
                      : isCp502 || isCp500
                      ? '(Optional EOT)'
                      : liveForm.jobType === 'Form BE' || (isTpOrTf && !isTpTfBusiness)
                      ? '(15 May)'
                      : '(15 Jul)';

                  return (
                    <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                          <CalendarClock className="w-4 h-4 text-teal-700" />
                          <span>
                            {modalVariant === 'forme'
                              ? 'Borang E Statutory & e-Filing Deadlines'
                              : `${liveForm.jobType || 'Individual'} Statutory & e-Filing Deadlines`}
                          </span>
                        </div>
                        <span className="text-[11px] font-mono text-slate-600">
                          Final Deadline:{' '}
                          <strong className={overdueDays > 0 ? 'text-rose-700' : 'text-teal-800'}>
                            {deadlineAnalysis.finalApplicableDeadline
                              ? formatDateDDMMYYYY(deadlineAnalysis.finalApplicableDeadline)
                              : '—'}
                          </strong>
                        </span>
                      </div>

                      {isTpOrTf && (
                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          <span className="text-[11px] text-slate-500">Deadline Basis:</span>
                          <button
                            type="button"
                            disabled={effectiveReadOnly}
                            onClick={() => {
                              const dl = computeNonCorporateDeadlines(
                                'Individual',
                                liveForm.jobType,
                                liveForm.ya,
                                false
                              );
                              patchForm(
                                {
                                  originalStatutoryDeadline: dl.statutory,
                                  lhdnEot1: dl.grace,
                                },
                                false
                              );
                            }}
                            className={`px-2 py-1 rounded text-[11px] font-medium border transition-colors ${
                              !isTpTfBusiness
                                ? 'bg-teal-700 text-white border-teal-700'
                                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                            }`}
                          >
                            Non-Business (30 Apr / 15 May)
                          </button>
                          <button
                            type="button"
                            disabled={effectiveReadOnly}
                            onClick={() => {
                              const dl = computeNonCorporateDeadlines(
                                'Individual',
                                liveForm.jobType,
                                liveForm.ya,
                                true
                              );
                              patchForm(
                                {
                                  originalStatutoryDeadline: dl.statutory,
                                  lhdnEot1: dl.grace,
                                },
                                false
                              );
                            }}
                            className={`px-2 py-1 rounded text-[11px] font-medium border transition-colors ${
                              isTpTfBusiness
                                ? 'bg-teal-700 text-white border-teal-700'
                                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                            }`}
                          >
                            With Business Income (30 Jun / 15 Jul)
                          </button>
                        </div>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className={labelCls}>
                            Statutory Due Date{' '}
                            <span className="text-slate-400 font-normal">{statutoryHint}</span>
                          </label>
                          <input
                            type="date"
                            disabled={effectiveReadOnly}
                            value={liveForm.originalStatutoryDeadline || ''}
                            onChange={(e) =>
                              patchForm({ originalStatutoryDeadline: e.target.value })
                            }
                            className={`${inputCls} font-mono tabular-nums`}
                          />
                        </div>
                        <div>
                          <label className={labelCls}>
                            {modalVariant === 'forme'
                              ? 'e-Filing Due Date'
                              : 'e-Filing Grace Date'}{' '}
                            <span className="text-slate-400 font-normal">{graceHint}</span>
                          </label>
                          <input
                            type="date"
                            disabled={effectiveReadOnly}
                            value={liveForm.lhdnEot1 || ''}
                            onChange={(e) => patchForm({ lhdnEot1: e.target.value })}
                            className={`${inputCls} font-mono tabular-nums`}
                          />
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}

            {/* SHARED DOCUMENTS PROVIDED TAB (ALL JOB CATEGORIES) */}
            {activeTab === 'documents' && renderDocumentsProvidedTab()}

            {/* NON-CORPORATE TAB 2: INDIVIDUAL (Tax Return & Payment) */}
            {modalVariant === 'individual' && activeTab === 'submission' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                <div>
                  <label className={labelCls}>Return Submission Status</label>
                  <select
                    disabled={effectiveReadOnly}
                    value={liveForm.submissionStatus || ''}
                    onChange={(e) => patchForm({ submissionStatus: e.target.value })}
                    className={inputCls}
                  >
                    <option value="">— Select —</option>
                    {SUBMISSION_SUBSTATUS_OPTIONS.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Submission Date</label>
                  <input
                    type="date"
                    disabled={effectiveReadOnly}
                    value={liveForm.submissionDate || ''}
                    onChange={(e) => patchForm({ submissionDate: e.target.value })}
                    className={`${inputCls} font-mono tabular-nums`}
                  />
                </div>
                <div>
                  <label className={labelCls}>e-Filing Ack / Ref No.</label>
                  <input
                    maxLength={80}
                    disabled={effectiveReadOnly}
                    value={liveForm.eFilingAckNo || liveForm.submissionReference || ''}
                    onChange={(e) =>
                      patchForm({
                        eFilingAckNo: e.target.value,
                        submissionReference: e.target.value,
                      })
                    }
                    placeholder="MyTax e-Filing Acknowledgement No."
                    className={`${inputCls} font-mono`}
                  />
                </div>
                <div>
                  <label className={labelCls}>Tax Payable / (Refundable) (RM)</label>
                  <input
                    type="number"
                    step="0.01"
                    disabled={effectiveReadOnly}
                    value={liveForm.finalTaxPayable ?? 0}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      patchForm({ finalTaxPayable: val, taxPayable: val });
                    }}
                    className={`${inputCls} font-mono tabular-nums text-right font-semibold`}
                  />
                  <p className="mt-1 text-[10px] text-slate-400">
                    Use negative amount (e.g. -1250.00) for tax refundable.
                  </p>
                </div>
                <div className="sm:col-span-2 lg:col-span-3">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-start">
                    <div>
                      <label className={`${labelCls} whitespace-nowrap`}>Payment Due Date</label>
                      <input
                        type="date"
                        disabled={effectiveReadOnly}
                        value={liveForm.finalTaxPayableDate || ''}
                        onChange={(e) => patchForm({ finalTaxPayableDate: e.target.value })}
                        className={`${inputCls} w-full font-mono tabular-nums`}
                      />
                    </div>
                    <div>
                      <label className={`${labelCls} whitespace-nowrap`}>Tax Payment Date</label>
                      <input
                        type="date"
                        disabled={effectiveReadOnly}
                        value={liveForm.taxPaymentDate || ''}
                        onChange={(e) => {
                          const nextDate = e.target.value;
                          patchForm({
                            taxPaymentDate: nextDate,
                            ...(nextDate && (!liveForm.taxPaymentStatus || liveForm.taxPaymentStatus === 'Unpaid')
                              ? { taxPaymentStatus: 'Paid' }
                              : {}),
                          });
                        }}
                        className={`${inputCls} w-full font-mono tabular-nums`}
                      />
                      {liveForm.taxPaymentDate && (
                        <p className="mt-1 text-[10px] font-mono text-slate-400">
                          {formatDateDDMMYYYY(liveForm.taxPaymentDate)}
                        </p>
                      )}
                    </div>
                    <div>
                      <label className={`${labelCls} whitespace-nowrap`}>Tax Payment Status</label>
                      <select
                        disabled={effectiveReadOnly}
                        value={liveForm.taxPaymentStatus || ''}
                        onChange={(e) =>
                          patchForm({
                            taxPaymentStatus: e.target.value as 'Unpaid' | 'Partial' | 'Paid' | '',
                          })
                        }
                        className={`${inputCls} w-full`}
                      >
                        <option value="">— Select Status —</option>
                        <option value="Unpaid">Unpaid</option>
                        <option value="Partial">Partial</option>
                        <option value="Paid">Paid</option>
                      </select>
                    </div>
                  </div>
                  <label
                    className={`mt-3 p-3 rounded-lg border flex items-center gap-2.5 text-xs transition-colors ${
                      liveForm.trackTaxPayment
                        ? 'bg-teal-50/70 border-teal-200 text-teal-900'
                        : 'bg-slate-50 border-slate-200 text-slate-700'
                    } ${effectiveReadOnly ? 'opacity-70' : 'cursor-pointer hover:border-teal-300'}`}
                  >
                    <input
                      type="checkbox"
                      disabled={effectiveReadOnly}
                      checked={Boolean(liveForm.trackTaxPayment)}
                      onChange={(e) => patchForm({ trackTaxPayment: e.target.checked })}
                      className="shrink-0 rounded border-slate-300 text-teal-700 focus:ring-teal-600/30"
                    />
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 leading-snug">
                      <span className="font-semibold whitespace-nowrap">
                        Track in Tax Payment Monitor
                      </span>
                      <span className="text-[11px] text-slate-500">
                        — Syncs Tax Payment Date &amp; Status two-way with Tax Payment Monitor
                      </span>
                    </span>
                  </label>
                </div>
                <div className="sm:col-span-2 lg:col-span-3">
                  {renderLinkedCorrespondenceSection(true)}
                </div>
              </div>
            )}

            {/* NON-CORPORATE TAB 2: FORM E (Form E & CP8D Submission) */}
            {modalVariant === 'forme' && activeTab === 'submission' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                  <div>
                    <label className={labelCls}>Form E Submission Status</label>
                    <select
                      disabled={effectiveReadOnly}
                      value={liveForm.formEStatus || 'Pending'}
                      onChange={(e) => patchForm({ formEStatus: e.target.value })}
                      className={inputCls}
                    >
                      {SUBMISSION_SUBSTATUS_OPTIONS.map((o) => (
                        <option key={o} value={o}>
                          {o}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={labelCls}>Form E Submission Date</label>
                    <input
                      type="date"
                      disabled={effectiveReadOnly}
                      value={liveForm.submissionDate || ''}
                      onChange={(e) => patchForm({ submissionDate: e.target.value })}
                      className={`${inputCls} font-mono tabular-nums`}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>e-Filing Ack / Ref No.</label>
                    <input
                      maxLength={80}
                      disabled={effectiveReadOnly}
                      value={liveForm.eFilingAckNo || liveForm.submissionReference || ''}
                      onChange={(e) =>
                        patchForm({
                          eFilingAckNo: e.target.value,
                          submissionReference: e.target.value,
                        })
                      }
                      placeholder="MyTax Form E Acknowledgement No."
                      className={`${inputCls} font-mono`}
                    />
                  </div>
                </div>
                <div className="pt-3 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className={labelCls}>C.P.8D Status</label>
                    <select
                      disabled={effectiveReadOnly}
                      value={liveForm.cp8dStatus || 'Pending'}
                      onChange={(e) => patchForm({ cp8dStatus: e.target.value })}
                      className={inputCls}
                    >
                      {SUBMISSION_SUBSTATUS_OPTIONS.map((o) => (
                        <option key={o} value={o}>
                          {o}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={labelCls}>EA Form Status</label>
                    <select
                      disabled={effectiveReadOnly}
                      value={liveForm.formEaStatus || 'Pending'}
                      onChange={(e) => patchForm({ formEaStatus: e.target.value })}
                      className={inputCls}
                    >
                      {SUBMISSION_SUBSTATUS_OPTIONS.map((o) => (
                        <option key={o} value={o}>
                          {o}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                {renderLinkedCorrespondenceSection(true)}
              </div>
            )}

            {/* NON-CORPORATE TAB 2: AD HOC (Progress & Deliverables) */}
            {modalVariant === 'adhoc' && activeTab === 'submission' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                  <div>
                    <label className={labelCls}>Deliverable / Filing Status</label>
                    <select
                      disabled={effectiveReadOnly}
                      value={liveForm.submissionStatus || ''}
                      onChange={(e) => patchForm({ submissionStatus: e.target.value })}
                      className={inputCls}
                    >
                      <option value="">— Select —</option>
                      {SUBMISSION_SUBSTATUS_OPTIONS.map((o) => (
                        <option key={o} value={o}>
                          {o}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={labelCls}>Completion / Submission Date</label>
                    <input
                      type="date"
                      disabled={effectiveReadOnly}
                      value={liveForm.completedDate || liveForm.submissionDate || ''}
                      onChange={(e) =>
                        patchForm({
                          completedDate: e.target.value,
                          submissionDate: e.target.value,
                        })
                      }
                      className={`${inputCls} font-mono tabular-nums`}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>LHDN / Case Reference No.</label>
                    <input
                      maxLength={80}
                      disabled={effectiveReadOnly}
                      value={liveForm.letterRefNo || liveForm.submissionReference || ''}
                      onChange={(e) =>
                        patchForm({
                          letterRefNo: e.target.value,
                          submissionReference: e.target.value,
                        })
                      }
                      placeholder="e.g. LHDN.KL/AUDIT/2026/112"
                      className={`${inputCls} font-mono`}
                    />
                  </div>
                </div>
                <div>
                  <label className={labelCls}>Action Notes &amp; Deliverables Summary</label>
                  <textarea
                    rows={4}
                    maxLength={2000}
                    disabled={effectiveReadOnly}
                    value={liveForm.actionNotes || ''}
                    onChange={(e) => patchForm({ actionNotes: e.target.value })}
                    placeholder="Key findings, LHDN reply milestones, deliverables submitted, or pending follow-ups..."
                    className={inputCls}
                  />
                </div>
                {renderLinkedCorrespondenceSection(false)}
              </div>
            )}

            {/* NON-CORPORATE TAB 3: FEE & REMARKS */}
            {isNonCorporateModal && activeTab === 'remarks' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className={labelCls}>Agreed Fee (RM)</label>
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      disabled={effectiveReadOnly}
                      value={liveForm.feeAmount ?? 0}
                      onChange={(e) => patchForm({ feeAmount: Number(e.target.value) })}
                      className={`${inputCls} font-mono tabular-nums text-right`}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Billing / Work Done Status</label>
                    <select
                      disabled={effectiveReadOnly}
                      value={liveForm.billingStatus || 'Unbilled WIP'}
                      onChange={(e) => patchForm({ billingStatus: e.target.value })}
                      className={inputCls}
                    >
                      {billingStatusOptions.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className={labelCls}>Job Remarks</label>
                  <textarea
                    rows={4}
                    maxLength={2000}
                    disabled={effectiveReadOnly}
                    value={liveForm.remarks}
                    onChange={(e) => patchForm({ remarks: e.target.value })}
                    placeholder="Key filing remarks, follow-up notes, client queries..."
                    className={inputCls}
                  />
                </div>

                <div>
                  <label className={labelCls}>Internal Audit Notes (Logged on Save)</label>
                  <textarea
                    rows={2}
                    maxLength={500}
                    disabled={effectiveReadOnly}
                    value={auditRemarks}
                    onChange={(e) => setAuditRemarks(e.target.value)}
                    placeholder="Optional internal audit note appended to this job's immutable history on save..."
                    className={inputCls}
                  />
                </div>
              </div>
            )}

            {/* NON-CORPORATE TAB 4: AUDIT TRAIL */}
            {isNonCorporateModal && activeTab === 'audit' && renderAuditTrailTable()}

            {/* ==================== CORPORATE FORM C 5-TAB VIEW (100% UNCHANGED) ==================== */}
            {/* TAB 1: BASIC */}
            {!isNonCorporateModal && activeTab === 'basic' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label className={labelCls}>Job ID *</label>
                    <input
                      required
                      maxLength={40}
                      disabled={effectiveReadOnly}
                      value={liveForm.jobCode}
                      onChange={(e) => patchForm({ jobCode: e.target.value })}
                      className={`${inputCls} font-mono`}
                    />
                  </div>
                  <div className="sm:col-span-2 lg:col-span-3">
                    <ClientSelectorField
                      clients={clients}
                      value={liveForm.clientId}
                      onSelectClient={handleSelectClient}
                      disabled={effectiveReadOnly}
                      label="Client ID (Search by ID, Name, Company No. or TIN) *"
                    />
                  </div>

                  <div>
                    <label className={labelCls}>Client ID *</label>
                    <input
                      required
                      maxLength={40}
                      disabled={effectiveReadOnly}
                      value={liveForm.clientId}
                      onChange={(e) => {
                        const nextClientId = e.target.value;
                        const matched = findMatchedClient({ clientId: nextClientId }, clientLookup);
                        if (matched) {
                          const nextFye = matched.fye
                            ? formatFyeTwoDigit(matched.fye) || matched.fye.trim()
                            : liveForm.fye;
                          const fyeChanged = Boolean(nextFye && nextFye !== liveForm.fye);
                          patchForm(
                            {
                              clientId: nextClientId,
                              clientDocId: matched.id,
                              clientName: liveForm.clientName || matched.clientName,
                              fye: nextFye,
                            },
                            fyeChanged
                          );
                        } else {
                          patchForm({ clientId: nextClientId });
                        }
                      }}
                      className={`${inputCls} font-mono`}
                    />
                  </div>
                  <div className="sm:col-span-2 lg:col-span-3">
                    <label className={labelCls}>Client Name *</label>
                    <input
                      required
                      maxLength={200}
                      disabled={effectiveReadOnly}
                      value={liveForm.clientName}
                      onChange={(e) => patchForm({ clientName: e.target.value })}
                      className={inputCls}
                    />
                  </div>

                  <div>
                    <label className={labelCls}>YA</label>
                    <input
                      maxLength={16}
                      disabled={effectiveReadOnly}
                      value={liveForm.ya}
                      onChange={(e) => patchForm({ ya: e.target.value }, true)}
                      placeholder="2026"
                      className={`${inputCls} font-mono tabular-nums`}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Job Type *</label>
                    <select
                      disabled={effectiveReadOnly}
                      value={liveForm.jobType || 'Form C'}
                      onChange={(e) => {
                        const nextJobType = e.target.value as JobType;
                        const nextModule =
                          nextJobType === 'CP500' || nextJobType === 'CP502'
                            ? ('Individual' as JobModule)
                            : lockModule
                            ? liveForm.module
                            : inferModuleFromJobType(nextJobType, liveForm.module);
                        if (
                          nextJobType === 'CP500' ||
                          nextJobType === 'CP502' ||
                          nextJobType === 'Form TP'
                        ) {
                          const dl = computeNonCorporateDeadlines(
                            'Individual',
                            nextJobType,
                            liveForm.ya,
                            nextJobType === 'Form TP'
                              ? hasIndividualBusinessIncomeSource(matchedClientRecord)
                              : false
                          );
                          const nextDocs = isUntouchedDefaultDocs(form.documentsProvided)
                            ? createDefaultDocumentsProvided('Individual', nextJobType)
                            : form.documentsProvided;
                          patchForm(
                            {
                              jobType: nextJobType,
                              formType: nextJobType,
                              module: 'Individual',
                              originalStatutoryDeadline: dl.statutory,
                              lhdnEot1: dl.grace,
                              formCDueDate: '',
                              documentsProvided: nextDocs,
                            },
                            false
                          );
                          return;
                        }
                        patchForm(
                          {
                            jobType: nextJobType,
                            formType: nextJobType,
                            module: nextModule,
                          },
                          true
                        );
                      }}
                      className={inputCls}
                    >
                      {jobTypeOptions.map((jt) => (
                        <option key={jt.value} value={jt.value}>
                          {jt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={labelCls}>PIC</label>
                    <select
                      disabled={effectiveReadOnly}
                      value={(liveForm.taxPic || '').trim() === '-' ? '' : liveForm.taxPic || ''}
                      onChange={(e) => patchForm({ taxPic: e.target.value })}
                      className={inputCls}
                    >
                      {staffAssignOptions.map((opt) => (
                        <option key={`pic-${opt.value || '__blank__'}`} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    {liveForm.previousPic && (
                      <p className="mt-1 text-[10px] text-slate-500">
                        Prev: <span className="font-medium text-slate-700">{liveForm.previousPic}</span>
                        {liveForm.taxPic &&
                          liveForm.taxPic.trim().toLowerCase() !==
                            liveForm.previousPic.trim().toLowerCase() && (
                            <>
                              {' '}
                              · Continued by{' '}
                              <span className="font-medium text-teal-700">{liveForm.taxPic}</span>
                            </>
                          )}
                      </p>
                    )}
                  </div>
                  <div>
                    <label className={labelCls}>Reviewer</label>
                    <select
                      disabled={effectiveReadOnly}
                      value={(liveForm.reviewer || '').trim() === '-' ? '' : liveForm.reviewer || ''}
                      onChange={(e) => patchForm({ reviewer: e.target.value })}
                      className={inputCls}
                    >
                      {staffAssignOptions.map((opt) => (
                        <option key={`rev-${opt.value || '__blank__'}`} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className={labelCls}>Priority</label>
                    <select
                      disabled={effectiveReadOnly}
                      value={liveForm.priority}
                      onChange={(e) => patchForm({ priority: e.target.value })}
                      className={inputCls}
                    >
                      {priorityOptions.map((p) => (
                        <option key={p.value} value={p.value}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={labelCls}>Company FYE</label>
                    <select
                      disabled={effectiveReadOnly}
                      value={formatFyeTwoDigit(liveForm.fye)}
                      onChange={(e) => patchForm({ fye: formatFyeTwoDigit(e.target.value) }, true)}
                      className={`${inputCls} font-mono`}
                    >
                      <option value="">— Select FYE —</option>
                      {FYE_MONTHS.map((m) => (
                        <option key={m} value={m}>
                          {FYE_MONTH_LABELS[m] || m}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={labelCls}>YA Sequence</label>
                    <input
                      list="job-ya-seq-list"
                      maxLength={40}
                      disabled={effectiveReadOnly}
                      value={liveForm.yaSequence}
                      onChange={(e) => patchForm({ yaSequence: e.target.value })}
                      placeholder="1st, 2nd, 3rd..."
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Audit Type</label>
                    <select
                      disabled={effectiveReadOnly}
                      value={liveForm.auditType || ''}
                      onChange={(e) => patchForm({ auditType: e.target.value })}
                      className={inputCls}
                    >
                      <option value="">— Select —</option>
                      {auditTypeOptions.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2: DEADLINES */}
            {!isNonCorporateModal && activeTab === 'deadlines' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <CalendarClock className="w-4 h-4 text-teal-700" />
                    <h4 className="text-xs font-semibold text-slate-900">
                      Malaysian Tax &amp; SSM Statutory Deadlines
                    </h4>
                  </div>
                  <span className="text-[11px] text-slate-500">
                    Computed from YA ({liveForm.ya || '—'}) &amp; FYE (
                    {formatFyeTwoDigit(liveForm.fye) || '—'})
                  </span>
                </div>

                {/* Top 3-column base deadlines */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <label className={labelCls}>Internal Deadline</label>
                    <input
                      type="date"
                      disabled={effectiveReadOnly}
                      value={liveForm.internalDeadline}
                      onChange={(e) => patchForm({ internalDeadline: e.target.value })}
                      className={`${inputCls} font-mono tabular-nums`}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>
                      Original Statutory Deadline (+7 Months)
                    </label>
                    <input
                      type="date"
                      disabled={effectiveReadOnly}
                      value={liveForm.originalStatutoryDeadline}
                      onChange={(e) =>
                        patchForm({ originalStatutoryDeadline: e.target.value })
                      }
                      className={`${inputCls} font-mono tabular-nums`}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>
                      Normal E-Filing Deadline (+8 Months)
                    </label>
                    <input
                      type="date"
                      disabled={effectiveReadOnly}
                      value={liveForm.formCDueDate}
                      onChange={(e) => patchForm({ formCDueDate: e.target.value })}
                      className={`${inputCls} font-mono tabular-nums`}
                    />
                  </div>
                </div>

                {/* Grouped SSM EOT Extensions */}
                <div className="rounded-lg border border-slate-200 overflow-hidden bg-white">
                  <div className="px-3.5 py-2 bg-slate-100/90 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-700">
                      SSM EOT Extensions
                    </span>
                    <span className="text-[11px] text-slate-500">
                      Separate SSM tracking — never changes LHDN Final Applicable Deadline
                    </span>
                  </div>
                  <div className="p-3 grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50/40">
                    <div>
                      <label className={labelCls}>SSM EOT 1</label>
                      <input
                        type="date"
                        disabled={effectiveReadOnly}
                        value={liveForm.ssmEot1}
                        onChange={(e) => patchForm({ ssmEot1: e.target.value })}
                        className={`${inputCls} font-mono tabular-nums`}
                      />
                    </div>
                    <div>
                      <label className={labelCls}>SSM EOT 2</label>
                      <input
                        type="date"
                        disabled={effectiveReadOnly}
                        value={liveForm.ssmEot2}
                        onChange={(e) => patchForm({ ssmEot2: e.target.value })}
                        className={`${inputCls} font-mono tabular-nums`}
                      />
                    </div>
                    <div>
                      <label className={labelCls}>SSM EOT 3</label>
                      <input
                        type="date"
                        disabled={effectiveReadOnly}
                        value={liveForm.ssmEot3}
                        onChange={(e) => patchForm({ ssmEot3: e.target.value })}
                        className={`${inputCls} font-mono tabular-nums`}
                      />
                    </div>
                  </div>
                </div>

                {/* Grouped LHDN EOT Extensions */}
                <div className="rounded-lg border border-teal-200/80 overflow-hidden bg-white">
                  <div className="px-3.5 py-2 bg-teal-50/80 border-b border-teal-200/70 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-teal-900">
                      LHDN EOT Extensions
                    </span>
                    <span className="text-[11px] text-teal-700">
                      Updates Final Applicable Deadline &amp; stage (1st EOT / 2nd EOT / 3rd EOT)
                    </span>
                  </div>
                  <div className="p-3 grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className={labelCls}>LHDN EOT 1</label>
                      <input
                        type="date"
                        disabled={effectiveReadOnly}
                        value={liveForm.lhdnEot1}
                        onChange={(e) => patchForm({ lhdnEot1: e.target.value })}
                        className={`${inputCls} font-mono tabular-nums`}
                      />
                    </div>
                    <div>
                      <label className={labelCls}>LHDN EOT 2</label>
                      <input
                        type="date"
                        disabled={effectiveReadOnly}
                        value={liveForm.lhdnEot2}
                        onChange={(e) => patchForm({ lhdnEot2: e.target.value })}
                        className={`${inputCls} font-mono tabular-nums`}
                      />
                    </div>
                    <div>
                      <label className={labelCls}>LHDN EOT 3</label>
                      <input
                        type="date"
                        disabled={effectiveReadOnly}
                        value={liveForm.lhdnEot3}
                        onChange={(e) => patchForm({ lhdnEot3: e.target.value })}
                        className={`${inputCls} font-mono tabular-nums`}
                      />
                    </div>
                  </div>
                </div>

                {/* Bottom Summary Cards */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 items-stretch">
                  {/* Final Applicable Deadline Card */}
                  <div className="rounded-lg border border-slate-300 bg-slate-50/80 p-3.5 flex flex-col justify-between gap-2.5">
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-bold tracking-wide text-slate-700">
                          FINAL APPLICABLE DEADLINE
                        </span>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {stageBadge && (
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold whitespace-nowrap ${getStagePillClasses(
                                stageBadge
                              )}`}
                            >
                              {stageBadge}
                            </span>
                          )}
                          {overdueDays > 0 && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-rose-100 text-rose-700 border border-rose-200 whitespace-nowrap">
                              {formatOverdueLabel(overdueDays)}
                            </span>
                          )}
                          {!effectiveReadOnly && (
                            <button
                              type="button"
                              onClick={handleRecomputeDeadlines}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 hover:text-slate-900 rounded-md transition-colors whitespace-nowrap shrink-0"
                              title="Backfill missing FYE from Client Master and recalculate Statutory (+7m), Normal E-Filing (+8m), Final Applicable, and MITRS (+30d) deadlines"
                            >
                              <RotateCcw className="w-3 h-3" />
                              Re-compute Deadlines
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="flex items-baseline gap-2.5">
                        <span
                          className={`font-mono tabular-nums text-lg font-bold ${
                            overdueDays > 0 ? 'text-rose-700' : 'text-slate-900'
                          }`}
                        >
                          {deadlineAnalysis.finalApplicableDeadline
                            ? formatDateDDMMYYYY(deadlineAnalysis.finalApplicableDeadline)
                            : '—'}
                        </span>
                        {deadlineAnalysis.finalApplicableDeadline && (
                          <span className="text-xs text-slate-500">
                            ({formatDisplayDate(deadlineAnalysis.finalApplicableDeadline)})
                          </span>
                        )}
                      </div>

                      <p className="text-[11px] text-slate-500">
                        {liveForm.module === 'Ad Hoc' && !isFormC
                          ? 'Uses Internal Deadline for Ad Hoc engagements.'
                          : isFormC
                          ? 'Defaults to Normal E-Filing (+8 Months); updates only via LHDN EOT 1–3 (SSM EOTs excluded).'
                          : 'Defaults to Original Statutory Deadline; updates only via LHDN EOT 1–3 (SSM EOTs excluded).'}
                      </p>
                    </div>

                    {deadlineAnalysis.earlierLhdnEots.length > 0 && (
                      <div className="flex items-start gap-2 px-2.5 py-2 rounded-md bg-amber-50 border border-amber-200 text-[11px] text-amber-800">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                        <span>
                          {deadlineAnalysis.earlierLhdnEots
                            .map((e) => `${e.label} (${formatDateDDMMYYYY(e.date)})`)
                            .join(', ')}{' '}
                          {deadlineAnalysis.earlierLhdnEots.length === 1 ? 'is' : 'are'} earlier
                          than {deadlineAnalysis.baseLabel} (
                          <span className="font-mono">
                            {formatDateDDMMYYYY(deadlineAnalysis.baseDeadline)}
                          </span>
                          ) and does not extend the final deadline.
                        </span>
                      </div>
                    )}
                  </div>

                  {/* MITRS Applicable Deadline Card */}
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-3.5 flex flex-col justify-between gap-2.5">
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-bold tracking-wide text-emerald-900">
                          MITRS APPLICABLE DEADLINE
                        </span>
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-100 text-emerald-800 border border-emerald-200 whitespace-nowrap">
                          +30 Days
                        </span>
                      </div>

                      <div className="flex items-baseline gap-2.5">
                        <span className="font-mono tabular-nums text-lg font-bold text-emerald-950">
                          {deadlineAnalysis.mitrsApplicableDeadline
                            ? formatDateDDMMYYYY(deadlineAnalysis.mitrsApplicableDeadline)
                            : '—'}
                        </span>
                        {deadlineAnalysis.mitrsApplicableDeadline && (
                          <span className="text-xs text-emerald-700/80">
                            ({formatDisplayDate(deadlineAnalysis.mitrsApplicableDeadline)})
                          </span>
                        )}
                      </div>

                      <p className="text-[11px] text-emerald-800/80">
                        Automatically calculated as Final Applicable Deadline + 30 calendar days.
                      </p>
                    </div>

                    {isFormC && (
                      <div className="flex items-center gap-1.5 text-[11px] text-emerald-900/90 pt-2 border-t border-emerald-200/70">
                        <ShieldAlert className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                        <span>
                          Form C Submitted → Pending MITRS; Form C Submitted + MITRS Submitted /
                          Self-Submit → Completed.
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* TAB 3: PROGRESS & DOCUMENTS (4-Column Grid) */}
            {!isNonCorporateModal && activeTab === 'progress' && (
              <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className={labelCls}>Overall Status</label>
                  <select
                    disabled={effectiveReadOnly}
                    value={liveForm.status}
                    onChange={(e) => {
                      const nextStatus = e.target.value;
                      patchForm({
                        status: nextStatus,
                        statusDate:
                          liveForm.statusDate || new Date().toISOString().slice(0, 10),
                      });
                    }}
                    className={inputCls}
                  >
                    {statusOptionGroups.map((grp) => (
                      <optgroup key={grp.label} label={grp.label}>
                        {grp.options.map((s) => (
                          <option key={s.value} value={s.value}>
                            {s.label}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Status Date</label>
                  <input
                    type="date"
                    disabled={effectiveReadOnly}
                    value={liveForm.statusDate || ''}
                    onChange={(e) => patchForm({ statusDate: e.target.value })}
                    className={`${inputCls} font-mono tabular-nums`}
                  />
                </div>
                <div>
                  <label className={labelCls}>Date Documents Requested</label>
                  <input
                    type="date"
                    disabled={effectiveReadOnly}
                    value={liveForm.dateDocumentsRequested}
                    onChange={(e) => patchForm({ dateDocumentsRequested: e.target.value })}
                    className={`${inputCls} font-mono tabular-nums`}
                  />
                </div>
                <div>
                  <label className={labelCls}>Date Documents Received</label>
                  <input
                    type="date"
                    disabled={effectiveReadOnly}
                    value={liveForm.dateDocumentsReceived}
                    onChange={(e) => patchForm({ dateDocumentsReceived: e.target.value })}
                    className={`${inputCls} font-mono tabular-nums`}
                  />
                </div>

                <div>
                  <label className={labelCls}>Audit Book-In Date</label>
                  <input
                    type="date"
                    disabled={effectiveReadOnly}
                    value={liveForm.auditBookInDate}
                    onChange={(e) => patchForm({ auditBookInDate: e.target.value })}
                    className={`${inputCls} font-mono tabular-nums`}
                  />
                </div>
                <div>
                  <label className={labelCls}>Audit Report Received Date</label>
                  <input
                    type="date"
                    disabled={effectiveReadOnly}
                    value={liveForm.auditReportReceivedDate}
                    onChange={(e) => patchForm({ auditReportReceivedDate: e.target.value })}
                    className={`${inputCls} font-mono tabular-nums`}
                  />
                </div>
                <div>
                  <label className={labelCls}>Accounts Status</label>
                  <select
                    disabled={effectiveReadOnly}
                    value={liveForm.accountsStatus}
                    onChange={(e) => patchForm({ accountsStatus: e.target.value })}
                    className={inputCls}
                  >
                    <option value="">— Select —</option>
                    <option value="Pending">Pending</option>
                    <option value="Book-In">Book-In</option>
                    <option value="Draft Received">Draft Received</option>
                    <option value="Final / Audited Received">Final / Audited Received</option>
                    <option value="Not Applicable">Not Applicable</option>
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Account Book-In Date</label>
                  <input
                    type="date"
                    disabled={effectiveReadOnly}
                    value={liveForm.accountBookInDate}
                    onChange={(e) => patchForm({ accountBookInDate: e.target.value })}
                    className={`${inputCls} font-mono tabular-nums`}
                  />
                </div>

                <div>
                  <label className={labelCls}>Account Return Date</label>
                  <input
                    type="date"
                    disabled={effectiveReadOnly}
                    value={liveForm.accountReturnDate}
                    onChange={(e) => patchForm({ accountReturnDate: e.target.value })}
                    className={`${inputCls} font-mono tabular-nums`}
                  />
                </div>
                <div>
                  <label className={labelCls}>Account Return Status</label>
                  <select
                    disabled={effectiveReadOnly}
                    value={liveForm.accountReturnStatus}
                    onChange={(e) => patchForm({ accountReturnStatus: e.target.value })}
                    className={inputCls}
                  >
                    <option value="">— Select —</option>
                    <option value="Pending">Pending</option>
                    <option value="In Review">In Review</option>
                    <option value="Returned to Client">Returned to Client</option>
                    <option value="Completed">Completed</option>
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Draft Date</label>
                  <input
                    type="date"
                    disabled={effectiveReadOnly}
                    value={liveForm.draftDate}
                    onChange={(e) => patchForm({ draftDate: e.target.value })}
                    className={`${inputCls} font-mono tabular-nums`}
                  />
                </div>
                <div>
                  <label className={labelCls}>Review Date</label>
                  <input
                    type="date"
                    disabled={effectiveReadOnly}
                    value={liveForm.reviewDate}
                    onChange={(e) => patchForm({ reviewDate: e.target.value })}
                    className={`${inputCls} font-mono tabular-nums`}
                  />
                </div>

                <div>
                  <label className={labelCls}>Client Confirmation Date</label>
                  <input
                    type="date"
                    disabled={effectiveReadOnly}
                    value={liveForm.clientConfirmationDate}
                    onChange={(e) => patchForm({ clientConfirmationDate: e.target.value })}
                    className={`${inputCls} font-mono tabular-nums`}
                  />
                </div>
                <div>
                  <label className={labelCls}>YA Status</label>
                  <input
                    maxLength={60}
                    disabled={effectiveReadOnly}
                    value={liveForm.yaStatus}
                    onChange={(e) => patchForm({ yaStatus: e.target.value })}
                    placeholder="e.g. Active / Dormant / 1st YA"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Auditor</label>
                  <input
                    maxLength={120}
                    disabled={effectiveReadOnly}
                    value={liveForm.auditor}
                    onChange={(e) => patchForm({ auditor: e.target.value })}
                    placeholder="Audit firm name"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Person No.</label>
                  <input
                    maxLength={60}
                    disabled={effectiveReadOnly}
                    value={liveForm.personNo}
                    onChange={(e) => patchForm({ personNo: e.target.value })}
                    placeholder="Director / Individual ref"
                    className={`${inputCls} font-mono`}
                  />
                </div>
              </div>
              {renderLinkedCorrespondenceSection(true)}
              </div>
            )}

            {/* TAB 4: TAX SUBMISSION (4-Column Grid) */}
            {!isNonCorporateModal && activeTab === 'submission' && (
              <div className="space-y-4">
                {isFormC && (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-md bg-sky-50 border border-sky-200 text-[11px] text-sky-900">
                    <span>
                      Auto-completion rule: <strong>Form C Submitted</strong> sets status to{' '}
                      <strong>Pending MITRS</strong>;{' '}
                      <strong>Form C Submitted + MITRS Submitted or Self-Submit</strong>{' '}
                      automatically marks the job <strong>Completed</strong>.
                    </span>
                    <span className="font-mono text-sky-800">
                      MITRS Due: {formatDateDDMMYYYY(deadlineAnalysis.mitrsApplicableDeadline)}
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label className={labelCls}>Form C Status</label>
                    <select
                      disabled={effectiveReadOnly}
                      value={liveForm.formCStatus ?? ''}
                      onChange={(e) => patchForm({ formCStatus: e.target.value }, false, true)}
                      className={inputCls}
                    >
                      <option value="">-</option>
                      {formCStatusOptions.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={labelCls}>Form C Submission Date</label>
                    <input
                      type="date"
                      disabled={effectiveReadOnly}
                      value={liveForm.formCSubmissionDate}
                      onChange={(e) => patchForm({ formCSubmissionDate: e.target.value })}
                      className={`${inputCls} font-mono tabular-nums`}
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className={labelCls}>Form C Submission Reference</label>
                    <input
                      maxLength={80}
                      disabled={effectiveReadOnly}
                      value={liveForm.formCSubmissionReference}
                      onChange={(e) => patchForm({ formCSubmissionReference: e.target.value })}
                      placeholder="MyTax e-Filing Acknowledgement Ref"
                      className={`${inputCls} font-mono`}
                    />
                  </div>

                  <div>
                    <label className={labelCls}>MITRS Status</label>
                    <select
                      disabled={effectiveReadOnly}
                      value={liveForm.mitrsStatus ?? ''}
                      onChange={(e) => patchForm({ mitrsStatus: e.target.value }, false, true)}
                      className={inputCls}
                    >
                      <option value="">-</option>
                      {mitrsStatusOptions.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={labelCls}>MITRS Submission Date</label>
                    <input
                      type="date"
                      disabled={effectiveReadOnly}
                      value={liveForm.mitrsSubmissionDate}
                      onChange={(e) => patchForm({ mitrsSubmissionDate: e.target.value })}
                      className={`${inputCls} font-mono tabular-nums`}
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className={labelCls}>MITRS Submission Reference</label>
                    <input
                      maxLength={80}
                      disabled={effectiveReadOnly}
                      value={liveForm.mitrsSubmissionReference}
                      onChange={(e) => patchForm({ mitrsSubmissionReference: e.target.value })}
                      placeholder="MITRS Filing Reference"
                      className={`${inputCls} font-mono`}
                    />
                  </div>

                  {/* 4-Column Form C Tax Reconciliation Grid above Balance Tax Due Date */}
                  <div className="sm:col-span-2 lg:col-span-4 pt-2 border-t border-slate-100">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      <div>
                        <label className={labelCls}>Total Tax (RM)</label>
                        <input
                          type="number"
                          step="0.01"
                          disabled={effectiveReadOnly}
                          value={liveForm.totalTax ?? 0}
                          onChange={(e) =>
                            patchTaxReconciliation({
                              totalTax: Number(e.target.value),
                            })
                          }
                          className={`${inputCls} font-mono tabular-nums text-right`}
                        />
                      </div>

                      <div>
                        <label className={labelCls}>Less: CP204 Payment (RM)</label>
                        <input
                          type="number"
                          step="0.01"
                          disabled={effectiveReadOnly}
                          value={liveForm.cp204Payment ?? 0}
                          onChange={(e) =>
                            patchTaxReconciliation({
                              cp204Payment: Number(e.target.value),
                            })
                          }
                          className={`${inputCls} font-mono tabular-nums text-right`}
                        />
                        {cp204PaidHint && (
                          <div
                            className="mt-1 flex items-center justify-between gap-1.5 text-[11px] text-teal-800 bg-teal-50 border border-teal-200 rounded px-2 py-0.5"
                            title={`Sum of ${cp204PaidHint.paidCount} paid CP204 instalment(s) in CP204 Monitoring for YA ${liveForm.ya}`}
                          >
                            <span className="truncate font-mono">
                              CP204 paid: {formatCurrencyRM(cp204PaidHint.totalPaid)}
                            </span>
                            {!effectiveReadOnly && (
                              <button
                                type="button"
                                onClick={() =>
                                  patchTaxReconciliation({
                                    cp204Payment: cp204PaidHint.totalPaid,
                                  })
                                }
                                className="font-semibold text-teal-700 hover:text-teal-900 hover:underline shrink-0"
                              >
                                Apply
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      <div>
                        <label className={labelCls}>Add: Under Estimate Penalty (RM)</label>
                        <input
                          type="number"
                          step="0.01"
                          disabled={effectiveReadOnly}
                          value={liveForm.underEstimatePenalty ?? 0}
                          onChange={(e) =>
                            patchTaxReconciliation({
                              underEstimatePenalty: Number(e.target.value),
                            })
                          }
                          className={`${inputCls} font-mono tabular-nums text-right`}
                        />
                        {s107cPenaltyHint && (
                          <div
                            className="mt-1 flex items-center justify-between gap-1.5 text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-0.5"
                            title={`CP204 Est: ${formatCurrencyRM(
                              s107cPenaltyHint.cp204Est
                            )} (${s107cPenaltyHint.variancePct}% variance > 30%). Formula: 10% × [(Total Tax − CP204 Est) − 30% × Total Tax]`}
                          >
                            <span className="truncate font-mono">
                              s.107C 10% est: {formatCurrencyRM(s107cPenaltyHint.estimatedPenalty)}
                            </span>
                            {!effectiveReadOnly && (
                              <button
                                type="button"
                                onClick={() =>
                                  patchTaxReconciliation({
                                    underEstimatePenalty: s107cPenaltyHint.estimatedPenalty,
                                  })
                                }
                                className="font-semibold text-teal-700 hover:text-teal-900 hover:underline shrink-0"
                              >
                                Apply
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      <div>
                        <label className={labelCls}>Balance Tax Payable (RM)</label>
                        <input
                          type="number"
                          step="0.01"
                          disabled={effectiveReadOnly}
                          value={liveForm.finalTaxPayable}
                          onChange={(e) =>
                            patchForm({
                              finalTaxPayable: Number(e.target.value),
                              taxPayable: Number(e.target.value),
                            })
                          }
                          className={`${inputCls} font-mono tabular-nums text-right font-semibold`}
                        />
                        <div className="mt-1 text-[10px] text-slate-400 text-right">
                          Auto: Total − CP204 + Penalty
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="sm:col-span-2">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-start">
                      <div>
                        <label className={`${labelCls} whitespace-nowrap`}>Balance Tax Due Date</label>
                        <input
                          type="date"
                          disabled={effectiveReadOnly}
                          value={liveForm.finalTaxPayableDate}
                          onChange={(e) => patchForm({ finalTaxPayableDate: e.target.value })}
                          className={`${inputCls} w-full font-mono tabular-nums`}
                        />
                      </div>
                      <div>
                        <label className={`${labelCls} whitespace-nowrap`}>Tax Payment Date</label>
                        <input
                          type="date"
                          disabled={effectiveReadOnly}
                          value={liveForm.taxPaymentDate || ''}
                          onChange={(e) => {
                            const nextDate = e.target.value;
                            patchForm({
                              taxPaymentDate: nextDate,
                              ...(nextDate &&
                              (!liveForm.taxPaymentStatus || liveForm.taxPaymentStatus === 'Unpaid')
                                ? { taxPaymentStatus: 'Paid' }
                                : {}),
                            });
                          }}
                          className={`${inputCls} w-full font-mono tabular-nums`}
                        />
                        {liveForm.taxPaymentDate && (
                          <div className="mt-1 text-[10px] font-mono text-slate-400">
                            {formatDateDDMMYYYY(liveForm.taxPaymentDate)}
                          </div>
                        )}
                      </div>
                      <div>
                        <label className={`${labelCls} whitespace-nowrap`}>Tax Payment Status</label>
                        <select
                          disabled={effectiveReadOnly}
                          value={liveForm.taxPaymentStatus || ''}
                          onChange={(e) =>
                            patchForm({
                              taxPaymentStatus: e.target.value as 'Unpaid' | 'Partial' | 'Paid' | '',
                            })
                          }
                          className={`${inputCls} w-full`}
                        >
                          <option value="">— Select Status —</option>
                          <option value="Unpaid">Unpaid</option>
                          <option value="Partial">Partial</option>
                          <option value="Paid">Paid</option>
                        </select>
                      </div>
                    </div>
                    <label
                      className={`mt-3 p-3 rounded-lg border flex items-center gap-2.5 text-xs transition-colors ${
                        liveForm.trackTaxPayment
                          ? 'bg-teal-50/70 border-teal-200 text-teal-900'
                          : 'bg-slate-50 border-slate-200 text-slate-700'
                      } ${effectiveReadOnly ? 'opacity-70' : 'cursor-pointer hover:border-teal-300'}`}
                    >
                      <input
                        type="checkbox"
                        disabled={effectiveReadOnly}
                        checked={Boolean(liveForm.trackTaxPayment)}
                        onChange={(e) => patchForm({ trackTaxPayment: e.target.checked })}
                        className="shrink-0 rounded border-slate-300 text-teal-700 focus:ring-teal-600/30"
                      />
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 leading-snug">
                        <span className="font-semibold whitespace-nowrap">
                          Track in Tax Payment Monitor
                        </span>
                        <span className="text-[11px] text-slate-500">
                          —{' '}
                          {matchedClientRecord?.taxPaymentService === 'Yes'
                            ? 'Auto-checked (Client Master: Tax Payment Service = Yes)'
                            : liveForm.trackTaxPayment
                            ? 'One-off tracking enabled — syncs two-way'
                            : 'Client self-pays — check to track this balance tax'}
                        </span>
                      </span>
                    </label>
                  </div>
                </div>

                {isFormE && (
                  <div className="pt-3 border-t border-slate-200 space-y-2.5">
                    <h4 className="text-xs font-semibold text-slate-900">
                      Form E, C.P.8D &amp; Form EA Sub-Statuses
                    </h4>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className={labelCls}>Form E Status</label>
                        <select
                          disabled={effectiveReadOnly}
                          value={liveForm.formEStatus || 'Pending'}
                          onChange={(e) => patchForm({ formEStatus: e.target.value })}
                          className={inputCls}
                        >
                          {SUBMISSION_SUBSTATUS_OPTIONS.map((o) => (
                            <option key={o} value={o}>
                              {o}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className={labelCls}>C.P.8D Status</label>
                        <select
                          disabled={effectiveReadOnly}
                          value={liveForm.cp8dStatus || 'Pending'}
                          onChange={(e) => patchForm({ cp8dStatus: e.target.value })}
                          className={inputCls}
                        >
                          {SUBMISSION_SUBSTATUS_OPTIONS.map((o) => (
                            <option key={o} value={o}>
                              {o}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className={labelCls}>Form EA Status</label>
                        <select
                          disabled={effectiveReadOnly}
                          value={liveForm.formEaStatus || 'Pending'}
                          onChange={(e) => patchForm({ formEaStatus: e.target.value })}
                          className={inputCls}
                        >
                          {SUBMISSION_SUBSTATUS_OPTIONS.map((o) => (
                            <option key={o} value={o}>
                              {o}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* TAB 6: REMARKS & INTERNAL AUDIT NOTES */}
            {!isNonCorporateModal && activeTab === 'remarks' && (
              <div className="space-y-4">
                <div>
                  <label className={labelCls}>Job Remarks</label>
                  <textarea
                    rows={4}
                    maxLength={2000}
                    disabled={effectiveReadOnly}
                    value={liveForm.remarks}
                    onChange={(e) => patchForm({ remarks: e.target.value })}
                    placeholder="Key filing remarks, follow-up notes, client queries, EOT reasons..."
                    className={inputCls}
                  />
                </div>

                <div>
                  <label className={labelCls}>Internal Audit Notes (Logged on Save)</label>
                  <textarea
                    rows={2}
                    maxLength={500}
                    disabled={effectiveReadOnly}
                    value={auditRemarks}
                    onChange={(e) => setAuditRemarks(e.target.value)}
                    placeholder="Optional internal audit note appended to this job's immutable history on save..."
                    className={inputCls}
                  />
                </div>
              </div>
            )}

            {/* TAB 7: CORPORATE AUDIT TRAIL */}
            {!isNonCorporateModal && activeTab === 'audit' && renderAuditTrailTable()}
          </div>

          {/* Footer */}
          <div className="shrink-0 px-5 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
            <span className="text-[11px] text-slate-500">
              {effectiveReadOnly
                ? isCompletedLocked && !hasFullOperationalAccess
                  ? 'Completed jobs are locked for Staff / Reviewer edits.'
                  : 'Read-only preview.'
                : 'Changes are automatically saved with an immutable audit trail entry.'}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md"
              >
                {effectiveReadOnly ? 'Close' : 'Cancel'}
              </button>
              {!effectiveReadOnly && (
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  {saving ? 'Saving...' : job ? 'Save Job' : 'Create Job'}
                </button>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
