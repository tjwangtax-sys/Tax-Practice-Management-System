import React, { createContext, useContext, useEffect, useState, useCallback, useMemo, useRef } from 'react';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  db,
  emailToStaffKey,
  handleFirestoreError,
  isFirestoreOfflineError,
  OperationType,
} from '../lib/firebase';
import { DEFAULT_MALAYSIAN_TAX_SETTINGS } from '../lib/defaultSettings';
import { normalizeSettingGroup } from '../lib/settingsDropdown';
import { applyMalaysianJobRules, createDefaultComplianceChecklist } from '../lib/deadlineUtils';
import {
  createDefaultDocumentsProvided,
  formatFyeTwoDigit,
  HANDOVER_JOB_CATEGORIES,
  HandoverCp204Scope,
  HandoverJobCategory,
  HandoverJobStatusScope,
  matchesHandoverCp204Scope,
  normalizeClientIdKey,
  resolveHandoverJobCategory,
  selectHandoverTargetJobs,
} from '../lib/jobUtils';
import {
  formatNotificationToastHeadline,
  isNotificationUnreadForUser,
  jobModuleToNavRoute,
  resolveStaffTargets,
} from '../lib/notificationUtils';
import { showToast } from '../lib/toast';
import {
  computeCp204BasisDates,
  computeCp204CurrentEstimatedTax,
  computeRevisionDeadline,
  generateNextSequentialId,
  normalizeCp204Instalments,
  normalizeCp204Revisions,
  validateCp204Instalments,
} from '../modules/CP204/cp204Utils';
import {
  AuditLogEntry,
  AuditLogWritePayload,
  CalendarEvent,
  clampStr,
  CLIENT_NAME_HIGHLIGHT_COLORS,
  ClientNameHighlightColor,
  ClientRecord,
  ClientStatusInactiveBucket,
  CorrespondenceRecord,
  CorrespondenceSource,
  Cp204Record,
  Cp204Revision,
  Cp204RevisionMonth,
  Cp204Status,
  isGeneratedLetterRecord,
  JOB_STATUS_CATEGORIES,
  LetterGenerationMode,
  JobHistoryEntry,
  NavRoute,
  normalizeClientCategory,
  NotificationItem,
  NotificationTargetRole,
  NotificationType,
  PicHistoryEntry,
  safeNum,
  sanitizeDocId,
  SettingValue,
  StaffMember,
  StoredColumnPrefsV2,
  SuggestionReviewStatus,
  syncClientStatusSettings,
  TaxJob,
  TaxPaymentFollowUpStatus,
  TaxPaymentRecord,
  WorkDoneFeeAllocation,
  WorkDoneRecord,
} from '../types/tpms';
import {
  buildCustomLetterTemplateSettingDoc,
  buildFirmLetterheadSettingDoc,
  CUSTOM_LETTER_TEMPLATE_SETTING_GROUP,
  DEFAULT_FIRM_LETTERHEAD,
  extractCustomLetterTemplatesFromSettings,
  extractSharedFirmLetterheadFromSettings,
  FIRM_LETTERHEAD_SETTING_DOC_ID,
  FIRM_LETTERHEAD_SETTING_GROUP,
  FirmLetterheadConfig,
  isBuiltInLetterTemplateKey,
  prepareFirmLetterheadForSharedSave,
  SaveCustomLetterTemplateInput,
  SavedCustomLetterTemplate,
  syncSharedFirmLetterheadCache,
} from '../modules/Correspondence/letterTemplates';
import { useAuth } from './AuthContext';

export type JobSavePayload = Omit<
  TaxJob,
  'id' | 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'
>;

export type Cp204SavePayload = Omit<
  Cp204Record,
  'id' | 'cp204Id' | 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'
> & { cp204Id?: string };

export interface BatchCp204SyncItem {
  clientDocId: string;
  clientId: string;
  clientName: string;
  groupId?: string;
  fye?: string;
  ya: string;
  cp204JobType: 'CP204' | 'CP204A' | 'CP204B';
  revisionMonth?: Cp204RevisionMonth;
  pic?: string;
  reviewer?: string;
  status?: Cp204Status;
  priority?: string;
  originalEstimatedTax?: number;
  internalDeadline?: string;
  remarks?: string;
  feeAmount?: number;
}

export type TaxPaymentSavePayload = Omit<
  TaxPaymentRecord,
  'id' | 'paymentId' | 'outstandingAmount' | 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'
> & { paymentId?: string };

export type CorrespondenceSavePayload = Omit<
  CorrespondenceRecord,
  'id' | 'correspondenceId' | 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'
> & { correspondenceId?: string };

export type WorkDoneSavePayload = Omit<
  WorkDoneRecord,
  'id' | 'workDoneId' | 'finalPrice' | 'totalInvoiceAmount' | 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'
> & { workDoneId?: string };

interface DataContextValue {
  staff: StaffMember[];
  settings: SettingValue[];
  clients: ClientRecord[];
  jobs: TaxJob[];
  history: JobHistoryEntry[];
  auditLogs: AuditLogEntry[];
  calendarEvents: CalendarEvent[];
  notifications: NotificationItem[];
  cp204Records: Cp204Record[];
  taxPayments: TaxPaymentRecord[];
  correspondenceRecords: CorrespondenceRecord[];
  /** Correspondence register records only (excludes generated letters). Derived in-memory. */
  loggedCorrespondenceRecords: CorrespondenceRecord[];
  /** Generated single/batch letters history only. Derived in-memory. */
  generatedLetterRecords: CorrespondenceRecord[];
  workDoneRecords: WorkDoneRecord[];
  writeAuditLog: (entry: AuditLogWritePayload) => Promise<void>;
  loading: boolean;
  refreshing: boolean;
  lastRefreshedAt: Date | null;
  refreshAll: () => void;
  getSettingsByGroup: (group: string, includeInactive?: boolean) => SettingValue[];
  resolveSettingBadge: (group: string, value: string | undefined | null) => {
    label: string;
    color: string;
  };
  getHistoryForJob: (jobId: string) => JobHistoryEntry[];
  // Staff CRUD (Admin)
  saveStaffMember: (
    member: Omit<StaffMember, 'id' | 'createdAt' | 'updatedAt'>,
    isEdit?: boolean,
    existingDocId?: string
  ) => Promise<void>;
  deleteStaffMember: (id: string) => Promise<void>;
  // Settings CRUD (Admin)
  saveSetting: (setting: Omit<SettingValue, 'createdAt' | 'updatedAt'>, isEdit?: boolean) => Promise<void>;
  deleteSetting: (id: string) => Promise<void>;
  seedDefaultSettings: () => Promise<number>;
  // Shared Custom Letter Templates (stored inside existing `settings` collection — zero extra queries)
  customLetterTemplates: SavedCustomLetterTemplate[];
  saveSharedCustomLetterTemplate: (
    input: SaveCustomLetterTemplateInput
  ) => Promise<SavedCustomLetterTemplate>;
  deleteSharedCustomLetterTemplate: (id: string) => Promise<void>;
  // Shared Firm Letterhead (stored in existing `settings` collection — zero extra queries)
  firmLetterhead: FirmLetterheadConfig;
  canManageFirmLetterhead: boolean;
  saveSharedFirmLetterhead: (config: FirmLetterheadConfig) => Promise<FirmLetterheadConfig>;
  resetSharedFirmLetterhead: () => Promise<FirmLetterheadConfig>;
  // Clients CRUD
  saveClient: (
    client: Omit<ClientRecord, 'id' | 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'>,
    existingId?: string
  ) => Promise<string>;
  inactivateClient: (clientId: string, dateOfResigned: string) => Promise<void>;
  reactivateClient: (clientId: string) => Promise<void>;
  deleteClient: (clientId: string) => Promise<void>;
  batchReassignClientPic: (params: {
    fromPic: string;
    toPic: string;
    clientDocIds: string[];
    cascadeToJobsAndCp204: boolean;
    jobStatusScope?: HandoverJobStatusScope;
    jobCategories?: HandoverJobCategory[];
    includeUnassignedJobs?: boolean;
    cp204Scope?: HandoverCp204Scope;
    note?: string;
  }) => Promise<{ clientsUpdated: number; jobsUpdated: number; cp204Updated: number }>;
  // Jobs CRUD + Batch Add + Audit History
  saveJob: (job: JobSavePayload, existingId?: string, auditRemarks?: string) => Promise<string>;
  batchCreateJobs: (items: JobSavePayload[]) => Promise<{ createdCount: number; skippedCount: number }>;
  batchUpdateJobs: (
    items: Array<{ id: string; data: JobSavePayload; auditRemark?: string }>
  ) => Promise<{ updatedCount: number }>;
  deleteJob: (jobId: string) => Promise<void>;
  // Calendar Events CRUD + Excluded Public Holidays
  excludedHolidays: string[];
  excludePublicHoliday: (holidayKey: string) => Promise<void>;
  restorePublicHoliday: (holidayKey: string) => Promise<void>;
  restoreAllPublicHolidays: () => Promise<void>;
  saveCalendarEvent: (
    event: Omit<CalendarEvent, 'id' | 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'>,
    existingId?: string
  ) => Promise<string>;
  batchSaveCalendarEvents: (
    events: Array<
      Omit<CalendarEvent, 'id' | 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'>
    >
  ) => Promise<string[]>;
  batchUpdateCalendarEvents: (
    updates: Array<{
      id: string;
      data: Partial<
        Omit<CalendarEvent, 'id' | 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'>
      >;
    }>
  ) => Promise<void>;
  deleteCalendarEvent: (eventId: string) => Promise<void>;
  batchDeleteCalendarEvents: (eventIds: string[]) => Promise<void>;
  // CP204 Monitoring CRUD
  saveCp204: (record: Cp204SavePayload, existingId?: string) => Promise<string>;
  batchCreateCp204: (
    items: Cp204SavePayload[]
  ) => Promise<{ createdCount: number; skippedCount: number }>;
  batchCreateOrUpdateCp204WithJobs: (items: BatchCp204SyncItem[]) => Promise<{
    cp204Created: number;
    cp204Updated: number;
    jobsCreated: number;
    skippedCount: number;
  }>;
  deleteCp204: (id: string) => Promise<void>;
  // Tax Payment Monitor CRUD
  saveTaxPayment: (record: TaxPaymentSavePayload, existingId?: string) => Promise<string>;
  batchUpdateTaxPayments: (
    updates: Array<{ id: string; record: TaxPaymentSavePayload }>,
    auditSummary?: string
  ) => Promise<number>;
  deleteTaxPayment: (id: string) => Promise<void>;
  batchDeleteTaxPayments: (ids: string[], auditSummary?: string) => Promise<number>;
  // Correspondence CRUD
  saveCorrespondence: (record: CorrespondenceSavePayload, existingId?: string) => Promise<string>;
  deleteCorrespondence: (id: string) => Promise<void>;
  batchDeleteCorrespondences: (ids: string[], auditSummary?: string) => Promise<number>;
  // Work Done & Finance CRUD
  saveWorkDone: (record: WorkDoneSavePayload, existingId?: string) => Promise<string>;
  deleteWorkDone: (id: string) => Promise<void>;
  // Notifications
  publishAnnouncement: (
    title: string,
    message: string,
    targetRole?: 'ALL' | 'Admin' | 'Manager-HOD'
  ) => Promise<void>;
  sendSuggestion: (title: string, message: string) => Promise<void>;
  reviewSuggestion: (
    notificationId: string,
    reviewStatus: SuggestionReviewStatus,
    reviewNote: string
  ) => Promise<void>;
  deleteNotification: (notificationId: string) => Promise<void>;
  markNotificationRead: (notificationId: string) => Promise<void>;
  markAllNotificationsRead: () => Promise<void>;
  registerNotificationToastClickHandler: (
    handler: ((item: NotificationItem) => void) | null
  ) => void;
  localReadIds: string[];
  // Per-user persisted UI column preferences
  columnPreferences: Record<string, StoredColumnPrefsV2>;
  columnPreferencesLoaded: boolean;
  saveColumnPreference: (moduleKey: string, pref: StoredColumnPrefsV2) => void;
}

const DataContext = createContext<DataContextValue | null>(null);

const LOCAL_READ_STORAGE_KEY = 'tpms_local_read_notifications_v1';
const EXCLUDED_HOLIDAYS_STORAGE_KEY = 'tpms_excluded_holidays_v1';

const REQUIRED_CLIENT_KEYS = new Set([
  'clientId',
  'clientName',
  'category',
  'clientStatus',
  'createdBy',
  'updatedBy',
  'createdAt',
  'updatedAt',
]);

const REQUIRED_JOB_KEYS = new Set([
  'jobCode',
  'module',
  'clientId',
  'clientName',
  'status',
  'createdBy',
  'updatedBy',
  'createdAt',
  'updatedAt',
]);

/**
 * Omits empty optional strings/zeros/arrays on create (and converts them to
 * deleteField() on update) so Firestore documents stay compact and security
 * rules skip unused field buckets well within the 1,000-expression CEL limit.
 */
function compactOptionalPayload(
  raw: Record<string, unknown>,
  requiredKeys: Set<string>,
  isUpdate: boolean,
  omitZeroNumbers = false
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (requiredKeys.has(key)) {
      result[key] = value;
      continue;
    }
    const isEmptyStr = typeof value === 'string' && value.length === 0;
    const isEmptyArr = Array.isArray(value) && value.length === 0;
    const isZeroNum = omitZeroNumbers && typeof value === 'number' && value === 0;

    if (value === undefined || isEmptyStr || isEmptyArr || isZeroNum) {
      if (isUpdate) {
        result[key] = deleteField();
      }
      continue;
    }
    result[key] = value;
  }
  return result;
}

function hydrateClientRecord(id: string, raw: Partial<ClientRecord>): ClientRecord {
  const resolvedFirstYa = raw.firstYA || raw.firstYa || '';
  return {
    id,
    clientId: raw.clientId ?? '',
    clientName: raw.clientName ?? '',
    companyNo: raw.companyNo ?? '',
    tin: raw.tin ?? '',
    fye: raw.fye ?? '',
    taxPic: raw.taxPic ?? '',
    category: normalizeClientCategory(raw.category),
    clientStatus: raw.clientStatus ?? 'Active',
    smeStatus: raw.smeStatus ?? '',
    taxAgent: raw.taxAgent ?? '',
    myTaxAppointment: raw.myTaxAppointment ?? '',
    eInvoiceStatus: raw.eInvoiceStatus ?? '',
    sstRegistered: raw.sstRegistered ?? '',
    sstNo: raw.sstNo ?? '',
    email: raw.email ?? '',
    ccEmail: raw.ccEmail ?? '',
    phone: raw.phone ?? '',
    secondaryPhone: raw.secondaryPhone ?? '',
    dateOfIncorporation: raw.dateOfIncorporation ?? '',
    dateOfCommencementBusiness: raw.dateOfCommencementBusiness ?? '',
    dateOfEngagement: raw.dateOfEngagement ?? '',
    dateOfResigned: raw.dateOfResigned ?? '',
    lastAgmDate: raw.lastAgmDate ?? '',
    cNumberCancellationDate: raw.cNumberCancellationDate ?? '',
    eNumberCancellationDate: raw.eNumberCancellationDate ?? '',
    taxCancellationRemarks: raw.taxCancellationRemarks ?? '',
    auditor: raw.auditor ?? '',
    account: raw.account || raw.accountPic || '',
    accountPic: raw.accountPic || raw.account || '',
    eNumber: raw.eNumber ?? '',
    specialRemarks: raw.specialRemarks ?? '',
    personNo: raw.personNo ?? '',
    relationship: raw.relationship ?? '',
    engagementStatus: raw.engagementStatus ?? '',
    taxPaymentService: raw.taxPaymentService === 'Yes' ? 'Yes' : 'No',
    businessName: raw.businessName ?? '',
    businessType: raw.businessType ?? '',
    businessSsmNo: raw.businessSsmNo ?? '',
    businessENumber: raw.businessENumber ?? '',
    businessStartDate: raw.businessStartDate ?? '',
    businessStatus: raw.businessStatus ?? '',
    firstYa: resolvedFirstYa,
    firstYA: resolvedFirstYa,
    firstYaStatus: raw.firstYaStatus ?? '',
    secondYa: raw.secondYa ?? '',
    secondYaStatus: raw.secondYaStatus ?? '',
    groupId: raw.groupId ?? '',
    companySecretary: raw.companySecretary ?? '',
    registeredAddress: raw.registeredAddress ?? '',
    oldRegNo: raw.oldRegNo ?? '',
    principalActivity: raw.principalActivity1 || raw.principalActivity || '',
    principalActivity1: raw.principalActivity1 || raw.principalActivity || '',
    msicCode1: raw.msicCode1 ?? '',
    principalActivity2: raw.principalActivity2 ?? '',
    msicCode2: raw.msicCode2 ?? '',
    principalActivity3: raw.principalActivity3 ?? '',
    msicCode3: raw.msicCode3 ?? '',
    feeBillingNotes: raw.feeBillingNotes ?? '',
    eInvoiceImplDate: raw.eInvoiceImplDate ?? '',
    mitrsStatus: raw.mitrsStatus ?? '',
    cp204Status: raw.cp204Status ?? '',
    maritalStatus: raw.maritalStatus ?? '',
    spouseName: raw.spouseName ?? '',
    spouseTin: raw.spouseTin ?? '',
    employerDetails: raw.employerDetails ?? '',
    incomeTypes: Array.isArray(raw.incomeTypes)
      ? raw.incomeTypes.map((s) => String(s).trim()).filter(Boolean)
      : [],
    contactPerson: raw.contactPerson ?? '',
    correspondenceAddress: raw.correspondenceAddress ?? '',
    businessHistory: Array.isArray(raw.businessHistory) ? raw.businessHistory : [],
    relatedPersons: Array.isArray(raw.relatedPersons) ? raw.relatedPersons : [],
    partnershipPartners: Array.isArray(raw.partnershipPartners) ? raw.partnershipPartners : [],
    yaMonitoring: Array.isArray(raw.yaMonitoring) ? raw.yaMonitoring : [],
    picHistory: Array.isArray(raw.picHistory) ? raw.picHistory : [],
    createdBy: raw.createdBy ?? '',
    updatedBy: raw.updatedBy ?? '',
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

function buildSanitizedJobDocument(
  rawJob: JobSavePayload,
  actorEmail: string,
  isUpdate: boolean
) {
  const computed = applyMalaysianJobRules(rawJob, { applySubmissionAutoStatus: false });

  const rawPayload: Record<string, unknown> = {
    jobCode: clampStr(computed.jobCode, 40),
    module: computed.module,
    ...(computed.jobType ? { jobType: computed.jobType } : {}),
    clientDocId: clampStr(computed.clientDocId, 128),
    clientId: clampStr(computed.clientId, 40),
    clientName: clampStr(computed.clientName, 200),
    groupId: clampStr(computed.groupId, 60),
    fye: clampStr(computed.fye, 10),
    ya: clampStr(computed.ya, 16),
    taxPic: clampStr(computed.taxPic, 120),
    previousPic: clampStr(computed.previousPic, 120),
    reviewer: clampStr(computed.reviewer, 120),
    status: clampStr(computed.status || 'Not Started', 60),
    statusDate: clampStr(computed.statusDate, 20),
    priority: clampStr(computed.priority || 'Normal', 30),
    dueDate: clampStr(computed.dueDate, 20),
    completedDate: clampStr(computed.completedDate, 20),
    // Deadlines & EOTs
    internalDeadline: clampStr(computed.internalDeadline, 20),
    originalStatutoryDeadline: clampStr(computed.originalStatutoryDeadline, 20),
    ssmEot1: clampStr(computed.ssmEot1, 20),
    ssmEot2: clampStr(computed.ssmEot2, 20),
    ssmEot3: clampStr(computed.ssmEot3, 20),
    lhdnEot1: clampStr(computed.lhdnEot1, 20),
    lhdnEot2: clampStr(computed.lhdnEot2, 20),
    lhdnEot3: clampStr(computed.lhdnEot3, 20),
    finalApplicableDeadline: clampStr(computed.finalApplicableDeadline, 20),
    // Form C & MITRS
    auditType: clampStr(computed.auditType, 40),
    auditBookInDate: clampStr(computed.auditBookInDate, 20),
    auditReportReceivedDate: clampStr(computed.auditReportReceivedDate, 20),
    formCStatus: clampStr(computed.formCStatus, 60),
    formCDueDate: clampStr(computed.formCDueDate, 20),
    formCSubmissionDate: clampStr(computed.formCSubmissionDate, 20),
    formCSubmissionReference: clampStr(computed.formCSubmissionReference, 80),
    mitrsStatus: clampStr(computed.mitrsStatus, 60),
    mitrsDueDate: clampStr(computed.mitrsDueDate, 20),
    mitrsSubmissionDate: clampStr(computed.mitrsSubmissionDate, 20),
    mitrsSubmissionReference: clampStr(computed.mitrsSubmissionReference, 80),
    // Workflow & Accounts
    dateDocumentsRequested: clampStr(computed.dateDocumentsRequested, 20),
    dateDocumentsReceived: clampStr(computed.dateDocumentsReceived, 20),
    draftDate: clampStr(computed.draftDate, 20),
    reviewDate: clampStr(computed.reviewDate, 20),
    clientConfirmationDate: clampStr(computed.clientConfirmationDate, 20),
    yaStatus: clampStr(computed.yaStatus, 60),
    auditor: clampStr(computed.auditor, 120),
    accountPic: clampStr(computed.accountPic, 120),
    smeStatus: clampStr(computed.smeStatus, 40),
    accountsStatus: clampStr(computed.accountsStatus, 60),
    accountBookInDate: clampStr(computed.accountBookInDate, 20),
    accountReturnDate: clampStr(computed.accountReturnDate, 20),
    accountReturnStatus: clampStr(computed.accountReturnStatus, 60),
    submissionStatus: clampStr(computed.submissionStatus, 60),
    submissionReference: clampStr(computed.submissionReference, 80),
    personNo: clampStr(computed.personNo, 60),
    yaSequence: clampStr(computed.yaSequence, 40),
    totalTax: safeNum(computed.totalTax),
    cp204Payment: safeNum(computed.cp204Payment),
    underEstimatePenalty: safeNum(computed.underEstimatePenalty),
    finalTaxPayable: safeNum(computed.finalTaxPayable),
    finalTaxPayableDate: clampStr(computed.finalTaxPayableDate, 20),
    taxPaymentDate: clampStr(computed.taxPaymentDate, 20),
    taxPaymentStatus: clampStr(computed.taxPaymentStatus, 20),
    trackTaxPayment: Boolean(computed.trackTaxPayment),
    // Form E sub-statuses
    formEStatus: clampStr(computed.formEStatus, 60),
    cp8dStatus: clampStr(computed.cp8dStatus, 60),
    formEaStatus: clampStr(computed.formEaStatus, 60),
    // Embedded arrays
    complianceChecklist: (computed.complianceChecklist || []).slice(0, 20),
    documentFollowups: (computed.documentFollowups || []).slice(0, 50),
    documentsProvided: (computed.documentsProvided || []).slice(0, 60),
    // Finance & Remarks
    feeAmount: safeNum(computed.feeAmount),
    billedAmount: safeNum(computed.billedAmount),
    billingStatus: clampStr(computed.billingStatus || 'Unbilled WIP', 40),
    hoursSpent: safeNum(computed.hoursSpent),
    remarks: clampStr(computed.remarks, 2000),
    serviceDescription: clampStr(computed.serviceDescription, 240),
    actionNotes: clampStr(computed.actionNotes, 2000),
    // Specialized module fields
    formType: clampStr(computed.formType || computed.jobType || '', 40),
    submissionDate: clampStr(computed.submissionDate, 20),
    eFilingAckNo: clampStr(computed.eFilingAckNo, 80),
    taxPayable: safeNum(computed.taxPayable),
    taxRefundable: safeNum(computed.taxRefundable),
    cp204Estimate: safeNum(computed.cp204Estimate),
    cp204Revised6th: safeNum(computed.cp204Revised6th),
    cp204Revised9th: safeNum(computed.cp204Revised9th),
    cp204Revised11th: safeNum(computed.cp204Revised11th),
    cp204InstallmentStart: clampStr(computed.cp204InstallmentStart, 20),
    linkedCp204Id: clampStr(computed.linkedCp204Id, 60),
    paymentType: clampStr(computed.paymentType, 60),
    installmentNo: clampStr(computed.installmentNo, 20),
    amountDue: safeNum(computed.amountDue),
    amountPaid: safeNum(computed.amountPaid),
    paymentDate: clampStr(computed.paymentDate, 20),
    receiptNo: clampStr(computed.receiptNo, 80),
    correspondenceType: clampStr(computed.correspondenceType, 80),
    letterRefNo: clampStr(computed.letterRefNo, 80),
    letterDate: clampStr(computed.letterDate, 20),
    responseDueDate: clampStr(computed.responseDueDate, 20),
    responseSentDate: clampStr(computed.responseSentDate, 20),
    updatedBy: actorEmail,
    updatedAt: serverTimestamp(),
  };

  return {
    computedStatus: clampStr(computed.status || 'Not Started', 60),
    meta: {
      jobCode: clampStr(computed.jobCode, 40),
      jobType: computed.jobType || '',
      module: computed.module,
      ya: clampStr(computed.ya, 16),
      clientName: clampStr(computed.clientName, 200),
    },
    payload: compactOptionalPayload(rawPayload, REQUIRED_JOB_KEYS, isUpdate, true),
  };
}

export const DataProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, staffProfile, role, accessStatus, canAccessAdmin, isManagerOrAdmin, isReadOnly } =
    useAuth();

  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [settings, setSettings] = useState<SettingValue[]>([]);
  const [customLetterTemplates, setCustomLetterTemplates] = useState<SavedCustomLetterTemplate[]>(
    []
  );
  const [firmLetterhead, setFirmLetterhead] = useState<FirmLetterheadConfig>(() => ({
    ...DEFAULT_FIRM_LETTERHEAD,
  }));
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [jobs, setJobs] = useState<TaxJob[]>([]);
  const [history, setHistory] = useState<JobHistoryEntry[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [calendarEvents, setCalendarEvents] = useState<CalendarEvent[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [cp204Records, setCp204Records] = useState<Cp204Record[]>([]);
  const [taxPayments, setTaxPayments] = useState<TaxPaymentRecord[]>([]);
  const [correspondenceRecords, setCorrespondenceRecords] = useState<CorrespondenceRecord[]>([]);
  const [workDoneRecords, setWorkDoneRecords] = useState<WorkDoneRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);

  // Separate in-memory views from the single existing correspondence listener (zero extra Firestore queries)
  const loggedCorrespondenceRecords = useMemo(
    () => correspondenceRecords.filter((r) => !isGeneratedLetterRecord(r)),
    [correspondenceRecords]
  );
  const generatedLetterRecords = useMemo(
    () => correspondenceRecords.filter((r) => isGeneratedLetterRecord(r)),
    [correspondenceRecords]
  );

  // Refs for real-time incoming notification toast detection (never fires on initial load)
  const notificationsHydratedRef = useRef(false);
  const seenNotificationIdsRef = useRef<Set<string>>(new Set());
  const seenNotificationsUserRef = useRef<string | null>(null);
  const notificationToastClickHandlerRef = useRef<((item: NotificationItem) => void) | null>(null);
  const staffRef = useRef<StaffMember[]>(staff);
  const latestAuthContextRef = useRef({
    userEmail: user?.email ?? null,
    staffProfile,
    role,
  });

  useEffect(() => {
    staffRef.current = staff;
  }, [staff]);

  useEffect(() => {
    latestAuthContextRef.current = {
      userEmail: user?.email ?? null,
      staffProfile,
      role,
    };
  }, [user?.email, staffProfile, role]);

  const registerNotificationToastClickHandler = useCallback(
    (handler: ((item: NotificationItem) => void) | null) => {
      notificationToastClickHandlerRef.current = handler;
    },
    []
  );
  const [lastRefreshedAt, setLastRefreshedAt] = useState<Date | null>(null);
  const [localReadIds, setLocalReadIds] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem(LOCAL_READ_STORAGE_KEY);
      return saved ? (JSON.parse(saved) as string[]) : [];
    } catch {
      return [];
    }
  });
  const [columnPreferences, setColumnPreferences] = useState<Record<string, StoredColumnPrefsV2>>({});
  const [columnPreferencesLoaded, setColumnPreferencesLoaded] = useState(false);
  const columnPrefsRef = useRef<Record<string, StoredColumnPrefsV2>>({});
  const columnPrefsSaveTimerRef = useRef<number | null>(null);
  const [excludedHolidays, setExcludedHolidays] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(EXCLUDED_HOLIDAYS_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? parsed.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
        : [];
    } catch {
      return [];
    }
  });
  const excludedHolidaysRef = useRef<string[]>(excludedHolidays);
  useEffect(() => {
    excludedHolidaysRef.current = excludedHolidays;
  }, [excludedHolidays]);

  useEffect(() => {
    if (accessStatus !== 'authorized' || !user) return;
    const calSettingsRef = doc(db, 'systemSettings', 'calendar');
    const unsubCalSettings = onSnapshot(
      calSettingsRef,
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as { excludedHolidays?: unknown };
          const list = Array.isArray(data?.excludedHolidays)
            ? Array.from(
                new Set(
                  data.excludedHolidays
                    .filter((x): x is string => typeof x === 'string')
                    .map((s) => s.trim().toLowerCase())
                    .filter(Boolean)
                )
              )
            : [];
          excludedHolidaysRef.current = list;
          setExcludedHolidays(list);
          try {
            localStorage.setItem(EXCLUDED_HOLIDAYS_STORAGE_KEY, JSON.stringify(list));
          } catch {
            // ignore storage errors
          }
        }
      },
      (err) => {
        console.warn('Unable to sync calendar excluded holidays from Firestore:', err);
      }
    );
    return () => unsubCalSettings();
  }, [accessStatus, user]);

  const persistExcludedHolidays = useCallback(
    async (nextList: string[]) => {
      const cleaned = Array.from(
        new Set(nextList.map((s) => s.trim().toLowerCase()).filter(Boolean))
      ).slice(0, 200);
      excludedHolidaysRef.current = cleaned;
      setExcludedHolidays(cleaned);
      try {
        localStorage.setItem(EXCLUDED_HOLIDAYS_STORAGE_KEY, JSON.stringify(cleaned));
      } catch {
        // ignore storage errors
      }
      if (accessStatus !== 'authorized' || !user) return;
      const actor = clampStr(user.email || staffProfile?.email || 'admin', 160);
      try {
        await setDoc(doc(db, 'systemSettings', 'calendar'), {
          excludedHolidays: cleaned,
          updatedBy: actor,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        console.warn('Failed to persist excluded holidays to Firestore (kept in localStorage):', err);
      }
    },
    [accessStatus, user, staffProfile]
  );

  const excludePublicHoliday = useCallback(
    async (holidayKey: string) => {
      const normalized = holidayKey.trim().toLowerCase();
      if (!normalized) return;
      if (excludedHolidaysRef.current.includes(normalized)) return;
      await persistExcludedHolidays([...excludedHolidaysRef.current, normalized]);
    },
    [persistExcludedHolidays]
  );

  const restorePublicHoliday = useCallback(
    async (holidayKey: string) => {
      const normalized = holidayKey.trim().toLowerCase();
      if (!normalized) return;
      await persistExcludedHolidays(
        excludedHolidaysRef.current.filter((k) => k !== normalized)
      );
    },
    [persistExcludedHolidays]
  );

  const restoreAllPublicHolidays = useCallback(async () => {
    await persistExcludedHolidays([]);
  }, [persistExcludedHolidays]);

  useEffect(() => {
    if (accessStatus !== 'authorized' || !user) {
      setColumnPreferences({});
      columnPrefsRef.current = {};
      setColumnPreferencesLoaded(false);
      if (columnPrefsSaveTimerRef.current !== null) {
        window.clearTimeout(columnPrefsSaveTimerRef.current);
        columnPrefsSaveTimerRef.current = null;
      }
      return;
    }

    const prefRef = doc(db, 'userPreferences', user.uid);
    const unsubPrefs = onSnapshot(
      prefRef,
      (snap) => {
        if (snap.exists()) {
          const raw = snap.data() as { columnPreferences?: Record<string, unknown> };
          const incomingMap: Record<string, StoredColumnPrefsV2> = {};
          if (raw?.columnPreferences && typeof raw.columnPreferences === 'object') {
            for (const [modKey, val] of Object.entries(raw.columnPreferences)) {
              if (!val || typeof val !== 'object') continue;
              const obj = val as Partial<StoredColumnPrefsV2>;
              if (obj.visible && typeof obj.visible === 'object') {
                incomingMap[modKey] = {
                  version: 2,
                  visible: obj.visible as Record<string, boolean>,
                  pinned: Array.isArray(obj.pinned) ? obj.pinned.filter((x): x is string => typeof x === 'string') : [],
                  order: Array.isArray(obj.order) ? obj.order.filter((x): x is string => typeof x === 'string') : [],
                  updatedAtMs: typeof obj.updatedAtMs === 'number' ? obj.updatedAtMs : undefined,
                };
              }
            }
          }
          // Merge remote with any newer local unsaved entries
          const merged: Record<string, StoredColumnPrefsV2> = { ...incomingMap };
          for (const [modKey, localPref] of Object.entries(columnPrefsRef.current)) {
            const remotePref = incomingMap[modKey];
            if (!remotePref || (localPref.updatedAtMs ?? 0) > (remotePref.updatedAtMs ?? 0)) {
              merged[modKey] = localPref;
            }
          }
          columnPrefsRef.current = merged;
          setColumnPreferences(merged);
        } else {
          setColumnPreferences({ ...columnPrefsRef.current });
        }
        setColumnPreferencesLoaded(true);
      },
      (err) => {
        console.warn('Unable to sync user column preferences from Firestore:', err);
        setColumnPreferencesLoaded(true);
      }
    );

    return () => {
      unsubPrefs();
      if (columnPrefsSaveTimerRef.current !== null) {
        window.clearTimeout(columnPrefsSaveTimerRef.current);
        columnPrefsSaveTimerRef.current = null;
      }
    };
  }, [accessStatus, user]);

  const saveColumnPreference = useCallback(
    (moduleKey: string, pref: StoredColumnPrefsV2) => {
      const cleanKey = moduleKey.trim().slice(0, 60);
      if (!cleanKey) return;
      const sanitizedPref: StoredColumnPrefsV2 = {
        version: 2,
        visible: { ...pref.visible },
        pinned: [...pref.pinned],
        order: [...pref.order],
        updatedAtMs: pref.updatedAtMs ?? Date.now(),
      };
      const nextMap: Record<string, StoredColumnPrefsV2> = {
        ...columnPrefsRef.current,
        [cleanKey]: sanitizedPref,
      };
      // Enforce max 30 modules in Firestore map
      const entries = Object.entries(nextMap);
      const boundedMap: Record<string, StoredColumnPrefsV2> =
        entries.length <= 30 ? nextMap : Object.fromEntries(entries.slice(-30));

      columnPrefsRef.current = boundedMap;
      setColumnPreferences(boundedMap);

      if (accessStatus !== 'authorized' || !user) return;

      if (columnPrefsSaveTimerRef.current !== null) {
        window.clearTimeout(columnPrefsSaveTimerRef.current);
      }
      const targetUid = user.uid;
      columnPrefsSaveTimerRef.current = window.setTimeout(() => {
        columnPrefsSaveTimerRef.current = null;
        void setDoc(doc(db, 'userPreferences', targetUid), {
          uid: targetUid,
          columnPreferences: columnPrefsRef.current,
          updatedAt: serverTimestamp(),
        }).catch((err) => {
          console.warn('Failed to persist column preferences to Firestore:', err);
        });
      }, 500);
    },
    [accessStatus, user]
  );

  const localReadIdsRef = useRef<string[]>(localReadIds);
  useEffect(() => {
    localReadIdsRef.current = localReadIds;
  }, [localReadIds]);

  useEffect(() => {
    if (accessStatus !== 'authorized' || !user) {
      notificationsHydratedRef.current = false;
      seenNotificationIdsRef.current.clear();
      seenNotificationsUserRef.current = null;
      setStaff([]);
      setSettings([]);
      setCustomLetterTemplates([]);
      setFirmLetterhead(syncSharedFirmLetterheadCache(DEFAULT_FIRM_LETTERHEAD));
      setClients([]);
      setJobs([]);
      setHistory([]);
      setCalendarEvents([]);
      setNotifications([]);
      setCp204Records([]);
      setTaxPayments([]);
      setCorrespondenceRecords([]);
      setWorkDoneRecords([]);
      setLoading(false);
      return;
    }

    if (seenNotificationsUserRef.current !== user.uid) {
      notificationsHydratedRef.current = false;
      seenNotificationIdsRef.current.clear();
      seenNotificationsUserRef.current = user.uid;
    }

    setLoading(true);
    let settledCount = 0;
    const markSettled = () => {
      settledCount += 1;
      if (settledCount >= 11) {
        setLoading(false);
        setRefreshing(false);
        setLastRefreshedAt(new Date());
      }
    };

    const unsubStaff = onSnapshot(
      collection(db, 'staff'),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<StaffMember, 'id'>) }))
          .sort((a, b) => (a.staffId || '').localeCompare(b.staffId || ''));
        setStaff(list);
        markSettled();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'staff')
    );

    const unsubSettings = onSnapshot(
      collection(db, 'settings'),
      (snap) => {
        const rawDocs: Array<Record<string, unknown> & { id: string }> = snap.docs.map((d) => ({
          ...(d.data() as Record<string, unknown>),
          id: d.id,
        }));
        const sharedTemplates = extractCustomLetterTemplatesFromSettings(rawDocs);
        const sharedLetterhead = extractSharedFirmLetterheadFromSettings(rawDocs);
        const list = rawDocs
          .filter(
            (d) =>
              d.group !== CUSTOM_LETTER_TEMPLATE_SETTING_GROUP &&
              d.group !== FIRM_LETTERHEAD_SETTING_GROUP &&
              d.id !== FIRM_LETTERHEAD_SETTING_DOC_ID
          )
          .map((d) => d as unknown as SettingValue)
          .sort(
            (a, b) =>
              (a.group || '').localeCompare(b.group || '') || (a.sortOrder ?? 0) - (b.sortOrder ?? 0)
          );
        syncClientStatusSettings(list);
        setSettings(list);
        setCustomLetterTemplates(sharedTemplates);
        const resolvedLetterhead = syncSharedFirmLetterheadCache(
          sharedLetterhead || DEFAULT_FIRM_LETTERHEAD
        );
        setFirmLetterhead(resolvedLetterhead);
        markSettled();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'settings')
    );

    const unsubClients = onSnapshot(
      collection(db, 'clients'),
      (snap) => {
        const list = snap.docs
          .map((d) => hydrateClientRecord(d.id, d.data() as Partial<ClientRecord>))
          .sort((a, b) => (a.clientId || '').localeCompare(b.clientId || ''));
        setClients(list);
        markSettled();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'clients')
    );

    const unsubJobs = onSnapshot(
      collection(db, 'jobs'),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<TaxJob, 'id'>) }))
          .sort((a, b) =>
            (a.finalApplicableDeadline || a.dueDate || '9999-12-31').localeCompare(
              b.finalApplicableDeadline || b.dueDate || '9999-12-31'
            )
          );
        setJobs(list);
        markSettled();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'jobs')
    );

    const unsubHistory = onSnapshot(
      collection(db, 'history'),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<JobHistoryEntry, 'id'>) }))
          .sort((a, b) => {
            const ta = a.timestamp?.toMillis?.() ?? 0;
            const tb = b.timestamp?.toMillis?.() ?? 0;
            return tb - ta;
          });
        setHistory(list);
        markSettled();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'history')
    );

    const unsubCalendar = onSnapshot(
      collection(db, 'calendarEvents'),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<CalendarEvent, 'id'>) }))
          .sort((a, b) => (a.startDate || '').localeCompare(b.startDate || ''));
        setCalendarEvents(list);
        markSettled();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'calendarEvents')
    );

    const unsubNotifications = onSnapshot(
      collection(db, 'notifications'),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<NotificationItem, 'id'>) }))
          .sort((a, b) => {
            const ta = a.createdAt?.toMillis?.() ?? 0;
            const tb = b.createdAt?.toMillis?.() ?? 0;
            return tb - ta;
          });

        if (!notificationsHydratedRef.current) {
          for (const item of list) {
            seenNotificationIdsRef.current.add(item.id);
          }
          notificationsHydratedRef.current = true;
        } else {
          const brandNewUnread: NotificationItem[] = [];
          const {
            userEmail: curEmail,
            staffProfile: curProfile,
            role: curRole,
          } = latestAuthContextRef.current;
          const curLocalRead = localReadIdsRef.current;
          const curStaff = staffRef.current;

          for (const item of list) {
            if (seenNotificationIdsRef.current.has(item.id)) continue;
            seenNotificationIdsRef.current.add(item.id);
            const authorLower = (item.authorEmail || '').trim().toLowerCase();
            const curEmailLower = (curEmail || '').trim().toLowerCase();
            if (authorLower && curEmailLower && authorLower === curEmailLower) continue;
            if (
              isNotificationUnreadForUser(
                item,
                curEmail,
                curProfile,
                curRole,
                curLocalRead,
                curStaff
              )
            ) {
              brandNewUnread.push(item);
            }
          }

          if (brandNewUnread.length > 0 && brandNewUnread.length <= 3) {
            for (const item of brandNewUnread) {
              const headline = formatNotificationToastHeadline(item);
              const rawMsg = (item.message || '').trim();
              const subtitle =
                rawMsg && rawMsg !== item.title && rawMsg.length > 0
                  ? rawMsg.slice(0, 140)
                  : undefined;
              showToast(headline, 'notification', 7000, {
                subtitle,
                actionLabel: item.relatedModule
                  ? 'Click to open record →'
                  : 'Click to open Notification Center →',
                onClick: () => notificationToastClickHandlerRef.current?.(item),
              });
            }
          } else if (brandNewUnread.length > 3) {
            const latest = brandNewUnread[0];
            showToast(
              `${brandNewUnread.length} new notifications received`,
              'notification',
              7000,
              {
                subtitle: formatNotificationToastHeadline(latest),
                actionLabel: 'Click to open Notification Center →',
                onClick: () => notificationToastClickHandlerRef.current?.(latest),
              }
            );
          }
        }

        setNotifications(list);
        markSettled();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'notifications')
    );

    const unsubCp204 = onSnapshot(
      collection(db, 'cp204'),
      (snap) => {
        const list = snap.docs
          .map((d) => {
            const raw = d.data() as Partial<Cp204Record>;
            const revisions = normalizeCp204Revisions(raw.revisions);
            const instalments = normalizeCp204Instalments(raw.instalments);
            const originalEstimatedTax = safeNum(raw.originalEstimatedTax);
            const currentEstimatedTax = computeCp204CurrentEstimatedTax(
              originalEstimatedTax,
              revisions
            );
            return {
              id: d.id,
              cp204Id: raw.cp204Id ?? d.id,
              clientId: raw.clientId ?? '',
              clientName: raw.clientName ?? '',
              ya: raw.ya ?? '',
              fye: raw.fye ?? '',
              basisPeriodStart: raw.basisPeriodStart ?? '',
              basisPeriodEnd: raw.basisPeriodEnd ?? '',
              originalEstimatedTax,
              originalSubmissionDate: raw.originalSubmissionDate ?? '',
              currentEstimatedTax,
              statutoryCp204DueDate: raw.statutoryCp204DueDate ?? '',
              revision6thDueDate: raw.revision6thDueDate ?? '',
              revision9thDueDate: raw.revision9thDueDate ?? '',
              revision11thDueDate: raw.revision11thDueDate ?? '',
              linkedJobId: raw.linkedJobId ?? '',
              pic: raw.pic ?? '',
              previousPic: raw.previousPic ?? '',
              reviewer: raw.reviewer ?? '',
              status: raw.status ?? 'In Progress',
              acknowledgementUrl: raw.acknowledgementUrl ?? '',
              remarks: raw.remarks ?? '',
              revisions,
              instalments,
              createdBy: raw.createdBy ?? '',
              updatedBy: raw.updatedBy,
              createdAt: raw.createdAt,
              updatedAt: raw.updatedAt,
            } as Cp204Record;
          })
          .sort(
            (a, b) =>
              (b.ya || '').localeCompare(a.ya || '') ||
              (a.clientName || '').localeCompare(b.clientName || '')
          );
        setCp204Records(list);
        markSettled();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'cp204')
    );

    const unsubTaxPayments = onSnapshot(
      collection(db, 'taxPayments'),
      (snap) => {
        const list = snap.docs
          .map((d) => {
            const raw = d.data() as Partial<TaxPaymentRecord>;
            const amountDue = Math.max(0, safeNum(raw.amountDue));
            const amountPaid = Math.max(0, safeNum(raw.amountPaid));
            return {
              id: d.id,
              paymentId: raw.paymentId ?? d.id,
              clientId: raw.clientId ?? '',
              clientName: raw.clientName ?? '',
              paymentType: raw.paymentType ?? 'CP204 Instalment',
              ya: raw.ya ?? '',
              referenceCaseNo: raw.referenceCaseNo ?? '',
              dueDate: raw.dueDate ?? '',
              amountDue,
              amountPaid,
              outstandingAmount: Math.max(0, Math.round((amountDue - amountPaid) * 100) / 100),
              paymentDate: raw.paymentDate ?? '',
              paymentReference: raw.paymentReference ?? '',
              verificationStatus: raw.verificationStatus ?? 'Not Verified',
              followUpStatus: raw.followUpStatus ?? 'Pending',
              pic: raw.pic ?? '',
              remarks: raw.remarks ?? '',
              createdBy: raw.createdBy ?? '',
              updatedBy: raw.updatedBy,
              createdAt: raw.createdAt,
              updatedAt: raw.updatedAt,
            } as TaxPaymentRecord;
          })
          .sort((a, b) => (a.dueDate || '9999-12-31').localeCompare(b.dueDate || '9999-12-31'));
        setTaxPayments(list);
        markSettled();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'taxPayments')
    );

    const unsubCorrespondence = onSnapshot(
      collection(db, 'correspondence'),
      (snap) => {
        const list = snap.docs
          .map((d) => {
            const raw = d.data() as Partial<CorrespondenceRecord>;
            const resolvedIsGenerated = isGeneratedLetterRecord(raw);
            const resolvedSource: CorrespondenceSource = resolvedIsGenerated
              ? 'generated'
              : 'correspondence';
            const resolvedGenerationMode: LetterGenerationMode | undefined = resolvedIsGenerated
              ? raw.generationMode === 'batch' || raw.generationMode === 'single'
                ? raw.generationMode
                : (raw.remarks || '').trim().startsWith('[Batch:')
                  ? 'batch'
                  : 'single'
              : undefined;
            return {
              id: d.id,
              correspondenceId: raw.correspondenceId ?? d.id,
              clientId: raw.clientId ?? '',
              clientName: raw.clientName ?? '',
              ya: raw.ya ?? '',
              jobId: raw.jobId ?? '',
              dateReceived: raw.dateReceived ?? '',
              methodReceived: raw.methodReceived ?? 'Email',
              category: raw.category ?? 'LHDN',
              letterType: raw.letterType ?? 'Notice',
              letterSubject: raw.letterSubject ?? '',
              letterReferenceNo: raw.letterReferenceNo ?? '',
              detailedInformation: raw.detailedInformation ?? '',
              dueDate: raw.dueDate ?? '',
              actionRequired: raw.actionRequired ?? '',
              pic: raw.pic ?? '',
              actionStatus: raw.actionStatus ?? 'Pending',
              actionDate: raw.actionDate ?? '',
              remarks: raw.remarks ?? '',
              attachmentUrl: raw.attachmentUrl ?? '',
              source: resolvedSource,
              generationMode: resolvedGenerationMode,
              letterDirection:
                resolvedIsGenerated
                  ? 'Generated'
                  : raw.letterDirection
                    ? 'Logged'
                    : undefined,
              letterTemplateKey: raw.letterTemplateKey ?? '',
              letterTemplateName: raw.letterTemplateName ?? '',
              recipientName: raw.recipientName ?? '',
              recipientAddress: raw.recipientAddress ?? '',
              letterBody: raw.letterBody ?? '',
              createdBy: raw.createdBy ?? '',
              updatedBy: raw.updatedBy,
              createdAt: raw.createdAt,
              updatedAt: raw.updatedAt,
            } as CorrespondenceRecord;
          })
          .sort((a, b) => (b.dateReceived || '').localeCompare(a.dateReceived || ''));
        setCorrespondenceRecords(list);
        markSettled();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'correspondence')
    );

    const unsubWorkDone = onSnapshot(
      collection(db, 'workDone'),
      (snap) => {
        const list = snap.docs
          .map((d) => {
            const raw = d.data() as Partial<WorkDoneRecord>;
            const optNum = (v: unknown): number | null =>
              v === null || v === undefined || v === '' ? null : safeNum(v as number);
            const hodPrice = optNum(raw.hodPrice);
            const additionalCharges = safeNum(raw.additionalCharges);
            const finalPrice = Math.round(((hodPrice ?? 0) + additionalCharges) * 100) / 100;
            const sstAmount = optNum(raw.sstAmount);
            const totalInvoiceAmount = Math.round((finalPrice + (sstAmount ?? 0)) * 100) / 100;
            return {
              id: d.id,
              workDoneId: raw.workDoneId ?? d.id,
              jobId: raw.jobId ?? '',
              clientId: raw.clientId ?? '',
              clientName: raw.clientName ?? '',
              ya: raw.ya ?? '',
              jobType: raw.jobType ?? '',
              pic: raw.pic ?? '',
              reviewer: raw.reviewer ?? '',
              jobStatus: raw.jobStatus ?? '',
              workDoneDescription: raw.workDoneDescription ?? '',
              pricingMode: raw.pricingMode === 'Individual Allocation' ? 'Individual Allocation' : 'Overall Fee',
              feeAllocations: Array.isArray(raw.feeAllocations)
                ? raw.feeAllocations.map((a, idx) => ({
                    lineNo: Number(a.lineNo || idx + 1),
                    description: String(a.description || ''),
                    fee: safeNum(a.fee),
                  }))
                : [],
              auditFee: optNum(raw.auditFee),
              quotationPrice: optNum(raw.quotationPrice),
              priorYearPrice: optNum(raw.priorYearPrice),
              hodPrice,
              additionalCharges,
              finalPrice,
              sstAmount,
              totalInvoiceAmount,
              workDoneStatus: raw.workDoneStatus ?? 'Draft',
              financeInvoiceStatus: raw.financeInvoiceStatus ?? 'Not Submitted',
              invoiceNo: raw.invoiceNo ?? '',
              issueDate: raw.issueDate ?? '',
              cancellationDate: raw.cancellationDate ?? '',
              cancellationReason: raw.cancellationReason ?? '',
              remarks: raw.remarks ?? '',
              createdBy: raw.createdBy ?? '',
              updatedBy: raw.updatedBy,
              createdAt: raw.createdAt,
              updatedAt: raw.updatedAt,
            } as WorkDoneRecord;
          })
          .sort((a, b) => (b.workDoneId || '').localeCompare(a.workDoneId || ''));
        setWorkDoneRecords(list);
        markSettled();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'workDone')
    );

    return () => {
      unsubStaff();
      unsubSettings();
      unsubClients();
      unsubJobs();
      unsubHistory();
      unsubCalendar();
      unsubNotifications();
      unsubCp204();
      unsubTaxPayments();
      unsubCorrespondence();
      unsubWorkDone();
    };
  }, [accessStatus, user, refreshNonce]);

  // Admin & Manager-HOD real-time listener for practice-wide immutable auditLogs (sorted newest first)
  useEffect(() => {
    if (accessStatus !== 'authorized' || !user || !canAccessAdmin) {
      setAuditLogs([]);
      return;
    }

    const unsubAuditLogs = onSnapshot(
      collection(db, 'auditLogs'),
      (snap) => {
        const list: AuditLogEntry[] = snap.docs
          .map((d) => {
            const raw = d.data() as Record<string, unknown>;
            const ts = (raw.timestamp ?? raw.createdAt) as AuditLogEntry['timestamp'];
            const userEmail = String(raw.userEmail ?? raw.email ?? raw.actorEmail ?? '').trim();
            const userName = String(
              raw.userName ?? raw.staffName ?? raw.user ?? raw.actorName ?? userEmail ?? 'System'
            ).trim();
            const userStaffId = String(raw.userStaffId ?? raw.staffId ?? '').trim();
            const moduleName = String(raw.module ?? raw.collection ?? 'General').trim();
            const actionName = String(raw.action ?? 'UPDATED').trim();
            const recordId = String(raw.recordId ?? raw.entityId ?? raw.docId ?? d.id).trim();
            const clientId = String(raw.clientId ?? '').trim();
            const clientName = String(raw.clientName ?? '').trim();
            const details = String(raw.details ?? raw.summary ?? raw.remarks ?? '').trim();
            return {
              id: d.id,
              timestamp: ts,
              userEmail,
              userName,
              userStaffId: userStaffId || undefined,
              module: moduleName,
              action: actionName,
              recordId,
              clientId: clientId || undefined,
              clientName: clientName || undefined,
              details,
            };
          })
          .sort((a, b) => {
            const ta = a.timestamp?.toMillis?.() ?? 0;
            const tb = b.timestamp?.toMillis?.() ?? 0;
            return tb - ta;
          });
        setAuditLogs(list);
      },
      (err) => {
        console.warn('Unable to sync auditLogs from Firestore:', err);
      }
    );

    return () => unsubAuditLogs();
  }, [accessStatus, user, canAccessAdmin, refreshNonce]);

  const writeAuditLog = useCallback(
    async (entry: AuditLogWritePayload): Promise<void> => {
      if (accessStatus !== 'authorized' || !user?.email || isReadOnly) return;
      const actorEmail = clampStr(user.email.trim(), 160);
      if (actorEmail.length < 3) return;
      const actorName = clampStr(
        staffProfile?.staffName || user.displayName || actorEmail.split('@')[0] || 'Staff',
        120
      );
      const actorStaffId = clampStr(staffProfile?.staffId || '', 40);
      const moduleClean = clampStr(entry.module || 'General', 60) || 'General';
      const actionClean = clampStr(entry.action || 'UPDATED', 64) || 'UPDATED';
      const recordIdClean = clampStr(entry.recordId || 'RECORD', 128) || 'RECORD';
      const detailsClean = clampStr(entry.details || `${actionClean} ${recordIdClean}`, 1500) || actionClean;
      const clientIdClean = clampStr(entry.clientId || '', 60);
      const clientNameClean = clampStr(entry.clientName || '', 240);

      const logId = sanitizeDocId(
        `AUD_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
      );

      const payload: Record<string, unknown> = {
        timestamp: serverTimestamp(),
        userEmail: actorEmail,
        userName: actorName,
        module: moduleClean,
        action: actionClean,
        recordId: recordIdClean,
        details: detailsClean,
      };
      if (actorStaffId) payload.userStaffId = actorStaffId;
      if (clientIdClean) payload.clientId = clientIdClean;
      if (clientNameClean) payload.clientName = clientNameClean;

      try {
        await setDoc(doc(db, 'auditLogs', logId), payload);
      } catch (err) {
        console.warn('Failed to write audit log entry:', err);
      }
    },
    [accessStatus, user, staffProfile, isReadOnly]
  );

  const emitNotification = useCallback(
    async (params: {
      type: Exclude<NotificationType, 'announcement' | 'suggestion' | 'system'>;
      title: string;
      message: string;
      targetRole: NotificationTargetRole;
      targetPics?: Array<string | undefined | null>;
      relatedModule?: NavRoute;
      relatedRecordId?: string;
      relatedClientName?: string;
    }): Promise<void> => {
      if (accessStatus !== 'authorized' || !user?.email || !staffProfile || isReadOnly) return;
      const actorEmail = clampStr(user.email.trim(), 160);
      if (actorEmail.length < 3) return;
      const actorName = clampStr(
        staffProfile.staffName || user.displayName || actorEmail.split('@')[0] || 'Staff',
        120
      );
      const actorRole = clampStr(staffProfile.role || 'Staff', 40) || 'Staff';
      const authorKey = emailToStaffKey(actorEmail);
      const resolvedTargets = resolveStaffTargets(params.targetPics || [], staffRef.current);

      const prefixMap: Record<typeof params.type, string> = {
        new_client: 'NCL',
        client_status_changed: 'CST',
        job_assigned: 'JAS',
        job_reassigned: 'JRE',
      };
      const docId = sanitizeDocId(
        `${prefixMap[params.type]}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
      );

      const cleanTitle = clampStr(params.title, 160) || 'Practice Notification';
      const cleanMessage = clampStr(params.message, 2000) || cleanTitle;

      const payload: Record<string, unknown> = {
        type: params.type,
        title: cleanTitle,
        message: cleanMessage,
        authorEmail: actorEmail,
        authorName: actorName || 'Staff',
        authorRole: actorRole,
        targetRole: params.targetRole,
        readBy: [authorKey],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      if (resolvedTargets.targetStaffKeys.length > 0) {
        payload.targetStaffKeys = resolvedTargets.targetStaffKeys;
      }
      if (resolvedTargets.targetStaffNames.length > 0) {
        payload.targetStaffNames = resolvedTargets.targetStaffNames;
      }
      if (params.relatedModule) {
        payload.relatedModule = clampStr(params.relatedModule, 40);
      }
      if (params.relatedRecordId) {
        const cleanRecId = clampStr(params.relatedRecordId, 128);
        if (cleanRecId) payload.relatedRecordId = cleanRecId;
      }
      if (params.relatedClientName) {
        const cleanClientName = clampStr(params.relatedClientName, 200);
        if (cleanClientName) payload.relatedClientName = cleanClientName;
      }

      try {
        await setDoc(doc(db, 'notifications', docId), payload);
      } catch (err) {
        console.warn('Failed to emit workflow notification:', err);
      }
    },
    [accessStatus, user, staffProfile, isReadOnly, staff]
  );

  const refreshAll = useCallback(() => {
    setRefreshing(true);
    setRefreshNonce((n) => n + 1);
  }, []);

  const getSettingsByGroup = useCallback(
    (group: string, includeInactive = false) => {
      const normalized = normalizeSettingGroup(group);
      const matched = settings
        .filter(
          (s) =>
            normalizeSettingGroup(s.group) === normalized && (includeInactive || s.active)
        )
        .sort((a, b) => {
          if (a.active !== b.active) return a.active ? -1 : 1;
          return a.sortOrder - b.sortOrder;
        });

      // Deduplicate by case-insensitive displayName so legacy underscore/space duplicates
      // never render duplicate dropdown entries.
      const seen = new Set<string>();
      const deduped: SettingValue[] = [];
      for (const item of matched) {
        const key = (item.displayName || item.code || '').trim().toLowerCase();
        if (!key || seen.has(key)) continue;
        seen.add(key);
        deduped.push(item);
      }
      return deduped;
    },
    [settings]
  );

  const settingsIndex = useMemo(() => {
    const map = new Map<string, SettingValue>();
    for (const s of settings) {
      const normGroup = normalizeSettingGroup(s.group);
      const displayKey = (s.displayName || '').trim().toLowerCase();
      const codeKey = (s.code || '').trim().toLowerCase();
      if (displayKey) {
        map.set(`${normGroup}::${displayKey}`, s);
        map.set(`ANY::${displayKey}`, s);
      }
      if (codeKey) {
        map.set(`${normGroup}::${codeKey}`, s);
        map.set(`ANY::${codeKey}`, s);
      }
    }
    return map;
  }, [settings]);

  const resolveSettingBadge = useCallback(
    (group: string, value: string | undefined | null) => {
      const raw = (value ?? '').trim();
      if (!raw) return { label: '—', color: '#64748B' };
      const normGroup = normalizeSettingGroup(group);
      const key = raw.toLowerCase();
      const matched =
        settingsIndex.get(`${normGroup}::${key}`) ?? settingsIndex.get(`ANY::${key}`);

      if (matched) {
        return { label: matched.displayName, color: matched.badgeColor };
      }

      if (key === 'pending mitrs') {
        return { label: raw, color: '#0369A1' };
      }
      if (key === 'completed' && normGroup === 'JOB STATUS') {
        return { label: raw, color: '#CA8A04' };
      }

      if (key.includes('self-submit') || key.includes('self submit')) {
        return { label: raw, color: '#0F766E' };
      }
      if (key.includes('exempt')) {
        return { label: raw, color: '#047857' };
      }
      if (key.includes('inactive')) {
        return { label: raw, color: '#64748B' };
      }
      if (
        key.includes('resigned') ||
        key.includes('overdue') ||
        key.includes('over due') ||
        key.includes('urgent') ||
        key.includes('cancel') ||
        key.includes('revoked') ||
        key.includes('hold')
      ) {
        return { label: raw, color: '#B91C1C' };
      }
      if (
        key.includes('active') ||
        key.includes('completed') ||
        key.includes('paid') ||
        key.includes('filed') ||
        key.includes('submitted') ||
        key.includes('approved') ||
        key.includes('appointed') ||
        key.includes('collected') ||
        key.includes('received')
      ) {
        return { label: raw, color: '#15803D' };
      }
      if (
        key.includes('pending') ||
        key.includes('follow up') ||
        key.includes('winding') ||
        key.includes('unpaid') ||
        key.includes('open') ||
        key.includes('high')
      ) {
        return { label: raw, color: '#B45309' };
      }
      if (key.includes('progress') || key.includes('review') || key.includes('draft')) {
        return { label: raw, color: '#0369A1' };
      }
      return { label: raw, color: '#475569' };
    },
    [settingsIndex]
  );

  const getHistoryForJob = useCallback(
    (jobId: string) => history.filter((h) => h.jobId === jobId),
    [history]
  );

  // ---------------------- STAFF CRUD ----------------------
  const saveStaffMember = useCallback(
    async (
      member: Omit<StaffMember, 'id' | 'createdAt' | 'updatedAt'>,
      isEdit = false,
      existingDocId?: string
    ) => {
      const normalizedEmail = clampStr((member.email || '').toLowerCase(), 160);
      const staffIdClean = clampStr(member.staffId, 32);
      const targetDocId = normalizedEmail
        ? emailToStaffKey(normalizedEmail)
        : existingDocId || `STF_${sanitizeDocId(staffIdClean || 'STAFF')}`;
      const ref = doc(db, 'staff', targetDocId);
      const isMigratingPlaceholder = Boolean(isEdit && existingDocId && existingDocId !== targetDocId);
      const existingStaffRec = existingDocId
        ? staff.find((s) => s.id === existingDocId)
        : undefined;

      try {
        if (isEdit && !isMigratingPlaceholder) {
          // updateDoc preserves existing lastLoginAt, uid, noLogin, and createdAt untouched
          await updateDoc(ref, {
            staffId: staffIdClean,
            staffName: clampStr(member.staffName, 120),
            email: normalizedEmail,
            role: member.role,
            active: Boolean(member.active),
            department: clampStr(member.department, 80),
            designation: clampStr(member.designation, 80),
            phone: clampStr(member.phone, 40),
            joinDate: clampStr(member.joinDate, 20),
            leaveDate: clampStr(member.leaveDate, 20),
            updatedAt: serverTimestamp(),
          });
        } else {
          const resolvedLastLoginAt = member.lastLoginAt ?? existingStaffRec?.lastLoginAt;
          const resolvedNoLogin = member.noLogin ?? existingStaffRec?.noLogin;
          const createPayload: Record<string, unknown> = {
            staffId: staffIdClean,
            staffName: clampStr(member.staffName, 120),
            email: normalizedEmail,
            role: member.role,
            active: Boolean(member.active),
            department: clampStr(member.department, 80),
            designation: clampStr(member.designation, 80),
            phone: clampStr(member.phone, 40),
            joinDate: clampStr(member.joinDate, 20),
            leaveDate: clampStr(member.leaveDate, 20),
            uid: clampStr(member.uid || existingStaffRec?.uid, 128),
            createdAt: existingStaffRec?.createdAt ?? serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          if (resolvedLastLoginAt) {
            createPayload.lastLoginAt = resolvedLastLoginAt;
          }
          if (typeof resolvedNoLogin === 'boolean') {
            createPayload.noLogin = resolvedNoLogin;
          }
          await setDoc(ref, createPayload);
          if (isMigratingPlaceholder && existingDocId) {
            await deleteDoc(doc(db, 'staff', existingDocId));
          }
        }
        void writeAuditLog({
          module: 'Staff Directory',
          action: isEdit ? 'Updated' : 'Created',
          recordId: staffIdClean || targetDocId,
          details: `${isEdit ? 'Updated' : 'Added'} staff ${staffIdClean} — ${clampStr(
            member.staffName,
            120
          )} (${member.role}, ${member.active ? 'Active' : 'Inactive'}${
            member.leaveDate ? `, Leave: ${member.leaveDate}` : ''
          })`,
        });
      } catch (err) {
        handleFirestoreError(
          err,
          isEdit && !isMigratingPlaceholder ? OperationType.UPDATE : OperationType.CREATE,
          `staff/${targetDocId}`
        );
      }
    },
    [staff, writeAuditLog]
  );

  const deleteStaffMember = useCallback(
    async (id: string) => {
      const prev = staff.find((s) => s.id === id);
      try {
        await deleteDoc(doc(db, 'staff', id));
        void writeAuditLog({
          module: 'Staff Directory',
          action: 'Deleted',
          recordId: prev?.staffId || id,
          details: `Deleted staff ${prev ? `${prev.staffId} — ${prev.staffName} (${prev.email || 'no email'})` : id}`,
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `staff/${id}`);
      }
    },
    [staff, writeAuditLog]
  );

  // ---------------------- SETTINGS CRUD ----------------------
  const saveSetting = useCallback(
    async (setting: Omit<SettingValue, 'createdAt' | 'updatedAt'>, isEdit = false) => {
      const normalizedGroup = normalizeSettingGroup(setting.group);
      const docId = sanitizeDocId(setting.id || `${normalizedGroup}_${setting.code}`);
      const ref = doc(db, 'settings', docId);
      const hex = /^#[0-9a-fA-F]{6}$/.test(setting.badgeColor) ? setting.badgeColor : '#475569';
      const allowedHighlightColors: readonly ClientNameHighlightColor[] =
        CLIENT_NAME_HIGHLIGHT_COLORS;
      const allowedInactiveBuckets: readonly ClientStatusInactiveBucket[] = [
        'auto',
        'active',
        'inactive',
      ];
      const payload: Record<string, unknown> = {
        group: clampStr(normalizedGroup, 64),
        code: clampStr(setting.code.toUpperCase(), 64),
        displayName: clampStr(setting.displayName, 120),
        module: clampStr(setting.module, 64), // allows empty ""
        badgeColor: hex,
        active: Boolean(setting.active),
        sortOrder: Math.max(0, Math.min(9999, Math.round(safeNum(setting.sortOrder)))),
        updatedAt: serverTimestamp(),
      };
      if (normalizedGroup === 'CLIENT STATUS') {
        payload.nameHighlightColor =
          setting.nameHighlightColor &&
          allowedHighlightColors.includes(setting.nameHighlightColor)
            ? setting.nameHighlightColor
            : 'default';
        payload.inactiveBucket =
          setting.inactiveBucket && allowedInactiveBuckets.includes(setting.inactiveBucket)
            ? setting.inactiveBucket
            : 'auto';
      }
      const validJobStatusCategory =
        normalizedGroup === 'JOB STATUS' &&
        setting.category &&
        JOB_STATUS_CATEGORIES.includes(setting.category)
          ? setting.category
          : undefined;
      if (validJobStatusCategory) {
        payload.category = validJobStatusCategory;
      } else if (isEdit) {
        payload.category = deleteField();
      }
      try {
        if (isEdit) {
          await updateDoc(ref, payload);
        } else {
          await setDoc(ref, { ...payload, createdAt: serverTimestamp() });
        }
        const extraNote =
          normalizedGroup === 'CLIENT STATUS'
            ? `, Name Color: ${String(payload.nameHighlightColor)}, Count As: ${String(payload.inactiveBucket)}`
            : validJobStatusCategory
              ? `, Category: ${validJobStatusCategory}`
              : '';
        void writeAuditLog({
          module: 'Controlled Values',
          action: isEdit ? 'Updated' : 'Created',
          recordId: docId,
          details: `${isEdit ? 'Updated' : 'Created'} [${String(payload.group)}] ${String(payload.displayName)} (Code: ${String(payload.code)}, Active: ${payload.active ? 'Yes' : 'No'}${extraNote})`,
        });
      } catch (err) {
        handleFirestoreError(
          err,
          isEdit ? OperationType.UPDATE : OperationType.CREATE,
          `settings/${docId}`
        );
      }
    },
    [writeAuditLog]
  );

  const deleteSetting = useCallback(
    async (id: string) => {
      const prev = settings.find((s) => s.id === id);
      try {
        await deleteDoc(doc(db, 'settings', id));
        void writeAuditLog({
          module: 'Controlled Values',
          action: 'Deleted',
          recordId: id,
          details: `Deleted setting ${prev ? `[${prev.group}] ${prev.displayName}` : id}`,
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `settings/${id}`);
      }
    },
    [settings, writeAuditLog]
  );

  // ---------------------- SHARED CUSTOM LETTER TEMPLATES CRUD ----------------------
  const saveSharedCustomLetterTemplate = useCallback(
    async (input: SaveCustomLetterTemplateInput): Promise<SavedCustomLetterTemplate> => {
      if (!isManagerOrAdmin) {
        throw new Error('Only Admin or Manager-HOD users can save or edit shared custom templates.');
      }
      const existing = input.id
        ? customLetterTemplates.find((t) => t.id === input.id) || null
        : null;
      const actor = clampStr(
        staffProfile?.staffName || user?.email || staffProfile?.email || 'Admin',
        160
      );
      const { docId, saved, firestoreFields } = buildCustomLetterTemplateSettingDoc(
        input,
        existing,
        actor
      );
      const ref = doc(db, 'settings', docId);
      const isEdit = Boolean(existing);
      const previousTemplates = customLetterTemplates;

      // Immediately update shared DataContext state so LettersSubView and GenerateLetterModal
      // reflect the new/updated template without waiting for a slow network round-trip.
      setCustomLetterTemplates((prev) => [
        saved,
        ...prev.filter((t) => t.id !== docId && (!input.id || t.id !== input.id)),
      ]);

      try {
        if (isEdit) {
          await setDoc(
            ref,
            {
              ...firestoreFields,
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          );
        } else {
          await setDoc(ref, {
            ...firestoreFields,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        void writeAuditLog({
          module: 'Correspondence',
          action: isEdit ? 'Updated' : 'Created',
          recordId: docId,
          details: `${isEdit ? 'Updated' : 'Created'} shared custom letter template "${saved.name}" (${saved.group})`,
        });
        return saved;
      } catch (err) {
        if (isFirestoreOfflineError(err)) {
          // Firestore persistentLocalCache queues the write automatically until reconnection
          return saved;
        }
        setCustomLetterTemplates(previousTemplates);
        try {
          handleFirestoreError(
            err,
            isEdit ? OperationType.UPDATE : OperationType.CREATE,
            `settings/${docId}`
          );
        } catch {
          // Logged structured Firestore error; throw a clean human-readable message for UI feedback
        }
        const rawMsg = err instanceof Error ? err.message : String(err);
        if (/permission|insufficient/i.test(rawMsg)) {
          throw new Error(
            'Permission denied: only Admin or Manager-HOD users can save shared templates.'
          );
        }
        throw new Error(rawMsg || 'Could not save shared custom template.');
      }
    },
    [isManagerOrAdmin, customLetterTemplates, staffProfile, user, writeAuditLog]
  );

  const deleteSharedCustomLetterTemplate = useCallback(
    async (id: string): Promise<void> => {
      if (!isManagerOrAdmin) {
        throw new Error('Only Admin or Manager-HOD users can delete shared custom templates.');
      }
      const cleanId = (id || '').trim();
      if (!cleanId || isBuiltInLetterTemplateKey(cleanId)) {
        throw new Error('Built-in standard templates are read-only and cannot be deleted.');
      }
      const prevTarget = customLetterTemplates.find((t) => t.id === cleanId);
      const previousTemplates = customLetterTemplates;

      setCustomLetterTemplates((prev) => prev.filter((t) => t.id !== cleanId));

      try {
        await deleteDoc(doc(db, 'settings', cleanId));
        void writeAuditLog({
          module: 'Correspondence',
          action: 'Deleted',
          recordId: cleanId,
          details: `Deleted shared custom letter template "${prevTarget?.name || cleanId}"`,
        });
      } catch (err) {
        if (isFirestoreOfflineError(err)) {
          return;
        }
        setCustomLetterTemplates(previousTemplates);
        try {
          handleFirestoreError(err, OperationType.DELETE, `settings/${cleanId}`);
        } catch {
          // Logged structured Firestore error; throw a clean human-readable message for UI feedback
        }
        const rawMsg = err instanceof Error ? err.message : String(err);
        if (/permission|insufficient/i.test(rawMsg)) {
          throw new Error(
            'Permission denied: only Admin or Manager-HOD users can delete shared templates.'
          );
        }
        throw new Error(rawMsg || 'Could not delete shared custom template.');
      }
    },
    [isManagerOrAdmin, customLetterTemplates, writeAuditLog]
  );

  // ---------------------- SHARED FIRM LETTERHEAD SETTINGS ----------------------
  const saveSharedFirmLetterhead = useCallback(
    async (nextConfig: FirmLetterheadConfig): Promise<FirmLetterheadConfig> => {
      if (!isManagerOrAdmin) {
        throw new Error('Only Admin or Manager-HOD users can save shared firm letterhead settings.');
      }
      const actor = clampStr(
        staffProfile?.staffName || user?.email || staffProfile?.email || 'Admin',
        160
      );

      // Auto-resize/compress any embedded base64 logo under ~200 KB and sanitize all fields before writing
      const prepared = await prepareFirmLetterheadForSharedSave(nextConfig);
      const { docId, normalized, firestoreFields } = buildFirmLetterheadSettingDoc(prepared, actor);

      try {
        const ref = doc(db, 'settings', docId);
        // Full document replace (no merge) so cleared logos or legacy alias fields never linger
        await setDoc(ref, {
          ...firestoreFields,
          updatedAt: serverTimestamp(),
        });

        const synced = syncSharedFirmLetterheadCache(normalized);
        setFirmLetterhead(synced);

        void writeAuditLog({
          module: 'Correspondence',
          action: 'Updated',
          recordId: docId,
          details: `Updated shared firm letterhead settings (${synced.firmName}, logo height ${synced.logoHeightPx}px${
            synced.uploadedLogoDataUrl ? ', embedded logo' : ''
          })`,
        });
        return synced;
      } catch (err) {
        try {
          handleFirestoreError(err, OperationType.UPDATE, `settings/${docId}`);
        } catch {
          // Logged structured Firestore error; throw a clean human-readable message for UI feedback
        }
        const rawMsg = err instanceof Error ? err.message : String(err);
        if (/permission|insufficient/i.test(rawMsg)) {
          throw new Error(
            'Permission denied: only Admin or Manager-HOD users can save shared firm letterhead settings.'
          );
        }
        if (/exceeds the maximum allowed size|maximum size|too large|bytes/i.test(rawMsg)) {
          throw new Error(
            'Uploaded logo is too large for shared firm settings. Please upload a smaller PNG or JPG logo (under 200 KB).'
          );
        }
        if (isFirestoreOfflineError(err)) {
          throw new Error(
            'Could not reach Firestore to save shared letterhead settings. Please check your connection and try again.'
          );
        }
        throw new Error(rawMsg || 'Could not save shared firm letterhead settings.');
      }
    },
    [isManagerOrAdmin, staffProfile, user, writeAuditLog]
  );

  const resetSharedFirmLetterhead = useCallback(async (): Promise<FirmLetterheadConfig> => {
    return await saveSharedFirmLetterhead({ ...DEFAULT_FIRM_LETTERHEAD });
  }, [saveSharedFirmLetterhead]);

  const seedDefaultSettings = useCallback(async (): Promise<number> => {
    const existingById = new Map(settings.map((s) => [s.id, s]));
    const existingGroupDisplayKeys = new Set(
      settings.map(
        (s) => `${normalizeSettingGroup(s.group)}::${(s.displayName || '').trim().toLowerCase()}`
      )
    );
    const toCreate = DEFAULT_MALAYSIAN_TAX_SETTINGS.filter((item) => {
      if (existingById.has(item.id)) return false;
      const key = `${normalizeSettingGroup(item.group)}::${item.displayName.trim().toLowerCase()}`;
      return !existingGroupDisplayKeys.has(key);
    });
    // Also upgrade legacy underscore/EINVOICE_STATUS default docs to normalized group names & v4.8 thresholds
    const toUpgrade = DEFAULT_MALAYSIAN_TAX_SETTINGS.filter((item) => {
      const existing = existingById.get(item.id);
      if (!existing) return false;
      const normTarget = normalizeSettingGroup(item.group);
      return Boolean(
        existing.group !== normTarget ||
          (normTarget === 'E INVOICE STATUS' &&
            (existing.displayName === 'Phase 4 (RM1M–5M)' ||
              existing.displayName === 'Exempt (<RM500k)'))
      );
    });

    if (toCreate.length === 0 && toUpgrade.length === 0) return 0;

    try {
      const batch = writeBatch(db);
      for (const item of toCreate) {
        const ref = doc(db, 'settings', item.id);
        const createDoc: Record<string, unknown> = {
          group: normalizeSettingGroup(item.group),
          code: item.code,
          displayName: item.displayName,
          module: item.module,
          badgeColor: item.badgeColor,
          active: item.active,
          sortOrder: item.sortOrder,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (item.category) createDoc.category = item.category;
        if (item.nameHighlightColor) createDoc.nameHighlightColor = item.nameHighlightColor;
        if (item.inactiveBucket) createDoc.inactiveBucket = item.inactiveBucket;
        batch.set(ref, createDoc);
      }
      for (const item of toUpgrade) {
        const ref = doc(db, 'settings', item.id);
        const existingDoc = existingById.get(item.id);
        const upgradeDoc: Record<string, unknown> = {
          group: normalizeSettingGroup(item.group),
          code: item.code,
          displayName: item.displayName,
          module: item.module,
          badgeColor: item.badgeColor,
          active: item.active,
          sortOrder: item.sortOrder,
          updatedAt: serverTimestamp(),
        };
        if (item.category && !existingDoc?.category) {
          upgradeDoc.category = item.category;
        }
        if (item.nameHighlightColor && !existingDoc?.nameHighlightColor) {
          upgradeDoc.nameHighlightColor = item.nameHighlightColor;
        }
        if (item.inactiveBucket && !existingDoc?.inactiveBucket) {
          upgradeDoc.inactiveBucket = item.inactiveBucket;
        }
        batch.update(ref, upgradeDoc);
      }
      await batch.commit();
      void writeAuditLog({
        module: 'Controlled Values',
        action: 'Seed Defaults',
        recordId: 'SETTINGS_SEED',
        details: `Seeded ${toCreate.length} new and upgraded ${toUpgrade.length} default Malaysian tax settings`,
      });
      return toCreate.length + toUpgrade.length;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'settings/seed');
    }
  }, [settings, writeAuditLog]);

  // ---------------------- CLIENTS CRUD ----------------------
  const saveClient = useCallback(
    async (
      client: Omit<ClientRecord, 'id' | 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'>,
      existingId?: string
    ): Promise<string> => {
      const actorEmail = clampStr(user?.email || '', 160);
      const actorLabel = clampStr(
        staffProfile ? `${staffProfile.staffName} (${actorEmail})` : actorEmail,
        160
      );
      const docId = existingId || sanitizeDocId(`CL_${client.clientId}_${Date.now().toString(36)}`);
      const ref = doc(db, 'clients', docId);
      const existingClient = existingId ? clients.find((c) => c.id === existingId) : undefined;
      const nextPicHistory: PicHistoryEntry[] = Array.isArray(client.picHistory)
        ? [...client.picHistory]
        : [...(existingClient?.picHistory || [])];

      if (existingClient) {
        const prevPic = (existingClient.taxPic || '').trim();
        const nextPic = clampStr(client.taxPic, 120);
        if (prevPic !== nextPic && (prevPic !== '' || nextPic !== '')) {
          nextPicHistory.push({
            date: new Date().toISOString().slice(0, 10),
            fromPic: prevPic || 'Unassigned',
            toPic: nextPic || 'Unassigned',
            transferredBy: actorLabel || actorEmail || 'system',
            note: 'Updated in Client Profile',
          });
        }
      }

      const normalizedFirstYa = clampStr(client.firstYA ?? client.firstYa, 20);
      const basePayload = {
        clientId: clampStr(client.clientId, 40),
        clientName: clampStr(client.clientName, 200),
        companyNo: clampStr(client.companyNo, 60),
        tin: clampStr(client.tin, 60),
        fye: clampStr(client.fye, 10),
        taxPic: clampStr(client.taxPic, 120),
        category: normalizeClientCategory(client.category),
        clientStatus: clampStr(client.clientStatus || 'Active', 60),
        smeStatus: clampStr(client.smeStatus, 40),
        taxAgent: clampStr(client.taxAgent, 120),
        myTaxAppointment: clampStr(client.myTaxAppointment, 60),
        eInvoiceStatus: clampStr(client.eInvoiceStatus, 60),
        sstRegistered: clampStr(client.sstRegistered, 20),
        sstNo: clampStr(client.sstNo, 60),
        email: clampStr(client.email, 160),
        ccEmail: clampStr(client.ccEmail, 200),
        phone: clampStr(client.phone, 60),
        secondaryPhone: clampStr(client.secondaryPhone, 60),
        dateOfIncorporation: clampStr(client.dateOfIncorporation, 20),
        dateOfCommencementBusiness: clampStr(client.dateOfCommencementBusiness, 20),
        dateOfEngagement: clampStr(client.dateOfEngagement, 20),
        dateOfResigned: clampStr(client.dateOfResigned, 20),
        lastAgmDate: clampStr(client.lastAgmDate, 20),
        cNumberCancellationDate: clampStr(client.cNumberCancellationDate, 20),
        eNumberCancellationDate: clampStr(client.eNumberCancellationDate, 20),
        taxCancellationRemarks: clampStr(client.taxCancellationRemarks, 500),
        auditor: clampStr(client.auditor, 120),
        account: clampStr(client.accountPic ?? client.account, 120),
        accountPic: clampStr(client.accountPic ?? client.account, 120),
        eNumber: clampStr(client.eNumber, 60),
        specialRemarks: clampStr(client.specialRemarks, 2000),
        personNo: clampStr(client.personNo, 60),
        relationship: clampStr(client.relationship, 80),
        engagementStatus: clampStr(client.engagementStatus, 60),
        taxPaymentService: client.taxPaymentService === 'Yes' ? 'Yes' : 'No',
        businessName: clampStr(client.businessName, 200),
        businessType: clampStr(client.businessType, 80),
        businessSsmNo: clampStr(client.businessSsmNo, 60),
        businessENumber: clampStr(client.businessENumber, 60),
        businessStartDate: clampStr(client.businessStartDate, 20),
        businessStatus: clampStr(client.businessStatus, 60),
        firstYa: normalizedFirstYa,
        firstYA: normalizedFirstYa,
        firstYaStatus: clampStr(client.firstYaStatus, 60),
        secondYa: clampStr(client.secondYa, 20),
        secondYaStatus: clampStr(client.secondYaStatus, 60),
        groupId: clampStr(client.groupId, 60),
        companySecretary: clampStr(client.companySecretary, 120),
        registeredAddress: clampStr(client.registeredAddress, 500),
        oldRegNo: clampStr(client.oldRegNo, 60),
        principalActivity: clampStr(client.principalActivity1 ?? client.principalActivity, 250),
        principalActivity1: clampStr(client.principalActivity1 ?? client.principalActivity, 250),
        msicCode1: clampStr(client.msicCode1, 20),
        principalActivity2: clampStr(client.principalActivity2, 250),
        msicCode2: clampStr(client.msicCode2, 20),
        principalActivity3: clampStr(client.principalActivity3, 250),
        msicCode3: clampStr(client.msicCode3, 20),
        feeBillingNotes: clampStr(client.feeBillingNotes, 500),
        eInvoiceImplDate: clampStr(client.eInvoiceImplDate, 20),
        mitrsStatus: clampStr(client.mitrsStatus, 60),
        cp204Status: clampStr(client.cp204Status, 60),
        maritalStatus: clampStr(client.maritalStatus, 40),
        spouseName: clampStr(client.spouseName, 160),
        spouseTin: clampStr(client.spouseTin, 60),
        employerDetails: clampStr(client.employerDetails, 250),
        incomeTypes: Array.isArray(client.incomeTypes)
          ? Array.from(new Set(client.incomeTypes.map((s) => clampStr(s, 80)).filter(Boolean))).slice(
              0,
              10
            )
          : [],
        contactPerson: clampStr(client.contactPerson, 160),
        correspondenceAddress: clampStr(client.correspondenceAddress, 500),
        businessHistory: (client.businessHistory || []).slice(0, 50),
        relatedPersons: (client.relatedPersons || []).slice(0, 50),
        partnershipPartners: (client.partnershipPartners || []).slice(0, 50),
        yaMonitoring: (client.yaMonitoring || []).slice(0, 50),
        picHistory: nextPicHistory.slice(-100),
        updatedBy: actorEmail,
        updatedAt: serverTimestamp(),
      };

      try {
        if (existingId) {
          const compacted = compactOptionalPayload(
            basePayload,
            REQUIRED_CLIENT_KEYS,
            true,
            false
          );
          if (staffProfile?.role === 'Staff' || staffProfile?.role === 'Reviewer') {
            const { clientStatus: _cs, dateOfResigned: _dr, ...staffAllowed } = compacted;
            await updateDoc(ref, staffAllowed);
          } else {
            await updateDoc(ref, compacted);
          }
        } else {
          const compacted = compactOptionalPayload(
            {
              ...basePayload,
              createdBy: actorEmail,
              createdAt: serverTimestamp(),
            },
            REQUIRED_CLIENT_KEYS,
            false,
            false
          );
          await setDoc(ref, compacted);
        }
        const prevPic = (existingClient?.taxPic || '').trim();
        const nextPic = clampStr(client.taxPic, 120);
        const picChangedInModal = Boolean(existingClient && prevPic !== nextPic);
        const prevClientStatus = (existingClient?.clientStatus || 'Active').trim();
        const nextClientStatus = clampStr(client.clientStatus || 'Active', 60);
        const canChangeStatus =
          staffProfile?.role !== 'Staff' && staffProfile?.role !== 'Reviewer';
        const statusChangedInModal = Boolean(
          existingClient && canChangeStatus && prevClientStatus !== nextClientStatus
        );
        const actorDisplay = staffProfile?.staffName || actorEmail || 'Staff';

        void writeAuditLog({
          module: 'Client Master',
          action: !existingId
            ? 'Created'
            : statusChangedInModal
            ? 'Status Changed'
            : picChangedInModal
            ? 'PIC Handover'
            : 'Updated',
          recordId: clampStr(client.clientId, 40) || docId,
          clientId: clampStr(client.clientId, 40),
          clientName: clampStr(client.clientName, 200),
          details: !existingId
            ? `Created ${client.category} client ${client.clientId} — ${client.clientName} (Status: ${nextClientStatus}, PIC: ${nextPic || 'Unassigned'})`
            : statusChangedInModal
            ? `Changed client status for ${client.clientName} from "${prevClientStatus}" to "${nextClientStatus}"`
            : picChangedInModal
            ? `PIC changed from "${prevPic || 'Unassigned'}" to "${nextPic || 'Unassigned'}" and updated profile for ${client.clientName}`
            : `Updated client profile for ${client.clientName} (Status: ${nextClientStatus}, FYE: ${client.fye || '—'}, PIC: ${nextPic || 'Unassigned'})`,
        });

        if (!existingId) {
          const relevantPics = [
            nextPic,
            clampStr(client.accountPic ?? client.account, 120),
          ].filter(Boolean);
          void emitNotification({
            type: 'new_client',
            title: `New Client Added: ${clampStr(client.clientName, 120)}`,
            message: `${normalizeClientCategory(client.category)} client ${clampStr(client.clientId, 40)} — ${clampStr(client.clientName, 160)} was created by ${actorDisplay}. FYE: ${clampStr(client.fye, 10) || '—'} · Tax PIC: ${nextPic || 'Unassigned'}${
              client.accountPic || client.account
                ? ` · Account PIC: ${clampStr(client.accountPic ?? client.account, 80)}`
                : ''
            } · Status: ${nextClientStatus}.`,
            targetRole: relevantPics.length > 0 ? 'TARGETED' : 'ALL',
            targetPics: relevantPics,
            relatedModule: 'client-master',
            relatedRecordId: clampStr(client.clientId, 40) || docId,
            relatedClientName: clampStr(client.clientName, 200),
          });
        } else if (statusChangedInModal) {
          const relevantPics = [
            nextPic,
            clampStr(client.accountPic ?? client.account, 120),
          ].filter(Boolean);
          void emitNotification({
            type: 'client_status_changed',
            title: `Client Status Changed: ${clampStr(client.clientName, 90)} (${prevClientStatus} → ${nextClientStatus})`,
            message: `${clampStr(client.clientId, 40)} — ${clampStr(client.clientName, 160)} status changed from "${prevClientStatus}" to "${nextClientStatus}" by ${actorDisplay}.${
              client.dateOfResigned ? ` Effective / Resigned Date: ${clampStr(client.dateOfResigned, 20)}.` : ''
            }${nextPic ? ` Assigned Tax PIC: ${nextPic}.` : ''}`,
            targetRole: 'ALL',
            targetPics: relevantPics,
            relatedModule: 'client-master',
            relatedRecordId: clampStr(client.clientId, 40) || docId,
            relatedClientName: clampStr(client.clientName, 200),
          });
        }

        return docId;
      } catch (err) {
        handleFirestoreError(
          err,
          existingId ? OperationType.UPDATE : OperationType.CREATE,
          `clients/${docId}`
        );
      }
    },
    [user, staffProfile, clients, writeAuditLog, emitNotification]
  );

  const inactivateClient = useCallback(
    async (clientDocId: string, dateOfResigned: string) => {
      const ref = doc(db, 'clients', clientDocId);
      const prev = clients.find((c) => c.id === clientDocId);
      const oldStatus = (prev?.clientStatus || 'Active').trim();
      const actorDisplay = staffProfile?.staffName || user?.email || 'Staff';
      try {
        await updateDoc(ref, {
          clientStatus: 'Resigned',
          dateOfResigned: clampStr(dateOfResigned, 20),
          updatedBy: clampStr(user?.email || '', 160),
          updatedAt: serverTimestamp(),
        });
        void writeAuditLog({
          module: 'Client Master',
          action: 'Status Changed',
          recordId: prev?.clientId || clientDocId,
          clientId: prev?.clientId,
          clientName: prev?.clientName,
          details: `Marked client ${prev?.clientName || clientDocId} as Resigned (Date: ${dateOfResigned || '—'})`,
        });
        void emitNotification({
          type: 'client_status_changed',
          title: `Client Status Changed: ${clampStr(prev?.clientName || clientDocId, 90)} (${oldStatus} → Resigned)`,
          message: `${prev?.clientId || clientDocId} — ${prev?.clientName || clientDocId} status changed from "${oldStatus}" to "Resigned" by ${actorDisplay}.${
            dateOfResigned ? ` Resignation Date: ${clampStr(dateOfResigned, 20)}.` : ''
          }${prev?.taxPic ? ` Assigned Tax PIC: ${prev.taxPic}.` : ''}`,
          targetRole: 'ALL',
          targetPics: [prev?.taxPic, prev?.accountPic ?? prev?.account],
          relatedModule: 'client-master',
          relatedRecordId: prev?.clientId || clientDocId,
          relatedClientName: prev?.clientName || '',
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `clients/${clientDocId}`);
      }
    },
    [user, staffProfile, clients, writeAuditLog, emitNotification]
  );

  const reactivateClient = useCallback(
    async (clientDocId: string) => {
      const ref = doc(db, 'clients', clientDocId);
      const prev = clients.find((c) => c.id === clientDocId);
      const oldStatus = (prev?.clientStatus || 'Resigned').trim();
      const actorDisplay = staffProfile?.staffName || user?.email || 'Staff';
      try {
        await updateDoc(ref, {
          clientStatus: 'Active',
          dateOfResigned: '',
          updatedBy: clampStr(user?.email || '', 160),
          updatedAt: serverTimestamp(),
        });
        void writeAuditLog({
          module: 'Client Master',
          action: 'Status Changed',
          recordId: prev?.clientId || clientDocId,
          clientId: prev?.clientId,
          clientName: prev?.clientName,
          details: `Reactivated client ${prev?.clientName || clientDocId} to Active`,
        });
        void emitNotification({
          type: 'client_status_changed',
          title: `Client Status Changed: ${clampStr(prev?.clientName || clientDocId, 90)} (${oldStatus} → Active)`,
          message: `${prev?.clientId || clientDocId} — ${prev?.clientName || clientDocId} was reactivated from "${oldStatus}" to "Active" by ${actorDisplay}.${
            prev?.taxPic ? ` Assigned Tax PIC: ${prev.taxPic}.` : ''
          }`,
          targetRole: 'ALL',
          targetPics: [prev?.taxPic, prev?.accountPic ?? prev?.account],
          relatedModule: 'client-master',
          relatedRecordId: prev?.clientId || clientDocId,
          relatedClientName: prev?.clientName || '',
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `clients/${clientDocId}`);
      }
    },
    [user, staffProfile, clients, writeAuditLog, emitNotification]
  );

  const deleteClient = useCallback(
    async (clientDocId: string) => {
      const prev = clients.find((c) => c.id === clientDocId);
      try {
        await deleteDoc(doc(db, 'clients', clientDocId));
        void writeAuditLog({
          module: 'Client Master',
          action: 'Deleted',
          recordId: prev?.clientId || clientDocId,
          clientId: prev?.clientId,
          clientName: prev?.clientName,
          details: `Deleted client ${prev ? `${prev.clientId} — ${prev.clientName}` : clientDocId}`,
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `clients/${clientDocId}`);
      }
    },
    [clients, writeAuditLog]
  );

  // ---------------------- JOBS CRUD + AUDIT HISTORY ----------------------
  const saveJob = useCallback(
    async (job: JobSavePayload, existingId?: string, auditRemarks?: string): Promise<string> => {
      const actorEmail = clampStr(user?.email || '', 160);
      const actorLabel = clampStr(
        staffProfile ? `${staffProfile.staffName} (${actorEmail})` : actorEmail,
        160
      );
      const docId = existingId || sanitizeDocId(`JOB_${job.jobCode}_${Date.now().toString(36)}`);
      const existingJob = existingId ? jobs.find((j) => j.id === existingId) : undefined;
      const oldStatus = existingJob?.status ?? '';
      const prevJobPic = (existingJob?.taxPic || '').trim();
      const nextJobPic = clampStr(job.taxPic, 120);
      const picChanged = Boolean(
        existingJob && prevJobPic !== nextJobPic && (prevJobPic !== '' || nextJobPic !== '')
      );
      const resolvedPreviousPic =
        picChanged && prevJobPic
          ? prevJobPic
          : job.previousPic ?? existingJob?.previousPic ?? '';

      const { payload, computedStatus, meta } = buildSanitizedJobDocument(
        {
          ...job,
          previousPic: resolvedPreviousPic,
        },
        actorEmail,
        Boolean(existingId)
      );

      const prevTaxPayDate = (existingJob?.taxPaymentDate || '').trim();
      const nextTaxPayDate = clampStr(job.taxPaymentDate, 20);
      const prevTaxPayStatus = (existingJob?.taxPaymentStatus || '').trim();
      const nextTaxPayStatus = clampStr(job.taxPaymentStatus, 20);
      const taxPaymentChanged = Boolean(
        existingJob
          ? prevTaxPayDate !== nextTaxPayDate || prevTaxPayStatus !== nextTaxPayStatus
          : nextTaxPayDate !== '' || nextTaxPayStatus !== ''
      );
      const taxPaymentNote = taxPaymentChanged
        ? `Tax Payment Updated${
            nextTaxPayDate !== prevTaxPayDate
              ? ` (Date: ${prevTaxPayDate || '—'} → ${nextTaxPayDate || '—'})`
              : ''
          }${
            nextTaxPayStatus !== prevTaxPayStatus
              ? ` (Status: ${prevTaxPayStatus || '—'} → ${nextTaxPayStatus || '—'})`
              : ''
          }`
        : '';

      const action = !existingId
        ? 'CREATED'
        : oldStatus !== computedStatus
        ? 'STATUS_CHANGED'
        : picChanged
        ? 'PIC_HANDOVER'
        : taxPaymentChanged
        ? 'TAX_PAYMENT_UPDATED'
        : 'UPDATED';

      const handoverRemark = `PIC Handover: ${prevJobPic || 'Unassigned'} → ${
        nextJobPic || 'Unassigned'
      } — Continued by ${nextJobPic || 'Unassigned'}${auditRemarks ? ` · ${auditRemarks}` : ''}`;

      const defaultRemark = !existingId
        ? `Created ${meta.jobType || meta.module} job (${meta.jobCode}) for ${meta.clientName}${
            taxPaymentNote ? ` · ${taxPaymentNote}` : ''
          }`
        : oldStatus !== computedStatus
        ? `Status updated from "${oldStatus}" to "${computedStatus}"${
            taxPaymentNote ? ` · ${taxPaymentNote}` : ''
          }`
        : picChanged
        ? `${handoverRemark}${taxPaymentNote ? ` · ${taxPaymentNote}` : ''}`
        : taxPaymentChanged
        ? taxPaymentNote
        : `Updated job fields for ${meta.jobCode}`;

      const historyDocId = sanitizeDocId(
        `HIST_${docId}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`
      );

      // Two-way sync: Job -> Tax Payment Monitor when Track in Tax Payment Monitor is enabled (or already linked)
      const normJobClientId = (job.clientId || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
      const normJobYa = (job.ya || '').trim();
      const balanceTypes = new Set(['Form C Balance Tax', 'Form C Balance', 'Final Tax']);
      const linkedPayment =
        taxPayments.find((p) => p.jobId && p.jobId === docId) ||
        taxPayments.find(
          (p) =>
            balanceTypes.has(p.paymentType) &&
            (p.clientId || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '') === normJobClientId &&
            (p.ya || '').trim() === normJobYa &&
            normJobClientId !== ''
        );

      const shouldSyncToMonitor = Boolean(job.trackTaxPayment || linkedPayment);

      try {
        const batch = writeBatch(db);
        const jobRef = doc(db, 'jobs', docId);
        if (existingId) {
          batch.update(jobRef, payload);
        } else {
          batch.set(jobRef, {
            ...payload,
            createdBy: actorEmail,
            createdAt: serverTimestamp(),
          });
        }

        if (shouldSyncToMonitor) {
          const todayIso = new Date().toISOString().slice(0, 10);
          const jobDueAmt = Math.max(0, Math.round(safeNum(job.finalTaxPayable) * 100) / 100);
          const jobDueDate = clampStr(job.finalTaxPayableDate, 20);

          if (linkedPayment) {
            const nextAmtDue = jobDueAmt > 0 ? jobDueAmt : safeNum(linkedPayment.amountDue);
            const nextDueDate = jobDueDate || linkedPayment.dueDate || '';
            const nextPayDate =
              nextTaxPayDate !== prevTaxPayDate
                ? nextTaxPayDate
                : linkedPayment.paymentDate || nextTaxPayDate;
            let nextAmtPaid = safeNum(linkedPayment.amountPaid);
            let nextFollowUp: TaxPaymentFollowUpStatus = linkedPayment.followUpStatus;

            if (nextTaxPayStatus === 'Paid') {
              if (nextAmtPaid <= 0 && nextAmtDue > 0) nextAmtPaid = nextAmtDue;
              nextFollowUp =
                linkedPayment.verificationStatus === 'Verified'
                  ? 'Verified Paid'
                  : 'Paid - Pending Verification';
            } else if (nextTaxPayStatus === 'Partial') {
              nextFollowUp = 'Partially Paid';
            } else if (nextTaxPayStatus === 'Unpaid') {
              if (prevTaxPayStatus !== 'Unpaid') nextAmtPaid = 0;
              nextFollowUp = nextDueDate && nextDueDate < todayIso ? 'Overdue' : 'Pending';
            }

            const nextOutstanding = Math.max(0, Math.round((nextAmtDue - nextAmtPaid) * 100) / 100);

            batch.update(doc(db, 'taxPayments', linkedPayment.id), {
              jobId: docId,
              dueDate: nextDueDate,
              amountDue: nextAmtDue,
              amountPaid: nextAmtPaid,
              outstandingAmount: nextOutstanding,
              paymentDate: nextPayDate,
              followUpStatus: nextFollowUp,
              referenceCaseNo: linkedPayment.referenceCaseNo || clampStr(job.jobCode, 80),
              pic: linkedPayment.pic || nextJobPic,
              updatedBy: actorEmail,
              updatedAt: serverTimestamp(),
            });
          } else if (Boolean(job.trackTaxPayment) && (jobDueAmt > 0 || nextTaxPayDate !== '')) {
            const nextPaymentId = generateNextSequentialId(
              'TAXPAY',
              taxPayments.map((p) => p.paymentId || p.id)
            );
            const payDocId = sanitizeDocId(nextPaymentId);
            const initialAmtPaid = nextTaxPayStatus === 'Paid' ? jobDueAmt : 0;
            const initialOutstanding = Math.max(
              0,
              Math.round((jobDueAmt - initialAmtPaid) * 100) / 100
            );
            const initialFollowUp: TaxPaymentFollowUpStatus =
              nextTaxPayStatus === 'Paid'
                ? 'Paid - Pending Verification'
                : nextTaxPayStatus === 'Partial'
                ? 'Partially Paid'
                : jobDueDate && jobDueDate < todayIso
                ? 'Overdue'
                : 'Pending';

            batch.set(doc(db, 'taxPayments', payDocId), {
              paymentId: nextPaymentId,
              jobId: docId,
              clientId: clampStr(job.clientId, 40),
              clientName: clampStr(job.clientName, 200),
              paymentType:
                job.module === 'Corporate' || job.jobType === 'Form C'
                  ? 'Form C Balance Tax'
                  : 'Final Tax',
              ya: clampStr(job.ya, 16),
              referenceCaseNo: clampStr(job.jobCode, 80),
              dueDate: jobDueDate,
              amountDue: jobDueAmt,
              amountPaid: initialAmtPaid,
              outstandingAmount: initialOutstanding,
              paymentDate: nextTaxPayDate,
              paymentReference: '',
              verificationStatus: 'Not Verified',
              followUpStatus: initialFollowUp,
              pic: nextJobPic,
              remarks: `Synced from ${meta.jobType || meta.module} job ${meta.jobCode || docId}`,
              createdBy: actorEmail,
              createdAt: serverTimestamp(),
              updatedBy: actorEmail,
              updatedAt: serverTimestamp(),
            });
          }
        }

        if (picChanged && action === 'PIC_HANDOVER') {
          batch.set(doc(db, 'history', historyDocId), {
            timestamp: serverTimestamp(),
            jobId: docId,
            action: 'PIC_HANDOVER',
            oldStatus: clampStr(prevJobPic || 'Unassigned', 60),
            newStatus: clampStr(nextJobPic || 'Unassigned', 60),
            user: actorLabel,
            remarks: clampStr(handoverRemark, 1000),
          });
        } else {
          batch.set(doc(db, 'history', historyDocId), {
            timestamp: serverTimestamp(),
            jobId: docId,
            action,
            oldStatus: clampStr(oldStatus, 60),
            newStatus: clampStr(computedStatus, 60),
            user: actorLabel,
            remarks: clampStr(
              auditRemarks ? `${auditRemarks}${taxPaymentNote ? ` · ${taxPaymentNote}` : ''}` : defaultRemark,
              1000
            ),
          });

          if (picChanged) {
            const handoverHistId = sanitizeDocId(
              `HIST_PIC_${docId}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`
            );
            batch.set(doc(db, 'history', handoverHistId), {
              timestamp: serverTimestamp(),
              jobId: docId,
              action: 'PIC_HANDOVER',
              oldStatus: clampStr(prevJobPic || 'Unassigned', 60),
              newStatus: clampStr(nextJobPic || 'Unassigned', 60),
              user: actorLabel,
              remarks: clampStr(handoverRemark, 1000),
            });
          }
        }

        await batch.commit();
        const actorDisplay = staffProfile?.staffName || actorEmail || 'Staff';
        void writeAuditLog({
          module: `Jobs (${meta.module})`,
          action:
            action === 'CREATED'
              ? 'Created'
              : action === 'STATUS_CHANGED'
              ? 'Status Changed'
              : action === 'PIC_HANDOVER'
              ? 'PIC Handover'
              : action === 'TAX_PAYMENT_UPDATED'
              ? 'Tax Payment Updated'
              : 'Updated',
          recordId: meta.jobCode || docId,
          clientId: clampStr(job.clientId, 60),
          clientName: meta.clientName,
          details: clampStr(
            auditRemarks ? `${auditRemarks}${taxPaymentNote ? ` · ${taxPaymentNote}` : ''}` : defaultRemark,
            1500
          ),
        });

        const jobRoute = jobModuleToNavRoute(meta.module);
        const deadlineLabel = clampStr(job.finalApplicableDeadline || job.dueDate, 20);
        if ((!existingId && nextJobPic) || (existingJob && !prevJobPic && nextJobPic)) {
          void emitNotification({
            type: 'job_assigned',
            title: `Job Assigned: ${meta.jobCode || docId} — ${clampStr(meta.clientName, 90)}`,
            message: `${meta.jobType || meta.module}${meta.ya ? ` (YA ${meta.ya})` : ''} for ${meta.clientName} (${meta.jobCode || docId}) has been assigned to ${nextJobPic} by ${actorDisplay}.${
              deadlineLabel ? ` Due: ${deadlineLabel}.` : ''
            } Status: ${computedStatus}.`,
            targetRole: 'TARGETED',
            targetPics: [nextJobPic],
            relatedModule: jobRoute,
            relatedRecordId: meta.jobCode || docId,
            relatedClientName: meta.clientName,
          });
        } else if (existingJob && prevJobPic && prevJobPic !== nextJobPic) {
          void emitNotification({
            type: 'job_reassigned',
            title: `Job Reassigned: ${meta.jobCode || docId} (${prevJobPic} → ${nextJobPic || 'Unassigned'})`,
            message: `${meta.jobType || meta.module}${meta.ya ? ` (YA ${meta.ya})` : ''} for ${meta.clientName} (${meta.jobCode || docId}) was reassigned from ${prevJobPic} to ${nextJobPic || 'Unassigned'} by ${actorDisplay}.${
              auditRemarks ? ` Note: ${auditRemarks}` : ''
            }`,
            targetRole: 'TARGETED',
            targetPics: [prevJobPic, nextJobPic],
            relatedModule: jobRoute,
            relatedRecordId: meta.jobCode || docId,
            relatedClientName: meta.clientName,
          });
        }

        return docId;
      } catch (err) {
        handleFirestoreError(
          err,
          existingId ? OperationType.UPDATE : OperationType.CREATE,
          `jobs/${docId}`
        );
      }
    },
    [user, staffProfile, jobs, taxPayments, writeAuditLog, emitNotification]
  );

  const batchCreateJobs = useCallback(
    async (items: JobSavePayload[]): Promise<{ createdCount: number; skippedCount: number }> => {
      const actorEmail = clampStr(user?.email || '', 160);
      const actorLabel = clampStr(
        staffProfile ? `${staffProfile.staffName} (${actorEmail})` : actorEmail,
        160
      );

      // Build existing duplicate signature set: clientId + ya + jobType
      const existingKeys = new Set<string>();
      for (const j of jobs) {
        const key = `${(j.clientId || '').trim().toLowerCase()}::${(j.ya || '')
          .trim()
          .toLowerCase()}::${(j.jobType || j.formType || j.module).trim().toLowerCase()}`;
        existingKeys.add(key);
      }

      const toCreate: JobSavePayload[] = [];
      let skippedCount = 0;

      for (const item of items) {
        const key = `${(item.clientId || '').trim().toLowerCase()}::${(item.ya || '')
          .trim()
          .toLowerCase()}::${(item.jobType || item.formType || item.module).trim().toLowerCase()}`;
        if (existingKeys.has(key)) {
          skippedCount += 1;
          continue;
        }
        existingKeys.add(key);
        toCreate.push(item);
      }

      if (toCreate.length === 0) {
        return { createdCount: 0, skippedCount };
      }

      // Firestore writeBatch supports up to 500 writes; each job = 2 writes (job + history) => chunk by 200
      const CHUNK_SIZE = 200;
      let createdCount = 0;
      try {
        for (let i = 0; i < toCreate.length; i += CHUNK_SIZE) {
          const slice = toCreate.slice(i, i + CHUNK_SIZE);
          const batch = writeBatch(db);
          for (let idx = 0; idx < slice.length; idx++) {
            const item = slice[idx];
            const nonce = `${Date.now().toString(36)}_${(i + idx).toString(36)}`;
            const docId = sanitizeDocId(`JOB_${item.jobCode}_${nonce}`);
            const { payload, computedStatus, meta } = buildSanitizedJobDocument(
              item,
              actorEmail,
              false
            );

            batch.set(doc(db, 'jobs', docId), {
              ...payload,
              createdBy: actorEmail,
              createdAt: serverTimestamp(),
            });

            const histId = sanitizeDocId(`HIST_${docId}_${idx}`);
            batch.set(doc(db, 'history', histId), {
              timestamp: serverTimestamp(),
              jobId: docId,
              action: 'BATCH_CREATED',
              oldStatus: '',
              newStatus: clampStr(computedStatus, 60),
              user: actorLabel,
              remarks: clampStr(
                `Batch created ${meta.jobType || meta.module} (${meta.ya || ''}) for ${meta.clientName}`,
                1000
              ),
            });
            createdCount += 1;
          }
          await batch.commit();
        }
        const batchJobType = toCreate[0]?.jobType ? `${toCreate[0].jobType} ` : '';
        await writeAuditLog({
          module: 'Jobs',
          action: 'Batch Created',
          recordId: `BATCH_JOBS_${createdCount}`,
          details: `Batch created ${createdCount} ${batchJobType}job(s)${
            skippedCount > 0 ? ` (${skippedCount} duplicate skipped)` : ''
          }${toCreate[0]?.ya ? ` · YA ${toCreate[0].ya}` : ''}${
            toCreate[0]?.module ? ` · ${toCreate[0].module}` : ''
          }`,
        });

        // Notify each assigned PIC with one consolidated summary alert
        const actorDisplay = staffProfile?.staffName || actorEmail || 'Staff';
        const jobsByPic = new Map<string, JobSavePayload[]>();
        for (const item of toCreate) {
          const pic = (item.taxPic || '').trim();
          if (!pic) continue;
          const list = jobsByPic.get(pic) || [];
          list.push(item);
          jobsByPic.set(pic, list);
        }
        for (const [picName, picJobs] of jobsByPic.entries()) {
          const first = picJobs[0];
          const route = jobModuleToNavRoute(first.module);
          if (picJobs.length === 1) {
            void emitNotification({
              type: 'job_assigned',
              title: `Job Assigned: ${clampStr(first.jobCode, 40)} — ${clampStr(first.clientName, 90)}`,
              message: `${first.jobType || first.module}${first.ya ? ` (YA ${first.ya})` : ''} for ${first.clientName} (${first.jobCode}) has been assigned to ${picName} by ${actorDisplay}.`,
              targetRole: 'TARGETED',
              targetPics: [picName],
              relatedModule: route,
              relatedRecordId: clampStr(first.jobCode, 40),
              relatedClientName: clampStr(first.clientName, 200),
            });
          } else {
            const previewClients = picJobs
              .slice(0, 4)
              .map((j) => j.clientName)
              .join(', ');
            const remainder = picJobs.length > 4 ? ` and ${picJobs.length - 4} more` : '';
            void emitNotification({
              type: 'job_assigned',
              title: `Jobs Assigned: ${picJobs.length} ${first.jobType || first.module} job(s)${
                first.ya ? ` (YA ${first.ya})` : ''
              }`,
              message: `${actorDisplay} assigned ${picJobs.length} ${first.jobType || first.module} job(s) to ${picName}: ${previewClients}${remainder}.`,
              targetRole: 'TARGETED',
              targetPics: [picName],
              relatedModule: route,
              relatedClientName: `${picJobs.length} Clients`,
            });
          }
        }

        return { createdCount, skippedCount };
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, 'jobs/batch_create');
      }
    },
    [user, staffProfile, jobs, writeAuditLog, emitNotification]
  );

  const batchUpdateJobs = useCallback(
    async (
      items: Array<{ id: string; data: JobSavePayload; auditRemark?: string }>
    ): Promise<{ updatedCount: number }> => {
      if (items.length === 0) return { updatedCount: 0 };
      const actorEmail = clampStr(user?.email || '', 160);
      const actorLabel = clampStr(
        staffProfile ? `${staffProfile.staffName} (${actorEmail})` : actorEmail,
        160
      );
      const existingById = new Map(jobs.map((j) => [j.id, j]));

      const CHUNK_SIZE = 200;
      let updatedCount = 0;
      const newlyAssignedByPic = new Map<string, JobSavePayload[]>();
      const reassignedByPair = new Map<string, { fromPic: string; toPic: string; jobs: JobSavePayload[] }>();
      try {
        for (let i = 0; i < items.length; i += CHUNK_SIZE) {
          const slice = items.slice(i, i + CHUNK_SIZE);
          const batch = writeBatch(db);
          for (let idx = 0; idx < slice.length; idx++) {
            const entry = slice[idx];
            const prevJob = existingById.get(entry.id);
            const oldStatus = prevJob?.status ?? '';
            const prevPic = (prevJob?.taxPic || '').trim();
            const nextPic = clampStr(entry.data.taxPic, 120);
            if (!prevPic && nextPic) {
              const list = newlyAssignedByPic.get(nextPic) || [];
              list.push(entry.data);
              newlyAssignedByPic.set(nextPic, list);
            } else if (prevPic && prevPic !== nextPic) {
              const pairKey = `${prevPic}→${nextPic || 'Unassigned'}`;
              const existingPair = reassignedByPair.get(pairKey) || {
                fromPic: prevPic,
                toPic: nextPic,
                jobs: [],
              };
              existingPair.jobs.push(entry.data);
              reassignedByPair.set(pairKey, existingPair);
            }
            const { payload, computedStatus } = buildSanitizedJobDocument(
              entry.data,
              actorEmail,
              true
            );
            batch.update(doc(db, 'jobs', entry.id), payload);

            const histId = sanitizeDocId(
              `HIST_${entry.id}_${Date.now().toString(36)}_${(i + idx).toString(36)}`
            );
            batch.set(doc(db, 'history', histId), {
              timestamp: serverTimestamp(),
              jobId: entry.id,
              action: oldStatus !== computedStatus ? 'STATUS_CHANGED' : 'RECOMPUTED',
              oldStatus: clampStr(oldStatus, 60),
              newStatus: clampStr(computedStatus, 60),
              user: actorLabel,
              remarks: clampStr(
                entry.auditRemark || 'Batch Re-compute Deadlines & Status',
                1000
              ),
            });
            updatedCount += 1;
          }
          await batch.commit();
        }
        void writeAuditLog({
          module: 'Jobs',
          action: 'Batch Updated',
          recordId: `BATCH_UPDATE_${updatedCount}`,
          details: `Batch updated ${updatedCount} job(s)${
            items[0]?.auditRemark ? ` · ${items[0].auditRemark}` : ''
          }`,
        });

        const actorDisplay = staffProfile?.staffName || actorEmail || 'Staff';
        for (const [picName, picJobs] of newlyAssignedByPic.entries()) {
          const first = picJobs[0];
          void emitNotification({
            type: 'job_assigned',
            title:
              picJobs.length === 1
                ? `Job Assigned: ${clampStr(first.jobCode, 40)} — ${clampStr(first.clientName, 90)}`
                : `Jobs Assigned: ${picJobs.length} job(s) to ${picName}`,
            message: `${actorDisplay} assigned ${picJobs.length} job(s) to ${picName}: ${picJobs
              .slice(0, 4)
              .map((j) => `${j.clientName} (${j.jobCode})`)
              .join(', ')}${picJobs.length > 4 ? ` and ${picJobs.length - 4} more` : ''}.`,
            targetRole: 'TARGETED',
            targetPics: [picName],
            relatedModule: jobModuleToNavRoute(first.module),
            relatedRecordId: picJobs.length === 1 ? clampStr(first.jobCode, 40) : undefined,
            relatedClientName:
              picJobs.length === 1 ? clampStr(first.clientName, 200) : `${picJobs.length} Clients`,
          });
        }
        for (const pair of reassignedByPair.values()) {
          const first = pair.jobs[0];
          void emitNotification({
            type: 'job_reassigned',
            title:
              pair.jobs.length === 1
                ? `Job Reassigned: ${clampStr(first.jobCode, 40)} (${pair.fromPic} → ${pair.toPic || 'Unassigned'})`
                : `Jobs Reassigned: ${pair.jobs.length} job(s) (${pair.fromPic} → ${pair.toPic || 'Unassigned'})`,
            message: `${actorDisplay} reassigned ${pair.jobs.length} job(s) from ${pair.fromPic} to ${
              pair.toPic || 'Unassigned'
            }: ${pair.jobs
              .slice(0, 4)
              .map((j) => `${j.clientName} (${j.jobCode})`)
              .join(', ')}${pair.jobs.length > 4 ? ` and ${pair.jobs.length - 4} more` : ''}.`,
            targetRole: 'TARGETED',
            targetPics: [pair.fromPic, pair.toPic],
            relatedModule: jobModuleToNavRoute(first.module),
            relatedRecordId: pair.jobs.length === 1 ? clampStr(first.jobCode, 40) : undefined,
            relatedClientName:
              pair.jobs.length === 1 ? clampStr(first.clientName, 200) : `${pair.jobs.length} Clients`,
          });
        }

        return { updatedCount };
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, 'jobs/batch_update');
      }
    },
    [user, staffProfile, jobs, writeAuditLog, emitNotification]
  );

  const deleteJob = useCallback(
    async (jobId: string) => {
      const prev = jobs.find((j) => j.id === jobId);
      try {
        await deleteDoc(doc(db, 'jobs', jobId));
        void writeAuditLog({
          module: prev ? `Jobs (${prev.module})` : 'Jobs',
          action: 'Deleted',
          recordId: prev?.jobCode || jobId,
          clientId: prev?.clientId,
          clientName: prev?.clientName,
          details: `Deleted job ${prev ? `${prev.jobCode} (${prev.jobType || prev.module}, YA ${prev.ya || '—'}) for ${prev.clientName}` : jobId}`,
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `jobs/${jobId}`);
      }
    },
    [jobs, writeAuditLog]
  );

  // ---------------------- CALENDAR EVENTS CRUD ----------------------
  const buildCalendarEventPayload = useCallback(
    (
      event: Omit<CalendarEvent, 'id' | 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'>,
      actorEmail: string
    ) => {
      const payload: Record<string, unknown> = {
        title: clampStr(event.title, 160),
        eventType: clampStr(event.eventType, 40),
        startDate: clampStr(event.startDate, 20),
        endDate: clampStr(event.endDate || event.startDate, 20),
        assignedTo: clampStr(event.assignedTo, 120),
        clientId: clampStr(event.clientId, 64),
        clientName: clampStr(event.clientName, 200),
        color: clampStr(event.color, 16),
        notes: clampStr(event.notes, 1000),
        timeOffNote: clampStr(event.timeOffNote, 200),
        updatedBy: actorEmail,
        updatedAt: serverTimestamp(),
      };
      if (event.batchGroupId !== undefined) {
        payload.batchGroupId = clampStr(event.batchGroupId, 64);
      }
      if (event.recurrenceGroupId !== undefined) {
        payload.recurrenceGroupId = clampStr(event.recurrenceGroupId, 64);
      }
      if (event.recurrenceRule !== undefined) {
        payload.recurrenceRule = clampStr(event.recurrenceRule, 200);
      }
      if (event.recurrenceLabel !== undefined) {
        payload.recurrenceLabel = clampStr(event.recurrenceLabel, 160);
      }
      if (event.recurrenceUntil !== undefined) {
        payload.recurrenceUntil = clampStr(event.recurrenceUntil, 20);
      }
      return payload;
    },
    []
  );

  const saveCalendarEvent = useCallback(
    async (
      event: Omit<CalendarEvent, 'id' | 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'>,
      existingId?: string
    ): Promise<string> => {
      const actorEmail = clampStr(user?.email || '', 160);
      const docId = existingId || sanitizeDocId(`EVT_${Date.now().toString(36)}`);
      const ref = doc(db, 'calendarEvents', docId);
      const basePayload = buildCalendarEventPayload(event, actorEmail);
      try {
        if (existingId) {
          await updateDoc(ref, basePayload);
        } else {
          await setDoc(ref, {
            ...basePayload,
            createdBy: actorEmail,
            createdAt: serverTimestamp(),
          });
        }
        void writeAuditLog({
          module: 'Team Calendar',
          action: existingId ? 'Updated' : 'Created',
          recordId: docId,
          clientId: event.clientId,
          clientName: event.clientName,
          details: `${existingId ? 'Updated' : 'Created'} ${event.eventType} "${event.title}" (${event.startDate}${event.endDate && event.endDate !== event.startDate ? ` to ${event.endDate}` : ''}${event.assignedTo ? `, Staff: ${event.assignedTo}` : ''})`,
        });
        return docId;
      } catch (err) {
        handleFirestoreError(
          err,
          existingId ? OperationType.UPDATE : OperationType.CREATE,
          `calendarEvents/${docId}`
        );
      }
    },
    [user, buildCalendarEventPayload, writeAuditLog]
  );

  const batchSaveCalendarEvents = useCallback(
    async (
      events: Array<
        Omit<CalendarEvent, 'id' | 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'>
      >
    ): Promise<string[]> => {
      if (events.length === 0) return [];
      const actorEmail = clampStr(user?.email || '', 160);
      const createdIds: string[] = [];
      const CHUNK_SIZE = 400;
      const baseNonce = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      try {
        for (let i = 0; i < events.length; i += CHUNK_SIZE) {
          const slice = events.slice(i, i + CHUNK_SIZE);
          const batch = writeBatch(db);
          for (let idx = 0; idx < slice.length; idx++) {
            const ev = slice[idx];
            const docId = sanitizeDocId(`EVT_${baseNonce}_${String(i + idx + 1).padStart(3, '0')}`);
            const basePayload = buildCalendarEventPayload(ev, actorEmail);
            batch.set(doc(db, 'calendarEvents', docId), {
              ...basePayload,
              createdBy: actorEmail,
              createdAt: serverTimestamp(),
            });
            createdIds.push(docId);
          }
          await batch.commit();
        }
        void writeAuditLog({
          module: 'Team Calendar',
          action: 'Batch Created',
          recordId: `CAL_BATCH_${createdIds.length}`,
          clientId: events[0]?.clientId,
          clientName: events[0]?.clientName,
          details: `Created ${createdIds.length} calendar event(s) — "${events[0]?.title || 'Schedule'}" (${events[0]?.eventType || 'Event'})`,
        });
        return createdIds;
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, 'calendarEvents/batch_create');
      }
    },
    [user, buildCalendarEventPayload, writeAuditLog]
  );

  const batchUpdateCalendarEvents = useCallback(
    async (
      updates: Array<{
        id: string;
        data: Partial<
          Omit<CalendarEvent, 'id' | 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'>
        >;
      }>
    ): Promise<void> => {
      if (updates.length === 0) return;
      const actorEmail = clampStr(user?.email || '', 160);
      const CHUNK_SIZE = 400;
      try {
        for (let i = 0; i < updates.length; i += CHUNK_SIZE) {
          const slice = updates.slice(i, i + CHUNK_SIZE);
          const batch = writeBatch(db);
          for (const item of slice) {
            const d = item.data;
            const patch: Record<string, unknown> = {
              updatedBy: actorEmail,
              updatedAt: serverTimestamp(),
            };
            if (d.title !== undefined) patch.title = clampStr(d.title, 160);
            if (d.eventType !== undefined) patch.eventType = clampStr(d.eventType, 40);
            if (d.startDate !== undefined) patch.startDate = clampStr(d.startDate, 20);
            if (d.endDate !== undefined) patch.endDate = clampStr(d.endDate, 20);
            if (d.assignedTo !== undefined) patch.assignedTo = clampStr(d.assignedTo, 120);
            if (d.clientId !== undefined) patch.clientId = clampStr(d.clientId, 64);
            if (d.clientName !== undefined) patch.clientName = clampStr(d.clientName, 200);
            if (d.color !== undefined) patch.color = clampStr(d.color, 16);
            if (d.notes !== undefined) patch.notes = clampStr(d.notes, 1000);
            if (d.timeOffNote !== undefined) patch.timeOffNote = clampStr(d.timeOffNote, 200);
            if (d.batchGroupId !== undefined) {
              patch.batchGroupId = clampStr(d.batchGroupId, 64);
            }
            if (d.recurrenceGroupId !== undefined) {
              patch.recurrenceGroupId = clampStr(d.recurrenceGroupId, 64);
            }
            if (d.recurrenceRule !== undefined) {
              patch.recurrenceRule = clampStr(d.recurrenceRule, 200);
            }
            if (d.recurrenceLabel !== undefined) {
              patch.recurrenceLabel = clampStr(d.recurrenceLabel, 160);
            }
            if (d.recurrenceUntil !== undefined) {
              patch.recurrenceUntil = clampStr(d.recurrenceUntil, 20);
            }
            batch.update(doc(db, 'calendarEvents', item.id), patch);
          }
          await batch.commit();
        }
        void writeAuditLog({
          module: 'Team Calendar',
          action: 'Batch Updated',
          recordId: `CAL_UPDATE_${updates.length}`,
          details: `Updated ${updates.length} calendar event(s)`,
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, 'calendarEvents/batch_update');
      }
    },
    [user, writeAuditLog]
  );

  const deleteCalendarEvent = useCallback(
    async (eventId: string) => {
      const prev = calendarEvents.find((e) => e.id === eventId);
      try {
        await deleteDoc(doc(db, 'calendarEvents', eventId));
        void writeAuditLog({
          module: 'Team Calendar',
          action: 'Deleted',
          recordId: eventId,
          clientId: prev?.clientId,
          clientName: prev?.clientName,
          details: `Deleted calendar event "${prev?.title || eventId}"${prev?.startDate ? ` (${prev.startDate})` : ''}`,
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `calendarEvents/${eventId}`);
      }
    },
    [calendarEvents, writeAuditLog]
  );

  const batchDeleteCalendarEvents = useCallback(
    async (eventIds: string[]) => {
      const uniqueIds = Array.from(new Set(eventIds.filter(Boolean)));
      if (uniqueIds.length === 0) return;
      const CHUNK_SIZE = 400;
      try {
        for (let i = 0; i < uniqueIds.length; i += CHUNK_SIZE) {
          const slice = uniqueIds.slice(i, i + CHUNK_SIZE);
          const batch = writeBatch(db);
          for (const id of slice) {
            batch.delete(doc(db, 'calendarEvents', id));
          }
          await batch.commit();
        }
        void writeAuditLog({
          module: 'Team Calendar',
          action: 'Batch Deleted',
          recordId: `CAL_DEL_${uniqueIds.length}`,
          details: `Deleted ${uniqueIds.length} recurring/grouped calendar event(s)`,
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, 'calendarEvents/batch_delete');
      }
    },
    [writeAuditLog]
  );

  // ---------------------- CP204 MONITORING CRUD ----------------------
  const saveCp204 = useCallback(
    async (record: Cp204SavePayload, existingId?: string): Promise<string> => {
      const actorEmail = clampStr(user?.email || '', 160);
      const normClientId = clampStr(record.clientId, 40);
      const normYa = clampStr(record.ya, 16);

      if (!normClientId || !clampStr(record.clientName, 200)) {
        throw new Error('Client selection is required.');
      }
      if (!normYa) {
        throw new Error('Year of Assessment (YA) is required.');
      }

      // Enforce unique clientId + ya across CP204 master records
      const duplicate = cp204Records.find(
        (r) =>
          r.id !== existingId &&
          r.clientId.trim().toLowerCase() === normClientId.toLowerCase() &&
          r.ya.trim().toLowerCase() === normYa.toLowerCase()
      );
      if (duplicate) {
        throw new Error(
          `A CP204 record already exists for ${duplicate.clientName} (${duplicate.clientId}) for YA ${normYa} (${duplicate.cp204Id}).`
        );
      }

      const normalizedRevisions = normalizeCp204Revisions(record.revisions);
      const normalizedInstalments = normalizeCp204Instalments(record.instalments);
      const instalmentError = validateCp204Instalments(normalizedInstalments);
      if (instalmentError) {
        throw new Error(instalmentError);
      }

      const originalEstimatedTax = safeNum(record.originalEstimatedTax);
      const currentEstimatedTax = computeCp204CurrentEstimatedTax(
        originalEstimatedTax,
        normalizedRevisions
      );

      const existingRec = existingId ? cp204Records.find((r) => r.id === existingId) : undefined;
      const cp204Id =
        clampStr(record.cp204Id || existingRec?.cp204Id, 40) ||
        generateNextSequentialId(
          'CP204',
          cp204Records.map((r) => r.cp204Id || r.id)
        );
      const docId = existingId || sanitizeDocId(cp204Id);
      const ref = doc(db, 'cp204', docId);

      const basisStart = clampStr(record.basisPeriodStart, 20);
      const rev6Due =
        clampStr(record.revision6thDueDate, 20) ||
        (basisStart ? computeRevisionDeadline(basisStart, '6') : '');
      const rev9Due =
        clampStr(record.revision9thDueDate, 20) ||
        (basisStart ? computeRevisionDeadline(basisStart, '9') : '');
      const rev11Due =
        clampStr(record.revision11thDueDate, 20) ||
        (basisStart ? computeRevisionDeadline(basisStart, '11') : '');

      const basePayload = {
        cp204Id,
        clientId: normClientId,
        clientName: clampStr(record.clientName, 200),
        ya: normYa,
        fye: clampStr(record.fye, 10),
        basisPeriodStart: basisStart,
        basisPeriodEnd: clampStr(record.basisPeriodEnd, 20),
        originalEstimatedTax,
        originalSubmissionDate: clampStr(record.originalSubmissionDate, 20),
        currentEstimatedTax,
        statutoryCp204DueDate: clampStr(record.statutoryCp204DueDate, 20),
        revision6thDueDate: rev6Due,
        revision9thDueDate: rev9Due,
        revision11thDueDate: rev11Due,
        linkedJobId: clampStr(record.linkedJobId || existingRec?.linkedJobId, 60),
        pic: clampStr(record.pic, 120),
        reviewer: clampStr(record.reviewer, 120),
        status: record.status || 'In Progress',
        acknowledgementUrl: clampStr(record.acknowledgementUrl, 500),
        remarks: clampStr(record.remarks, 2000),
        revisions: normalizedRevisions,
        instalments: normalizedInstalments,
        updatedBy: actorEmail,
        updatedAt: serverTimestamp(),
      };

      try {
        if (existingId) {
          await updateDoc(ref, basePayload);
        } else {
          await setDoc(ref, {
            ...basePayload,
            createdBy: actorEmail,
            createdAt: serverTimestamp(),
          });
        }
        void writeAuditLog({
          module: 'CP204 Monitoring',
          action: existingId ? 'Updated' : 'Created',
          recordId: cp204Id,
          clientId: normClientId,
          clientName: clampStr(record.clientName, 200),
          details: `${existingId ? 'Updated' : 'Created'} ${cp204Id} (YA ${normYa}, Status: ${basePayload.status}, Est: RM ${currentEstimatedTax.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}, Revisions: ${normalizedRevisions.length})`,
        });
        return docId;
      } catch (err) {
        handleFirestoreError(
          err,
          existingId ? OperationType.UPDATE : OperationType.CREATE,
          `cp204/${docId}`
        );
      }
    },
    [user, cp204Records, writeAuditLog]
  );

  const batchCreateCp204 = useCallback(
    async (items: Cp204SavePayload[]): Promise<{ createdCount: number; skippedCount: number }> => {
      const actorEmail = clampStr(user?.email || '', 160);
      const existingKeys = new Set<string>(
        cp204Records.map(
          (r) => `${r.clientId.trim().toLowerCase()}::${r.ya.trim().toLowerCase()}`
        )
      );
      const existingIds = cp204Records.map((r) => r.cp204Id || r.id);

      const toCreate: Array<{ docId: string; cp204Id: string; item: Cp204SavePayload }> = [];
      let skippedCount = 0;

      for (const item of items) {
        const key = `${clampStr(item.clientId, 40).toLowerCase()}::${clampStr(
          item.ya,
          16
        ).toLowerCase()}`;
        if (!item.clientId || !item.ya || existingKeys.has(key)) {
          skippedCount += 1;
          continue;
        }
        existingKeys.add(key);
        const nextId = generateNextSequentialId('CP204', existingIds);
        existingIds.push(nextId);
        toCreate.push({ docId: sanitizeDocId(nextId), cp204Id: nextId, item });
      }

      if (toCreate.length === 0) {
        return { createdCount: 0, skippedCount };
      }

      const CHUNK = 400;
      let createdCount = 0;
      try {
        for (let i = 0; i < toCreate.length; i += CHUNK) {
          const slice = toCreate.slice(i, i + CHUNK);
          const batch = writeBatch(db);
          for (const entry of slice) {
            const revs = normalizeCp204Revisions(entry.item.revisions);
            const insts = normalizeCp204Instalments(entry.item.instalments);
            const origTax = safeNum(entry.item.originalEstimatedTax);
            const currTax = computeCp204CurrentEstimatedTax(origTax, revs);
            const basisStart = clampStr(entry.item.basisPeriodStart, 20);
            const rev6Due =
              clampStr(entry.item.revision6thDueDate, 20) ||
              (basisStart ? computeRevisionDeadline(basisStart, '6') : '');
            const rev9Due =
              clampStr(entry.item.revision9thDueDate, 20) ||
              (basisStart ? computeRevisionDeadline(basisStart, '9') : '');
            const rev11Due =
              clampStr(entry.item.revision11thDueDate, 20) ||
              (basisStart ? computeRevisionDeadline(basisStart, '11') : '');
            batch.set(doc(db, 'cp204', entry.docId), {
              cp204Id: entry.cp204Id,
              clientId: clampStr(entry.item.clientId, 40),
              clientName: clampStr(entry.item.clientName, 200),
              ya: clampStr(entry.item.ya, 16),
              fye: clampStr(entry.item.fye, 10),
              basisPeriodStart: basisStart,
              basisPeriodEnd: clampStr(entry.item.basisPeriodEnd, 20),
              originalEstimatedTax: origTax,
              originalSubmissionDate: clampStr(entry.item.originalSubmissionDate, 20),
              currentEstimatedTax: currTax,
              statutoryCp204DueDate: clampStr(entry.item.statutoryCp204DueDate, 20),
              revision6thDueDate: rev6Due,
              revision9thDueDate: rev9Due,
              revision11thDueDate: rev11Due,
              linkedJobId: clampStr(entry.item.linkedJobId, 60),
              pic: clampStr(entry.item.pic, 120),
              reviewer: clampStr(entry.item.reviewer, 120),
              status: entry.item.status || 'In Progress',
              acknowledgementUrl: clampStr(entry.item.acknowledgementUrl, 500),
              remarks: clampStr(entry.item.remarks, 2000),
              revisions: revs,
              instalments: insts,
              createdBy: actorEmail,
              updatedBy: actorEmail,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            createdCount += 1;
          }
          await batch.commit();
        }
        void writeAuditLog({
          module: 'CP204 Monitoring',
          action: 'Batch Created',
          recordId: `CP204_BATCH_${createdCount}`,
          details: `Batch created ${createdCount} CP204 record(s)${skippedCount > 0 ? ` (${skippedCount} skipped)` : ''}${toCreate[0]?.item.ya ? ` · YA ${toCreate[0].item.ya}` : ''}`,
        });
        return { createdCount, skippedCount };
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, 'cp204/batch_create');
      }
    },
    [user, cp204Records, writeAuditLog]
  );

  const batchCreateOrUpdateCp204WithJobs = useCallback(
    async (
      items: BatchCp204SyncItem[]
    ): Promise<{
      cp204Created: number;
      cp204Updated: number;
      jobsCreated: number;
      skippedCount: number;
    }> => {
      const actorEmail = clampStr(user?.email || '', 160);
      const actorLabel = clampStr(
        staffProfile ? `${staffProfile.staffName} (${actorEmail})` : actorEmail,
        160
      );

      // Lookup existing CP204 master records by normalized clientId + ya
      const cp204Map = new Map<string, Cp204Record>();
      const existingCp204Ids = cp204Records.map((r) => r.cp204Id || r.id);
      for (const r of cp204Records) {
        const key = `${normalizeClientIdKey(r.clientId)}::${(r.ya || '').trim().toLowerCase()}`;
        cp204Map.set(key, r);
      }

      // Lookup existing CP204 / CP204A (per month) / CP204B jobs to prevent duplicate job creation
      const existingJobKeys = new Set<string>();
      for (const j of jobs) {
        const cidKey = normalizeClientIdKey(j.clientId);
        const yaKey = (j.ya || '').trim().toLowerCase();
        const jt = (j.jobType || j.formType || j.module || '').trim().toLowerCase();
        if (jt === 'cp204a') {
          const code = (j.jobCode || '').toUpperCase();
          const desc = (j.serviceDescription || '').toLowerCase();
          if (code.includes('CP204A6') || desc.includes('6th month')) {
            existingJobKeys.add(`${cidKey}::${yaKey}::cp204a::6`);
          } else if (code.includes('CP204A9') || desc.includes('9th month')) {
            existingJobKeys.add(`${cidKey}::${yaKey}::cp204a::9`);
          } else if (code.includes('CP204A11') || desc.includes('11th month')) {
            existingJobKeys.add(`${cidKey}::${yaKey}::cp204a::11`);
          } else {
            existingJobKeys.add(`${cidKey}::${yaKey}::cp204a::any`);
          }
        } else {
          existingJobKeys.add(`${cidKey}::${yaKey}::${jt}`);
        }
      }

      type PlannedOp = {
        cp204Action: 'create' | 'update' | 'none';
        cp204DocId: string;
        cp204Id: string;
        cp204Data: Record<string, unknown>;
        jobDocId: string;
        jobPayload: JobSavePayload;
      };

      const planned: PlannedOp[] = [];
      let skippedCount = 0;

      for (let idx = 0; idx < items.length; idx++) {
        const item = items[idx];
        const normClientId = clampStr(item.clientId, 40);
        const normYa = clampStr(item.ya, 16);
        if (!normClientId || !normYa) {
          skippedCount += 1;
          continue;
        }

        const cidKey = normalizeClientIdKey(normClientId);
        const yaKey = normYa.toLowerCase();
        const cp204Key = `${cidKey}::${yaKey}`;
        const revMonth: Cp204RevisionMonth = item.revisionMonth || '6';
        const jobDupKey =
          item.cp204JobType === 'CP204A'
            ? `${cidKey}::${yaKey}::cp204a::${revMonth}`
            : `${cidKey}::${yaKey}::${item.cp204JobType.toLowerCase()}`;

        const existingRec = cp204Map.get(cp204Key);
        const hasJobAlready = existingJobKeys.has(jobDupKey);

        // Skip if the corresponding job already exists for this client + YA (+ revision month)
        if (hasJobAlready && (existingRec || item.cp204JobType !== 'CP204')) {
          skippedCount += 1;
          continue;
        }

        const normFye = formatFyeTwoDigit(item.fye || existingRec?.fye || '');
        const basisDates = computeCp204BasisDates(normYa, normFye);
        const basisPeriodStart = existingRec?.basisPeriodStart || basisDates.basisPeriodStart;
        const basisPeriodEnd = existingRec?.basisPeriodEnd || basisDates.basisPeriodEnd;
        const statutoryCp204DueDate =
          existingRec?.statutoryCp204DueDate || basisDates.statutoryCp204DueDate;
        const revision6thDueDate =
          existingRec?.revision6thDueDate ||
          (basisPeriodStart ? computeRevisionDeadline(basisPeriodStart, '6') : '');
        const revision9thDueDate =
          existingRec?.revision9thDueDate ||
          (basisPeriodStart ? computeRevisionDeadline(basisPeriodStart, '9') : '');
        const revision11thDueDate =
          existingRec?.revision11thDueDate ||
          (basisPeriodStart ? computeRevisionDeadline(basisPeriodStart, '11') : '');

        const jobCodePrefix =
          item.cp204JobType === 'CP204A' ? `CP204A${revMonth}` : item.cp204JobType;
        const jobCode = `${jobCodePrefix}-${normYa}-${normClientId}`;
        const nonce = `${Date.now().toString(36)}_${idx.toString(36)}`;
        const jobDocId = sanitizeDocId(`JOB_${jobCode}_${nonce}`);

        const targetDeadline =
          item.cp204JobType === 'CP204'
            ? statutoryCp204DueDate || clampStr(item.internalDeadline, 20)
            : item.cp204JobType === 'CP204A'
            ? (revMonth === '6'
                ? revision6thDueDate
                : revMonth === '9'
                ? revision9thDueDate
                : revision11thDueDate) || clampStr(item.internalDeadline, 20)
            : clampStr(item.internalDeadline, 20) || statutoryCp204DueDate;

        const serviceDesc =
          item.cp204JobType === 'CP204A'
            ? `CP204A (${revMonth}th Month Revision)`
            : item.cp204JobType === 'CP204B'
            ? 'CP204B (Change of Accounting Period)'
            : 'CP204 Initial Tax Estimate';

        let cp204DocId = existingRec?.id || '';
        let cp204Id = existingRec?.cp204Id || '';
        let cp204Action: 'create' | 'update' | 'none' = 'none';
        let cp204Data: Record<string, unknown> = {};

        const origTax = safeNum(item.originalEstimatedTax);

        if (!existingRec) {
          cp204Id = generateNextSequentialId('CP204', existingCp204Ids);
          existingCp204Ids.push(cp204Id);
          cp204DocId = sanitizeDocId(cp204Id);
          cp204Action = 'create';

          const initialRevisions: Cp204Revision[] =
            item.cp204JobType === 'CP204A'
              ? normalizeCp204Revisions([
                  {
                    revisionId: `REV-${revMonth}-1`,
                    revisionMonth: revMonth,
                    previousEstimatedTax: origTax,
                    proposedEstimatedTax: origTax,
                    variance: 0,
                    reason: clampStr(item.remarks, 500),
                    reviewStatus: 'In Progress',
                    pic: clampStr(item.pic, 120),
                    reviewer: clampStr(item.reviewer, 120),
                    submissionDeadline: targetDeadline,
                    submissionDate: '',
                    acknowledgementUrl: '',
                    remarks: clampStr(item.remarks, 1000),
                  },
                ])
              : [];

          const currentEstimatedTax = computeCp204CurrentEstimatedTax(origTax, initialRevisions);

          cp204Data = {
            cp204Id,
            clientId: normClientId,
            clientName: clampStr(item.clientName, 200),
            ya: normYa,
            fye: normFye,
            basisPeriodStart,
            basisPeriodEnd,
            originalEstimatedTax: origTax,
            originalSubmissionDate: '',
            currentEstimatedTax,
            statutoryCp204DueDate,
            revision6thDueDate,
            revision9thDueDate,
            revision11thDueDate,
            linkedJobId: jobDocId,
            pic: clampStr(item.pic, 120),
            reviewer: clampStr(item.reviewer, 120),
            status: item.status || 'In Progress',
            acknowledgementUrl: '',
            remarks: clampStr(item.remarks, 2000),
            revisions: initialRevisions,
            instalments: [],
            createdBy: actorEmail,
            updatedBy: actorEmail,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };

          // Track in local map so duplicate items in the same batch see it
          cp204Map.set(cp204Key, {
            id: cp204DocId,
            cp204Id,
            clientId: normClientId,
            clientName: clampStr(item.clientName, 200),
            ya: normYa,
            fye: normFye,
            basisPeriodStart,
            basisPeriodEnd,
            originalEstimatedTax: origTax,
            originalSubmissionDate: '',
            currentEstimatedTax,
            statutoryCp204DueDate,
            revision6thDueDate,
            revision9thDueDate,
            revision11thDueDate,
            linkedJobId: jobDocId,
            pic: clampStr(item.pic, 120),
            reviewer: clampStr(item.reviewer, 120),
            status: item.status || 'In Progress',
            acknowledgementUrl: '',
            remarks: clampStr(item.remarks, 2000),
            revisions: initialRevisions,
            instalments: [],
            createdBy: actorEmail,
          });
        } else {
          cp204Action = 'update';
          const existingRevs = normalizeCp204Revisions(existingRec.revisions);
          let nextRevs = existingRevs;

          if (
            item.cp204JobType === 'CP204A' &&
            !existingRevs.some((r) => r.revisionMonth === revMonth)
          ) {
            const baseEst = safeNum(existingRec.currentEstimatedTax || existingRec.originalEstimatedTax);
            nextRevs = normalizeCp204Revisions([
              ...existingRevs,
              {
                revisionId: `REV-${revMonth}-${existingRevs.length + 1}`,
                revisionMonth: revMonth,
                previousEstimatedTax: baseEst,
                proposedEstimatedTax: baseEst,
                variance: 0,
                reason: clampStr(item.remarks, 500),
                reviewStatus: 'In Progress',
                pic: clampStr(item.pic || existingRec.pic, 120),
                reviewer: clampStr(item.reviewer || existingRec.reviewer, 120),
                submissionDeadline: targetDeadline,
                submissionDate: '',
                acknowledgementUrl: '',
                remarks: clampStr(item.remarks, 1000),
              },
            ]);
          }

          const updatedCurrentEst = computeCp204CurrentEstimatedTax(
            safeNum(existingRec.originalEstimatedTax),
            nextRevs
          );

          cp204Data = {
            fye: normFye || existingRec.fye || '',
            basisPeriodStart,
            basisPeriodEnd,
            statutoryCp204DueDate,
            revision6thDueDate,
            revision9thDueDate,
            revision11thDueDate,
            linkedJobId: existingRec.linkedJobId || jobDocId,
            currentEstimatedTax: updatedCurrentEst,
            revisions: nextRevs,
            ...(item.cp204JobType === 'CP204B' && item.remarks
              ? {
                  remarks: clampStr(
                    [existingRec.remarks, `CP204B: ${item.remarks}`].filter(Boolean).join(' | '),
                    2000
                  ),
                }
              : {}),
            updatedBy: actorEmail,
            updatedAt: serverTimestamp(),
          };
        }

        existingJobKeys.add(jobDupKey);

        const jobPayload: JobSavePayload = {
          jobCode,
          module: 'CP204',
          jobType: item.cp204JobType,
          clientDocId: clampStr(item.clientDocId, 128),
          clientId: normClientId,
          clientName: clampStr(item.clientName, 200),
          groupId: clampStr(item.groupId, 60),
          fye: normFye,
          ya: normYa,
          taxPic: clampStr(item.pic || existingRec?.pic, 120),
          reviewer: clampStr(item.reviewer || existingRec?.reviewer, 120),
          status: 'Not Started',
          priority: clampStr(item.priority || 'Normal', 30),
          dueDate: targetDeadline,
          completedDate: '',
          internalDeadline: clampStr(item.internalDeadline, 20),
          originalStatutoryDeadline: targetDeadline,
          ssmEot1: '',
          ssmEot2: '',
          ssmEot3: '',
          lhdnEot1: '',
          lhdnEot2: '',
          lhdnEot3: '',
          finalApplicableDeadline: targetDeadline,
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
          submissionStatus: 'Pending',
          submissionReference: '',
          personNo: '',
          yaSequence: '',
          finalTaxPayable: 0,
          finalTaxPayableDate: '',
          trackTaxPayment: false,
          formEStatus: '',
          cp8dStatus: '',
          formEaStatus: '',
          complianceChecklist: createDefaultComplianceChecklist(),
          documentFollowups: [],
          documentsProvided: createDefaultDocumentsProvided('CP204', item.cp204JobType),
          feeAmount: safeNum(item.feeAmount),
          billedAmount: 0,
          billingStatus: 'Unbilled WIP',
          hoursSpent: 0,
          remarks: clampStr(item.remarks, 2000),
          serviceDescription: serviceDesc,
          formType: item.cp204JobType,
          submissionDate: '',
          eFilingAckNo: '',
          taxPayable: 0,
          taxRefundable: 0,
          cp204Estimate: safeNum(existingRec?.originalEstimatedTax ?? origTax),
          cp204Revised6th: 0,
          cp204Revised9th: 0,
          cp204Revised11th: 0,
          cp204InstallmentStart: '',
          linkedCp204Id: cp204DocId,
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

        planned.push({
          cp204Action,
          cp204DocId,
          cp204Id,
          cp204Data,
          jobDocId,
          jobPayload,
        });
      }

      if (planned.length === 0) {
        return { cp204Created: 0, cp204Updated: 0, jobsCreated: 0, skippedCount };
      }

      // Each planned item uses up to 3 writes (cp204 + job + history) -> chunk by 120 (360 <= 500)
      const CHUNK_SIZE = 120;
      let cp204Created = 0;
      let cp204Updated = 0;
      let jobsCreated = 0;

      try {
        for (let i = 0; i < planned.length; i += CHUNK_SIZE) {
          const slice = planned.slice(i, i + CHUNK_SIZE);
          const batch = writeBatch(db);

          for (let jIdx = 0; jIdx < slice.length; jIdx++) {
            const op = slice[jIdx];

            if (op.cp204Action === 'create') {
              batch.set(doc(db, 'cp204', op.cp204DocId), op.cp204Data);
              cp204Created += 1;
            } else if (op.cp204Action === 'update') {
              batch.update(doc(db, 'cp204', op.cp204DocId), op.cp204Data);
              cp204Updated += 1;
            }

            const { payload, computedStatus, meta } = buildSanitizedJobDocument(
              op.jobPayload,
              actorEmail,
              false
            );
            batch.set(doc(db, 'jobs', op.jobDocId), {
              ...payload,
              createdBy: actorEmail,
              createdAt: serverTimestamp(),
            });

            const histId = sanitizeDocId(`HIST_${op.jobDocId}_${jIdx}`);
            batch.set(doc(db, 'history', histId), {
              timestamp: serverTimestamp(),
              jobId: op.jobDocId,
              action: 'BATCH_CREATED',
              oldStatus: '',
              newStatus: clampStr(computedStatus, 60),
              user: actorLabel,
              remarks: clampStr(
                `Batch synced ${meta.jobType || 'CP204'} (${meta.ya || ''}) for ${meta.clientName} from CP204 Monitoring (${op.cp204Id})`,
                1000
              ),
            });
            jobsCreated += 1;
          }

          await batch.commit();
        }

        const firstItem = items[0];
        void writeAuditLog({
          module: 'CP204 Monitoring',
          action: 'Batch Created',
          recordId: `CP204_SYNC_${jobsCreated}`,
          details: `Batch synced ${firstItem?.cp204JobType || 'CP204'}${
            firstItem?.cp204JobType === 'CP204A' && firstItem.revisionMonth
              ? ` (${firstItem.revisionMonth}th Month)`
              : ''
          } for YA ${firstItem?.ya || ''}: ${cp204Created} CP204 created, ${cp204Updated} CP204 updated, ${jobsCreated} linked job(s) created${
            skippedCount > 0 ? ` (${skippedCount} skipped)` : ''
          }`,
        });

        return { cp204Created, cp204Updated, jobsCreated, skippedCount };
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, 'cp204/batch_sync_jobs');
      }
    },
    [user, staffProfile, cp204Records, jobs, writeAuditLog]
  );

  const deleteCp204 = useCallback(
    async (id: string) => {
      const prev = cp204Records.find((r) => r.id === id);
      try {
        await deleteDoc(doc(db, 'cp204', id));
        void writeAuditLog({
          module: 'CP204 Monitoring',
          action: 'Deleted',
          recordId: prev?.cp204Id || id,
          clientId: prev?.clientId,
          clientName: prev?.clientName,
          details: `Deleted CP204 record ${prev ? `${prev.cp204Id} (YA ${prev.ya}) for ${prev.clientName}` : id}`,
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `cp204/${id}`);
      }
    },
    [cp204Records, writeAuditLog]
  );

  // ---------------------- TAX PAYMENT MONITOR CRUD ----------------------
  const saveTaxPayment = useCallback(
    async (record: TaxPaymentSavePayload, existingId?: string): Promise<string> => {
      const actorEmail = clampStr(user?.email || '', 160);
      const amountDue = Math.max(0, safeNum(record.amountDue));
      const amountPaid = Math.max(0, safeNum(record.amountPaid));
      const outstandingAmount = Math.max(0, Math.round((amountDue - amountPaid) * 100) / 100);
      const paymentDate = clampStr(record.paymentDate, 20);
      const paymentReference = clampStr(record.paymentReference, 80);

      if (!clampStr(record.clientId, 40) || !clampStr(record.clientName, 200)) {
        throw new Error('Client selection is required.');
      }
      if (amountPaid > 0 && !paymentDate) {
        throw new Error('Payment Date is required when Amount Paid is greater than 0.');
      }
      if (
        record.verificationStatus === 'Verified' &&
        (amountPaid <= 0 || !paymentDate || !paymentReference)
      ) {
        throw new Error(
          'To mark Verification Status as Verified, Amount Paid (> 0), Payment Date, and Payment Reference are all required.'
        );
      }

      const existingRec = existingId ? taxPayments.find((p) => p.id === existingId) : undefined;
      const paymentId =
        clampStr(record.paymentId || existingRec?.paymentId, 40) ||
        generateNextSequentialId(
          'TAXPAY',
          taxPayments.map((p) => p.paymentId || p.id)
        );
      const docId = existingId || sanitizeDocId(paymentId);
      const ref = doc(db, 'taxPayments', docId);

      const resolvedJobId = clampStr(record.jobId || existingRec?.jobId, 128);
      const basePayload = {
        paymentId,
        ...(resolvedJobId ? { jobId: resolvedJobId } : {}),
        clientId: clampStr(record.clientId, 40),
        clientName: clampStr(record.clientName, 200),
        paymentType: record.paymentType || 'CP204 Instalment',
        ya: clampStr(record.ya, 16),
        referenceCaseNo: clampStr(record.referenceCaseNo, 80),
        dueDate: clampStr(record.dueDate, 20),
        amountDue,
        amountPaid,
        outstandingAmount,
        paymentDate,
        paymentReference,
        verificationStatus: record.verificationStatus || 'Not Verified',
        followUpStatus: record.followUpStatus || 'Pending',
        pic: clampStr(record.pic, 120),
        remarks: clampStr(record.remarks, 2000),
        updatedBy: actorEmail,
        updatedAt: serverTimestamp(),
      };

      try {
        if (existingId) {
          await updateDoc(ref, basePayload);
        } else {
          await setDoc(ref, {
            ...basePayload,
            createdBy: actorEmail,
            createdAt: serverTimestamp(),
          });
        }

        // Two-way sync: Tax Payment Monitor -> Linked Tax Job
        const balanceTypes = new Set(['Form C Balance Tax', 'Form C Balance', 'Final Tax']);
        const normPayClient = basePayload.clientId.toLowerCase().replace(/[^a-z0-9]/g, '');
        const linkedJob =
          (resolvedJobId ? jobs.find((j) => j.id === resolvedJobId) : undefined) ||
          (balanceTypes.has(basePayload.paymentType)
            ? jobs.find(
                (j) =>
                  basePayload.referenceCaseNo &&
                  (j.jobCode || '').trim().toLowerCase() ===
                    basePayload.referenceCaseNo.toLowerCase()
              ) ||
              jobs.find(
                (j) =>
                  (j.clientId || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '') ===
                    normPayClient &&
                  (j.ya || '').trim() === basePayload.ya &&
                  normPayClient !== '' &&
                  (j.module === 'Corporate' ||
                    j.jobType === 'Form C' ||
                    j.module === 'Individual')
              )
            : undefined);

        if (linkedJob) {
          const derivedJobPayStatus: 'Paid' | 'Partial' | 'Unpaid' =
            basePayload.followUpStatus === 'Verified Paid' ||
            basePayload.followUpStatus === 'Paid - Pending Verification' ||
            (amountDue > 0 && amountPaid >= amountDue - 0.005)
              ? 'Paid'
              : basePayload.followUpStatus === 'Partially Paid' || amountPaid > 0
              ? 'Partial'
              : 'Unpaid';

          const prevJobDate = (linkedJob.taxPaymentDate || '').trim();
          const prevJobStatus = (linkedJob.taxPaymentStatus || '').trim();
          if (prevJobDate !== paymentDate || prevJobStatus !== derivedJobPayStatus) {
            const actorLabel = clampStr(
              staffProfile ? `${staffProfile.staffName} (${actorEmail})` : actorEmail,
              160
            );
            const syncBatch = writeBatch(db);
            syncBatch.update(doc(db, 'jobs', linkedJob.id), {
              taxPaymentDate: paymentDate ? paymentDate : deleteField(),
              taxPaymentStatus: derivedJobPayStatus,
              updatedBy: actorEmail,
              updatedAt: serverTimestamp(),
            });
            const histId = sanitizeDocId(
              `HIST_PAY_${linkedJob.id}_${Date.now().toString(36)}_${Math.random()
                .toString(36)
                .slice(2, 5)}`
            );
            syncBatch.set(doc(db, 'history', histId), {
              timestamp: serverTimestamp(),
              jobId: linkedJob.id,
              action: 'TAX_PAYMENT_SYNCED',
              oldStatus: clampStr(prevJobStatus || 'Unpaid', 60),
              newStatus: clampStr(derivedJobPayStatus, 60),
              user: actorLabel,
              remarks: clampStr(
                `Synced from Tax Payment Monitor (${paymentId}): Date ${
                  paymentDate || '—'
                }, Status ${derivedJobPayStatus} (Paid RM ${amountPaid.toFixed(2)} / Due RM ${amountDue.toFixed(2)})`,
                1000
              ),
            });
            await syncBatch.commit();
          }
        }

        void writeAuditLog({
          module: 'Tax Payment Monitor',
          action: existingId ? 'Updated' : 'Created',
          recordId: paymentId,
          clientId: basePayload.clientId,
          clientName: basePayload.clientName,
          details: `${existingId ? 'Updated' : 'Created'} ${paymentId} (${basePayload.paymentType}, YA ${basePayload.ya || '—'}, Paid: RM ${amountPaid.toFixed(2)} / Due: RM ${amountDue.toFixed(2)}, Status: ${basePayload.followUpStatus})`,
        });
        return docId;
      } catch (err) {
        handleFirestoreError(
          err,
          existingId ? OperationType.UPDATE : OperationType.CREATE,
          `taxPayments/${docId}`
        );
      }
    },
    [user, staffProfile, jobs, taxPayments, writeAuditLog]
  );

  const deleteTaxPayment = useCallback(
    async (id: string) => {
      const prev = taxPayments.find((p) => p.id === id);
      try {
        await deleteDoc(doc(db, 'taxPayments', id));
        void writeAuditLog({
          module: 'Tax Payment Monitor',
          action: 'Deleted',
          recordId: prev?.paymentId || id,
          clientId: prev?.clientId,
          clientName: prev?.clientName,
          details: `Deleted tax payment ${prev ? `${prev.paymentId} (${prev.paymentType}) for ${prev.clientName}` : id}`,
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `taxPayments/${id}`);
      }
    },
    [taxPayments, writeAuditLog]
  );

  const batchDeleteTaxPayments = useCallback(
    async (ids: string[], auditSummary?: string): Promise<number> => {
      const uniqueIds = Array.from(new Set(ids.filter(Boolean)));
      if (uniqueIds.length === 0) return 0;

      const byId = new Map(taxPayments.map((p) => [p.id, p]));
      const sampleIds = uniqueIds
        .slice(0, 5)
        .map((id) => byId.get(id)?.paymentId || id)
        .join(', ');

      try {
        const CHUNK_SIZE = 400;
        for (let i = 0; i < uniqueIds.length; i += CHUNK_SIZE) {
          const slice = uniqueIds.slice(i, i + CHUNK_SIZE);
          const batch = writeBatch(db);
          for (const docId of slice) {
            batch.delete(doc(db, 'taxPayments', docId));
          }
          await batch.commit();
        }
        void writeAuditLog({
          module: 'Tax Payment Monitor',
          action: 'Bulk Deleted',
          recordId:
            uniqueIds.length === 1
              ? byId.get(uniqueIds[0])?.paymentId || uniqueIds[0]
              : `BULK (${uniqueIds.length})`,
          details:
            auditSummary ||
            `Bulk deleted ${uniqueIds.length} tax payment record(s) (${sampleIds}${
              uniqueIds.length > 5 ? `, +${uniqueIds.length - 5} more` : ''
            })`,
        });
        return uniqueIds.length;
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, 'taxPayments/batch');
      }
    },
    [taxPayments, writeAuditLog]
  );

  const batchUpdateTaxPayments = useCallback(
    async (
      updates: Array<{ id: string; record: TaxPaymentSavePayload }>,
      auditSummary?: string
    ): Promise<number> => {
      const validUpdates = updates.filter((u) => Boolean(u.id));
      if (validUpdates.length === 0) return 0;

      const actorEmail = clampStr(user?.email || '', 160);
      const byId = new Map(taxPayments.map((p) => [p.id, p]));

      const prepared = validUpdates.map(({ id, record }) => {
        const existingRec = byId.get(id);
        const amountDue = Math.max(0, Math.round(safeNum(record.amountDue) * 100) / 100);
        const amountPaid = Math.max(0, Math.round(safeNum(record.amountPaid) * 100) / 100);
        const outstandingAmount = Math.max(0, Math.round((amountDue - amountPaid) * 100) / 100);
        const paymentDate = clampStr(record.paymentDate, 20);
        const paymentReference = clampStr(record.paymentReference, 80);
        const clientId = clampStr(record.clientId || existingRec?.clientId, 40);
        const clientName = clampStr(record.clientName || existingRec?.clientName, 200);
        const paymentId = clampStr(record.paymentId || existingRec?.paymentId || id, 40);

        if (!clientId || !clientName) {
          throw new Error(`Client selection is required for ${paymentId}.`);
        }
        if (amountPaid > 0 && !paymentDate) {
          throw new Error(`Payment Date is required for ${paymentId} when Amount Paid > 0.`);
        }
        if (
          record.verificationStatus === 'Verified' &&
          (amountPaid <= 0 || !paymentDate || !paymentReference)
        ) {
          throw new Error(
            `To mark ${paymentId} as Verified, Amount Paid (> 0), Payment Date, and Payment Reference are all required.`
          );
        }

        const resolvedJobId = clampStr(record.jobId || existingRec?.jobId, 128);
        return {
          id,
          paymentId,
          clientId,
          clientName,
          payload: {
            paymentId,
            ...(resolvedJobId ? { jobId: resolvedJobId } : {}),
            clientId,
            clientName,
            paymentType: record.paymentType || existingRec?.paymentType || 'CP204 Instalment',
            ya: clampStr(record.ya ?? existingRec?.ya, 16),
            referenceCaseNo: clampStr(record.referenceCaseNo ?? existingRec?.referenceCaseNo, 80),
            dueDate: clampStr(record.dueDate ?? existingRec?.dueDate, 20),
            amountDue,
            amountPaid,
            outstandingAmount,
            paymentDate,
            paymentReference,
            verificationStatus: record.verificationStatus || 'Not Verified',
            followUpStatus: record.followUpStatus || 'Pending',
            pic: clampStr(record.pic ?? existingRec?.pic, 120),
            remarks: clampStr(record.remarks ?? existingRec?.remarks, 2000),
            updatedBy: actorEmail,
            updatedAt: serverTimestamp(),
          },
        };
      });

      try {
        const CHUNK_SIZE = 400;
        for (let i = 0; i < prepared.length; i += CHUNK_SIZE) {
          const slice = prepared.slice(i, i + CHUNK_SIZE);
          const batch = writeBatch(db);
          for (const item of slice) {
            batch.update(doc(db, 'taxPayments', item.id), item.payload);
          }
          await batch.commit();
        }

        const firstItem = prepared[0];
        const sampleIds = prepared
          .slice(0, 5)
          .map((item) => item.paymentId)
          .join(', ');
        void writeAuditLog({
          module: 'Tax Payment Monitor',
          action: 'Bulk Updated',
          recordId:
            prepared.length === 1 ? firstItem.paymentId : `LUMP-SUM (${prepared.length})`,
          clientId: firstItem.clientId,
          clientName: firstItem.clientName,
          details:
            auditSummary ||
            `Batch updated ${prepared.length} tax payment record(s) (${sampleIds}${
              prepared.length > 5 ? `, +${prepared.length - 5} more` : ''
            })`,
        });
        return prepared.length;
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, 'taxPayments/batch');
      }
    },
    [user, taxPayments, writeAuditLog]
  );

  // ---------------------- CORRESPONDENCE CRUD ----------------------
  const saveCorrespondence = useCallback(
    async (record: CorrespondenceSavePayload, existingId?: string): Promise<string> => {
      const actorEmail = clampStr(user?.email || '', 160);
      if (!clampStr(record.clientId, 40) || !clampStr(record.clientName, 200)) {
        throw new Error('Client selection is required.');
      }
      if (!clampStr(record.dateReceived, 20)) {
        throw new Error('Date Received is required.');
      }
      if (!clampStr(record.letterSubject, 200)) {
        throw new Error('Letter Subject is required.');
      }

      const existingRec = existingId
        ? correspondenceRecords.find((c) => c.id === existingId)
        : undefined;

      const resolvedSource: CorrespondenceSource =
        record.source === 'generated' || record.source === 'correspondence'
          ? record.source
          : record.letterDirection === 'Generated'
            ? 'generated'
            : existingRec
              ? isGeneratedLetterRecord(existingRec)
                ? 'generated'
                : 'correspondence'
              : 'correspondence';

      const idPrefix = resolvedSource === 'generated' ? 'LTR' : 'COR';
      const correspondenceId =
        clampStr(record.correspondenceId || existingRec?.correspondenceId, 40) ||
        generateNextSequentialId(
          idPrefix,
          correspondenceRecords.map((c) => c.correspondenceId || c.id)
        );
      const docId = existingId || sanitizeDocId(correspondenceId);
      const ref = doc(db, 'correspondence', docId);

      const resolvedDirection =
        resolvedSource === 'generated'
          ? 'Generated'
          : record.letterDirection === 'Logged'
            ? 'Logged'
            : existingRec?.letterDirection || 'Logged';

      const resolvedGenerationMode: LetterGenerationMode | undefined =
        resolvedSource === 'generated'
          ? record.generationMode === 'batch' || record.generationMode === 'single'
            ? record.generationMode
            : existingRec?.generationMode ||
              ((record.remarks || existingRec?.remarks || '').trim().startsWith('[Batch:')
                ? 'batch'
                : 'single')
          : undefined;

      const basePayload: Record<string, unknown> = {
        correspondenceId,
        clientId: clampStr(record.clientId, 40),
        clientName: clampStr(record.clientName, 200),
        ya: clampStr(record.ya, 16),
        jobId: clampStr(record.jobId, 128),
        dateReceived: clampStr(record.dateReceived, 20),
        methodReceived: record.methodReceived || 'Email',
        category: record.category || 'LHDN',
        letterType: record.letterType || 'Notice',
        letterSubject: clampStr(record.letterSubject, 200),
        letterReferenceNo: clampStr(record.letterReferenceNo, 100),
        detailedInformation: clampStr(record.detailedInformation, 3000),
        dueDate: clampStr(record.dueDate, 20),
        actionRequired: clampStr(record.actionRequired, 500),
        pic: clampStr(record.pic, 120),
        actionStatus: record.actionStatus || 'Pending',
        actionDate: clampStr(record.actionDate, 20),
        remarks: clampStr(record.remarks, 2000),
        attachmentUrl: clampStr(record.attachmentUrl, 500),
        source: resolvedSource,
        updatedBy: actorEmail,
        updatedAt: serverTimestamp(),
      };

      if (resolvedDirection) {
        basePayload.letterDirection = resolvedDirection;
      }
      if (resolvedGenerationMode) {
        basePayload.generationMode = resolvedGenerationMode;
      }
      if (record.letterTemplateKey !== undefined || existingRec?.letterTemplateKey) {
        basePayload.letterTemplateKey = clampStr(
          record.letterTemplateKey ?? existingRec?.letterTemplateKey,
          80
        );
      }
      if (record.letterTemplateName !== undefined || existingRec?.letterTemplateName) {
        basePayload.letterTemplateName = clampStr(
          record.letterTemplateName ?? existingRec?.letterTemplateName,
          120
        );
      }
      if (record.recipientName !== undefined || existingRec?.recipientName) {
        basePayload.recipientName = clampStr(
          record.recipientName ?? existingRec?.recipientName,
          200
        );
      }
      if (record.recipientAddress !== undefined || existingRec?.recipientAddress) {
        basePayload.recipientAddress = clampStr(
          record.recipientAddress ?? existingRec?.recipientAddress,
          600
        );
      }
      if (record.letterBody !== undefined || existingRec?.letterBody) {
        basePayload.letterBody = clampStr(
          record.letterBody ?? existingRec?.letterBody,
          12000
        );
      }

      const directionTag =
        resolvedSource === 'generated'
          ? ` · Generated (${resolvedGenerationMode === 'batch' ? 'Batch' : 'Single'})`
          : resolvedDirection
            ? ` · ${resolvedDirection}`
            : '';
      const fileTag = '';

      try {
        if (existingId) {
          await updateDoc(ref, basePayload);
        } else {
          await setDoc(ref, {
            ...basePayload,
            createdBy: actorEmail,
            createdAt: serverTimestamp(),
          });
        }
        void writeAuditLog({
          module: 'Correspondence',
          action: existingId ? 'Updated' : 'Created',
          recordId: correspondenceId,
          clientId: String(basePayload.clientId),
          clientName: String(basePayload.clientName),
          details: `${existingId ? 'Updated' : resolvedSource === 'generated' ? 'Saved' : 'Logged'} ${correspondenceId} [${String(basePayload.category)} · ${String(basePayload.letterType)}${directionTag}] "${String(basePayload.letterSubject)}"${fileTag} (Status: ${String(basePayload.actionStatus)})`,
        });
        return docId;
      } catch (err) {
        handleFirestoreError(
          err,
          existingId ? OperationType.UPDATE : OperationType.CREATE,
          `correspondence/${docId}`
        );
      }
    },
    [user, correspondenceRecords, writeAuditLog]
  );

  const deleteCorrespondence = useCallback(
    async (id: string) => {
      const prev = correspondenceRecords.find((c) => c.id === id);
      try {
        await deleteDoc(doc(db, 'correspondence', id));
        void writeAuditLog({
          module: 'Correspondence',
          action: 'Deleted',
          recordId: prev?.correspondenceId || id,
          clientId: prev?.clientId,
          clientName: prev?.clientName,
          details: `Deleted correspondence ${prev ? `${prev.correspondenceId} "${prev.letterSubject}" for ${prev.clientName}` : id}`,
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `correspondence/${id}`);
      }
    },
    [correspondenceRecords, writeAuditLog]
  );

  const batchDeleteCorrespondences = useCallback(
    async (ids: string[], auditSummary?: string): Promise<number> => {
      const uniqueIds = Array.from(
        new Set(ids.map((id) => (id || '').trim()).filter(Boolean))
      );
      if (uniqueIds.length === 0) return 0;

      const byId = new Map(correspondenceRecords.map((c) => [c.id, c]));
      const matchedRecords = uniqueIds
        .map((id) => byId.get(id))
        .filter((r): r is CorrespondenceRecord => Boolean(r));

      try {
        const CHUNK_SIZE = 400;
        for (let i = 0; i < uniqueIds.length; i += CHUNK_SIZE) {
          const slice = uniqueIds.slice(i, i + CHUNK_SIZE);
          const batch = writeBatch(db);
          for (const id of slice) {
            batch.delete(doc(db, 'correspondence', id));
          }
          await batch.commit();
        }

        const firstRec = matchedRecords[0];
        const sampleIds = matchedRecords
          .slice(0, 5)
          .map((r) => r.correspondenceId || r.id)
          .join(', ');
        void writeAuditLog({
          module: 'Correspondence',
          action: 'Bulk Deleted',
          recordId:
            uniqueIds.length === 1
              ? firstRec?.correspondenceId || uniqueIds[0]
              : `BATCH (${uniqueIds.length})`,
          clientId: uniqueIds.length === 1 ? firstRec?.clientId : undefined,
          clientName: uniqueIds.length === 1 ? firstRec?.clientName : undefined,
          details:
            auditSummary ||
            `Bulk deleted ${uniqueIds.length} correspondence/generated letter ${
              uniqueIds.length === 1 ? 'record' : 'records'
            }${
              sampleIds
                ? ` (${sampleIds}${uniqueIds.length > 5 ? `, +${uniqueIds.length - 5} more` : ''})`
                : ''
            }`,
        });
        return uniqueIds.length;
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, 'correspondence/batch');
      }
    },
    [correspondenceRecords, writeAuditLog]
  );

  // ---------------------- WORK DONE & FINANCE CRUD ----------------------
  const saveWorkDone = useCallback(
    async (record: WorkDoneSavePayload, existingId?: string): Promise<string> => {
      const actorEmail = clampStr(user?.email || '', 160);
      const role = staffProfile?.role || (actorEmail.toLowerCase() === 'tjwang.tax@gmail.com' ? 'Admin' : 'Report Viewer');
      const isRoleAdmin =
        role === 'Admin' || role === 'Manager-HOD' || role === 'Senior';
      const isRoleMgrOrAdmin =
        role === 'Admin' || role === 'Manager-HOD' || role === 'Senior';

      if (role === 'Report Viewer') {
        throw new Error('Report Viewer role is strictly read-only.');
      }
      if (!clampStr(record.clientId, 40) || !clampStr(record.clientName, 200)) {
        throw new Error('Client selection is required.');
      }

      const existingRec = existingId
        ? workDoneRecords.find((w) => w.id === existingId)
        : undefined;

      const ADMIN_ONLY_STATUSES = ['Returned by Finance', 'Ready for Invoicing', 'Invoiced'];

      // Already-invoiced protection: only Admin may modify, and pricing edits require correction reason in remarks
      if (existingRec && existingRec.workDoneStatus === 'Invoiced') {
        if (!isRoleAdmin) {
          throw new Error('Only Admin can modify an already-invoiced Work Done record.');
        }
      }

      if (ADMIN_ONLY_STATUSES.includes(record.workDoneStatus) && !isRoleAdmin) {
        throw new Error(
          `Only Admin can set Work Done Status to "${record.workDoneStatus}".`
        );
      }

      const cleanDesc = clampStr(record.workDoneDescription, 4000);
      const descLines = cleanDesc
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l.length > 0);

      // Enforce Manager-HOD / Admin role guard on hodPrice, pricingMode, feeAllocations
      let pricingMode = record.pricingMode || 'Overall Fee';
      let feeAllocations: WorkDoneFeeAllocation[] = [];
      let hodPrice: number | null =
        record.hodPrice === null || record.hodPrice === undefined
          ? null
          : Math.round(safeNum(record.hodPrice) * 100) / 100;

      if (!isRoleMgrOrAdmin) {
        if (existingRec) {
          pricingMode = existingRec.pricingMode;
          feeAllocations = existingRec.feeAllocations;
          hodPrice = existingRec.hodPrice;
        } else {
          pricingMode = 'Overall Fee';
          feeAllocations = [];
          hodPrice = null;
        }
      } else if (pricingMode === 'Individual Allocation') {
        if (descLines.length === 0) {
          throw new Error(
            'Individual Allocation mode requires at least one non-empty line in Work Done Description.'
          );
        }
        const incomingAllocs = (record.feeAllocations || []).slice(0, 50);
        if (incomingAllocs.length !== descLines.length) {
          throw new Error(
            'In Individual Allocation mode, each allocation line must match the newline-delimited Work Done Description items in order.'
          );
        }
        feeAllocations = descLines.map((lineDesc, idx) => {
          const item = incomingAllocs[idx];
          if ((item?.description || '').trim() !== lineDesc) {
            throw new Error(
              `Allocation line ${idx + 1} description must match Work Done Description line ${idx + 1} exactly.`
            );
          }
          return {
            lineNo: idx + 1,
            description: lineDesc.slice(0, 300),
            fee: Math.max(0, Math.round(safeNum(item?.fee) * 100) / 100),
          };
        });
        hodPrice =
          Math.round(feeAllocations.reduce((sum, a) => sum + a.fee, 0) * 100) / 100;
      } else {
        feeAllocations = [];
      }

      const additionalCharges = Math.round(safeNum(record.additionalCharges) * 100) / 100;
      const sstAmount: number | null =
        record.sstAmount === null || record.sstAmount === undefined
          ? null
          : Math.max(0, Math.round(safeNum(record.sstAmount) * 100) / 100);
      const auditFee: number | null =
        record.auditFee === null || record.auditFee === undefined
          ? null
          : Math.max(0, Math.round(safeNum(record.auditFee) * 100) / 100);
      const quotationPrice: number | null =
        record.quotationPrice === null || record.quotationPrice === undefined
          ? null
          : Math.max(0, Math.round(safeNum(record.quotationPrice) * 100) / 100);
      const priorYearPrice: number | null =
        record.priorYearPrice === null || record.priorYearPrice === undefined
          ? null
          : Math.max(0, Math.round(safeNum(record.priorYearPrice) * 100) / 100);

      // Strict pricing formula: finalPrice = hodPrice + additionalCharges; totalInvoiceAmount = finalPrice + sstAmount
      const finalPrice = Math.round(((hodPrice ?? 0) + additionalCharges) * 100) / 100;
      const totalInvoiceAmount = Math.round((finalPrice + (sstAmount ?? 0)) * 100) / 100;

      // Status transition rules
      let financeInvoiceStatus = record.financeInvoiceStatus || 'Not Submitted';
      const invoiceNo = clampStr(record.invoiceNo, 80);
      const issueDate = clampStr(record.issueDate, 20);
      const remarks = clampStr(record.remarks, 2000);

      if (record.workDoneStatus === 'Completed — Pending Finance') {
        if (hodPrice === null) {
          throw new Error(
            'HOD Price must be explicitly entered by a Manager-HOD or Admin before moving to "Completed — Pending Finance" (Quotation Price is never substituted).'
          );
        }
        if (sstAmount === null) {
          throw new Error(
            'SST Amount must be explicitly entered (enter 0 if SST-exempt) before moving to "Completed — Pending Finance".'
          );
        }
        financeInvoiceStatus = 'Pending Review';
      } else if (record.workDoneStatus === 'Returned by Finance') {
        financeInvoiceStatus = 'Returned';
      } else if (record.workDoneStatus === 'Ready for Invoicing') {
        if (hodPrice === null || sstAmount === null) {
          throw new Error('HOD Price and explicit SST Amount are required for Ready for Invoicing.');
        }
        financeInvoiceStatus = 'Ready for Invoicing';
      } else if (record.workDoneStatus === 'Invoiced') {
        if (!invoiceNo || !issueDate) {
          throw new Error('Invoice No. and Issue Date are required to mark a record as Invoiced.');
        }
        if (hodPrice === null || sstAmount === null) {
          throw new Error('HOD Price and explicit SST Amount are required for Invoiced records.');
        }
        financeInvoiceStatus = 'Invoiced';
      } else if (record.workDoneStatus === 'Cancelled') {
        financeInvoiceStatus = 'Cancelled';
      }

      // Admin pricing correction on already-invoiced record requires a correction reason in remarks
      if (existingRec && existingRec.workDoneStatus === 'Invoiced') {
        const pricingChanged =
          existingRec.hodPrice !== hodPrice ||
          existingRec.additionalCharges !== additionalCharges ||
          existingRec.sstAmount !== sstAmount ||
          existingRec.pricingMode !== pricingMode ||
          JSON.stringify(existingRec.feeAllocations) !== JSON.stringify(feeAllocations);
        if (pricingChanged && (!remarks || remarks === (existingRec.remarks || '').trim())) {
          throw new Error(
            'Modifying pricing on an already-invoiced record requires adding a correction reason in Remarks.'
          );
        }
      }

      const workDoneId =
        clampStr(record.workDoneId || existingRec?.workDoneId, 40) ||
        generateNextSequentialId(
          'WD',
          workDoneRecords.map((w) => w.workDoneId || w.id)
        );
      const docId = existingId || sanitizeDocId(workDoneId);
      const ref = doc(db, 'workDone', docId);

      const commonPayload: Record<string, unknown> = {
        workDoneId,
        jobId: clampStr(record.jobId, 128),
        clientId: clampStr(record.clientId, 40),
        clientName: clampStr(record.clientName, 200),
        ya: clampStr(record.ya, 16),
        jobType: clampStr(record.jobType, 60),
        pic: clampStr(record.pic, 120),
        reviewer: clampStr(record.reviewer, 120),
        jobStatus: clampStr(record.jobStatus, 60),
        workDoneDescription: cleanDesc,
        auditFee,
        quotationPrice,
        priorYearPrice,
        additionalCharges,
        finalPrice,
        sstAmount,
        totalInvoiceAmount,
        workDoneStatus: record.workDoneStatus || 'Draft',
        financeInvoiceStatus,
        cancellationDate: clampStr(record.cancellationDate, 20),
        cancellationReason: clampStr(record.cancellationReason, 500),
        remarks,
        updatedBy: actorEmail,
        updatedAt: serverTimestamp(),
      };

      if (isRoleMgrOrAdmin || !existingId) {
        commonPayload.pricingMode = pricingMode;
        commonPayload.feeAllocations = feeAllocations;
        commonPayload.hodPrice = hodPrice;
      }

      if (isRoleAdmin || !existingId) {
        commonPayload.invoiceNo = isRoleAdmin ? invoiceNo : '';
        commonPayload.issueDate = isRoleAdmin ? issueDate : '';
      }

      try {
        if (existingId) {
          await updateDoc(ref, commonPayload);
        } else {
          await setDoc(ref, {
            ...commonPayload,
            createdBy: actorEmail,
            createdAt: serverTimestamp(),
          });
        }
        void writeAuditLog({
          module: 'Work Done & Finance',
          action: existingId ? 'Updated' : 'Created',
          recordId: workDoneId,
          clientId: String(commonPayload.clientId || ''),
          clientName: String(commonPayload.clientName || ''),
          details: `${existingId ? 'Updated' : 'Created'} ${workDoneId} (Status: ${commonPayload.workDoneStatus}, Finance: ${financeInvoiceStatus}, Total: RM ${totalInvoiceAmount.toFixed(2)}${invoiceNo ? `, Inv: ${invoiceNo}` : ''})`,
        });
        return docId;
      } catch (err) {
        handleFirestoreError(
          err,
          existingId ? OperationType.UPDATE : OperationType.CREATE,
          `workDone/${docId}`
        );
      }
    },
    [user, staffProfile, workDoneRecords, writeAuditLog]
  );

  const deleteWorkDone = useCallback(
    async (id: string) => {
      const prev = workDoneRecords.find((w) => w.id === id);
      try {
        await deleteDoc(doc(db, 'workDone', id));
        void writeAuditLog({
          module: 'Work Done & Finance',
          action: 'Deleted',
          recordId: prev?.workDoneId || id,
          clientId: prev?.clientId,
          clientName: prev?.clientName,
          details: `Deleted Work Done ${prev ? `${prev.workDoneId} for ${prev.clientName}` : id}`,
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `workDone/${id}`);
      }
    },
    [workDoneRecords, writeAuditLog]
  );

  // ---------------------- NOTIFICATIONS ----------------------
  const publishAnnouncement = useCallback(
    async (title: string, message: string, targetRole: 'ALL' | 'Admin' | 'Manager-HOD' = 'ALL') => {
      if (!user?.email || !staffProfile) return;
      const docId = sanitizeDocId(`ANN_${Date.now().toString(36)}`);
      const ref = doc(db, 'notifications', docId);
      const authorKey = emailToStaffKey(user.email);
      const cleanTitle = clampStr(title, 160);
      const cleanMessage = clampStr(message, 2000);
      try {
        await setDoc(ref, {
          type: 'announcement',
          title: cleanTitle,
          message: cleanMessage,
          authorEmail: clampStr(user.email, 160),
          authorName: clampStr(staffProfile.staffName, 120),
          authorRole: clampStr(staffProfile.role, 40),
          targetRole,
          readBy: [authorKey],
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        void writeAuditLog({
          module: 'Notifications',
          action: 'Announcement Published',
          recordId: docId,
          details: `Published announcement "${cleanTitle}" (Audience: ${targetRole})`,
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `notifications/${docId}`);
      }
    },
    [user, staffProfile, writeAuditLog]
  );

  const sendSuggestion = useCallback(
    async (title: string, message: string) => {
      if (!user?.email || !staffProfile) return;
      const docId = sanitizeDocId(`SUG_${Date.now().toString(36)}`);
      const ref = doc(db, 'notifications', docId);
      const authorKey = emailToStaffKey(user.email);
      const cleanTitle = clampStr(title, 160);
      const cleanMessage = clampStr(message, 2000);
      try {
        await setDoc(ref, {
          type: 'suggestion',
          title: cleanTitle,
          message: cleanMessage,
          authorEmail: clampStr(user.email, 160),
          authorName: clampStr(staffProfile.staffName, 120),
          authorRole: clampStr(staffProfile.role, 40),
          targetRole: 'Manager-HOD',
          reviewStatus: 'Pending Review',
          readBy: [authorKey],
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        void writeAuditLog({
          module: 'Notifications',
          action: 'Suggestion Submitted',
          recordId: docId,
          details: `Submitted staff suggestion "${cleanTitle}" for management review`,
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `notifications/${docId}`);
      }
    },
    [user, staffProfile, writeAuditLog]
  );

  const reviewSuggestion = useCallback(
    async (
      notificationId: string,
      reviewStatus: SuggestionReviewStatus,
      reviewNote: string
    ) => {
      if (!user?.email || !staffProfile) return;
      const item = notifications.find((n) => n.id === notificationId);
      if (!item || item.type !== 'suggestion') return;
      const reviewerKey = emailToStaffKey(user.email);
      const authorKey = item.authorEmail ? emailToStaffKey(item.authorEmail) : '';
      // Mark as read for reviewer, and mark unread for the submitting staff member so they notice management's reply
      const nextReadBy = Array.from(
        new Set(
          [...item.readBy.filter((k) => k !== authorKey || k === reviewerKey), reviewerKey]
        )
      ).slice(0, 100);
      const cleanNote = clampStr(reviewNote, 500);
      const cleanReviewer = clampStr(staffProfile.staffName || user.email, 120);
      try {
        await updateDoc(doc(db, 'notifications', notificationId), {
          reviewStatus,
          reviewNote: cleanNote,
          reviewedBy: cleanReviewer,
          readBy: nextReadBy,
          updatedAt: serverTimestamp(),
        });
        void writeAuditLog({
          module: 'Notifications',
          action: 'Suggestion Reviewed',
          recordId: notificationId,
          details: `Reviewed suggestion "${item.title}" → ${reviewStatus}${
            cleanNote ? ` (${cleanNote})` : ''
          }`,
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `notifications/${notificationId}`);
      }
    },
    [user, staffProfile, notifications, writeAuditLog]
  );

  const deleteNotification = useCallback(
    async (notificationId: string) => {
      const prev = notifications.find((n) => n.id === notificationId);
      try {
        await deleteDoc(doc(db, 'notifications', notificationId));
        void writeAuditLog({
          module: 'Notifications',
          action: 'Deleted',
          recordId: notificationId,
          details: `Deleted notification "${prev?.title || notificationId}"`,
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `notifications/${notificationId}`);
      }
    },
    [notifications, writeAuditLog]
  );

  const markNotificationRead = useCallback(
    async (notificationId: string) => {
      if (!user?.email) return;
      if (isReadOnly) {
        setLocalReadIds((prev) => {
          if (prev.includes(notificationId)) return prev;
          const next = [...prev, notificationId];
          try {
            localStorage.setItem(LOCAL_READ_STORAGE_KEY, JSON.stringify(next));
          } catch {
            // ignore
          }
          return next;
        });
        return;
      }

      const item = notifications.find((n) => n.id === notificationId);
      if (!item) return;
      const key = emailToStaffKey(user.email);
      if (item.readBy.includes(key)) return;

      const updatedReadBy = [...item.readBy, key].slice(0, 100);
      try {
        await updateDoc(doc(db, 'notifications', notificationId), {
          readBy: updatedReadBy,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `notifications/${notificationId}`);
      }
    },
    [user, isReadOnly, notifications]
  );

  const markAllNotificationsRead = useCallback(async () => {
    if (!user?.email) return;
    const myRole = role ?? (staffProfile?.active ? staffProfile.role : null);
    const unread = notifications.filter((n) =>
      isNotificationUnreadForUser(n, user.email, staffProfile, myRole, localReadIds, staff)
    );
    if (unread.length === 0) return;

    if (isReadOnly) {
      const nextIds = Array.from(new Set([...localReadIds, ...unread.map((n) => n.id)]));
      setLocalReadIds(nextIds);
      try {
        localStorage.setItem(LOCAL_READ_STORAGE_KEY, JSON.stringify(nextIds));
      } catch {
        // ignore
      }
      return;
    }

    const key = emailToStaffKey(user.email);
    const CHUNK = 400;
    try {
      for (let i = 0; i < unread.length; i += CHUNK) {
        const slice = unread.slice(i, i + CHUNK);
        const batch = writeBatch(db);
        for (const n of slice) {
          if (n.readBy.includes(key)) continue;
          batch.update(doc(db, 'notifications', n.id), {
            readBy: [...n.readBy, key].slice(0, 100),
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, 'notifications/batch_read');
    }
  }, [user, staffProfile, role, isReadOnly, notifications, localReadIds, staff]);

  const batchReassignClientPic = useCallback(
    async ({
      fromPic,
      toPic,
      clientDocIds,
      cascadeToJobsAndCp204,
      jobStatusScope = 'open',
      jobCategories,
      includeUnassignedJobs = false,
      cp204Scope = 'active',
      note,
    }: {
      fromPic: string;
      toPic: string;
      clientDocIds: string[];
      cascadeToJobsAndCp204: boolean;
      jobStatusScope?: HandoverJobStatusScope;
      jobCategories?: HandoverJobCategory[];
      includeUnassignedJobs?: boolean;
      cp204Scope?: HandoverCp204Scope;
      note?: string;
    }): Promise<{ clientsUpdated: number; jobsUpdated: number; cp204Updated: number }> => {
      const actorEmail = clampStr(user?.email || staffProfile?.email || 'system', 160);
      const actorLabel = clampStr(
        staffProfile ? `${staffProfile.staffName} (${actorEmail})` : actorEmail,
        160
      );
      const cleanToPic = clampStr(toPic, 120);
      const cleanFromPic = clampStr(fromPic, 120) || 'Unassigned';
      const cleanNote = clampStr(note, 300);
      const todayIso = new Date().toISOString().slice(0, 10);
      const selectedIdSet = new Set(clientDocIds.filter(Boolean));
      const targetClients = clients.filter((c) => selectedIdSet.has(c.id));
      if (targetClients.length === 0) {
        return { clientsUpdated: 0, jobsUpdated: 0, cp204Updated: 0 };
      }

      const targetNormClientIds = new Set(
        targetClients.map((c) => normalizeClientIdKey(c.clientId)).filter(Boolean)
      );

      const effectiveJobCategories =
        jobCategories !== undefined ? jobCategories : [...HANDOVER_JOB_CATEGORIES];
      const selectedCategorySet = new Set<HandoverJobCategory>(effectiveJobCategories);

      const targetJobs =
        cascadeToJobsAndCp204 && selectedCategorySet.size > 0
          ? selectHandoverTargetJobs(jobs, {
              selectedClientDocIds: selectedIdSet,
              selectedNormClientIds: targetNormClientIds,
              fromPic: cleanFromPic,
              staff,
              jobStatusScope,
              selectedCategories: selectedCategorySet,
              includeUnassignedJobs,
            })
          : [];

      const targetCp204 =
        cascadeToJobsAndCp204 && cp204Scope !== 'none'
          ? cp204Records.filter(
              (rec) =>
                targetNormClientIds.has(normalizeClientIdKey(rec.clientId)) &&
                matchesHandoverCp204Scope(rec, cp204Scope)
            )
          : [];

      type BatchWriteOp =
        | { type: 'update'; collectionName: 'clients' | 'jobs' | 'cp204'; id: string; data: Record<string, unknown> }
        | { type: 'set'; collectionName: 'history'; id: string; data: Record<string, unknown> };

      const ops: BatchWriteOp[] = [];
      const batchNonce = Date.now().toString(36);

      for (const c of targetClients) {
        const clientFromPic = (c.taxPic || '').trim() || cleanFromPic;
        const entry: PicHistoryEntry = {
          date: todayIso,
          fromPic: clientFromPic,
          toPic: cleanToPic || 'Unassigned',
          transferredBy: actorLabel || actorEmail,
          note: cleanNote || 'Batch Portfolio Handover',
        };
        const nextHistory = [...(Array.isArray(c.picHistory) ? c.picHistory : []), entry].slice(-100);
        ops.push({
          type: 'update',
          collectionName: 'clients',
          id: c.id,
          data: {
            taxPic: cleanToPic,
            picHistory: nextHistory,
            updatedBy: actorEmail,
            updatedAt: serverTimestamp(),
          },
        });
      }

      targetJobs.forEach((j, idx) => {
        const priorJobPic = (j.taxPic || '').trim() || 'Unassigned';
        ops.push({
          type: 'update',
          collectionName: 'jobs',
          id: j.id,
          data: {
            taxPic: cleanToPic,
            previousPic: priorJobPic,
            updatedBy: actorEmail,
            updatedAt: serverTimestamp(),
          },
        });

        const jobHistId = sanitizeDocId(`HIST_PIC_${j.id}_${batchNonce}_${idx}`);
        ops.push({
          type: 'set',
          collectionName: 'history',
          id: jobHistId,
          data: {
            timestamp: serverTimestamp(),
            jobId: j.id,
            action: 'PIC_HANDOVER',
            oldStatus: clampStr(priorJobPic, 60),
            newStatus: clampStr(cleanToPic || 'Unassigned', 60),
            user: actorLabel || actorEmail,
            remarks: clampStr(
              `PIC Handover: ${priorJobPic} → ${cleanToPic || 'Unassigned'} — Continued by ${
                cleanToPic || 'Unassigned'
              } (Batch Portfolio Handover${cleanNote ? `: ${cleanNote}` : ''})`,
              1000
            ),
          },
        });
      });

      targetCp204.forEach((r, idx) => {
        const priorCp204Pic = (r.pic || '').trim() || cleanFromPic;
        ops.push({
          type: 'update',
          collectionName: 'cp204',
          id: r.id,
          data: {
            pic: cleanToPic,
            previousPic: priorCp204Pic,
            updatedBy: actorEmail,
            updatedAt: serverTimestamp(),
          },
        });

        const cpHistId = sanitizeDocId(`HIST_CP204_PIC_${r.id}_${batchNonce}_${idx}`);
        ops.push({
          type: 'set',
          collectionName: 'history',
          id: cpHistId,
          data: {
            timestamp: serverTimestamp(),
            jobId: r.id,
            action: 'CP204_PIC_HANDOVER',
            oldStatus: clampStr(priorCp204Pic, 60),
            newStatus: clampStr(cleanToPic || 'Unassigned', 60),
            user: actorLabel || actorEmail,
            remarks: clampStr(
              `CP204 PIC Handover (${r.cp204Id || r.id}${r.ya ? ` YA ${r.ya}` : ''}): ${priorCp204Pic} → ${
                cleanToPic || 'Unassigned'
              } (Batch Portfolio Handover${cleanNote ? `: ${cleanNote}` : ''})`,
              1000
            ),
          },
        });
      });

      const jobStatusLabel =
        jobStatusScope === 'open'
          ? 'open'
          : jobStatusScope === 'completed'
            ? 'completed'
            : 'all';
      const cp204ScopeLabel =
        cp204Scope === 'active'
          ? 'active'
          : cp204Scope === 'all'
            ? 'all'
            : 'no';

      const categoryCounts = HANDOVER_JOB_CATEGORIES.map((cat) => ({
        cat,
        count: targetJobs.filter((j) => resolveHandoverJobCategory(j) === cat).length,
      })).filter((x) => x.count > 0);
      const categoryBreakdownText =
        categoryCounts.length > 0
          ? ` [${categoryCounts.map((x) => `${x.cat}: ${x.count}`).join(', ')}]`
          : '';

      const cascadeParts: string[] = [];
      if (cascadeToJobsAndCp204) {
        if (selectedCategorySet.size > 0) {
          cascadeParts.push(
            `${targetJobs.length} ${jobStatusLabel} job${targetJobs.length === 1 ? '' : 's'}${categoryBreakdownText}`
          );
        }
        if (cp204Scope !== 'none') {
          cascadeParts.push(`${targetCp204.length} ${cp204ScopeLabel} CP204`);
        }
      }
      const extraSummary = cascadeParts.length > 0 ? ` (+ ${cascadeParts.join(', ')})` : '';

      const summaryHistId = sanitizeDocId(
        `HIST_PIC_BATCH_${batchNonce}_${Math.random().toString(36).slice(2, 6)}`
      );
      ops.push({
        type: 'set',
        collectionName: 'history',
        id: summaryHistId,
        data: {
          timestamp: serverTimestamp(),
          jobId: 'BATCH_PIC_TRANSFER',
          action: 'Batch PIC Transfer',
          oldStatus: clampStr(cleanFromPic, 60),
          newStatus: clampStr(cleanToPic || 'Unassigned', 60),
          user: actorLabel || actorEmail,
          remarks: clampStr(
            `Batch PIC Transfer: ${cleanFromPic} → ${cleanToPic || 'Unassigned'} (${
              targetClients.length
            } client${targetClients.length === 1 ? '' : 's'})${extraSummary}${
              cleanNote ? ` · Note: ${cleanNote}` : ''
            }`,
            1000
          ),
        },
      });

      const CHUNK_SIZE = 400;
      try {
        for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
          const chunk = ops.slice(i, i + CHUNK_SIZE);
          const batch = writeBatch(db);
          for (const op of chunk) {
            const targetRef = doc(db, op.collectionName, op.id);
            if (op.type === 'update') {
              batch.update(targetRef, op.data);
            } else {
              batch.set(targetRef, op.data);
            }
          }
          await batch.commit();
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, 'clients/batch_reassign_pic');
      }

      void writeAuditLog({
        module: 'Client Master',
        action: 'Batch PIC Handover',
        recordId: 'BATCH_PIC_TRANSFER',
        clientName:
          targetClients.length === 1
            ? targetClients[0].clientName
            : `${targetClients.length} Clients`,
        clientId: targetClients.length === 1 ? targetClients[0].clientId : undefined,
        details: `Batch PIC Transfer: ${cleanFromPic} → ${cleanToPic || 'Unassigned'} (${
          targetClients.length
        } client${targetClients.length === 1 ? '' : 's'})${extraSummary}${
          cleanNote ? ` · Note: ${cleanNote}` : ''
        }`,
      });

      if (targetJobs.length > 0) {
        const actorDisplay = staffProfile?.staffName || actorEmail || 'Staff';
        const affectedFromPics = Array.from(
          new Set(targetJobs.map((j) => (j.taxPic || '').trim() || cleanFromPic).filter(Boolean))
        );
        const previewClients = targetClients
          .slice(0, 4)
          .map((c) => c.clientName)
          .join(', ');
        const remainder = targetClients.length > 4 ? ` and ${targetClients.length - 4} more` : '';
        void emitNotification({
          type: 'job_reassigned',
          title: `Jobs Reassigned: ${targetJobs.length} ${jobStatusLabel} job(s) (${cleanFromPic} → ${
            cleanToPic || 'Unassigned'
          })`,
          message: `${actorDisplay} reassigned ${targetJobs.length} ${jobStatusLabel} job(s)${categoryBreakdownText} across ${
            targetClients.length
          } client(s) (${previewClients}${remainder}) from ${cleanFromPic} to ${
            cleanToPic || 'Unassigned'
          }.${cleanNote ? ` Note: ${cleanNote}` : ''}`,
          targetRole: 'TARGETED',
          targetPics: [...affectedFromPics, cleanToPic],
          relatedModule: 'all-jobs',
          relatedClientName:
            targetClients.length === 1
              ? targetClients[0].clientName
              : `${targetClients.length} Clients`,
        });
      }

      return {
        clientsUpdated: targetClients.length,
        jobsUpdated: targetJobs.length,
        cp204Updated: targetCp204.length,
      };
    },
    [clients, jobs, cp204Records, staff, user, staffProfile, writeAuditLog, emitNotification]
  );

  return (
    <DataContext.Provider
      value={{
        staff,
        settings,
        clients,
        jobs,
        history,
        auditLogs,
        calendarEvents,
        notifications,
        cp204Records,
        taxPayments,
        correspondenceRecords,
        loggedCorrespondenceRecords,
        generatedLetterRecords,
        workDoneRecords,
        writeAuditLog,
        loading,
        refreshing,
        lastRefreshedAt,
        refreshAll,
        getSettingsByGroup,
        resolveSettingBadge,
        getHistoryForJob,
        saveStaffMember,
        deleteStaffMember,
        saveSetting,
        deleteSetting,
        seedDefaultSettings,
        customLetterTemplates,
        saveSharedCustomLetterTemplate,
        deleteSharedCustomLetterTemplate,
        firmLetterhead,
        canManageFirmLetterhead: isManagerOrAdmin,
        saveSharedFirmLetterhead,
        resetSharedFirmLetterhead,
        saveClient,
        inactivateClient,
        reactivateClient,
        deleteClient,
        batchReassignClientPic,
        saveJob,
        batchCreateJobs,
        batchUpdateJobs,
        deleteJob,
        excludedHolidays,
        excludePublicHoliday,
        restorePublicHoliday,
        restoreAllPublicHolidays,
        saveCalendarEvent,
        batchSaveCalendarEvents,
        batchUpdateCalendarEvents,
        deleteCalendarEvent,
        batchDeleteCalendarEvents,
        saveCp204,
        batchCreateCp204,
        batchCreateOrUpdateCp204WithJobs,
        deleteCp204,
        saveTaxPayment,
        batchUpdateTaxPayments,
        deleteTaxPayment,
        batchDeleteTaxPayments,
        saveCorrespondence,
        deleteCorrespondence,
        batchDeleteCorrespondences,
        saveWorkDone,
        deleteWorkDone,
        publishAnnouncement,
        sendSuggestion,
        reviewSuggestion,
        deleteNotification,
        markNotificationRead,
        markAllNotificationsRead,
        registerNotificationToastClickHandler,
        localReadIds,
        columnPreferences,
        columnPreferencesLoaded,
        saveColumnPreference,
      }}
    >
      {children}
    </DataContext.Provider>
  );
};

export function useData(): DataContextValue {
  const ctx = useContext(DataContext);
  if (!ctx) throw new Error('useData must be used inside DataProvider');
  return ctx;
}

export function useOptionalData(): DataContextValue | null {
  return useContext(DataContext);
}
