import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import { showToast } from './toast';
import type { ClientRecord, TaxJob } from '../types/tpms';
import {
  clampLetterheadLogoHeightPx,
  DEFAULT_FIRM_LETTERHEAD,
  FirmLetterheadConfig,
  getEffectiveLetterheadLogoSrc,
  getFirmMonogram,
  hexToRgbTuple,
  loadFirmLetterheadConfig,
  normalizeFirmLetterheadConfig,
  prepareSvgDataUrlForRasterization,
  sanitizeLetterheadWebsite,
} from '../modules/Correspondence/letterTemplates';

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
    const bizName = String(
      row.businessName ?? row['Business Name'] ?? row['Business / Trade Name'] ?? ''
    ).trim();
    const bizSsm = String(row.businessSsmNo ?? row['Business SSM No.'] ?? '').trim();
    const bizHistoryArr = row.businessHistory;
    const hasBizHistory =
      (Array.isArray(bizHistoryArr) && bizHistoryArr.length > 0) ||
      (typeof row._businessHistoryCount === 'number' && row._businessHistoryCount > 0);
    if (!bizName && !bizSsm && !hasBizHistory) {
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

export interface IndividualBusinessSummary {
  hasBusiness: boolean;
  hasActiveBusiness: boolean;
  businessName: string;
  businessCount: number;
  businessType: string;
  businessSsmNo: string;
  businessENumber: string;
  businessStatus: string;
  businessNatureSource: string;
  fyeYa: string;
  icOrRegNo: string;
  latestYa: string;
}

export interface IndividualClientBusinessRow extends Record<string, string | number> {
  _id: string;
  _hasBusiness: 'Yes' | 'No';
  _hasActiveBusiness: 'Yes' | 'No';
  _businessHistoryCount: number;
  clientId: string;
  clientName: string;
  category: string;
  tin: string;
  icOrRegNo: string;
  businessName: string;
  businessNatureSource: string;
  businessType: string;
  businessSsmNo: string;
  businessENumber: string;
  businessStatus: string;
  fyeYa: string;
  taxPic: string;
  clientStatus: string;
  contactNo: string;
  email: string;
}

export const INDIVIDUAL_BUSINESS_EXPORT_COLUMNS: ExportColumn[] = [
  { key: 'clientId', label: 'Client ID' },
  { key: 'clientName', label: 'Client Name' },
  { key: 'category', label: 'Category' },
  { key: 'tin', label: 'TIN' },
  { key: 'icOrRegNo', label: 'IC / Reg. No.' },
  { key: 'businessName', label: 'Business / Trade Name' },
  { key: 'businessNatureSource', label: 'Business Nature / Source' },
  { key: 'businessSsmNo', label: 'Business SSM No.' },
  { key: 'businessENumber', label: 'Business E No.' },
  { key: 'businessStatus', label: 'Business Status' },
  { key: 'fyeYa', label: 'FYE / YA' },
  { key: 'taxPic', label: 'PIC' },
  { key: 'clientStatus', label: 'Status' },
  { key: 'contactNo', label: 'Contact No.' },
  { key: 'email', label: 'Email' },
];

const INDIV_SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

function isClosedBizStatus(status?: string | null): boolean {
  const norm = (status ?? '').trim().toLowerCase();
  return (
    norm === 'ceased' ||
    norm === 'closed' ||
    norm === 'closed / ceased' ||
    norm === 'closed/ceased' ||
    norm === 'inactive' ||
    norm === 'terminated'
  );
}

function pushUniqueCi(list: string[], value?: string | null): void {
  const clean = (value ?? '').trim();
  if (!clean) return;
  const lower = clean.toLowerCase();
  if (!list.some((item) => item.toLowerCase() === lower)) {
    list.push(clean);
  }
}

function normalizeClientKeyForLookup(id?: string | null): string {
  return (id ?? '').replace(/\s+/g, '').toUpperCase();
}

function parseSimpleFyeMonth(raw?: string | number | null): number | null {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (!s) return null;
  const numMatch = /^0?([1-9]|1[0-2])(?:\.0+)?$/.exec(s);
  if (numMatch) return Number(numMatch[1]);
  const isoMatch = /^\d{4}-(\d{1,2})-\d{1,2}$/.exec(s);
  if (isoMatch) {
    const m = Number(isoMatch[1]);
    return m >= 1 && m <= 12 ? m : null;
  }
  const dmyMatch = /^\d{1,2}[/-](\d{1,2})(?:[/-]\d{2,4})?$/.exec(s);
  if (dmyMatch) {
    const m = Number(dmyMatch[2]);
    return m >= 1 && m <= 12 ? m : null;
  }
  const prefixMatch = /^(?:fye\s*|m)?0?([1-9]|1[0-2])(?:\s*[-–—/]|$)/i.exec(s);
  if (prefixMatch) {
    const m = Number(prefixMatch[1]);
    return m >= 1 && m <= 12 ? m : null;
  }
  const lower = s.toLowerCase();
  for (let i = 0; i < INDIV_SHORT_MONTHS.length; i += 1) {
    if (lower.includes(INDIV_SHORT_MONTHS[i].toLowerCase())) {
      return i + 1;
    }
  }
  return null;
}

function extractYearDigits(raw?: string | null): number | null {
  const m = /\b(19\d{2}|20\d{2})\b/.exec((raw ?? '').trim());
  return m ? Number(m[1]) : null;
}

/**
 * Extracts normalized Individual & Business Info fields from an in-memory ClientRecord
 * (plus optional linked TaxJobs for latest YA / Form B inference).
 */
export function extractClientBusinessSummary(
  client: ClientRecord,
  linkedJobs: TaxJob[] = []
): IndividualBusinessSummary {
  const historyRows = Array.isArray(client.businessHistory) ? client.businessHistory : [];

  // Sort history so primary & operating rows appear first
  const sortedHistory = [...historyRows].sort((a, b) => {
    const aPrimary = a.isPrimary ? 1 : 0;
    const bPrimary = b.isPrimary ? 1 : 0;
    if (aPrimary !== bPrimary) return bPrimary - aPrimary;
    const aActive = !(a.endDate ?? '').trim() && !isClosedBizStatus(a.status) ? 1 : 0;
    const bActive = !(b.endDate ?? '').trim() && !isClosedBizStatus(b.status) ? 1 : 0;
    return bActive - aActive;
  });

  const names: string[] = [];
  const types: string[] = [];
  const ssms: string[] = [];
  const eNums: string[] = [];
  const statuses: string[] = [];
  let hasActiveBizRecord = false;

  for (const row of sortedHistory) {
    pushUniqueCi(names, row.businessName);
    pushUniqueCi(types, row.businessType);
    pushUniqueCi(ssms, row.ssmNo);
    pushUniqueCi(eNums, row.eNumber);
    pushUniqueCi(statuses, row.status);
    const hasEnd = Boolean((row.endDate ?? '').trim());
    const stLower = (row.status ?? '').trim().toLowerCase();
    if (!hasEnd && !isClosedBizStatus(stLower) && stLower !== 'dormant') {
      if ((row.businessName ?? '').trim() || (row.ssmNo ?? '').trim() || (row.businessType ?? '').trim()) {
        hasActiveBizRecord = true;
      }
    }
  }

  pushUniqueCi(names, client.businessName);
  pushUniqueCi(types, client.businessType);
  pushUniqueCi(ssms, client.businessSsmNo);
  pushUniqueCi(eNums, client.businessENumber);
  pushUniqueCi(eNums, client.eNumber);

  if ((client.businessName ?? '').trim() || (client.businessSsmNo ?? '').trim()) {
    pushUniqueCi(statuses, client.businessStatus);
    if (sortedHistory.length === 0 && !isClosedBizStatus(client.businessStatus)) {
      const stLower = (client.businessStatus ?? '').trim().toLowerCase();
      if (stLower !== 'dormant') {
        hasActiveBizRecord = true;
      }
    }
  }

  const incomeTypes = Array.isArray(client.incomeTypes)
    ? client.incomeTypes.map((s) => String(s).trim()).filter(Boolean)
    : [];
  const incomeLower = incomeTypes.map((s) => s.toLowerCase());

  const hasBusinessIncomeTag = incomeLower.some(
    (s) =>
      s.includes('form b)') ||
      s.includes('business') ||
      s.includes('sole prop') ||
      s.includes('partnership')
  );
  const hasFormBJob = linkedJobs.some((j) => {
    const jt = `${j.jobType || ''} ${j.formType || ''}`.toLowerCase();
    return /\bform\s*b\b/.test(jt);
  });

  const hasRecordedBiz =
    names.length > 0 || ssms.length > 0 || sortedHistory.length > 0 || types.length > 0;
  const hasActiveBusiness = hasActiveBizRecord || hasBusinessIncomeTag || hasFormBJob;
  const hasBusiness = hasRecordedBiz || hasBusinessIncomeTag || hasFormBJob;

  // Build crisp Business Nature / Source indicator
  const sourceParts: string[] = [];
  if (client.category === 'Individual') {
    if (incomeTypes.length > 0) {
      for (const raw of incomeTypes) {
        const norm = raw.toLowerCase();
        if (norm.includes('form tp') || norm.includes('deceased')) {
          pushUniqueCi(sourceParts, 'Deceased (Form TP)');
        } else if (norm.includes('form m') || norm.includes('non-resident')) {
          pushUniqueCi(sourceParts, 'Non-Resident (Form M)');
        } else if (norm.includes('business') || norm.includes('sole prop') || norm.includes('form b)')) {
          pushUniqueCi(sourceParts, 'Business (Form B)');
        } else if (norm.includes('partnership')) {
          pushUniqueCi(sourceParts, 'Partnership');
        } else if (norm.includes('rental') || norm.includes('investment')) {
          pushUniqueCi(sourceParts, 'Rental / Investment');
        } else if (norm.includes('employment') || norm.includes('form be')) {
          pushUniqueCi(sourceParts, 'Employment (Form BE)');
        } else {
          pushUniqueCi(sourceParts, raw);
        }
      }
      if (hasActiveBizRecord && !sourceParts.some((p) => p.toLowerCase().includes('business') || p.toLowerCase().includes('form b'))) {
        sourceParts.unshift('Business (Form B)');
      }
    } else if (hasActiveBusiness) {
      sourceParts.push('Business (Form B)');
    } else if (hasRecordedBiz) {
      sourceParts.push('Non-Business (Form BE) · Past Business');
    } else {
      sourceParts.push('Non-Business (Form BE)');
    }
  } else if (client.category === 'Partnership') {
    sourceParts.push('Partnership (Form P)');
  } else if ((client.category || '').toLowerCase().includes('society') || (client.category || '').toLowerCase().includes('association')) {
    sourceParts.push('Society / Association (Form TF)');
  } else if (client.category === 'Other') {
    sourceParts.push(hasBusiness ? 'Other — Business Source' : 'Other — Non-Corporate');
  } else {
    sourceParts.push('Corporate (Form C)');
  }

  const businessTypeText = types.join('; ');
  const sourceBase = sourceParts.join(', ');
  let businessNatureSource = sourceBase;
  if (businessTypeText) {
    const baseLower = sourceBase.toLowerCase();
    const nonRedundantTypes = types.filter((t) => !baseLower.includes(t.toLowerCase()));
    if (nonRedundantTypes.length > 0) {
      businessNatureSource = `${sourceBase} — ${nonRedundantTypes.join('; ')}`;
    }
  }

  // Compute FYE / YA
  const fyeMonthNum = parseSimpleFyeMonth(client.fye);
  const fyeLabel = fyeMonthNum
    ? `FYE ${String(fyeMonthNum).padStart(2, '0')} (${INDIV_SHORT_MONTHS[fyeMonthNum - 1]})`
    : client.category === 'Individual'
    ? '31 Dec'
    : '';

  let maxYaYear: number | null = null;
  for (const j of linkedJobs) {
    const y = extractYearDigits(j.ya);
    if (y && (maxYaYear === null || y > maxYaYear)) maxYaYear = y;
  }
  if (Array.isArray(client.yaMonitoring)) {
    for (const ym of client.yaMonitoring) {
      const y = extractYearDigits(ym.ya);
      if (y && (maxYaYear === null || y > maxYaYear)) maxYaYear = y;
    }
  }
  const firstYaYear = extractYearDigits(client.firstYA || client.firstYa);
  if (maxYaYear === null && firstYaYear !== null) {
    maxYaYear = firstYaYear;
  }

  const latestYa = maxYaYear ? `YA ${maxYaYear}` : (client.firstYA || client.firstYa || '').trim();
  const fyeYa = [fyeLabel, latestYa].filter(Boolean).join(' / ');

  const icRaw = (client.companyNo || '').trim();
  const icOrRegNo = icRaw || ssms[0] || '';

  return {
    hasBusiness,
    hasActiveBusiness,
    businessName: names.join('; '),
    businessCount: Math.max(names.length, sortedHistory.length),
    businessType: businessTypeText,
    businessSsmNo: ssms.join('; '),
    businessENumber: eNums.join('; '),
    businessStatus: hasRecordedBiz ? statuses.join('; ') || (hasActiveBizRecord ? 'Active' : '') : '',
    businessNatureSource,
    fyeYa,
    icOrRegNo,
    latestYa,
  };
}

/**
 * Maps a filtered list of clients (plus optional in-memory jobs for YA/Form B context)
 * into flat rows ready for table display and Excel/CSV export with all business info columns.
 */
export function buildIndividualBusinessRows(
  clients: ClientRecord[],
  jobs: TaxJob[] = [],
  emptyPlaceholder = ''
): IndividualClientBusinessRow[] {
  const jobsByDocId = new Map<string, TaxJob[]>();
  const jobsByClientId = new Map<string, TaxJob[]>();

  for (const j of jobs) {
    if (j.clientDocId) {
      const list = jobsByDocId.get(j.clientDocId) || [];
      list.push(j);
      jobsByDocId.set(j.clientDocId, list);
    }
    const normCid = normalizeClientKeyForLookup(j.clientId);
    if (normCid) {
      const list = jobsByClientId.get(normCid) || [];
      list.push(j);
      jobsByClientId.set(normCid, list);
    }
  }

  const fill = (val: string) => val.trim() || emptyPlaceholder;

  return clients.map((c) => {
    const byDoc = c.id ? jobsByDocId.get(c.id) || [] : [];
    const byCid = jobsByClientId.get(normalizeClientKeyForLookup(c.clientId)) || [];
    const linkedJobs = byDoc.length > 0 ? byDoc : byCid;
    const summary = extractClientBusinessSummary(c, linkedJobs);
    const contactNo = [c.phone, c.secondaryPhone]
      .map((s) => (s || '').trim())
      .filter(Boolean)
      .join(' / ');

    return {
      _id: c.id || c.clientId,
      _hasBusiness: summary.hasBusiness ? 'Yes' : 'No',
      _hasActiveBusiness: summary.hasActiveBusiness ? 'Yes' : 'No',
      _businessHistoryCount: Array.isArray(c.businessHistory) ? c.businessHistory.length : 0,
      clientId: fill(c.clientId || ''),
      clientName: fill(c.clientName || ''),
      category: fill(c.category || 'Individual'),
      tin: fill(c.tin || ''),
      icOrRegNo: fill(summary.icOrRegNo),
      businessName: fill(summary.businessName),
      businessNatureSource: fill(summary.businessNatureSource),
      businessType: fill(summary.businessType),
      businessSsmNo: fill(summary.businessSsmNo),
      businessENumber: fill(summary.businessENumber),
      businessStatus: fill(summary.businessStatus),
      fyeYa: fill(summary.fyeYa),
      taxPic: fill(c.taxPic || ''),
      clientStatus: fill(c.clientStatus || 'Active'),
      contactNo: fill(contactNo),
      email: fill(c.email || ''),
    };
  });
}

export function exportIndividualClientsWithBusinessExcel(
  clients: ClientRecord[],
  jobs: TaxJob[] = [],
  filename?: string
): void {
  const today = new Date().toISOString().slice(0, 10);
  const rows = buildIndividualBusinessRows(clients, jobs, '');
  exportToExcel(
    filename || `TPMS_Individual_Clients_Business_Info_${today}.xlsx`,
    'Individual_Business_List',
    INDIVIDUAL_BUSINESS_EXPORT_COLUMNS,
    rows
  );
}

export function exportIndividualClientsWithBusinessCsv(
  clients: ClientRecord[],
  jobs: TaxJob[] = [],
  filename?: string
): void {
  const today = new Date().toISOString().slice(0, 10);
  const rows = buildIndividualBusinessRows(clients, jobs, '');
  exportToCsv(
    filename || `TPMS_Individual_Clients_Business_Info_${today}.csv`,
    INDIVIDUAL_BUSINESS_EXPORT_COLUMNS,
    rows
  );
}

export interface AllClientsSummaryRow extends Record<string, string | number> {
  _id: string;
  _hasBusiness: 'Yes' | 'No';
  clientId: string;
  clientName: string;
  entityType: string;
  businessName: string;
  tin: string;
  eNumber: string;
  tuPic: string;
  taxPic: string;
  clientStatus: string;
}

export const ALL_CLIENTS_SUMMARY_EXPORT_COLUMNS: ExportColumn[] = [
  { key: 'clientId', label: 'Client ID' },
  { key: 'clientName', label: 'Client Name' },
  { key: 'entityType', label: 'Entity Type' },
  { key: 'businessName', label: 'Business / Trade Name' },
  { key: 'tin', label: 'TIN No.' },
  { key: 'eNumber', label: 'E Number' },
  { key: 'tuPic', label: 'TU PIC' },
  { key: 'taxPic', label: 'Tax PIC' },
  { key: 'clientStatus', label: 'Status' },
];

/**
 * Builds summary rows for ALL clients (Corporate, Individual, Partnership, Society, Other)
 * from already-loaded in-memory ClientRecord data (zero extra Firestore queries).
 */
export function buildAllClientsSummaryRows(
  clients: ClientRecord[],
  emptyPlaceholder = '—'
): AllClientsSummaryRow[] {
  const fill = (val?: string | null) => (val ?? '').trim() || emptyPlaceholder;

  return clients.map((c) => {
    const isIndividual = c.category === 'Individual';
    const bizSummary = extractClientBusinessSummary(c);

    // Collect effective E Number starting with client.eNumber, then businessENumber & businessHistory
    const eNums: string[] = [];
    pushUniqueCi(eNums, c.eNumber);
    pushUniqueCi(eNums, c.businessENumber);
    if (Array.isArray(c.businessHistory)) {
      const sortedHist = [...c.businessHistory].sort((a, b) => {
        const aPrimary = a.isPrimary ? 1 : 0;
        const bPrimary = b.isPrimary ? 1 : 0;
        if (aPrimary !== bPrimary) return bPrimary - aPrimary;
        const aActive = !(a.endDate ?? '').trim() && !isClosedBizStatus(a.status) ? 1 : 0;
        const bActive = !(b.endDate ?? '').trim() && !isClosedBizStatus(b.status) ? 1 : 0;
        return bActive - aActive;
      });
      for (const h of sortedHist) {
        pushUniqueCi(eNums, h.eNumber);
      }
    }

    const resolvedBizName = isIndividual ? bizSummary.businessName : '';
    const tuPicVal = (c.accountPic || c.account || '').trim();

    return {
      _id: c.id || c.clientId,
      _hasBusiness: isIndividual && Boolean(resolvedBizName) ? 'Yes' : 'No',
      clientId: fill(c.clientId),
      clientName: fill(c.clientName),
      entityType: fill(c.category || 'Corporate'),
      businessName: resolvedBizName || '—',
      tin: fill(c.tin),
      eNumber: fill(eNums.join('; ')),
      tuPic: fill(tuPicVal),
      taxPic: fill(c.taxPic),
      clientStatus: fill(c.clientStatus || 'Active'),
    };
  });
}

export function exportAllClientsSummaryExcel(
  rows: Array<Record<string, unknown>>,
  filename?: string
): void {
  const today = new Date().toISOString().slice(0, 10);
  exportToExcel(
    filename || `TPMS_All_Clients_Summary_${today}.xlsx`,
    'All_Clients_Summary',
    ALL_CLIENTS_SUMMARY_EXPORT_COLUMNS,
    rows
  );
}

export function exportAllClientsSummaryCsv(
  rows: Array<Record<string, unknown>>,
  filename?: string
): void {
  const today = new Date().toISOString().slice(0, 10);
  exportToCsv(
    filename || `TPMS_All_Clients_Summary_${today}.csv`,
    ALL_CLIENTS_SUMMARY_EXPORT_COLUMNS,
    rows
  );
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

export interface PrintHtmlOptions {
  waitForFonts?: boolean;
  onBeforePrint?: () => void;
  onSandboxBlocked?: () => void;
}

/**
 * Popup-free printing using a hidden iframe. Never calls window.open().
 * Detects sandbox-blocked print() calls and either invokes `onSandboxBlocked`
 * or displays an actionable warning toast.
 */
export function printHtml(html: string, options: PrintHtmlOptions = {}): void {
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
      if (options.onSandboxBlocked) {
        options.onSandboxBlocked();
      } else {
        showToast(SANDBOX_PRINT_BLOCKED_MSG, 'warning', 7000);
      }
      return;
    }

    let triggered = false;
    const runPrint = async () => {
      if (triggered || !contentWin) return;
      triggered = true;

      if (options.waitForFonts && contentDoc.fonts?.ready) {
        try {
          await Promise.race([
            contentDoc.fonts.ready.catch(() => undefined),
            new Promise<void>((resolve) => window.setTimeout(resolve, 900)),
          ]);
        } catch {
          // Ignore font readiness check errors and proceed to print
        }
      }

      if (cleanedUp || !contentWin) return;

      let beforePrintFired = false;
      const onBeforePrint = () => {
        beforePrintFired = true;
        options.onBeforePrint?.();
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
        if (options.onSandboxBlocked) {
          options.onSandboxBlocked();
        } else {
          showToast(SANDBOX_PRINT_BLOCKED_MSG, 'warning', 7000);
        }
        return;
      }

      // If running inside a sandboxed preview frame without allow-modals,
      // Chrome silently ignores print() and never fires beforeprint.
      window.setTimeout(() => {
        if (!beforePrintFired) {
          cleanup();
          if (options.onSandboxBlocked) {
            options.onSandboxBlocked();
          } else {
            showToast(SANDBOX_PRINT_BLOCKED_MSG, 'warning', 7000);
          }
        }
      }, 250);

      // Safety fallback cleanup
      window.setTimeout(cleanup, 60000);
    };

    iframe.onload = () => {
      void runPrint();
    };
    contentDoc.open();
    contentDoc.write(html);
    contentDoc.close();

    // Fallback in case onload does not fire after document.write() in some browsers
    window.setTimeout(() => {
      void runPrint();
    }, options.waitForFonts ? 1300 : 250);
  } catch (err) {
    cleanup();
    if (options.onSandboxBlocked) {
      options.onSandboxBlocked();
    } else {
      const msg = err instanceof Error ? err.message : String(err);
      showToast(`${SANDBOX_PRINT_BLOCKED_MSG} (${msg})`, 'warning', 7000);
    }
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
  columnKey?: Cp204WorkdoneColumnKey;
  rows: Cp204WorkdoneRow[];
}

export interface Cp204WorkdonePdfPayload {
  monthLabel: string; // e.g. "November 2026" or "All Months"
  subtitle?: string; // e.g. "By Submission Month | 18 entries"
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
 * Normalizes arbitrary Unicode text to clean printable ASCII so jsPDF's built-in
 * Type1 Helvetica (/WinAnsiEncoding) never falls back to garbled UTF-16BE output
 * or renders stray glyphs across columns.
 */
function sanitizePdfText(value: unknown, preserveNewlines = false): string {
  if (value === null || value === undefined) return '';
  let str = String(value);

  // Normalize common Unicode punctuation & symbols to safe ASCII equivalents
  str = str
    .replace(/[\u2014\u2013\u2212]/g, '-') // em-dash, en-dash, minus
    .replace(/[\u2018\u2019\u201A\u2032]/g, "'") // curly single quotes
    .replace(/[\u201C\u201D\u201E\u2033]/g, '"') // curly double quotes
    .replace(/\u2026/g, '...') // ellipsis
    .replace(/[\u2022\u00B7\u25CF\u25AA]/g, '|') // bullets / middle dots
    .replace(/[\u00A0\u2000-\u200B\u202F\u205F\u3000\uFEFF]/g, ' ') // special spaces / zero-width
    .replace(/[\u2713\u2714\u2705\u2611]/g, '') // checkmarks (rendered as vector graphics)
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, ' ');

  // Strip any remaining characters outside printable ASCII (0x20..0x7E) and optional \n
  if (preserveNewlines) {
    str = str.replace(/[^\x20-\x7E\n]/g, '');
    return str
      .split('\n')
      .map((line) => line.replace(/ {2,}/g, ' ').trim())
      .filter(Boolean)
      .join('\n');
  }

  str = str.replace(/[^\x20-\x7E]/g, ' ');
  return str.replace(/ {2,}/g, ' ').trim();
}

/**
 * Wraps sanitized text strictly within `maxWidthMm` using the currently active
 * jsPDF font/size, breaking ultra-long unbroken tokens character-by-character so
 * cell text never overflows column borders or gets clipped.
 */
function wrapPdfTextStrict(doc: jsPDF, text: string, maxWidthMm: number): string[] {
  const safeMax = Math.max(6, maxWidthMm);
  const cleaned = sanitizePdfText(text, true);
  if (!cleaned) return [];

  const result: string[] = [];
  const paragraphs = cleaned.split('\n');

  for (const para of paragraphs) {
    if (!para) continue;
    const initialLines = doc.splitTextToSize(para, safeMax) as string[];
    for (const rawLine of initialLines) {
      const line = rawLine.trim();
      if (!line) continue;
      if (doc.getTextWidth(line) <= safeMax + 0.05) {
        result.push(line);
        continue;
      }
      // Hard-split any unbroken token (e.g. long URL/reference) that still exceeds safeMax
      let current = '';
      for (let i = 0; i < line.length; i += 1) {
        const ch = line[i];
        const candidate = current + ch;
        if (current && doc.getTextWidth(candidate) > safeMax) {
          result.push(current);
          current = ch;
        } else {
          current = candidate;
        }
      }
      if (current) result.push(current);
    }
  }

  return result;
}

/**
 * Wraps column headers cleanly: keeps single line when it fits; otherwise prefers
 * breaking right before "(" so "(Dec 2026)" is never split across lines.
 */
function wrapWorkdoneHeader(doc: jsPDF, label: string, maxWidthMm: number): string[] {
  const clean = sanitizePdfText(label);
  if (!clean) return [''];
  if (doc.getTextWidth(clean) <= maxWidthMm + 0.05) {
    return [clean];
  }
  const parenIdx = clean.indexOf(' (');
  if (parenIdx > 0) {
    const first = clean.slice(0, parenIdx).trim();
    const second = clean.slice(parenIdx + 1).trim();
    if (
      doc.getTextWidth(first) <= maxWidthMm + 0.05 &&
      doc.getTextWidth(second) <= maxWidthMm + 0.05
    ) {
      return [first, second];
    }
  }
  return wrapPdfTextStrict(doc, clean, maxWidthMm);
}

/**
 * Exports the monthly "Workdone for the month of {Month YYYY}" checklist PDF
 * with repeating headers/footers, alphabetical category sections, aligned row dates,
 * reconciling section subtotals, vector checkmarks, and billing/instalment remarks.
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

    // Exact 7 columns totaling 277mm; widths sized so every header (including
    // "CP204A-11th (Dec 2026)") fits cleanly on a single unbroken line at 7.2pt bold.
    const fye = payload.columnFyeLabels;
    const columns: Array<{
      key: 'companyName' | Cp204WorkdoneColumnKey | 'remarks';
      label: string;
      width: number;
      align: 'left' | 'center';
    }> = [
      { key: 'companyName', label: 'Company Name', width: 68, align: 'left' },
      {
        key: 'cp204',
        label: `CP204 (${sanitizePdfText(fye.cp204) || 'FYE'})`,
        width: 28,
        align: 'center',
      },
      {
        key: 'cp204a6',
        label: `CP204A-6th (${sanitizePdfText(fye.cp204a6) || 'FYE'})`,
        width: 32,
        align: 'center',
      },
      {
        key: 'cp204a9',
        label: `CP204A-9th (${sanitizePdfText(fye.cp204a9) || 'FYE'})`,
        width: 32,
        align: 'center',
      },
      {
        key: 'cp204a11',
        label: `CP204A-11th (${sanitizePdfText(fye.cp204a11) || 'FYE'})`,
        width: 34,
        align: 'center',
      },
      {
        key: 'cp207',
        label: `CP207 (${sanitizePdfText(fye.cp207) || 'FYE'})`,
        width: 25,
        align: 'center',
      },
      { key: 'remarks', label: 'Remarks', width: 58, align: 'left' },
    ];

    const colX: number[] = [];
    let runningX = marginX;
    for (const c of columns) {
      colX.push(runningX);
      runningX += c.width;
    }

    const nameFontSize = 7.8;
    const remarkFontSize = 7.4;
    const dateFontSize = 7.1;
    const headerFontSize = 7.2;
    const lineHeight = 3.45;
    const cellPadX = 1.6;
    const cellPadY = 1.45;
    const minRowHeight = 6.35;
    const sectionHeaderH = 6.0;
    const subtotalRowH = 5.8;

    const cleanMonthLabel = sanitizePdfText(payload.monthLabel) || 'All Months';
    const headerTitle = `Workdone for the month of ${cleanMonthLabel}`;
    const cleanSubtitle = payload.subtitle ? sanitizePdfText(payload.subtitle) : '';
    const cleanGeneratedDate = sanitizePdfText(payload.generatedDateDDMMYYYY);

    const activeSections = payload.sections.filter((s) => s.rows.length > 0);
    const totalExpectedRows = activeSections.reduce((sum, s) => sum + s.rows.length, 0);

    let y = marginTop;

    const drawPageHeader = () => {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11.8);
      doc.setTextColor(15, 23, 42);
      doc.text(headerTitle, marginX, y + 4.1);

      if (cleanSubtitle) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.8);
        doc.setTextColor(71, 85, 105);
        doc.text(cleanSubtitle, pageWidth - marginX, y + 3.9, { align: 'right' });
      }

      y += 6.0;
      doc.setDrawColor(15, 118, 110);
      doc.setLineWidth(0.45);
      doc.setLineCap('butt');
      doc.setLineJoin('miter');
      doc.line(marginX, y, pageWidth - marginX, y);
      y += 2.2;
    };

    const drawTableHeader = () => {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(headerFontSize);

      const headerLineH = 3.2;
      const wrappedHeaders = columns.map((c) =>
        wrapWorkdoneHeader(doc, c.label, c.width - cellPadX * 2)
      );
      const maxHeaderLines = Math.max(1, ...wrappedHeaders.map((l) => l.length));
      const headerHeight = Math.max(6.8, maxHeaderLines * headerLineH + cellPadY * 2);

      doc.setFillColor(241, 245, 249);
      doc.setDrawColor(148, 163, 184);
      doc.setLineWidth(0.22);
      doc.setLineCap('butt');
      doc.setLineJoin('miter');
      doc.rect(marginX, y, contentWidth, headerHeight, 'FD');

      doc.setTextColor(15, 23, 42);
      columns.forEach((col, idx) => {
        if (idx > 0) {
          doc.setDrawColor(203, 213, 225);
          doc.setLineWidth(0.18);
          doc.line(colX[idx], y, colX[idx], y + headerHeight);
        }
        const lines = wrappedHeaders[idx];
        const blockH = lines.length * headerLineH;
        const firstBaselineY = y + (headerHeight - blockH) / 2 + 2.4;
        lines.forEach((line, lIdx) => {
          const tx =
            col.align === 'center' ? colX[idx] + col.width / 2 : colX[idx] + cellPadX;
          doc.text(line, tx, firstBaselineY + lIdx * headerLineH, { align: col.align });
        });
      });

      y += headerHeight;
    };

    const drawSectionBanner = (heading: string, rightLabel: string, isContinuation: boolean) => {
      doc.setFillColor(isContinuation ? 245 : 240, isContinuation ? 250 : 253, isContinuation ? 249 : 250);
      doc.setDrawColor(148, 163, 184);
      doc.setLineWidth(0.22);
      doc.setLineCap('butt');
      doc.setLineJoin('miter');
      doc.rect(marginX, y, contentWidth, sectionHeaderH, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.1);
      doc.setTextColor(15, 118, 110);
      const cleanHeading = sanitizePdfText(heading);
      doc.text(
        isContinuation ? `${cleanHeading} (Continued)` : cleanHeading,
        marginX + cellPadX,
        y + 4.1
      );

      if (rightLabel) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.3);
        doc.setTextColor(71, 85, 105);
        doc.text(sanitizePdfText(rightLabel), marginX + contentWidth - cellPadX, y + 4.0, {
          align: 'right',
        });
      }
      y += sectionHeaderH;
    };

    const drawVectorCheckmark = (leftX: number, midY: number) => {
      // Crisp 2.6mm wide vector tick centered vertically on midY
      doc.setDrawColor(4, 120, 87);
      doc.setLineWidth(0.48);
      doc.setLineCap('round');
      doc.setLineJoin('round');
      doc.line(leftX, midY + 0.05, leftX + 0.9, midY + 0.95);
      doc.line(leftX + 0.9, midY + 0.95, leftX + 2.6, midY - 1.05);
      // Immediately restore standard grid stroke styles
      doc.setLineCap('butt');
      doc.setLineJoin('miter');
      doc.setLineWidth(0.18);
    };

    const startNewPage = (continuationHeading?: string, continuationNote?: string) => {
      doc.addPage();
      y = marginTop;
      drawPageHeader();
      drawTableHeader();
      if (continuationHeading) {
        drawSectionBanner(continuationHeading, continuationNote || '', true);
      }
    };

    const measureRowLayout = (row: Cp204WorkdoneRow) => {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(nameFontSize);
      const rawName = sanitizePdfText(row.companyName) || '-';
      const nameLines = wrapPdfTextStrict(doc, rawName, columns[0].width - cellPadX * 2);
      const safeNameLines = nameLines.length > 0 ? nameLines : ['-'];

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(remarkFontSize);
      const remarkLines = wrapPdfTextStrict(doc, row.remarks || '', columns[6].width - cellPadX * 2);

      // Guard against pathologically huge notes overflowing an entire page
      const maxPrintableRowH = Math.max(24, maxY - marginTop - 28);
      const maxAllowedLines = Math.max(2, Math.floor((maxPrintableRowH - cellPadY * 2) / lineHeight));

      const clampLines = (lines: string[]): string[] => {
        if (lines.length <= maxAllowedLines) return lines;
        const sliced = lines.slice(0, maxAllowedLines);
        const last = sliced[sliced.length - 1];
        sliced[sliced.length - 1] = last.length > 4 ? `${last.slice(0, -3)}...` : '...';
        return sliced;
      };

      const finalNameLines = clampLines(safeNameLines);
      const finalRemarkLines = clampLines(remarkLines);
      const lineCount = Math.max(1, finalNameLines.length, finalRemarkLines.length);
      const rowHeight = Math.max(minRowHeight, lineCount * lineHeight + cellPadY * 2);

      return {
        nameLines: finalNameLines,
        remarkLines: finalRemarkLines,
        rowHeight,
      };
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
    let totalRenderedRows = 0;

    if (totalExpectedRows === 0) {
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
      for (const section of activeSections) {
        const sectionRowCount = section.rows.length;
        const firstRowLayout = measureRowLayout(section.rows[0]);

        // Prevent orphaned section header by checking actual height of header + first row
        if (y + sectionHeaderH + firstRowLayout.rowHeight > maxY) {
          startNewPage();
        }

        const sectionCountLabel = `${sectionRowCount} ${
          sectionRowCount === 1 ? 'company' : 'companies'
        }`;
        drawSectionBanner(section.heading, sectionCountLabel, false);

        const sectionColCounts: Record<Cp204WorkdoneColumnKey, number> = {
          cp204: 0,
          cp204a6: 0,
          cp204a9: 0,
          cp204a11: 0,
          cp207: 0,
        };
        let sectionRenderedCount = 0;

        section.rows.forEach((row, rowIdx) => {
          const layout = rowIdx === 0 ? firstRowLayout : measureRowLayout(row);
          const { nameLines, remarkLines, rowHeight } = layout;

          if (y + rowHeight > maxY) {
            startNewPage(
              section.heading,
              `Continued (${rowIdx + 1} of ${sectionRowCount})`
            );
          }

          sectionColCounts[row.activeColumn] += 1;
          columnTotals[row.activeColumn] += 1;
          sectionRenderedCount += 1;
          totalRenderedRows += 1;

          // Alternating zebra fill
          if (rowIdx % 2 === 1) {
            doc.setFillColor(248, 250, 252);
            doc.rect(marginX, y, contentWidth, rowHeight, 'F');
          }

          // Row outer border & vertical column dividers
          doc.setDrawColor(203, 213, 225);
          doc.setLineWidth(0.18);
          doc.setLineCap('butt');
          doc.setLineJoin('miter');
          doc.rect(marginX, y, contentWidth, rowHeight, 'S');
          for (let cIdx = 1; cIdx < columns.length; cIdx += 1) {
            doc.line(colX[cIdx], y, colX[cIdx], y + rowHeight);
          }

          // Baseline for Line 0 shared across Company Name, Active Category Date, and Remarks
          const firstLineBaselineY = y + cellPadY + 2.55;

          // Col 0: Company Name
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(nameFontSize);
          doc.setTextColor(15, 23, 42);
          nameLines.forEach((line, lIdx) => {
            doc.text(line, colX[0] + cellPadX, firstLineBaselineY + lIdx * lineHeight);
          });

          // Cols 1..5: Vector checkmark + submission date locked on the exact same row baseline
          WORKDONE_CATEGORY_COL_KEYS.forEach((colKey, idx) => {
            if (row.activeColumn !== colKey) return;
            const colIndex = idx + 1;
            const colLeft = colX[colIndex];
            const colWidth = columns[colIndex].width;
            const centerX = colLeft + colWidth / 2;
            const iconMidY = firstLineBaselineY - 0.85;

            if (row.isSubmitted) {
              const cleanDate = sanitizePdfText(row.submittedDateLabel);
              if (cleanDate) {
                doc.setFont('helvetica', 'normal');
                doc.setFontSize(dateFontSize);
                doc.setTextColor(30, 41, 59);
                const dateW = doc.getTextWidth(cleanDate);
                const tickW = 2.6;
                const gapW = 1.25;
                const groupW = tickW + gapW + dateW;
                const startX = colLeft + Math.max(cellPadX, (colWidth - groupW) / 2);

                drawVectorCheckmark(startX, iconMidY);
                doc.text(cleanDate, startX + tickW + gapW, firstLineBaselineY);
              } else {
                drawVectorCheckmark(centerX - 1.3, iconMidY);
              }
            } else {
              doc.setFont('helvetica', 'italic');
              doc.setFontSize(7.1);
              doc.setTextColor(180, 83, 9);
              doc.text('Pending', centerX, firstLineBaselineY, { align: 'center' });
            }
          });

          // Col 6: Remarks
          if (remarkLines.length > 0) {
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(remarkFontSize);
            doc.setTextColor(51, 65, 85);
            remarkLines.forEach((line, lIdx) => {
              doc.text(line, colX[6] + cellPadX, firstLineBaselineY + lIdx * lineHeight);
            });
          }

          y += rowHeight;
        });

        // Reconciling Section Subtotal Row (shows exact rendered count in matching column)
        if (y + subtotalRowH > maxY) {
          startNewPage();
        }
        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(148, 163, 184);
        doc.setLineWidth(0.2);
        doc.setLineCap('butt');
        doc.setLineJoin('miter');
        doc.rect(marginX, y, contentWidth, subtotalRowH, 'FD');

        for (let cIdx = 1; cIdx < columns.length; cIdx += 1) {
          doc.setDrawColor(203, 213, 225);
          doc.setLineWidth(0.16);
          doc.line(colX[cIdx], y, colX[cIdx], y + subtotalRowH);
        }

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.3);
        doc.setTextColor(51, 65, 85);
        const subtotalLabel = wrapPdfTextStrict(
          doc,
          `Subtotal - ${sanitizePdfText(section.heading)}`,
          columns[0].width - cellPadX * 2
        )[0] || 'Subtotal';
        doc.text(subtotalLabel, colX[0] + cellPadX, y + 3.9);

        WORKDONE_CATEGORY_COL_KEYS.forEach((colKey, idx) => {
          const colIndex = idx + 1;
          const subCnt = sectionColCounts[colKey];
          if (subCnt > 0) {
            const centerX = colX[colIndex] + columns[colIndex].width / 2;
            doc.setTextColor(15, 118, 110);
            doc.text(String(subCnt), centerX, y + 3.9, { align: 'center' });
          }
        });

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.1);
        doc.setTextColor(100, 116, 139);
        doc.text(
          `${sectionRenderedCount} ${sectionRenderedCount === 1 ? 'row' : 'rows'}`,
          colX[6] + cellPadX,
          y + 3.9
        );

        y += subtotalRowH;
      }

      // Grand TOTAL summary row at the bottom (reconciles directly with all section subtotals)
      const totalRowH = 6.8;
      if (y + totalRowH > maxY) {
        startNewPage();
      }
      doc.setFillColor(241, 245, 249);
      doc.setDrawColor(100, 116, 139);
      doc.setLineWidth(0.26);
      doc.setLineCap('butt');
      doc.setLineJoin('miter');
      doc.rect(marginX, y, contentWidth, totalRowH, 'FD');

      for (let cIdx = 1; cIdx < columns.length; cIdx += 1) {
        doc.setDrawColor(148, 163, 184);
        doc.setLineWidth(0.2);
        doc.line(colX[cIdx], y, colX[cIdx], y + totalRowH);
      }

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.0);
      doc.setTextColor(15, 23, 42);
      doc.text('TOTAL', colX[0] + cellPadX, y + 4.6);

      WORKDONE_CATEGORY_COL_KEYS.forEach((colKey, idx) => {
        const colIndex = idx + 1;
        const count = columnTotals[colKey];
        const centerX = colX[colIndex] + columns[colIndex].width / 2;
        doc.text(count > 0 ? String(count) : '-', centerX, y + 4.6, { align: 'center' });
      });

      doc.text(`Total Entries: ${totalRenderedRows}`, colX[6] + cellPadX, y + 4.6);
    }

    // Footer on EVERY page: generation date (dd/mm/yyyy) + Page X of Y
    const totalPages = doc.getNumberOfPages();
    for (let p = 1; p <= totalPages; p += 1) {
      doc.setPage(p);
      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.25);
      doc.setLineCap('butt');
      doc.setLineJoin('miter');
      doc.line(marginX, pageHeight - 9.5, pageWidth - marginX, pageHeight - 9.5);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.6);
      doc.setTextColor(100, 116, 139);
      doc.text(`Generated: ${cleanGeneratedDate}`, marginX, pageHeight - 5.4);
      doc.text(`Page ${p} of ${totalPages}`, pageWidth - marginX, pageHeight - 5.4, {
        align: 'right',
      });
    }

    const safeFile =
      payload.filename && payload.filename.endsWith('.pdf')
        ? payload.filename
        : `Workdone_${sanitizeFilenameBase(cleanMonthLabel)}.pdf`;

    const blob = doc.output('blob');
    triggerBlobDownload(blob, safeFile);
    showToast(`Downloaded ${safeFile}`, 'success', 3200);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    showToast(`Workdone PDF export failed: ${msg}`, 'error');
  }
}

// =============================================================================
// Formal Standardized Tax Letter Typography & Safe Inline Rich-Text Helpers
// =============================================================================
export type LetterFontFamily = 'default' | 'sans' | 'serif' | 'arial' | 'georgia';
export type LetterFontSizePt = 10 | 11 | 12;

export const DEFAULT_LETTER_FONT_FAMILY: LetterFontFamily = 'default';
export const DEFAULT_LETTER_FONT_SIZE_PT: LetterFontSizePt = 10;

export const LETTER_CJK_FONT_STACK =
  '"Noto Sans SC", "Microsoft YaHei", "PingFang SC", "Hiragino Sans GB", Arial, sans-serif';

const CJK_FALLBACK_FAMILIES =
  '"Noto Sans SC", "Microsoft YaHei", "PingFang SC", "Hiragino Sans GB"';

export const LETTER_FONT_FAMILY_OPTIONS: Array<{
  value: LetterFontFamily;
  label: string;
  cssStack: string;
  jsPdfFont: 'helvetica' | 'times';
}> = [
  {
    value: 'default',
    label: 'Default',
    cssStack: LETTER_CJK_FONT_STACK,
    jsPdfFont: 'helvetica',
  },
  {
    value: 'sans',
    label: 'Sans-Serif',
    cssStack: `ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, ${CJK_FALLBACK_FAMILIES}, Arial, sans-serif`,
    jsPdfFont: 'helvetica',
  },
  {
    value: 'serif',
    label: 'Serif',
    cssStack: `"Times New Roman", Times, Georgia, ${CJK_FALLBACK_FAMILIES}, serif`,
    jsPdfFont: 'times',
  },
  {
    value: 'arial',
    label: 'Arial',
    cssStack: `Arial, Helvetica, ${CJK_FALLBACK_FAMILIES}, sans-serif`,
    jsPdfFont: 'helvetica',
  },
  {
    value: 'georgia',
    label: 'Georgia',
    cssStack: `Georgia, "Times New Roman", Times, ${CJK_FALLBACK_FAMILIES}, serif`,
    jsPdfFont: 'times',
  },
];

// Matches CJK / Mandarin characters, CJK punctuation, fullwidth forms, Kana/Hangul,
// or any non-ASCII glyph outside common English typographic punctuation normalized by jsPDF.
const CJK_OR_NON_LATIN_REGEX =
  /[\u2E80-\u2EFF\u2F00-\u2FDF\u3000-\u303F\u3040-\u30FF\u3100-\u312F\u31A0-\u31BF\u3200-\u32FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFFEF]|[^\x00-\x7F\u00A0\u00A3\u00A9\u00AE\u00B0\u00B7\u2000-\u200B\u2013\u2014\u2018\u2019\u201A\u201C\u201D\u201E\u2022\u2026\u202F\u2032\u2033\u205F\u2122\u2212\u25AA\u25CF\u2611\u2705\u2713\u2714\uFEFF]/;

/**
 * Returns true when the text contains Mandarin / CJK or other non-Latin characters
 * that standard WinAnsi jsPDF Type1 fonts cannot render natively.
 */
export function containsCjkOrNonLatinText(value?: string | null): boolean {
  if (!value) return false;
  return CJK_OR_NON_LATIN_REGEX.test(value);
}

/**
 * Checks whether any rendered field of a formal tax letter contains CJK / non-Latin text.
 */
export function formalLetterContainsCjkOrNonLatin(payload: FormalTaxLetterPayload): boolean {
  const lh = payload.letterhead;
  const fields = [
    payload.subject,
    payload.body,
    payload.recipientName,
    payload.recipientAddress,
    payload.clientName,
    payload.referenceNo,
    payload.pic,
    lh?.firmName,
    lh?.department,
    lh?.tagline,
    lh?.address,
  ];
  return fields.some((field) => containsCjkOrNonLatinText(field));
}

export type LetterSpacingPreset = 'compact' | 'standard' | 'relaxed';

export const DEFAULT_LETTER_SPACING_PRESET: LetterSpacingPreset = 'standard';

export const LETTER_SPACING_OPTIONS: Array<{
  value: LetterSpacingPreset;
  label: string;
}> = [
  { value: 'compact', label: 'Compact' },
  { value: 'standard', label: 'Standard' },
  { value: 'relaxed', label: 'Relaxed' },
];

export interface LetterSpacingMetrics {
  value: LetterSpacingPreset;
  label: string;
  cssLineHeight: number;
  cssParaGapPx: number;
  cssBlankLineEm: number;
  pdfLineHeightFactor: number;
  pdfBlankLineFactor: number;
}

const LETTER_SPACING_METRICS_MAP: Record<LetterSpacingPreset, LetterSpacingMetrics> = {
  compact: {
    value: 'compact',
    label: 'Compact',
    cssLineHeight: 1.38,
    cssParaGapPx: 2,
    cssBlankLineEm: 0.52,
    pdfLineHeightFactor: 0.43,
    pdfBlankLineFactor: 0.25,
  },
  standard: {
    value: 'standard',
    label: 'Standard',
    cssLineHeight: 1.52,
    cssParaGapPx: 4,
    cssBlankLineEm: 0.68,
    pdfLineHeightFactor: 0.48,
    pdfBlankLineFactor: 0.32,
  },
  relaxed: {
    value: 'relaxed',
    label: 'Relaxed',
    cssLineHeight: 1.72,
    cssParaGapPx: 6,
    cssBlankLineEm: 0.9,
    pdfLineHeightFactor: 0.55,
    pdfBlankLineFactor: 0.42,
  },
};

export function resolveLetterSpacingPreset(
  preset?: LetterSpacingPreset | string | null
): LetterSpacingPreset {
  if (preset === 'compact' || preset === 'standard' || preset === 'relaxed') {
    return preset;
  }
  return DEFAULT_LETTER_SPACING_PRESET;
}

export function resolveLetterSpacingMetrics(
  preset?: LetterSpacingPreset | string | null
): LetterSpacingMetrics {
  return LETTER_SPACING_METRICS_MAP[resolveLetterSpacingPreset(preset)];
}

export const LETTER_FONT_SIZE_OPTIONS: Array<{
  value: LetterFontSizePt;
  label: string;
}> = [
  { value: 10, label: '10pt' },
  { value: 11, label: '11pt' },
  { value: 12, label: '12pt' },
];

const LETTER_TYPOGRAPHY_STORAGE_KEY = 'tpms_letter_typography_v1';

export function resolveLetterFontMeta(family?: LetterFontFamily | string | null): {
  value: LetterFontFamily;
  label: string;
  cssStack: string;
  jsPdfFont: 'helvetica' | 'times';
} {
  const found = LETTER_FONT_FAMILY_OPTIONS.find((opt) => opt.value === family);
  return found || LETTER_FONT_FAMILY_OPTIONS[0];
}

export function resolveLetterFontSizePt(sizePt?: number | null): LetterFontSizePt {
  if (sizePt === 10 || sizePt === 11 || sizePt === 12) return sizePt;
  return DEFAULT_LETTER_FONT_SIZE_PT;
}

export function loadLetterTypographyPreference(): {
  fontFamily: LetterFontFamily;
  fontSizePt: LetterFontSizePt;
  spacingPreset: LetterSpacingPreset;
} {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(LETTER_TYPOGRAPHY_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<{
          fontFamily: LetterFontFamily;
          fontSizePt: number;
          spacingPreset: LetterSpacingPreset;
        }>;
        return {
          fontFamily: resolveLetterFontMeta(parsed.fontFamily).value,
          fontSizePt: resolveLetterFontSizePt(parsed.fontSizePt),
          spacingPreset: resolveLetterSpacingPreset(parsed.spacingPreset),
        };
      }
    }
  } catch {
    // Ignore storage read errors
  }
  return {
    fontFamily: DEFAULT_LETTER_FONT_FAMILY,
    fontSizePt: DEFAULT_LETTER_FONT_SIZE_PT,
    spacingPreset: DEFAULT_LETTER_SPACING_PRESET,
  };
}

export function saveLetterTypographyPreference(
  fontFamily: LetterFontFamily,
  fontSizePt: LetterFontSizePt,
  spacingPreset?: LetterSpacingPreset
): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const prev = loadLetterTypographyPreference();
      window.localStorage.setItem(
        LETTER_TYPOGRAPHY_STORAGE_KEY,
        JSON.stringify({
          fontFamily: resolveLetterFontMeta(fontFamily).value,
          fontSizePt: resolveLetterFontSizePt(fontSizePt),
          spacingPreset: resolveLetterSpacingPreset(spacingPreset ?? prev.spacingPreset),
        })
      );
    }
  } catch {
    // Ignore storage write errors
  }
}

export interface FormattedTextRun {
  text: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
}

const SAFE_INLINE_TAG_REGEX = /<(\/?)(b|strong|i|em|u)>/gi;

/**
 * Parses letter body text containing canonical inline tags (<b>, <i>, <u>, <strong>, <em>)
 * into per-line arrays of styled text runs. Unrecognized angle-bracket text (e.g. "< RM10,000")
 * is preserved literally as plain text.
 */
export function parseFormattedLetterLines(rawText?: string | null): FormattedTextRun[][] {
  const normalized = (rawText || '').replace(/\r\n?/g, '\n');
  const lines: FormattedTextRun[][] = [[]];

  let boldDepth = 0;
  let italicDepth = 0;
  let underlineDepth = 0;

  const pushTextSegment = (segment: string) => {
    if (!segment) return;
    const parts = segment.split('\n');
    const bold = boldDepth > 0;
    const italic = italicDepth > 0;
    const underline = underlineDepth > 0;

    parts.forEach((part, idx) => {
      if (idx > 0) {
        lines.push([]);
      }
      if (!part) return;
      const currentLine = lines[lines.length - 1];
      const prev = currentLine[currentLine.length - 1];
      if (
        prev &&
        prev.bold === bold &&
        prev.italic === italic &&
        prev.underline === underline
      ) {
        prev.text += part;
      } else {
        currentLine.push({ text: part, bold, italic, underline });
      }
    });
  };

  let lastIndex = 0;
  SAFE_INLINE_TAG_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = SAFE_INLINE_TAG_REGEX.exec(normalized)) !== null) {
    if (match.index > lastIndex) {
      pushTextSegment(normalized.slice(lastIndex, match.index));
    }
    const isClosing = match[1] === '/';
    const tag = match[2].toLowerCase();
    if (tag === 'b' || tag === 'strong') {
      boldDepth = isClosing ? Math.max(0, boldDepth - 1) : boldDepth + 1;
    } else if (tag === 'i' || tag === 'em') {
      italicDepth = isClosing ? Math.max(0, italicDepth - 1) : italicDepth + 1;
    } else if (tag === 'u') {
      underlineDepth = isClosing ? Math.max(0, underlineDepth - 1) : underlineDepth + 1;
    }
    lastIndex = SAFE_INLINE_TAG_REGEX.lastIndex;
  }

  if (lastIndex < normalized.length) {
    pushTextSegment(normalized.slice(lastIndex));
  }

  return lines;
}

/**
 * Strips only the safe inline formatting tags (<b>, <i>, <u>, <strong>, <em>) for plain-text previews.
 */
export function stripLetterFormattingTags(rawText?: string | null): string {
  return (rawText || '').replace(/<\/?(?:b|strong|i|em|u)>/gi, '');
}

/**
 * Renders a parsed array of styled runs into strictly escaped, XSS-safe HTML.
 */
function renderFormattedRunsToSafeHtml(runs: FormattedTextRun[]): string {
  return runs
    .map((run) => {
      let html = escapeHtml(run.text);
      if (run.underline) html = `<u>${html}</u>`;
      if (run.italic) html = `<em>${html}</em>`;
      if (run.bold) html = `<strong>${html}</strong>`;
      return html;
    })
    .join('');
}

/**
 * Sanitizes an inline run for WinAnsi jsPDF rendering while preserving leading/trailing spaces
 * between adjacent styled segments (e.g. "Dear " + <b>"Sir"</b>).
 */
function sanitizePdfInlineRun(value: string): string {
  if (!value) return '';
  return value
    .replace(/[\u2014\u2013\u2212]/g, '-')
    .replace(/[\u2018\u2019\u201A\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u2033]/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/[\u2022\u00B7\u25CF\u25AA]/g, '|')
    .replace(/[\u00A0\u2000-\u200B\u202F\u205F\u3000\uFEFF]/g, ' ')
    .replace(/[\u2713\u2714\u2705\u2611]/g, '')
    .replace(/\t/g, '    ')
    .replace(/[^\x20-\x7E]/g, ' ');
}

function getJsPdfFontStyle(run: {
  bold: boolean;
  italic: boolean;
}): 'normal' | 'bold' | 'italic' | 'bolditalic' {
  if (run.bold && run.italic) return 'bolditalic';
  if (run.bold) return 'bold';
  if (run.italic) return 'italic';
  return 'normal';
}

function appendRunMerged(target: FormattedTextRun[], run: FormattedTextRun): void {
  if (!run.text) return;
  const last = target[target.length - 1];
  if (
    last &&
    last.bold === run.bold &&
    last.italic === run.italic &&
    last.underline === run.underline
  ) {
    last.text += run.text;
  } else {
    target.push({ ...run });
  }
}

function trimTrailingSpaceRuns(line: FormattedTextRun[]): FormattedTextRun[] {
  const out = line.map((r) => ({ ...r }));
  while (out.length > 0) {
    const last = out[out.length - 1];
    const trimmed = last.text.replace(/ +$/, '');
    if (!trimmed) {
      out.pop();
    } else {
      last.text = trimmed;
      break;
    }
  }
  return out;
}

/**
 * Word-wraps a single paragraph's formatted runs strictly within `maxWidthMm` using exact
 * jsPDF font/style metrics for every bold/italic/normal segment.
 */
function wrapFormattedRunsForJsPdf(
  doc: jsPDF,
  runs: FormattedTextRun[],
  pdfFont: 'helvetica' | 'times',
  fontSizePt: number,
  maxWidthMm: number
): FormattedTextRun[][] {
  const safeMax = Math.max(10, maxWidthMm);
  const tokens: FormattedTextRun[] = [];

  for (const run of runs) {
    const clean = sanitizePdfInlineRun(run.text);
    if (!clean) continue;
    const parts = clean.match(/(\s+|\S+)/g) || [];
    for (const part of parts) {
      tokens.push({
        text: part,
        bold: run.bold,
        italic: run.italic,
        underline: run.underline,
      });
    }
  }

  if (tokens.length === 0) return [];

  const wrappedLines: FormattedTextRun[][] = [];
  let currentLine: FormattedTextRun[] = [];
  let currentWidth = 0;

  const measureToken = (text: string, bold: boolean, italic: boolean): number => {
    doc.setFont(pdfFont, getJsPdfFontStyle({ bold, italic }));
    doc.setFontSize(fontSizePt);
    return doc.getTextWidth(text);
  };

  for (const token of tokens) {
    const isSpace = /^\s+$/.test(token.text);
    const tokenW = measureToken(token.text, token.bold, token.italic);

    // Skip leading whitespace on wrapped continuation lines (preserve on first line if indented)
    if (currentLine.length === 0 && isSpace && wrappedLines.length > 0) {
      continue;
    }

    if (currentLine.length > 0 && currentWidth + tokenW > safeMax + 0.05) {
      wrappedLines.push(trimTrailingSpaceRuns(currentLine));
      currentLine = [];
      currentWidth = 0;
      if (isSpace) continue;
    }

    // Hard-break an unbroken token wider than safeMax character-by-character
    if (!isSpace && tokenW > safeMax + 0.05) {
      let chunk = '';
      for (let i = 0; i < token.text.length; i += 1) {
        const ch = token.text[i];
        const candidate = chunk + ch;
        const candW = measureToken(candidate, token.bold, token.italic);
        if (chunk && currentWidth + candW > safeMax + 0.05) {
          appendRunMerged(currentLine, { ...token, text: chunk });
          wrappedLines.push(trimTrailingSpaceRuns(currentLine));
          currentLine = [];
          currentWidth = 0;
          chunk = ch;
        } else {
          chunk = candidate;
        }
      }
      if (chunk) {
        appendRunMerged(currentLine, { ...token, text: chunk });
        currentWidth += measureToken(chunk, token.bold, token.italic);
      }
      continue;
    }

    appendRunMerged(currentLine, token);
    currentWidth += tokenW;
  }

  if (currentLine.length > 0) {
    const finalized = trimTrailingSpaceRuns(currentLine);
    if (finalized.length > 0) {
      wrappedLines.push(finalized);
    }
  }

  return wrappedLines;
}

// =============================================================================
// Formal Standardized Tax Letter PDF & Print Export (A4 Portrait)
// =============================================================================
export type LetterheadPagesMode = 'first' | 'all' | 'custom';

export interface LetterBodyPageSection {
  content: string;
  suppressLetterhead: boolean;
}

export const LETTER_PAGE_BREAK_NO_LETTERHEAD_MARKER = '---PAGE BREAK (NO LETTERHEAD)---';

const PAGE_BREAK_NO_LH_LINE_REGEX =
  /^\s*(?:[-–—]{2,}|—)\s*PAGE\s*BREAK\s*\(\s*NO[\s-]+LETTERHEAD\s*\)\s*(?:[-–—]{2,}|—)\s*$/i;
const PAGE_BREAK_STD_LINE_REGEX =
  /^\s*(?:[-–—]{2,}|—)\s*PAGE\s*BREAK\s*(?:[-–—]{2,}|—)\s*$/i;
const PAGE_BREAK_STD_INLINE_REGEX =
  /(?:[-–—]{3,}|—)\s*PAGE\s*BREAK(?!\s*\(\s*NO[\s-]+LETTERHEAD\s*\))\s*(?:[-–—]{3,}|—)/gi;

/**
 * Parses a human-friendly custom page specification such as "1, 2", "1, 3-5", or "2"
 * into a Set of 1-based page numbers.
 */
export function parseLetterheadCustomPages(raw?: string | null): Set<number> {
  const result = new Set<number>();
  const trimmed = (raw || '').trim();
  if (!trimmed) return result;
  const tokens = trimmed.split(/[,;\s]+/).filter(Boolean);
  for (const token of tokens) {
    const rangeMatch = token.match(/^(\d+)\s*[-–—]\s*(\d+)$/);
    if (rangeMatch) {
      const a = Math.max(1, Math.min(999, Number.parseInt(rangeMatch[1], 10)));
      const b = Math.max(1, Math.min(999, Number.parseInt(rangeMatch[2], 10)));
      if (!Number.isNaN(a) && !Number.isNaN(b)) {
        const start = Math.min(a, b);
        const end = Math.max(a, b);
        for (let p = start; p <= end; p += 1) {
          result.add(p);
        }
      }
      continue;
    }
    const singleMatch = token.match(/^(\d+)$/);
    if (singleMatch) {
      const n = Number.parseInt(singleMatch[1], 10);
      if (!Number.isNaN(n) && n >= 1 && n <= 999) {
        result.add(n);
      }
    }
  }
  return result;
}

/**
 * Splits a letter body into explicit page sections on both "---PAGE BREAK---"
 * and "---PAGE BREAK (NO LETTERHEAD)---" (case-insensitive, on its own line).
 */
export function splitLetterBodyIntoPageSections(rawBody?: string | null): LetterBodyPageSection[] {
  const normalized = (rawBody || '')
    .replace(/\r\n?/g, '\n')
    .replace(PAGE_BREAK_STD_INLINE_REGEX, '\n---PAGE BREAK---\n');
  const lines = normalized.split('\n');
  const sections: Array<{ lines: string[]; suppressLetterhead: boolean }> = [
    { lines: [], suppressLetterhead: false },
  ];

  for (const line of lines) {
    const plainLine = line.replace(/<\/?(?:b|i|u)>/gi, '');
    if (PAGE_BREAK_NO_LH_LINE_REGEX.test(plainLine)) {
      sections.push({ lines: [], suppressLetterhead: true });
    } else if (PAGE_BREAK_STD_LINE_REGEX.test(plainLine)) {
      sections.push({ lines: [], suppressLetterhead: false });
    } else {
      sections[sections.length - 1].lines.push(line);
    }
  }

  return sections.map((sec, idx) => {
    let start = 0;
    let end = sec.lines.length;
    if (idx > 0) {
      while (start < end && !sec.lines[start].trim()) start += 1;
    }
    while (end > start && !sec.lines[end - 1].trim()) end -= 1;
    return {
      content: sec.lines.slice(start, end).join('\n'),
      suppressLetterhead: sec.suppressLetterhead,
    };
  });
}

export interface LetterheadPageRuleInput {
  include: boolean;
  pagesMode: LetterheadPagesMode;
  customPages: Set<number>;
}

export function shouldRenderLetterheadOnPage(
  rule: LetterheadPageRuleInput,
  pageNumber: number,
  suppressLetterhead = false
): boolean {
  if (!rule.include) return false;
  if (suppressLetterhead) return false;
  if (rule.pagesMode === 'all') return true;
  if (rule.pagesMode === 'custom') return rule.customPages.has(pageNumber);
  return pageNumber === 1;
}

const COMPLIMENTARY_CLOSE_LINE_REGEX =
  /^(?:yours\s+(?:faithfully|sincerely|truly)|(?:faithfully|sincerely)\s+yours|(?:best|warm|kind|with)\s+regards|regards|sincerely|for\s+and\s+on\s+behalf\s+of|此致|顺颂商祺|谨启|敬礼|谨上)\s*[,，.:：]?\s*$/i;

const CLOSING_COURTESY_LINE_REGEX =
  /^(?:please\s+(?:contact|reach\s+out|feel\s+free|do\s+not\s+hesitate|forward|let\s+us\s+know|revert|inform)|should\s+you\s+(?:have|require|need|wish)|if\s+you\s+(?:have|require|need|wish)|thank\s+you\s+for|we\s+thank\s+you|kindly\s+(?:contact|reach\s+out|let\s+us\s+know|revert)|如有任何|如蒙|谢谢|感谢)/i;

/**
 * Splits a single page section into its main body and trailing sign-off group
 * (optional closing courtesy sentence + "Yours faithfully," + signature lines)
 * so the sign-off stays grouped together (break-inside: avoid) and can optionally
 * be pinned near the bottom of the page above the footer.
 */
export function splitLetterSectionIntoMainAndSignOff(sectionText?: string | null): {
  mainText: string;
  signOffText: string;
} {
  const normalized = (sectionText || '').replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const totalLines = lines.length;
  if (totalLines < 2) {
    return { mainText: normalized, signOffText: '' };
  }

  const scanStart = Math.max(0, totalLines - 20);
  let closeIdx = -1;
  for (let i = totalLines - 1; i >= scanStart; i -= 1) {
    const plain = lines[i].replace(/<\/?(?:b|i|u)>/gi, '').trim();
    if (!plain) continue;
    if (COMPLIMENTARY_CLOSE_LINE_REGEX.test(plain)) {
      closeIdx = i;
      break;
    }
  }

  if (closeIdx <= 0) {
    return { mainText: normalized, signOffText: '' };
  }

  // Ensure there is substantive body content above the close line
  const hasMainBeforeClose = lines
    .slice(0, closeIdx)
    .some((line) => line.replace(/<\/?(?:b|i|u)>/gi, '').trim().length > 0);
  if (!hasMainBeforeClose) {
    return { mainText: normalized, signOffText: '' };
  }

  // Optionally include a single preceding closing courtesy paragraph ("Please contact us...", etc.)
  let signOffStartIdx = closeIdx;
  let prevNonEmptyIdx = closeIdx - 1;
  let blankGapCount = 0;
  while (
    prevNonEmptyIdx >= 0 &&
    !lines[prevNonEmptyIdx].replace(/<\/?(?:b|i|u)>/gi, '').trim()
  ) {
    prevNonEmptyIdx -= 1;
    blankGapCount += 1;
  }

  if (prevNonEmptyIdx > 0 && blankGapCount <= 2) {
    const prevPlain = lines[prevNonEmptyIdx].replace(/<\/?(?:b|i|u)>/gi, '').trim();
    if (CLOSING_COURTESY_LINE_REGEX.test(prevPlain)) {
      const hasBodyAboveCourtesy = lines
        .slice(0, prevNonEmptyIdx)
        .some((line) => line.replace(/<\/?(?:b|i|u)>/gi, '').trim().length > 0);
      if (hasBodyAboveCourtesy) {
        signOffStartIdx = prevNonEmptyIdx;
      }
    }
  }

  const mainLines = lines.slice(0, signOffStartIdx);
  while (mainLines.length > 0 && !mainLines[mainLines.length - 1].trim()) {
    mainLines.pop();
  }

  const signOffLines = lines.slice(signOffStartIdx);
  while (signOffLines.length > 0 && !signOffLines[0].trim()) {
    signOffLines.shift();
  }
  while (signOffLines.length > 0 && !signOffLines[signOffLines.length - 1].trim()) {
    signOffLines.pop();
  }

  if (mainLines.length === 0 || signOffLines.length === 0) {
    return { mainText: normalized, signOffText: '' };
  }

  return {
    mainText: mainLines.join('\n'),
    signOffText: signOffLines.join('\n'),
  };
}

export interface FormalTaxLetterPayload {
  referenceNo: string;
  correspondenceId?: string;
  letterDateLabel: string; // dd/mm/yyyy
  clientName: string;
  clientId: string;
  tin?: string;
  companyNo?: string;
  fye?: string;
  ya?: string;
  pic?: string;
  templateName?: string;
  recipientName: string;
  recipientAddress: string;
  subject: string;
  body: string;
  filename?: string;
  includeLetterhead?: boolean;
  includeLetterheadOnSubsequentPages?: boolean;
  letterheadPagesMode?: LetterheadPagesMode;
  letterheadCustomPages?: string;
  includeReference?: boolean;
  bodyOnly?: boolean;
  letterhead?: FirmLetterheadConfig;
  fontFamily?: LetterFontFamily;
  fontSizePt?: LetterFontSizePt;
  letterSpacing?: LetterSpacingPreset;
  pinSignOffToBottom?: boolean;
}

interface ResolvedPdfLogoAsset {
  dataUrl: string;
  format: 'PNG' | 'JPEG';
  width: number;
  height: number;
}

// Cache only successfully resolved logo assets (never permanently cache null failures)
const pdfLogoAssetCache = new Map<string, ResolvedPdfLogoAsset>();

function detectDataUrlPdfFormat(dataUrl: string): 'PNG' | 'JPEG' | null {
  const head = dataUrl.slice(0, 48).toLowerCase();
  if (head.startsWith('data:image/png')) return 'PNG';
  if (head.startsWith('data:image/jpeg') || head.startsWith('data:image/jpg')) return 'JPEG';
  return null;
}

function drawImageElementToPngAsset(img: HTMLImageElement): ResolvedPdfLogoAsset | null {
  try {
    const naturalW = img.naturalWidth || img.width;
    const naturalH = img.naturalHeight || img.height;
    if (!naturalW || !naturalH) return null;
    const maxW = 1280;
    const maxH = 440;
    const scale = Math.min(1, maxW / naturalW, maxH / naturalH);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(naturalW * scale));
    canvas.height = Math.max(1, Math.round(naturalH * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const pngDataUrl = canvas.toDataURL('image/png');
    if (!pngDataUrl.startsWith('data:image/png')) return null;
    return {
      dataUrl: pngDataUrl,
      format: 'PNG',
      width: canvas.width,
      height: canvas.height,
    };
  } catch {
    return null;
  }
}

async function decodeDataUrlToPdfLogoAsset(dataUrl: string): Promise<ResolvedPdfLogoAsset | null> {
  const clean = dataUrl.trim();
  if (!clean.startsWith('data:image/')) return null;
  const nativeFormat = detectDataUrlPdfFormat(clean);
  const loadSrc = clean.startsWith('data:image/svg+xml')
    ? prepareSvgDataUrlForRasterization(clean)
    : clean;

  if (typeof window === 'undefined' || typeof Image === 'undefined') {
    return nativeFormat
      ? { dataUrl: clean, format: nativeFormat, width: 320, height: 110 }
      : null;
  }

  const decoded = await new Promise<ResolvedPdfLogoAsset | null>((resolve) => {
    const img = new Image();
    let settled = false;
    const finish = (val: ResolvedPdfLogoAsset | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(val);
    };
    const timer = window.setTimeout(() => finish(null), 5000);

    img.onload = () => {
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      if (!w || !h) {
        finish(null);
        return;
      }
      // If already a compact PNG or JPEG data URL, pass it directly to jsPDF with exact aspect ratio
      if (nativeFormat && w <= 1280 && h <= 440) {
        finish({ dataUrl: clean, format: nativeFormat, width: w, height: h });
        return;
      }
      // Otherwise rasterize/downscale via canvas (also converts WEBP/SVG/GIF data URLs to PNG)
      const rasterized = drawImageElementToPngAsset(img);
      if (rasterized) {
        finish(rasterized);
        return;
      }
      if (nativeFormat) {
        finish({ dataUrl: clean, format: nativeFormat, width: w, height: h });
        return;
      }
      finish(null);
    };
    img.onerror = () => finish(null);
    img.src = loadSrc;
  });

  if (decoded) return decoded;
  // Last-resort guarantee for valid PNG/JPEG base64 uploads so they never degrade to monogram
  if (nativeFormat) {
    return { dataUrl: clean, format: nativeFormat, width: 320, height: 110 };
  }
  return null;
}

async function loadRemoteUrlViaFetch(url: string): Promise<ResolvedPdfLogoAsset | null> {
  if (typeof fetch === 'undefined' || typeof FileReader === 'undefined') return null;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer =
    typeof window !== 'undefined'
      ? window.setTimeout(() => controller?.abort(), 3500)
      : undefined;
  try {
    const res = await fetch(url, {
      mode: 'cors',
      cache: 'no-cache',
      signal: controller?.signal,
    });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob || blob.size === 0) return null;
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === 'string' ? reader.result : '';
        if (result.startsWith('data:image/')) resolve(result);
        else reject(new Error('Non-image response'));
      };
      reader.onerror = () => reject(new Error('Blob read error'));
      reader.readAsDataURL(blob);
    });
    return await decodeDataUrlToPdfLogoAsset(dataUrl);
  } catch {
    return null;
  } finally {
    if (timer !== undefined && typeof window !== 'undefined') {
      window.clearTimeout(timer);
    }
  }
}

async function loadRemoteUrlViaCorsImage(url: string): Promise<ResolvedPdfLogoAsset | null> {
  if (typeof window === 'undefined' || typeof Image === 'undefined') return null;
  // Add a benign cache-buster so Chrome does not reuse a cached non-CORS <img> response
  const sep = url.includes('?') ? '&' : '?';
  const corsUrl = `${url}${sep}_tpms_pdf_cors=1`;

  return await new Promise<ResolvedPdfLogoAsset | null>((resolve) => {
    const img = new Image();
    let settled = false;
    const finish = (val: ResolvedPdfLogoAsset | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(val);
    };
    const timer = window.setTimeout(() => finish(null), 3500);
    img.crossOrigin = 'anonymous';
    img.onload = () => finish(drawImageElementToPngAsset(img));
    img.onerror = () => finish(null);
    img.src = corsUrl;
  });
}

function tryExtractFromLoadedDomImage(url: string): ResolvedPdfLogoAsset | null {
  if (typeof document === 'undefined') return null;
  const imgs = Array.from(document.querySelectorAll('img'));
  for (const el of imgs) {
    if (!el.complete || !el.naturalWidth || !el.naturalHeight) continue;
    if (el.currentSrc === url || el.src === url || el.getAttribute('src') === url) {
      const asset = drawImageElementToPngAsset(el);
      if (asset) return asset;
    }
  }
  return null;
}

/**
 * Loads an uploaded/base64 data-URL logo or CORS-accessible remote image into a
 * jsPDF-ready PNG/JPEG asset with exact natural aspect ratio.
 * Returns null gracefully if a remote URL is blocked by CORS so PDF export
 * cleanly falls back to the firm monogram badge without throwing.
 */
export async function resolveLogoAssetForPdf(
  logoSrc: string
): Promise<ResolvedPdfLogoAsset | null> {
  const src = (logoSrc || '').trim();
  if (!src) return null;
  const cached = pdfLogoAssetCache.get(src);
  if (cached) return cached;

  let asset: ResolvedPdfLogoAsset | null = null;
  if (src.startsWith('data:image/')) {
    asset = await decodeDataUrlToPdfLogoAsset(src);
  } else {
    // 1) Try CORS fetch -> Blob -> base64 data URL (avoids browser non-CORS <img> cache traps)
    asset = await loadRemoteUrlViaFetch(src);
    // 2) Fallback: anonymous CORS Image with cache-buster
    if (!asset) {
      asset = await loadRemoteUrlViaCorsImage(src);
    }
    // 3) Fallback: inspect an already-loaded DOM <img> matching this URL (if not CORS-tainted)
    if (!asset) {
      asset = tryExtractFromLoadedDomImage(src);
    }
  }

  if (asset) {
    pdfLogoAssetCache.set(src, asset);
  }
  return asset;
}

function resolveEffectiveLetterhead(payload: FormalTaxLetterPayload): {
  include: boolean;
  pagesMode: LetterheadPagesMode;
  customPages: Set<number>;
  config: FirmLetterheadConfig;
} {
  const include = !payload.bodyOnly && payload.includeLetterhead !== false;
  let pagesMode: LetterheadPagesMode = 'first';
  if (
    payload.letterheadPagesMode === 'first' ||
    payload.letterheadPagesMode === 'all' ||
    payload.letterheadPagesMode === 'custom'
  ) {
    pagesMode = payload.letterheadPagesMode;
  } else if (payload.includeLetterheadOnSubsequentPages) {
    pagesMode = 'all';
  }
  const customPages = parseLetterheadCustomPages(payload.letterheadCustomPages);
  const config = normalizeFirmLetterheadConfig(
    payload.letterhead || loadFirmLetterheadConfig() || DEFAULT_FIRM_LETTERHEAD
  );
  return { include, pagesMode, customPages, config };
}

function buildLetterheadContactLines(cfg: FirmLetterheadConfig): {
  phoneLine: string;
  webLine: string;
  compactFooterLine: string;
  footerParts: string[];
} {
  const telParts: string[] = [];
  if (cfg.phone?.trim()) telParts.push(`Tel: ${cfg.phone.trim()}`);
  if (cfg.whatsapp?.trim()) telParts.push(`WhatsApp: ${cfg.whatsapp.trim()}`);
  const phoneLine = telParts.join('  |  ');

  const cleanEmail = (cfg.email || '').trim().replace(/^(?:e|email)\s*:\s*/i, '').trim();
  const cleanWebsite = sanitizeLetterheadWebsite(cfg.website);

  const webParts: string[] = [];
  if (cleanEmail) webParts.push(cleanEmail);
  if (cleanWebsite) webParts.push(cleanWebsite);
  const webLine = webParts.join('  |  ');

  const footerParts: string[] = [];
  if (cfg.firmName?.trim()) footerParts.push(cfg.firmName.trim());
  if (cfg.department?.trim()) footerParts.push(cfg.department.trim());
  if (cfg.phone?.trim()) footerParts.push(`Tel: ${cfg.phone.trim()}`);
  if (cfg.whatsapp?.trim()) footerParts.push(`WhatsApp: ${cfg.whatsapp.trim()}`);
  if (cleanEmail) footerParts.push(cleanEmail);
  if (cleanWebsite) footerParts.push(cleanWebsite);

  return {
    phoneLine,
    webLine,
    compactFooterLine: footerParts.join(' | '),
    footerParts,
  };
}

/**
 * Packs footer contact segments into lines separated by " | " that strictly fit
 * within maxWidth so domains/emails/phone numbers never clip past the right edge.
 */
function packFooterPartsToWidth(
  parts: string[],
  measureWidth: (text: string) => number,
  maxWidth: number
): string[] {
  const cleanParts = parts.map((p) => p.trim()).filter(Boolean);
  if (cleanParts.length === 0) return [];
  const joinedAll = cleanParts.join(' | ');
  if (measureWidth(joinedAll) <= maxWidth) return [joinedAll];

  const lines: string[] = [];
  let current = '';
  for (const part of cleanParts) {
    if (!current) {
      current = part;
    } else {
      const candidate = `${current} | ${part}`;
      if (measureWidth(candidate) <= maxWidth) {
        current = candidate;
      } else {
        lines.push(current);
        current = part;
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

function clampSingleLineTextToWidth(
  text: string,
  measureWidth: (t: string) => number,
  maxWidth: number
): string {
  if (!text || measureWidth(text) <= maxWidth) return text;
  const ellipsis = '...';
  if (measureWidth(ellipsis) >= maxWidth) return '';
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (measureWidth(`${text.slice(0, mid).trimEnd()}${ellipsis}`) <= maxWidth) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return `${text.slice(0, lo).trimEnd()}${ellipsis}`;
}

/**
 * Renders one formal A4 Portrait tax letter onto an existing jsPDF instance
 * (adding a new page first when `startOnNewPage` is true) and returns the
 * 1-based page range occupied by this letter so per-letter footers stay exact.
 */
function renderFormalTaxLetterToJsPdf(
  doc: jsPDF,
  payload: FormalTaxLetterPayload,
  startOnNewPage: boolean,
  logoAsset: ResolvedPdfLogoAsset | null
): { startPage: number; endPage: number; refNo: string; pic: string; clientName: string } {
  if (startOnNewPage) {
    doc.addPage();
  }
  const startPage = doc.getNumberOfPages();

  const bodyOnly = Boolean(payload.bodyOnly);
  const effectiveLh = resolveEffectiveLetterhead(payload);
  const { include: includeLetterhead, config: lh } = effectiveLh;
  const [accentR, accentG, accentB] = hexToRgbTuple(lh.accentColor);
  const contactLines = buildLetterheadContactLines(lh);
  const letterFontMeta = resolveLetterFontMeta(payload.fontFamily);
  const bodyPdfFont = letterFontMeta.jsPdfFont;
  const bodyFontSize = resolveLetterFontSizePt(payload.fontSizePt);

  const pageWidth = 210;
  const pageHeight = 297;
  const marginX = 20;
  const marginTop = 16;
  const footerReserve = includeLetterhead ? 21 : bodyOnly ? 14 : 17;
  const contentWidth = pageWidth - marginX * 2; // 170mm
  const maxY = pageHeight - footerReserve;

  const refNo =
    payload.includeReference === false ? '' : sanitizePdfText(payload.referenceNo).trim();
  const dateLabel = sanitizePdfText(payload.letterDateLabel) || '-';
  const clientName = sanitizePdfText(payload.clientName) || '-';
  const clientId = sanitizePdfText(payload.clientId) || '-';
  const tin = sanitizePdfText(payload.tin) || '-';
  const companyNo = sanitizePdfText(payload.companyNo);
  const fye = sanitizePdfText(payload.fye) || '-';
  const ya = sanitizePdfText(payload.ya) || '-';
  const rawPic = sanitizePdfText(payload.pic).trim();
  const pic = rawPic && rawPic !== '-' ? rawPic : '';
  const subject = sanitizePdfText(payload.subject).trim();
  doc.setFont(bodyPdfFont, 'bold');
  doc.setFontSize(Math.max(9.5, bodyFontSize - 0.5));
  const recipientNameLines = wrapPdfTextStrict(doc, payload.recipientName || clientName, 78);
  doc.setFont(bodyPdfFont, 'normal');
  doc.setFontSize(Math.max(9, bodyFontSize - 1));
  const recipientAddrLines = wrapPdfTextStrict(doc, payload.recipientAddress || '', 78);

  let y = marginTop;

  const drawLetterhead = (pageNumber: number, suppressLetterhead = false) => {
    const showLh = shouldRenderLetterheadOnPage(effectiveLh, pageNumber, suppressLetterhead);
    if (!showLh) {
      if (pageNumber === 1 && !includeLetterhead && !bodyOnly) {
        // Reserve clean top space on Page 1 for physical pre-printed firm letterhead stationery
        y = marginTop + 26;
      } else {
        y = marginTop + 3;
      }
      return;
    }

    const headerStartY = y;
    const rightEdgeX = pageWidth - marginX;
    const logoHeightPx = clampLetterheadLogoHeightPx(lh.logoHeightPx);
    const pxToMm = 25.4 / 96; // Exact 96 DPI CSS pixel -> millimeter conversion
    const targetLogoHeightMm = logoHeightPx * pxToMm;

    // Apply the exact selected logoHeightPx with proportional width from natural aspect ratio
    // and no artificial small width/height cap (only preventing overflow beyond physical printable width).
    let plannedLogoH = targetLogoHeightMm;
    let plannedLogoW = targetLogoHeightMm * 1.75;
    let canDrawLogoImage = false;
    if (logoAsset && logoAsset.width > 0 && logoAsset.height > 0) {
      const aspectRatio = logoAsset.width / logoAsset.height;
      plannedLogoH = targetLogoHeightMm;
      plannedLogoW = plannedLogoH * aspectRatio;
      if (plannedLogoW > contentWidth) {
        plannedLogoW = contentWidth;
        plannedLogoH = plannedLogoW / aspectRatio;
      }
      canDrawLogoImage = true;
    }

    // Left: Firm Name, Optional Department/Tagline & Contact Details (left-aligned)
    const leftTextMaxW = Math.max(44, contentWidth - plannedLogoW - 6);
    let leftTextY = headerStartY + 3.8;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12.5);
    doc.setTextColor(accentR, accentG, accentB);
    const firmTitleLines = wrapPdfTextStrict(
      doc,
      sanitizePdfText(lh.firmName) || 'WANG & PARTNERS PLT',
      leftTextMaxW
    );
    for (const tLine of firmTitleLines.slice(0, 2)) {
      doc.text(tLine, marginX, leftTextY);
      leftTextY += 4.5;
    }

    if (lh.department?.trim()) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.6);
      doc.setTextColor(30, 41, 59);
      const deptLines = wrapPdfTextStrict(doc, lh.department, leftTextMaxW);
      for (const dLine of deptLines.slice(0, 2)) {
        doc.text(dLine, marginX, leftTextY);
        leftTextY += 3.7;
      }
    }

    if (lh.tagline?.trim()) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.6);
      doc.setTextColor(51, 65, 85);
      const tagLines = wrapPdfTextStrict(doc, lh.tagline, leftTextMaxW);
      for (const tgLine of tagLines.slice(0, 2)) {
        doc.text(tgLine, marginX, leftTextY);
        leftTextY += 3.4;
      }
    }

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.6);
    doc.setTextColor(71, 85, 105);

    if (lh.address?.trim()) {
      const addrLines = wrapPdfTextStrict(doc, lh.address, leftTextMaxW);
      for (const aLine of addrLines.slice(0, 3)) {
        doc.text(aLine, marginX, leftTextY);
        leftTextY += 3.3;
      }
    }
    if (contactLines.phoneLine) {
      const phoneLines = wrapPdfTextStrict(doc, contactLines.phoneLine, leftTextMaxW);
      for (const pLine of phoneLines.slice(0, 2)) {
        doc.text(pLine, marginX, leftTextY);
        leftTextY += 3.3;
      }
    }
    if (contactLines.webLine) {
      const webLines = wrapPdfTextStrict(doc, contactLines.webLine, leftTextMaxW);
      for (const wLine of webLines.slice(0, 2)) {
        doc.text(wLine, marginX, leftTextY);
        leftTextY += 3.3;
      }
    }

    const leftBlockHeight = Math.max(0, leftTextY - headerStartY);
    const headerRowHeight = Math.max(leftBlockHeight, plannedLogoH);

    // Right: Firm Logo (right-aligned, vertically centered against header row to match Print Preview)
    let rightLogoBottomY = headerStartY + plannedLogoH;
    let drewLogoImage = false;
    if (canDrawLogoImage && logoAsset) {
      try {
        const logoX = rightEdgeX - plannedLogoW;
        const logoY = headerStartY + Math.max(0, (headerRowHeight - plannedLogoH) / 2);
        doc.addImage(
          logoAsset.dataUrl,
          logoAsset.format,
          logoX,
          logoY,
          plannedLogoW,
          plannedLogoH
        );
        rightLogoBottomY = logoY + plannedLogoH;
        drewLogoImage = true;
      } catch {
        drewLogoImage = false;
      }
    }
    if (!drewLogoImage) {
      // Crisp vector emblem fallback scaled directly to configured logoHeightPx, right-aligned
      const badgeH = targetLogoHeightMm;
      const badgeW = Math.min(contentWidth * 0.6, badgeH * 1.75);
      const badgeFontSize = Math.max(8.5, badgeH * 0.72);
      const badgeX = rightEdgeX - badgeW;
      const badgeY = headerStartY + Math.max(0, (headerRowHeight - badgeH) / 2);
      doc.setFillColor(accentR, accentG, accentB);
      doc.roundedRect(badgeX, badgeY, badgeW, badgeH, 1.5, 1.5, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(badgeFontSize);
      doc.setTextColor(255, 255, 255);
      const monogram = getFirmMonogram(sanitizePdfText(lh.firmName));
      doc.text(
        monogram,
        badgeX + badgeW / 2,
        badgeY + badgeH / 2 + badgeFontSize * 0.12,
        { align: 'center' }
      );
      rightLogoBottomY = badgeY + badgeH;
    }

    y = Math.max(leftTextY, rightLogoBottomY) + 2.4;
    // Subtle horizontal divider in firm brand accent (#790D16)
    doc.setDrawColor(accentR, accentG, accentB);
    doc.setLineWidth(0.55);
    doc.line(marginX, y, rightEdgeX, y);
    y += 6.2;
  };

  if (bodyOnly) {
    // Body Only mode: start Page 1 directly with the Letter Body at clean standard top/side margins
    // (no letterhead, no pre-printed spacer, no recipient block, no metadata block, no RE: subject)
    y = marginTop + 3;
  } else {
    drawLetterhead(1, false);

    // Reference / Date & Recipient block
    const topBlockY = y;
    let leftY = topBlockY;
    doc.setFont(bodyPdfFont, 'bold');
    doc.setFontSize(Math.max(9.5, bodyFontSize - 0.5));
    doc.setTextColor(15, 23, 42);
    for (const line of recipientNameLines) {
      doc.text(line, marginX, leftY);
      leftY += 4.3;
    }
    doc.setFont(bodyPdfFont, 'normal');
    doc.setFontSize(Math.max(9, bodyFontSize - 1));
    doc.setTextColor(51, 65, 85);
    for (const line of recipientAddrLines) {
      doc.text(line, marginX, leftY);
      leftY += 4.1;
    }

    let rightY = topBlockY;
    const metaRightX = pageWidth - marginX; // 190mm
    const metaLabelX = 106; // leaves 8mm gutter after 78mm recipient block (20..98mm)
    const metaValX = 124; // 18mm dedicated label column (widest label "Client ID:" is ~13.5mm -> guaranteed 4.5mm+ gap)
    const metaValMaxW = metaRightX - metaValX; // 66mm dedicated left-aligned value column
    const metaRows: Array<{ label: string; value: string; boldValue?: boolean }> = [];
    if (refNo) metaRows.push({ label: 'Our Ref:', value: refNo, boldValue: true });
    metaRows.push(
      { label: 'Date:', value: dateLabel },
      { label: 'Client ID:', value: clientId },
      { label: 'TIN:', value: tin }
    );
    if (companyNo) metaRows.push({ label: 'Reg. No.:', value: companyNo });
    metaRows.push({ label: 'FYE / YA:', value: `${fye} / YA ${ya}` });

    for (const row of metaRows) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.0);
      doc.setTextColor(71, 85, 105);
      doc.text(row.label, metaLabelX, rightY);

      // Monospace left-aligned value at fixed metaValX:
      // 1) Mathematically prevents value from ever colliding with "Our Ref:" label
      // 2) Keeps "I" vs "1" (e.g. CP204I) visually unmistakable and matches Print Preview
      doc.setFont('courier', row.boldValue ? 'bold' : 'normal');
      doc.setFontSize(7.8);
      doc.setTextColor(15, 23, 42);
      const valLines = wrapPdfTextStrict(doc, row.value, metaValMaxW);
      const safeLines = valLines.length > 0 ? valLines : ['-'];
      safeLines.forEach((vLine, lIdx) => {
        doc.text(vLine, metaValX, rightY + lIdx * 3.6);
      });
      rightY += Math.max(1, safeLines.length) * 3.6 + 0.6;
    }

    y = Math.max(leftY, rightY) + 5;

    // Bold Subject Line with bottom border (omitted completely when subject is blank)
    if (subject) {
      doc.setFont(bodyPdfFont, 'bold');
      doc.setFontSize(bodyFontSize + 0.3);
      doc.setTextColor(15, 23, 42);
      const subjectLines = wrapPdfTextStrict(doc, `RE: ${subject}`, contentWidth);
      for (const sLine of subjectLines) {
        doc.text(sLine, marginX, y);
        y += Math.max(4.6, bodyFontSize * 0.47);
      }
      doc.setDrawColor(15, 23, 42);
      doc.setLineWidth(0.35);
      doc.line(marginX, y - 1.4, pageWidth - marginX, y - 1.4);
      y += 5.5;
    }
  }

  // Body paragraphs (supports explicit "---PAGE BREAK---" & "---PAGE BREAK (NO LETTERHEAD)---", inline bold/italic/underline, font family/size, spacing preset, sign-off grouping, and optional bottom pinning)
  const spacingMetrics = resolveLetterSpacingMetrics(payload.letterSpacing);
  const pinSignOffToBottom = Boolean(payload.pinSignOffToBottom);
  const bodyLineH = Number((bodyFontSize * spacingMetrics.pdfLineHeightFactor).toFixed(2));
  const blankLineH = Number((bodyFontSize * spacingMetrics.pdfBlankLineFactor).toFixed(2));
  const underlineWidthMm = Math.max(0.18, bodyFontSize * 0.022);
  const underlineOffsetMm = Number((bodyFontSize * 0.095).toFixed(2));

  const startContinuationPage = (suppressLetterhead: boolean) => {
    doc.addPage();
    y = marginTop;
    const nextLetterPageNo = doc.getNumberOfPages() - startPage + 1;
    drawLetterhead(nextLetterPageNo, suppressLetterhead);
    doc.setFont(bodyPdfFont, 'normal');
    doc.setFontSize(bodyFontSize);
    doc.setTextColor(30, 41, 59);
  };

  const drawWrappedLineJsPdf = (wrappedLine: FormattedTextRun[]) => {
    let cursorX = marginX;
    for (const seg of wrappedLine) {
      doc.setFont(bodyPdfFont, getJsPdfFontStyle(seg));
      doc.setFontSize(bodyFontSize);
      doc.setTextColor(30, 41, 59);
      doc.text(seg.text, cursorX, y);
      const segW = doc.getTextWidth(seg.text);
      if (seg.underline && seg.text.trim().length > 0) {
        doc.setDrawColor(30, 41, 59);
        doc.setLineWidth(underlineWidthMm);
        doc.line(cursorX, y + underlineOffsetMm, cursorX + segW, y + underlineOffsetMm);
      }
      cursorX += segW;
    }
    y += bodyLineH;
  };

  doc.setFont(bodyPdfFont, 'normal');
  doc.setFontSize(bodyFontSize);
  doc.setTextColor(30, 41, 59);

  const explicitSections = splitLetterBodyIntoPageSections(payload.body);

  explicitSections.forEach((section, sectionIdx) => {
    if (sectionIdx > 0) {
      startContinuationPage(section.suppressLetterhead);
    }

    const { mainText, signOffText } = splitLetterSectionIntoMainAndSignOff(section.content);
    const parsedMainLines = parseFormattedLetterLines(mainText);

    for (const paraRuns of parsedMainLines) {
      const hasVisibleText = paraRuns.some((r) => sanitizePdfInlineRun(r.text).trim().length > 0);
      if (!hasVisibleText) {
        y += blankLineH;
        if (y > maxY) {
          startContinuationPage(section.suppressLetterhead);
        }
        continue;
      }

      const wrappedLines = wrapFormattedRunsForJsPdf(
        doc,
        paraRuns,
        bodyPdfFont,
        bodyFontSize,
        contentWidth
      );

      for (const wrappedLine of wrappedLines) {
        if (y + bodyLineH > maxY) {
          startContinuationPage(section.suppressLetterhead);
        }
        drawWrappedLineJsPdf(wrappedLine);
      }
    }

    if (signOffText) {
      const parsedSignOffLines = parseFormattedLetterLines(signOffText);
      const signOffItems: Array<
        { kind: 'blank' } | { kind: 'line'; runs: FormattedTextRun[] }
      > = [];
      let signOffHeightMm = 0;

      for (const paraRuns of parsedSignOffLines) {
        const hasVisibleText = paraRuns.some(
          (r) => sanitizePdfInlineRun(r.text).trim().length > 0
        );
        if (!hasVisibleText) {
          signOffItems.push({ kind: 'blank' });
          signOffHeightMm += blankLineH;
          continue;
        }
        const wrappedLines = wrapFormattedRunsForJsPdf(
          doc,
          paraRuns,
          bodyPdfFont,
          bodyFontSize,
          contentWidth
        );
        for (const wl of wrappedLines) {
          signOffItems.push({ kind: 'line', runs: wl });
          signOffHeightMm += bodyLineH;
        }
      }

      const gapBeforeSignOff = mainText.trim() ? blankLineH : 0;
      const naturalStartY = y + gapBeforeSignOff;

      // Keep the closing + sign-off grouped together (break-inside: avoid)
      if (naturalStartY + signOffHeightMm > maxY && signOffHeightMm <= maxY - (marginTop + 6)) {
        startContinuationPage(section.suppressLetterhead);
      } else {
        y = naturalStartY;
      }

      // Optionally pin the sign-off block near the bottom of the page above the footer without overlapping body text
      if (pinSignOffToBottom) {
        const pinnedStartY = maxY - signOffHeightMm - 1.5;
        if (pinnedStartY > y) {
          y = pinnedStartY;
        }
      }

      for (const item of signOffItems) {
        if (item.kind === 'blank') {
          y += blankLineH;
          if (y > maxY) {
            startContinuationPage(section.suppressLetterhead);
          }
        } else {
          if (y + bodyLineH > maxY) {
            startContinuationPage(section.suppressLetterhead);
          }
          drawWrappedLineJsPdf(item.runs);
        }
      }
    }
  });

  const endPage = doc.getNumberOfPages();
  const letterPageCount = endPage - startPage + 1;

  for (let p = startPage; p <= endPage; p += 1) {
    doc.setPage(p);
    const pageNumText = `Page ${p - startPage + 1} of ${letterPageCount}`;
    const rightEdgeX = pageWidth - marginX;

    if (bodyOnly) {
      // Body Only mode: omit letterhead footer & reference; show subtle pagination only on multi-page output
      if (letterPageCount > 1) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.2);
        doc.setTextColor(148, 163, 184);
        doc.text(pageNumText, rightEdgeX, pageHeight - 9, { align: 'right' });
      }
    } else if (includeLetterhead) {
      const sanitizedFooterParts = contactLines.footerParts
        .map((part) => sanitizePdfText(part).trim())
        .filter(Boolean);
      const compactFooter = sanitizedFooterParts.join(' | ');

      // Fit firm footer strictly within contentWidth (shrink slightly first, then wrap cleanly at " | " boundaries)
      let firmFontSize = 7.1;
      let firmLines: string[] = [];
      if (compactFooter) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(firmFontSize);
        const rawWidth = doc.getTextWidth(compactFooter);
        if (rawWidth <= contentWidth) {
          firmLines = [compactFooter];
        } else {
          const scaledSize = Math.max(
            6.1,
            Math.floor(((firmFontSize * contentWidth) / rawWidth) * 10) / 10
          );
          firmFontSize = scaledSize;
          doc.setFontSize(firmFontSize);
          if (doc.getTextWidth(compactFooter) <= contentWidth) {
            firmLines = [compactFooter];
          } else {
            firmFontSize = 6.6;
            doc.setFontSize(firmFontSize);
            const packed = packFooterPartsToWidth(
              sanitizedFooterParts,
              (t) => doc.getTextWidth(t),
              contentWidth
            );
            firmLines = packed
              .flatMap((line) => wrapPdfTextStrict(doc, line, contentWidth))
              .slice(0, 2);
          }
        }
      }

      const isWrappedFirmFooter = firmLines.length > 1;
      const ruleY = isWrappedFirmFooter ? pageHeight - 17.8 : pageHeight - 15.2;
      const firmStartY = isWrappedFirmFooter ? pageHeight - 14.3 : pageHeight - 11.5;
      const bottomRowY = pageHeight - 7.6;

      doc.setDrawColor(accentR, accentG, accentB);
      doc.setLineWidth(0.32);
      doc.line(marginX, ruleY, rightEdgeX, ruleY);

      if (firmLines.length > 0) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(firmFontSize);
        doc.setTextColor(accentR, accentG, accentB);
        firmLines.forEach((line, lIdx) => {
          doc.text(line, marginX, firmStartY + lIdx * 3.1);
        });
      }

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.1);
      doc.setTextColor(100, 116, 139);
      const pageNumW = doc.getTextWidth(pageNumText);
      const maxLeftW = Math.max(20, contentWidth - pageNumW - 5);
      const rawFooterLeft = refNo
        ? `Ref: ${refNo} | Private & Confidential`
        : 'Private & Confidential';
      const safeFooterLeft = clampSingleLineTextToWidth(
        rawFooterLeft,
        (t) => doc.getTextWidth(t),
        maxLeftW
      );
      if (safeFooterLeft) {
        doc.text(safeFooterLeft, marginX, bottomRowY);
      }
      doc.text(pageNumText, rightEdgeX, bottomRowY, { align: 'right' });
    } else {
      // Minimal reference / pagination line only so pre-printed paper footers stay unobstructed
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.2);
      doc.setTextColor(148, 163, 184);
      const pageNumW = doc.getTextWidth(pageNumText);
      if (refNo) {
        const safeRefText = clampSingleLineTextToWidth(
          `Ref: ${refNo}`,
          (t) => doc.getTextWidth(t),
          Math.max(20, contentWidth - pageNumW - 5)
        );
        if (safeRefText) {
          doc.text(safeRefText, marginX, pageHeight - 9);
        }
      }
      doc.text(pageNumText, rightEdgeX, pageHeight - 9, { align: 'right' });
    }
  }

  return { startPage, endPage, refNo, pic, clientName };
}

const CANVAS_CJK_TOKEN_REGEX =
  /(\s+|[\u2E80-\u2EFF\u2F00-\u2FDF\u3000-\u303F\u3040-\u30FF\u3100-\u312F\u31A0-\u31BF\u3200-\u32FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFFEF]|[^\s\u2E80-\u2EFF\u2F00-\u2FDF\u3000-\u303F\u3040-\u30FF\u3100-\u312F\u31A0-\u31BF\u3200-\u32FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFFEF]+)/g;

function buildCanvasFontString(
  sizePx: number,
  cssStack: string,
  bold = false,
  italic = false
): string {
  const stylePart = italic ? 'italic ' : '';
  const weightPart = bold ? '700 ' : '400 ';
  return `${stylePart}${weightPart}${sizePx.toFixed(2)}px ${cssStack}`;
}

function wrapPlainTextForCanvas(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidthPx: number,
  sizePx: number,
  cssStack: string,
  bold = false,
  italic = false
): string[] {
  const normalized = (text || '').replace(/\r\n?/g, '\n');
  if (!normalized.trim()) return [];
  ctx.font = buildCanvasFontString(sizePx, cssStack, bold, italic);
  const safeMax = Math.max(20, maxWidthPx);
  const lines: string[] = [];

  for (const rawLine of normalized.split('\n')) {
    if (!rawLine.trim()) {
      lines.push('');
      continue;
    }
    const tokens = rawLine.match(CANVAS_CJK_TOKEN_REGEX) || [rawLine];
    let current = '';
    for (const token of tokens) {
      const isSpace = /^\s+$/.test(token);
      if (!current && isSpace) continue;
      const candidate = current + token;
      if (current && ctx.measureText(candidate).width > safeMax) {
        lines.push(current.replace(/\s+$/, ''));
        current = isSpace ? '' : token;
      } else {
        current = candidate;
      }
      if (current && ctx.measureText(current).width > safeMax) {
        let chunk = '';
        for (const ch of current) {
          if (chunk && ctx.measureText(chunk + ch).width > safeMax) {
            lines.push(chunk);
            chunk = ch;
          } else {
            chunk += ch;
          }
        }
        current = chunk;
      }
    }
    if (current) {
      lines.push(current.replace(/\s+$/, ''));
    }
  }
  return lines;
}

function wrapFormattedRunsForCanvas(
  ctx: CanvasRenderingContext2D,
  runs: FormattedTextRun[],
  sizePx: number,
  cssStack: string,
  maxWidthPx: number
): FormattedTextRun[][] {
  const safeMax = Math.max(20, maxWidthPx);
  const tokens: FormattedTextRun[] = [];
  for (const run of runs) {
    if (!run.text) continue;
    const parts = run.text.match(CANVAS_CJK_TOKEN_REGEX) || [];
    for (const part of parts) {
      tokens.push({
        text: part,
        bold: run.bold,
        italic: run.italic,
        underline: run.underline,
      });
    }
  }
  if (tokens.length === 0) return [];

  const measure = (text: string, bold: boolean, italic: boolean) => {
    ctx.font = buildCanvasFontString(sizePx, cssStack, bold, italic);
    return ctx.measureText(text).width;
  };

  const wrapped: FormattedTextRun[][] = [];
  let currentLine: FormattedTextRun[] = [];
  let currentW = 0;

  for (const token of tokens) {
    const isSpace = /^\s+$/.test(token.text);
    const tokenW = measure(token.text, token.bold, token.italic);

    if (currentLine.length === 0 && isSpace && wrapped.length > 0) {
      continue;
    }

    if (currentLine.length > 0 && currentW + tokenW > safeMax + 0.5) {
      wrapped.push(trimTrailingSpaceRuns(currentLine));
      currentLine = [];
      currentW = 0;
      if (isSpace) continue;
    }

    if (!isSpace && tokenW > safeMax + 0.5) {
      let chunk = '';
      for (const ch of token.text) {
        const cand = chunk + ch;
        const candW = measure(cand, token.bold, token.italic);
        if (chunk && currentW + candW > safeMax + 0.5) {
          appendRunMerged(currentLine, { ...token, text: chunk });
          wrapped.push(trimTrailingSpaceRuns(currentLine));
          currentLine = [];
          currentW = 0;
          chunk = ch;
        } else {
          chunk = cand;
        }
      }
      if (chunk) {
        appendRunMerged(currentLine, { ...token, text: chunk });
        currentW += measure(chunk, token.bold, token.italic);
      }
      continue;
    }

    appendRunMerged(currentLine, token);
    currentW += tokenW;
  }

  if (currentLine.length > 0) {
    const finalized = trimTrailingSpaceRuns(currentLine);
    if (finalized.length > 0) wrapped.push(finalized);
  }
  return wrapped;
}

async function loadDataUrlAsImageElement(dataUrl: string): Promise<HTMLImageElement | null> {
  if (typeof Image === 'undefined') return null;
  return await new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    const timer = window.setTimeout(() => resolve(null), 3000);
    img.onload = () => {
      window.clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    img.src = dataUrl;
  });
}

/**
 * High-DPI native browser font canvas renderer -> jsPDF fallback for CJK/Mandarin letters
 * when running inside a sandboxed preview iframe that blocks window.print().
 * Preserves Page 1 letterhead & logo sizing, Page 2+ no-letterhead, "---PAGE BREAK---" splits,
 * bold/italic/underline formatting, font family, and font size.
 */
async function exportFormalTaxLettersCjkCanvasPdfFallback(
  payloads: FormalTaxLetterPayload[],
  filename: string
): Promise<void> {
  if (typeof document === 'undefined') return;
  try {
    if (document.fonts?.ready) {
      await Promise.race([
        document.fonts.ready.catch(() => undefined),
        new Promise<void>((resolve) => window.setTimeout(resolve, 1000)),
      ]);
    }

    const resolvedLogoMap = new Map<string, { asset: ResolvedPdfLogoAsset; img: HTMLImageElement } | null>();
    for (const payload of payloads) {
      const { include, config } = resolveEffectiveLetterhead(payload);
      if (!include) continue;
      const src = getEffectiveLetterheadLogoSrc(config);
      if (src && !resolvedLogoMap.has(src)) {
        const asset = await resolveLogoAssetForPdf(src);
        const img = asset ? await loadDataUrlAsImageElement(asset.dataUrl) : null;
        resolvedLogoMap.set(src, asset && img ? { asset, img } : null);
      }
    }

    const dpi = 192;
    const canvasW = Math.round((210 / 25.4) * dpi); // 1587px
    const canvasH = Math.round((297 / 25.4) * dpi); // 2245px
    const mm = (val: number) => (val / 210) * canvasW;
    const pt = (val: number) => val * (dpi / 72);
    const cssPxToCanvasPx = dpi / 96;

    const doc = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
    });

    let totalPdfPagesAdded = 0;

    for (const payload of payloads) {
      const bodyOnly = Boolean(payload.bodyOnly);
      const effectiveLh = resolveEffectiveLetterhead(payload);
      const { include: includeLetterhead, config: lh } = effectiveLh;
      const accent = /^#[0-9A-Fa-f]{6}$/.test(lh.accentColor || '') ? lh.accentColor : '#790D16';
      const contactLines = buildLetterheadContactLines(lh);
      const letterFontMeta = resolveLetterFontMeta(payload.fontFamily);
      const bodyCssStack = letterFontMeta.cssStack;
      const bodyFontSizePt = resolveLetterFontSizePt(payload.fontSizePt);
      const logoSrc = includeLetterhead ? getEffectiveLetterheadLogoSrc(lh) : '';
      const resolvedLogo = logoSrc ? (resolvedLogoMap.get(logoSrc) ?? null) : null;

      const marginX = mm(20);
      const marginTop = mm(16);
      const contentWidth = canvasW - marginX * 2;
      const footerReserve = mm(includeLetterhead ? 21 : bodyOnly ? 14 : 17);
      const maxY = canvasH - footerReserve;

      const refNo = payload.includeReference === false ? '' : (payload.referenceNo || '').trim();
      const dateLabel = (payload.letterDateLabel || '-').trim() || '-';
      const clientName = (payload.clientName || '-').trim() || '-';
      const clientId = (payload.clientId || '-').trim() || '-';
      const tin = (payload.tin || '-').trim() || '-';
      const companyNo = (payload.companyNo || '').trim();
      const fye = (payload.fye || '-').trim() || '-';
      const ya = (payload.ya || '-').trim() || '-';
      const rawPic = (payload.pic || '').trim();
      const pic = rawPic && rawPic !== '-' ? rawPic : '';
      const subject = (payload.subject || '').trim();

      const letterCanvases: HTMLCanvasElement[] = [];

      const createBlankPageCanvas = (): {
        canvas: HTMLCanvasElement;
        ctx: CanvasRenderingContext2D;
      } => {
        const canvas = document.createElement('canvas');
        canvas.width = canvasW;
        canvas.height = canvasH;
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvasW, canvasH);
        ctx.textBaseline = 'alphabetic';
        letterCanvases.push(canvas);
        return { canvas, ctx };
      };

      let current = createBlankPageCanvas();
      let y = marginTop;

      const drawCanvasLetterhead = () => {
        const headerStartY = y;
        const rightEdgeX = canvasW - marginX;
        const logoHeightPx = clampLetterheadLogoHeightPx(lh.logoHeightPx);
        const targetLogoH = logoHeightPx * cssPxToCanvasPx;
        let plannedLogoH = targetLogoH;
        let plannedLogoW = targetLogoH * 1.75;
        if (resolvedLogo && resolvedLogo.asset.width > 0 && resolvedLogo.asset.height > 0) {
          const ratio = resolvedLogo.asset.width / resolvedLogo.asset.height;
          plannedLogoH = targetLogoH;
          plannedLogoW = plannedLogoH * ratio;
          if (plannedLogoW > contentWidth) {
            plannedLogoW = contentWidth;
            plannedLogoH = plannedLogoW / ratio;
          }
        }

        const leftTextMaxW = Math.max(mm(44), contentWidth - plannedLogoW - mm(6));
        let leftTextY = headerStartY + mm(3.8);

        const firmTitleLines = wrapPlainTextForCanvas(
          current.ctx,
          lh.firmName || 'WANG & PARTNERS PLT',
          leftTextMaxW,
          pt(12.5),
          LETTER_CJK_FONT_STACK,
          true
        );
        current.ctx.fillStyle = accent;
        current.ctx.font = buildCanvasFontString(pt(12.5), LETTER_CJK_FONT_STACK, true);
        for (const tLine of firmTitleLines.slice(0, 2)) {
          current.ctx.fillText(tLine, marginX, leftTextY);
          leftTextY += mm(4.5);
        }

        if (lh.department?.trim()) {
          const deptLines = wrapPlainTextForCanvas(
            current.ctx,
            lh.department,
            leftTextMaxW,
            pt(8.6),
            LETTER_CJK_FONT_STACK,
            true
          );
          current.ctx.fillStyle = '#1e293b';
          current.ctx.font = buildCanvasFontString(pt(8.6), LETTER_CJK_FONT_STACK, true);
          for (const dLine of deptLines.slice(0, 2)) {
            current.ctx.fillText(dLine, marginX, leftTextY);
            leftTextY += mm(3.7);
          }
        }

        if (lh.tagline?.trim()) {
          const tagLines = wrapPlainTextForCanvas(
            current.ctx,
            lh.tagline,
            leftTextMaxW,
            pt(7.6),
            LETTER_CJK_FONT_STACK
          );
          current.ctx.fillStyle = '#334155';
          current.ctx.font = buildCanvasFontString(pt(7.6), LETTER_CJK_FONT_STACK);
          for (const tgLine of tagLines.slice(0, 2)) {
            current.ctx.fillText(tgLine, marginX, leftTextY);
            leftTextY += mm(3.4);
          }
        }

        current.ctx.fillStyle = '#475569';
        current.ctx.font = buildCanvasFontString(pt(7.6), LETTER_CJK_FONT_STACK);
        if (lh.address?.trim()) {
          const addrLines = wrapPlainTextForCanvas(
            current.ctx,
            lh.address,
            leftTextMaxW,
            pt(7.6),
            LETTER_CJK_FONT_STACK
          );
          for (const aLine of addrLines.slice(0, 3)) {
            current.ctx.fillText(aLine, marginX, leftTextY);
            leftTextY += mm(3.3);
          }
        }
        if (contactLines.phoneLine) {
          const phoneLines = wrapPlainTextForCanvas(
            current.ctx,
            contactLines.phoneLine,
            leftTextMaxW,
            pt(7.6),
            LETTER_CJK_FONT_STACK
          );
          for (const pLine of phoneLines.slice(0, 2)) {
            current.ctx.fillText(pLine, marginX, leftTextY);
            leftTextY += mm(3.3);
          }
        }
        if (contactLines.webLine) {
          const webLines = wrapPlainTextForCanvas(
            current.ctx,
            contactLines.webLine,
            leftTextMaxW,
            pt(7.6),
            LETTER_CJK_FONT_STACK
          );
          for (const wLine of webLines.slice(0, 2)) {
            current.ctx.fillText(wLine, marginX, leftTextY);
            leftTextY += mm(3.3);
          }
        }

        const leftBlockH = Math.max(0, leftTextY - headerStartY);
        const headerRowH = Math.max(leftBlockH, plannedLogoH);
        let rightLogoBottomY = headerStartY + plannedLogoH;

        if (resolvedLogo) {
          const logoX = rightEdgeX - plannedLogoW;
          const logoY = headerStartY + Math.max(0, (headerRowH - plannedLogoH) / 2);
          current.ctx.drawImage(resolvedLogo.img, logoX, logoY, plannedLogoW, plannedLogoH);
          rightLogoBottomY = logoY + plannedLogoH;
        } else {
          const badgeH = targetLogoH;
          const badgeW = Math.min(contentWidth * 0.6, badgeH * 1.75);
          const badgeX = rightEdgeX - badgeW;
          const badgeY = headerStartY + Math.max(0, (headerRowH - badgeH) / 2);
          current.ctx.fillStyle = accent;
          current.ctx.fillRect(badgeX, badgeY, badgeW, badgeH);
          current.ctx.fillStyle = '#ffffff';
          const badgeFontPx = Math.max(pt(8.5), badgeH * 0.36);
          current.ctx.font = buildCanvasFontString(badgeFontPx, LETTER_CJK_FONT_STACK, true);
          current.ctx.textAlign = 'center';
          current.ctx.fillText(
            getFirmMonogram(lh.firmName || 'WP'),
            badgeX + badgeW / 2,
            badgeY + badgeH / 2 + badgeFontPx * 0.34
          );
          current.ctx.textAlign = 'left';
          rightLogoBottomY = badgeY + badgeH;
        }

        y = Math.max(leftTextY, rightLogoBottomY) + mm(2.4);
        current.ctx.strokeStyle = accent;
        current.ctx.lineWidth = mm(0.55);
        current.ctx.beginPath();
        current.ctx.moveTo(marginX, y);
        current.ctx.lineTo(rightEdgeX, y);
        current.ctx.stroke();
        y += mm(6.2);
      };

      if (bodyOnly) {
        // Body Only mode: start Page 1 directly with the Letter Body at clean standard top/side margins
        y = marginTop + mm(3);
      } else {
        // Page 1 Letterhead (follows Letterhead Pages setting)
        if (shouldRenderLetterheadOnPage(effectiveLh, 1, false)) {
          drawCanvasLetterhead();
        } else if (!includeLetterhead) {
          y = marginTop + mm(26);
        } else {
          y = marginTop + mm(3);
        }

        // Page 1 Recipient & Meta block
        const topBlockY = y;
        let leftY = topBlockY;
        const recipientNameSizePx = pt(Math.max(9.5, bodyFontSizePt - 0.5));
        const recipientAddrSizePx = pt(Math.max(9, bodyFontSizePt - 1));
        const recipientNameLines = wrapPlainTextForCanvas(
          current.ctx,
          payload.recipientName || clientName,
          mm(78),
          recipientNameSizePx,
          bodyCssStack,
          true
        );
        current.ctx.fillStyle = '#0f172a';
        current.ctx.font = buildCanvasFontString(recipientNameSizePx, bodyCssStack, true);
        for (const line of recipientNameLines) {
          current.ctx.fillText(line, marginX, leftY);
          leftY += mm(4.3);
        }

        const recipientAddrLines = wrapPlainTextForCanvas(
          current.ctx,
          payload.recipientAddress || '',
          mm(78),
          recipientAddrSizePx,
          bodyCssStack
        );
        current.ctx.fillStyle = '#334155';
        current.ctx.font = buildCanvasFontString(recipientAddrSizePx, bodyCssStack);
        for (const line of recipientAddrLines) {
          current.ctx.fillText(line, marginX, leftY);
          leftY += mm(4.1);
        }

        let rightY = topBlockY;
        const metaLabelX = mm(106);
        const metaValX = mm(124);
        const metaValMaxW = canvasW - marginX - metaValX;
        const metaRows: Array<{ label: string; value: string; boldValue?: boolean }> = [];
        if (refNo) metaRows.push({ label: 'Our Ref:', value: refNo, boldValue: true });
        metaRows.push(
          { label: 'Date:', value: dateLabel },
          { label: 'Client ID:', value: clientId },
          { label: 'TIN:', value: tin }
        );
        if (companyNo) metaRows.push({ label: 'Reg. No.:', value: companyNo });
        metaRows.push({ label: 'FYE / YA:', value: `${fye} / YA ${ya}` });

        for (const row of metaRows) {
          current.ctx.fillStyle = '#475569';
          current.ctx.font = buildCanvasFontString(pt(8.0), LETTER_CJK_FONT_STACK, true);
          current.ctx.fillText(row.label, metaLabelX, rightY);

          const monoStack = `ui-monospace, monospace, ${LETTER_CJK_FONT_STACK}`;
          const valLines = wrapPlainTextForCanvas(
            current.ctx,
            row.value,
            metaValMaxW,
            pt(7.8),
            monoStack,
            Boolean(row.boldValue)
          );
          const safeLines = valLines.length > 0 ? valLines : ['-'];
          current.ctx.fillStyle = '#0f172a';
          current.ctx.font = buildCanvasFontString(pt(7.8), monoStack, Boolean(row.boldValue));
          safeLines.forEach((vLine, idx) => {
            current.ctx.fillText(vLine, metaValX, rightY + idx * mm(3.6));
          });
          rightY += Math.max(1, safeLines.length) * mm(3.6) + mm(0.6);
        }

        y = Math.max(leftY, rightY) + mm(5);

        // Page 1 Subject line (omitted completely when subject is blank)
        if (subject) {
          const subjectSizePx = pt(bodyFontSizePt + 0.3);
          const subjectLines = wrapPlainTextForCanvas(
            current.ctx,
            `RE: ${subject}`,
            contentWidth,
            subjectSizePx,
            bodyCssStack,
            true
          );
          current.ctx.fillStyle = '#0f172a';
          current.ctx.font = buildCanvasFontString(subjectSizePx, bodyCssStack, true);
          for (const sLine of subjectLines) {
            current.ctx.fillText(sLine, marginX, y);
            y += mm(Math.max(4.6, bodyFontSizePt * 0.47));
          }
          current.ctx.strokeStyle = '#0f172a';
          current.ctx.lineWidth = mm(0.35);
          current.ctx.beginPath();
          current.ctx.moveTo(marginX, y - mm(1.4));
          current.ctx.lineTo(canvasW - marginX, y - mm(1.4));
          current.ctx.stroke();
          y += mm(5.5);
        }
      }

      // Body paragraphs with explicit "---PAGE BREAK---" / "---PAGE BREAK (NO LETTERHEAD)---" splits, spacing presets, sign-off grouping, and optional bottom pinning
      const spacingMetrics = resolveLetterSpacingMetrics(payload.letterSpacing);
      const pinSignOffToBottom = Boolean(payload.pinSignOffToBottom);
      const bodySizePx = pt(bodyFontSizePt);
      const bodyLineH = mm(Number((bodyFontSizePt * spacingMetrics.pdfLineHeightFactor).toFixed(2)));
      const blankLineH = mm(Number((bodyFontSizePt * spacingMetrics.pdfBlankLineFactor).toFixed(2)));
      const underlineH = Math.max(1.2, mm(Math.max(0.18, bodyFontSizePt * 0.022)));
      const underlineOffset = mm(Number((bodyFontSizePt * 0.095).toFixed(2)));

      const startContinuationPage = (suppressLetterhead: boolean) => {
        current = createBlankPageCanvas();
        const nextLetterPageNo = letterCanvases.length;
        if (!bodyOnly && shouldRenderLetterheadOnPage(effectiveLh, nextLetterPageNo, suppressLetterhead)) {
          y = marginTop;
          drawCanvasLetterhead();
        } else {
          y = marginTop + mm(3);
        }
      };

      const drawWrappedLineCanvas = (wrappedLine: FormattedTextRun[]) => {
        let cursorX = marginX;
        for (const seg of wrappedLine) {
          current.ctx.fillStyle = '#1e293b';
          current.ctx.font = buildCanvasFontString(
            bodySizePx,
            bodyCssStack,
            seg.bold,
            seg.italic
          );
          current.ctx.fillText(seg.text, cursorX, y);
          const segW = current.ctx.measureText(seg.text).width;
          if (seg.underline && seg.text.trim().length > 0) {
            current.ctx.fillRect(cursorX, y + underlineOffset, segW, underlineH);
          }
          cursorX += segW;
        }
        y += bodyLineH;
      };

      const explicitSections = splitLetterBodyIntoPageSections(payload.body);
      explicitSections.forEach((section, sectionIdx) => {
        if (sectionIdx > 0) {
          startContinuationPage(section.suppressLetterhead);
        }
        const { mainText, signOffText } = splitLetterSectionIntoMainAndSignOff(section.content);
        const parsedMainLines = parseFormattedLetterLines(mainText);
        for (const paraRuns of parsedMainLines) {
          const hasVisible = paraRuns.some((r) => r.text.trim().length > 0);
          if (!hasVisible) {
            y += blankLineH;
            if (y > maxY) startContinuationPage(section.suppressLetterhead);
            continue;
          }
          const wrappedLines = wrapFormattedRunsForCanvas(
            current.ctx,
            paraRuns,
            bodySizePx,
            bodyCssStack,
            contentWidth
          );
          for (const wrappedLine of wrappedLines) {
            if (y + bodyLineH > maxY) {
              startContinuationPage(section.suppressLetterhead);
            }
            drawWrappedLineCanvas(wrappedLine);
          }
        }

        if (signOffText) {
          const parsedSignOffLines = parseFormattedLetterLines(signOffText);
          const signOffItems: Array<
            { kind: 'blank' } | { kind: 'line'; runs: FormattedTextRun[] }
          > = [];
          let signOffHeightPx = 0;

          for (const paraRuns of parsedSignOffLines) {
            const hasVisible = paraRuns.some((r) => r.text.trim().length > 0);
            if (!hasVisible) {
              signOffItems.push({ kind: 'blank' });
              signOffHeightPx += blankLineH;
              continue;
            }
            const wrappedLines = wrapFormattedRunsForCanvas(
              current.ctx,
              paraRuns,
              bodySizePx,
              bodyCssStack,
              contentWidth
            );
            for (const wl of wrappedLines) {
              signOffItems.push({ kind: 'line', runs: wl });
              signOffHeightPx += bodyLineH;
            }
          }

          const gapBeforeSignOff = mainText.trim() ? blankLineH : 0;
          const naturalStartY = y + gapBeforeSignOff;

          if (
            naturalStartY + signOffHeightPx > maxY &&
            signOffHeightPx <= maxY - (marginTop + mm(6))
          ) {
            startContinuationPage(section.suppressLetterhead);
          } else {
            y = naturalStartY;
          }

          if (pinSignOffToBottom) {
            const pinnedStartY = maxY - signOffHeightPx - mm(1.5);
            if (pinnedStartY > y) {
              y = pinnedStartY;
            }
          }

          for (const item of signOffItems) {
            if (item.kind === 'blank') {
              y += blankLineH;
              if (y > maxY) startContinuationPage(section.suppressLetterhead);
            } else {
              if (y + bodyLineH > maxY) startContinuationPage(section.suppressLetterhead);
              drawWrappedLineCanvas(item.runs);
            }
          }
        }
      });

      // Draw per-letter footer on every page of this letter and append to jsPDF
      const letterPageCount = letterCanvases.length;
      const rightEdgeX = canvasW - marginX;
      letterCanvases.forEach((canvas, idx) => {
        const ctx = canvas.getContext('2d')!;
        const pageNumLabel = `Page ${idx + 1} of ${letterPageCount}`;
        if (bodyOnly) {
          if (letterPageCount > 1) {
            ctx.fillStyle = '#94a3b8';
            ctx.font = buildCanvasFontString(pt(7.2), LETTER_CJK_FONT_STACK);
            ctx.textAlign = 'right';
            ctx.fillText(pageNumLabel, rightEdgeX, canvasH - mm(9));
            ctx.textAlign = 'left';
          }
        } else if (includeLetterhead) {
          const compactFooter = contactLines.compactFooterLine;
          let firmFontPt = 7.1;
          let firmLines: string[] = [];
          if (compactFooter) {
            ctx.font = buildCanvasFontString(pt(firmFontPt), LETTER_CJK_FONT_STACK, true);
            const rawWidth = ctx.measureText(compactFooter).width;
            if (rawWidth <= contentWidth) {
              firmLines = [compactFooter];
            } else {
              const scaledPt = Math.max(
                6.1,
                Math.floor(((firmFontPt * contentWidth) / rawWidth) * 10) / 10
              );
              firmFontPt = scaledPt;
              ctx.font = buildCanvasFontString(pt(firmFontPt), LETTER_CJK_FONT_STACK, true);
              if (ctx.measureText(compactFooter).width <= contentWidth) {
                firmLines = [compactFooter];
              } else {
                firmFontPt = 6.6;
                ctx.font = buildCanvasFontString(pt(firmFontPt), LETTER_CJK_FONT_STACK, true);
                const packed = packFooterPartsToWidth(
                  contactLines.footerParts,
                  (t) => ctx.measureText(t).width,
                  contentWidth
                );
                firmLines = packed
                  .flatMap((line) =>
                    wrapPlainTextForCanvas(
                      ctx,
                      line,
                      contentWidth,
                      pt(firmFontPt),
                      LETTER_CJK_FONT_STACK,
                      true
                    )
                  )
                  .slice(0, 2);
              }
            }
          }

          const isWrappedFirmFooter = firmLines.length > 1;
          const ruleY = canvasH - mm(isWrappedFirmFooter ? 17.8 : 15.2);
          const firmStartY = canvasH - mm(isWrappedFirmFooter ? 14.3 : 11.5);
          const bottomRowY = canvasH - mm(7.6);

          ctx.strokeStyle = accent;
          ctx.lineWidth = mm(0.32);
          ctx.beginPath();
          ctx.moveTo(marginX, ruleY);
          ctx.lineTo(rightEdgeX, ruleY);
          ctx.stroke();

          if (firmLines.length > 0) {
            ctx.fillStyle = accent;
            ctx.font = buildCanvasFontString(pt(firmFontPt), LETTER_CJK_FONT_STACK, true);
            ctx.textAlign = 'left';
            firmLines.forEach((line, lIdx) => {
              ctx.fillText(line, marginX, firmStartY + lIdx * mm(3.1));
            });
          }

          ctx.fillStyle = '#64748b';
          ctx.font = buildCanvasFontString(pt(7.1), LETTER_CJK_FONT_STACK);
          const pageNumW = ctx.measureText(pageNumLabel).width;
          const maxLeftW = Math.max(mm(20), contentWidth - pageNumW - mm(5));
          const rawFooterLeft = refNo
            ? `Ref: ${refNo} | Private & Confidential`
            : 'Private & Confidential';
          const safeFooterLeft = clampSingleLineTextToWidth(
            rawFooterLeft,
            (t) => ctx.measureText(t).width,
            maxLeftW
          );
          if (safeFooterLeft) {
            ctx.textAlign = 'left';
            ctx.fillText(safeFooterLeft, marginX, bottomRowY);
          }
          ctx.textAlign = 'right';
          ctx.fillText(pageNumLabel, rightEdgeX, bottomRowY);
          ctx.textAlign = 'left';
        } else {
          ctx.fillStyle = '#94a3b8';
          ctx.font = buildCanvasFontString(pt(7.2), LETTER_CJK_FONT_STACK);
          const pageNumW = ctx.measureText(pageNumLabel).width;
          if (refNo) {
            const safeRef = clampSingleLineTextToWidth(
              `Ref: ${refNo}`,
              (t) => ctx.measureText(t).width,
              Math.max(mm(20), contentWidth - pageNumW - mm(5))
            );
            if (safeRef) {
              ctx.textAlign = 'left';
              ctx.fillText(safeRef, marginX, canvasH - mm(9));
            }
          }
          ctx.textAlign = 'right';
          ctx.fillText(pageNumLabel, rightEdgeX, canvasH - mm(9));
          ctx.textAlign = 'left';
        }

        if (totalPdfPagesAdded > 0) {
          doc.addPage();
        }
        doc.addImage(canvas.toDataURL('image/jpeg', 0.94), 'JPEG', 0, 0, 210, 297);
        totalPdfPagesAdded += 1;
      });
    }

    const blob = doc.output('blob');
    triggerBlobDownload(blob, filename);
    showToast(
      `Downloaded ${filename} (CJK font rendering enabled for Mandarin / non-Latin text).`,
      'success',
      3800
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    showToast(`CJK Letter PDF export failed: ${msg}`, 'error');
  }
}

/**
 * Generates and downloads a formal A4 Portrait PDF tax letter using jsPDF with
 * TJW Group firm letterhead (optional), automatic multi-page continuation, and
 * repeating footer page numbers. When CJK / Mandarin / non-Latin text is detected,
 * routes to the styled Print-to-PDF view (with high-DPI CJK Canvas PDF fallback
 * if printing is blocked inside a sandboxed preview iframe) so Chinese characters
 * render crisply without blank boxes or garbled symbols.
 */
export async function exportFormalTaxLetterPdf(payload: FormalTaxLetterPayload): Promise<void> {
  try {
    const fileRefToken =
      payload.includeReference === false
        ? payload.clientId || 'Letter'
        : payload.referenceNo?.trim() || payload.clientId || 'Letter';
    const safeFile =
      payload.filename && payload.filename.endsWith('.pdf')
        ? payload.filename
        : `Letter_${sanitizeFilenameBase(payload.clientName)}_${sanitizeFilenameBase(
            fileRefToken
          )}.pdf`;

    if (formalLetterContainsCjkOrNonLatin(payload)) {
      const printDoc = buildFormalTaxLettersPrintDocument(
        [payload],
        payload.subject || 'Tax Letter'
      );
      printHtml(printDoc, {
        waitForFonts: true,
        onBeforePrint: () => {
          showToast(
            'Chinese / non-Latin characters detected — choose "Save as PDF" in the print dialog for crisp Mandarin rendering.',
            'info',
            4500
          );
        },
        onSandboxBlocked: () => {
          void exportFormalTaxLettersCjkCanvasPdfFallback([payload], safeFile);
        },
      });
      return;
    }

    const { include, config } = resolveEffectiveLetterhead(payload);
    const effectiveLogoSrc = include ? getEffectiveLetterheadLogoSrc(config) : '';
    const logoAsset = effectiveLogoSrc
      ? await resolveLogoAssetForPdf(effectiveLogoSrc)
      : null;

    const doc = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
    });

    const rendered = renderFormalTaxLetterToJsPdf(doc, payload, false, logoAsset);

    const finalSafeFile =
      payload.filename && payload.filename.endsWith('.pdf')
        ? payload.filename
        : `Letter_${sanitizeFilenameBase(rendered.clientName)}_${sanitizeFilenameBase(
            rendered.refNo || payload.clientId || 'Letter'
          )}.pdf`;

    const blob = doc.output('blob');
    triggerBlobDownload(blob, finalSafeFile);

    const remoteLogoBlocked =
      include &&
      Boolean(effectiveLogoSrc) &&
      !effectiveLogoSrc.startsWith('data:image/') &&
      !logoAsset;

    if (remoteLogoBlocked) {
      showToast(
        `Downloaded ${finalSafeFile} (Remote logo URL blocked by browser CORS — upload a local PNG/JPG in Letterhead Settings to embed the logo in PDFs.)`,
        'warning',
        5500
      );
    } else {
      showToast(`Downloaded ${finalSafeFile}`, 'success', 3200);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    showToast(`Letter PDF export failed: ${msg}`, 'error');
  }
}

/**
 * Generates and downloads ONE combined multi-page A4 Portrait PDF containing all
 * selected client letters with Page 1 firm letterhead, Page 2+ no-letterhead,
 * clean page breaks, and independent per-letter page numbers. Routes to CJK-safe
 * Print-to-PDF (with high-DPI CJK Canvas PDF fallback) whenever any letter contains
 * Mandarin / Chinese / non-Latin characters.
 */
export async function exportBatchFormalTaxLettersPdf(
  payloads: FormalTaxLetterPayload[],
  filename?: string
): Promise<void> {
  if (!payloads.length) {
    showToast('No letters selected to export.', 'warning', 2500);
    return;
  }
  try {
    const today = new Date().toISOString().slice(0, 10);
    const tplSlug = sanitizeFilenameBase(payloads[0]?.templateName || 'Batch_Letters').slice(0, 32);
    const safeFile =
      filename && filename.endsWith('.pdf')
        ? filename
        : `Batch_${tplSlug}_${payloads.length}clients_${today}.pdf`;

    if (payloads.some((p) => formalLetterContainsCjkOrNonLatin(p))) {
      const printDoc = buildFormalTaxLettersPrintDocument(
        payloads,
        `${payloads[0]?.templateName || 'Batch Tax Letters'} — ${payloads.length} Clients`
      );
      printHtml(printDoc, {
        waitForFonts: true,
        onBeforePrint: () => {
          showToast(
            `Chinese / non-Latin characters detected — choose "Save as PDF" in the print dialog for crisp Mandarin output (${payloads.length} ${
              payloads.length === 1 ? 'letter' : 'letters'
            }).`,
            'info',
            4800
          );
        },
        onSandboxBlocked: () => {
          void exportFormalTaxLettersCjkCanvasPdfFallback(payloads, safeFile);
        },
      });
      return;
    }

    // Resolve each unique active logo source once so every client page draws the real logo cleanly
    const resolvedLogoMap = new Map<string, ResolvedPdfLogoAsset | null>();
    let anyRemoteLogoBlocked = false;
    for (const payload of payloads) {
      const { include, config } = resolveEffectiveLetterhead(payload);
      if (!include) continue;
      const src = getEffectiveLetterheadLogoSrc(config);
      if (src && !resolvedLogoMap.has(src)) {
        const asset = await resolveLogoAssetForPdf(src);
        resolvedLogoMap.set(src, asset);
        if (!src.startsWith('data:image/') && !asset) {
          anyRemoteLogoBlocked = true;
        }
      }
    }

    const doc = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
    });

    payloads.forEach((payload, idx) => {
      const { include, config } = resolveEffectiveLetterhead(payload);
      const src = include ? getEffectiveLetterheadLogoSrc(config) : '';
      const logoAsset = src ? (resolvedLogoMap.get(src) ?? null) : null;
      renderFormalTaxLetterToJsPdf(doc, payload, idx > 0, logoAsset);
    });

    const blob = doc.output('blob');
    triggerBlobDownload(blob, safeFile);

    if (anyRemoteLogoBlocked) {
      showToast(
        `Downloaded ${safeFile} (${payloads.length} ${payloads.length === 1 ? 'letter' : 'letters'}) — Remote logo URL blocked by CORS. Upload a local PNG/JPG in Letterhead Settings to embed the logo.`,
        'warning',
        5500
      );
    } else {
      showToast(
        `Downloaded ${safeFile} (${payloads.length} ${payloads.length === 1 ? 'letter' : 'letters'})`,
        'success',
        3500
      );
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    showToast(`Batch PDF export failed: ${msg}`, 'error');
  }
}

function buildFormalTaxLetterArticleHtml(payload: FormalTaxLetterPayload, isLastLetter: boolean): string {
  const bodyOnly = Boolean(payload.bodyOnly);
  const effectiveLh = resolveEffectiveLetterhead(payload);
  const { include: includeLetterhead, pagesMode, config: lh } = effectiveLh;
  const accent = /^#[0-9A-Fa-f]{6}$/.test(lh.accentColor || '') ? lh.accentColor : '#790D16';
  const logoSrc = getEffectiveLetterheadLogoSrc(lh);
  const logoHeightPx = clampLetterheadLogoHeightPx(lh.logoHeightPx);
  const badgeMinWidthPx = Math.round(logoHeightPx * 1.45);
  const badgeFontSizePx = Math.round(Math.max(11, logoHeightPx * 0.28));
  const contactLines = buildLetterheadContactLines(lh);
  const letterFontMeta = resolveLetterFontMeta(payload.fontFamily);
  const letterFontSizePt = resolveLetterFontSizePt(payload.fontSizePt);

  const recipientHtml = escapeHtml(payload.recipientName || payload.clientName).replace(
    /\n/g,
    '<br />'
  );
  const addressHtml = escapeHtml(payload.recipientAddress || '').replace(/\n/g, '<br />');
  const explicitSections = splitLetterBodyIntoPageSections(payload.body);
  const totalPages = explicitSections.length;

  const fullLetterheadHtml = `<div class="letterhead" style="border-bottom-color: ${accent};">
        <div class="lh-details">
          <p class="firm-title" style="color: ${accent};">${escapeHtml(lh.firmName || 'WANG & PARTNERS PLT')}</p>
          ${lh.department?.trim() ? `<p class="firm-dept">${escapeHtml(lh.department)}</p>` : ''}
          ${lh.tagline?.trim() ? `<p class="firm-tagline">${escapeHtml(lh.tagline)}</p>` : ''}
          ${lh.address?.trim() ? `<p class="firm-meta">${escapeHtml(lh.address)}</p>` : ''}
          ${contactLines.phoneLine ? `<p class="firm-meta">${escapeHtml(contactLines.phoneLine)}</p>` : ''}
          ${contactLines.webLine ? `<p class="firm-meta">${escapeHtml(contactLines.webLine)}</p>` : ''}
        </div>
        <div class="lh-logo">
          ${
            logoSrc
              ? `<img src="${escapeHtml(logoSrc)}" alt="${escapeHtml(lh.firmName)}" style="height: ${logoHeightPx}px; width: auto; max-width: none; max-height: none; display: block;" />`
              : `<div class="lh-badge" style="background: ${accent}; height: ${logoHeightPx}px; min-width: ${badgeMinWidthPx}px; font-size: ${badgeFontSizePx}px;">${escapeHtml(
                  getFirmMonogram(lh.firmName)
                )}</div>`
          }
        </div>
      </div>`;
  const preprintedSpacerHtml = `<div class="preprinted-spacer"></div>`;

  const effectiveRef = payload.includeReference === false ? '' : (payload.referenceNo || '').trim();
  const effectiveSubject = (payload.subject || '').trim();
  const printFooterLeft = effectiveRef
    ? `Ref: ${effectiveRef} | Private & Confidential`
    : 'Private & Confidential';

  const spacingMetrics = resolveLetterSpacingMetrics(payload.letterSpacing);
  const pinSignOffToBottom = Boolean(payload.pinSignOffToBottom);
  const bodyTypographyStyle = [
    `font-family: ${letterFontMeta.cssStack};`,
    `font-size: ${letterFontSizePt}pt;`,
    `line-height: ${spacingMetrics.cssLineHeight};`,
    `--letter-para-gap: ${spacingMetrics.cssParaGapPx}px;`,
    `--letter-blank-h: ${spacingMetrics.cssBlankLineEm}em;`,
  ].join(' ');

  const renderTextLinesToHtml = (text: string): string =>
    parseFormattedLetterLines(text || '')
      .map((lineRuns) => {
        const hasContent = lineRuns.some((r) => r.text.trim().length > 0);
        return hasContent
          ? `<p>${renderFormattedRunsToSafeHtml(lineRuns)}</p>`
          : '<div class="spacer"></div>';
      })
      .join('');

  return explicitSections
    .map((section, pageIdx) => {
      const pageNumber = pageIdx + 1;
      const isLastSheet = isLastLetter && pageIdx === totalPages - 1;
      const pageLabel = `Page ${pageNumber} of ${totalPages}`;
      const { mainText, signOffText } = splitLetterSectionIntoMainAndSignOff(section.content || '');
      const mainHtml = renderTextLinesToHtml(mainText);
      const signOffHtml = signOffText ? renderTextLinesToHtml(signOffText) : '';
      const hasPinnedSignOff = Boolean(pinSignOffToBottom && signOffHtml);
      const bodyInnerHtml = signOffHtml
        ? `<div class="body-main">${mainHtml}</div><div class="signoff-block${
            hasPinnedSignOff ? ' signoff-pinned' : ''
          }">${signOffHtml}</div>`
        : mainHtml;

      const footerHtml = bodyOnly
        ? totalPages > 1
          ? `<div class="footer footer-minimal">
              <div class="footer-meta">
                <span class="footer-meta-left"></span>
                <span class="footer-meta-right">${escapeHtml(pageLabel)}</span>
              </div>
            </div>`
          : ''
        : includeLetterhead
        ? `<div class="footer" style="border-top-color: ${accent};">
            <div class="footer-firm" style="color: ${accent};">${escapeHtml(
              contactLines.compactFooterLine
            )}</div>
            <div class="footer-meta">
              <span class="footer-meta-left">${escapeHtml(printFooterLeft)}</span>
              <span class="footer-meta-right">${escapeHtml(pageLabel)}</span>
            </div>
          </div>`
        : `<div class="footer footer-minimal">
            <div class="footer-meta">
              <span class="footer-meta-left">${effectiveRef ? `Ref: ${escapeHtml(effectiveRef)}` : ''}</span>
              <span class="footer-meta-right">${escapeHtml(pageLabel)}</span>
            </div>
          </div>`;

      const page1HeaderBlockHtml = `<div class="meta-grid" style="font-family: ${letterFontMeta.cssStack};">
              <div class="recipient" style="font-size: ${Math.max(9.5, letterFontSizePt - 0.5)}pt;">
                <div class="recipient-name">${recipientHtml}</div>
                ${addressHtml ? `<div>${addressHtml}</div>` : ''}
              </div>
              <div class="meta-box">
                ${effectiveRef ? `<div class="meta-row"><span class="meta-k">Our Ref:</span><span class="meta-v">${escapeHtml(effectiveRef)}</span></div>` : ''}
                <div class="meta-row"><span class="meta-k">Date:</span><span class="meta-v">${escapeHtml(payload.letterDateLabel || '-')}</span></div>
                <div class="meta-row"><span class="meta-k">Client ID:</span><span class="meta-v">${escapeHtml(payload.clientId || '-')}</span></div>
                <div class="meta-row"><span class="meta-k">TIN:</span><span class="meta-v">${escapeHtml(payload.tin || '-')}</span></div>
                <div class="meta-row"><span class="meta-k">FYE / YA:</span><span class="meta-v">${escapeHtml(payload.fye || '-')} / YA ${escapeHtml(payload.ya || '-')}</span></div>
              </div>
            </div>
            ${effectiveSubject ? `<div class="subject" style="font-family: ${letterFontMeta.cssStack}; font-size: ${letterFontSizePt + 0.3}pt;">RE: ${escapeHtml(effectiveSubject)}</div>` : ''}`;

      const showLhOnThisSheet =
        !bodyOnly && shouldRenderLetterheadOnPage(effectiveLh, pageNumber, section.suppressLetterhead);
      const showPreprintedSpacer = !bodyOnly && !includeLetterhead && pageIdx === 0;
      const shouldRepeatHeaderAcrossNaturalOverflow =
        showLhOnThisSheet && pagesMode === 'all' && !section.suppressLetterhead;

      const sheetClasses = [
        'letter-sheet',
        pageIdx > 0 ? 'letter-sheet-continuation' : '',
        shouldRepeatHeaderAcrossNaturalOverflow ? 'letter-sheet-repeat-lh' : '',
        isLastSheet ? 'letter-sheet-last' : '',
      ]
        .filter(Boolean)
        .join(' ');

      if (shouldRepeatHeaderAcrossNaturalOverflow) {
        return `<article class="${sheetClasses}">
          <table class="repeat-lh-table">
            <thead>
              <tr>
                <td class="repeat-lh-cell">${fullLetterheadHtml}</td>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td class="repeat-lh-cell">
                  ${pageIdx === 0 ? page1HeaderBlockHtml : ''}
                  <div class="body${hasPinnedSignOff ? ' body-flex-fill' : ''}" style="${bodyTypographyStyle}">${bodyInnerHtml}</div>
                </td>
              </tr>
            </tbody>
            ${
              footerHtml
                ? `<tfoot>
                    <tr>
                      <td class="repeat-lh-cell">${footerHtml}</td>
                    </tr>
                  </tfoot>`
                : ''
            }
          </table>
        </article>`;
      }

      const sheetTopHtml = [
        showLhOnThisSheet ? fullLetterheadHtml : showPreprintedSpacer ? preprintedSpacerHtml : '',
        !bodyOnly && pageIdx === 0 ? page1HeaderBlockHtml : '',
      ]
        .filter(Boolean)
        .join('');

      return `<article class="${sheetClasses}">
        <div class="letter-main">
          ${sheetTopHtml}
          <div class="body${hasPinnedSignOff ? ' body-flex-fill' : ''}" style="${bodyTypographyStyle}">${bodyInnerHtml}</div>
        </div>
        ${footerHtml}
      </article>`;
    })
    .join('\n');
}

function buildFormalTaxLettersPrintDocument(
  payloads: FormalTaxLetterPayload[],
  docTitle: string
): string {
  const articlesHtml = payloads
    .map((p, idx) => buildFormalTaxLetterArticleHtml(p, idx === payloads.length - 1))
    .join('\n');

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(docTitle)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link
    rel="stylesheet"
    href="https://fonts.googleapis.com/css2?family=Noto+Sans+SC:wght@400;500;600;700&display=swap"
  />
  <style>
    @page { size: A4 portrait; margin: 16mm 20mm; }
    * { box-sizing: border-box; }
    body {
      font-family: "Noto Sans SC", "Microsoft YaHei", "PingFang SC", "Hiragino Sans GB", Arial, sans-serif;
      color: #0f172a;
      font-size: 10pt;
      line-height: 1.48;
      margin: 0;
      padding: 0;
    }
    .letter-sheet {
      min-height: 254mm;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      page-break-after: always;
      break-after: page;
    }
    .letter-sheet-continuation {
      page-break-before: always;
      break-before: page;
    }
    .letter-main {
      flex: 1;
      display: flex;
      flex-direction: column;
    }
    .letter-sheet-last {
      page-break-after: auto;
      break-after: auto;
    }
    .letter-sheet-repeat-lh {
      display: block;
      min-height: 0;
    }
    .repeat-lh-table {
      width: 100%;
      table-layout: fixed;
      border-collapse: collapse;
    }
    .repeat-lh-table thead {
      display: table-header-group;
    }
    .repeat-lh-table tfoot {
      display: table-footer-group;
    }
    .repeat-lh-cell {
      padding: 0;
      border: none;
      vertical-align: top;
    }
    .letterhead {
      display: flex;
      flex-wrap: nowrap;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      border-bottom: 1.8px solid #790D16;
      padding-bottom: 10px;
      margin-bottom: 16px;
    }
    .lh-details {
      flex: 1 1 auto;
      min-width: 0;
      text-align: left;
    }
    .lh-logo {
      flex: 0 0 auto;
      display: flex;
      align-items: center;
      justify-content: flex-end;
    }
    .lh-logo img {
      width: auto;
      max-height: none;
      max-width: none;
      display: block;
    }
    .lh-badge {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 0 12px;
      border-radius: 4px;
      color: #fff;
      font-weight: 700;
      letter-spacing: 0.04em;
    }
    .firm-title {
      font-size: 13.5pt;
      font-weight: 700;
      color: #790D16;
      margin: 0;
      letter-spacing: 0.01em;
    }
    .firm-dept {
      font-size: 9pt;
      font-weight: 600;
      color: #1e293b;
      margin: 1px 0 2px 0;
    }
    .firm-tagline {
      font-size: 8pt;
      color: #334155;
      margin: 1px 0 2px 0;
      line-height: 1.3;
    }
    .firm-meta {
      font-size: 7.8pt;
      color: #475569;
      margin: 1px 0 0 0;
      line-height: 1.35;
    }
    .preprinted-spacer {
      height: 26mm;
    }
    .meta-grid {
      display: flex;
      justify-content: space-between;
      gap: 20px;
      margin-bottom: 16px;
    }
    .recipient {
      flex: 1;
      font-size: 9.8pt;
      overflow-wrap: break-word;
    }
    .recipient-name {
      font-weight: 700;
      margin-bottom: 3px;
    }
    .meta-box {
      width: 260px;
      font-size: 8.6pt;
    }
    .meta-row {
      display: flex;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 2px;
    }
    .meta-k { color: #64748b; font-weight: 600; white-space: nowrap; }
    .meta-v { color: #0f172a; text-align: right; font-family: ui-monospace, monospace, "Noto Sans SC", "Microsoft YaHei", "PingFang SC", "Hiragino Sans GB", sans-serif; word-break: break-word; }
    .subject {
      font-weight: 700;
      font-size: 10.2pt;
      border-bottom: 1px solid #0f172a;
      padding-bottom: 4px;
      margin-bottom: 13px;
      overflow-wrap: break-word;
    }
    .body p {
      margin: 0 0 var(--letter-para-gap, 4px) 0;
      white-space: pre-wrap;
      overflow-wrap: break-word;
    }
    .body .spacer {
      height: var(--letter-blank-h, 0.68em);
    }
    .body-flex-fill {
      flex: 1;
      display: flex;
      flex-direction: column;
    }
    .signoff-block {
      break-inside: avoid;
      page-break-inside: avoid;
      margin-top: var(--letter-blank-h, 0.68em);
    }
    .signoff-block.signoff-pinned {
      margin-top: auto;
      padding-top: 14px;
    }
    .footer {
      width: 100%;
      max-width: 100%;
      margin-top: 20px;
      border-top: 1.2px solid #790D16;
      padding-top: 5px;
      font-size: 7.2pt;
      color: #64748b;
    }
    .footer-firm {
      font-size: 7.1pt;
      font-weight: 600;
      line-height: 1.32;
      margin-bottom: 3px;
      max-width: 100%;
      white-space: normal;
      overflow-wrap: break-word;
      word-break: break-word;
    }
    .footer-meta {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 12px;
      width: 100%;
      font-size: 7.2pt;
      line-height: 1.3;
    }
    .footer-meta-left {
      min-width: 0;
      flex: 1 1 auto;
      overflow-wrap: break-word;
    }
    .footer-meta-right {
      flex: 0 0 auto;
      white-space: nowrap;
      text-align: right;
    }
    .footer-minimal {
      border-top: none;
      color: #94a3b8;
    }
  </style>
</head>
<body>
  ${articlesHtml}
</body>
</html>`;
}

/**
 * Prints a formal A4 Portrait tax letter via the popup-free hidden iframe helper.
 */
export function printFormalTaxLetter(payload: FormalTaxLetterPayload): void {
  printHtml(buildFormalTaxLettersPrintDocument([payload], payload.subject || 'Tax Letter'), {
    waitForFonts: formalLetterContainsCjkOrNonLatin(payload),
  });
}

/**
 * Prints a combined batch of formal A4 Portrait tax letters with clean page breaks
 * between each client's letter via the popup-free hidden iframe helper.
 */
export function printBatchFormalTaxLetters(
  payloads: FormalTaxLetterPayload[],
  docTitle = 'Batch Tax Letters'
): void {
  if (!payloads.length) {
    showToast('No letters selected to print.', 'warning', 2500);
    return;
  }
  printHtml(buildFormalTaxLettersPrintDocument(payloads, docTitle), {
    waitForFonts: payloads.some((p) => formalLetterContainsCjkOrNonLatin(p)),
  });
}
