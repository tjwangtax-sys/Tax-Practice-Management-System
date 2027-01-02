import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FileText,
  Layers,
  Search,
  X,
  FileCode2,
  Upload,
  Trash2,
  Pencil,
  Check,
  ArrowRight,
  Users,
  History,
  Download,
  Eye,
  Plus,
} from 'lucide-react';
import {
  ClientRecord,
  CorrespondenceActionStatus,
  CorrespondenceRecord,
} from '../../types/tpms';
import { useAuth } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import { StatusPill } from '../../components/StatusPill';
import { RemarksPreviewCell } from '../../components/RemarksPreviewCell';
import { formatDateDDMMYYYY } from '../../lib/deadlineUtils';
import {
  exportBatchFormalTaxLettersPdf,
  exportFormalTaxLetterPdf,
  FormalTaxLetterPayload,
  loadLetterTypographyPreference,
} from '../../lib/exportUtils';
import {
  findClientRecordForRow,
  getClientAttentionHintByLookup,
  getClientNameHighlightClassByLookup,
} from '../../lib/jobUtils';
import { showToast } from '../../lib/toast';
import { ClientModal } from '../ClientMaster/ClientModal';
import {
  clearLocalCustomLetterTemplates,
  formatClientFyeDisplay,
  formatLetterDateOrTodayDDMMYYYY,
  LETTER_TEMPLATES,
  loadCustomLetterTemplates,
  SavedCustomLetterTemplate,
  stripLegacyAddressPlaceholder,
} from './letterTemplates';
import { GenerateLetterModal } from './GenerateLetterModal';
import { BatchGenerateLettersModal } from './BatchGenerateLettersModal';

type TemplateTypeFilter = 'all' | 'custom' | 'standard';
type HistoryModeFilter = 'all' | 'single' | 'batch';
export type LettersSection = 'templates' | 'history';

interface TemplateCatalogItem {
  key: string;
  name: string;
  group: string;
  description: string;
  subjectPreview: string;
  isCustom: boolean;
  searchableText: string;
}

interface LettersSubViewProps {
  onTemplatesCountChange?: (totalCount: number) => void;
  activeSection?: LettersSection;
  onSectionChange?: (section: LettersSection) => void;
}

function getHistoryStatusColor(st: CorrespondenceActionStatus): string {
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
  }
}

export const LettersSubView: React.FC<LettersSubViewProps> = ({
  onTemplatesCountChange,
  activeSection,
  onSectionChange,
}) => {
  const { isManagerOrAdmin, isReadOnly, hasFullOperationalAccess } = useAuth();
  const {
    clients,
    settings,
    customLetterTemplates,
    firmLetterhead,
    generatedLetterRecords,
    saveSharedCustomLetterTemplate,
    deleteSharedCustomLetterTemplate,
    deleteCorrespondence,
    batchDeleteCorrespondences,
  } = useData();
  const canManageTemplates = isManagerOrAdmin;

  const [internalSection, setInternalSection] = useState<LettersSection>(
    activeSection ?? 'templates'
  );
  const currentSection: LettersSection = activeSection ?? internalSection;

  const handleChangeSection = (next: LettersSection) => {
    setInternalSection(next);
    onSectionChange?.(next);
  };

  // Template catalog state
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<TemplateTypeFilter>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [legacyLocalTemplates, setLegacyLocalTemplates] = useState<SavedCustomLetterTemplate[]>(
    () => loadCustomLetterTemplates()
  );
  const [importingLocal, setImportingLocal] = useState(false);

  // Generated letters history state
  const [historySearch, setHistorySearch] = useState('');
  const [historyModeFilter, setHistoryModeFilter] = useState<HistoryModeFilter>('all');
  const [historyYaFilter, setHistoryYaFilter] = useState('');
  const [historyTemplateFilter, setHistoryTemplateFilter] = useState('');
  const [confirmDeleteHistoryId, setConfirmDeleteHistoryId] = useState<string | null>(null);
  const [deletingHistoryId, setDeletingHistoryId] = useState<string | null>(null);
  const [exportingHistoryId, setExportingHistoryId] = useState<string | null>(null);
  const [selectedHistoryIds, setSelectedHistoryIds] = useState<Set<string>>(() => new Set());
  const [confirmBatchDeleteHistory, setConfirmBatchDeleteHistory] = useState(false);
  const [deletingBatchHistory, setDeletingBatchHistory] = useState(false);
  const [exportingSelectedHistoryPdf, setExportingSelectedHistoryPdf] = useState(false);
  const selectAllHistoryCheckboxRef = useRef<HTMLInputElement | null>(null);
  const [profileClient, setProfileClient] = useState<ClientRecord | null>(null);

  // Modals state
  const [generatorOpen, setGeneratorOpen] = useState(false);
  const [editingHistoryLetter, setEditingHistoryLetter] = useState<CorrespondenceRecord | null>(
    null
  );
  const [selectedTemplateKey, setSelectedTemplateKey] = useState<string | undefined>(undefined);
  const [selectedSourceMode, setSelectedSourceMode] = useState<'template' | 'custom' | 'upload'>(
    'template'
  );
  const [openInTemplateEditor, setOpenInTemplateEditor] = useState(false);
  const [batchOpen, setBatchOpen] = useState(false);

  useEffect(() => {
    onTemplatesCountChange?.(LETTER_TEMPLATES.length + customLetterTemplates.length);
  }, [customLetterTemplates.length, onTemplatesCountChange]);

  const unmigratedLocalTemplates = useMemo(() => {
    if (!canManageTemplates || legacyLocalTemplates.length === 0) return [];
    const existingNames = new Set(
      customLetterTemplates.map((t) => t.name.trim().toLowerCase())
    );
    const existingIds = new Set(customLetterTemplates.map((t) => t.id));
    return legacyLocalTemplates.filter(
      (t) => !existingIds.has(t.id) && !existingNames.has(t.name.trim().toLowerCase())
    );
  }, [canManageTemplates, legacyLocalTemplates, customLetterTemplates]);

  const handleImportLegacyLocalTemplates = async () => {
    if (!canManageTemplates || unmigratedLocalTemplates.length === 0) return;
    setImportingLocal(true);
    let importedCount = 0;
    try {
      for (const tpl of unmigratedLocalTemplates) {
        await saveSharedCustomLetterTemplate({
          name: tpl.name,
          group: tpl.group || 'Custom / General',
          description: tpl.description,
          subject: tpl.subject,
          body: tpl.body,
          defaultCategory: tpl.defaultCategory,
          defaultLetterType: tpl.defaultLetterType,
        });
        importedCount += 1;
      }
      clearLocalCustomLetterTemplates();
      setLegacyLocalTemplates([]);
      showToast(
        `Imported ${importedCount} local ${importedCount === 1 ? 'template' : 'templates'} into the shared firm library.`,
        'success',
        3200
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Could not import local templates.',
        'error',
        3600
      );
    } finally {
      setImportingLocal(false);
    }
  };

  // Precompute searchable index for built-in templates (name, description, subject, body) once
  const builtInItems = useMemo<TemplateCatalogItem[]>(() => {
    return LETTER_TEMPLATES.map((tpl) => {
      const sample = tpl.build({
        client: null,
        job: null,
        cp204Record: null,
        ya: '{{ya}}',
        pic: '{{pic}}',
        letterDateIso: '',
        referenceNo: '',
      });
      return {
        key: tpl.key,
        name: tpl.name,
        group: tpl.group,
        description: tpl.description,
        subjectPreview: sample.subject,
        isCustom: false,
        searchableText: [
          tpl.name,
          tpl.shortLabel,
          tpl.group,
          tpl.description,
          sample.subject,
          sample.body,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase(),
      };
    });
  }, []);

  const customItems = useMemo<TemplateCatalogItem[]>(() => {
    return customLetterTemplates.map((tpl) => {
      const cat = tpl.group || 'Custom / General';
      return {
        key: tpl.id,
        name: tpl.name,
        group: cat,
        description: tpl.description || 'Shared reusable firm letter template.',
        subjectPreview: tpl.subject,
        isCustom: true,
        searchableText: [tpl.name, cat, tpl.description, tpl.subject, tpl.body]
          .filter(Boolean)
          .join(' ')
          .toLowerCase(),
      };
    });
  }, [customLetterTemplates]);

  const allItems = useMemo<TemplateCatalogItem[]>(
    () => [...customItems, ...builtInItems],
    [customItems, builtInItems]
  );

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allItems.filter((item) => {
      if (typeFilter === 'custom' && !item.isCustom) return false;
      if (typeFilter === 'standard' && item.isCustom) return false;
      if (q && !item.searchableText.includes(q)) return false;
      return true;
    });
  }, [allItems, search, typeFilter]);

  // Generated Letters History derived filter lists and counts (in-memory only)
  const historyCounts = useMemo(() => {
    let single = 0;
    let batch = 0;
    for (const r of generatedLetterRecords) {
      if (r.generationMode === 'batch') batch += 1;
      else single += 1;
    }
    return {
      all: generatedLetterRecords.length,
      single,
      batch,
    };
  }, [generatedLetterRecords]);

  const historyYaOptions = useMemo(() => {
    const set = new Set<string>();
    for (const r of generatedLetterRecords) {
      if (r.ya?.trim()) set.add(r.ya.trim());
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [generatedLetterRecords]);

  const historyTemplateOptions = useMemo(() => {
    const set = new Set<string>();
    for (const r of generatedLetterRecords) {
      const label = (r.letterTemplateName || r.letterTemplateKey || '').trim();
      if (label) set.add(label);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [generatedLetterRecords]);

  const filteredHistoryRecords = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return generatedLetterRecords.filter((r) => {
      const mode = r.generationMode === 'batch' ? 'batch' : 'single';
      if (historyModeFilter !== 'all' && mode !== historyModeFilter) return false;
      if (historyYaFilter && (r.ya || '').trim() !== historyYaFilter) return false;
      if (historyTemplateFilter) {
        const tplLabel = (r.letterTemplateName || r.letterTemplateKey || '').trim();
        if (tplLabel !== historyTemplateFilter) return false;
      }
      if (q) {
        const hay = [
          r.correspondenceId,
          r.clientName,
          r.clientId,
          r.ya,
          r.letterTemplateName,
          r.letterTemplateKey,
          r.letterSubject,
          r.letterReferenceNo,
          r.pic,
          r.remarks,
          r.recipientName,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    generatedLetterRecords,
    historySearch,
    historyModeFilter,
    historyYaFilter,
    historyTemplateFilter,
  ]);

  const hasHistoryFilters = Boolean(
    historySearch.trim() ||
      historyModeFilter !== 'all' ||
      historyYaFilter ||
      historyTemplateFilter
  );

  // Batch selection derived state for Generated History table (filtered rows only)
  const selectedFilteredHistoryRecords = useMemo(
    () => filteredHistoryRecords.filter((r) => selectedHistoryIds.has(r.id)),
    [filteredHistoryRecords, selectedHistoryIds]
  );

  const selectedHistoryCount = selectedFilteredHistoryRecords.length;
  const allFilteredHistorySelected =
    filteredHistoryRecords.length > 0 && selectedHistoryCount === filteredHistoryRecords.length;
  const someFilteredHistorySelected =
    selectedHistoryCount > 0 && !allFilteredHistorySelected;

  useEffect(() => {
    if (selectAllHistoryCheckboxRef.current) {
      selectAllHistoryCheckboxRef.current.indeterminate = someFilteredHistorySelected;
    }
  }, [someFilteredHistorySelected]);

  // Prune selected IDs automatically when records are deleted or when filters change
  useEffect(() => {
    const visibleIds = new Set(filteredHistoryRecords.map((r) => r.id));
    setSelectedHistoryIds((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<string>();
      prev.forEach((id) => {
        if (visibleIds.has(id)) {
          next.add(id);
        } else {
          changed = true;
        }
      });
      return changed ? next : prev;
    });
  }, [filteredHistoryRecords]);

  useEffect(() => {
    if (selectedHistoryCount === 0 && confirmBatchDeleteHistory) {
      setConfirmBatchDeleteHistory(false);
    }
  }, [selectedHistoryCount, confirmBatchDeleteHistory]);

  const toggleSelectHistoryRow = (id: string) => {
    setConfirmBatchDeleteHistory(false);
    setSelectedHistoryIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const toggleSelectAllFilteredHistory = () => {
    setConfirmBatchDeleteHistory(false);
    if (allFilteredHistorySelected) {
      setSelectedHistoryIds(new Set());
    } else {
      setSelectedHistoryIds(new Set(filteredHistoryRecords.map((r) => r.id)));
    }
  };

  const handleClearHistorySelection = () => {
    setConfirmBatchDeleteHistory(false);
    setSelectedHistoryIds(new Set());
  };

  const openGenerateFromTemplate = (tplKey: string, editTemplate = false) => {
    setEditingHistoryLetter(null);
    setSelectedSourceMode('template');
    setSelectedTemplateKey(tplKey);
    setOpenInTemplateEditor(Boolean(editTemplate && canManageTemplates));
    setGeneratorOpen(true);
  };

  const openGenerateCustomMode = (mode: 'custom' | 'upload') => {
    setEditingHistoryLetter(null);
    setSelectedSourceMode(mode);
    setSelectedTemplateKey(undefined);
    setOpenInTemplateEditor(false);
    setGeneratorOpen(true);
  };

  const openHistoryLetterModal = (record: CorrespondenceRecord) => {
    setEditingHistoryLetter(record);
    setSelectedTemplateKey(record.letterTemplateKey || undefined);
    setSelectedSourceMode('template');
    setOpenInTemplateEditor(false);
    setGeneratorOpen(true);
  };

  const handleOpenClientProfile = (clientId?: string, clientName?: string) => {
    const matched = findClientRecordForRow(clients, { clientId, clientName });
    if (matched) {
      setProfileClient(matched);
    } else {
      showToast('Client profile not found in Client Master.', 'warning', 2500);
    }
  };

  const buildHistoryLetterPayload = (
    record: CorrespondenceRecord,
    savedTypography = loadLetterTypographyPreference()
  ): FormalTaxLetterPayload => {
    const matchedClient = findClientRecordForRow(clients, {
      clientId: record.clientId,
      clientName: record.clientName,
    });
    const cleanRef = (record.letterReferenceNo || '').trim();
    const rawSubject = (record.letterSubject || '').trim();
    const cleanSubject = rawSubject === '(No Subject)' ? '' : rawSubject;

    return {
      referenceNo: cleanRef,
      includeReference: Boolean(cleanRef),
      correspondenceId: record.correspondenceId,
      letterDateLabel: formatLetterDateOrTodayDDMMYYYY(record.dateReceived),
      clientName: matchedClient?.clientName || record.clientName || 'Client',
      clientId: matchedClient?.clientId || record.clientId || '-',
      tin: matchedClient?.tin || '',
      companyNo: matchedClient?.companyNo || '',
      fye: formatClientFyeDisplay(matchedClient?.fye),
      ya: record.ya || '-',
      pic: (record.pic || matchedClient?.taxPic || '').trim(),
      templateName: record.letterTemplateName || record.letterTemplateKey || 'Generated Letter',
      recipientName: record.recipientName || record.clientName || '',
      recipientAddress: stripLegacyAddressPlaceholder(record.recipientAddress),
      subject: cleanSubject,
      body: record.letterBody || record.detailedInformation || '',
      includeLetterhead: true,
      letterhead: firmLetterhead,
      fontFamily: savedTypography.fontFamily,
      fontSizePt: savedTypography.fontSizePt,
    };
  };

  const handleExportHistoryPdf = async (record: CorrespondenceRecord) => {
    setExportingHistoryId(record.id);
    try {
      await exportFormalTaxLetterPdf(buildHistoryLetterPayload(record));
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Could not export generated letter PDF.',
        'error',
        3400
      );
    } finally {
      setExportingHistoryId(null);
    }
  };

  const handleExportSelectedHistoryPdf = async () => {
    if (selectedFilteredHistoryRecords.length === 0) return;
    setExportingSelectedHistoryPdf(true);
    try {
      const savedTypography = loadLetterTypographyPreference();
      const payloads = selectedFilteredHistoryRecords.map((record) =>
        buildHistoryLetterPayload(record, savedTypography)
      );
      const today = new Date().toISOString().slice(0, 10);
      await exportBatchFormalTaxLettersPdf(
        payloads,
        `Generated_Letters_Selected_${payloads.length}_${today}.pdf`
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Could not export selected generated letters PDF.',
        'error',
        3600
      );
    } finally {
      setExportingSelectedHistoryPdf(false);
    }
  };

  const handleConfirmDeleteHistoryLetter = async (id: string, label: string) => {
    if (!hasFullOperationalAccess) return;
    setDeletingHistoryId(id);
    try {
      await deleteCorrespondence(id);
      setConfirmDeleteHistoryId(null);
      setSelectedHistoryIds((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      showToast(`Deleted generated letter "${label}".`, 'info', 2800);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Could not delete generated letter.',
        'error',
        3400
      );
    } finally {
      setDeletingHistoryId(null);
    }
  };

  const handleConfirmBatchDeleteHistory = async () => {
    if (!hasFullOperationalAccess || selectedFilteredHistoryRecords.length === 0) return;
    const targetIds = selectedFilteredHistoryRecords.map((r) => r.id);
    setDeletingBatchHistory(true);
    try {
      const deletedCount = await batchDeleteCorrespondences(
        targetIds,
        `Bulk deleted ${targetIds.length} generated ${
          targetIds.length === 1 ? 'letter' : 'letters'
        } from Generated History`
      );
      setSelectedHistoryIds(new Set());
      setConfirmBatchDeleteHistory(false);
      if (confirmDeleteHistoryId && targetIds.includes(confirmDeleteHistoryId)) {
        setConfirmDeleteHistoryId(null);
      }
      showToast(
        `Deleted ${deletedCount} generated ${deletedCount === 1 ? 'letter' : 'letters'} from Generated History.`,
        'info',
        3200
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Could not delete selected generated letters.',
        'error',
        3600
      );
    } finally {
      setDeletingBatchHistory(false);
    }
  };

  const handleConfirmDeleteCustomTemplate = async (id: string, name: string) => {
    if (!canManageTemplates) return;
    setDeletingId(id);
    try {
      await deleteSharedCustomLetterTemplate(id);
      setConfirmDeleteId(null);
      showToast(`Deleted shared custom template "${name}".`, 'info', 2800);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Could not delete shared custom template.',
        'error',
        3400
      );
    } finally {
      setDeletingId(null);
    }
  };

  const totalCount = allItems.length;
  const customCount = customItems.length;
  const standardCount = builtInItems.length;

  return (
    <div className="space-y-3.5">
      {currentSection === 'history' ? (
        <>
          {/* Generated Letters History Controls */}
          <div className="bg-white border border-slate-200 rounded-lg p-3.5 space-y-3 no-print">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
              <div className="relative flex-1 min-w-0">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  placeholder="Search generated letters by ID, client, ref no., template, YA, PIC, or subject..."
                  aria-label="Search generated letters history"
                  className="w-full pl-8 pr-8 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                />
                {historySearch && (
                  <button
                    type="button"
                    onClick={() => setHistorySearch('')}
                    aria-label="Clear generated history search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-700 rounded"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => openGenerateFromTemplate(LETTER_TEMPLATES[0].key, false)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Generate Letter
                </button>
                <button
                  type="button"
                  onClick={() => setBatchOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-md whitespace-nowrap"
                >
                  <Layers className="w-3.5 h-3.5" />
                  Batch Generate
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'all', label: 'All Generated', count: historyCounts.all },
                    { id: 'single', label: 'Single', count: historyCounts.single },
                    { id: 'batch', label: 'Batch', count: historyCounts.batch },
                  ] as Array<{ id: HistoryModeFilter; label: string; count: number }>
                ).map((tab) => {
                  const isActive = historyModeFilter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setHistoryModeFilter(tab.id)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border transition-colors ${
                        isActive
                          ? 'bg-teal-700 text-white border-teal-700'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <span>{tab.label}</span>
                      <span
                        className={`px-1.5 py-0.2 rounded text-[10px] font-mono tabular-nums ${
                          isActive ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {tab.count}
                      </span>
                    </button>
                  );
                })}

                {historyYaOptions.length > 0 && (
                  <select
                    value={historyYaFilter}
                    onChange={(e) => setHistoryYaFilter(e.target.value)}
                    className="px-2.5 py-1 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
                  >
                    <option value="">All YAs</option>
                    {historyYaOptions.map((yaVal) => (
                      <option key={yaVal} value={yaVal}>
                        YA {yaVal}
                      </option>
                    ))}
                  </select>
                )}

                {historyTemplateOptions.length > 0 && (
                  <select
                    value={historyTemplateFilter}
                    onChange={(e) => setHistoryTemplateFilter(e.target.value)}
                    className="px-2.5 py-1 text-xs bg-white border border-slate-200 rounded-md text-slate-700 max-w-[240px]"
                  >
                    <option value="">All Templates</option>
                    {historyTemplateOptions.map((tplName) => (
                      <option key={tplName} value={tplName}>
                        {tplName}
                      </option>
                    ))}
                  </select>
                )}

                {hasHistoryFilters && (
                  <button
                    type="button"
                    onClick={() => {
                      setHistorySearch('');
                      setHistoryModeFilter('all');
                      setHistoryYaFilter('');
                      setHistoryTemplateFilter('');
                    }}
                    className="px-2 py-1 text-[11px] font-medium text-teal-700 hover:text-teal-900 hover:underline"
                  >
                    Clear filters
                  </button>
                )}
              </div>

              <div className="text-[11px] text-slate-500">
                Showing{' '}
                <span className="font-mono font-semibold text-slate-700">
                  {filteredHistoryRecords.length}
                </span>{' '}
                of <span className="font-mono">{generatedLetterRecords.length}</span> generated{' '}
                {generatedLetterRecords.length === 1 ? 'letter' : 'letters'}
              </div>
            </div>
          </div>

          {/* Compact Batch Action Bar when 1+ rows are selected */}
          {selectedHistoryCount > 0 && (
            <div className="bg-teal-50/90 border border-teal-200 rounded-lg px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5 no-print">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex items-center px-2 py-0.5 rounded bg-teal-700 text-white text-xs font-semibold font-mono tabular-nums">
                  {selectedHistoryCount} selected
                </span>
                <button
                  type="button"
                  disabled={deletingBatchHistory || exportingSelectedHistoryPdf}
                  onClick={handleClearHistorySelection}
                  className="text-xs font-medium text-teal-800 hover:text-teal-950 hover:underline disabled:opacity-50"
                >
                  Clear
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {!confirmBatchDeleteHistory ? (
                  <>
                    <button
                      type="button"
                      disabled={deletingBatchHistory || exportingSelectedHistoryPdf}
                      onClick={() => void handleExportSelectedHistoryPdf()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-900 bg-white border border-teal-300 hover:bg-teal-100/70 rounded-md disabled:opacity-50"
                    >
                      <Download className="w-3.5 h-3.5 text-teal-700" />
                      {exportingSelectedHistoryPdf
                        ? 'Exporting PDF...'
                        : `Export Selected PDF (${selectedHistoryCount})`}
                    </button>

                    {hasFullOperationalAccess && (
                      <button
                        type="button"
                        disabled={deletingBatchHistory || exportingSelectedHistoryPdf}
                        onClick={() => setConfirmBatchDeleteHistory(true)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-rose-700 bg-white border border-rose-300 hover:bg-rose-50 rounded-md disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete Selected
                      </button>
                    )}
                  </>
                ) : (
                  <div className="flex flex-wrap items-center gap-2 bg-rose-50 border border-rose-200 rounded-md px-2.5 py-1">
                    <span className="text-xs font-semibold text-rose-800">
                      Delete {selectedHistoryCount} selected generated{' '}
                      {selectedHistoryCount === 1 ? 'letter' : 'letters'}?
                    </span>
                    <button
                      type="button"
                      disabled={deletingBatchHistory}
                      onClick={() => setConfirmBatchDeleteHistory(false)}
                      className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded disabled:opacity-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={deletingBatchHistory}
                      onClick={() => void handleConfirmBatchDeleteHistory()}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded disabled:opacity-50"
                    >
                      <Trash2 className="w-3 h-3" />
                      {deletingBatchHistory ? 'Deleting...' : 'Confirm Delete'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Generated Letters History Table */}
          {filteredHistoryRecords.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-lg px-6 py-12 text-center space-y-2.5">
              <div className="mx-auto w-9 h-9 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center">
                <History className="w-4 h-4" />
              </div>
              <div className="text-sm font-semibold text-slate-800">
                {generatedLetterRecords.length === 0
                  ? 'No generated letters saved yet'
                  : 'No generated letters match the current filters'}
              </div>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                {generatedLetterRecords.length === 0
                  ? 'Single and batch letters saved from the Letter Generator appear here so the Correspondence Register stays clean.'
                  : 'Try clearing a filter or adjusting your search keyword.'}
              </p>
              <div className="flex items-center justify-center gap-2 pt-1">
                {hasHistoryFilters ? (
                  <button
                    type="button"
                    onClick={() => {
                      setHistorySearch('');
                      setHistoryModeFilter('all');
                      setHistoryYaFilter('');
                      setHistoryTemplateFilter('');
                    }}
                    className="px-3 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-md"
                  >
                    Show All Generated Letters
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleChangeSection('templates')}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md"
                  >
                    Browse Letter Templates
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="max-h-[calc(100vh-250px)] overflow-auto">
                <table className="w-full text-xs border-collapse">
                  <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 text-slate-700 shadow-2xs">
                    <tr>
                      <th className="w-10 px-3 py-2.5 text-center no-print">
                        <input
                          ref={selectAllHistoryCheckboxRef}
                          type="checkbox"
                          checked={allFilteredHistorySelected}
                          onChange={toggleSelectAllFilteredHistory}
                          aria-label="Select all filtered generated letters"
                          title={
                            allFilteredHistorySelected
                              ? 'Deselect all filtered generated letters'
                              : 'Select all filtered generated letters'
                          }
                          className="rounded border-slate-300 text-teal-700 focus:ring-teal-600 cursor-pointer"
                        />
                      </th>
                      <th className="px-3 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wide whitespace-nowrap min-w-[125px]">
                        Letter ID
                      </th>
                      <th className="px-3 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wide whitespace-nowrap min-w-[100px]">
                        Date
                      </th>
                      <th className="px-3 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wide whitespace-nowrap min-w-[210px]">
                        Client
                      </th>
                      <th className="px-3 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wide whitespace-nowrap w-[70px]">
                        YA
                      </th>
                      <th className="px-3 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wide whitespace-nowrap min-w-[180px]">
                        Template
                      </th>
                      <th className="px-3 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wide whitespace-nowrap min-w-[250px]">
                        Subject &amp; Ref No.
                      </th>
                      <th className="px-3 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wide whitespace-nowrap min-w-[95px]">
                        PIC
                      </th>
                      <th className="px-3 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wide whitespace-nowrap min-w-[110px]">
                        Status
                      </th>
                      <th className="sticky right-0 z-20 bg-slate-50 px-3 py-2.5 text-right text-[11px] font-semibold uppercase tracking-wide whitespace-nowrap border-l border-slate-200 min-w-[155px] no-print">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredHistoryRecords.map((r) => {
                      const isBatch = r.generationMode === 'batch';
                      const isDeleting = confirmDeleteHistoryId === r.id;
                      const isRowSelected = selectedHistoryIds.has(r.id);
                      const clientAlertLookup = {
                        clientId: r.clientId,
                        clientName: r.clientName,
                      };
                      const clientNameClass = getClientNameHighlightClassByLookup(
                        clients,
                        clientAlertLookup,
                        settings
                      );
                      const attentionHint = getClientAttentionHintByLookup(
                        clients,
                        clientAlertLookup,
                        settings
                      );

                      return (
                        <tr
                          key={r.id}
                          onDoubleClick={(e) => {
                            if (
                              (e.target as HTMLElement)?.closest('a, button, input, select, textarea')
                            ) {
                              return;
                            }
                            openHistoryLetterModal(r);
                          }}
                          className={`group transition-colors align-top ${
                            isRowSelected
                              ? 'bg-teal-50/50 hover:bg-teal-50/80'
                              : 'hover:bg-slate-50/90'
                          }`}
                        >
                          <td className="w-10 px-3 py-2.5 text-center align-top no-print">
                            <input
                              type="checkbox"
                              checked={isRowSelected}
                              onChange={() => toggleSelectHistoryRow(r.id)}
                              aria-label={`Select generated letter ${r.correspondenceId || r.clientName}`}
                              className="mt-0.5 rounded border-slate-300 text-teal-700 focus:ring-teal-600 cursor-pointer"
                            />
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <div className="font-mono font-semibold text-slate-800">
                              {r.correspondenceId}
                            </div>
                            <span
                              className={`inline-flex items-center mt-0.5 px-1.5 py-0.2 rounded text-[10px] font-semibold ${
                                isBatch
                                  ? 'bg-sky-100 text-sky-800'
                                  : 'bg-teal-50 text-teal-800 border border-teal-200'
                              }`}
                            >
                              {isBatch ? 'Batch' : 'Single'}
                            </span>
                          </td>

                          <td className="px-3 py-2.5 font-mono text-slate-700 whitespace-nowrap">
                            {formatDateDDMMYYYY(r.dateReceived)}
                          </td>

                          <td className="px-3 py-2.5">
                            <button
                              type="button"
                              onClick={() => handleOpenClientProfile(r.clientId, r.clientName)}
                              className={`text-left font-medium leading-snug hover:underline cursor-pointer block ${clientNameClass}`}
                              title={
                                attentionHint
                                  ? `${r.clientName} — ${attentionHint} (Click to open Client Profile)`
                                  : `${r.clientName} — Click to open Client Profile`
                              }
                            >
                              {r.clientName}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenClientProfile(r.clientId, r.clientName)}
                              className="text-[11px] font-mono text-slate-400 hover:underline hover:text-teal-700 cursor-pointer block"
                            >
                              {r.clientId}
                            </button>
                          </td>

                          <td className="px-3 py-2.5 font-mono text-slate-700 whitespace-nowrap">
                            {r.ya || '—'}
                          </td>

                          <td className="px-3 py-2.5 max-w-[220px]">
                            <div
                              className="truncate text-slate-700 font-medium"
                              title={r.letterTemplateName || r.letterTemplateKey || 'Custom Letter'}
                            >
                              {r.letterTemplateName || r.letterTemplateKey || 'Custom Letter'}
                            </div>
                            {r.remarks && (
                              <div
                                className="truncate text-[10.5px] text-slate-400 mt-0.5"
                                title={r.remarks}
                              >
                                {r.remarks}
                              </div>
                            )}
                          </td>

                          <td className="px-3 py-2.5 max-w-[300px]">
                            <RemarksPreviewCell
                              text={r.letterSubject}
                              recordTitle={r.clientName}
                              recordId={r.correspondenceId || r.clientId}
                              fieldLabel="Generated Letter Preview"
                              textClassName="font-medium text-slate-900"
                              extraSections={[
                                { label: 'Reference No.', content: r.letterReferenceNo },
                                {
                                  label: 'Template',
                                  content: r.letterTemplateName || r.letterTemplateKey,
                                },
                                { label: 'Recipient', content: r.recipientName },
                                { label: 'Letter Content', content: r.detailedInformation },
                                { label: 'Remarks', content: r.remarks },
                              ]}
                            />
                            {r.letterReferenceNo && (
                              <div className="text-[11px] font-mono text-slate-500 mt-0.5 truncate">
                                Ref: {r.letterReferenceNo}
                              </div>
                            )}
                          </td>

                          <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">
                            {r.pic || '—'}
                          </td>

                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <StatusPill
                              group="CORRESPONDENCE_STATUS"
                              value={r.actionStatus}
                              customColor={getHistoryStatusColor(r.actionStatus)}
                            />
                          </td>

                          <td className="sticky right-0 z-10 bg-white group-hover:bg-slate-50 border-l border-slate-100 shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.08)] px-3 py-2.5 text-right whitespace-nowrap no-print">
                            {isDeleting ? (
                              <div className="inline-flex items-center justify-end gap-1">
                                <span className="text-[11px] font-medium text-rose-700 mr-1">
                                  Delete?
                                </span>
                                <button
                                  type="button"
                                  disabled={deletingHistoryId === r.id}
                                  onClick={() =>
                                    void handleConfirmDeleteHistoryLetter(
                                      r.id,
                                      r.correspondenceId || r.letterSubject
                                    )
                                  }
                                  className="p-1 rounded bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50"
                                  title="Confirm delete generated letter"
                                >
                                  <Check className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  disabled={deletingHistoryId === r.id}
                                  onClick={() => setConfirmDeleteHistoryId(null)}
                                  className="p-1 rounded bg-slate-200 text-slate-700 hover:bg-slate-300 disabled:opacity-50"
                                  title="Cancel"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                            ) : (
                              <div className="inline-flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openHistoryLetterModal(r)}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded"
                                  title={
                                    isReadOnly
                                      ? 'Open generated letter preview'
                                      : 'Open, preview, or edit generated letter'
                                  }
                                >
                                  <Eye className="w-3 h-3" />
                                  {isReadOnly ? 'View' : 'Open'}
                                </button>
                                <button
                                  type="button"
                                  disabled={exportingHistoryId === r.id}
                                  onClick={() => void handleExportHistoryPdf(r)}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-rose-700 bg-white border border-rose-200 hover:bg-rose-50 rounded disabled:opacity-50"
                                  title="Re-export saved letter as PDF"
                                >
                                  <Download className="w-3 h-3" />
                                  PDF
                                </button>
                                {hasFullOperationalAccess && (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteHistoryId(r.id)}
                                    className="p-1 rounded text-slate-400 hover:text-rose-700 hover:bg-rose-50 transition-colors"
                                    title="Delete generated letter from history"
                                    aria-label="Delete generated letter from history"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      ) : (
        <>
          {/* Top Search, Filter & Quick Actions Bar */}
          <div className="bg-white border border-slate-200 rounded-lg p-3.5 space-y-3 no-print">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
              {/* Live Template Search Input */}
              <div className="relative flex-1 min-w-0">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search templates by name, description, subject, or body..."
                  aria-label="Search letter templates"
                  className="w-full pl-8 pr-8 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    aria-label="Clear search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-700 rounded"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* Quick Actions */}
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => openGenerateCustomMode('custom')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md whitespace-nowrap"
                >
                  <FileCode2 className="w-3.5 h-3.5 text-teal-700" />
                  Custom Text
                </button>
                <button
                  type="button"
                  onClick={() => openGenerateCustomMode('upload')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5 text-teal-700" />
                  Upload File
                </button>
                <button
                  type="button"
                  onClick={() => setBatchOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-md whitespace-nowrap"
                >
                  <Layers className="w-3.5 h-3.5" />
                  Batch Generate
                </button>
              </div>
            </div>

            {/* Filter Segmented Control + Result Count */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'all', label: 'All Templates', count: totalCount },
                    { id: 'custom', label: 'Custom', count: customCount },
                    { id: 'standard', label: 'Standard', count: standardCount },
                  ] as Array<{ id: TemplateTypeFilter; label: string; count: number }>
                ).map((tab) => {
                  const isActive = typeFilter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setTypeFilter(tab.id)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border transition-colors ${
                        isActive
                          ? 'bg-teal-700 text-white border-teal-700'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <span>{tab.label}</span>
                      <span
                        className={`px-1.5 py-0.2 rounded text-[10px] font-mono tabular-nums ${
                          isActive ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {tab.count}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                <span className="inline-flex items-center gap-1 text-slate-500">
                  <Users className="w-3 h-3 text-teal-700" />
                  <span>
                    {canManageTemplates
                      ? 'Shared firm templates (Admin / Manager-HOD can edit or delete custom templates)'
                      : 'Shared firm templates (all staff can search & generate)'}
                  </span>
                </span>
                <span>
                  Showing{' '}
                  <span className="font-mono font-semibold text-slate-700">
                    {filteredItems.length}
                  </span>{' '}
                  of <span className="font-mono">{totalCount}</span> templates
                </span>
              </div>
            </div>

            {unmigratedLocalTemplates.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-md bg-teal-50 border border-teal-200 text-xs text-teal-900">
                <span>
                  Found{' '}
                  <strong className="font-semibold">{unmigratedLocalTemplates.length}</strong>{' '}
                  browser-local custom{' '}
                  {unmigratedLocalTemplates.length === 1 ? 'template' : 'templates'} on this device.
                  Import to share with all logged-in staff?
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={importingLocal}
                    onClick={() => {
                      clearLocalCustomLetterTemplates();
                      setLegacyLocalTemplates([]);
                    }}
                    className="px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded"
                  >
                    Dismiss
                  </button>
                  <button
                    type="button"
                    disabled={importingLocal}
                    onClick={() => void handleImportLegacyLocalTemplates()}
                    className="px-2.5 py-1 text-[11px] font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded disabled:opacity-50"
                  >
                    {importingLocal ? 'Importing...' : 'Import to Shared Library'}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Compact Single-Row-Per-Template Listing Table with Sticky Header */}
          {filteredItems.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-lg px-6 py-12 text-center space-y-2.5">
              <div className="mx-auto w-9 h-9 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center">
                <FileText className="w-4 h-4" />
              </div>
              <div className="text-sm font-semibold text-slate-800">
                {typeFilter === 'custom' && customCount === 0 && !search.trim()
                  ? 'No custom templates saved yet'
                  : 'No templates match your search'}
              </div>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                {typeFilter === 'custom' && customCount === 0 && !search.trim()
                  ? canManageTemplates
                    ? 'Create a custom letter or upload a local file and save it as a shared custom template for the entire firm.'
                    : 'No shared custom templates have been published by an Admin or Manager-HOD yet.'
                  : 'Try a different keyword or clear the current filter to browse all available templates.'}
              </p>
              <div className="flex items-center justify-center gap-2 pt-1">
                {(search.trim() || typeFilter !== 'all') && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearch('');
                      setTypeFilter('all');
                    }}
                    className="px-3 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-md"
                  >
                    Show All Templates
                  </button>
                )}
                {typeFilter === 'custom' && customCount === 0 && canManageTemplates && (
                  <button
                    type="button"
                    onClick={() => openGenerateCustomMode('custom')}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md"
                  >
                    Create Custom Letter
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="max-h-[calc(100vh-250px)] overflow-auto">
                <table className="w-full text-xs border-collapse">
                  <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 text-slate-700 shadow-2xs">
                    <tr>
                      <th className="px-3.5 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wide whitespace-nowrap min-w-[260px]">
                        Template Name
                      </th>
                      <th className="px-3.5 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wide whitespace-nowrap w-[92px]">
                        Type
                      </th>
                      <th className="px-3.5 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wide whitespace-nowrap min-w-[165px]">
                        Category
                      </th>
                      <th className="px-3.5 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wide whitespace-nowrap min-w-[240px]">
                        Subject Preview
                      </th>
                      <th className="px-3.5 py-2.5 text-right text-[11px] font-semibold uppercase tracking-wide whitespace-nowrap w-[205px]">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredItems.map((item) => {
                      const isDeleting = confirmDeleteId === item.key;
                      return (
                        <tr
                          key={item.key}
                          className="hover:bg-slate-50/90 transition-colors align-middle"
                        >
                          {/* Template Name + Short Description Subtitle */}
                          <td className="px-3.5 py-2.5 max-w-[340px]">
                            <div className="font-semibold text-slate-900 leading-snug">
                              {item.name}
                            </div>
                            {item.description && (
                              <div
                                className="text-[11px] text-slate-500 mt-0.5 truncate"
                                title={item.description}
                              >
                                {item.description}
                              </div>
                            )}
                          </td>

                          {/* Type Pill Badge */}
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            {item.isCustom ? (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-teal-100 text-teal-800 font-semibold text-[10.5px]">
                                Custom
                              </span>
                            ) : (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-medium text-[10.5px]">
                                Standard
                              </span>
                            )}
                          </td>

                          {/* Category */}
                          <td className="px-3 py-2.5 whitespace-nowrap text-slate-600">
                            {item.group}
                          </td>

                          {/* Subject Preview (Single-line truncated with title tooltip) */}
                          <td className="px-3 py-2.5 max-w-[300px]">
                            <div
                              className="truncate text-[11.5px] text-slate-600"
                              title={item.subjectPreview}
                            >
                              {item.subjectPreview || '—'}
                            </div>
                          </td>

                          {/* Actions */}
                          <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                            {isDeleting && canManageTemplates ? (
                              <div className="inline-flex items-center justify-end gap-1.5">
                                <span className="text-[11px] font-medium text-rose-700">
                                  Delete for all users?
                                </span>
                                <button
                                  type="button"
                                  disabled={deletingId === item.key}
                                  onClick={() =>
                                    void handleConfirmDeleteCustomTemplate(item.key, item.name)
                                  }
                                  className="p-1 rounded bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50"
                                  title="Confirm delete shared template"
                                  aria-label="Confirm delete shared template"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={deletingId === item.key}
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="p-1 rounded bg-slate-200 text-slate-700 hover:bg-slate-300 disabled:opacity-50"
                                  title="Cancel"
                                  aria-label="Cancel delete"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <div className="inline-flex items-center justify-end gap-1.5">
                                {item.isCustom && canManageTemplates && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => openGenerateFromTemplate(item.key, true)}
                                      title={`Edit shared custom template "${item.name}"`}
                                      aria-label={`Edit shared custom template ${item.name}`}
                                      className="p-1.5 rounded text-slate-500 hover:text-teal-700 hover:bg-teal-50 transition-colors"
                                    >
                                      <Pencil className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteId(item.key)}
                                      title={`Delete shared custom template "${item.name}"`}
                                      aria-label={`Delete shared custom template ${item.name}`}
                                      className="p-1.5 rounded text-slate-500 hover:text-rose-700 hover:bg-rose-50 transition-colors"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </>
                                )}
                                <button
                                  type="button"
                                  onClick={() => openGenerateFromTemplate(item.key, false)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11.5px] font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md transition-colors"
                                >
                                  <span>Generate Letter</span>
                                  <ArrowRight className="w-3 h-3" />
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {/* Modals */}
      <GenerateLetterModal
        open={generatorOpen}
        editing={editingHistoryLetter}
        initialTemplateKey={selectedTemplateKey}
        initialSourceMode={selectedSourceMode}
        initialEditTemplate={openInTemplateEditor}
        onClose={() => {
          setGeneratorOpen(false);
          setEditingHistoryLetter(null);
          setOpenInTemplateEditor(false);
        }}
      />

      <BatchGenerateLettersModal
        open={batchOpen}
        onClose={() => {
          setBatchOpen(false);
        }}
      />

      <ClientModal
        open={Boolean(profileClient)}
        client={profileClient}
        onClose={() => setProfileClient(null)}
      />
    </div>
  );
};
