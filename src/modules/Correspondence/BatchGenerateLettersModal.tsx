import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Layers,
  Search,
  AlertTriangle,
  AlertCircle,
  CheckCircle2,
  Printer,
  Download,
  Save,
  Eye,
  EyeOff,
  CheckSquare,
  Square,
  RotateCcw,
  BookmarkPlus,
  Copy,
  Pencil,
  Trash2,
  Lock,
  Upload,
  Loader2,
} from 'lucide-react';
import {
  CLIENT_STATUS_OPTIONS,
  ClientCategory,
  ClientRecord,
  CORRESPONDENCE_ACTION_STATUSES,
  CorrespondenceActionStatus,
  Cp204Record,
  normalizeClientCategory,
  StaffMember,
  TaxJob,
} from '../../types/tpms';
import { useAuth } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import { extractFyeMonth, extractYaYear } from '../../lib/deadlineUtils';
import {
  exportBatchFormalTaxLettersPdf,
  FormalTaxLetterPayload,
  LETTER_CJK_FONT_STACK,
  LETTER_FONT_FAMILY_OPTIONS,
  LETTER_FONT_SIZE_OPTIONS,
  LETTER_SPACING_OPTIONS,
  LetterFontFamily,
  LetterFontSizePt,
  LetterSpacingPreset,
  LetterheadPagesMode,
  loadLetterTypographyPreference,
  parseLetterheadCustomPages,
  printBatchFormalTaxLetters,
  resolveLetterFontMeta,
  resolveLetterFontSizePt,
  resolveLetterSpacingPreset,
  saveLetterTypographyPreference,
  shouldRenderLetterheadOnPage,
  splitLetterBodyIntoPageSections,
  stripLetterFormattingTags,
} from '../../lib/exportUtils';
import {
  isExcludedComplianceClientStatus,
  normalizeClientIdKey,
} from '../../lib/jobUtils';
import { showToast } from '../../lib/toast';
import { generateNextSequentialId } from '../CP204/cp204Utils';
import {
  buildSuggestedLetterRefNo,
  clampLetterheadLogoHeightPx,
  cleanStrayMarkdownAsterisks,
  extractRawTemplateForCloning,
  extractTextFromLocalLetterFile,
  findLetterTemplateByKey,
  FirmLetterheadConfig,
  formatClientFyeDisplay,
  formatLetterDateOrTodayDDMMYYYY,
  getEffectiveLetterheadLogoSrc,
  isBuiltInLetterTemplateKey,
  LETTER_PAGE_BREAK_MARKER,
  LETTER_PLACEHOLDER_TOKENS,
  LETTER_TEMPLATE_CATEGORIES,
  LETTER_TEMPLATES,
  replaceLetterPlaceholdersInText,
  sanitizeLetterheadWebsite,
  SavedCustomLetterTemplate,
  scoreCp204RecordCompleteness,
} from './letterTemplates';
import { LetterheadControlBar, LetterheadLogoImage } from './LetterheadControlBar';
import {
  FormattedLetterBodyPreview,
  RichLetterBodyEditor,
  RichLetterBodyEditorHandle,
} from './GenerateLetterModal';

interface BatchGenerateLettersModalProps {
  open: boolean;
  onClose: () => void;
}

const TEMPLATE_GROUPS = [
  'CP204 & Compliance',
  'LHDN Audit & Appeal',
  'Client Engagement & Handover',
] as const;

const FYE_MONTH_OPTIONS = [
  { value: '01', monthNum: 1, label: '01 — Jan' },
  { value: '02', monthNum: 2, label: '02 — Feb' },
  { value: '03', monthNum: 3, label: '03 — Mar' },
  { value: '04', monthNum: 4, label: '04 — Apr' },
  { value: '05', monthNum: 5, label: '05 — May' },
  { value: '06', monthNum: 6, label: '06 — Jun' },
  { value: '07', monthNum: 7, label: '07 — Jul' },
  { value: '08', monthNum: 8, label: '08 — Aug' },
  { value: '09', monthNum: 9, label: '09 — Sep' },
  { value: '10', monthNum: 10, label: '10 — Oct' },
  { value: '11', monthNum: 11, label: '11 — Nov' },
  { value: '12', monthNum: 12, label: '12 — Dec' },
] as const;

const ENTITY_TYPE_OPTIONS: ClientCategory[] = [
  'Corporate',
  'Individual',
  'Partnership',
  'Society',
  'Other',
];

const DEFAULT_STATUS_FILTER = 'active_reappoint';
const BLANK_PIC_FILTER = '__BLANK_PIC__';
const TO_ASSIGN_PIC_FILTER = 'TO ASSIGN';

function normalizeStatusKey(raw?: string | null): string {
  return (raw || 'Active')
    .trim()
    .toLowerCase()
    .replace(/[-–—_]+/g, ' ')
    .replace(/\s+/g, ' ');
}

function normalizePicToken(raw?: string | null): string {
  return (raw || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function isBlankPicToken(norm: string): boolean {
  return !norm || norm === '-' || norm === '—';
}

function isToAssignPicToken(norm: string): boolean {
  return norm === 'to assign';
}

function parseFiniteOrderValue(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const parsed = Number(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

interface BatchPicDropdownOption {
  value: string;
  label: string;
}

const MAX_LOCAL_TEMPLATE_FILE_BYTES = 5 * 1024 * 1024;

const BATCH_CUSTOM_STARTER_BODY = [
  'Dear Sir / Madam,',
  '',
  'We refer to our monthly tax compliance reminder for {{clientName}} (Client ID: {{clientId}} | TIN: {{tin}} | FYE: {{fye}} | YA {{ya}}).',
  '',
  'Kindly review and revert with the required information at your earliest convenience.',
  '',
  'Issued on {{date}}. Please contact {{pic}} should you require any assistance.',
  '',
  'Yours faithfully,',
  'Tax Compliance Practice',
  'Person-in-Charge: {{pic}}',
].join('\n');

const inputCls =
  'w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700 disabled:bg-slate-50 disabled:text-slate-500';
const labelCls = 'block text-[11px] font-medium text-slate-600 mb-1';

const SKIPPED_STATUS_REGEX =
  /\b(deceased|inactive|resigned|dormant|strike[\s-]*off|struck[\s-]*off|winding[\s-]*up|wound[\s-]*up|terminated|closed|cease[d]?)\b/i;

function getSkippedClientReason(client: ClientRecord): string | null {
  const status = (client.clientStatus || '').trim();
  if (isExcludedComplianceClientStatus(status) || SKIPPED_STATUS_REGEX.test(status)) {
    return status || 'Inactive';
  }
  return null;
}

interface PreparedBatchLetter {
  client: ClientRecord;
  matchedJob: TaxJob | null;
  matchedCp204: Cp204Record | null;
  pic: string;
  refNo: string;
  rendered: {
    recipientName: string;
    recipientAddress: string;
    subject: string;
    body: string;
  };
  payload: FormalTaxLetterPayload;
}

export const BatchGenerateLettersModal: React.FC<BatchGenerateLettersModalProps> = ({
  open,
  onClose,
}) => {
  const { isReadOnly, isManagerOrAdmin } = useAuth();
  const canManageTemplates = isManagerOrAdmin;
  const {
    staff,
    settings,
    clients,
    jobs,
    cp204Records,
    correspondenceRecords,
    customLetterTemplates,
    saveSharedCustomLetterTemplate,
    deleteSharedCustomLetterTemplate,
    firmLetterhead,
    saveCorrespondence,
  } = useData();

  // Step 1: Template & batch metadata
  const customTemplates = customLetterTemplates;
  const [templateKey, setTemplateKey] = useState<string>('cp204_initial_reminder');
  const [savingTemplate, setSavingTemplate] = useState<boolean>(false);
  const [ya, setYa] = useState<string>(() => String(new Date().getFullYear()));
  const [periodLabel, setPeriodLabel] = useState<string>('');
  const [letterDate, setLetterDate] = useState<string>(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [commonRemarks, setCommonRemarks] = useState<string>('');
  const [includeRemarksInBody, setIncludeRemarksInBody] = useState<boolean>(false);
  const [includeReference, setIncludeReference] = useState<boolean>(true);
  const [includeSubject, setIncludeSubject] = useState<boolean>(true);
  const [bodyOnly, setBodyOnly] = useState<boolean>(false);
  const [includeLetterhead, setIncludeLetterhead] = useState<boolean>(true);
  const [letterheadPagesMode, setLetterheadPagesMode] = useState<LetterheadPagesMode>('first');
  const [letterheadCustomPages, setLetterheadCustomPages] = useState<string>('1, 2');
  const [letterheadConfig, setLetterheadConfig] = useState<FirmLetterheadConfig>(
    () => ({ ...firmLetterhead })
  );
  const [letterFontFamily, setLetterFontFamily] = useState<LetterFontFamily>(
    () => loadLetterTypographyPreference().fontFamily
  );
  const [letterFontSizePt, setLetterFontSizePt] = useState<LetterFontSizePt>(
    () => loadLetterTypographyPreference().fontSizePt
  );
  const [letterSpacing, setLetterSpacing] = useState<LetterSpacingPreset>(
    () => loadLetterTypographyPreference().spacingPreset
  );
  const [pinSignOffToBottom, setPinSignOffToBottom] = useState<boolean>(false);
  const [previewLogoError, setPreviewLogoError] = useState<boolean>(false);

  useEffect(() => {
    setLetterheadConfig({ ...firmLetterhead });
    setPreviewLogoError(false);
  }, [firmLetterhead]);

  // Inline custom template create / import / clone / edit / delete state
  const [templateEditorOpen, setTemplateEditorOpen] = useState<boolean>(false);
  const [editingCustomTemplateId, setEditingCustomTemplateId] = useState<string | null>(null);
  const [templateEditorOriginNote, setTemplateEditorOriginNote] = useState<string>('');
  const [tplDraftName, setTplDraftName] = useState<string>('');
  const [tplDraftGroup, setTplDraftGroup] = useState<string>('Custom / General');
  const [tplDraftDescription, setTplDraftDescription] = useState<string>('');
  const [tplDraftSubject, setTplDraftSubject] = useState<string>('');
  const [tplDraftBody, setTplDraftBody] = useState<string>('');
  const [tplEditorError, setTplEditorError] = useState<string | null>(null);
  const [readingTemplateFile, setReadingTemplateFile] = useState<boolean>(false);
  const [confirmDeleteTemplateId, setConfirmDeleteTemplateId] = useState<string | null>(null);

  const localTemplateFileInputRef = useRef<HTMLInputElement | null>(null);
  const tplBodyEditorRef = useRef<RichLetterBodyEditorHandle | null>(null);

  const handleBatchFontFamilyChange = (nextFamily: LetterFontFamily) => {
    setLetterFontFamily(nextFamily);
    saveLetterTypographyPreference(nextFamily, letterFontSizePt, letterSpacing);
  };

  const handleBatchFontSizePtChange = (nextSize: LetterFontSizePt) => {
    setLetterFontSizePt(nextSize);
    saveLetterTypographyPreference(letterFontFamily, nextSize, letterSpacing);
  };

  const handleBatchSpacingChange = (nextSpacing: LetterSpacingPreset) => {
    const resolved = resolveLetterSpacingPreset(nextSpacing);
    setLetterSpacing(resolved);
    saveLetterTypographyPreference(letterFontFamily, letterFontSizePt, resolved);
  };

  // Step 2: Checklist filters & selection
  const [clientSearch, setClientSearch] = useState<string>('');
  const [fyeMonthFilter, setFyeMonthFilter] = useState<string>('');
  const [entityTypeFilter, setEntityTypeFilter] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>(DEFAULT_STATUS_FILTER);
  const [picFilter, setPicFilter] = useState<string>('');
  const [selectedClientKeys, setSelectedClientKeys] = useState<Set<string>>(() => new Set());

  // Step 3: Preview & Output options
  const [showSamplePreview, setShowSamplePreview] = useState<boolean>(false);
  const [sampleClientKey, setSampleClientKey] = useState<string>('');
  const [actionStatus, setActionStatus] = useState<CorrespondenceActionStatus>('Completed');
  const [loggingProgress, setLoggingProgress] = useState<{ current: number; total: number } | null>(
    null
  );
  const [loggedBatchKey, setLoggedBatchKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTemplateKey((prev) =>
      findLetterTemplateByKey(prev, customLetterTemplates) ? prev : LETTER_TEMPLATES[0].key
    );
    setError(null);
    setLoggingProgress(null);
    setLoggedBatchKey(null);
    setShowSamplePreview(false);
    setSelectedClientKeys(new Set());
    setClientSearch('');
    setFyeMonthFilter('');
    setEntityTypeFilter('');
    setStatusFilter(DEFAULT_STATUS_FILTER);
    setPicFilter('');
    setLetterDate(new Date().toISOString().slice(0, 10));
    setYa(String(new Date().getFullYear()));
    setPeriodLabel('');
    setCommonRemarks('');
    setIncludeRemarksInBody(false);
    setIncludeReference(true);
    setIncludeSubject(true);
    setBodyOnly(false);
    setIncludeLetterhead(true);
    setLetterheadPagesMode('first');
    setLetterheadCustomPages('1, 2');
    setLetterheadConfig(firmLetterhead);
    const savedTypography = loadLetterTypographyPreference();
    setLetterFontFamily(savedTypography.fontFamily);
    setLetterFontSizePt(savedTypography.fontSizePt);
    setLetterSpacing(savedTypography.spacingPreset);
    setPinSignOffToBottom(false);
    setPreviewLogoError(false);
    setActionStatus('Completed');
    setTemplateEditorOpen(false);
    setEditingCustomTemplateId(null);
    setTemplateEditorOriginNote('');
    setTplEditorError(null);
    setConfirmDeleteTemplateId(null);
  }, [open, isReadOnly]);

  // Precompute in-memory client lookup maps (zero extra Firestore queries)
  const {
    clientCp204Map,
    clientPriorCp204Map,
    clientFallbackCpFyeMap,
    clientJobMap,
    picOptions,
    picMatchTokensMap,
    statusOptions,
  } = useMemo(() => {
    const cpMap = new Map<string, Cp204Record>();
    const priorCpMap = new Map<string, Cp204Record>();
    const fallbackCpFyeMap = new Map<string, string>();
    const jobMap = new Map<string, TaxJob>();
    const seenStatusKeys = new Set<string>();
    const allStatuses: string[] = [];
    const targetYa = ya.trim();
    const targetYaNum = extractYaYear(targetYa);
    const priorYaNum = targetYaNum !== null ? targetYaNum - 1 : null;

    const addStatusOption = (raw?: string | null) => {
      const label = (raw || '').trim();
      if (!label) return;
      const norm = normalizeStatusKey(label);
      if (seenStatusKeys.has(norm)) return;
      seenStatusKeys.add(norm);
      allStatuses.push(label);
    };

    for (const st of CLIENT_STATUS_OPTIONS) {
      addStatusOption(st);
    }

    for (const c of clients) {
      if (c.clientStatus?.trim()) addStatusOption(c.clientStatus);
    }

    for (const j of jobs) {
      const norm = normalizeClientIdKey(j.clientId);
      if (!norm) continue;

      const existing = jobMap.get(norm);
      const jYaStr = String((j.ya as string | number | undefined) ?? '').trim();
      const existingYaStr = String((existing?.ya as string | number | undefined) ?? '').trim();
      const isExactYa = Boolean(targetYa && jYaStr === targetYa);
      const existingIsExactYa = Boolean(targetYa && existingYaStr === targetYa);
      if (!existing || (isExactYa && !existingIsExactYa)) {
        jobMap.set(norm, j);
      }
    }

    for (const cp of cp204Records) {
      const norm = normalizeClientIdKey(cp.clientId);
      if (!norm) continue;
      if (cp.fye?.trim() && !fallbackCpFyeMap.has(norm)) {
        fallbackCpFyeMap.set(norm, cp.fye.trim());
      }
      const cpYaStr = String((cp.ya as string | number | undefined) ?? '').trim();
      const cpYaNum = extractYaYear(cpYaStr);
      const isExactYa =
        (targetYaNum !== null &&
          (cpYaNum === targetYaNum || cpYaStr === String(targetYaNum))) ||
        Boolean(targetYa && cpYaStr.toLowerCase() === targetYa.toLowerCase());
      if (isExactYa) {
        const existing = cpMap.get(norm) ?? null;
        if (!existing || scoreCp204RecordCompleteness(cp) > scoreCp204RecordCompleteness(existing)) {
          cpMap.set(norm, cp);
        }
      }
      const isPriorYa =
        priorYaNum !== null && (cpYaNum === priorYaNum || cpYaStr === String(priorYaNum));
      if (isPriorYa) {
        const existingPrior = priorCpMap.get(norm) ?? null;
        if (
          !existingPrior ||
          scoreCp204RecordCompleteness(cp) > scoreCp204RecordCompleteness(existingPrior)
        ) {
          priorCpMap.set(norm, cp);
        }
      }
    }

    // Collect effective PIC values present across clients (preserving encounter order)
    const observedClientPicTokens = new Set<string>();
    const observedClientPicsRaw: string[] = [];
    const seenObservedRaw = new Set<string>();
    for (const c of clients) {
      const norm = normalizeClientIdKey(c.clientId);
      const normDocId = normalizeClientIdKey(c.id);
      const matchedJob = jobMap.get(norm) ?? jobMap.get(normDocId);
      const effectivePic = (c.taxPic || '').trim() || (matchedJob?.taxPic || '').trim();
      const normPic = normalizePicToken(effectivePic);
      if (!isBlankPicToken(normPic)) {
        observedClientPicTokens.add(normPic);
        if (!seenObservedRaw.has(normPic)) {
          seenObservedRaw.add(normPic);
          observedClientPicsRaw.push(effectivePic);
        }
      }
    }

    // Capture any explicit sortOrder configured in settings for Staff / Tax PIC groups
    const settingPicOrderMap = new Map<string, number>();
    for (const setting of settings) {
      const normGrp = (setting.group || '').trim().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').toUpperCase();
      if (
        normGrp === 'TAX PIC' ||
        normGrp === 'PIC' ||
        normGrp === 'STAFF' ||
        normGrp === 'STAFF PIC'
      ) {
        const ord = parseFiniteOrderValue(setting.sortOrder);
        if (ord === null) continue;
        const codeTok = normalizePicToken(setting.code);
        const nameTok = normalizePicToken(setting.displayName);
        if (codeTok && !settingPicOrderMap.has(codeTok)) settingPicOrderMap.set(codeTok, ord);
        if (nameTok && !settingPicOrderMap.has(nameTok)) settingPicOrderMap.set(nameTok, ord);
      }
    }

    // Order staff PICs using configured displayOrder / sortOrder (or preserving DataContext staff array order)
    type IndexedStaff = {
      member: StaffMember;
      index: number;
      explicitOrder: number | null;
      value: string;
      label: string;
      tokens: Set<string>;
    };

    const buildStaffEntry = (member: StaffMember, index: number): IndexedStaff | null => {
      const code = (member.staffId || '').trim();
      const name = (member.staffName || '').trim();
      const value = code || name;
      const normValue = normalizePicToken(value);
      if (isBlankPicToken(normValue) || isToAssignPicToken(normValue)) return null;

      const withOrder = member as StaffMember & {
        displayOrder?: unknown;
        sortOrder?: unknown;
      };
      const codeTok = normalizePicToken(code);
      const nameTok = normalizePicToken(name);
      let explicitOrder = parseFiniteOrderValue(withOrder.displayOrder);
      if (explicitOrder === null) {
        explicitOrder = parseFiniteOrderValue(withOrder.sortOrder);
      }
      if (explicitOrder === null && codeTok) {
        const fromCode = settingPicOrderMap.get(codeTok);
        if (fromCode !== undefined) explicitOrder = fromCode;
      }
      if (explicitOrder === null && nameTok) {
        const fromName = settingPicOrderMap.get(nameTok);
        if (fromName !== undefined) explicitOrder = fromName;
      }

      const label =
        code && name && code.toLowerCase() !== name.toLowerCase()
          ? `${code} — ${name}`
          : value;

      const tokens = new Set<string>();
      if (codeTok) tokens.add(codeTok);
      if (nameTok) tokens.add(nameTok);
      if (code && name) {
        tokens.add(normalizePicToken(`${code} — ${name}`));
        tokens.add(normalizePicToken(`${code} - ${name}`));
      }

      return {
        member,
        index,
        explicitOrder,
        value,
        label,
        tokens,
      };
    };

    const compareConfiguredOrder = (a: IndexedStaff, b: IndexedStaff): number => {
      if (a.explicitOrder !== null && b.explicitOrder !== null) {
        if (a.explicitOrder !== b.explicitOrder) return a.explicitOrder - b.explicitOrder;
        return a.index - b.index;
      }
      if (a.explicitOrder !== null) return -1;
      if (b.explicitOrder !== null) return 1;
      return a.index - b.index;
    };

    const activeStaffEntries: IndexedStaff[] = [];
    const inactiveStaffEntries: IndexedStaff[] = [];
    staff.forEach((member, idx) => {
      const entry = buildStaffEntry(member, idx);
      if (!entry) return;
      if (member.active !== false) {
        activeStaffEntries.push(entry);
      } else {
        inactiveStaffEntries.push(entry);
      }
    });

    activeStaffEntries.sort(compareConfiguredOrder);
    inactiveStaffEntries.sort(compareConfiguredOrder);

    const orderedPicOptions: BatchPicDropdownOption[] = [];
    const matchTokensMap = new Map<string, Set<string>>();
    const coveredTokens = new Set<string>();
    const seenOptionValues = new Set<string>();

    const registerStaffOption = (entry: IndexedStaff, suffix = '') => {
      const normVal = normalizePicToken(entry.value);
      if (seenOptionValues.has(normVal)) return;
      seenOptionValues.add(normVal);
      orderedPicOptions.push({
        value: entry.value,
        label: suffix ? `${entry.label} ${suffix}` : entry.label,
      });
      matchTokensMap.set(entry.value, entry.tokens);
      entry.tokens.forEach((t) => coveredTokens.add(t));
    };

    // 1. Active staff in configured Staff Settings / DataContext order
    for (const entry of activeStaffEntries) {
      registerStaffOption(entry);
    }

    // 2. Inactive staff (in configured order) only if assigned to at least one client
    for (const entry of inactiveStaffEntries) {
      const hasAssignedClient = Array.from(entry.tokens).some((t) =>
        observedClientPicTokens.has(t)
      );
      if (hasAssignedClient) {
        registerStaffOption(entry, '(Inactive)');
      }
    }

    // 3. Any remaining unlisted legacy PIC codes found on clients (excluding TO ASSIGN & blank)
    for (const rawPic of observedClientPicsRaw) {
      const normPic = normalizePicToken(rawPic);
      if (
        isBlankPicToken(normPic) ||
        isToAssignPicToken(normPic) ||
        coveredTokens.has(normPic) ||
        seenOptionValues.has(normPic)
      ) {
        continue;
      }
      seenOptionValues.add(normPic);
      coveredTokens.add(normPic);
      orderedPicOptions.push({ value: rawPic, label: rawPic });
      matchTokensMap.set(rawPic, new Set([normPic]));
    }

    // 4. Place "TO ASSIGN" and Blank / Unassigned PIC options at the very end of the list
    orderedPicOptions.push({ value: TO_ASSIGN_PIC_FILTER, label: 'TO ASSIGN' });
    matchTokensMap.set(TO_ASSIGN_PIC_FILTER, new Set(['to assign']));
    orderedPicOptions.push({ value: BLANK_PIC_FILTER, label: '(Blank / Unassigned)' });

    return {
      clientCp204Map: cpMap,
      clientPriorCp204Map: priorCpMap,
      clientFallbackCpFyeMap: fallbackCpFyeMap,
      clientJobMap: jobMap,
      picOptions: orderedPicOptions,
      picMatchTokensMap: matchTokensMap,
      statusOptions: allStatuses,
    };
  }, [staff, settings, clients, jobs, cp204Records, ya]);

  const sortedClients = useMemo(() => {
    return [...clients].sort((a, b) =>
      (a.clientName || '').localeCompare(b.clientName || '', undefined, { sensitivity: 'base' })
    );
  }, [clients]);

  const filteredClients = useMemo(() => {
    const q = clientSearch.trim().toLowerCase();
    const targetFyeMonth = fyeMonthFilter ? Number(fyeMonthFilter) : null;
    const targetStatusKey =
      statusFilter !== DEFAULT_STATUS_FILTER && statusFilter !== 'all'
        ? normalizeStatusKey(statusFilter)
        : null;
    const picFilterTokens = picFilter ? picMatchTokensMap.get(picFilter) : undefined;
    const normPicFilter = normalizePicToken(picFilter);

    return sortedClients.filter((c) => {
      const skippedReason = getSkippedClientReason(c);

      if (statusFilter === DEFAULT_STATUS_FILTER) {
        if (skippedReason) return false;
      } else if (targetStatusKey) {
        if (normalizeStatusKey(c.clientStatus) !== targetStatusKey) return false;
      }

      if (entityTypeFilter) {
        if (normalizeClientCategory(c.category) !== entityTypeFilter) return false;
      }

      const norm = normalizeClientIdKey(c.clientId);
      const normDocId = normalizeClientIdKey(c.id);
      const matchedJob = clientJobMap.get(norm) ?? clientJobMap.get(normDocId);
      const matchedCp = clientCp204Map.get(norm) ?? clientCp204Map.get(normDocId);
      const fallbackCpFye = clientFallbackCpFyeMap.get(norm) ?? clientFallbackCpFyeMap.get(normDocId);

      if (targetFyeMonth) {
        const m = extractFyeMonth(c.fye || matchedCp?.fye || fallbackCpFye || matchedJob?.fye);
        if (m !== targetFyeMonth) return false;
      }

      if (picFilter) {
        const effectivePic = (c.taxPic || '').trim() || (matchedJob?.taxPic || '').trim();
        const normEffectivePic = normalizePicToken(effectivePic);
        if (picFilter === BLANK_PIC_FILTER) {
          if (!isBlankPicToken(normEffectivePic)) return false;
        } else if (isToAssignPicToken(normPicFilter)) {
          if (!isToAssignPicToken(normEffectivePic)) return false;
        } else {
          const matchesEffective = picFilterTokens
            ? picFilterTokens.has(normEffectivePic)
            : normEffectivePic === normPicFilter;
          if (!matchesEffective) return false;
        }
      }

      if (q) {
        const hay = [
          c.clientName,
          c.clientId,
          c.tin,
          c.eNumber,
          c.companyNo,
          c.taxPic,
          matchedJob?.taxPic,
          c.clientStatus,
          normalizeClientCategory(c.category),
          c.fye,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });
  }, [
    sortedClients,
    clientSearch,
    fyeMonthFilter,
    entityTypeFilter,
    statusFilter,
    picFilter,
    picMatchTokensMap,
    clientJobMap,
    clientCp204Map,
    clientFallbackCpFyeMap,
  ]);

  const { filteredEligibleClients, filteredSkippedCount, filteredSelectedCount } = useMemo(() => {
    const eligible: ClientRecord[] = [];
    let skipped = 0;
    let selectedInView = 0;
    for (const c of filteredClients) {
      if (getSkippedClientReason(c)) {
        skipped += 1;
      } else {
        eligible.push(c);
        if (selectedClientKeys.has(c.id || c.clientId)) {
          selectedInView += 1;
        }
      }
    }
    return {
      filteredEligibleClients: eligible,
      filteredSkippedCount: skipped,
      filteredSelectedCount: selectedInView,
    };
  }, [filteredClients, selectedClientKeys]);

  const activeTemplate = useMemo(
    () => findLetterTemplateByKey(templateKey, customTemplates) || LETTER_TEMPLATES[0],
    [templateKey, customTemplates]
  );

  const activeCustomTemplate = useMemo(
    () => customTemplates.find((t) => t.id === activeTemplate.key) || null,
    [customTemplates, activeTemplate.key]
  );

  const isSelectedBuiltIn = isBuiltInLetterTemplateKey(activeTemplate.key);

  // Build auto-filled letters for all currently selected eligible clients
  const preparedLetters = useMemo<PreparedBatchLetter[]>(() => {
    if (selectedClientKeys.size === 0) return [];
    const list: PreparedBatchLetter[] = [];
    for (const client of sortedClients) {
      const key = client.id || client.clientId;
      if (!selectedClientKeys.has(key)) continue;
      if (getSkippedClientReason(client)) continue;

      const norm = normalizeClientIdKey(client.clientId);
      const normDocId = normalizeClientIdKey(client.id);
      const matchedJob = clientJobMap.get(norm) ?? clientJobMap.get(normDocId) ?? null;
      const matchedCp204 = clientCp204Map.get(norm) ?? clientCp204Map.get(normDocId) ?? null;
      const matchedPriorCp204 =
        clientPriorCp204Map.get(norm) ?? clientPriorCp204Map.get(normDocId) ?? null;
      const fallbackCpFye =
        clientFallbackCpFyeMap.get(norm) ?? clientFallbackCpFyeMap.get(normDocId);
      const resolvedPic = (client.taxPic || matchedJob?.taxPic || '').trim();
      const refNo = includeReference
        ? buildSuggestedLetterRefNo(activeTemplate.key, client.clientId, letterDate)
        : '';

      const placeholderValues = {
        client,
        fallbackFye: matchedCp204?.fye || matchedPriorCp204?.fye || fallbackCpFye || matchedJob?.fye,
        ya: ya.trim(),
        letterDateIso: letterDate,
        pic: resolvedPic,
        cp204Record: matchedCp204,
        priorCp204Record: matchedPriorCp204,
        cp204Records,
      };
      const resolvedCommonRemarks =
        includeRemarksInBody && commonRemarks.trim()
          ? replaceLetterPlaceholdersInText(commonRemarks.trim(), placeholderValues)
          : undefined;

      const rendered = activeTemplate.build({
        client,
        job: matchedJob,
        cp204Record: matchedCp204,
        priorCp204Record: matchedPriorCp204,
        cp204Records,
        ya: ya.trim(),
        pic: resolvedPic,
        letterDateIso: letterDate,
        referenceNo: refNo,
        periodLabel: periodLabel.trim() || undefined,
        commonRemarks: resolvedCommonRemarks,
      });

      const resolvedRecipientName = replaceLetterPlaceholdersInText(
        rendered.recipientName,
        placeholderValues
      );
      const rawSubject = includeSubject ? rendered.subject : '';
      const resolvedSubject = rawSubject.trim()
        ? cleanStrayMarkdownAsterisks(
            replaceLetterPlaceholdersInText(rawSubject, placeholderValues),
            'plain'
          ).trim()
        : '';
      const resolvedBody = cleanStrayMarkdownAsterisks(
        replaceLetterPlaceholdersInText(rendered.body, placeholderValues),
        'body'
      );
      const finalRendered = {
        ...rendered,
        recipientName: resolvedRecipientName,
        subject: resolvedSubject,
        body: resolvedBody,
      };

      const payload: FormalTaxLetterPayload = {
        referenceNo: refNo,
        includeReference,
        letterDateLabel: formatLetterDateOrTodayDDMMYYYY(letterDate),
        clientName: client.clientName,
        clientId: client.clientId,
        tin: client.tin || '',
        companyNo: client.companyNo || '',
        fye: formatClientFyeDisplay(
          client.fye || matchedCp204?.fye || matchedPriorCp204?.fye || fallbackCpFye || matchedJob?.fye
        ),
        ya: ya.trim() || '-',
        pic: resolvedPic,
        templateName: activeTemplate.shortLabel || activeTemplate.name,
        recipientName: finalRendered.recipientName,
        recipientAddress: finalRendered.recipientAddress,
        subject: finalRendered.subject,
        body: finalRendered.body,
        includeLetterhead: bodyOnly ? false : includeLetterhead,
        letterheadPagesMode: !bodyOnly && includeLetterhead ? letterheadPagesMode : 'first',
        letterheadCustomPages:
          !bodyOnly && includeLetterhead && letterheadPagesMode === 'custom'
            ? letterheadCustomPages
            : undefined,
        bodyOnly,
        letterhead: letterheadConfig,
        fontFamily: letterFontFamily,
        fontSizePt: letterFontSizePt,
        letterSpacing,
        pinSignOffToBottom,
      };

      list.push({
        client,
        matchedJob,
        matchedCp204,
        pic: resolvedPic,
        refNo,
        rendered: finalRendered,
        payload,
      });
    }
    return list;
  }, [
    selectedClientKeys,
    sortedClients,
    clientJobMap,
    clientCp204Map,
    clientPriorCp204Map,
    clientFallbackCpFyeMap,
    cp204Records,
    activeTemplate,
    letterDate,
    ya,
    periodLabel,
    commonRemarks,
    includeRemarksInBody,
    includeReference,
    includeSubject,
    bodyOnly,
    includeLetterhead,
    letterheadPagesMode,
    letterheadCustomPages,
    letterheadConfig,
    letterFontFamily,
    letterFontSizePt,
    letterSpacing,
    pinSignOffToBottom,
  ]);

  // Signature to guard against accidental duplicate register logging for the exact same batch
  const currentBatchSignature = useMemo(() => {
    const ids = preparedLetters.map((p) => p.client.clientId).join(',');
    return `${activeTemplate.key}|${ya}|${periodLabel}|${letterDate}|${ids}`;
  }, [activeTemplate.key, ya, periodLabel, letterDate, preparedLetters]);

  const alreadyLoggedThisBatch = loggedBatchKey === currentBatchSignature && preparedLetters.length > 0;

  const activeSampleLetter = useMemo(() => {
    if (preparedLetters.length === 0) return null;
    if (sampleClientKey) {
      const found = preparedLetters.find(
        (p) => (p.client.id || p.client.clientId) === sampleClientKey
      );
      if (found) return found;
    }
    return preparedLetters[0];
  }, [preparedLetters, sampleClientKey]);

  if (!open) return null;

  const isBusy = loggingProgress !== null || savingTemplate;

  const openNewBatchCustomTemplate = () => {
    if (!canManageTemplates) return;
    setConfirmDeleteTemplateId(null);
    setTplEditorError(null);
    setEditingCustomTemplateId(null);
    setTplDraftName('');
    setTplDraftGroup('Custom / General');
    setTplDraftDescription('Shared monthly batch letter template.');
    setTplDraftSubject('MONTHLY TAX REMINDER — {{clientName}} (YA {{ya}})');
    setTplDraftBody(BATCH_CUSTOM_STARTER_BODY);
    setTemplateEditorOriginNote(
      'Create a shared custom template or import a local .txt / .md / .docx file. Placeholders like {{clientName}}, {{tin}}, {{eNumber}}, {{fye}}, {{ya}}, {{date}}, {{pic}} and ---PAGE BREAK--- auto-fill per client.'
    );
    setTemplateEditorOpen(true);
  };

  const openCloneBuiltInTemplate = () => {
    if (!canManageTemplates) return;
    setConfirmDeleteTemplateId(null);
    setTplEditorError(null);
    setEditingCustomTemplateId(null);
    const cloned = extractRawTemplateForCloning(activeTemplate);
    setTplDraftName(cloned.name);
    setTplDraftGroup(activeTemplate.group || 'Custom / General');
    setTplDraftDescription(cloned.description);
    setTplDraftSubject(cloned.subject);
    setTplDraftBody(cloned.body);
    setTemplateEditorOriginNote(
      `Cloned from read-only standard template "${activeTemplate.shortLabel}". Saving creates a new shared custom template.`
    );
    setTemplateEditorOpen(true);
  };

  const openEditCustomTemplate = (tpl: SavedCustomLetterTemplate) => {
    if (!canManageTemplates) return;
    setConfirmDeleteTemplateId(null);
    setTplEditorError(null);
    setEditingCustomTemplateId(tpl.id);
    setTplDraftName(tpl.name);
    setTplDraftGroup(tpl.group || 'Custom / General');
    setTplDraftDescription(tpl.description);
    setTplDraftSubject(tpl.subject);
    setTplDraftBody(tpl.body);
    setTemplateEditorOriginNote(
      'Editing shared firm custom template. Placeholders and ---PAGE BREAK--- markers are preserved for all logged-in staff.'
    );
    setTemplateEditorOpen(true);
  };

  const insertTokenIntoTemplateDraftBody = (token: string) => {
    if (tplBodyEditorRef.current) {
      tplBodyEditorRef.current.insertTextAtCursor(token);
      return;
    }
    setTplDraftBody((prev) => (prev ? `${prev} ${token}` : token));
  };

  const handleImportTemplateFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_LOCAL_TEMPLATE_FILE_BYTES) {
      setTplEditorError('File must be 5 MB or smaller.');
      return;
    }
    setReadingTemplateFile(true);
    setTplEditorError(null);
    try {
      const extracted = await extractTextFromLocalLetterFile(file);
      const baseName = file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim();
      setTplDraftBody(extracted);
      if (!tplDraftName.trim() && baseName) {
        setTplDraftName(baseName.slice(0, 100));
      }
      if (
        (!tplDraftSubject.trim() ||
          tplDraftSubject === 'MONTHLY TAX REMINDER — {{clientName}} (YA {{ya}})') &&
        baseName
      ) {
        setTplDraftSubject(`${baseName.toUpperCase()} — {{clientName}} (YA {{ya}})`);
      }
      showToast(`Imported "${file.name}" into template body (local browser only).`, 'success', 2800);
    } catch (err) {
      setTplEditorError(
        err instanceof Error ? err.message : 'Could not read text from the selected file.'
      );
    } finally {
      setReadingTemplateFile(false);
    }
  };

  const handleSaveBatchCustomTemplate = async (saveAsNewCopy = false) => {
    if (!canManageTemplates) {
      const msg = 'Only Admin or Manager-HOD users can save or edit shared custom templates.';
      setTplEditorError(msg);
      showToast(msg, 'error', 3600);
      return;
    }
    setTplEditorError(null);
    const latestTplBody = tplBodyEditorRef.current?.getCurrentValue() ?? tplDraftBody;
    if (latestTplBody !== tplDraftBody) {
      setTplDraftBody(latestTplBody);
    }
    const cleanName = tplDraftName.trim();
    const cleanSubject = tplDraftSubject.trim();
    if (!cleanName) {
      const msg = 'Template Name is required.';
      setTplEditorError(msg);
      showToast(msg, 'error', 3400);
      return;
    }
    if (!cleanSubject) {
      const msg = 'Template Subject is required.';
      setTplEditorError(msg);
      showToast(msg, 'error', 3400);
      return;
    }
    if (!stripLetterFormattingTags(latestTplBody).trim()) {
      const msg = 'Template Body cannot be empty.';
      setTplEditorError(msg);
      showToast(msg, 'error', 3400);
      return;
    }
    setSavingTemplate(true);
    try {
      const targetId = saveAsNewCopy ? undefined : editingCustomTemplateId || undefined;
      const saved = await saveSharedCustomLetterTemplate({
        id: targetId,
        name: cleanName,
        group: tplDraftGroup.trim() || 'Custom / General',
        description: tplDraftDescription.trim(),
        subject: cleanSubject,
        body: latestTplBody,
      });
      setTemplateKey(saved.id);
      setTemplateEditorOpen(false);
      setEditingCustomTemplateId(null);
      setTplEditorError(null);
      showToast(
        targetId
          ? `Saved changes to "${saved.name}"`
          : `Saved new template "${saved.name}"`,
        'success',
        3500
      );
    } catch (err) {
      const msg =
        err instanceof Error && err.message.trim()
          ? err.message
          : 'Could not save shared custom template.';
      setTplEditorError(msg);
      showToast(msg, 'error', 4200);
    } finally {
      setSavingTemplate(false);
    }
  };

  const handleConfirmDeleteBatchCustomTemplate = async (id: string) => {
    if (!canManageTemplates) return;
    const target = customTemplates.find((t) => t.id === id);
    setSavingTemplate(true);
    setError(null);
    try {
      await deleteSharedCustomLetterTemplate(id);
      setConfirmDeleteTemplateId(null);
      if (editingCustomTemplateId === id) {
        setTemplateEditorOpen(false);
        setEditingCustomTemplateId(null);
      }
      if (templateKey === id) {
        setTemplateKey(LETTER_TEMPLATES[0].key);
      }
      showToast(
        `Deleted shared custom template "${target?.name || 'Template'}".`,
        'info',
        2800
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not delete shared custom template.'
      );
    } finally {
      setSavingTemplate(false);
    }
  };

  const toggleClientSelection = (client: ClientRecord) => {
    if (getSkippedClientReason(client)) return;
    const key = client.id || client.clientId;
    setSelectedClientKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleSelectAllFiltered = () => {
    setSelectedClientKeys((prev) => {
      const next = new Set(prev);
      for (const c of filteredEligibleClients) {
        next.add(c.id || c.clientId);
      }
      return next;
    });
    if (filteredSkippedCount > 0) {
      showToast(
        `Selected ${filteredEligibleClients.length} active client(s) — skipped ${filteredSkippedCount} inactive/resigned/deceased.`,
        'info',
        3200
      );
    }
  };

  const handleClearSelection = () => {
    setSelectedClientKeys(new Set());
  };

  const handleResetChecklistFilters = () => {
    setClientSearch('');
    setFyeMonthFilter('');
    setEntityTypeFilter('');
    setStatusFilter(DEFAULT_STATUS_FILTER);
    setPicFilter('');
  };

  const hasChecklistFilters = Boolean(
    clientSearch.trim() ||
      fyeMonthFilter ||
      entityTypeFilter ||
      statusFilter !== DEFAULT_STATUS_FILTER ||
      picFilter
  );

  const persistBatchToRegister = async (): Promise<boolean> => {
    if (isReadOnly || preparedLetters.length === 0) return true;
    if (alreadyLoggedThisBatch) return true;

    setError(null);
    const total = preparedLetters.length;
    setLoggingProgress({ current: 0, total });

    // Pre-allocate sequential LTR-XXXX IDs in memory to guarantee uniqueness across rapid writes
    const allocatedIds = correspondenceRecords.map((c) => c.correspondenceId || c.id);
    let savedCount = 0;

    try {
      for (let i = 0; i < total; i += 1) {
        const item = preparedLetters[i];
        const nextLetterId = generateNextSequentialId('LTR', allocatedIds);
        allocatedIds.push(nextLetterId);

        const batchRemarkPrefix = periodLabel.trim()
          ? `[Batch: ${activeTemplate.shortLabel} · ${periodLabel.trim()}]`
          : `[Batch: ${activeTemplate.shortLabel}]`;
        const fullRemarks = commonRemarks.trim()
          ? `${batchRemarkPrefix} ${commonRemarks.trim()}`
          : batchRemarkPrefix;

        await saveCorrespondence({
          correspondenceId: nextLetterId,
          clientId: item.client.clientId,
          clientName: item.client.clientName,
          ya: ya.trim(),
          jobId: item.matchedJob?.jobCode || '',
          dateReceived: letterDate,
          methodReceived: 'Email',
          category: activeTemplate.defaultCategory,
          letterType: activeTemplate.defaultLetterType,
          letterSubject: item.rendered.subject || '(No Subject)',
          letterReferenceNo: item.refNo,
          detailedInformation: stripLetterFormattingTags(item.rendered.body).slice(0, 3000),
          dueDate: '',
          actionRequired: '',
          pic: item.pic,
          actionStatus,
          actionDate: letterDate,
          remarks: fullRemarks,
          attachmentUrl: '',
          source: 'generated',
          generationMode: 'batch',
          letterDirection: 'Generated',
          letterTemplateKey: activeTemplate.key,
          letterTemplateName: activeTemplate.name,
          recipientName: item.rendered.recipientName,
          recipientAddress: item.rendered.recipientAddress,
          letterBody: item.rendered.body,
        });

        savedCount += 1;
        setLoggingProgress({ current: savedCount, total });
      }

      setLoggedBatchKey(currentBatchSignature);
      showToast(
        `Saved ${savedCount} batch-generated ${savedCount === 1 ? 'letter' : 'letters'} to Generated Letters History.`,
        'success',
        3600
      );
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to log batch letters.';
      setError(
        savedCount > 0
          ? `Logged ${savedCount} of ${total} letters before error: ${msg}`
          : msg
      );
      return false;
    } finally {
      setLoggingProgress(null);
    }
  };

  const handleExportCombinedPdf = async () => {
    if (preparedLetters.length === 0) {
      setError('Please select at least 1 active client before generating.');
      return;
    }
    setError(null);
    await exportBatchFormalTaxLettersPdf(preparedLetters.map((p) => p.payload));
  };

  const handlePrintCombined = async () => {
    if (preparedLetters.length === 0) {
      setError('Please select at least 1 active client before printing.');
      return;
    }
    setError(null);
    printBatchFormalTaxLetters(
      preparedLetters.map((p) => p.payload),
      `${activeTemplate.shortLabel} — ${preparedLetters.length} Clients`
    );
  };

  const handleLogOnly = async () => {
    if (preparedLetters.length === 0) {
      setError('Please select at least 1 active client before logging.');
      return;
    }
    await persistBatchToRegister();
  };

  const allFilteredEligibleSelected =
    filteredEligibleClients.length > 0 &&
    filteredEligibleClients.every((c) => selectedClientKeys.has(c.id || c.clientId));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50">
      <div className="bg-white border border-slate-200 rounded-xl shadow-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="shrink-0 px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50/80">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-lg bg-teal-50 border border-teal-200 text-teal-700 shrink-0">
              <Layers className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="font-display font-bold text-sm text-slate-900 truncate">
                Batch Generate Standardized Tax Letters
              </h3>
              <p className="text-[11px] text-slate-500">
                Auto-fills Company Name, Client ID, TIN, FYE, YA, PIC &amp; CP204 data into one combined PDF or register batch
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
          {error && (
            <div className="flex items-start gap-2 p-2.5 rounded-md bg-rose-50 border border-rose-200 text-xs text-rose-700">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* STEP 1: Template, YA / Period, Date, Remarks */}
          <section className="border border-slate-200 rounded-lg bg-slate-50/60 p-3.5 space-y-3">
            {/* Hidden Local Template File Input (browser-only read, no cloud upload) */}
            <input
              ref={localTemplateFileInputRef}
              type="file"
              accept=".txt,.md,.docx,.rtf,.html,.htm,.csv,text/plain,text/markdown,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              className="hidden"
              onChange={(e) => void handleImportTemplateFile(e)}
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-teal-700 text-white text-[11px] font-bold">
                  1
                </span>
                <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wide">
                  Template &amp; Common Letter Settings
                </h4>
              </div>

              {canManageTemplates && (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={openNewBatchCustomTemplate}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-teal-800 bg-white border border-teal-300 rounded-md hover:bg-teal-50 disabled:opacity-50"
                >
                  <BookmarkPlus className="w-3.5 h-3.5" />
                  New / Import Template
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
              <div className="md:col-span-5">
                <label className={labelCls}>
                  Letter Template <span className="text-rose-600">*</span>
                  {customTemplates.length > 0 && (
                    <span className="ml-1 text-teal-700 font-normal">
                      ({customTemplates.length} custom saved)
                    </span>
                  )}
                </label>
                <select
                  disabled={isBusy}
                  value={templateKey}
                  onChange={(e) => {
                    setTemplateKey(e.target.value);
                    setConfirmDeleteTemplateId(null);
                  }}
                  className={inputCls}
                >
                  {customTemplates.length > 0 && (
                    <optgroup label="Saved Custom Templates (Editable)">
                      {customTemplates.map((tpl) => (
                        <option key={tpl.id} value={tpl.id}>
                          ★ {tpl.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {TEMPLATE_GROUPS.map((grp) => (
                    <optgroup key={grp} label={grp}>
                      {LETTER_TEMPLATES.filter((t) => t.group === grp).map((t) => (
                        <option key={t.key} value={t.key}>
                          {t.name}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                <p className="text-[11px] text-slate-500 mt-1">{activeTemplate.description}</p>
              </div>

              <div className="md:col-span-2">
                <label className={labelCls}>YA</label>
                <input
                  maxLength={16}
                  disabled={isBusy}
                  value={ya}
                  onChange={(e) => setYa(e.target.value)}
                  placeholder="2026"
                  className={`${inputCls} font-mono`}
                />
              </div>

              <div className="md:col-span-3">
                <label className={labelCls}>Period / Cycle (Optional)</label>
                <input
                  maxLength={40}
                  disabled={isBusy}
                  value={periodLabel}
                  onChange={(e) => setPeriodLabel(e.target.value)}
                  placeholder="e.g. 6th Month / Dec 2026"
                  className={inputCls}
                />
              </div>

              <div className="md:col-span-2">
                <label className={labelCls}>Letter Date</label>
                <input
                  type="date"
                  disabled={isBusy}
                  value={letterDate}
                  onChange={(e) => setLetterDate(e.target.value)}
                  className={`${inputCls} font-mono`}
                />
              </div>
            </div>

            {/* Template Protection / Edit / Clone / Delete Strip */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-md bg-white border border-slate-200 text-[11px]">
              <div className="flex items-center gap-1.5 text-slate-600 min-w-0">
                {isSelectedBuiltIn ? (
                  <>
                    <Lock className="w-3 h-3 text-slate-400 shrink-0" />
                    <span className="font-medium text-slate-700 shrink-0">
                      Standard template (read-only)
                    </span>
                    <span className="text-slate-400 hidden sm:inline truncate">
                      {canManageTemplates
                        ? '— clone into a shared custom template to modify wording'
                        : '— built-in firm template'}
                    </span>
                  </>
                ) : (
                  <>
                    <span className="px-1.5 py-0.5 rounded bg-teal-100 text-teal-800 font-semibold text-[10px] shrink-0">
                      Shared Custom Template
                    </span>
                    <span className="text-slate-600 truncate">
                      {canManageTemplates
                        ? 'Shared reusable template — placeholders auto-fill for each selected client'
                        : 'Shared firm template — placeholders auto-fill for each selected client'}
                    </span>
                  </>
                )}
              </div>

              {canManageTemplates && (
                <div className="flex items-center gap-1.5 shrink-0">
                  {isSelectedBuiltIn ? (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={openCloneBuiltInTemplate}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-teal-800 bg-slate-50 border border-teal-200 rounded hover:bg-teal-50 disabled:opacity-50"
                    >
                      <Copy className="w-3 h-3" />
                      Clone to Custom
                    </button>
                  ) : (
                    activeCustomTemplate && (
                      <>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => openEditCustomTemplate(activeCustomTemplate)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-teal-800 bg-slate-50 border border-teal-200 rounded hover:bg-teal-50 disabled:opacity-50"
                        >
                          <Pencil className="w-3 h-3" />
                          Edit
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            setConfirmDeleteTemplateId(
                              confirmDeleteTemplateId === activeCustomTemplate.id
                                ? null
                                : activeCustomTemplate.id
                            )
                          }
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-rose-700 bg-slate-50 border border-rose-200 rounded hover:bg-rose-50 disabled:opacity-50"
                        >
                          <Trash2 className="w-3 h-3" />
                          Delete
                        </button>
                      </>
                    )
                  )}
                </div>
              )}
            </div>

            {/* Inline Delete Confirmation (no window.confirm) */}
            {canManageTemplates &&
              confirmDeleteTemplateId &&
              activeCustomTemplate?.id === confirmDeleteTemplateId && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-md bg-rose-50 border border-rose-200 text-xs text-rose-900">
                  <span>
                    Delete shared custom template{' '}
                    <strong className="font-semibold">
                      &ldquo;{activeCustomTemplate.name}&rdquo;
                    </strong>{' '}
                    for all logged-in staff? Previously generated letters remain in the register.
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => setConfirmDeleteTemplateId(null)}
                      className="px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded hover:bg-slate-100 disabled:opacity-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        void handleConfirmDeleteBatchCustomTemplate(activeCustomTemplate.id)
                      }
                      className="px-2.5 py-1 text-[11px] font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded disabled:opacity-50"
                    >
                      {savingTemplate ? 'Deleting...' : 'Confirm Delete'}
                    </button>
                  </div>
                </div>
              )}

            {/* Inline Create / Import / Edit Reusable Template Drawer (Admin / Manager-HOD only) */}
            {templateEditorOpen && canManageTemplates && (
              <div className="rounded-lg border border-teal-300 bg-white p-3.5 space-y-2.5 shadow-xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-teal-900">
                      {editingCustomTemplateId
                        ? 'Modify Saved Custom Template'
                        : 'Create / Save Reusable Batch Template'}
                    </div>
                    {templateEditorOriginNote && (
                      <p className="text-[11px] text-slate-600 mt-0.5">
                        {templateEditorOriginNote}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={readingTemplateFile}
                      onClick={() => localTemplateFileInputRef.current?.click()}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded hover:bg-teal-100 disabled:opacity-50"
                    >
                      <Upload className="w-3 h-3" />
                      {readingTemplateFile ? 'Reading...' : 'Import Local File'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTemplateEditorOpen(false);
                        setEditingCustomTemplateId(null);
                        setTplEditorError(null);
                      }}
                      className="p-1 text-slate-400 hover:text-slate-700 rounded"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {tplEditorError && (
                  <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-rose-50 border border-rose-200 text-[11px] text-rose-700">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>{tplEditorError}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
                  <div className="md:col-span-5">
                    <label className={labelCls}>
                      Template Name <span className="text-rose-600">*</span>
                    </label>
                    <input
                      maxLength={100}
                      value={tplDraftName}
                      onChange={(e) => setTplDraftName(e.target.value)}
                      placeholder="e.g. Monthly CP204 Instalment Reminder"
                      className={inputCls}
                    />
                  </div>
                  <div className="md:col-span-3">
                    <label className={labelCls}>
                      Category <span className="text-rose-600">*</span>
                    </label>
                    <select
                      value={tplDraftGroup}
                      onChange={(e) => setTplDraftGroup(e.target.value)}
                      className={inputCls}
                    >
                      {LETTER_TEMPLATE_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                      {tplDraftGroup &&
                        !(LETTER_TEMPLATE_CATEGORIES as readonly string[]).includes(
                          tplDraftGroup
                        ) && <option value={tplDraftGroup}>{tplDraftGroup}</option>}
                    </select>
                  </div>
                  <div className="md:col-span-4">
                    <label className={labelCls}>Short Description (Optional)</label>
                    <input
                      maxLength={220}
                      value={tplDraftDescription}
                      onChange={(e) => setTplDraftDescription(e.target.value)}
                      placeholder="e.g. Used every month for selected active clients"
                      className={inputCls}
                    />
                  </div>
                </div>

                <div>
                  <label className={labelCls}>
                    Template Subject <span className="text-rose-600">*</span>
                  </label>
                  <input
                    maxLength={200}
                    value={tplDraftSubject}
                    onChange={(e) => setTplDraftSubject(e.target.value)}
                    placeholder="e.g. MONTHLY TAX REMINDER — {{clientName}} (YA {{ya}})"
                    className={`${inputCls} font-semibold`}
                    style={{ fontFamily: resolveLetterFontMeta(letterFontFamily).cssStack }}
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <label className="text-[11px] font-medium text-slate-600">
                      Template Body (Placeholders Preserved) <span className="text-rose-600">*</span>
                    </label>
                    <div className="flex flex-wrap items-center gap-1 text-[10px]">
                      {LETTER_PLACEHOLDER_TOKENS.map((item) => (
                        <button
                          key={item.token}
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => insertTokenIntoTemplateDraftBody(item.token)}
                          title={`Insert ${item.token} (${item.label})`}
                          className={`px-1.5 py-0.5 rounded border font-mono transition-colors ${
                            item.isCp204
                              ? 'bg-teal-50/80 hover:bg-teal-100 border-teal-200 text-teal-800'
                              : item.isDate
                              ? 'bg-sky-50/80 hover:bg-sky-100 border-sky-200 text-sky-800'
                              : 'bg-slate-100 hover:bg-teal-100 border-slate-200 text-slate-700'
                          }`}
                        >
                          {item.token}
                        </button>
                      ))}
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() =>
                          insertTokenIntoTemplateDraftBody(`\n${LETTER_PAGE_BREAK_MARKER}\n`)
                        }
                        className="px-1.5 py-0.5 rounded bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-800 font-medium"
                      >
                        + Page Break
                      </button>
                    </div>
                  </div>
                  <RichLetterBodyEditor
                    ref={tplBodyEditorRef}
                    value={tplDraftBody}
                    onChange={setTplDraftBody}
                    fontFamily={letterFontFamily}
                    onFontFamilyChange={handleBatchFontFamilyChange}
                    fontSizePt={letterFontSizePt}
                    onFontSizePtChange={handleBatchFontSizePtChange}
                    spacingPreset={letterSpacing}
                    minHeightClass="min-h-[160px]"
                    placeholder="Write or paste reusable batch template body here..."
                  />
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    disabled={savingTemplate}
                    onClick={() => {
                      setTemplateEditorOpen(false);
                      setEditingCustomTemplateId(null);
                      setTplEditorError(null);
                    }}
                    className="px-3 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-md hover:bg-slate-50 disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  {editingCustomTemplateId && (
                    <button
                      type="button"
                      disabled={savingTemplate}
                      onClick={() => void handleSaveBatchCustomTemplate(true)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-teal-800 bg-white border border-teal-300 rounded-md hover:bg-teal-50 disabled:opacity-50"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      Save as New Copy
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={savingTemplate}
                    onClick={() => void handleSaveBatchCustomTemplate(false)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md disabled:opacity-50"
                  >
                    {savingTemplate ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Save className="w-3.5 h-3.5" />
                    )}
                    {savingTemplate
                      ? 'Saving...'
                      : editingCustomTemplateId
                        ? 'Save Changes to Template'
                        : 'Save Template'}
                  </button>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-5">
                <label className={labelCls}>Common Remarks (Optional)</label>
                <input
                  maxLength={500}
                  disabled={isBusy}
                  value={commonRemarks}
                  onChange={(e) => setCommonRemarks(e.target.value)}
                  placeholder="e.g. Please return signed confirmation by 25/12/2026..."
                  className={inputCls}
                />
              </div>
              <div className="md:col-span-3 pb-1 flex flex-col gap-1">
                <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    disabled={isBusy}
                    checked={includeReference}
                    onChange={(e) => setIncludeReference(e.target.checked)}
                    className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                  />
                  <span>Include Reference (Our Ref)</span>
                </label>
                <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    disabled={isBusy}
                    checked={includeSubject}
                    onChange={(e) => setIncludeSubject(e.target.checked)}
                    className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                  />
                  <span>Include Subject (RE:)</span>
                </label>
                <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    disabled={isBusy}
                    checked={includeRemarksInBody}
                    onChange={(e) => setIncludeRemarksInBody(e.target.checked)}
                    className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                  />
                  <span>Print remarks inside letter</span>
                </label>
              </div>
              <div className="md:col-span-2">
                <label className={labelCls}>Font Family</label>
                <select
                  aria-label="Batch Letter Font Family"
                  disabled={isBusy}
                  value={letterFontFamily}
                  onChange={(e) =>
                    handleBatchFontFamilyChange(e.target.value as LetterFontFamily)
                  }
                  className={inputCls}
                >
                  {LETTER_FONT_FAMILY_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-2">
                <label className={labelCls}>Font Size</label>
                <select
                  aria-label="Batch Letter Font Size"
                  disabled={isBusy}
                  value={letterFontSizePt}
                  onChange={(e) =>
                    handleBatchFontSizePtChange(
                      resolveLetterFontSizePt(Number(e.target.value))
                    )
                  }
                  className={`${inputCls} font-mono`}
                >
                  {LETTER_FONT_SIZE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-3 py-2 rounded-lg border border-slate-200 bg-white">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      disabled={isBusy}
                      checked={bodyOnly}
                      onChange={(e) => setBodyOnly(e.target.checked)}
                      className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                    />
                    <span>Body Only (Hide Letterhead, Header Block &amp; Subject)</span>
                  </label>

                  {!bodyOnly && includeLetterhead && (
                    <div className="inline-flex flex-wrap items-center gap-1.5 pl-1 border-l border-slate-300/80">
                      <label
                        htmlFor="batch-letterhead-pages-mode"
                        className="text-[11px] font-medium text-slate-600 whitespace-nowrap"
                      >
                        Letterhead Pages:
                      </label>
                      <select
                        id="batch-letterhead-pages-mode"
                        disabled={isBusy}
                        value={letterheadPagesMode}
                        onChange={(e) =>
                          setLetterheadPagesMode(e.target.value as LetterheadPagesMode)
                        }
                        className="px-2 py-1 text-[11px] font-medium bg-white border border-slate-300 rounded-md text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700 disabled:opacity-50"
                      >
                        <option value="first">Page 1 only</option>
                        <option value="all">All pages</option>
                        <option value="custom">Custom pages</option>
                      </select>
                      {letterheadPagesMode === 'custom' && (
                        <input
                          type="text"
                          disabled={isBusy}
                          value={letterheadCustomPages}
                          onChange={(e) => setLetterheadCustomPages(e.target.value)}
                          placeholder="e.g. 1, 2"
                          aria-label="Custom letterhead page numbers"
                          title="Enter 1-based page numbers or ranges separated by commas (e.g. 1, 2 or 1-3)"
                          className="w-28 px-2 py-1 text-[11px] font-mono bg-white border border-slate-300 rounded-md text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700 disabled:opacity-50"
                        />
                      )}
                    </div>
                  )}

                  <div className="inline-flex flex-wrap items-center gap-1.5 pl-2 border-l border-slate-300/80">
                    <label
                      htmlFor="batch-letter-spacing"
                      className="text-[11px] font-medium text-slate-600 whitespace-nowrap"
                    >
                      Letter Spacing:
                    </label>
                    <select
                      id="batch-letter-spacing"
                      disabled={isBusy}
                      value={letterSpacing}
                      onChange={(e) =>
                        handleBatchSpacingChange(e.target.value as LetterSpacingPreset)
                      }
                      className="px-2 py-1 text-[11px] font-medium bg-white border border-slate-300 rounded-md text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700 disabled:opacity-50"
                    >
                      {LETTER_SPACING_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <label
                    className="inline-flex items-center gap-1.5 pl-2 border-l border-slate-300/80 text-[11px] font-medium text-slate-700 cursor-pointer select-none"
                    title="Position the closing and sign-off block near the bottom of each letter page above the footer without overlapping body text"
                  >
                    <input
                      type="checkbox"
                      disabled={isBusy}
                      checked={pinSignOffToBottom}
                      onChange={(e) => setPinSignOffToBottom(e.target.checked)}
                      className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                    />
                    <span>Pin Sign-off to Bottom</span>
                  </label>
                </div>
                {bodyOnly && (
                  <span className="text-[11px] text-teal-700 font-medium">
                    Page 1 starts directly with Letter Body (clean margins)
                  </span>
                )}
              </div>
              {!bodyOnly && (
                <LetterheadControlBar
                  includeLetterhead={includeLetterhead}
                  onToggleInclude={setIncludeLetterhead}
                  config={letterheadConfig}
                  onChangeConfig={(next) => {
                    setPreviewLogoError(false);
                    setLetterheadConfig(next);
                  }}
                  disabled={isBusy}
                />
              )}
            </div>
          </section>

          {/* STEP 2: Searchable Client Checklist with Quick Filters */}
          <section className="border border-slate-200 rounded-lg bg-white overflow-hidden">
            <div className="px-3.5 py-2.5 bg-slate-50/80 border-b border-slate-200 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-teal-700 text-white text-[11px] font-bold">
                    2
                  </span>
                  <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wide">
                    Select Clients
                  </h4>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-700 font-medium">
                      Filtered:{' '}
                      <span className="font-mono font-semibold text-slate-900">
                        {filteredClients.length}
                      </span>
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded border font-medium ${
                        preparedLetters.length > 0
                          ? 'bg-teal-50 border-teal-300 text-teal-800'
                          : 'bg-white border-slate-200 text-slate-600'
                      }`}
                    >
                      Selected:{' '}
                      <span className="font-mono font-semibold">
                        {preparedLetters.length}
                      </span>
                      {preparedLetters.length > 0 &&
                        filteredSelectedCount !== preparedLetters.length && (
                          <span className="ml-1 text-[10px] font-normal text-teal-700">
                            ({filteredSelectedCount} in view)
                          </span>
                        )}
                    </span>
                    {filteredSkippedCount > 0 && (
                      <span className="text-[11px] text-amber-700">
                        · {filteredSkippedCount} inactive/skipped
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {hasChecklistFilters && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={handleResetChecklistFilters}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-600 bg-white border border-slate-200 rounded hover:bg-slate-100"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Reset Filters
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={isBusy || filteredEligibleClients.length === 0}
                    onClick={handleSelectAllFiltered}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-teal-800 bg-teal-50 border border-teal-300 rounded hover:bg-teal-100 disabled:opacity-40"
                  >
                    <CheckSquare className="w-3.5 h-3.5" />
                    Select All Filtered ({filteredEligibleClients.length})
                  </button>
                  <button
                    type="button"
                    disabled={isBusy || selectedClientKeys.size === 0}
                    onClick={handleClearSelection}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-600 bg-white border border-slate-200 rounded hover:bg-slate-100 disabled:opacity-40"
                  >
                    <Square className="w-3 h-3" />
                    Clear Selection ({preparedLetters.length})
                  </button>
                </div>
              </div>

              {/* Quick Filters Row: Search + FYE (01-12) + Entity Type + Status + Tax PIC */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2 items-center">
                <div className="sm:col-span-2 lg:col-span-4 relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    disabled={isBusy}
                    value={clientSearch}
                    onChange={(e) => setClientSearch(e.target.value)}
                    placeholder="Search client name, ID, TIN, PIC..."
                    className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                  />
                </div>

                <div className="lg:col-span-2">
                  <select
                    aria-label="Filter by FYE"
                    disabled={isBusy}
                    value={fyeMonthFilter}
                    onChange={(e) => setFyeMonthFilter(e.target.value)}
                    className={inputCls}
                  >
                    <option value="">All FYE</option>
                    {FYE_MONTH_OPTIONS.map((m) => (
                      <option key={m.value} value={m.value}>
                        FYE {m.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="lg:col-span-2">
                  <select
                    aria-label="Filter by Entity Type"
                    disabled={isBusy}
                    value={entityTypeFilter}
                    onChange={(e) => setEntityTypeFilter(e.target.value)}
                    className={inputCls}
                  >
                    <option value="">All Entity Types</option>
                    {ENTITY_TYPE_OPTIONS.map((et) => (
                      <option key={et} value={et}>
                        {et}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="lg:col-span-2">
                  <select
                    aria-label="Filter by Status"
                    disabled={isBusy}
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    className={inputCls}
                  >
                    <option value={DEFAULT_STATUS_FILTER}>Active / Re-appoint</option>
                    <option value="all">All Statuses</option>
                    {statusOptions.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="lg:col-span-2">
                  <select
                    aria-label="Filter by Tax PIC"
                    disabled={isBusy}
                    value={picFilter}
                    onChange={(e) => setPicFilter(e.target.value)}
                    className={inputCls}
                  >
                    <option value="">All Tax PICs</option>
                    {picOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {/* Scrollable Client Checklist Table */}
            <div className="max-h-[250px] overflow-y-auto">
              <table className="w-full text-xs border-collapse">
                <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600">
                  <tr>
                    <th className="w-9 px-3 py-1.5 text-center">
                      <input
                        type="checkbox"
                        aria-label="Toggle all filtered active clients"
                        disabled={isBusy || filteredEligibleClients.length === 0}
                        checked={allFilteredEligibleSelected}
                        onChange={() => {
                          if (allFilteredEligibleSelected) {
                            setSelectedClientKeys((prev) => {
                              const next = new Set(prev);
                              for (const c of filteredEligibleClients) {
                                next.delete(c.id || c.clientId);
                              }
                              return next;
                            });
                          } else {
                            handleSelectAllFiltered();
                          }
                        }}
                        className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                      />
                    </th>
                    <th className="px-2.5 py-1.5 text-left font-semibold">Client / ID / TIN</th>
                    <th className="px-2.5 py-1.5 text-left font-semibold whitespace-nowrap">
                      Entity Type
                    </th>
                    <th className="px-2.5 py-1.5 text-left font-semibold whitespace-nowrap">FYE</th>
                    <th className="px-2.5 py-1.5 text-left font-semibold whitespace-nowrap">
                      Tax PIC
                    </th>
                    <th className="px-2.5 py-1.5 text-left font-semibold whitespace-nowrap">
                      Status
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredClients.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                        No clients match the current checklist filters.
                      </td>
                    </tr>
                  ) : (
                    filteredClients.map((client) => {
                      const key = client.id || client.clientId;
                      const skippedReason = getSkippedClientReason(client);
                      const isChecked = !skippedReason && selectedClientKeys.has(key);
                      const norm = normalizeClientIdKey(client.clientId);
                      const matchedCp = clientCp204Map.get(norm);
                      const fallbackCpFye = clientFallbackCpFyeMap.get(norm);
                      const matchedJob = clientJobMap.get(norm);
                      const fyeDisp = formatClientFyeDisplay(
                        client.fye || matchedCp?.fye || fallbackCpFye || matchedJob?.fye
                      );
                      const entityLabel = normalizeClientCategory(client.category);

                      return (
                        <tr
                          key={key}
                          onClick={() => {
                            if (!isBusy && !skippedReason) toggleClientSelection(client);
                          }}
                          className={
                            skippedReason
                              ? 'bg-amber-50/45 text-slate-400 cursor-not-allowed'
                              : isChecked
                              ? 'bg-teal-50/60 hover:bg-teal-50 cursor-pointer'
                              : 'hover:bg-slate-50 cursor-pointer'
                          }
                        >
                          <td
                            className="px-3 py-1.5 text-center"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <input
                              type="checkbox"
                              disabled={isBusy || Boolean(skippedReason)}
                              checked={isChecked}
                              onChange={() => toggleClientSelection(client)}
                              className="rounded border-slate-300 text-teal-700 focus:ring-teal-600 disabled:opacity-40"
                            />
                          </td>
                          <td className="px-2.5 py-1.5">
                            <div
                              className={`font-medium leading-tight ${
                                skippedReason ? 'text-slate-500 line-through' : 'text-slate-900'
                              }`}
                            >
                              {client.clientName}
                            </div>
                            <div className="text-[10px] font-mono text-slate-400">
                              {client.clientId}
                              {client.tin ? ` · ${client.tin}` : ''}
                            </div>
                          </td>
                          <td className="px-2.5 py-1.5 whitespace-nowrap">
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-100 text-slate-700">
                              {entityLabel}
                            </span>
                          </td>
                          <td className="px-2.5 py-1.5 whitespace-nowrap text-[11px] font-mono text-slate-600">
                            {fyeDisp}
                          </td>
                          <td className="px-2.5 py-1.5 whitespace-nowrap text-[11px] text-slate-600">
                            {client.taxPic || matchedJob?.taxPic || '—'}
                          </td>
                          <td className="px-2.5 py-1.5 whitespace-nowrap">
                            {skippedReason ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-800 border border-amber-300">
                                <AlertTriangle className="w-3 h-3 shrink-0" />
                                {skippedReason} · Skipped
                              </span>
                            ) : (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
                                {client.clientStatus || 'Active'}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* STEP 3: Selection Summary, Register Option & Optional Sample Preview */}
          <section className="border border-teal-200 rounded-lg bg-teal-50/40 p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-teal-700 text-white text-[11px] font-bold shrink-0">
                  3
                </span>
                <div>
                  <div className="text-xs font-bold text-slate-900">
                    {preparedLetters.length === 0
                      ? 'No clients selected yet'
                      : `${preparedLetters.length} ${
                          preparedLetters.length === 1 ? 'client' : 'clients'
                        } selected — ${preparedLetters.length} ${
                          preparedLetters.length === 1 ? 'letter' : 'letters'
                        } ready to generate`}
                  </div>
                  <div className="text-[11px] text-slate-600">
                    Template: <span className="font-medium text-slate-800">{activeTemplate.shortLabel}</span> · YA{' '}
                    <span className="font-mono">{ya || '—'}</span> · Date{' '}
                    <span className="font-mono">{formatLetterDateOrTodayDDMMYYYY(letterDate)}</span>
                    {alreadyLoggedThisBatch && (
                      <span className="ml-2 inline-flex items-center gap-1 text-emerald-700 font-semibold">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Saved to History
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {preparedLetters.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowSamplePreview((v) => !v)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium text-teal-800 bg-white border border-teal-300 rounded-md hover:bg-teal-50"
                  >
                    {showSamplePreview ? (
                      <>
                        <EyeOff className="w-3.5 h-3.5" />
                        Hide Preview
                      </>
                    ) : (
                      <>
                        <Eye className="w-3.5 h-3.5" />
                        Preview Sample
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>

            {!isReadOnly && (
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-teal-200/70">
                <div className="text-[11px] text-slate-600">
                  Preview, Print Combined, and Export Combined PDF do not auto-save. Click{' '}
                  <span className="font-semibold text-teal-800">Save to History</span> below to store
                  this batch in Generated Letters History.
                </div>

                <div className="inline-flex items-center gap-1.5 text-[11px] text-slate-600">
                  <span>History Status:</span>
                  <select
                    disabled={isBusy}
                    value={actionStatus}
                    onChange={(e) =>
                      setActionStatus(e.target.value as CorrespondenceActionStatus)
                    }
                    className="px-2 py-1 text-[11px] bg-white border border-slate-200 rounded text-slate-700"
                  >
                    {CORRESPONDENCE_ACTION_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {/* Expandable Live Sample Preview */}
            {showSamplePreview && activeSampleLetter && (
              <div className="pt-2 border-t border-teal-200/70 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-teal-900">
                    Sample Auto-Filled Letter Preview
                  </span>
                  <select
                    value={activeSampleLetter.client.id || activeSampleLetter.client.clientId}
                    onChange={(e) => setSampleClientKey(e.target.value)}
                    className="px-2 py-1 text-[11px] bg-white border border-slate-200 rounded text-slate-700 max-w-[280px]"
                  >
                    {preparedLetters.map((item, idx) => {
                      const k = item.client.id || item.client.clientId;
                      return (
                        <option key={k} value={k}>
                          {idx + 1}. {item.client.clientName} ({item.client.clientId})
                        </option>
                      );
                    })}
                  </select>
                </div>

                <div className="space-y-3 max-h-[340px] overflow-y-auto pr-0.5">
                  {(() => {
                    const sampleSections = splitLetterBodyIntoPageSections(
                      activeSampleLetter.rendered.body
                    );
                    const totalSamplePages = sampleSections.length;
                    const sampleLhRule = {
                      include: !bodyOnly && includeLetterhead,
                      pagesMode: letterheadPagesMode,
                      customPages: parseLetterheadCustomPages(letterheadCustomPages),
                    };

                    const renderFullBatchSampleHeader = () => (
                      <div
                        className="flex items-center justify-between gap-4 pb-2"
                        style={{
                          borderBottom: `1.5px solid ${letterheadConfig.accentColor || '#790D16'}`,
                        }}
                      >
                        <div className="min-w-0 flex-1 text-left leading-tight space-y-0.5">
                          <div
                            className="font-display font-bold text-xs"
                            style={{ color: letterheadConfig.accentColor || '#790D16' }}
                          >
                            {letterheadConfig.firmName || 'WANG & PARTNERS PLT'}
                          </div>
                          {letterheadConfig.department?.trim() && (
                            <div className="text-[10px] font-semibold text-slate-700">
                              {letterheadConfig.department}
                            </div>
                          )}
                          {letterheadConfig.tagline?.trim() && (
                            <div className="text-[9.5px] text-slate-600">
                              {letterheadConfig.tagline}
                            </div>
                          )}
                          {letterheadConfig.address?.trim() && (
                            <div className="text-[9.5px] text-slate-500">
                              {letterheadConfig.address}
                            </div>
                          )}
                          <div className="text-[9.5px] text-slate-500">
                            {[
                              letterheadConfig.phone?.trim()
                                ? `Tel: ${letterheadConfig.phone.trim()}`
                                : '',
                              letterheadConfig.whatsapp?.trim()
                                ? `WhatsApp: ${letterheadConfig.whatsapp.trim()}`
                                : '',
                              (letterheadConfig.email || '')
                                .trim()
                                .replace(/^(?:e|email)\s*:\s*/i, '')
                                .trim(),
                              sanitizeLetterheadWebsite(letterheadConfig.website),
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                        </div>
                        <div className="shrink-0 flex items-center justify-end">
                          <LetterheadLogoImage
                            src={getEffectiveLetterheadLogoSrc(letterheadConfig)}
                            alt={`${letterheadConfig.firmName} Logo`}
                            firmName={letterheadConfig.firmName}
                            accentColor={letterheadConfig.accentColor}
                            targetHeightPx={clampLetterheadLogoHeightPx(
                              letterheadConfig.logoHeightPx
                            )}
                            loadError={previewLogoError}
                            onError={() => setPreviewLogoError(true)}
                          />
                        </div>
                      </div>
                    );

                    const renderBatchPreprintedBanner = () => (
                      <div className="py-2 px-3 rounded border border-dashed border-slate-300 bg-slate-50 text-center text-[10px] text-slate-400">
                        Pre-printed letterhead paper mode — digital header &amp; firm footer omitted
                      </div>
                    );

                    return sampleSections.map((section, pageIdx) => {
                      const pageNumber = pageIdx + 1;
                      const showLhOnThisPage =
                        !bodyOnly &&
                        shouldRenderLetterheadOnPage(
                          sampleLhRule,
                          pageNumber,
                          section.suppressLetterhead
                        );
                      const showPreprintedOnThisPage =
                        !bodyOnly && !includeLetterhead && pageIdx === 0;

                      const samplePageHint = bodyOnly
                        ? 'Body Only'
                        : section.suppressLetterhead
                        ? 'Continuation · No Letterhead (Marker)'
                        : showLhOnThisPage
                        ? pageIdx === 0
                          ? 'With Firm Letterhead'
                          : 'Continuation · With Firm Letterhead'
                        : showPreprintedOnThisPage
                        ? 'Pre-printed Paper Mode'
                        : pageIdx === 0
                        ? 'No Letterhead'
                        : 'Continuation · No Letterhead';

                      return (
                      <div key={pageIdx} className="space-y-1">
                        {totalSamplePages > 1 && (
                          <div className="flex items-center justify-between px-1 text-[10px] font-semibold text-slate-500">
                            <span>
                              Page {pageNumber} of {totalSamplePages}
                            </span>
                            <span className="text-teal-700 font-normal">
                              {samplePageHint}
                            </span>
                          </div>
                        )}
                        <div
                          className="bg-white border border-slate-200 rounded-md p-4 text-[11px] text-slate-800 min-h-[380px] flex flex-col justify-between gap-2.5"
                          style={{ fontFamily: LETTER_CJK_FONT_STACK }}
                        >
                        <div className="flex-1 flex flex-col gap-2.5">
                        {showLhOnThisPage && renderFullBatchSampleHeader()}
                        {!showLhOnThisPage && showPreprintedOnThisPage && renderBatchPreprintedBanner()}
                        {!bodyOnly && pageIdx === 0 && (
                          <>

                            <div className="flex flex-wrap justify-between gap-2 pb-2 border-b border-slate-200">
                              <div
                                className="whitespace-pre-line"
                                style={{ fontFamily: resolveLetterFontMeta(letterFontFamily).cssStack }}
                              >
                                <div className="font-bold text-slate-900">
                                  {activeSampleLetter.rendered.recipientName}
                                </div>
                                {activeSampleLetter.rendered.recipientAddress.trim() && (
                                  <div className="text-slate-500">
                                    {activeSampleLetter.rendered.recipientAddress}
                                  </div>
                                )}
                              </div>
                              <div className="font-mono text-[10px] text-slate-600 text-right">
                                {activeSampleLetter.refNo && (
                                  <div>Our Ref: {activeSampleLetter.refNo}</div>
                                )}
                                <div>Date: {activeSampleLetter.payload.letterDateLabel}</div>
                                <div>
                                  ID: {activeSampleLetter.client.clientId} · TIN:{' '}
                                  {activeSampleLetter.client.tin || '—'}
                                </div>
                                <div>
                                  FYE: {activeSampleLetter.payload.fye} · YA{' '}
                                  {activeSampleLetter.payload.ya}
                                </div>
                              </div>
                            </div>
                            {activeSampleLetter.rendered.subject.trim() && (
                              <div
                                className="font-bold text-slate-900 uppercase"
                                style={{
                                  fontFamily: resolveLetterFontMeta(letterFontFamily).cssStack,
                                  fontSize: `${letterFontSizePt + 0.3}pt`,
                                }}
                              >
                                RE: {activeSampleLetter.rendered.subject}
                              </div>
                            )}
                          </>
                        )}

                        <FormattedLetterBodyPreview
                          text={section.content}
                          fontFamily={letterFontFamily}
                          fontSizePt={letterFontSizePt}
                          spacingPreset={letterSpacing}
                          pinSignOffToBottom={pinSignOffToBottom}
                          fillAvailableHeight
                        />
                        </div>

                        {bodyOnly ? (
                          totalSamplePages > 1 ? (
                            <div className="pt-1.5 text-[9.5px] flex justify-end text-slate-400">
                              <span>
                                Page {pageNumber} of {totalSamplePages}
                              </span>
                            </div>
                          ) : null
                        ) : includeLetterhead ? (
                          <div
                            className="pt-1.5 text-[9.5px] flex justify-between text-slate-500"
                            style={{
                              borderTop: `1px solid ${letterheadConfig.accentColor || '#790D16'}`,
                            }}
                          >
                            <span
                              className="font-semibold"
                              style={{ color: letterheadConfig.accentColor || '#790D16' }}
                            >
                              {[letterheadConfig.firmName, letterheadConfig.department]
                                .filter(Boolean)
                                .join(' · ')}
                            </span>
                            <span>
                              {[
                                activeSampleLetter.refNo ? `Ref: ${activeSampleLetter.refNo}` : '',
                                'Private & Confidential',
                                `Page ${pageNumber} of ${totalSamplePages}`,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </span>
                          </div>
                        ) : (
                          <div className="pt-1.5 text-[9.5px] flex justify-between text-slate-400">
                            <span>
                              {activeSampleLetter.refNo ? `Ref: ${activeSampleLetter.refNo}` : ''}
                            </span>
                            <span>
                              Page {pageNumber} of {totalSamplePages}
                            </span>
                          </div>
                        )}
                        </div>
                      </div>
                      );
                    });
                  })()}
                </div>
              </div>
            )}
          </section>
        </div>

        {/* Footer Actions */}
        <div className="shrink-0 px-5 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
          <div className="text-[11px] text-slate-500">
            {loggingProgress ? (
              <span className="font-mono font-semibold text-teal-800">
                Saving {loggingProgress.current} of {loggingProgress.total} to Generated Letters History...
              </span>
            ) : (
              <span>
                Combined PDF inserts a clean page break between each client&apos;s letter.
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isBusy}
              onClick={onClose}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-100 disabled:opacity-50"
            >
              Close
            </button>

            {!isReadOnly && (
              <button
                type="button"
                disabled={isBusy || preparedLetters.length === 0 || alreadyLoggedThisBatch}
                onClick={() => void handleLogOnly()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-300 hover:bg-teal-100 rounded-md disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                {alreadyLoggedThisBatch
                  ? `Saved (${preparedLetters.length})`
                  : `Save to History (${preparedLetters.length})`}
              </button>
            )}

            <button
              type="button"
              disabled={isBusy || preparedLetters.length === 0}
              onClick={() => void handlePrintCombined()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-md disabled:opacity-50"
            >
              <Printer className="w-3.5 h-3.5 text-slate-500" />
              Print Combined
            </button>

            <button
              type="button"
              disabled={isBusy || preparedLetters.length === 0}
              onClick={() => void handleExportCombinedPdf()}
              title="Export combined PDF without saving to Generated History"
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              {`Export Combined PDF (${preparedLetters.length})`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
