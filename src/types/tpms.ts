import { Timestamp } from 'firebase/firestore';

export type StaffRole =
  | 'Admin'
  | 'Manager-HOD'
  | 'Senior'
  | 'Reviewer'
  | 'Staff'
  | 'Report Viewer';

export type NavRoute =
  | 'dashboard'
  | 'team-calendar'
  | 'client-master'
  | 'all-jobs'
  | 'cp204'
  | 'corporate'
  | 'individual'
  | 'ad-hoc'
  | 'form-e'
  | 'tax-payment-monitor'
  | 'correspondence'
  | 'letters'
  | 'work-done-finance'
  | 'basic-reports'
  | 'kpi-performance'
  | 'staff-settings';

export type JobModule =
  | 'CP204'
  | 'Corporate'
  | 'Individual'
  | 'Ad Hoc'
  | 'Form E'
  | 'Tax Payment Monitor'
  | 'Correspondence';

export const JOB_TYPES = [
  'Form C',
  'Form B',
  'Form BE',
  'Form M',
  'Form MT',
  'Form TP',
  'Form TF',
  'Form P',
  'Form E',
  'CP204',
  'CP204A',
  'CP204B',
  'CP500',
  'CP502',
  'MITRS',
  'ROS',
  'Tax Audit',
  'RPGT / CKHT',
  'Tax Appeal',
  'Tax Refund',
  'Tax Residency',
  'Other',
] as const;

export type JobType = (typeof JOB_TYPES)[number];

export const INDIVIDUAL_BATCH_JOB_TYPES: JobType[] = [
  'Form BE',
  'Form B',
  'Form M',
  'Form MT',
  'Form TP',
  'Form TF',
  'Form P',
];

export const CORPORATE_BATCH_JOB_TYPES: JobType[] = [
  'Form C',
  'MITRS',
  'Form P',
  'Other',
];

export const COMPLIANCE_CHECKLIST_STEPS = [
  'Documents Received',
  'Accounts Received',
  'Tax Computation Prepared',
  'Internal Review Completed',
  'Client Approval Obtained',
  'Tax Return Submitted',
  'Submission Acknowledgement Received',
] as const;

export type ChecklistStepStatus = 'Pending' | 'Completed' | 'Not Applicable';

export interface ComplianceChecklistItem {
  step: string;
  status: ChecklistStepStatus;
  completedDate?: string;
  remarks?: string;
}

export interface DocumentFollowupItem {
  id: string;
  documentRequired: string;
  dateRequested: string;
  followUpDate: string;
  dateReceived: string;
  pic: string;
  status: string;
  remarks: string;
}

export type DocumentProvidedStatus = 'Pending' | 'Received' | 'N/A';

export interface DocumentProvidedItem {
  id: string;
  item: string;
  status: DocumentProvidedStatus;
  receivedDate: string;
  notes: string;
  isCustom?: boolean;
}

export interface JobHistoryEntry {
  id: string;
  timestamp?: Timestamp;
  jobId: string;
  action: string;
  oldStatus: string;
  newStatus: string;
  user: string;
  remarks: string;
}

export interface AuditLogEntry {
  id: string;
  timestamp?: Timestamp;
  userEmail: string;
  userName: string;
  userStaffId?: string;
  module: string;
  action: string;
  recordId: string;
  clientId?: string;
  clientName?: string;
  details: string;
}

export interface AuditLogWritePayload {
  module: string;
  action: string;
  recordId: string;
  clientId?: string;
  clientName?: string;
  details: string;
}

export type ClientCategory = 'Corporate' | 'Individual' | 'Partnership' | 'Society' | 'Other';

export function normalizeClientCategory(cat: string | undefined | null): ClientCategory {
  const s = String(cat ?? '').trim().toLowerCase();
  if (!s || s === 'corporate' || s === 'company' || s === 'sdn bhd') return 'Corporate';
  if (s === 'individual' || s === 'personal') return 'Individual';
  if (s === 'partnership' || s === 'form p' || s.includes('partnership')) {
    return 'Partnership';
  }
  if (
    s === 'society' ||
    s === 'association / society' ||
    s === 'association/society' ||
    s === 'association' ||
    s === 'pertubuhan' ||
    s === 'trust body' ||
    s === 'trust' ||
    s.includes('society') ||
    s.includes('association') ||
    s.includes('pertubuhan') ||
    s.includes('trust body')
  ) {
    return 'Society';
  }
  if (s === 'other' || s === 'others') return 'Other';
  return 'Corporate';
}

export function isSocietyCategory(cat: string | undefined | null): boolean {
  return normalizeClientCategory(cat) === 'Society';
}

export function isPartnershipCategory(cat: string | undefined | null): boolean {
  return normalizeClientCategory(cat) === 'Partnership';
}

export const CLIENT_STATUS_OPTIONS = [
  'Active',
  'Resigned',
  'Winding-Up',
  'Strike-Off',
  'Tax File Cancelled',
  'One-Off',
  'Re-appoint',
  'Transfer T.Agent',
] as const;

export const CLIENT_NAME_HIGHLIGHT_COLORS = [
  'default',
  'red',
  'amber',
  'blue',
  'purple',
  'emerald',
  'slate',
] as const;

export type ClientNameHighlightColor = (typeof CLIENT_NAME_HIGHLIGHT_COLORS)[number];
export type ClientStatusInactiveBucket = 'auto' | 'active' | 'inactive';

const ACTIVE_CLIENT_STATUSES = new Set(['', 'active', 're appoint', 'reappoint']);

function normalizeClientStatusToken(status?: string | null): string {
  return (status ?? '')
    .trim()
    .toLowerCase()
    .replace(/[-–—_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeSettingGroupToken(group?: string | null): string {
  return (group ?? '')
    .trim()
    .toUpperCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');
}

let cachedClientStatusSettings: SettingValue[] = [];

/**
 * Keeps an in-memory reference to the live CLIENT STATUS settings loaded by DataContext
 * (zero extra Firestore queries) so shared helpers honor admin-configured status rules everywhere.
 */
export function syncClientStatusSettings(allSettings: SettingValue[]): void {
  cachedClientStatusSettings = Array.isArray(allSettings)
    ? allSettings.filter((s) => normalizeSettingGroupToken(s.group) === 'CLIENT STATUS')
    : [];
}

/**
 * Finds the matching CLIENT STATUS setting (from an explicit settings array or live DataContext cache)
 * by normalized displayName or code.
 */
export function findClientStatusSetting(
  status?: string | null,
  settings?: SettingValue[]
): SettingValue | undefined {
  const target = normalizeClientStatusToken(status);
  if (!target) return undefined;
  const pool = settings
    ? settings.filter((s) => normalizeSettingGroupToken(s.group) === 'CLIENT STATUS')
    : cachedClientStatusSettings;
  if (pool.length === 0) return undefined;
  return pool.find(
    (s) =>
      normalizeClientStatusToken(s.displayName) === target ||
      normalizeClientStatusToken(s.code) === target
  );
}

/**
 * Shared helper across TPMS: returns true when a client status is Inactive,
 * Strike-Off, Winding-Up, Winding Up, Resigned, Struck Off, Wound Up,
 * Tax File Cancelled, Transfer T.Agent, or any non-Active / non-Re-appoint status.
 * Checks any admin-configured CLIENT STATUS `inactiveBucket` override in Settings first
 * before falling back to the built-in Active / Re-appoint rule.
 */
export function isClientInactive(status?: string | null, settings?: SettingValue[]): boolean {
  const matchedSetting = findClientStatusSetting(status, settings);
  if (matchedSetting?.inactiveBucket === 'active') return false;
  if (matchedSetting?.inactiveBucket === 'inactive') return true;
  const normalized = normalizeClientStatusToken(status);
  return !ACTIVE_CLIENT_STATUSES.has(normalized);
}

export const FYE_MONTHS = [
  '01', '02', '03', '04', '05', '06',
  '07', '08', '09', '10', '11', '12',
] as const;

export const INDIVIDUAL_INCOME_TYPES = [
  'Employment (Form BE)',
  'Business / Sole Prop (Form B)',
  'Partnership',
  'Rental / Investment',
  'Non-Resident (Form M)',
  'Deceased Person (Form TP)',
] as const;

export type IndividualIncomeType = (typeof INDIVIDUAL_INCOME_TYPES)[number];

export interface StaffMember {
  id: string;
  staffId: string;
  staffName: string;
  email: string;
  role: StaffRole;
  active: boolean;
  noLogin?: boolean;
  department?: string;
  designation?: string;
  phone?: string;
  joinDate?: string;
  leaveDate?: string;
  uid?: string;
  lastLoginAt?: Timestamp;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export const JOB_STATUS_CATEGORIES = [
  'Active & In Progress',
  'Pending / Waiting',
  'Closed / Inactive',
] as const;

export type JobStatusCategory = (typeof JOB_STATUS_CATEGORIES)[number];

export interface SettingValue {
  id: string;
  group: string;
  code: string;
  displayName: string;
  module: string;
  badgeColor: string;
  active: boolean;
  sortOrder: number;
  category?: JobStatusCategory;
  nameHighlightColor?: ClientNameHighlightColor;
  inactiveBucket?: ClientStatusInactiveBucket;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface BusinessHistoryItem {
  id: string;
  isPrimary?: boolean;
  businessName: string;
  businessType: string;
  ssmNo: string;
  eNumber: string;
  startDate: string;
  endDate: string;
  status: string;
  remarks: string;
}

export interface RelatedPersonItem {
  id: string;
  linkedClientDocId?: string;
  linkedClientId?: string;
  personName: string;
  personNo: string;
  tin: string;
  relationship: string;
  role: string;
  phone: string;
  email: string;
  remarks: string;
}

export interface PartnershipPartnerItem {
  id: string;
  linkedClientDocId?: string;
  linkedClientId?: string;
  partnerName: string;
  icOrCompanyNo: string;
  tin: string;
  profitSharePct: string;
  joinDate: string;
  exitDate: string;
  status: string;
}

export interface YaMonitoringItem {
  id: string;
  ya: string;
  formType: string;
  filingDueDate: string;
  submissionDate: string;
  yaStatus: string;
  taxPayable: string;
  remarks: string;
  // Extended multi-pillar fields for Manual / Prior Agent historical entries
  source?: 'Manual / Prior Agent' | 'Linked';
  yaSequence?: string;
  mitrsStatus?: string;
  cp204Estimate?: string;
  cp204Exempt?: boolean;
  totalTax?: string;
  cp204Payment?: string;
  underEstimatePenalty?: string;
  formEStatus?: string;
  formESubmissionDate?: string;
  // Individual CP500 / CP502 instalment revision fields
  cp500Original?: string;
  cp502Revised?: string;
  cp502SubmissionDate?: string;
  cp500Status?: string;
}

export interface PicHistoryEntry {
  date: string;
  fromPic: string;
  toPic: string;
  transferredBy: string;
  note?: string;
}

export interface ClientRecord {
  id: string;
  // Core 40 fields
  clientId: string;
  clientName: string;
  companyNo: string;
  tin: string;
  fye: string;
  taxPic: string;
  category: ClientCategory;
  clientStatus: string;
  smeStatus: string;
  taxAgent: string;
  myTaxAppointment: string;
  eInvoiceStatus: string;
  sstRegistered: string;
  sstNo: string;
  email: string;
  ccEmail?: string;
  phone: string;
  secondaryPhone?: string;
  dateOfIncorporation: string;
  dateOfCommencementBusiness: string;
  dateOfEngagement: string;
  dateOfResigned: string;
  lastAgmDate?: string;
  cNumberCancellationDate?: string;
  eNumberCancellationDate?: string;
  taxCancellationRemarks?: string;
  auditor: string;
  account: string;
  accountPic?: string;
  eNumber: string;
  specialRemarks: string;
  personNo: string;
  relationship: string;
  engagementStatus: string;
  taxPaymentService?: 'Yes' | 'No';
  businessName: string;
  businessType: string;
  businessSsmNo: string;
  businessENumber: string;
  businessStartDate: string;
  businessStatus: string;
  firstYa: string;
  firstYA?: string;
  firstYaStatus: string;
  secondYa: string;
  secondYaStatus: string;
  groupId: string;
  companySecretary: string;
  registeredAddress: string;
  // Extended organized profile fields
  oldRegNo?: string;
  principalActivity?: string;
  principalActivity1?: string;
  msicCode1?: string;
  principalActivity2?: string;
  msicCode2?: string;
  principalActivity3?: string;
  msicCode3?: string;
  feeBillingNotes?: string;
  eInvoiceImplDate?: string;
  mitrsStatus?: string;
  cp204Status?: string;
  maritalStatus?: string;
  spouseName?: string;
  spouseTin?: string;
  employerDetails?: string;
  incomeTypes?: string[];
  contactPerson?: string;
  correspondenceAddress?: string;
  // Relational schedules
  businessHistory: BusinessHistoryItem[];
  relatedPersons: RelatedPersonItem[];
  partnershipPartners: PartnershipPartnerItem[];
  yaMonitoring: YaMonitoringItem[];
  picHistory?: PicHistoryEntry[];
  // Audit
  createdBy: string;
  updatedBy?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface TaxJob {
  id: string;
  jobCode: string;
  module: JobModule;
  jobType?: JobType;
  clientDocId?: string;
  clientId: string;
  clientName: string;
  groupId?: string;
  fye?: string;
  companyFye?: string;
  ya?: string;
  taxPic?: string;
  previousPic?: string;
  reviewer?: string;
  status: string;
  statusDate?: string;
  priority?: string;
  dueDate?: string;
  completedDate?: string;
  // Deadlines & EOTs
  internalDeadline?: string;
  originalStatutoryDeadline?: string;
  ssmEot1?: string;
  ssmEot2?: string;
  ssmEot3?: string;
  lhdnEot1?: string;
  lhdnEot2?: string;
  lhdnEot3?: string;
  finalApplicableDeadline?: string;
  // Form C & MITRS
  auditType?: string;
  auditBookInDate?: string;
  auditReportReceivedDate?: string;
  formCStatus?: string;
  formCDueDate?: string;
  formCSubmissionDate?: string;
  formCSubmissionReference?: string;
  mitrsStatus?: string;
  mitrsDueDate?: string;
  mitrsSubmissionDate?: string;
  mitrsSubmissionReference?: string;
  // Workflow & Accounts
  dateDocumentsRequested?: string;
  dateDocumentsReceived?: string;
  draftDate?: string;
  reviewDate?: string;
  clientConfirmationDate?: string;
  yaStatus?: string;
  auditor?: string;
  accountPic?: string;
  smeStatus?: string;
  accountsStatus?: string;
  accountBookInDate?: string;
  accountReturnDate?: string;
  accountReturnStatus?: string;
  submissionStatus?: string;
  submissionReference?: string;
  personNo?: string;
  yaSequence?: string;
  totalTax?: number;
  cp204Payment?: number;
  underEstimatePenalty?: number;
  finalTaxPayable?: number;
  finalTaxPayableDate?: string;
  taxPaymentDate?: string;
  taxPaymentStatus?: 'Unpaid' | 'Partial' | 'Paid' | '';
  trackTaxPayment?: boolean;
  // Form E sub-statuses
  formEStatus?: string;
  cp8dStatus?: string;
  formEaStatus?: string;
  // Embedded arrays
  complianceChecklist?: ComplianceChecklistItem[];
  documentFollowups?: DocumentFollowupItem[];
  documentsProvided?: DocumentProvidedItem[];
  // Finance / Billing
  feeAmount?: number;
  billedAmount?: number;
  billingStatus?: string;
  hoursSpent?: number;
  remarks?: string;
  serviceDescription?: string;
  actionNotes?: string;
  // Legacy / Specialized module fields
  formType?: string;
  submissionDate?: string;
  eFilingAckNo?: string;
  taxPayable?: number;
  taxRefundable?: number;
  // CP204
  linkedCp204Id?: string;
  cp204Estimate?: number;
  cp204Revised6th?: number;
  cp204Revised9th?: number;
  cp204Revised11th?: number;
  cp204InstallmentStart?: string;
  // Tax Payment Monitor
  paymentType?: string;
  installmentNo?: string;
  amountDue?: number;
  amountPaid?: number;
  paymentDate?: string;
  receiptNo?: string;
  // Correspondence
  correspondenceType?: string;
  letterRefNo?: string;
  letterDate?: string;
  responseDueDate?: string;
  responseSentDate?: string;
  // Audit
  createdBy: string;
  updatedBy?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

// =============================================================================
// CP204 Monitoring (cp204 collection)
// =============================================================================
export const CP204_SUBMISSION_STATUS_FALLBACK = [
  'In Progress',
  'NSME -Follow Up',
  'NSME -Inactive',
  'NSME -Over Due',
  'SME Exempted',
  'Pending Submission',
  'Submitted',
  'Self-submit by Client',
  'Resigned',
] as const;

export const CP204_STATUS_OPTIONS = CP204_SUBMISSION_STATUS_FALLBACK;

export type Cp204Status = string;

export const CP204_REVISION_MONTHS = ['6', '9', '11'] as const;
export type Cp204RevisionMonth = (typeof CP204_REVISION_MONTHS)[number];

export const CP204A_REVISION_STATUS_FALLBACK = [
  ...CP204_SUBMISSION_STATUS_FALLBACK,
  'Reviewed - No Revision Required',
  'Not Required',
] as const;

export const CP204_REVISION_STATUS_OPTIONS = CP204A_REVISION_STATUS_FALLBACK;

export type Cp204RevisionStatus = string;

export interface Cp204Revision {
  revisionId: string;
  revisionMonth: Cp204RevisionMonth;
  previousEstimatedTax: number;
  proposedEstimatedTax: number;
  variance: number;
  reason: string;
  reviewStatus: Cp204RevisionStatus;
  pic: string;
  reviewer: string;
  submissionDeadline: string;
  submissionDate: string;
  acknowledgementUrl: string;
  remarks: string;
}

export interface Cp204Instalment {
  instalmentId: string;
  instalmentNo: number;
  dueDate: string;
  amountDue: number;
  amountPaid: number;
  paymentDate: string;
  paymentReference: string;
  paymentVerified: 'Yes' | 'No';
  outstandingAmount: number;
  followUpStatus: string;
  remarks: string;
}

export interface Cp204Record {
  id: string;
  cp204Id: string;
  clientId: string;
  clientName: string;
  ya: string;
  fye: string;
  basisPeriodStart: string;
  basisPeriodEnd: string;
  originalEstimatedTax: number;
  originalSubmissionDate: string;
  currentEstimatedTax: number;
  statutoryCp204DueDate: string;
  revision6thDueDate?: string;
  revision9thDueDate?: string;
  revision11thDueDate?: string;
  linkedJobId?: string;
  pic: string;
  previousPic?: string;
  reviewer: string;
  status: Cp204Status;
  acknowledgementUrl: string;
  remarks: string;
  revisions: Cp204Revision[];
  instalments: Cp204Instalment[];
  createdBy: string;
  updatedBy?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

// =============================================================================
// Tax Payment Monitor (taxPayments collection)
// =============================================================================
export const TAX_PAYMENT_TYPES = [
  'CP204 Instalment',
  'Final Tax',
  'Form C Balance Tax',
  'Form C Balance',
  'Tax Audit Settlement',
  'Compound / Penalty',
  'CP500 Instalment',
  'RPGT / CKHT',
  'Withholding Tax',
  'Other Tax Payment',
] as const;

export type TaxPaymentType = (typeof TAX_PAYMENT_TYPES)[number];

export const TAX_PAYMENT_VERIFICATION_STATUSES = [
  'Not Verified',
  'Pending Verification',
  'Verified',
  'Rejected / Mismatch',
] as const;

export type TaxPaymentVerificationStatus = (typeof TAX_PAYMENT_VERIFICATION_STATUSES)[number];

export const TAX_PAYMENT_FOLLOWUP_STATUSES = [
  'Pending',
  'Reminder Sent',
  'Partially Paid',
  'Paid - Pending Verification',
  'Verified Paid',
  'Self-Payment',
  'Overdue',
  'On Hold',
] as const;

export type TaxPaymentFollowUpStatus = (typeof TAX_PAYMENT_FOLLOWUP_STATUSES)[number];

export interface TaxPaymentRecord {
  id: string;
  paymentId: string;
  jobId?: string;
  clientId: string;
  clientName: string;
  paymentType: TaxPaymentType;
  ya: string;
  referenceCaseNo: string;
  dueDate: string;
  amountDue: number;
  amountPaid: number;
  outstandingAmount: number;
  paymentDate: string;
  paymentReference: string;
  verificationStatus: TaxPaymentVerificationStatus;
  followUpStatus: TaxPaymentFollowUpStatus;
  pic?: string;
  remarks: string;
  createdBy: string;
  updatedBy?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

// =============================================================================
// Correspondence (correspondence collection)
// =============================================================================
export const CORRESPONDENCE_METHODS = [
  'Email',
  'Post',
  'Portal',
  'Hand Delivered',
  'Other',
] as const;

export type CorrespondenceMethod = (typeof CORRESPONDENCE_METHODS)[number];

export const CORRESPONDENCE_CATEGORIES = [
  'LHDN',
  'SSM',
  'Client',
  'Auditor',
  'Other',
] as const;

export type CorrespondenceCategory = (typeof CORRESPONDENCE_CATEGORIES)[number];

export const CORRESPONDENCE_LETTER_TYPES = [
  'Notice',
  'Query',
  'Assessment',
  'Audit',
  'Appeal',
  'Reminder',
  'Other',
] as const;

export type CorrespondenceLetterType = (typeof CORRESPONDENCE_LETTER_TYPES)[number];

export const CORRESPONDENCE_ACTION_STATUSES = [
  'Pending',
  'In Progress',
  'Completed',
  'No Action Required',
  'Cancelled',
] as const;

export type CorrespondenceActionStatus = (typeof CORRESPONDENCE_ACTION_STATUSES)[number];

export const LETTER_DIRECTIONS = ['Generated', 'Logged'] as const;
export type LetterDirection = (typeof LETTER_DIRECTIONS)[number];

export const CORRESPONDENCE_SOURCES = ['correspondence', 'generated'] as const;
export type CorrespondenceSource = (typeof CORRESPONDENCE_SOURCES)[number];

export const LETTER_GENERATION_MODES = ['single', 'batch'] as const;
export type LetterGenerationMode = (typeof LETTER_GENERATION_MODES)[number];

export interface CorrespondenceRecord {
  id: string;
  correspondenceId: string;
  clientId: string;
  clientName: string;
  ya: string;
  jobId: string;
  dateReceived: string;
  methodReceived: CorrespondenceMethod;
  category: CorrespondenceCategory;
  letterType: CorrespondenceLetterType;
  letterSubject: string;
  letterReferenceNo: string;
  detailedInformation: string;
  dueDate: string;
  actionRequired: string;
  pic: string;
  actionStatus: CorrespondenceActionStatus;
  actionDate: string;
  remarks: string;
  attachmentUrl: string;
  // Origin tag: 'correspondence' (register entries) vs 'generated' (single/batch generated letters)
  source?: CorrespondenceSource;
  generationMode?: LetterGenerationMode;
  // Standardized Letters module metadata (optional, backward-compatible)
  letterDirection?: LetterDirection;
  letterTemplateKey?: string;
  letterTemplateName?: string;
  recipientName?: string;
  recipientAddress?: string;
  letterBody?: string;
  createdBy: string;
  updatedBy?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

/**
 * Identifies whether a correspondence collection record originated from
 * the Letter Generator (single or batch) rather than the Correspondence Register.
 * Backward-compatible with legacy records written before `source` was introduced.
 */
export function isGeneratedLetterRecord(
  record: Partial<CorrespondenceRecord> | null | undefined
): boolean {
  if (!record) return false;
  if (record.source === 'generated') return true;
  if (record.source === 'correspondence') return false;
  if (record.letterDirection === 'Generated') return true;
  if (typeof record.letterTemplateKey === 'string' && record.letterTemplateKey.trim().length > 0) {
    return true;
  }
  if (typeof record.letterBody === 'string' && record.letterBody.trim().length > 0) {
    return true;
  }
  return false;
}

// =============================================================================
// Work Done & Finance (workDone collection)
// =============================================================================
export const WORK_DONE_PRICING_MODES = ['Overall Fee', 'Individual Allocation'] as const;
export type WorkDonePricingMode = (typeof WORK_DONE_PRICING_MODES)[number];

export const WORK_DONE_STATUSES = [
  'Draft',
  'Quotation Pending Approval',
  'Quotation Issued',
  'In Progress',
  'Completed — Pending Finance',
  'Returned by Finance',
  'Ready for Invoicing',
  'Invoiced',
  'Cancelled',
] as const;
export type WorkDoneStatus = (typeof WORK_DONE_STATUSES)[number];

export const FINANCE_INVOICE_STATUSES = [
  'Not Submitted',
  'Pending Review',
  'Returned',
  'Ready for Invoicing',
  'Invoiced',
  'Cancelled',
] as const;
export type FinanceInvoiceStatus = (typeof FINANCE_INVOICE_STATUSES)[number];

export interface WorkDoneFeeAllocation {
  lineNo: number;
  description: string;
  fee: number;
}

export interface WorkDoneRecord {
  id: string;
  workDoneId: string;
  jobId: string;
  clientId: string;
  clientName: string;
  ya: string;
  jobType: string;
  pic: string;
  reviewer: string;
  jobStatus: string;
  workDoneDescription: string;
  pricingMode: WorkDonePricingMode;
  feeAllocations: WorkDoneFeeAllocation[];
  auditFee: number | null;
  quotationPrice: number | null;
  priorYearPrice: number | null;
  hodPrice: number | null;
  additionalCharges: number;
  finalPrice: number;
  sstAmount: number | null;
  totalInvoiceAmount: number;
  workDoneStatus: WorkDoneStatus;
  financeInvoiceStatus: FinanceInvoiceStatus;
  invoiceNo: string;
  issueDate: string;
  cancellationDate: string;
  cancellationReason: string;
  remarks: string;
  createdBy: string;
  updatedBy?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface NavigationFilterPreset {
  fye?: string;
  ya?: string;
  search?: string;
  jobId?: string;
  assignedToMe?: boolean;
  openOnly?: boolean;
  dueThisWeek?: boolean;
  overdueOnly?: boolean;
  dueTodayOnly?: boolean;
  dueMonth?: string;
  paymentView?: 'monthly_sheet' | 'collection' | 'lhdn_done' | 'all';
  paymentType?: TaxPaymentType;
  followUpStatus?: TaxPaymentFollowUpStatus;
  clientStatus?: string;
  category?: 'Corporate' | 'Individual' | 'Partnership' | 'Society' | 'Other' | 'All';
  reassignFromPic?: string;
  nonce: number;
}

export type RecurrenceRule = string;

export interface CalendarEvent {
  id: string;
  title: string;
  eventType: string;
  startDate: string;
  endDate: string;
  assignedTo?: string;
  clientId?: string;
  clientName?: string;
  color?: string;
  notes?: string;
  timeOffNote?: string;
  batchGroupId?: string;
  recurrenceGroupId?: string;
  recurrenceRule?: string;
  recurrenceLabel?: string;
  recurrenceUntil?: string;
  createdBy: string;
  updatedBy?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type NotificationType =
  | 'new_client'
  | 'client_status_changed'
  | 'job_assigned'
  | 'job_reassigned'
  | 'announcement'
  | 'suggestion'
  | 'system';

export type NotificationTargetRole = 'ALL' | 'Admin' | 'Manager-HOD' | 'TARGETED';

export type SuggestionReviewStatus =
  | 'Pending Review'
  | 'Under Review'
  | 'Approved'
  | 'Implemented'
  | 'Declined';

export const SUGGESTION_REVIEW_STATUSES: SuggestionReviewStatus[] = [
  'Pending Review',
  'Under Review',
  'Approved',
  'Implemented',
  'Declined',
];

export interface NotificationItem {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  authorEmail: string;
  authorName: string;
  authorRole: string;
  targetRole: NotificationTargetRole;
  targetStaffKeys?: string[];
  targetStaffNames?: string[];
  relatedModule?: NavRoute;
  relatedRecordId?: string;
  relatedClientName?: string;
  reviewStatus?: SuggestionReviewStatus;
  reviewNote?: string;
  reviewedBy?: string;
  readBy: string[];
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ColumnDef {
  key: string;
  label: string;
  defaultVisible: boolean;
  optional?: boolean;
  align?: 'left' | 'right' | 'center';
}

export interface StoredColumnPrefsV2 {
  version: 2;
  visible: Record<string, boolean>;
  pinned: string[];
  order: string[];
  updatedAtMs?: number;
}

export function clampStr(val: string | undefined | null, maxLen: number): string {
  return (val ?? '').trim().slice(0, maxLen);
}

export function safeNum(val: string | number | undefined | null): number {
  if (val === '' || val === undefined || val === null) return 0;
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return 0;
  return Math.max(-999999999, Math.min(999999999999, n));
}

export function formatCurrencyRM(val: number | undefined | null): string {
  const num = Number(val ?? 0);
  return `RM ${num.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function sanitizeDocId(raw: string): string {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100);
  return cleaned || `doc_${Date.now()}`;
}
