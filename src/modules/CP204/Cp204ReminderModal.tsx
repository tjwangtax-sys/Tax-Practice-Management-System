import React, { useEffect, useMemo, useState } from 'react';
import { jsPDF } from 'jspdf';
import {
  X,
  Printer,
  Copy,
  Check,
  Mail,
  FileText,
  Download,
  Calendar,
  Search,
  AlertCircle,
} from 'lucide-react';
import {
  ClientRecord,
  Cp204Record,
  formatCurrencyRM,
  safeNum,
} from '../../types/tpms';
import { printHtml, triggerBlobDownload } from '../../lib/exportUtils';
import { showToast } from '../../lib/toast';
import { extractFyeMonth, extractYaYear } from '../../lib/deadlineUtils';
import {
  findClientRecordForRow,
  isCp204InScopeCorporateClient,
} from '../../lib/jobUtils';
import {
  buildCp204ReminderContext,
  buildCp204ReminderEmailText,
  computeCp204MonthlyTimelineTargets,
  CP204_REMINDER_TYPE_OPTIONS,
  Cp204ReminderContext,
  Cp204ReminderType,
  detectDefaultReminderType,
  formatIsoDateLong,
  getRevisionForMonth,
  isEffectiveRevisionStatus,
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

function buildLetterFragmentHtml(ctx: Cp204ReminderContext, isLast: boolean): string {
  const isInitial = ctx.reminderType === 'initial';
  const revOrdinal =
    ctx.reminderType === 'rev6' ? '6TH' : ctx.reminderType === 'rev9' ? '9TH' : '11TH';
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

  const bodyParagraphsHtml = isInitial
    ? `
      <p>Pursuant to Section 107C(2) of the Income Tax Act 1967 ("ITA 1967"), every company is required to submit its Estimate of Tax Payable (<strong>Form CP204</strong>) via e-Filing to the Inland Revenue Board of Malaysia (LHDN) not later than <strong>30 days before the beginning of the basis period</strong> for a Year of Assessment.</p>
      <p>Under Section 107C(3) of the ITA 1967, the estimate of tax payable for YA ${escapeHtml(
        ctx.ya
      )} shall not be less than <strong>85%</strong> of the revised estimate (or original estimate if no revision was made) of tax payable for the immediately preceding Year of Assessment (${escapeHtml(
        ctx.priorYa
      )}), unless the company qualifies for statutory SME exemption for newly commenced operations.</p>
      <p>To enable us to prepare and submit Form CP204 before the statutory deadline of <strong>${escapeHtml(
        activeDueLong
      )}</strong>, kindly review the particulars above and return the confirmation slip below on or before <strong>${escapeHtml(
        replyByLong
      )}</strong>.</p>
    `
    : `
      <p>Pursuant to Section 107C(7) of the Income Tax Act 1967 ("ITA 1967"), a company may revise its Estimate of Tax Payable (<strong>Form CP204A</strong>) in the <strong>6th month</strong>, <strong>9th month</strong>, and/or <strong>11th month</strong> of the basis period for the Year of Assessment.</p>
      <p>As your company is approaching the <strong>${escapeHtml(
        revTitle
      )} CP204A revision deadline (${escapeHtml(
        activeDueLong
      )})</strong>, please furnish us with the following documents on or before <strong>${escapeHtml(
        replyByLong
      )}</strong> to evaluate whether an upward or downward revision is required:</p>
      <ul class="doc-list">
        <li>Management Profit &amp; Loss Statement for the ${
          ctx.accountsMonthsCount
        }-month period from <strong>${escapeHtml(accountsRange)}</strong>;</li>
        <li>Fixed Asset Listing (additions and disposals with acquisition dates &amp; costs) for the period <strong>${escapeHtml(
          accountsRange
        )}</strong>; and</li>
        <li>Projected income / profit forecast for the remaining months up to <strong>${escapeHtml(
          formatIsoDateLong(ctx.basisPeriodEnd)
        )}</strong>.</li>
      </ul>
    `;

  const replySlipOptionHtml = isInitial
    ? `<div class="slip-line">Confirmed Estimate of Tax Payable for YA ${escapeHtml(
        ctx.ya
      )}: <strong>RM ___________________________</strong></div>`
    : `<div class="slip-line">&#9744; Retain current effective estimate of <strong>${escapeHtml(
        formatCurrencyRM(ctx.currentEstimatedTax)
      )}</strong> &nbsp;&nbsp;&nbsp; &#9744; Revise estimate for YA ${escapeHtml(
        ctx.ya
      )} to: <strong>RM ______________________</strong></div>`;

  return `
    <div class="letter-page${isLast ? '' : ' page-break'}">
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

      <div class="salutation">Dear Sir / Madam,</div>

      <div class="subject-line">
        ${
          isInitial
            ? `RE: SUBMISSION OF ESTIMATE OF TAX PAYABLE (FORM CP204) FOR YEAR OF ASSESSMENT ${escapeHtml(
                ctx.ya
              )}`
            : `RE: REVISION OF ESTIMATE OF TAX PAYABLE (FORM CP204A — ${escapeHtml(
                revOrdinal
              )} MONTH) FOR YEAR OF ASSESSMENT ${escapeHtml(ctx.ya)}`
        }
      </div>

      <table class="summary-table">
        <tbody>
          ${detailRowsHtml}
        </tbody>
      </table>

      <div class="body-copy">
        ${bodyParagraphsHtml}
      </div>

      <div class="penalty-box">
        <div class="penalty-title">Important Statutory Notice — 30% Variance &amp; 10% Tax Increase (Section 107C(9)/(10) ITA 1967)</div>
        <div>Where the actual tax payable for YA ${escapeHtml(
          ctx.ya
        )} exceeds the estimated or revised tax payable by more than <strong>30%</strong>, a <strong>10% tax increase (penalty)</strong> will be imposed by LHDN on the difference exceeding 30% of the actual tax payable. Timely review and revision under Form CP204A helps mitigate exposure to underestimate penalties.</div>
      </div>

      <div class="signoff-block">
        <div>Yours faithfully,</div>
        <div class="firm-sign">For and on behalf of WANG &amp; PARTNERS PLT</div>
        <div class="pic-sign">Tax Compliance Team (PIC: ${escapeHtml(ctx.pic || 'Tax Department')})</div>
        <div class="computer-note">This is a computer-generated reminder letter from Wang &amp; Partners PLT Tax Practice Management System.</div>
      </div>

      <div class="reply-slip">
        <div class="slip-title">CLIENT CONFIRMATION &amp; AUTHORISED SIGNATORY</div>
        <div class="slip-meta">To: Wang &amp; Partners PLT &nbsp;|&nbsp; Ref: <span class="mono">${escapeHtml(
          ctx.ourRef
        )}</span> &nbsp;|&nbsp; Please return by <strong>${escapeHtml(replyByLong)}</strong></div>
        ${replySlipOptionHtml}
        <div class="sig-grid">
          <div>
            <div class="sig-line"></div>
            <div class="sig-cap">Authorised Signatory &amp; Company Stamp</div>
          </div>
          <div>
            <div class="sig-line"></div>
            <div class="sig-cap">Name &amp; Designation</div>
          </div>
          <div>
            <div class="sig-line"></div>
            <div class="sig-cap">Date</div>
          </div>
        </div>
      </div>
    </div>
  `;
}

function buildPrintableLettersDocument(contexts: Cp204ReminderContext[]): string {
  const title =
    contexts.length === 1
      ? `${contexts[0].clientName} — ${getReminderTypeLabel(contexts[0].reminderType)} Reminder (YA ${contexts[0].ya})`
      : `Wang & Partners PLT — CP204 Monthly Reminder Letters (${contexts.length})`;

  const bodyHtml = contexts
    .map((ctx, idx) => buildLetterFragmentHtml(ctx, idx === contexts.length - 1))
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
  </style>
</head>
<body>
  ${bodyHtml}
</body>
</html>`;
}

function downloadReminderLetterPdf(ctx: Cp204ReminderContext): void {
  try {
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pageW = 210;
    const marginX = 16;
    const contentW = pageW - marginX * 2;
    let y = 16;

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
    const accountsRange = `${formatIsoDateLong(ctx.accountsPeriodStart)} to ${formatIsoDateLong(
      ctx.accountsPeriodEnd
    )}`;

    // Letterhead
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

    doc.text('Dear Sir / Madam,', marginX, y);
    y += 6;

    // Subject
    const subjectText = isInitial
      ? `RE: SUBMISSION OF ESTIMATE OF TAX PAYABLE (FORM CP204) FOR YEAR OF ASSESSMENT ${ctx.ya}`
      : `RE: REVISION OF ESTIMATE OF TAX PAYABLE (FORM CP204A — ${revTitle.toUpperCase()}) FOR YEAR OF ASSESSMENT ${ctx.ya}`;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    const subjLines = doc.splitTextToSize(subjectText, contentW) as string[];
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
            `${accountsRange} (${ctx.accountsMonthsCount} months actual + projection to ${formatIsoDateLong(
              ctx.basisPeriodEnd
            )})`,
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

    // Body paragraphs
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.2);
    doc.setTextColor(15, 23, 42);
    const paras = isInitial
      ? [
          `Pursuant to Section 107C(2) of the Income Tax Act 1967 ("ITA 1967"), every company is required to submit its Estimate of Tax Payable (Form CP204) via e-Filing to LHDN not later than 30 days before the beginning of the basis period.`,
          `Under Section 107C(3) of the ITA 1967, the estimate of tax payable for YA ${ctx.ya} shall not be less than 85% of the revised estimate (or original estimate if no revision) for YA ${ctx.priorYa}, unless statutory SME exemption applies.`,
          `Kindly confirm your estimated tax payable for YA ${ctx.ya} and return the confirmation slip below on or before ${replyByLong} to enable timely submission by ${activeDueLong}.`,
        ]
      : [
          `Pursuant to Section 107C(7) of the Income Tax Act 1967 ("ITA 1967"), a company may revise its Estimate of Tax Payable (Form CP204A) in the 6th, 9th, and/or 11th month of its basis period.`,
          `Ahead of the ${revTitle} CP204A deadline (${activeDueLong}), please provide your management Profit & Loss statement and Fixed Asset listing (additions/disposals) for ${accountsRange} (${ctx.accountsMonthsCount} months actual), together with projected results up to ${formatIsoDateLong(
            ctx.basisPeriodEnd
          )}, on or before ${replyByLong}.`,
        ];

    for (const p of paras) {
      const lines = doc.splitTextToSize(p, contentW) as string[];
      doc.text(lines, marginX, y);
      y += lines.length * 4.3 + 2.5;
    }

    // 30% Variance / 10% Penalty Clause Box
    const penaltyText = `Where actual tax payable for YA ${ctx.ya} exceeds the estimated or revised tax payable by more than 30%, a 10% tax increase (penalty) will be imposed by LHDN on the difference exceeding 30% of the actual tax payable (Section 107C(9)/(10) ITA 1967).`;
    const penLines = doc.splitTextToSize(penaltyText, contentW - 8) as string[];
    const penBoxH = penLines.length * 4.1 + 9;
    doc.setFillColor(255, 251, 235);
    doc.setDrawColor(217, 119, 6);
    doc.setLineWidth(0.35);
    doc.rect(marginX, y, contentW, penBoxH, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.8);
    doc.setTextColor(146, 64, 14);
    doc.text(
      'Important Statutory Notice — 30% Variance & 10% Tax Increase (s.107C(9)/(10) ITA 1967)',
      marginX + 4,
      y + 5
    );
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(120, 53, 15);
    doc.text(penLines, marginX + 4, y + 9.5);
    y += penBoxH + 6;

    // Firm Sign-off
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.2);
    doc.setTextColor(15, 23, 42);
    doc.text('Yours faithfully,', marginX, y);
    y += 5;
    doc.setFont('helvetica', 'bold');
    doc.text('For and on behalf of WANG & PARTNERS PLT', marginX, y);
    y += 4.5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.8);
    doc.setTextColor(51, 65, 85);
    doc.text(`Tax Compliance Team (PIC: ${ctx.pic || 'Tax Department'})`, marginX, y);
    y += 8;

    // Authorised Signatory Confirmation Slip
    const slipH = 38;
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.3);
    doc.rect(marginX, y, contentW, slipH, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(15, 23, 42);
    doc.text('CLIENT CONFIRMATION & AUTHORISED SIGNATORY', marginX + 4, y + 5.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(71, 85, 105);
    doc.text(
      `To: Wang & Partners PLT  |  Ref: ${ctx.ourRef}  |  Please reply by ${replyByLong}`,
      marginX + 4,
      y + 10.2
    );

    doc.setFontSize(9);
    doc.setTextColor(15, 23, 42);
    const slipLine = isInitial
      ? `Confirmed Estimate of Tax Payable for YA ${ctx.ya}:  RM ____________________________`
      : `[  ] Retain current estimate (${formatCurrencyRM(
          ctx.currentEstimatedTax
        )})    [  ] Revise YA ${ctx.ya} estimate to: RM ___________________`;
    doc.text(slipLine, marginX + 4, y + 17.5);

    const sigY = y + 30;
    doc.setDrawColor(51, 65, 85);
    doc.line(marginX + 4, sigY, marginX + 68, sigY);
    doc.line(marginX + 76, sigY, marginX + 132, sigY);
    doc.line(marginX + 140, sigY, marginX + contentW - 4, sigY);

    doc.setFontSize(7.8);
    doc.setTextColor(71, 85, 105);
    doc.text('Authorised Signatory & Company Stamp', marginX + 4, sigY + 4);
    doc.text('Name & Designation', marginX + 76, sigY + 4);
    doc.text('Date', marginX + 140, sigY + 4);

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
  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const currentYm = useMemo(() => todayIso.slice(0, 7), [todayIso]);

  const [letterDateIso, setLetterDateIso] = useState(todayIso);
  const [previewTab, setPreviewTab] = useState<'letter' | 'email'>('letter');
  const [copiedEmail, setCopiedEmail] = useState(false);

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

  const emailData = useMemo(
    () => (activeContext ? buildCp204ReminderEmailText(activeContext) : null),
    [activeContext]
  );

  if (!open) return null;

  const handlePrintActive = () => {
    if (!activeContext) return;
    printHtml(buildPrintableLettersDocument([activeContext]));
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
    printHtml(buildPrintableLettersDocument(allContexts));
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
  const revTitle =
    activeContext?.reminderType === 'rev6'
      ? '6th Month'
      : activeContext?.reminderType === 'rev9'
      ? '9th Month'
      : '11th Month';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/55 no-print">
      <div className="bg-white border border-slate-200 rounded-xl shadow-2xl w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="shrink-0 px-5 py-3 border-b border-slate-200 bg-slate-50/80 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display font-bold text-sm text-slate-900 flex items-center gap-2">
              <Mail className="w-4 h-4 text-teal-700" />
              {mode === 'single'
                ? 'CP204 / CP204A Reminder Letter & Email Generator'
                : 'Generate Monthly CP204 / CP204A Reminders'}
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
                  onClick={() => downloadReminderLetterPdf(activeContext)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-md cursor-pointer"
                  title="Download current letter as an A4 PDF file"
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
          <div className="flex flex-wrap items-center gap-2.5">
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
            {!activeContext || !emailData ? (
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

                {/* Formal A4 Paper Letterhead Preview */}
                <div className="bg-white border border-slate-200 rounded-lg shadow-sm p-6 sm:p-8 text-xs text-slate-900 space-y-4">
                  {/* Wang & Partners PLT Letterhead */}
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

                  <div>Dear Sir / Madam,</div>

                  {/* Subject */}
                  <div className="font-bold text-xs uppercase text-slate-900 pb-1.5 border-b border-slate-200">
                    {isInitial
                      ? `RE: SUBMISSION OF ESTIMATE OF TAX PAYABLE (FORM CP204) FOR YEAR OF ASSESSMENT ${activeContext.ya}`
                      : `RE: REVISION OF ESTIMATE OF TAX PAYABLE (FORM CP204A — ${revTitle.toUpperCase()}) FOR YEAR OF ASSESSMENT ${activeContext.ya}`}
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

                  {/* Narrative Body */}
                  {isInitial ? (
                    <div className="space-y-2 leading-relaxed text-[11.5px] text-slate-800">
                      <p>
                        Pursuant to Section 107C(2) of the Income Tax Act 1967 (&ldquo;ITA 1967&rdquo;),
                        every company is required to submit its Estimate of Tax Payable (
                        <strong>Form CP204</strong>) via e-Filing to the Inland Revenue Board of
                        Malaysia (LHDN) not later than <strong>30 days before the beginning of the
                        basis period</strong>.
                      </p>
                      <p>
                        Under Section 107C(3) of the ITA 1967, the estimate of tax payable for YA{' '}
                        {activeContext.ya} shall not be less than <strong>85%</strong> of the revised
                        estimate (or original estimate if no revision was made) for YA{' '}
                        {activeContext.priorYa}, unless statutory SME exemption applies.
                      </p>
                      <p>
                        Kindly confirm your estimated tax payable for YA {activeContext.ya} and return
                        the confirmation slip below on or before{' '}
                        <strong className="text-teal-900">
                          {formatIsoDateLong(activeContext.replyDeadlineIso)}
                        </strong>{' '}
                        to enable timely filing before{' '}
                        <strong>{formatIsoDateLong(activeContext.activeDueDate)}</strong>.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2 leading-relaxed text-[11.5px] text-slate-800">
                      <p>
                        Pursuant to Section 107C(7) of the Income Tax Act 1967 (&ldquo;ITA 1967&rdquo;),
                        a company may revise its Estimate of Tax Payable (<strong>Form CP204A</strong>
                        ) in the 6th, 9th, and/or 11th month of its basis period.
                      </p>
                      <p>
                        Ahead of your <strong>{revTitle} CP204A deadline</strong> (
                        <strong>{formatIsoDateLong(activeContext.activeDueDate)}</strong>), please
                        furnish the following documents on or before{' '}
                        <strong className="text-teal-900">
                          {formatIsoDateLong(activeContext.replyDeadlineIso)}
                        </strong>
                        :
                      </p>
                      <ul className="list-disc pl-5 space-y-1">
                        <li>
                          Management Profit &amp; Loss Statement for the{' '}
                          {activeContext.accountsMonthsCount}-month period from{' '}
                          <strong>
                            {formatIsoDateLong(activeContext.accountsPeriodStart)} to{' '}
                            {formatIsoDateLong(activeContext.accountsPeriodEnd)}
                          </strong>
                          ;
                        </li>
                        <li>
                          Fixed Asset Listing (additions and disposals with dates &amp; costs) for
                          the same period; and
                        </li>
                        <li>
                          Projected financial results for the remaining months up to{' '}
                          <strong>{formatIsoDateLong(activeContext.basisPeriodEnd)}</strong>.
                        </li>
                      </ul>
                    </div>
                  )}

                  {/* 30% Variance / 10% Tax Increase Clause */}
                  <div className="p-3 rounded-md bg-amber-50 border border-amber-300 border-l-4 border-l-amber-600 text-[11px] text-amber-950 space-y-1">
                    <div className="font-bold text-amber-900">
                      Important Statutory Notice — 30% Variance &amp; 10% Tax Increase (Section
                      107C(9)/(10) ITA 1967)
                    </div>
                    <p className="leading-relaxed">
                      Where the actual tax payable for YA {activeContext.ya} exceeds the estimated or
                      revised tax payable by more than <strong>30%</strong>, a{' '}
                      <strong>10% tax increase (penalty)</strong> will be imposed by LHDN on the
                      difference exceeding 30% of the actual tax payable.
                    </p>
                  </div>

                  {/* Firm Sign-off */}
                  <div className="pt-2 space-y-1 text-[11.5px]">
                    <div>Yours faithfully,</div>
                    <div className="font-bold text-slate-900 pt-1">
                      For and on behalf of WANG &amp; PARTNERS PLT
                    </div>
                    <div className="text-slate-600">
                      Tax Compliance Team (PIC: {activeContext.pic || 'Tax Department'})
                    </div>
                  </div>

                  {/* Authorised Signatory Reply Slip */}
                  <div className="mt-4 p-4 rounded-md border border-dashed border-slate-400 bg-slate-50/70 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-[11px] font-bold uppercase tracking-wide text-slate-900">
                        Client Confirmation &amp; Authorised Signatory
                      </div>
                      <div className="text-[10px] text-slate-500">
                        Ref: <span className="font-mono">{activeContext.ourRef}</span> &middot; Reply
                        by <strong>{formatIsoDateLong(activeContext.replyDeadlineIso)}</strong>
                      </div>
                    </div>
                    <div className="text-[11px] text-slate-800">
                      {isInitial ? (
                        <span>
                          Confirmed Estimate of Tax Payable for YA {activeContext.ya}:{' '}
                          <strong>RM ____________________________</strong>
                        </span>
                      ) : (
                        <span>
                          &#9744; Retain current effective estimate (
                          <strong>{formatCurrencyRM(activeContext.currentEstimatedTax)}</strong>)
                          &nbsp;&nbsp;&nbsp;&nbsp; &#9744; Revise YA {activeContext.ya} estimate to:{' '}
                          <strong>RM ________________________</strong>
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-3 gap-5 pt-4">
                      <div>
                        <div className="border-b border-slate-400 h-6" />
                        <div className="mt-1 text-[10px] text-slate-500">
                          Authorised Signatory &amp; Company Stamp
                        </div>
                      </div>
                      <div>
                        <div className="border-b border-slate-400 h-6" />
                        <div className="mt-1 text-[10px] text-slate-500">
                          Name &amp; Designation
                        </div>
                      </div>
                      <div>
                        <div className="border-b border-slate-400 h-6" />
                        <div className="mt-1 text-[10px] text-slate-500">Date</div>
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
