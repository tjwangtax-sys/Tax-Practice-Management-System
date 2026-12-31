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
} from 'lucide-react';
import { showToast } from '../../lib/toast';
import {
  deleteCustomLetterTemplate,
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
  const [customTemplates, setCustomTemplates] = useState<SavedCustomLetterTemplate[]>(() =>
    loadCustomLetterTemplates()
  );
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<TemplateTypeFilter>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [generatorOpen, setGeneratorOpen] = useState(false);
  const [selectedTemplateKey, setSelectedTemplateKey] = useState<string | undefined>(undefined);
  const [selectedSourceMode, setSelectedSourceMode] = useState<'template' | 'custom' | 'upload'>(
    'template'
  );
  const [openInTemplateEditor, setOpenInTemplateEditor] = useState(false);
  const [batchOpen, setBatchOpen] = useState(false);

  const refreshCustomTemplates = () => {
    const fresh = loadCustomLetterTemplates();
    setCustomTemplates(fresh);
    onTemplatesCountChange?.(LETTER_TEMPLATES.length + fresh.length);
  };

  useEffect(() => {
    onTemplatesCountChange?.(LETTER_TEMPLATES.length + customTemplates.length);
  }, [customTemplates.length, onTemplatesCountChange]);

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
    return customTemplates.map((tpl) => ({
      key: tpl.id,
      name: tpl.name,
      group: 'Saved Custom Templates',
      description: tpl.description || 'Reusable custom letter template.',
      subjectPreview: tpl.subject,
      isCustom: true,
      searchableText: [tpl.name, tpl.description, tpl.subject, tpl.body]
        .filter(Boolean)
        .join(' ')
        .toLowerCase(),
    }));
  }, [customTemplates]);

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
    setOpenInTemplateEditor(editTemplate);
    setGeneratorOpen(true);
  };

  const openGenerateCustomMode = (mode: 'custom' | 'upload') => {
    setSelectedSourceMode(mode);
    setSelectedTemplateKey(undefined);
    setOpenInTemplateEditor(false);
    setGeneratorOpen(true);
  };

  const handleConfirmDeleteCustomTemplate = (id: string, name: string) => {
    const next = deleteCustomLetterTemplate(id);
    setCustomTemplates(next);
    setConfirmDeleteId(null);
    onTemplatesCountChange?.(LETTER_TEMPLATES.length + next.length);
    showToast(`Deleted custom template "${name}".`, 'info', 2600);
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

          <div className="text-[11px] text-slate-500">
            Showing{' '}
            <span className="font-mono font-semibold text-slate-700">
              {filteredItems.length}
            </span>{' '}
            of <span className="font-mono">{totalCount}</span> templates
          </div>
        </div>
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
              ? 'Create a custom letter or upload a local file and save it as a reusable custom template for monthly generation.'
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
            {typeFilter === 'custom' && customCount === 0 && (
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
                        {isDeleting ? (
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <span className="text-[11px] font-medium text-rose-700">
                              Delete?
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                handleConfirmDeleteCustomTemplate(item.key, item.name)
                              }
                              className="p-1 rounded bg-rose-600 text-white hover:bg-rose-700"
                              title="Confirm delete template"
                              aria-label="Confirm delete template"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="p-1 rounded bg-slate-200 text-slate-700 hover:bg-slate-300"
                              title="Cancel"
                              aria-label="Cancel delete"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {item.isCustom && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openGenerateFromTemplate(item.key, true)}
                                  title={`Edit custom template "${item.name}"`}
                                  aria-label={`Edit custom template ${item.name}`}
                                  className="p-1.5 rounded text-slate-500 hover:text-teal-700 hover:bg-teal-50 transition-colors"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(item.key)}
                                  title={`Delete custom template "${item.name}"`}
                                  aria-label={`Delete custom template ${item.name}`}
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
        onTemplatesChanged={refreshCustomTemplates}
        onClose={() => {
          setGeneratorOpen(false);
          setOpenInTemplateEditor(false);
          refreshCustomTemplates();
        }}
      />

      <BatchGenerateLettersModal
        open={batchOpen}
        onClose={() => {
          setBatchOpen(false);
          refreshCustomTemplates();
        }}
      />
    </div>
  );
};
