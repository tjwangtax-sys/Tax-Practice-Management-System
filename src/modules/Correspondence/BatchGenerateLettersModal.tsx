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
} from 'lucide-react';
import {
  ClientRecord,
  CORRESPONDENCE_ACTION_STATUSES,
  CorrespondenceActionStatus,
  Cp204Record,
  TaxJob,
} from '../../types/tpms';
import { useAuth } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import { extractFyeMonth, formatDateDDMMYYYY } from '../../lib/deadlineUtils';
import {
  exportBatchFormalTaxLettersPdf,
  FormalTaxLetterPayload,
  printBatchFormalTaxLetters,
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
  deleteCustomLetterTemplate,
  extractRawTemplateForCloning,
  extractTextFromLocalLetterFile,
  findLetterTemplateByKey,
  FirmLetterheadConfig,
  formatClientFyeDisplay,
  getEffectiveLetterheadLogoSrc,
  getFirmMonogram,
  isBuiltInLetterTemplateKey,
  LETTER_PAGE_BREAK_MARKER,
  LETTER_PLACEHOLDER_TOKENS,
  LETTER_TEMPLATES,
  loadCustomLetterTemplates,
  loadFirmLetterheadConfig,
  replaceLetterPlaceholdersInText,
  saveCustomLetterTemplate,
  SavedCustomLetterTemplate,
  splitLetterBodyIntoPages,
} from './letterTemplates';
import { LetterheadControlBar } from './LetterheadControlBar';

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
  { value: '1', label: 'Jan' },
  { value: '2', label: 'Feb' },
  { value: '3', label: 'Mar' },
  { value: '4', label: 'Apr' },
  { value: '5', label: 'May' },
  { value: '6', label: 'Jun' },
  { value: '7', label: 'Jul' },
  { value: '8', label: 'Aug' },
  { value: '9', label: 'Sep' },
  { value: '10', label: 'Oct' },
  { value: '11', label: 'Nov' },
  { value: '12', label: 'Dec' },
] as const;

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
  const { isReadOnly } = useAuth();
  const {
    clients,
    jobs,
    cp204Records,
    correspondenceRecords,
    saveCorrespondence,
  } = useData();

  // Step 1: Template & batch metadata
  const [customTemplates, setCustomTemplates] = useState<SavedCustomLetterTemplate[]>(() =>
    loadCustomLetterTemplates()
  );
  const [templateKey, setTemplateKey] = useState<string>('cp204_initial_reminder');
  const [ya, setYa] = useState<string>(() => String(new Date().getFullYear()));
  const [periodLabel, setPeriodLabel] = useState<string>('');
  const [letterDate, setLetterDate] = useState<string>(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [commonRemarks, setCommonRemarks] = useState<string>('');
  const [includeRemarksInBody, setIncludeRemarksInBody] = useState<boolean>(false);
  const [includeLetterhead, setIncludeLetterhead] = useState<boolean>(true);
  const [letterheadConfig, setLetterheadConfig] = useState<FirmLetterheadConfig>(() =>
    loadFirmLetterheadConfig()
  );
  const [previewLogoError, setPreviewLogoError] = useState<boolean>(false);

  // Inline custom template create / import / clone / edit / delete state
  const [templateEditorOpen, setTemplateEditorOpen] = useState<boolean>(false);
  const [editingCustomTemplateId, setEditingCustomTemplateId] = useState<string | null>(null);
  const [templateEditorOriginNote, setTemplateEditorOriginNote] = useState<string>('');
  const [tplDraftName, setTplDraftName] = useState<string>('');
  const [tplDraftDescription, setTplDraftDescription] = useState<string>('');
  const [tplDraftSubject, setTplDraftSubject] = useState<string>('');
  const [tplDraftBody, setTplDraftBody] = useState<string>('');
  const [tplEditorError, setTplEditorError] = useState<string | null>(null);
  const [readingTemplateFile, setReadingTemplateFile] = useState<boolean>(false);
  const [confirmDeleteTemplateId, setConfirmDeleteTemplateId] = useState<string | null>(null);

  const localTemplateFileInputRef = useRef<HTMLInputElement | null>(null);
  const tplBodyTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Step 2: Checklist filters & selection
  const [clientSearch, setClientSearch] = useState<string>('');
  const [fyeMonthFilter, setFyeMonthFilter] = useState<string>('');
  const [moduleFilter, setModuleFilter] = useState<string>('');
  const [picFilter, setPicFilter] = useState<string>('');
  const [hideSkipped, setHideSkipped] = useState<boolean>(false);
  const [selectedClientKeys, setSelectedClientKeys] = useState<Set<string>>(() => new Set());

  // Step 3: Preview & Output options
  const [showSamplePreview, setShowSamplePreview] = useState<boolean>(false);
  const [sampleClientKey, setSampleClientKey] = useState<string>('');
  const [logToRegister, setLogToRegister] = useState<boolean>(true);
  const [actionStatus, setActionStatus] = useState<CorrespondenceActionStatus>('Completed');
  const [loggingProgress, setLoggingProgress] = useState<{ current: number; total: number } | null>(
    null
  );
  const [loggedBatchKey, setLoggedBatchKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const freshCustom = loadCustomLetterTemplates();
    setCustomTemplates(freshCustom);
    setTemplateKey((prev) =>
      findLetterTemplateByKey(prev, freshCustom) ? prev : LETTER_TEMPLATES[0].key
    );
    setError(null);
    setLoggingProgress(null);
    setLoggedBatchKey(null);
    setShowSamplePreview(false);
    setSelectedClientKeys(new Set());
    setClientSearch('');
    setFyeMonthFilter('');
    setModuleFilter('');
    setPicFilter('');
    setHideSkipped(false);
    setLetterDate(new Date().toISOString().slice(0, 10));
    setYa(String(new Date().getFullYear()));
    setPeriodLabel('');
    setCommonRemarks('');
    setIncludeRemarksInBody(false);
    setIncludeLetterhead(true);
    setLetterheadConfig(loadFirmLetterheadConfig());
    setPreviewLogoError(false);
    setLogToRegister(!isReadOnly);
    setActionStatus('Completed');
    setTemplateEditorOpen(false);
    setEditingCustomTemplateId(null);
    setTemplateEditorOriginNote('');
    setTplEditorError(null);
    setConfirmDeleteTemplateId(null);
  }, [open, isReadOnly]);

  // Precompute in-memory client lookup maps (zero extra Firestore queries)
  const { clientModulesMap, clientCp204Map, clientJobMap, moduleOptions, picOptions } =
    useMemo(() => {
      const modMap = new Map<string, Set<string>>();
      const cpMap = new Map<string, Cp204Record>();
      const jobMap = new Map<string, TaxJob>();
      const allModules = new Set<string>();
      const allPics = new Set<string>();
      const targetYa = ya.trim();

      const addMod = (normId: string, modName: string) => {
        if (!normId || !modName) return;
        let s = modMap.get(normId);
        if (!s) {
          s = new Set<string>();
          modMap.set(normId, s);
        }
        s.add(modName);
        allModules.add(modName);
      };

      for (const c of clients) {
        const norm = normalizeClientIdKey(c.clientId);
        if (c.taxPic?.trim()) allPics.add(c.taxPic.trim());
        if (c.category === 'Corporate') addMod(norm, 'Form C');
        else if (c.category === 'Individual') addMod(norm, 'Individual');
      }

      for (const j of jobs) {
        const norm = normalizeClientIdKey(j.clientId);
        if (!norm) continue;
        if (j.module?.trim()) addMod(norm, j.module.trim());
        if (j.taxPic?.trim()) allPics.add(j.taxPic.trim());

        const existing = jobMap.get(norm);
        const isExactYa = targetYa && (j.ya || '').trim() === targetYa;
        const existingIsExactYa = targetYa && (existing?.ya || '').trim() === targetYa;
        if (!existing || (isExactYa && !existingIsExactYa)) {
          jobMap.set(norm, j);
        }
      }

      for (const cp of cp204Records) {
        const norm = normalizeClientIdKey(cp.clientId);
        if (!norm) continue;
        addMod(norm, 'CP204');
        const existing = cpMap.get(norm);
        const isExactYa = targetYa && (cp.ya || '').trim() === targetYa;
        const existingIsExactYa = targetYa && (existing?.ya || '').trim() === targetYa;
        if (!existing || (isExactYa && !existingIsExactYa)) {
          cpMap.set(norm, cp);
        }
      }

      const preferredOrder = ['CP204', 'Form C', 'Form E', 'Individual', 'Ad Hoc'];
      const sortedModules = Array.from(allModules).sort((a, b) => {
        const ia = preferredOrder.indexOf(a);
        const ib = preferredOrder.indexOf(b);
        if (ia !== -1 && ib !== -1) return ia - ib;
        if (ia !== -1) return -1;
        if (ib !== -1) return 1;
        return a.localeCompare(b);
      });

      const sortedPics = Array.from(allPics).sort((a, b) => a.localeCompare(b));

      return {
        clientModulesMap: modMap,
        clientCp204Map: cpMap,
        clientJobMap: jobMap,
        moduleOptions: sortedModules,
        picOptions: sortedPics,
      };
    }, [clients, jobs, cp204Records, ya]);

  const sortedClients = useMemo(() => {
    return [...clients].sort((a, b) =>
      (a.clientName || '').localeCompare(b.clientName || '', undefined, { sensitivity: 'base' })
    );
  }, [clients]);

  const filteredClients = useMemo(() => {
    const q = clientSearch.trim().toLowerCase();
    const targetFyeMonth = fyeMonthFilter ? Number(fyeMonthFilter) : null;

    return sortedClients.filter((c) => {
      const skippedReason = getSkippedClientReason(c);
      if (hideSkipped && skippedReason) return false;

      if (targetFyeMonth) {
        const m = extractFyeMonth(c.fye);
        if (m !== targetFyeMonth) return false;
      }

      const norm = normalizeClientIdKey(c.clientId);
      if (moduleFilter) {
        const mods = clientModulesMap.get(norm);
        if (!mods || !mods.has(moduleFilter)) return false;
      }

      if (picFilter) {
        const matchedJob = clientJobMap.get(norm);
        const cPic = (c.taxPic || '').trim();
        const jPic = (matchedJob?.taxPic || '').trim();
        if (cPic !== picFilter && jPic !== picFilter) return false;
      }

      if (q) {
        const hay = [c.clientName, c.clientId, c.tin, c.companyNo, c.taxPic, c.clientStatus, c.fye]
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
    moduleFilter,
    picFilter,
    hideSkipped,
    clientModulesMap,
    clientJobMap,
  ]);

  const { filteredEligibleClients, filteredSkippedCount } = useMemo(() => {
    const eligible: ClientRecord[] = [];
    let skipped = 0;
    for (const c of filteredClients) {
      if (getSkippedClientReason(c)) {
        skipped += 1;
      } else {
        eligible.push(c);
      }
    }
    return { filteredEligibleClients: eligible, filteredSkippedCount: skipped };
  }, [filteredClients]);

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
      const matchedJob = clientJobMap.get(norm) ?? null;
      const matchedCp204 = clientCp204Map.get(norm) ?? null;
      const resolvedPic = (client.taxPic || matchedJob?.taxPic || '').trim();
      const refNo = buildSuggestedLetterRefNo(activeTemplate.key, client.clientId, letterDate);

      const placeholderValues = {
        client,
        fallbackFye: matchedCp204?.fye || matchedJob?.fye,
        ya: ya.trim(),
        letterDateIso: letterDate,
        pic: resolvedPic,
      };
      const resolvedCommonRemarks =
        includeRemarksInBody && commonRemarks.trim()
          ? replaceLetterPlaceholdersInText(commonRemarks.trim(), placeholderValues)
          : undefined;

      const rendered = activeTemplate.build({
        client,
        job: matchedJob,
        cp204Record: matchedCp204,
        ya: ya.trim(),
        pic: resolvedPic,
        letterDateIso: letterDate,
        referenceNo: refNo,
        periodLabel: periodLabel.trim() || undefined,
        commonRemarks: resolvedCommonRemarks,
      });

      const resolvedSubject = replaceLetterPlaceholdersInText(rendered.subject, placeholderValues);
      const resolvedBody = replaceLetterPlaceholdersInText(rendered.body, placeholderValues);
      const finalRendered = {
        ...rendered,
        subject: resolvedSubject,
        body: resolvedBody,
      };

      const payload: FormalTaxLetterPayload = {
        referenceNo: refNo,
        letterDateLabel: formatDateDDMMYYYY(letterDate),
        clientName: client.clientName,
        clientId: client.clientId,
        tin: client.tin || '',
        companyNo: client.companyNo || '',
        fye: formatClientFyeDisplay(client.fye || matchedCp204?.fye || matchedJob?.fye),
        ya: ya.trim() || '-',
        pic: resolvedPic,
        templateName: activeTemplate.shortLabel || activeTemplate.name,
        recipientName: finalRendered.recipientName,
        recipientAddress: finalRendered.recipientAddress,
        subject: finalRendered.subject,
        body: finalRendered.body,
        includeLetterhead,
        letterhead: letterheadConfig,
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
    activeTemplate,
    letterDate,
    ya,
    periodLabel,
    commonRemarks,
    includeRemarksInBody,
    includeLetterhead,
    letterheadConfig,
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

  const isBusy = loggingProgress !== null;

  const openNewBatchCustomTemplate = () => {
    setConfirmDeleteTemplateId(null);
    setTplEditorError(null);
    setEditingCustomTemplateId(null);
    setTplDraftName('');
    setTplDraftDescription('Reusable monthly batch letter template.');
    setTplDraftSubject('MONTHLY TAX REMINDER — {{clientName}} (YA {{ya}})');
    setTplDraftBody(BATCH_CUSTOM_STARTER_BODY);
    setTemplateEditorOriginNote(
      'Create a custom template or import a local .txt / .md / .docx file. Placeholders like {{clientName}}, {{tin}}, {{fye}}, {{ya}}, {{date}}, {{pic}} and ---PAGE BREAK--- auto-fill per client.'
    );
    setTemplateEditorOpen(true);
  };

  const openCloneBuiltInTemplate = () => {
    setConfirmDeleteTemplateId(null);
    setTplEditorError(null);
    setEditingCustomTemplateId(null);
    const cloned = extractRawTemplateForCloning(activeTemplate);
    setTplDraftName(cloned.name);
    setTplDraftDescription(cloned.description);
    setTplDraftSubject(cloned.subject);
    setTplDraftBody(cloned.body);
    setTemplateEditorOriginNote(
      `Cloned from protected standard template "${activeTemplate.shortLabel}". Saving creates a new editable custom template.`
    );
    setTemplateEditorOpen(true);
  };

  const openEditCustomTemplate = (tpl: SavedCustomLetterTemplate) => {
    setConfirmDeleteTemplateId(null);
    setTplEditorError(null);
    setEditingCustomTemplateId(tpl.id);
    setTplDraftName(tpl.name);
    setTplDraftDescription(tpl.description);
    setTplDraftSubject(tpl.subject);
    setTplDraftBody(tpl.body);
    setTemplateEditorOriginNote(
      'Editing your saved custom template. Placeholders and ---PAGE BREAK--- markers are preserved.'
    );
    setTemplateEditorOpen(true);
  };

  const insertTokenIntoTemplateDraftBody = (token: string) => {
    const el = tplBodyTextareaRef.current;
    if (!el) {
      setTplDraftBody((prev) => (prev ? `${prev} ${token}` : token));
      return;
    }
    const start = el.selectionStart ?? tplDraftBody.length;
    const end = el.selectionEnd ?? tplDraftBody.length;
    const next = tplDraftBody.slice(0, start) + token + tplDraftBody.slice(end);
    setTplDraftBody(next);
    window.requestAnimationFrame(() => {
      el.focus();
      const cursor = start + token.length;
      el.setSelectionRange(cursor, cursor);
    });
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

  const handleSaveBatchCustomTemplate = (saveAsNewCopy = false) => {
    setTplEditorError(null);
    try {
      const targetId = saveAsNewCopy ? undefined : editingCustomTemplateId || undefined;
      const { saved, all } = saveCustomLetterTemplate({
        id: targetId,
        name: tplDraftName,
        description: tplDraftDescription,
        subject: tplDraftSubject,
        body: tplDraftBody,
      });
      setCustomTemplates(all);
      setTemplateKey(saved.id);
      setTemplateEditorOpen(false);
      setEditingCustomTemplateId(null);
      showToast(
        targetId
          ? `Updated custom template "${saved.name}".`
          : `Saved reusable template "${saved.name}" — selected for batch generation.`,
        'success',
        3000
      );
    } catch (err) {
      setTplEditorError(
        err instanceof Error ? err.message : 'Could not save custom template.'
      );
    }
  };

  const handleConfirmDeleteBatchCustomTemplate = (id: string) => {
    const target = customTemplates.find((t) => t.id === id);
    const updated = deleteCustomLetterTemplate(id);
    setCustomTemplates(updated);
    setConfirmDeleteTemplateId(null);
    if (editingCustomTemplateId === id) {
      setTemplateEditorOpen(false);
      setEditingCustomTemplateId(null);
    }
    if (templateKey === id) {
      setTemplateKey(LETTER_TEMPLATES[0].key);
    }
    showToast(
      `Deleted custom template "${target?.name || 'Template'}".`,
      'info',
      2800
    );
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
    setModuleFilter('');
    setPicFilter('');
    setHideSkipped(false);
  };

  const hasChecklistFilters = Boolean(
    clientSearch.trim() || fyeMonthFilter || moduleFilter || picFilter || hideSkipped
  );

  const persistBatchToRegister = async (): Promise<boolean> => {
    if (isReadOnly || preparedLetters.length === 0) return true;
    if (alreadyLoggedThisBatch) return true;

    setError(null);
    const total = preparedLetters.length;
    setLoggingProgress({ current: 0, total });

    // Pre-allocate sequential COR-XXXX IDs in memory to guarantee uniqueness across rapid writes
    const allocatedIds = correspondenceRecords.map((c) => c.correspondenceId || c.id);
    let savedCount = 0;

    try {
      for (let i = 0; i < total; i += 1) {
        const item = preparedLetters[i];
        const nextCorId = generateNextSequentialId('COR', allocatedIds);
        allocatedIds.push(nextCorId);

        const batchRemarkPrefix = periodLabel.trim()
          ? `[Batch: ${activeTemplate.shortLabel} · ${periodLabel.trim()}]`
          : `[Batch: ${activeTemplate.shortLabel}]`;
        const fullRemarks = commonRemarks.trim()
          ? `${batchRemarkPrefix} ${commonRemarks.trim()}`
          : batchRemarkPrefix;

        await saveCorrespondence({
          correspondenceId: nextCorId,
          clientId: item.client.clientId,
          clientName: item.client.clientName,
          ya: ya.trim(),
          jobId: item.matchedJob?.jobCode || '',
          dateReceived: letterDate,
          methodReceived: 'Email',
          category: activeTemplate.defaultCategory,
          letterType: activeTemplate.defaultLetterType,
          letterSubject: item.rendered.subject,
          letterReferenceNo: item.refNo,
          detailedInformation: item.rendered.body.slice(0, 3000),
          dueDate: '',
          actionRequired: '',
          pic: item.pic,
          actionStatus,
          actionDate: letterDate,
          remarks: fullRemarks,
          attachmentUrl: '',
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
        `Logged ${savedCount} generated ${savedCount === 1 ? 'letter' : 'letters'} to register with audit trail.`,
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
    if (!isReadOnly && logToRegister && !alreadyLoggedThisBatch) {
      const ok = await persistBatchToRegister();
      if (!ok) return;
    }
    await exportBatchFormalTaxLettersPdf(preparedLetters.map((p) => p.payload));
  };

  const handlePrintCombined = async () => {
    if (preparedLetters.length === 0) {
      setError('Please select at least 1 active client before printing.');
      return;
    }
    setError(null);
    if (!isReadOnly && logToRegister && !alreadyLoggedThisBatch) {
      const ok = await persistBatchToRegister();
      if (!ok) return;
    }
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

              <button
                type="button"
                disabled={isBusy}
                onClick={openNewBatchCustomTemplate}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-teal-800 bg-white border border-teal-300 rounded-md hover:bg-teal-50 disabled:opacity-50"
              >
                <BookmarkPlus className="w-3.5 h-3.5" />
                New / Import Template
              </button>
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
                      Standard template (protected)
                    </span>
                    <span className="text-slate-400 hidden sm:inline truncate">
                      — clone into a custom template to modify wording
                    </span>
                  </>
                ) : (
                  <>
                    <span className="px-1.5 py-0.5 rounded bg-teal-100 text-teal-800 font-semibold text-[10px] shrink-0">
                      Custom Template
                    </span>
                    <span className="text-slate-600 truncate">
                      Editable reusable template — placeholders auto-fill for each selected client
                    </span>
                  </>
                )}
              </div>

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
            </div>

            {/* Inline Delete Confirmation (no window.confirm) */}
            {confirmDeleteTemplateId && activeCustomTemplate?.id === confirmDeleteTemplateId && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-md bg-rose-50 border border-rose-200 text-xs text-rose-900">
                <span>
                  Delete custom template{' '}
                  <strong className="font-semibold">
                    &ldquo;{activeCustomTemplate.name}&rdquo;
                  </strong>
                  ? Previously generated letters remain in the register.
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteTemplateId(null)}
                    className="px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded hover:bg-slate-100"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handleConfirmDeleteBatchCustomTemplate(activeCustomTemplate.id)
                    }
                    className="px-2.5 py-1 text-[11px] font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded"
                  >
                    Confirm Delete
                  </button>
                </div>
              </div>
            )}

            {/* Inline Create / Import / Edit Reusable Template Drawer */}
            {templateEditorOpen && (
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

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  <div>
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
                  <div>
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
                          onClick={() => insertTokenIntoTemplateDraftBody(item.token)}
                          className="px-1.5 py-0.5 rounded bg-slate-100 hover:bg-teal-100 border border-slate-200 font-mono text-slate-700"
                        >
                          {item.token}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() =>
                          insertTokenIntoTemplateDraftBody(`\n${LETTER_PAGE_BREAK_MARKER}\n`)
                        }
                        className="px-1.5 py-0.5 rounded bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-800 font-medium"
                      >
                        + Page Break
                      </button>
                    </div>
                  </div>
                  <textarea
                    ref={tplBodyTextareaRef}
                    rows={7}
                    maxLength={12000}
                    value={tplDraftBody}
                    onChange={(e) => setTplDraftBody(e.target.value)}
                    className={`${inputCls} font-sans leading-relaxed`}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setTemplateEditorOpen(false);
                      setEditingCustomTemplateId(null);
                      setTplEditorError(null);
                    }}
                    className="px-3 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-md hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  {editingCustomTemplateId && (
                    <button
                      type="button"
                      onClick={() => handleSaveBatchCustomTemplate(true)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-teal-800 bg-white border border-teal-300 rounded-md hover:bg-teal-50"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      Save as New Copy
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleSaveBatchCustomTemplate(false)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {editingCustomTemplateId ? 'Update Template' : 'Save Template'}
                  </button>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-9">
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
              <div className="md:col-span-3 pb-1">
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
            </div>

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
          </section>

          {/* STEP 2: Searchable Client Checklist with Quick Filters */}
          <section className="border border-slate-200 rounded-lg bg-white overflow-hidden">
            <div className="px-3.5 py-2.5 bg-slate-50/80 border-b border-slate-200 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-teal-700 text-white text-[11px] font-bold">
                    2
                  </span>
                  <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wide">
                    Select Clients
                  </h4>
                  <span className="text-[11px] text-slate-500">
                    ({filteredEligibleClients.length} active
                    {filteredSkippedCount > 0 ? ` · ${filteredSkippedCount} flagged & skipped` : ''})
                  </span>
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
                      Reset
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
                    Clear ({preparedLetters.length})
                  </button>
                </div>
              </div>

              {/* Quick Filters Row */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2 items-center">
                <div className="lg:col-span-4 relative">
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
                    aria-label="Filter by FYE Month"
                    disabled={isBusy}
                    value={fyeMonthFilter}
                    onChange={(e) => setFyeMonthFilter(e.target.value)}
                    className={inputCls}
                  >
                    <option value="">All FYE Months</option>
                    {FYE_MONTH_OPTIONS.map((m) => (
                      <option key={m.value} value={m.value}>
                        FYE: {m.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="lg:col-span-2">
                  <select
                    aria-label="Filter by Module"
                    disabled={isBusy}
                    value={moduleFilter}
                    onChange={(e) => setModuleFilter(e.target.value)}
                    className={inputCls}
                  >
                    <option value="">All Modules</option>
                    {moduleOptions.map((mod) => (
                      <option key={mod} value={mod}>
                        {mod}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="lg:col-span-2">
                  <select
                    aria-label="Filter by PIC"
                    disabled={isBusy}
                    value={picFilter}
                    onChange={(e) => setPicFilter(e.target.value)}
                    className={inputCls}
                  >
                    <option value="">All PICs</option>
                    {picOptions.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="lg:col-span-2 flex items-center justify-end">
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer select-none whitespace-nowrap">
                    <input
                      type="checkbox"
                      disabled={isBusy}
                      checked={hideSkipped}
                      onChange={(e) => setHideSkipped(e.target.checked)}
                      className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                    />
                    <span>Hide skipped</span>
                  </label>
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
                    <th className="px-2.5 py-1.5 text-left font-semibold whitespace-nowrap">FYE</th>
                    <th className="px-2.5 py-1.5 text-left font-semibold whitespace-nowrap">PIC</th>
                    <th className="px-2.5 py-1.5 text-left font-semibold whitespace-nowrap">
                      Status / Scope
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredClients.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                        No clients match the current checklist filters.
                      </td>
                    </tr>
                  ) : (
                    filteredClients.map((client) => {
                      const key = client.id || client.clientId;
                      const skippedReason = getSkippedClientReason(client);
                      const isChecked = !skippedReason && selectedClientKeys.has(key);
                      const norm = normalizeClientIdKey(client.clientId);
                      const mods = Array.from(clientModulesMap.get(norm) || []).slice(0, 3);
                      const fyeDisp = formatClientFyeDisplay(client.fye);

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
                          <td className="px-2.5 py-1.5 whitespace-nowrap text-[11px] text-slate-600">
                            {fyeDisp}
                          </td>
                          <td className="px-2.5 py-1.5 whitespace-nowrap text-[11px] text-slate-600">
                            {client.taxPic || '—'}
                          </td>
                          <td className="px-2.5 py-1.5 whitespace-nowrap">
                            {skippedReason ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-800 border border-amber-300">
                                <AlertTriangle className="w-3 h-3 shrink-0" />
                                {skippedReason} · Skipped
                              </span>
                            ) : (
                              <div className="flex flex-wrap items-center gap-1">
                                <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
                                  {client.clientStatus || 'Active'}
                                </span>
                                {mods.map((m) => (
                                  <span
                                    key={m}
                                    className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] bg-slate-100 text-slate-600"
                                  >
                                    {m}
                                  </span>
                                ))}
                              </div>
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
                    <span className="font-mono">{formatDateDDMMYYYY(letterDate)}</span>
                    {alreadyLoggedThisBatch && (
                      <span className="ml-2 inline-flex items-center gap-1 text-emerald-700 font-semibold">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Logged to Register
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
                <label className="inline-flex items-center gap-2 text-xs text-slate-800 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    disabled={isBusy}
                    checked={logToRegister}
                    onChange={(e) => setLogToRegister(e.target.checked)}
                    className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                  />
                  <span className="font-medium">
                    Log to Register as &ldquo;Generated (Outgoing)&rdquo; with audit trail
                  </span>
                </label>

                {logToRegister && (
                  <div className="inline-flex items-center gap-1.5 text-[11px] text-slate-600">
                    <span>Register Status:</span>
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
                )}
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
                    const samplePages = splitLetterBodyIntoPages(activeSampleLetter.rendered.body);
                    const totalSamplePages = samplePages.length;
                    const renderBatchSampleHeader = () =>
                      includeLetterhead ? (
                        <div
                          className="flex flex-wrap items-center justify-between gap-3 pb-2"
                          style={{
                            borderBottom: `1.5px solid ${letterheadConfig.accentColor || '#790D16'}`,
                          }}
                        >
                          <div className="min-w-[180px] flex-1 text-left leading-tight space-y-0.5">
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
                                letterheadConfig.email?.trim(),
                                letterheadConfig.website?.trim(),
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </div>
                          </div>
                          <div className="shrink-0 flex items-center justify-end max-w-full">
                            {(() => {
                              const previewLogoH = clampLetterheadLogoHeightPx(
                                letterheadConfig.logoHeightPx
                              );
                              const logoSrc = getEffectiveLetterheadLogoSrc(letterheadConfig);
                              if (logoSrc && !previewLogoError) {
                                return (
                                  <img
                                    src={logoSrc}
                                    alt={`${letterheadConfig.firmName} Logo`}
                                    onError={() => setPreviewLogoError(true)}
                                    style={{
                                      height: `${previewLogoH}px`,
                                      width: 'auto',
                                      maxHeight: 'none',
                                      maxWidth: '100%',
                                    }}
                                    className="object-contain block"
                                  />
                                );
                              }
                              return (
                                <span
                                  className="inline-flex items-center justify-center px-2.5 rounded text-white font-bold tracking-wider"
                                  style={{
                                    backgroundColor: letterheadConfig.accentColor || '#790D16',
                                    height: `${previewLogoH}px`,
                                    minWidth: `${Math.round(previewLogoH * 1.4)}px`,
                                    fontSize: `${Math.round(Math.max(10, previewLogoH * 0.26))}px`,
                                  }}
                                >
                                  {getFirmMonogram(letterheadConfig.firmName)}
                                </span>
                              );
                            })()}
                          </div>
                        </div>
                      ) : (
                        <div className="py-2 px-3 rounded border border-dashed border-slate-300 bg-slate-50 text-center text-[10px] text-slate-400">
                          Pre-printed letterhead paper mode — digital header &amp; firm footer omitted
                        </div>
                      );

                    return samplePages.map((pageBody, pageIdx) => (
                      <div
                        key={pageIdx}
                        className="bg-white border border-slate-200 rounded-md p-4 text-[11px] text-slate-800 space-y-2.5"
                      >
                        {renderBatchSampleHeader()}

                        {pageIdx === 0 ? (
                          <>
                            <div className="flex flex-wrap justify-between gap-2 pb-2 border-b border-slate-200">
                              <div className="whitespace-pre-line">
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
                                <div>Ref: {activeSampleLetter.refNo}</div>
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
                            <div className="font-bold text-slate-900 uppercase">
                              RE: {activeSampleLetter.rendered.subject}
                            </div>
                          </>
                        ) : (
                          <div className="flex justify-between text-[10px] text-slate-500 font-mono">
                            <span>Our Ref: {activeSampleLetter.refNo}</span>
                            <span>
                              {activeSampleLetter.client.clientName} (YA{' '}
                              {activeSampleLetter.payload.ya})
                            </span>
                          </div>
                        )}

                        <div className="whitespace-pre-wrap leading-relaxed text-slate-700">
                          {pageBody}
                        </div>

                        {includeLetterhead ? (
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
                              Ref: {activeSampleLetter.refNo} · Private &amp; Confidential · Page{' '}
                              {pageIdx + 1} of {totalSamplePages}
                            </span>
                          </div>
                        ) : (
                          <div className="pt-1.5 text-[9.5px] flex justify-between text-slate-400">
                            <span>Ref: {activeSampleLetter.refNo}</span>
                            <span>
                              Page {pageIdx + 1} of {totalSamplePages}
                            </span>
                          </div>
                        )}
                      </div>
                    ));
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
                Logging {loggingProgress.current} of {loggingProgress.total} to register...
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
                  ? `Logged (${preparedLetters.length})`
                  : `Log to Register (${preparedLetters.length})`}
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
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              {loggingProgress
                ? `Logging ${loggingProgress.current}/${loggingProgress.total}...`
                : !isReadOnly && logToRegister && !alreadyLoggedThisBatch
                ? `Log & Export Combined PDF (${preparedLetters.length})`
                : `Export Combined PDF (${preparedLetters.length})`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
