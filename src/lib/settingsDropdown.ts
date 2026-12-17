import {
  CP204_SUBMISSION_STATUS_FALLBACK,
  SettingValue,
  StaffMember,
} from '../types/tpms';

export interface DynamicOption {
  value: string;
  label: string;
  isLegacy?: boolean;
}

/**
 * Normalizes a Controlled Setting group name to a single canonical uppercase space-separated form
 * (e.g. `SME_STATUS` → `SME STATUS`, `ENGAGEMENT_STATUS` → `ENGAGEMENT STATUS`,
 * `JOB_STATUS` → `JOB STATUS`, `E-INVOICE_STATUS` → `E INVOICE STATUS`).
 */
export function normalizeSettingGroup(group: string | null | undefined): string {
  const cleaned = String(group ?? '')
    .trim()
    .toUpperCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');
  if (cleaned === 'EINVOICE STATUS') return 'E INVOICE STATUS';
  return cleaned;
}

function normalizeToken(val: string | null | undefined): string {
  return String(val ?? '')
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');
}

const GLOBAL_SETTING_MODULES = new Set([
  '',
  'all',
  'all jobs',
  'all modules',
  'global',
  'jobs',
  'general',
  'any',
]);

function canonicalizeModuleToken(raw: string | null | undefined): string {
  const norm = normalizeToken(raw);
  if (!norm || GLOBAL_SETTING_MODULES.has(norm)) return '';
  if (norm === 'corporate' || norm === 'corporate tax' || norm === 'corp') {
    return 'corporate';
  }
  if (norm === 'individual' || norm === 'individual tax' || norm === 'indiv') {
    return 'individual';
  }
  if (norm === 'form e' || norm === 'forme') {
    return 'form e';
  }
  if (norm === 'ad hoc' || norm === 'adhoc' || norm === 'ad hoc jobs') {
    return 'ad hoc';
  }
  if (norm === 'cp204' || norm === 'cp 204' || norm === 'cp204 monitoring') {
    return 'cp204';
  }
  if (norm === 'tax payment monitor' || norm === 'payment' || norm === 'payments') {
    return 'tax payment monitor';
  }
  if (norm === 'correspondence') {
    return 'correspondence';
  }
  return norm;
}

const KNOWN_TASK_TYPE_ALIASES: Record<string, string> = {
  'tax audit': 'tax audit',
  'lhdn audit': 'tax audit',
  audit: 'tax audit',
  ros: 'ros',
  'ros annual return': 'ros',
  rpgt: 'rpgt / ckht',
  ckht: 'rpgt / ckht',
  'rpgt ckht': 'rpgt / ckht',
  'rpgt / ckht': 'rpgt / ckht',
  'tax appeal': 'tax appeal',
  'form q': 'tax appeal',
  'tax refund': 'tax refund',
  'tax residency': 'tax residency',
  cor: 'tax residency',
  'certificate of residence': 'tax residency',
  other: 'other',
  'other ad hoc': 'other',
  'form c': 'form c',
  mitrs: 'mitrs',
  'form b': 'form b',
  'form be': 'form be',
  'form m': 'form m',
  'form mt': 'form mt',
  'form p': 'form p',
  'form tp': 'form tp',
  'form tf': 'form tf',
  cp500: 'cp500',
  cp502: 'cp502',
  'form e': 'form e',
  cp204: 'cp204',
  cp204a: 'cp204a',
  cp204b: 'cp204b',
};

const KNOWN_MODULE_CANONS = new Set([
  'corporate',
  'individual',
  'form e',
  'ad hoc',
  'cp204',
  'tax payment monitor',
  'correspondence',
  'client master',
  'work done & finance',
]);

function canonicalizeTaskTypeToken(raw: string | null | undefined): string {
  const cleaned = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');
  if (!cleaned) return '';
  if (KNOWN_TASK_TYPE_ALIASES[cleaned]) return KNOWN_TASK_TYPE_ALIASES[cleaned];
  const slashNorm = cleaned.replace(/\s*\/\s*/g, ' / ');
  if (KNOWN_TASK_TYPE_ALIASES[slashNorm]) return KNOWN_TASK_TYPE_ALIASES[slashNorm];
  const noSlash = cleaned.replace(/\s*\/\s*/g, ' ').replace(/\s+/g, ' ');
  if (KNOWN_TASK_TYPE_ALIASES[noSlash]) return KNOWN_TASK_TYPE_ALIASES[noSlash];
  return cleaned;
}

const NON_ADHOC_STATUTORY_STATUS_REGEX =
  /\b(mitrs|form\s*c|form\s*e|form\s*ea|c\.?p\.?8d|cp204|cp500|cp502)\b/i;

/**
 * Checks whether a single module/scope token (e.g. "All Jobs", "Ad Hoc", "Tax Audit",
 * "Ad Hoc - Tax Audit", "Ad Hoc: ROS") matches the active job's module & task type.
 */
function doesScopeTokenMatch(
  rawScope: string,
  targetModuleCanon: string,
  targetTaskCanon: string
): boolean {
  const trimmed = rawScope.trim();
  if (!trimmed) return true;

  // Check compound "Module - Task Type" / "Module: Task Type" / "Module (Task Type)" syntax
  const compoundMatch =
    /^([^:–—()]+?)\s*(?::|–|—|\s+-\s+|\()\s*([^)]+)\)?$/.exec(trimmed);
  if (compoundMatch) {
    const leftCanon = canonicalizeModuleToken(compoundMatch[1]);
    const rightRaw = compoundMatch[2].trim();
    const rightTaskCanon = canonicalizeTaskTypeToken(rightRaw);
    const leftMatches = !leftCanon || leftCanon === targetModuleCanon;
    const rightMatches =
      !rightTaskCanon || !targetTaskCanon || rightTaskCanon === targetTaskCanon;
    return leftMatches && rightMatches;
  }

  const modCanon = canonicalizeModuleToken(trimmed);
  if (!modCanon) return true; // Global / All Jobs

  // Handle "Form E" which is both a module and a task type
  if (modCanon === targetModuleCanon) return true;

  // If token is a known task type (e.g. "Tax Audit", "ROS", "RPGT / CKHT") rather than a broad module
  const taskCanon = canonicalizeTaskTypeToken(trimmed);
  if (KNOWN_TASK_TYPE_ALIASES[normalizeToken(trimmed)] || KNOWN_TASK_TYPE_ALIASES[taskCanon]) {
    if (!KNOWN_MODULE_CANONS.has(modCanon)) {
      return Boolean(targetTaskCanon) && taskCanon === targetTaskCanon;
    }
  }

  return false;
}

/**
 * Filters active Controlled Values so items tagged with a specific module (e.g. "Ad Hoc")
 * or Engagement / Task Type (e.g. "Tax Audit", "Ad Hoc - Tax Audit", "ROS") only appear
 * when the active job matches, while global/cross-job settings ("Global", "All", "All Jobs")
 * appear across modules (excluding unrelated statutory form statuses on Ad Hoc jobs).
 */
export function filterSettingsByModule(
  activeSettings: SettingValue[],
  targetModule?: string | null,
  targetTaskType?: string | null
): SettingValue[] {
  const targetModuleCanon = canonicalizeModuleToken(targetModule);
  const targetTaskCanon = canonicalizeTaskTypeToken(targetTaskType);
  if (!targetModuleCanon) return activeSettings;

  return activeSettings.filter((item) => {
    const rawMod = (item.module || '').trim();
    let scopeMatched = false;

    if (!rawMod) {
      scopeMatched = true;
    } else {
      // Preserve "RPGT / CKHT" while splitting multi-module lists like "Corporate, Individual" or "Ad Hoc; Form E"
      const parts = rawMod
        .split(/[,;|]/)
        .map((p) => p.trim())
        .filter(Boolean);
      scopeMatched =
        parts.length === 0 ||
        parts.some((part) => doesScopeTokenMatch(part, targetModuleCanon, targetTaskCanon));
    }

    if (!scopeMatched) return false;

    // On Ad Hoc jobs, keep global/All Jobs statuses clean by hiding statutory form-only statuses (e.g. Pending MITRS)
    if (targetModuleCanon === 'ad hoc') {
      const labelText = `${item.displayName || ''} ${item.code || ''}`;
      if (NON_ADHOC_STATUTORY_STATUS_REGEX.test(labelText)) {
        return false;
      }
    }

    return true;
  });
}

export interface GroupedSelectOptions {
  label: string;
  options: DynamicOption[];
}

const CLOSED_INACTIVE_STATUS_REGEX =
  /(completed|resigned|tax\s*file\s*deactivat(?:e|ed|ion)?|\bcomplete\b|\bclosed?\b|\binactive\b|\bcancel(?:led|ed)\b|\bwithdrawn\b|\bterminated\b|\bdeactivat(?:e|ed|ion)?\b|\bdormant\b|\barchived\b|\bvoid\b)/i;

const PENDING_WAITING_STATUS_REGEX = /(pending|waiting)/i;

function resolveExplicitJobStatusBucket(
  category?: string | null
): 'active' | 'pending' | 'closed' | null {
  const norm = normalizeToken(category);
  if (!norm) return null;
  if (
    norm === 'active & in progress' ||
    norm === 'active and in progress' ||
    norm === 'active'
  ) {
    return 'active';
  }
  if (norm === 'pending / waiting' || norm === 'pending waiting' || norm === 'pending') {
    return 'pending';
  }
  if (
    norm === 'closed / inactive' ||
    norm === 'closed inactive' ||
    norm === 'closed' ||
    norm === 'inactive'
  ) {
    return 'closed';
  }
  return null;
}

function classifyJobStatusBucket(label: string, code?: string): 'active' | 'pending' | 'closed' {
  const text = `${label || ''} ${code || ''}`.replace(/[_-]+/g, ' ');
  if (CLOSED_INACTIVE_STATUS_REGEX.test(text)) return 'closed';
  if (PENDING_WAITING_STATUS_REGEX.test(text)) return 'pending';
  return 'active';
}

function getNumericSortOrder(sortOrder: unknown): number {
  if (sortOrder === null || sortOrder === undefined || sortOrder === '') {
    return Number.MAX_SAFE_INTEGER;
  }
  const num = Number(sortOrder);
  return Number.isFinite(num) ? num : Number.MAX_SAFE_INTEGER;
}

/**
 * Builds `<optgroup>`-structured Overall Status dropdown options filtered by the job's
 * module & Engagement / Task Type, ordered by Controlled Value `sortOrder`, while always
 * preserving the job's currently saved status as a fallback so legacy records never break.
 * Reads `item.category` first when set on the Controlled Value, falling back to keyword
 * classification only for legacy records without an explicit `category`.
 */
export function buildGroupedJobStatusOptions(params: {
  activeSettings: SettingValue[];
  fallbackDefaults: readonly string[];
  currentValue?: string | null;
  targetModule?: string | null;
  targetTaskType?: string | null;
  ensureValues?: readonly string[];
  excludeValues?: readonly string[];
}): GroupedSelectOptions[] {
  const {
    activeSettings,
    fallbackDefaults,
    currentValue,
    targetModule,
    targetTaskType,
    ensureValues = [],
    excludeValues = [],
  } = params;

  const filteredSorted = [
    ...filterSettingsByModule(activeSettings, targetModule, targetTaskType),
  ].sort((a, b) => {
    const orderDiff = getNumericSortOrder(a.sortOrder) - getNumericSortOrder(b.sortOrder);
    if (orderDiff !== 0) return orderDiff;
    return (a.displayName || a.code || '').localeCompare(b.displayName || b.code || '');
  });

  // Index setting metadata (category, code & sortOrder) by normalized label/code for bucket classification
  const settingMetaByKey = new Map<string, SettingValue>();
  for (const s of [...filteredSorted, ...activeSettings]) {
    const dispKey = normalizeToken(s.displayName);
    const codeKey = normalizeToken(s.code);
    if (dispKey && !settingMetaByKey.has(dispKey)) settingMetaByKey.set(dispKey, s);
    if (codeKey && !settingMetaByKey.has(codeKey)) settingMetaByKey.set(codeKey, s);
  }

  const built = buildDynamicSelectOptions(filteredSorted, fallbackDefaults, currentValue);

  const cur = (currentValue || '').trim();
  const excludeSet = new Set(excludeValues.map((v) => v.trim().toLowerCase()));

  // Ensure required module statuses (e.g. Pending MITRS on Corporate) if not already present
  for (const reqVal of ensureValues) {
    const clean = reqVal.trim();
    if (!clean) continue;
    if (!built.some((o) => o.value.trim().toLowerCase() === clean.toLowerCase())) {
      const compIdx = built.findIndex((o) => o.value.trim().toLowerCase() === 'completed');
      const opt: DynamicOption = { value: clean, label: clean };
      if (compIdx >= 0) {
        built.splice(compIdx, 0, opt);
      } else {
        built.push(opt);
      }
    }
  }

  const finalOptions = built.filter((o) => {
    const lower = o.value.trim().toLowerCase();
    if (cur && o.value === cur) return true; // Always keep currently saved status selectable
    return !excludeSet.has(lower);
  });

  const activeBucket: DynamicOption[] = [];
  const pendingBucket: DynamicOption[] = [];
  const closedBucket: DynamicOption[] = [];
  const legacyBucket: DynamicOption[] = [];

  for (const opt of finalOptions) {
    if (opt.isLegacy) {
      legacyBucket.push(opt);
      continue;
    }
    const meta =
      settingMetaByKey.get(normalizeToken(opt.label)) ||
      settingMetaByKey.get(normalizeToken(opt.value));
    const bucket =
      resolveExplicitJobStatusBucket(meta?.category) ??
      classifyJobStatusBucket(opt.label, meta?.code);
    if (bucket === 'closed') {
      closedBucket.push(opt);
    } else if (bucket === 'pending') {
      pendingBucket.push(opt);
    } else {
      activeBucket.push(opt);
    }
  }

  const groups: GroupedSelectOptions[] = [];
  if (activeBucket.length > 0) {
    groups.push({ label: 'Active & In Progress', options: activeBucket });
  }
  if (pendingBucket.length > 0) {
    groups.push({ label: 'Pending / Waiting', options: pendingBucket });
  }
  if (closedBucket.length > 0) {
    groups.push({ label: 'Closed / Inactive', options: closedBucket });
  }
  if (legacyBucket.length > 0) {
    groups.push({ label: 'Current Saved Status', options: legacyBucket });
  }

  return groups;
}

/**
 * Builds dropdown options dynamically from active Firestore settings (falling back to
 * default options if the group hasn't been seeded yet).
 * Matches stored field values case-insensitively against both `item.displayName` and
 * `item.code` (including space/underscore/hyphen variants) without appending
 * `(Legacy / Inactive)` when a valid active setting matches.
 */
export function buildDynamicSelectOptions(
  activeSettings: SettingValue[],
  fallbackDefaults: readonly string[],
  currentValue?: string | null
): DynamicOption[] {
  const options: DynamicOption[] = [];
  const seenDisplay = new Set<string>();
  const lookupToIndex = new Map<string, number>();

  const registerLookupKeys = (rawValue: string, idx: number) => {
    const lower = rawValue.trim().toLowerCase();
    if (lower && !lookupToIndex.has(lower)) lookupToIndex.set(lower, idx);
    const norm = normalizeToken(rawValue);
    if (norm && !lookupToIndex.has(norm)) lookupToIndex.set(norm, idx);
  };

  if (activeSettings.length > 0) {
    for (const item of activeSettings) {
      const display = (item.displayName || '').trim();
      const code = (item.code || '').trim();
      const label = display || code;
      if (!label) continue;

      const dedupeKey = label.toLowerCase();
      let idx = seenDisplay.has(dedupeKey) ? lookupToIndex.get(dedupeKey) : undefined;
      if (idx === undefined) {
        seenDisplay.add(dedupeKey);
        idx = options.length;
        options.push({ value: label, label });
      }
      if (display) registerLookupKeys(display, idx);
      if (code) registerLookupKeys(code, idx);
    }
  } else {
    for (const val of fallbackDefaults) {
      const clean = (val || '').trim();
      if (!clean) continue;
      const dedupeKey = clean.toLowerCase();
      if (seenDisplay.has(dedupeKey)) continue;
      seenDisplay.add(dedupeKey);
      const idx = options.length;
      options.push({ value: clean, label: clean });
      registerLookupKeys(clean, idx);
    }
  }

  const cur = (currentValue || '').trim();
  if (cur) {
    const exactMatch = options.find((o) => o.value === cur);
    if (!exactMatch) {
      const matchedIdx =
        lookupToIndex.get(cur.toLowerCase()) ?? lookupToIndex.get(normalizeToken(cur));
      if (matchedIdx !== undefined) {
        // Bind matched option's value to the stored string so <select value={cur}> selects it
        // cleanly with the canonical label and without appending "(Legacy / Inactive)".
        options[matchedIdx] = {
          ...options[matchedIdx],
          value: cur,
        };
      } else {
        options.push({
          value: cur,
          label: `${cur} (Legacy / Inactive)`,
          isLegacy: true,
        });
      }
    }
  }

  return options;
}

function buildPreservingStatusOptions(
  activeSettings: SettingValue[],
  fallbackList: readonly string[],
  currentValue?: string | null
): DynamicOption[] {
  const options: DynamicOption[] = [];
  const seenDisplay = new Set<string>();
  const lookupToIndex = new Map<string, number>();

  const registerLookup = (rawValue: string, idx: number) => {
    const lower = rawValue.trim().toLowerCase();
    if (lower && !lookupToIndex.has(lower)) lookupToIndex.set(lower, idx);
    const norm = normalizeToken(rawValue);
    if (norm && !lookupToIndex.has(norm)) lookupToIndex.set(norm, idx);
  };

  const sortedActive = [...activeSettings].sort(
    (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)
  );

  if (sortedActive.length > 0) {
    for (const item of sortedActive) {
      const display = (item.displayName || '').trim();
      const code = (item.code || '').trim();
      const label = display || code;
      if (!label) continue;
      const dedupeKey = label.toLowerCase();
      let idx = seenDisplay.has(dedupeKey) ? lookupToIndex.get(dedupeKey) : undefined;
      if (idx === undefined) {
        seenDisplay.add(dedupeKey);
        idx = options.length;
        options.push({ value: label, label });
      }
      if (display) registerLookup(display, idx);
      if (code) registerLookup(code, idx);
    }
  } else {
    for (const val of fallbackList) {
      const clean = (val || '').trim();
      if (!clean) continue;
      const dedupeKey = clean.toLowerCase();
      if (seenDisplay.has(dedupeKey)) continue;
      seenDisplay.add(dedupeKey);
      const idx = options.length;
      options.push({ value: clean, label: clean });
      registerLookup(clean, idx);
    }
  }

  const cur = (currentValue || '').trim();
  if (cur) {
    const exact = options.find((o) => o.value === cur);
    if (!exact) {
      const matchedIdx =
        lookupToIndex.get(cur.toLowerCase()) ?? lookupToIndex.get(normalizeToken(cur));
      if (matchedIdx !== undefined) {
        options[matchedIdx] = { ...options[matchedIdx], value: cur };
      } else {
        options.push({ value: cur, label: cur });
      }
    }
  }

  return options;
}

/**
 * Builds Initial CP204 Status dropdown options strictly from Controlled Values group
 * `CP204 SUBMISSION STATUS` (NOT `CP204 STATUS`), sorted by `sortOrder`, with the
 * 9-item fallback list and preservation of any existing saved status.
 */
export function buildCp204SubmissionStatusOptions(
  getSettingsByGroup: (group: string) => SettingValue[],
  currentValue?: string | null
): DynamicOption[] {
  const activeItems = getSettingsByGroup('CP204 SUBMISSION STATUS');
  return buildPreservingStatusOptions(activeItems, CP204_SUBMISSION_STATUS_FALLBACK, currentValue);
}

/**
 * Builds CP204A Revision Submission Status dropdown options from Controlled Values group
 * `CP204A REVISIONS SUBMISSION STATUS` (falling back to `CP204 SUBMISSION STATUS` items +
 * `Reviewed - No Revision Required` + `Not Required`), preserving any existing saved status.
 */
export function buildCp204aRevisionStatusOptions(
  getSettingsByGroup: (group: string) => SettingValue[],
  currentValue?: string | null
): DynamicOption[] {
  const directItems = getSettingsByGroup('CP204A REVISIONS SUBMISSION STATUS');
  const singularItems =
    directItems.length > 0 ? directItems : getSettingsByGroup('CP204A REVISION SUBMISSION STATUS');

  if (singularItems.length > 0) {
    return buildPreservingStatusOptions(singularItems, [], currentValue);
  }

  const baseSubmissionItems = getSettingsByGroup('CP204 SUBMISSION STATUS');
  const baseLabels =
    baseSubmissionItems.length > 0
      ? [...baseSubmissionItems]
          .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
          .map((item) => (item.displayName || item.code || '').trim())
          .filter(Boolean)
      : [...CP204_SUBMISSION_STATUS_FALLBACK];

  const fallbackWithRevisionExtras = [
    ...baseLabels,
    'Reviewed - No Revision Required',
    'Not Required',
  ];
  return buildPreservingStatusOptions([], fallbackWithRevisionExtras, currentValue);
}

export interface StaffDropdownOption {
  value: string;
  label: string;
}

export interface StaffExistingRecords {
  clients?: Array<{ taxPic?: string }>;
  jobs?: Array<{ taxPic?: string; reviewer?: string }>;
  cp204Records?: Array<{
    pic?: string;
    reviewer?: string;
    revisions?: Array<{ pic?: string; reviewer?: string }>;
  }>;
  correspondenceRecords?: Array<{ pic?: string }>;
  workDoneRecords?: Array<{ pic?: string; reviewer?: string }>;
}

/**
 * Shared staff dropdown builder across all TPMS assignment dropdowns.
 * Strictly populates from:
 *  - `-` (blank)
 *  - Safe current-value fallback (only if the edited record currently holds an Inactive or legacy code,
 *    labeled `[CODE] (Inactive)` when matching an Inactive staff record)
 *  - `TO ASSIGN`
 *  - Active staff in `staffDirectory` (formatted `CODE — Name` when both exist)
 *
 * Inactive staff (e.g. AINA, KYC, TQL) and historical codes from other records are never shown
 * in assignment dropdowns.
 */
export function getStaffOptions(
  staffDirectory: StaffMember[],
  _existingRecords?: StaffExistingRecords,
  currentValues?: string | Array<string | undefined | null>
): StaffDropdownOption[] {
  const seenActiveValues = new Set<string>();
  const activeStaffOpts: StaffDropdownOption[] = [];
  const activeNameToStaff = new Map<string, { code: string; name: string }>();
  const inactiveTokens = new Set<string>();

  for (const s of staffDirectory) {
    const code = (s.staffId ?? '').trim();
    const name = (s.staffName ?? '').trim();

    if (!s.active) {
      if (code) inactiveTokens.add(code.toLowerCase());
      if (name) inactiveTokens.add(name.toLowerCase());
      if (code && name) {
        inactiveTokens.add(`${code} — ${name}`.toLowerCase());
        inactiveTokens.add(`${code} - ${name}`.toLowerCase());
      }
      continue;
    }

    const value = code || name;
    if (!value) continue;
    const key = value.toLowerCase();
    if (key === '-' || key === 'to assign' || seenActiveValues.has(key)) continue;
    seenActiveValues.add(key);

    const label =
      code && name && code.toLowerCase() !== name.toLowerCase()
        ? `${code} — ${name}`
        : value;
    activeStaffOpts.push({ value, label });

    if (name) {
      activeNameToStaff.set(name.toLowerCase(), { code, name });
    }
  }
  activeStaffOpts.sort((a, b) => a.label.localeCompare(b.label));

  // Safe Current-Value Fallback (scoped strictly to the record currently being edited)
  const fallbackOpts: StaffDropdownOption[] = [];
  const seenFallback = new Set<string>();
  const currentList =
    typeof currentValues === 'string'
      ? [currentValues]
      : Array.isArray(currentValues)
      ? currentValues
      : [];

  for (const raw of currentList) {
    const val = (raw ?? '').trim();
    if (!val) continue;
    const key = val.toLowerCase();
    if (key === '-' || key === 'to assign') continue;
    if (seenActiveValues.has(key) || seenFallback.has(key)) continue;

    seenFallback.add(key);

    const matchedActiveByName = activeNameToStaff.get(key);
    if (matchedActiveByName) {
      // Stored value is an active staff member's full name instead of staffId — preserve selectable value
      const label =
        matchedActiveByName.code &&
        matchedActiveByName.code.toLowerCase() !== key
          ? `${matchedActiveByName.code} — ${matchedActiveByName.name}`
          : val;
      fallbackOpts.push({ value: val, label });
      continue;
    }

    const isInactiveMatch =
      inactiveTokens.has(key) ||
      val
        .split(/\s*[—–-]\s*/)
        .map((p) => p.trim().toLowerCase())
        .some((p) => p && inactiveTokens.has(p));

    fallbackOpts.push({
      value: val,
      label: isInactiveMatch ? `${val} (Inactive)` : val,
    });
  }

  return [
    { value: '', label: '-' },
    ...fallbackOpts,
    { value: 'TO ASSIGN', label: 'TO ASSIGN' },
    ...activeStaffOpts,
  ];
}
