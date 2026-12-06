import React, { useEffect, useMemo, useState } from 'react';
import { X, Search, CheckSquare, Square, Eye, Layers, AlertCircle } from 'lucide-react';
import {
  ClientRecord,
  CORPORATE_BATCH_JOB_TYPES,
  FYE_MONTHS,
  INDIVIDUAL_BATCH_JOB_TYPES,
  JobModule,
  JobType,
  isClientInactive,
  isPartnershipCategory,
  isSocietyCategory,
} from '../../types/tpms';
import {
  computeDefaultStatutoryDeadline,
  createDefaultComplianceChecklist,
  extractYaYear,
} from '../../lib/deadlineUtils';
import {
  FYE_MONTH_LABELS,
  applyMalaysianJobRules,
  clientHasEmployerENumber,
  computeFormTpStatutoryDeadline,
  createDefaultDocumentsProvided,
  extractNormalizedFyeMonth,
  formatFyeTwoDigit,
  getClientBusinessSearchTerms,
  getClientPrimaryTradeName,
  getDefaultIndividualJobType,
  getIndividualIncomeTypeBadges,
  hasIndividualBusinessIncomeSource,
  inferModuleFromJobType,
} from '../../lib/jobUtils';
import { JobSavePayload, useData } from '../../context/DataContext';
import { useStaffOptions } from '../../hooks/useStaffOptions';
import { showToast } from '../../lib/toast';
import { StatusPill } from '../../components/StatusPill';

export type BatchModalVariant = 'general' | 'individual';

interface BatchAddJobsModalProps {
  open: boolean;
  variant: BatchModalVariant;
  defaultModule?: JobModule;
  onClose: () => void;
}

const ADHOC_BATCH_JOB_TYPES: JobType[] = [
  'Tax Audit',
  'RPGT / CKHT',
  'Tax Appeal',
  'Tax Refund',
  'Tax Residency',
  'ROS',
  'Other',
];

type BatchCategoryFilter =
  | 'ALL'
  | 'Corporate'
  | 'Individual'
  | 'Partnership'
  | 'Society'
  | 'Other';
type BatchJobTypeSelection = JobType | 'AUTO_INDIVIDUAL';

function resolveInitialCategoryFilter(
  variant: BatchModalVariant,
  defaultModule?: JobModule
): BatchCategoryFilter {
  if (variant === 'individual' || defaultModule === 'Individual') return 'ALL';
  if (defaultModule === 'Corporate') return 'Corporate';
  return 'ALL';
}

function resolveInitialJobType(
  variant: BatchModalVariant,
  defaultModule?: JobModule
): BatchJobTypeSelection {
  if (variant === 'individual' || defaultModule === 'Individual') return 'AUTO_INDIVIDUAL';
  if (defaultModule === 'Form E') return 'Form E';
  if (defaultModule === 'Ad Hoc') return 'Tax Audit';
  return 'Form C';
}

function resolveAvailableJobTypes(variant: BatchModalVariant, defaultModule?: JobModule): JobType[] {
  if (variant === 'individual' || defaultModule === 'Individual') {
    return INDIVIDUAL_BATCH_JOB_TYPES;
  }
  if (defaultModule === 'Ad Hoc') {
    return ADHOC_BATCH_JOB_TYPES;
  }
  if (defaultModule === 'Form E') {
    return ['Form E'];
  }
  return CORPORATE_BATCH_JOB_TYPES;
}

function formatJobTypeOptionLabel(jt: JobType): string {
  switch (jt) {
    case 'Form MT':
      return 'Form MT (Non-Resident with Business)';
    case 'Form TP':
      return 'Form TP (Deceased Person / Trust Body)';
    case 'Form TF':
      return 'Form TF (Association / Pertubuhan)';
    case 'ROS':
      return 'ROS (Registrar of Societies Annual Return)';
    default:
      return jt;
  }
}

function computeNonCorporateGraceDeadline(
  module: JobModule,
  jobType: JobType,
  ya: string,
  hasBusinessSource = false
): string {
  const yaYear = extractYaYear(ya);
  if (!yaYear) return '';
  if (module === 'Form E' || jobType === 'Form E') {
    return `${yaYear + 1}-04-30`;
  }
  if (module === 'Individual' || jobType === 'Form TP' || jobType === 'Form TF') {
    if (jobType === 'Form TP') {
      return hasBusinessSource ? `${yaYear + 1}-07-15` : `${yaYear + 1}-05-15`;
    }
    if (jobType === 'Form BE' || jobType === 'Form TF') {
      return `${yaYear + 1}-05-15`;
    }
    if (
      jobType === 'Form B' ||
      jobType === 'Form M' ||
      jobType === 'Form MT' ||
      jobType === 'Form P'
    ) {
      return `${yaYear + 1}-07-15`;
    }
  }
  return '';
}

export const BatchAddJobsModal: React.FC<BatchAddJobsModalProps> = ({
  open,
  variant,
  defaultModule,
  onClose,
}) => {
  const { clients, jobs, batchCreateJobs } = useData();
  const rawStaffOptions = useStaffOptions();
  const activeStaffOptions = useMemo(
    () => rawStaffOptions.filter((opt) => opt.value !== ''),
    [rawStaffOptions]
  );

  const isIndividualMode = variant === 'individual' || defaultModule === 'Individual';
  const availableJobTypes = useMemo(
    () => resolveAvailableJobTypes(variant, defaultModule),
    [variant, defaultModule]
  );

  const [jobType, setJobType] = useState<BatchJobTypeSelection>(() =>
    resolveInitialJobType(variant, defaultModule)
  );
  const [clientJobTypeOverrides, setClientJobTypeOverrides] = useState<Record<string, JobType>>({});
  const [ya, setYa] = useState<string>(String(new Date().getFullYear()));
  const [taxPicOverride, setTaxPicOverride] = useState('');
  const [reviewer, setReviewer] = useState('');
  const [priority, setPriority] = useState('Normal');
  const [internalDeadline, setInternalDeadline] = useState('');
  const [statutoryOverride, setStatutoryOverride] = useState('');
  const [defaultFee, setDefaultFee] = useState<number>(0);
  const [batchRemarks, setBatchRemarks] = useState('');

  // Client filter controls — default Active Clients Only = true & Exclude Existing YA Duplicates = true
  const [clientSearch, setClientSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<BatchCategoryFilter>(() =>
    resolveInitialCategoryFilter(variant, defaultModule)
  );
  const [fyeFilter, setFyeFilter] = useState('');
  const [incomeTypeFilter, setIncomeTypeFilter] = useState<
    '' | 'FORM_BE' | 'FORM_B' | 'FORM_M' | 'FORM_TP'
  >('');
  const [picFilter, setPicFilter] = useState('');
  const [onlyActiveClients, setOnlyActiveClients] = useState(true);
  const [onlyWithENumber, setOnlyWithENumber] = useState(false);
  const [excludeExistingInYa, setExcludeExistingInYa] = useState(true);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [showPreview, setShowPreview] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const picFilterOptions = useMemo(() => {
    const set = new Set<string>();
    for (const opt of activeStaffOptions) {
      if (opt.value.trim()) set.add(opt.value.trim());
    }
    for (const c of clients) {
      if ((c.taxPic || '').trim()) set.add(c.taxPic.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [activeStaffOptions, clients]);

  // Reset modal defaults cleanly whenever opened or switched between module tabs
  useEffect(() => {
    if (!open) return;
    setJobType(resolveInitialJobType(variant, defaultModule));
    setClientJobTypeOverrides({});
    setYa(String(new Date().getFullYear()));
    setTaxPicOverride('');
    setReviewer('');
    setPriority('Normal');
    setInternalDeadline('');
    setStatutoryOverride('');
    setDefaultFee(0);
    setBatchRemarks('');
    setClientSearch('');
    setCategoryFilter(resolveInitialCategoryFilter(variant, defaultModule));
    setFyeFilter('');
    setIncomeTypeFilter('');
    setPicFilter('');
    setOnlyActiveClients(true);
    setOnlyWithENumber(false);
    setExcludeExistingInYa(true);
    setSelectedIds(new Set());
    setShowPreview(false);
    setError(null);
  }, [open, variant, defaultModule]);

  const resolveJobTypeForClient = (c: ClientRecord): JobType => {
    const override = clientJobTypeOverrides[c.id];
    if (override) return override;
    if (jobType !== 'AUTO_INDIVIDUAL') return jobType;
    if (isPartnershipCategory(c.category)) return 'Form P';
    if (c.category === 'Individual') return getDefaultIndividualJobType(c);
    if (isSocietyCategory(c.category)) return 'Form TF';
    return 'Form BE';
  };

  const targetModule: JobModule = useMemo(() => {
    if (isIndividualMode) {
      if (
        jobType === 'AUTO_INDIVIDUAL' ||
        ['Form B', 'Form BE', 'Form M', 'Form MT', 'Form TP', 'Form TF', 'Form P'].includes(jobType)
      ) {
        return 'Individual';
      }
      return defaultModule === 'Ad Hoc' ? 'Ad Hoc' : inferModuleFromJobType(jobType, 'Individual');
    }
    if (defaultModule === 'Ad Hoc') {
      return 'Ad Hoc';
    }
    if (defaultModule === 'Form E' && jobType === 'Form E') {
      return 'Form E';
    }
    const concreteJobType: JobType = jobType === 'AUTO_INDIVIDUAL' ? 'Form BE' : jobType;
    return inferModuleFromJobType(concreteJobType, defaultModule || 'Corporate');
  }, [isIndividualMode, jobType, defaultModule]);

  // Existing duplicate signature lookup: clientId + ya + jobType
  const existingDuplicateKeys = useMemo(() => {
    const set = new Set<string>();
    for (const j of jobs) {
      const k = `${(j.clientId || '').trim().toLowerCase()}::${(j.ya || '')
        .trim()
        .toLowerCase()}::${(j.jobType || j.formType || j.module).trim().toLowerCase()}`;
      set.add(k);
    }
    return set;
  }, [jobs]);

  const isClientDuplicate = (c: ClientRecord) => {
    const resolvedType = resolveJobTypeForClient(c);
    const k = `${(c.clientId || '').trim().toLowerCase()}::${ya.trim().toLowerCase()}::${resolvedType
      .trim()
      .toLowerCase()}`;
    return existingDuplicateKeys.has(k);
  };

  const baseFilteredClients = useMemo(() => {
    const q = clientSearch.trim().toLowerCase();
    const selectedFyeMonth = fyeFilter ? extractNormalizedFyeMonth(fyeFilter) : null;
    const isFormEBatch = defaultModule === 'Form E' || jobType === 'Form E';

    return clients.filter((c) => {
      // Module-context client eligibility
      if (isIndividualMode) {
        if (
          c.category !== 'Individual' &&
          !isPartnershipCategory(c.category) &&
          !isSocietyCategory(c.category)
        ) {
          return false;
        }
        if (categoryFilter === 'Individual' && c.category !== 'Individual') return false;
        if (categoryFilter === 'Partnership' && !isPartnershipCategory(c.category)) return false;
        if (categoryFilter === 'Society' && !isSocietyCategory(c.category)) return false;
      } else if (defaultModule === 'Corporate') {
        if (jobType === 'Form P') {
          if (!isPartnershipCategory(c.category) && c.category !== 'Corporate') return false;
        } else if (c.category !== 'Corporate') {
          return false;
        }
      } else if (defaultModule === 'Form E') {
        const hasENumber = clientHasEmployerENumber(c);
        const isEmployerEntity =
          c.category === 'Corporate' ||
          isPartnershipCategory(c.category) ||
          isSocietyCategory(c.category);
        if (!hasENumber && !isEmployerEntity) return false;
        if (categoryFilter !== 'ALL') {
          if (categoryFilter === 'Society') {
            if (!isSocietyCategory(c.category)) return false;
          } else if (categoryFilter === 'Partnership') {
            if (!isPartnershipCategory(c.category)) return false;
          } else if (c.category !== categoryFilter) {
            return false;
          }
        }
      } else if (categoryFilter !== 'ALL') {
        if (categoryFilter === 'Society') {
          if (!isSocietyCategory(c.category)) return false;
        } else if (categoryFilter === 'Partnership') {
          if (!isPartnershipCategory(c.category)) return false;
        } else if (c.category !== categoryFilter) {
          return false;
        }
      }

      if (onlyActiveClients && isClientInactive(c.clientStatus)) {
        return false;
      }

      if (isFormEBatch && onlyWithENumber && !clientHasEmployerENumber(c)) {
        return false;
      }

      if (isIndividualMode && incomeTypeFilter) {
        if (incomeTypeFilter === 'FORM_BE') {
          if (c.category !== 'Individual' || getDefaultIndividualJobType(c) !== 'Form BE') {
            return false;
          }
        } else if (incomeTypeFilter === 'FORM_B') {
          const isFormBIndiv =
            c.category === 'Individual' && getDefaultIndividualJobType(c) === 'Form B';
          if (!isFormBIndiv && !isPartnershipCategory(c.category)) {
            return false;
          }
        } else if (incomeTypeFilter === 'FORM_M') {
          if (c.category !== 'Individual' || getDefaultIndividualJobType(c) !== 'Form M') {
            return false;
          }
        } else if (incomeTypeFilter === 'FORM_TP') {
          if (c.category !== 'Individual' || getDefaultIndividualJobType(c) !== 'Form TP') {
            return false;
          }
        }
      }

      if (picFilter) {
        const picVal = (c.taxPic || '').trim();
        if (picFilter === '__UNASSIGNED__') {
          if (picVal !== '') return false;
        } else if (picVal !== picFilter) {
          return false;
        }
      }

      if (fyeFilter) {
        const clientFyeMonth = extractNormalizedFyeMonth(c.fye);
        if (selectedFyeMonth !== null) {
          if (clientFyeMonth !== selectedFyeMonth) return false;
        } else if ((c.fye || '').trim() !== fyeFilter) {
          return false;
        }
      }

      if (q) {
        const hay = [
          c.clientId,
          c.clientName,
          c.companyNo,
          c.tin,
          c.eNumber,
          c.groupId,
          c.personNo,
          ...getClientBusinessSearchTerms(c),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    clients,
    isIndividualMode,
    defaultModule,
    jobType,
    categoryFilter,
    onlyActiveClients,
    onlyWithENumber,
    incomeTypeFilter,
    picFilter,
    fyeFilter,
    clientSearch,
  ]);

  const excludedDuplicateCount = useMemo(
    () => baseFilteredClients.filter((c) => isClientDuplicate(c)).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [baseFilteredClients, existingDuplicateKeys, ya, jobType, clientJobTypeOverrides]
  );

  const filteredClients = useMemo(
    () =>
      excludeExistingInYa
        ? baseFilteredClients.filter((c) => !isClientDuplicate(c))
        : baseFilteredClients,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      baseFilteredClients,
      excludeExistingInYa,
      existingDuplicateKeys,
      ya,
      jobType,
      clientJobTypeOverrides,
    ]
  );

  const selectableClients = useMemo(
    () => baseFilteredClients.filter((c) => !isClientDuplicate(c)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [baseFilteredClients, existingDuplicateKeys, ya, jobType, clientJobTypeOverrides]
  );

  const selectedClients = useMemo(
    () => clients.filter((c) => selectedIds.has(c.id)),
    [clients, selectedIds]
  );

  const buildPayloadForClient = (c: ClientRecord): JobSavePayload => {
    const resolvedJobType = resolveJobTypeForClient(c);
    const resolvedModule: JobModule =
      isIndividualMode || resolvedJobType === 'Form P'
        ? inferModuleFromJobType(resolvedJobType, 'Individual')
        : targetModule;
    const prefix = resolvedJobType.replace(/[^A-Z0-9]/gi, '').slice(0, 5).toUpperCase() || 'JOB';
    const normalizedFye = formatFyeTwoDigit(c.fye);
    const hasBizSource = hasIndividualBusinessIncomeSource(c);
    const baseStatutory =
      statutoryOverride ||
      (resolvedJobType === 'Form TP'
        ? computeFormTpStatutoryDeadline(ya, hasBizSource)
        : computeDefaultStatutoryDeadline(resolvedModule, resolvedJobType, ya, normalizedFye));
    const nonCorpGrace =
      resolvedModule === 'Individual' || resolvedModule === 'Form E'
        ? computeNonCorporateGraceDeadline(resolvedModule, resolvedJobType, ya, hasBizSource)
        : '';

    const raw: JobSavePayload = {
      jobCode: `${prefix}-${ya || new Date().getFullYear()}-${c.clientId}`,
      module: resolvedModule,
      jobType: resolvedJobType,
      clientDocId: c.id,
      clientId: c.clientId,
      clientName: c.clientName,
      groupId: c.groupId || '',
      fye: normalizedFye,
      ya,
      taxPic: taxPicOverride || c.taxPic || '',
      reviewer,
      status: 'Not Started',
      priority,
      dueDate: '',
      completedDate: '',
      internalDeadline,
      originalStatutoryDeadline: baseStatutory,
      ssmEot1: '',
      ssmEot2: '',
      ssmEot3: '',
      lhdnEot1: nonCorpGrace,
      lhdnEot2: '',
      lhdnEot3: '',
      finalApplicableDeadline: '',
      auditBookInDate: '',
      auditReportReceivedDate: '',
      formCStatus: resolvedJobType === 'Form C' ? 'Pending' : '',
      formCDueDate: '',
      formCSubmissionDate: '',
      formCSubmissionReference: '',
      mitrsStatus: resolvedJobType === 'Form C' ? 'Pending' : '',
      mitrsDueDate: '',
      mitrsSubmissionDate: '',
      mitrsSubmissionReference: '',
      dateDocumentsRequested: '',
      dateDocumentsReceived: '',
      draftDate: '',
      reviewDate: '',
      clientConfirmationDate: '',
      yaStatus: '',
      auditor: c.auditor || '',
      accountsStatus: '',
      accountBookInDate: '',
      accountReturnDate: '',
      accountReturnStatus: '',
      submissionStatus: 'Pending',
      submissionReference: '',
      personNo: c.personNo || '',
      yaSequence: '',
      finalTaxPayable: 0,
      finalTaxPayableDate: '',
      trackTaxPayment: c.taxPaymentService === 'Yes',
      formEStatus: resolvedJobType === 'Form E' ? 'Pending' : '',
      cp8dStatus: resolvedJobType === 'Form E' ? 'Pending' : '',
      formEaStatus: resolvedJobType === 'Form E' ? 'Pending' : '',
      complianceChecklist: createDefaultComplianceChecklist(),
      documentFollowups: [],
      documentsProvided: createDefaultDocumentsProvided(resolvedModule, resolvedJobType),
      feeAmount: defaultFee,
      billedAmount: 0,
      billingStatus: 'Unbilled WIP',
      hoursSpent: 0,
      remarks: batchRemarks,
      formType: resolvedJobType,
      submissionDate: '',
      eFilingAckNo: '',
      taxPayable: 0,
      taxRefundable: 0,
      cp204Estimate: 0,
      cp204Revised6th: 0,
      cp204Revised9th: 0,
      cp204Revised11th: 0,
      cp204InstallmentStart: '',
      paymentType: '',
      installmentNo: '',
      amountDue: 0,
      amountPaid: 0,
      paymentDate: '',
      receiptNo: '',
      correspondenceType: '',
      letterRefNo: '',
      letterDate: '',
      responseDueDate: '',
      responseSentDate: '',
    };
    return applyMalaysianJobRules(raw, { hasBusinessSource: hasBizSource });
  };

  const previewRows = useMemo(
    () =>
      selectedClients.map((c) => ({
        client: c,
        duplicate: isClientDuplicate(c),
        payload: buildPayloadForClient(c),
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      selectedClients,
      jobType,
      clientJobTypeOverrides,
      ya,
      taxPicOverride,
      reviewer,
      priority,
      internalDeadline,
      statutoryOverride,
      defaultFee,
      batchRemarks,
      targetModule,
      existingDuplicateKeys,
    ]
  );

  if (!open) return null;

  const toggleOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const c of selectableClients) next.add(c.id);
      return next;
    });
  };

  const clearSelection = () => setSelectedIds(new Set());

  const handleCommit = async () => {
    if (selectedClients.length === 0 || busy) return;
    setBusy(true);
    setError(null);
    try {
      const payloads = selectedClients.map((c) => buildPayloadForClient(c));
      const res = await batchCreateJobs(payloads);
      const batchTypeLabel = jobType === 'AUTO_INDIVIDUAL' ? 'Individual' : jobType;
      if (res.createdCount > 0) {
        showToast(
          `Created ${res.createdCount} ${batchTypeLabel} job(s) for YA ${ya}${
            res.skippedCount > 0 ? ` (${res.skippedCount} duplicate skipped)` : ''
          }.`,
          'success',
          4200
        );
      } else {
        showToast(
          `No new jobs created — ${res.skippedCount} duplicate(s) already exist for YA ${ya} (${batchTypeLabel}).`,
          'info',
          4200
        );
      }
      setSelectedIds(new Set());
      setShowPreview(false);
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Batch creation failed.';
      setError(msg);
      showToast(msg, 'error', 5000);
    } finally {
      setBusy(false);
    }
  };

  const willCreateCount = previewRows.filter((r) => !r.duplicate).length;
  const duplicateSelectedCount = previewRows.filter((r) => r.duplicate).length;

  const modalTitle = isIndividualMode
    ? 'Batch Add Jobs — Individual'
    : defaultModule === 'Form E'
    ? 'Batch Add Jobs — Form E (Employers)'
    : defaultModule === 'Ad Hoc'
    ? 'Batch Add Jobs — Ad Hoc'
    : 'Batch Add Jobs — Corporate';

  const inputCls =
    'w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 no-print">
      <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]" onClick={onClose} />
      <div className="relative z-10 w-full max-w-6xl max-h-[92vh] bg-white border border-slate-200 rounded-xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
          <div>
            <h3 className="font-display font-bold text-base text-slate-900 flex items-center gap-2">
              <Layers className="w-4 h-4 text-teal-700" />
              {modalTitle}
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Select clients, configure shared YA &amp; Job Type, auto-calculate Malaysian statutory
              deadlines, seed default Documents Provided checklists, and skip existing (Client ID +
              YA + Job Type) duplicates.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded text-slate-500 hover:bg-slate-200/70"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {error && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              {error}
            </div>
          )}

          {/* Batch Parameters */}
          <div className="bg-slate-50/80 border border-slate-200 rounded-lg p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Job Type *</label>
              <select
                value={jobType}
                onChange={(e) => {
                  const nextVal = e.target.value as BatchJobTypeSelection;
                  setJobType(nextVal);
                  if (nextVal !== 'AUTO_INDIVIDUAL') {
                    setClientJobTypeOverrides({});
                  }
                }}
                className={inputCls}
              >
                {isIndividualMode && (
                  <option value="AUTO_INDIVIDUAL">
                    Auto — Match Client Category / Income Type (Form BE / B / M / P / TP)
                  </option>
                )}
                {availableJobTypes.map((jt) => (
                  <option key={jt} value={jt}>
                    {formatJobTypeOptionLabel(jt)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                YA (Year of Assessment) *
              </label>
              <input
                type="text"
                maxLength={16}
                value={ya}
                onChange={(e) => setYa(e.target.value)}
                placeholder="e.g. 2026"
                className={`${inputCls} font-mono`}
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                TAX PIC (Blank = Client Default)
              </label>
              <select
                value={taxPicOverride}
                onChange={(e) => setTaxPicOverride(e.target.value)}
                className={inputCls}
              >
                <option value="">Keep each client&apos;s default PIC</option>
                {activeStaffOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Reviewer</label>
              <select
                value={reviewer}
                onChange={(e) => setReviewer(e.target.value)}
                className={inputCls}
              >
                <option value="">Keep blank / No Reviewer</option>
                {activeStaffOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Priority</label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                className={inputCls}
              >
                <option value="Urgent">Urgent</option>
                <option value="High">High</option>
                <option value="Normal">Normal</option>
                <option value="Low">Low</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Internal Deadline {targetModule === 'Ad Hoc' ? '(Used as Final Deadline)' : ''}
              </label>
              <input
                type="date"
                value={internalDeadline}
                onChange={(e) => setInternalDeadline(e.target.value)}
                className={`${inputCls} font-mono`}
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Statutory Deadline Override (Optional)
              </label>
              <input
                type="date"
                disabled={jobType === 'Form C'}
                value={statutoryOverride}
                onChange={(e) => setStatutoryOverride(e.target.value)}
                className={`${inputCls} font-mono disabled:bg-slate-100`}
                title={jobType === 'Form C' ? 'Form C auto-calculates from each client FYE' : ''}
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Default Fee (RM)
              </label>
              <input
                type="number"
                step="0.01"
                value={defaultFee}
                onChange={(e) => setDefaultFee(Number(e.target.value))}
                className={`${inputCls} font-mono text-right`}
              />
            </div>
            <div className="sm:col-span-2 lg:col-span-4">
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Batch Remarks (Optional)
              </label>
              <input
                type="text"
                maxLength={500}
                value={batchRemarks}
                onChange={(e) => setBatchRemarks(e.target.value)}
                placeholder="Shared notes applied to all newly created jobs"
                className={inputCls}
              />
            </div>
          </div>

          {/* Client Picker OR Preview Table */}
          {!showPreview ? (
            <div className="space-y-2.5">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative min-w-[220px] flex-1 max-w-sm">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={clientSearch}
                      onChange={(e) => setClientSearch(e.target.value)}
                      placeholder="Search Client ID, Name, Trade Name, Group, SSM, TIN..."
                      className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-teal-700"
                    />
                  </div>
                  {isIndividualMode && (
                    <select
                      value={categoryFilter}
                      onChange={(e) => setCategoryFilter(e.target.value as BatchCategoryFilter)}
                      className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                    >
                      <option value="ALL">Category: Individual, Partnership &amp; Society</option>
                      <option value="Individual">Category: Individual</option>
                      <option value="Partnership">Category: Partnership (Form P)</option>
                      <option value="Society">Category: Society (Trust / Assoc.)</option>
                    </select>
                  )}
                  {isIndividualMode && (
                    <select
                      value={incomeTypeFilter}
                      onChange={(e) =>
                        setIncomeTypeFilter(
                          e.target.value as '' | 'FORM_BE' | 'FORM_B' | 'FORM_M' | 'FORM_TP'
                        )
                      }
                      className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                    >
                      <option value="">All Income Types</option>
                      <option value="FORM_BE">Form BE (Employment)</option>
                      <option value="FORM_B">Form B (Business / Partnership)</option>
                      <option value="FORM_M">Form M (Non-Resident)</option>
                      <option value="FORM_TP">Form TP (Deceased Person)</option>
                    </select>
                  )}
                  {(defaultModule === 'Form E' || defaultModule === 'Ad Hoc') && (
                    <select
                      value={categoryFilter}
                      onChange={(e) => setCategoryFilter(e.target.value as BatchCategoryFilter)}
                      className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                    >
                      <option value="ALL">
                        {defaultModule === 'Form E'
                          ? 'All Eligible Employers'
                          : 'All Client Categories'}
                      </option>
                      <option value="Corporate">Corporate</option>
                      <option value="Individual">Individual</option>
                      <option value="Partnership">Partnership</option>
                      <option value="Society">Society</option>
                      <option value="Other">Other</option>
                    </select>
                  )}
                  <select
                    value={fyeFilter}
                    onChange={(e) => setFyeFilter(e.target.value)}
                    className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md font-mono"
                  >
                    <option value="">All FYEs</option>
                    {FYE_MONTHS.map((m) => (
                      <option key={m} value={m}>
                        FYE {FYE_MONTH_LABELS[m] || m}
                      </option>
                    ))}
                  </select>
                  <select
                    value={picFilter}
                    onChange={(e) => setPicFilter(e.target.value)}
                    className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                  >
                    <option value="">All TAX PICs</option>
                    <option value="__UNASSIGNED__">Unassigned PIC</option>
                    {picFilterOptions.map((pic) => (
                      <option key={pic} value={pic}>
                        PIC: {pic}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                    <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={onlyActiveClients}
                        onChange={(e) => setOnlyActiveClients(e.target.checked)}
                        className="rounded border-slate-300 text-teal-700"
                      />
                      Active Clients Only
                    </label>
                    {(defaultModule === 'Form E' || jobType === 'Form E') && (
                      <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={onlyWithENumber}
                          onChange={(e) => setOnlyWithENumber(e.target.checked)}
                          className="rounded border-slate-300 text-teal-700"
                        />
                        Has Employer E-Number Only
                      </label>
                    )}
                    <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={excludeExistingInYa}
                        onChange={(e) => setExcludeExistingInYa(e.target.checked)}
                        className="rounded border-slate-300 text-teal-700"
                      />
                      <span>
                        Exclude clients that already have a{' '}
                        <span className="font-semibold">
                          {jobType === 'AUTO_INDIVIDUAL' ? 'matching' : jobType}
                        </span>{' '}
                        job for YA <span className="font-mono font-semibold">{ya || '—'}</span>
                      </span>
                      {excludeExistingInYa && excludedDuplicateCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-semibold">
                          {excludedDuplicateCount} hidden
                        </span>
                      )}
                    </label>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={selectAllVisible}
                      className="px-2.5 py-1 text-[11px] font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded hover:bg-teal-100"
                    >
                      Select All Eligible ({selectableClients.length})
                    </button>
                    <button
                      type="button"
                      onClick={clearSelection}
                      className="px-2.5 py-1 text-[11px] font-medium text-slate-600 bg-white border border-slate-200 rounded hover:bg-slate-50"
                    >
                      Clear ({selectedIds.size})
                    </button>
                  </div>
                </div>
              </div>

              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <div className="max-h-72 overflow-y-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 text-slate-700">
                      <tr>
                        <th className="px-3 py-2 w-10 text-center">Sel</th>
                        <th className="px-3 py-2 text-left font-semibold">Client ID</th>
                        <th className="px-3 py-2 text-left font-semibold">Client Name</th>
                        <th className="px-3 py-2 text-left font-semibold">Category</th>
                        {isIndividualMode && (
                          <th className="px-3 py-2 text-left font-semibold">Income Type</th>
                        )}
                        {isIndividualMode && (
                          <th className="px-3 py-2 text-left font-semibold">Form Type</th>
                        )}
                        <th className="px-3 py-2 text-left font-semibold">FYE</th>
                        <th className="px-3 py-2 text-left font-semibold">TAX PIC</th>
                        <th className="px-3 py-2 text-left font-semibold">Duplicate Check</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredClients.length === 0 ? (
                        <tr>
                          <td
                            colSpan={isIndividualMode ? 9 : 7}
                            className="px-4 py-8 text-center text-slate-500"
                          >
                            {excludeExistingInYa && excludedDuplicateCount > 0
                              ? `All ${excludedDuplicateCount} matching client(s) already have a job for YA ${ya}. Uncheck "Exclude clients..." above to view them.`
                              : 'No matching clients found.'}
                          </td>
                        </tr>
                      ) : (
                        filteredClients.map((c) => {
                          const resolvedType = resolveJobTypeForClient(c);
                          const dup = isClientDuplicate(c);
                          const checked = selectedIds.has(c.id);
                          const normFye = formatFyeTwoDigit(c.fye);
                          const tradeName = getClientPrimaryTradeName(c);
                          const incomeBadges = isIndividualMode
                            ? getIndividualIncomeTypeBadges(c)
                            : [];
                          return (
                            <tr
                              key={c.id}
                              onClick={() => !dup && toggleOne(c.id)}
                              className={`transition-colors ${
                                dup
                                  ? 'bg-slate-50 text-slate-400 cursor-not-allowed'
                                  : checked
                                  ? 'bg-teal-50/50 cursor-pointer'
                                  : 'hover:bg-slate-50 cursor-pointer'
                              }`}
                            >
                              <td className="px-3 py-2 text-center">
                                {dup ? (
                                  <Square className="w-4 h-4 text-slate-300 mx-auto" />
                                ) : checked ? (
                                  <CheckSquare className="w-4 h-4 text-teal-700 mx-auto" />
                                ) : (
                                  <Square className="w-4 h-4 text-slate-400 mx-auto" />
                                )}
                              </td>
                              <td className="px-3 py-2 font-mono font-medium whitespace-nowrap">
                                {c.clientId}
                              </td>
                              <td className="px-3 py-2 font-medium">
                                <div>{c.clientName}</div>
                                {tradeName && (
                                  <div className="text-[10px] font-normal text-slate-500">
                                    Trade: {tradeName}
                                  </div>
                                )}
                              </td>
                              <td className="px-3 py-2 whitespace-nowrap">{c.category}</td>
                              {isIndividualMode && (
                                <td className="px-3 py-2 whitespace-nowrap">
                                  {incomeBadges.length > 0 ? (
                                    <div className="inline-flex flex-wrap items-center gap-1">
                                      {incomeBadges.map((b) => (
                                        <span
                                          key={b.key}
                                          title={b.fullLabel}
                                          className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold leading-none ${b.pillClasses}`}
                                        >
                                          {b.label}
                                        </span>
                                      ))}
                                    </div>
                                  ) : (
                                    <span className="text-slate-400">—</span>
                                  )}
                                </td>
                              )}
                              {isIndividualMode && (
                                <td
                                  className="px-3 py-1.5 whitespace-nowrap"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <select
                                    value={resolvedType}
                                    onChange={(e) => {
                                      const nextJt = e.target.value as JobType;
                                      setClientJobTypeOverrides((prev) => ({
                                        ...prev,
                                        [c.id]: nextJt,
                                      }));
                                    }}
                                    className="px-2 py-1 text-[11px] font-medium bg-white border border-slate-200 rounded text-slate-800 focus:outline-none focus:border-teal-700"
                                  >
                                    {availableJobTypes.map((jt) => (
                                      <option key={jt} value={jt}>
                                        {jt}
                                      </option>
                                    ))}
                                  </select>
                                </td>
                              )}
                              <td className="px-3 py-2 font-mono whitespace-nowrap">
                                {normFye || '—'}
                              </td>
                              <td className="px-3 py-2 whitespace-nowrap">{c.taxPic || '—'}</td>
                              <td className="px-3 py-2 whitespace-nowrap">
                                {dup ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-semibold">
                                    Already in YA {ya} · {resolvedType}
                                  </span>
                                ) : (
                                  <StatusPill group="CLIENT_STATUS" value={c.clientStatus} />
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
            </div>
          ) : (
            /* Optional Preview Table */
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="text-xs font-semibold text-slate-900">
                  Batch Creation Preview — {willCreateCount} job(s) ready to create
                  {duplicateSelectedCount > 0 && (
                    <span className="ml-2 text-amber-700 font-normal">
                      ({duplicateSelectedCount} duplicate(s) will be skipped)
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setShowPreview(false)}
                  className="text-xs font-medium text-teal-700 hover:underline"
                >
                  ← Back to Client Selection
                </button>
              </div>
              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <div className="max-h-72 overflow-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 text-slate-700">
                      <tr>
                        <th className="px-3 py-2 text-left font-semibold">Job Code</th>
                        <th className="px-3 py-2 text-left font-semibold">Client</th>
                        <th className="px-3 py-2 text-left font-semibold">Module / Type</th>
                        <th className="px-3 py-2 text-left font-semibold">FYE / YA</th>
                        <th className="px-3 py-2 text-left font-semibold">Orig. Statutory</th>
                        {jobType === 'Form C' && (
                          <th className="px-3 py-2 text-left font-semibold">Form C Due (+8m)</th>
                        )}
                        <th className="px-3 py-2 text-left font-semibold">Final Deadline</th>
                        {jobType === 'Form C' && (
                          <th className="px-3 py-2 text-left font-semibold">MITRS Due (+30d)</th>
                        )}
                        <th className="px-3 py-2 text-left font-semibold">TAX PIC</th>
                        <th className="px-3 py-2 text-left font-semibold">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {previewRows.map((row) => (
                        <tr key={row.client.id} className={row.duplicate ? 'bg-amber-50/40' : ''}>
                          <td className="px-3 py-2 font-mono whitespace-nowrap">
                            {row.payload.jobCode}
                          </td>
                          <td className="px-3 py-2 font-medium">{row.payload.clientName}</td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            {row.payload.module} · {row.payload.jobType}
                          </td>
                          <td className="px-3 py-2 font-mono whitespace-nowrap">
                            M{row.payload.fye || '--'} / {row.payload.ya}
                          </td>
                          <td className="px-3 py-2 font-mono whitespace-nowrap">
                            {row.payload.originalStatutoryDeadline || '—'}
                          </td>
                          {jobType === 'Form C' && (
                            <td className="px-3 py-2 font-mono whitespace-nowrap">
                              {row.payload.formCDueDate || '—'}
                            </td>
                          )}
                          <td className="px-3 py-2 font-mono font-semibold text-teal-800 whitespace-nowrap">
                            {row.payload.finalApplicableDeadline || '—'}
                          </td>
                          {jobType === 'Form C' && (
                            <td className="px-3 py-2 font-mono whitespace-nowrap">
                              {row.payload.mitrsDueDate || '—'}
                            </td>
                          )}
                          <td className="px-3 py-2 whitespace-nowrap">
                            {row.payload.taxPic || '—'}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap font-medium">
                            {row.duplicate ? (
                              <span className="text-amber-700">Skip Duplicate</span>
                            ) : (
                              <span className="text-emerald-700">Create</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs text-slate-600">
            Selected: <span className="font-mono font-semibold">{selectedIds.size}</span> · Eligible
            to create: <span className="font-mono font-semibold text-teal-800">{willCreateCount}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-100"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={selectedIds.size === 0}
              onClick={() => setShowPreview((p) => !p)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50"
            >
              <Eye className="w-3.5 h-3.5" />
              {showPreview ? 'Edit Selection' : 'Preview Deadlines'}
            </button>
            <button
              type="button"
              disabled={busy || willCreateCount === 0}
              onClick={() => void handleCommit()}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md disabled:opacity-50"
            >
              <Layers className="w-3.5 h-3.5" />
              {busy ? 'Creating Batch...' : `Create ${willCreateCount} Job(s)`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
