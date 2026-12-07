import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus,
  Briefcase,
  Layers,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Calendar,
  RefreshCw,
  X,
  Pencil,
  Table2,
  Kanban,
} from 'lucide-react';
import {
  ClientRecord,
  ColumnDef,
  formatCurrencyRM,
  FYE_MONTHS,
  JOB_TYPES,
  JobHistoryEntry,
  JobModule,
  NavigationFilterPreset,
  TaxJob,
} from '../../types/tpms';
import { useAuth } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import { useColumnVisibility, usePinnedColumnOffsets } from '../../hooks/useColumnVisibility';
import { useExcelTableFilters } from '../../hooks/useExcelTableFilters';
import { ExcelColumnFilter } from '../../components/ExcelColumnFilter';
import {
  ActiveFilterChip,
  ActiveFilterChipsBar,
  buildExcelColumnFilterChips,
} from '../../components/ActiveFilterChipsBar';
import { RegisterToolbar } from '../../components/RegisterToolbar';
import { StatusPill } from '../../components/StatusPill';
import { RemarksPreviewCell } from '../../components/RemarksPreviewCell';
import { exportTableToPdf, exportToExcel, printTable } from '../../lib/exportUtils';
import { showToast } from '../../lib/toast';
import {
  AUDIT_TYPE_OPTIONS,
  addCalendarDays,
  analyzeJobDeadlines,
  buildClientLookupMap,
  buildLoggedInStaffMatchKeys,
  extractFyeMonth,
  findClientRecordForRow,
  findMatchedClient,
  formatDateDDMMYYYY,
  formatFyeTwoDigit,
  formatOverdueLabel,
  getAuditTypePillClasses,
  getCurrentWeekRangeIso,
  getDeadlineStageBadge,
  getEffectiveJobDeadline,
  getLatestSsmEot,
  getOverdueDays,
  getShortDeadlineRule,
  getSsmEotPillClasses,
  getStagePillClasses,
  getSubmissionStatusPillClasses,
  getClientAttentionHintByLookup,
  getYaSequencePillClasses,
  isClientRedFlagByLookup,
  isClientWipAlertByLookup,
  isIndividualCp500Job,
  isIsoDateString,
  isJobAssignedToLoggedInStaff,
  isJobDueThisWeek,
  isJobOpenForWork,
  latestIsoDate,
  recomputeJobDeadlinesAndStatus,
  resolveJobDisplayFye,
} from '../../lib/jobUtils';
import { ClientModal } from '../ClientMaster/ClientModal';
import { JobModal, JobModalTab } from './JobModal';
import { BatchAddJobsModal, BatchModalVariant } from './BatchAddJobsModal';
import { JobsBoardView } from './JobsBoardView';

interface JobsModuleViewProps {
  mode: 'ALL' | JobModule;
  initialFilter?: NavigationFilterPreset | null;
}

const PAGE_SIZE = 50;

// Proportional Landscape A4 column width hints (ensures dates, EOT stages, and Overdue [N]d never clip)
const JOB_PDF_COLUMN_WEIGHTS: Record<string, number> = {
  clientId: 12,
  clientName: 27,
  jobCode: 15,
  module: 12,
  jobType: 11,
  groupId: 10,
  fye: 6,
  ya: 9,
  yaSequence: 9,
  taxPic: 12,
  accountPic: 13,
  reviewer: 12,
  smeStatus: 12,
  finalApplicableDeadline: 20,
  ssmEot: 14,
  status: 17,
  formC: 15,
  mitrs: 15,
  mitrsDueDate: 15,
  originalStatutoryDeadline: 14,
  formCDueDate: 14,
  internalDeadline: 14,
  lhdnEot1: 14,
  auditType: 11,
  auditBookInDate: 14,
  auditReportReceivedDate: 14,
  auditor: 15,
  workDoneStatus: 15,
  billingStatus: 14,
  remarks: 24,
  totalTax: 13,
  cp204Payment: 13,
  underEstimatePenalty: 13,
  finalTaxPayable: 13,
  feeAmount: 12,
  checklistProgress: 10,
  eNumber: 14,
  submission: 16,
  formESubmission: 16,
  cp8dEaStatus: 18,
  serviceDescription: 24,
  completedDate: 13,
  finalTaxPayableDate: 13,
  taxPaymentDate: 14,
};

function getJobColumnMinWidth(key: string): string {
  switch (key) {
    case 'clientId':
      return 'w-[110px] min-w-[110px]';
    case 'clientName':
      return 'min-w-[225px]';
    case 'jobCode':
      return 'min-w-[130px]';
    case 'module':
    case 'jobType':
    case 'groupId':
      return 'min-w-[115px]';
    case 'fye':
      return 'min-w-[75px]';
    case 'ya':
      return 'min-w-[90px]';
    case 'yaSequence':
      return 'min-w-[95px]';
    case 'taxPic':
    case 'accountPic':
    case 'reviewer':
      return 'min-w-[130px]';
    case 'smeStatus':
      return 'min-w-[130px]';
    case 'status':
    case 'workDoneStatus':
    case 'billingStatus':
    case 'formCStatus':
    case 'mitrsStatus':
    case 'formEStatus':
    case 'cp8dStatus':
    case 'formEaStatus':
    case 'submissionStatus':
    case 'accountsStatus':
    case 'priority':
      return 'min-w-[140px]';
    case 'formC':
    case 'mitrs':
      return 'min-w-[120px]';
    case 'auditType':
      return 'min-w-[105px]';
    case 'auditor':
      return 'min-w-[155px]';
    case 'remarks':
      return 'min-w-[210px]';
    case 'finalApplicableDeadline':
    case 'originalStatutoryDeadline':
    case 'formCDueDate':
    case 'internalDeadline':
    case 'lhdnEot1':
    case 'ssmEot':
    case 'mitrsDueDate':
    case 'dueDate':
    case 'submissionDate':
    case 'auditBookInDate':
    case 'auditReportReceivedDate':
    case 'dateDocumentsReceived':
    case 'paymentDate':
    case 'letterDate':
    case 'responseDueDate':
    case 'responseSentDate':
      return 'min-w-[135px]';
    case 'serviceDescription':
      return 'min-w-[220px]';
    case 'eNumber':
      return 'min-w-[130px]';
    case 'submission':
    case 'formESubmission':
      return 'min-w-[140px]';
    case 'cp8dEaStatus':
      return 'min-w-[165px]';
    case 'completedDate':
    case 'finalTaxPayableDate':
    case 'taxPaymentDate':
      return 'min-w-[135px]';
    case 'totalTax':
    case 'cp204Payment':
    case 'underEstimatePenalty':
    case 'finalTaxPayable':
    case 'feeAmount':
    case 'cp204Estimate':
    case 'cp204Revised6th':
    case 'cp204Revised9th':
    case 'cp204Revised11th':
    case 'amountDue':
    case 'amountPaid':
      return 'min-w-[130px]';
    default:
      return 'min-w-[115px]';
  }
}

const JOB_COL_FALLBACK_WIDTHS: Record<string, number> = {
  clientId: 110,
  clientName: 225,
  jobCode: 130,
  module: 115,
  jobType: 115,
  groupId: 115,
  fye: 75,
  ya: 90,
  yaSequence: 95,
  taxPic: 125,
  accountPic: 135,
  reviewer: 125,
  smeStatus: 130,
  status: 140,
  workDoneStatus: 140,
  billingStatus: 140,
  formCStatus: 140,
  mitrsStatus: 140,
  formEStatus: 140,
  cp8dStatus: 140,
  formEaStatus: 140,
  submissionStatus: 140,
  accountsStatus: 140,
  priority: 140,
  formC: 120,
  mitrs: 120,
  auditType: 105,
  auditor: 155,
  remarks: 210,
  finalApplicableDeadline: 135,
  originalStatutoryDeadline: 135,
  formCDueDate: 135,
  internalDeadline: 135,
  lhdnEot1: 135,
  ssmEot: 135,
  mitrsDueDate: 135,
  dueDate: 135,
  submissionDate: 135,
  auditBookInDate: 135,
  auditReportReceivedDate: 135,
  dateDocumentsReceived: 135,
  paymentDate: 135,
  letterDate: 135,
  responseDueDate: 135,
  responseSentDate: 135,
  totalTax: 130,
  cp204Payment: 140,
  underEstimatePenalty: 145,
  finalTaxPayable: 140,
  feeAmount: 130,
  cp204Estimate: 130,
  cp204Revised6th: 130,
  cp204Revised9th: 130,
  cp204Revised11th: 130,
  amountDue: 130,
  amountPaid: 130,
  eNumber: 130,
  submission: 140,
  formESubmission: 140,
  cp8dEaStatus: 165,
  serviceDescription: 220,
  completedDate: 130,
  finalTaxPayableDate: 130,
  taxPaymentDate: 135,
};

function getColumnsForMode(mode: 'ALL' | JobModule): ColumnDef[] {
  // Corporate table layout with Client ID & Client Name anchored on the left
  if (mode === 'Corporate') {
    return [
      { key: 'clientId', label: 'Client ID', defaultVisible: true },
      { key: 'clientName', label: 'Client Name', defaultVisible: true },
      { key: 'jobType', label: 'Job Type', defaultVisible: true },
      { key: 'fye', label: 'FYE', defaultVisible: true },
      { key: 'ya', label: 'YA', defaultVisible: true },
      { key: 'taxPic', label: 'PIC', defaultVisible: true },
      { key: 'reviewer', label: 'Reviewer', defaultVisible: true },
      { key: 'finalApplicableDeadline', label: 'Final Deadline', defaultVisible: true },
      { key: 'ssmEot', label: 'SSM EOT', defaultVisible: true },
      { key: 'status', label: 'Status', defaultVisible: true },
      { key: 'formC', label: 'Form C', defaultVisible: true },
      { key: 'mitrs', label: 'MITRS', defaultVisible: true },
      { key: 'remarks', label: 'Job Remarks', defaultVisible: true },
      { key: 'auditType', label: 'Audit Type', defaultVisible: true },
      { key: 'auditor', label: 'Auditor', defaultVisible: true },
      { key: 'mitrsDueDate', label: 'MITRS Due Date', defaultVisible: true },
      { key: 'workDoneStatus', label: 'Work Done Status', defaultVisible: true },
      // Optional toggleable columns
      { key: 'accountPic', label: 'Account PIC', defaultVisible: false, optional: true },
      { key: 'smeStatus', label: 'SME Status', defaultVisible: false, optional: true },
      { key: 'taxPaymentDate', label: 'Tax Payment Date', defaultVisible: false, optional: true },
      { key: 'finalTaxPayableDate', label: 'Balance Tax Due Date', defaultVisible: false, optional: true },
      { key: 'jobCode', label: 'Job Code', defaultVisible: false, optional: true },
      { key: 'groupId', label: 'Group ID', defaultVisible: false, optional: true },
      { key: 'yaSequence', label: '1st / 2nd YA', defaultVisible: false, optional: true },
      { key: 'eNumber', label: 'E Number', defaultVisible: false, optional: true },
      {
        key: 'originalStatutoryDeadline',
        label: 'Statutory Due Date',
        defaultVisible: false,
        optional: true,
      },
      { key: 'formCDueDate', label: 'e-Filing Due Date', defaultVisible: false, optional: true },
      { key: 'accountsStatus', label: 'Accounts Status', defaultVisible: false, optional: true },
      {
        key: 'auditBookInDate',
        label: 'Audit Book-In Date',
        defaultVisible: false,
        optional: true,
      },
      {
        key: 'auditReportReceivedDate',
        label: 'Audit Report Recv',
        defaultVisible: false,
        optional: true,
      },
      {
        key: 'totalTax',
        label: 'Total Tax (RM)',
        defaultVisible: false,
        optional: true,
        align: 'right',
      },
      {
        key: 'cp204Payment',
        label: 'Less: CP204 Payment (RM)',
        defaultVisible: false,
        optional: true,
        align: 'right',
      },
      {
        key: 'underEstimatePenalty',
        label: 'Add: Under Estimate Penalty (RM)',
        defaultVisible: false,
        optional: true,
        align: 'right',
      },
      {
        key: 'finalTaxPayable',
        label: 'Final Tax Payable (RM)',
        defaultVisible: false,
        optional: true,
        align: 'right',
      },
      { key: 'checklistProgress', label: 'Checklist', defaultVisible: false, optional: true },
    ];
  }

  const base: ColumnDef[] = [
    { key: 'clientId', label: 'Client ID', defaultVisible: true },
    { key: 'clientName', label: 'Client Name', defaultVisible: true },
    { key: 'jobCode', label: 'Job Code', defaultVisible: true },
    ...(mode === 'ALL' ? [{ key: 'module', label: 'Module', defaultVisible: true }] : []),
    { key: 'jobType', label: 'Form / Job Type', defaultVisible: true },
    { key: 'groupId', label: 'Group ID', defaultVisible: false, optional: true },
    { key: 'ya', label: 'YA', defaultVisible: true },
    { key: 'fye', label: 'FYE', defaultVisible: true },
    { key: 'taxPic', label: 'TAX PIC', defaultVisible: true },
    { key: 'reviewer', label: 'Reviewer', defaultVisible: false, optional: true },
    { key: 'status', label: 'Status', defaultVisible: true },
    { key: 'priority', label: 'Priority', defaultVisible: false, optional: true },
  ];

  if (mode === 'Form E') {
    return [
      { key: 'clientId', label: 'Client ID', defaultVisible: true },
      { key: 'clientName', label: 'Client Name', defaultVisible: true },
      { key: 'eNumber', label: 'E Number', defaultVisible: true },
      { key: 'taxPic', label: 'PIC', defaultVisible: true },
      { key: 'reviewer', label: 'Reviewer', defaultVisible: true },
      { key: 'ya', label: 'YA', defaultVisible: true },
      { key: 'finalApplicableDeadline', label: 'Final Deadline', defaultVisible: true },
      { key: 'status', label: 'Status', defaultVisible: true },
      { key: 'formESubmission', label: 'Form E Submission', defaultVisible: true },
      { key: 'cp8dEaStatus', label: 'CP8D / EA Status', defaultVisible: true },
      { key: 'remarks', label: 'Job Remarks', defaultVisible: true },
      // Optional toggleable columns
      { key: 'accountPic', label: 'Account PIC', defaultVisible: false, optional: true },
      { key: 'smeStatus', label: 'SME Status', defaultVisible: false, optional: true },
      { key: 'jobCode', label: 'Job Code', defaultVisible: false, optional: true },
      { key: 'groupId', label: 'Group ID', defaultVisible: false, optional: true },
      { key: 'originalStatutoryDeadline', label: 'Statutory Due Date', defaultVisible: false, optional: true },
      { key: 'lhdnEot1', label: 'e-Filing Due Date', defaultVisible: false, optional: true },
      { key: 'submissionReference', label: 'e-Filing Ack / Ref', defaultVisible: false, optional: true },
      { key: 'feeAmount', label: 'Fee (RM)', defaultVisible: false, optional: true, align: 'right' },
      { key: 'workDoneStatus', label: 'Work Done Status', defaultVisible: false, optional: true },
      { key: 'priority', label: 'Priority', defaultVisible: false, optional: true },
    ];
  }

  if (mode === 'Individual') {
    return [
      { key: 'clientId', label: 'Client ID', defaultVisible: true },
      { key: 'clientName', label: 'Client Name', defaultVisible: true },
      { key: 'taxPic', label: 'PIC', defaultVisible: true },
      { key: 'reviewer', label: 'Reviewer', defaultVisible: true },
      { key: 'ya', label: 'YA', defaultVisible: true },
      { key: 'jobType', label: 'Form Type', defaultVisible: true },
      { key: 'finalApplicableDeadline', label: 'Final Deadline', defaultVisible: true },
      { key: 'status', label: 'Status', defaultVisible: true },
      { key: 'submission', label: 'Submission', defaultVisible: true },
      { key: 'finalTaxPayable', label: 'Final Tax Payable (RM)', defaultVisible: true, align: 'right' },
      { key: 'remarks', label: 'Job Remarks', defaultVisible: true },
      // Optional toggleable columns
      { key: 'accountPic', label: 'Account PIC', defaultVisible: false, optional: true },
      { key: 'smeStatus', label: 'SME Status', defaultVisible: false, optional: true },
      { key: 'taxPaymentDate', label: 'Tax Payment Date', defaultVisible: false, optional: true },
      { key: 'jobCode', label: 'Job Code', defaultVisible: false, optional: true },
      { key: 'groupId', label: 'Group ID', defaultVisible: false, optional: true },
      { key: 'personNo', label: 'Person No.', defaultVisible: false, optional: true },
      { key: 'originalStatutoryDeadline', label: 'Statutory Due Date', defaultVisible: false, optional: true },
      { key: 'lhdnEot1', label: 'e-Filing Due Date', defaultVisible: false, optional: true },
      { key: 'submissionReference', label: 'e-Filing Ack / Ref', defaultVisible: false, optional: true },
      { key: 'totalTax', label: 'Total Tax (RM)', defaultVisible: false, optional: true, align: 'right' },
      { key: 'finalTaxPayableDate', label: 'Payment Due Date', defaultVisible: false, optional: true },
      { key: 'feeAmount', label: 'Fee (RM)', defaultVisible: false, optional: true, align: 'right' },
      { key: 'workDoneStatus', label: 'Work Done Status', defaultVisible: false, optional: true },
      { key: 'priority', label: 'Priority', defaultVisible: false, optional: true },
    ];
  }

  if (mode === 'Ad Hoc') {
    return [
      { key: 'clientId', label: 'Client ID', defaultVisible: true },
      { key: 'clientName', label: 'Client Name', defaultVisible: true },
      { key: 'taxPic', label: 'PIC', defaultVisible: true },
      { key: 'reviewer', label: 'Reviewer', defaultVisible: true },
      { key: 'serviceDescription', label: 'Service / Task Description', defaultVisible: true },
      { key: 'finalApplicableDeadline', label: 'Final Deadline', defaultVisible: true },
      { key: 'status', label: 'Status', defaultVisible: true },
      { key: 'completedDate', label: 'Completion Date', defaultVisible: true },
      { key: 'feeAmount', label: 'Fee (RM)', defaultVisible: true, align: 'right' },
      { key: 'remarks', label: 'Job Remarks', defaultVisible: true },
      // Optional toggleable columns
      { key: 'accountPic', label: 'Account PIC', defaultVisible: false, optional: true },
      { key: 'smeStatus', label: 'SME Status', defaultVisible: false, optional: true },
      { key: 'taxPaymentDate', label: 'Tax Payment Date', defaultVisible: false, optional: true },
      { key: 'jobCode', label: 'Job Code', defaultVisible: false, optional: true },
      { key: 'groupId', label: 'Group ID', defaultVisible: false, optional: true },
      { key: 'jobType', label: 'Form / Task Type', defaultVisible: false, optional: true },
      { key: 'ya', label: 'YA', defaultVisible: false, optional: true },
      { key: 'submissionStatus', label: 'Deliverable Status', defaultVisible: false, optional: true },
      { key: 'letterRefNo', label: 'LHDN / Case Ref', defaultVisible: false, optional: true },
      { key: 'workDoneStatus', label: 'Work Done Status', defaultVisible: false, optional: true },
      { key: 'priority', label: 'Priority', defaultVisible: false, optional: true },
    ];
  }

  if (mode === 'CP204') {
    return [
      ...base,
      { key: 'finalApplicableDeadline', label: 'Final Deadline', defaultVisible: true },
      { key: 'cp204Estimate', label: 'Initial CP204', defaultVisible: true, align: 'right' },
      { key: 'cp204Revised6th', label: '6th Mth Rev', defaultVisible: true, align: 'right' },
      { key: 'cp204Revised9th', label: '9th Mth Rev', defaultVisible: true, align: 'right' },
      { key: 'cp204Revised11th', label: '11th Mth Rev', defaultVisible: false, align: 'right' },
      { key: 'cp204InstallmentStart', label: 'Installment Start', defaultVisible: false },
      { key: 'remarks', label: 'Job Remarks', defaultVisible: false },
    ];
  }

  if (mode === 'Tax Payment Monitor') {
    return [
      ...base,
      { key: 'dueDate', label: 'Due Date', defaultVisible: true },
      { key: 'paymentType', label: 'Payment Type', defaultVisible: true },
      { key: 'installmentNo', label: 'Inst. No.', defaultVisible: true },
      { key: 'amountDue', label: 'Amount Due', defaultVisible: true, align: 'right' },
      { key: 'amountPaid', label: 'Amount Paid', defaultVisible: true, align: 'right' },
      { key: 'paymentDate', label: 'Payment Date', defaultVisible: true },
      { key: 'receiptNo', label: 'Receipt No.', defaultVisible: false },
      { key: 'remarks', label: 'Job Remarks', defaultVisible: false },
    ];
  }

  if (mode === 'Correspondence') {
    return [
      ...base,
      { key: 'correspondenceType', label: 'Type', defaultVisible: true },
      { key: 'letterRefNo', label: 'LHDN Ref No.', defaultVisible: true },
      { key: 'letterDate', label: 'Letter Date', defaultVisible: true },
      { key: 'responseDueDate', label: 'Response Due', defaultVisible: true },
      { key: 'responseSentDate', label: 'Response Sent', defaultVisible: false },
      { key: 'remarks', label: 'Job Remarks', defaultVisible: false },
    ];
  }

  // ALL JOBS
  return [
    ...base,
    { key: 'yaSequence', label: '1st / 2nd YA', defaultVisible: false, optional: true },
    { key: 'eNumber', label: 'E Number', defaultVisible: false, optional: true },
    { key: 'serviceDescription', label: 'Service / Task Description', defaultVisible: false, optional: true },
    { key: 'auditType', label: 'Audit Type', defaultVisible: true },
    { key: 'auditor', label: 'Auditor', defaultVisible: false, optional: true },
    { key: 'originalStatutoryDeadline', label: 'Statutory Due Date', defaultVisible: false, optional: true },
    { key: 'formCDueDate', label: 'e-Filing Due Date', defaultVisible: false, optional: true },
    { key: 'internalDeadline', label: 'Internal Deadline', defaultVisible: false, optional: true },
    { key: 'ssmEot', label: 'SSM EOT', defaultVisible: false, optional: true },
    { key: 'finalApplicableDeadline', label: 'Final Deadline', defaultVisible: true },
    { key: 'formC', label: 'Form C', defaultVisible: false, optional: true },
    { key: 'mitrs', label: 'MITRS', defaultVisible: false, optional: true },
    { key: 'mitrsDueDate', label: 'MITRS Due Date', defaultVisible: false, optional: true },
    { key: 'formEStatus', label: 'Form E', defaultVisible: false, optional: true },
    { key: 'submissionStatus', label: 'Submission Status', defaultVisible: true },
    { key: 'totalTax', label: 'Total Tax (RM)', defaultVisible: false, optional: true, align: 'right' },
    {
      key: 'cp204Payment',
      label: 'Less: CP204 Payment (RM)',
      defaultVisible: false,
      optional: true,
      align: 'right',
    },
    {
      key: 'underEstimatePenalty',
      label: 'Add: Under Estimate Penalty (RM)',
      defaultVisible: false,
      optional: true,
      align: 'right',
    },
    { key: 'finalTaxPayable', label: 'Final Tax Payable (RM)', defaultVisible: true, align: 'right' },
    { key: 'finalTaxPayableDate', label: 'Balance Tax Due Date', defaultVisible: false, optional: true },
    { key: 'taxPaymentDate', label: 'Tax Payment Date', defaultVisible: false, optional: true },
    { key: 'accountPic', label: 'Account PIC', defaultVisible: false, optional: true },
    { key: 'smeStatus', label: 'SME Status', defaultVisible: false, optional: true },
    { key: 'checklistProgress', label: 'Checklist', defaultVisible: true },
    {
      key: 'auditBookInDate',
      label: 'Audit Book-In Date',
      defaultVisible: false,
      optional: true,
    },
    {
      key: 'auditReportReceivedDate',
      label: 'Audit Report Recv',
      defaultVisible: false,
      optional: true,
    },
    { key: 'feeAmount', label: 'Fee (RM)', defaultVisible: false, optional: true, align: 'right' },
    { key: 'workDoneStatus', label: 'Work Done Status', defaultVisible: false, optional: true },
    { key: 'remarks', label: 'Job Remarks', defaultVisible: false, optional: true },
  ];
}

const MODULE_DESCRIPTIONS: Record<'ALL' | JobModule, string> = {
  ALL: 'Unified Malaysian tax compliance register with automated statutory deadlines and audit trail',
  CP204: 'Corporate tax estimate filings (CP204) and 6th / 9th / 11th month revisions (CP204A)',
  Corporate: 'Form C (FYE+7m statutory, +8m e-Filing) & MITRS (+30d) corporate compliance register',
  Individual:
    'Form BE / Form B / Form M / Form TP / Form TF / Form P annual returns & CP500 / CP502 revisions',
  'Ad Hoc': 'ROS Annual Return, Tax Audit, RPGT / CKHT, Tax Appeal, Tax Refund, Tax Residency & special engagements',
  'Form E': 'Employer remuneration return register (Form E, C.P.8D, Form EA sub-statuses)',
  'Tax Payment Monitor': 'CP204 / CP500 installments, balance tax, and ByrHASiL payment tracking',
  Correspondence: 'LHDN desk/field audits, Section 78/81 queries, and Form Q appeals',
};

function matchesJobView(job: TaxJob, mode: 'ALL' | JobModule): boolean {
  if (mode === 'ALL') return true;
  if (job.module === mode) return true;
  if (mode === 'Corporate' && (job.jobType === 'Form C' || job.jobType === 'MITRS')) return true;
  if (
    mode === 'Individual' &&
    ['Form B', 'Form BE', 'Form M', 'Form MT', 'Form TP', 'Form TF', 'Form P', 'CP500', 'CP502'].includes(
      job.jobType || ''
    )
  ) {
    return true;
  }
  if (mode === 'Form E' && job.jobType === 'Form E') return true;
  if (
    mode === 'Ad Hoc' &&
    ['ROS', 'Tax Audit', 'RPGT / CKHT', 'Tax Appeal', 'Tax Refund', 'Tax Residency', 'Other'].includes(
      job.jobType || ''
    ) &&
    job.module !== 'Individual'
  ) {
    return true;
  }
  return false;
}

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

function formatMonthYearLabel(ym: string): string {
  const allMatch = /^ALL-(\d{2})$/.exec(ym);
  if (allMatch) {
    const idx = Number(allMatch[1]) - 1;
    return idx >= 0 && idx < 12 ? `${SHORT_MONTH_NAMES[idx]} (All)` : ym;
  }
  const match = /^(\d{4})-(\d{2})$/.exec(ym);
  if (!match) return ym;
  const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1));
  return dt.toLocaleDateString('en-MY', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

function getStatusEffectiveDate(
  job: TaxJob,
  jobHistory: JobHistoryEntry[] | undefined
): string {
  if (isIsoDateString(job.statusDate)) {
    return formatDateDDMMYYYY(job.statusDate);
  }
  const statusLower = (job.status || '').trim().toLowerCase();

  if (statusLower === 'completed') {
    const iso =
      (isIsoDateString(job.completedDate) ? job.completedDate : '') ||
      latestIsoDate([job.mitrsSubmissionDate, job.formCSubmissionDate]);
    if (iso) return formatDateDDMMYYYY(iso);
  }

  if (statusLower === 'pending mitrs') {
    const iso =
      (isIsoDateString(job.formCSubmissionDate) ? job.formCSubmissionDate : '') ||
      (isIsoDateString(job.submissionDate) ? job.submissionDate : '');
    if (iso) return formatDateDDMMYYYY(iso);
  }

  // Check most recent audit history transition into current status
  if (jobHistory && jobHistory.length > 0) {
    const matching = jobHistory.find(
      (h) => (h.newStatus || '').trim().toLowerCase() === statusLower && h.timestamp
    );
    if (matching?.timestamp) {
      return formatDateDDMMYYYY(matching.timestamp);
    }
  }

  // Workflow milestone fallback by status
  if (statusLower.includes('client approval') && isIsoDateString(job.clientConfirmationDate)) {
    return formatDateDDMMYYYY(job.clientConfirmationDate);
  }
  if (statusLower.includes('review') && isIsoDateString(job.reviewDate)) {
    return formatDateDDMMYYYY(job.reviewDate);
  }
  if (statusLower.includes('submitted') && isIsoDateString(job.submissionDate)) {
    return formatDateDDMMYYYY(job.submissionDate);
  }
  if (statusLower.includes('pending docs') && isIsoDateString(job.dateDocumentsRequested)) {
    return formatDateDDMMYYYY(job.dateDocumentsRequested);
  }
  if (statusLower.includes('progress')) {
    const progressDate =
      (isIsoDateString(job.draftDate) ? job.draftDate : '') ||
      (isIsoDateString(job.dateDocumentsReceived) ? job.dateDocumentsReceived : '');
    if (progressDate) return formatDateDDMMYYYY(progressDate);
  }

  if (job.updatedAt) return formatDateDDMMYYYY(job.updatedAt);
  if (job.createdAt) return formatDateDDMMYYYY(job.createdAt);
  return '—';
}

export const JobsModuleView: React.FC<JobsModuleViewProps> = ({ mode, initialFilter }) => {
  const { user, staffProfile, isReadOnly, hasFullOperationalAccess } = useAuth();
  const {
    jobs,
    clients,
    history,
    workDoneRecords,
    loading,
    batchUpdateJobs,
    deleteJob,
    getSettingsByGroup,
  } = useData();
  const [profileClient, setProfileClient] = useState<ClientRecord | null>(null);

  const handleOpenClientProfile = (job: TaxJob) => {
    const matched = findClientRecordForRow(clients, {
      clientDocId: job.clientDocId,
      clientId: job.clientId,
      clientName: job.clientName,
    });
    if (matched) {
      setProfileClient(matched);
    } else {
      showToast('Client profile not found in Client Master.', 'warning', 2500);
    }
  };

  const isCorporateView = mode === 'Corporate';
  const isNonCorporateJobView = mode === 'Individual' || mode === 'Form E' || mode === 'Ad Hoc';
  const columns = useMemo(() => getColumnsForMode(mode), [mode]);
  const colKey =
    mode === 'Corporate'
      ? 'jobs_corporate'
      : mode === 'Individual'
      ? 'jobs_individual'
      : mode === 'Form E'
      ? 'jobs_forme'
      : mode === 'Ad Hoc'
      ? 'jobs_adhoc'
      : mode === 'ALL'
      ? 'jobs_all'
      : `jobs_v4_${mode.toLowerCase().replace(/\s+/g, '_')}`;
  const {
    visibleColumns,
    pinnedColumns,
    orderedColumns,
    activeColumns,
    pinnedActiveKeys,
    toggleColumn,
    togglePin,
    moveColumn,
    reorderColumn,
    resetColumns,
  } = useColumnVisibility(colKey, columns, ['clientId', 'clientName']);
  const { headerRowRef, getHeaderStickyProps, getCellStickyProps } = usePinnedColumnOffsets(
    pinnedActiveKeys,
    JOB_COL_FALLBACK_WIDTHS
  );

  const normalizePresetFye = (raw?: string) => {
    if (!raw) return '';
    const m = extractFyeMonth(raw);
    return m !== null ? String(m).padStart(2, '0') : raw.trim();
  };

  const [search, setSearch] = useState(() => initialFilter?.search ?? '');
  const [moduleFilter, setModuleFilter] = useState('');
  const [jobTypeFilter, setJobTypeFilter] = useState('');
  const [yaFilter, setYaFilter] = useState(() => (initialFilter?.ya ?? '').trim());
  const [fyeFilter, setFyeFilter] = useState(() => normalizePresetFye(initialFilter?.fye));
  const [picFilter, setPicFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [auditTypeFilter, setAuditTypeFilter] = useState('');
  const [finalDeadlineFilter, setFinalDeadlineFilter] = useState(() =>
    initialFilter?.overdueOnly ? 'OVERDUE' : ''
  );
  const [deadlineMonthFilter, setDeadlineMonthFilter] = useState('');
  const [assignedToMeOnly, setAssignedToMeOnly] = useState(() =>
    Boolean(initialFilter?.assignedToMe)
  );
  const [openOnly, setOpenOnly] = useState(() => Boolean(initialFilter?.openOnly));
  const [dueThisWeekOnly, setDueThisWeekOnly] = useState(() =>
    Boolean(initialFilter?.dueThisWeek)
  );
  const [dueTodayOnly, setDueTodayOnly] = useState(() => Boolean(initialFilter?.dueTodayOnly));
  const [monthPopoverOpen, setMonthPopoverOpen] = useState(false);
  const [monthPickerYear, setMonthPickerYear] = useState<string>('2026');
  const monthPopoverRef = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState(1);
  const [viewMode, setViewMode] = useState<'table' | 'board'>('table');
  const [individualSubTab, setIndividualSubTab] = useState<'annual' | 'cp500' | 'all'>('annual');

  const [modalOpen, setModalOpen] = useState(false);
  const [modalInitialTab, setModalInitialTab] = useState<JobModalTab>('basic');
  const [editingJob, setEditingJob] = useState<TaxJob | null>(null);
  const [batchModalVariant, setBatchModalVariant] = useState<BatchModalVariant | null>(null);
  const [recomputingBatch, setRecomputingBatch] = useState(false);

  useEffect(() => {
    if (!monthPopoverOpen) return;
    const handleMouseDown = (e: MouseEvent) => {
      if (monthPopoverRef.current && !monthPopoverRef.current.contains(e.target as Node)) {
        setMonthPopoverOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMonthPopoverOpen(false);
    };
    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [monthPopoverOpen]);

  useEffect(() => {
    if (!initialFilter) return;
    setFyeFilter(normalizePresetFye(initialFilter.fye));
    setYaFilter((initialFilter.ya ?? '').trim());
    setSearch(initialFilter.search ?? '');
    setModuleFilter('');
    setJobTypeFilter('');
    setPicFilter('');
    setStatusFilter('');
    setAuditTypeFilter('');
    setFinalDeadlineFilter(initialFilter.overdueOnly ? 'OVERDUE' : '');
    setDeadlineMonthFilter('');
    setAssignedToMeOnly(Boolean(initialFilter.assignedToMe));
    setOpenOnly(Boolean(initialFilter.openOnly));
    setDueThisWeekOnly(Boolean(initialFilter.dueThisWeek));
    setDueTodayOnly(Boolean(initialFilter.dueTodayOnly));
  }, [initialFilter?.nonce]);

  // Reset Individual sub-tab when switching module views
  useEffect(() => {
    setIndividualSubTab('annual');
  }, [mode]);

  // Reset pagination when filters or mode change
  useEffect(() => {
    setPage(1);
  }, [
    mode,
    individualSubTab,
    search,
    moduleFilter,
    jobTypeFilter,
    yaFilter,
    fyeFilter,
    picFilter,
    statusFilter,
    auditTypeFilter,
    finalDeadlineFilter,
    deadlineMonthFilter,
    assignedToMeOnly,
    openOnly,
    dueThisWeekOnly,
    dueTodayOnly,
  ]);

  const scopedJobs = useMemo(() => jobs.filter((j) => matchesJobView(j, mode)), [jobs, mode]);

  const individualSubTabCounts = useMemo(() => {
    if (mode !== 'Individual') {
      return { annual: 0, cp500: 0, all: 0 };
    }
    let annual = 0;
    let cp500 = 0;
    for (const j of scopedJobs) {
      if (isIndividualCp500Job(j)) cp500 += 1;
      else annual += 1;
    }
    return { annual, cp500, all: scopedJobs.length };
  }, [scopedJobs, mode]);

  const tabScopedJobs = useMemo(() => {
    if (mode !== 'Individual' || individualSubTab === 'all') return scopedJobs;
    if (individualSubTab === 'cp500') {
      return scopedJobs.filter((j) => isIndividualCp500Job(j));
    }
    return scopedJobs.filter((j) => !isIndividualCp500Job(j));
  }, [scopedJobs, mode, individualSubTab]);

  // Normalized client lookup by doc ID or normalized Client ID ("C 233" === "C233")
  const clientLookup = useMemo(() => buildClientLookupMap(clients), [clients]);

  // Fast job history lookup grouped by jobId (already sorted newest-first from DataContext)
  const historyByJobId = useMemo(() => {
    const map = new Map<string, JobHistoryEntry[]>();
    for (const entry of history) {
      const list = map.get(entry.jobId);
      if (list) {
        list.push(entry);
      } else {
        map.set(entry.jobId, [entry]);
      }
    }
    return map;
  }, [history]);

  // Fast Work Done status lookup by jobId / jobCode
  const workDoneStatusByJobKey = useMemo(() => {
    const map = new Map<string, string>();
    for (const wd of workDoneRecords) {
      if (wd.jobId && wd.workDoneStatus) {
        map.set(wd.jobId.trim().toLowerCase(), wd.workDoneStatus);
      }
    }
    return map;
  }, [workDoneRecords]);

  const distinctYAs = useMemo(() => {
    const set = new Set<string>(
      scopedJobs.map((j) => (j.ya || '').trim()).filter(Boolean)
    );
    if (yaFilter) set.add(yaFilter.trim());
    return Array.from(set).sort().reverse();
  }, [scopedJobs, yaFilter]);

  const distinctPics = useMemo(
    () => Array.from(new Set(scopedJobs.map((j) => j.taxPic).filter(Boolean) as string[])).sort(),
    [scopedJobs]
  );

  const distinctStatuses = useMemo(() => {
    const fromSettings = getSettingsByGroup('JOB_STATUS').map((s) => s.displayName);
    const fromJobs = scopedJobs.map((j) => j.status).filter(Boolean);
    const merged = Array.from(
      new Set([
        ...fromJobs,
        ...(isCorporateView ? ['Pending MITRS', 'Completed'] : []),
        ...fromSettings,
      ])
    );
    return merged.sort();
  }, [scopedJobs, getSettingsByGroup, isCorporateView]);

  const distinctFyeMonths = useMemo(() => {
    const monthSet = new Set<number>();
    for (const j of scopedJobs) {
      const m = extractFyeMonth(resolveJobDisplayFye(j, clientLookup));
      if (m !== null) monthSet.add(m);
    }
    if (fyeFilter) {
      const fm = extractFyeMonth(fyeFilter);
      if (fm !== null) monthSet.add(fm);
    }
    const sorted = Array.from(monthSet).sort((a, b) => a - b);
    if (sorted.length === 0) {
      return FYE_MONTHS.map((m) => Number(m));
    }
    return sorted;
  }, [scopedJobs, clientLookup, fyeFilter]);

  const auditTypeFilterOptions = useMemo(() => {
    const fromSettings = getSettingsByGroup('AUDIT TYPE').map((s) => s.displayName.trim()).filter(Boolean);
    const fromJobs = scopedJobs.map((j) => (j.auditType || '').trim()).filter(Boolean);
    const seen = new Set<string>();
    const ordered: string[] = [];
    for (const item of [...AUDIT_TYPE_OPTIONS, ...fromSettings, ...fromJobs]) {
      const key = item.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        ordered.push(item);
      }
    }
    return ordered;
  }, [scopedJobs, getSettingsByGroup]);

  const { deadlineMonthCounts, availableDeadlineYears } = useMemo(() => {
    const counts = new Map<string, number>();
    const years = new Set<string>(['2026']);
    for (const j of scopedJobs) {
      const displayFye = resolveJobDisplayFye(j, clientLookup);
      const analysis = analyzeJobDeadlines(displayFye && !j.fye ? { ...j, fye: displayFye } : j);
      const d = analysis.finalApplicableDeadline || j.finalApplicableDeadline || j.dueDate || '';
      if (isIsoDateString(d)) {
        const ym = d.slice(0, 7);
        counts.set(ym, (counts.get(ym) ?? 0) + 1);
        years.add(d.slice(0, 4));
      }
    }
    return {
      deadlineMonthCounts: counts,
      availableDeadlineYears: Array.from(years).sort(),
    };
  }, [scopedJobs, clientLookup]);

  const todayStr = new Date().toISOString().slice(0, 10);
  const in30DaysStr = addCalendarDays(todayStr, 30);
  const thisMonthStr = todayStr.slice(0, 7);
  const { weekStartIso, weekEndIso } = useMemo(() => getCurrentWeekRangeIso(new Date()), []);
  const myStaffMatchKeys = useMemo(
    () =>
      buildLoggedInStaffMatchKeys({
        staffId: staffProfile?.staffId,
        staffName: staffProfile?.staffName,
        email: staffProfile?.email,
        userEmail: user?.email,
        displayName: user?.displayName,
      }),
    [staffProfile?.staffId, staffProfile?.staffName, staffProfile?.email, user?.email, user?.displayName]
  );

  const filteredJobs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tabScopedJobs.filter((j) => {
      if (mode === 'ALL' && moduleFilter && j.module !== moduleFilter) return false;
      if (jobTypeFilter && (j.jobType || j.formType) !== jobTypeFilter) return false;
      if (yaFilter && (j.ya || '').trim() !== yaFilter.trim()) return false;
      const displayFye = resolveJobDisplayFye(j, clientLookup);
      if (fyeFilter) {
        const jobFyeNum = extractFyeMonth(displayFye);
        const filterFyeNum = extractFyeMonth(fyeFilter);
        if (jobFyeNum !== filterFyeNum) return false;
      }
      if (picFilter && j.taxPic !== picFilter) return false;
      if (statusFilter && j.status !== statusFilter) return false;
      if (assignedToMeOnly && !isJobAssignedToLoggedInStaff(j, myStaffMatchKeys)) return false;
      if (openOnly && !isJobOpenForWork(j)) return false;
      if (dueThisWeekOnly && !isJobDueThisWeek(j, weekStartIso, weekEndIso)) return false;
      if (dueTodayOnly) {
        const effDl = getEffectiveJobDeadline(j);
        if (!effDl || effDl !== todayStr) return false;
      }
      if (auditTypeFilter) {
        const at = (j.auditType || '').trim();
        if (auditTypeFilter === '__BLANK__') {
          if (at !== '') return false;
        } else if (at.toLowerCase() !== auditTypeFilter.toLowerCase()) {
          return false;
        }
      }

      if (finalDeadlineFilter || deadlineMonthFilter) {
        const analysis = analyzeJobDeadlines(displayFye && !j.fye ? { ...j, fye: displayFye } : j);
        const effDate = analysis.finalApplicableDeadline || j.finalApplicableDeadline || j.dueDate || '';
        const shortRule = getShortDeadlineRule(analysis.winningRule);
        const isClosed =
          j.status === 'Completed' ||
          j.status === 'Paid (FPX / ByrHASiL)' ||
          j.status === 'Closed / Resolved';

        if (finalDeadlineFilter === 'OVERDUE') {
          if (getOverdueDays(effDate, j.status, todayStr) <= 0) return false;
        } else if (finalDeadlineFilter === 'DUE_30') {
          if (!effDate || effDate < todayStr || effDate > in30DaysStr || isClosed) return false;
        } else if (finalDeadlineFilter === 'THIS_MONTH') {
          if (!effDate || !effDate.startsWith(thisMonthStr)) return false;
        } else if (finalDeadlineFilter === 'NORMAL') {
          if (shortRule !== 'Normal') return false;
        } else if (finalDeadlineFilter === 'EOT_1') {
          if (shortRule !== '1st EOT') return false;
        } else if (finalDeadlineFilter === 'EOT_2') {
          if (shortRule !== '2nd EOT') return false;
        } else if (finalDeadlineFilter === 'EOT_3') {
          if (shortRule !== '3rd EOT') return false;
        }

        if (deadlineMonthFilter) {
          if (deadlineMonthFilter.startsWith('ALL-')) {
            const targetMonth = deadlineMonthFilter.slice(4);
            if (!isIsoDateString(effDate) || effDate.slice(5, 7) !== targetMonth) return false;
          } else if (!effDate.startsWith(deadlineMonthFilter)) {
            return false;
          }
        }
      }

      if (q) {
        const clientRec = findMatchedClient(j, clientLookup);
        const hay = [
          j.jobCode,
          j.jobType,
          j.ya,
          j.yaSequence,
          j.clientId,
          j.clientName,
          j.groupId || clientRec?.groupId,
          displayFye,
          j.taxPic,
          j.previousPic,
          j.reviewer,
          j.auditType,
          j.auditor || clientRec?.auditor,
          j.accountPic || clientRec?.accountPic || clientRec?.account,
          j.smeStatus || clientRec?.smeStatus,
          clientRec?.eNumber,
          j.serviceDescription,
          j.actionNotes,
          j.remarks,
          j.formType,
          j.formCSubmissionReference,
          j.mitrsSubmissionReference,
          j.submissionReference,
          j.letterRefNo,
          j.receiptNo,
          j.eFilingAckNo,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    tabScopedJobs,
    mode,
    moduleFilter,
    jobTypeFilter,
    yaFilter,
    fyeFilter,
    picFilter,
    statusFilter,
    auditTypeFilter,
    finalDeadlineFilter,
    deadlineMonthFilter,
    assignedToMeOnly,
    openOnly,
    dueThisWeekOnly,
    dueTodayOnly,
    myStaffMatchKeys,
    weekStartIso,
    weekEndIso,
    search,
    todayStr,
    in30DaysStr,
    thisMonthStr,
    clientLookup,
  ]);

  const getChecklistSummary = (j: TaxJob) => {
    const list = j.complianceChecklist || [];
    if (list.length === 0) return '0/7';
    const done = list.filter((x) => x.status === 'Completed').length;
    return `${done}/${list.length}`;
  };

  const resolveAuditor = (j: TaxJob) => {
    if (j.auditor && j.auditor.trim()) return j.auditor.trim();
    const clientRec = findMatchedClient(j, clientLookup);
    return clientRec?.auditor || '';
  };

  const resolveAccountPic = (j: TaxJob) => {
    if (j.accountPic && j.accountPic.trim()) return j.accountPic.trim();
    const clientRec = findMatchedClient(j, clientLookup);
    return (clientRec?.accountPic || clientRec?.account || '').trim();
  };

  const resolveSmeStatus = (j: TaxJob) => {
    if (j.smeStatus && j.smeStatus.trim()) return j.smeStatus.trim();
    const clientRec = findMatchedClient(j, clientLookup);
    return (clientRec?.smeStatus || '').trim();
  };

  const resolveGroupId = (j: TaxJob) => {
    if (j.groupId && j.groupId.trim()) return j.groupId.trim();
    const clientRec = findMatchedClient(j, clientLookup);
    return (clientRec?.groupId || '').trim();
  };

  const resolveYaSequence = (j: TaxJob) => {
    if (j.yaSequence && j.yaSequence.trim()) return j.yaSequence.trim();
    const clientRec = findMatchedClient(j, clientLookup);
    const yaNum = Number(String(j.ya || '').replace(/\D+/g, ''));
    if (!clientRec || !Number.isFinite(yaNum) || yaNum < 1990) return '';
    const firstNum = Number(String(clientRec.firstYA || clientRec.firstYa || '').replace(/\D+/g, ''));
    const secondNum = Number(String(clientRec.secondYa || '').replace(/\D+/g, ''));
    if (firstNum >= 1990 && yaNum === firstNum) return '1st';
    if (secondNum >= 1990 && yaNum === secondNum) return '2nd';
    if (firstNum >= 1990 && yaNum === firstNum + 1) return '2nd';
    return '';
  };

  const resolveWorkDoneStatus = (j: TaxJob) => {
    const byId = workDoneStatusByJobKey.get((j.id || '').trim().toLowerCase());
    if (byId) return byId;
    const byCode = workDoneStatusByJobKey.get((j.jobCode || '').trim().toLowerCase());
    if (byCode) return byCode;
    return j.billingStatus || 'Unbilled WIP';
  };

  const resolveENumber = (j: TaxJob) => {
    const clientRec = findMatchedClient(j, clientLookup);
    return (clientRec?.eNumber || '').trim();
  };

  const resolveServiceDescription = (j: TaxJob) => {
    const desc = (j.serviceDescription || '').trim();
    const jt = (j.jobType || j.formType || '').trim();
    if (desc && jt && desc.toLowerCase() !== jt.toLowerCase()) {
      return `${jt} — ${desc}`;
    }
    return desc || jt || '';
  };

  const jobValueGetters = useMemo(
    () => ({
      jobCode: (j: TaxJob) => j.jobCode,
      module: (j: TaxJob) => j.module,
      jobType: (j: TaxJob) => j.jobType || j.formType || '',
      clientId: (j: TaxJob) => j.clientId,
      clientName: (j: TaxJob) => j.clientName,
      groupId: (j: TaxJob) => resolveGroupId(j),
      ya: (j: TaxJob) => {
        const seq = resolveYaSequence(j);
        return seq ? `${j.ya ?? ''} (${seq})`.trim() : j.ya ?? '';
      },
      yaSequence: (j: TaxJob) => resolveYaSequence(j),
      fye: (j: TaxJob) => {
        const displayFye = resolveJobDisplayFye(j, clientLookup);
        return formatFyeTwoDigit(displayFye) || (displayFye ? displayFye : '-');
      },
      taxPic: (j: TaxJob) => j.taxPic ?? '',
      accountPic: (j: TaxJob) => resolveAccountPic(j),
      reviewer: (j: TaxJob) => j.reviewer ?? '',
      smeStatus: (j: TaxJob) => resolveSmeStatus(j),
      status: (j: TaxJob) => j.status ?? '',
      priority: (j: TaxJob) => j.priority ?? '',
      internalDeadline: (j: TaxJob) => formatDateDDMMYYYY(j.internalDeadline),
      originalStatutoryDeadline: (j: TaxJob) => formatDateDDMMYYYY(j.originalStatutoryDeadline),
      formCDueDate: (j: TaxJob) => formatDateDDMMYYYY(j.formCDueDate || j.lhdnEot1),
      lhdnEot1: (j: TaxJob) => formatDateDDMMYYYY(j.lhdnEot1 || j.formCDueDate),
      finalApplicableDeadline: (j: TaxJob) => {
        const displayFye = resolveJobDisplayFye(j, clientLookup);
        const analysis = analyzeJobDeadlines(displayFye && !j.fye ? { ...j, fye: displayFye } : j);
        const eff = analysis.finalApplicableDeadline || j.finalApplicableDeadline || j.dueDate || '';
        return eff ? formatDateDDMMYYYY(eff) : '';
      },
      ssmEot: (j: TaxJob) => {
        const latest = getLatestSsmEot(j);
        return latest.date ? formatDateDDMMYYYY(latest.date) : '';
      },
      formC: (j: TaxJob) =>
        (j.formCStatus || '').trim().toLowerCase() === 'submitted'
          ? 'Submitted'
          : j.formCStatus || '',
      mitrs: (j: TaxJob) =>
        (j.mitrsStatus || '').trim().toLowerCase() === 'submitted'
          ? 'Submitted'
          : j.mitrsStatus || '',
      mitrsDueDate: (j: TaxJob) => {
        const displayFye = resolveJobDisplayFye(j, clientLookup);
        const analysis = analyzeJobDeadlines(displayFye && !j.fye ? { ...j, fye: displayFye } : j);
        const d = j.mitrsDueDate || analysis.mitrsApplicableDeadline || '';
        return d ? formatDateDDMMYYYY(d) : '';
      },
      auditType: (j: TaxJob) => j.auditType ?? '',
      auditor: (j: TaxJob) => resolveAuditor(j),
      workDoneStatus: (j: TaxJob) => resolveWorkDoneStatus(j),
      formCStatus: (j: TaxJob) => j.formCStatus ?? '',
      mitrsStatus: (j: TaxJob) => j.mitrsStatus ?? '',
      formEStatus: (j: TaxJob) => j.formEStatus ?? '',
      cp8dStatus: (j: TaxJob) => j.cp8dStatus ?? '',
      formEaStatus: (j: TaxJob) => j.formEaStatus ?? '',
      accountsStatus: (j: TaxJob) => j.accountsStatus ?? '',
      auditBookInDate: (j: TaxJob) => formatDateDDMMYYYY(j.auditBookInDate),
      auditReportReceivedDate: (j: TaxJob) => formatDateDDMMYYYY(j.auditReportReceivedDate),
      dateDocumentsReceived: (j: TaxJob) => formatDateDDMMYYYY(j.dateDocumentsReceived),
      submissionStatus: (j: TaxJob) => j.submissionStatus ?? '',
      submissionReference: (j: TaxJob) => j.submissionReference ?? '',
      submissionDate: (j: TaxJob) => formatDateDDMMYYYY(j.submissionDate),
      personNo: (j: TaxJob) => j.personNo ?? '',
      totalTax: (j: TaxJob) => j.totalTax ?? 0,
      cp204Payment: (j: TaxJob) => j.cp204Payment ?? 0,
      underEstimatePenalty: (j: TaxJob) => j.underEstimatePenalty ?? 0,
      finalTaxPayable: (j: TaxJob) => j.finalTaxPayable ?? j.taxPayable ?? 0,
      checklistProgress: (j: TaxJob) => getChecklistSummary(j),
      dueDate: (j: TaxJob) => formatDateDDMMYYYY(j.dueDate),
      feeAmount: (j: TaxJob) => j.feeAmount ?? 0,
      billingStatus: (j: TaxJob) => resolveWorkDoneStatus(j),
      cp204Estimate: (j: TaxJob) => j.cp204Estimate ?? 0,
      cp204Revised6th: (j: TaxJob) => j.cp204Revised6th ?? 0,
      cp204Revised9th: (j: TaxJob) => j.cp204Revised9th ?? 0,
      cp204Revised11th: (j: TaxJob) => j.cp204Revised11th ?? 0,
      cp204InstallmentStart: (j: TaxJob) => j.cp204InstallmentStart ?? '',
      paymentType: (j: TaxJob) => j.paymentType ?? '',
      installmentNo: (j: TaxJob) => j.installmentNo ?? '',
      amountDue: (j: TaxJob) => j.amountDue ?? 0,
      amountPaid: (j: TaxJob) => j.amountPaid ?? 0,
      paymentDate: (j: TaxJob) => formatDateDDMMYYYY(j.paymentDate),
      receiptNo: (j: TaxJob) => j.receiptNo ?? '',
      correspondenceType: (j: TaxJob) => j.correspondenceType ?? '',
      letterRefNo: (j: TaxJob) => j.letterRefNo ?? '',
      letterDate: (j: TaxJob) => formatDateDDMMYYYY(j.letterDate),
      responseDueDate: (j: TaxJob) => formatDateDDMMYYYY(j.responseDueDate),
      responseSentDate: (j: TaxJob) => formatDateDDMMYYYY(j.responseSentDate),
      remarks: (j: TaxJob) => j.remarks ?? '',
      eNumber: (j: TaxJob) => resolveENumber(j),
      submission: (j: TaxJob) => {
        const st = (j.submissionStatus || '').trim();
        const dt = formatDateDDMMYYYY(j.submissionDate);
        return dt !== '—' ? `${dt}${st ? ` (${st})` : ''}` : st || '';
      },
      formESubmission: (j: TaxJob) => {
        const st = (j.formEStatus || '').trim();
        const dt = formatDateDDMMYYYY(j.submissionDate);
        return dt !== '—' ? `${dt}${st ? ` (${st})` : ''}` : st || '';
      },
      cp8dEaStatus: (j: TaxJob) =>
        `CP8D: ${j.cp8dStatus || 'Pending'} / EA: ${j.formEaStatus || 'Pending'}`,
      serviceDescription: (j: TaxJob) => resolveServiceDescription(j),
      completedDate: (j: TaxJob) => formatDateDDMMYYYY(j.completedDate || j.submissionDate),
      finalTaxPayableDate: (j: TaxJob) => formatDateDDMMYYYY(j.finalTaxPayableDate),
      taxPaymentDate: (j: TaxJob) => formatDateDDMMYYYY(j.taxPaymentDate),
    }),
    [isCorporateView, clientLookup, workDoneStatusByJobKey] // eslint-disable-line react-hooks/exhaustive-deps
  );

  const excel = useExcelTableFilters(filteredJobs, jobValueGetters);
  const displayedJobs = excel.rows;

  // Clear column filters when switching job module views or receiving a navigation preset
  useEffect(() => {
    excel.resetColumnFilters();
  }, [mode, initialFilter?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setPage(1);
  }, [excel.columnFilters, excel.sortState]);

  const totalPages = Math.max(1, Math.ceil(displayedJobs.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const startIndex = (safePage - 1) * PAGE_SIZE;
  const paginatedJobs = useMemo(
    () => displayedJobs.slice(startIndex, startIndex + PAGE_SIZE),
    [displayedJobs, startIndex]
  );

  const showingStart = displayedJobs.length === 0 ? 0 : startIndex + 1;
  const showingEnd = Math.min(startIndex + PAGE_SIZE, displayedJobs.length);
  const summaryText =
    displayedJobs.length === 0
      ? 'Showing 0 of 0 job(s)'
      : `Showing ${showingStart}–${showingEnd} of ${displayedJobs.length.toLocaleString()} job(s)`;

  const orderedVisibleColumns = activeColumns;
  const activeCols = orderedVisibleColumns;
  const hasActiveFilters = Boolean(
    search ||
      moduleFilter ||
      jobTypeFilter ||
      yaFilter ||
      fyeFilter ||
      picFilter ||
      statusFilter ||
      auditTypeFilter ||
      finalDeadlineFilter ||
      deadlineMonthFilter ||
      assignedToMeOnly ||
      openOnly ||
      dueThisWeekOnly ||
      dueTodayOnly ||
      excel.hasActiveColumnFilters
  );

  const handleResetAllFilters = () => {
    setSearch('');
    setModuleFilter('');
    setJobTypeFilter('');
    setYaFilter('');
    setFyeFilter('');
    setPicFilter('');
    setStatusFilter('');
    setAuditTypeFilter('');
    setFinalDeadlineFilter('');
    setDeadlineMonthFilter('');
    setAssignedToMeOnly(false);
    setOpenOnly(false);
    setDueThisWeekOnly(false);
    setDueTodayOnly(false);
    excel.resetColumnFilters();
  };

  const activeFilterChips = useMemo<ActiveFilterChip[]>(() => {
    const chips: ActiveFilterChip[] = [];
    if (search.trim()) {
      chips.push({
        id: 'search',
        label: `Search: "${search.trim()}"`,
        onClear: () => setSearch(''),
      });
    }
    if (moduleFilter) {
      chips.push({
        id: 'module',
        label: `Module: ${moduleFilter}`,
        onClear: () => setModuleFilter(''),
      });
    }
    if (jobTypeFilter) {
      chips.push({
        id: 'jobType',
        label: `${mode === 'Individual' ? 'Form Type' : 'Job Type'}: ${jobTypeFilter}`,
        onClear: () => setJobTypeFilter(''),
      });
    }
    if (yaFilter) {
      chips.push({
        id: 'ya',
        label: `YA: ${yaFilter}`,
        onClear: () => setYaFilter(''),
      });
    }
    if (fyeFilter) {
      chips.push({
        id: 'fye',
        label: `FYE: ${fyeFilter}`,
        onClear: () => setFyeFilter(''),
      });
    }
    if (picFilter) {
      chips.push({
        id: 'pic',
        label: `PIC: ${picFilter}`,
        onClear: () => setPicFilter(''),
      });
    }
    if (statusFilter) {
      chips.push({
        id: 'status',
        label: `Status: ${statusFilter}`,
        onClear: () => setStatusFilter(''),
      });
    }
    if (auditTypeFilter) {
      chips.push({
        id: 'auditType',
        label: `Audit Type: ${auditTypeFilter === '__BLANK__' ? 'Blank / Unset' : auditTypeFilter}`,
        onClear: () => setAuditTypeFilter(''),
      });
    }
    if (finalDeadlineFilter) {
      const deadlineLabelMap: Record<string, string> = {
        OVERDUE: 'Overdue',
        DUE_30: 'Due within 30 Days',
        THIS_MONTH: 'Due This Month',
        NORMAL: 'Normal',
        EOT_1: '1st EOT',
        EOT_2: '2nd EOT',
        EOT_3: '3rd EOT',
      };
      chips.push({
        id: 'finalDeadline',
        label: `Final Deadline: ${deadlineLabelMap[finalDeadlineFilter] || finalDeadlineFilter}`,
        tone: finalDeadlineFilter === 'OVERDUE' ? 'rose' : 'teal',
        onClear: () => setFinalDeadlineFilter(''),
      });
    }
    if (deadlineMonthFilter) {
      chips.push({
        id: 'deadlineMonth',
        label: `Deadline Month: ${formatMonthYearLabel(deadlineMonthFilter)}`,
        onClear: () => setDeadlineMonthFilter(''),
      });
    }
    if (assignedToMeOnly) {
      chips.push({
        id: 'assignedToMeOnly',
        label: `PIC / Reviewer = ${staffProfile?.staffId || staffProfile?.staffName || 'Me'}`,
        onClear: () => setAssignedToMeOnly(false),
      });
    }
    if (openOnly) {
      chips.push({
        id: 'openOnly',
        label: 'Status ≠ Completed',
        onClear: () => setOpenOnly(false),
      });
    }
    if (dueThisWeekOnly) {
      chips.push({
        id: 'dueThisWeekOnly',
        label: `Due This Week (${formatDateDDMMYYYY(weekStartIso)} – ${formatDateDDMMYYYY(weekEndIso)})`,
        onClear: () => setDueThisWeekOnly(false),
      });
    }
    if (dueTodayOnly) {
      chips.push({
        id: 'dueTodayOnly',
        label: `Due Today (${formatDateDDMMYYYY(todayStr)})`,
        tone: 'amber',
        onClear: () => setDueTodayOnly(false),
      });
    }
    chips.push(
      ...buildExcelColumnFilterChips(
        excel.columnFilters,
        excel.setColumnFilter,
        orderedColumns,
        excel.sortState,
        excel.setColumnSort
      )
    );
    return chips;
  }, [
    search,
    moduleFilter,
    jobTypeFilter,
    mode,
    yaFilter,
    fyeFilter,
    picFilter,
    statusFilter,
    auditTypeFilter,
    finalDeadlineFilter,
    deadlineMonthFilter,
    assignedToMeOnly,
    openOnly,
    dueThisWeekOnly,
    dueTodayOnly,
    staffProfile?.staffId,
    staffProfile?.staffName,
    weekStartIso,
    weekEndIso,
    todayStr,
    excel.columnFilters,
    excel.setColumnFilter,
    excel.sortState,
    excel.setColumnSort,
    orderedColumns,
  ]);

  const statusBadgeGroup =
    mode === 'CP204'
      ? 'CP204_STATUS'
      : mode === 'Tax Payment Monitor'
      ? 'PAYMENT_STATUS'
      : mode === 'Correspondence'
      ? 'CORRESPONDENCE_STATUS'
      : 'JOB_STATUS';

  const openJobModal = (jobToOpen: TaxJob | null, initialTab: JobModalTab = 'basic') => {
    setEditingJob(jobToOpen);
    setModalInitialTab(initialTab);
    setModalOpen(true);
  };

  const handleBatchRecomputeDeadlines = async () => {
    if (isReadOnly || recomputingBatch) return;
    setRecomputingBatch(true);
    try {
      const updates: Array<{
        id: string;
        data: ReturnType<typeof recomputeJobDeadlinesAndStatus>['payload'];
        auditRemark: string;
      }> = [];
      let fyeBackfilledCount = 0;
      let auditTypeBackfilledCount = 0;
      let deadlinesRecalcCount = 0;
      let markedCompletedCount = 0;

      for (const j of scopedJobs) {
        const res = recomputeJobDeadlinesAndStatus(j, clientLookup);
        if (res.changed) {
          updates.push({
            id: j.id,
            data: res.payload,
            auditRemark: res.auditRemark,
          });
          if (res.fyeBackfilled) fyeBackfilledCount += 1;
          if (res.auditTypeBackfilled) auditTypeBackfilledCount += 1;
          if (res.deadlinesChanged) deadlinesRecalcCount += 1;
          if (res.markedCompleted) markedCompletedCount += 1;
        }
      }

      if (updates.length === 0) {
        showToast(
          'All jobs already have up-to-date FYEs, Audit Types, deadlines, and statuses.',
          'info',
          3500
        );
        return;
      }

      const { updatedCount } = await batchUpdateJobs(updates);
      const parts = [
        fyeBackfilledCount > 0 ? `${fyeBackfilledCount} FYE backfilled` : '',
        auditTypeBackfilledCount > 0 ? `${auditTypeBackfilledCount} Audit Type backfilled` : '',
        deadlinesRecalcCount > 0 ? `${deadlinesRecalcCount} deadlines updated` : '',
        markedCompletedCount > 0 ? `${markedCompletedCount} marked Completed` : '',
      ].filter(Boolean);

      showToast(
        `Re-computed ${updatedCount} job(s)${parts.length > 0 ? ` (${parts.join(', ')})` : ''}.`,
        'success',
        4500
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Batch recompute failed.';
      showToast(msg, 'error', 5000);
    } finally {
      setRecomputingBatch(false);
    }
  };

  const buildExportRows = (format: 'excel' | 'pdf') =>
    displayedJobs.map((j) => {
      const displayFye = resolveJobDisplayFye(j, clientLookup);
      const analysis = analyzeJobDeadlines(displayFye && !j.fye ? { ...j, fye: displayFye } : j);
      const effDeadline =
        analysis.finalApplicableDeadline || j.finalApplicableDeadline || j.dueDate || '';
      const stageBadge = getDeadlineStageBadge(analysis.winningRule);
      const overdueDays = getOverdueDays(effDeadline, j.status, todayStr);
      const overdueLabel = formatOverdueLabel(overdueDays);
      const latestSsm = getLatestSsmEot(j);
      const fyeMonth = extractFyeMonth(displayFye);
      const statusEffDate = getStatusEffectiveDate(j, historyByJobId.get(j.id));
      const formCStatusText = (j.formCStatus || '').trim();
      const mitrsStatusText = (j.mitrsStatus || '').trim();
      const formCDateText = formatDateDDMMYYYY(j.formCSubmissionDate);
      const mitrsDateText = formatDateDDMMYYYY(j.mitrsSubmissionDate);
      const mitrsDue = j.mitrsDueDate || analysis.mitrsApplicableDeadline || '';

      const stackedJoin = (parts: string[]) =>
        parts.filter(Boolean).join(format === 'pdf' ? '\n' : ' · ');

      const resolvedSeq = resolveYaSequence(j);
      const yaCell =
        format === 'pdf'
          ? stackedJoin([j.ya ?? '', resolvedSeq])
          : resolvedSeq
          ? `${j.ya ?? ''} (${resolvedSeq})`.trim()
          : j.ya ?? '';

      const finalDeadlineCell = effDeadline
        ? format === 'pdf'
          ? stackedJoin([
              formatDateDDMMYYYY(effDeadline),
              stageBadge || '',
              overdueLabel,
            ])
          : `${formatDateDDMMYYYY(effDeadline)}${
              stageBadge || overdueLabel
                ? ` (${[stageBadge, overdueLabel].filter(Boolean).join(', ')})`
                : ''
            }`
        : '—';

      const ssmEotCell = latestSsm.date
        ? format === 'pdf'
          ? stackedJoin([formatDateDDMMYYYY(latestSsm.date), latestSsm.label || ''])
          : `${formatDateDDMMYYYY(latestSsm.date)}${latestSsm.label ? ` (${latestSsm.label})` : ''}`
        : '—';

      const statusCell =
        format === 'pdf'
          ? stackedJoin([j.status || '', statusEffDate && statusEffDate !== '—' ? statusEffDate : ''])
          : statusEffDate && statusEffDate !== '—'
          ? `${j.status} (${statusEffDate})`
          : j.status;

      const formCCell =
        format === 'pdf'
          ? stackedJoin([formCDateText !== '—' ? formCDateText : '', formCStatusText]) || '—'
          : formCDateText !== '—'
          ? `${formCDateText}${formCStatusText ? ` (${formCStatusText})` : ''}`
          : formCStatusText || '—';

      const mitrsCell =
        format === 'pdf'
          ? stackedJoin([mitrsDateText !== '—' ? mitrsDateText : '', mitrsStatusText]) || '—'
          : mitrsDateText !== '—'
          ? `${mitrsDateText}${mitrsStatusText ? ` (${mitrsStatusText})` : ''}`
          : mitrsStatusText || '—';

      return {
        jobCode: j.jobCode,
        module: j.module,
        jobType: j.jobType || j.formType || '',
        clientId: j.clientId,
        clientName: j.clientName,
        groupId: resolveGroupId(j),
        ya: yaCell,
        yaSequence: resolvedSeq || '—',
        fye: formatFyeTwoDigit(displayFye) || displayFye || '-',
        taxPic: j.taxPic ?? '',
        accountPic: resolveAccountPic(j) || '—',
        reviewer: j.reviewer ?? '',
        smeStatus: resolveSmeStatus(j) || '—',
        status: statusCell,
        priority: j.priority ?? '',
        internalDeadline: formatDateDDMMYYYY(j.internalDeadline),
        originalStatutoryDeadline: formatDateDDMMYYYY(j.originalStatutoryDeadline),
        formCDueDate: formatDateDDMMYYYY(j.formCDueDate || j.lhdnEot1),
        lhdnEot1: formatDateDDMMYYYY(j.lhdnEot1 || j.formCDueDate),
        finalApplicableDeadline: finalDeadlineCell,
        ssmEot: ssmEotCell,
        formC: formCCell,
        mitrs: mitrsCell,
        mitrsDueDate: formatDateDDMMYYYY(mitrsDue),
        auditType: j.auditType ?? '',
        auditor: resolveAuditor(j),
        workDoneStatus: resolveWorkDoneStatus(j),
        formCStatus: j.formCStatus ?? '',
        mitrsStatus: j.mitrsStatus ?? '',
        formEStatus: j.formEStatus ?? '',
        cp8dStatus: j.cp8dStatus ?? '',
        formEaStatus: j.formEaStatus ?? '',
        accountsStatus: j.accountsStatus ?? '',
        auditBookInDate: formatDateDDMMYYYY(j.auditBookInDate),
        auditReportReceivedDate: formatDateDDMMYYYY(j.auditReportReceivedDate),
        dateDocumentsReceived: formatDateDDMMYYYY(j.dateDocumentsReceived),
        submissionStatus: j.submissionStatus ?? '',
        submissionReference: j.submissionReference ?? '',
        submissionDate: formatDateDDMMYYYY(j.submissionDate),
        personNo: j.personNo ?? '',
        totalTax: j.totalTax ?? 0,
        cp204Payment: j.cp204Payment ?? 0,
        underEstimatePenalty: j.underEstimatePenalty ?? 0,
        finalTaxPayable: j.finalTaxPayable ?? j.taxPayable ?? 0,
        checklistProgress: getChecklistSummary(j),
        dueDate: formatDateDDMMYYYY(j.dueDate),
        feeAmount: j.feeAmount ?? 0,
        billingStatus: resolveWorkDoneStatus(j),
        cp204Estimate: j.cp204Estimate ?? 0,
        cp204Revised6th: j.cp204Revised6th ?? 0,
        cp204Revised9th: j.cp204Revised9th ?? 0,
        cp204Revised11th: j.cp204Revised11th ?? 0,
        cp204InstallmentStart: j.cp204InstallmentStart ?? '',
        paymentType: j.paymentType ?? '',
        installmentNo: j.installmentNo ?? '',
        amountDue: j.amountDue ?? 0,
        amountPaid: j.amountPaid ?? 0,
        paymentDate: formatDateDDMMYYYY(j.paymentDate),
        receiptNo: j.receiptNo ?? '',
        correspondenceType: j.correspondenceType ?? '',
        letterRefNo: j.letterRefNo ?? '',
        letterDate: formatDateDDMMYYYY(j.letterDate),
        responseDueDate: formatDateDDMMYYYY(j.responseDueDate),
        responseSentDate: formatDateDDMMYYYY(j.responseSentDate),
        remarks: j.remarks ?? '',
        eNumber: resolveENumber(j) || '—',
        submission: (() => {
          const st = (j.submissionStatus || '').trim();
          const dt = formatDateDDMMYYYY(j.submissionDate);
          if (format === 'pdf') return stackedJoin([dt !== '—' ? dt : '', st]) || '—';
          return dt !== '—' ? `${dt}${st ? ` (${st})` : ''}` : st || '—';
        })(),
        formESubmission: (() => {
          const st = (j.formEStatus || '').trim();
          const dt = formatDateDDMMYYYY(j.submissionDate);
          if (format === 'pdf') return stackedJoin([dt !== '—' ? dt : '', st]) || '—';
          return dt !== '—' ? `${dt}${st ? ` (${st})` : ''}` : st || '—';
        })(),
        cp8dEaStatus: `CP8D: ${j.cp8dStatus || 'Pending'} · EA: ${j.formEaStatus || 'Pending'}`,
        serviceDescription: resolveServiceDescription(j) || '—',
        completedDate: formatDateDDMMYYYY(j.completedDate || j.submissionDate),
        finalTaxPayableDate: formatDateDDMMYYYY(j.finalTaxPayableDate),
        taxPaymentDate: j.taxPaymentDate
          ? `${formatDateDDMMYYYY(j.taxPaymentDate)}${
              j.taxPaymentStatus ? ` (${j.taxPaymentStatus})` : ''
            }`
          : j.taxPaymentStatus || '—',
      };
    });

  const title = mode === 'ALL' ? 'All Jobs' : mode;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="font-display font-bold text-lg text-slate-900">{title}</h2>
          <p className="text-xs text-slate-500">{MODULE_DESCRIPTIONS[mode]}</p>
        </div>

        {mode === 'Individual' && (
          <div className="inline-flex flex-wrap p-1 bg-slate-200/70 rounded-lg no-print">
            {(
              [
                { id: 'annual', label: 'Annual Returns', count: individualSubTabCounts.annual },
                { id: 'cp500', label: 'CP500 / CP502', count: individualSubTabCounts.cp500 },
                { id: 'all', label: 'All', count: individualSubTabCounts.all },
              ] as const
            ).map((sub) => (
              <button
                key={sub.id}
                type="button"
                onClick={() => {
                  setIndividualSubTab(sub.id);
                  setJobTypeFilter('');
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors inline-flex items-center gap-1.5 ${
                  individualSubTab === sub.id
                    ? 'bg-white text-teal-800 shadow-xs font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span>{sub.label}</span>
                <span
                  className={`font-mono text-[10px] px-1.5 py-0.5 rounded-full leading-none ${
                    individualSubTab === sub.id
                      ? 'bg-teal-50 text-teal-700'
                      : 'bg-slate-300/60 text-slate-600'
                  }`}
                >
                  {sub.count}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      <RegisterToolbar
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder={
          isCorporateView
            ? 'Search Client / YA / Job Type'
            : `Search ${title} by Client, YA, Job Type, Code, PIC, Ref No...`
        }
        hasActiveFilters={hasActiveFilters}
        onResetFilters={handleResetAllFilters}
        columns={orderedColumns}
        visibleColumns={visibleColumns}
        onToggleColumn={toggleColumn}
        onResetColumns={resetColumns}
        pinnedColumns={pinnedColumns}
        onTogglePin={togglePin}
        onMoveColumn={moveColumn}
        onReorderColumn={reorderColumn}
        recordCount={displayedJobs.length}
        totalCount={tabScopedJobs.length}
        summaryText={summaryText}
        onExportExcel={() =>
          exportToExcel(
            `TPMS_${title.replace(/\s+/g, '_')}_${todayStr}.xlsx`,
            title,
            activeCols,
            buildExportRows('excel')
          )
        }
        onPrint={() =>
          printTable(
            title,
            `${displayedJobs.length} compliance jobs`,
            activeCols,
            buildExportRows('pdf'),
            'landscape'
          )
        }
        onSavePdf={() =>
          exportTableToPdf(
            title,
            `${displayedJobs.length} compliance jobs`,
            activeCols,
            buildExportRows('pdf'),
            {
              orientation: 'landscape',
              fontSize: 7.5,
              styledPills: true,
              columnWidthHints: JOB_PDF_COLUMN_WEIGHTS,
              filename: `TPMS_${title.replace(/\s+/g, '_')}_${todayStr}.pdf`,
            }
          )
        }
        filters={
          <>
            {mode === 'ALL' && (
              <select
                value={moduleFilter}
                onChange={(e) => setModuleFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-700"
              >
                <option value="">All Modules</option>
                <option value="CP204">CP204</option>
                <option value="Corporate">Corporate</option>
                <option value="Individual">Individual</option>
                <option value="Ad Hoc">Ad Hoc</option>
                <option value="Form E">Form E</option>
                <option value="Tax Payment Monitor">Tax Payment Monitor</option>
                <option value="Correspondence">Correspondence</option>
              </select>
            )}
            {!isCorporateView && mode !== 'Form E' && (
              <select
                value={jobTypeFilter}
                onChange={(e) => setJobTypeFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-700"
              >
                <option value="">
                  {mode === 'Individual' ? 'All Form Types' : 'All Job Types'}
                </option>
                {(mode === 'Individual'
                  ? individualSubTab === 'cp500'
                    ? (['CP500', 'CP502'] as const)
                    : individualSubTab === 'annual'
                    ? (['Form BE', 'Form B', 'Form M', 'Form MT', 'Form TP', 'Form TF', 'Form P'] as const)
                    : ([
                        'Form BE',
                        'Form B',
                        'Form M',
                        'Form MT',
                        'Form TP',
                        'Form TF',
                        'Form P',
                        'CP500',
                        'CP502',
                      ] as const)
                  : mode === 'Ad Hoc'
                  ? ([
                      'ROS',
                      'Tax Audit',
                      'RPGT / CKHT',
                      'Tax Appeal',
                      'Tax Refund',
                      'Tax Residency',
                      'Other',
                    ] as const)
                  : JOB_TYPES
                ).map((jt) => (
                  <option key={jt} value={jt}>
                    {jt === 'Form TP'
                      ? 'Form TP (Trust Body)'
                      : jt === 'Form TF'
                      ? 'Form TF (Association / Pertubuhan)'
                      : jt === 'CP500'
                      ? 'CP500 (Bi-Monthly Instalment)'
                      : jt === 'CP502'
                      ? 'CP502 (Instalment Revision)'
                      : jt === 'ROS'
                      ? 'ROS (Annual Return)'
                      : jt}
                  </option>
                ))}
              </select>
            )}
            <select
              value={yaFilter}
              onChange={(e) => setYaFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-700 font-mono"
            >
              <option value="">All YAs</option>
              {distinctYAs.map((y) => (
                <option key={y} value={y}>
                  YA {y}
                </option>
              ))}
            </select>
            {!isNonCorporateJobView && (
              <select
                value={fyeFilter}
                onChange={(e) => setFyeFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-700 font-mono"
              >
                <option value="">All FYE</option>
                {distinctFyeMonths.map((m) => {
                  const padded = String(m).padStart(2, '0');
                  return (
                    <option key={padded} value={padded}>
                      FYE {m}
                    </option>
                  );
                })}
              </select>
            )}
            <select
              value={picFilter}
              onChange={(e) => setPicFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-700"
            >
              <option value="">All PICs</option>
              {distinctPics.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-700"
            >
              <option value="">All statuses</option>
              {distinctStatuses.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            {!isNonCorporateJobView && (
              <select
                value={auditTypeFilter}
                onChange={(e) => setAuditTypeFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-700"
              >
                <option value="">All Audit Types</option>
                {auditTypeFilterOptions.map((at) => (
                  <option key={at} value={at}>
                    {at}
                  </option>
                ))}
                <option value="__BLANK__">Blank / Unset</option>
              </select>
            )}
            <select
              value={finalDeadlineFilter}
              onChange={(e) => setFinalDeadlineFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-700"
            >
              <option value="">All Final Deadlines</option>
              <optgroup label="Deadline Window">
                <option value="OVERDUE">Overdue</option>
                <option value="DUE_30">Due within 30 Days</option>
                <option value="THIS_MONTH">Due This Month</option>
              </optgroup>
              {!isNonCorporateJobView && (
                <optgroup label="Extension Rule">
                  <option value="NORMAL">Normal</option>
                  <option value="EOT_1">1st EOT</option>
                  <option value="EOT_2">2nd EOT</option>
                  <option value="EOT_3">3rd EOT</option>
                </optgroup>
              )}
            </select>
            <div ref={monthPopoverRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setMonthPopoverOpen((prev) => {
                    const next = !prev;
                    if (next && deadlineMonthFilter) {
                      if (deadlineMonthFilter.startsWith('ALL-')) {
                        setMonthPickerYear('ALL');
                      } else if (/^\d{4}-\d{2}$/.test(deadlineMonthFilter)) {
                        setMonthPickerYear(deadlineMonthFilter.slice(0, 4));
                      }
                    }
                    return next;
                  });
                }}
                aria-haspopup="dialog"
                aria-expanded={monthPopoverOpen}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-md border whitespace-nowrap transition-colors ${
                  deadlineMonthFilter
                    ? 'bg-teal-50 text-teal-800 border-teal-300 font-medium'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <Calendar className="w-3.5 h-3.5 opacity-75" />
                <span>
                  {deadlineMonthFilter
                    ? formatMonthYearLabel(deadlineMonthFilter)
                    : 'All Months'}
                </span>
                {deadlineMonthFilter ? (
                  <span
                    role="button"
                    tabIndex={-1}
                    title="Clear deadline month filter"
                    onClick={(e) => {
                      e.stopPropagation();
                      setDeadlineMonthFilter('');
                    }}
                    className="ml-0.5 p-0.5 rounded hover:bg-teal-200/70 text-teal-700"
                  >
                    <X className="w-3 h-3" />
                  </span>
                ) : (
                  <ChevronDown className="w-3 h-3 opacity-60" />
                )}
              </button>

              {monthPopoverOpen && (
                <div className="absolute left-0 mt-1.5 w-64 p-3 bg-white border border-slate-200 rounded-lg shadow-lg z-40">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Deadline Month
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setDeadlineMonthFilter('');
                        setMonthPopoverOpen(false);
                      }}
                      disabled={!deadlineMonthFilter}
                      className="text-[11px] font-medium text-teal-700 hover:text-teal-900 hover:underline disabled:text-slate-300 disabled:no-underline disabled:cursor-default"
                    >
                      Clear
                    </button>
                  </div>

                  {/* Year selector pills */}
                  <div className="flex flex-wrap items-center gap-1 pb-2 mb-2 border-b border-slate-100">
                    <button
                      type="button"
                      onClick={() => setMonthPickerYear('ALL')}
                      className={`px-2 py-0.5 text-[11px] rounded border transition-colors ${
                        monthPickerYear === 'ALL'
                          ? 'bg-teal-700 text-white border-teal-700 font-semibold'
                          : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      All
                    </button>
                    {availableDeadlineYears.map((yr) => (
                      <button
                        key={yr}
                        type="button"
                        onClick={() => setMonthPickerYear(yr)}
                        className={`px-2 py-0.5 text-[11px] font-mono rounded border transition-colors ${
                          monthPickerYear === yr
                            ? 'bg-teal-700 text-white border-teal-700 font-semibold'
                            : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {yr}
                      </button>
                    ))}
                  </div>

                  {/* 3x4 Month grid */}
                  <div className="grid grid-cols-4 gap-1.5">
                    {SHORT_MONTH_NAMES.map((label, idx) => {
                      const mm = String(idx + 1).padStart(2, '0');
                      const token = monthPickerYear === 'ALL' ? `ALL-${mm}` : `${monthPickerYear}-${mm}`;
                      const isSelected = deadlineMonthFilter === token;
                      let count = 0;
                      if (monthPickerYear === 'ALL') {
                        for (const [ymKey, c] of deadlineMonthCounts.entries()) {
                          if (ymKey.endsWith(`-${mm}`)) count += c;
                        }
                      } else {
                        count = deadlineMonthCounts.get(token) ?? 0;
                      }
                      const hasDeadlines = count > 0;

                      return (
                        <button
                          key={mm}
                          type="button"
                          title={
                            hasDeadlines
                              ? `${label}${monthPickerYear === 'ALL' ? ' (All Years)' : ` ${monthPickerYear}`} — ${count} job(s)`
                              : `${label}${monthPickerYear === 'ALL' ? '' : ` ${monthPickerYear}`} — No deadlines`
                          }
                          onClick={() => {
                            setDeadlineMonthFilter((curr) => (curr === token ? '' : token));
                            setMonthPopoverOpen(false);
                          }}
                          className={`relative px-1.5 py-1.5 text-[11px] rounded border text-center transition-colors ${
                            isSelected
                              ? 'bg-teal-700 text-white border-teal-700 font-semibold shadow-xs'
                              : hasDeadlines
                              ? 'bg-teal-50/70 text-teal-900 border-teal-200/80 font-medium hover:bg-teal-100'
                              : 'bg-white text-slate-400 border-slate-100 hover:bg-slate-50 hover:text-slate-600'
                          }`}
                        >
                          <span>{label}</span>
                          {hasDeadlines && !isSelected && (
                            <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-teal-500" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </>
        }
        primaryAction={
          <div className="flex flex-wrap items-center gap-1.5">
            <div
              className="inline-flex items-center p-0.5 bg-slate-100 border border-slate-200 rounded-md"
              role="group"
              aria-label="Jobs view mode"
            >
              <button
                type="button"
                onClick={() => setViewMode('table')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  viewMode === 'table'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Table2 className="w-3.5 h-3.5" />
                Table
              </button>
              <button
                type="button"
                onClick={() => setViewMode('board')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  viewMode === 'board'
                    ? 'bg-white text-teal-800 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Kanban className="w-3.5 h-3.5" />
                Board
              </button>
            </div>
            {!isReadOnly && (
              <>
                {!isNonCorporateJobView && (
                  <button
                    type="button"
                    disabled={recomputingBatch || scopedJobs.length === 0}
                    onClick={() => void handleBatchRecomputeDeadlines()}
                    title="Backfill missing FYE from Client Master, populate Audit Type (Unaudited / EPC) from Job Remarks, recalculate statutory/e-Filing/Final/MITRS deadlines, and mark jobs with submitted Form C + MITRS (Submitted or Self-Submit) as Completed"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-md whitespace-nowrap disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${recomputingBatch ? 'animate-spin' : ''}`} />
                    {recomputingBatch ? 'Re-computing...' : 'Re-compute Deadlines & Status'}
                  </button>
                )}
                {mode !== 'ALL' && (
                  <button
                    type="button"
                    onClick={() =>
                      setBatchModalVariant(mode === 'Individual' ? 'individual' : 'general')
                    }
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-md whitespace-nowrap"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    Batch Add Jobs
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => openJobModal(null, 'basic')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add {mode === 'ALL' ? 'Job' : mode}
                </button>
              </>
            )}
          </div>
        }
      />

      <ActiveFilterChipsBar chips={activeFilterChips} onClearAll={handleResetAllFilters} />

      {viewMode === 'board' ? (
        <JobsBoardView
          jobs={displayedJobs}
          clientLookup={clientLookup}
          workDoneStatusByJobKey={workDoneStatusByJobKey}
          todayStr={todayStr}
          weekEndIso={weekEndIso}
          loading={loading}
          onSelectJob={(job) => openJobModal(job, 'basic')}
        />
      ) : (
        <>
      <div className="max-h-[calc(100vh-64px)] overflow-auto relative bg-white border border-slate-200 rounded-lg">
        <table className="w-full text-xs border-collapse">
          <thead className="sticky top-0 z-20 bg-slate-50 shadow-sm border-b border-slate-200 text-slate-700">
            <tr ref={headerRowRef}>
              {orderedVisibleColumns.map((col) => {
                const stickyTh = getHeaderStickyProps(col.key);
                return (
                  <th
                    key={col.key}
                    data-pinned-col={stickyTh['data-pinned-col']}
                    style={stickyTh.style}
                    className={`px-3 py-2 text-xs font-semibold whitespace-nowrap border-b border-slate-200 ${
                      col.align === 'right' ? 'text-right' : 'text-left'
                    } ${getJobColumnMinWidth(col.key)} ${stickyTh.className}`}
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
              <th className="sticky top-0 right-0 z-30 bg-slate-50 px-3 py-2 text-right text-xs font-semibold whitespace-nowrap border-b border-l border-slate-200 shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.08)] min-w-[155px] no-print">
                Action
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
              {loading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={activeCols.length + 1} className="px-3 py-2.5">
                      <div className="h-4 bg-slate-100 rounded animate-pulse w-full" />
                    </td>
                  </tr>
                ))
              ) : paginatedJobs.length === 0 ? (
                <tr>
                  <td colSpan={activeCols.length + 1} className="px-6 py-12 text-center">
                    <Briefcase className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                    <p className="text-xs font-semibold text-slate-700">No {title} records found</p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {scopedJobs.length === 0
                        ? mode === 'ALL'
                          ? 'No job records across modules yet. Create a job here or use Batch Add inside Corporate, Individual, Form E, Ad Hoc, or CP204 Monitoring.'
                          : `Create a single ${title} job or use Batch Add Jobs to generate jobs from Client Master.`
                        : 'Clear active filters to view all records.'}
                    </p>
                  </td>
                </tr>
              ) : (
                paginatedJobs.map((j) => {
                  const displayFye = resolveJobDisplayFye(j, clientLookup);
                  const deadlineAnalysis = analyzeJobDeadlines(
                    displayFye && !j.fye ? { ...j, fye: displayFye } : j
                  );
                  const effectiveDeadline =
                    deadlineAnalysis.finalApplicableDeadline ||
                    j.finalApplicableDeadline ||
                    j.dueDate ||
                    '';
                  const stageBadge = getDeadlineStageBadge(deadlineAnalysis.winningRule);
                  const latestSsm = getLatestSsmEot(j);
                  const overdueDays = getOverdueDays(effectiveDeadline, j.status, todayStr);
                  const isOverdue = overdueDays > 0;
                  const statusEffectiveDate = getStatusEffectiveDate(j, historyByJobId.get(j.id));
                  const formCStatusText = (j.formCStatus || '').trim();
                  const mitrsStatusText = (j.mitrsStatus || '').trim();
                  const fyeMonthNum = extractFyeMonth(displayFye);
                  const auditorName = resolveAuditor(j);
                  const groupIdValue = resolveGroupId(j);
                  const resolvedYaSeq = resolveYaSequence(j);
                  const workDoneStatusValue = resolveWorkDoneStatus(j);
                  const mitrsDueValue =
                    j.mitrsDueDate || deadlineAnalysis.mitrsApplicableDeadline || '';

                  return (
                    <tr
                      key={j.id}
                      onDoubleClick={(e) => {
                        if ((e.target as HTMLElement)?.closest('a, button, input, select, textarea'))
                          return;
                        openJobModal(j, 'basic');
                      }}
                      className="group hover:bg-slate-50 transition-colors align-middle"
                    >
                      {orderedVisibleColumns.map((col) => {
                        const key = col.key;
                        const stickyTd = getCellStickyProps(key);
                        const wrapTd = (
                          cls: string,
                          content: React.ReactNode,
                          title?: string
                        ) => (
                          <td
                            key={key}
                            style={stickyTd.style}
                            title={title}
                            className={`${cls} ${getJobColumnMinWidth(key)} ${stickyTd.className}`}
                          >
                            {content}
                          </td>
                        );

                        if (key === 'clientId') {
                          return wrapTd(
                            'px-3 py-2 text-xs font-mono font-medium text-slate-800 whitespace-nowrap',
                            j.clientId ? (
                              <button
                                type="button"
                                onClick={() => handleOpenClientProfile(j)}
                                className="hover:underline hover:text-teal-700 cursor-pointer font-medium text-left"
                                title={`Open Client Profile (${j.clientName || j.clientId})`}
                              >
                                {j.clientId}
                              </button>
                            ) : (
                              '—'
                            )
                          );
                        }

                        if (key === 'jobCode') {
                          return wrapTd(
                            'px-3 py-2 text-xs font-mono font-medium text-slate-900 whitespace-nowrap',
                            <button
                              type="button"
                              onClick={() => openJobModal(j, 'basic')}
                              className="hover:underline hover:text-teal-700 cursor-pointer font-medium text-left"
                              title="Open Tax Job"
                            >
                              {j.jobCode}
                            </button>
                          );
                        }

                        if (key === 'jobType') {
                          return wrapTd(
                            'px-3 py-2 text-xs text-slate-700 font-medium whitespace-nowrap',
                            j.jobType || j.formType || '—'
                          );
                        }

                        if (key === 'clientName') {
                          const clientAlertLookup = {
                            clientDocId: j.clientDocId,
                            clientId: j.clientId,
                            clientName: j.clientName,
                          };
                          const isRedClient = isClientRedFlagByLookup(clients, clientAlertLookup);
                          const isWipClient =
                            !isRedClient && isClientWipAlertByLookup(clients, clientAlertLookup);
                          const attentionHint = getClientAttentionHintByLookup(
                            clients,
                            clientAlertLookup
                          );
                          return wrapTd(
                            `px-3 py-2 text-xs font-medium whitespace-nowrap ${
                              isRedClient
                                ? 'text-rose-600'
                                : isWipClient
                                ? 'text-amber-700'
                                : 'text-slate-900'
                            }`,
                            <div className="flex items-center justify-between gap-1.5 max-w-[270px]">
                              <button
                                type="button"
                                onClick={() => handleOpenClientProfile(j)}
                                className={`text-left hover:underline cursor-pointer font-medium truncate min-w-0 flex-1 ${
                                  isRedClient
                                    ? 'text-rose-600 hover:text-rose-700'
                                    : isWipClient
                                    ? 'text-amber-700 hover:text-amber-800'
                                    : 'text-slate-900 hover:text-teal-700'
                                }`}
                                title={
                                  attentionHint
                                    ? `${j.clientName} — ${attentionHint} (Click to open Client Profile)`
                                    : `${j.clientName} — Click to open Client Profile`
                                }
                              >
                                {j.clientName}
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openJobModal(j, 'basic');
                                }}
                                title={isReadOnly ? 'View Job' : 'Edit Job'}
                                aria-label={isReadOnly ? 'View Job' : 'Edit Job'}
                                className="shrink-0 p-1 rounded text-slate-400 hover:text-teal-700 hover:bg-teal-50 transition-colors no-print"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          );
                        }

                        if (key === 'fye') {
                          return wrapTd(
                            'px-3 py-2 text-xs font-mono tabular-nums text-slate-700 whitespace-nowrap',
                            formatFyeTwoDigit(displayFye) || displayFye || '-'
                          );
                        }

                        if (key === 'groupId') {
                          return wrapTd(
                            'px-3 py-2 text-xs font-mono text-slate-700 whitespace-nowrap',
                            groupIdValue || <span className="text-slate-400">—</span>
                          );
                        }

                        if (key === 'ya') {
                          return wrapTd(
                            'px-3 py-2 text-xs whitespace-nowrap',
                            <div className="flex flex-col items-start gap-1">
                              <span className="font-mono tabular-nums font-medium text-slate-800 leading-tight">
                                {j.ya || '—'}
                              </span>
                              {resolvedYaSeq && (
                                <span
                                  className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold leading-none ${getYaSequencePillClasses(
                                    resolvedYaSeq
                                  )}`}
                                >
                                  {resolvedYaSeq}
                                </span>
                              )}
                            </div>
                          );
                        }

                        if (key === 'yaSequence') {
                          return wrapTd(
                            'px-3 py-2 text-xs whitespace-nowrap',
                            resolvedYaSeq ? (
                              <span
                                className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold leading-none ${getYaSequencePillClasses(
                                  resolvedYaSeq
                                )}`}
                              >
                                {resolvedYaSeq}
                              </span>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )
                          );
                        }

                        if (key === 'finalApplicableDeadline') {
                          const showCorporateStageBadge = !isNonCorporateJobView && Boolean(stageBadge);
                          const showGracePill =
                            (mode === 'Individual' || mode === 'Form E') &&
                            Boolean(j.lhdnEot1) &&
                            effectiveDeadline === j.lhdnEot1;
                          return wrapTd(
                            'px-3 py-2 text-xs whitespace-nowrap',
                            <div className="flex flex-col items-start gap-1">
                              <span
                                className={`font-mono tabular-nums leading-tight ${
                                  isOverdue
                                    ? 'text-rose-700 font-semibold'
                                    : 'text-slate-800 font-medium'
                                }`}
                              >
                                {formatDateDDMMYYYY(effectiveDeadline)}
                              </span>
                              {(showCorporateStageBadge || showGracePill || isOverdue) &&
                                effectiveDeadline && (
                                  <div className="inline-flex items-center gap-1 flex-wrap">
                                    {showCorporateStageBadge && stageBadge && (
                                      <span
                                        className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold leading-none ${getStagePillClasses(
                                          stageBadge
                                        )}`}
                                      >
                                        {stageBadge}
                                      </span>
                                    )}
                                    {showGracePill && (
                                      <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200 text-[10px] font-semibold leading-none">
                                        e-Filing
                                      </span>
                                    )}
                                    {isOverdue && (
                                      <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-semibold leading-none">
                                        {formatOverdueLabel(overdueDays)}
                                      </span>
                                    )}
                                  </div>
                                )}
                            </div>
                          );
                        }

                        if (key === 'eNumber') {
                          const eNum = resolveENumber(j);
                          return wrapTd(
                            'px-3 py-2 text-xs font-mono text-slate-700 whitespace-nowrap',
                            eNum || <span className="text-slate-400">—</span>
                          );
                        }

                        if (key === 'submission') {
                          const st = (j.submissionStatus || '').trim();
                          return wrapTd(
                            'px-3 py-2 text-xs whitespace-nowrap',
                            <div className="flex flex-col items-start gap-1">
                              <span className="font-mono tabular-nums text-slate-700 leading-tight">
                                {formatDateDDMMYYYY(j.submissionDate)}
                              </span>
                              {st && (
                                <span
                                  className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold leading-none ${getSubmissionStatusPillClasses(
                                    st
                                  )}`}
                                >
                                  {st}
                                </span>
                              )}
                            </div>
                          );
                        }

                        if (key === 'formESubmission') {
                          const st = (j.formEStatus || '').trim();
                          return wrapTd(
                            'px-3 py-2 text-xs whitespace-nowrap',
                            <div className="flex flex-col items-start gap-1">
                              <span className="font-mono tabular-nums text-slate-700 leading-tight">
                                {formatDateDDMMYYYY(j.submissionDate)}
                              </span>
                              {st && (
                                <span
                                  className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold leading-none ${getSubmissionStatusPillClasses(
                                    st
                                  )}`}
                                >
                                  {st}
                                </span>
                              )}
                            </div>
                          );
                        }

                        if (key === 'cp8dEaStatus') {
                          const cp8d = (j.cp8dStatus || 'Pending').trim();
                          const ea = (j.formEaStatus || 'Pending').trim();
                          return wrapTd(
                            'px-3 py-2 text-xs whitespace-nowrap',
                            <div className="flex flex-col items-start gap-1">
                              <div className="inline-flex items-center gap-1">
                                <span className="text-[10px] font-semibold text-slate-500">CP8D:</span>
                                <span
                                  className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold leading-none ${getSubmissionStatusPillClasses(
                                    cp8d
                                  )}`}
                                >
                                  {cp8d}
                                </span>
                              </div>
                              <div className="inline-flex items-center gap-1">
                                <span className="text-[10px] font-semibold text-slate-500">EA:</span>
                                <span
                                  className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold leading-none ${getSubmissionStatusPillClasses(
                                    ea
                                  )}`}
                                >
                                  {ea}
                                </span>
                              </div>
                            </div>
                          );
                        }

                        if (key === 'serviceDescription') {
                          const desc = (j.serviceDescription || '').trim();
                          const jt = (j.jobType || j.formType || '').trim();
                          return wrapTd(
                            'px-3 py-2 text-xs text-slate-800 whitespace-nowrap max-w-[260px]',
                            <div className="flex flex-col items-start gap-0.5 min-w-0">
                              <span
                                className="font-medium text-slate-900 truncate max-w-[240px]"
                                title={desc || jt}
                              >
                                {desc || jt || '—'}
                              </span>
                              {desc && jt && desc.toLowerCase() !== jt.toLowerCase() && (
                                <span className="inline-flex items-center px-1.5 py-0.2 rounded bg-slate-100 text-slate-600 text-[10px] font-medium">
                                  {jt}
                                </span>
                              )}
                            </div>
                          );
                        }

                        if (key === 'completedDate') {
                          return wrapTd(
                            'px-3 py-2 font-mono tabular-nums text-slate-700 whitespace-nowrap',
                            formatDateDDMMYYYY(j.completedDate || j.submissionDate)
                          );
                        }

                        if (key === 'finalTaxPayableDate') {
                          return wrapTd(
                            'px-3 py-2 font-mono tabular-nums text-slate-700 whitespace-nowrap',
                            formatDateDDMMYYYY(j.finalTaxPayableDate)
                          );
                        }

                        if (key === 'ssmEot') {
                          return wrapTd(
                            'px-3 py-2 text-xs whitespace-nowrap',
                            <div className="flex flex-col items-start gap-1">
                              <span className="font-mono tabular-nums text-slate-700 leading-tight">
                                {latestSsm.date ? formatDateDDMMYYYY(latestSsm.date) : '—'}
                              </span>
                              {latestSsm.date && latestSsm.label && (
                                <span
                                  className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold leading-none ${getSsmEotPillClasses(
                                    latestSsm.label
                                  )}`}
                                >
                                  {latestSsm.label}
                                </span>
                              )}
                            </div>
                          );
                        }

                        if (key === 'status') {
                          return wrapTd(
                            'px-3 py-2 text-xs whitespace-nowrap',
                            <div className="flex flex-col items-start gap-1">
                              <StatusPill group={statusBadgeGroup} value={j.status} />
                              {statusEffectiveDate && statusEffectiveDate !== '—' && (
                                <span className="text-[10px] font-mono tabular-nums text-slate-500 leading-tight">
                                  {statusEffectiveDate}
                                </span>
                              )}
                            </div>
                          );
                        }

                        if (key === 'formC') {
                          return wrapTd(
                            'px-3 py-2 text-xs whitespace-nowrap',
                            <div className="flex flex-col items-start gap-1">
                              <span className="font-mono tabular-nums text-slate-700 leading-tight">
                                {formatDateDDMMYYYY(j.formCSubmissionDate)}
                              </span>
                              {formCStatusText && (
                                <span
                                  className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold leading-none ${getSubmissionStatusPillClasses(
                                    formCStatusText
                                  )}`}
                                >
                                  {formCStatusText}
                                </span>
                              )}
                            </div>
                          );
                        }

                        if (key === 'mitrs') {
                          return wrapTd(
                            'px-3 py-2 text-xs whitespace-nowrap',
                            <div className="flex flex-col items-start gap-1">
                              <span className="font-mono tabular-nums text-slate-700 leading-tight">
                                {formatDateDDMMYYYY(j.mitrsSubmissionDate)}
                              </span>
                              {mitrsStatusText && (
                                <span
                                  className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold leading-none ${getSubmissionStatusPillClasses(
                                    mitrsStatusText
                                  )}`}
                                >
                                  {mitrsStatusText}
                                </span>
                              )}
                            </div>
                          );
                        }

                        if (key === 'auditType') {
                          const at = (j.auditType || '').trim();
                          return wrapTd(
                            'px-3 py-2 text-xs whitespace-nowrap',
                            at ? (
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold leading-none ${getAuditTypePillClasses(
                                  at
                                )}`}
                              >
                                {at}
                              </span>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )
                          );
                        }

                        if (key === 'auditor') {
                          return wrapTd(
                            'px-3 py-2 text-slate-700 whitespace-nowrap max-w-[160px] truncate',
                            auditorName || '—',
                            auditorName || undefined
                          );
                        }

                        if (key === 'accountPic') {
                          const accPic = resolveAccountPic(j);
                          return wrapTd(
                            'px-3 py-2 text-slate-700 whitespace-nowrap max-w-[160px] truncate',
                            accPic || '—',
                            accPic || undefined
                          );
                        }

                        if (key === 'smeStatus') {
                          const smeVal = resolveSmeStatus(j);
                          return wrapTd(
                            'px-3 py-2 whitespace-nowrap',
                            smeVal ? (
                              <StatusPill group="SME_STATUS" value={smeVal} />
                            ) : (
                              <span className="text-slate-400">—</span>
                            )
                          );
                        }

                        if (key === 'taxPaymentDate') {
                          const formattedPayDate = formatDateDDMMYYYY(j.taxPaymentDate);
                          const payStatus = (j.taxPaymentStatus || '').trim();
                          const statusBadgeCls =
                            payStatus === 'Paid'
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : payStatus === 'Partial'
                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                              : 'bg-slate-100 text-slate-600 border-slate-200';
                          return wrapTd(
                            'px-3 py-2 text-xs whitespace-nowrap',
                            formattedPayDate !== '—' || payStatus ? (
                              <div className="flex flex-col items-start gap-1">
                                <span className="font-mono tabular-nums text-slate-800 leading-tight">
                                  {formattedPayDate}
                                </span>
                                {payStatus && (
                                  <span
                                    className={`inline-flex items-center px-1.5 py-0.5 rounded-full border text-[10px] font-semibold leading-none ${statusBadgeCls}`}
                                  >
                                    {payStatus}
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )
                          );
                        }

                        if (key === 'mitrsDueDate') {
                          const mitrsLower = mitrsStatusText.toLowerCase();
                          const mitrsClosed =
                            mitrsLower === 'submitted' ||
                            mitrsLower === 'self-submit' ||
                            mitrsLower === 'not applicable' ||
                            (j.status || '').toLowerCase() === 'completed';
                          const mitrsOverdueDays =
                            !mitrsClosed && isIsoDateString(mitrsDueValue)
                              ? getOverdueDays(mitrsDueValue, 'In Progress', todayStr)
                              : 0;
                          const mitrsDaysUntil =
                            !mitrsClosed &&
                            mitrsOverdueDays <= 0 &&
                            isIsoDateString(mitrsDueValue)
                              ? Math.round(
                                  (new Date(`${mitrsDueValue}T00:00:00Z`).getTime() -
                                    new Date(`${todayStr}T00:00:00Z`).getTime()) /
                                    86400000
                                )
                              : null;
                          const isMitrsUpcoming =
                            mitrsDaysUntil !== null && mitrsDaysUntil >= 0 && mitrsDaysUntil <= 14;

                          return wrapTd(
                            'px-3 py-2 text-xs whitespace-nowrap',
                            <div className="flex flex-col items-start gap-1">
                              <span
                                className={`font-mono tabular-nums leading-tight ${
                                  mitrsOverdueDays > 0
                                    ? 'text-rose-700 font-semibold'
                                    : isMitrsUpcoming
                                    ? 'text-amber-700 font-semibold'
                                    : 'text-slate-700'
                                }`}
                              >
                                {formatDateDDMMYYYY(mitrsDueValue)}
                              </span>
                              {mitrsOverdueDays > 0 && (
                                <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-semibold leading-none">
                                  {formatOverdueLabel(mitrsOverdueDays)}
                                </span>
                              )}
                              {isMitrsUpcoming && (
                                <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-semibold leading-none">
                                  {mitrsDaysUntil === 0 ? 'Due Today' : `Due in ${mitrsDaysUntil}d`}
                                </span>
                              )}
                            </div>
                          );
                        }

                        if (key === 'workDoneStatus' || key === 'billingStatus') {
                          return wrapTd(
                            'px-3 py-2 whitespace-nowrap',
                            <StatusPill
                              group="BILLING_STATUS"
                              value={workDoneStatusValue}
                            />
                          );
                        }

                        if (
                          key === 'formCStatus' ||
                          key === 'mitrsStatus' ||
                          key === 'formEStatus' ||
                          key === 'cp8dStatus' ||
                          key === 'formEaStatus' ||
                          key === 'submissionStatus' ||
                          key === 'accountsStatus'
                        ) {
                          const pillGroup =
                            key === 'formCStatus'
                              ? 'FORM C SUBMISSION STATUS'
                              : key === 'mitrsStatus'
                              ? 'MITRS SUBMISSION STATUS'
                              : 'JOB_STATUS';
                          return wrapTd(
                            'px-3 py-2 whitespace-nowrap',
                            <StatusPill group={pillGroup} value={j[key]} />
                          );
                        }

                        if (key === 'priority') {
                          return wrapTd(
                            'px-3 py-2 whitespace-nowrap',
                            <StatusPill group="PRIORITY" value={j.priority} />
                          );
                        }

                        if (key === 'dueDate') {
                          return wrapTd(
                            `px-3 py-2 font-mono tabular-nums whitespace-nowrap ${
                              isOverdue
                                ? 'text-rose-700 font-semibold'
                                : 'text-slate-800 font-medium'
                            }`,
                            <div className="flex flex-col items-start gap-1">
                              <span>{formatDateDDMMYYYY(j.dueDate)}</span>
                              {isOverdue && (
                                <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-semibold leading-none">
                                  {formatOverdueLabel(overdueDays)}
                                </span>
                              )}
                            </div>
                          );
                        }

                        if (key === 'checklistProgress') {
                          return wrapTd(
                            'px-3 py-2 font-mono text-slate-600 whitespace-nowrap',
                            getChecklistSummary(j)
                          );
                        }

                        if (
                          key === 'cp204Estimate' ||
                          key === 'cp204Revised6th' ||
                          key === 'cp204Revised9th' ||
                          key === 'cp204Revised11th' ||
                          key === 'taxPayable' ||
                          key === 'totalTax' ||
                          key === 'cp204Payment' ||
                          key === 'underEstimatePenalty' ||
                          key === 'finalTaxPayable' ||
                          key === 'feeAmount' ||
                          key === 'amountDue' ||
                          key === 'amountPaid'
                        ) {
                          const num =
                            key === 'finalTaxPayable'
                              ? j.finalTaxPayable ?? j.taxPayable ?? 0
                              : (j[key] as number | undefined) ?? 0;
                          return wrapTd(
                            'px-3 py-2 font-mono tabular-nums text-right text-slate-800 whitespace-nowrap',
                            formatCurrencyRM(num)
                          );
                        }

                        if (
                          [
                            'originalStatutoryDeadline',
                            'formCDueDate',
                            'internalDeadline',
                            'lhdnEot1',
                            'auditBookInDate',
                            'auditReportReceivedDate',
                            'dateDocumentsReceived',
                            'submissionDate',
                            'paymentDate',
                            'letterDate',
                            'responseDueDate',
                            'responseSentDate',
                          ].includes(key)
                        ) {
                          const rawDate =
                            key === 'formCDueDate'
                              ? j.formCDueDate || j.lhdnEot1
                              : key === 'lhdnEot1'
                              ? j.lhdnEot1 || j.formCDueDate
                              : (j[key as keyof TaxJob] as string | undefined);
                          return wrapTd(
                            'px-3 py-2 font-mono tabular-nums text-slate-700 whitespace-nowrap',
                            formatDateDDMMYYYY(rawDate)
                          );
                        }

                        if (key === 'taxPic') {
                          return wrapTd(
                            'px-3 py-2 text-xs whitespace-nowrap',
                            <div className="flex flex-col items-start gap-0.5">
                              <span className="font-medium text-slate-800 leading-tight">
                                {j.taxPic || '—'}
                              </span>
                              {j.previousPic && (
                                <span className="text-[10px] text-slate-400 leading-tight">
                                  Prev: {j.previousPic}
                                </span>
                              )}
                            </div>
                          );
                        }

                        if (key === 'remarks' || key === 'statusRemarks') {
                          const remarkVal = j[key as keyof TaxJob] as string | undefined;
                          return wrapTd(
                            'px-3 py-2 whitespace-nowrap',
                            <RemarksPreviewCell
                              text={remarkVal}
                              recordTitle={j.clientName}
                              recordId={j.jobCode || j.clientId}
                              fieldLabel={
                                key === 'statusRemarks' ? 'Status Remarks' : 'Job Remarks'
                              }
                            />
                          );
                        }

                        const rawVal = j[key as keyof TaxJob];
                        const isMono = [
                          'clientId',
                          'groupId',
                          'personNo',
                          'submissionReference',
                          'eFilingAckNo',
                          'cp204InstallmentStart',
                          'installmentNo',
                          'receiptNo',
                          'letterRefNo',
                        ].includes(key);

                        return wrapTd(
                          `px-3 py-2 whitespace-nowrap text-slate-700 ${isMono ? 'font-mono' : ''}`,
                          rawVal !== undefined && rawVal !== null && rawVal !== ''
                            ? String(rawVal)
                            : '—'
                        );
                      })}

                      <td className="sticky right-0 z-10 bg-white group-hover:bg-slate-50 border-l border-slate-100 shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.08)] px-3 py-2 text-xs text-right whitespace-nowrap no-print">
                        <div className="inline-flex items-center gap-1.5 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openJobModal(j, 'basic')}
                            className="font-medium text-teal-700 hover:text-teal-900 hover:underline"
                          >
                            {isReadOnly ? 'View' : 'Edit'}
                          </button>
                          {isCorporateView && (
                            <>
                              <span className="text-slate-300">·</span>
                              <button
                                type="button"
                                onClick={() => openJobModal(j, 'submission')}
                                className="font-medium text-sky-700 hover:text-sky-900 hover:underline"
                              >
                                Submission
                              </button>
                            </>
                          )}
                          {hasFullOperationalAccess && (
                            <>
                              <span className="text-slate-300">·</span>
                              <button
                                type="button"
                                onClick={() => void deleteJob(j.id)}
                                title="Delete job"
                                className="font-medium text-rose-600 hover:text-rose-800 hover:underline"
                              >
                                Delete
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
          </tbody>
        </table>
      </div>

      {/* Pagination Bar when > 50 jobs */}
      {displayedJobs.length > PAGE_SIZE && (
        <div className="px-3.5 py-2 border border-slate-200 rounded-lg bg-slate-50/70 flex items-center justify-between text-xs text-slate-600 no-print">
            <span className="font-mono tabular-nums text-[11px]">{summaryText}</span>
            <div className="inline-flex items-center gap-1.5">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium bg-white border border-slate-200 rounded hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Prev
              </button>
              <span className="px-2 font-mono text-[11px]">
                Page {safePage} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium bg-white border border-slate-200 rounded hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Next
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
        </>
      )}

      <JobModal
        open={modalOpen}
        job={editingJob}
        defaultModule={mode === 'ALL' ? 'Corporate' : mode}
        defaultJobType={
          mode === 'Individual' && individualSubTab === 'cp500' ? 'CP502' : undefined
        }
        lockModule={mode !== 'ALL'}
        initialTab={modalInitialTab}
        onClose={() => setModalOpen(false)}
      />

      {mode !== 'ALL' && batchModalVariant && (
        <BatchAddJobsModal
          open={true}
          variant={batchModalVariant}
          defaultModule={mode}
          onClose={() => setBatchModalVariant(null)}
        />
      )}

      <ClientModal
        open={Boolean(profileClient)}
        client={profileClient}
        onClose={() => setProfileClient(null)}
      />
    </div>
  );
};
