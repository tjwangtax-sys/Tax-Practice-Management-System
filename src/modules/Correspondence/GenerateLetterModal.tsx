import React, { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import {
  X,
  AlertCircle,
  AlertTriangle,
  FileText,
  Printer,
  Download,
  Save,
  RefreshCw,
  Eye,
  Edit3,
  Upload,
  FileCode2,
  Sparkles,
  ChevronDown,
  ChevronUp,
  Trash2,
  BookmarkPlus,
  Copy,
  Pencil,
  Search,
  Bold,
  Italic,
  Underline,
  Loader2,
} from 'lucide-react';
import {
  ClientRecord,
  CORRESPONDENCE_ACTION_STATUSES,
  CORRESPONDENCE_CATEGORIES,
  CORRESPONDENCE_LETTER_TYPES,
  CorrespondenceActionStatus,
  CorrespondenceCategory,
  CorrespondenceLetterType,
  CorrespondenceRecord,
} from '../../types/tpms';
import { useAuth } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import { ClientSelectorField } from '../../components/ClientSelectorField';
import { useStaffOptions } from '../../hooks/useStaffOptions';
import { buildDynamicSelectOptions } from '../../lib/settingsDropdown';
import {
  exportFormalTaxLetterPdf,
  FormalTaxLetterPayload,
  FormattedTextRun,
  LETTER_CJK_FONT_STACK,
  LETTER_FONT_FAMILY_OPTIONS,
  LETTER_FONT_SIZE_OPTIONS,
  LETTER_PAGE_BREAK_NO_LETTERHEAD_MARKER,
  LETTER_SPACING_OPTIONS,
  LetterFontFamily,
  LetterFontSizePt,
  LetterSpacingPreset,
  LetterheadPagesMode,
  loadLetterTypographyPreference,
  parseFormattedLetterLines,
  parseLetterheadCustomPages,
  printFormalTaxLetter,
  resolveLetterFontMeta,
  resolveLetterFontSizePt,
  resolveLetterSpacingMetrics,
  resolveLetterSpacingPreset,
  saveLetterTypographyPreference,
  shouldRenderLetterheadOnPage,
  splitLetterBodyIntoPageSections,
  splitLetterSectionIntoMainAndSignOff,
  stripLetterFormattingTags,
} from '../../lib/exportUtils';
import {
  getClientAttentionHintByLookup,
  isExcludedComplianceClientStatus,
  normalizeClientIdKey,
} from '../../lib/jobUtils';
import { showToast } from '../../lib/toast';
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
  getClientAddressForLetter,
  getDefaultRecipientNameForClient,
  getEffectiveLetterheadLogoSrc,
  hasLetterPlaceholders,
  isBuiltInLetterTemplateKey,
  LETTER_PAGE_BREAK_MARKER,
  LETTER_PLACEHOLDER_TOKENS,
  LETTER_TEMPLATE_CATEGORIES,
  LETTER_TEMPLATES,
  replaceLetterPlaceholdersInText,
  resolveClientBasisPeriodDates,
  resolveClientCp204PlaceholderData,
  sanitizeLetterheadWebsite,
  SavedCustomLetterTemplate,
  stripLegacyAddressPlaceholder,
} from './letterTemplates';
import { LetterheadControlBar, LetterheadLogoImage } from './LetterheadControlBar';

interface GenerateLetterModalProps {
  open: boolean;
  editing: CorrespondenceRecord | null;
  initialTemplateKey?: string;
  initialSourceMode?: 'template' | 'custom' | 'upload';
  initialEditTemplate?: boolean;
  onClose: () => void;
  onSaved?: (correspondenceId: string) => void;
  onTemplatesChanged?: () => void;
}

type LetterSourceMode = 'template' | 'custom' | 'upload';

const MAX_LOCAL_TEXT_FILE_BYTES = 5 * 1024 * 1024; // 5 MB local read only (never uploaded to cloud)

const CUSTOM_STARTER_BODY = [
  'Dear Sir / Madam,',
  '',
  'We refer to the above tax compliance matter for {{clientName}} (Client ID: {{clientId}} | TIN: {{tin}} | FYE: {{fye}} | YA {{ya}}).',
  '',
  'Please write or paste your letter content here.',
  '',
  'Issued on {{date}}. Should you require any clarification, please contact {{pic}}.',
  '',
  'Yours faithfully,',
  'Tax Compliance Practice',
  'Person-in-Charge: {{pic}}',
].join('\n');

const inputCls =
  'w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700 disabled:bg-slate-50 disabled:text-slate-500';
const labelCls = 'block text-[11px] font-medium text-slate-600 mb-1';

const TEMPLATE_GROUPS = [
  'CP204 & Compliance',
  'LHDN Audit & Appeal',
  'Client Engagement & Handover',
] as const;

// =============================================================================
// Shared Rich Letter Body Editor & Safe Formatted Preview (Zero raw HTML injection)
// =============================================================================
const RICH_BLOCK_TAGS = new Set([
  'DIV',
  'P',
  'LI',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'BLOCKQUOTE',
]);
const PAGE_BREAK_ONLY_LINE_REGEX = /^\s*---\s*page\s+break\s*---\s*$/i;

function serializeFormattedRunsLine(runs: FormattedTextRun[]): string {
  const plainText = runs.map((r) => r.text).join('');
  if (PAGE_BREAK_ONLY_LINE_REGEX.test(plainText)) {
    return LETTER_PAGE_BREAK_MARKER;
  }
  return runs
    .map((run) => {
      if (!run.text) return '';
      let out = run.text;
      if (run.underline) out = `<u>${out}</u>`;
      if (run.italic) out = `<i>${out}</i>`;
      if (run.bold) out = `<b>${out}</b>`;
      return out;
    })
    .join('');
}

function serializeRichDomToCanonicalMarkup(root: Node): string {
  const lines: FormattedTextRun[][] = [[]];

  const pushRun = (
    text: string,
    flags: { bold: boolean; italic: boolean; underline: boolean }
  ) => {
    if (!text) return;
    const current = lines[lines.length - 1];
    const prev = current[current.length - 1];
    if (
      prev &&
      prev.bold === flags.bold &&
      prev.italic === flags.italic &&
      prev.underline === flags.underline
    ) {
      prev.text += text;
    } else {
      current.push({
        text,
        bold: flags.bold,
        italic: flags.italic,
        underline: flags.underline,
      });
    }
  };

  const startNewLine = () => {
    lines.push([]);
  };

  const isEmptyBrOnlyBlock = (el: HTMLElement): boolean => {
    const children = Array.from(el.childNodes).filter(
      (n) => !(n.nodeType === Node.TEXT_NODE && (n.textContent || '') === '')
    );
    return (
      children.length === 1 &&
      children[0].nodeType === Node.ELEMENT_NODE &&
      (children[0] as HTMLElement).tagName.toUpperCase() === 'BR'
    );
  };

  const walkChildren = (
    parent: Node,
    flags: { bold: boolean; italic: boolean; underline: boolean },
    insideBlock: boolean
  ) => {
    const children = Array.from(parent.childNodes);
    children.forEach((child, idx) => {
      if (child.nodeType === Node.TEXT_NODE) {
        const raw = (child.textContent || '')
          .replace(/\r\n?/g, '\n')
          .replace(/\u00A0/g, ' ');
        const parts = raw.split('\n');
        parts.forEach((part, pIdx) => {
          if (pIdx > 0) startNewLine();
          pushRun(part, flags);
        });
        return;
      }

      if (child.nodeType !== Node.ELEMENT_NODE) return;
      const el = child as HTMLElement;
      const tag = el.tagName.toUpperCase();

      if (tag === 'BR') {
        const isTrailingSentinelBr = insideBlock && idx === children.length - 1;
        if (!isTrailingSentinelBr) {
          startNewLine();
        }
        return;
      }

      let nextBold = flags.bold;
      let nextItalic = flags.italic;
      let nextUnderline = flags.underline;

      if (tag === 'B' || tag === 'STRONG') nextBold = true;
      if (tag === 'I' || tag === 'EM') nextItalic = true;
      if (tag === 'U') nextUnderline = true;

      const fw = (el.style?.fontWeight || '').toLowerCase().trim();
      if (fw === 'bold' || fw === 'bolder' || (fw && Number(fw) >= 600)) {
        nextBold = true;
      } else if (fw === 'normal' || fw === '400') {
        nextBold = false;
      }

      const fs = (el.style?.fontStyle || '').toLowerCase().trim();
      if (fs === 'italic' || fs === 'oblique') {
        nextItalic = true;
      } else if (fs === 'normal') {
        nextItalic = false;
      }

      const td = `${el.style?.textDecoration || ''} ${el.style?.textDecorationLine || ''}`.toLowerCase();
      if (td.includes('underline')) {
        nextUnderline = true;
      } else if (td.includes('none')) {
        nextUnderline = false;
      }

      const nextFlags = {
        bold: nextBold,
        italic: nextItalic,
        underline: nextUnderline,
      };

      if (RICH_BLOCK_TAGS.has(tag)) {
        if (idx > 0) {
          startNewLine();
        }
        if (isEmptyBrOnlyBlock(el)) {
          return;
        }
        walkChildren(el, nextFlags, true);
      } else {
        walkChildren(el, nextFlags, false);
      }
    });
  };

  walkChildren(root, { bold: false, italic: false, underline: false }, false);

  return lines.map(serializeFormattedRunsLine).join('\n');
}

function buildSafeEditorFragmentFromMarkup(markup: string): DocumentFragment {
  const frag = document.createDocumentFragment();
  const parsedLines = parseFormattedLetterLines(markup);

  for (const lineRuns of parsedLines) {
    const lineDiv = document.createElement('div');
    const hasAnyChars = lineRuns.some((r) => r.text.length > 0);
    if (!hasAnyChars) {
      lineDiv.appendChild(document.createElement('br'));
    } else {
      for (const run of lineRuns) {
        let node: Node = document.createTextNode(run.text);
        if (run.underline) {
          const u = document.createElement('u');
          u.appendChild(node);
          node = u;
        }
        if (run.italic) {
          const em = document.createElement('em');
          em.appendChild(node);
          node = em;
        }
        if (run.bold) {
          const strong = document.createElement('strong');
          strong.appendChild(node);
          node = strong;
        }
        lineDiv.appendChild(node);
      }
    }
    frag.appendChild(lineDiv);
  }

  return frag;
}

export const FormattedLetterBodyPreview: React.FC<{
  text: string;
  fontFamily: LetterFontFamily;
  fontSizePt: LetterFontSizePt;
  spacingPreset?: LetterSpacingPreset;
  pinSignOffToBottom?: boolean;
  fillAvailableHeight?: boolean;
  className?: string;
}> = ({
  text,
  fontFamily,
  fontSizePt,
  spacingPreset = 'standard',
  pinSignOffToBottom = false,
  fillAvailableHeight = false,
  className = '',
}) => {
  const fontMeta = resolveLetterFontMeta(fontFamily);
  const resolvedSizePt = resolveLetterFontSizePt(fontSizePt);
  const spacingMetrics = resolveLetterSpacingMetrics(spacingPreset);

  const { mainLines, signOffLines } = useMemo(() => {
    const split = splitLetterSectionIntoMainAndSignOff(text);
    return {
      mainLines: split.mainText ? parseFormattedLetterLines(split.mainText) : [],
      signOffLines: split.signOffText ? parseFormattedLetterLines(split.signOffText) : [],
    };
  }, [text]);

  const renderLineList = (linesToRender: FormattedTextRun[][], keyPrefix: string) =>
    linesToRender.map((lineRuns, lineIdx) => {
      const hasContent = lineRuns.some((r) => r.text.trim().length > 0);
      if (!hasContent) {
        return (
          <div
            key={`${keyPrefix}-b-${lineIdx}`}
            style={{ height: `${spacingMetrics.cssBlankLineEm}em` }}
            aria-hidden="true"
          />
        );
      }
      const isLast = lineIdx === linesToRender.length - 1;
      return (
        <p
          key={`${keyPrefix}-p-${lineIdx}`}
          className="whitespace-pre-wrap"
          style={{ marginBottom: isLast ? 0 : `${spacingMetrics.cssParaGapPx}px` }}
        >
          {lineRuns.map((run, runIdx) => {
            const cls = [
              run.bold ? 'font-bold' : '',
              run.italic ? 'italic' : '',
              run.underline ? 'underline' : '',
            ]
              .filter(Boolean)
              .join(' ');
            return cls ? (
              <span key={runIdx} className={cls}>
                {run.text}
              </span>
            ) : (
              <React.Fragment key={runIdx}>{run.text}</React.Fragment>
            );
          })}
        </p>
      );
    });

  return (
    <div
      className={`text-slate-800 ${fillAvailableHeight ? 'flex-1 flex flex-col' : ''} ${className}`}
      style={{
        fontFamily: fontMeta.cssStack,
        fontSize: `${resolvedSizePt}pt`,
        lineHeight: spacingMetrics.cssLineHeight,
      }}
    >
      {mainLines.length > 0 && <div>{renderLineList(mainLines, 'main')}</div>}
      {signOffLines.length > 0 && (
        <div
          className={`break-inside-avoid ${pinSignOffToBottom ? 'mt-auto pt-4' : ''}`}
          style={
            !pinSignOffToBottom && mainLines.length > 0
              ? { marginTop: `${spacingMetrics.cssBlankLineEm}em` }
              : undefined
          }
        >
          {renderLineList(signOffLines, 'signoff')}
        </div>
      )}
    </div>
  );
};

export interface RichLetterBodyEditorHandle {
  insertTextAtCursor: (token: string) => void;
  getCurrentValue: () => string;
}

interface RichLetterBodyEditorProps {
  value: string;
  onChange: (nextValue: string) => void;
  fontFamily: LetterFontFamily;
  onFontFamilyChange: (nextFamily: LetterFontFamily) => void;
  fontSizePt: LetterFontSizePt;
  onFontSizePtChange: (nextSize: LetterFontSizePt) => void;
  spacingPreset?: LetterSpacingPreset;
  disabled?: boolean;
  placeholder?: string;
  minHeightClass?: string;
  maxLength?: number;
}

export const RichLetterBodyEditor = React.forwardRef<
  RichLetterBodyEditorHandle,
  RichLetterBodyEditorProps
>(
  (
    {
      value,
      onChange,
      fontFamily,
      onFontFamilyChange,
      fontSizePt,
      onFontSizePtChange,
      spacingPreset = 'standard',
      disabled = false,
      placeholder = 'Write, paste, or load your letter body here...',
      minHeightClass = 'min-h-[240px]',
      maxLength = 12000,
    },
    ref
  ) => {
    const editorRef = useRef<HTMLDivElement | null>(null);
    const lastSyncedRef = useRef<string | null>(null);
    const savedRangeRef = useRef<Range | null>(null);
    const isComposingRef = useRef<boolean>(false);
    const [activeFormats, setActiveFormats] = useState({
      bold: false,
      italic: false,
      underline: false,
    });

    const fontMeta = resolveLetterFontMeta(fontFamily);
    const resolvedSizePt = resolveLetterFontSizePt(fontSizePt);
    const spacingMetrics = resolveLetterSpacingMetrics(spacingPreset);
    const isEmpty = !stripLetterFormattingTags(value).trim();

    const saveSelectionIfInside = () => {
      const el = editorRef.current;
      const sel = window.getSelection();
      if (!el || !sel || sel.rangeCount === 0) return;
      const range = sel.getRangeAt(0);
      if (el.contains(range.commonAncestorContainer)) {
        savedRangeRef.current = range.cloneRange();
      }
    };

    const refreshActiveFormats = () => {
      const el = editorRef.current;
      const sel = window.getSelection();
      if (!el || !sel || sel.rangeCount === 0 || !el.contains(sel.anchorNode)) {
        setActiveFormats({ bold: false, italic: false, underline: false });
        return;
      }
      saveSelectionIfInside();
      try {
        setActiveFormats({
          bold: document.queryCommandState('bold'),
          italic: document.queryCommandState('italic'),
          underline: document.queryCommandState('underline'),
        });
      } catch {
        setActiveFormats({ bold: false, italic: false, underline: false });
      }
    };

    const syncFromDom = () => {
      if (isComposingRef.current) return;
      const el = editorRef.current;
      if (!el) return;
      let serialized = serializeRichDomToCanonicalMarkup(el);
      if (serialized.length > maxLength) {
        serialized = serialized.slice(0, maxLength);
      }
      lastSyncedRef.current = serialized;
      onChange(serialized);
    };

    useEffect(() => {
      const el = editorRef.current;
      if (!el) return;
      if (lastSyncedRef.current === value) return;
      el.textContent = '';
      el.appendChild(buildSafeEditorFragmentFromMarkup(value));
      lastSyncedRef.current = value;
    }, [value]);

    useEffect(() => {
      const handleSelectionChange = () => {
        refreshActiveFormats();
      };
      document.addEventListener('selectionchange', handleSelectionChange);
      return () => {
        document.removeEventListener('selectionchange', handleSelectionChange);
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const restoreFocusAndSelection = () => {
      const el = editorRef.current;
      if (!el) return;
      el.focus();
      const sel = window.getSelection();
      if (!sel) return;
      if (
        savedRangeRef.current &&
        el.contains(savedRangeRef.current.commonAncestorContainer)
      ) {
        sel.removeAllRanges();
        sel.addRange(savedRangeRef.current);
      }
    };

    const applyToggleFormat = (cmd: 'bold' | 'italic' | 'underline') => {
      if (disabled) return;
      restoreFocusAndSelection();
      try {
        document.execCommand(cmd, false);
      } catch {
        // Ignore browser execCommand errors
      }
      syncFromDom();
      refreshActiveFormats();
    };

    useImperativeHandle(
      ref,
      () => ({
        getCurrentValue: () => {
          const el = editorRef.current;
          if (!el) return value;
          let serialized = serializeRichDomToCanonicalMarkup(el);
          if (serialized.length > maxLength) {
            serialized = serialized.slice(0, maxLength);
          }
          return serialized;
        },
        insertTextAtCursor: (token: string) => {
          if (disabled) return;
          const el = editorRef.current;
          if (!el) {
            onChange(value ? `${value}${token}` : token);
            return;
          }
          el.focus();
          const sel = window.getSelection();
          let range: Range | null = null;
          if (sel && sel.rangeCount > 0 && el.contains(sel.getRangeAt(0).commonAncestorContainer)) {
            range = sel.getRangeAt(0);
          } else if (
            savedRangeRef.current &&
            el.contains(savedRangeRef.current.commonAncestorContainer)
          ) {
            range = savedRangeRef.current.cloneRange();
            if (sel) {
              sel.removeAllRanges();
              sel.addRange(range);
            }
          }

          if (token.includes('\n')) {
            const linesToInsert = token.split('\n');
            if (!range) {
              const nextVal = `${value.trimEnd()}\n${token.trim()}\n`;
              onChange(nextVal);
              return;
            }
            range.deleteContents();
            const frag = document.createDocumentFragment();
            let lastInsertedNode: Node | null = null;
            linesToInsert.forEach((lineStr, idx) => {
              if (idx > 0) {
                const br = document.createElement('br');
                frag.appendChild(br);
                lastInsertedNode = br;
              }
              if (lineStr) {
                const txt = document.createTextNode(lineStr);
                frag.appendChild(txt);
                lastInsertedNode = txt;
              }
            });
            range.insertNode(frag);
            if (lastInsertedNode && sel) {
              const afterRange = document.createRange();
              afterRange.setStartAfter(lastInsertedNode);
              afterRange.collapse(true);
              sel.removeAllRanges();
              sel.addRange(afterRange);
              savedRangeRef.current = afterRange.cloneRange();
            }
            syncFromDom();
            return;
          }

          if (!range) {
            const lastChild = el.lastChild;
            const endRange = document.createRange();
            if (lastChild && lastChild.nodeType === Node.ELEMENT_NODE) {
              endRange.selectNodeContents(lastChild);
              endRange.collapse(false);
            } else {
              endRange.selectNodeContents(el);
              endRange.collapse(false);
            }
            range = endRange;
          }

          range.deleteContents();
          const textNode = document.createTextNode(token);
          range.insertNode(textNode);
          const nextRange = document.createRange();
          nextRange.setStartAfter(textNode);
          nextRange.collapse(true);
          if (sel) {
            sel.removeAllRanges();
            sel.addRange(nextRange);
          }
          savedRangeRef.current = nextRange.cloneRange();
          syncFromDom();
        },
      }),
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [disabled, value]
    );

    const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
      if (disabled) return;
      e.preventDefault();
      const htmlData = e.clipboardData.getData('text/html');
      const plainData = e.clipboardData.getData('text/plain');
      let cleanMarkup = plainData;
      if (htmlData) {
        try {
          const parser = new DOMParser();
          const parsedDoc = parser.parseFromString(htmlData, 'text/html');
          cleanMarkup = serializeRichDomToCanonicalMarkup(parsedDoc.body);
        } catch {
          cleanMarkup = plainData;
        }
      }

      const el = editorRef.current;
      const sel = window.getSelection();
      if (!el || !sel || sel.rangeCount === 0) {
        onChange((value + cleanMarkup).slice(0, maxLength));
        return;
      }

      const range = sel.getRangeAt(0);
      range.deleteContents();
      const parsedLines = parseFormattedLetterLines(cleanMarkup);
      const frag = document.createDocumentFragment();
      let lastNode: Node | null = null;
      parsedLines.forEach((lineRuns, lIdx) => {
        if (lIdx > 0) {
          const br = document.createElement('br');
          frag.appendChild(br);
          lastNode = br;
        }
        lineRuns.forEach((run) => {
          let node: Node = document.createTextNode(run.text);
          if (run.underline) {
            const u = document.createElement('u');
            u.appendChild(node);
            node = u;
          }
          if (run.italic) {
            const em = document.createElement('em');
            em.appendChild(node);
            node = em;
          }
          if (run.bold) {
            const strong = document.createElement('strong');
            strong.appendChild(node);
            node = strong;
          }
          frag.appendChild(node);
          lastNode = node;
        });
      });

      range.insertNode(frag);
      if (lastNode) {
        const afterRange = document.createRange();
        afterRange.setStartAfter(lastNode);
        afterRange.collapse(true);
        sel.removeAllRanges();
        sel.addRange(afterRange);
        savedRangeRef.current = afterRange.cloneRange();
      }
      syncFromDom();
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (disabled) return;
      if (e.ctrlKey || e.metaKey) {
        const key = e.key.toLowerCase();
        if (key === 'b') {
          e.preventDefault();
          applyToggleFormat('bold');
        } else if (key === 'i') {
          e.preventDefault();
          applyToggleFormat('italic');
        } else if (key === 'u') {
          e.preventDefault();
          applyToggleFormat('underline');
        }
      }
    };

    return (
      <div className="rounded-md border border-slate-200 overflow-hidden bg-white focus-within:ring-2 focus-within:ring-teal-600/20 focus-within:border-teal-700">
        {/* Compact Formatting Toolbar */}
        <div className="flex flex-wrap items-center gap-1.5 px-2 py-1.5 bg-slate-50 border-b border-slate-200">
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              disabled={disabled}
              onMouseDown={(e) => {
                e.preventDefault();
                applyToggleFormat('bold');
              }}
              title="Bold (Ctrl+B)"
              aria-label="Toggle Bold"
              aria-pressed={activeFormats.bold}
              className={`inline-flex items-center justify-center w-7 h-7 rounded border text-xs transition-colors disabled:opacity-50 ${
                activeFormats.bold
                  ? 'bg-teal-700 text-white border-teal-700'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <Bold className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={disabled}
              onMouseDown={(e) => {
                e.preventDefault();
                applyToggleFormat('italic');
              }}
              title="Italic (Ctrl+I)"
              aria-label="Toggle Italic"
              aria-pressed={activeFormats.italic}
              className={`inline-flex items-center justify-center w-7 h-7 rounded border text-xs transition-colors disabled:opacity-50 ${
                activeFormats.italic
                  ? 'bg-teal-700 text-white border-teal-700'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <Italic className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={disabled}
              onMouseDown={(e) => {
                e.preventDefault();
                applyToggleFormat('underline');
              }}
              title="Underline (Ctrl+U)"
              aria-label="Toggle Underline"
              aria-pressed={activeFormats.underline}
              className={`inline-flex items-center justify-center w-7 h-7 rounded border text-xs transition-colors disabled:opacity-50 ${
                activeFormats.underline
                  ? 'bg-teal-700 text-white border-teal-700'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <Underline className="w-3.5 h-3.5" />
            </button>
          </div>

          <span className="h-4 w-px bg-slate-200 mx-0.5" aria-hidden="true" />

          <select
            aria-label="Letter Font Family"
            title="Letter Font Family"
            disabled={disabled}
            value={fontFamily}
            onChange={(e) => onFontFamilyChange(e.target.value as LetterFontFamily)}
            className="h-7 px-2 text-[11px] bg-white border border-slate-200 rounded text-slate-700 focus:outline-none focus:border-teal-700 disabled:bg-slate-100"
          >
            {LETTER_FONT_FAMILY_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Letter Font Size"
            title="Letter Font Size"
            disabled={disabled}
            value={fontSizePt}
            onChange={(e) =>
              onFontSizePtChange(resolveLetterFontSizePt(Number(e.target.value)))
            }
            className="h-7 px-2 text-[11px] font-mono bg-white border border-slate-200 rounded text-slate-700 focus:outline-none focus:border-teal-700 disabled:bg-slate-100"
          >
            {LETTER_FONT_SIZE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        {/* Live Formatted Content Surface */}
        <div className="relative">
          {isEmpty && (
            <div
              className="pointer-events-none absolute inset-x-3 top-2.5 text-slate-400 select-none"
              style={{
                fontFamily: fontMeta.cssStack,
                fontSize: `${resolvedSizePt}pt`,
                lineHeight: spacingMetrics.cssLineHeight,
              }}
            >
              {placeholder}
            </div>
          )}
          <div
            ref={editorRef}
            role="textbox"
            aria-multiline="true"
            aria-label="Letter Body"
            contentEditable={!disabled}
            suppressContentEditableWarning
            onCompositionStart={() => {
              isComposingRef.current = true;
            }}
            onCompositionEnd={() => {
              isComposingRef.current = false;
              syncFromDom();
              refreshActiveFormats();
            }}
            onInput={syncFromDom}
            onPaste={handlePaste}
            onKeyDown={handleKeyDown}
            onKeyUp={refreshActiveFormats}
            onMouseUp={refreshActiveFormats}
            onBlur={() => {
              isComposingRef.current = false;
              syncFromDom();
              saveSelectionIfInside();
            }}
            className={`w-full px-3 py-2.5 ${minHeightClass} max-h-[420px] overflow-y-auto focus:outline-none text-slate-900 whitespace-pre-wrap break-words ${
              disabled ? 'bg-slate-50 text-slate-500 cursor-not-allowed' : 'bg-white'
            }`}
            style={{
              fontFamily: fontMeta.cssStack,
              fontSize: `${resolvedSizePt}pt`,
              lineHeight: spacingMetrics.cssLineHeight,
            }}
          />
        </div>
      </div>
    );
  }
);
RichLetterBodyEditor.displayName = 'RichLetterBodyEditor';

export const GenerateLetterModal: React.FC<GenerateLetterModalProps> = ({
  open,
  editing,
  initialTemplateKey,
  initialSourceMode,
  initialEditTemplate,
  onClose,
  onSaved,
  onTemplatesChanged,
}) => {
  const { isReadOnly, isManagerOrAdmin } = useAuth();
  const canManageTemplates = isManagerOrAdmin;
  const {
    clients,
    jobs,
    cp204Records,
    settings,
    customLetterTemplates,
    saveSharedCustomLetterTemplate,
    deleteSharedCustomLetterTemplate,
    firmLetterhead,
    saveCorrespondence,
    getSettingsByGroup,
  } = useData();

  const customTemplates = customLetterTemplates;
  const [sourceMode, setSourceMode] = useState<LetterSourceMode>('template');
  const [templateKey, setTemplateKey] = useState<string>(LETTER_TEMPLATES[0].key);
  const [templateSearch, setTemplateSearch] = useState<string>('');
  const [uploadedFileName, setUploadedFileName] = useState<string>('');
  const [readingLocalFile, setReadingLocalFile] = useState<boolean>(false);
  const [savingTemplate, setSavingTemplate] = useState<boolean>(false);

  // Tracks what was originally loaded from the selected template so we can show
  // clearly when the user has customized the draft for this letter only.
  const [loadedTemplateSnapshot, setLoadedTemplateSnapshot] = useState<{
    key: string;
    name: string;
    isCustom: boolean;
    subject: string;
    body: string;
  } | null>(null);

  // Reusable custom template save/edit dialog & confirmation states
  const [templateEditorOpen, setTemplateEditorOpen] = useState<boolean>(false);
  const [editingCustomTemplateId, setEditingCustomTemplateId] = useState<string | null>(null);
  const [templateEditorOriginNote, setTemplateEditorOriginNote] = useState<string>('');
  const [tplDraftName, setTplDraftName] = useState<string>('');
  const [tplDraftGroup, setTplDraftGroup] = useState<string>('Custom / General');
  const [tplDraftDescription, setTplDraftDescription] = useState<string>('');
  const [tplDraftSubject, setTplDraftSubject] = useState<string>('');
  const [tplDraftBody, setTplDraftBody] = useState<string>('');
  const [tplEditorError, setTplEditorError] = useState<string | null>(null);
  const [savingTemplateAction, setSavingTemplateAction] = useState<'update' | 'create' | null>(
    null
  );
  const [confirmReplaceFromDraft, setConfirmReplaceFromDraft] = useState<boolean>(false);
  const [confirmDeleteTemplateId, setConfirmDeleteTemplateId] = useState<string | null>(null);

  const [clientId, setClientId] = useState('');
  const [clientName, setClientName] = useState('');
  const [ya, setYa] = useState(String(new Date().getFullYear()));
  const [jobId, setJobId] = useState('');
  const [pic, setPic] = useState('');
  const [letterDate, setLetterDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [referenceNo, setReferenceNo] = useState('');
  const [includeReference, setIncludeReference] = useState<boolean>(true);
  const [category, setCategory] = useState<CorrespondenceCategory>('Client');
  const [letterType, setLetterType] = useState<CorrespondenceLetterType>('Reminder');
  const [actionStatus, setActionStatus] = useState<CorrespondenceActionStatus>('Completed');
  const [recipientName, setRecipientName] = useState('');
  const [recipientAddress, setRecipientAddress] = useState('');
  const [letterSubject, setLetterSubject] = useState('');
  const [letterBody, setLetterBody] = useState('');
  const [remarks, setRemarks] = useState('');
  const [showRegisterDetails, setShowRegisterDetails] = useState(false);

  const [includeLetterhead, setIncludeLetterhead] = useState<boolean>(true);
  const [letterheadPagesMode, setLetterheadPagesMode] = useState<LetterheadPagesMode>('first');
  const [letterheadCustomPages, setLetterheadCustomPages] = useState<string>('1, 2');
  const [bodyOnly, setBodyOnly] = useState<boolean>(false);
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
  const [viewMode, setViewMode] = useState<'edit' | 'preview'>('edit');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const localFileInputRef = useRef<HTMLInputElement | null>(null);
  const bodyEditorRef = useRef<RichLetterBodyEditorHandle | null>(null);
  const tplBodyEditorRef = useRef<RichLetterBodyEditorHandle | null>(null);
  const tplNameInputRef = useRef<HTMLInputElement | null>(null);
  const tplSubjectInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (templateEditorOpen && canManageTemplates) {
      const timer = window.setTimeout(() => {
        tplNameInputRef.current?.focus();
      }, 30);
      return () => window.clearTimeout(timer);
    }
  }, [templateEditorOpen, canManageTemplates]);

  const handleLetterFontFamilyChange = (nextFamily: LetterFontFamily) => {
    setLetterFontFamily(nextFamily);
    saveLetterTypographyPreference(nextFamily, letterFontSizePt, letterSpacing);
  };

  const handleLetterFontSizePtChange = (nextSize: LetterFontSizePt) => {
    setLetterFontSizePt(nextSize);
    saveLetterTypographyPreference(letterFontFamily, nextSize, letterSpacing);
  };

  const handleLetterSpacingChange = (nextSpacing: LetterSpacingPreset) => {
    const resolved = resolveLetterSpacingPreset(nextSpacing);
    setLetterSpacing(resolved);
    saveLetterTypographyPreference(letterFontFamily, letterFontSizePt, resolved);
  };

  // Precompute searchable text (name, description, subject, body) for built-in templates once
  const builtInTemplateSearchMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const tpl of LETTER_TEMPLATES) {
      const sample = tpl.build({
        client: null,
        job: null,
        cp204Record: null,
        ya: '',
        pic: '',
        letterDateIso: '',
        referenceNo: '',
      });
      const combined = [
        tpl.name,
        tpl.shortLabel,
        tpl.group,
        tpl.description,
        sample.subject,
        sample.body,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      map.set(tpl.key, combined);
    }
    return map;
  }, []);

  const selectedClient = useMemo<ClientRecord | null>(() => {
    const norm = normalizeClientIdKey(clientId);
    if (!norm) return null;
    return clients.find((c) => normalizeClientIdKey(c.clientId) === norm) ?? null;
  }, [clients, clientId]);

  const clientJobs = useMemo(() => {
    const norm = normalizeClientIdKey(clientId);
    if (!norm) return [];
    return jobs.filter((j) => normalizeClientIdKey(j.clientId) === norm);
  }, [jobs, clientId]);

  const selectedJob = useMemo(() => {
    if (!jobId) return null;
    return clientJobs.find((j) => j.jobCode === jobId || j.id === jobId) ?? null;
  }, [clientJobs, jobId]);

  const cp204PlaceholderData = useMemo(
    () =>
      resolveClientCp204PlaceholderData({
        client: selectedClient,
        ya,
        cp204Records,
      }),
    [selectedClient, ya, cp204Records]
  );

  const matchedCp204 = cp204PlaceholderData.currentCp204Record;
  const priorCp204 = cp204PlaceholderData.priorCp204Record;

  const fallbackCp204Fye = useMemo(() => {
    if (matchedCp204?.fye) return matchedCp204.fye;
    if (priorCp204?.fye) return priorCp204.fye;
    const norm = normalizeClientIdKey(clientId);
    if (!norm) return '';
    return cp204Records.find((r) => normalizeClientIdKey(r.clientId) === norm && r.fye)?.fye || '';
  }, [cp204Records, clientId, matchedCp204, priorCp204]);

  const basisPeriodDates = useMemo(
    () =>
      resolveClientBasisPeriodDates({
        fye: selectedClient?.fye || selectedJob?.fye || fallbackCp204Fye,
        ya,
      }),
    [selectedClient?.fye, selectedJob?.fye, fallbackCp204Fye, ya]
  );

  const staffOptions = useStaffOptions(pic);

  const clientWarningText = useMemo(() => {
    if (!selectedClient) return null;
    const hint = getClientAttentionHintByLookup(
      clients,
      { clientId: selectedClient.clientId, clientName: selectedClient.clientName },
      settings
    );
    if (hint) return hint;
    if (isExcludedComplianceClientStatus(selectedClient.clientStatus)) {
      return `Client status is "${selectedClient.clientStatus}" — verify before issuing letter.`;
    }
    return null;
  }, [selectedClient, clients, settings]);

  const applyTemplateToFields = (
    nextTemplateKey: string,
    nextClient: ClientRecord | null,
    nextJob: typeof selectedJob,
    nextYa: string,
    nextPic: string,
    nextDate: string,
    nextRef?: string,
    customPool?: SavedCustomLetterTemplate[]
  ) => {
    const tpl =
      findLetterTemplateByKey(nextTemplateKey, customPool ?? customTemplates) ||
      LETTER_TEMPLATES[0];
    const cp204Info = resolveClientCp204PlaceholderData({
      client: nextClient,
      ya: nextYa,
      cp204Records,
    });

    const resolvedPicForTpl = nextPic || nextJob?.taxPic || nextClient?.taxPic || '';
    const builtRef =
      nextRef ||
      buildSuggestedLetterRefNo(tpl.key, nextClient?.clientId || 'CLIENT', nextDate);
    const rendered = tpl.build({
      client: nextClient,
      job: nextJob,
      cp204Record: cp204Info.currentCp204Record,
      priorCp204Record: cp204Info.priorCp204Record,
      cp204Records,
      ya: nextYa,
      pic: resolvedPicForTpl,
      letterDateIso: nextDate,
      referenceNo: builtRef,
    });

    const fallbackFyeForTpl =
      nextJob?.fye ||
      cp204Info.currentCp204Record?.fye ||
      cp204Info.priorCp204Record?.fye ||
      '';
    const nextPlaceholderCtx = {
      client: nextClient,
      fallbackFye: fallbackFyeForTpl,
      ya: nextYa,
      letterDateIso: nextDate,
      pic: resolvedPicForTpl,
      cp204Record: cp204Info.currentCp204Record,
      priorCp204Record: cp204Info.priorCp204Record,
      cp204Records,
    };

    const finalRecipientName = nextClient
      ? replaceLetterPlaceholdersInText(rendered.recipientName, nextPlaceholderCtx)
      : rendered.recipientName;
    const finalSubject = cleanStrayMarkdownAsterisks(
      nextClient
        ? replaceLetterPlaceholdersInText(rendered.subject, nextPlaceholderCtx)
        : rendered.subject,
      'plain'
    );
    const finalBody = cleanStrayMarkdownAsterisks(
      nextClient
        ? replaceLetterPlaceholdersInText(rendered.body, nextPlaceholderCtx)
        : rendered.body,
      'body'
    );

    setCategory(tpl.defaultCategory);
    setLetterType(tpl.defaultLetterType);
    setReferenceNo(builtRef);
    setRecipientName(finalRecipientName);
    setRecipientAddress(rendered.recipientAddress);
    setLetterSubject(finalSubject);
    setLetterBody(finalBody);
    setLoadedTemplateSnapshot({
      key: tpl.key,
      name: tpl.name,
      isCustom: Boolean(tpl.isCustom),
      subject: finalSubject,
      body: finalBody,
    });
    setConfirmReplaceFromDraft(false);
  };

  useEffect(() => {
    if (!open) return;
    const freshCustom = customLetterTemplates;
    setError(null);
    setViewMode('edit');
    setIncludeLetterhead(true);
    setLetterheadPagesMode('first');
    setLetterheadCustomPages('1, 2');
    setBodyOnly(false);
    setLetterheadConfig(firmLetterhead);
    const savedTypography = loadLetterTypographyPreference();
    setLetterFontFamily(savedTypography.fontFamily);
    setLetterFontSizePt(savedTypography.fontSizePt);
    setLetterSpacing(savedTypography.spacingPreset);
    setPinSignOffToBottom(false);
    setPreviewLogoError(false);
    setUploadedFileName('');
    setTemplateSearch('');
    setShowRegisterDetails(false);
    setTemplateEditorOpen(false);
    setEditingCustomTemplateId(null);
    setTemplateEditorOriginNote('');
    setTplEditorError(null);
    setConfirmReplaceFromDraft(false);
    setConfirmDeleteTemplateId(null);
    const today = new Date().toISOString().slice(0, 10);
    if (editing) {
      const existingKey = editing.letterTemplateKey || '';
      const matchedExistingTpl = findLetterTemplateByKey(existingKey, freshCustom);
      const initialEditingSubject =
        editing.letterSubject === '(No Subject)' ? '' : editing.letterSubject || '';
      const initialEditingRef = (editing.letterReferenceNo || '').trim();
      if (existingKey === 'custom_letter') {
        setSourceMode('custom');
        setTemplateKey(LETTER_TEMPLATES[0].key);
        setLoadedTemplateSnapshot(null);
      } else if (existingKey === 'uploaded_text_letter') {
        setSourceMode('upload');
        setTemplateKey(LETTER_TEMPLATES[0].key);
        setLoadedTemplateSnapshot(null);
      } else if (matchedExistingTpl) {
        setSourceMode('template');
        setTemplateKey(matchedExistingTpl.key);
        setLoadedTemplateSnapshot({
          key: matchedExistingTpl.key,
          name: matchedExistingTpl.name,
          isCustom: Boolean(matchedExistingTpl.isCustom),
          subject: initialEditingSubject,
          body: editing.letterBody || editing.detailedInformation || '',
        });
      } else {
        setSourceMode('custom');
        setTemplateKey(LETTER_TEMPLATES[0].key);
        setLoadedTemplateSnapshot(null);
      }
      setClientId(editing.clientId);
      setClientName(editing.clientName);
      setYa(editing.ya || String(new Date().getFullYear()));
      setJobId(editing.jobId || '');
      setPic(editing.pic || '');
      setLetterDate(editing.dateReceived || today);
      setReferenceNo(initialEditingRef);
      setIncludeReference(Boolean(initialEditingRef));
      setCategory(editing.category || 'Client');
      setLetterType(editing.letterType || 'Reminder');
      setActionStatus(editing.actionStatus || 'Completed');
      setRecipientName(editing.recipientName || editing.clientName || '');
      setRecipientAddress(stripLegacyAddressPlaceholder(editing.recipientAddress));
      setLetterSubject(initialEditingSubject);
      setLetterBody(editing.letterBody || editing.detailedInformation || '');
      setRemarks(editing.remarks || '');
    } else {
      const defaultYa = String(new Date().getFullYear());
      const resolvedInitialMode: LetterSourceMode = initialSourceMode || 'template';
      const resolvedInitialTpl =
        (initialTemplateKey
          ? findLetterTemplateByKey(initialTemplateKey, freshCustom)
          : null) || LETTER_TEMPLATES[0];

      setSourceMode(resolvedInitialMode);
      setTemplateKey(resolvedInitialTpl.key);
      setClientId('');
      setClientName('');
      setYa(defaultYa);
      setJobId('');
      setPic('');
      setLetterDate(today);
      setIncludeReference(true);
      setActionStatus('Completed');
      setRemarks('');

      if (resolvedInitialMode === 'template') {
        applyTemplateToFields(
          resolvedInitialTpl.key,
          null,
          null,
          defaultYa,
          '',
          today,
          undefined,
          freshCustom
        );
        if (initialEditTemplate && canManageTemplates && resolvedInitialTpl.isCustom) {
          const matchedCustom = freshCustom.find((t) => t.id === resolvedInitialTpl.key);
          if (matchedCustom) {
            setEditingCustomTemplateId(matchedCustom.id);
            setTplDraftName(matchedCustom.name);
            setTplDraftGroup(matchedCustom.group || 'Custom / General');
            setTplDraftDescription(matchedCustom.description);
            setTplDraftSubject(matchedCustom.subject);
            setTplDraftBody(matchedCustom.body);
            setTemplateEditorOriginNote(
              'Editing shared firm custom template. Placeholders and ---PAGE BREAK--- markers are preserved for all logged-in staff.'
            );
            setTemplateEditorOpen(true);
          }
        }
      } else if (resolvedInitialMode === 'custom') {
        setLoadedTemplateSnapshot(null);
        setCategory('Client');
        setLetterType('Other');
        setReferenceNo(buildSuggestedLetterRefNo('general_letter', 'CLIENT', today));
        setRecipientName('');
        setRecipientAddress('');
        setLetterSubject(`TAX COMPLIANCE MATTER — {{clientName}} (YA ${defaultYa})`);
        setLetterBody(CUSTOM_STARTER_BODY);
      } else {
        setLoadedTemplateSnapshot(null);
        setCategory('Client');
        setLetterType('Other');
        setReferenceNo(buildSuggestedLetterRefNo('general_letter', 'CLIENT', today));
        setRecipientName('');
        setRecipientAddress('');
        setLetterSubject('');
        setLetterBody('');
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing, initialTemplateKey, initialSourceMode, initialEditTemplate]);

  if (!open) return null;

  const activeTemplate =
    findLetterTemplateByKey(templateKey, customTemplates) || LETTER_TEMPLATES[0];
  const activeCustomTemplate =
    customTemplates.find((t) => t.id === activeTemplate.key) || null;
  const isSelectedBuiltIn = isBuiltInLetterTemplateKey(activeTemplate.key);

  const isDraftCustomized = Boolean(
    sourceMode === 'template' &&
      loadedTemplateSnapshot &&
      loadedTemplateSnapshot.key === activeTemplate.key &&
      (letterSubject !== loadedTemplateSnapshot.subject ||
        letterBody !== loadedTemplateSnapshot.body)
  );

  const normalizedTplQuery = templateSearch.trim().toLowerCase();
  const filteredCustomTemplates = normalizedTplQuery
    ? customTemplates.filter((tpl) =>
        [tpl.name, tpl.description, tpl.subject, tpl.body]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(normalizedTplQuery)
      )
    : customTemplates;

  const filteredBuiltInTemplates = normalizedTplQuery
    ? LETTER_TEMPLATES.filter((tpl) =>
        (builtInTemplateSearchMap.get(tpl.key) || '').includes(normalizedTplQuery)
      )
    : LETTER_TEMPLATES;

  const matchedTemplatesCount =
    filteredCustomTemplates.length + filteredBuiltInTemplates.length;

  const categoryOptions = buildDynamicSelectOptions(
    getSettingsByGroup('CORRESPONDENCE_CATEGORY'),
    CORRESPONDENCE_CATEGORIES,
    category
  );
  const letterTypeOptions = buildDynamicSelectOptions(
    getSettingsByGroup('LETTER_TYPE'),
    CORRESPONDENCE_LETTER_TYPES,
    letterType
  );

  const placeholderContext = {
    client: selectedClient,
    fallbackFye: selectedJob?.fye || fallbackCp204Fye,
    ya,
    letterDateIso: letterDate,
    pic,
    cp204Record: matchedCp204,
    priorCp204Record: priorCp204,
    cp204Records,
  };

  const hasDraftPlaceholders =
    hasLetterPlaceholders(letterBody) ||
    hasLetterPlaceholders(letterSubject) ||
    hasLetterPlaceholders(recipientName);

  const handleSourceModeChange = (nextMode: LetterSourceMode) => {
    setSourceMode(nextMode);
    setConfirmReplaceFromDraft(false);
    if (nextMode === 'template') {
      applyTemplateToFields(templateKey, selectedClient, selectedJob, ya, pic, letterDate);
    } else if (nextMode === 'custom') {
      setLoadedTemplateSnapshot(null);
      if (!letterSubject.trim()) {
        setLetterSubject(
          selectedClient
            ? `TAX COMPLIANCE MATTER — ${selectedClient.clientName.toUpperCase()} (YA ${ya || new Date().getFullYear()})`
            : `TAX COMPLIANCE MATTER — {{clientName}} (YA {{ya}})`
        );
      }
      if (!letterBody.trim()) {
        setLetterBody(CUSTOM_STARTER_BODY);
      }
      if (!referenceNo.trim()) {
        setReferenceNo(
          buildSuggestedLetterRefNo('general_letter', selectedClient?.clientId || 'CLIENT', letterDate)
        );
      }
    } else {
      setLoadedTemplateSnapshot(null);
    }
  };

  const handleTemplateChange = (nextKey: string) => {
    setTemplateKey(nextKey);
    setSourceMode('template');
    setConfirmDeleteTemplateId(null);
    setConfirmReplaceFromDraft(false);
    applyTemplateToFields(nextKey, selectedClient, selectedJob, ya, pic, letterDate);
  };

  const openSaveCurrentDraftAsTemplate = () => {
    if (!canManageTemplates) {
      showToast('Only Admin or Manager-HOD users can save shared templates.', 'warning', 2800);
      return;
    }
    const latestDraftBody = bodyEditorRef.current?.getCurrentValue() ?? letterBody;
    if (latestDraftBody !== letterBody) {
      setLetterBody(latestDraftBody);
    }
    setConfirmDeleteTemplateId(null);
    setConfirmReplaceFromDraft(false);
    setTplEditorError(null);
    setEditingCustomTemplateId(null);

    const suggestedName =
      sourceMode === 'upload' && uploadedFileName
        ? uploadedFileName.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim()
        : sourceMode === 'template'
        ? `${activeTemplate.shortLabel || activeTemplate.name} (Custom)`
        : letterSubject.trim()
        ? letterSubject
            .trim()
            .replace(/\{\{[^}]+\}\}/g, '')
            .replace(/\s+/g, ' ')
            .slice(0, 60)
        : 'Monthly Custom Tax Letter';

    const defaultGroup =
      sourceMode === 'template' && activeTemplate.group
        ? activeTemplate.group
        : 'Custom / General';

    setTplDraftName(suggestedName || 'Custom Tax Letter');
    setTplDraftGroup(defaultGroup);
    setTplDraftDescription(
      sourceMode === 'upload' && uploadedFileName
        ? `Imported from ${uploadedFileName} for recurring firm use.`
        : 'Shared custom letter template.'
    );
    setTplDraftSubject(
      letterSubject.trim() || 'TAX COMPLIANCE MATTER — {{clientName}} (YA {{ya}})'
    );
    setTplDraftBody(latestDraftBody || CUSTOM_STARTER_BODY);
    setTemplateEditorOriginNote(
      selectedClient
        ? 'Saving publishes a shared custom template for all logged-in staff. Placeholders like {{clientName}}, {{tin}}, {{fye}}, {{ya}}, {{date}}, {{pic}} and ---PAGE BREAK--- are preserved.'
        : 'Saving publishes a shared custom template for all logged-in staff. Placeholders, formatting, Mandarin text, and ---PAGE BREAK--- are preserved.'
    );
    setTemplateEditorOpen(true);
  };

  const openCloneBuiltInTemplate = () => {
    if (!canManageTemplates) return;
    setConfirmDeleteTemplateId(null);
    setConfirmReplaceFromDraft(false);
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

  const openEditCustomTemplate = (tpl: SavedCustomLetterTemplate, useCurrentDraft = false) => {
    if (!canManageTemplates) return;
    const latestDraftBody = useCurrentDraft
      ? bodyEditorRef.current?.getCurrentValue() ?? letterBody
      : tpl.body;
    setConfirmDeleteTemplateId(null);
    setConfirmReplaceFromDraft(false);
    setTplEditorError(null);
    setEditingCustomTemplateId(tpl.id);
    setTplDraftName(tpl.name);
    setTplDraftGroup(tpl.group || 'Custom / General');
    setTplDraftDescription(tpl.description);
    setTplDraftSubject(useCurrentDraft ? letterSubject.trim() || tpl.subject : tpl.subject);
    setTplDraftBody(latestDraftBody || tpl.body);
    setTemplateEditorOriginNote(
      useCurrentDraft
        ? `Loaded with your current draft changes for "${tpl.name}". Verify placeholders before clicking "Save Changes to Template" or "Save as New Template".`
        : 'Editing shared firm custom template. Placeholders, formatting, Mandarin text, and ---PAGE BREAK--- markers are preserved.'
    );
    setTemplateEditorOpen(true);
  };

  const handleConfirmReplaceActiveCustomTemplateFromDraft = async () => {
    if (!canManageTemplates || !activeCustomTemplate) {
      const msg = 'Only Admin or Manager-HOD users can update shared custom templates.';
      setError(msg);
      showToast(msg, 'error', 3600);
      return;
    }
    const latestDraftBody = bodyEditorRef.current?.getCurrentValue() ?? letterBody;
    const cleanSubject = letterSubject.trim() || activeCustomTemplate.subject;
    if (!stripLetterFormattingTags(latestDraftBody).trim()) {
      const msg = 'Letter Body cannot be empty when updating a template.';
      setError(msg);
      showToast(msg, 'error', 3600);
      return;
    }
    setError(null);
    setSavingTemplate(true);
    setSavingTemplateAction('update');
    try {
      const saved = await saveSharedCustomLetterTemplate({
        id: activeCustomTemplate.id,
        name: activeCustomTemplate.name,
        group: activeCustomTemplate.group || 'Custom / General',
        description: activeCustomTemplate.description,
        subject: cleanSubject,
        body: latestDraftBody,
        defaultCategory: category,
        defaultLetterType: letterType,
      });
      onTemplatesChanged?.();
      setConfirmReplaceFromDraft(false);
      setLoadedTemplateSnapshot({
        key: saved.id,
        name: saved.name,
        isCustom: true,
        subject: letterSubject,
        body: latestDraftBody,
      });
      showToast(`Saved changes to "${saved.name}"`, 'success', 3400);
    } catch (err) {
      const msg =
        err instanceof Error && err.message.trim()
          ? err.message
          : 'Could not update shared custom template from draft.';
      setError(msg);
      showToast(msg, 'error', 4000);
    } finally {
      setSavingTemplate(false);
      setSavingTemplateAction(null);
    }
  };

  const insertTokenIntoTemplateDraftBody = (token: string) => {
    if (tplBodyEditorRef.current) {
      tplBodyEditorRef.current.insertTextAtCursor(token);
      return;
    }
    setTplDraftBody((prev) => (prev ? `${prev} ${token}` : token));
  };

  const handleSaveReusableTemplate = async (saveAsNewCopy = false) => {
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
    const cleanGroup = tplDraftGroup.trim() || 'Custom / General';
    const cleanSubject = tplDraftSubject.trim();
    const cleanDescription = tplDraftDescription.trim();

    if (!cleanName) {
      const msg = 'Template Name is required.';
      setTplEditorError(msg);
      showToast(msg, 'error', 3400);
      tplNameInputRef.current?.focus();
      return;
    }
    if (!cleanSubject) {
      const msg = 'Template Subject is required.';
      setTplEditorError(msg);
      showToast(msg, 'error', 3400);
      tplSubjectInputRef.current?.focus();
      return;
    }
    if (!stripLetterFormattingTags(latestTplBody).trim()) {
      const msg = 'Template Body cannot be empty.';
      setTplEditorError(msg);
      showToast(msg, 'error', 3400);
      return;
    }

    const targetId = saveAsNewCopy ? undefined : editingCustomTemplateId || undefined;
    const existingTargetTemplate = targetId
      ? customTemplates.find((t) => t.id === targetId) || null
      : null;

    setSavingTemplate(true);
    setSavingTemplateAction(targetId ? 'update' : 'create');
    try {
      const saved = await saveSharedCustomLetterTemplate({
        id: targetId,
        name: cleanName,
        group: cleanGroup,
        description: cleanDescription,
        subject: cleanSubject,
        body: latestTplBody,
        defaultCategory: existingTargetTemplate?.defaultCategory || category,
        defaultLetterType: existingTargetTemplate?.defaultLetterType || letterType,
      });
      const optimisticPool = [
        saved,
        ...customTemplates.filter((t) => t.id !== saved.id && (!targetId || t.id !== targetId)),
      ];
      onTemplatesChanged?.();

      const shouldSyncActiveDraft =
        !targetId ||
        (sourceMode === 'template' && (templateKey === saved.id || templateKey === targetId));

      if (shouldSyncActiveDraft) {
        setSourceMode('template');
        setTemplateKey(saved.id);
        applyTemplateToFields(
          saved.id,
          selectedClient,
          selectedJob,
          ya,
          pic,
          letterDate,
          referenceNo.trim() || undefined,
          optimisticPool
        );
      }

      setTemplateEditorOpen(false);
      setEditingCustomTemplateId(null);
      setConfirmReplaceFromDraft(false);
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
      setSavingTemplateAction(null);
    }
  };

  const handleConfirmDeleteCustomTemplate = async (id: string) => {
    if (!canManageTemplates) return;
    const target = customTemplates.find((t) => t.id === id);
    setSavingTemplate(true);
    setError(null);
    try {
      await deleteSharedCustomLetterTemplate(id);
      const remaining = customTemplates.filter((t) => t.id !== id);
      onTemplatesChanged?.();
      setConfirmDeleteTemplateId(null);
      if (editingCustomTemplateId === id) {
        setTemplateEditorOpen(false);
        setEditingCustomTemplateId(null);
      }
      if (templateKey === id) {
        const fallbackKey = LETTER_TEMPLATES[0].key;
        setTemplateKey(fallbackKey);
        if (sourceMode === 'template') {
          applyTemplateToFields(
            fallbackKey,
            selectedClient,
            selectedJob,
            ya,
            pic,
            letterDate,
            undefined,
            remaining
          );
        }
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

  const handleClientChange = (found: ClientRecord | null) => {
    if (!found) {
      setClientId('');
      setClientName('');
      setJobId('');
      return;
    }
    setClientId(found.clientId);
    setClientName(found.clientName);
    setJobId('');
    const nextPic = found.taxPic || pic;
    if (found.taxPic) setPic(found.taxPic);

    if (sourceMode === 'template') {
      applyTemplateToFields(templateKey, found, null, ya, nextPic, letterDate);
    } else {
      // Preserve custom/uploaded letter body & subject while updating recipient & ref cleanly
      setRecipientName(getDefaultRecipientNameForClient(found));
      setRecipientAddress(getClientAddressForLetter(found));
      setReferenceNo(buildSuggestedLetterRefNo('general_letter', found.clientId, letterDate));
    }
  };

  const handleJobChange = (nextJobId: string) => {
    setJobId(nextJobId);
    const foundJob = clientJobs.find((j) => j.jobCode === nextJobId || j.id === nextJobId) ?? null;
    const nextYa = foundJob?.ya || ya;
    const nextPic = foundJob?.taxPic || pic;
    if (foundJob?.ya) setYa(foundJob.ya);
    if (foundJob?.taxPic) setPic(foundJob.taxPic);
    if (sourceMode === 'template') {
      applyTemplateToFields(templateKey, selectedClient, foundJob, nextYa, nextPic, letterDate);
    }
  };

  const handleYaChange = (nextYa: string) => {
    setYa(nextYa);
    if (
      sourceMode === 'template' &&
      !isDraftCustomized &&
      selectedClient &&
      /^\d{4}$/.test(nextYa.trim())
    ) {
      applyTemplateToFields(
        templateKey,
        selectedClient,
        selectedJob,
        nextYa.trim(),
        pic,
        letterDate
      );
    }
  };

  const handleLetterDateChange = (nextDate: string) => {
    setLetterDate(nextDate);
    if (sourceMode === 'template' && !isDraftCustomized) {
      applyTemplateToFields(templateKey, selectedClient, selectedJob, ya, pic, nextDate);
    }
  };

  const handleLocalTextFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_LOCAL_TEXT_FILE_BYTES) {
      showToast('File must be 5 MB or smaller.', 'warning', 3000);
      return;
    }
    setReadingLocalFile(true);
    setError(null);
    try {
      const extractedText = await extractTextFromLocalLetterFile(file);
      setSourceMode('upload');
      setUploadedFileName(file.name);
      setLetterBody(extractedText);

      // Suggest clean subject from filename if subject is blank or still default template subject
      const baseName = file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim();
      if (!letterSubject.trim() && baseName) {
        setLetterSubject(baseName.toUpperCase());
      }
      if (!referenceNo.trim()) {
        setReferenceNo(
          buildSuggestedLetterRefNo('general_letter', selectedClient?.clientId || 'CLIENT', letterDate)
        );
      }
      showToast(`Loaded text from "${file.name}" into Letter Body (local browser only).`, 'success', 3000);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Could not extract text from the selected file.',
        'error',
        4000
      );
    } finally {
      setReadingLocalFile(false);
    }
  };

  const insertPlaceholderAtCursor = (token: string) => {
    if (bodyEditorRef.current) {
      bodyEditorRef.current.insertTextAtCursor(token);
      return;
    }
    setLetterBody((prev) => (prev ? `${prev} ${token}` : token));
  };

  const handleApplyPlaceholdersToEditor = () => {
    if (!selectedClient) {
      showToast('Select a client first to replace placeholders.', 'warning', 2500);
      return;
    }
    const latestDraftBody = bodyEditorRef.current?.getCurrentValue() ?? letterBody;
    setRecipientName((prev) => replaceLetterPlaceholdersInText(prev, placeholderContext));
    setLetterSubject((prev) =>
      cleanStrayMarkdownAsterisks(
        replaceLetterPlaceholdersInText(prev, placeholderContext),
        'plain'
      )
    );
    setLetterBody(
      cleanStrayMarkdownAsterisks(
        replaceLetterPlaceholdersInText(latestDraftBody, placeholderContext),
        'body'
      )
    );
    showToast('Client placeholders applied to draft.', 'success', 2200);
  };

  const resolvedTemplateLabel =
    sourceMode === 'template'
      ? activeTemplate.name
      : sourceMode === 'upload'
      ? uploadedFileName
        ? `Uploaded Text (${uploadedFileName})`
        : 'Uploaded Local Text'
      : 'Custom Letter';

  const resolvedTemplateKey =
    sourceMode === 'template'
      ? activeTemplate.key
      : sourceMode === 'upload'
      ? 'uploaded_text_letter'
      : 'custom_letter';

  const buildLetterPayload = (): FormalTaxLetterPayload => {
    const currentBody =
      (viewMode === 'edit' ? bodyEditorRef.current?.getCurrentValue() : undefined) ?? letterBody;
    const resolvedRecipient = replaceLetterPlaceholdersInText(
      recipientName.trim() || selectedClient?.clientName || clientName || '',
      placeholderContext
    );
    const resolvedSubject = letterSubject.trim()
      ? cleanStrayMarkdownAsterisks(
          replaceLetterPlaceholdersInText(letterSubject.trim(), placeholderContext),
          'plain'
        ).trim()
      : '';
    const resolvedBody = cleanStrayMarkdownAsterisks(
      replaceLetterPlaceholdersInText(currentBody, placeholderContext),
      'body'
    );
    const effectiveReferenceNo = includeReference ? referenceNo.trim() : '';

    return {
      referenceNo: effectiveReferenceNo,
      includeReference,
      correspondenceId: editing?.correspondenceId,
      letterDateLabel: formatLetterDateOrTodayDDMMYYYY(letterDate),
      clientName: selectedClient?.clientName || clientName || 'Client',
      clientId: selectedClient?.clientId || clientId || '-',
      tin: selectedClient?.tin || '',
      companyNo: selectedClient?.companyNo || '',
      fye: formatClientFyeDisplay(selectedClient?.fye || selectedJob?.fye || fallbackCp204Fye),
      ya: ya || '-',
      pic: (pic || selectedClient?.taxPic || '').trim(),
      templateName: resolvedTemplateLabel,
      recipientName: resolvedRecipient,
      recipientAddress: stripLegacyAddressPlaceholder(recipientAddress),
      subject: resolvedSubject,
      body: resolvedBody,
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
  };

  const handleSave = async (andExportPdf: boolean) => {
    if (isReadOnly) return;
    setError(null);
    if (!clientId) {
      setError('Please select a client before saving.');
      return;
    }
    if (!stripLetterFormattingTags(letterBody).trim()) {
      setError('Letter Body cannot be empty.');
      return;
    }

    setSaving(true);
    try {
      const payload = buildLetterPayload();
      const savedDocId = await saveCorrespondence(
        {
          correspondenceId: editing?.correspondenceId,
          clientId,
          clientName: selectedClient?.clientName || clientName,
          ya,
          jobId,
          dateReceived: letterDate,
          methodReceived: 'Email',
          category,
          letterType,
          letterSubject: payload.subject || '(No Subject)',
          letterReferenceNo: includeReference ? referenceNo.trim() : '',
          detailedInformation: stripLetterFormattingTags(payload.body).slice(0, 3000),
          dueDate: editing?.dueDate || '',
          actionRequired: editing?.actionRequired || '',
          pic,
          actionStatus,
          actionDate: letterDate,
          remarks: remarks.trim(),
          attachmentUrl: editing?.attachmentUrl || '',
          source: 'generated',
          generationMode: editing?.generationMode || 'single',
          letterDirection: 'Generated',
          letterTemplateKey: resolvedTemplateKey,
          letterTemplateName: resolvedTemplateLabel,
          recipientName: payload.recipientName,
          recipientAddress: payload.recipientAddress,
          letterBody: payload.body,
        },
        editing?.id
      );

      if (andExportPdf) {
        await exportFormalTaxLetterPdf(payload);
      }
      showToast(
        editing
          ? andExportPdf
            ? 'Generated letter updated in Generated Letters History & PDF exported.'
            : 'Generated letter updated in Generated Letters History.'
          : andExportPdf
          ? 'Generated letter saved to Generated Letters History & PDF exported.'
          : 'Generated letter saved to Generated Letters History.',
        'success',
        3000
      );
      onSaved?.(savedDocId);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save generated letter.');
    } finally {
      setSaving(false);
    }
  };

  const fyeDisplay = formatClientFyeDisplay(
    selectedClient?.fye || selectedJob?.fye || fallbackCp204Fye
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50">
      <div className="bg-white border border-slate-200 rounded-xl shadow-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Hidden Local Text/Document File Input (browser-only read, no cloud upload) */}
        <input
          ref={localFileInputRef}
          type="file"
          accept=".txt,.md,.docx,.rtf,.html,.htm,.csv,text/plain,text/markdown,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          className="hidden"
          onChange={(e) => void handleLocalTextFileChange(e)}
        />

        {/* Header */}
        <div className="shrink-0 px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50/80">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-lg bg-teal-50 border border-teal-200 text-teal-700 shrink-0">
              <FileText className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="font-display font-bold text-sm text-slate-900 truncate">
                {editing
                  ? `${isReadOnly ? 'View' : 'Edit'} Generated Letter (${editing.correspondenceId})`
                  : 'Generate Tax Letter'}
              </h3>
              <p className="text-[11px] text-slate-500">
                Use a tax template, custom text, or local document with live Print Preview &amp; PDF export
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setViewMode('edit')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded font-medium transition-colors ${
                  viewMode === 'edit'
                    ? 'bg-teal-700 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Edit3 className="w-3 h-3" />
                Edit Draft
              </button>
              <button
                type="button"
                onClick={() => setViewMode('preview')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded font-medium transition-colors ${
                  viewMode === 'preview'
                    ? 'bg-teal-700 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Eye className="w-3 h-3" />
                Print Preview
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
          {error && (
            <div className="flex items-start gap-2 p-2.5 rounded-md bg-rose-50 border border-rose-200 text-xs text-rose-700">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {clientWarningText && (
            <div className="flex items-start gap-2.5 p-3 rounded-lg bg-amber-50 border border-amber-300 text-xs text-amber-900">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold">Inactive / Resigned Client Warning</div>
                <div className="text-[11px] text-amber-800 mt-0.5">{clientWarningText}</div>
              </div>
            </div>
          )}

          {/* Letterhead Toggle & Logo Size (Settings collapsed by default) */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-3 py-2 rounded-lg border border-slate-200 bg-slate-50/70">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    disabled={saving}
                    checked={bodyOnly}
                    onChange={(e) => setBodyOnly(e.target.checked)}
                    className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                  />
                  <span>Body Only (Hide Letterhead, Header Block &amp; Subject)</span>
                </label>

                {!bodyOnly && includeLetterhead && (
                  <div className="inline-flex flex-wrap items-center gap-1.5 pl-1 border-l border-slate-300/80">
                    <label
                      htmlFor="single-letterhead-pages-mode"
                      className="text-[11px] font-medium text-slate-600 whitespace-nowrap"
                    >
                      Letterhead Pages:
                    </label>
                    <select
                      id="single-letterhead-pages-mode"
                      disabled={saving}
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
                        disabled={saving}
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
                    htmlFor="single-letter-spacing"
                    className="text-[11px] font-medium text-slate-600 whitespace-nowrap"
                  >
                    Letter Spacing:
                  </label>
                  <select
                    id="single-letter-spacing"
                    disabled={saving}
                    value={letterSpacing}
                    onChange={(e) =>
                      handleLetterSpacingChange(e.target.value as LetterSpacingPreset)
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
                  title="Position the closing and sign-off block near the bottom of the page above the footer without overlapping body text"
                >
                  <input
                    type="checkbox"
                    disabled={saving}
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
                disabled={saving}
              />
            )}
          </div>

          {viewMode === 'edit' ? (
            <div className="space-y-4">
              {/* SECTION 1: Client & Recipient */}
              <section className="border border-slate-200 rounded-lg bg-slate-50/60 p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-teal-700 text-white text-[10px] font-bold">
                      1
                    </span>
                    <h4 className="text-xs font-bold text-slate-800">Client &amp; Recipient</h4>
                  </div>
                  {selectedClient && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
                      <span className="px-2 py-0.5 rounded bg-white border border-slate-200 font-mono text-slate-700">
                        ID: {selectedClient.clientId}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-white border border-slate-200 font-mono text-slate-700">
                        TIN: {selectedClient.tin || '—'}
                      </span>
                      {selectedClient.eNumber?.trim() && (
                        <span className="px-2 py-0.5 rounded bg-white border border-slate-200 font-mono text-slate-700">
                          E No: {selectedClient.eNumber.trim()}
                        </span>
                      )}
                      <span
                        title={
                          basisPeriodDates.hasValidDates
                            ? `Basis Period: ${basisPeriodDates.basisStartDate} to ${basisPeriodDates.fyeFullDate} · 6th Mth: ${basisPeriodDates.cp204a6th15th} / ${basisPeriodDates.cp204a6thEnd} · 9th Mth: ${basisPeriodDates.cp204a9th15th} / ${basisPeriodDates.cp204a9thEnd} · 11th Mth: ${basisPeriodDates.cp204a11th15th}`
                            : undefined
                        }
                        className="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-700"
                      >
                        FYE: {fyeDisplay}
                      </span>
                      {cp204PlaceholderData.hasOriginalEstimateValue && (
                        <span
                          title={`Target YA ${ya} Initial CP204 Estimate${
                            cp204PlaceholderData.hasCurrentYaRevisionsValue
                              ? ` · Revisions: ${cp204PlaceholderData.currentYaRevisions}`
                              : ''
                          }`}
                          className="px-2 py-0.5 rounded bg-teal-50 border border-teal-200 font-mono text-teal-800"
                        >
                          CP204 YA {ya}: {cp204PlaceholderData.originalCp204Estimate}
                        </span>
                      )}
                      {cp204PlaceholderData.hasPriorEstimateValue && (
                        <span
                          title={`Prior YA ${cp204PlaceholderData.prevYa} CP204 Estimate (latest revised if available, else initial)${
                            cp204PlaceholderData.hasPriorYaRevisionsValue
                              ? ` · Revisions: ${cp204PlaceholderData.priorYaRevisions}`
                              : ''
                          }`}
                          className="px-2 py-0.5 rounded bg-sky-50 border border-sky-200 font-mono text-sky-800"
                        >
                          Prior YA {cp204PlaceholderData.prevYa}: {cp204PlaceholderData.priorCp204Estimate}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
                  <div className="lg:col-span-5">
                    <ClientSelectorField
                      clients={clients}
                      value={clientId}
                      onSelectClient={handleClientChange}
                      disabled={saving}
                      required
                      label="Client (Auto-fills ID, TIN, FYE, Address & PIC)"
                    />
                  </div>
                  <div className="lg:col-span-3">
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label className="block text-[11px] font-medium text-slate-600">
                        Reference No.
                      </label>
                      <label className="inline-flex items-center gap-1 text-[10.5px] text-slate-600 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          disabled={saving}
                          checked={includeReference}
                          onChange={(e) => setIncludeReference(e.target.checked)}
                          className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                        />
                        <span>Include Reference (Our Ref)</span>
                      </label>
                    </div>
                    <input
                      maxLength={100}
                      disabled={saving || !includeReference}
                      value={referenceNo}
                      onChange={(e) => setReferenceNo(e.target.value)}
                      placeholder={includeReference ? 'TPMS/LTR/2026/... (optional)' : 'Omitted from letter'}
                      className={`${inputCls} font-mono ${!includeReference ? 'opacity-60' : ''}`}
                    />
                  </div>
                  <div className="lg:col-span-2">
                    <label className={labelCls}>Letter Date</label>
                    <input
                      type="date"
                      disabled={saving}
                      value={letterDate}
                      onChange={(e) => handleLetterDateChange(e.target.value)}
                      className={`${inputCls} font-mono`}
                    />
                  </div>
                  <div className="lg:col-span-1">
                    <label className={labelCls}>YA</label>
                    <input
                      maxLength={16}
                      disabled={saving}
                      value={ya}
                      onChange={(e) => handleYaChange(e.target.value)}
                      placeholder="2026"
                      className={`${inputCls} font-mono`}
                    />
                  </div>
                  <div className="lg:col-span-1">
                    <label className={labelCls}>PIC</label>
                    <select
                      disabled={saving}
                      value={pic}
                      onChange={(e) => setPic(e.target.value)}
                      className={inputCls}
                    >
                      {staffOptions.map((opt) => (
                        <option key={opt.value || '__blank__'} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Directly editable Recipient Name & Recipient Address */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className={labelCls}>Recipient / Addressee Name</label>
                    <textarea
                      rows={2}
                      maxLength={200}
                      disabled={saving}
                      value={recipientName}
                      onChange={(e) => setRecipientName(e.target.value)}
                      placeholder="e.g. The Board of Directors&#10;Company Name Sdn. Bhd."
                      className={inputCls}
                      style={{ fontFamily: resolveLetterFontMeta(letterFontFamily).cssStack }}
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between gap-1 mb-1">
                      <label className="block text-[11px] font-medium text-slate-600">
                        Recipient Address
                      </label>
                      {selectedClient &&
                        !selectedClient.correspondenceAddress?.trim() &&
                        !selectedClient.registeredAddress?.trim() &&
                        !recipientAddress.trim() && (
                          <span className="text-[10px] text-slate-400">
                            No address in Client Master (optional)
                          </span>
                        )}
                    </div>
                    <textarea
                      rows={2}
                      maxLength={600}
                      disabled={saving}
                      value={recipientAddress}
                      onChange={(e) => setRecipientAddress(e.target.value)}
                      placeholder="Optional — enter mailing address if not saved in Client Master"
                      className={inputCls}
                      style={{ fontFamily: resolveLetterFontMeta(letterFontFamily).cssStack }}
                    />
                  </div>
                </div>
              </section>

              {/* SECTION 2: Letter Source (Template / Custom / Upload File) & Subject */}
              <section className="border border-slate-200 rounded-lg bg-white p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-teal-700 text-white text-[10px] font-bold">
                      2
                    </span>
                    <h4 className="text-xs font-bold text-slate-800">Letter Source &amp; Subject</h4>
                  </div>

                  {/* Source Mode Switcher */}
                  <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5 text-[11px]">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => handleSourceModeChange('template')}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded font-medium transition-colors ${
                        sourceMode === 'template'
                          ? 'bg-teal-700 text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <FileText className="w-3 h-3" />
                      Tax Template
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => handleSourceModeChange('custom')}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded font-medium transition-colors ${
                        sourceMode === 'custom'
                          ? 'bg-teal-700 text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <FileCode2 className="w-3 h-3" />
                      Custom Text
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => handleSourceModeChange('upload')}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded font-medium transition-colors ${
                        sourceMode === 'upload'
                          ? 'bg-teal-700 text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Upload className="w-3 h-3" />
                      Upload Local File
                    </button>
                  </div>
                </div>

                {/* Source-specific controls (compact) */}
                {sourceMode === 'template' && (
                  <div className="space-y-2">
                    <div className="flex flex-col md:flex-row md:items-center gap-2">
                      {/* Compact search filter */}
                      <div className="relative md:w-52 shrink-0">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          disabled={saving}
                          value={templateSearch}
                          onChange={(e) => setTemplateSearch(e.target.value)}
                          placeholder="Filter templates..."
                          aria-label="Filter letter templates"
                          className="w-full pl-8 pr-7 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700 disabled:bg-slate-50"
                        />
                        {templateSearch && (
                          <button
                            type="button"
                            onClick={() => setTemplateSearch('')}
                            aria-label="Clear template search"
                            className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-700 rounded"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </div>

                      {/* Compact grouped template selector */}
                      <div className="flex-1 min-w-0">
                        <select
                          disabled={saving}
                          value={activeTemplate.key}
                          onChange={(e) => handleTemplateChange(e.target.value)}
                          aria-label="Select letter template"
                          className={`${inputCls} font-medium`}
                        >
                          {matchedTemplatesCount === 0 && (
                            <option value={activeTemplate.key}>
                              No matches for &ldquo;{templateSearch.trim()}&rdquo; (keeping current)
                            </option>
                          )}
                          {filteredCustomTemplates.length > 0 && (
                            <optgroup label={`Custom Templates (${filteredCustomTemplates.length})`}>
                              {filteredCustomTemplates.map((tpl) => (
                                <option key={tpl.id} value={tpl.id}>
                                  [Custom] {tpl.name}
                                </option>
                              ))}
                            </optgroup>
                          )}
                          {TEMPLATE_GROUPS.map((grp) => {
                            const items = filteredBuiltInTemplates.filter((t) => t.group === grp);
                            if (items.length === 0) return null;
                            return (
                              <optgroup key={grp} label={grp}>
                                {items.map((t) => (
                                  <option key={t.key} value={t.key}>
                                    {t.name}
                                  </option>
                                ))}
                              </optgroup>
                            );
                          })}
                          {/* Ensure currently active template stays selectable even if filtered out */}
                          {matchedTemplatesCount > 0 &&
                            !filteredCustomTemplates.some((t) => t.id === activeTemplate.key) &&
                            !filteredBuiltInTemplates.some((t) => t.key === activeTemplate.key) && (
                              <option value={activeTemplate.key}>
                                {activeTemplate.isCustom ? `[Custom] ${activeTemplate.name}` : activeTemplate.name}
                              </option>
                            )}
                        </select>
                      </div>

                      {/* Compact inline template actions */}
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => {
                            applyTemplateToFields(
                              templateKey,
                              selectedClient,
                              selectedJob,
                              ya,
                              pic,
                              letterDate
                            );
                            showToast('Draft refreshed from selected template.', 'info', 2000);
                          }}
                          title="Reset Subject & Body back to the selected template"
                          className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-medium text-teal-700 bg-teal-50 border border-teal-200 rounded-md hover:bg-teal-100 disabled:opacity-50"
                        >
                          <RefreshCw className="w-3 h-3" />
                          Re-fill
                        </button>

                        {canManageTemplates &&
                          (isSelectedBuiltIn ? (
                            <button
                              type="button"
                              disabled={saving || savingTemplate}
                              onClick={openCloneBuiltInTemplate}
                              title="Clone standard template into an editable shared custom template"
                              className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 disabled:opacity-50"
                            >
                              <Copy className="w-3 h-3" />
                              Clone
                            </button>
                          ) : (
                            activeCustomTemplate && (
                              <>
                                <button
                                  type="button"
                                  disabled={saving || savingTemplate}
                                  onClick={() =>
                                    openEditCustomTemplate(activeCustomTemplate, false)
                                  }
                                  title="Edit shared custom template"
                                  className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-medium text-teal-800 bg-white border border-teal-200 rounded-md hover:bg-teal-50 disabled:opacity-50"
                                >
                                  <Pencil className="w-3 h-3" />
                                  Edit Template
                                </button>
                                <button
                                  type="button"
                                  disabled={saving || savingTemplate}
                                  onClick={() =>
                                    setConfirmDeleteTemplateId(
                                      confirmDeleteTemplateId === activeCustomTemplate.id
                                        ? null
                                        : activeCustomTemplate.id
                                    )
                                  }
                                  title="Delete shared custom template"
                                  className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-medium text-rose-700 bg-white border border-rose-200 rounded-md hover:bg-rose-50 disabled:opacity-50"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </>
                            )
                          ))}
                      </div>
                    </div>

                    {/* Compact single-line custom template draft sync strip (only when custom template is active & draft edited) */}
                    {activeCustomTemplate && isDraftCustomized && !confirmReplaceFromDraft && (
                      <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-md bg-amber-50/70 border border-amber-200 text-[11px]">
                        <span className="text-amber-900">
                          {canManageTemplates
                            ? 'Draft edited for this letter only.'
                            : 'Draft edited for this letter only — shared template is unchanged.'}
                        </span>
                        {canManageTemplates && (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={saving || savingTemplate || !letterBody.trim()}
                              onClick={() => setConfirmReplaceFromDraft(true)}
                              className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded disabled:opacity-50"
                            >
                              <Save className="w-3 h-3" />
                              Save Changes to Template
                            </button>
                            <button
                              type="button"
                              disabled={saving || savingTemplate || !letterBody.trim()}
                              onClick={openSaveCurrentDraftAsTemplate}
                              className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-teal-800 bg-white border border-teal-200 rounded hover:bg-teal-50 disabled:opacity-50"
                            >
                              <BookmarkPlus className="w-3 h-3" />
                              Save as New Template
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Inline Replace Custom Template Confirmation */}
                    {canManageTemplates && confirmReplaceFromDraft && activeCustomTemplate && (
                      <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-2 rounded-md bg-amber-50 border border-amber-300 text-[11px] text-amber-950">
                        <span className="min-w-0">
                          Overwrite shared custom template{' '}
                          <strong className="font-semibold">
                            &ldquo;{activeCustomTemplate.name}&rdquo;
                          </strong>{' '}
                          for all logged-in staff with this draft?
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={savingTemplate}
                            onClick={() => setConfirmReplaceFromDraft(false)}
                            className="px-2 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded disabled:opacity-50"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={savingTemplate}
                            onClick={() => openEditCustomTemplate(activeCustomTemplate, true)}
                            className="px-2 py-1 text-[11px] font-medium text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded disabled:opacity-50"
                          >
                            Review in Editor
                          </button>
                          <button
                            type="button"
                            disabled={savingTemplate}
                            onClick={() => void handleConfirmReplaceActiveCustomTemplateFromDraft()}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-white bg-amber-700 hover:bg-amber-800 rounded disabled:opacity-50"
                          >
                            {savingTemplate && (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            )}
                            {savingTemplate ? 'Saving...' : 'Confirm Replace'}
                          </button>
                        </div>
                      </div>
                    )}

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
                            for all logged-in staff? Existing logged letters are unaffected.
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={savingTemplate}
                              onClick={() => setConfirmDeleteTemplateId(null)}
                              className="px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded hover:bg-slate-100 disabled:opacity-50"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={savingTemplate}
                              onClick={() =>
                                void handleConfirmDeleteCustomTemplate(activeCustomTemplate.id)
                              }
                              className="px-2.5 py-1 text-[11px] font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded disabled:opacity-50"
                            >
                              {savingTemplate ? 'Deleting...' : 'Confirm Delete'}
                            </button>
                          </div>
                        </div>
                      )}
                  </div>
                )}

                {sourceMode === 'custom' && (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-md bg-slate-50 border border-slate-200 text-[11px] text-slate-600">
                    <span>Paste or write custom text with client placeholders below.</span>
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {canManageTemplates && (
                        <button
                          type="button"
                          disabled={saving || savingTemplate || !letterBody.trim()}
                          onClick={openSaveCurrentDraftAsTemplate}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded disabled:opacity-50"
                        >
                          <BookmarkPlus className="w-3 h-3" />
                          Save as Template
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => setLetterBody(CUSTOM_STARTER_BODY)}
                        className="px-2 py-1 text-[11px] font-medium text-teal-800 bg-white border border-teal-200 rounded hover:bg-teal-50"
                      >
                        Starter Draft
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => setLetterBody('')}
                        className="px-2 py-1 text-[11px] font-medium text-slate-600 bg-white border border-slate-200 rounded hover:bg-slate-100"
                      >
                        Clear
                      </button>
                    </div>
                  </div>
                )}

                {sourceMode === 'upload' && (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-2 rounded-md bg-teal-50/40 border border-dashed border-teal-300">
                    <div className="min-w-0 text-xs text-slate-700 truncate">
                      {uploadedFileName ? (
                        <>
                          Loaded: <strong className="font-semibold">{uploadedFileName}</strong>
                        </>
                      ) : (
                        <span>
                          Load local file (<span className="font-mono">.txt, .md, .docx, .rtf, .html</span> — browser only)
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={saving || readingLocalFile}
                        onClick={() => localFileInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded disabled:opacity-50"
                      >
                        <Upload className="w-3 h-3" />
                        {readingLocalFile
                          ? 'Reading...'
                          : uploadedFileName
                          ? 'Change File'
                          : 'Choose File'}
                      </button>
                      {canManageTemplates && letterBody.trim() && (
                        <button
                          type="button"
                          disabled={saving || savingTemplate}
                          onClick={openSaveCurrentDraftAsTemplate}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-teal-800 bg-white border border-teal-300 rounded hover:bg-teal-50 disabled:opacity-50"
                        >
                          <BookmarkPlus className="w-3 h-3" />
                          Save as Template
                        </button>
                      )}
                      {uploadedFileName && (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => {
                            setUploadedFileName('');
                            setLetterBody('');
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-rose-700 bg-white border border-rose-200 rounded hover:bg-rose-50"
                        >
                          <Trash2 className="w-3 h-3" />
                          Clear
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* Letter Subject (Optional) */}
                <div>
                  <label className={labelCls}>
                    Letter Subject{' '}
                    <span className="font-normal text-slate-400">
                      (Optional — leave blank to omit &ldquo;RE:&rdquo; line)
                    </span>
                  </label>
                  <input
                    maxLength={200}
                    disabled={saving}
                    value={letterSubject}
                    onChange={(e) => setLetterSubject(e.target.value)}
                    placeholder="Optional — leave blank to omit RE: line (supports {{clientName}}, {{tin}}, {{ya}}...)"
                    className={`${inputCls} font-semibold`}
                    style={{ fontFamily: resolveLetterFontMeta(letterFontFamily).cssStack }}
                  />
                </div>
              </section>

              {/* SECTION 3: Letter Body & Quick Placeholders */}
              <section className="border border-slate-200 rounded-lg bg-white p-3.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-teal-700 text-white text-[10px] font-bold">
                      3
                    </span>
                    <h4 className="text-xs font-bold text-slate-800">
                      Letter Body <span className="text-rose-600">*</span>
                    </h4>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {splitLetterBodyIntoPageSections(letterBody).length > 1 && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-teal-50 text-teal-800 border border-teal-200">
                        {splitLetterBodyIntoPageSections(letterBody).length} Pages
                      </span>
                    )}
                    {canManageTemplates && letterBody.trim() && (
                      <button
                        type="button"
                        disabled={saving || savingTemplate}
                        onClick={openSaveCurrentDraftAsTemplate}
                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-teal-800 bg-white border border-teal-200 rounded hover:bg-teal-50 disabled:opacity-50"
                        title="Save current subject and body as a brand-new shared custom template"
                      >
                        <BookmarkPlus className="w-3 h-3" />
                        Save as New Template
                      </button>
                    )}
                    {hasDraftPlaceholders && selectedClient && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={handleApplyPlaceholdersToEditor}
                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-teal-800 bg-teal-50 border border-teal-200 rounded hover:bg-teal-100"
                      >
                        <Sparkles className="w-3 h-3" />
                        Apply Client Values
                      </button>
                    )}
                    <span className="text-[10px] font-mono text-slate-400">
                      {stripLetterFormattingTags(letterBody).length.toLocaleString()} / 12,000 chars
                    </span>
                  </div>
                </div>

                {/* Clickable Placeholder Chips + Page Break Button */}
                <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
                  <span className="text-slate-500 font-medium mr-0.5">Insert:</span>
                  {LETTER_PLACEHOLDER_TOKENS.map((item) => (
                    <button
                      key={item.token}
                      type="button"
                      disabled={saving}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => insertPlaceholderAtCursor(item.token)}
                      title={`Insert ${item.token} (${item.label})`}
                      className={`px-1.5 py-0.5 rounded border font-mono transition-colors disabled:opacity-50 ${
                        item.isCp204
                          ? 'bg-teal-50/80 hover:bg-teal-100 text-teal-800 border-teal-200'
                          : item.isDate
                          ? 'bg-sky-50/80 hover:bg-sky-100 text-sky-800 border-sky-200'
                          : 'bg-slate-100 hover:bg-teal-50 hover:text-teal-800 hover:border-teal-200 border-slate-200 text-slate-700'
                      }`}
                    >
                      {item.token}
                    </button>
                  ))}
                  <button
                    type="button"
                    disabled={saving}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() =>
                      insertPlaceholderAtCursor(`\n${LETTER_PAGE_BREAK_MARKER}\n`)
                    }
                    title="Insert explicit page break (---PAGE BREAK---) to start a new page in Print Preview and PDF export"
                    className="px-2 py-0.5 rounded bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 font-medium transition-colors disabled:opacity-50"
                  >
                    + Page Break
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() =>
                      insertPlaceholderAtCursor(`\n${LETTER_PAGE_BREAK_NO_LETTERHEAD_MARKER}\n`)
                    }
                    title="Insert page break without letterhead (---PAGE BREAK (NO LETTERHEAD)---) so that page starts cleanly even when All pages is selected"
                    className="px-2 py-0.5 rounded bg-slate-100 hover:bg-amber-50 text-slate-700 hover:text-amber-900 border border-slate-300 font-medium transition-colors disabled:opacity-50"
                  >
                    + Page Break (No LH)
                  </button>
                </div>

                <RichLetterBodyEditor
                  ref={bodyEditorRef}
                  disabled={saving}
                  value={letterBody}
                  onChange={setLetterBody}
                  fontFamily={letterFontFamily}
                  onFontFamilyChange={handleLetterFontFamilyChange}
                  fontSizePt={letterFontSizePt}
                  onFontSizePtChange={handleLetterFontSizePtChange}
                  spacingPreset={letterSpacing}
                  minHeightClass="min-h-[260px]"
                  placeholder="Write, paste, or load your letter body here..."
                />
              </section>

              {/* Optional Collapsible Register & Filing Details */}
              <div className="border border-slate-200 rounded-lg bg-slate-50/50 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowRegisterDetails((v) => !v)}
                  className="w-full px-3.5 py-2 flex items-center justify-between text-left text-[11px] font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100/70"
                >
                  <span>
                    Filing &amp; History Details{' '}
                    <span className="text-slate-400 font-normal">
                      ({category} · {letterType} · {actionStatus}
                      {jobId ? ` · Job ${jobId}` : ''})
                    </span>
                  </span>
                  {showRegisterDetails ? (
                    <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                  )}
                </button>

                {showRegisterDetails && (
                  <div className="p-3.5 border-t border-slate-200 bg-white grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3">
                    <div className="lg:col-span-3">
                      <label className={labelCls}>Linked Job (Optional)</label>
                      <select
                        disabled={saving || !clientId}
                        value={jobId}
                        onChange={(e) => handleJobChange(e.target.value)}
                        className={inputCls}
                      >
                        <option value="">— None —</option>
                        {clientJobs.map((j) => (
                          <option key={j.id} value={j.jobCode || j.id}>
                            {j.jobCode} · {j.jobType || j.module}
                            {j.ya ? ` (YA ${j.ya})` : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="lg:col-span-2">
                      <label className={labelCls}>Category</label>
                      <select
                        disabled={isReadOnly || saving}
                        value={category}
                        onChange={(e) => setCategory(e.target.value as CorrespondenceCategory)}
                        className={inputCls}
                      >
                        {categoryOptions.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="lg:col-span-2">
                      <label className={labelCls}>Letter Type</label>
                      <select
                        disabled={isReadOnly || saving}
                        value={letterType}
                        onChange={(e) => setLetterType(e.target.value as CorrespondenceLetterType)}
                        className={inputCls}
                      >
                        {letterTypeOptions.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="lg:col-span-2">
                      <label className={labelCls}>Action Status</label>
                      <select
                        disabled={isReadOnly || saving}
                        value={actionStatus}
                        onChange={(e) => setActionStatus(e.target.value as CorrespondenceActionStatus)}
                        className={inputCls}
                      >
                        {CORRESPONDENCE_ACTION_STATUSES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-2 lg:col-span-3">
                      <label className={labelCls}>Internal Remarks</label>
                      <input
                        maxLength={2000}
                        disabled={isReadOnly || saving}
                        value={remarks}
                        onChange={(e) => setRemarks(e.target.value)}
                        placeholder="Not printed on letter"
                        className={inputCls}
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : (
            /* Live Formal Letter Print Preview (Multi-Page Support via ---PAGE BREAK---) */
            <div className="bg-slate-100/80 border border-slate-200 rounded-lg p-5 flex flex-col items-center gap-6">
              {(() => {
                const lh = letterheadConfig;
                const accent = lh.accentColor || '#790D16';
                const logoSrc = getEffectiveLetterheadLogoSrc(lh);
                const previewLogoHeightPx = clampLetterheadLogoHeightPx(lh.logoHeightPx);
                const telLine = [
                  lh.phone?.trim() ? `Tel: ${lh.phone.trim()}` : '',
                  lh.whatsapp?.trim() ? `WhatsApp: ${lh.whatsapp.trim()}` : '',
                ]
                  .filter(Boolean)
                  .join(' · ');
                const cleanPreviewEmail = (lh.email || '')
                  .trim()
                  .replace(/^(?:e|email)\s*:\s*/i, '')
                  .trim();
                const cleanPreviewWebsite = sanitizeLetterheadWebsite(lh.website);
                const webLine = [cleanPreviewEmail, cleanPreviewWebsite]
                  .filter(Boolean)
                  .join(' · ');
                const compactFooterLine = [
                  lh.firmName?.trim(),
                  lh.department?.trim(),
                  lh.phone?.trim() ? `Tel: ${lh.phone.trim()}` : '',
                  lh.whatsapp?.trim() ? `WhatsApp: ${lh.whatsapp.trim()}` : '',
                  cleanPreviewEmail,
                  cleanPreviewWebsite,
                ]
                  .filter(Boolean)
                  .join(' · ');
                const resolvedPreviewPic = (pic || selectedClient?.taxPic || '').trim();
                const previewRef = includeReference ? referenceNo.trim() : '';
                const previewSubject = letterSubject.trim()
                  ? cleanStrayMarkdownAsterisks(
                      replaceLetterPlaceholdersInText(letterSubject.trim(), placeholderContext),
                      'plain'
                    ).trim()
                  : '';
                const previewFooterMeta = [
                  previewRef ? `Ref: ${previewRef}` : '',
                  resolvedPreviewPic ? `PIC: ${resolvedPreviewPic}` : '',
                  'Private & Confidential',
                ]
                  .filter(Boolean)
                  .join(' · ');

                const resolvedBody = cleanStrayMarkdownAsterisks(
                  replaceLetterPlaceholdersInText(letterBody, placeholderContext),
                  'body'
                );
                const previewSections = splitLetterBodyIntoPageSections(resolvedBody);
                const totalPreviewPages = previewSections.length;
                const previewLhRule = {
                  include: !bodyOnly && includeLetterhead,
                  pagesMode: letterheadPagesMode,
                  customPages: parseLetterheadCustomPages(letterheadCustomPages),
                };

                const renderFullPreviewLetterhead = () => (
                  <div
                    className="flex items-center justify-between gap-4 pb-3"
                    style={{ borderBottom: `2px solid ${accent}` }}
                  >
                    <div className="min-w-0 flex-1 text-left space-y-0.5">
                      <div
                        className="font-display font-bold text-base tracking-tight"
                        style={{ color: accent }}
                      >
                        {lh.firmName || 'WANG & PARTNERS PLT'}
                      </div>
                      {lh.department?.trim() && (
                        <div className="text-xs font-semibold text-slate-800">
                          {lh.department}
                        </div>
                      )}
                      {lh.tagline?.trim() && (
                        <div className="text-[10.5px] text-slate-600">{lh.tagline}</div>
                      )}
                      {lh.address?.trim() && (
                        <div className="text-[10.5px] text-slate-500">{lh.address}</div>
                      )}
                      {telLine && (
                        <div className="text-[10.5px] text-slate-500">{telLine}</div>
                      )}
                      {webLine && (
                        <div className="text-[10.5px] text-slate-500">{webLine}</div>
                      )}
                    </div>
                    <div className="shrink-0 flex items-center justify-end">
                      <LetterheadLogoImage
                        src={logoSrc}
                        alt={`${lh.firmName} Logo`}
                        firmName={lh.firmName}
                        accentColor={accent}
                        targetHeightPx={previewLogoHeightPx}
                        loadError={previewLogoError}
                        onError={() => setPreviewLogoError(true)}
                      />
                    </div>
                  </div>
                );

                const renderPreprintedSpacer = () => (
                  <div className="h-20 border border-dashed border-slate-300 rounded bg-slate-50/70 flex items-center justify-center text-[11px] text-slate-400">
                    Pre-printed letterhead paper area (blank space reserved on Print / PDF)
                  </div>
                );

                return previewSections.map((section, pageIdx) => {
                  const pageNumber = pageIdx + 1;
                  const showLhOnThisPage =
                    !bodyOnly &&
                    shouldRenderLetterheadOnPage(
                      previewLhRule,
                      pageNumber,
                      section.suppressLetterhead
                    );
                  const showPreprintedSpacerOnThisPage =
                    !bodyOnly && !includeLetterhead && pageIdx === 0;

                  const pageHeaderHint = bodyOnly
                    ? pageIdx === 0
                      ? 'Page 1 · Body Only'
                      : 'Continuation · Body Only'
                    : section.suppressLetterhead
                    ? 'Continuation · No Letterhead (---PAGE BREAK (NO LETTERHEAD)---)'
                    : showLhOnThisPage
                    ? pageIdx === 0
                      ? 'Page 1 · With Firm Letterhead'
                      : 'Continuation · With Firm Letterhead'
                    : showPreprintedSpacerOnThisPage
                    ? 'Page 1 · Pre-printed Paper Mode'
                    : pageIdx === 0
                    ? 'Page 1 · No Letterhead'
                    : 'Continuation · No Letterhead';

                  return (
                  <div
                    key={pageIdx}
                    className="w-full max-w-[760px] space-y-1.5"
                  >
                    {totalPreviewPages > 1 && (
                      <div className="flex items-center justify-between px-1 text-[10.5px] font-semibold text-slate-500">
                        <span>
                          Page {pageNumber} of {totalPreviewPages}
                        </span>
                        <span className="text-teal-700 font-normal">
                          {pageHeaderHint}
                        </span>
                      </div>
                    )}

                    <div
                      className="bg-white border border-slate-300 shadow-sm w-full p-8 sm:p-10 text-slate-900 min-h-[760px] flex flex-col justify-between gap-6"
                      style={{ fontFamily: LETTER_CJK_FONT_STACK }}
                    >
                      <div className="flex-1 flex flex-col gap-5">
                        {showLhOnThisPage && renderFullPreviewLetterhead()}
                        {!showLhOnThisPage && showPreprintedSpacerOnThisPage && renderPreprintedSpacer()}
                        {!bodyOnly && pageIdx === 0 && (
                          <>

                            <div
                              className="flex flex-col sm:flex-row sm:justify-between gap-4"
                              style={{
                                fontFamily: resolveLetterFontMeta(letterFontFamily).cssStack,
                                fontSize: `${Math.max(9.5, letterFontSizePt - 0.5)}pt`,
                              }}
                            >
                              <div className="space-y-0.5 max-w-sm">
                                <div className="font-bold whitespace-pre-line">
                                  {replaceLetterPlaceholdersInText(
                                    recipientName || selectedClient?.clientName || '',
                                    placeholderContext
                                  )}
                                </div>
                                {stripLegacyAddressPlaceholder(recipientAddress) && (
                                  <div className="text-slate-600 whitespace-pre-line">
                                    {stripLegacyAddressPlaceholder(recipientAddress)}
                                  </div>
                                )}
                              </div>
                              <div className="text-[11px] space-y-1 min-w-[245px] font-sans">
                                {previewRef && (
                                  <div className="flex justify-between gap-3">
                                    <span className="text-slate-500 font-medium whitespace-nowrap">Our Ref:</span>
                                    <span className="font-mono font-semibold text-right break-all">
                                      {previewRef}
                                    </span>
                                  </div>
                                )}
                                <div className="flex justify-between gap-3">
                                  <span className="text-slate-500 font-medium">Date:</span>
                                  <span className="font-mono">
                                    {formatLetterDateOrTodayDDMMYYYY(letterDate)}
                                  </span>
                                </div>
                                <div className="flex justify-between gap-3">
                                  <span className="text-slate-500 font-medium">Client ID:</span>
                                  <span className="font-mono">
                                    {selectedClient?.clientId || clientId || '—'}
                                  </span>
                                </div>
                                <div className="flex justify-between gap-3">
                                  <span className="text-slate-500 font-medium">TIN:</span>
                                  <span className="font-mono">{selectedClient?.tin || '—'}</span>
                                </div>
                                <div className="flex justify-between gap-3">
                                  <span className="text-slate-500 font-medium">FYE / YA:</span>
                                  <span className="font-mono">
                                    {fyeDisplay} / YA {ya || '—'}
                                  </span>
                                </div>
                              </div>
                            </div>

                            {previewSubject && (
                              <div
                                className="font-bold uppercase border-b border-slate-800 pb-1.5"
                                style={{
                                  fontFamily: resolveLetterFontMeta(letterFontFamily).cssStack,
                                  fontSize: `${letterFontSizePt + 0.3}pt`,
                                }}
                              >
                                RE: {previewSubject}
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
                          className="min-h-[220px]"
                        />
                      </div>

                      {bodyOnly ? (
                        totalPreviewPages > 1 ? (
                          <div className="pt-3 flex justify-end text-[10px] text-slate-400">
                            <span>
                              Page {pageNumber} of {totalPreviewPages}
                            </span>
                          </div>
                        ) : null
                      ) : includeLetterhead ? (
                        <div
                          className="pt-2.5 space-y-0.5"
                          style={{ borderTop: `1.5px solid ${accent}` }}
                        >
                          <div
                            className="text-[10px] font-semibold"
                            style={{ color: accent }}
                          >
                            {compactFooterLine}
                          </div>
                          <div className="flex justify-between text-[10px] text-slate-400">
                            <span>{previewFooterMeta}</span>
                            <span>
                              Page {pageNumber} of {totalPreviewPages}
                            </span>
                          </div>
                        </div>
                      ) : (
                        <div className="pt-3 flex justify-between text-[10px] text-slate-400">
                          <span>{previewRef ? `Ref: ${previewRef}` : ''}</span>
                          <span>
                            Page {pageNumber} of {totalPreviewPages}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                  );
                });
              })()}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="shrink-0 px-5 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => printFormalTaxLetter(buildLetterPayload())}
              title="Print letter without saving to Generated History"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-100"
            >
              <Printer className="w-3.5 h-3.5 text-slate-500" />
              Print
            </button>
            <button
              type="button"
              onClick={() => void exportFormalTaxLetterPdf(buildLetterPayload())}
              title="Export PDF without saving to Generated History"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-rose-700 bg-white border border-rose-200 rounded-md hover:bg-rose-50"
            >
              <Download className="w-3.5 h-3.5" />
              Export PDF
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50"
            >
              {isReadOnly ? 'Close' : 'Cancel'}
            </button>
            {!isReadOnly && (
              <>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSave(false)}
                  title="Saves this generated letter to Generated Letters History (kept separate from the Correspondence Register; does not modify saved templates)"
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-300 hover:bg-teal-100 rounded-md disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  {saving ? 'Saving...' : editing ? 'Save Letter Changes' : 'Save to History'}
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSave(true)}
                  title="Saves this generated letter to Generated Letters History and downloads the PDF (does not modify saved templates)"
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  {saving ? 'Saving...' : 'Save & Export PDF'}
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Focused Save / Edit Shared Custom Template Dialog (Always Visible Over Modal) */}
      {templateEditorOpen && canManageTemplates && (
        <div
          className="fixed inset-0 z-[60] bg-slate-900/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={
            editingCustomTemplateId ? 'Edit Shared Custom Template' : 'Save Shared Custom Template'
          }
        >
          <div className="bg-white rounded-xl border border-slate-200 shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-teal-50/50 flex items-start justify-between gap-3 shrink-0">
              <div>
                <h4 className="text-sm font-bold text-teal-950">
                  {editingCustomTemplateId
                    ? 'Edit Shared Custom Template'
                    : 'Save Shared Custom Template'}
                </h4>
                {templateEditorOriginNote && (
                  <p className="text-[11px] text-slate-600 mt-0.5">{templateEditorOriginNote}</p>
                )}
              </div>
              <button
                type="button"
                disabled={savingTemplate}
                onClick={() => {
                  setTemplateEditorOpen(false);
                  setEditingCustomTemplateId(null);
                  setTplEditorError(null);
                }}
                className="p-1 text-slate-400 hover:text-slate-700 rounded disabled:opacity-50"
                aria-label="Close template editor"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {tplEditorError && (
              <div
                role="alert"
                className="mx-5 mt-3 flex items-center gap-2 px-3 py-2 rounded-md bg-rose-50 border border-rose-300 text-xs font-medium text-rose-800 shrink-0"
              >
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{tplEditorError}</span>
              </div>
            )}

            <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                <div className="md:col-span-7">
                  <label className={labelCls}>
                    Template Name <span className="text-rose-600">*</span>
                  </label>
                  <input
                    ref={tplNameInputRef}
                    maxLength={100}
                    disabled={savingTemplate}
                    value={tplDraftName}
                    onChange={(e) => {
                      setTplDraftName(e.target.value);
                      if (tplEditorError) setTplEditorError(null);
                    }}
                    placeholder="e.g. Monthly CP204 Instalment Reminder"
                    className={inputCls}
                  />
                </div>
                <div className="md:col-span-5">
                  <label className={labelCls}>
                    Category <span className="text-rose-600">*</span>
                  </label>
                  <select
                    disabled={savingTemplate}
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
                      !(LETTER_TEMPLATE_CATEGORIES as readonly string[]).includes(tplDraftGroup) && (
                        <option value={tplDraftGroup}>{tplDraftGroup}</option>
                      )}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className={labelCls}>
                    Template Subject <span className="text-rose-600">*</span>
                  </label>
                  <input
                    ref={tplSubjectInputRef}
                    maxLength={200}
                    disabled={savingTemplate}
                    value={tplDraftSubject}
                    onChange={(e) => {
                      setTplDraftSubject(e.target.value);
                      if (tplEditorError) setTplEditorError(null);
                    }}
                    placeholder="e.g. MONTHLY TAX REMINDER — {{clientName}} (YA {{ya}})"
                    className={`${inputCls} font-semibold`}
                    style={{ fontFamily: resolveLetterFontMeta(letterFontFamily).cssStack }}
                  />
                </div>
                <div>
                  <label className={labelCls}>Short Description (Optional)</label>
                  <input
                    maxLength={220}
                    disabled={savingTemplate}
                    value={tplDraftDescription}
                    onChange={(e) => setTplDraftDescription(e.target.value)}
                    placeholder="e.g. Monthly reminder for active corporate clients"
                    className={inputCls}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <label className="text-[11px] font-medium text-slate-600">
                    Template Body (Placeholders, Formatting &amp; ---PAGE BREAK--- Preserved){' '}
                    <span className="text-rose-600">*</span>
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
                  disabled={savingTemplate}
                  value={tplDraftBody}
                  onChange={(next) => {
                    setTplDraftBody(next);
                    if (tplEditorError) setTplEditorError(null);
                  }}
                  fontFamily={letterFontFamily}
                  onFontFamilyChange={handleLetterFontFamilyChange}
                  fontSizePt={letterFontSizePt}
                  onFontSizePtChange={handleLetterFontSizePtChange}
                  spacingPreset={letterSpacing}
                  minHeightClass="min-h-[200px]"
                  placeholder="Write or paste reusable template body here..."
                />
              </div>

            </div>

            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-end gap-2 shrink-0">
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
              {editingCustomTemplateId ? (
                <>
                  <button
                    type="button"
                    disabled={savingTemplate}
                    onClick={() => void handleSaveReusableTemplate(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-teal-800 bg-white border border-teal-300 rounded-md hover:bg-teal-50 disabled:opacity-50"
                  >
                    {savingTemplate && savingTemplateAction === 'create' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <BookmarkPlus className="w-3.5 h-3.5" />
                    )}
                    {savingTemplate && savingTemplateAction === 'create'
                      ? 'Saving...'
                      : 'Save as New Template'}
                  </button>
                  <button
                    type="button"
                    disabled={savingTemplate}
                    onClick={() => void handleSaveReusableTemplate(false)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md disabled:opacity-50"
                  >
                    {savingTemplate && savingTemplateAction === 'update' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Save className="w-3.5 h-3.5" />
                    )}
                    {savingTemplate && savingTemplateAction === 'update'
                      ? 'Saving...'
                      : 'Save Changes to Template'}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={savingTemplate}
                  onClick={() => void handleSaveReusableTemplate(false)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md disabled:opacity-50"
                >
                  {savingTemplate ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <BookmarkPlus className="w-3.5 h-3.5" />
                  )}
                  {savingTemplate ? 'Saving...' : 'Save Template'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
