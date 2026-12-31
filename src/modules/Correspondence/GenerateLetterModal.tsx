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
import { formatDateDDMMYYYY } from '../../lib/deadlineUtils';
import {
  exportFormalTaxLetterPdf,
  FormalTaxLetterPayload,
  FormattedTextRun,
  LETTER_CJK_FONT_STACK,
  LETTER_FONT_FAMILY_OPTIONS,
  LETTER_FONT_SIZE_OPTIONS,
  LetterFontFamily,
  LetterFontSizePt,
  loadLetterTypographyPreference,
  parseFormattedLetterLines,
  printFormalTaxLetter,
  resolveLetterFontMeta,
  resolveLetterFontSizePt,
  saveLetterTypographyPreference,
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
  extractRawTemplateForCloning,
  extractTextFromLocalLetterFile,
  findLetterTemplateByKey,
  FirmLetterheadConfig,
  formatClientFyeDisplay,
  formatRmAmount,
  getClientAddressForLetter,
  getDefaultRecipientNameForClient,
  getEffectiveLetterheadLogoSrc,
  hasLetterPlaceholders,
  isBuiltInLetterTemplateKey,
  LETTER_PAGE_BREAK_MARKER,
  LETTER_PLACEHOLDER_TOKENS,
  LETTER_TEMPLATES,
  loadFirmLetterheadConfig,
  replaceLetterPlaceholdersInText,
  SavedCustomLetterTemplate,
  splitLetterBodyIntoPages,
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
  className?: string;
}> = ({ text, fontFamily, fontSizePt, className = '' }) => {
  const fontMeta = resolveLetterFontMeta(fontFamily);
  const resolvedSizePt = resolveLetterFontSizePt(fontSizePt);
  const lines = useMemo(() => parseFormattedLetterLines(text), [text]);

  return (
    <div
      className={`leading-relaxed text-slate-800 ${className}`}
      style={{
        fontFamily: fontMeta.cssStack,
        fontSize: `${resolvedSizePt}pt`,
      }}
    >
      {lines.map((lineRuns, lineIdx) => {
        const hasContent = lineRuns.some((r) => r.text.trim().length > 0);
        if (!hasContent) {
          return <div key={lineIdx} className="h-[0.72em]" aria-hidden="true" />;
        }
        return (
          <p key={lineIdx} className="whitespace-pre-wrap mb-1 last:mb-0">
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
      })}
    </div>
  );
};

export interface RichLetterBodyEditorHandle {
  insertTextAtCursor: (token: string) => void;
}

interface RichLetterBodyEditorProps {
  value: string;
  onChange: (nextValue: string) => void;
  fontFamily: LetterFontFamily;
  onFontFamilyChange: (nextFamily: LetterFontFamily) => void;
  fontSizePt: LetterFontSizePt;
  onFontSizePtChange: (nextSize: LetterFontSizePt) => void;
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
            onBlur={saveSelectionIfInside}
            className={`w-full px-3 py-2.5 ${minHeightClass} max-h-[420px] overflow-y-auto focus:outline-none leading-relaxed text-slate-900 whitespace-pre-wrap break-words ${
              disabled ? 'bg-slate-50 text-slate-500 cursor-not-allowed' : 'bg-white'
            }`}
            style={{
              fontFamily: fontMeta.cssStack,
              fontSize: `${resolvedSizePt}pt`,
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

  // Reusable custom template inline editor & confirmation states
  const [templateEditorOpen, setTemplateEditorOpen] = useState<boolean>(false);
  const [editingCustomTemplateId, setEditingCustomTemplateId] = useState<string | null>(null);
  const [templateEditorOriginNote, setTemplateEditorOriginNote] = useState<string>('');
  const [tplDraftName, setTplDraftName] = useState<string>('');
  const [tplDraftDescription, setTplDraftDescription] = useState<string>('');
  const [tplDraftSubject, setTplDraftSubject] = useState<string>('');
  const [tplDraftBody, setTplDraftBody] = useState<string>('');
  const [tplEditorError, setTplEditorError] = useState<string | null>(null);
  const [confirmOverwriteTemplate, setConfirmOverwriteTemplate] = useState<boolean>(false);
  const [confirmReplaceFromDraft, setConfirmReplaceFromDraft] = useState<boolean>(false);
  const [confirmDeleteTemplateId, setConfirmDeleteTemplateId] = useState<string | null>(null);

  const [clientId, setClientId] = useState('');
  const [clientName, setClientName] = useState('');
  const [ya, setYa] = useState(String(new Date().getFullYear()));
  const [jobId, setJobId] = useState('');
  const [pic, setPic] = useState('');
  const [letterDate, setLetterDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [referenceNo, setReferenceNo] = useState('');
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
  const [letterheadConfig, setLetterheadConfig] = useState<FirmLetterheadConfig>(() =>
    loadFirmLetterheadConfig()
  );
  const [letterFontFamily, setLetterFontFamily] = useState<LetterFontFamily>(
    () => loadLetterTypographyPreference().fontFamily
  );
  const [letterFontSizePt, setLetterFontSizePt] = useState<LetterFontSizePt>(
    () => loadLetterTypographyPreference().fontSizePt
  );
  const [previewLogoError, setPreviewLogoError] = useState<boolean>(false);
  const [viewMode, setViewMode] = useState<'edit' | 'preview'>('edit');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const localFileInputRef = useRef<HTMLInputElement | null>(null);
  const bodyEditorRef = useRef<RichLetterBodyEditorHandle | null>(null);
  const tplBodyEditorRef = useRef<RichLetterBodyEditorHandle | null>(null);

  const handleLetterFontFamilyChange = (nextFamily: LetterFontFamily) => {
    setLetterFontFamily(nextFamily);
    saveLetterTypographyPreference(nextFamily, letterFontSizePt);
  };

  const handleLetterFontSizePtChange = (nextSize: LetterFontSizePt) => {
    setLetterFontSizePt(nextSize);
    saveLetterTypographyPreference(letterFontFamily, nextSize);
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

  const matchedCp204 = useMemo(() => {
    const norm = normalizeClientIdKey(clientId);
    if (!norm) return null;
    const clientCp = cp204Records.filter((r) => normalizeClientIdKey(r.clientId) === norm);
    if (clientCp.length === 0) return null;
    const exactYa = clientCp.find((r) => (r.ya || '').trim() === ya.trim());
    return exactYa ?? clientCp[0];
  }, [cp204Records, clientId, ya]);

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
    const norm = normalizeClientIdKey(nextClient?.clientId);
    const cpMatch = norm
      ? cp204Records.find(
          (r) =>
            normalizeClientIdKey(r.clientId) === norm &&
            (r.ya || '').trim() === nextYa.trim()
        ) ?? cp204Records.find((r) => normalizeClientIdKey(r.clientId) === norm) ?? null
      : null;

    const builtRef =
      nextRef ||
      buildSuggestedLetterRefNo(tpl.key, nextClient?.clientId || 'CLIENT', nextDate);
    const rendered = tpl.build({
      client: nextClient,
      job: nextJob,
      cp204Record: cpMatch,
      ya: nextYa,
      pic: nextPic || nextJob?.taxPic || nextClient?.taxPic || '',
      letterDateIso: nextDate,
      referenceNo: builtRef,
    });

    setCategory(tpl.defaultCategory);
    setLetterType(tpl.defaultLetterType);
    setReferenceNo(builtRef);
    setRecipientName(rendered.recipientName);
    setRecipientAddress(rendered.recipientAddress);
    setLetterSubject(rendered.subject);
    setLetterBody(rendered.body);
    setLoadedTemplateSnapshot({
      key: tpl.key,
      name: tpl.name,
      isCustom: Boolean(tpl.isCustom),
      subject: rendered.subject,
      body: rendered.body,
    });
    setConfirmReplaceFromDraft(false);
  };

  useEffect(() => {
    if (!open) return;
    const freshCustom = customLetterTemplates;
    setError(null);
    setViewMode('edit');
    setIncludeLetterhead(true);
    setLetterheadConfig(loadFirmLetterheadConfig());
    const savedTypography = loadLetterTypographyPreference();
    setLetterFontFamily(savedTypography.fontFamily);
    setLetterFontSizePt(savedTypography.fontSizePt);
    setPreviewLogoError(false);
    setUploadedFileName('');
    setTemplateSearch('');
    setShowRegisterDetails(false);
    setTemplateEditorOpen(false);
    setEditingCustomTemplateId(null);
    setTemplateEditorOriginNote('');
    setTplEditorError(null);
    setConfirmOverwriteTemplate(false);
    setConfirmReplaceFromDraft(false);
    setConfirmDeleteTemplateId(null);
    const today = new Date().toISOString().slice(0, 10);
    if (editing) {
      const existingKey = editing.letterTemplateKey || '';
      const matchedExistingTpl = findLetterTemplateByKey(existingKey, freshCustom);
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
          subject: editing.letterSubject || '',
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
      setReferenceNo(editing.letterReferenceNo || '');
      setCategory(editing.category || 'Client');
      setLetterType(editing.letterType || 'Reminder');
      setActionStatus(editing.actionStatus || 'Completed');
      setRecipientName(editing.recipientName || editing.clientName || '');
      setRecipientAddress(stripLegacyAddressPlaceholder(editing.recipientAddress));
      setLetterSubject(editing.letterSubject || '');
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
    fallbackFye: selectedJob?.fye || matchedCp204?.fye,
    ya,
    letterDateIso: letterDate,
    pic,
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
    setConfirmOverwriteTemplate(false);
    applyTemplateToFields(nextKey, selectedClient, selectedJob, ya, pic, letterDate);
  };

  const openSaveCurrentDraftAsTemplate = () => {
    if (!canManageTemplates) return;
    setConfirmDeleteTemplateId(null);
    setConfirmOverwriteTemplate(false);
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

    setTplDraftName(suggestedName || 'Custom Tax Letter');
    setTplDraftDescription(
      sourceMode === 'upload' && uploadedFileName
        ? `Imported from ${uploadedFileName} for recurring firm use.`
        : 'Shared custom letter template.'
    );
    setTplDraftSubject(
      letterSubject.trim() || 'TAX COMPLIANCE MATTER — {{clientName}} (YA {{ya}})'
    );
    setTplDraftBody(letterBody || CUSTOM_STARTER_BODY);
    setTemplateEditorOriginNote(
      selectedClient
        ? 'Saving publishes a shared custom template for all logged-in staff. Replace client-specific text with {{clientName}}, {{clientId}}, {{tin}}, {{fye}}, {{ya}}, {{date}}, or {{pic}} so it auto-fills for every client.'
        : 'Saving publishes a shared custom template for all logged-in staff. Placeholders like {{clientName}}, {{tin}}, {{fye}}, {{ya}}, {{date}}, {{pic}} and ---PAGE BREAK--- are preserved.'
    );
    setTemplateEditorOpen(true);
  };

  const openCloneBuiltInTemplate = () => {
    if (!canManageTemplates) return;
    setConfirmDeleteTemplateId(null);
    setConfirmOverwriteTemplate(false);
    setConfirmReplaceFromDraft(false);
    setTplEditorError(null);
    setEditingCustomTemplateId(null);
    const cloned = extractRawTemplateForCloning(activeTemplate);
    setTplDraftName(cloned.name);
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
    setConfirmDeleteTemplateId(null);
    setConfirmOverwriteTemplate(false);
    setConfirmReplaceFromDraft(false);
    setTplEditorError(null);
    setEditingCustomTemplateId(tpl.id);
    setTplDraftName(tpl.name);
    setTplDraftDescription(tpl.description);
    setTplDraftSubject(useCurrentDraft ? letterSubject.trim() || tpl.subject : tpl.subject);
    setTplDraftBody(useCurrentDraft ? letterBody || tpl.body : tpl.body);
    setTemplateEditorOriginNote(
      useCurrentDraft
        ? `Loaded with your current draft changes for "${tpl.name}". Verify placeholders like {{clientName}} before clicking "Save Changes to Template" or "Save as New Template".`
        : 'Editing shared firm custom template. Placeholders and ---PAGE BREAK--- markers are preserved for all logged-in staff.'
    );
    setTemplateEditorOpen(true);
  };

  const handleConfirmReplaceActiveCustomTemplateFromDraft = async () => {
    if (!canManageTemplates || !activeCustomTemplate) return;
    setError(null);
    setSavingTemplate(true);
    try {
      const saved = await saveSharedCustomLetterTemplate({
        id: activeCustomTemplate.id,
        name: activeCustomTemplate.name,
        description: activeCustomTemplate.description,
        subject: letterSubject.trim() || activeCustomTemplate.subject,
        body: letterBody || activeCustomTemplate.body,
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
        body: letterBody,
      });
      showToast(
        `Updated shared custom template "${saved.name}" with your draft changes.`,
        'success',
        3200
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not update shared custom template from draft.'
      );
    } finally {
      setSavingTemplate(false);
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
    if (!canManageTemplates) return;
    setTplEditorError(null);
    setSavingTemplate(true);
    try {
      const targetId = saveAsNewCopy ? undefined : editingCustomTemplateId || undefined;
      const saved = await saveSharedCustomLetterTemplate({
        id: targetId,
        name: tplDraftName,
        description: tplDraftDescription,
        subject: tplDraftSubject,
        body: tplDraftBody,
        defaultCategory: category,
        defaultLetterType: letterType,
      });
      const optimisticPool = [saved, ...customTemplates.filter((t) => t.id !== saved.id)];
      onTemplatesChanged?.();
      setSourceMode('template');
      setTemplateKey(saved.id);
      setTemplateEditorOpen(false);
      setEditingCustomTemplateId(null);
      setConfirmOverwriteTemplate(false);
      setConfirmReplaceFromDraft(false);
      applyTemplateToFields(
        saved.id,
        selectedClient,
        selectedJob,
        ya,
        pic,
        letterDate,
        undefined,
        optimisticPool
      );
      showToast(
        targetId
          ? `Updated shared custom template "${saved.name}" for all staff.`
          : `Saved shared custom template "${saved.name}" — available to all logged-in staff.`,
        'success',
        3200
      );
    } catch (err) {
      setTplEditorError(
        err instanceof Error ? err.message : 'Could not save shared custom template.'
      );
    } finally {
      setSavingTemplate(false);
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
    setRecipientName((prev) => replaceLetterPlaceholdersInText(prev, placeholderContext));
    setLetterSubject((prev) => replaceLetterPlaceholdersInText(prev, placeholderContext));
    setLetterBody((prev) => replaceLetterPlaceholdersInText(prev, placeholderContext));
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
    const resolvedRecipient = replaceLetterPlaceholdersInText(
      recipientName.trim() || selectedClient?.clientName || clientName || '',
      placeholderContext
    );
    const resolvedSubject = replaceLetterPlaceholdersInText(
      letterSubject.trim() || resolvedTemplateLabel,
      placeholderContext
    );
    const resolvedBody = replaceLetterPlaceholdersInText(letterBody, placeholderContext);

    return {
      referenceNo: referenceNo.trim() || editing?.correspondenceId || 'DRAFT',
      correspondenceId: editing?.correspondenceId,
      letterDateLabel: formatDateDDMMYYYY(letterDate),
      clientName: selectedClient?.clientName || clientName || 'Client',
      clientId: selectedClient?.clientId || clientId || '-',
      tin: selectedClient?.tin || '',
      companyNo: selectedClient?.companyNo || '',
      fye: formatClientFyeDisplay(selectedClient?.fye || selectedJob?.fye || matchedCp204?.fye),
      ya: ya || '-',
      pic: (pic || selectedClient?.taxPic || '').trim(),
      templateName: resolvedTemplateLabel,
      recipientName: resolvedRecipient,
      recipientAddress: stripLegacyAddressPlaceholder(recipientAddress),
      subject: resolvedSubject,
      body: resolvedBody,
      includeLetterhead,
      letterhead: letterheadConfig,
      fontFamily: letterFontFamily,
      fontSizePt: letterFontSizePt,
    };
  };

  const handleSave = async (andExportPdf: boolean) => {
    if (isReadOnly) return;
    setError(null);
    if (!clientId) {
      setError('Please select a client before saving.');
      return;
    }
    if (!letterSubject.trim()) {
      setError('Letter Subject is required.');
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
          letterSubject: payload.subject,
          letterReferenceNo: referenceNo.trim(),
          detailedInformation: stripLetterFormattingTags(payload.body).slice(0, 3000),
          dueDate: editing?.dueDate || '',
          actionRequired: editing?.actionRequired || '',
          pic,
          actionStatus,
          actionDate: letterDate,
          remarks: remarks.trim(),
          attachmentUrl: editing?.attachmentUrl || '',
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
        editing ? 'Generated letter updated in register.' : 'Generated letter logged to register.',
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
    selectedClient?.fye || selectedJob?.fye || matchedCp204?.fye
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
                      <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-700">
                        FYE: {fyeDisplay}
                      </span>
                      {matchedCp204 && matchedCp204.originalEstimatedTax > 0 && (
                        <span className="px-2 py-0.5 rounded bg-teal-50 border border-teal-200 font-mono text-teal-800">
                          CP204: {formatRmAmount(matchedCp204.originalEstimatedTax)}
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
                    <label className={labelCls}>Reference No.</label>
                    <input
                      maxLength={100}
                      disabled={saving}
                      value={referenceNo}
                      onChange={(e) => setReferenceNo(e.target.value)}
                      placeholder="TPMS/LTR/2026/..."
                      className={`${inputCls} font-mono`}
                    />
                  </div>
                  <div className="lg:col-span-2">
                    <label className={labelCls}>Letter Date</label>
                    <input
                      type="date"
                      disabled={saving}
                      value={letterDate}
                      onChange={(e) => setLetterDate(e.target.value)}
                      className={`${inputCls} font-mono`}
                    />
                  </div>
                  <div className="lg:col-span-1">
                    <label className={labelCls}>YA</label>
                    <input
                      maxLength={16}
                      disabled={saving}
                      value={ya}
                      onChange={(e) => setYa(e.target.value)}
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
                            className="px-2.5 py-1 text-[11px] font-semibold text-white bg-amber-700 hover:bg-amber-800 rounded disabled:opacity-50"
                          >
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

                {/* Inline Save / Edit Reusable Custom Template Panel (Admin / Manager-HOD only) */}
                {templateEditorOpen && canManageTemplates && (
                  <div className="rounded-lg border border-teal-300 bg-teal-50/40 p-3.5 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-xs font-bold text-teal-900">
                          {editingCustomTemplateId
                            ? 'Modify Saved Custom Template'
                            : 'Save Reusable Custom Template'}
                        </div>
                        {templateEditorOriginNote && (
                          <p className="text-[11px] text-slate-600 mt-0.5">
                            {templateEditorOriginNote}
                          </p>
                        )}
                      </div>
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
                          placeholder="e.g. Monthly reminder for active corporate clients"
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
                              onClick={() => insertTokenIntoTemplateDraftBody(item.token)}
                              className="px-1.5 py-0.5 rounded bg-white hover:bg-teal-100 border border-slate-200 font-mono text-slate-700"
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
                      <RichLetterBodyEditor
                        ref={tplBodyEditorRef}
                        value={tplDraftBody}
                        onChange={setTplDraftBody}
                        fontFamily={letterFontFamily}
                        onFontFamilyChange={handleLetterFontFamilyChange}
                        fontSizePt={letterFontSizePt}
                        onFontSizePtChange={handleLetterFontSizePtChange}
                        minHeightClass="min-h-[160px]"
                        placeholder="Write or paste reusable template body here..."
                      />
                    </div>

                    {confirmOverwriteTemplate && editingCustomTemplateId && (
                      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-md bg-amber-50 border border-amber-300 text-xs text-amber-950">
                        <span>
                          Replace shared custom template{' '}
                          <strong className="font-semibold">
                            &ldquo;{tplDraftName.trim() || 'Untitled Template'}&rdquo;
                          </strong>{' '}
                          for all logged-in staff with these changes?
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={savingTemplate}
                            onClick={() => setConfirmOverwriteTemplate(false)}
                            className="px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded hover:bg-slate-100 disabled:opacity-50"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={savingTemplate}
                            onClick={() => void handleSaveReusableTemplate(false)}
                            className="px-2.5 py-1 text-[11px] font-semibold text-white bg-amber-700 hover:bg-amber-800 rounded disabled:opacity-50"
                          >
                            {savingTemplate ? 'Saving...' : 'Confirm Replace Template'}
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        disabled={savingTemplate}
                        onClick={() => {
                          setTemplateEditorOpen(false);
                          setEditingCustomTemplateId(null);
                          setConfirmOverwriteTemplate(false);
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
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-teal-800 bg-white border border-teal-300 rounded-md hover:bg-teal-50 disabled:opacity-50"
                          >
                            <BookmarkPlus className="w-3.5 h-3.5" />
                            Save as New Template
                          </button>
                          <button
                            type="button"
                            disabled={savingTemplate}
                            onClick={() => {
                              setTplEditorError(null);
                              if (!tplDraftName.trim()) {
                                setTplEditorError('Template Name is required.');
                                return;
                              }
                              if (!tplDraftSubject.trim()) {
                                setTplEditorError('Template Subject is required.');
                                return;
                              }
                              if (!tplDraftBody.trim()) {
                                setTplEditorError('Template Body cannot be empty.');
                                return;
                              }
                              setConfirmOverwriteTemplate(true);
                            }}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md disabled:opacity-50"
                          >
                            <Save className="w-3.5 h-3.5" />
                            Save Changes to Template
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={savingTemplate}
                          onClick={() => void handleSaveReusableTemplate(false)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md disabled:opacity-50"
                        >
                          <BookmarkPlus className="w-3.5 h-3.5" />
                          {savingTemplate ? 'Saving...' : 'Save as New Template'}
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* Letter Subject */}
                <div>
                  <label className={labelCls}>
                    Letter Subject <span className="text-rose-600">*</span>
                  </label>
                  <input
                    required
                    maxLength={200}
                    disabled={saving}
                    value={letterSubject}
                    onChange={(e) => setLetterSubject(e.target.value)}
                    placeholder="Enter letter subject line (supports {{clientName}}, {{tin}}, {{ya}}...)"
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
                    {splitLetterBodyIntoPages(letterBody).length > 1 && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-teal-50 text-teal-800 border border-teal-200">
                        {splitLetterBodyIntoPages(letterBody).length} Pages
                      </span>
                    )}
                    {letterBody.trim() && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={openSaveCurrentDraftAsTemplate}
                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-teal-800 bg-white border border-teal-200 rounded hover:bg-teal-50"
                        title="Save current subject and body as a brand-new reusable custom template"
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
                      className="px-1.5 py-0.5 rounded bg-slate-100 hover:bg-teal-50 hover:text-teal-800 hover:border-teal-200 border border-slate-200 font-mono text-slate-700 transition-colors disabled:opacity-50"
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
                    Register &amp; Filing Details{' '}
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
                const webLine = [lh.email?.trim(), lh.website?.trim()].filter(Boolean).join(' · ');
                const compactFooterLine = [
                  lh.firmName?.trim(),
                  lh.department?.trim(),
                  lh.phone?.trim() ? `Tel: ${lh.phone.trim()}` : '',
                  lh.whatsapp?.trim() ? `WhatsApp: ${lh.whatsapp.trim()}` : '',
                  lh.email?.trim(),
                  lh.website?.trim(),
                ]
                  .filter(Boolean)
                  .join(' · ');
                const resolvedPreviewPic = (pic || selectedClient?.taxPic || '').trim();
                const previewFooterMeta = [
                  `Ref: ${referenceNo || '—'}`,
                  resolvedPreviewPic ? `PIC: ${resolvedPreviewPic}` : '',
                  'Private & Confidential',
                ]
                  .filter(Boolean)
                  .join(' · ');

                const resolvedBody = replaceLetterPlaceholdersInText(
                  letterBody,
                  placeholderContext
                );
                const previewPages = splitLetterBodyIntoPages(resolvedBody);
                const totalPreviewPages = previewPages.length;

                const renderPreviewLetterhead = () =>
                  includeLetterhead ? (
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
                  ) : (
                    <div className="h-20 border border-dashed border-slate-300 rounded bg-slate-50/70 flex items-center justify-center text-[11px] text-slate-400">
                      Pre-printed letterhead paper area (blank space reserved on Print / PDF)
                    </div>
                  );

                return previewPages.map((pageText, pageIdx) => (
                  <div
                    key={pageIdx}
                    className="w-full max-w-[760px] space-y-1.5"
                  >
                    {totalPreviewPages > 1 && (
                      <div className="flex items-center justify-between px-1 text-[10.5px] font-semibold text-slate-500">
                        <span>
                          Page {pageIdx + 1} of {totalPreviewPages}
                        </span>
                        <span className="text-teal-700 font-normal">
                          {pageIdx === 0
                            ? includeLetterhead
                              ? 'Page 1 · With Firm Letterhead'
                              : 'Page 1 · Pre-printed Paper Mode'
                            : 'Continuation · No Letterhead (Split at ---PAGE BREAK---)'}
                        </span>
                      </div>
                    )}

                    <div
                      className="bg-white border border-slate-300 shadow-sm w-full p-8 sm:p-10 text-slate-900 min-h-[760px] flex flex-col justify-between gap-6"
                      style={{ fontFamily: LETTER_CJK_FONT_STACK }}
                    >
                      <div className="space-y-5">
                        {pageIdx === 0 && (
                          <>
                            {renderPreviewLetterhead()}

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
                                <div className="flex justify-between gap-3">
                                  <span className="text-slate-500 font-medium whitespace-nowrap">Our Ref:</span>
                                  <span className="font-mono font-semibold text-right break-all">
                                    {referenceNo || '—'}
                                  </span>
                                </div>
                                <div className="flex justify-between gap-3">
                                  <span className="text-slate-500 font-medium">Date:</span>
                                  <span className="font-mono">{formatDateDDMMYYYY(letterDate)}</span>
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

                            <div
                              className="font-bold uppercase border-b border-slate-800 pb-1.5"
                              style={{
                                fontFamily: resolveLetterFontMeta(letterFontFamily).cssStack,
                                fontSize: `${letterFontSizePt + 0.3}pt`,
                              }}
                            >
                              RE:{' '}
                              {replaceLetterPlaceholdersInText(
                                letterSubject || '[Letter Subject]',
                                placeholderContext
                              )}
                            </div>
                          </>
                        )}

                        <FormattedLetterBodyPreview
                          text={pageText}
                          fontFamily={letterFontFamily}
                          fontSizePt={letterFontSizePt}
                          className="min-h-[220px]"
                        />
                      </div>

                      {includeLetterhead ? (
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
                              Page {pageIdx + 1} of {totalPreviewPages}
                            </span>
                          </div>
                        </div>
                      ) : (
                        <div className="pt-3 flex justify-between text-[10px] text-slate-400">
                          <span>Ref: {referenceNo || '—'}</span>
                          <span>
                            Page {pageIdx + 1} of {totalPreviewPages}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                ));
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
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-100"
            >
              <Printer className="w-3.5 h-3.5 text-slate-500" />
              Print
            </button>
            <button
              type="button"
              onClick={() => void exportFormalTaxLetterPdf(buildLetterPayload())}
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
                  title="Saves this generated letter to the Correspondence Register (does not modify saved templates)"
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-300 hover:bg-teal-100 rounded-md disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  {saving ? 'Saving...' : editing ? 'Save Letter Changes' : 'Save to Register'}
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSave(true)}
                  title="Saves this generated letter to the Correspondence Register and downloads the PDF (does not modify saved templates)"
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
    </div>
  );
};
