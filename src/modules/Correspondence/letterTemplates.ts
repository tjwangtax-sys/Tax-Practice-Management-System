import {
  ClientRecord,
  CorrespondenceCategory,
  CorrespondenceLetterType,
  Cp204Record,
  TaxJob,
} from '../../types/tpms';
import { extractFyeMonth, formatDateDDMMYYYY } from '../../lib/deadlineUtils';

// =============================================================================
// Shared Firm Letterhead Configuration (No Firestore Queries — Local Preference)
// =============================================================================
export interface FirmLetterheadConfig {
  firmName: string;
  department: string;
  tagline: string;
  logoUrl: string;
  uploadedLogoDataUrl: string;
  address: string;
  phone: string;
  whatsapp: string;
  email: string;
  website: string;
  accentColor: string;
}

export const DEFAULT_FIRM_LETTERHEAD: FirmLetterheadConfig = {
  firmName: 'WANG & PARTNERS PLT',
  department: '',
  tagline: 'Licensed Tax Agents & Corporate Tax Advisory (Malaysia)',
  logoUrl: 'https://tjwang.com.my/assets/TJW-Logo-50thAnniversary.png',
  uploadedLogoDataUrl: '',
  address: 'No 24, Jalan Sulam, Taman Sentosa, 80150 Johor Bahru, Johor.',
  phone: '',
  whatsapp: '+6010-941 3963',
  email: 'tax@tjwang.com.my',
  website: 'www.tjwang.com.my',
  accentColor: '#790D16',
};

const LETTERHEAD_STORAGE_KEY = 'tpms_firm_letterhead_v1';

// Module-level in-memory fallback so uploaded base64 logos stay active across modal switches
// even if browser localStorage quota is constrained (zero extra Firestore queries).
let inMemoryLetterheadCache: FirmLetterheadConfig | null = null;

function normalizeLoadedLetterhead(parsed: Partial<FirmLetterheadConfig>): FirmLetterheadConfig {
  const rawFirmName =
    typeof parsed.firmName === 'string' && parsed.firmName.trim()
      ? parsed.firmName
      : DEFAULT_FIRM_LETTERHEAD.firmName;
  const rawDepartment =
    typeof parsed.department === 'string'
      ? parsed.department
      : DEFAULT_FIRM_LETTERHEAD.department;
  const rawAddress =
    typeof parsed.address === 'string' ? parsed.address : DEFAULT_FIRM_LETTERHEAD.address;
  const rawPhone =
    typeof parsed.phone === 'string' ? parsed.phone : DEFAULT_FIRM_LETTERHEAD.phone;
  const rawWhatsapp =
    typeof parsed.whatsapp === 'string' ? parsed.whatsapp : DEFAULT_FIRM_LETTERHEAD.whatsapp;

  // Gracefully replace earlier placeholder/old default values with current defaults while preserving custom edits
  const migratedFirmName =
    rawFirmName.trim() === 'TJW Group' ? DEFAULT_FIRM_LETTERHEAD.firmName : rawFirmName;
  const migratedDepartment =
    rawFirmName.trim() === 'TJW Group' && rawDepartment.trim() === 'Tax Department'
      ? ''
      : rawDepartment;
  const migratedAddress =
    rawAddress.trim() === 'Kuala Lumpur, Malaysia' ||
    rawAddress.trim() === 'Johor Bahru, Johor, Malaysia'
      ? DEFAULT_FIRM_LETTERHEAD.address
      : rawAddress;
  const migratedPhone = rawPhone.trim() === '+603-2141 0000' ? '' : rawPhone;
  const migratedWhatsapp =
    rawWhatsapp.trim() === '+6012-000 0000' || rawWhatsapp.trim() === '+6017-705 2152'
      ? DEFAULT_FIRM_LETTERHEAD.whatsapp
      : rawWhatsapp;

  return {
    firmName: migratedFirmName,
    department: migratedDepartment,
    tagline:
      typeof parsed.tagline === 'string' ? parsed.tagline : DEFAULT_FIRM_LETTERHEAD.tagline,
    logoUrl:
      typeof parsed.logoUrl === 'string' ? parsed.logoUrl : DEFAULT_FIRM_LETTERHEAD.logoUrl,
    uploadedLogoDataUrl:
      typeof parsed.uploadedLogoDataUrl === 'string' &&
      parsed.uploadedLogoDataUrl.trim().startsWith('data:image/')
        ? parsed.uploadedLogoDataUrl.trim()
        : '',
    address: migratedAddress,
    phone: migratedPhone,
    whatsapp: migratedWhatsapp,
    email: typeof parsed.email === 'string' ? parsed.email : DEFAULT_FIRM_LETTERHEAD.email,
    website:
      typeof parsed.website === 'string' ? parsed.website : DEFAULT_FIRM_LETTERHEAD.website,
    accentColor:
      typeof parsed.accentColor === 'string' && /^#[0-9A-Fa-f]{6}$/.test(parsed.accentColor)
        ? parsed.accentColor
        : DEFAULT_FIRM_LETTERHEAD.accentColor,
  };
}

export function loadFirmLetterheadConfig(): FirmLetterheadConfig {
  if (inMemoryLetterheadCache) {
    return { ...inMemoryLetterheadCache };
  }
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { ...DEFAULT_FIRM_LETTERHEAD };
    }
    const raw = window.localStorage.getItem(LETTERHEAD_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_FIRM_LETTERHEAD };
    const parsed = JSON.parse(raw) as Partial<FirmLetterheadConfig>;
    const normalized = normalizeLoadedLetterhead(parsed);
    inMemoryLetterheadCache = normalized;
    return { ...normalized };
  } catch {
    return { ...DEFAULT_FIRM_LETTERHEAD };
  }
}

export function saveFirmLetterheadConfig(config: FirmLetterheadConfig): void {
  const clean: FirmLetterheadConfig = {
    ...config,
    uploadedLogoDataUrl:
      config.uploadedLogoDataUrl && config.uploadedLogoDataUrl.trim().startsWith('data:image/')
        ? config.uploadedLogoDataUrl.trim()
        : '',
  };
  inMemoryLetterheadCache = clean;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(LETTERHEAD_STORAGE_KEY, JSON.stringify(clean));
    }
  } catch {
    // Keep inMemoryLetterheadCache active even if localStorage quota is exceeded
  }
}

export function resetFirmLetterheadConfig(): FirmLetterheadConfig {
  inMemoryLetterheadCache = { ...DEFAULT_FIRM_LETTERHEAD };
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(LETTERHEAD_STORAGE_KEY);
    }
  } catch {
    // Ignore
  }
  return { ...DEFAULT_FIRM_LETTERHEAD };
}

export function getEffectiveLetterheadLogoSrc(config: FirmLetterheadConfig): string {
  const uploaded = (config.uploadedLogoDataUrl || '').trim();
  if (uploaded.startsWith('data:image/')) {
    return uploaded;
  }
  return (config.logoUrl || '').trim();
}

export function isBase64DataImageUrl(src?: string | null): boolean {
  return typeof src === 'string' && src.trim().startsWith('data:image/');
}

export function getFirmMonogram(firmName?: string | null): string {
  const cleaned = (firmName || '').trim();
  if (!cleaned) return 'W&P';
  const initials = cleaned
    .split(/\s+/)
    .map((w) => w[0] || '')
    .join('')
    .slice(0, 4)
    .toUpperCase();
  return initials || 'W&P';
}

/**
 * Converts any uploaded image file (PNG, JPG, WEBP, SVG, GIF) into a compact,
 * PDF-ready base64 data URL (PNG with transparency preserved, or JPEG fallback if large)
 * sized crisply for A4 letterhead headers and safe localStorage persistence.
 */
export async function convertLogoFileToBase64DataUrl(file: File): Promise<string> {
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      if (res.startsWith('data:image/')) resolve(res);
      else reject(new Error('Selected file could not be read as an image.'));
    };
    reader.onerror = () => reject(new Error('Failed to read selected logo image.'));
    reader.readAsDataURL(file);
  });

  if (typeof window === 'undefined' || typeof Image === 'undefined') {
    return rawDataUrl;
  }

  // Rasterize & resize via offscreen canvas so WEBP/SVG/large PNGs become crisp jsPDF-native PNG/JPEG
  try {
    const normalized = await new Promise<string>((resolve, reject) => {
      const img = new Image();
      const timer = window.setTimeout(() => reject(new Error('Logo decode timeout')), 5000);
      img.onload = () => {
        window.clearTimeout(timer);
        try {
          const naturalW = img.naturalWidth || img.width;
          const naturalH = img.naturalHeight || img.height;
          if (!naturalW || !naturalH) {
            reject(new Error('Invalid image dimensions'));
            return;
          }
          const maxW = 640;
          const maxH = 240;
          const scale = Math.min(1, maxW / naturalW, maxH / naturalH);
          const targetW = Math.max(1, Math.round(naturalW * scale));
          const targetH = Math.max(1, Math.round(naturalH * scale));

          const canvas = document.createElement('canvas');
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            reject(new Error('Canvas context unavailable'));
            return;
          }
          ctx.clearRect(0, 0, targetW, targetH);
          ctx.drawImage(img, 0, 0, targetW, targetH);

          const pngUrl = canvas.toDataURL('image/png');
          // If PNG is compact enough for localStorage & multi-page batch PDFs, keep lossless transparency
          if (pngUrl.length <= 420_000) {
            resolve(pngUrl);
            return;
          }

          // Otherwise compress cleanly onto a white background as high-quality JPEG
          const jpgCanvas = document.createElement('canvas');
          jpgCanvas.width = targetW;
          jpgCanvas.height = targetH;
          const jCtx = jpgCanvas.getContext('2d');
          if (jCtx) {
            jCtx.fillStyle = '#FFFFFF';
            jCtx.fillRect(0, 0, targetW, targetH);
            jCtx.drawImage(img, 0, 0, targetW, targetH);
            resolve(jpgCanvas.toDataURL('image/jpeg', 0.9));
            return;
          }
          resolve(pngUrl);
        } catch (err) {
          reject(err);
        }
      };
      img.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error('Failed to decode uploaded logo image'));
      };
      img.src = rawDataUrl;
    });

    if (normalized.startsWith('data:image/')) {
      return normalized;
    }
  } catch {
    // Fall back to original data URL if already PNG or JPEG
    if (
      rawDataUrl.startsWith('data:image/png') ||
      rawDataUrl.startsWith('data:image/jpeg') ||
      rawDataUrl.startsWith('data:image/jpg')
    ) {
      return rawDataUrl;
    }
  }

  return rawDataUrl;
}

export function hexToRgbTuple(hex?: string | null): [number, number, number] {
  const clean = (hex || '').trim().replace(/^#/, '');
  if (/^[0-9A-Fa-f]{6}$/.test(clean)) {
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  }
  return [121, 13, 22]; // #790D16
}

export interface LetterTemplateContext {
  client: ClientRecord | null;
  job: TaxJob | null;
  cp204Record: Cp204Record | null;
  ya: string;
  pic: string;
  letterDateIso: string;
  referenceNo: string;
  periodLabel?: string;
  commonRemarks?: string;
}

export interface LetterTemplateSpec {
  key: string;
  name: string;
  shortLabel: string;
  group: 'CP204 & Compliance' | 'LHDN Audit & Appeal' | 'Client Engagement & Handover';
  description: string;
  defaultCategory: CorrespondenceCategory;
  defaultLetterType: CorrespondenceLetterType;
  badgeColor: string;
  build: (ctx: LetterTemplateContext) => {
    recipientName: string;
    recipientAddress: string;
    subject: string;
    body: string;
  };
}

const MONTH_FULL_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

const MONTH_LAST_DAY = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

export function formatClientFyeDisplay(fyeRaw?: string | null): string {
  const m = extractFyeMonth(fyeRaw);
  if (!m || m < 1 || m > 12) return (fyeRaw || '').trim() || 'N/A';
  return `${MONTH_LAST_DAY[m - 1]} ${MONTH_FULL_NAMES[m - 1]}`;
}

export function formatRmAmount(val?: number | null): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'RM 0.00';
  return `RM ${val.toLocaleString('en-MY', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function buildSuggestedLetterRefNo(
  templateKey: string,
  clientId: string,
  letterDateIso: string
): string {
  const yr = /^\d{4}/.test(letterDateIso) ? letterDateIso.slice(0, 4) : String(new Date().getFullYear());
  const prefixMap: Record<string, string> = {
    cp204_initial_reminder: 'CP204I',
    cp204a_revision_reminder: 'CP204A',
    document_request: 'DOCREQ',
    outstanding_tax_followup: 'TAXBAL',
    cp204_reminder: 'CP204',
    tax_audit_cover: 'AUD',
    appeal_cover: 'APP',
    engagement_letter: 'ENG',
    eot_application: 'EOT',
    handover_letter: 'HOV',
    general_letter: 'LTR',
  };
  const tag = prefixMap[templateKey] || 'LTR';
  const cleanClient = (clientId || 'CLIENT').replace(/[^A-Za-z0-9-]/g, '').toUpperCase().slice(0, 14);
  const mmdd = /^\d{4}-(\d{2})-(\d{2})$/.test(letterDateIso)
    ? `${letterDateIso.slice(5, 7)}${letterDateIso.slice(8, 10)}`
    : '0000';
  return `TPMS/${tag}/${yr}/${cleanClient}/${mmdd}`;
}

const LEGACY_ADDRESS_PLACEHOLDERS = new Set([
  '[client address]',
  '[client correspondence / registered address]',
  '[address]',
]);

export function stripLegacyAddressPlaceholder(addr?: string | null): string {
  const trimmed = (addr || '').trim();
  if (!trimmed) return '';
  if (LEGACY_ADDRESS_PLACEHOLDERS.has(trimmed.toLowerCase())) return '';
  return trimmed;
}

function getClientAddress(client: ClientRecord | null): string {
  if (!client) return '';
  return (
    stripLegacyAddressPlaceholder(client.correspondenceAddress) ||
    stripLegacyAddressPlaceholder(client.registeredAddress) ||
    ''
  );
}

function getClientSalutation(client: ClientRecord | null): string {
  const contact = (client?.contactPerson || '').trim();
  if (contact) return `Dear ${contact},`;
  if (client?.category === 'Individual') return `Dear ${client.clientName},`;
  return 'Dear Sir / Madam,';
}

export const LETTER_TEMPLATES: LetterTemplateSpec[] = [
  {
    key: 'cp204_initial_reminder',
    name: 'CP204 Initial Tax Estimate Reminder',
    shortLabel: 'CP204 Initial Reminder',
    group: 'CP204 & Compliance',
    description:
      'Reminder to client for initial Form CP204 submission (due 30 days before the start of the basis period under Section 107C).',
    defaultCategory: 'Client',
    defaultLetterType: 'Reminder',
    badgeColor: '#0F766E',
    build: ({ client, cp204Record, ya, pic, letterDateIso, periodLabel, commonRemarks }) => {
      const clientName = client?.clientName || '[Client Name]';
      const clientId = client?.clientId || '[Client ID]';
      const tin = (client?.tin || '').trim() || '[TIN / Tax Ref No.]';
      const fyeDisplay = formatClientFyeDisplay(client?.fye || cp204Record?.fye);
      const yaDisplay = ya || cp204Record?.ya || String(new Date().getFullYear());
      const picDisplay = pic || client?.taxPic || 'Tax Department';
      const origEst =
        cp204Record && cp204Record.originalEstimatedTax > 0
          ? formatRmAmount(cp204Record.originalEstimatedTax)
          : 'Pending client confirmation';
      const periodLine = periodLabel?.trim() ? ` (${periodLabel.trim()})` : '';
      const noteLines = commonRemarks?.trim()
        ? ['', `Additional Note: ${commonRemarks.trim()}`]
        : [];

      return {
        recipientName: `The Board of Directors\n${clientName}`,
        recipientAddress: getClientAddress(client),
        subject: `REMINDER: INITIAL FORM CP204 TAX ESTIMATE SUBMISSION — YA ${yaDisplay}${periodLine.toUpperCase()}`,
        body: [
          getClientSalutation(client),
          '',
          `We refer to the statutory initial tax estimate filing for ${clientName} (Client ID: ${clientId} | TIN: ${tin} | FYE: ${fyeDisplay}).`,
          '',
          `Under Section 107C(2) of the Income Tax Act 1967, every company is required to furnish its initial estimate of tax payable (Form CP204) to Lembaga Hasil Dalam Negeri Malaysia (LHDNM) not later than 30 days before the beginning of the basis period for Year of Assessment ${yaDisplay}${periodLine}.`,
          '',
          'Company Tax Estimate Summary:',
          `- Year of Assessment (YA): ${yaDisplay}${periodLine}`,
          `- Financial Year End (FYE): ${fyeDisplay}`,
          `- Recorded CP204 Estimate on File: ${origEst}`,
          `- Letter Date: ${formatDateDDMMYYYY(letterDateIso)}`,
          '',
          'Please note that under Section 107C(3), the initial tax estimate furnished must not be less than 85% of the revised estimate (or original estimate if no revision was made) of the immediately preceding Year of Assessment, unless SME exemption or specific LHDNM approval applies.',
          '',
          'Kindly provide your projected chargeable income and written approval of the CP204 estimate at least five (5) working days prior to the statutory due date so we may complete the e-CP204 filing promptly.',
          ...noteLines,
          '',
          `Should you require assistance in reviewing your estimate, please contact ${picDisplay}.`,
          '',
          'Yours faithfully,',
          'Tax Compliance Practice',
          `Person-in-Charge: ${picDisplay}`,
        ].join('\n'),
      };
    },
  },
  {
    key: 'cp204a_revision_reminder',
    name: 'CP204A Tax Estimate Revision Reminder (6th / 9th / 11th Month)',
    shortLabel: 'CP204A Revision Reminder',
    group: 'CP204 & Compliance',
    description:
      'Reminder to review latest management accounts and decide on Form CP204A revision in the 6th, 9th, or 11th month of the basis period.',
    defaultCategory: 'Client',
    defaultLetterType: 'Reminder',
    badgeColor: '#0D9488',
    build: ({ client, cp204Record, ya, pic, letterDateIso, periodLabel, commonRemarks }) => {
      const clientName = client?.clientName || '[Client Name]';
      const clientId = client?.clientId || '[Client ID]';
      const tin = (client?.tin || '').trim() || '[TIN / Tax Ref No.]';
      const fyeDisplay = formatClientFyeDisplay(client?.fye || cp204Record?.fye);
      const yaDisplay = ya || cp204Record?.ya || String(new Date().getFullYear());
      const picDisplay = pic || client?.taxPic || 'Tax Department';
      const origEst =
        cp204Record && cp204Record.originalEstimatedTax > 0
          ? formatRmAmount(cp204Record.originalEstimatedTax)
          : '[Original CP204 Estimate on File]';
      const revList = Array.isArray(cp204Record?.revisions) ? cp204Record.revisions : [];
      const latestRev = revList.length > 0 ? revList[revList.length - 1] : null;
      const latestRevLine = latestRev
        ? `Latest Revision (${latestRev.revisionMonth}th Month): ${formatRmAmount(
            latestRev.proposedEstimatedTax
          )} (${latestRev.reviewStatus || 'Recorded'})`
        : 'Prior Revisions: None recorded yet for this YA';
      const periodLine = periodLabel?.trim() ? ` — ${periodLabel.trim()}` : '';
      const noteLines = commonRemarks?.trim()
        ? ['', `Additional Note: ${commonRemarks.trim()}`]
        : [];

      return {
        recipientName: `The Board of Directors\n${clientName}`,
        recipientAddress: getClientAddress(client),
        subject: `REMINDER: FORM CP204A TAX ESTIMATE REVISION REVIEW — YA ${yaDisplay}${periodLine.toUpperCase()}`,
        body: [
          getClientSalutation(client),
          '',
          `We refer to the upcoming CP204A tax estimate revision window for ${clientName} (Client ID: ${clientId} | TIN: ${tin} | FYE: ${fyeDisplay}).`,
          '',
          `Under Section 107C(7) of the Income Tax Act 1967, a company may revise its tax estimate via Form CP204A in the 6th, 9th, and/or 11th month of the basis period for Year of Assessment ${yaDisplay}${periodLine}.`,
          '',
          'Current Tax Estimate Profile:',
          `- Year of Assessment (YA): ${yaDisplay}${periodLine}`,
          `- Financial Year End (FYE): ${fyeDisplay}`,
          `- Original CP204 Estimate: ${origEst}`,
          `- ${latestRevLine}`,
          `- Letter Date: ${formatDateDDMMYYYY(letterDateIso)}`,
          '',
          'Kindly forward your latest management accounts and projected full-year profit before tax so we can assess whether an upward or downward CP204A revision is advisable. Please note that under Section 107C(10), if the actual tax payable exceeds the revised estimate by more than 30%, a 10% underestimation penalty will be imposed on the excess difference.',
          '',
          'Please revert with your signed instruction at least five (5) working days before the end of the revision month.',
          ...noteLines,
          '',
          `Please reach out to ${picDisplay} if you would like us to prepare a revised tax projection.`,
          '',
          'Yours faithfully,',
          'Tax Compliance Practice',
          `Person-in-Charge: ${picDisplay}`,
        ].join('\n'),
      };
    },
  },
  {
    key: 'document_request',
    name: 'Tax Compliance Document Request Reminder',
    shortLabel: 'Document Request',
    group: 'CP204 & Compliance',
    description:
      'Formal checklist requesting audited/management accounts, fixed asset schedules, and tax supporting records ahead of filing deadline.',
    defaultCategory: 'Client',
    defaultLetterType: 'Reminder',
    badgeColor: '#0369A1',
    build: ({ client, job, ya, pic, letterDateIso, periodLabel, commonRemarks }) => {
      const clientName = client?.clientName || '[Client Name]';
      const clientId = client?.clientId || '[Client ID]';
      const tin = (client?.tin || '').trim() || '[TIN / Tax Ref No.]';
      const fyeDisplay = formatClientFyeDisplay(client?.fye || job?.fye);
      const yaDisplay = ya || job?.ya || String(new Date().getFullYear());
      const picDisplay = pic || job?.taxPic || client?.taxPic || 'Tax Department';
      const periodLine = periodLabel?.trim() ? ` (${periodLabel.trim()})` : '';
      const noteLines = commonRemarks?.trim()
        ? ['', `Specific Request / Remarks: ${commonRemarks.trim()}`]
        : [];

      return {
        recipientName: `The Board of Directors\n${clientName}`,
        recipientAddress: getClientAddress(client),
        subject: `REQUEST FOR ACCOUNTING & TAX SUPPORTING DOCUMENTS — YA ${yaDisplay}${periodLine.toUpperCase()}`,
        body: [
          getClientSalutation(client),
          '',
          `We refer to the preparation of the annual tax computation and income tax return for ${clientName} (Client ID: ${clientId} | TIN: ${tin} | FYE: ${fyeDisplay}) for Year of Assessment ${yaDisplay}${periodLine}.`,
          '',
          'To enable us to prepare the tax computation accurately and ensure timely e-Filing before the statutory deadline, kindly furnish us with the following documents:',
          '1. Signed Audited Financial Statements / Final Management Accounts and Detailed Trial Balance',
          '2. Fixed Asset Additions, Disposals, and Hire Purchase Agreements (for Capital Allowance claims)',
          '3. Breakdown of Professional Fees, Entertainment, Donations, Repairs & Maintenance, and Foreign Exchange differences',
          '4. Director Remuneration / Form EA Summary, CP204 Instalment Payment Receipts, and Withholding Tax (if applicable)',
          '5. Any LHDNM notices, tax audit letters, or special incentive approvals received during the year',
          ...noteLines,
          '',
          `Kindly provide the above records within fourteen (14) days from the date of this letter (${formatDateDDMMYYYY(
            letterDateIso
          )}) to avoid last-minute delays or late filing penalties under Section 112 of the Income Tax Act 1967.`,
          '',
          `Please forward the documents directly to ${picDisplay} or contact us if any clarification is needed.`,
          '',
          'Yours faithfully,',
          'Tax Compliance Practice',
          `Person-in-Charge: ${picDisplay}`,
        ].join('\n'),
      };
    },
  },
  {
    key: 'outstanding_tax_followup',
    name: 'Outstanding Tax Balance / Instalment Follow-Up',
    shortLabel: 'Outstanding Tax Follow-Up',
    group: 'CP204 & Compliance',
    description:
      'Reminder to verify and settle overdue CP204 instalments or balance of tax payable to avoid 10% late payment penalties.',
    defaultCategory: 'Client',
    defaultLetterType: 'Reminder',
    badgeColor: '#B45309',
    build: ({ client, cp204Record, ya, pic, letterDateIso, periodLabel, commonRemarks }) => {
      const clientName = client?.clientName || '[Client Name]';
      const clientId = client?.clientId || '[Client ID]';
      const tin = (client?.tin || '').trim() || '[TIN / Tax Ref No.]';
      const fyeDisplay = formatClientFyeDisplay(client?.fye || cp204Record?.fye);
      const yaDisplay = ya || cp204Record?.ya || String(new Date().getFullYear());
      const picDisplay = pic || client?.taxPic || 'Tax Department';
      const periodLine = periodLabel?.trim() ? ` (${periodLabel.trim()})` : '';
      const noteLines = commonRemarks?.trim()
        ? ['', `Payment / Ledger Note: ${commonRemarks.trim()}`]
        : [];

      return {
        recipientName: `The Board of Directors\n${clientName}`,
        recipientAddress: getClientAddress(client),
        subject: `FOLLOW-UP ON OUTSTANDING TAX PAYMENT / INSTALMENTS — YA ${yaDisplay}${periodLine.toUpperCase()}`,
        body: [
          getClientSalutation(client),
          '',
          `We refer to the tax payment status of ${clientName} (Client ID: ${clientId} | TIN: ${tin} | FYE: ${fyeDisplay}) for Year of Assessment ${yaDisplay}${periodLine}.`,
          '',
          'Based on our compliance monitoring records, there appears to be pending tax instalment(s) (CP204/CP204A) or balance of tax payable due to Lembaga Hasil Dalam Negeri Malaysia (LHDNM) via ByrHASiL / FPX.',
          '',
          'Important Reminders:',
          '- Monthly CP204 instalments are due by the 15th day of each calendar month.',
          '- Any unpaid tax balance or late instalment attracts an automatic 10% late payment penalty under Section 103 / Section 107C(9) of the Income Tax Act 1967.',
          `- Letter Date: ${formatDateDDMMYYYY(letterDateIso)}`,
          ...noteLines,
          '',
          'If payment has already been remitted to LHDNM, kindly send us a copy of the official payment receipt / Bill Number confirmation so we can update our tax ledger accordingly. Otherwise, we strongly advise arranging settlement immediately.',
          '',
          `Please contact ${picDisplay} should you require assistance generating a ByrHASiL Bill Number or reconciling your LHDNM e-Ledger.`,
          '',
          'Yours faithfully,',
          'Tax Compliance Practice',
          `Person-in-Charge: ${picDisplay}`,
        ].join('\n'),
      };
    },
  },
  {
    key: 'cp204_reminder',
    name: 'CP204 / CP204A General Tax Estimate Reminder',
    shortLabel: 'CP204 / CP204A Reminder',
    group: 'CP204 & Compliance',
    description: 'Combined formal reminder covering both Initial CP204 submission and 6th/9th/11th month CP204A revisions.',
    defaultCategory: 'Client',
    defaultLetterType: 'Reminder',
    badgeColor: '#0F766E',
    build: ({ client, cp204Record, ya, pic, letterDateIso, commonRemarks }) => {
      const clientName = client?.clientName || '[Client Name]';
      const clientId = client?.clientId || '[Client ID]';
      const tin = (client?.tin || '').trim() || '[TIN / Tax Ref No.]';
      const fyeDisplay = formatClientFyeDisplay(client?.fye || cp204Record?.fye);
      const yaDisplay = ya || cp204Record?.ya || String(new Date().getFullYear());
      const picDisplay = pic || client?.taxPic || 'Tax Department';
      const origEst =
        cp204Record && cp204Record.originalEstimatedTax > 0
          ? formatRmAmount(cp204Record.originalEstimatedTax)
          : '[Estimated Tax Payable (RM)]';
      const revList = Array.isArray(cp204Record?.revisions) ? cp204Record.revisions : [];
      const latestRev = revList.length > 0 ? revList[revList.length - 1] : null;
      const latestRevLine = latestRev
        ? `Latest Revision (${latestRev.revisionMonth}th Month CP204A): ${formatRmAmount(
            latestRev.proposedEstimatedTax
          )} (${latestRev.reviewStatus || 'Recorded'})`
        : 'Current CP204A Revision Status: Pending client confirmation for 6th / 9th / 11th month review';
      const noteLines = commonRemarks?.trim()
        ? ['', `Additional Note: ${commonRemarks.trim()}`]
        : [];

      return {
        recipientName: `The Board of Directors\n${clientName}`,
        recipientAddress: getClientAddress(client),
        subject: `REMINDER ON SUBMISSION OF CP204 / CP204A TAX ESTIMATE — YEAR OF ASSESSMENT ${yaDisplay}`,
        body: [
          getClientSalutation(client),
          '',
          `We refer to the above matter regarding ${clientName} (Client ID: ${clientId} | TIN: ${tin} | FYE: ${fyeDisplay}).`,
          '',
          `Under Section 107C of the Income Tax Act 1967, every company is required to furnish an estimate of tax payable (Form CP204) no later than 30 days before the beginning of the basis period, and may revise the tax estimate via Form CP204A in the 6th, 9th, and/or 11th month of the basis period.`,
          '',
          'Summary of Current Tax Estimate Details:',
          `- Year of Assessment (YA): ${yaDisplay}`,
          `- Financial Year End (FYE): ${fyeDisplay}`,
          `- Initial CP204 Estimate: ${origEst}`,
          `- ${latestRevLine}`,
          `- Letter Date: ${formatDateDDMMYYYY(letterDateIso)}`,
          '',
          'Kindly review your latest management accounts and projected chargeable income for the current financial year, and revert to us with your signed confirmation on whether any initial estimate or CP204A revision is required at least five (5) working days prior to the statutory due date.',
          '',
          'Please note that under Section 107C(10), where the actual tax payable exceeds the revised tax estimate by more than 30%, a 10% penalty may be imposed on the excess difference.',
          ...noteLines,
          '',
          `Should you require any clarification or assistance in projecting your revised estimate, please do not hesitate to contact ${picDisplay}.`,
          '',
          'Yours faithfully,',
          'Tax Compliance Practice',
          `Person-in-Charge: ${picDisplay}`,
        ].join('\n'),
      };
    },
  },
  {
    key: 'tax_audit_cover',
    name: 'Tax Audit / LHDN Query Cover Letter',
    shortLabel: 'Tax Audit / Query Cover',
    group: 'LHDN Audit & Appeal',
    description: 'Formal cover letter submitting supporting schedules and explanations to LHDN for desk/field audit or Section 78/81 query.',
    defaultCategory: 'LHDN',
    defaultLetterType: 'Audit',
    badgeColor: '#B91C1C',
    build: ({ client, job, ya, pic, letterDateIso }) => {
      const clientName = client?.clientName || '[Client Name]';
      const clientId = client?.clientId || '[Client ID]';
      const companyNo = (client?.companyNo || '').trim() || '[SSM / Reg. No.]';
      const tin = (client?.tin || '').trim() || '[TIN / Tax Ref No.]';
      const fyeDisplay = formatClientFyeDisplay(client?.fye || job?.fye);
      const yaDisplay = ya || job?.ya || String(new Date().getFullYear());
      const picDisplay = pic || job?.taxPic || client?.taxPic || 'Tax Department';
      const lhdnRef = (job?.letterRefNo || '').trim() || '[LHDN Letter Reference No.]';
      const jobInfo = job ? `${job.jobCode} (${job.jobType || job.module})` : 'Tax Audit / Query';

      return {
        recipientName: 'Ketua Pengarah Hasil Dalam Negeri\nLembaga Hasil Dalam Negeri Malaysia (LHDNM)',
        recipientAddress: 'Cawangan / Bahagian Audit Cukai\n[Insert LHDNM Branch Address]',
        subject: `${clientName.toUpperCase()} (TIN: ${tin}) — SUBMISSION OF SUPPORTING DOCUMENTS AND EXPLANATIONS FOR YEAR OF ASSESSMENT ${yaDisplay}`,
        body: [
          'Dear Sir / Madam,',
          '',
          `We act as the appointed tax agent for ${clientName} (Registration No.: ${companyNo} | Client ID: ${clientId} | TIN: ${tin} | FYE: ${fyeDisplay}).`,
          '',
          `We refer to your letter/notice bearing Reference No. ${lhdnRef} in respect of ${jobInfo} for Year of Assessment ${yaDisplay}.`,
          '',
          'On behalf of our client, we enclose herewith the requested supporting schedules, reconciliations, and documentary evidence for your kind review and consideration:',
          '1. Audited Financial Statements and Detailed Tax Computation for YA ' + yaDisplay,
          '2. General Ledger Extracts and Supporting Tax Invoices / Payment Vouchers',
          '3. Written Explanations and Reconciliations Addressing Specific Audit Queries',
          '4. [Add additional enclosed schedules / appendices here]',
          '',
          `We trust the enclosed documentation clarifies the matters raised as of ${formatDateDDMMYYYY(
            letterDateIso
          )}. Should your office require any further particulars or wish to schedule a discussion, please contact our Person-in-Charge, ${picDisplay}.`,
          '',
          'Thank you for your kind attention and cooperation.',
          '',
          'Yours faithfully,',
          'Tax Compliance Practice',
          `For and on behalf of ${clientName}`,
          `Person-in-Charge: ${picDisplay}`,
        ].join('\n'),
      };
    },
  },
  {
    key: 'appeal_cover',
    name: 'Notice of Appeal (Form Q) Cover Letter',
    shortLabel: 'Tax Appeal Cover Letter',
    group: 'LHDN Audit & Appeal',
    description: 'Formal cover letter accompanying Form Q appeal under Section 99 of the Income Tax Act 1967.',
    defaultCategory: 'LHDN',
    defaultLetterType: 'Appeal',
    badgeColor: '#C2410C',
    build: ({ client, job, ya, pic, letterDateIso }) => {
      const clientName = client?.clientName || '[Client Name]';
      const clientId = client?.clientId || '[Client ID]';
      const companyNo = (client?.companyNo || '').trim() || '[SSM / Reg. No.]';
      const tin = (client?.tin || '').trim() || '[TIN / Tax Ref No.]';
      const fyeDisplay = formatClientFyeDisplay(client?.fye || job?.fye);
      const yaDisplay = ya || job?.ya || String(new Date().getFullYear());
      const picDisplay = pic || job?.taxPic || client?.taxPic || 'Tax Department';
      const lhdnRef = (job?.letterRefNo || '').trim() || '[Notice of Assessment / Form J / JA Ref No.]';

      return {
        recipientName: 'Ketua Pengarah Hasil Dalam Negeri\nLembaga Hasil Dalam Negeri Malaysia (LHDNM)',
        recipientAddress: 'Unit Rayuan / Cawangan Pemprosesan\n[Insert LHDNM Branch Address]',
        subject: `${clientName.toUpperCase()} (TIN: ${tin}) — NOTICE OF APPEAL (FORM Q) UNDER SECTION 99 ITA 1967 FOR YA ${yaDisplay}`,
        body: [
          'Dear Sir / Madam,',
          '',
          `We refer to the Notice of Assessment / Additional Assessment (Reference No.: ${lhdnRef}) issued to our client, ${clientName} (Reg. No.: ${companyNo} | Client ID: ${clientId} | TIN: ${tin} | FYE: ${fyeDisplay}), for Year of Assessment ${yaDisplay}.`,
          '',
          'Pursuant to Section 99(1) of the Income Tax Act 1967, our client respectfully submits the completed Notice of Appeal (Form Q) together with the Statement of Grounds of Appeal and supporting documents enclosed herewith.',
          '',
          'Key Grounds of Appeal (Summary):',
          '1. [State primary technical / factual ground of appeal and statutory provision]',
          '2. [State request for remission / cancellation of Section 113(2) penalty, where applicable]',
          '',
          'We kindly request your office to acknowledge receipt of this Form Q submission and review the assessment accordingly. Please also confirm any deferment/standover arrangement pending determination of the appeal.',
          '',
          `Prepared on ${formatDateDDMMYYYY(letterDateIso)}. Please direct all correspondence on this appeal to ${picDisplay}.`,
          '',
          'Yours faithfully,',
          'Tax Compliance Practice',
          `Person-in-Charge: ${picDisplay}`,
        ].join('\n'),
      };
    },
  },
  {
    key: 'engagement_letter',
    name: 'Tax Engagement / Re-Appointment Letter',
    shortLabel: 'Engagement Letter',
    group: 'Client Engagement & Handover',
    description: 'Formal tax compliance engagement or re-appointment confirmation detailing scope, FYE, YA, and responsibilities.',
    defaultCategory: 'Client',
    defaultLetterType: 'Notice',
    badgeColor: '#0369A1',
    build: ({ client, ya, pic, letterDateIso }) => {
      const clientName = client?.clientName || '[Client Name]';
      const clientId = client?.clientId || '[Client ID]';
      const companyNo = (client?.companyNo || '').trim() || '[SSM / Reg. No.]';
      const tin = (client?.tin || '').trim() || '[TIN / Tax Ref No.]';
      const fyeDisplay = formatClientFyeDisplay(client?.fye);
      const yaDisplay = ya || String(new Date().getFullYear());
      const picDisplay = pic || client?.taxPic || 'Tax Department';

      return {
        recipientName: `The Board of Directors\n${clientName}`,
        recipientAddress: getClientAddress(client),
        subject: `LETTER OF ENGAGEMENT — TAX COMPLIANCE SERVICES FOR YEAR OF ASSESSMENT ${yaDisplay}`,
        body: [
          getClientSalutation(client),
          '',
          `We are pleased to confirm our appointment as tax agent for ${clientName} (Registration No.: ${companyNo} | Client ID: ${clientId} | TIN: ${tin} | Financial Year End: ${fyeDisplay}) for Year of Assessment ${yaDisplay} and subsequent years until otherwise agreed.`,
          '',
          '1. Scope of Tax Compliance Services:',
          '- Preparation and electronic filing of the annual Income Tax Return (Form C / Form B / Form BE / Form E, as applicable) via MyTax.',
          '- Monitoring and submission of CP204 initial tax estimates and CP204A 6th/9th/11th month revisions upon client instruction.',
          '- Attending to routine correspondence and enquiries from LHDNM (separate engagement applies for tax audits, investigations, or formal appeals).',
          '',
          '2. Client Responsibilities:',
          '- Timely provision of complete audited financial statements, management accounts, tax schedules, and signed approvals ahead of statutory deadlines.',
          '- Prompt settlement of tax instalments and balances payable directly to LHDNM.',
          '',
          `3. Engagement Coordination & Billing:`,
          `Your dedicated Person-in-Charge is ${picDisplay}. Professional fees and disbursements will be billed upon completion of each milestone in accordance with our agreed fee schedule.`,
          '',
          `Kindly sign and return the duplicate copy of this letter dated ${formatDateDDMMYYYY(
            letterDateIso
          )} as confirmation of your acceptance.`,
          '',
          'Yours faithfully,',
          'Tax Compliance Practice',
          `Person-in-Charge: ${picDisplay}`,
        ].join('\n'),
      };
    },
  },
  {
    key: 'eot_application',
    name: 'Extension of Time (EOT) Application Letter',
    shortLabel: 'EOT Application',
    group: 'Client Engagement & Handover',
    description: 'Formal request for Extension of Time (EOT) to submit tax reply, audit documents, or compliance filing.',
    defaultCategory: 'LHDN',
    defaultLetterType: 'Query',
    badgeColor: '#B45309',
    build: ({ client, job, ya, pic, letterDateIso }) => {
      const clientName = client?.clientName || '[Client Name]';
      const clientId = client?.clientId || '[Client ID]';
      const tin = (client?.tin || '').trim() || '[TIN / Tax Ref No.]';
      const fyeDisplay = formatClientFyeDisplay(client?.fye || job?.fye);
      const yaDisplay = ya || job?.ya || String(new Date().getFullYear());
      const picDisplay = pic || job?.taxPic || client?.taxPic || 'Tax Department';
      const origDeadline = job?.finalApplicableDeadline
        ? formatDateDDMMYYYY(job.finalApplicableDeadline)
        : job?.dueDate
        ? formatDateDDMMYYYY(job.dueDate)
        : '[Original Due Date]';
      const refNo = (job?.letterRefNo || '').trim() || '[LHDN Notice / Reference No.]';

      return {
        recipientName: 'Ketua Pengarah Hasil Dalam Negeri\nLembaga Hasil Dalam Negeri Malaysia (LHDNM)',
        recipientAddress: '[Insert LHDNM Branch / Unit Address]',
        subject: `${clientName.toUpperCase()} (TIN: ${tin}) — APPLICATION FOR EXTENSION OF TIME (EOT) FOR YA ${yaDisplay}`,
        body: [
          'Dear Sir / Madam,',
          '',
          `We refer to your notice bearing Reference No. ${refNo} regarding ${clientName} (Client ID: ${clientId} | TIN: ${tin} | FYE: ${fyeDisplay}) for Year of Assessment ${yaDisplay}, where the current submission deadline is ${origDeadline}.`,
          '',
          'Our client is presently compiling the required supporting records, third-party confirmations, and reconciliations to ensure a complete and accurate submission. Due to the volume of historical documentation involved, we respectfully request an Extension of Time (EOT) of [30 days / until DD/MM/YYYY] to submit our full response.',
          '',
          `We assure your office that every effort is being made to finalize the submission within the extended period requested as of ${formatDateDDMMYYYY(
            letterDateIso
          )}.`,
          '',
          `We sincerely appreciate your kind understanding and look forward to your favorable reply. For any enquiries, please contact ${picDisplay}.`,
          '',
          'Yours faithfully,',
          'Tax Compliance Practice',
          `Person-in-Charge: ${picDisplay}`,
        ].join('\n'),
      };
    },
  },
  {
    key: 'handover_letter',
    name: 'Tax File Handover / Clearance Letter',
    shortLabel: 'Handover / Clearance',
    group: 'Client Engagement & Handover',
    description: 'Formal tax file handover or professional clearance letter upon resignation or change of tax agent.',
    defaultCategory: 'Client',
    defaultLetterType: 'Other',
    badgeColor: '#64748B',
    build: ({ client, ya, pic, letterDateIso }) => {
      const clientName = client?.clientName || '[Client Name]';
      const clientId = client?.clientId || '[Client ID]';
      const companyNo = (client?.companyNo || '').trim() || '[SSM / Reg. No.]';
      const tin = (client?.tin || '').trim() || '[TIN / Tax Ref No.]';
      const fyeDisplay = formatClientFyeDisplay(client?.fye);
      const yaDisplay = ya || String(new Date().getFullYear());
      const picDisplay = pic || client?.taxPic || 'Tax Department';

      return {
        recipientName: `The Board of Directors / Incoming Tax Agent\n${clientName}`,
        recipientAddress: getClientAddress(client),
        subject: `TAX FILE HANDOVER AND PROFESSIONAL CLEARANCE — ${clientName.toUpperCase()} (TIN: ${tin})`,
        body: [
          getClientSalutation(client),
          '',
          `We refer to the cessation of our appointment as tax agent for ${clientName} (Registration No.: ${companyNo} | Client ID: ${clientId} | TIN: ${tin} | FYE: ${fyeDisplay}).`,
          '',
          `As of ${formatDateDDMMYYYY(
            letterDateIso
          )}, we confirm the handover of the tax compliance records up to Year of Assessment ${yaDisplay}, including:`,
          '1. Copies of submitted Income Tax Returns (Form C / Form E) and Tax Computations',
          '2. CP204 / CP204A Tax Estimate filings and instalment schedules',
          '3. Relevant LHDNM notices, acknowledgements, and correspondence on file',
          '',
          'Please also note that our MyTax Tax Agent appointment will be revoked / updated accordingly upon completion of the handover.',
          '',
          `We confirm that, subject to settlement of any outstanding professional fees, we have no professional objection to the incoming tax agent accepting the appointment. Please acknowledge receipt of the enclosed documents by signing and returning the duplicate copy to ${picDisplay}.`,
          '',
          'Yours faithfully,',
          'Tax Compliance Practice',
          `Person-in-Charge: ${picDisplay}`,
        ].join('\n'),
      };
    },
  },
  {
    key: 'general_letter',
    name: 'General / Custom Tax Letter',
    shortLabel: 'General Tax Letter',
    group: 'Client Engagement & Handover',
    description: 'Clean formal letterhead template pre-filled with client, TIN, FYE, YA, and PIC metadata.',
    defaultCategory: 'Client',
    defaultLetterType: 'Other',
    badgeColor: '#475569',
    build: ({ client, ya, pic, letterDateIso }) => {
      const clientName = client?.clientName || '[Client Name]';
      const clientId = client?.clientId || '[Client ID]';
      const tin = (client?.tin || '').trim() || '[TIN / Tax Ref No.]';
      const fyeDisplay = formatClientFyeDisplay(client?.fye);
      const yaDisplay = ya || String(new Date().getFullYear());
      const picDisplay = pic || client?.taxPic || 'Tax Department';

      return {
        recipientName: clientName,
        recipientAddress: getClientAddress(client),
        subject: `TAX COMPLIANCE MATTER — ${clientName.toUpperCase()} (YA ${yaDisplay})`,
        body: [
          getClientSalutation(client),
          '',
          `We refer to the above matter for ${clientName} (Client ID: ${clientId} | TIN: ${tin} | FYE: ${fyeDisplay} | YA ${yaDisplay}).`,
          '',
          '[Enter letter body here...]',
          '',
          `Issued on ${formatDateDDMMYYYY(letterDateIso)}. Please contact ${picDisplay} if you require further assistance.`,
          '',
          'Yours faithfully,',
          'Tax Compliance Practice',
          `Person-in-Charge: ${picDisplay}`,
        ].join('\n'),
      };
    },
  },
];

export function getLetterTemplateByKey(key?: string | null): LetterTemplateSpec | undefined {
  if (!key) return undefined;
  return LETTER_TEMPLATES.find((t) => t.key === key);
}
