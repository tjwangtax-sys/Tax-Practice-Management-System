import React, { useEffect, useMemo, useState } from 'react';
import {
  FileBarChart2,
  AlertTriangle,
  CheckCircle2,
  Users,
  Mail,
  Clock,
  FileCheck2,
  ArrowLeftRight,
  CalendarCheck,
  FileSpreadsheet,
  FileText,
  ExternalLink,
  Briefcase,
  Building2,
} from 'lucide-react';
import {
  ClientCategory,
  ColumnDef,
  Cp204RevisionMonth,
  formatCurrencyRM,
  FYE_MONTHS,
  JOB_TYPES,
  safeNum,
  TaxJob,
} from '../../types/tpms';
import { useData } from '../../context/DataContext';
import { useColumnVisibility } from '../../hooks/useColumnVisibility';
import { RegisterToolbar } from '../../components/RegisterToolbar';
import {
  buildAllClientsSummaryRows,
  buildIndividualBusinessRows,
  Cp204WorkdoneColumnKey,
  Cp204WorkdoneRow,
  Cp204WorkdoneSection,
  exportAllClientsSummaryCsv,
  exportAllClientsSummaryExcel,
  exportCp204WorkdonePdf,
  exportToCsv,
  exportToExcel,
  INDIVIDUAL_BUSINESS_EXPORT_COLUMNS,
  printRegisterHtml,
} from '../../lib/exportUtils';
import { extractFyeMonth, formatDateDDMMYYYY, isIsoDateString } from '../../lib/deadlineUtils';
import { ExcelColumnFilter } from '../../components/ExcelColumnFilter';
import { useExcelTableFilters } from '../../hooks/useExcelTableFilters';
import { buildDynamicSelectOptions } from '../../lib/settingsDropdown';
import {
  computeCp204MonthlyTimelineTargets,
  getRevisionForMonth,
  isEffectiveRevisionStatus,
  resolveCp204ReminderDeadlines,
} from '../CP204/cp204Utils';
import {
  getClientAttentionHintByLookup,
  getClientNameHighlightClassByLookup,
  isCp204InScopeCorporateClient,
  isExcludedComplianceClientStatus,
} from '../../lib/jobUtils';

type ReportTab =
  | 'job-status'
  | 'deadline'
  | 'submission-status'
  | 'cp204-monthly'
  | 'all-clients-summary'
  | 'client-master'
  | 'individual-business'
  | 'pic-workload'
  | 'correspondence'
  | 'pic-handover';

type Cp204MonthlyCategory =
  | 'CP204 Initial'
  | 'CP204A 6th'
  | 'CP204A 9th'
  | 'CP204A 11th';

const CP204_MONTHLY_CATEGORIES: readonly Cp204MonthlyCategory[] = [
  'CP204 Initial',
  'CP204A 6th',
  'CP204A 9th',
  'CP204A 11th',
];

const SHORT_MONTH_NAMES = [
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
] as const;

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
] as const;

function formatYearMonthShort(ym?: string | null): string {
  const m = /^(\d{4})-(\d{2})$/.exec((ym || '').trim());
  if (!m) return '—';
  const monthIdx = Number(m[2]) - 1;
  if (monthIdx < 0 || monthIdx > 11) return ym || '—';
  return `${SHORT_MONTH_NAMES[monthIdx]} ${m[1]}`;
}

function formatYearMonthLong(ym?: string | null): string {
  const m = /^(\d{4})-(\d{2})$/.exec((ym || '').trim());
  if (!m) return 'All Months';
  const monthIdx = Number(m[2]) - 1;
  if (monthIdx < 0 || monthIdx > 11) return ym || 'All Months';
  return `${LONG_MONTH_NAMES[monthIdx]} ${m[1]}`;
}

function formatFyeAndYaLabel(fyeMonthNum: number | null, ya?: string | null): string {
  const cleanYa = (ya || '').trim().replace(/^YA\s*/i, '');
  if (fyeMonthNum && fyeMonthNum >= 1 && fyeMonthNum <= 12) {
    const mon = SHORT_MONTH_NAMES[fyeMonthNum - 1];
    return cleanYa ? `${mon} ${cleanYa}` : mon;
  }
  return cleanYa ? `YA ${cleanYa}` : 'FYE';
}

function formatFyeMonthShort(fyeMonthNum: number | null): string {
  if (!fyeMonthNum || fyeMonthNum < 1 || fyeMonthNum > 12) return '—';
  return `${String(fyeMonthNum).padStart(2, '0')} (${SHORT_MONTH_NAMES[fyeMonthNum - 1]})`;
}

function isSubmittedCp204InitialStatus(status?: string | null): boolean {
  const norm = (status || '').trim().toLowerCase();
  return (
    norm === 'submitted' ||
    norm === 'completed' ||
    norm === 'filed' ||
    norm === 'approved' ||
    norm === 'self-submit by client' ||
    norm === 'client self-submit' ||
    norm === 'self-submit' ||
    norm === 'self submit'
  );
}

function isInactiveOrExemptCp204RecordStatus(status?: string | null): boolean {
  const norm = (status || '').trim().toLowerCase();
  return (
    norm === 'resigned' ||
    norm.includes('sme exempt') ||
    norm.includes('inactive') ||
    norm === 'not required'
  );
}

const CLOSED_JOB_STATUSES = new Set([
  'completed',
  'submitted',
  'filed',
  'closed',
  'cancelled',
  'billed',
  'paid',
  'not applicable',
  'n/a',
]);

const CLOSED_CORR_STATUSES = new Set(['completed', 'no action required', 'cancelled']);

function isJobOpen(j: TaxJob): boolean {
  return !CLOSED_JOB_STATUSES.has((j.status || '').trim().toLowerCase());
}

function getEffectiveDeadline(j: TaxJob): string {
  for (const d of [j.finalApplicableDeadline, j.dueDate, j.internalDeadline]) {
    if (isIsoDateString(d)) return d!.trim();
  }
  return '';
}

function daysBetweenIso(earlier: string, later: string): number {
  const a = new Date(`${earlier}T00:00:00Z`).getTime();
  const b = new Date(`${later}T00:00:00Z`).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / (1000 * 60 * 60 * 24));
}

function inferSubmissionAnalysis(j: TaxJob): {
  submissionBucket: 'Submitted' | 'Pending' | 'Missing Date';
  displaySubmissionDate: string;
  flagText: string;
} {
  const statusLower = (j.status || '').trim().toLowerCase();
  const subStatusLower = (j.submissionStatus || '').trim().toLowerCase();
  const formCSub = (j.formCStatus || '').trim().toLowerCase() === 'submitted';
  const mitrsSub = (j.mitrsStatus || '').trim().toLowerCase() === 'submitted';

  const isMarkedComplete =
    statusLower === 'completed' ||
    statusLower === 'submitted' ||
    statusLower === 'filed' ||
    subStatusLower === 'submitted' ||
    subStatusLower === 'filed' ||
    subStatusLower === 'completed' ||
    formCSub ||
    mitrsSub;

  const hasFormCDate = isIsoDateString(j.formCSubmissionDate);
  const hasMitrsDate = isIsoDateString(j.mitrsSubmissionDate);
  const hasGeneralDate = isIsoDateString(j.submissionDate) || isIsoDateString(j.completedDate);

  const missingFormCDate = formCSub && !hasFormCDate;
  const missingMitrsDate = mitrsSub && !hasMitrsDate;
  const missingGeneralDate =
    !formCSub && !mitrsSub && isMarkedComplete && !hasGeneralDate;

  const displayDate =
    (hasFormCDate ? j.formCSubmissionDate : '') ||
    (hasMitrsDate ? j.mitrsSubmissionDate : '') ||
    (isIsoDateString(j.submissionDate) ? j.submissionDate : '') ||
    (isIsoDateString(j.completedDate) ? j.completedDate : '') ||
    '';

  if (missingFormCDate || missingMitrsDate || missingGeneralDate) {
    return {
      submissionBucket: 'Missing Date',
      displaySubmissionDate: displayDate,
      flagText: 'Submission marked complete — date missing',
    };
  }

  if (isMarkedComplete) {
    return {
      submissionBucket: 'Submitted',
      displaySubmissionDate: displayDate,
      flagText: '',
    };
  }

  return {
    submissionBucket: 'Pending',
    displaySubmissionDate: displayDate,
    flagText: '',
  };
}

const REPORT_TABS: Array<{ id: ReportTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'job-status', label: 'Job Status', icon: FileBarChart2 },
  { id: 'deadline', label: 'Deadline', icon: Clock },
  { id: 'submission-status', label: 'Submission Status', icon: FileCheck2 },
  { id: 'cp204-monthly', label: 'CP204 / CP204A Submitted by Month', icon: CalendarCheck },
  { id: 'all-clients-summary', label: 'All Clients Summary', icon: Building2 },
  { id: 'client-master', label: 'Client Master', icon: Users },
  { id: 'individual-business', label: 'Individual Business List', icon: Briefcase },
  { id: 'pic-workload', label: 'PIC Workload', icon: CheckCircle2 },
  { id: 'correspondence', label: 'Correspondence', icon: Mail },
  { id: 'pic-handover', label: 'PIC Handover Log', icon: ArrowLeftRight },
];

type ReportGroupId =
  | 'jobs-deadlines'
  | 'cp204-submissions'
  | 'clients-business'
  | 'pic-correspondence';

const REPORT_GROUPS: Array<{
  id: ReportGroupId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  tabs: ReportTab[];
}> = [
  {
    id: 'jobs-deadlines',
    label: 'Jobs & Deadlines',
    icon: FileBarChart2,
    tabs: ['job-status', 'deadline', 'submission-status'],
  },
  {
    id: 'cp204-submissions',
    label: 'CP204 Submissions',
    icon: CalendarCheck,
    tabs: ['cp204-monthly'],
  },
  {
    id: 'clients-business',
    label: 'Clients & Business',
    icon: Users,
    tabs: ['all-clients-summary', 'client-master', 'individual-business'],
  },
  {
    id: 'pic-correspondence',
    label: 'PIC & Correspondence',
    icon: Mail,
    tabs: ['pic-workload', 'correspondence', 'pic-handover'],
  },
];

const REPORT_TAB_BY_ID = new Map(REPORT_TABS.map((t) => [t.id, t]));

const COLUMNS_BY_REPORT: Record<ReportTab, ColumnDef[]> = {
  'job-status': [
    { key: 'jobCode', label: 'Job Code', defaultVisible: true },
    { key: 'clientName', label: 'Client Name', defaultVisible: true },
    { key: 'category', label: 'Category', defaultVisible: true },
    { key: 'jobType', label: 'Job Type', defaultVisible: true },
    { key: 'ya', label: 'YA', defaultVisible: true },
    { key: 'fye', label: 'FYE', defaultVisible: true },
    { key: 'pic', label: 'PIC', defaultVisible: true },
    { key: 'reviewer', label: 'Reviewer', defaultVisible: false, optional: true },
    { key: 'deadline', label: 'Final Deadline', defaultVisible: true },
    { key: 'status', label: 'Status', defaultVisible: true },
    { key: 'remarks', label: 'Remarks', defaultVisible: false, optional: true },
  ],
  deadline: [
    { key: 'jobCode', label: 'Job Code', defaultVisible: true },
    { key: 'clientName', label: 'Client Name', defaultVisible: true },
    { key: 'category', label: 'Category', defaultVisible: true },
    { key: 'jobType', label: 'Job Type', defaultVisible: true },
    { key: 'ya', label: 'YA', defaultVisible: true },
    { key: 'fye', label: 'FYE', defaultVisible: true },
    { key: 'pic', label: 'PIC', defaultVisible: true },
    { key: 'deadline', label: 'Final Deadline', defaultVisible: true },
    { key: 'daysOverdue', label: 'Days Overdue', defaultVisible: true, align: 'right' },
    { key: 'status', label: 'Status', defaultVisible: true },
  ],
  'submission-status': [
    { key: 'jobCode', label: 'Job Code', defaultVisible: true },
    { key: 'clientName', label: 'Client Name', defaultVisible: true },
    { key: 'jobType', label: 'Job Type', defaultVisible: true },
    { key: 'ya', label: 'YA', defaultVisible: true },
    { key: 'fye', label: 'FYE', defaultVisible: true },
    { key: 'pic', label: 'PIC', defaultVisible: true },
    { key: 'status', label: 'Job Status', defaultVisible: true },
    { key: 'formCStatus', label: 'Form C', defaultVisible: true },
    { key: 'mitrsStatus', label: 'MITRS', defaultVisible: true },
    { key: 'submissionDate', label: 'Submission Date', defaultVisible: true },
    { key: 'auditFlag', label: 'Submission Audit Flag', defaultVisible: true },
  ],
  'cp204-monthly': [
    { key: 'clientId', label: 'Client ID', defaultVisible: true },
    { key: 'clientName', label: 'Client Name', defaultVisible: true },
    { key: 'fyeMonth', label: 'FYE Month', defaultVisible: true },
    { key: 'ya', label: 'YA', defaultVisible: true },
    { key: 'cp204Category', label: 'Category', defaultVisible: true },
    { key: 'dueMonth', label: 'Due Month', defaultVisible: true },
    { key: 'submissionDate', label: 'Submission Date', defaultVisible: true },
    {
      key: 'estimatedTax',
      label: 'Estimated / Revised (RM)',
      defaultVisible: true,
      align: 'right',
    },
    { key: 'pic', label: 'PIC', defaultVisible: true },
    { key: 'cp204Status', label: 'Status', defaultVisible: true },
    { key: 'ackRef', label: 'Ack / Ref No.', defaultVisible: true },
  ],
  'all-clients-summary': [
    { key: 'clientId', label: 'Client ID', defaultVisible: true },
    { key: 'clientName', label: 'Client Name', defaultVisible: true },
    { key: 'entityType', label: 'Entity Type', defaultVisible: true },
    { key: 'businessName', label: 'Business / Trade Name', defaultVisible: true },
    { key: 'tin', label: 'TIN No.', defaultVisible: true },
    { key: 'eNumber', label: 'E Number', defaultVisible: true },
    { key: 'tuPic', label: 'TU PIC', defaultVisible: true },
    { key: 'taxPic', label: 'Tax PIC', defaultVisible: true },
    { key: 'clientStatus', label: 'Status', defaultVisible: true },
  ],
  'client-master': [
    { key: 'clientId', label: 'Client ID', defaultVisible: true },
    { key: 'clientName', label: 'Client Name', defaultVisible: true },
    { key: 'category', label: 'Category', defaultVisible: true },
    { key: 'companyNo', label: 'Company / IC No.', defaultVisible: true },
    { key: 'tin', label: 'TIN', defaultVisible: true },
    { key: 'fye', label: 'FYE', defaultVisible: true },
    { key: 'taxPic', label: 'Tax PIC', defaultVisible: true },
    { key: 'clientStatus', label: 'Status', defaultVisible: true },
    { key: 'taxAgent', label: 'Tax Agent', defaultVisible: false, optional: true },
    { key: 'eInvoiceStatus', label: 'E-Invoice', defaultVisible: false, optional: true },
    { key: 'sstRegistered', label: 'SST', defaultVisible: false, optional: true },
  ],
  'individual-business': [
    { key: 'clientId', label: 'Client ID', defaultVisible: true },
    { key: 'clientName', label: 'Client Name', defaultVisible: true },
    { key: 'category', label: 'Category', defaultVisible: false, optional: true },
    { key: 'tin', label: 'TIN', defaultVisible: true },
    { key: 'icOrRegNo', label: 'IC / Reg. No.', defaultVisible: true },
    { key: 'businessName', label: 'Business / Trade Name', defaultVisible: true },
    { key: 'businessNatureSource', label: 'Business Nature / Source', defaultVisible: true },
    { key: 'businessSsmNo', label: 'Business SSM No.', defaultVisible: true, optional: true },
    { key: 'businessENumber', label: 'Business E No.', defaultVisible: false, optional: true },
    { key: 'businessStatus', label: 'Business Status', defaultVisible: false, optional: true },
    { key: 'fyeYa', label: 'FYE / YA', defaultVisible: true },
    { key: 'taxPic', label: 'PIC', defaultVisible: true },
    { key: 'clientStatus', label: 'Status', defaultVisible: true },
    { key: 'contactNo', label: 'Contact No.', defaultVisible: false, optional: true },
    { key: 'email', label: 'Email', defaultVisible: false, optional: true },
  ],
  'pic-workload': [
    { key: 'pic', label: 'PIC Name', defaultVisible: true },
    { key: 'totalJobs', label: 'Total Jobs', defaultVisible: true, align: 'right' },
    { key: 'openJobs', label: 'Open Jobs', defaultVisible: true, align: 'right' },
    { key: 'overdueJobs', label: 'Overdue Jobs', defaultVisible: true, align: 'right' },
    { key: 'pendingMitrs', label: 'Pending MITRS', defaultVisible: true, align: 'right' },
    { key: 'completedJobs', label: 'Completed', defaultVisible: true, align: 'right' },
    { key: 'openCorr', label: 'Open Corr.', defaultVisible: true, align: 'right' },
    { key: 'completionRate', label: 'Completion %', defaultVisible: true, align: 'right' },
  ],
  correspondence: [
    { key: 'correspondenceId', label: 'Ref ID', defaultVisible: true },
    { key: 'clientName', label: 'Client Name', defaultVisible: true },
    { key: 'ya', label: 'YA', defaultVisible: true },
    { key: 'category', label: 'Authority / Category', defaultVisible: true },
    { key: 'letterType', label: 'Letter Type', defaultVisible: true },
    { key: 'letterSubject', label: 'Subject', defaultVisible: true },
    { key: 'dateReceived', label: 'Received', defaultVisible: true },
    { key: 'dueDate', label: 'Due Date', defaultVisible: true },
    { key: 'pic', label: 'PIC', defaultVisible: true },
    { key: 'actionStatus', label: 'Action Status', defaultVisible: true },
    { key: 'overdueFlag', label: 'Overdue', defaultVisible: true },
  ],
  'pic-handover': [
    { key: 'date', label: 'Date', defaultVisible: true },
    { key: 'scope', label: 'Scope', defaultVisible: true },
    { key: 'recordId', label: 'Client / Job ID', defaultVisible: true },
    { key: 'clientName', label: 'Client Name', defaultVisible: true },
    { key: 'jobInfo', label: 'Job / YA', defaultVisible: true },
    { key: 'fromPic', label: 'Departing PIC', defaultVisible: true },
    { key: 'toPic', label: 'Incoming PIC / Continued By', defaultVisible: true },
    { key: 'transferredBy', label: 'Transferred By', defaultVisible: true },
    { key: 'note', label: 'Notes', defaultVisible: true },
  ],
};

export const BasicReportsView: React.FC = () => {
  const {
    jobs,
    clients,
    cp204Records,
    workDoneRecords,
    correspondenceRecords,
    history,
    settings,
    getSettingsByGroup,
  } = useData();
  const [activeTab, setActiveTab] = useState<ReportTab>('job-status');
  const [lastTabByGroup, setLastTabByGroup] = useState<Record<ReportGroupId, ReportTab>>({
    'jobs-deadlines': 'job-status',
    'cp204-submissions': 'cp204-monthly',
    'clients-business': 'all-clients-summary',
    'pic-correspondence': 'pic-workload',
  });

  const activeGroup = useMemo(
    () => REPORT_GROUPS.find((g) => g.tabs.includes(activeTab)) ?? REPORT_GROUPS[0],
    [activeTab]
  );

  useEffect(() => {
    setLastTabByGroup((prev) =>
      prev[activeGroup.id] === activeTab ? prev : { ...prev, [activeGroup.id]: activeTab }
    );
  }, [activeGroup.id, activeTab]);

  const handleSelectGroup = (group: (typeof REPORT_GROUPS)[number]) => {
    if (group.tabs.includes(activeTab)) return;
    setActiveTab(lastTabByGroup[group.id] || group.tabs[0]);
  };

  const todayStr = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const currentYearMonth = useMemo(() => todayStr.slice(0, 7), [todayStr]);

  // Shared Operational Filters
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'' | ClientCategory>('');
  const [fyeFilter, setFyeFilter] = useState('');
  const [jobTypeFilter, setJobTypeFilter] = useState('');
  const [yaFilter, setYaFilter] = useState('');
  const [submissionFilter, setSubmissionFilter] = useState<
    '' | 'Submitted' | 'Pending' | 'Missing Date'
  >('');
  const [clientScopeFilter, setClientScopeFilter] = useState<
    '' | 'in-scope-corporate' | 'active-compliance' | 'excluded'
  >('');

  // CP204 / CP204A Submitted by Month Filters
  const [cp204Month, setCp204Month] = useState<string>(() => new Date().toISOString().slice(0, 7));
  const [cp204DateMode, setCp204DateMode] = useState<'submission' | 'due'>('submission');
  const [cp204CategoryFilter, setCp204CategoryFilter] = useState<'' | Cp204MonthlyCategory>('');
  const [cp204StatusFilter, setCp204StatusFilter] = useState<'' | 'Submitted' | 'Pending'>('');

  // PIC Handover Log Filters
  const [handoverDateFrom, setHandoverDateFrom] = useState('');
  const [handoverDateTo, setHandoverDateTo] = useState('');
  const [departingPicFilter, setDepartingPicFilter] = useState('');
  const [incomingPicFilter, setIncomingPicFilter] = useState('');
  const [handoverScopeFilter, setHandoverScopeFilter] = useState<'' | 'Client' | 'Job'>('');

  // Individual Client Business List Filters
  const [indivScopeFilter, setIndivScopeFilter] = useState<'individual' | 'non-corporate'>(
    'individual'
  );
  const [indivBusinessFilter, setIndivBusinessFilter] = useState<
    '' | 'with-business' | 'non-business'
  >('');
  const [indivStatusFilter, setIndivStatusFilter] = useState<'' | 'active' | 'inactive'>('');
  const [indivPicFilter, setIndivPicFilter] = useState('');

  // All Clients Summary Filters
  const [summaryEntityFilter, setSummaryEntityFilter] = useState<'' | ClientCategory>('');
  const [summaryStatusFilter, setSummaryStatusFilter] = useState<'' | 'active' | 'inactive'>('');

  const columns = COLUMNS_BY_REPORT[activeTab];
  const { visibleColumns, toggleColumn, resetColumns } = useColumnVisibility(
    `basic_reports_v2_${activeTab}`,
    columns
  );

  // Client lookup map to resolve client category/FYE/TIN on jobs, CP204 & correspondence
  const clientMap = useMemo(() => {
    const byId = new Map<string, (typeof clients)[number]>();
    for (const c of clients) {
      if (c.clientId) byId.set(c.clientId.trim().toLowerCase(), c);
    }
    return byId;
  }, [clients]);

  const jobByIdMap = useMemo(() => {
    const map = new Map<string, TaxJob>();
    for (const j of jobs) map.set(j.id, j);
    return map;
  }, [jobs]);

  // Index existing WorkDone billing/remarks notes by normalized clientId::ya (zero extra queries)
  const workDoneBillingNotesByClientYa = useMemo(() => {
    const map = new Map<string, { billed: boolean; invoiceNo: string; remarks: string[] }>();
    for (const wd of workDoneRecords) {
      const jt = `${wd.jobType || ''} ${wd.workDoneDescription || ''}`.toLowerCase();
      if (!jt.includes('cp204') && !jt.includes('cp 204') && !jt.includes('cp207')) continue;
      const clientKey = (wd.clientId || '').trim().toLowerCase();
      const yaKey = (wd.ya || '').trim();
      if (!clientKey) continue;
      const mapKey = `${clientKey}::${yaKey}`;
      const cur = map.get(mapKey) ?? { billed: false, invoiceNo: '', remarks: [] };
      const isBilled =
        wd.financeInvoiceStatus === 'Invoiced' ||
        wd.workDoneStatus === 'Invoiced' ||
        Boolean((wd.invoiceNo || '').trim());
      if (isBilled) {
        cur.billed = true;
        if (wd.invoiceNo && !cur.invoiceNo) cur.invoiceNo = wd.invoiceNo.trim();
      }
      const cleanRem = (wd.remarks || '').trim();
      if (cleanRem && !cur.remarks.some((r) => r.toLowerCase() === cleanRem.toLowerCase())) {
        cur.remarks.push(cleanRem);
      }
      map.set(mapKey, cur);
    }
    return map;
  }, [workDoneRecords]);

  // Flatten existing CP204 / CP204A records into monthly milestone entries (zero extra Firestore queries)
  const allCp204MonthlyEntries = useMemo(() => {
    const mergeRemarks = (...parts: Array<string | undefined | null>): string => {
      const out: string[] = [];
      const seen = new Set<string>();
      for (const raw of parts) {
        const clean = (raw || '').trim();
        if (!clean || clean === '—') continue;
        const lower = clean.toLowerCase();
        if (seen.has(lower)) continue;
        // Avoid duplicating "ALREADY BILLED" if already inside another remark
        if (
          lower === 'already billed' &&
          out.some((x) => x.toLowerCase().includes('already billed'))
        ) {
          continue;
        }
        seen.add(lower);
        out.push(clean);
      }
      return out.join(' · ');
    };

    const entries: Array<{
      _id: string;
      clientId: string;
      clientName: string;
      tin: string;
      fyeMonth: string;
      fyeShortLabel: string;
      ya: string;
      cp204Category: Cp204MonthlyCategory;
      dueIso: string;
      dueYearMonth: string;
      dueMonth: string;
      submissionIso: string;
      submissionYearMonth: string;
      submissionDate: string;
      estimatedTax: number | '—';
      estimatedTaxNum: number;
      pic: string;
      cp204Status: 'Submitted' | 'Pending';
      rawStatus: string;
      ackRef: string;
      workdoneRemarks: string;
      isSubmitted: boolean;
    }> = [];

    for (const rec of cp204Records) {
      const client = clientMap.get((rec.clientId || '').trim().toLowerCase());
      const deadlines = resolveCp204ReminderDeadlines(rec, client);
      const fyeNum = extractFyeMonth(rec.fye || client?.fye);
      const fyeMonth = formatFyeMonthShort(fyeNum);
      const ya = (rec.ya || '').trim() || '—';
      const fyeShortLabel = formatFyeAndYaLabel(fyeNum, rec.ya);
      const clientId = (client?.clientId || rec.clientId || '').trim() || '—';
      const clientName = (client?.clientName || rec.clientName || '').trim() || '—';
      const tin = (client?.tin || '').trim();
      const basePic = (rec.pic || client?.taxPic || '').trim() || '—';
      const linkedJob = rec.linkedJobId ? jobByIdMap.get(rec.linkedJobId) : undefined;
      const wdInfo = workDoneBillingNotesByClientYa.get(
        `${(rec.clientId || '').trim().toLowerCase()}::${(rec.ya || '').trim()}`
      );
      const linkedJobBilled = Boolean(
        linkedJob?.billingStatus &&
          ['invoiced', 'collected', 'billed'].includes(
            linkedJob.billingStatus.trim().toLowerCase()
          )
      );
      const billedNote =
        wdInfo?.billed || linkedJobBilled
          ? wdInfo?.invoiceNo
            ? `ALREADY BILLED (${wdInfo.invoiceNo})`
            : 'ALREADY BILLED'
          : '';

      // 1. CP204 Initial
      const initDueIso = isIsoDateString(deadlines.statutoryCp204DueDate)
        ? deadlines.statutoryCp204DueDate.trim()
        : '';
      const initDueYm = initDueIso ? initDueIso.slice(0, 7) : '';
      const initSubIso = isIsoDateString(rec.originalSubmissionDate)
        ? rec.originalSubmissionDate.trim()
        : '';
      const initSubYm = initSubIso ? initSubIso.slice(0, 7) : '';
      const initRawStatus = (rec.status || '').trim() || 'In Progress';
      const initSubmitted =
        Boolean(initSubIso) || isSubmittedCp204InitialStatus(initRawStatus);
      const initEst = safeNum(rec.originalEstimatedTax);
      const initAck =
        (
          rec.acknowledgementUrl ||
          linkedJob?.eFilingAckNo ||
          linkedJob?.submissionReference ||
          ''
        ).trim() || '—';
      const instCount = Array.isArray(rec.instalments) ? rec.instalments.length : 0;
      const instNote =
        instCount > 0 &&
        initEst > 0 &&
        !(rec.remarks || '').toLowerCase().includes('instalment')
          ? `${instCount} instalments`
          : '';
      const initWorkdoneRemarks = mergeRemarks(
        billedNote,
        rec.remarks,
        instNote,
        ...(wdInfo?.remarks || [])
      );

      entries.push({
        _id: `${rec.id}__initial`,
        clientId,
        clientName,
        tin,
        fyeMonth,
        fyeShortLabel,
        ya,
        cp204Category: 'CP204 Initial',
        dueIso: initDueIso,
        dueYearMonth: initDueYm,
        dueMonth: initDueYm ? formatYearMonthShort(initDueYm) : '—',
        submissionIso: initSubIso,
        submissionYearMonth: initSubYm,
        submissionDate: initSubIso ? formatDateDDMMYYYY(initSubIso) : '—',
        estimatedTax:
          initSubmitted || initEst > 0 ? Math.round(initEst * 100) / 100 : '—',
        estimatedTaxNum: initEst,
        pic: basePic,
        cp204Status: initSubmitted ? 'Submitted' : 'Pending',
        rawStatus: initRawStatus,
        ackRef: initAck,
        workdoneRemarks: initWorkdoneRemarks,
        isSubmitted: initSubmitted,
      });

      // 2. CP204A 6th, 9th & 11th Month Revisions
      const isRecordActiveForUnloggedRevisions =
        !isInactiveOrExemptCp204RecordStatus(rec.status) &&
        !(client && isExcludedComplianceClientStatus(client.clientStatus));

      const revSpecs: Array<{
        month: Cp204RevisionMonth;
        category: Cp204MonthlyCategory;
        dueIso: string;
      }> = [
        { month: '6', category: 'CP204A 6th', dueIso: deadlines.rev6DueDate },
        { month: '9', category: 'CP204A 9th', dueIso: deadlines.rev9DueDate },
        { month: '11', category: 'CP204A 11th', dueIso: deadlines.rev11DueDate },
      ];

      for (const spec of revSpecs) {
        const rev = getRevisionForMonth(rec, spec.month);
        const revDueIso = isIsoDateString(rev?.submissionDeadline)
          ? rev!.submissionDeadline.trim()
          : isIsoDateString(spec.dueIso)
          ? spec.dueIso.trim()
          : '';
        const revDueYm = revDueIso ? revDueIso.slice(0, 7) : '';

        if (rev) {
          const revSubIso = isIsoDateString(rev.submissionDate)
            ? rev.submissionDate.trim()
            : '';
          const revSubYm = revSubIso ? revSubIso.slice(0, 7) : '';
          const revRawStatus = (rev.reviewStatus || '').trim() || 'In Progress';
          const revNorm = revRawStatus.toLowerCase();
          const revSubmitted =
            Boolean(revSubIso) ||
            isEffectiveRevisionStatus(revRawStatus) ||
            revNorm === 'completed';
          const revEst = safeNum(rev.proposedEstimatedTax);
          const revPic = (rev.pic || rec.pic || client?.taxPic || '').trim() || '—';
          const revAck = (rev.acknowledgementUrl || '').trim() || '—';
          const revWorkdoneRemarks = mergeRemarks(
            billedNote,
            rev.remarks,
            rev.reason,
            rec.remarks
          );

          entries.push({
            _id: `${rec.id}__rev_${spec.month}`,
            clientId,
            clientName,
            tin,
            fyeMonth,
            fyeShortLabel,
            ya,
            cp204Category: spec.category,
            dueIso: revDueIso,
            dueYearMonth: revDueYm,
            dueMonth: revDueYm ? formatYearMonthShort(revDueYm) : '—',
            submissionIso: revSubIso,
            submissionYearMonth: revSubYm,
            submissionDate: revSubIso ? formatDateDDMMYYYY(revSubIso) : '—',
            estimatedTax:
              revSubmitted || revEst > 0 ? Math.round(revEst * 100) / 100 : '—',
            estimatedTaxNum: revEst,
            pic: revPic,
            cp204Status: revSubmitted ? 'Submitted' : 'Pending',
            rawStatus: revRawStatus,
            ackRef: revAck,
            workdoneRemarks: revWorkdoneRemarks,
            isSubmitted: revSubmitted,
          });
        } else if (isRecordActiveForUnloggedRevisions && revDueYm) {
          entries.push({
            _id: `${rec.id}__rev_${spec.month}_due`,
            clientId,
            clientName,
            tin,
            fyeMonth,
            fyeShortLabel,
            ya,
            cp204Category: spec.category,
            dueIso: revDueIso,
            dueYearMonth: revDueYm,
            dueMonth: formatYearMonthShort(revDueYm),
            submissionIso: '',
            submissionYearMonth: '',
            submissionDate: '—',
            estimatedTax: '—',
            estimatedTaxNum: 0,
            pic: basePic,
            cp204Status: 'Pending',
            rawStatus: 'Pending',
            ackRef: '—',
            workdoneRemarks: mergeRemarks(billedNote, rec.remarks),
            isSubmitted: false,
          });
        }
      }
    }

    return entries;
  }, [cp204Records, clientMap, jobByIdMap, workDoneBillingNotesByClientYa]);

  // Summary strip KPIs grouped by Category (CP204 Initial | CP204A 6th | CP204A 9th | CP204A 11th | Total Submitted vs. Total Due)
  const cp204MonthlySummary = useMemo(() => {
    const q = search.trim().toLowerCase();
    const byCategory: Record<
      Cp204MonthlyCategory,
      { submitted: number; due: number; submittedAmount: number }
    > = {
      'CP204 Initial': { submitted: 0, due: 0, submittedAmount: 0 },
      'CP204A 6th': { submitted: 0, due: 0, submittedAmount: 0 },
      'CP204A 9th': { submitted: 0, due: 0, submittedAmount: 0 },
      'CP204A 11th': { submitted: 0, due: 0, submittedAmount: 0 },
    };

    for (const entry of allCp204MonthlyEntries) {
      if (q) {
        const hay = [
          entry.clientId,
          entry.clientName,
          entry.tin,
          entry.pic,
          entry.ya,
          entry.cp204Category,
          entry.ackRef,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) continue;
      }

      const bucket = byCategory[entry.cp204Category];
      const matchesDueMonth = !cp204Month || entry.dueYearMonth === cp204Month;
      const matchesSubMonth =
        !cp204Month ||
        (cp204DateMode === 'submission'
          ? entry.submissionYearMonth === cp204Month
          : entry.dueYearMonth === cp204Month);

      if (matchesDueMonth) {
        bucket.due += 1;
      }
      if (entry.isSubmitted && matchesSubMonth) {
        bucket.submitted += 1;
        bucket.submittedAmount += entry.estimatedTaxNum;
      }
    }

    let totalSubmitted = 0;
    let totalDue = 0;
    let totalSubmittedAmount = 0;
    for (const cat of CP204_MONTHLY_CATEGORIES) {
      totalSubmitted += byCategory[cat].submitted;
      totalDue += byCategory[cat].due;
      totalSubmittedAmount += byCategory[cat].submittedAmount;
    }

    return {
      byCategory,
      totalSubmitted,
      totalDue,
      totalSubmittedAmount,
    };
  }, [allCp204MonthlyEntries, cp204Month, cp204DateMode, search]);

  const distinctYas = useMemo(() => {
    const set = new Set<string>();
    for (const j of jobs) if (j.ya) set.add(j.ya.trim());
    for (const c of correspondenceRecords) if (c.ya) set.add(c.ya.trim());
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [jobs, correspondenceRecords]);

  // Consolidated PIC Handover Events (Client picHistory + Job PIC_HANDOVER audit entries + previousPic fallback)
  const allHandoverEvents = useMemo(() => {
    const events: Array<{
      _id: string;
      _isoDate: string;
      date: string;
      scope: 'Client' | 'Job';
      recordId: string;
      clientName: string;
      jobInfo: string;
      fromPic: string;
      toPic: string;
      transferredBy: string;
      note: string;
    }> = [];

    const jobById = new Map<string, TaxJob>();
    for (const j of jobs) jobById.set(j.id, j);

    // 1. Client-level PIC handover history
    for (const c of clients) {
      const entries = Array.isArray(c.picHistory) ? c.picHistory : [];
      entries.forEach((entry, idx) => {
        const rawIso = isIsoDateString(entry.date)
          ? entry.date.trim()
          : (entry.date || '').slice(0, 10);
        events.push({
          _id: `client_${c.id}_${idx}_${rawIso}`,
          _isoDate: rawIso,
          date: rawIso ? formatDateDDMMYYYY(rawIso) : '—',
          scope: 'Client',
          recordId: c.clientId || '—',
          clientName: c.clientName || '—',
          jobInfo: `Client Portfolio (${c.category || 'Corporate'})`,
          fromPic: (entry.fromPic || '').trim() || 'Unassigned',
          toPic: (entry.toPic || '').trim() || 'Unassigned',
          transferredBy: (entry.transferredBy || '').trim() || 'System',
          note: (entry.note || '').trim() || '—',
        });
      });
    }

    // 2. Job-level immutable PIC_HANDOVER audit trail entries
    const jobsWithLoggedHandover = new Set<string>();
    for (const h of history) {
      if (h.action !== 'PIC_HANDOVER') continue;
      if (h.jobId) jobsWithLoggedHandover.add(h.jobId);
      const linkedJob = h.jobId ? jobById.get(h.jobId) : undefined;
      let rawIso = '';
      if (h.timestamp?.toDate) {
        try {
          rawIso = h.timestamp.toDate().toISOString().slice(0, 10);
        } catch {
          rawIso = '';
        }
      }
      const jobTypeText = linkedJob ? linkedJob.jobType || linkedJob.module : '';
      const yaText = linkedJob?.ya ? `YA ${linkedJob.ya}` : '';
      const jobInfo = [jobTypeText, yaText].filter(Boolean).join(' · ') || 'Tax Job';

      events.push({
        _id: `hist_${h.id}`,
        _isoDate: rawIso,
        date: rawIso ? formatDateDDMMYYYY(rawIso) : 'Just now',
        scope: 'Job',
        recordId: linkedJob?.jobCode || linkedJob?.clientId || h.jobId || '—',
        clientName: linkedJob?.clientName || '—',
        jobInfo,
        fromPic: (h.oldStatus || '').trim() || 'Unassigned',
        toPic: (h.newStatus || '').trim() || 'Unassigned',
        transferredBy: (h.user || '').trim() || 'System',
        note: (h.remarks || '').trim() || '—',
      });
    }

    // 3. Fallback for jobs with previousPic set but without a logged PIC_HANDOVER history entry
    for (const j of jobs) {
      if (!j.previousPic || !j.previousPic.trim()) continue;
      if (jobsWithLoggedHandover.has(j.id)) continue;
      const rawIso = isIsoDateString(j.statusDate) ? j.statusDate!.trim() : '';
      const jobInfo = [j.jobType || j.module, j.ya ? `YA ${j.ya}` : ''].filter(Boolean).join(' · ');
      events.push({
        _id: `job_fallback_${j.id}`,
        _isoDate: rawIso,
        date: rawIso ? formatDateDDMMYYYY(rawIso) : '—',
        scope: 'Job',
        recordId: j.jobCode || j.clientId || '—',
        clientName: j.clientName || '—',
        jobInfo: jobInfo || 'Tax Job',
        fromPic: j.previousPic.trim(),
        toPic: (j.taxPic || '').trim() || 'Unassigned',
        transferredBy: 'Recorded on Job',
        note: `Continued by ${(j.taxPic || '').trim() || 'Unassigned'}`,
      });
    }

    return events.sort((a, b) => b._isoDate.localeCompare(a._isoDate));
  }, [clients, jobs, history]);

  const distinctDepartingPics = useMemo(() => {
    const set = new Set<string>();
    for (const e of allHandoverEvents) if (e.fromPic) set.add(e.fromPic);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [allHandoverEvents]);

  const distinctIncomingPics = useMemo(() => {
    const set = new Set<string>();
    for (const e of allHandoverEvents) if (e.toPic) set.add(e.toPic);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [allHandoverEvents]);

  // Filtered Jobs (used by Job Status, Deadline, Submission Status, PIC Workload)
  const filteredJobs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return jobs.filter((j) => {
      const client = clientMap.get((j.clientId || '').trim().toLowerCase());
      const resolvedCategory: ClientCategory =
        client?.category ||
        (j.module === 'Individual'
          ? 'Individual'
          : j.module === 'Corporate' || j.module === 'CP204' || j.module === 'Form E'
          ? 'Corporate'
          : 'Other');

      if (categoryFilter && resolvedCategory !== categoryFilter) return false;
      if (fyeFilter) {
        const m = extractFyeMonth(j.fye || client?.fye);
        if (m !== Number(fyeFilter)) return false;
      }
      if (jobTypeFilter && (j.jobType || j.formType || '') !== jobTypeFilter) return false;
      if (yaFilter && (j.ya || '').trim() !== yaFilter) return false;

      if (submissionFilter) {
        const analysis = inferSubmissionAnalysis(j);
        if (analysis.submissionBucket !== submissionFilter) return false;
      }

      if (q) {
        const hay = [
          j.jobCode,
          j.clientId,
          j.clientName,
          j.jobType,
          j.module,
          j.ya,
          j.taxPic,
          j.reviewer,
          j.status,
          j.remarks,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [jobs, clientMap, search, categoryFilter, fyeFilter, jobTypeFilter, yaFilter, submissionFilter]);

  // Pre-compute All Clients Summary rows from already-loaded in-memory DataContext state
  const allClientsSummaryRows = useMemo(
    () => buildAllClientsSummaryRows(clients, '—'),
    [clients]
  );

  const allClientsSummaryKpis = useMemo(() => {
    let total = 0;
    let corporate = 0;
    let individual = 0;
    let individualWithBiz = 0;
    let active = 0;
    let inactive = 0;
    for (const r of allClientsSummaryRows) {
      total += 1;
      if (r.entityType === 'Corporate') corporate += 1;
      if (r.entityType === 'Individual') {
        individual += 1;
        if (r._hasBusiness === 'Yes') individualWithBiz += 1;
      }
      if (isExcludedComplianceClientStatus(String(r.clientStatus))) inactive += 1;
      else active += 1;
    }
    return { total, corporate, individual, individualWithBiz, active, inactive };
  }, [allClientsSummaryRows]);

  // Pre-compute Individual & Non-Corporate Business Info rows from already-loaded in-memory DataContext state
  const allIndividualBusinessRows = useMemo(() => {
    const nonCorpClients = clients.filter((c) => c.category !== 'Corporate');
    return buildIndividualBusinessRows(nonCorpClients, jobs, '—');
  }, [clients, jobs]);

  const distinctIndivPics = useMemo(() => {
    const set = new Set<string>();
    for (const r of allIndividualBusinessRows) {
      const p = String(r.taxPic || '').trim();
      if (p && p !== '—') set.add(p);
    }
    return Array.from(set).sort();
  }, [allIndividualBusinessRows]);

  const individualBusinessKpis = useMemo(() => {
    let total = 0;
    let withBusiness = 0;
    let nonBusiness = 0;
    let active = 0;
    for (const r of allIndividualBusinessRows) {
      if (indivScopeFilter === 'individual' && r.category !== 'Individual') continue;
      total += 1;
      if (r._hasBusiness === 'Yes') withBusiness += 1;
      else nonBusiness += 1;
      if (!isExcludedComplianceClientStatus(String(r.clientStatus))) active += 1;
    }
    return { total, withBusiness, nonBusiness, active };
  }, [allIndividualBusinessRows, indivScopeFilter]);

  // Build rows for the currently active report
  const reportRows = useMemo<Array<Record<string, string | number>>>(() => {
    const q = search.trim().toLowerCase();

    if (activeTab === 'job-status') {
      return filteredJobs.map((j) => {
        const client = clientMap.get((j.clientId || '').trim().toLowerCase());
        const dl = getEffectiveDeadline(j);
        const fyeNum = extractFyeMonth(j.fye || client?.fye);
        return {
          _id: j.id,
          jobCode: j.jobCode,
          clientName: j.clientName,
          category: client?.category || (j.module === 'Individual' ? 'Individual' : 'Corporate'),
          jobType: j.jobType || j.module,
          ya: j.ya || '—',
          fye: fyeNum ? String(fyeNum) : '—',
          pic: j.taxPic || '—',
          reviewer: j.reviewer || '—',
          deadline: dl ? formatDateDDMMYYYY(dl) : '—',
          status: j.status,
          remarks: j.remarks || '',
        };
      });
    }

    if (activeTab === 'deadline') {
      return filteredJobs
        .filter((j) => {
          if (!isJobOpen(j)) return false;
          const dl = getEffectiveDeadline(j);
          return Boolean(dl && dl < todayStr);
        })
        .map((j) => {
          const client = clientMap.get((j.clientId || '').trim().toLowerCase());
          const dl = getEffectiveDeadline(j);
          const fyeNum = extractFyeMonth(j.fye || client?.fye);
          return {
            _id: j.id,
            _sortDl: dl,
            jobCode: j.jobCode,
            clientName: j.clientName,
            category: client?.category || (j.module === 'Individual' ? 'Individual' : 'Corporate'),
            jobType: j.jobType || j.module,
            ya: j.ya || '—',
            fye: fyeNum ? String(fyeNum) : '—',
            pic: j.taxPic || '—',
            deadline: formatDateDDMMYYYY(dl),
            daysOverdue: daysBetweenIso(dl, todayStr),
            status: j.status,
          };
        })
        .sort((a, b) => Number(b.daysOverdue) - Number(a.daysOverdue));
    }

    if (activeTab === 'submission-status') {
      return filteredJobs.map((j) => {
        const client = clientMap.get((j.clientId || '').trim().toLowerCase());
        const fyeNum = extractFyeMonth(j.fye || client?.fye);
        const analysis = inferSubmissionAnalysis(j);
        return {
          _id: j.id,
          jobCode: j.jobCode,
          clientName: j.clientName,
          jobType: j.jobType || j.module,
          ya: j.ya || '—',
          fye: fyeNum ? String(fyeNum) : '—',
          pic: j.taxPic || '—',
          status: j.status,
          formCStatus: j.formCStatus || '—',
          mitrsStatus: j.mitrsStatus || '—',
          submissionDate: analysis.displaySubmissionDate
            ? formatDateDDMMYYYY(analysis.displaySubmissionDate)
            : '—',
          auditFlag: analysis.flagText || 'OK',
        };
      });
    }

    if (activeTab === 'cp204-monthly') {
      return allCp204MonthlyEntries
        .filter((entry) => {
          if (cp204Month) {
            if (cp204DateMode === 'submission') {
              if (entry.submissionYearMonth !== cp204Month) return false;
            } else {
              if (entry.dueYearMonth !== cp204Month) return false;
            }
          } else if (cp204DateMode === 'submission' && !cp204StatusFilter) {
            // In All Months + By Submission Month with All statuses, show entries with a submission date or recorded status
            // Keep all entries so users can also filter Pending across all months
          }
          if (cp204CategoryFilter && entry.cp204Category !== cp204CategoryFilter) return false;
          if (cp204StatusFilter && entry.cp204Status !== cp204StatusFilter) return false;
          if (q) {
            const hay = [
              entry.clientId,
              entry.clientName,
              entry.tin,
              entry.pic,
              entry.ya,
              entry.fyeMonth,
              entry.cp204Category,
              entry.dueMonth,
              entry.cp204Status,
              entry.rawStatus,
              entry.ackRef,
            ]
              .join(' ')
              .toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        })
        .sort((a, b) => {
          if (cp204DateMode === 'submission') {
            const subDiff = (b.submissionIso || '').localeCompare(a.submissionIso || '');
            if (subDiff !== 0) return subDiff;
          } else {
            const dueDiff = (a.dueIso || '').localeCompare(b.dueIso || '');
            if (dueDiff !== 0) return dueDiff;
          }
          const catOrderDiff =
            CP204_MONTHLY_CATEGORIES.indexOf(a.cp204Category) -
            CP204_MONTHLY_CATEGORIES.indexOf(b.cp204Category);
          if (catOrderDiff !== 0) return catOrderDiff;
          return a.clientName.localeCompare(b.clientName);
        })
        .map((entry) => ({
          _id: entry._id,
          _dueIso: entry.dueIso,
          _rawStatus: entry.rawStatus,
          _fyeShortLabel: entry.fyeShortLabel,
          _workdoneRemarks: entry.workdoneRemarks,
          clientId: entry.clientId,
          clientName: entry.clientName,
          fyeMonth: entry.fyeMonth,
          ya: entry.ya,
          cp204Category: entry.cp204Category,
          dueMonth: entry.dueMonth,
          submissionDate: entry.submissionDate,
          estimatedTax: entry.estimatedTax,
          pic: entry.pic,
          cp204Status: entry.cp204Status,
          ackRef: entry.ackRef,
        }));
    }

    if (activeTab === 'all-clients-summary') {
      return allClientsSummaryRows.filter((row) => {
        if (summaryEntityFilter && row.entityType !== summaryEntityFilter) return false;
        if (
          summaryStatusFilter === 'active' &&
          isExcludedComplianceClientStatus(String(row.clientStatus))
        ) {
          return false;
        }
        if (
          summaryStatusFilter === 'inactive' &&
          !isExcludedComplianceClientStatus(String(row.clientStatus))
        ) {
          return false;
        }
        if (q) {
          const hay = [
            row.clientName,
            row.clientId,
            row.entityType,
            row.businessName,
            row.tin,
            row.eNumber,
            row.tuPic,
            row.taxPic,
            row.clientStatus,
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
    }

    if (activeTab === 'client-master') {
      return clients
        .filter((c) => {
          if (
            clientScopeFilter === 'in-scope-corporate' &&
            !isCp204InScopeCorporateClient(c.clientStatus, c.category)
          )
            return false;
          if (
            clientScopeFilter === 'active-compliance' &&
            isExcludedComplianceClientStatus(c.clientStatus)
          )
            return false;
          if (
            clientScopeFilter === 'excluded' &&
            !isExcludedComplianceClientStatus(c.clientStatus)
          )
            return false;
          if (categoryFilter && c.category !== categoryFilter) return false;
          if (fyeFilter && extractFyeMonth(c.fye) !== Number(fyeFilter)) return false;
          if (q) {
            const hay = [
              c.clientId,
              c.clientName,
              c.companyNo,
              c.tin,
              c.taxPic,
              c.clientStatus,
              c.taxAgent,
            ]
              .join(' ')
              .toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        })
        .map((c) => {
          const fyeNum = extractFyeMonth(c.fye);
          return {
            _id: c.id,
            clientId: c.clientId,
            clientName: c.clientName,
            category: c.category,
            companyNo: c.companyNo || '—',
            tin: c.tin || '—',
            fye: fyeNum ? String(fyeNum) : '—',
            taxPic: c.taxPic || '—',
            clientStatus: c.clientStatus,
            taxAgent: c.taxAgent || '—',
            eInvoiceStatus: c.eInvoiceStatus || '—',
            sstRegistered: c.sstRegistered || '—',
          };
        });
    }

    if (activeTab === 'individual-business') {
      return allIndividualBusinessRows.filter((row) => {
        if (indivScopeFilter === 'individual' && row.category !== 'Individual') return false;
        if (indivBusinessFilter === 'with-business' && row._hasBusiness !== 'Yes') return false;
        if (indivBusinessFilter === 'non-business' && row._hasBusiness !== 'No') return false;
        if (indivStatusFilter === 'active' && isExcludedComplianceClientStatus(String(row.clientStatus))) {
          return false;
        }
        if (
          indivStatusFilter === 'inactive' &&
          !isExcludedComplianceClientStatus(String(row.clientStatus))
        ) {
          return false;
        }
        if (indivPicFilter && String(row.taxPic) !== indivPicFilter) return false;
        if (q) {
          const hay = [
            row.clientId,
            row.clientName,
            row.category,
            row.tin,
            row.icOrRegNo,
            row.businessName,
            row.businessNatureSource,
            row.businessType,
            row.businessSsmNo,
            row.businessENumber,
            row.businessStatus,
            row.fyeYa,
            row.taxPic,
            row.clientStatus,
            row.contactNo,
            row.email,
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
    }

    if (activeTab === 'pic-workload') {
      const grouped = new Map<
        string,
        {
          total: number;
          open: number;
          overdue: number;
          pendingMitrs: number;
          completed: number;
          openCorr: number;
        }
      >();
      const ensure = (name: string) => {
        const key = name.trim() || 'Unassigned';
        if (!grouped.has(key)) {
          grouped.set(key, {
            total: 0,
            open: 0,
            overdue: 0,
            pendingMitrs: 0,
            completed: 0,
            openCorr: 0,
          });
        }
        return grouped.get(key)!;
      };

      for (const j of filteredJobs) {
        const g = ensure(j.taxPic || 'Unassigned');
        g.total += 1;
        const open = isJobOpen(j);
        if (open) {
          g.open += 1;
          const dl = getEffectiveDeadline(j);
          if (dl && dl < todayStr) g.overdue += 1;
        } else {
          g.completed += 1;
        }
        if ((j.status || '').trim().toLowerCase() === 'pending mitrs') {
          g.pendingMitrs += 1;
        }
      }

      for (const c of correspondenceRecords) {
        const open = !CLOSED_CORR_STATUSES.has((c.actionStatus || '').trim().toLowerCase());
        if (!open) continue;
        if (yaFilter && (c.ya || '').trim() !== yaFilter) continue;
        const g = ensure(c.pic || 'Unassigned');
        g.openCorr += 1;
      }

      return Array.from(grouped.entries())
        .map(([pic, stats]) => ({
          _id: pic,
          pic,
          totalJobs: stats.total,
          openJobs: stats.open,
          overdueJobs: stats.overdue,
          pendingMitrs: stats.pendingMitrs,
          completedJobs: stats.completed,
          openCorr: stats.openCorr,
          completionRate:
            stats.total > 0 ? `${Math.round((stats.completed / stats.total) * 100)}%` : '0%',
        }))
        .sort((a, b) => Number(b.openJobs) - Number(a.openJobs));
    }

    if (activeTab === 'pic-handover') {
      return allHandoverEvents.filter((ev) => {
        if (handoverScopeFilter && ev.scope !== handoverScopeFilter) return false;
        if (departingPicFilter && ev.fromPic !== departingPicFilter) return false;
        if (incomingPicFilter && ev.toPic !== incomingPicFilter) return false;
        if (handoverDateFrom && ev._isoDate && ev._isoDate < handoverDateFrom) return false;
        if (handoverDateFrom && !ev._isoDate) return false;
        if (handoverDateTo && ev._isoDate && ev._isoDate > handoverDateTo) return false;
        if (handoverDateTo && !ev._isoDate) return false;
        if (q) {
          const hay = [
            ev.date,
            ev.scope,
            ev.recordId,
            ev.clientName,
            ev.jobInfo,
            ev.fromPic,
            ev.toPic,
            ev.transferredBy,
            ev.note,
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
    }

    // Correspondence report
    return correspondenceRecords
      .filter((c) => {
        const client = clientMap.get((c.clientId || '').trim().toLowerCase());
        if (categoryFilter && client && client.category !== categoryFilter) return false;
        if (fyeFilter && client && extractFyeMonth(client.fye) !== Number(fyeFilter)) return false;
        if (yaFilter && (c.ya || '').trim() !== yaFilter) return false;
        if (q) {
          const hay = [
            c.correspondenceId,
            c.clientName,
            c.category,
            c.letterType,
            c.letterSubject,
            c.pic,
            c.actionStatus,
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .map((c) => {
        const isOpen = !CLOSED_CORR_STATUSES.has((c.actionStatus || '').trim().toLowerCase());
        const isOverdue = isOpen && isIsoDateString(c.dueDate) && c.dueDate < todayStr;
        return {
          _id: c.id,
          correspondenceId: c.correspondenceId,
          clientName: c.clientName,
          ya: c.ya || '—',
          category: c.category,
          letterType: c.letterType,
          letterSubject: c.letterSubject || '—',
          dateReceived: c.dateReceived ? formatDateDDMMYYYY(c.dateReceived) : '—',
          dueDate: c.dueDate ? formatDateDDMMYYYY(c.dueDate) : '—',
          pic: c.pic || '—',
          actionStatus: c.actionStatus,
          overdueFlag: isOverdue ? `${daysBetweenIso(c.dueDate, todayStr)}d Overdue` : 'On Track',
        };
      });
  }, [
    activeTab,
    filteredJobs,
    allCp204MonthlyEntries,
    cp204Month,
    cp204DateMode,
    cp204CategoryFilter,
    cp204StatusFilter,
    clients,
    allClientsSummaryRows,
    summaryEntityFilter,
    summaryStatusFilter,
    allIndividualBusinessRows,
    indivScopeFilter,
    indivBusinessFilter,
    indivStatusFilter,
    indivPicFilter,
    correspondenceRecords,
    allHandoverEvents,
    clientMap,
    categoryFilter,
    clientScopeFilter,
    fyeFilter,
    yaFilter,
    handoverDateFrom,
    handoverDateTo,
    departingPicFilter,
    incomingPicFilter,
    handoverScopeFilter,
    search,
    todayStr,
  ]);

  const reportColumnGetters = useMemo(() => {
    const getters: Record<string, (row: Record<string, string | number>) => unknown> = {};
    for (const col of columns) {
      getters[col.key] = (row) => row[col.key];
    }
    return getters;
  }, [columns]);

  const excel = useExcelTableFilters(reportRows, reportColumnGetters);

  useEffect(() => {
    excel.resetColumnFilters();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  const jobTypeFilterOptions = useMemo(
    () => buildDynamicSelectOptions(getSettingsByGroup('JOB_TYPE'), JOB_TYPES, jobTypeFilter),
    [getSettingsByGroup, jobTypeFilter]
  );

  const missingDateCount = useMemo(() => {
    if (activeTab !== 'submission-status') return 0;
    return excel.rows.filter((r) => r.auditFlag === 'Submission marked complete — date missing')
      .length;
  }, [activeTab, excel.rows]);

  const handoverKpis = useMemo(() => {
    if (activeTab !== 'pic-handover') {
      return { total: 0, clientTransfers: 0, jobContinuations: 0, activeIncoming: 0 };
    }
    let clientTransfers = 0;
    let jobContinuations = 0;
    const incomingSet = new Set<string>();
    for (const r of excel.rows) {
      if (r.scope === 'Client') clientTransfers += 1;
      if (r.scope === 'Job') jobContinuations += 1;
      const to = String(r.toPic || '').trim();
      if (to && to !== 'Unassigned') incomingSet.add(to);
    }
    return {
      total: excel.rows.length,
      clientTransfers,
      jobContinuations,
      activeIncoming: incomingSet.size,
    };
  }, [activeTab, excel.rows]);

  const clientMasterKpis = useMemo(() => {
    let inScopeCorporate = 0;
    let activeReappointCorp = 0;
    let wipCorp = 0;
    let excludedTotal = 0;
    let excludedCorp = 0;
    let individualOther = 0;
    let activeIndividualOther = 0;

    for (const c of clients) {
      const excluded = isExcludedComplianceClientStatus(c.clientStatus);
      const stLower = (c.clientStatus || '').trim().toLowerCase();
      if (excluded) {
        excludedTotal += 1;
        if (c.category === 'Corporate') excludedCorp += 1;
      }
      if (isCp204InScopeCorporateClient(c.clientStatus, c.category)) {
        inScopeCorporate += 1;
        if (stLower.includes('wip')) {
          wipCorp += 1;
        } else {
          activeReappointCorp += 1;
        }
      }
      if (c.category !== 'Corporate') {
        individualOther += 1;
        if (!excluded) activeIndividualOther += 1;
      }
    }

    return {
      inScopeCorporate,
      activeReappointCorp,
      wipCorp,
      excludedTotal,
      excludedCorp,
      individualOther,
      activeIndividualOther,
    };
  }, [clients]);

  const hasActiveFilters = Boolean(
    search ||
      categoryFilter ||
      clientScopeFilter ||
      fyeFilter ||
      jobTypeFilter ||
      yaFilter ||
      submissionFilter ||
      (activeTab === 'all-clients-summary' &&
        (Boolean(summaryEntityFilter) || Boolean(summaryStatusFilter))) ||
      (activeTab === 'individual-business' &&
        (indivScopeFilter !== 'individual' ||
          Boolean(indivBusinessFilter) ||
          Boolean(indivStatusFilter) ||
          Boolean(indivPicFilter))) ||
      (activeTab === 'cp204-monthly' &&
        (cp204Month !== currentYearMonth ||
          cp204DateMode !== 'submission' ||
          Boolean(cp204CategoryFilter) ||
          Boolean(cp204StatusFilter))) ||
      handoverDateFrom ||
      handoverDateTo ||
      departingPicFilter ||
      incomingPicFilter ||
      handoverScopeFilter ||
      excel.hasActiveColumnFilters
  );

  const resetFilters = () => {
    setSearch('');
    setCategoryFilter('');
    setClientScopeFilter('');
    setFyeFilter('');
    setJobTypeFilter('');
    setYaFilter('');
    setSubmissionFilter('');
    if (activeTab === 'all-clients-summary') {
      setSummaryEntityFilter('');
      setSummaryStatusFilter('');
    }
    if (activeTab === 'individual-business') {
      setIndivScopeFilter('individual');
      setIndivBusinessFilter('');
      setIndivStatusFilter('');
      setIndivPicFilter('');
    }
    if (activeTab === 'cp204-monthly') {
      setCp204Month(currentYearMonth);
      setCp204DateMode('submission');
      setCp204CategoryFilter('');
      setCp204StatusFilter('');
    }
    setHandoverDateFrom('');
    setHandoverDateTo('');
    setDepartingPicFilter('');
    setIncomingPicFilter('');
    setHandoverScopeFilter('');
    excel.resetColumnFilters();
  };

  const activeTabLabel = REPORT_TABS.find((t) => t.id === activeTab)?.label || 'Report';
  const cp204PeriodLabel = cp204Month ? formatYearMonthShort(cp204Month) : 'All Months';
  const cp204LongPeriodLabel = formatYearMonthLong(cp204Month);
  const cp204DateModeLabel =
    cp204DateMode === 'submission' ? 'By Submission Month' : 'By Due Month';
  const exportFileBase =
    activeTab === 'cp204-monthly'
      ? `TPMS_CP204_Submitted_${cp204Month || 'All_Months'}_${cp204DateMode}`
      : activeTab === 'all-clients-summary'
      ? `TPMS_All_Clients_Summary_${todayStr}`
      : activeTab === 'individual-business'
      ? `TPMS_Individual_Clients_Business_Info_${todayStr}`
      : `TPMS_Report_${activeTab}_${todayStr}`;

  const getCleanIndividualExportRows = () =>
    excel.rows.map((row) => {
      const cleaned: Record<string, string | number> = {};
      for (const [k, v] of Object.entries(row)) {
        cleaned[k] = v === '—' ? '' : v;
      }
      return cleaned;
    });
  const visibleCols = useMemo(
    () => columns.filter((c) => visibleColumns[c.key]),
    [columns, visibleColumns]
  );

  const handleExportCp204WorkdonePdf = () => {
    const categoryToColKey: Record<Cp204MonthlyCategory, Cp204WorkdoneColumnKey> = {
      'CP204 Initial': 'cp204',
      'CP204A 6th': 'cp204a6',
      'CP204A 9th': 'cp204a9',
      'CP204A 11th': 'cp204a11',
    };

    const groupedMap = new Map<
      string,
      {
        colKey: Cp204WorkdoneColumnKey;
        fyeLabel: string;
        rows: Cp204WorkdoneRow[];
      }
    >();

    const fyeCountsByCol: Record<Cp204WorkdoneColumnKey, Map<string, number>> = {
      cp204: new Map(),
      cp204a6: new Map(),
      cp204a9: new Map(),
      cp204a11: new Map(),
      cp207: new Map(),
    };

    const addRowToGroup = (
      colKey: Cp204WorkdoneColumnKey,
      fyeLabel: string,
      row: Cp204WorkdoneRow
    ) => {
      const cleanFye = fyeLabel.replace(/\s+/g, ' ').trim() || 'FYE';
      const groupKey = `${colKey}::${cleanFye.toLowerCase()}`;
      const existing = groupedMap.get(groupKey);
      if (existing) {
        existing.rows.push(row);
      } else {
        groupedMap.set(groupKey, { colKey, fyeLabel: cleanFye, rows: [row] });
      }
      fyeCountsByCol[colKey].set(cleanFye, (fyeCountsByCol[colKey].get(cleanFye) || 0) + 1);
    };

    // 1. Add currently visible/filtered CP204 & CP204A rows
    for (const r of excel.rows) {
      const cat = String(r.cp204Category || '') as Cp204MonthlyCategory;
      const colKey = categoryToColKey[cat];
      if (!colKey) continue;
      const fyeLabel =
        typeof r._fyeShortLabel === 'string' && r._fyeShortLabel.trim()
          ? r._fyeShortLabel.trim()
          : 'FYE';
      const subDateStr =
        typeof r.submissionDate === 'string' && r.submissionDate !== '—' && r.submissionDate !== '-'
          ? r.submissionDate.trim()
          : '';
      addRowToGroup(colKey, fyeLabel, {
        companyName: String(r.clientName || '-').trim() || '-',
        activeColumn: colKey,
        isSubmitted: r.cp204Status === 'Submitted',
        submittedDateLabel: subDateStr || undefined,
        remarks:
          typeof r._workdoneRemarks === 'string' ? r._workdoneRemarks.trim() : '',
      });
    }

    // 2. Include CP207 records if any exist in already-loaded jobs for the selected month
    if (!cp204CategoryFilter) {
      const q = search.trim().toLowerCase();
      for (const j of jobs) {
        const cp207Hay = `${j.jobType || ''} ${j.formType || ''} ${j.serviceDescription || ''}`;
        if (!/\bcp\s*207\b/i.test(cp207Hay)) continue;

        const subIso = isIsoDateString(j.submissionDate)
          ? j.submissionDate!.trim()
          : isIsoDateString(j.completedDate)
          ? j.completedDate!.trim()
          : '';
        const dueIso = getEffectiveDeadline(j);
        const subYm = subIso ? subIso.slice(0, 7) : '';
        const dueYm = dueIso ? dueIso.slice(0, 7) : '';

        if (cp204Month) {
          if (cp204DateMode === 'submission' && subYm !== cp204Month) continue;
          if (cp204DateMode === 'due' && dueYm !== cp204Month) continue;
        }

        const isSubmitted =
          Boolean(subIso) ||
          ['submitted', 'completed', 'filed'].includes((j.status || '').trim().toLowerCase());
        if (cp204StatusFilter === 'Submitted' && !isSubmitted) continue;
        if (cp204StatusFilter === 'Pending' && isSubmitted) continue;

        const client = clientMap.get((j.clientId || '').trim().toLowerCase());
        if (q) {
          const hay = [j.clientId, j.clientName, client?.tin, j.taxPic, j.ya, j.remarks]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) continue;
        }

        const fyeNum = extractFyeMonth(j.fye || client?.fye);
        const fyeLabel = formatFyeAndYaLabel(fyeNum, j.ya);
        const billedTag =
          j.billingStatus &&
          ['invoiced', 'collected', 'billed'].includes(j.billingStatus.trim().toLowerCase())
            ? 'ALREADY BILLED'
            : '';
        const remarksText = [billedTag, (j.remarks || '').trim()]
          .filter(Boolean)
          .join(' | ');

        addRowToGroup('cp207', fyeLabel, {
          companyName: (client?.clientName || j.clientName || '-').trim() || '-',
          activeColumn: 'cp207',
          isSubmitted,
          submittedDateLabel: subIso ? formatDateDDMMYYYY(subIso) : undefined,
          remarks: remarksText,
        });
      }
    }

    // Resolve crisp {FYE} labels for the 5 category column headers:
    // When a specific month (YYYY-MM) is active, use its statutory monthly timeline target
    // (e.g., for Nov 2026: CP204 = Dec 2027, 6th = May 2027, 9th = Feb 2027, 11th = Dec 2026).
    const timelineTargets = cp204Month ? computeCp204MonthlyTimelineTargets(cp204Month) : null;
    const pickDominantFye = (colKey: Cp204WorkdoneColumnKey): string => {
      const counts = fyeCountsByCol[colKey];
      if (counts.size > 0) {
        let topLabel = 'FYE';
        let topCount = -1;
        for (const [label, cnt] of counts.entries()) {
          if (cnt > topCount) {
            topCount = cnt;
            topLabel = label;
          }
        }
        return topLabel;
      }
      return 'FYE';
    };

    const resolveColumnFyeLabel = (
      colKey: Cp204WorkdoneColumnKey,
      target?: { targetFyeMonth: number; targetYa: string }
    ): string => {
      if (target) {
        return formatFyeAndYaLabel(target.targetFyeMonth, target.targetYa);
      }
      return pickDominantFye(colKey);
    };

    const columnFyeLabels: Record<Cp204WorkdoneColumnKey, string> = {
      cp204: resolveColumnFyeLabel('cp204', timelineTargets?.initial),
      cp204a6: resolveColumnFyeLabel('cp204a6', timelineTargets?.rev6),
      cp204a9: resolveColumnFyeLabel('cp204a9', timelineTargets?.rev9),
      cp204a11: resolveColumnFyeLabel('cp204a11', timelineTargets?.rev11),
      cp207: pickDominantFye('cp207'),
    };

    const sectionOrder: Cp204WorkdoneColumnKey[] = [
      'cp204',
      'cp204a6',
      'cp204a9',
      'cp204a11',
      'cp207',
    ];

    const buildSectionHeading = (colKey: Cp204WorkdoneColumnKey, fyeLabel: string): string => {
      switch (colKey) {
        case 'cp204':
          return `CP 204 for ${fyeLabel}`;
        case 'cp204a6':
          return `CP 204A for ${fyeLabel} (6th revision)`;
        case 'cp204a9':
          return `CP 204A for ${fyeLabel} (9th revision)`;
        case 'cp204a11':
          return `CP 204A for ${fyeLabel} (11th revision)`;
        case 'cp207':
          return `CP 207 for ${fyeLabel}`;
      }
    };

    const fyeSortKey = (label: string): number => {
      const m = /^([A-Za-z]{3})\s+(\d{4})$/.exec(label.trim());
      if (!m) return Number.MAX_SAFE_INTEGER;
      const monIdx = SHORT_MONTH_NAMES.findIndex(
        (name) => name.toLowerCase() === m[1].toLowerCase()
      );
      const yr = Number(m[2]);
      if (monIdx < 0 || !Number.isFinite(yr)) return Number.MAX_SAFE_INTEGER;
      return yr * 12 + monIdx;
    };

    const sections: Cp204WorkdoneSection[] = [];
    for (const colKey of sectionOrder) {
      const matchingGroups = Array.from(groupedMap.values())
        .filter((g) => g.colKey === colKey && g.rows.length > 0)
        .sort((a, b) => {
          const diff = fyeSortKey(a.fyeLabel) - fyeSortKey(b.fyeLabel);
          return diff !== 0 ? diff : a.fyeLabel.localeCompare(b.fyeLabel);
        });

      for (const grp of matchingGroups) {
        sections.push({
          heading: buildSectionHeading(colKey, grp.fyeLabel),
          columnKey: colKey,
          rows: [...grp.rows].sort((a, b) =>
            a.companyName.localeCompare(b.companyName, undefined, { sensitivity: 'base' })
          ),
        });
      }
    }

    const totalPdfRows = sections.reduce((sum, s) => sum + s.rows.length, 0);
    exportCp204WorkdonePdf({
      monthLabel: cp204LongPeriodLabel,
      subtitle: `${cp204DateModeLabel} | ${totalPdfRows} ${
        totalPdfRows === 1 ? 'entry' : 'entries'
      }`,
      generatedDateDDMMYYYY: formatDateDDMMYYYY(todayStr),
      columnFyeLabels,
      sections,
      filename: `Workdone_${cp204Month || 'All_Months'}_${cp204DateMode}.pdf`,
    });
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold text-slate-900">Basic Reports</h1>
        <p className="text-xs text-slate-500">
          Operational compliance registers with cross-module filtering, submission date audits, and Excel / PDF export.
        </p>
      </div>

      {/* 4 Single-Row Top-Level Report Group Tabs */}
      <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto border-b border-slate-200 pb-2">
        {REPORT_GROUPS.map((group) => {
          const Icon = group.icon;
          const active = activeGroup.id === group.id;
          return (
            <button
              key={group.id}
              type="button"
              onClick={() => handleSelectGroup(group)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-teal-700 text-white border-teal-700 shadow-xs'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              {group.label}
            </button>
          );
        })}
      </div>

      {/* Submission Date Audit Callout */}
      {activeTab === 'submission-status' && missingDateCount > 0 && (
        <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
          <span>
            <strong className="font-mono tabular-nums">{missingDateCount}</strong> record
            {missingDateCount === 1 ? '' : 's'} flagged:{' '}
            <strong>Submission marked complete — date missing</strong>. Use the Submission Status
            filter to isolate them.
          </span>
        </div>
      )}

      {/* Client Master Scope Summary Strip (Aligned with Dashboard Scope) */}
      {activeTab === 'client-master' && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <button
            type="button"
            onClick={() =>
              setClientScopeFilter((prev) =>
                prev === 'in-scope-corporate' ? '' : 'in-scope-corporate'
              )
            }
            className={`text-left bg-white border rounded-lg px-3.5 py-2.5 transition-colors ${
              clientScopeFilter === 'in-scope-corporate'
                ? 'border-teal-600 ring-1 ring-teal-600/20 bg-teal-50/30'
                : 'border-slate-200 hover:border-teal-300'
            }`}
          >
            <div className="text-[11px] font-medium text-slate-500">
              In-Scope Corporate (Dashboard)
            </div>
            <div className="text-lg font-bold font-mono tabular-nums text-teal-700 mt-0.5">
              {clientMasterKpis.inScopeCorporate.toLocaleString()}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">
              Active &amp; Re-appoint corporate clients
            </div>
          </button>

          <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2.5">
            <div className="text-[11px] font-medium text-slate-500">
              Active / Re-appoint vs Other
            </div>
            <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {clientMasterKpis.activeReappointCorp.toLocaleString()}{' '}
              <span className="text-xs font-normal text-slate-400">/</span>{' '}
              <span className="text-amber-700">{clientMasterKpis.wipCorp.toLocaleString()}</span>
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">
              Active &amp; Re-appoint corporate breakdown
            </div>
          </div>

          <button
            type="button"
            onClick={() =>
              setClientScopeFilter((prev) => (prev === 'excluded' ? '' : 'excluded'))
            }
            className={`text-left bg-white border rounded-lg px-3.5 py-2.5 transition-colors ${
              clientScopeFilter === 'excluded'
                ? 'border-rose-500 ring-1 ring-rose-500/20 bg-rose-50/30'
                : 'border-slate-200 hover:border-rose-300'
            }`}
          >
            <div className="text-[11px] font-medium text-slate-500">Inactive / Excluded</div>
            <div className="text-lg font-bold font-mono tabular-nums text-slate-700 mt-0.5">
              {clientMasterKpis.excludedTotal.toLocaleString()}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">
              {clientMasterKpis.excludedCorp} Corporate (Inactive / Strike-Off / Winding-Up / Resigned)
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setIndivScopeFilter('non-corporate');
              setActiveTab('individual-business');
            }}
            className="text-left bg-white border border-slate-200 hover:border-indigo-300 rounded-lg px-3.5 py-2.5 transition-colors"
            title="Open Individual & Non-Corporate Business Info List"
          >
            <div className="text-[11px] font-medium text-slate-500">Individual / Other</div>
            <div className="text-lg font-bold font-mono tabular-nums text-indigo-700 mt-0.5">
              {clientMasterKpis.individualOther.toLocaleString()}
            </div>
            <div className="text-[10px] text-indigo-600 mt-0.5">
              {clientMasterKpis.activeIndividualOther} active · View Business Info →
            </div>
          </button>
        </div>
      )}

      {/* Individual Client Business List Summary Strip */}
      {activeTab === 'individual-business' && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <button
            type="button"
            onClick={() => {
              setIndivBusinessFilter('');
              setIndivStatusFilter('');
            }}
            className={`text-left bg-white border rounded-lg px-3.5 py-2.5 transition-colors ${
              !indivBusinessFilter && !indivStatusFilter
                ? 'border-teal-600 ring-1 ring-teal-600/20 bg-teal-50/30'
                : 'border-slate-200 hover:border-teal-300'
            }`}
          >
            <div className="text-[11px] font-medium text-slate-500">
              {indivScopeFilter === 'individual'
                ? 'Total Individual Clients'
                : 'Total Non-Corporate Clients'}
            </div>
            <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {individualBusinessKpis.total.toLocaleString()}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">Click to show all in scope</div>
          </button>

          <button
            type="button"
            onClick={() =>
              setIndivBusinessFilter((prev) => (prev === 'with-business' ? '' : 'with-business'))
            }
            className={`text-left bg-white border rounded-lg px-3.5 py-2.5 transition-colors ${
              indivBusinessFilter === 'with-business'
                ? 'border-amber-500 ring-1 ring-amber-500/20 bg-amber-50/30'
                : 'border-slate-200 hover:border-amber-300'
            }`}
          >
            <div className="text-[11px] font-medium text-slate-500">
              With Business (Form B / Trade)
            </div>
            <div className="text-lg font-bold font-mono tabular-nums text-amber-700 mt-0.5">
              {individualBusinessKpis.withBusiness.toLocaleString()}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">
              Has business name, SSM, or Form B source
            </div>
          </button>

          <button
            type="button"
            onClick={() =>
              setIndivBusinessFilter((prev) => (prev === 'non-business' ? '' : 'non-business'))
            }
            className={`text-left bg-white border rounded-lg px-3.5 py-2.5 transition-colors ${
              indivBusinessFilter === 'non-business'
                ? 'border-sky-500 ring-1 ring-sky-500/20 bg-sky-50/30'
                : 'border-slate-200 hover:border-sky-300'
            }`}
          >
            <div className="text-[11px] font-medium text-slate-500">Non-Business (Form BE)</div>
            <div className="text-lg font-bold font-mono tabular-nums text-sky-700 mt-0.5">
              {individualBusinessKpis.nonBusiness.toLocaleString()}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">
              Employment / non-business taxpayers
            </div>
          </button>

          <button
            type="button"
            onClick={() =>
              setIndivStatusFilter((prev) => (prev === 'active' ? '' : 'active'))
            }
            className={`text-left bg-white border rounded-lg px-3.5 py-2.5 transition-colors ${
              indivStatusFilter === 'active'
                ? 'border-emerald-600 ring-1 ring-emerald-600/20 bg-emerald-50/30'
                : 'border-slate-200 hover:border-emerald-300'
            }`}
          >
            <div className="text-[11px] font-medium text-slate-500">Active Compliance</div>
            <div className="text-lg font-bold font-mono tabular-nums text-emerald-700 mt-0.5">
              {individualBusinessKpis.active.toLocaleString()}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">
              Excluding Inactive / Resigned / Closed
            </div>
          </button>
        </div>
      )}

      {/* PIC Handover Summary Strip */}
      {activeTab === 'pic-handover' && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2.5">
            <div className="text-[11px] font-medium text-slate-500">Total Handover Events</div>
            <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {handoverKpis.total}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2.5">
            <div className="text-[11px] font-medium text-slate-500">Client Portfolio Transfers</div>
            <div className="text-lg font-bold font-mono tabular-nums text-teal-700 mt-0.5">
              {handoverKpis.clientTransfers}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2.5">
            <div className="text-[11px] font-medium text-slate-500">Job Continuations</div>
            <div className="text-lg font-bold font-mono tabular-nums text-indigo-700 mt-0.5">
              {handoverKpis.jobContinuations}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2.5">
            <div className="text-[11px] font-medium text-slate-500">Incoming PICs Involved</div>
            <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {handoverKpis.activeIncoming}
            </div>
          </div>
        </div>
      )}

      {/* CP204 / CP204A Submitted by Month — Category Summary Strip */}
      {activeTab === 'cp204-monthly' && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
          {(
            [
              {
                category: 'CP204 Initial' as Cp204MonthlyCategory,
                accent: 'text-teal-700',
                activeBorder: 'border-teal-600 ring-1 ring-teal-600/20 bg-teal-50/40',
                hoverBorder: 'border-slate-200 hover:border-teal-300',
              },
              {
                category: 'CP204A 6th' as Cp204MonthlyCategory,
                accent: 'text-sky-700',
                activeBorder: 'border-sky-600 ring-1 ring-sky-600/20 bg-sky-50/40',
                hoverBorder: 'border-slate-200 hover:border-sky-300',
              },
              {
                category: 'CP204A 9th' as Cp204MonthlyCategory,
                accent: 'text-violet-700',
                activeBorder: 'border-violet-600 ring-1 ring-violet-600/20 bg-violet-50/40',
                hoverBorder: 'border-slate-200 hover:border-violet-300',
              },
              {
                category: 'CP204A 11th' as Cp204MonthlyCategory,
                accent: 'text-amber-700',
                activeBorder: 'border-amber-600 ring-1 ring-amber-600/20 bg-amber-50/40',
                hoverBorder: 'border-slate-200 hover:border-amber-300',
              },
            ] as const
          ).map((card) => {
            const stats = cp204MonthlySummary.byCategory[card.category];
            const isSelected = cp204CategoryFilter === card.category;
            return (
              <button
                key={card.category}
                type="button"
                onClick={() =>
                  setCp204CategoryFilter((prev) =>
                    prev === card.category ? '' : card.category
                  )
                }
                className={`text-left bg-white border rounded-lg px-3 py-2 transition-colors ${
                  isSelected ? card.activeBorder : card.hoverBorder
                }`}
              >
                <div className="text-[11px] font-medium text-slate-500">{card.category}</div>
                <div className="mt-0.5 flex items-baseline gap-1.5">
                  <span
                    className={`text-lg font-bold font-mono tabular-nums ${card.accent}`}
                  >
                    {stats.submitted.toLocaleString()}
                  </span>
                  <span className="text-[11px] text-slate-400 font-mono tabular-nums">
                    / {stats.due.toLocaleString()} due
                  </span>
                </div>
                <div className="text-[10px] text-slate-400 mt-0.5 truncate">
                  {cp204PeriodLabel} · {stats.submitted} submitted
                </div>
              </button>
            );
          })}

          <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 col-span-2 sm:col-span-1">
            <div className="text-[11px] font-medium text-slate-600">
              Total Submitted vs. Due
            </div>
            <div className="mt-0.5 flex items-baseline gap-1.5">
              <span className="text-lg font-bold font-mono tabular-nums text-emerald-700">
                {cp204MonthlySummary.totalSubmitted.toLocaleString()}
              </span>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                / {cp204MonthlySummary.totalDue.toLocaleString()}
              </span>
              {cp204MonthlySummary.totalDue > 0 && (
                <span className="ml-auto text-[11px] font-mono font-semibold text-teal-700">
                  {Math.round(
                    (cp204MonthlySummary.totalSubmitted / cp204MonthlySummary.totalDue) * 100
                  )}
                  %
                </span>
              )}
            </div>
            <div className="text-[10px] text-slate-500 font-mono tabular-nums mt-0.5 truncate">
              Est: {formatCurrencyRM(cp204MonthlySummary.totalSubmittedAmount)}
            </div>
          </div>
        </div>
      )}

      {/* All Clients Summary KPI Strip */}
      {activeTab === 'all-clients-summary' && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <button
            type="button"
            onClick={() => {
              setSummaryEntityFilter('');
              setSummaryStatusFilter('');
            }}
            className={`text-left bg-white border rounded-lg px-3.5 py-2.5 transition-colors ${
              !summaryEntityFilter && !summaryStatusFilter
                ? 'border-teal-600 ring-1 ring-teal-600/20 bg-teal-50/30'
                : 'border-slate-200 hover:border-teal-300'
            }`}
          >
            <div className="text-[11px] font-medium text-slate-500">All Clients</div>
            <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {allClientsSummaryKpis.total.toLocaleString()}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">Click to show all clients</div>
          </button>

          <button
            type="button"
            onClick={() =>
              setSummaryEntityFilter((prev) => (prev === 'Corporate' ? '' : 'Corporate'))
            }
            className={`text-left bg-white border rounded-lg px-3.5 py-2.5 transition-colors ${
              summaryEntityFilter === 'Corporate'
                ? 'border-teal-600 ring-1 ring-teal-600/20 bg-teal-50/30'
                : 'border-slate-200 hover:border-teal-300'
            }`}
          >
            <div className="text-[11px] font-medium text-slate-500">Corporate</div>
            <div className="text-lg font-bold font-mono tabular-nums text-teal-700 mt-0.5">
              {allClientsSummaryKpis.corporate.toLocaleString()}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">Sdn. Bhd. / Corporate entities</div>
          </button>

          <button
            type="button"
            onClick={() =>
              setSummaryEntityFilter((prev) => (prev === 'Individual' ? '' : 'Individual'))
            }
            className={`text-left bg-white border rounded-lg px-3.5 py-2.5 transition-colors ${
              summaryEntityFilter === 'Individual'
                ? 'border-indigo-600 ring-1 ring-indigo-600/20 bg-indigo-50/30'
                : 'border-slate-200 hover:border-indigo-300'
            }`}
          >
            <div className="text-[11px] font-medium text-slate-500">Individual</div>
            <div className="text-lg font-bold font-mono tabular-nums text-indigo-700 mt-0.5">
              {allClientsSummaryKpis.individual.toLocaleString()}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">
              {allClientsSummaryKpis.individualWithBiz.toLocaleString()} with business / trade name
            </div>
          </button>

          <button
            type="button"
            onClick={() =>
              setSummaryStatusFilter((prev) => (prev === 'active' ? '' : 'active'))
            }
            className={`text-left bg-white border rounded-lg px-3.5 py-2.5 transition-colors ${
              summaryStatusFilter === 'active'
                ? 'border-emerald-600 ring-1 ring-emerald-600/20 bg-emerald-50/30'
                : 'border-slate-200 hover:border-emerald-300'
            }`}
          >
            <div className="text-[11px] font-medium text-slate-500">Active Clients</div>
            <div className="text-lg font-bold font-mono tabular-nums text-emerald-700 mt-0.5">
              {allClientsSummaryKpis.active.toLocaleString()}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">
              {allClientsSummaryKpis.inactive.toLocaleString()} inactive / resigned
            </div>
          </button>
        </div>
      )}

      {/* Register Toolbar with Required Filters */}
      <RegisterToolbar
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder={
          activeTab === 'all-clients-summary'
            ? 'Search Client Name, Client ID, Business Name, TIN, E Number, TU PIC, or Tax PIC...'
            : activeTab === 'cp204-monthly'
            ? 'Search Client Name, Client ID, TIN, or PIC...'
            : activeTab === 'individual-business'
            ? 'Search Client ID, Name, IC/SSM No., TIN, Business Name, or PIC...'
            : `Search ${activeTabLabel} report...`
        }
        hasActiveFilters={hasActiveFilters}
        onResetFilters={resetFilters}
        columns={columns}
        visibleColumns={visibleColumns}
        onToggleColumn={toggleColumn}
        onResetColumns={resetColumns}
        onExportExcel={() =>
          activeTab === 'all-clients-summary'
            ? exportAllClientsSummaryExcel(excel.rows, `${exportFileBase}.xlsx`)
            : activeTab === 'individual-business'
            ? exportToExcel(
                `${exportFileBase}.xlsx`,
                'Individual_Business_List',
                INDIVIDUAL_BUSINESS_EXPORT_COLUMNS,
                getCleanIndividualExportRows()
              )
            : exportToExcel(`${exportFileBase}.xlsx`, activeTabLabel, visibleCols, excel.rows)
        }
        onExportCsv={() =>
          activeTab === 'all-clients-summary'
            ? exportAllClientsSummaryCsv(excel.rows, `${exportFileBase}.csv`)
            : activeTab === 'individual-business'
            ? exportToCsv(
                `${exportFileBase}.csv`,
                INDIVIDUAL_BUSINESS_EXPORT_COLUMNS,
                getCleanIndividualExportRows()
              )
            : exportToCsv(`${exportFileBase}.csv`, visibleCols, excel.rows)
        }
        onPrint={() =>
          printRegisterHtml(
            `Basic Report — ${activeTabLabel}`,
            activeTab === 'cp204-monthly'
              ? `${cp204PeriodLabel} (${cp204DateModeLabel}) • Generated ${formatDateDDMMYYYY(
                  todayStr
                )} • ${excel.rows.length} rows`
              : `Generated ${formatDateDDMMYYYY(todayStr)} • ${excel.rows.length} rows`,
            visibleCols,
            excel.rows,
            false
          )
        }
        onSavePdf={() =>
          activeTab === 'cp204-monthly'
            ? handleExportCp204WorkdonePdf()
            : printRegisterHtml(
                `Basic Report — ${activeTabLabel}`,
                `Generated ${formatDateDDMMYYYY(todayStr)} • ${excel.rows.length} rows`,
                visibleCols,
                excel.rows,
                true
              )
        }
        primaryAction={
          activeTab === 'all-clients-summary' ? (
            <div className="inline-flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => exportAllClientsSummaryExcel(excel.rows, `${exportFileBase}.xlsx`)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md transition-colors whitespace-nowrap"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
                Export Excel (.xlsx)
              </button>
              <button
                type="button"
                onClick={() => exportAllClientsSummaryCsv(excel.rows, `${exportFileBase}.csv`)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-sky-800 bg-sky-50 border border-sky-200 hover:bg-sky-100 rounded-md transition-colors whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5 shrink-0" />
                Export CSV (.csv)
              </button>
            </div>
          ) : undefined
        }
        exportMenuItems={
          activeTab === 'cp204-monthly'
            ? [
                {
                  key: 'pdf-workdone',
                  label: 'Export PDF (Workdone Format)',
                  icon: <FileText className="w-3.5 h-3.5 text-rose-700 shrink-0" />,
                  onClick: handleExportCp204WorkdonePdf,
                },
                {
                  key: 'excel',
                  label: 'Export Excel (.xlsx)',
                  icon: <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700 shrink-0" />,
                  onClick: () =>
                    exportToExcel(`${exportFileBase}.xlsx`, activeTabLabel, visibleCols, excel.rows),
                },
                {
                  key: 'csv',
                  label: 'Export CSV (.csv)',
                  icon: <FileText className="w-3.5 h-3.5 text-sky-700 shrink-0" />,
                  onClick: () => exportToCsv(`${exportFileBase}.csv`, visibleCols, excel.rows),
                },
              ]
            : undefined
        }
        recordCount={excel.rows.length}
        totalCount={reportRows.length}
        filters={
          <>
            {activeGroup.tabs.length > 1 && (
              <>
                <div
                  role="tablist"
                  aria-label={`${activeGroup.label} views`}
                  className="inline-flex items-center rounded-md border border-slate-200 bg-slate-100/80 p-0.5 shrink-0"
                >
                  {activeGroup.tabs.map((tabId) => {
                    const tabDef = REPORT_TAB_BY_ID.get(tabId);
                    if (!tabDef) return null;
                    const TabIcon = tabDef.icon;
                    const isSubActive = activeTab === tabId;
                    return (
                      <button
                        key={tabId}
                        type="button"
                        role="tab"
                        aria-selected={isSubActive}
                        onClick={() => setActiveTab(tabId)}
                        className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                          isSubActive
                            ? 'bg-white text-teal-800 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <TabIcon className="w-3 h-3 shrink-0" />
                        {tabDef.label}
                      </button>
                    );
                  })}
                </div>
                <span className="hidden sm:inline-block h-4 w-px bg-slate-200 mx-0.5" />
              </>
            )}

            {activeTab === 'all-clients-summary' ? (
            <>
              <select
                value={summaryEntityFilter}
                onChange={(e) => setSummaryEntityFilter(e.target.value as '' | ClientCategory)}
                className="px-2 py-1 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
              >
                <option value="">All Entity Types</option>
                <option value="Corporate">Corporate</option>
                <option value="Individual">Individual</option>
                <option value="Partnership">Partnership</option>
                <option value="Society">Society</option>
                <option value="Other">Other</option>
              </select>

              <select
                value={summaryStatusFilter}
                onChange={(e) =>
                  setSummaryStatusFilter(e.target.value as '' | 'active' | 'inactive')
                }
                className="px-2 py-1 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
              >
                <option value="">All Statuses</option>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </>
          ) : activeTab === 'individual-business' ? (
            <>
              <select
                value={indivScopeFilter}
                onChange={(e) =>
                  setIndivScopeFilter(e.target.value as 'individual' | 'non-corporate')
                }
                className="px-2 py-1 text-xs bg-teal-50 border border-teal-200 rounded-md text-teal-900 font-medium"
              >
                <option value="individual">Individual Clients Only</option>
                <option value="non-corporate">All Non-Corporate (Indiv / Partnership / Society)</option>
              </select>

              <select
                value={indivBusinessFilter}
                onChange={(e) =>
                  setIndivBusinessFilter(e.target.value as '' | 'with-business' | 'non-business')
                }
                className="px-2 py-1 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
              >
                <option value="">All Business Sources</option>
                <option value="with-business">With Business (Form B / Trade)</option>
                <option value="non-business">Non-Business (Form BE Only)</option>
              </select>

              <select
                value={indivPicFilter}
                onChange={(e) => setIndivPicFilter(e.target.value)}
                className="px-2 py-1 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
              >
                <option value="">All PICs</option>
                {distinctIndivPics.map((p) => (
                  <option key={p} value={p}>
                    PIC: {p}
                  </option>
                ))}
              </select>

              <select
                value={indivStatusFilter}
                onChange={(e) =>
                  setIndivStatusFilter(e.target.value as '' | 'active' | 'inactive')
                }
                className="px-2 py-1 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
              >
                <option value="">All Statuses</option>
                <option value="active">Active Compliance</option>
                <option value="inactive">Inactive / Excluded</option>
              </select>
            </>
          ) : activeTab === 'cp204-monthly' ? (
            <>
              {/* Month Selector (YYYY-MM picker + All Months toggle) */}
              <div className="inline-flex items-center gap-1">
                <input
                  type="month"
                  aria-label="Filter Month"
                  value={cp204Month}
                  onChange={(e) => setCp204Month(e.target.value)}
                  className="px-2 py-1 text-xs bg-white border border-slate-200 rounded-md text-slate-700 font-mono"
                />
                <button
                  type="button"
                  onClick={() =>
                    setCp204Month((prev) => (prev === '' ? currentYearMonth : ''))
                  }
                  className={`px-2 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                    cp204Month === ''
                      ? 'bg-teal-700 text-white border-teal-700'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  All Months
                </button>
              </div>

              {/* Date Basis Toggle: By Submission Month vs By Due Month */}
              <div className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setCp204DateMode('submission')}
                  className={`px-2 py-0.5 rounded font-medium transition-colors whitespace-nowrap ${
                    cp204DateMode === 'submission'
                      ? 'bg-white text-teal-800 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  By Submission Month
                </button>
                <button
                  type="button"
                  onClick={() => setCp204DateMode('due')}
                  className={`px-2 py-0.5 rounded font-medium transition-colors whitespace-nowrap ${
                    cp204DateMode === 'due'
                      ? 'bg-white text-teal-800 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  By Due Month
                </button>
              </div>

              {/* Category Filter */}
              <select
                value={cp204CategoryFilter}
                onChange={(e) =>
                  setCp204CategoryFilter(e.target.value as '' | Cp204MonthlyCategory)
                }
                className="px-2 py-1 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
              >
                <option value="">All Categories</option>
                {CP204_MONTHLY_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>

              {/* Status Filter */}
              <select
                value={cp204StatusFilter}
                onChange={(e) =>
                  setCp204StatusFilter(e.target.value as '' | 'Submitted' | 'Pending')
                }
                className="px-2 py-1 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
              >
                <option value="">All Statuses</option>
                <option value="Submitted">Submitted</option>
                <option value="Pending">Pending / Not Submitted</option>
              </select>
            </>
          ) : activeTab === 'pic-handover' ? (
            <>
              <div className="inline-flex items-center gap-1 text-xs text-slate-600">
                <span className="text-[11px] font-medium text-slate-500">From</span>
                <input
                  type="date"
                  value={handoverDateFrom}
                  onChange={(e) => setHandoverDateFrom(e.target.value)}
                  className="px-2 py-1 text-xs bg-white border border-slate-200 rounded-md text-slate-700 font-mono"
                />
              </div>
              <div className="inline-flex items-center gap-1 text-xs text-slate-600">
                <span className="text-[11px] font-medium text-slate-500">To</span>
                <input
                  type="date"
                  value={handoverDateTo}
                  onChange={(e) => setHandoverDateTo(e.target.value)}
                  className="px-2 py-1 text-xs bg-white border border-slate-200 rounded-md text-slate-700 font-mono"
                />
              </div>

              <select
                value={departingPicFilter}
                onChange={(e) => setDepartingPicFilter(e.target.value)}
                className="px-2 py-1 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
              >
                <option value="">All Departing PICs</option>
                {distinctDepartingPics.map((p) => (
                  <option key={p} value={p}>
                    From: {p}
                  </option>
                ))}
              </select>

              <select
                value={incomingPicFilter}
                onChange={(e) => setIncomingPicFilter(e.target.value)}
                className="px-2 py-1 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
              >
                <option value="">All Incoming PICs</option>
                {distinctIncomingPics.map((p) => (
                  <option key={p} value={p}>
                    To: {p}
                  </option>
                ))}
              </select>

              <select
                value={handoverScopeFilter}
                onChange={(e) => setHandoverScopeFilter(e.target.value as '' | 'Client' | 'Job')}
                className="px-2 py-1 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
              >
                <option value="">All Scopes (Client &amp; Job)</option>
                <option value="Client">Client Portfolio</option>
                <option value="Job">Job Continuation</option>
              </select>
            </>
          ) : (
            <>
              {activeTab === 'client-master' && (
                <select
                  value={clientScopeFilter}
                  onChange={(e) =>
                    setClientScopeFilter(
                      e.target.value as '' | 'in-scope-corporate' | 'active-compliance' | 'excluded'
                    )
                  }
                  className="px-2 py-1 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
                >
                  <option value="">All Statuses</option>
                  <option value="in-scope-corporate">In-Scope Corporate (Dashboard Scope)</option>
                  <option value="active-compliance">Active Compliance (All Categories)</option>
                  <option value="excluded">Excluded / Resigned</option>
                </select>
              )}

              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value as '' | ClientCategory)}
                className="px-2 py-1 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
              >
                <option value="">All Categories</option>
                <option value="Corporate">Corporate</option>
                <option value="Individual">Individual</option>
                <option value="Partnership">Partnership</option>
                <option value="Society">Society</option>
                <option value="Other">Other</option>
              </select>

              <select
                value={fyeFilter}
                onChange={(e) => setFyeFilter(e.target.value)}
                className="px-2 py-1 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
              >
                <option value="">All FYE</option>
                {FYE_MONTHS.map((m) => (
                  <option key={m} value={m}>
                    FYE Month {Number(m)}
                  </option>
                ))}
              </select>

              {activeTab !== 'client-master' && (
                <>
                  <select
                    value={jobTypeFilter}
                    onChange={(e) => setJobTypeFilter(e.target.value)}
                    className="px-2 py-1 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
                  >
                    <option value="">All Job Types</option>
                    {jobTypeFilterOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>

                  <select
                    value={yaFilter}
                    onChange={(e) => setYaFilter(e.target.value)}
                    className="px-2 py-1 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
                  >
                    <option value="">All YA</option>
                    {distinctYas.map((y) => (
                      <option key={y} value={y}>
                        YA {y}
                      </option>
                    ))}
                  </select>

                  <select
                    value={submissionFilter}
                    onChange={(e) =>
                      setSubmissionFilter(
                        e.target.value as '' | 'Submitted' | 'Pending' | 'Missing Date'
                      )
                    }
                    className="px-2 py-1 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
                  >
                    <option value="">All Submission Status</option>
                    <option value="Submitted">Submitted (Date Recorded)</option>
                    <option value="Pending">Pending Submission</option>
                    <option value="Missing Date">Missing Date Flag</option>
                  </select>
                </>
              )}
            </>
          )}
          </>
        }
      />

      {/* High-Density Report Table */}
      <div className="max-h-[calc(100vh-64px)] overflow-auto relative bg-white border border-slate-200 rounded-lg">
        <table className="w-full text-xs text-left border-collapse">
          <thead className="sticky top-0 z-20 bg-slate-50 shadow-sm border-b border-slate-200 text-slate-700">
            <tr>
              {visibleCols.map((col, colIdx) => {
                const firstKey = visibleCols[0]?.key;
                const isFirstId =
                  colIdx === 0 &&
                  (col.key === 'jobCode' ||
                    col.key === 'clientId' ||
                    col.key === 'correspondenceId' ||
                    col.key === 'pic');
                const isSecondClient =
                  col.key === 'clientName' &&
                  (firstKey === 'jobCode' ||
                    firstKey === 'clientId' ||
                    firstKey === 'correspondenceId');
                const hasSecondClient = visibleCols.some((c) => c.key === 'clientName');

                const stickyThCls = isFirstId
                  ? `sticky top-0 left-0 z-30 bg-slate-50 ${
                      col.key === 'pic' ? 'w-[165px] min-w-[165px]' : 'w-[125px] min-w-[125px]'
                    } ${
                      !hasSecondClient || col.key === 'pic'
                        ? 'shadow-[inset_-1px_0_0_#e2e8f0,2px_0_4px_-2px_rgba(15,23,42,0.12)]'
                        : 'shadow-[inset_-1px_0_0_#e2e8f0]'
                    }`
                  : isSecondClient
                  ? 'sticky top-0 left-[125px] z-30 bg-slate-50 min-w-[205px] shadow-[inset_-1px_0_0_#e2e8f0,2px_0_4px_-2px_rgba(15,23,42,0.12)]'
                  : colIdx === 0 && col.key === 'clientName'
                  ? 'sticky top-0 left-0 z-30 bg-slate-50 min-w-[205px] shadow-[inset_-1px_0_0_#e2e8f0,2px_0_4px_-2px_rgba(15,23,42,0.12)]'
                  : 'sticky top-0 z-20 bg-slate-50';

                return (
                  <th
                    key={col.key}
                    className={`py-2 px-3 text-xs font-semibold whitespace-nowrap border-b border-slate-200 ${
                      col.align === 'right' ? 'text-right' : 'text-left'
                    } ${stickyThCls}`}
                  >
                    <ExcelColumnFilter
                      columnKey={col.key}
                      title={col.label}
                      values={excel.getColumnValues(col.key)}
                      selectedValues={excel.columnFilters[col.key]}
                      onChangeSelected={(next) => excel.setColumnFilter(col.key, next)}
                      sortDirection={
                        excel.sortState?.key === col.key ? excel.sortState.direction : null
                      }
                      onSort={(dir) => excel.setColumnSort(col.key, dir)}
                      align={col.align === 'right' ? 'right' : 'left'}
                    />
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-xs">
            {excel.rows.length === 0 ? (
              <tr>
                <td
                  colSpan={Math.max(visibleCols.length, 1)}
                  className="py-12 text-center text-slate-400"
                >
                  <div>No matching records for the selected report and filters.</div>
                  {activeTab === 'cp204-monthly' &&
                    cp204DateMode === 'submission' &&
                    cp204Month !== '' && (
                      <div className="mt-2">
                        <button
                          type="button"
                          onClick={() => setCp204DateMode('due')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-teal-700 bg-teal-50 border border-teal-200 rounded-md hover:bg-teal-100 transition-colors"
                        >
                          Switch to &ldquo;By Due Month&rdquo; to view filings due in{' '}
                          {cp204PeriodLabel}
                        </button>
                      </div>
                    )}
                </td>
              </tr>
            ) : (
              excel.rows.map((row) => (
                <tr key={String(row._id)} className="group hover:bg-slate-50 transition-colors">
                  {visibleCols.map((col, colIdx) => {
                    const val = row[col.key];
                    const strVal = val === undefined || val === null ? '—' : String(val);

                    const firstKey = visibleCols[0]?.key;
                    const isFirstId =
                      colIdx === 0 &&
                      (col.key === 'jobCode' ||
                        col.key === 'clientId' ||
                        col.key === 'correspondenceId' ||
                        col.key === 'pic');
                    const isSecondClient =
                      col.key === 'clientName' &&
                      (firstKey === 'jobCode' ||
                        firstKey === 'clientId' ||
                        firstKey === 'correspondenceId');
                    const hasSecondClient = visibleCols.some((c) => c.key === 'clientName');

                    const stickyTdCls = isFirstId
                      ? `sticky left-0 z-10 bg-white group-hover:bg-slate-50 ${
                          col.key === 'pic' ? 'w-[165px] min-w-[165px]' : 'w-[125px] min-w-[125px]'
                        } ${
                          !hasSecondClient || col.key === 'pic'
                            ? 'shadow-[inset_-1px_0_0_#e2e8f0,2px_0_4px_-2px_rgba(15,23,42,0.12)]'
                            : 'shadow-[inset_-1px_0_0_#e2e8f0]'
                        }`
                      : isSecondClient
                      ? 'sticky left-[125px] z-10 bg-white group-hover:bg-slate-50 min-w-[205px] shadow-[inset_-1px_0_0_#e2e8f0,2px_0_4px_-2px_rgba(15,23,42,0.12)]'
                      : colIdx === 0 && col.key === 'clientName'
                      ? 'sticky left-0 z-10 bg-white group-hover:bg-slate-50 min-w-[205px] shadow-[inset_-1px_0_0_#e2e8f0,2px_0_4px_-2px_rgba(15,23,42,0.12)]'
                      : '';

                    if (col.key === 'auditFlag') {
                      const isFlagged = strVal === 'Submission marked complete — date missing';
                      return (
                        <td key={col.key} className="py-2 px-3 whitespace-nowrap">
                          {isFlagged ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-rose-200 bg-rose-50 text-rose-800 text-[11px] font-medium">
                              <AlertTriangle className="w-3 h-3 shrink-0" />
                              {strVal}
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 text-[11px] font-medium">
                              OK
                            </span>
                          )}
                        </td>
                      );
                    }

                    if (col.key === 'daysOverdue') {
                      return (
                        <td
                          key={col.key}
                          className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-rose-700 whitespace-nowrap"
                        >
                          {strVal}d
                        </td>
                      );
                    }

                    if (col.key === 'overdueFlag') {
                      const isOverdue = strVal.includes('Overdue');
                      return (
                        <td key={col.key} className="py-2 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-medium ${
                              isOverdue
                                ? 'bg-rose-50 text-rose-700 border-rose-200'
                                : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            }`}
                          >
                            {strVal}
                          </span>
                        </td>
                      );
                    }

                    if (col.key === 'scope') {
                      const isClient = strVal === 'Client';
                      return (
                        <td key={col.key} className="py-2 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-medium ${
                              isClient
                                ? 'bg-teal-50 text-teal-800 border-teal-200'
                                : 'bg-indigo-50 text-indigo-800 border-indigo-200'
                            }`}
                          >
                            {isClient ? 'Client Portfolio' : 'Job'}
                          </span>
                        </td>
                      );
                    }

                    if (col.key === 'fromPic') {
                      return (
                        <td key={col.key} className="py-2 px-3 whitespace-nowrap">
                          <span className="inline-flex items-center px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 text-[11px] font-medium">
                            {strVal}
                          </span>
                        </td>
                      );
                    }

                    if (col.key === 'cp204Category') {
                      const catPillCls =
                        strVal === 'CP204 Initial'
                          ? 'bg-teal-50 text-teal-800 border-teal-200'
                          : strVal === 'CP204A 6th'
                          ? 'bg-sky-50 text-sky-800 border-sky-200'
                          : strVal === 'CP204A 9th'
                          ? 'bg-violet-50 text-violet-800 border-violet-200'
                          : 'bg-amber-50 text-amber-800 border-amber-200';
                      return (
                        <td key={col.key} className="py-2 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-semibold ${catPillCls}`}
                          >
                            {strVal}
                          </span>
                        </td>
                      );
                    }

                    if (col.key === 'cp204Status') {
                      const isSub = strVal === 'Submitted';
                      const rawSt =
                        typeof row._rawStatus === 'string' && row._rawStatus.trim()
                          ? row._rawStatus.trim()
                          : strVal;
                      return (
                        <td
                          key={col.key}
                          title={rawSt !== strVal ? `Recorded status: ${rawSt}` : undefined}
                          className="py-2 px-3 whitespace-nowrap"
                        >
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-medium ${
                              isSub
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : 'bg-amber-50 text-amber-800 border-amber-200'
                            }`}
                          >
                            {strVal}
                          </span>
                        </td>
                      );
                    }

                    if (col.key === 'estimatedTax') {
                      const formattedEst =
                        typeof val === 'number' ? formatCurrencyRM(val) : '—';
                      return (
                        <td
                          key={col.key}
                          className="py-2 px-3 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap"
                        >
                          {formattedEst}
                        </td>
                      );
                    }

                    if (col.key === 'dueMonth') {
                      const dueIso = typeof row._dueIso === 'string' ? row._dueIso : '';
                      return (
                        <td
                          key={col.key}
                          title={dueIso ? `Statutory Due: ${formatDateDDMMYYYY(dueIso)}` : undefined}
                          className="py-2 px-3 font-mono text-slate-700 whitespace-nowrap"
                        >
                          {strVal}
                        </td>
                      );
                    }

                    if (col.key === 'ackRef') {
                      const isSafeHttpUrl = /^https?:\/\//i.test(strVal);
                      return (
                        <td key={col.key} className="py-2 px-3 whitespace-nowrap">
                          {isSafeHttpUrl ? (
                            <a
                              href={strVal}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={strVal}
                              className="inline-flex items-center gap-1 text-teal-700 hover:text-teal-900 hover:underline font-medium"
                            >
                              <ExternalLink className="w-3 h-3 shrink-0" />
                              Ack Link
                            </a>
                          ) : (
                            <span className="font-mono text-slate-700">{strVal}</span>
                          )}
                        </td>
                      );
                    }

                    if (col.key === 'toPic') {
                      return (
                        <td key={col.key} className="py-2 px-3 whitespace-nowrap">
                          <span className="inline-flex items-center px-2 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200 text-[11px] font-semibold">
                            {strVal}
                          </span>
                        </td>
                      );
                    }

                    if (col.key === 'entityType') {
                      const badgeCls =
                        strVal === 'Corporate'
                          ? 'bg-teal-50 text-teal-800 border-teal-200'
                          : strVal === 'Individual'
                          ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                          : strVal === 'Partnership'
                          ? 'bg-violet-50 text-violet-800 border-violet-200'
                          : 'bg-slate-100 text-slate-700 border-slate-200';
                      return (
                        <td key={col.key} className="py-2 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-medium ${badgeCls}`}
                          >
                            {strVal}
                          </span>
                        </td>
                      );
                    }

                    if (col.key === 'businessNatureSource') {
                      const hasBiz = row._hasBusiness === 'Yes';
                      return (
                        <td key={col.key} className="py-2 px-3 whitespace-nowrap">
                          {strVal && strVal !== '—' ? (
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-medium ${
                                hasBiz
                                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                                  : 'bg-sky-50 text-sky-800 border-sky-200'
                              }`}
                            >
                              {strVal}
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                      );
                    }

                    const reportClientLookup =
                      col.key === 'clientName'
                        ? {
                            clientId: typeof row.clientId === 'string' ? row.clientId : undefined,
                            clientName:
                              typeof row.clientName === 'string' ? row.clientName : undefined,
                            fallbackStatus:
                              typeof row.clientStatus === 'string' ? row.clientStatus : undefined,
                          }
                        : null;
                    const clientNameHighlightClass = reportClientLookup
                      ? getClientNameHighlightClassByLookup(clients, reportClientLookup, settings)
                      : '';
                    const clientAttentionHint = reportClientLookup
                      ? getClientAttentionHintByLookup(clients, reportClientLookup, settings)
                      : '';

                    return (
                      <td
                        key={col.key}
                        title={
                          clientAttentionHint
                            ? `${strVal} — ${clientAttentionHint}`
                            : undefined
                        }
                        className={`py-2 px-3 whitespace-nowrap ${
                          col.align === 'right'
                            ? 'text-right font-mono tabular-nums text-slate-800'
                            : col.key === 'clientName'
                            ? `font-medium ${clientNameHighlightClass}`
                            : col.key === 'businessName'
                            ? strVal === '—'
                              ? 'text-slate-400'
                              : 'font-medium text-slate-900'
                            : col.key === 'pic'
                            ? 'font-medium text-slate-900'
                            : isFirstId ||
                              col.key === 'recordId' ||
                              col.key === 'date' ||
                              col.key === 'tin' ||
                              col.key === 'eNumber' ||
                              col.key === 'icOrRegNo' ||
                              col.key === 'businessSsmNo' ||
                              col.key === 'businessENumber' ||
                              col.key === 'fyeYa'
                            ? 'font-mono text-slate-700'
                            : 'text-slate-700'
                        } ${stickyTdCls}`}
                      >
                        {strVal}
                      </td>
                    );
                  })}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
