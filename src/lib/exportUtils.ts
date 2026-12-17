import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import { showToast } from './toast';
import type { ClientRecord } from '../types/tpms';

export interface ExportColumn {
  key: string;
  label: string;
  align?: 'left' | 'right' | 'center';
}

export interface PdfExportOptions {
  orientation?: 'landscape' | 'portrait';
  filename?: string;
  fontSize?: number;
  columnWidthHints?: Record<string, number>;
  styledPills?: boolean;
}

interface PdfPillStyle {
  fill: [number, number, number];
  border: [number, number, number];
  text: [number, number, number];
}

function resolvePdfPillStyle(rawLine: string): PdfPillStyle | null {
  const s = rawLine.trim();
  if (!s) return null;
  if (/^overdue\s+\d+d$/i.test(s) || /^overdue$/i.test(s)) {
    return { fill: [254, 226, 226], border: [252, 165, 165], text: [185, 28, 28] };
  }
  const lower = s.toLowerCase();
  if (lower === 'normal') {
    return { fill: [240, 253, 250], border: [153, 246, 228], text: [17, 94, 89] };
  }
  if (lower === '1st eot') {
    return { fill: [224, 242, 254], border: [125, 211, 252], text: [3, 105, 161] };
  }
  if (lower === '2nd eot') {
    return { fill: [254, 243, 199], border: [252, 211, 77], text: [180, 83, 9] };
  }
  if (lower === '3rd eot') {
    return { fill: [243, 232, 255], border: [216, 180, 254], text: [126, 34, 206] };
  }
  if (lower === 'submitted' || lower === 'self-submit' || lower === 'self submit') {
    return { fill: [209, 250, 229], border: [110, 231, 183], text: [4, 120, 87] };
  }
  if (lower === 'completed') {
    return { fill: [254, 240, 138], border: [202, 138, 4], text: [161, 98, 7] };
  }
  if (lower === 'pending mitrs') {
    return { fill: [224, 242, 254], border: [186, 230, 253], text: [3, 105, 161] };
  }
  if (lower === 'in progress') {
    return { fill: [224, 242, 254], border: [186, 230, 253], text: [3, 105, 161] };
  }
  if (lower === 'manager review') {
    return { fill: [254, 243, 199], border: [253, 230, 138], text: [180, 83, 9] };
  }
  if (lower === 'client approval') {
    return { fill: [237, 233, 254], border: [221, 214, 254], text: [109, 40, 217] };
  }
  if (lower === 'prepared') {
    return { fill: [224, 231, 255], border: [199, 210, 254], text: [67, 56, 202] };
  }
  if (lower === 'pending' || lower === 'not started' || lower === 'pending docs' || lower === 'on hold') {
    return { fill: [241, 245, 249], border: [203, 213, 225], text: [71, 85, 105] };
  }
  if (lower === '1st' || lower === '1st ya') {
    return { fill: [224, 242, 254], border: [186, 230, 253], text: [3, 105, 161] };
  }
  if (lower === '2nd' || lower === '2nd ya') {
    return { fill: [224, 231, 255], border: [199, 210, 254], text: [67, 56, 202] };
  }
  if (lower === '3rd' || lower === '3rd ya') {
    return { fill: [237, 233, 254], border: [221, 214, 254], text: [109, 40, 217] };
  }
  if (lower === 'audited') {
    return { fill: [224, 242, 254], border: [186, 230, 253], text: [3, 105, 161] };
  }
  if (lower === 'unaudited') {
    return { fill: [254, 243, 199], border: [253, 230, 138], text: [180, 83, 9] };
  }
  if (lower === 'epc') {
    return { fill: [243, 232, 255], border: [216, 180, 254], text: [126, 34, 206] };
  }
  if (lower === 'form be') {
    return { fill: [224, 242, 254], border: [186, 230, 253], text: [3, 105, 161] };
  }
  if (lower === 'form b') {
    return { fill: [254, 243, 199], border: [253, 230, 138], text: [180, 83, 9] };
  }
  if (lower === 'partnership' || lower === 'form p') {
    return { fill: [237, 233, 254], border: [221, 214, 254], text: [109, 40, 217] };
  }
  if (lower === 'rental') {
    return { fill: [209, 250, 229], border: [167, 243, 208], text: [4, 120, 87] };
  }
  if (lower === 'form m') {
    return { fill: [255, 228, 230], border: [254, 205, 211], text: [190, 18, 60] };
  }
  if (/^>30%\s*var/i.test(s)) {
    return { fill: [254, 243, 199], border: [245, 158, 11], text: [146, 64, 14] };
  }
  return null;
}

function getHtmlPrintPillCss(rawLine: string): string | null {
  const pill = resolvePdfPillStyle(rawLine);
  if (!pill) return null;
  const bg = `rgb(${pill.fill.join(',')})`;
  const border = `rgb(${pill.border.join(',')})`;
  const color = `rgb(${pill.text.join(',')})`;
  return `display:inline-block;padding:1px 4px;border-radius:3px;font-size:7.5px;font-weight:700;line-height:1.2;background:${bg};border:0.75px solid ${border};color:${color};margin-top:2px;white-space:nowrap;`;
}

const SANDBOX_PRINT_BLOCKED_MSG =
  'Preview sandbox blocked printing — click Open in New Tab (↗) or use Export to PDF.';

function escapeHtml(val: unknown): string {
  const s = val === null || val === undefined ? '' : String(val);
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeFilenameBase(raw: string): string {
  const cleaned = (raw || 'TPMS_Export')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return cleaned || 'TPMS_Export';
}

/**
 * Triggers a sandbox-iframe-safe file download using URL.createObjectURL(blob)
 * on a temporary <a download="..."> element.
 */
export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

const CLIENT_EXPORT_CATEGORIES = new Set([
  'corporate',
  'individual',
  'partnership',
  'society',
  'other',
]);

const CORPORATE_ONLY_CLIENT_EXPORT_KEYS = new Set([
  'fye',
  'smestatus',
  'sme status',
  'firstya',
  '1st ya',
  'firstyastatus',
  '1st ya status',
  'secondya',
  '2nd ya',
  'secondyastatus',
  '2nd ya status',
  'dateofincorporation',
  'date of incorporation',
  'incorporationdate',
  'incorporation date',
  'dateofcommencementbusiness',
  'date of commencement business',
  'commencementdate',
  'commencement date',
  'auditor',
  'companysecretary',
  'company secretary',
  'principalactivity',
  'principal activity',
  'principalactivity1',
  'principal activity 1',
  'principalactivity2',
  'principal activity 2',
  'principalactivity3',
  'principal activity 3',
  'msiccode',
  'msic code',
  'msiccode1',
  'msic code 1',
  'msiccode2',
  'msic code 2',
  'msiccode3',
  'msic code 3',
]);

function getClientRowCategory(row: Record<string, unknown>): string | null {
  if ('jobCode' in row || 'Job ID' in row || 'jobType' in row || 'Job Type' in row) {
    return null;
  }
  const rawCat = row.category ?? row.Category;
  if (typeof rawCat !== 'string') return null;
  const trimmed = rawCat.trim();
  if (!trimmed || !CLIENT_EXPORT_CATEGORIES.has(trimmed.toLowerCase())) {
    return null;
  }
  return trimmed;
}

/**
 * Ensures Client Master Excel/CSV/backup exports output blank cells ("") for
 * Corporate-only columns when Category !== "Corporate", and blank ("") for
 * Business Status when Category === "Individual" with no business name or history.
 */
export function sanitizeClientExportCell(
  row: Record<string, unknown>,
  columnKeyOrLabel: string,
  rawVal: unknown
): unknown {
  const category = getClientRowCategory(row);
  if (!category) return rawVal;

  const normKey = columnKeyOrLabel.trim().toLowerCase();
  const isCorporate = category.toLowerCase() === 'corporate';

  if (!isCorporate && CORPORATE_ONLY_CLIENT_EXPORT_KEYS.has(normKey)) {
    return '';
  }

  if (
    category.toLowerCase() === 'individual' &&
    (normKey === 'businessstatus' || normKey === 'business status')
  ) {
    const bizName = String(row.businessName ?? row['Business Name'] ?? '').trim();
    const bizHistoryArr = row.businessHistory;
    const hasBizHistory =
      (Array.isArray(bizHistoryArr) && bizHistoryArr.length > 0) ||
      (typeof row._businessHistoryCount === 'number' && row._businessHistoryCount > 0);
    if (!bizName && !hasBizHistory) {
      return '';
    }
  }

  return rawVal;
}

export const CLIENT_MASTER_SECTION6_EXPORT_COLUMNS: ExportColumn[] = [
  { key: 'contactPerson', label: 'Contact Person' },
  { key: 'phone', label: 'Phone' },
  { key: 'secondaryPhone', label: 'Secondary / Office Contact No.' },
  { key: 'email', label: 'Email' },
  { key: 'ccEmail', label: 'CC Email' },
  { key: 'registeredAddress', label: 'Registered Address' },
  { key: 'correspondenceAddress', label: 'Correspondence Address' },
];

const SECTION6_KEY_SET = new Set(CLIENT_MASTER_SECTION6_EXPORT_COLUMNS.map((c) => c.key));

/**
 * Ensures Client Master Excel/CSV exports always include all Section 6 Contact & Address
 * columns ("Contact Person", "Phone", "Secondary / Office Contact No.", "Email",
 * "Registered Address", "Correspondence Address") grouped cleanly together without duplicates.
 */
export function withClientMasterSection6Columns(columns: ExportColumn[]): ExportColumn[] {
  const firstContactIdx = columns.findIndex((c) => SECTION6_KEY_SET.has(c.key));
  const nonSection6 = columns.filter((c) => !SECTION6_KEY_SET.has(c.key));

  if (firstContactIdx >= 0) {
    // Count how many non-Section-6 columns appeared before the first Section 6 column
    let insertAt = 0;
    for (let i = 0; i < firstContactIdx; i++) {
      if (!SECTION6_KEY_SET.has(columns[i].key)) insertAt += 1;
    }
    return [
      ...nonSection6.slice(0, insertAt),
      ...CLIENT_MASTER_SECTION6_EXPORT_COLUMNS,
      ...nonSection6.slice(insertAt),
    ];
  }

  const remarksIdx = nonSection6.findIndex((c) => c.key === 'specialRemarks');
  if (remarksIdx >= 0) {
    return [
      ...nonSection6.slice(0, remarksIdx),
      ...CLIENT_MASTER_SECTION6_EXPORT_COLUMNS,
      ...nonSection6.slice(remarksIdx),
    ];
  }

  return [...nonSection6, ...CLIENT_MASTER_SECTION6_EXPORT_COLUMNS];
}

/**
 * Builds a clean, backup-ready Clients_Master Excel row with all Section 6 Contact & Address
 * fields and blank cells ("") for Corporate-only fields on non-Corporate clients (and blank
 * Business Status for Individual clients with no businessName and no businessHistory rows).
 */
export function buildClientMasterBackupRow(c: ClientRecord): Record<string, unknown> {
  const isCorp = (c.category || 'Corporate') === 'Corporate';
  const isIndiv = c.category === 'Individual';
  const bizHistoryCount = Array.isArray(c.businessHistory) ? c.businessHistory.length : 0;
  const hasIndivBusiness = Boolean((c.businessName || '').trim()) || bizHistoryCount > 0;

  return {
    'Client ID': c.clientId || c.id,
    'Client Name': c.clientName || '',
    'Company No': c.companyNo || '',
    TIN: c.tin || '',
    FYE: isCorp ? (c.fye || '') : '',
    'Tax PIC': c.taxPic || '',
    Category: c.category || 'Corporate',
    'Client Status': c.clientStatus || 'Active',
    'SME Status': isCorp ? (c.smeStatus || '') : '',
    'Tax Agent': c.taxAgent || '',
    'MyTax Appointment': c.myTaxAppointment || '',
    'e-Invoice Status': c.eInvoiceStatus || '',
    'SST Registered': c.sstRegistered || '',
    'SST No': c.sstNo || '',
    'Contact Person': c.contactPerson || '',
    Phone: c.phone || '',
    'Secondary / Office Contact No.': c.secondaryPhone || '',
    Email: c.email || '',
    'CC Email': c.ccEmail || '',
    'Date of Incorporation': isCorp ? (c.dateOfIncorporation || '') : '',
    'Date of Commencement Business': isCorp ? (c.dateOfCommencementBusiness || '') : '',
    'Date of Engagement': c.dateOfEngagement || '',
    'Date of Resigned': c.dateOfResigned || '',
    'Last AGM Date': c.lastAgmDate || '',
    'C Number Cancellation Date': c.cNumberCancellationDate || '',
    'E Number Cancellation Date': c.eNumberCancellationDate || '',
    'Tax Cancellation Remarks': c.taxCancellationRemarks || '',
    Auditor: isCorp ? (c.auditor || '') : '',
    Account: c.account || '',
    'E Number': c.eNumber || '',
    'Special Remarks': c.specialRemarks || '',
    'Person No': c.personNo || '',
    Relationship: c.relationship || '',
    'Engagement Status': c.engagementStatus || '',
    'Tax Payment Service': c.taxPaymentService === 'Yes' ? 'Yes' : 'No',
    'Business Name': c.businessName || '',
    'Business Type': c.businessType || '',
    'Business SSM No': c.businessSsmNo || '',
    'Business E Number': c.businessENumber || '',
    'Business Start Date': c.businessStartDate || '',
    'Business Status': isIndiv && !hasIndivBusiness ? '' : (c.businessStatus || ''),
    '1st YA': isCorp ? (c.firstYA || c.firstYa || '') : '',
    '1st YA Status': isCorp ? (c.firstYaStatus || '') : '',
    '2nd YA': isCorp ? (c.secondYa || '') : '',
    '2nd YA Status': isCorp ? (c.secondYaStatus || '') : '',
    'Group ID': c.groupId || '',
    'Company Secretary': isCorp ? (c.companySecretary || '') : '',
    'Registered Address': c.registeredAddress || '',
    'Correspondence Address': c.correspondenceAddress || '',
    'Principal Activity 1': isCorp ? (c.principalActivity1 || c.principalActivity || '') : '',
    'MSIC Code 1': isCorp ? (c.msicCode1 || '') : '',
    'Principal Activity 2': isCorp ? (c.principalActivity2 || '') : '',
    'MSIC Code 2': isCorp ? (c.msicCode2 || '') : '',
    'Principal Activity 3': isCorp ? (c.principalActivity3 || '') : '',
    'MSIC Code 3': isCorp ? (c.msicCode3 || '') : '',
    _businessHistoryCount: bizHistoryCount,
  };
}

/**
 * Exports rows to an Excel .xlsx workbook using SheetJS (xlsx) via Blob download.
 */
export function exportToExcel(
  filename: string,
  sheetName: string,
  columns: ExportColumn[],
  rows: Record<string, unknown>[]
): void {
  try {
    const header = columns.map((c) => c.label);
    const data = rows.map((row) => {
      const clientCategory = getClientRowCategory(row);
      const isNonCorporateClient =
        Boolean(clientCategory) && clientCategory!.toLowerCase() !== 'corporate';
      return columns.map((c) => {
        let val = sanitizeClientExportCell(
          row,
          c.key,
          sanitizeClientExportCell(row, c.label, row[c.key])
        );
        if (
          !isNonCorporateClient &&
          c.key === 'fye' &&
          (val === null || val === undefined || String(val).trim() === '')
        ) {
          val = row.companyFye || '-';
        }
        return val === null || val === undefined ? '' : val;
      });
    });

    const worksheet = XLSX.utils.aoa_to_sheet([header, ...data]);

    worksheet['!cols'] = columns.map((c, idx) => {
      let maxLen = c.label.length + 2;
      for (const r of data) {
        const cellStr = String(r[idx] ?? '');
        if (cellStr.length + 2 > maxLen) {
          maxLen = Math.min(cellStr.length + 2, 42);
        }
      }
      return { wch: Math.max(10, maxLen) };
    });

    const workbook = XLSX.utils.book_new();
    const safeSheet = sheetName.replace(/[\\/?*[\]]/g, '').slice(0, 31) || 'Register';
    XLSX.utils.book_append_sheet(workbook, worksheet, safeSheet);

    const safeFilename = filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`;
    const arrayBuffer = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
    const blob = new Blob([arrayBuffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    triggerBlobDownload(blob, safeFilename);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    showToast(`Excel export failed: ${msg}`, 'error');
  }
}

/**
 * Exports rows to a UTF-8 CSV file (with BOM for Excel compatibility) via Blob download.
 */
export function exportToCsv(
  filename: string,
  columns: ExportColumn[],
  rows: Record<string, unknown>[]
): void {
  try {
    const escapeCsvCell = (raw: unknown): string => {
      const str = raw === null || raw === undefined ? '' : String(raw);
      if (/[",\r\n]/.test(str)) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };

    const headerLine = columns.map((c) => escapeCsvCell(c.label)).join(',');
    const dataLines = rows.map((row) =>
      columns
        .map((c) =>
          escapeCsvCell(
            sanitizeClientExportCell(
              row,
              c.key,
              sanitizeClientExportCell(row, c.label, row[c.key])
            )
          )
        )
        .join(',')
    );
    const csvContent = '\uFEFF' + [headerLine, ...dataLines].join('\r\n');
    const safeFilename = filename.endsWith('.csv') ? filename : `${filename}.csv`;
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    triggerBlobDownload(blob, safeFilename);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    showToast(`CSV export failed: ${msg}`, 'error');
  }
}

export interface MultiSheetExportTab {
  sheetName: string;
  headers: string[];
  rows: Record<string, unknown>[];
}

/**
 * Exports multiple named worksheet tabs into a single Excel (.xlsx) workbook
 * using SheetJS (xlsx) via Blob download. Preserves exact tab names and column
 * headers so backups can be re-imported directly.
 */
export function exportMultiSheetExcel(
  filename: string,
  tabs: MultiSheetExportTab[]
): { sheetCount: number; totalRows: number } {
  const workbook = XLSX.utils.book_new();
  const usedNames = new Set<string>();
  let totalRows = 0;

  for (const tab of tabs) {
    const matrix = tab.rows.map((row) =>
      tab.headers.map((header) => {
        const val = sanitizeClientExportCell(row, header, row[header]);
        return val === null || val === undefined ? '' : val;
      })
    );
    totalRows += tab.rows.length;

    const worksheet = XLSX.utils.aoa_to_sheet([tab.headers, ...matrix]);

    // Sample up to 300 rows per sheet for crisp column sizing without slowing down huge backups
    const sampleRows = matrix.length > 300 ? matrix.slice(0, 300) : matrix;
    worksheet['!cols'] = tab.headers.map((header, idx) => {
      let maxLen = header.length + 3;
      for (const r of sampleRows) {
        const cellStr = String(r[idx] ?? '');
        if (cellStr.length + 2 > maxLen) {
          maxLen = Math.min(cellStr.length + 2, 46);
        }
      }
      return { wch: Math.max(12, maxLen) };
    });

    const baseName = tab.sheetName.replace(/[\\/?*[\]:]/g, '').trim().slice(0, 31) || 'Sheet';
    let safeSheet = baseName;
    let suffix = 2;
    while (usedNames.has(safeSheet.toLowerCase())) {
      const tag = `_${suffix}`;
      safeSheet = `${baseName.slice(0, 31 - tag.length)}${tag}`;
      suffix += 1;
    }
    usedNames.add(safeSheet.toLowerCase());

    XLSX.utils.book_append_sheet(workbook, worksheet, safeSheet);
  }

  const safeFilename = filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`;
  const arrayBuffer = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([arrayBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  triggerBlobDownload(blob, safeFilename);

  return { sheetCount: tabs.length, totalRows };
}

/**
 * Generates a real A4 PDF file (landscape or portrait) directly using jsPDF with:
 * - Report title, filter summary, and timestamp
 * - Proportional column widths & wrapped cell text
 * - Repeating header row on every page
 * - Page numbers (Page X of Y)
 * Downloads via URL.createObjectURL(doc.output('blob')) so it works inside sandboxed iframes.
 */
export function exportTableToPdf(
  title: string,
  subtitle: string,
  columns: ExportColumn[],
  rows: Record<string, unknown>[],
  options: PdfExportOptions = {}
): void {
  try {
    const safeColumns: ExportColumn[] =
      columns.length > 0 ? columns : [{ key: 'value', label: 'Details' }];
    const orientation: 'landscape' | 'portrait' =
      options.orientation ?? (safeColumns.length >= 6 ? 'landscape' : 'portrait');

    const doc = new jsPDF({
      orientation,
      unit: 'mm',
      format: 'a4',
    });

    const pageWidth = orientation === 'landscape' ? 297 : 210;
    const pageHeight = orientation === 'landscape' ? 210 : 297;
    const marginX = orientation === 'landscape' ? 8 : 11;
    const marginTop = orientation === 'landscape' ? 8 : 11;
    const footerReserve = orientation === 'landscape' ? 9 : 11;
    const contentWidth = pageWidth - marginX * 2;
    const maxY = pageHeight - footerReserve;

    const generatedAt = new Date().toLocaleString('en-MY', {
      dateStyle: 'medium',
      timeStyle: 'short',
    });

    // Compute proportional column widths using explicit hints or per-line sampled lengths
    const sampleRows = rows.slice(0, 80);
    const widthHints = options.columnWidthHints || {};
    const weights = safeColumns.map((col) => {
      if (typeof widthHints[col.key] === 'number' && widthHints[col.key] > 0) {
        return widthHints[col.key];
      }
      let maxChars = Math.max(col.label.length, 6);
      for (const r of sampleRows) {
        const raw = r[col.key] === null || r[col.key] === undefined ? '' : String(r[col.key]);
        const segments = raw.split('\n');
        for (const seg of segments) {
          if (seg.length > maxChars) maxChars = seg.length;
        }
      }
      return Math.min(Math.max(maxChars, 7), 30);
    });
    const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
    const minColW = Math.min(11, contentWidth / safeColumns.length);
    const rawWidths = weights.map((w) => Math.max(minColW, (w / totalWeight) * contentWidth));
    const rawSum = rawWidths.reduce((a, b) => a + b, 0) || 1;
    const colWidths = rawWidths.map((w) => (w / rawSum) * contentWidth);

    const fontSize =
      options.fontSize ??
      (orientation === 'landscape' ? 7.5 : safeColumns.length >= 8 ? 7.5 : 8.2);
    const lineHeight = fontSize * 0.41 + 0.08; // ~3.15mm at 7.5pt -> ~25 rows/page on Landscape A4
    const cellPadX = 1.3;
    const cellPadY = 0.85;
    const useStyledPills = options.styledPills !== false;

    let y = marginTop;

    const drawReportHeader = (isContinuation: boolean) => {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(isContinuation ? 9.5 : 11.5);
      doc.setTextColor(15, 23, 42);
      doc.text(
        `Tax Practice Management System — ${title}`,
        marginX,
        y + (isContinuation ? 3.2 : 4.0)
      );

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.2);
      doc.setTextColor(71, 85, 105);
      doc.text(`Generated: ${generatedAt}  |  Records: ${rows.length}`, pageWidth - marginX, y + 3.6, {
        align: 'right',
      });

      y += isContinuation ? 4.8 : 5.8;

      if (!isContinuation && subtitle) {
        const subLines = doc.splitTextToSize(subtitle, contentWidth) as string[];
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.6);
        doc.setTextColor(71, 85, 105);
        doc.text(subLines, marginX, y + 1.2);
        y += subLines.length * 3.3 + 1.1;
      }

      doc.setDrawColor(15, 118, 110);
      doc.setLineWidth(0.45);
      doc.line(marginX, y, pageWidth - marginX, y);
      y += 2.0;
    };

    const drawTableHeader = () => {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(fontSize);

      const headerWrapped = safeColumns.map((col, idx) =>
        doc.splitTextToSize(col.label, Math.max(4, colWidths[idx] - cellPadX * 2)) as string[]
      );
      const maxLines = Math.max(1, ...headerWrapped.map((l) => l.length));
      const headerHeight = maxLines * lineHeight + cellPadY * 2 + 0.4;

      doc.setFillColor(241, 245, 249);
      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.2);
      doc.rect(marginX, y, contentWidth, headerHeight, 'FD');

      doc.setTextColor(15, 23, 42);
      let x = marginX;
      safeColumns.forEach((col, idx) => {
        if (idx > 0) {
          doc.line(x, y, x, y + headerHeight);
        }
        const lines = headerWrapped[idx];
        const align = col.align === 'right' ? 'right' : 'left';
        const textX = align === 'right' ? x + colWidths[idx] - cellPadX : x + cellPadX;
        lines.forEach((line: string, lineIdx: number) => {
          doc.text(line, textX, y + cellPadY + 0.2 + (lineIdx + 0.78) * lineHeight, { align });
        });
        x += colWidths[idx];
      });

      y += headerHeight;
    };

    drawReportHeader(false);
    drawTableHeader();

    if (rows.length === 0) {
      doc.setDrawColor(226, 232, 240);
      doc.rect(marginX, y, contentWidth, 9, 'S');
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(8);
      doc.setTextColor(100, 116, 139);
      doc.text('No records match current filters.', pageWidth / 2, y + 5.6, { align: 'center' });
    } else {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(fontSize);

      const maxRowHeight = maxY - marginTop - 16;

      rows.forEach((row, rowIndex) => {
        const cellLines = safeColumns.map((col, idx) => {
          let rawVal = row[col.key];
          if (
            col.key === 'fye' &&
            (rawVal === null || rawVal === undefined || String(rawVal).trim() === '')
          ) {
            rawVal = row.companyFye || '-';
          }
          const text =
            rawVal === null || rawVal === undefined || rawVal === '' ? '-' : String(rawVal);
          const usableW = Math.max(4, colWidths[idx] - cellPadX * 2);
          const paragraphs = text.split('\n');
          const wrapped: string[] = [];
          for (const para of paragraphs) {
            const trimmed = para.trim();
            if (!trimmed) continue;
            if (useStyledPills && resolvePdfPillStyle(trimmed)) {
              // Keep short pill badges intact on their own line so stage / Overdue Nd never split mid-word
              wrapped.push(trimmed);
            } else {
              const split = doc.splitTextToSize(trimmed, usableW) as string[];
              wrapped.push(...split);
            }
          }
          return wrapped.length > 0 ? wrapped : ['-'];
        });

        const maxLines = Math.max(1, ...cellLines.map((l) => l.length));
        const rowHeight = Math.min(maxLines * lineHeight + cellPadY * 2, maxRowHeight);

        if (y + rowHeight > maxY) {
          doc.addPage();
          y = marginTop;
          drawReportHeader(true);
          drawTableHeader();
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(fontSize);
        }

        if (rowIndex % 2 === 1) {
          doc.setFillColor(248, 250, 252);
          doc.rect(marginX, y, contentWidth, rowHeight, 'F');
        }

        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.16);
        doc.rect(marginX, y, contentWidth, rowHeight, 'S');

        let x = marginX;
        safeColumns.forEach((col, idx) => {
          if (idx > 0) {
            doc.setDrawColor(226, 232, 240);
            doc.line(x, y, x, y + rowHeight);
          }
          const lines = cellLines[idx];
          const align = col.align === 'right' ? 'right' : 'left';
          const maxFitLines = Math.max(1, Math.round((rowHeight - cellPadY * 2) / lineHeight));

          lines.slice(0, maxFitLines).forEach((line: string, lineIdx: number) => {
            const pillStyle = useStyledPills ? resolvePdfPillStyle(line) : null;
            const lineTopY = y + cellPadY + lineIdx * lineHeight;

            if (pillStyle) {
              const maxPillW = Math.max(4, colWidths[idx] - cellPadX * 2);
              let pillFontSize = Math.max(6.0, fontSize - 1.1);
              doc.setFont('helvetica', 'bold');
              doc.setFontSize(pillFontSize);
              let textW = doc.getTextWidth(line);
              // Gently scale down font only if a long pill (e.g. Overdue 1063d) exceeds narrow column width
              if (textW + 1.8 > maxPillW && textW > 0) {
                pillFontSize = Math.max(5.2, pillFontSize * ((maxPillW - 1.8) / textW));
                doc.setFontSize(pillFontSize);
                textW = doc.getTextWidth(line);
              }
              const pillW = Math.min(maxPillW, textW + 2.0);
              const pillH = Math.max(2.6, lineHeight - 0.35);
              const pillX =
                align === 'right'
                  ? x + colWidths[idx] - cellPadX - pillW
                  : x + cellPadX;
              const pillY = lineTopY + 0.25;

              doc.setFillColor(pillStyle.fill[0], pillStyle.fill[1], pillStyle.fill[2]);
              doc.setDrawColor(pillStyle.border[0], pillStyle.border[1], pillStyle.border[2]);
              doc.setLineWidth(0.14);
              doc.roundedRect(pillX, pillY, pillW, pillH, 0.7, 0.7, 'FD');

              doc.setTextColor(pillStyle.text[0], pillStyle.text[1], pillStyle.text[2]);
              doc.text(line, pillX + pillW / 2, pillY + pillH - 0.65, {
                align: 'center',
              });
              doc.setFont('helvetica', 'normal');
              doc.setFontSize(fontSize);
            } else {
              doc.setFont('helvetica', 'normal');
              doc.setFontSize(fontSize);
              doc.setTextColor(15, 23, 42);
              const textX = align === 'right' ? x + colWidths[idx] - cellPadX : x + cellPadX;
              doc.text(line, textX, lineTopY + 0.78 * lineHeight, { align });
            }
          });
          x += colWidths[idx];
        });

        y += rowHeight;
      });
    }

    // Render page numbers (Page X of Y) across all pages
    const totalPages = doc.getNumberOfPages();
    for (let p = 1; p <= totalPages; p++) {
      doc.setPage(p);
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.25);
      doc.line(marginX, pageHeight - 9.5, pageWidth - marginX, pageHeight - 9.5);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(100, 116, 139);
      doc.text('Tax Practice Management System (Malaysia)', marginX, pageHeight - 5.5);
      doc.text(`Page ${p} of ${totalPages}`, pageWidth - marginX, pageHeight - 5.5, {
        align: 'right',
      });
    }

    const filename =
      options.filename && options.filename.endsWith('.pdf')
        ? options.filename
        : `TPMS_${sanitizeFilenameBase(title)}_${new Date().toISOString().slice(0, 10)}.pdf`;

    const blob = doc.output('blob');
    triggerBlobDownload(blob, filename);
    showToast(`Downloaded ${filename}`, 'success', 3200);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    showToast(`PDF export failed: ${msg}`, 'error');
  }
}

/**
 * Popup-free printing using a hidden iframe. Never calls window.open().
 * Detects sandbox-blocked print() calls and displays an actionable warning toast.
 */
export function printHtml(html: string): void {
  let iframe: HTMLIFrameElement | null = null;
  let cleanedUp = false;

  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    if (iframe && iframe.parentNode) {
      iframe.parentNode.removeChild(iframe);
    }
    iframe = null;
  };

  try {
    iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    document.body.appendChild(iframe);

    const contentDoc = iframe.contentDocument ?? iframe.contentWindow?.document;
    const contentWin = iframe.contentWindow;
    if (!contentDoc || !contentWin) {
      cleanup();
      showToast(SANDBOX_PRINT_BLOCKED_MSG, 'warning', 7000);
      return;
    }

    let triggered = false;
    const runPrint = () => {
      if (triggered || !contentWin) return;
      triggered = true;

      let beforePrintFired = false;
      const onBeforePrint = () => {
        beforePrintFired = true;
      };
      const onAfterPrint = () => {
        window.setTimeout(cleanup, 300);
      };

      try {
        contentWin.addEventListener('beforeprint', onBeforePrint);
        contentWin.addEventListener('afterprint', onAfterPrint);
      } catch {
        // Ignore if cross-context listener fails
      }

      try {
        contentWin.focus();
        contentWin.print();
      } catch {
        cleanup();
        showToast(SANDBOX_PRINT_BLOCKED_MSG, 'warning', 7000);
        return;
      }

      // If running inside a sandboxed preview frame without allow-modals,
      // Chrome silently ignores print() and never fires beforeprint.
      window.setTimeout(() => {
        if (!beforePrintFired) {
          showToast(SANDBOX_PRINT_BLOCKED_MSG, 'warning', 7000);
          cleanup();
        }
      }, 250);

      // Safety fallback cleanup
      window.setTimeout(cleanup, 60000);
    };

    iframe.onload = runPrint;
    contentDoc.open();
    contentDoc.write(html);
    contentDoc.close();

    // Fallback in case onload does not fire after document.write() in some browsers
    window.setTimeout(runPrint, 250);
  } catch (err) {
    cleanup();
    const msg = err instanceof Error ? err.message : String(err);
    showToast(`${SANDBOX_PRINT_BLOCKED_MSG} (${msg})`, 'warning', 7000);
  }
}

/**
 * Builds clean print HTML with @page CSS and prints via hidden iframe.
 */
export function printTable(
  title: string,
  subtitle: string,
  columns: ExportColumn[],
  rows: Record<string, unknown>[],
  orientation: 'landscape' | 'portrait' = columns.length >= 6 ? 'landscape' : 'portrait'
): void {
  const generatedAt = new Date().toLocaleString('en-MY', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  const theadCells = columns
    .map(
      (c) =>
        `<th style="${c.align === 'right' ? 'text-align:right;' : ''}">${escapeHtml(c.label)}</th>`
    )
    .join('');

  const formatPrintCellHtml = (val: unknown): string => {
    const raw = val === null || val === undefined || val === '' ? '—' : String(val);
    if (!raw.includes('\n')) {
      const pillCss = getHtmlPrintPillCss(raw);
      return pillCss ? `<span style="${pillCss}">${escapeHtml(raw)}</span>` : escapeHtml(raw);
    }
    const parts = raw
      .split('\n')
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length === 0) return '—';
    return parts
      .map((part) => {
        const pillCss = getHtmlPrintPillCss(part);
        if (pillCss) {
          return `<div><span style="${pillCss}">${escapeHtml(part)}</span></div>`;
        }
        return `<div>${escapeHtml(part)}</div>`;
      })
      .join('');
  };

  const tbodyRows =
    rows.length === 0
      ? `<tr><td colspan="${Math.max(1, columns.length)}" style="text-align:center;padding:16px;color:#64748b;">No records match current filters.</td></tr>`
      : rows
          .map(
            (r) =>
              `<tr>${columns
                .map(
                  (c) =>
                    `<td style="${c.align === 'right' ? 'text-align:right;font-variant-numeric:tabular-nums;' : ''}">${formatPrintCellHtml(
                      r[c.key]
                    )}</td>`
                )
                .join('')}</tr>`
          )
          .join('');

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    @page { size: A4 ${orientation}; margin: 12mm; }
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      color: #0f172a;
      margin: 0;
      padding: 0;
      font-size: 9.5px;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      border-bottom: 1.5px solid #0f766e;
      padding-bottom: 7px;
      margin-bottom: 10px;
    }
    .title { font-size: 14px; font-weight: 700; margin: 0; }
    .subtitle { font-size: 10px; color: #475569; margin: 2px 0 0 0; }
    .meta { text-align: right; font-size: 9px; color: #475569; }
    table {
      width: 100%;
      border-collapse: collapse;
      table-layout: auto;
    }
    thead { display: table-header-group; }
    tr { page-break-inside: avoid; }
    th {
      background: #f1f5f9;
      color: #0f172a;
      font-weight: 600;
      text-align: left;
      padding: 5px 6px;
      border: 1px solid #cbd5e1;
      font-size: 9px;
    }
    td {
      padding: 4.5px 6px;
      border: 1px solid #e2e8f0;
      vertical-align: top;
      word-break: break-word;
    }
    tr:nth-child(even) td { background: #f8fafc; }
    .footer {
      margin-top: 10px;
      font-size: 8.5px;
      color: #64748b;
      display: flex;
      justify-content: space-between;
    }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <p class="title">Tax Practice Management System — ${escapeHtml(title)}</p>
      <p class="subtitle">${escapeHtml(subtitle)}</p>
    </div>
    <div class="meta">
      <div>Generated: ${escapeHtml(generatedAt)}</div>
      <div>Total Records: ${rows.length}</div>
    </div>
  </div>
  <table>
    <thead><tr>${theadCells}</tr></thead>
    <tbody>${tbodyRows}</tbody>
  </table>
  <div class="footer">
    <span>Tax Practice Management System (Malaysia)</span>
    <span>Confidential Practice Register</span>
  </div>
</body>
</html>`;

  printHtml(html);
}

export interface PrintTableSectionSpec {
  heading: string;
  subtitle: string;
  columns: ExportColumn[];
  rows: Record<string, unknown>[];
  emptyMessage?: string;
  pageBreakBefore?: boolean;
  badgeColumnKey?: string;
  badgeColorKey?: string;
}

export function buildPrintTableSectionCss(): string {
  return `
    .break-before-page {
      break-before: page;
      page-break-before: always;
    }
    .register-section {
      padding-top: 2px;
    }
    .register-header {
      border-bottom: 1.5px solid #0f766e;
      padding-bottom: 5px;
      margin-bottom: 8px;
    }
    .register-title {
      font-size: 13px;
      font-weight: 700;
      color: #0f172a;
      margin: 0;
    }
    .register-subtitle {
      font-size: 8.8px;
      color: #475569;
      margin: 2px 0 0 0;
    }
    table.register-table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
      font-size: 8.2px;
    }
    table.register-table thead { display: table-header-group; }
    table.register-table tr { page-break-inside: avoid; }
    table.register-table th {
      background: #f1f5f9 !important;
      color: #0f172a !important;
      font-weight: 700;
      text-align: left;
      padding: 4.5px 6px;
      border: 0.75px solid #cbd5e1 !important;
      font-size: 8px;
      line-height: 1.25;
    }
    table.register-table td {
      padding: 4px 6px;
      border: 0.75px solid #e2e8f0 !important;
      vertical-align: top;
      color: #0f172a;
      line-height: 1.3;
      word-break: break-word;
      background: #ffffff;
    }
    table.register-table tbody tr:nth-child(even) td {
      background: #f8fafc;
    }
    .register-badge-wrap {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-weight: 600;
    }
    .register-swatch {
      width: 7px;
      height: 7px;
      border-radius: 2px;
      border: 0.5px solid rgba(15,23,42,0.25);
      display: inline-block;
      flex-shrink: 0;
    }
  `;
}

export function buildPrintTableSectionHtml(
  spec: PrintTableSectionSpec,
  colWidthsPct?: string[]
): string {
  const colgroup =
    colWidthsPct && colWidthsPct.length === spec.columns.length
      ? `<colgroup>${colWidthsPct.map((w) => `<col style="width:${w};" />`).join('')}</colgroup>`
      : '';

  const theadCells = spec.columns
    .map(
      (c) =>
        `<th style="${c.align === 'right' ? 'text-align:right;' : ''}">${escapeHtml(c.label)}</th>`
    )
    .join('');

  const tbodyRows =
    spec.rows.length === 0
      ? `<tr><td colspan="${Math.max(1, spec.columns.length)}" style="text-align:center;padding:16px;color:#64748b;font-style:italic;">${escapeHtml(
          spec.emptyMessage || 'No matching events for the selected period.'
        )}</td></tr>`
      : spec.rows
          .map((row) => {
            const cells = spec.columns
              .map((c) => {
                const rawVal = row[c.key];
                const text =
                  rawVal === null || rawVal === undefined || rawVal === '' ? '-' : String(rawVal);
                const alignStyle =
                  c.align === 'right'
                    ? 'text-align:right;font-variant-numeric:tabular-nums;'
                    : '';
                if (spec.badgeColumnKey && c.key === spec.badgeColumnKey) {
                  const swatchColor =
                    spec.badgeColorKey && row[spec.badgeColorKey]
                      ? String(row[spec.badgeColorKey])
                      : '#94a3b8';
                  return `<td style="${alignStyle}"><span class="register-badge-wrap"><span class="register-swatch" style="background:${escapeHtml(
                    swatchColor
                  )};"></span><span>${escapeHtml(text)}</span></span></td>`;
                }
                return `<td style="${alignStyle}">${escapeHtml(text)}</td>`;
              })
              .join('');
            return `<tr>${cells}</tr>`;
          })
          .join('');

  const breakCls = spec.pageBreakBefore !== false ? ' break-before-page' : '';
  return `<section class="register-section${breakCls}">
    <div class="register-header">
      <p class="register-title">${escapeHtml(spec.heading)}</p>
      <p class="register-subtitle">${escapeHtml(spec.subtitle)}</p>
    </div>
    <table class="register-table">
      ${colgroup}
      <thead><tr>${theadCells}</tr></thead>
      <tbody>${tbodyRows}</tbody>
    </table>
  </section>`;
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = (hex || '').replace('#', '').trim();
  if (clean.length !== 6) return [148, 163, 184];
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return [148, 163, 184];
  return [r, g, b];
}

/**
 * Appends a structured multi-page table section (e.g. Complete Event Register)
 * onto an existing jsPDF document, starting on a new page by default.
 */
export function appendPdfTableSection(
  doc: jsPDF,
  spec: PrintTableSectionSpec,
  options: {
    marginX?: number;
    marginTop?: number;
    footerReserve?: number;
    columnWeights?: number[];
  } = {}
): void {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = options.marginX ?? 8;
  const marginTop = options.marginTop ?? 9;
  const footerReserve = options.footerReserve ?? 11;
  const contentWidth = pageWidth - marginX * 2;
  const maxY = pageHeight - footerReserve;

  if (spec.pageBreakBefore !== false) {
    doc.addPage();
  }

  const safeColumns: ExportColumn[] =
    spec.columns.length > 0 ? spec.columns : [{ key: 'value', label: 'Details' }];

  const weights =
    options.columnWeights && options.columnWeights.length === safeColumns.length
      ? options.columnWeights
      : safeColumns.map(() => 1);
  const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
  const colWidths = weights.map((w) => (w / totalWeight) * contentWidth);

  const fontSize = 7.4;
  const lineHeight = 3.6;
  const cellPadX = 1.6;
  const cellPadY = 1.4;

  let y = marginTop;

  const drawSectionHeader = (isContinuation: boolean) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(isContinuation ? 9.5 : 11);
    doc.setTextColor(15, 23, 42);
    doc.text(
      isContinuation ? `${spec.heading} (Continued)` : spec.heading,
      marginX,
      y + 3.8
    );
    y += isContinuation ? 5.2 : 5.8;

    if (!isContinuation && spec.subtitle) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.6);
      doc.setTextColor(71, 85, 105);
      const subLines = doc.splitTextToSize(spec.subtitle, contentWidth) as string[];
      doc.text(subLines, marginX, y + 1.2);
      y += subLines.length * 3.4 + 1.4;
    }

    doc.setDrawColor(15, 118, 110);
    doc.setLineWidth(0.45);
    doc.line(marginX, y, pageWidth - marginX, y);
    y += 2.2;
  };

  const drawTableHeader = () => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(fontSize);
    const headerWrapped = safeColumns.map((col, idx) =>
      doc.splitTextToSize(col.label, Math.max(4, colWidths[idx] - cellPadX * 2)) as string[]
    );
    const maxLines = Math.max(1, ...headerWrapped.map((l) => l.length));
    const headerHeight = maxLines * lineHeight + cellPadY * 2;

    doc.setFillColor(241, 245, 249);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.2);
    doc.rect(marginX, y, contentWidth, headerHeight, 'FD');

    doc.setTextColor(15, 23, 42);
    let x = marginX;
    safeColumns.forEach((col, idx) => {
      if (idx > 0) doc.line(x, y, x, y + headerHeight);
      const lines = headerWrapped[idx];
      const align = col.align === 'right' ? 'right' : 'left';
      const textX = align === 'right' ? x + colWidths[idx] - cellPadX : x + cellPadX;
      lines.forEach((line, lIdx) => {
        doc.text(line, textX, y + cellPadY + (lIdx + 0.78) * lineHeight, { align });
      });
      x += colWidths[idx];
    });
    y += headerHeight;
  };

  drawSectionHeader(false);
  drawTableHeader();

  if (spec.rows.length === 0) {
    doc.setDrawColor(226, 232, 240);
    doc.rect(marginX, y, contentWidth, 9.5, 'S');
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(
      spec.emptyMessage || 'No matching events for the selected period.',
      pageWidth / 2,
      y + 5.8,
      { align: 'center' }
    );
    return;
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(fontSize);

  spec.rows.forEach((row, rowIndex) => {
    const cellLines = safeColumns.map((col, idx) => {
      const rawVal = row[col.key];
      const text =
        rawVal === null || rawVal === undefined || rawVal === '' ? '-' : String(rawVal);
      const swatchReserve = spec.badgeColumnKey === col.key ? 3.4 : 0;
      return doc.splitTextToSize(
        text,
        Math.max(4, colWidths[idx] - cellPadX * 2 - swatchReserve)
      ) as string[];
    });

    const maxLines = Math.max(1, ...cellLines.map((l) => l.length));
    const rowHeight = Math.min(maxLines * lineHeight + cellPadY * 2, maxY - marginTop - 22);

    if (y + rowHeight > maxY) {
      doc.addPage();
      y = marginTop;
      drawSectionHeader(true);
      drawTableHeader();
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(fontSize);
    }

    if (rowIndex % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(marginX, y, contentWidth, rowHeight, 'F');
    }

    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.18);
    doc.rect(marginX, y, contentWidth, rowHeight, 'S');

    let x = marginX;
    safeColumns.forEach((col, idx) => {
      if (idx > 0) {
        doc.setDrawColor(226, 232, 240);
        doc.line(x, y, x, y + rowHeight);
      }

      const isBadgeCol = spec.badgeColumnKey === col.key;
      let textOffsetX = 0;
      if (isBadgeCol) {
        const swatchHex =
          spec.badgeColorKey && row[spec.badgeColorKey]
            ? String(row[spec.badgeColorKey])
            : '#94a3b8';
        const [r, g, b] = parseHexRgb(swatchHex);
        doc.setFillColor(r, g, b);
        doc.setDrawColor(100, 116, 139);
        doc.setLineWidth(0.12);
        doc.rect(x + cellPadX, y + cellPadY + 0.6, 2.2, 2.2, 'FD');
        textOffsetX = 3.2;
      }

      doc.setFont('helvetica', isBadgeCol ? 'bold' : 'normal');
      doc.setFontSize(fontSize);
      doc.setTextColor(15, 23, 42);

      const lines = cellLines[idx];
      const align = col.align === 'right' ? 'right' : 'left';
      const textX =
        align === 'right' ? x + colWidths[idx] - cellPadX : x + cellPadX + textOffsetX;
      const maxFitLines = Math.max(1, Math.floor((rowHeight - cellPadY * 2) / lineHeight));
      lines.slice(0, maxFitLines).forEach((line, lIdx) => {
        doc.text(line, textX, y + cellPadY + (lIdx + 0.78) * lineHeight, { align });
      });

      x += colWidths[idx];
    });

    y += rowHeight;
  });
}

/**
 * Unified helper used across all registers:
 * - When mode === 'pdf' (or boolean true): directly generates & downloads a real A4 PDF file via jsPDF.
 * - When mode === 'print' (or boolean false): prints cleanly via hidden iframe with sandbox-block detection.
 */
export function printRegisterHtml(
  title: string,
  subtitle: string,
  columns: ExportColumn[],
  rows: Record<string, unknown>[],
  pdfMode: boolean | 'pdf' | 'print' = false
): void {
  const isPdf = pdfMode === true || pdfMode === 'pdf';
  if (isPdf) {
    exportTableToPdf(title, subtitle, columns, rows);
  } else {
    printTable(title, subtitle, columns, rows);
  }
}

export const printCurrentTable = printRegisterHtml;

// =============================================================================
// Monthly "Workdone for the month of {Month YYYY}" CP204 / CP204A / CP207 PDF
// =============================================================================
export type Cp204WorkdoneColumnKey =
  | 'cp204'
  | 'cp204a6'
  | 'cp204a9'
  | 'cp204a11'
  | 'cp207';

export interface Cp204WorkdoneRow {
  companyName: string;
  activeColumn: Cp204WorkdoneColumnKey;
  isSubmitted: boolean;
  submittedDateLabel?: string; // dd/mm/yyyy
  remarks: string;
}

export interface Cp204WorkdoneSection {
  heading: string; // e.g. "CP 204 for Dec 2027" | "CP 204A for Jun 2027 (6th revision)"
  rows: Cp204WorkdoneRow[];
}

export interface Cp204WorkdonePdfPayload {
  monthLabel: string; // e.g. "November 2026" or "All Months"
  subtitle?: string; // e.g. "By Submission Month • 18 entries"
  generatedDateDDMMYYYY: string; // dd/mm/yyyy
  columnFyeLabels: Record<Cp204WorkdoneColumnKey, string>;
  sections: Cp204WorkdoneSection[];
  filename?: string;
}

const WORKDONE_CATEGORY_COL_KEYS: readonly Cp204WorkdoneColumnKey[] = [
  'cp204',
  'cp204a6',
  'cp204a9',
  'cp204a11',
  'cp207',
];

/**
 * Exports the monthly "Workdone for the month of {Month YYYY}" checklist PDF
 * with repeating headers/footers, alphabetical category sections, vector checkmarks,
 * and billing/instalment remarks.
 */
export function exportCp204WorkdonePdf(payload: Cp204WorkdonePdfPayload): void {
  try {
    const doc = new jsPDF({
      orientation: 'landscape',
      unit: 'mm',
      format: 'a4',
    });

    const pageWidth = 297;
    const pageHeight = 210;
    const marginX = 10;
    const marginTop = 10;
    const footerReserve = 13;
    const contentWidth = pageWidth - marginX * 2; // 277mm
    const maxY = pageHeight - footerReserve;

    // Exact 7 columns: Company Name | CP204 ({FYE}) | CP204A-6th ({FYE}) | CP204A-9th ({FYE}) | CP204A-11th ({FYE}) | CP207 ({FYE}) | Remarks
    const fye = payload.columnFyeLabels;
    const columns: Array<{
      key: 'companyName' | Cp204WorkdoneColumnKey | 'remarks';
      label: string;
      width: number;
      align: 'left' | 'center';
    }> = [
      { key: 'companyName', label: 'Company Name', width: 78, align: 'left' },
      { key: 'cp204', label: `CP204 (${fye.cp204 || 'FYE'})`, width: 26, align: 'center' },
      { key: 'cp204a6', label: `CP204A-6th (${fye.cp204a6 || 'FYE'})`, width: 28, align: 'center' },
      { key: 'cp204a9', label: `CP204A-9th (${fye.cp204a9 || 'FYE'})`, width: 28, align: 'center' },
      {
        key: 'cp204a11',
        label: `CP204A-11th (${fye.cp204a11 || 'FYE'})`,
        width: 28,
        align: 'center',
      },
      { key: 'cp207', label: `CP207 (${fye.cp207 || 'FYE'})`, width: 24, align: 'center' },
      { key: 'remarks', label: 'Remarks', width: 65, align: 'left' },
    ];

    const colX: number[] = [];
    let runningX = marginX;
    for (const c of columns) {
      colX.push(runningX);
      runningX += c.width;
    }

    const fontSize = 8;
    const lineHeight = 3.5;
    const cellPadX = 1.8;
    const cellPadY = 1.4;

    const headerTitle = `Workdone for the month of ${payload.monthLabel}`;
    const totalRows = payload.sections.reduce((sum, s) => sum + s.rows.length, 0);

    let y = marginTop;

    const drawPageHeader = () => {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(12);
      doc.setTextColor(15, 23, 42);
      doc.text(headerTitle, marginX, y + 4.2);

      if (payload.subtitle) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8);
        doc.setTextColor(71, 85, 105);
        doc.text(payload.subtitle, pageWidth - marginX, y + 4.0, { align: 'right' });
      }

      y += 6.2;
      doc.setDrawColor(15, 118, 110);
      doc.setLineWidth(0.5);
      doc.line(marginX, y, pageWidth - marginX, y);
      y += 2.4;
    };

    const drawTableHeader = () => {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.8);
      const wrappedHeaders = columns.map((c) =>
        doc.splitTextToSize(c.label, Math.max(8, c.width - cellPadX * 2)) as string[]
      );
      const maxHeaderLines = Math.max(1, ...wrappedHeaders.map((l) => l.length));
      const headerHeight = maxHeaderLines * 3.4 + cellPadY * 2;

      doc.setFillColor(241, 245, 249);
      doc.setDrawColor(148, 163, 184);
      doc.setLineWidth(0.22);
      doc.rect(marginX, y, contentWidth, headerHeight, 'FD');

      doc.setTextColor(15, 23, 42);
      columns.forEach((col, idx) => {
        if (idx > 0) {
          doc.setDrawColor(203, 213, 225);
          doc.line(colX[idx], y, colX[idx], y + headerHeight);
        }
        const lines = wrappedHeaders[idx];
        const blockH = lines.length * 3.4;
        const startY = y + (headerHeight - blockH) / 2 + 2.6;
        lines.forEach((line, lIdx) => {
          const tx =
            col.align === 'center' ? colX[idx] + col.width / 2 : colX[idx] + cellPadX;
          doc.text(line, tx, startY + lIdx * 3.4, { align: col.align });
        });
      });

      y += headerHeight;
    };

    const drawVectorCheckmark = (cx: number, cy: number) => {
      doc.setDrawColor(4, 120, 87);
      doc.setLineWidth(0.5);
      doc.line(cx - 1.5, cy, cx - 0.35, cy + 1.25);
      doc.line(cx - 0.35, cy + 1.25, cx + 1.85, cy - 1.35);
    };

    const startNewPage = () => {
      doc.addPage();
      y = marginTop;
      drawPageHeader();
      drawTableHeader();
    };

    drawPageHeader();
    drawTableHeader();

    const columnTotals: Record<Cp204WorkdoneColumnKey, number> = {
      cp204: 0,
      cp204a6: 0,
      cp204a9: 0,
      cp204a11: 0,
      cp207: 0,
    };

    if (totalRows === 0) {
      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.2);
      doc.rect(marginX, y, contentWidth, 10, 'S');
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(8.5);
      doc.setTextColor(100, 116, 139);
      doc.text(
        'No matching CP204 / CP204A / CP207 records for the selected period.',
        pageWidth / 2,
        y + 6.2,
        { align: 'center' }
      );
      y += 10;
    } else {
      const sectionHeaderH = 6.2;

      for (const section of payload.sections) {
        if (section.rows.length === 0) continue;

        // Avoid orphaned section header at bottom of page
        if (y + sectionHeaderH + 8 > maxY) {
          startNewPage();
        }

        // Bold section header row spanning all 7 columns
        doc.setFillColor(240, 253, 250);
        doc.setDrawColor(148, 163, 184);
        doc.setLineWidth(0.22);
        doc.rect(marginX, y, contentWidth, sectionHeaderH, 'FD');

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.3);
        doc.setTextColor(15, 118, 110);
        doc.text(section.heading, marginX + cellPadX, y + 4.3);

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.4);
        doc.setTextColor(71, 85, 105);
        doc.text(
          `${section.rows.length} ${section.rows.length === 1 ? 'company' : 'companies'}`,
          marginX + contentWidth - cellPadX,
          y + 4.2,
          { align: 'right' }
        );
        y += sectionHeaderH;

        section.rows.forEach((row, rowIdx) => {
          columnTotals[row.activeColumn] += 1;

          doc.setFont('helvetica', 'normal');
          doc.setFontSize(fontSize);

          const nameLines = doc.splitTextToSize(
            row.companyName || '—',
            columns[0].width - cellPadX * 2
          ) as string[];
          const remarkText = (row.remarks || '').trim();
          const remarkLines = remarkText
            ? (doc.splitTextToSize(
                remarkText,
                columns[6].width - cellPadX * 2
              ) as string[])
            : [];

          const minTickRowH = row.submittedDateLabel ? 8.2 : 6.6;
          const textRowH =
            Math.max(1, nameLines.length, remarkLines.length) * lineHeight + cellPadY * 2;
          const rowHeight = Math.max(minTickRowH, textRowH);

          if (y + rowHeight > maxY) {
            startNewPage();
          }

          if (rowIdx % 2 === 1) {
            doc.setFillColor(248, 250, 252);
            doc.rect(marginX, y, contentWidth, rowHeight, 'F');
          }

          doc.setDrawColor(203, 213, 225);
          doc.setLineWidth(0.18);
          doc.rect(marginX, y, contentWidth, rowHeight, 'S');

          for (let cIdx = 1; cIdx < columns.length; cIdx += 1) {
            doc.line(colX[cIdx], y, colX[cIdx], y + rowHeight);
          }

          // Col 0: Company Name
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(fontSize);
          doc.setTextColor(15, 23, 42);
          nameLines.forEach((line, lIdx) => {
            doc.text(line, colX[0] + cellPadX, y + cellPadY + (lIdx + 0.78) * lineHeight);
          });

          // Cols 1..5: Category checkmark / submitted date
          WORKDONE_CATEGORY_COL_KEYS.forEach((colKey, idx) => {
            if (row.activeColumn !== colKey) return;
            const colIndex = idx + 1;
            const centerX = colX[colIndex] + columns[colIndex].width / 2;

            if (row.isSubmitted) {
              if (row.submittedDateLabel) {
                drawVectorCheckmark(centerX, y + 2.9);
                doc.setFont('helvetica', 'normal');
                doc.setFontSize(6.6);
                doc.setTextColor(71, 85, 105);
                doc.text(row.submittedDateLabel, centerX, y + 6.9, { align: 'center' });
              } else {
                drawVectorCheckmark(centerX, y + rowHeight / 2);
              }
            } else {
              doc.setFont('helvetica', 'italic');
              doc.setFontSize(7.2);
              doc.setTextColor(180, 83, 9);
              doc.text('Pending', centerX, y + rowHeight / 2 + 1.0, { align: 'center' });
            }
          });

          // Col 6: Remarks
          if (remarkLines.length > 0) {
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(7.6);
            doc.setTextColor(51, 65, 85);
            remarkLines.forEach((line, lIdx) => {
              doc.text(line, colX[6] + cellPadX, y + cellPadY + (lIdx + 0.78) * lineHeight);
            });
          }

          y += rowHeight;
        });
      }

      // Total summary row at the bottom
      const totalRowH = 6.8;
      if (y + totalRowH > maxY) {
        startNewPage();
      }
      doc.setFillColor(241, 245, 249);
      doc.setDrawColor(148, 163, 184);
      doc.setLineWidth(0.24);
      doc.rect(marginX, y, contentWidth, totalRowH, 'FD');

      for (let cIdx = 1; cIdx < columns.length; cIdx += 1) {
        doc.line(colX[cIdx], y, colX[cIdx], y + totalRowH);
      }

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(15, 23, 42);
      doc.text('TOTAL', colX[0] + cellPadX, y + 4.6);

      WORKDONE_CATEGORY_COL_KEYS.forEach((colKey, idx) => {
        const colIndex = idx + 1;
        const count = columnTotals[colKey];
        const centerX = colX[colIndex] + columns[colIndex].width / 2;
        doc.text(count > 0 ? String(count) : '—', centerX, y + 4.6, { align: 'center' });
      });

      doc.text(
        `Total Entries: ${totalRows}`,
        colX[6] + cellPadX,
        y + 4.6
      );
    }

    // Footer on EVERY page: generation date (dd/mm/yyyy) + Page X of Y
    const totalPages = doc.getNumberOfPages();
    for (let p = 1; p <= totalPages; p += 1) {
      doc.setPage(p);
      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.25);
      doc.line(marginX, pageHeight - 9.5, pageWidth - marginX, pageHeight - 9.5);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.6);
      doc.setTextColor(100, 116, 139);
      doc.text(`Generated: ${payload.generatedDateDDMMYYYY}`, marginX, pageHeight - 5.4);
      doc.text(`Page ${p} of ${totalPages}`, pageWidth - marginX, pageHeight - 5.4, {
        align: 'right',
      });
    }

    const safeFile =
      payload.filename && payload.filename.endsWith('.pdf')
        ? payload.filename
        : `Workdone_${sanitizeFilenameBase(payload.monthLabel)}.pdf`;

    const blob = doc.output('blob');
    triggerBlobDownload(blob, safeFile);
    showToast(`Downloaded ${safeFile}`, 'success', 3200);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    showToast(`Workdone PDF export failed: ${msg}`, 'error');
  }
}
