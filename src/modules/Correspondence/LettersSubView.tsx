import React, { useEffect, useMemo, useState } from 'react';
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
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import { showToast } from '../../lib/toast';
import {
  clearLocalCustomLetterTemplates,
  LETTER_TEMPLATES,
  loadCustomLetterTemplates,
  SavedCustomLetterTemplate,
} from './letterTemplates';
import { GenerateLetterModal } from './GenerateLetterModal';
import { BatchGenerateLettersModal } from './BatchGenerateLettersModal';

type TemplateTypeFilter = 'all' | 'custom' | 'standard';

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
}

export const LettersSubView: React.FC<LettersSubViewProps> = ({
  onTemplatesCountChange,
}) => {
  const { isManagerOrAdmin } = useAuth();
  const {
    customLetterTemplates,
    saveSharedCustomLetterTemplate,
    deleteSharedCustomLetterTemplate,
  } = useData();
  const canManageTemplates = isManagerOrAdmin;

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<TemplateTypeFilter>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [legacyLocalTemplates, setLegacyLocalTemplates] = useState<SavedCustomLetterTemplate[]>(
    () => loadCustomLetterTemplates()
  );
  const [importingLocal, setImportingLocal] = useState(false);

  const [generatorOpen, setGeneratorOpen] = useState(false);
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
    return customLetterTemplates.map((tpl) => ({
      key: tpl.id,
      name: tpl.name,
      group: 'Shared Custom Templates',
      description: tpl.description || 'Shared reusable firm letter template.',
      subjectPreview: tpl.subject,
      isCustom: true,
      searchableText: [tpl.name, tpl.description, tpl.subject, tpl.body]
        .filter(Boolean)
        .join(' ')
        .toLowerCase(),
    }));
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

  const openGenerateFromTemplate = (tplKey: string, editTemplate = false) => {
    setSelectedSourceMode('template');
    setSelectedTemplateKey(tplKey);
    setOpenInTemplateEditor(Boolean(editTemplate && canManageTemplates));
    setGeneratorOpen(true);
  };

  const openGenerateCustomMode = (mode: 'custom' | 'upload') => {
    setSelectedSourceMode(mode);
    setSelectedTemplateKey(undefined);
    setOpenInTemplateEditor(false);
    setGeneratorOpen(true);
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
                  <th className="px-3 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wide whitespace-nowrap w-[92px]">
                    Type
                  </th>
                  <th className="px-3 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wide whitespace-nowrap min-w-[165px]">
                    Category
                  </th>
                  <th className="px-3 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wide whitespace-nowrap min-w-[240px]">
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

      {/* Modals */}
      <GenerateLetterModal
        open={generatorOpen}
        editing={null}
        initialTemplateKey={selectedTemplateKey}
        initialSourceMode={selectedSourceMode}
        initialEditTemplate={openInTemplateEditor}
        onClose={() => {
          setGeneratorOpen(false);
          setOpenInTemplateEditor(false);
        }}
      />

      <BatchGenerateLettersModal
        open={batchOpen}
        onClose={() => {
          setBatchOpen(false);
        }}
      />
    </div>
  );
};
