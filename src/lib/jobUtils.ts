import {
  ClientNameHighlightColor,
  ClientRecord,
  Cp204Record,
  DocumentProvidedItem,
  JobModule,
  JobType,
  SettingValue,
  StaffMember,
  TaxJob,
  findClientStatusSetting,
  isClientInactive,
  isPartnershipCategory,
  isSocietyCategory,
} from '../types/tpms';
import {
  addCalendarDays,
  addMonthsToFyeEnd,
  analyzeJobDeadlines,
  applyMalaysianJobRules as applyMalaysianJobRulesBase,
  ApplyJobRulesOptions,
  computeDefaultStatutoryDeadline,
  createDefaultComplianceChecklist,
  DeadlineAnalysis,
  DeadlineRuleSource,
  EarlierLhdnEotWarning,
  extractFyeMonth,
  extractYaYear,
  formatDateDDMMYYYY,
  formatDisplayDate,
  getLatestSsmEot,
  getShortDeadlineRule,
  inferModuleFromJobType as inferModuleFromJobTypeBase,
  isFormCJob,
  isFormCSubmittedStatus,
  isIsoDateString,
  isMitrsCompletedStatus,
  JobRuleInput,
  latestIsoDate,
  normalizeComplianceChecklist,
  SsmEotInfo,
} from './deadlineUtils';

export {
  addCalendarDays,
  addMonthsToFyeEnd,
  analyzeJobDeadlines,
  computeDefaultStatutoryDeadline,
  createDefaultComplianceChecklist,
  extractFyeMonth,
  extractYaYear,
  formatDateDDMMYYYY,
  formatDisplayDate,
  getLatestSsmEot,
  getShortDeadlineRule,
  isFormCJob,
  isFormCSubmittedStatus,
  isIsoDateString,
  isMitrsCompletedStatus,
  isClientInactive,
  latestIsoDate,
  normalizeComplianceChecklist,
};

/**
 * Checks if a jobType string represents an Individual CP500 / CP502 instalment job.
 */
export function isIndividualCp500JobType(jobType?: string | null): boolean {
  return jobType === 'CP500' || jobType === 'CP502';
}

export function isIndividualCp500Job(job: Pick<TaxJob, 'jobType' | 'formType'>): boolean {
  return isIndividualCp500JobType(job.jobType) || isIndividualCp500JobType(job.formType);
}

/**
 * Wraps deadlineUtils.inferModuleFromJobType so CP500 / CP502 map cleanly to the Individual module
 * without modifying Corporate Form C rules in deadlineUtils.ts.
 */
export function inferModuleFromJobType(
  jobType: JobType,
  fallback: JobModule = 'Corporate'
): JobModule {
  if (jobType === 'CP500' || jobType === 'CP502') return 'Individual';
  return inferModuleFromJobTypeBase(jobType, fallback);
}

/**
 * Computes the statutory LHDN CP502 revision deadline: 30 June of the YA itself (YYYY-06-30).
 */
export function computeCp502StatutoryDeadline(ya?: string): string {
  const yaYear = extractYaYear(ya);
  if (!yaYear) return '';
  return `${yaYear}-06-30`;
}

/**
 * Computes Malaysian Form TP (Deceased Person's Estate) statutory filing deadline:
 * - With Business / Sole Prop / Partnership income source: 30/06/{YA+1}
 * - Without Business income source: 30/04/{YA+1}
 */
export function computeFormTpStatutoryDeadline(
  ya?: string,
  hasBusinessSource = false
): string {
  const yaYear = extractYaYear(ya);
  if (!yaYear) return '';
  return hasBusinessSource ? `${yaYear + 1}-06-30` : `${yaYear + 1}-04-30`;
}

export interface ApplyMalaysianJobRulesOptions extends ApplyJobRulesOptions {
  /**
   * Optional flag for Form TP (Deceased Person): when true (business/partnership income source),
   * statutory deadline is 30/06/{YA+1}; when false/omitted, statutory deadline is 30/04/{YA+1}.
   */
  hasBusinessSource?: boolean;
}

/**
 * Wraps deadlineUtils.applyMalaysianJobRules so CP500 / CP502 jobs enforce Individual module
 * and CP502's 30/06/{YA} statutory deadline, and Form TP supports 30/04 vs. 30/06 statutory
 * deadlines based on business income source — without modifying Corporate Form C rules in deadlineUtils.ts.
 */
export function applyMalaysianJobRules(
  input: JobRuleInput,
  options: ApplyMalaysianJobRulesOptions = {}
): JobRuleInput {
  if (input.jobType === 'CP502' || input.jobType === 'CP500') {
    const normalizedInput: JobRuleInput = {
      ...input,
      module: 'Individual',
    };
    const desiredStatutory =
      input.jobType === 'CP502' ? computeCp502StatutoryDeadline(normalizedInput.ya) : '';
    const hasManualStatutory = isIsoDateString(normalizedInput.originalStatutoryDeadline);
    const nextOrig =
      options.forceRecomputeBaseDeadlines || !hasManualStatutory
        ? desiredStatutory
        : normalizedInput.originalStatutoryDeadline;

    const baseResult = applyMalaysianJobRulesBase(
      {
        ...normalizedInput,
        originalStatutoryDeadline: nextOrig,
        formCDueDate: options.forceRecomputeBaseDeadlines ? '' : normalizedInput.formCDueDate,
      },
      { ...options, forceRecomputeBaseDeadlines: false }
    );

    const cleaned: JobRuleInput = {
      ...baseResult,
      module: 'Individual',
      originalStatutoryDeadline: nextOrig,
    };
    const analysis = analyzeJobDeadlines(cleaned);
    cleaned.finalApplicableDeadline = analysis.finalApplicableDeadline;
    cleaned.dueDate = analysis.finalApplicableDeadline;
    return cleaned;
  }

  if (input.jobType === 'Form TP') {
    const desiredStatutory = computeFormTpStatutoryDeadline(
      input.ya,
      Boolean(options.hasBusinessSource)
    );
    const hasManualStatutory = isIsoDateString(input.originalStatutoryDeadline);
    const nextOrig =
      options.forceRecomputeBaseDeadlines || !hasManualStatutory
        ? desiredStatutory
        : input.originalStatutoryDeadline;

    const baseResult = applyMalaysianJobRulesBase(
      {
        ...input,
        originalStatutoryDeadline: nextOrig,
        formCDueDate: options.forceRecomputeBaseDeadlines ? '' : input.formCDueDate,
      },
      { ...options, forceRecomputeBaseDeadlines: false }
    );

    const cleaned: JobRuleInput = {
      ...baseResult,
      originalStatutoryDeadline: nextOrig,
    };
    const analysis = analyzeJobDeadlines(cleaned);
    cleaned.finalApplicableDeadline = analysis.finalApplicableDeadline;
    cleaned.dueDate = analysis.finalApplicableDeadline;
    return cleaned;
  }

  return applyMalaysianJobRulesBase(input, options);
}

export type {
  ApplyJobRulesOptions,
  DeadlineAnalysis,
  DeadlineRuleSource,
  EarlierLhdnEotWarning,
  JobRuleInput,
  SsmEotInfo,
};

export type DeadlineStage = 'Normal' | '1st EOT' | '2nd EOT' | '3rd EOT';

export interface ClientLookupMap {
  byDocId: Map<string, ClientRecord>;
  byClientId: Map<string, ClientRecord>;
}

/**
 * Normalizes a Client ID for reliable cross-record matching (e.g. "C 233" -> "C233").
 */
export function normalizeClientIdKey(id?: string | null): string {
  return (id ?? '').replace(/\s+/g, '').toUpperCase();
}

/**
 * Builds fast lookup maps from Client Master keyed by Firestore doc ID and normalized Client ID.
 */
export function buildClientLookupMap(clients: ClientRecord[]): ClientLookupMap {
  const byDocId = new Map<string, ClientRecord>();
  const byClientId = new Map<string, ClientRecord>();
  for (const c of clients) {
    if (c.id) byDocId.set(c.id, c);
    const normId = normalizeClientIdKey(c.clientId);
    if (normId && !byClientId.has(normId)) {
      byClientId.set(normId, c);
    }
  }
  return { byDocId, byClientId };
}

/**
 * Finds the matching Client Master record for a job using clientDocId or normalized clientId ("C 233" === "C233").
 */
export function findMatchedClient(
  job: { clientDocId?: string; clientId?: string },
  lookup: ClientLookupMap
): ClientRecord | undefined {
  if (job.clientDocId) {
    const byDoc = lookup.byDocId.get(job.clientDocId);
    if (byDoc) return byDoc;
  }
  const normId = normalizeClientIdKey(job.clientId);
  if (normId) {
    return lookup.byClientId.get(normId);
  }
  return undefined;
}

/**
 * Finds a ClientRecord across Client Master by Firestore doc ID, normalized Client ID,
 * or case-insensitive Client Name (trimmed) so any register table or calendar chip can
 * open ClientModal directly on top of the current view.
 */
export function findClientRecordForRow(
  clients: ClientRecord[],
  ref: { clientDocId?: string | null; clientId?: string | null; clientName?: string | null }
): ClientRecord | undefined {
  const docId = (ref.clientDocId ?? '').trim();
  if (docId) {
    const byDoc = clients.find((c) => c.id === docId);
    if (byDoc) return byDoc;
  }
  const normId = normalizeClientIdKey(ref.clientId);
  if (normId) {
    const byId = clients.find((c) => normalizeClientIdKey(c.clientId) === normId);
    if (byId) return byId;
  }
  const normName = (ref.clientName ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (normName) {
    const byName = clients.find(
      (c) => (c.clientName ?? '').trim().toLowerCase().replace(/\s+/g, ' ') === normName
    );
    if (byName) return byName;
  }
  return undefined;
}

function normalizeStatusForAlertCheck(status?: string | null): string {
  return (status ?? '')
    .trim()
    .toLowerCase()
    .replace(/[-–—_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const RED_FLAG_CLIENT_STATUSES = new Set([
  'resigned',
  'strike off',
  'winding up',
  'tax file cancelled',
  'tax file cancel',
  'file cancelled',
  'cancelled',
]);

function isBuiltInWipCancellationStatus(norm: string): boolean {
  if (!norm) return false;
  if (norm === 'wip strike off' || norm === 'wip winding up') return true;
  return norm.includes('wip') && (norm.includes('strike') || norm.includes('wind'));
}

function isBuiltInRedFlagStatus(norm: string): boolean {
  if (!norm || norm.includes('wip')) return false;
  return RED_FLAG_CLIENT_STATUSES.has(norm);
}

/**
 * Returns the built-in default Client Name highlight color for a status string when no explicit
 * CLIENT STATUS setting override has been configured in Settings.
 */
export function getBuiltInClientNameHighlightColor(
  status?: string | null
): ClientNameHighlightColor {
  const norm = normalizeStatusForAlertCheck(status);
  if (isBuiltInWipCancellationStatus(norm)) return 'amber';
  if (isBuiltInRedFlagStatus(norm)) return 'red';
  return 'default';
}

/**
 * Returns true if a client/record status is configured as Amber (WIP Alert) in CLIENT STATUS
 * settings, or otherwise matches WIP Strike-Off / WIP Winding-Up (tax file not yet cancelled).
 */
export function isWipCancellationClientStatus(
  status?: string | null,
  settings?: SettingValue[]
): boolean {
  const setting = findClientStatusSetting(status, settings);
  if (setting?.nameHighlightColor) {
    return setting.nameHighlightColor === 'amber';
  }
  return isBuiltInWipCancellationStatus(normalizeStatusForAlertCheck(status));
}

/**
 * Returns true if a client/record status is configured as Red (Closed / Cancelled) in CLIENT STATUS
 * settings, or otherwise matches finalized closed statuses (Resigned, Strike-Off, Winding-Up,
 * Tax File Cancelled) while excluding any WIP status.
 */
export function isRedFlagClientStatus(
  status?: string | null,
  settings?: SettingValue[]
): boolean {
  const setting = findClientStatusSetting(status, settings);
  if (setting?.nameHighlightColor) {
    return setting.nameHighlightColor === 'red';
  }
  return isBuiltInRedFlagStatus(normalizeStatusForAlertCheck(status));
}

/**
 * Returns a concise staff-attention hover note when a client is highlighted in amber (WIP alert)
 * or red (closed / cancelled / resigned / strike-off / winding-up).
 */
export function getClientStatusAttentionHint(
  status?: string | null,
  settings?: SettingValue[]
): string {
  const raw = (status ?? '').trim();
  const norm = normalizeStatusForAlertCheck(raw);
  if (!norm) return '';
  if (isWipCancellationClientStatus(raw, settings)) {
    if (norm.includes('wind')) {
      return 'WIP Winding-Up — tax file not yet cancelled; check liquidator & tax clearance';
    }
    if (norm.includes('strike')) {
      return 'WIP Strike-Off — tax file not yet cancelled; verify LHDN cessation & open jobs/CP204';
    }
    return `${raw} — WIP / staff attention required; check open items`;
  }
  if (isRedFlagClientStatus(raw, settings)) {
    if (norm === 'resigned') {
      return 'Resigned client — closed / disengaged';
    }
    if (norm === 'winding up') {
      return 'Winding-Up — closed / liquidation';
    }
    if (norm === 'strike off') {
      return 'Strike-Off — closed / struck off';
    }
    if (norm.includes('cancel')) {
      return 'Tax File Cancelled — closed / LHDN tax file cancelled';
    }
    return `${raw} — closed / inactive client`;
  }
  return '';
}

function resolveClientStatusForLookup(
  clients: ClientRecord[],
  lookup: {
    clientDocId?: string | null;
    clientId?: string | null;
    clientName?: string | null;
    fallbackStatus?: string | null;
  }
): string {
  const matched = findClientRecordForRow(clients, {
    clientDocId: lookup.clientDocId,
    clientId: lookup.clientId,
    clientName: lookup.clientName,
  });
  return (matched?.clientStatus || lookup.fallbackStatus || '').trim();
}

/**
 * Resolves whether a row's matched client in Client Master (or optional fallbackStatus)
 * carries an Amber WIP alert status (checking CLIENT STATUS Settings first).
 */
export function isClientWipAlertByLookup(
  clients: ClientRecord[],
  lookup: {
    clientDocId?: string | null;
    clientId?: string | null;
    clientName?: string | null;
    fallbackStatus?: string | null;
  },
  settings?: SettingValue[]
): boolean {
  const resolvedStatus = resolveClientStatusForLookup(clients, lookup);
  return isWipCancellationClientStatus(resolvedStatus, settings);
}

/**
 * Resolves whether a row's matched client in Client Master (or optional fallbackStatus)
 * carries a Red closed/cancelled status (checking CLIENT STATUS Settings first).
 */
export function isClientRedFlagByLookup(
  clients: ClientRecord[],
  lookup: {
    clientDocId?: string | null;
    clientId?: string | null;
    clientName?: string | null;
    fallbackStatus?: string | null;
  },
  settings?: SettingValue[]
): boolean {
  const resolvedStatus = resolveClientStatusForLookup(clients, lookup);
  return isRedFlagClientStatus(resolvedStatus, settings);
}

/**
 * Resolves the concise staff-attention hover note for a row's matched client (or fallbackStatus).
 */
export function getClientAttentionHintByLookup(
  clients: ClientRecord[],
  lookup: {
    clientDocId?: string | null;
    clientId?: string | null;
    clientName?: string | null;
    fallbackStatus?: string | null;
  },
  settings?: SettingValue[]
): string {
  const resolvedStatus = resolveClientStatusForLookup(clients, lookup);
  return getClientStatusAttentionHint(resolvedStatus, settings);
}

/**
 * Resolves the effective Client Name highlight color token for a status string, checking
 * matching CLIENT STATUS settings first before falling back to built-in rules.
 */
export function getClientNameHighlightColor(
  status?: string | null,
  settings?: SettingValue[]
): ClientNameHighlightColor {
  const setting = findClientStatusSetting(status, settings);
  if (setting?.nameHighlightColor) {
    return setting.nameHighlightColor;
  }
  return getBuiltInClientNameHighlightColor(status);
}

/**
 * Maps a ClientNameHighlightColor token to clean Tailwind text + hover classes.
 */
export function getClientNameHighlightClass(color: ClientNameHighlightColor): string {
  switch (color) {
    case 'red':
      return 'text-rose-600 hover:text-rose-700';
    case 'amber':
      return 'text-amber-700 hover:text-amber-800';
    case 'blue':
      return 'text-blue-700 hover:text-blue-800';
    case 'purple':
      return 'text-purple-700 hover:text-purple-800';
    case 'emerald':
      return 'text-emerald-700 hover:text-emerald-800';
    case 'slate':
      return 'text-slate-500 hover:text-slate-700';
    case 'default':
    default:
      return 'text-slate-900 hover:text-teal-700';
  }
}

/**
 * Resolves the effective Client Name highlight color token for a row's matched client in Client Master.
 */
export function getClientNameHighlightColorByLookup(
  clients: ClientRecord[],
  lookup: {
    clientDocId?: string | null;
    clientId?: string | null;
    clientName?: string | null;
    fallbackStatus?: string | null;
  },
  settings?: SettingValue[]
): ClientNameHighlightColor {
  const resolvedStatus = resolveClientStatusForLookup(clients, lookup);
  return getClientNameHighlightColor(resolvedStatus, settings);
}

/**
 * Resolves the Tailwind text + hover class string for a row's matched client in Client Master.
 */
export function getClientNameHighlightClassByLookup(
  clients: ClientRecord[],
  lookup: {
    clientDocId?: string | null;
    clientId?: string | null;
    clientName?: string | null;
    fallbackStatus?: string | null;
  },
  settings?: SettingValue[]
): string {
  return getClientNameHighlightClass(
    getClientNameHighlightColorByLookup(clients, lookup, settings)
  );
}

/**
 * Resolves a job's effective FYE string from job.fye -> job.companyFye -> matchedClient.fye.
 */
export function resolveJobDisplayFye(
  job: Pick<TaxJob, 'fye' | 'companyFye' | 'clientDocId' | 'clientId'>,
  lookup: ClientLookupMap
): string {
  const ownFye = (job.fye ?? '').trim();
  if (ownFye) return ownFye;

  const legacyCompanyFye = (job.companyFye ?? '').trim();
  if (legacyCompanyFye) return legacyCompanyFye;

  const matchedClient = findMatchedClient(job, lookup);
  return (matchedClient?.fye ?? '').trim();
}

/**
 * Original Statutory Deadline (+7 Months): end of the 7th month after FYE.
 */
export function computeOriginalStatutoryDeadline(
  ya?: string,
  fye?: string,
  module: JobModule = 'Corporate',
  jobType?: JobType
): string {
  const yaYear = extractYaYear(ya) ?? extractYaYear(fye);
  if (!yaYear) return '';
  if (jobType === 'CP502') {
    return `${yaYear}-06-30`;
  }
  if (jobType === 'CP500') {
    return '';
  }
  if (jobType === 'Form C' || (module === 'Corporate' && (!jobType || jobType === 'MITRS'))) {
    const fyeMonth = extractFyeMonth(fye);
    if (!fyeMonth) return '';
    return addMonthsToFyeEnd(yaYear, fyeMonth, 7);
  }
  return computeDefaultStatutoryDeadline(module, jobType, String(yaYear), fye);
}

/**
 * Normal E-Filing Deadline (+8 Months): end of the 8th month after FYE.
 */
export function computeNormalEfilingDeadline(ya?: string, fye?: string): string {
  const yaYear = extractYaYear(ya) ?? extractYaYear(fye);
  const fyeMonth = extractFyeMonth(fye);
  if (!yaYear || !fyeMonth) return '';
  return addMonthsToFyeEnd(yaYear, fyeMonth, 8);
}

/**
 * MITRS Applicable Deadline: Final Applicable Deadline + 30 calendar days.
 */
export function computeMitrsApplicableDeadline(finalApplicableDeadline?: string | null): string {
  if (!finalApplicableDeadline || !isIsoDateString(finalApplicableDeadline)) return '';
  return addCalendarDays(finalApplicableDeadline, 30);
}

/**
 * Parses common date strings (YYYY-MM-DD, YYYY-MM-DDTHH:mm..., YYYY-M-D, DD/MM/YYYY) into UTC midnight ms.
 */
function parseFlexibleDateUtcMs(raw?: string | null): number | null {
  if (!raw) return null;
  const s = raw.trim();
  if (!s) return null;

  // YYYY-MM-DD or YYYY-M-D (with optional ISO time suffix)
  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/.exec(s);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return Date.UTC(y, m - 1, d);
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
  if (dmyMatch) {
    const d = Number(dmyMatch[1]);
    const m = Number(dmyMatch[2]);
    const y = Number(dmyMatch[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return Date.UTC(y, m - 1, d);
    }
  }

  return null;
}

/**
 * Computes exact overdue calendar days when status !== 'Completed' and today > finalDeadline.
 * Returns 0 when completed, not overdue, or deadline is empty/invalid.
 */
export function getOverdueDays(
  finalDeadline?: string | null,
  status?: string | null,
  todayIso?: string
): number {
  const normalizedStatus = (status ?? '').trim().toLowerCase();
  if (normalizedStatus === 'completed') return 0;

  const dueMs = parseFlexibleDateUtcMs(finalDeadline);
  if (dueMs === null) return 0;

  const todayMs =
    parseFlexibleDateUtcMs(todayIso) ??
    (() => {
      const now = new Date();
      return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    })();

  if (todayMs <= dueMs) return 0;

  const diffDays = Math.floor((todayMs - dueMs) / 86_400_000);
  return diffDays > 0 ? diffDays : 0;
}

/**
 * Formats the Overdue [N]d label (e.g. "Overdue 1063d"), or empty string when not overdue.
 */
export function formatOverdueLabel(overdueDays: number): string {
  return overdueDays > 0 ? `Overdue ${overdueDays}d` : '';
}

/**
 * Maps winning rule into canonical stage badge: Normal, 1st EOT, 2nd EOT, or 3rd EOT.
 */
export function getDeadlineStageBadge(winningRule: DeadlineRuleSource): DeadlineStage | null {
  return getShortDeadlineRule(winningRule);
}

/**
 * Tailwind pill classes for Final Deadline stage badges.
 */
export function getStagePillClasses(stage: DeadlineStage | null): string {
  switch (stage) {
    case '1st EOT':
      return 'bg-sky-100 text-sky-800 border border-sky-200';
    case '2nd EOT':
      return 'bg-amber-100 text-amber-800 border border-amber-200';
    case '3rd EOT':
      return 'bg-purple-100 text-purple-800 border border-purple-200';
    case 'Normal':
    default:
      return 'bg-teal-50 text-teal-800 border border-teal-200';
  }
}

/**
 * Tailwind pill classes for SSM EOT badges (visually distinct reference-only styling).
 */
export function getSsmEotPillClasses(stage: '1st EOT' | '2nd EOT' | '3rd EOT' | null): string {
  switch (stage) {
    case '1st EOT':
      return 'bg-slate-100 text-slate-700 border border-slate-200';
    case '2nd EOT':
      return 'bg-amber-50 text-amber-800 border border-amber-200';
    case '3rd EOT':
      return 'bg-orange-100 text-orange-800 border border-orange-200';
    default:
      return 'bg-slate-100 text-slate-600 border border-slate-200';
  }
}

/**
 * Tailwind pill classes for Form C / MITRS sub-status pills.
 */
export function getSubmissionStatusPillClasses(status?: string | null): string {
  const norm = (status ?? '').trim().toLowerCase();
  if (!norm) return 'bg-slate-100 text-slate-500 border border-slate-200';
  if (
    norm === 'submitted' ||
    norm === 'completed' ||
    norm === 'self-submit' ||
    norm === 'self submit'
  ) {
    return 'bg-emerald-100 text-emerald-800 border border-emerald-200';
  }
  if (norm === 'client approval') {
    return 'bg-violet-100 text-violet-800 border border-violet-200';
  }
  if (norm === 'manager review') {
    return 'bg-amber-100 text-amber-800 border border-amber-200';
  }
  if (norm === 'prepared') {
    return 'bg-indigo-100 text-indigo-800 border border-indigo-200';
  }
  if (norm === 'in progress') {
    return 'bg-sky-100 text-sky-800 border border-sky-200';
  }
  if (norm === 'not applicable' || norm === 'n/a') {
    return 'bg-slate-100 text-slate-500 border border-slate-200';
  }
  return 'bg-slate-100 text-slate-700 border border-slate-200';
}

/**
 * Tailwind pill classes for YA Sequence (1st, 2nd, 3rd, etc.) badges.
 */
export function getYaSequencePillClasses(seq?: string | null): string {
  const norm = (seq ?? '').trim().toLowerCase();
  if (norm.startsWith('1')) {
    return 'bg-sky-100 text-sky-800 border border-sky-200';
  }
  if (norm.startsWith('2')) {
    return 'bg-indigo-100 text-indigo-800 border border-indigo-200';
  }
  if (norm.startsWith('3')) {
    return 'bg-violet-100 text-violet-800 border border-violet-200';
  }
  return 'bg-slate-100 text-slate-700 border border-slate-200';
}

/**
 * Canonical Audit Type options for Corporate & All Jobs.
 */
export const AUDIT_TYPE_OPTIONS = ['Audited', 'Unaudited', 'EPC'] as const;

/**
 * Tailwind pill classes for Audit Type badges (Audited, Unaudited, EPC).
 */
export function getAuditTypePillClasses(auditType?: string | null): string {
  const norm = (auditType ?? '').trim().toLowerCase();
  if (norm === 'audited') {
    return 'bg-sky-50 text-sky-800 border border-sky-200';
  }
  if (norm === 'unaudited') {
    return 'bg-amber-50 text-amber-800 border border-amber-200';
  }
  if (norm === 'epc') {
    return 'bg-purple-50 text-purple-800 border border-purple-200';
  }
  return 'bg-slate-100 text-slate-700 border border-slate-200';
}

/**
 * Extracts Unaudited or EPC from legacy Job Remarks and strips standalone tags cleanly
 * so remarks remain focused on substantive notes.
 */
export function extractAuditTypeFromRemarks(remarks?: string | null): {
  auditType: 'Unaudited' | 'EPC' | '';
  cleanedRemarks: string;
} {
  const raw = remarks ?? '';
  if (!raw.trim()) {
    return { auditType: '', cleanedRemarks: '' };
  }

  let detected: 'Unaudited' | 'EPC' | '' = '';
  if (/\bunaudited\b/i.test(raw)) {
    detected = 'Unaudited';
  } else if (/\bepc\b/i.test(raw)) {
    detected = 'EPC';
  }

  if (!detected) {
    return { auditType: '', cleanedRemarks: raw };
  }

  const tagPattern = detected === 'Unaudited' ? 'unaudited' : 'epc';
  const bracketedRe = new RegExp(`[(\\[{]\\s*${tagPattern}\\s*[)\\]}]`, 'gi');
  const delimitedRe = new RegExp(
    `(^|[,;/|\\-–—:])\\s*\\b${tagPattern}\\b\\s*(?=[,;/|\\-–—:.]|$)`,
    'gi'
  );
  const leadingRe = new RegExp(`^\\s*\\b${tagPattern}\\b\\s*(?:[,;/|\\-–—:.]+\\s*)?`, 'i');
  const trailingRe = new RegExp(`(?:\\s*[,;/|\\-–—:.]+)?\\s*\\b${tagPattern}\\b\\s*$`, 'i');

  const cleanedLines = raw
    .split(/\r?\n/)
    .map((line) => {
      let s = line.replace(bracketedRe, ' ');
      s = s.replace(delimitedRe, '$1');
      s = s.replace(leadingRe, '');
      s = s.replace(trailingRe, '');
      // Collapse duplicate adjacent separators left behind after stripping the tag
      s = s.replace(/([,;/|\-–—])\s*([,;/|\-–—])+/g, '$1 ');
      // Trim dangling punctuation/separators and normalize internal spaces
      s = s.replace(/^[\s,;/|\-–—:]+/, '').replace(/[\s,;/|\-–—:]+$/, '');
      s = s.replace(/\s{2,}/g, ' ').trim();
      return s;
    })
    .filter(Boolean);

  return {
    auditType: detected,
    cleanedRemarks: cleanedLines.join('\n'),
  };
}

export const FYE_MONTH_LABELS: Record<string, string> = {
  '01': '01 - Jan',
  '02': '02 - Feb',
  '03': '03 - Mar',
  '04': '04 - Apr',
  '05': '05 - May',
  '06': '06 - Jun',
  '07': '07 - Jul',
  '08': '08 - Aug',
  '09': '09 - Sep',
  '10': '10 - Oct',
  '11': '11 - Nov',
  '12': '12 - Dec',
};

/**
 * Extracts a normalized 1..12 month number from flexible FYE inputs:
 * 4, "4", "4.0", "04", "04 - Apr", "04 — Apr", "30/04", "30/04/2025", "2025-04-30", "FYE 4", "M04", "Apr".
 */
export function extractNormalizedFyeMonth(fye?: string | number | null): number | null {
  if (fye === null || fye === undefined) return null;
  if (typeof fye === 'number') {
    if (!Number.isFinite(fye)) return null;
    const rounded = Math.trunc(fye);
    return rounded === fye && rounded >= 1 && rounded <= 12 ? rounded : null;
  }
  const trimmed = String(fye).trim();
  if (!trimmed) return null;

  // Handle numeric strings with optional decimal zero (e.g. "4", "04", "4.0")
  const numericMatch = /^0?([1-9]|1[0-2])(?:\.0+)?$/.exec(trimmed);
  if (numericMatch) {
    return Number(numericMatch[1]);
  }

  const base = extractFyeMonth(trimmed);
  if (base !== null) return base;

  const prefixMatch = /^(?:fye\s*|m)?0?([1-9]|1[0-2])(?:\s*[-–—/]|$)/i.exec(trimmed);
  if (prefixMatch) {
    const m = Number(prefixMatch[1]);
    if (m >= 1 && m <= 12) return m;
  }
  return null;
}

/**
 * Shared FYE normalizer: converts any stored month ("4", "04", "04 - Apr", "30/04", 6)
 * into a standardized two-digit month string ("01"–"12"), returning "" if empty or unparseable.
 */
export function formatFyeTwoDigit(raw?: string | number | null): string {
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'string' && !raw.trim()) return '';
  const m = extractNormalizedFyeMonth(raw);
  if (m === null) return '';
  return String(m).padStart(2, '0');
}

/**
 * Normalizes a two-digit FYE month string ("01".."12") when possible,
 * falling back to the trimmed raw string for non-empty unparseable legacy strings.
 */
export function normalizeFyeMonthString(fye?: string | number | null): string {
  const twoDigit = formatFyeTwoDigit(fye);
  if (twoDigit) return twoDigit;
  return fye === null || fye === undefined ? '' : String(fye).trim();
}

const DEFAULT_DOCS_CORPORATE = [
  'Trial Balance & General Ledger',
  'Draft / Audited Financial Statements',
  'Bank Statements & Reconciliations',
  'Fixed Asset Additions & Disposals',
  'CP204 / CP204A Payment Receipts',
  'Rental / Interest / Dividend Schedules',
];

const DEFAULT_DOCS_INDIVIDUAL = [
  'EA Form / EC Form',
  'Business Income & Expenses (if Form B)',
  'Dividend / Rental / Interest Statements',
  'Tax Relief Receipts (Medical, Lifestyle, Insurance, SSPN)',
  'Zakat / Donation Receipts',
];

const DEFAULT_DOCS_TP_TF = [
  'Signed Accounts / Financial Summary',
  'Trustee / Committee Resolution',
  'Rental / Dividend / Interest Statements',
  'Donation / Exemption Supporting Schedules',
  'Prior Year Tax Return & Payment Receipts',
];

const DEFAULT_DOCS_FORM_E = [
  'Annual Payroll Summary',
  'Employee EA Forms Listing',
  'PCB / CP39 Monthly Receipts',
  'New Joiner & Leaver Listing',
];

const DEFAULT_DOCS_ADHOC_ROS = [
  'Signed Financial Statements',
  'Minutes of AGM & Attendance List',
  'Updated Committee / Office Bearers List',
  'Prior Year ROS Certificate / e-ROS Acknowledgement',
];

const DEFAULT_DOCS_CP500_CP502 = [
  'LHDN CP500 Instalment Notice',
  'Current Year Management Accounts / Income Projection',
  'CP502 Revision Form & Tax Estimate Computation',
  'Client Approval & MyTax Submission Acknowledgement',
];

export function getDefaultDocumentLabels(module: JobModule, jobType?: JobType): string[] {
  if (jobType === 'CP500' || jobType === 'CP502') {
    return DEFAULT_DOCS_CP500_CP502;
  }
  if (jobType === 'Form TP' || jobType === 'Form TF') {
    return DEFAULT_DOCS_TP_TF;
  }
  if (module === 'Individual') {
    return DEFAULT_DOCS_INDIVIDUAL;
  }
  if (module === 'Form E' || jobType === 'Form E') {
    return DEFAULT_DOCS_FORM_E;
  }
  if (module === 'Ad Hoc' || jobType === 'ROS') {
    return DEFAULT_DOCS_ADHOC_ROS;
  }
  return DEFAULT_DOCS_CORPORATE;
}

export function createDefaultDocumentsProvided(
  module: JobModule,
  jobType?: JobType
): DocumentProvidedItem[] {
  const labels = getDefaultDocumentLabels(module, jobType);
  return labels.map((label, idx) => ({
    id: `doc_def_${idx + 1}_${label.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 24)}`,
    item: label,
    status: 'Pending',
    receivedDate: '',
    notes: '',
    isCustom: false,
  }));
}

export interface RecomputeJobResult {
  payload: JobRuleInput;
  changed: boolean;
  fyeBackfilled: boolean;
  auditTypeBackfilled: boolean;
  deadlinesChanged: boolean;
  statusChanged: boolean;
  markedCompleted: boolean;
  auditRemark: string;
}

/**
 * Recomputes a single TaxJob record:
 * 1. Resolves FYE via job.fye || job.companyFye || matchedClient.fye (using normalized Client ID matching)
 *    and writes the resolved fye directly onto the job document.
 * 2. Backfills auditType (Unaudited / EPC) from Job Remarks when auditType is blank and strips
 *    standalone Unaudited / EPC tags from remarks.
 * 3. Recalculates Original Statutory (+7m), Normal E-Filing (+8m), Final Applicable Deadline
 *    (Normal +8m or latest LHDN EOT 1–3, strictly excluding SSM EOT 1–3), and MITRS (+30d).
 * 4. Marks jobs with both Form C & MITRS submitted as Completed (and Form C submitted / MITRS pending as Pending MITRS).
 */
export function recomputeJobDeadlinesAndStatus(
  job: TaxJob,
  clientLookup: ClientLookupMap
): RecomputeJobResult {
  const matchedClient = findMatchedClient(job, clientLookup);
  const rawStoredFye = (job.fye ?? '').trim();
  const resolvedDisplayFye = resolveJobDisplayFye(job, clientLookup);

  const resolvedMonth = extractFyeMonth(resolvedDisplayFye);
  const nextFye =
    resolvedMonth !== null
      ? String(resolvedMonth).padStart(2, '0')
      : resolvedDisplayFye;

  const fyeBackfilled = Boolean(!rawStoredFye && nextFye);

  const existingAuditType = (job.auditType ?? '').trim();
  let nextAuditType = existingAuditType;
  let nextRemarks = job.remarks ?? '';
  let auditTypeBackfilled = false;

  if (!existingAuditType) {
    const extracted = extractAuditTypeFromRemarks(job.remarks);
    if (extracted.auditType) {
      nextAuditType = extracted.auditType;
      nextRemarks = extracted.cleanedRemarks;
      auditTypeBackfilled = true;
    }
  }

  const {
    id: _id,
    createdBy: _cb,
    updatedBy: _ub,
    createdAt: _ca,
    updatedAt: _ua,
    ...rest
  } = job;

  const baseInput: JobRuleInput = {
    ...rest,
    fye: nextFye,
    auditType: nextAuditType,
    remarks: nextRemarks,
    clientDocId: job.clientDocId || matchedClient?.id || '',
  };

  const computed = applyMalaysianJobRules(baseInput, {
    forceRecomputeBaseDeadlines: true,
    applySubmissionAutoStatus: true,
    hasBusinessSource: hasIndividualBusinessIncomeSource(matchedClient),
  });

  // Ensure statusDate is stamped when transitioning to Completed or Pending MITRS
  const prevStatus = (job.status || '').trim();
  const nextStatus = (computed.status || '').trim();
  const statusChanged = prevStatus !== nextStatus;
  const markedCompleted =
    statusChanged && nextStatus.toLowerCase() === 'completed';

  if (markedCompleted && !computed.statusDate) {
    computed.statusDate =
      (isIsoDateString(computed.mitrsSubmissionDate) ? computed.mitrsSubmissionDate : '') ||
      (isIsoDateString(computed.formCSubmissionDate) ? computed.formCSubmissionDate : '') ||
      computed.completedDate ||
      new Date().toISOString().slice(0, 10);
  } else if (statusChanged && !computed.statusDate) {
    computed.statusDate = new Date().toISOString().slice(0, 10);
  }

  const deadlinesChanged =
    (job.originalStatutoryDeadline ?? '') !== (computed.originalStatutoryDeadline ?? '') ||
    (job.formCDueDate ?? '') !== (computed.formCDueDate ?? '') ||
    (job.finalApplicableDeadline ?? '') !== (computed.finalApplicableDeadline ?? '') ||
    (job.mitrsDueDate ?? '') !== (computed.mitrsDueDate ?? '') ||
    (job.dueDate ?? '') !== (computed.dueDate ?? '');

  const changed =
    fyeBackfilled ||
    auditTypeBackfilled ||
    rawStoredFye !== (computed.fye ?? '') ||
    deadlinesChanged ||
    statusChanged ||
    (job.completedDate ?? '') !== (computed.completedDate ?? '') ||
    (job.statusDate ?? '') !== (computed.statusDate ?? '');

  const notes: string[] = [];
  if (fyeBackfilled) notes.push(`FYE persisted from Client Master (${nextFye})`);
  if (auditTypeBackfilled) notes.push(`Audit Type backfilled (${nextAuditType}) from remarks`);
  if (deadlinesChanged) notes.push('deadlines recalculated');
  if (markedCompleted) notes.push('marked Completed (Form C Submitted + MITRS Submitted / Self-Submit)');
  else if (statusChanged) notes.push(`status updated to ${nextStatus}`);

  return {
    payload: computed,
    changed,
    fyeBackfilled,
    auditTypeBackfilled,
    deadlinesChanged,
    statusChanged,
    markedCompleted,
    auditRemark:
      notes.length > 0
        ? `Batch Re-compute: ${notes.join('; ')}`
        : 'Batch Re-compute Deadlines & Status',
  };
}

export const CLOSED_JOB_WORK_STATUSES = new Set([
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

/**
 * Returns true if a job is still open (not Completed / Closed / Cancelled / N/A).
 */
export function isJobOpenForWork(job: Pick<TaxJob, 'status'>): boolean {
  const s = (job.status || '').trim().toLowerCase();
  return !CLOSED_JOB_WORK_STATUSES.has(s);
}

export const HANDOVER_JOB_CATEGORIES = ['Corporate', 'Individual', 'Ad Hoc', 'Form E'] as const;
export type HandoverJobCategory = (typeof HANDOVER_JOB_CATEGORIES)[number];

export type HandoverJobStatusScope = 'open' | 'completed' | 'all';
export type HandoverCp204Scope = 'active' | 'all' | 'none';

/**
 * Classifies a TaxJob into one of the 4 standard Jobs module categories
 * matching JobsModuleView / DataContext conventions.
 */
export function resolveHandoverJobCategory(
  job: Pick<TaxJob, 'module' | 'jobType'>
): HandoverJobCategory | null {
  if (
    job.module === 'Corporate' ||
    job.module === 'Individual' ||
    job.module === 'Ad Hoc' ||
    job.module === 'Form E'
  ) {
    return job.module;
  }
  if (job.jobType === 'Form E') return 'Form E';
  if (job.jobType === 'Form C' || job.jobType === 'MITRS') return 'Corporate';
  if (
    [
      'Form B',
      'Form BE',
      'Form M',
      'Form MT',
      'Form TP',
      'Form TF',
      'Form P',
      'CP500',
      'CP502',
    ].includes(job.jobType || '')
  ) {
    return 'Individual';
  }
  if (
    [
      'ROS',
      'Tax Audit',
      'RPGT / CKHT',
      'Tax Appeal',
      'Tax Refund',
      'Tax Residency',
      'Other',
    ].includes(job.jobType || '')
  ) {
    return 'Ad Hoc';
  }
  return null;
}

export function isJobCompletedForHandover(job: Pick<TaxJob, 'status'>): boolean {
  const s = (job.status || '').trim().toLowerCase();
  if (!s) return false;
  return s === 'completed' || s.startsWith('completed') || !isJobOpenForWork(job);
}

export function matchesHandoverJobStatus(
  job: Pick<TaxJob, 'status'>,
  scope: HandoverJobStatusScope
): boolean {
  if (scope === 'all') return true;
  const completedOrClosed = isJobCompletedForHandover(job);
  return scope === 'open' ? !completedOrClosed : completedOrClosed;
}

export function splitStaffPicTokens(val?: string | null): string[] {
  const trimmed = (val || '').trim();
  if (!trimmed) return [];
  const parts = trimmed
    .split(/\s*[—–]\s*|\s+-\s+/)
    .map((p) => p.trim().toUpperCase())
    .filter(Boolean);
  return Array.from(new Set([trimmed.toUpperCase(), ...parts]));
}

export function isUnassignedPicValue(pic?: string | null): boolean {
  const clean = (pic || '').trim().toUpperCase();
  return !clean || clean === 'UNASSIGNED' || clean === '-' || clean === '—';
}

export function buildStaffPicMatchTokens(
  fromPic: string,
  staff: ReadonlyArray<Pick<StaffMember, 'staffId' | 'staffName'>>
): Set<string> {
  const tokens = new Set<string>();
  if (isUnassignedPicValue(fromPic)) return tokens;
  const baseTokens = splitStaffPicTokens(fromPic);
  for (const t of baseTokens) tokens.add(t);

  const matched = staff.find((s) => {
    const id = (s.staffId || '').trim().toUpperCase();
    const name = (s.staffName || '').trim().toUpperCase();
    return (id && tokens.has(id)) || (name && tokens.has(name));
  });
  if (matched) {
    const id = (matched.staffId || '').trim().toUpperCase();
    const name = (matched.staffName || '').trim().toUpperCase();
    if (id) tokens.add(id);
    if (name) tokens.add(name);
    if (id && name) {
      tokens.add(`${id} — ${name}`);
      tokens.add(`${id} - ${name}`);
    }
  }
  return tokens;
}

export type HandoverJobPicMatch = 'from_staff' | 'unassigned' | 'other';

/**
 * Classifies a job's taxPic relative to the selected departing From Staff.
 * - If From Staff itself is Unassigned, blank/unassigned job PICs classify as 'from_staff'.
 * - Otherwise, job PICs matching From Staff tokens classify as 'from_staff',
 *   blank/unassigned job PICs classify as 'unassigned', and other staff classify as 'other'.
 */
export function classifyHandoverJobPic(
  jobPic: string | undefined | null,
  fromPic: string,
  fromTokens: ReadonlySet<string>
): HandoverJobPicMatch {
  const jobIsUnassigned = isUnassignedPicValue(jobPic);
  if (isUnassignedPicValue(fromPic)) {
    return jobIsUnassigned ? 'from_staff' : 'other';
  }
  if (jobIsUnassigned) {
    return 'unassigned';
  }
  const jobTokens = splitStaffPicTokens(jobPic);
  if (jobTokens.some((tok) => fromTokens.has(tok))) {
    return 'from_staff';
  }
  return 'other';
}

export interface HandoverJobFilterParams {
  selectedClientDocIds: ReadonlySet<string>;
  selectedNormClientIds: ReadonlySet<string>;
  fromPic: string;
  staff: ReadonlyArray<Pick<StaffMember, 'staffId' | 'staffName'>>;
  jobStatusScope: HandoverJobStatusScope;
  selectedCategories: ReadonlySet<HandoverJobCategory>;
  includeUnassignedJobs?: boolean;
}

/**
 * Single canonical predicate used by both BatchReassignPicModal (preview counter)
 * and DataContext.batchReassignClientPic (actual Firestore batch update).
 */
export function selectHandoverTargetJobs(
  jobs: ReadonlyArray<TaxJob>,
  params: HandoverJobFilterParams
): TaxJob[] {
  if (params.selectedClientDocIds.size === 0 || params.selectedCategories.size === 0) {
    return [];
  }
  const fromTokens = buildStaffPicMatchTokens(params.fromPic, params.staff);
  const fromIsUnassigned = isUnassignedPicValue(params.fromPic);

  return jobs.filter((j) => {
    const belongsToSelectedClient =
      (Boolean(j.clientDocId) && params.selectedClientDocIds.has(j.clientDocId!)) ||
      params.selectedNormClientIds.has(normalizeClientIdKey(j.clientId));
    if (!belongsToSelectedClient) return false;
    if (!matchesHandoverJobStatus(j, params.jobStatusScope)) return false;
    const cat = resolveHandoverJobCategory(j);
    if (!cat || !params.selectedCategories.has(cat)) return false;

    const picMatch = classifyHandoverJobPic(j.taxPic, params.fromPic, fromTokens);
    if (picMatch === 'from_staff') return true;
    if (!fromIsUnassigned && params.includeUnassignedJobs && picMatch === 'unassigned') return true;
    return false;
  });
}

const INACTIVE_CP204_HANDOVER_STATUSES = new Set([
  'completed',
  'closed',
  'cancelled',
  'resigned',
  'nsme -inactive',
  'nsme-inactive',
]);

export function isCp204ActiveForHandover(rec: Pick<Cp204Record, 'status'>): boolean {
  const s = (rec.status || '').trim().toLowerCase();
  return !INACTIVE_CP204_HANDOVER_STATUSES.has(s);
}

export function matchesHandoverCp204Scope(
  rec: Pick<Cp204Record, 'status'>,
  scope: HandoverCp204Scope
): boolean {
  if (scope === 'none') return false;
  if (scope === 'all') return true;
  return isCp204ActiveForHandover(rec);
}

/**
 * Returns the primary ISO deadline date for workload scheduling (Final Applicable -> Due -> Internal).
 */
export function getEffectiveJobDeadline(
  job: Pick<TaxJob, 'finalApplicableDeadline' | 'dueDate' | 'internalDeadline'>
): string {
  const candidates = [job.finalApplicableDeadline, job.dueDate, job.internalDeadline];
  for (const c of candidates) {
    if (isIsoDateString(c)) return c!.trim();
  }
  return '';
}

function formatLocalIso(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Returns the Monday–Sunday ISO date bounds (YYYY-MM-DD) for the week containing referenceDate.
 */
export function getCurrentWeekRangeIso(referenceDate: Date = new Date()): {
  weekStartIso: string;
  weekEndIso: string;
} {
  const base = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate()
  );
  const dow = base.getDay(); // 0=Sun, 1=Mon, ..., 6=Sat
  const diffToMonday = dow === 0 ? -6 : 1 - dow;
  const monday = new Date(base);
  monday.setDate(base.getDate() + diffToMonday);
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  return {
    weekStartIso: formatLocalIso(monday),
    weekEndIso: formatLocalIso(sunday),
  };
}

/**
 * Returns true if a job is due or scheduled within the given Monday–Sunday week bounds.
 */
export function isJobDueThisWeek(
  job: Pick<TaxJob, 'finalApplicableDeadline' | 'dueDate' | 'internalDeadline'>,
  weekStartIso: string,
  weekEndIso: string
): boolean {
  const datesToCheck = [
    getEffectiveJobDeadline(job),
    isIsoDateString(job.internalDeadline) ? job.internalDeadline!.trim() : '',
  ].filter(Boolean);
  return datesToCheck.some((d) => d >= weekStartIso && d <= weekEndIso);
}

export interface StaffIdentityMatcherInput {
  staffId?: string | null;
  staffName?: string | null;
  email?: string | null;
  userEmail?: string | null;
  displayName?: string | null;
}

/**
 * Builds normalized lowercase identity keys for the logged-in staff member:
 * staffCode (e.g. "ec"), displayName (e.g. "elaine"), and email prefix (before "@").
 */
export function buildLoggedInStaffMatchKeys(identity: StaffIdentityMatcherInput): Set<string> {
  const keys = new Set<string>();
  const add = (raw?: string | null) => {
    const clean = (raw ?? '').trim().toLowerCase();
    if (clean) keys.add(clean);
  };
  add(identity.staffId);
  add(identity.staffName);
  add(identity.displayName);
  for (const em of [identity.email, identity.userEmail]) {
    const cleanEmail = (em ?? '').trim().toLowerCase();
    if (cleanEmail.includes('@')) {
      add(cleanEmail.split('@')[0]);
    }
  }
  return keys;
}

/**
 * Matches a job PIC / Reviewer string against the logged-in user's staffCode, displayName, or email prefix.
 */
export function matchesLoggedInStaff(
  assignee: string | undefined | null,
  matchKeys: Set<string>
): boolean {
  if (matchKeys.size === 0) return false;
  const raw = (assignee ?? '').trim().toLowerCase();
  if (!raw || raw === '-' || raw === 'to assign') return false;
  if (matchKeys.has(raw)) return true;

  // Support "CODE — Name" or "CODE - Name" combined labels if stored
  const parts = raw
    .split(/\s*[—–-]\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length > 1 && parts.some((p) => matchKeys.has(p))) {
    return true;
  }
  return false;
}

/**
 * Returns true if the job's PIC or Reviewer matches the logged-in staff member.
 */
export function isJobAssignedToLoggedInStaff(
  job: Pick<TaxJob, 'taxPic' | 'reviewer'>,
  matchKeys: Set<string>
): boolean {
  return (
    matchesLoggedInStaff(job.taxPic, matchKeys) ||
    matchesLoggedInStaff(job.reviewer, matchKeys)
  );
}

/**
 * Special Client Status filter value representing all active compliance clients
 * (Active / blank and Re-appoint only), excluding Inactive, Strike-Off, Winding-Up,
 * Resigned, Struck Off, Wound Up, Tax File Cancelled, and other inactive statuses.
 */
export const ACTIVE_COMPLIANCE_STATUS_FILTER = '__ACTIVE_COMPLIANCE__';

/**
 * Returns true when a client's status is inactive (Inactive, Strike-Off, Winding-Up,
 * Winding Up, Resigned, Struck Off, Wound Up, etc.).
 * Only Active (or blank) and Re-appoint return false (in-scope active clients).
 */
export function isExcludedComplianceClientStatus(status: string | undefined | null): boolean {
  return isClientInactive(status);
}

/**
 * Returns true if a client is an active in-scope Corporate client for CP204 / CP204A compliance
 * (Active / blank or Re-appoint — excluding Inactive, Strike-Off, Winding-Up, Resigned, etc.).
 */
export function isCp204InScopeCorporateClient(
  status: string | undefined | null,
  category: string | undefined | null
): boolean {
  if (category !== 'Corporate') return false;
  return !isClientInactive(status);
}

/**
 * Unified Client Status filter matcher used by ClientMasterView and Cp204ModuleView
 * so Dashboard "View companies →" links match 1-to-1.
 */
export function matchesClientStatusFilterValue(
  clientStatus: string | undefined | null,
  filterValue: string
): boolean {
  if (!filterValue) return true;
  if (filterValue === ACTIVE_COMPLIANCE_STATUS_FILTER) {
    return !isExcludedComplianceClientStatus(clientStatus);
  }
  const target = filterValue.trim().toLowerCase();
  const actual = (clientStatus || '').trim().toLowerCase();
  if (target === 'active') {
    return actual === '' || actual === 'active';
  }
  return actual === target;
}

export interface IncomeTypeBadge {
  key: string;
  label: string;
  fullLabel: string;
  pillClasses: string;
  inferred?: boolean;
}

function isClosedBusinessStatus(status?: string | null): boolean {
  const norm = (status ?? '').trim().toLowerCase();
  return (
    norm === 'ceased' ||
    norm === 'closed' ||
    norm === 'closed / ceased' ||
    norm === 'closed/ceased' ||
    norm === 'inactive' ||
    norm === 'terminated'
  );
}

/**
 * Returns true if a client has any Operating/active Business History row (no End Date and not Closed/Ceased)
 * OR a non-empty legacy `businessName` when no Business History rows exist (or without an End Date).
 */
export function hasActiveIndividualBusiness(
  client?: Partial<
    Pick<ClientRecord, 'businessHistory' | 'businessName' | 'businessStatus'>
  > | null
): boolean {
  if (!client) return false;
  const rows = Array.isArray(client.businessHistory) ? client.businessHistory : [];
  if (rows.length > 0) {
    const hasOperatingRow = rows.some((row) => {
      const hasEndDate = Boolean((row.endDate ?? '').trim());
      if (hasEndDate) return false;
      const st = (row.status ?? '').trim().toLowerCase();
      if (isClosedBusinessStatus(st) || st === 'dormant') return false;
      return true;
    });
    if (hasOperatingRow) return true;
    // If businessHistory rows exist and all have an End Date or are Closed/Ceased/Dormant,
    // treat the client as having no active operating business.
    return false;
  }
  const hasBizName = Boolean((client.businessName ?? '').trim());
  if (!hasBizName) return false;
  return !isClosedBusinessStatus(client.businessStatus);
}

/**
 * Returns true if an Individual client has a Business / Sole Prop or Partnership income source
 * (either selected in `incomeTypes` or via an active operating business record).
 * Used to determine whether Form TP (Deceased Person) uses the 30 Jun vs. 30 Apr statutory deadline.
 */
export function hasIndividualBusinessIncomeSource(
  client?: Partial<
    Pick<ClientRecord, 'incomeTypes' | 'businessHistory' | 'businessName' | 'businessStatus'>
  > | null
): boolean {
  if (!client) return false;
  const selected = Array.isArray(client.incomeTypes)
    ? client.incomeTypes.map((s) => String(s).trim()).filter(Boolean)
    : [];
  const lowerSet = new Set(selected.map((s) => s.toLowerCase()));
  if (
    lowerSet.has('business / sole prop (form b)') ||
    lowerSet.has('partnership') ||
    selected.some(
      (s) =>
        s.toLowerCase().includes('form b)') ||
        s.toLowerCase().includes('sole prop') ||
        s.toLowerCase().includes('partnership')
    )
  ) {
    return true;
  }
  return hasActiveIndividualBusiness(client);
}

/**
 * Determines the default Malaysian LHDN Individual return form type using statutory filing precedence:
 * 1. If `incomeTypes` includes "Deceased Person (Form TP)" -> "Form TP" (30 Jun with business source, else 30 Apr)
 * 2. Else if `incomeTypes` includes "Non-Resident (Form M)" -> "Form M"
 * 3. Else if `incomeTypes` includes "Business / Sole Prop (Form B)" or "Partnership",
 *    OR the client has any Operating/active Business History row (or non-empty businessName without End Date) -> "Form B"
 * 4. Else -> "Form BE"
 */
export function getDefaultIndividualJobType(
  client?: Partial<
    Pick<ClientRecord, 'incomeTypes' | 'businessHistory' | 'businessName' | 'businessStatus'>
  > | null
): 'Form BE' | 'Form B' | 'Form M' | 'Form TP' {
  if (!client) return 'Form BE';
  const selected = Array.isArray(client.incomeTypes)
    ? client.incomeTypes.map((s) => String(s).trim()).filter(Boolean)
    : [];
  const lowerSet = new Set(selected.map((s) => s.toLowerCase()));

  if (
    lowerSet.has('deceased person (form tp)') ||
    selected.some((s) => s.toLowerCase().includes('form tp') || s.toLowerCase().includes('deceased'))
  ) {
    return 'Form TP';
  }

  if (
    lowerSet.has('non-resident (form m)') ||
    selected.some((s) => s.toLowerCase().includes('non-resident') || s.toLowerCase().includes('form m'))
  ) {
    return 'Form M';
  }

  if (hasIndividualBusinessIncomeSource(client)) {
    return 'Form B';
  }

  return 'Form BE';
}

/**
 * Resolves the default LHDN return JobType for any client category:
 * - Partnership -> "Form P" (statutory deadline 30/06/{YA+1}, e-Filing grace 15/07/{YA+1})
 * - Individual -> "Form TP" / "Form M" / "Form B" / "Form BE" via getDefaultIndividualJobType
 * - Society -> "Form TF"
 * - Corporate / Other -> "Form C"
 */
export function getDefaultClientJobType(
  client?: Partial<
    Pick<
      ClientRecord,
      'category' | 'incomeTypes' | 'businessHistory' | 'businessName' | 'businessStatus'
    >
  > | null
): JobType {
  if (!client) return 'Form C';
  if (isPartnershipCategory(client.category)) return 'Form P';
  if (client.category === 'Individual') return getDefaultIndividualJobType(client);
  if (isSocietyCategory(client.category)) return 'Form TF';
  return 'Form C';
}

function mapIncomeTypeToBadge(raw: string): IncomeTypeBadge {
  const clean = raw.trim();
  const norm = clean.toLowerCase();
  if (norm.includes('form tp') || norm.includes('deceased')) {
    return {
      key: clean,
      label: 'Form TP',
      fullLabel: clean,
      pillClasses: 'bg-slate-100 text-slate-800 border border-slate-300',
    };
  }
  if (norm.includes('form m') || norm.includes('non-resident')) {
    return {
      key: clean,
      label: 'Form M',
      fullLabel: clean,
      pillClasses: 'bg-rose-50 text-rose-700 border border-rose-200',
    };
  }
  if (norm.includes('business') || norm.includes('sole prop') || norm.includes('form b)')) {
    return {
      key: clean,
      label: 'Form B',
      fullLabel: clean,
      pillClasses: 'bg-amber-50 text-amber-800 border border-amber-200',
    };
  }
  if (norm.includes('partnership')) {
    return {
      key: clean,
      label: 'Partnership',
      fullLabel: clean,
      pillClasses: 'bg-violet-50 text-violet-700 border border-violet-200',
    };
  }
  if (norm.includes('rental') || norm.includes('investment')) {
    return {
      key: clean,
      label: 'Rental',
      fullLabel: clean,
      pillClasses: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
    };
  }
  if (norm.includes('employment') || norm.includes('form be')) {
    return {
      key: clean,
      label: 'Form BE',
      fullLabel: clean,
      pillClasses: 'bg-sky-50 text-sky-700 border border-sky-200',
    };
  }
  return {
    key: clean,
    label: clean,
    fullLabel: clean,
    pillClasses: 'bg-slate-100 text-slate-700 border border-slate-200',
  };
}

/**
 * Returns compact color-coded Income Type badges for Individual clients (empty array for Corporate/Partnership/other).
 * Automatically falls back to "Form B" if an Individual has an active business or "Form BE" otherwise
 * when `incomeTypes` has not yet been populated.
 */
export function getIndividualIncomeTypeBadges(
  client?: Partial<
    Pick<ClientRecord, 'category' | 'incomeTypes' | 'businessHistory' | 'businessName' | 'businessStatus'>
  > | null
): IncomeTypeBadge[] {
  if (!client || client.category !== 'Individual') return [];
  const selected = Array.isArray(client.incomeTypes)
    ? client.incomeTypes.map((s) => String(s).trim()).filter(Boolean)
    : [];
  if (selected.length > 0) {
    return selected.map(mapIncomeTypeToBadge);
  }
  if (hasActiveIndividualBusiness(client)) {
    return [
      {
        key: '__inferred_form_b__',
        label: 'Form B',
        fullLabel: 'Business / Sole Prop (Form B) — Auto-detected from Business Registration',
        pillClasses: 'bg-amber-50 text-amber-800 border border-amber-200',
        inferred: true,
      },
    ];
  }
  return [
    {
      key: '__inferred_form_be__',
      label: 'Form BE',
      fullLabel: 'Employment (Form BE) — Default Individual Return',
      pillClasses: 'bg-sky-50 text-sky-700 border border-sky-200',
      inferred: true,
    },
  ];
}

/**
 * Plain-text Income Type representation for ExcelColumnFilter, sorting, search, and Excel/CSV/PDF export.
 */
export function getClientIncomeTypeDisplayText(
  client?: Partial<
    Pick<ClientRecord, 'category' | 'incomeTypes' | 'businessHistory' | 'businessName' | 'businessStatus'>
  > | null
): string {
  const badges = getIndividualIncomeTypeBadges(client);
  if (badges.length === 0) return '—';
  return badges.map((b) => b.label).join(', ');
}

export interface OperatingBusinessSummary {
  businessName: string;
  ssmNo: string;
  eNumber: string;
}

function isOperatingBusinessHistoryRow(row?: {
  endDate?: string;
  status?: string;
}): boolean {
  if (!row) return false;
  if ((row.endDate ?? '').trim()) return false;
  const st = (row.status ?? '').trim().toLowerCase();
  if (isClosedBusinessStatus(st) || st === 'dormant') return false;
  return true;
}

/**
 * Resolves a client's primary Operating trade/business registration from Business History
 * (preferring an active/Operating row without End Date) or falling back to top-level
 * Section 5 business fields.
 */
export function getPrimaryOperatingBusiness(
  client?: Partial<
    Pick<
      ClientRecord,
      'businessHistory' | 'businessName' | 'businessSsmNo' | 'businessENumber' | 'businessStatus'
    >
  > | null
): OperatingBusinessSummary | null {
  if (!client) return null;
  const rows = Array.isArray(client.businessHistory) ? client.businessHistory : [];
  const operatingRow = rows.find(
    (r) =>
      isOperatingBusinessHistoryRow(r) &&
      Boolean((r.businessName ?? '').trim() || (r.eNumber ?? '').trim() || (r.ssmNo ?? '').trim())
  );
  if (operatingRow) {
    return {
      businessName: (operatingRow.businessName ?? '').trim(),
      ssmNo: (operatingRow.ssmNo ?? '').trim(),
      eNumber: (operatingRow.eNumber ?? '').trim(),
    };
  }
  const topName = (client.businessName ?? '').trim();
  const topSsm = (client.businessSsmNo ?? '').trim();
  const topENum = (client.businessENumber ?? '').trim();
  if ((topName || topSsm || topENum) && !isClosedBusinessStatus(client.businessStatus)) {
    return {
      businessName: topName,
      ssmNo: topSsm,
      eNumber: topENum,
    };
  }
  return null;
}

/**
 * Returns the primary trade/business name to display alongside a client's legal/personal name
 * (returns empty string if none exists or if identical to clientName).
 */
export function getClientPrimaryTradeName(
  client?: Partial<
    Pick<
      ClientRecord,
      'clientName' | 'businessHistory' | 'businessName' | 'businessSsmNo' | 'businessENumber' | 'businessStatus'
    >
  > | null
): string {
  if (!client) return '';
  const operating = getPrimaryOperatingBusiness(client);
  let trade = operating?.businessName || (client.businessName ?? '').trim();
  if (!trade && Array.isArray(client.businessHistory)) {
    const anyNamed = client.businessHistory.find((r) => Boolean((r.businessName ?? '').trim()));
    trade = (anyNamed?.businessName ?? '').trim();
  }
  if (!trade) return '';
  if (trade.toLowerCase() === (client.clientName ?? '').trim().toLowerCase()) return '';
  return trade;
}

/**
 * Resolves the effective Employer E Number for a client, checking:
 * 1. Main `client.eNumber`
 * 2. Section 5 `client.businessENumber`
 * 3. Any Operating `businessHistory` row's `eNumber`
 */
export function getClientEffectiveEmployerENumber(
  client?: Partial<Pick<ClientRecord, 'eNumber' | 'businessENumber' | 'businessHistory'>> | null
): string {
  if (!client) return '';
  const mainE = (client.eNumber ?? '').trim();
  if (mainE) return mainE;
  const bizE = (client.businessENumber ?? '').trim();
  if (bizE) return bizE;
  const rows = Array.isArray(client.businessHistory) ? client.businessHistory : [];
  const operatingWithE = rows.find(
    (r) => isOperatingBusinessHistoryRow(r) && Boolean((r.eNumber ?? '').trim())
  );
  return (operatingWithE?.eNumber ?? '').trim();
}

export function clientHasEmployerENumber(
  client?: Partial<Pick<ClientRecord, 'eNumber' | 'businessENumber' | 'businessHistory'>> | null
): boolean {
  return Boolean(getClientEffectiveEmployerENumber(client));
}

/**
 * Collects all trade/business registration search terms from top-level fields and all Business History rows.
 */
export function getClientBusinessSearchTerms(
  client?: Partial<
    Pick<ClientRecord, 'businessName' | 'businessSsmNo' | 'businessENumber' | 'businessHistory'>
  > | null
): string[] {
  if (!client) return [];
  const terms: string[] = [];
  if (client.businessName) terms.push(client.businessName);
  if (client.businessSsmNo) terms.push(client.businessSsmNo);
  if (client.businessENumber) terms.push(client.businessENumber);
  if (Array.isArray(client.businessHistory)) {
    for (const row of client.businessHistory) {
      if (row.businessName) terms.push(row.businessName);
      if (row.ssmNo) terms.push(row.ssmNo);
      if (row.eNumber) terms.push(row.eNumber);
    }
  }
  return terms;
}
