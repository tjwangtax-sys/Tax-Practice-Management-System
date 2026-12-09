import React, { useEffect, useMemo, useRef, useState } from 'react';
import { jsPDF } from 'jspdf';
import {
  X,
  Printer,
  Copy,
  Check,
  Mail,
  FileText,
  Download,
  Upload,
  Calendar,
  Search,
  AlertCircle,
  ImagePlus,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import {
  ClientRecord,
  Cp204Record,
  formatCurrencyRM,
  safeNum,
} from '../../types/tpms';
import { useAuth } from '../../context/AuthContext';
import { printHtml, triggerBlobDownload } from '../../lib/exportUtils';
import { showToast } from '../../lib/toast';
import { extractFyeMonth, extractYaYear } from '../../lib/deadlineUtils';
import {
  findClientRecordForRow,
  isCp204InScopeCorporateClient,
} from '../../lib/jobUtils';
import {
  buildCp204PlaceholderMap,
  buildCp204ReminderContext,
  buildCp204ReminderEmailText,
  cloneDefaultCp204TemplateConfig,
  computeCp204MonthlyTimelineTargets,
  CP204_REMINDER_TYPE_OPTIONS,
  CP204_TEMPLATE_PLACEHOLDERS,
  Cp204ReminderContext,
  Cp204ReminderTemplateConfig,
  Cp204ReminderType,
  DEFAULT_CP204_REMINDER_TEMPLATE_CONFIG,
  detectDefaultReminderType,
  formatIsoDateLong,
  getRevisionForMonth,
  interpolateCp204Template,
  isEffectiveRevisionStatus,
  parseAndValidateCp204TemplateConfig,
  resolveCp204ReminderDeadlines,
} from './cp204Utils';

export interface Cp204ReminderModalProps {
  open: boolean;
  mode: 'single' | 'monthly';
  singleRecord?: Cp204Record | null;
  cp204Records: Cp204Record[];
  clients: ClientRecord[];
  defaultDueMonth?: string;
  onClose: () => void;
}

interface MatchedReminderItem {
  key: string;
  record: Cp204Record;
  client: ClientRecord | null;
  reminderType: Cp204ReminderType;
  dueDate: string;
  pic: string;
  isCompleted: boolean;
}

function escapeHtml(val: unknown): string {
  const s = val === null || val === undefined ? '' : String(val);
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function getReminderTypeLabel(type: Cp204ReminderType): string {
  switch (type) {
    case 'initial':
      return 'Initial CP204';
    case 'rev6':
      return '6th Month CP204A';
    case 'rev9':
      return '9th Month CP204A';
    case 'rev11':
      return '11th Month CP204A';
  }
}

function getReminderTypeBadgeCls(type: Cp204ReminderType): string {
  switch (type) {
    case 'initial':
      return 'bg-teal-50 text-teal-800 border-teal-200';
    case 'rev6':
      return 'bg-sky-50 text-sky-800 border-sky-200';
    case 'rev9':
      return 'bg-indigo-50 text-indigo-800 border-indigo-200';
    case 'rev11':
      return 'bg-amber-50 text-amber-800 border-amber-200';
  }
}

const LETTERHEAD_STORAGE_KEY = 'tpms_wp_cp204_letterhead_data_url';
const TEMPLATE_CONFIG_STORAGE_KEY = 'tpms_wp_cp204_reminder_template_v1';

function loadStoredLetterhead(): string | null {
  try {
    const val = window.localStorage.getItem(LETTERHEAD_STORAGE_KEY);
    if (val && val.startsWith('data:image/')) return val;
    return null;
  } catch {
    return null;
  }
}

function saveStoredLetterhead(dataUrl: string): boolean {
  try {
    window.localStorage.setItem(LETTERHEAD_STORAGE_KEY, dataUrl);
    return true;
  } catch {
    return false;
  }
}

function clearStoredLetterhead(): void {
  try {
    window.localStorage.removeItem(LETTERHEAD_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

function loadStoredTemplateConfig(): {
  config: Cp204ReminderTemplateConfig;
  isCustom: boolean;
} {
  try {
    const raw = window.localStorage.getItem(TEMPLATE_CONFIG_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      const validated = parseAndValidateCp204TemplateConfig(parsed);
      if (validated.config) {
        return { config: validated.config, isCustom: true };
      }
    }
  } catch {
    // Fallback to built-in default template below
  }

  const fallback = cloneDefaultCp204TemplateConfig();
  const legacyLetterhead = loadStoredLetterhead();
  if (legacyLetterhead) {
    fallback.letterheadDataUrl = legacyLetterhead;
    return { config: fallback, isCustom: true };
  }
  return { config: fallback, isCustom: false };
}

function saveStoredTemplateConfig(config: Cp204ReminderTemplateConfig): boolean {
  try {
    window.localStorage.setItem(TEMPLATE_CONFIG_STORAGE_KEY, JSON.stringify(config));
    if (config.letterheadDataUrl) {
      saveStoredLetterhead(config.letterheadDataUrl);
    } else {
      clearStoredLetterhead();
    }
    return true;
  } catch {
    return false;
  }
}

function clearStoredTemplateConfig(): void {
  try {
    window.localStorage.removeItem(TEMPLATE_CONFIG_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
  clearStoredLetterhead();
}

function loadImageMetrics(dataUrl: string): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        resolve({ width: img.naturalWidth, height: img.naturalHeight });
      } else {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

function readAndNormalizeLetterheadFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.onload = () => {
      const rawDataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!rawDataUrl.startsWith('data:image/')) {
        reject(new Error('Unsupported image format. Please select a PNG, JPG, or WebP file.'));
        return;
      }
      const img = new Image();
      img.onerror = () => reject(new Error('Could not decode selected letterhead image.'));
      img.onload = () => {
        const maxWidth = 1800;
        const needsConvert = file.type === 'image/webp' || rawDataUrl.startsWith('data:image/webp');
        const needsResize = img.naturalWidth > maxWidth;
        if (!needsConvert && !needsResize && rawDataUrl.length < 1_800_000) {
          resolve(rawDataUrl);
          return;
        }
        const scale = needsResize ? maxWidth / img.naturalWidth : 1;
        const targetW = Math.max(1, Math.round(img.naturalWidth * scale));
        const targetH = Math.max(1, Math.round(img.naturalHeight * scale));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx2d = canvas.getContext('2d');
        if (!ctx2d) {
          resolve(rawDataUrl);
          return;
        }
        ctx2d.drawImage(img, 0, 0, targetW, targetH);
        const pngUrl = canvas.toDataURL('image/png');
        if (pngUrl.length < 2_400_000) {
          resolve(pngUrl);
          return;
        }
        // Fallback to high-quality JPEG if PNG is too large for localStorage
        ctx2d.fillStyle = '#ffffff';
        ctx2d.fillRect(0, 0, targetW, targetH);
        ctx2d.drawImage(img, 0, 0, targetW, targetH);
        resolve(canvas.toDataURL('image/jpeg', 0.9));
      };
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
  });
}

function getJsPdfImageFormat(dataUrl: string): 'PNG' | 'JPEG' | 'WEBP' {
  if (dataUrl.startsWith('data:image/jpeg') || dataUrl.startsWith('data:image/jpg')) return 'JPEG';
  if (dataUrl.startsWith('data:image/webp')) return 'WEBP';
  return 'PNG';
}

function sanitizePdfWinAnsi(text: string): string {
  return text
    .replace(/≥/g, '>=')
    .replace(/≤/g, '<=')
    .replace(/✓/g, 'tick')
    .replace(/•/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'");
}

/**
 * Renders a Unicode/Mandarin text line onto a crisp high-DPI offscreen canvas PNG so jsPDF
 * displays Mandarin characters cleanly without requiring a multi-megabyte embedded CJK font.
 */
function renderUnicodeTextToCanvasPng(
  text: string,
  maxWidthMm: number,
  fontSizePt = 8.4,
  colorHex = '#334155'
): { dataUrl: string; widthMm: number; heightMm: number } | null {
  try {
    const dpiScale = 3;
    const pxPerMm = 3.7795275591 * dpiScale;
    const maxWidthPx = Math.max(40, Math.floor(maxWidthMm * pxPerMm));
    const fontPx = Math.round(((fontSizePt * 25.4) / 72) * pxPerMm);
    const lineHeightPx = Math.round(fontPx * 1.42);
    const fontStack = `${fontPx}px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", "Heiti SC", "Hiragino Sans GB", sans-serif`;

    const measureCanvas = document.createElement('canvas');
    const mCtx = measureCanvas.getContext('2d');
    if (!mCtx) return null;
    mCtx.font = fontStack;

    // Character-level wrapping works cleanly for both Mandarin & mixed English tokens
    const lines: string[] = [];
    let current = '';
    for (const ch of Array.from(text)) {
      const next = current + ch;
      if (current && mCtx.measureText(next).width > maxWidthPx) {
        lines.push(current);
        current = ch === ' ' ? '' : ch;
      } else {
        current = next;
      }
    }
    if (current) lines.push(current);
    if (lines.length === 0) return null;

    const canvas = document.createElement('canvas');
    canvas.width = maxWidthPx;
    canvas.height = Math.max(lineHeightPx, lines.length * lineHeightPx + Math.round(fontPx * 0.25));
    const ctx2d = canvas.getContext('2d');
    if (!ctx2d) return null;

    ctx2d.font = fontStack;
    ctx2d.fillStyle = colorHex;
    ctx2d.textBaseline = 'top';
    lines.forEach((line, idx) => {
      ctx2d.fillText(line, 0, idx * lineHeightPx);
    });

    return {
      dataUrl: canvas.toDataURL('image/png'),
      widthMm: canvas.width / pxPerMm,
      heightMm: canvas.height / pxPerMm,
    };
  } catch {
    return null;
  }
}

interface ResolvedSignBackOption {
  en: string;
  zh?: string;
  highlight?: boolean;
}

interface ResolvedReminderContent {
  coverTitle: string;
  salutation: string;
  paragraphs: string[];
  bulletPoints: string[];
  penaltyTitle: string;
  penaltyText: string;
  closingSalutation: string;
  firmSignoff: string;
  picSignoff: string;
  enclosureNote: string;
  signBackToFirm: string;
  signBackToSub: string;
  signBackSubjectLines: string[];
  signBackIntro: string;
  signBackOptions: ResolvedSignBackOption[];
  signBackFooterTitle: string;
  signBackFooterNote: string;
  signBackFooterNoteZh: string;
  signBackOnBehalf: string;
  signBackSignatureCaption: string;
}

function resolveReminderContent(
  ctx: Cp204ReminderContext,
  templateConfig: Cp204ReminderTemplateConfig
): ResolvedReminderContent {
  const vars = buildCp204PlaceholderMap(ctx);
  const tpl =
    templateConfig.templates?.[ctx.reminderType] ||
    DEFAULT_CP204_REMINDER_TEMPLATE_CONFIG.templates[ctx.reminderType];
  const interp = (s?: string) => interpolateCp204Template(s || '', vars);

  return {
    coverTitle: interp(tpl.coverTitle),
    salutation: interp(tpl.salutation),
    paragraphs: (tpl.paragraphs || []).map((p) => interp(p)).filter((p) => p.trim().length > 0),
    bulletPoints: (tpl.bulletPoints || []).map((b) => interp(b)).filter((b) => b.trim().length > 0),
    penaltyTitle: interp(tpl.penaltyTitle),
    penaltyText: interp(tpl.penaltyText),
    closingSalutation: interp(tpl.closingSalutation),
    firmSignoff: interp(tpl.firmSignoff),
    picSignoff: interp(tpl.picSignoff),
    enclosureNote: interp(tpl.enclosureNote),
    signBackToFirm: interp(tpl.signBackToFirm),
    signBackToSub: interp(tpl.signBackToSub),
    signBackSubjectLines: (tpl.signBackSubjectLines || [])
      .map((l) => interp(l))
      .filter((l) => l.trim().length > 0),
    signBackIntro: interp(tpl.signBackIntro),
    signBackOptions: (tpl.signBackOptions || []).map((opt) => ({
      en: interp(opt.en),
      zh: opt.zh ? interp(opt.zh) : undefined,
      highlight: Boolean(opt.highlight),
    })),
    signBackFooterTitle: interp(tpl.signBackFooterTitle),
    signBackFooterNote: interp(tpl.signBackFooterNote),
    signBackFooterNoteZh: tpl.signBackFooterNoteZh ? interp(tpl.signBackFooterNoteZh) : '',
    signBackOnBehalf: interp(tpl.signBackOnBehalf),
    signBackSignatureCaption: interp(tpl.signBackSignatureCaption),
  };
}

function buildSignBackPageHtml(
  ctx: Cp204ReminderContext,
  resolved: ResolvedReminderContent,
  isLast: boolean
): string {
  const replyByLong = formatIsoDateLong(ctx.replyDeadlineIso);

  const subjectHtml = `
    <div class="sb-subject">
      ${resolved.signBackSubjectLines.map((line) => `<div>${escapeHtml(line)}</div>`).join('')}
    </div>
  `;

  const optionsHtml = `
    <div class="sb-intro">${escapeHtml(resolved.signBackIntro)}</div>
    <div class="sb-options">
      ${resolved.signBackOptions
        .map(
          (opt) => `
        <div class="sb-option${opt.highlight ? ' sb-option-active' : ''}">
          <div class="sb-box">&#9744;</div>
          <div class="sb-opt-text">
            <div class="sb-en">${escapeHtml(opt.en)}</div>
            ${opt.zh ? `<div class="sb-zh">${escapeHtml(opt.zh)}</div>` : ''}
          </div>
        </div>
      `
        )
        .join('')}
    </div>
  `;

  const penaltyZhHtml = resolved.signBackFooterNoteZh
    ? `<div class="sb-zh" style="margin-top:4px;color:#92400e;">${escapeHtml(
        resolved.signBackFooterNoteZh
      )}</div>`
    : '';

  return `
    <div class="signback-page${isLast ? '' : ' page-break'}">
      <div class="sb-top-row">
        <div>
          <div class="sb-to-label">To:</div>
          <div class="sb-firm">${escapeHtml(resolved.signBackToFirm)}</div>
          ${
            resolved.signBackToSub
              ? `<div class="sb-firm-sub">${escapeHtml(resolved.signBackToSub)}</div>`
              : ''
          }
        </div>
        <div class="sb-ref-box">
          <div><strong>Your Ref:</strong> <span class="mono">${escapeHtml(ctx.ourRef)}</span></div>
          <div><strong>Reply By:</strong> ${escapeHtml(replyByLong)}</div>
        </div>
      </div>

      <table class="summary-table" style="margin-bottom:12px;">
        <tbody>
          <tr>
            <td class="lbl">Client Name &amp; SSM No.</td>
            <td class="val"><strong>${escapeHtml(ctx.clientName)}</strong> (${escapeHtml(ctx.ssmNo)})</td>
          </tr>
          <tr>
            <td class="lbl">Income Tax File No.</td>
            <td class="val mono"><strong>${escapeHtml(ctx.tinNo)}</strong></td>
          </tr>
        </tbody>
      </table>

      ${subjectHtml}
      ${optionsHtml}

      ${
        resolved.signBackFooterTitle || resolved.signBackFooterNote
          ? `
      <div class="penalty-box" style="margin-top:12px;">
        ${
          resolved.signBackFooterTitle
            ? `<div class="penalty-title">${escapeHtml(resolved.signBackFooterTitle)}</div>`
            : ''
        }
        ${resolved.signBackFooterNote ? `<div>${escapeHtml(resolved.signBackFooterNote)}</div>` : ''}
        ${penaltyZhHtml}
      </div>
      `
          : ''
      }

      <div class="sb-sig-block">
        <div class="sb-on-behalf">${escapeHtml(resolved.signBackOnBehalf)}</div>
        <div class="sb-company-name">${escapeHtml(ctx.clientName.toUpperCase())} (${escapeHtml(
          ctx.ssmNo
        )})</div>

        <div class="sb-sig-area">
          <div class="sb-auth-line"></div>
          <div class="sig-cap">${escapeHtml(resolved.signBackSignatureCaption)}</div>
        </div>

        <div class="sb-field-rows">
          <div class="sb-field-row">
            <span class="sb-field-lbl">Name</span>
            <span class="sb-field-colon">:</span>
            <span class="sb-field-line"></span>
          </div>
          <div class="sb-field-row">
            <span class="sb-field-lbl">Contact No.</span>
            <span class="sb-field-colon">:</span>
            <span class="sb-field-line"></span>
          </div>
          <div class="sb-field-row">
            <span class="sb-field-lbl">Date</span>
            <span class="sb-field-colon">:</span>
            <span class="sb-field-line"></span>
          </div>
        </div>
      </div>
    </div>
  `;
}

function buildLetterFragmentHtml(
  ctx: Cp204ReminderContext,
  templateConfig: Cp204ReminderTemplateConfig,
  isLast: boolean
): string {
  const resolved = resolveReminderContent(ctx, templateConfig);
  const letterheadDataUrl = templateConfig.letterheadDataUrl || null;
  const isInitial = ctx.reminderType === 'initial';
  const revTitle =
    ctx.reminderType === 'rev6'
      ? '6th Month'
      : ctx.reminderType === 'rev9'
      ? '9th Month'
      : '11th Month';

  const basisRange = `${formatIsoDateLong(ctx.basisPeriodStart)} to ${formatIsoDateLong(
    ctx.basisPeriodEnd
  )}`;
  const activeDueLong = formatIsoDateLong(ctx.activeDueDate);
  const letterDateLong = formatIsoDateLong(ctx.letterDateIso);
  const accountsRange = `${formatIsoDateLong(ctx.accountsPeriodStart)} to ${formatIsoDateLong(
    ctx.accountsPeriodEnd
  )}`;

  const addressHtml = ctx.clientAddress
    ? `<div class="addr-text">${escapeHtml(ctx.clientAddress).replace(/\n/g, '<br/>')}</div>`
    : '';

  const detailRowsHtml = isInitial
    ? `
      <tr>
        <td class="lbl">Year of Assessment (YA)</td>
        <td class="val"><strong>YA ${escapeHtml(ctx.ya)}</strong></td>
      </tr>
      <tr>
        <td class="lbl">Basis Period</td>
        <td class="val">${escapeHtml(basisRange)}</td>
      </tr>
      <tr>
        <td class="lbl">Statutory CP204 Submission Deadline</td>
        <td class="val"><strong style="color:#991b1b;">${escapeHtml(activeDueLong)}</strong> (at least 30 days prior to commencement of basis period)</td>
      </tr>
      <tr>
        <td class="lbl">Prior YA (${escapeHtml(ctx.priorYa)}) Estimate / Revised Estimate</td>
        <td class="val mono">${
          ctx.priorYaEstimate !== null
            ? escapeHtml(formatCurrencyRM(ctx.priorYaEstimate))
            : 'N/A (No prior YA CP204 record)'
        }</td>
      </tr>
      <tr>
        <td class="lbl">Minimum 85% Statutory Threshold (s.107C(3))</td>
        <td class="val mono"><strong>${
          ctx.priorYaMinimum85 !== null
            ? escapeHtml(formatCurrencyRM(ctx.priorYaMinimum85))
            : 'Subject to SME exemption / prior YA assessment'
        }</strong></td>
      </tr>
      ${
        ctx.originalEstimatedTax > 0
          ? `<tr>
        <td class="lbl">Draft / Recorded Initial Estimate (YA ${escapeHtml(ctx.ya)})</td>
        <td class="val mono">${escapeHtml(formatCurrencyRM(ctx.originalEstimatedTax))}</td>
      </tr>`
          : ''
      }
    `
    : `
      <tr>
        <td class="lbl">Year of Assessment (YA)</td>
        <td class="val"><strong>YA ${escapeHtml(ctx.ya)}</strong></td>
      </tr>
      <tr>
        <td class="lbl">Basis Period</td>
        <td class="val">${escapeHtml(basisRange)}</td>
      </tr>
      <tr>
        <td class="lbl">Current Effective Tax Estimate (YA ${escapeHtml(ctx.ya)})</td>
        <td class="val mono"><strong>${escapeHtml(formatCurrencyRM(ctx.currentEstimatedTax))}</strong> (Initial CP204: ${escapeHtml(
        formatCurrencyRM(ctx.originalEstimatedTax)
      )})</td>
      </tr>
      <tr>
        <td class="lbl">Statutory CP204A Revision Deadlines</td>
        <td class="val">
          <span class="${ctx.reminderType === 'rev6' ? 'hl-due' : ''}">6th Month: ${escapeHtml(
        formatIsoDateLong(ctx.rev6DueDate)
      )}</span> &nbsp;|&nbsp;
          <span class="${ctx.reminderType === 'rev9' ? 'hl-due' : ''}">9th Month: ${escapeHtml(
        formatIsoDateLong(ctx.rev9DueDate)
      )}</span> &nbsp;|&nbsp;
          <span class="${ctx.reminderType === 'rev11' ? 'hl-due' : ''}">11th Month: ${escapeHtml(
        formatIsoDateLong(ctx.rev11DueDate)
      )}</span>
        </td>
      </tr>
      <tr>
        <td class="lbl">Active ${escapeHtml(revTitle)} Revision Deadline</td>
        <td class="val"><strong style="color:#991b1b;">${escapeHtml(activeDueLong)}</strong></td>
      </tr>
      <tr>
        <td class="lbl">Required P&amp;L &amp; Fixed Asset Period</td>
        <td class="val"><strong>${escapeHtml(accountsRange)}</strong> (${ctx.accountsMonthsCount} months actual management accounts, Fixed Asset additions/disposals schedule &amp; projected results to ${escapeHtml(
        formatIsoDateLong(ctx.basisPeriodEnd)
      )})</td>
      </tr>
    `;

  const bodyParagraphsHtml = `
    ${resolved.paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('')}
    ${
      resolved.bulletPoints.length > 0
        ? `<ul class="doc-list">${resolved.bulletPoints
            .map((b) => `<li>${escapeHtml(b)}</li>`)
            .join('')}</ul>`
        : ''
    }
  `;

  const letterheadHtml = letterheadDataUrl
    ? `
      <div class="letterhead-img-wrap">
        <img src="${escapeHtml(letterheadDataUrl)}" alt="Wang &amp; Partners PLT Letterhead" class="letterhead-img" />
      </div>
    `
    : `
      <div class="letterhead">
        <div class="lh-left">
          <div class="firm-name">WANG &amp; PARTNERS PLT</div>
          <div class="firm-sub">Chartered Accountants &bull; Licensed Tax Agents &bull; Tax Advisory &amp; Compliance</div>
        </div>
        <div class="lh-right">
          <div>TAX COMPLIANCE DIVISION</div>
          <div>Malaysia Income Tax Practice</div>
        </div>
      </div>
    `;

  const coveringLetterHtml = `
    <div class="letter-page page-break">
      ${letterheadHtml}

      <div class="meta-grid">
        <div><strong>Our Ref:</strong> <span class="mono">${escapeHtml(ctx.ourRef)}</span></div>
        <div style="text-align:right;"><strong>Date:</strong> ${escapeHtml(letterDateLong)}</div>
      </div>

      <div class="delivery-tag">PRIVATE &amp; CONFIDENTIAL &nbsp;|&nbsp; BY EMAIL${
        ctx.clientEmail ? `: ${escapeHtml(ctx.clientEmail)}` : ''
      }</div>

      <div class="recipient-box">
        <div>The Board of Directors</div>
        <div class="client-title">${escapeHtml(ctx.clientName)}</div>
        ${addressHtml}
        <div class="client-ids">
          <span><strong>SSM / Company No.:</strong> ${escapeHtml(ctx.ssmNo)}</span>
          &nbsp;&nbsp;|&nbsp;&nbsp;
          <span><strong>Income Tax File No. (TIN):</strong> ${escapeHtml(ctx.tinNo)}</span>
        </div>
      </div>

      <div class="salutation">${escapeHtml(resolved.salutation)}</div>

      <div class="subject-line">
        ${escapeHtml(resolved.coverTitle)}
      </div>

      <table class="summary-table">
        <tbody>
          ${detailRowsHtml}
        </tbody>
      </table>

      <div class="body-copy">
        ${bodyParagraphsHtml}
      </div>

      ${
        resolved.penaltyTitle || resolved.penaltyText
          ? `
      <div class="penalty-box">
        ${resolved.penaltyTitle ? `<div class="penalty-title">${escapeHtml(resolved.penaltyTitle)}</div>` : ''}
        ${resolved.penaltyText ? `<div>${escapeHtml(resolved.penaltyText)}</div>` : ''}
      </div>
      `
          : ''
      }

      <div class="signoff-block">
        <div>${escapeHtml(resolved.closingSalutation)}</div>
        <div class="firm-sign">${escapeHtml(resolved.firmSignoff)}</div>
        <div class="pic-sign">${escapeHtml(resolved.picSignoff)}</div>
        ${
          resolved.enclosureNote
            ? `<div class="computer-note">${escapeHtml(resolved.enclosureNote)}</div>`
            : ''
        }
      </div>
    </div>
  `;

  return `${coveringLetterHtml}\n${buildSignBackPageHtml(ctx, resolved, isLast)}`;
}

function buildPrintableLettersDocument(
  contexts: Cp204ReminderContext[],
  templateConfig: Cp204ReminderTemplateConfig
): string {
  const title =
    contexts.length === 1
      ? `${contexts[0].clientName} — ${getReminderTypeLabel(contexts[0].reminderType)} Reminder (YA ${contexts[0].ya})`
      : `Wang & Partners PLT — CP204 Monthly Reminder Letters (${contexts.length})`;

  const bodyHtml = contexts
    .map((ctx, idx) =>
      buildLetterFragmentHtml(ctx, templateConfig, idx === contexts.length - 1)
    )
    .join('\n');

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    @page { size: A4 portrait; margin: 14mm 15mm; }
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
      color: #0f172a;
      margin: 0;
      padding: 0;
      font-size: 10.5px;
      line-height: 1.45;
    }
    .letter-page {
      width: 100%;
    }
    .page-break {
      page-break-after: always;
      break-after: page;
    }
    .letterhead-img-wrap {
      margin-bottom: 10px;
      padding-bottom: 6px;
      border-bottom: 1.5px solid #cbd5e1;
    }
    .letterhead-img {
      display: block;
      max-width: 100%;
      max-height: 36mm;
      width: auto;
      height: auto;
      object-fit: contain;
    }
    .letterhead {
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      border-bottom: 2.5px solid #0f766e;
      padding-bottom: 8px;
      margin-bottom: 12px;
    }
    .firm-name {
      font-size: 16px;
      font-weight: 800;
      letter-spacing: 0.04em;
      color: #0f172a;
    }
    .firm-sub {
      font-size: 9px;
      color: #475569;
      margin-top: 2px;
    }
    .lh-right {
      text-align: right;
      font-size: 8.5px;
      color: #0f766e;
      font-weight: 600;
    }
    .meta-grid {
      display: flex;
      justify-content: space-between;
      font-size: 10px;
      margin-bottom: 6px;
    }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
    .delivery-tag {
      font-size: 9px;
      font-weight: 700;
      color: #334155;
      letter-spacing: 0.03em;
      margin-bottom: 10px;
    }
    .recipient-box {
      margin-bottom: 12px;
    }
    .client-title {
      font-size: 12px;
      font-weight: 700;
      text-transform: uppercase;
      margin-top: 2px;
    }
    .addr-text {
      font-size: 9.5px;
      color: #334155;
      margin-top: 2px;
    }
    .client-ids {
      margin-top: 4px;
      font-size: 9.5px;
      color: #1e293b;
    }
    .salutation {
      margin-bottom: 8px;
    }
    .subject-line {
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      border-bottom: 1px solid #cbd5e1;
      padding-bottom: 5px;
      margin-bottom: 10px;
      color: #0f172a;
    }
    table.summary-table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 11px;
      font-size: 9.8px;
    }
    table.summary-table td {
      padding: 5px 8px;
      border: 1px solid #cbd5e1;
      vertical-align: top;
    }
    table.summary-table td.lbl {
      width: 38%;
      background: #f8fafc;
      font-weight: 600;
      color: #334155;
    }
    table.summary-table td.val {
      width: 62%;
      color: #0f172a;
    }
    .hl-due {
      font-weight: 700;
      color: #0f766e;
      text-decoration: underline;
    }
    .body-copy p {
      margin: 0 0 8px 0;
      text-align: justify;
    }
    .doc-list {
      margin: 4px 0 9px 18px;
      padding: 0;
    }
    .doc-list li {
      margin-bottom: 4px;
    }
    .penalty-box {
      background: #fffbeb;
      border: 1px solid #f59e0b;
      border-left: 3.5px solid #d97706;
      border-radius: 4px;
      padding: 8px 10px;
      margin: 10px 0 12px 0;
      font-size: 9.5px;
      color: #78350f;
    }
    .penalty-title {
      font-weight: 700;
      margin-bottom: 3px;
      color: #92400e;
    }
    .signoff-block {
      margin-top: 12px;
      margin-bottom: 14px;
    }
    .firm-sign {
      font-weight: 700;
      margin-top: 6px;
    }
    .pic-sign {
      margin-top: 4px;
      color: #334155;
    }
    .computer-note {
      margin-top: 4px;
      font-size: 8.5px;
      color: #64748b;
      font-style: italic;
    }
    .reply-slip {
      border: 1px dashed #94a3b8;
      background: #f8fafc;
      border-radius: 4px;
      padding: 10px 12px;
      page-break-inside: avoid;
    }
    .slip-title {
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.03em;
      color: #0f172a;
      margin-bottom: 3px;
    }
    .slip-meta {
      font-size: 9px;
      color: #475569;
      margin-bottom: 8px;
    }
    .slip-line {
      font-size: 10px;
      margin-bottom: 18px;
    }
    .sig-grid {
      display: grid;
      grid-template-columns: 1.5fr 1.2fr 0.8fr;
      gap: 16px;
      margin-top: 14px;
    }
    .sig-line {
      border-bottom: 1px solid #334155;
      height: 20px;
      margin-bottom: 3px;
    }
    .sig-cap {
      font-size: 8.5px;
      color: #475569;
    }
    .signback-page {
      width: 100%;
      padding-top: 2px;
    }
    .sb-top-row {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #0f172a;
      padding-bottom: 8px;
      margin-bottom: 12px;
    }
    .sb-to-label {
      font-size: 9.5px;
      color: #475569;
      font-weight: 600;
    }
    .sb-firm {
      font-size: 14px;
      font-weight: 800;
      letter-spacing: 0.03em;
      color: #0f172a;
    }
    .sb-firm-sub {
      font-size: 9px;
      color: #0f766e;
      font-weight: 600;
    }
    .sb-ref-box {
      text-align: right;
      font-size: 9.5px;
      color: #1e293b;
      line-height: 1.5;
    }
    .sb-subject {
      font-size: 11px;
      font-weight: 700;
      color: #0f172a;
      border-bottom: 1.5px solid #334155;
      padding-bottom: 6px;
      margin-bottom: 10px;
      line-height: 1.45;
    }
    .sb-intro {
      font-size: 10px;
      color: #1e293b;
      margin-bottom: 10px;
    }
    .sb-options {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .sb-option {
      display: flex;
      align-items: flex-start;
      gap: 8px;
      padding: 8px 10px;
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      background: #ffffff;
    }
    .sb-option-active {
      border-color: #0f766e;
      background: #f0fdfa;
    }
    .sb-box {
      font-size: 14px;
      line-height: 1.1;
      color: #0f172a;
      flex-shrink: 0;
    }
    .sb-opt-text {
      flex: 1;
    }
    .sb-en {
      font-size: 9.8px;
      color: #0f172a;
      line-height: 1.45;
    }
    .sb-zh {
      font-size: 9.2px;
      color: #334155;
      margin-top: 2px;
      line-height: 1.4;
    }
    .sb-sig-block {
      margin-top: 16px;
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      padding: 12px 14px;
      background: #f8fafc;
      page-break-inside: avoid;
    }
    .sb-on-behalf {
      font-size: 10px;
      color: #334155;
    }
    .sb-company-name {
      font-size: 10.5px;
      font-weight: 700;
      color: #0f172a;
      margin-top: 2px;
    }
    .sb-sig-area {
      margin-top: 26px;
      max-width: 260px;
    }
    .sb-auth-line {
      border-bottom: 1px solid #0f172a;
      height: 18px;
      margin-bottom: 3px;
    }
    .sb-field-rows {
      margin-top: 14px;
      display: flex;
      flex-direction: column;
      gap: 9px;
      max-width: 380px;
    }
    .sb-field-row {
      display: flex;
      align-items: flex-end;
      font-size: 9.8px;
      color: #1e293b;
    }
    .sb-field-lbl {
      width: 78px;
      font-weight: 600;
    }
    .sb-field-colon {
      width: 12px;
    }
    .sb-field-line {
      flex: 1;
      border-bottom: 1px solid #475569;
      height: 14px;
    }
  </style>
</head>
<body>
  ${bodyHtml}
</body>
</html>`;
}

async function downloadReminderLetterPdf(
  ctx: Cp204ReminderContext,
  templateConfig: Cp204ReminderTemplateConfig
): Promise<void> {
  try {
    const resolved = resolveReminderContent(ctx, templateConfig);
    const letterheadDataUrl = templateConfig.letterheadDataUrl || null;
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pageW = 210;
    const marginX = 16;
    const contentW = pageW - marginX * 2;
    let y = 14;

    const isInitial = ctx.reminderType === 'initial';
    const revTitle =
      ctx.reminderType === 'rev6'
        ? '6th Month'
        : ctx.reminderType === 'rev9'
        ? '9th Month'
        : '11th Month';
    const basisRange = `${formatIsoDateLong(ctx.basisPeriodStart)} to ${formatIsoDateLong(
      ctx.basisPeriodEnd
    )}`;
    const activeDueLong = formatIsoDateLong(ctx.activeDueDate);
    const replyByLong = formatIsoDateLong(ctx.replyDeadlineIso);
    const fyeLong = formatIsoDateLong(ctx.basisPeriodEnd);
    const accountsRange = `${formatIsoDateLong(ctx.accountsPeriodStart)} to ${formatIsoDateLong(
      ctx.accountsPeriodEnd
    )}`;

    const ensurePageSpace = (neededMm: number) => {
      if (y + neededMm > 282) {
        doc.addPage();
        y = 16;
      }
    };

    // =========================================================================
    // PAGE 1 — COVERING LETTER
    // =========================================================================
    let renderedImageLetterhead = false;
    if (letterheadDataUrl) {
      const metrics = await loadImageMetrics(letterheadDataUrl);
      if (metrics) {
        const maxH = 34;
        let drawW = contentW;
        let drawH = (contentW * metrics.height) / metrics.width;
        if (drawH > maxH) {
          drawH = maxH;
          drawW = (drawH * metrics.width) / metrics.height;
        }
        doc.addImage(
          letterheadDataUrl,
          getJsPdfImageFormat(letterheadDataUrl),
          marginX,
          y,
          drawW,
          drawH
        );
        y += drawH + 3;
        doc.setDrawColor(203, 213, 225);
        doc.setLineWidth(0.35);
        doc.line(marginX, y, pageW - marginX, y);
        y += 6;
        renderedImageLetterhead = true;
      }
    }

    if (!renderedImageLetterhead) {
      y = 16;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(15);
      doc.setTextColor(15, 23, 42);
      doc.text('WANG & PARTNERS PLT', marginX, y);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(15, 118, 110);
      doc.text('TAX COMPLIANCE DIVISION', pageW - marginX, y, { align: 'right' });

      y += 4.5;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(71, 85, 105);
      doc.text('Chartered Accountants  |  Licensed Tax Agents  |  Tax Advisory & Compliance', marginX, y);
      y += 3;

      doc.setDrawColor(15, 118, 110);
      doc.setLineWidth(0.7);
      doc.line(marginX, y, pageW - marginX, y);
      y += 6.5;
    }

    // Ref & Date
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.text(`Our Ref: ${ctx.ourRef}`, marginX, y);
    doc.setFont('helvetica', 'normal');
    doc.text(`Date: ${formatIsoDateLong(ctx.letterDateIso)}`, pageW - marginX, y, {
      align: 'right',
    });
    y += 5;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(51, 65, 85);
    doc.text(
      `PRIVATE & CONFIDENTIAL  |  BY EMAIL${ctx.clientEmail ? `: ${ctx.clientEmail}` : ''}`,
      marginX,
      y
    );
    y += 6.5;

    // Recipient
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text('The Board of Directors', marginX, y);
    y += 4.8;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.text(ctx.clientName.toUpperCase(), marginX, y);
    y += 4.6;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    if (ctx.clientAddress) {
      const addrLines = doc.splitTextToSize(ctx.clientAddress, contentW) as string[];
      doc.text(addrLines, marginX, y);
      y += addrLines.length * 4 + 1;
    }
    doc.text(`SSM / Company No.: ${ctx.ssmNo}    |    Income Tax File No. (TIN): ${ctx.tinNo}`, marginX, y);
    y += 7;

    doc.text(sanitizePdfWinAnsi(resolved.salutation || 'Dear Sir / Madam,'), marginX, y);
    y += 6;

    // Subject
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    const subjLines = doc.splitTextToSize(sanitizePdfWinAnsi(resolved.coverTitle), contentW) as string[];
    doc.text(subjLines, marginX, y);
    y += subjLines.length * 4.5 + 1;
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.3);
    doc.line(marginX, y, pageW - marginX, y);
    y += 5;

    // Summary Table
    const rows: Array<[string, string]> = isInitial
      ? [
          ['Year of Assessment (YA)', `YA ${ctx.ya}`],
          ['Basis Period', basisRange],
          ['Statutory CP204 Deadline', `${activeDueLong} (30 days before basis period)`],
          [
            `Prior YA (${ctx.priorYa}) Estimate`,
            ctx.priorYaEstimate !== null
              ? formatCurrencyRM(ctx.priorYaEstimate)
              : 'N/A (No prior YA record)',
          ],
          [
            'Minimum 85% Threshold (s.107C(3))',
            ctx.priorYaMinimum85 !== null
              ? formatCurrencyRM(ctx.priorYaMinimum85)
              : 'Subject to SME exemption / prior YA assessment',
          ],
        ]
      : [
          ['Year of Assessment (YA)', `YA ${ctx.ya}`],
          ['Basis Period', basisRange],
          [
            'Current Effective Estimate',
            `${formatCurrencyRM(ctx.currentEstimatedTax)} (Initial: ${formatCurrencyRM(
              ctx.originalEstimatedTax
            )})`,
          ],
          [
            'CP204A Deadlines',
            `6th: ${formatIsoDateLong(ctx.rev6DueDate)}  |  9th: ${formatIsoDateLong(
              ctx.rev9DueDate
            )}  |  11th: ${formatIsoDateLong(ctx.rev11DueDate)}`,
          ],
          [`Active ${revTitle} Deadline`, activeDueLong],
          [
            'Required P&L & Fixed Asset Period',
            `${accountsRange} (${ctx.accountsMonthsCount} months actual + projection to ${fyeLong})`,
          ],
        ];

    const col1W = 64;
    const col2W = contentW - col1W;
    doc.setFontSize(8.8);
    for (const [label, val] of rows) {
      const lLines = doc.splitTextToSize(label, col1W - 4) as string[];
      const vLines = doc.splitTextToSize(val, col2W - 4) as string[];
      const rowH = Math.max(lLines.length, vLines.length) * 4.2 + 3.2;

      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(203, 213, 225);
      doc.rect(marginX, y, col1W, rowH, 'FD');
      doc.rect(marginX + col1W, y, col2W, rowH, 'S');

      doc.setFont('helvetica', 'bold');
      doc.setTextColor(51, 65, 85);
      doc.text(lLines, marginX + 2, y + 4.2);

      doc.setFont('helvetica', 'normal');
      doc.setTextColor(15, 23, 42);
      doc.text(vLines, marginX + col1W + 2, y + 4.2);
      y += rowH;
    }

    y += 5;

    // Body paragraphs & optional bullet points from active template
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.2);
    doc.setTextColor(15, 23, 42);
    for (const p of resolved.paragraphs) {
      const lines = doc.splitTextToSize(sanitizePdfWinAnsi(p), contentW) as string[];
      ensurePageSpace(lines.length * 4.3 + 3);
      doc.text(lines, marginX, y);
      y += lines.length * 4.3 + 2.5;
    }

    if (resolved.bulletPoints.length > 0) {
      doc.setFontSize(9);
      for (const b of resolved.bulletPoints) {
        const bLines = doc.splitTextToSize(`- ${sanitizePdfWinAnsi(b)}`, contentW - 5) as string[];
        ensurePageSpace(bLines.length * 4.2 + 2);
        doc.text(bLines, marginX + 4, y);
        y += bLines.length * 4.2 + 1.5;
      }
      y += 2;
    }

    // Statutory Penalty Clause Box
    if (resolved.penaltyTitle || resolved.penaltyText) {
      const penTitleLines = resolved.penaltyTitle
        ? (doc.splitTextToSize(sanitizePdfWinAnsi(resolved.penaltyTitle), contentW - 8) as string[])
        : [];
      const penLines = resolved.penaltyText
        ? (doc.splitTextToSize(sanitizePdfWinAnsi(resolved.penaltyText), contentW - 8) as string[])
        : [];
      const penBoxH =
        Math.max(1, penTitleLines.length) * 4.1 + penLines.length * 4.0 + 6.5;
      ensurePageSpace(penBoxH + 5);
      doc.setFillColor(255, 251, 235);
      doc.setDrawColor(217, 119, 6);
      doc.setLineWidth(0.35);
      doc.rect(marginX, y, contentW, penBoxH, 'FD');

      let py = y + 4.8;
      if (penTitleLines.length > 0) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.6);
        doc.setTextColor(146, 64, 14);
        doc.text(penTitleLines, marginX + 4, py);
        py += penTitleLines.length * 4.1 + 0.8;
      }
      if (penLines.length > 0) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(120, 53, 15);
        doc.text(penLines, marginX + 4, py);
      }
      y += penBoxH + 6.5;
    }

    // Firm Sign-off
    ensurePageSpace(24);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.2);
    doc.setTextColor(15, 23, 42);
    doc.text(sanitizePdfWinAnsi(resolved.closingSalutation), marginX, y);
    y += 5.5;
    doc.setFont('helvetica', 'bold');
    doc.text(sanitizePdfWinAnsi(resolved.firmSignoff), marginX, y);
    y += 4.8;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.8);
    doc.setTextColor(51, 65, 85);
    doc.text(sanitizePdfWinAnsi(resolved.picSignoff), marginX, y);
    if (resolved.enclosureNote) {
      y += 5.2;
      doc.setFontSize(8);
      doc.setTextColor(100, 116, 139);
      const enclLines = doc.splitTextToSize(
        sanitizePdfWinAnsi(resolved.enclosureNote),
        contentW
      ) as string[];
      doc.text(enclLines, marginX, y);
    }

    // =========================================================================
    // PAGE 2 — CLIENT SIGN-BACK / CONFIRMATION SHEET
    // =========================================================================
    doc.addPage();
    y = 16;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(71, 85, 105);
    doc.text('To:', marginX, y);
    doc.setFontSize(13);
    doc.setTextColor(15, 23, 42);
    doc.text(sanitizePdfWinAnsi(resolved.signBackToFirm), marginX, y + 5.5);
    if (resolved.signBackToSub) {
      doc.setFontSize(8.5);
      doc.setTextColor(15, 118, 110);
      doc.text(sanitizePdfWinAnsi(resolved.signBackToSub), marginX, y + 9.8);
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(15, 23, 42);
    doc.text(`Your Ref: ${ctx.ourRef}`, pageW - marginX, y + 3, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(71, 85, 105);
    doc.text(`Reply By: ${replyByLong}`, pageW - marginX, y + 8, { align: 'right' });

    y += 12.5;
    doc.setDrawColor(15, 23, 42);
    doc.setLineWidth(0.6);
    doc.line(marginX, y, pageW - marginX, y);
    y += 5.5;

    // Client Particulars Box
    const sbParticulars: Array<[string, string]> = [
      ['Client Name & SSM No.', `${ctx.clientName} (${ctx.ssmNo})`],
      ['Income Tax File No.', ctx.tinNo],
    ];
    doc.setFontSize(8.8);
    for (const [lbl, val] of sbParticulars) {
      const vLines = doc.splitTextToSize(val, col2W - 4) as string[];
      const rowH = Math.max(1, vLines.length) * 4.2 + 3.2;
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.3);
      doc.rect(marginX, y, col1W, rowH, 'FD');
      doc.rect(marginX + col1W, y, col2W, rowH, 'S');
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(51, 65, 85);
      doc.text(lbl, marginX + 2, y + 4.4);
      doc.setTextColor(15, 23, 42);
      doc.text(vLines, marginX + col1W + 2, y + 4.4);
      y += rowH;
    }

    y += 6;

    // Sign-Back Subject Heading
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    resolved.signBackSubjectLines.forEach((line, idx) => {
      const sLines = doc.splitTextToSize(sanitizePdfWinAnsi(line), contentW) as string[];
      doc.text(sLines, marginX, y);
      y += sLines.length * 4.5 + (idx === resolved.signBackSubjectLines.length - 1 ? 1.5 : 0.4);
    });
    doc.setDrawColor(51, 65, 85);
    doc.setLineWidth(0.45);
    doc.line(marginX, y, pageW - marginX, y);
    y += 5.5;

    // Intro instruction
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.8);
    doc.setTextColor(30, 41, 59);
    const sbIntroLines = doc.splitTextToSize(
      sanitizePdfWinAnsi(resolved.signBackIntro),
      contentW
    ) as string[];
    doc.text(sbIntroLines, marginX, y);
    y += sbIntroLines.length * 4 + 3.5;

    // Option Boxes (rendered dynamically from active template config)
    for (const opt of resolved.signBackOptions) {
      const pdfEn = sanitizePdfWinAnsi(opt.en);
      const enLines = doc.splitTextToSize(pdfEn, contentW - 13) as string[];
      const zhImg = opt.zh
        ? renderUnicodeTextToCanvasPng(opt.zh, contentW - 13, 8.2, '#334155')
        : null;
      const enH = enLines.length * 4.1;
      const zhH = zhImg ? zhImg.heightMm + 1.2 : 0;
      const boxH = Math.max(11, enH + zhH + 5.2);

      ensurePageSpace(boxH + 3);

      if (opt.highlight) {
        doc.setFillColor(240, 253, 250);
        doc.setDrawColor(15, 118, 110);
      } else {
        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(203, 213, 225);
      }
      doc.setLineWidth(0.32);
      doc.rect(marginX, y, contentW, boxH, 'FD');

      // Checkbox square
      doc.setDrawColor(15, 23, 42);
      doc.setLineWidth(0.35);
      doc.rect(marginX + 3.5, y + 3.2, 4, 4, 'S');

      doc.setFont('helvetica', opt.highlight ? 'bold' : 'normal');
      doc.setFontSize(8.6);
      doc.setTextColor(15, 23, 42);
      doc.text(enLines, marginX + 10.5, y + 5.9);

      if (zhImg) {
        doc.addImage(
          zhImg.dataUrl,
          'PNG',
          marginX + 10.5,
          y + 3.2 + enH + 0.8,
          zhImg.widthMm,
          zhImg.heightMm
        );
      }

      y += boxH + 2.6;
    }

    y += 1.8;

    // Statutory Notice on Page 2
    if (resolved.signBackFooterTitle || resolved.signBackFooterNote || resolved.signBackFooterNoteZh) {
      const sbPenTitleLines = resolved.signBackFooterTitle
        ? (doc.splitTextToSize(
            sanitizePdfWinAnsi(resolved.signBackFooterTitle),
            contentW - 8
          ) as string[])
        : [];
      const sbPenLines = resolved.signBackFooterNote
        ? (doc.splitTextToSize(
            sanitizePdfWinAnsi(resolved.signBackFooterNote),
            contentW - 8
          ) as string[])
        : [];
      const sbPenZhImg = resolved.signBackFooterNoteZh
        ? renderUnicodeTextToCanvasPng(resolved.signBackFooterNoteZh, contentW - 8, 7.8, '#92400e')
        : null;
      const sbPenBoxH =
        sbPenTitleLines.length * 4.0 +
        sbPenLines.length * 3.9 +
        5.5 +
        (sbPenZhImg ? sbPenZhImg.heightMm + 1.5 : 0);

      ensurePageSpace(sbPenBoxH + 5);
      doc.setFillColor(255, 251, 235);
      doc.setDrawColor(217, 119, 6);
      doc.setLineWidth(0.35);
      doc.rect(marginX, y, contentW, sbPenBoxH, 'FD');

      let spy = y + 4.6;
      if (sbPenTitleLines.length > 0) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.3);
        doc.setTextColor(146, 64, 14);
        doc.text(sbPenTitleLines, marginX + 4, spy);
        spy += sbPenTitleLines.length * 4.0 + 0.4;
      }
      if (sbPenLines.length > 0) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.1);
        doc.setTextColor(120, 53, 15);
        doc.text(sbPenLines, marginX + 4, spy);
        spy += sbPenLines.length * 3.9;
      }
      if (sbPenZhImg) {
        doc.addImage(
          sbPenZhImg.dataUrl,
          'PNG',
          marginX + 4,
          spy + 0.4,
          sbPenZhImg.widthMm,
          sbPenZhImg.heightMm
        );
      }
      y += sbPenBoxH + 5.5;
    }

    // "For and on behalf of the Company" Signatory Block
    const sigBoxH = 56;
    ensurePageSpace(sigBoxH + 4);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.3);
    doc.rect(marginX, y, contentW, sigBoxH, 'FD');

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(51, 65, 85);
    doc.text(sanitizePdfWinAnsi(resolved.signBackOnBehalf), marginX + 5, y + 6.5);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text(`${ctx.clientName.toUpperCase()} (${ctx.ssmNo})`, marginX + 5, y + 11.5);

    // Authorised Signatory line
    doc.setDrawColor(15, 23, 42);
    doc.setLineWidth(0.35);
    doc.line(marginX + 5, y + 27, marginX + 82, y + 27);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text(sanitizePdfWinAnsi(resolved.signBackSignatureCaption), marginX + 5, y + 31);

    // Name / Contact No / Date rows
    const sigFields = ['Name', 'Contact No.', 'Date'];
    let fy = y + 38;
    doc.setFontSize(8.8);
    for (const fieldLbl of sigFields) {
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(30, 41, 59);
      doc.text(fieldLbl, marginX + 5, fy);
      doc.text(':', marginX + 27, fy);
      doc.setDrawColor(100, 116, 139);
      doc.setLineWidth(0.28);
      doc.line(marginX + 30, fy + 0.6, marginX + 112, fy + 0.6);
      fy += 6.5;
    }

    const safeCode = ctx.clientCode.replace(/[^a-zA-Z0-9_-]+/g, '_') || 'Client';
    const filename = `WP_CP204_Reminder_${safeCode}_YA${ctx.ya}_${ctx.reminderType}.pdf`;
    const blob = doc.output('blob');
    triggerBlobDownload(blob, filename);
    showToast(`Downloaded ${filename}`, 'success', 3000);
  } catch (err) {
    showToast(
      `PDF download failed: ${err instanceof Error ? err.message : String(err)}`,
      'error',
      3800
    );
  }
}

export const Cp204ReminderModal: React.FC<Cp204ReminderModalProps> = ({
  open,
  mode,
  singleRecord,
  cp204Records,
  clients,
  defaultDueMonth,
  onClose,
}) => {
  const { isAdmin } = useAuth();
  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const currentYm = useMemo(() => todayIso.slice(0, 7), [todayIso]);

  const [letterDateIso, setLetterDateIso] = useState(todayIso);
  const [previewTab, setPreviewTab] = useState<'letter' | 'email'>('letter');
  const [copiedEmail, setCopiedEmail] = useState(false);

  // Versioned template config & optional covering letterhead image (persisted in localStorage)
  const initialStoredTemplate = useMemo(() => loadStoredTemplateConfig(), []);
  const [templateConfig, setTemplateConfig] = useState<Cp204ReminderTemplateConfig>(
    initialStoredTemplate.config
  );
  const [isCustomTemplate, setIsCustomTemplate] = useState<boolean>(
    initialStoredTemplate.isCustom
  );
  const letterheadInputRef = useRef<HTMLInputElement | null>(null);
  const templateJsonInputRef = useRef<HTMLInputElement | null>(null);

  const letterheadDataUrl = templateConfig.letterheadDataUrl || null;

  // Single-mode reminder type selector
  const [singleReminderType, setSingleReminderType] = useState<Cp204ReminderType>('initial');

  // Monthly batch filter states
  const [dueMonthFilter, setDueMonthFilter] = useState<string>(defaultDueMonth || currentYm);
  const [typeFilter, setTypeFilter] = useState<'all' | Cp204ReminderType>('all');
  const [picFilter, setPicFilter] = useState<string>('');
  const [batchSearch, setBatchSearch] = useState<string>('');
  const [actionableOnly, setActionableOnly] = useState<boolean>(true);
  const [selectedBatchKey, setSelectedBatchKey] = useState<string>('');

  // Optional prior YA estimate override when no prior YA record exists in TPMS
  const [manualPriorOverride, setManualPriorOverride] = useState<string>('');

  useEffect(() => {
    if (!open) return;
    setLetterDateIso(todayIso);
    setPreviewTab('letter');
    setCopiedEmail(false);
    setManualPriorOverride('');

    // Re-read latest stored template config whenever modal opens
    const latest = loadStoredTemplateConfig();
    setTemplateConfig(latest.config);
    setIsCustomTemplate(latest.isCustom);

    if (mode === 'single' && singleRecord) {
      const matchedClient =
        findClientRecordForRow(clients, {
          clientId: singleRecord.clientId,
          clientName: singleRecord.clientName,
        }) ?? null;
      setSingleReminderType(detectDefaultReminderType(singleRecord, matchedClient, todayIso));
    } else {
      setDueMonthFilter(defaultDueMonth || currentYm);
      setTypeFilter('all');
      setPicFilter('');
      setBatchSearch('');
      setActionableOnly(true);
    }
  }, [open, mode, singleRecord, clients, todayIso, currentYm, defaultDueMonth]);

  // Distinct PICs for monthly filter
  const distinctPics = useMemo(() => {
    const set = new Set<string>();
    for (const r of cp204Records) {
      const c = findClientRecordForRow(clients, { clientId: r.clientId, clientName: r.clientName });
      const pic = (r.pic || c?.taxPic || '').trim();
      if (pic) set.add(pic);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [cp204Records, clients]);

  // Timeline targets for selected reminder month (aligned 1-to-1 with DashboardView CP204 / CP204A Timeline)
  const monthlyTimelineTargets = useMemo(
    () => (dueMonthFilter ? computeCp204MonthlyTimelineTargets(dueMonthFilter) : null),
    [dueMonthFilter]
  );

  // Build monthly matched reminder items in memory (zero extra Firestore queries)
  const { monthlyMatchedItems, monthlyCategoryCounts } = useMemo<{
    monthlyMatchedItems: MatchedReminderItem[];
    monthlyCategoryCounts: Record<Cp204ReminderType, number>;
  }>(() => {
    const counts: Record<Cp204ReminderType, number> = {
      initial: 0,
      rev6: 0,
      rev9: 0,
      rev11: 0,
    };
    if (mode !== 'monthly') return { monthlyMatchedItems: [], monthlyCategoryCounts: counts };

    const items: MatchedReminderItem[] = [];
    const q = batchSearch.trim().toLowerCase();
    const excludedRecordStatuses = new Set([
      'resigned',
      'inactive',
      'strike-off',
      'struck off',
      'winding-up',
      'winding up',
      'wound up',
      'tax file cancelled',
      'transfer t.agent',
      'one-off',
    ]);

    for (const rec of cp204Records) {
      const client =
        findClientRecordForRow(clients, {
          clientId: rec.clientId,
          clientName: rec.clientName,
        }) ?? null;

      // Apply exact same in-scope corporate client inclusion/exclusion trimming as Dashboard CP204 / CP204A Timeline
      if (client) {
        if (!isCp204InScopeCorporateClient(client.clientStatus, client.category)) continue;
      }

      const statusNorm = (rec.status || '').trim().toLowerCase();
      if (excludedRecordStatuses.has(statusNorm)) continue;

      const pic = (rec.pic || client?.taxPic || '').trim();
      if (picFilter && pic !== picFilter) continue;

      if (q) {
        const hay = `${rec.clientName} ${rec.clientId} ${rec.cp204Id} ${rec.ya} ${pic} ${
          client?.companyNo || ''
        }`.toLowerCase();
        if (!hay.includes(q)) continue;
      }

      const recFyeMonth = extractFyeMonth(rec.fye || client?.fye);
      const recYaNum = extractYaYear(rec.ya);
      const recYaStr = recYaNum ? String(recYaNum) : (rec.ya || '').trim();

      const deadlines = resolveCp204ReminderDeadlines(rec, client);
      const initialExempted =
        statusNorm === 'sme exempted' ||
        statusNorm === 'exempted' ||
        statusNorm === 'not applicable' ||
        statusNorm === 'n/a';
      const initialCompleted =
        initialExempted ||
        statusNorm === 'submitted' ||
        statusNorm === 'completed' ||
        statusNorm === 'done' ||
        statusNorm === 'self-submit by client' ||
        statusNorm === 'self-submitted' ||
        statusNorm === 'not required';

      const rev6 = getRevisionForMonth(rec, '6');
      const rev9 = getRevisionForMonth(rec, '9');
      const rev11 = getRevisionForMonth(rec, '11');

      const isRevCompleted = (revStatus?: string) => {
        if (!revStatus) return false;
        const n = revStatus.trim().toLowerCase();
        return (
          isEffectiveRevisionStatus(revStatus) ||
          n === 'completed' ||
          n === 'done' ||
          n === 'sme exempted' ||
          n === 'exempted' ||
          n === 'not required' ||
          n === 'not applicable' ||
          n === 'n/a' ||
          n.includes('no revision') ||
          n.includes('self-submit')
        );
      };

      const candidates: Array<{
        type: Cp204ReminderType;
        dueDate: string;
        isCompleted: boolean;
      }> = [
        {
          type: 'initial',
          dueDate: deadlines.statutoryCp204DueDate,
          isCompleted: initialCompleted,
        },
        {
          type: 'rev6',
          dueDate: deadlines.rev6DueDate,
          isCompleted: initialExempted || isRevCompleted(rev6?.reviewStatus),
        },
        {
          type: 'rev9',
          dueDate: deadlines.rev9DueDate,
          isCompleted: initialExempted || isRevCompleted(rev9?.reviewStatus),
        },
        {
          type: 'rev11',
          dueDate: deadlines.rev11DueDate,
          isCompleted: initialExempted || isRevCompleted(rev11?.reviewStatus),
        },
      ];

      for (const c of candidates) {
        if (monthlyTimelineTargets) {
          const target = monthlyTimelineTargets[c.type];
          if (!recFyeMonth || recFyeMonth !== target.targetFyeMonth || recYaStr !== target.targetYa) {
            continue;
          }
        } else if (!c.dueDate) {
          continue;
        }

        if (actionableOnly && c.isCompleted) continue;

        counts[c.type] += 1;
        if (typeFilter !== 'all' && c.type !== typeFilter) continue;

        items.push({
          key: `${rec.id}::${c.type}`,
          record: rec,
          client,
          reminderType: c.type,
          dueDate: c.dueDate,
          pic,
          isCompleted: c.isCompleted,
        });
      }
    }

    const typeOrder: Record<Cp204ReminderType, number> = {
      initial: 0,
      rev6: 1,
      rev9: 2,
      rev11: 3,
    };

    items.sort((a, b) => {
      if (monthlyTimelineTargets) {
        const tCmp = typeOrder[a.reminderType] - typeOrder[b.reminderType];
        if (tCmp !== 0) return tCmp;
        return a.record.clientName.localeCompare(b.record.clientName);
      }
      const dCmp = (a.dueDate || '9999-99-99').localeCompare(b.dueDate || '9999-99-99');
      if (dCmp !== 0) return dCmp;
      return a.record.clientName.localeCompare(b.record.clientName);
    });

    return { monthlyMatchedItems: items, monthlyCategoryCounts: counts };
  }, [
    mode,
    cp204Records,
    clients,
    monthlyTimelineTargets,
    typeFilter,
    picFilter,
    batchSearch,
    actionableOnly,
  ]);

  // Keep selectedBatchKey synced with visible list
  useEffect(() => {
    if (mode !== 'monthly') return;
    if (monthlyMatchedItems.length === 0) {
      setSelectedBatchKey('');
      return;
    }
    if (!monthlyMatchedItems.some((item) => item.key === selectedBatchKey)) {
      setSelectedBatchKey(monthlyMatchedItems[0].key);
    }
  }, [mode, monthlyMatchedItems, selectedBatchKey]);

  // Active reminder context (single or selected monthly item)
  const activeContext = useMemo<Cp204ReminderContext | null>(() => {
    let rec: Cp204Record | null = null;
    let client: ClientRecord | null = null;
    let rType: Cp204ReminderType = singleReminderType;

    if (mode === 'single') {
      if (!singleRecord) return null;
      rec = singleRecord;
      client =
        findClientRecordForRow(clients, {
          clientId: rec.clientId,
          clientName: rec.clientName,
        }) ?? null;
      rType = singleReminderType;
    } else {
      const found =
        monthlyMatchedItems.find((i) => i.key === selectedBatchKey) || monthlyMatchedItems[0];
      if (!found) return null;
      rec = found.record;
      client = found.client;
      rType = found.reminderType;
    }

    const baseCtx = buildCp204ReminderContext(rec, client, cp204Records, rType, letterDateIso);

    if (manualPriorOverride.trim() !== '') {
      const overrideNum = Math.max(0, safeNum(manualPriorOverride));
      return {
        ...baseCtx,
        priorYaEstimate: overrideNum,
        priorYaMinimum85: Math.round(overrideNum * 0.85 * 100) / 100,
      };
    }

    return baseCtx;
  }, [
    mode,
    singleRecord,
    singleReminderType,
    monthlyMatchedItems,
    selectedBatchKey,
    clients,
    cp204Records,
    letterDateIso,
    manualPriorOverride,
  ]);

  const activeResolved = useMemo(
    () => (activeContext ? resolveReminderContent(activeContext, templateConfig) : null),
    [activeContext, templateConfig]
  );

  const emailData = useMemo(
    () => (activeContext ? buildCp204ReminderEmailText(activeContext, templateConfig) : null),
    [activeContext, templateConfig]
  );

  if (!open) return null;

  const handleLetterheadUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !isAdmin) return;
    const validType =
      ['image/png', 'image/jpeg', 'image/webp'].includes(file.type) ||
      /\.(png|jpe?g|webp)$/i.test(file.name);
    if (!validType) {
      showToast('Please upload a PNG, JPG, or WebP letterhead image.', 'warning', 3200);
      return;
    }
    try {
      const normalizedDataUrl = await readAndNormalizeLetterheadFile(file);
      const nextConfig: Cp204ReminderTemplateConfig = {
        ...templateConfig,
        letterheadDataUrl: normalizedDataUrl,
        updatedAt: todayIso,
      };
      const saved = saveStoredTemplateConfig(nextConfig);
      setTemplateConfig(nextConfig);
      setIsCustomTemplate(true);
      if (saved) {
        showToast('Covering letterhead saved to active template.', 'success', 2600);
      } else {
        showToast(
          'Letterhead loaded for this session (browser storage quota exceeded for persistence).',
          'warning',
          3600
        );
      }
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Failed to load letterhead image.',
        'error',
        3400
      );
    }
  };

  const handleClearLetterheadOnly = () => {
    if (!isAdmin) return;
    const nextConfig: Cp204ReminderTemplateConfig = {
      ...templateConfig,
      letterheadDataUrl: null,
      updatedAt: todayIso,
    };
    saveStoredTemplateConfig(nextConfig);
    setTemplateConfig(nextConfig);
    showToast('Cleared covering letterhead image (using default text header).', 'info', 2400);
  };

  const handleExportTemplateJson = () => {
    if (!isAdmin) return;
    const exportPayload: Cp204ReminderTemplateConfig = {
      ...templateConfig,
      schemaVersion: 1,
      availablePlaceholders: CP204_TEMPLATE_PLACEHOLDERS,
    };
    const jsonStr = JSON.stringify(exportPayload, null, 2);
    const safeVer = (templateConfig.version || 'v2026-12').replace(/[^a-zA-Z0-9._-]+/g, '_');
    const filename = `WP_CP204_Reminder_Template_${safeVer}.json`;
    const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
    triggerBlobDownload(blob, filename);
    showToast(`Exported ${filename}`, 'success', 2800);
  };

  const handleUploadTemplateJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !isAdmin) return;
    if (!file.name.toLowerCase().endsWith('.json') && file.type !== 'application/json') {
      showToast('Please select a valid .json template file.', 'warning', 3200);
      return;
    }
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      const { config, error } = parseAndValidateCp204TemplateConfig(parsed);
      if (!config || error) {
        showToast(error || 'Invalid template JSON structure.', 'error', 4200);
        return;
      }
      const saved = saveStoredTemplateConfig(config);
      setTemplateConfig(config);
      setIsCustomTemplate(true);
      if (saved) {
        showToast(`Active template updated to ${config.version}.`, 'success', 3000);
      } else {
        showToast(
          `Loaded template ${config.version} for this session (browser storage quota exceeded).`,
          'warning',
          4000
        );
      }
    } catch (err) {
      showToast(
        `Failed to parse template JSON: ${err instanceof Error ? err.message : String(err)}`,
        'error',
        4200
      );
    }
  };

  const handleResetDefaultTemplate = () => {
    if (!isAdmin) return;
    clearStoredTemplateConfig();
    const freshDefault = cloneDefaultCp204TemplateConfig();
    setTemplateConfig(freshDefault);
    setIsCustomTemplate(false);
    showToast(`Reset to built-in default template (${freshDefault.version}).`, 'info', 2800);
  };

  const handlePrintActive = () => {
    if (!activeContext) return;
    printHtml(buildPrintableLettersDocument([activeContext], templateConfig));
  };

  const handlePrintAllMatched = () => {
    if (monthlyMatchedItems.length === 0) return;
    const allContexts = monthlyMatchedItems.map((item) =>
      buildCp204ReminderContext(
        item.record,
        item.client,
        cp204Records,
        item.reminderType,
        letterDateIso
      )
    );
    printHtml(buildPrintableLettersDocument(allContexts, templateConfig));
  };

  const handleCopyEmail = async () => {
    if (!emailData) return;
    const ok = await copyToClipboard(emailData.fullCopyText);
    if (ok) {
      setCopiedEmail(true);
      showToast('Covering email copied to clipboard.', 'success', 2400);
      window.setTimeout(() => setCopiedEmail(false), 2200);
    } else {
      showToast('Unable to copy email to clipboard.', 'error', 3000);
    }
  };

  const isInitial = activeContext?.reminderType === 'initial';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/55 no-print">
      <div className="bg-white border border-slate-200 rounded-xl shadow-2xl w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="shrink-0 px-5 py-3 border-b border-slate-200 bg-slate-50/80 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display font-bold text-sm text-slate-900 flex flex-wrap items-center gap-2">
              <Mail className="w-4 h-4 text-teal-700" />
              <span>
                {mode === 'single'
                  ? 'CP204 / CP204A Reminder Letter & Email Generator'
                  : 'Generate Monthly CP204 / CP204A Reminders'}
              </span>
              <span
                className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-mono font-semibold border ${
                  isCustomTemplate
                    ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                    : 'bg-teal-50 text-teal-800 border-teal-200'
                }`}
                title={
                  templateConfig.notes ||
                  `Active reminder letter template version (${templateConfig.version})`
                }
              >
                Template {templateConfig.version}
                {isCustomTemplate ? ' · Custom' : ''}
              </span>
            </h3>
            <p className="text-[11px] text-slate-500">
              Wang &amp; Partners PLT formal letterhead &amp; covering email auto-filled from Client Master and CP204 records
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {activeContext && (
              <>
                <button
                  type="button"
                  onClick={() => void handleCopyEmail()}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md border transition-colors cursor-pointer ${
                    copiedEmail
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {copiedEmail ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-teal-700" />
                  )}
                  {copiedEmail ? 'Email Copied' : 'Copy Email Text'}
                </button>
                <button
                  type="button"
                  onClick={() => void downloadReminderLetterPdf(activeContext, templateConfig)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-md cursor-pointer"
                  title="Download current letter + sign-back confirmation as an A4 PDF file"
                >
                  <Download className="w-3.5 h-3.5" />
                  Save PDF
                </button>
                <button
                  type="button"
                  onClick={handlePrintActive}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print / Save PDF
                </button>
              </>
            )}
            {mode === 'monthly' && monthlyMatchedItems.length > 1 && (
              <button
                type="button"
                onClick={handlePrintAllMatched}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-indigo-800 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-md cursor-pointer"
                title="Print all matched monthly reminder letters with page breaks"
              >
                <Printer className="w-3.5 h-3.5" />
                Print All ({monthlyMatchedItems.length})
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              aria-label="Close reminder modal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Admin-Only Template Version & Letterhead Management Strip */}
        {isAdmin && (
          <div className="shrink-0 px-5 py-1.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-1.5 text-slate-600">
              <ShieldCheck className="w-3.5 h-3.5 text-indigo-700 shrink-0" />
              <span className="font-semibold text-slate-700">Admin Template Control:</span>
              <span className="text-slate-500 hidden sm:inline">
                Export JSON to update clauses or version label, then upload to apply immediately.
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <input
                ref={letterheadInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => void handleLetterheadUpload(e)}
                className="hidden"
              />
              <input
                ref={templateJsonInputRef}
                type="file"
                accept=".json,application/json"
                onChange={(e) => void handleUploadTemplateJson(e)}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => letterheadInputRef.current?.click()}
                className={`inline-flex items-center gap-1 h-[26px] px-2 text-[11px] font-medium rounded border transition-colors cursor-pointer ${
                  letterheadDataUrl
                    ? 'bg-teal-50 text-teal-800 border-teal-200 hover:bg-teal-100'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
                title="Upload Wang & Partners PLT covering letterhead image (PNG, JPG, or WebP)"
              >
                <ImagePlus className="w-3 h-3" />
                {letterheadDataUrl ? 'Change Letterhead' : 'Upload Letterhead'}
              </button>
              {letterheadDataUrl && (
                <button
                  type="button"
                  onClick={handleClearLetterheadOnly}
                  className="inline-flex items-center gap-1 h-[26px] px-2 text-[11px] font-medium text-slate-600 bg-white border border-slate-200 hover:bg-slate-100 rounded cursor-pointer"
                  title="Remove uploaded letterhead image"
                >
                  Clear Image
                </button>
              )}
              <button
                type="button"
                onClick={handleExportTemplateJson}
                className="inline-flex items-center gap-1 h-[26px] px-2.5 text-[11px] font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded cursor-pointer"
                title="Export the current CP204 / CP204A template configuration as a versioned JSON file"
              >
                <Download className="w-3 h-3 text-teal-700" />
                Export Template JSON
              </button>
              <button
                type="button"
                onClick={() => templateJsonInputRef.current?.click()}
                className="inline-flex items-center gap-1 h-[26px] px-2.5 text-[11px] font-semibold text-indigo-800 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded cursor-pointer"
                title="Upload a new CP204 / CP204A template JSON version"
              >
                <Upload className="w-3 h-3" />
                Upload Template JSON
              </button>
              <button
                type="button"
                onClick={handleResetDefaultTemplate}
                disabled={!isCustomTemplate && !letterheadDataUrl}
                className="inline-flex items-center gap-1 h-[26px] px-2 text-[11px] font-medium text-slate-600 bg-white border border-slate-200 hover:bg-slate-100 disabled:opacity-45 disabled:cursor-not-allowed rounded cursor-pointer"
                title="Reset to built-in default template (v2026-12)"
              >
                <RotateCcw className="w-3 h-3" />
                Reset Default
              </button>
            </div>
          </div>
        )}

        {/* Controls Bar (Monthly Filters OR Single Mode Type Switcher) */}
        <div className="shrink-0 px-5 py-2.5 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2.5 text-xs">
          {mode === 'monthly' ? (
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-teal-700" />
                <label className="text-[11px] font-medium text-slate-600">Due Month:</label>
                <input
                  type="month"
                  value={dueMonthFilter}
                  onChange={(e) => setDueMonthFilter(e.target.value)}
                  className="h-[30px] px-2 text-xs font-mono bg-white border border-slate-200 rounded-md text-slate-700"
                />
                {dueMonthFilter && (
                  <button
                    type="button"
                    onClick={() => setDueMonthFilter('')}
                    className="px-2 py-1 text-[11px] font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded cursor-pointer"
                  >
                    All Months
                  </button>
                )}
              </div>

              <select
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value as 'all' | Cp204ReminderType)}
                className="h-[30px] px-2 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
              >
                <option value="all">All Reminder Types</option>
                {CP204_REMINDER_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>

              <select
                value={picFilter}
                onChange={(e) => setPicFilter(e.target.value)}
                className="h-[30px] px-2 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
              >
                <option value="">All PIC</option>
                {distinctPics.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>

              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={actionableOnly}
                  onChange={(e) => setActionableOnly(e.target.checked)}
                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                Pending only
              </label>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-medium text-slate-500 mr-1">Reminder Type:</span>
              {CP204_REMINDER_TYPE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    setSingleReminderType(opt.value);
                    setManualPriorOverride('');
                  }}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold border transition-colors cursor-pointer ${
                    singleReminderType === opt.value
                      ? 'bg-teal-700 text-white border-teal-700'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}

          {/* Letter Date & Preview Mode Switcher */}
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600">
              <span>Letter Date:</span>
              <input
                type="date"
                value={letterDateIso}
                onChange={(e) => setLetterDateIso(e.target.value || todayIso)}
                className="h-[30px] px-2 text-xs font-mono bg-white border border-slate-200 rounded-md text-slate-700"
              />
            </label>

            <div className="inline-flex items-center p-0.5 bg-slate-100 border border-slate-200 rounded-md">
              <button
                type="button"
                onClick={() => setPreviewTab('letter')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-semibold cursor-pointer ${
                  previewTab === 'letter'
                    ? 'bg-white text-teal-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <FileText className="w-3.5 h-3.5" />
                Letter Preview
              </button>
              <button
                type="button"
                onClick={() => setPreviewTab('email')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-semibold cursor-pointer ${
                  previewTab === 'email'
                    ? 'bg-white text-teal-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Mail className="w-3.5 h-3.5" />
                Covering Email
              </button>
            </div>
          </div>
        </div>

        {/* Main Content Area */}
        <div className="flex-1 min-h-0 flex overflow-hidden bg-slate-100/70">
          {/* Left Sidebar in Monthly Mode */}
          {mode === 'monthly' && (
            <div className="w-72 shrink-0 border-r border-slate-200 bg-white flex flex-col min-h-0">
              <div className="p-2.5 border-b border-slate-200 space-y-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={batchSearch}
                    onChange={(e) => setBatchSearch(e.target.value)}
                    placeholder="Filter matched clients..."
                    className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md focus:bg-white focus:outline-none focus:border-teal-600"
                  />
                </div>
                <div className="text-[11px] text-slate-500 flex items-center justify-between">
                  <span>
                    <strong className="font-mono text-slate-800">{monthlyMatchedItems.length}</strong>{' '}
                    reminder{monthlyMatchedItems.length === 1 ? '' : 's'} matched
                  </span>
                  {dueMonthFilter && (
                    <span className="font-mono text-teal-700">{dueMonthFilter}</span>
                  )}
                </div>
                {monthlyTimelineTargets && (
                  <div className="grid grid-cols-2 gap-1 pt-0.5">
                    {(['initial', 'rev6', 'rev9', 'rev11'] as Cp204ReminderType[]).map((tKey) => {
                      const t = monthlyTimelineTargets[tKey];
                      const active = typeFilter === tKey;
                      const cnt = monthlyCategoryCounts[tKey];
                      return (
                        <button
                          key={tKey}
                          type="button"
                          onClick={() => setTypeFilter(active ? 'all' : tKey)}
                          className={`px-1.5 py-1 rounded border text-left transition-colors cursor-pointer ${
                            active
                              ? 'bg-teal-50 border-teal-300 text-teal-900'
                              : 'bg-slate-50/80 border-slate-200 text-slate-600 hover:bg-slate-100'
                          }`}
                          title={`Click to filter ${t.label} (FYE ${t.targetFyeMonthStr} · YA ${t.targetYa})`}
                        >
                          <div className="flex items-center justify-between text-[10px] font-semibold">
                            <span>{t.shortLabel}</span>
                            <span className="font-mono text-slate-800">{cnt}</span>
                          </div>
                          <div className="text-[9px] font-mono text-slate-500">
                            FYE {t.targetFyeMonthStr} · YA {t.targetYa}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-100">
                {monthlyMatchedItems.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500 space-y-1.5">
                    <AlertCircle className="w-5 h-5 text-slate-400 mx-auto" />
                    <p className="font-medium text-slate-700">No reminders match this filter</p>
                    <p className="text-[11px]">
                      Try changing the Due Month, selecting &ldquo;All Months&rdquo;, or unchecking
                      &ldquo;Pending only&rdquo;.
                    </p>
                  </div>
                ) : (
                  monthlyMatchedItems.map((item) => {
                    const isSelected = item.key === selectedBatchKey;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => {
                          setSelectedBatchKey(item.key);
                          setManualPriorOverride('');
                        }}
                        className={`w-full text-left px-3 py-2.5 transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-teal-50/90 border-l-2 border-l-teal-700'
                            : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="text-xs font-semibold text-slate-900 truncate">
                          {item.record.clientName}
                        </div>
                        <div className="mt-1 flex items-center justify-between gap-1.5">
                          <span
                            className={`inline-flex items-center px-1.5 py-0.2 rounded text-[10px] font-semibold border ${getReminderTypeBadgeCls(
                              item.reminderType
                            )}`}
                          >
                            {getReminderTypeLabel(item.reminderType)}
                          </span>
                          <span className="text-[10px] font-mono text-slate-500">
                            Due {item.dueDate}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center justify-between text-[10px] text-slate-400">
                          <span className="font-mono">
                            {item.record.clientId} · YA {item.record.ya}
                          </span>
                          <span className="truncate max-w-[110px]">
                            {item.client?.email ? item.client.email : 'No email'}
                          </span>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* Right Preview Area */}
          <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6">
            {!activeContext || !activeResolved || !emailData ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-500">
                Select a CP204 record from the list to preview its reminder letter and covering email.
              </div>
            ) : previewTab === 'letter' ? (
              <div className="max-w-3xl mx-auto space-y-3">
                {/* Optional quick Prior YA override bar for Initial CP204 when no prior record exists */}
                {isInitial && (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 rounded-lg bg-white border border-slate-200 text-xs">
                    <span className="text-slate-600">
                      {activeContext.priorYaEstimate !== null && !manualPriorOverride
                        ? `Auto-filled Prior YA (${activeContext.priorYa}) Estimate from TPMS: ${formatCurrencyRM(
                            activeContext.priorYaEstimate
                          )} (85% min: ${formatCurrencyRM(activeContext.priorYaMinimum85 ?? 0)})`
                        : `Prior YA (${activeContext.priorYa}) Estimate override (optional):`}
                    </span>
                    <div className="inline-flex items-center gap-1.5">
                      <span className="text-[11px] text-slate-500">RM</span>
                      <input
                        type="number"
                        step="0.01"
                        min={0}
                        value={manualPriorOverride}
                        onChange={(e) => setManualPriorOverride(e.target.value)}
                        placeholder={
                          activeContext.priorYaEstimate !== null
                            ? String(activeContext.priorYaEstimate)
                            : 'e.g. 50000'
                        }
                        className="w-32 px-2 py-1 text-xs font-mono text-right bg-slate-50 border border-slate-200 rounded focus:bg-white focus:outline-none focus:border-teal-600"
                      />
                    </div>
                  </div>
                )}

                {/* Page 1: Formal A4 Paper Covering Letter Preview */}
                <div className="bg-white border border-slate-200 rounded-lg shadow-sm p-6 sm:p-8 text-xs text-slate-900 space-y-4">
                  {/* Wang & Partners PLT Letterhead (Uploaded Image or Default Text) */}
                  {letterheadDataUrl ? (
                    <div className="pb-2.5 border-b border-slate-200">
                      <img
                        src={letterheadDataUrl}
                        alt="Wang & Partners PLT Letterhead"
                        className="max-w-full max-h-36 w-auto h-auto object-contain"
                      />
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-end justify-between gap-2 pb-3 border-b-2 border-teal-700">
                      <div>
                        <div className="font-display font-extrabold text-base tracking-wide text-slate-900">
                          WANG &amp; PARTNERS PLT
                        </div>
                        <div className="text-[10px] text-slate-500 mt-0.5">
                          Chartered Accountants &bull; Licensed Tax Agents &bull; Tax Advisory &amp; Compliance
                        </div>
                      </div>
                      <div className="text-right text-[10px] font-semibold text-teal-800">
                        <div>TAX COMPLIANCE DIVISION</div>
                        <div className="font-normal text-slate-500">Malaysia Income Tax Practice</div>
                      </div>
                    </div>
                  )}

                  {/* Ref & Date */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div>
                      <span className="font-semibold text-slate-600">Our Ref:</span>{' '}
                      <span className="font-mono font-semibold text-slate-900">
                        {activeContext.ourRef}
                      </span>
                    </div>
                    <div>
                      <span className="font-semibold text-slate-600">Date:</span>{' '}
                      <span>{formatIsoDateLong(activeContext.letterDateIso)}</span>
                    </div>
                  </div>

                  <div className="text-[10px] font-bold tracking-wide text-slate-600 uppercase">
                    Private &amp; Confidential &nbsp;|&nbsp; By Email
                    {activeContext.clientEmail ? `: ${activeContext.clientEmail}` : ''}
                  </div>

                  {/* Recipient Block */}
                  <div className="space-y-0.5 text-[11px]">
                    <div>The Board of Directors</div>
                    <div className="text-xs font-bold uppercase text-slate-900">
                      {activeContext.clientName}
                    </div>
                    {activeContext.clientAddress && (
                      <div className="text-slate-600 whitespace-pre-line">
                        {activeContext.clientAddress}
                      </div>
                    )}
                    <div className="pt-1 text-slate-700 flex flex-wrap gap-x-4 gap-y-0.5">
                      <span>
                        <strong>SSM / Company No.:</strong> {activeContext.ssmNo}
                      </span>
                      <span>
                        <strong>Income Tax File No. (TIN):</strong> {activeContext.tinNo}
                      </span>
                    </div>
                  </div>

                  <div>{activeResolved.salutation}</div>

                  {/* Subject */}
                  <div className="font-bold text-xs uppercase text-slate-900 pb-1.5 border-b border-slate-200">
                    {activeResolved.coverTitle}
                  </div>

                  {/* Key Particulars Table */}
                  <div className="border border-slate-200 rounded-md overflow-hidden">
                    <table className="w-full text-[11px] border-collapse">
                      <tbody className="divide-y divide-slate-200">
                        <tr>
                          <td className="w-[38%] px-3 py-1.5 bg-slate-50 font-semibold text-slate-700">
                            Year of Assessment (YA)
                          </td>
                          <td className="px-3 py-1.5 font-semibold text-slate-900">
                            YA {activeContext.ya}
                          </td>
                        </tr>
                        <tr>
                          <td className="px-3 py-1.5 bg-slate-50 font-semibold text-slate-700">
                            Basis Period
                          </td>
                          <td className="px-3 py-1.5 text-slate-900">
                            {formatIsoDateLong(activeContext.basisPeriodStart)} to{' '}
                            {formatIsoDateLong(activeContext.basisPeriodEnd)}
                          </td>
                        </tr>

                        {isInitial ? (
                          <>
                            <tr>
                              <td className="px-3 py-1.5 bg-slate-50 font-semibold text-slate-700">
                                Statutory CP204 Deadline
                              </td>
                              <td className="px-3 py-1.5 text-rose-800 font-semibold">
                                {formatIsoDateLong(activeContext.activeDueDate)}{' '}
                                <span className="font-normal text-slate-500">
                                  (at least 30 days before basis period start)
                                </span>
                              </td>
                            </tr>
                            <tr>
                              <td className="px-3 py-1.5 bg-slate-50 font-semibold text-slate-700">
                                Prior YA ({activeContext.priorYa}) Estimate
                              </td>
                              <td className="px-3 py-1.5 font-mono text-slate-900">
                                {activeContext.priorYaEstimate !== null
                                  ? formatCurrencyRM(activeContext.priorYaEstimate)
                                  : 'N/A (No prior YA CP204 record)'}
                              </td>
                            </tr>
                            <tr>
                              <td className="px-3 py-1.5 bg-slate-50 font-semibold text-slate-700">
                                Minimum 85% Statutory Threshold
                              </td>
                              <td className="px-3 py-1.5 font-mono font-bold text-teal-900">
                                {activeContext.priorYaMinimum85 !== null
                                  ? formatCurrencyRM(activeContext.priorYaMinimum85)
                                  : 'Subject to SME exemption / prior YA assessment'}
                              </td>
                            </tr>
                          </>
                        ) : (
                          <>
                            <tr>
                              <td className="px-3 py-1.5 bg-slate-50 font-semibold text-slate-700">
                                Current Effective Tax Estimate
                              </td>
                              <td className="px-3 py-1.5 font-mono font-bold text-teal-900">
                                {formatCurrencyRM(activeContext.currentEstimatedTax)}{' '}
                                <span className="font-sans font-normal text-slate-500">
                                  (Initial CP204: {formatCurrencyRM(activeContext.originalEstimatedTax)})
                                </span>
                              </td>
                            </tr>
                            <tr>
                              <td className="px-3 py-1.5 bg-slate-50 font-semibold text-slate-700">
                                Statutory CP204A Deadlines
                              </td>
                              <td className="px-3 py-1.5 text-slate-800">
                                <span
                                  className={
                                    activeContext.reminderType === 'rev6'
                                      ? 'font-bold text-teal-800 underline'
                                      : ''
                                  }
                                >
                                  6th Month: {formatIsoDateLong(activeContext.rev6DueDate)}
                                </span>{' '}
                                &middot;{' '}
                                <span
                                  className={
                                    activeContext.reminderType === 'rev9'
                                      ? 'font-bold text-teal-800 underline'
                                      : ''
                                  }
                                >
                                  9th Month: {formatIsoDateLong(activeContext.rev9DueDate)}
                                </span>{' '}
                                &middot;{' '}
                                <span
                                  className={
                                    activeContext.reminderType === 'rev11'
                                      ? 'font-bold text-teal-800 underline'
                                      : ''
                                  }
                                >
                                  11th Month: {formatIsoDateLong(activeContext.rev11DueDate)}
                                </span>
                              </td>
                            </tr>
                            <tr>
                              <td className="px-3 py-1.5 bg-slate-50 font-semibold text-slate-700">
                                Required P&amp;L &amp; Fixed Asset Period
                              </td>
                              <td className="px-3 py-1.5 text-slate-900">
                                <strong>
                                  {formatIsoDateLong(activeContext.accountsPeriodStart)} to{' '}
                                  {formatIsoDateLong(activeContext.accountsPeriodEnd)}
                                </strong>{' '}
                                ({activeContext.accountsMonthsCount} months actual management P&amp;L,
                                Fixed Asset additions/disposals &amp; forecast to{' '}
                                {formatIsoDateLong(activeContext.basisPeriodEnd)})
                              </td>
                            </tr>
                          </>
                        )}
                      </tbody>
                    </table>
                  </div>

                  {/* Narrative Body (driven by active template version) */}
                  <div className="space-y-2 leading-relaxed text-[11.5px] text-slate-800">
                    {activeResolved.paragraphs.map((p, idx) => (
                      <p key={idx}>{p}</p>
                    ))}
                    {activeResolved.bulletPoints.length > 0 && (
                      <ul className="list-disc pl-5 space-y-1">
                        {activeResolved.bulletPoints.map((b, idx) => (
                          <li key={idx}>{b}</li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {/* Statutory Penalty Clause */}
                  {(activeResolved.penaltyTitle || activeResolved.penaltyText) && (
                    <div className="p-3 rounded-md bg-amber-50 border border-amber-300 border-l-4 border-l-amber-600 text-[11px] text-amber-950 space-y-1">
                      {activeResolved.penaltyTitle && (
                        <div className="font-bold text-amber-900">{activeResolved.penaltyTitle}</div>
                      )}
                      {activeResolved.penaltyText && (
                        <p className="leading-relaxed">{activeResolved.penaltyText}</p>
                      )}
                    </div>
                  )}

                  {/* Firm Sign-off */}
                  <div className="pt-2 space-y-1 text-[11.5px]">
                    <div>{activeResolved.closingSalutation}</div>
                    <div className="font-bold text-slate-900 pt-1">
                      {activeResolved.firmSignoff}
                    </div>
                    <div className="text-slate-600">{activeResolved.picSignoff}</div>
                    {activeResolved.enclosureNote && (
                      <div className="pt-1 text-[10.5px] italic text-slate-500">
                        {activeResolved.enclosureNote}
                      </div>
                    )}
                  </div>
                </div>

                {/* Page Divider */}
                <div className="flex items-center gap-2 px-1 pt-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  <div className="flex-1 h-px bg-slate-300" />
                  <span>Page 2 — Client Sign-Back / Confirmation Sheet</span>
                  <div className="flex-1 h-px bg-slate-300" />
                </div>

                {/* Page 2: Client Sign-Back / Confirmation Page Preview */}
                <div className="bg-white border border-slate-200 rounded-lg shadow-sm p-6 sm:p-8 text-xs text-slate-900 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b-2 border-slate-900">
                    <div>
                      <div className="text-[10.5px] font-semibold text-slate-500">To:</div>
                      <div className="font-display font-extrabold text-sm tracking-wide text-slate-900">
                        {activeResolved.signBackToFirm}
                      </div>
                      {activeResolved.signBackToSub && (
                        <div className="text-[10px] font-semibold text-teal-800">
                          {activeResolved.signBackToSub}
                        </div>
                      )}
                    </div>
                    <div className="text-right text-[11px] space-y-0.5">
                      <div>
                        <span className="font-semibold text-slate-600">Your Ref:</span>{' '}
                        <span className="font-mono font-semibold text-slate-900">
                          {activeContext.ourRef}
                        </span>
                      </div>
                      <div className="text-slate-600">
                        <span className="font-semibold">Reply By:</span>{' '}
                        {formatIsoDateLong(activeContext.replyDeadlineIso)}
                      </div>
                    </div>
                  </div>

                  {/* Client Particulars */}
                  <div className="border border-slate-200 rounded-md overflow-hidden">
                    <table className="w-full text-[11px] border-collapse">
                      <tbody className="divide-y divide-slate-200">
                        <tr>
                          <td className="w-[38%] px-3 py-1.5 bg-slate-50 font-semibold text-slate-700">
                            Client Name &amp; SSM No.
                          </td>
                          <td className="px-3 py-1.5 text-slate-900">
                            <strong>{activeContext.clientName}</strong> ({activeContext.ssmNo})
                          </td>
                        </tr>
                        <tr>
                          <td className="px-3 py-1.5 bg-slate-50 font-semibold text-slate-700">
                            Income Tax File No.
                          </td>
                          <td className="px-3 py-1.5 font-mono font-semibold text-slate-900">
                            {activeContext.tinNo}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>

                  {/* Sign-Back Subject */}
                  <div className="font-bold text-xs text-slate-900 pb-2 border-b border-slate-400 space-y-0.5">
                    {activeResolved.signBackSubjectLines.map((line, idx) => (
                      <div key={idx}>{line}</div>
                    ))}
                  </div>

                  {/* Sign-Back Options */}
                  <div className="space-y-2.5">
                    <p className="text-[11px] text-slate-700">{activeResolved.signBackIntro}</p>
                    <div className="space-y-2 text-[11px]">
                      {activeResolved.signBackOptions.map((opt, idx) => (
                        <div
                          key={idx}
                          className={`flex items-start gap-2.5 p-2.5 rounded-md border ${
                            opt.highlight
                              ? 'border-teal-500 bg-teal-50/60'
                              : 'border-slate-200 bg-white'
                          }`}
                        >
                          <span className="text-base leading-none text-slate-800 shrink-0 mt-0.5">
                            &#9744;
                          </span>
                          <div className="space-y-0.5">
                            <div
                              className={`leading-snug text-slate-900 ${
                                opt.highlight ? 'font-semibold' : ''
                              }`}
                            >
                              {opt.en}
                            </div>
                            {opt.zh && (
                              <div className="text-[10.5px] text-slate-600 leading-snug">
                                {opt.zh}
                              </div>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Statutory Notice Footer */}
                  {(activeResolved.signBackFooterTitle ||
                    activeResolved.signBackFooterNote ||
                    activeResolved.signBackFooterNoteZh) && (
                    <div className="p-3 rounded-md bg-amber-50 border border-amber-300 border-l-4 border-l-amber-600 text-[11px] text-amber-950 space-y-1">
                      {activeResolved.signBackFooterTitle && (
                        <div className="font-bold text-amber-900">
                          {activeResolved.signBackFooterTitle}
                        </div>
                      )}
                      {activeResolved.signBackFooterNote && (
                        <p className="leading-relaxed">{activeResolved.signBackFooterNote}</p>
                      )}
                      {activeResolved.signBackFooterNoteZh && (
                        <p className="text-[10.5px] text-amber-900 leading-relaxed">
                          {activeResolved.signBackFooterNoteZh}
                        </p>
                      )}
                    </div>
                  )}

                  {/* "For and on behalf of the Company" Signatory Block */}
                  <div className="p-4 rounded-md border border-slate-200 bg-slate-50/80 space-y-4">
                    <div>
                      <div className="text-[11px] text-slate-600">
                        {activeResolved.signBackOnBehalf}
                      </div>
                      <div className="text-xs font-bold uppercase text-slate-900 mt-0.5">
                        {activeContext.clientName} ({activeContext.ssmNo})
                      </div>
                    </div>

                    <div className="pt-6 max-w-xs">
                      <div className="border-b border-slate-800 h-6" />
                      <div className="mt-1 text-[10px] text-slate-500">
                        {activeResolved.signBackSignatureCaption}
                      </div>
                    </div>

                    <div className="space-y-2.5 max-w-md text-[11px]">
                      <div className="flex items-end gap-2">
                        <span className="w-24 font-semibold text-slate-700 shrink-0">Name</span>
                        <span className="text-slate-500">:</span>
                        <div className="flex-1 border-b border-slate-400 h-4" />
                      </div>
                      <div className="flex items-end gap-2">
                        <span className="w-24 font-semibold text-slate-700 shrink-0">
                          Contact No.
                        </span>
                        <span className="text-slate-500">:</span>
                        <div className="flex-1 border-b border-slate-400 h-4" />
                      </div>
                      <div className="flex items-end gap-2">
                        <span className="w-24 font-semibold text-slate-700 shrink-0">Date</span>
                        <span className="text-slate-500">:</span>
                        <div className="flex-1 border-b border-slate-400 h-4" />
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              /* Covering Email Preview Tab */
              <div className="max-w-3xl mx-auto bg-white border border-slate-200 rounded-lg shadow-sm overflow-hidden">
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 space-y-1.5 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="w-16 font-semibold text-slate-500">To:</span>
                    <span
                      className={`font-mono ${
                        activeContext.clientEmail ? 'text-slate-900' : 'text-amber-700 italic'
                      }`}
                    >
                      {activeContext.clientEmail || 'No email recorded in Client Master'}
                    </span>
                  </div>
                  {activeContext.clientCcEmail && (
                    <div className="flex items-center gap-2">
                      <span className="w-16 font-semibold text-slate-500">CC:</span>
                      <span className="font-mono text-slate-700">{activeContext.clientCcEmail}</span>
                    </div>
                  )}
                  <div className="flex items-start gap-2">
                    <span className="w-16 shrink-0 font-semibold text-slate-500">Subject:</span>
                    <span className="font-semibold text-slate-900">{emailData.subject}</span>
                  </div>
                  <div className="flex items-center gap-2 text-[11px] text-teal-800 pt-0.5">
                    <span className="w-16 shrink-0 font-semibold text-slate-500">Reply By:</span>
                    <span className="font-semibold">
                      {formatIsoDateLong(activeContext.replyDeadlineIso)} (15th-of-month deadline)
                    </span>
                  </div>
                </div>
                <div className="p-4">
                  <pre className="whitespace-pre-wrap font-sans text-xs text-slate-800 leading-relaxed bg-slate-50/50 border border-slate-200 rounded-md p-4">
                    {emailData.body}
                  </pre>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
