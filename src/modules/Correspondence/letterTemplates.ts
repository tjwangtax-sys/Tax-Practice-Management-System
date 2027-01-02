import JSZip from 'jszip';
import {
  ClientRecord,
  CorrespondenceCategory,
  CorrespondenceLetterType,
  Cp204Record,
  TaxJob,
} from '../../types/tpms';
import { extractFyeMonth, extractYaYear, formatDateDDMMYYYY } from '../../lib/deadlineUtils';
import {
  DEFAULT_SHARED_FIRM_LETTERHEAD,
  FIRM_LETTERHEAD_SETTING_DOC_ID,
  FIRM_LETTERHEAD_SETTING_GROUP,
  MAX_SHARED_LETTERHEAD_LOGO_DATA_URL_CHARS,
} from '../../lib/defaultSettings';

export { FIRM_LETTERHEAD_SETTING_DOC_ID, FIRM_LETTERHEAD_SETTING_GROUP };

// =============================================================================
// Shared Firm Letterhead Configuration (Persisted in Firestore `settings`)
// =============================================================================
export const MIN_LETTERHEAD_LOGO_HEIGHT_PX = 36;
export const MAX_LETTERHEAD_LOGO_HEIGHT_PX = 110;
export const DEFAULT_LETTERHEAD_LOGO_HEIGHT_PX = 56;
export const MAX_LETTERHEAD_LOGO_WIDTH_PX = 320;

export const LETTERHEAD_LOGO_SIZE_PRESETS = [
  { label: 'Small', px: 44 },
  { label: 'Medium', px: 64 },
  { label: 'Large', px: 96 },
] as const;

export function clampLetterheadLogoHeightPx(value?: number | string | null): number {
  const numeric = typeof value === 'string' ? Number(value.trim()) : value;
  if (typeof numeric !== 'number' || !Number.isFinite(numeric)) {
    return DEFAULT_LETTERHEAD_LOGO_HEIGHT_PX;
  }
  return Math.round(
    Math.min(MAX_LETTERHEAD_LOGO_HEIGHT_PX, Math.max(MIN_LETTERHEAD_LOGO_HEIGHT_PX, numeric))
  );
}

/**
 * Strips stray legacy prefixes like "e: www.tjwang.com.my" or "web: ..." so website
 * lines render cleanly as "www.tjwang.com.my" across previews, print, and PDF exports.
 */
export function sanitizeLetterheadWebsite(raw?: string | null): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/^(?:e|w|web|website)\s*:\s*/i, '').trim();
}

/**
 * Computes exact proportional width & height in pixels for a letterhead logo
 * using the user's selected height as the target height and allowing wide
 * horizontal marks up to maxWidthPx (default 320px).
 */
export function computeLetterheadLogoDimensionsPx(
  targetHeightPx?: number | null,
  naturalWidth?: number | null,
  naturalHeight?: number | null,
  maxWidthPx: number = MAX_LETTERHEAD_LOGO_WIDTH_PX
): { widthPx: number | null; heightPx: number } {
  const clampedH = clampLetterheadLogoHeightPx(targetHeightPx);
  if (
    typeof naturalWidth !== 'number' ||
    typeof naturalHeight !== 'number' ||
    !Number.isFinite(naturalWidth) ||
    !Number.isFinite(naturalHeight) ||
    naturalWidth <= 0 ||
    naturalHeight <= 0
  ) {
    return { widthPx: null, heightPx: clampedH };
  }

  const aspectRatio = naturalWidth / naturalHeight;
  let drawH = clampedH;
  let drawW = drawH * aspectRatio;
  if (drawW > maxWidthPx) {
    drawW = maxWidthPx;
    drawH = drawW / aspectRatio;
  }

  return {
    widthPx: Math.max(1, Math.round(drawW)),
    heightPx: Math.max(1, Math.round(drawH)),
  };
}

export interface FirmLetterheadConfig {
  firmName: string;
  department: string;
  tagline: string;
  logoUrl: string;
  uploadedLogoDataUrl: string;
  logoHeightPx: number;
  address: string;
  phone: string;
  whatsapp: string;
  email: string;
  website: string;
  accentColor: string;
}

export const DEFAULT_FIRM_LETTERHEAD: FirmLetterheadConfig = {
  ...DEFAULT_SHARED_FIRM_LETTERHEAD,
};

export const MAX_SHARED_LOGO_DATA_URL_LENGTH = MAX_SHARED_LETTERHEAD_LOGO_DATA_URL_CHARS;
const MAX_READABLE_LEGACY_LOGO_DATA_URL_LENGTH = 850_000;

// In-memory cache synced exclusively from Firestore DataContext shared settings
// so exportUtils and non-React callers use the exact same shared letterhead with zero extra queries.
let inMemoryLetterheadCache: FirmLetterheadConfig = { ...DEFAULT_FIRM_LETTERHEAD };

export function normalizeFirmLetterheadConfig(
  parsed: Omit<Partial<FirmLetterheadConfig>, 'logoHeightPx'> & {
    subtitle?: string;
    officeAddress?: string;
    officePhone?: string;
    logoDataUrl?: string;
    logoHeightPx?: number | string;
  }
): FirmLetterheadConfig {
  const rawFirmName =
    typeof parsed.firmName === 'string' && parsed.firmName.trim()
      ? parsed.firmName
      : DEFAULT_FIRM_LETTERHEAD.firmName;
  const rawDepartment =
    typeof parsed.department === 'string'
      ? parsed.department
      : typeof parsed.subtitle === 'string'
        ? parsed.subtitle
        : DEFAULT_FIRM_LETTERHEAD.department;
  const rawAddress =
    typeof parsed.address === 'string'
      ? parsed.address
      : typeof parsed.officeAddress === 'string'
        ? parsed.officeAddress
        : DEFAULT_FIRM_LETTERHEAD.address;
  const rawPhone =
    typeof parsed.phone === 'string'
      ? parsed.phone
      : typeof parsed.officePhone === 'string'
        ? parsed.officePhone
        : DEFAULT_FIRM_LETTERHEAD.phone;
  const rawWhatsapp =
    typeof parsed.whatsapp === 'string' ? parsed.whatsapp : DEFAULT_FIRM_LETTERHEAD.whatsapp;

  // Gracefully replace earlier placeholder/old default values with current defaults while preserving custom edits
  const migratedFirmName =
    rawFirmName.trim() === 'TJW Group' ? DEFAULT_FIRM_LETTERHEAD.firmName : rawFirmName;
  const migratedDepartment =
    rawFirmName.trim() === 'TJW Group' && rawDepartment.trim() === 'Tax Department'
      ? DEFAULT_FIRM_LETTERHEAD.department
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

  const rawLogoUrl =
    typeof parsed.logoUrl === 'string' ? parsed.logoUrl.trim() : DEFAULT_FIRM_LETTERHEAD.logoUrl;
  const logoUrlIsDataImage = rawLogoUrl.startsWith('data:image/');

  const rawUploadedLogo =
    typeof parsed.uploadedLogoDataUrl === 'string' &&
    parsed.uploadedLogoDataUrl.trim().startsWith('data:image/')
      ? parsed.uploadedLogoDataUrl.trim()
      : typeof parsed.logoDataUrl === 'string' &&
          parsed.logoDataUrl.trim().startsWith('data:image/')
        ? parsed.logoDataUrl.trim()
        : logoUrlIsDataImage
          ? rawLogoUrl
          : '';

  const cleanLogoUrl = logoUrlIsDataImage ? '' : rawLogoUrl;

  const rawWebsite =
    typeof parsed.website === 'string' ? parsed.website : DEFAULT_FIRM_LETTERHEAD.website;
  const cleanWebsite = sanitizeLetterheadWebsite(rawWebsite);

  const rawEmail = typeof parsed.email === 'string' ? parsed.email : DEFAULT_FIRM_LETTERHEAD.email;
  const cleanEmail = rawEmail.trim().replace(/^(?:e|email)\s*:\s*/i, '').trim();

  return {
    firmName: migratedFirmName,
    department: migratedDepartment,
    tagline:
      typeof parsed.tagline === 'string' ? parsed.tagline : DEFAULT_FIRM_LETTERHEAD.tagline,
    logoUrl: cleanLogoUrl,
    uploadedLogoDataUrl:
      rawUploadedLogo.length <= MAX_READABLE_LEGACY_LOGO_DATA_URL_LENGTH ? rawUploadedLogo : '',
    logoHeightPx: clampLetterheadLogoHeightPx(parsed.logoHeightPx),
    address: migratedAddress,
    phone: migratedPhone,
    whatsapp: migratedWhatsapp,
    email: cleanEmail,
    website: cleanWebsite,
    accentColor:
      typeof parsed.accentColor === 'string' && /^#[0-9A-Fa-f]{6}$/.test(parsed.accentColor.trim())
        ? parsed.accentColor.trim().toUpperCase()
        : DEFAULT_FIRM_LETTERHEAD.accentColor,
  };
}

export function areFirmLetterheadsEqual(
  a: FirmLetterheadConfig,
  b: FirmLetterheadConfig
): boolean {
  return (
    (a.firmName || '').trim() === (b.firmName || '').trim() &&
    (a.department || '').trim() === (b.department || '').trim() &&
    (a.tagline || '').trim() === (b.tagline || '').trim() &&
    (a.logoUrl || '').trim() === (b.logoUrl || '').trim() &&
    (a.uploadedLogoDataUrl || '').trim() === (b.uploadedLogoDataUrl || '').trim() &&
    clampLetterheadLogoHeightPx(a.logoHeightPx) === clampLetterheadLogoHeightPx(b.logoHeightPx) &&
    (a.address || '').trim() === (b.address || '').trim() &&
    (a.phone || '').trim() === (b.phone || '').trim() &&
    (a.whatsapp || '').trim() === (b.whatsapp || '').trim() &&
    (a.email || '').trim() === (b.email || '').trim() &&
    sanitizeLetterheadWebsite(a.website) === sanitizeLetterheadWebsite(b.website) &&
    (a.accentColor || '').trim().toUpperCase() === (b.accentColor || '').trim().toUpperCase()
  );
}

/**
 * Extracts the shared firm letterhead configuration from the existing Firestore `settings`
 * snapshot documents (zero extra Firestore queries). Returns null if no shared record exists yet.
 */
export function extractSharedFirmLetterheadFromSettings(
  rawDocs: Array<Record<string, unknown> & { id: string }>
): FirmLetterheadConfig | null {
  const matched = rawDocs.find(
    (d) =>
      d.id === FIRM_LETTERHEAD_SETTING_DOC_ID ||
      d.group === FIRM_LETTERHEAD_SETTING_GROUP ||
      d.code === FIRM_LETTERHEAD_SETTING_DOC_ID
  );
  if (!matched) return null;
  const rawHeight =
    typeof matched.logoHeightPx === 'number' || typeof matched.logoHeightPx === 'string'
      ? matched.logoHeightPx
      : undefined;
  return normalizeFirmLetterheadConfig({
    firmName: typeof matched.firmName === 'string' ? matched.firmName : undefined,
    department: typeof matched.department === 'string' ? matched.department : undefined,
    subtitle: typeof matched.subtitle === 'string' ? matched.subtitle : undefined,
    tagline: typeof matched.tagline === 'string' ? matched.tagline : undefined,
    logoUrl: typeof matched.logoUrl === 'string' ? matched.logoUrl : undefined,
    uploadedLogoDataUrl:
      typeof matched.uploadedLogoDataUrl === 'string' ? matched.uploadedLogoDataUrl : undefined,
    logoDataUrl: typeof matched.logoDataUrl === 'string' ? matched.logoDataUrl : undefined,
    logoHeightPx: rawHeight,
    address: typeof matched.address === 'string' ? matched.address : undefined,
    officeAddress: typeof matched.officeAddress === 'string' ? matched.officeAddress : undefined,
    phone: typeof matched.phone === 'string' ? matched.phone : undefined,
    officePhone: typeof matched.officePhone === 'string' ? matched.officePhone : undefined,
    whatsapp: typeof matched.whatsapp === 'string' ? matched.whatsapp : undefined,
    email: typeof matched.email === 'string' ? matched.email : undefined,
    website: typeof matched.website === 'string' ? matched.website : undefined,
    accentColor: typeof matched.accentColor === 'string' ? matched.accentColor : undefined,
  });
}

/**
 * Builds the Firestore payload for `settings/FIRM_LETTERHEAD_CONFIG` satisfying
 * `isValidSetting(incoming())` (`group`, `code`, `displayName`) and keeping embedded logos
 * compact (<= ~200 KB) so every logged-in user hydrates reliably.
 */
export function buildFirmLetterheadSettingDoc(
  config: FirmLetterheadConfig,
  actor?: string
): {
  docId: string;
  normalized: FirmLetterheadConfig;
  firestoreFields: Record<string, unknown>;
} {
  const normalized = normalizeFirmLetterheadConfig(config);
  if (
    normalized.uploadedLogoDataUrl &&
    normalized.uploadedLogoDataUrl.length > MAX_SHARED_LOGO_DATA_URL_LENGTH
  ) {
    const sizeKb = Math.round(normalized.uploadedLogoDataUrl.length / 1024);
    throw new Error(
      `Logo image is too large (${sizeKb} KB) for shared firm settings. Maximum is ~200 KB — please upload a smaller PNG/JPG.`
    );
  }
  const cleanActor = (actor || '').trim().slice(0, 160);
  const displayName = `${(normalized.firmName || DEFAULT_FIRM_LETTERHEAD.firmName).slice(0, 130)} Letterhead`;

  const firestoreFields: Record<string, unknown> = {
    group: FIRM_LETTERHEAD_SETTING_GROUP,
    code: FIRM_LETTERHEAD_SETTING_DOC_ID,
    displayName,
    module: 'Correspondence',
    badgeColor: normalized.accentColor,
    active: true,
    sortOrder: 0,
    firmName: normalized.firmName.slice(0, 120),
    department: normalized.department.slice(0, 120),
    subtitle: normalized.department.slice(0, 120),
    tagline: normalized.tagline.slice(0, 160),
    logoUrl: normalized.logoUrl.slice(0, 2000),
    uploadedLogoDataUrl: normalized.uploadedLogoDataUrl,
    logoHeightPx: normalized.logoHeightPx,
    address: normalized.address.slice(0, 300),
    officeAddress: normalized.address.slice(0, 300),
    phone: normalized.phone.slice(0, 80),
    officePhone: normalized.phone.slice(0, 80),
    whatsapp: normalized.whatsapp.slice(0, 80),
    email: normalized.email.slice(0, 140),
    website: normalized.website.slice(0, 140),
    accentColor: normalized.accentColor,
    updatedBy: cleanActor,
  };

  return {
    docId: FIRM_LETTERHEAD_SETTING_DOC_ID,
    normalized,
    firestoreFields,
  };
}

/**
 * Keeps the module-level in-memory cache synchronized with the shared Firestore DataContext
 * letterhead so exportUtils and non-React callers always use the exact same shared state.
 */
export function syncSharedFirmLetterheadCache(config: FirmLetterheadConfig): FirmLetterheadConfig {
  const clean = normalizeFirmLetterheadConfig(config);
  inMemoryLetterheadCache = clean;
  return { ...clean };
}

export function loadFirmLetterheadConfig(): FirmLetterheadConfig {
  return { ...inMemoryLetterheadCache };
}

export function saveFirmLetterheadConfig(config: FirmLetterheadConfig): void {
  syncSharedFirmLetterheadCache(config);
}

export function resetFirmLetterheadConfig(): FirmLetterheadConfig {
  inMemoryLetterheadCache = { ...DEFAULT_FIRM_LETTERHEAD };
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

export function prepareSvgDataUrlForRasterization(dataUrl: string): string {
  const clean = (dataUrl || '').trim();
  if (!/^data:image\/svg\+xml/i.test(clean)) return clean;
  try {
    const commaIdx = clean.indexOf(',');
    if (commaIdx < 0) return clean;
    const header = clean.slice(0, commaIdx);
    const payload = clean.slice(commaIdx + 1);
    const svgText = /;base64/i.test(header) ? atob(payload) : decodeURIComponent(payload);
    if (!/<svg\b/i.test(svgText)) return clean;

    const svgTagMatch = svgText.match(/<svg\b[^>]*>/i);
    if (!svgTagMatch) return clean;
    const openTag = svgTagMatch[0];
    const hasWidth = /\bwidth\s*=\s*["']\s*\d/i.test(openTag);
    const hasHeight = /\bheight\s*=\s*["']\s*\d/i.test(openTag);
    if (hasWidth && hasHeight) return clean;

    let targetW = 720;
    let targetH = 240;
    const vbMatch = openTag.match(
      /viewBox\s*=\s*["']\s*([-\d.]+)[,\s]+([-\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)\s*["']/i
    );
    if (vbMatch) {
      const vbW = Number(vbMatch[3]);
      const vbH = Number(vbMatch[4]);
      if (Number.isFinite(vbW) && Number.isFinite(vbH) && vbW > 0 && vbH > 0) {
        const scale = Math.min(900 / vbW, 300 / vbH);
        targetW = Math.max(1, Math.round(vbW * scale));
        targetH = Math.max(1, Math.round(vbH * scale));
      }
    }

    const injectedTag = openTag.replace(
      /<svg\b/i,
      `<svg width="${targetW}" height="${targetH}"`
    );
    const patchedSvg = svgText.replace(openTag, injectedTag);
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(patchedSvg)}`;
  } catch {
    return clean;
  }
}

/**
 * Auto-resizes and compresses any image data URL (PNG, JPG, WEBP, SVG, GIF) into a compact
 * PDF-ready PNG (preserving transparency when compact) or JPEG data URL strictly under
 * ~200 KB so shared Firestore saves succeed reliably for all users.
 */
export async function compressLogoDataUrlToCompact(
  rawDataUrl: string,
  maxLength: number = MAX_SHARED_LOGO_DATA_URL_LENGTH
): Promise<string> {
  const clean = (rawDataUrl || '').trim();
  if (!clean.startsWith('data:image/')) {
    throw new Error('Selected logo is not a valid image data URL.');
  }

  const isNativePdfFormat =
    clean.startsWith('data:image/png') ||
    clean.startsWith('data:image/jpeg') ||
    clean.startsWith('data:image/jpg');

  if (typeof window === 'undefined' || typeof Image === 'undefined') {
    if (clean.length <= maxLength) return clean;
    throw new Error(
      'Logo image is too large (> 200 KB) for shared firm settings. Please upload a smaller PNG or JPG.'
    );
  }

  const decodeSrc = prepareSvgDataUrlForRasterization(clean);

  try {
    const compressed = await new Promise<string>((resolve, reject) => {
      const img = new Image();
      const timer = window.setTimeout(() => reject(new Error('Logo decode timeout')), 6000);
      img.onload = () => {
        window.clearTimeout(timer);
        try {
          const naturalW = img.naturalWidth || img.width;
          const naturalH = img.naturalHeight || img.height;
          if (!naturalW || !naturalH) {
            reject(new Error('Invalid image dimensions'));
            return;
          }

          // Progressive bounding boxes tailored for crisp A4 letterhead output under ~200 KB
          const sizeTiers = [
            { maxW: 900, maxH: 300 },
            { maxW: 720, maxH: 240 },
            { maxW: 560, maxH: 190 },
            { maxW: 420, maxH: 145 },
          ];

          // Pass 1: Try lossless PNG (keeps transparent backgrounds crisp) across first 3 tiers
          for (const tier of sizeTiers.slice(0, 3)) {
            const scale = Math.min(1, tier.maxW / naturalW, tier.maxH / naturalH);
            const targetW = Math.max(1, Math.round(naturalW * scale));
            const targetH = Math.max(1, Math.round(naturalH * scale));

            const pngCanvas = document.createElement('canvas');
            pngCanvas.width = targetW;
            pngCanvas.height = targetH;
            const ctx = pngCanvas.getContext('2d');
            if (!ctx) continue;
            ctx.clearRect(0, 0, targetW, targetH);
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(img, 0, 0, targetW, targetH);

            const pngUrl = pngCanvas.toDataURL('image/png');
            if (pngUrl.length <= maxLength) {
              resolve(pngUrl);
              return;
            }
          }

          // Pass 2: Flatten onto crisp white background and encode as compact JPEG
          const jpegQualities = [0.88, 0.8, 0.72, 0.62, 0.52, 0.42];
          for (const tier of sizeTiers) {
            const scale = Math.min(1, tier.maxW / naturalW, tier.maxH / naturalH);
            const targetW = Math.max(1, Math.round(naturalW * scale));
            const targetH = Math.max(1, Math.round(naturalH * scale));

            const jpgCanvas = document.createElement('canvas');
            jpgCanvas.width = targetW;
            jpgCanvas.height = targetH;
            const jCtx = jpgCanvas.getContext('2d');
            if (!jCtx) continue;
            jCtx.fillStyle = '#FFFFFF';
            jCtx.fillRect(0, 0, targetW, targetH);
            jCtx.imageSmoothingEnabled = true;
            jCtx.imageSmoothingQuality = 'high';
            jCtx.drawImage(img, 0, 0, targetW, targetH);

            for (const q of jpegQualities) {
              const candidate = jpgCanvas.toDataURL('image/jpeg', q);
              if (candidate.length <= maxLength) {
                resolve(candidate);
                return;
              }
            }
          }

          reject(
            new Error(
              'Logo image could not be compressed under 200 KB for shared storage. Please use a simpler or smaller PNG/JPG logo.'
            )
          );
        } catch (err) {
          reject(err);
        }
      };
      img.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error('Failed to decode uploaded logo image. Please use a standard PNG or JPG.'));
      };
      img.src = decodeSrc;
    });

    if (compressed.startsWith('data:image/') && compressed.length <= maxLength) {
      return compressed;
    }
  } catch (err) {
    if (isNativePdfFormat && clean.length <= maxLength) {
      return clean;
    }
    throw err instanceof Error
      ? err
      : new Error('Logo image is too large (> 200 KB). Please upload a smaller PNG or JPG.');
  }

  if (isNativePdfFormat && clean.length <= maxLength) {
    return clean;
  }
  throw new Error(
    'Logo image is too large (> 200 KB) for shared firm settings. Please upload a smaller PNG or JPG.'
  );
}

/**
 * Converts any uploaded image file (PNG, JPG, WEBP, SVG, GIF) into a compact,
 * PDF-ready base64 data URL strictly under ~200 KB for reliable shared Firestore persistence.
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

  return await compressLogoDataUrlToCompact(rawDataUrl, MAX_SHARED_LOGO_DATA_URL_LENGTH);
}

/**
 * Prepares a FirmLetterheadConfig for shared Firestore persistence: moves any pasted
 * `data:image/...` logo URL into `uploadedLogoDataUrl`, auto-compresses embedded logos
 * under ~200 KB, and normalizes all fields (including sanitizing website prefixes).
 */
export async function prepareFirmLetterheadForSharedSave(
  config: FirmLetterheadConfig
): Promise<FirmLetterheadConfig> {
  const draft = normalizeFirmLetterheadConfig(config);
  let finalUploadedLogo = draft.uploadedLogoDataUrl;

  if (finalUploadedLogo) {
    const needsCompression =
      finalUploadedLogo.length > MAX_SHARED_LOGO_DATA_URL_LENGTH ||
      (!finalUploadedLogo.startsWith('data:image/png') &&
        !finalUploadedLogo.startsWith('data:image/jpeg') &&
        !finalUploadedLogo.startsWith('data:image/jpg'));
    if (needsCompression) {
      finalUploadedLogo = await compressLogoDataUrlToCompact(
        finalUploadedLogo,
        MAX_SHARED_LOGO_DATA_URL_LENGTH
      );
    }
  }

  return normalizeFirmLetterheadConfig({
    ...draft,
    uploadedLogoDataUrl: finalUploadedLogo,
  });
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
  priorCp204Record?: Cp204Record | null;
  cp204Records?: ReadonlyArray<Cp204Record>;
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
  group: string;
  description: string;
  defaultCategory: CorrespondenceCategory;
  defaultLetterType: CorrespondenceLetterType;
  badgeColor: string;
  isCustom?: boolean;
  build: (ctx: LetterTemplateContext) => {
    recipientName: string;
    recipientAddress: string;
    subject: string;
    body: string;
  };
}

export const LETTER_TEMPLATE_CATEGORIES = [
  'CP204 & Compliance',
  'LHDN Audit & Appeal',
  'Client Engagement & Handover',
  'Custom / General',
] as const;

export type LetterTemplateCategory = (typeof LETTER_TEMPLATE_CATEGORIES)[number];

export interface SavedCustomLetterTemplate {
  id: string;
  name: string;
  group: string;
  description: string;
  subject: string;
  body: string;
  defaultCategory: CorrespondenceCategory;
  defaultLetterType: CorrespondenceLetterType;
  isCustom: true;
  createdAt: string;
  updatedAt: string;
  createdBy?: string;
  updatedBy?: string;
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
  const normalized = Object.is(val, -0) ? 0 : val;
  return `RM ${normalized.toLocaleString('en-MY', {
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

export function getClientAddressForLetter(client: ClientRecord | null): string {
  if (!client) return '';
  return (
    stripLegacyAddressPlaceholder(client.correspondenceAddress) ||
    stripLegacyAddressPlaceholder(client.registeredAddress) ||
    ''
  );
}

export function getDefaultRecipientNameForClient(client: ClientRecord | null): string {
  if (!client) return '';
  if (client.category === 'Individual') {
    return (client.clientName || '').trim();
  }
  return `The Board of Directors\n${(client.clientName || '').trim()}`;
}

function getClientAddress(client: ClientRecord | null): string {
  return getClientAddressForLetter(client);
}

function getClientSalutation(client: ClientRecord | null): string {
  const contact = (client?.contactPerson || '').trim();
  if (contact) return `Dear ${contact},`;
  if (client?.category === 'Individual') return `Dear ${client.clientName},`;
  return 'Dear Sir / Madam,';
}

export const LETTER_PAGE_BREAK_MARKER = '---PAGE BREAK---';
const LETTER_PAGE_BREAK_LINE_REGEX =
  /^\s*(?:[-–—]{2,}|—)\s*PAGE\s*BREAK\s*(?:[-–—]{2,}|—)\s*$/i;
const LETTER_PAGE_BREAK_INLINE_REGEX =
  /(?:[-–—]{3,}|—)\s*PAGE\s*BREAK\s*(?:[-–—]{3,}|—)/gi;

export function isLetterPageBreakLine(line: string): boolean {
  return LETTER_PAGE_BREAK_LINE_REGEX.test(line);
}

/**
 * Splits a letter body into explicit pages wherever "---PAGE BREAK---"
 * (case-insensitive, including spaced or Word en/em-dash variants) appears.
 */
export function splitLetterBodyIntoPages(rawBody?: string | null): string[] {
  const normalized = (rawBody || '')
    .replace(/\r\n?/g, '\n')
    .replace(LETTER_PAGE_BREAK_INLINE_REGEX, `\n${LETTER_PAGE_BREAK_MARKER}\n`);
  const lines = normalized.split('\n');
  const pages: string[][] = [[]];

  for (const line of lines) {
    if (LETTER_PAGE_BREAK_LINE_REGEX.test(line)) {
      pages.push([]);
    } else {
      pages[pages.length - 1].push(line);
    }
  }

  return pages.map((pageLines, idx) => {
    let start = 0;
    let end = pageLines.length;
    // Trim leading blank lines on continuation pages so Page 2+ starts cleanly at top of page
    if (idx > 0) {
      while (start < end && !pageLines[start].trim()) start += 1;
    }
    while (end > start && !pageLines[end - 1].trim()) end -= 1;
    return pageLines.slice(start, end).join('\n');
  });
}

export interface LetterPlaceholderTokenDef {
  token: string;
  label: string;
  isCp204?: boolean;
  isDate?: boolean;
}

export const LETTER_PLACEHOLDER_TOKENS: readonly LetterPlaceholderTokenDef[] = [
  { token: '{{clientName}}', label: 'Client Name' },
  { token: '{{clientId}}', label: 'Client ID' },
  { token: '{{tin}}', label: 'TIN' },
  { token: '{{eNumber}}', label: 'Employer E Number' },
  { token: '{{fye}}', label: 'FYE' },
  { token: '{{ya}}', label: 'Target YA' },
  { token: '{{date}}', label: 'Letter Date (DD/MM/YYYY)' },
  { token: '{{pic}}', label: 'PIC' },
  { token: '{{fyeFullDate}}', label: 'FYE Full Date (DD/MM/YYYY)', isDate: true },
  { token: '{{basisStartDate}}', label: 'Basis Period Start Date (DD/MM/YYYY)', isDate: true },
  { token: '{{cp204a6th15th}}', label: '6th Month CP204A — 15th (DD/MM/YYYY)', isDate: true },
  { token: '{{cp204a6thEnd}}', label: '6th Month CP204A — Month-End (DD/MM/YYYY)', isDate: true },
  { token: '{{cp204a9th15th}}', label: '9th Month CP204A — 15th (DD/MM/YYYY)', isDate: true },
  { token: '{{cp204a9thEnd}}', label: '9th Month CP204A — Month-End (DD/MM/YYYY)', isDate: true },
  { token: '{{cp204a11th15th}}', label: '11th Month CP204A — 15th (DD/MM/YYYY)', isDate: true },
  { token: '{{prevYa}}', label: 'Prior YA (YA - 1)', isCp204: true },
  { token: '{{priorCp204Estimate}}', label: 'Prior YA CP204 Estimate (YA - 1)', isCp204: true },
  {
    token: '{{priorYaRevisions}}',
    label: 'Prior YA CP204A Revisions (6th/9th/11th Mth for YA - 1)',
    isCp204: true,
  },
  {
    token: '{{originalCp204Estimate}}',
    label: 'Target YA Original CP204 Estimate',
    isCp204: true,
  },
  {
    token: '{{currentYaRevisions}}',
    label: 'Target YA CP204A Revisions (6th/9th/11th Mth for YA)',
    isCp204: true,
  },
  {
    token: '{{priorCp204Revisions}}',
    label: 'Alias for {{currentYaRevisions}} (Target YA CP204A Revisions)',
    isCp204: true,
  },
];

/**
 * Cleans stray Markdown "**" asterisks in plain-text template bodies/subjects:
 * - In 'body' mode, paired single-line "**text**" spans convert cleanly to canonical <b>text</b>
 *   tags (rendered as bold in the editor, Print Preview, Print, and PDF) and any unmatched "**"
 *   are removed.
 * - In 'plain' mode (e.g. subjects), all "**" sequences are stripped cleanly.
 */
export function cleanStrayMarkdownAsterisks(
  text?: string | null,
  mode: 'body' | 'plain' = 'body'
): string {
  if (!text || !text.includes('**')) return text || '';
  if (mode === 'plain') {
    return text.replace(/\*{2,}/g, '');
  }
  const withBold = text.replace(
    /\*\*([^\r\n\s*](?:(?!\*\*)[^\r\n])*?[^\r\n\s*]|[^\r\n\s*])\*\*/g,
    '<b>$1</b>'
  );
  return withBold.replace(/\*{2,}/g, '');
}

export interface LetterPlaceholderValues {
  client: ClientRecord | null;
  cp204Records?: ReadonlyArray<Cp204Record>;
  cp204Record?: Cp204Record | null;
  priorCp204Record?: Cp204Record | null;
  fallbackFye?: string | null;
  ya?: string | number | null;
  letterDateIso?: string | null;
  pic?: string | null;
}

export interface ResolvedCp204LetterValues {
  yaNumber: number | null;
  prevYa: string;
  currentCp204Record: Cp204Record | null;
  priorCp204Record: Cp204Record | null;
  priorCp204Estimate: string;
  priorYaRevisions: string;
  originalCp204Estimate: string;
  currentYaRevisions: string;
  /** Documented alias for currentYaRevisions (target YA 6th/9th/11th month CP204A revisions). */
  priorCp204Revisions: string;
  hasPriorEstimateValue: boolean;
  hasPriorYaRevisionsValue: boolean;
  hasOriginalEstimateValue: boolean;
  hasCurrentYaRevisionsValue: boolean;
  /** Alias for hasCurrentYaRevisionsValue. */
  hasRevisionsValue: boolean;
}

const CP204_REV_MONTH_RANK: Record<'6' | '9' | '11', number> = {
  '6': 6,
  '9': 9,
  '11': 11,
};

function toSafeTrimmedString(val?: string | number | null): string {
  if (val === null || val === undefined) return '';
  return String(val).trim();
}

function toFiniteNonNegativeAmount(val: unknown): number | null {
  if (typeof val === 'number') {
    if (!Number.isFinite(val) || val < 0) return null;
    return Object.is(val, -0) ? 0 : val;
  }
  if (typeof val === 'string') {
    const cleaned = val.replace(/,/g, '').replace(/^RM\s*/i, '').trim();
    if (!cleaned) return null;
    const parsed = Number(cleaned);
    if (!Number.isFinite(parsed) || parsed < 0) return null;
    return Object.is(parsed, -0) ? 0 : parsed;
  }
  return null;
}

function normalizeCp204RevMonth(val: unknown): '6' | '9' | '11' | null {
  const digits = String(val ?? '').replace(/\D+/g, '');
  if (digits === '6' || digits === '9' || digits === '11') {
    return digits;
  }
  return null;
}

function normalizeTemplateClientId(id?: string | null): string {
  return toSafeTrimmedString(id).replace(/\s+/g, '').toUpperCase();
}

function normalizeTemplateClientName(name?: string | null): string {
  return toSafeTrimmedString(name).replace(/\s+/g, ' ').toLowerCase();
}

function cp204MatchesClientById(rec: Cp204Record, client: ClientRecord | null): boolean {
  if (!client) return false;
  const recId = normalizeTemplateClientId(rec.clientId);
  if (!recId) return false;
  const targetClientId = normalizeTemplateClientId(client.clientId);
  if (targetClientId && recId === targetClientId) return true;
  const targetDocId = normalizeTemplateClientId(client.id);
  return Boolean(targetDocId && recId === targetDocId);
}

function cp204MatchesClientByName(rec: Cp204Record, client: ClientRecord | null): boolean {
  if (!client) return false;
  const targetName = normalizeTemplateClientName(client.clientName);
  const recName = normalizeTemplateClientName(rec.clientName);
  return Boolean(targetName && recName && targetName === recName);
}

function cp204MatchesClient(rec: Cp204Record, client: ClientRecord | null): boolean {
  if (!client) return false;
  if (cp204MatchesClientById(rec, client)) return true;
  const recId = normalizeTemplateClientId(rec.clientId);
  const targetClientId = normalizeTemplateClientId(client.clientId);
  if (recId && targetClientId) return false;
  return cp204MatchesClientByName(rec, client);
}

function cp204MatchesYa(rec: Cp204Record, targetYaNum: number | null, rawYa: string): boolean {
  const recYaStr = toSafeTrimmedString(rec.ya as string | number | null | undefined);
  if (targetYaNum !== null) {
    const recYaNum = extractYaYear(recYaStr);
    if (recYaNum !== null) {
      return recYaNum === targetYaNum;
    }
    return recYaStr === String(targetYaNum);
  }
  const cleanRaw = rawYa.trim();
  return Boolean(cleanRaw && recYaStr.toLowerCase() === cleanRaw.toLowerCase());
}

function isEffectiveCp204RevisionForEstimate(status?: string | null): boolean {
  const s = toSafeTrimmedString(status).toLowerCase();
  return (
    s === 'submitted' ||
    s === 'approved' ||
    s === 'completed' ||
    s === 'self-submit by client' ||
    s === 'client self-submit' ||
    s === 'self-submit' ||
    s === 'self submit'
  );
}

function isSkippedCp204RevisionStatus(status?: string | null): boolean {
  const s = toSafeTrimmedString(status).toLowerCase();
  return (
    s === 'not required' ||
    s === 'n/a' ||
    s === 'na' ||
    s === 'not applicable' ||
    s.includes('no revision')
  );
}

function getLatestEstimateFromCp204Record(rec: Cp204Record | null): number | null {
  if (!rec) return null;
  const sortedRevs = Array.isArray(rec.revisions)
    ? rec.revisions
        .map((r) => {
          if (!r) return null;
          const m = normalizeCp204RevMonth(r.revisionMonth);
          if (!m) return null;
          return { rev: r, month: m };
        })
        .filter((x): x is { rev: Cp204Record['revisions'][number]; month: '6' | '9' | '11' } => x !== null)
        .sort((a, b) => CP204_REV_MONTH_RANK[a.month] - CP204_REV_MONTH_RANK[b.month])
    : [];

  // 1) Prefer latest effective submitted/approved/self-submit revision (including NIL RM 0.00 revisions)
  const effectiveRevs = sortedRevs.filter((x) =>
    isEffectiveCp204RevisionForEstimate(x.rev.reviewStatus)
  );
  if (effectiveRevs.length > 0) {
    const latestEff = effectiveRevs[effectiveRevs.length - 1];
    const amt = toFiniteNonNegativeAmount(latestEff.rev.proposedEstimatedTax);
    if (amt !== null) {
      return amt;
    }
  }

  // 2) Next prefer latest recorded non-skipped revision with a positive amount
  //    (avoids unsubmitted draft/pending rows defaulting to 0 overriding a recorded original estimate)
  const activePositiveRevs = sortedRevs.filter((x) => {
    if (isSkippedCp204RevisionStatus(x.rev.reviewStatus)) return false;
    const amt = toFiniteNonNegativeAmount(x.rev.proposedEstimatedTax);
    return amt !== null && amt > 0;
  });
  if (activePositiveRevs.length > 0) {
    return toFiniteNonNegativeAmount(
      activePositiveRevs[activePositiveRevs.length - 1].rev.proposedEstimatedTax
    );
  }

  // 3) Fall back to currentEstimatedTax, then initial/originalEstimatedTax (treating 0 as a valid amount)
  const currentAmt = toFiniteNonNegativeAmount(rec.currentEstimatedTax);
  if (currentAmt !== null) {
    return currentAmt;
  }
  const origAmt = toFiniteNonNegativeAmount(rec.originalEstimatedTax);
  if (origAmt !== null) {
    return origAmt;
  }
  return null;
}

export function scoreCp204RecordCompleteness(rec: Cp204Record | null): number {
  if (!rec) return -1;
  let score = 0;
  if (Array.isArray(rec.revisions) && rec.revisions.length > 0) score += 8;
  const latestEst = getLatestEstimateFromCp204Record(rec);
  if (latestEst !== null) {
    score += 4;
    if (latestEst > 0) score += 1;
  }
  const origEst = toFiniteNonNegativeAmount(rec.originalEstimatedTax);
  if (origEst !== null) {
    score += 2;
    if (origEst > 0) score += 1;
  }
  const st = toSafeTrimmedString(rec.status).toLowerCase();
  if (st && st !== 'cancelled' && st !== 'void' && st !== 'not required') score += 1;
  return score;
}

function findBestMatchingCp204Record(
  records: ReadonlyArray<Cp204Record>,
  client: ClientRecord | null,
  targetYaNum: number | null,
  rawYa: string
): Cp204Record | null {
  if (!client || records.length === 0) return null;
  const idMatches = records.filter(
    (r) => cp204MatchesClientById(r, client) && cp204MatchesYa(r, targetYaNum, rawYa)
  );
  const candidates =
    idMatches.length > 0
      ? idMatches
      : records.filter(
          (r) => cp204MatchesClientByName(r, client) && cp204MatchesYa(r, targetYaNum, rawYa)
        );
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  let best = candidates[0];
  let bestScore = scoreCp204RecordCompleteness(best);
  for (let i = 1; i < candidates.length; i += 1) {
    const score = scoreCp204RecordCompleteness(candidates[i]);
    if (score > bestScore) {
      best = candidates[i];
      bestScore = score;
    }
  }
  return best;
}

function formatCp204RevisionsSummary(
  rec: Cp204Record | null,
  emptyFallbackText: string
): {
  text: string;
  hasValue: boolean;
} {
  if (!rec || !Array.isArray(rec.revisions) || rec.revisions.length === 0) {
    return { text: emptyFallbackText, hasValue: false };
  }
  const sorted = rec.revisions
    .map((r) => {
      if (!r) return null;
      const month = normalizeCp204RevMonth(r.revisionMonth);
      if (!month) return null;
      return { rev: r, month };
    })
    .filter((x): x is { rev: Cp204Record['revisions'][number]; month: '6' | '9' | '11' } => x !== null)
    .sort((a, b) => CP204_REV_MONTH_RANK[a.month] - CP204_REV_MONTH_RANK[b.month]);

  if (sorted.length === 0) {
    return { text: emptyFallbackText, hasValue: false };
  }
  const formatted = sorted.map(({ rev, month }) => {
    const statusTag = rev.reviewStatus?.trim() ? ` (${rev.reviewStatus.trim()})` : '';
    const rawNum =
      typeof rev.proposedEstimatedTax === 'number'
        ? rev.proposedEstimatedTax
        : Number(String(rev.proposedEstimatedTax ?? 0).replace(/,/g, '').trim()) || 0;
    return `${month}th Month: ${formatRmAmount(rawNum)}${statusTag}`;
  });
  return {
    text: formatted.join('; '),
    hasValue: true,
  };
}

/**
 * Resolves CP204 / CP204A placeholder values strictly from existing in-memory CP204 records
 * for the selected client, cleanly distinguishing prior-YA ({{prevYa}}) from target-YA ({{ya}}):
 * - {{prevYa}}: numeric YA - 1 (when YA is a 4-digit year)
 * - {{priorCp204Estimate}}: client's CP204 estimate for {{prevYa}} (revised if available, else initial)
 * - {{priorYaRevisions}}: 6th/9th/11th month CP204A revisions recorded for {{prevYa}}
 * - {{originalCp204Estimate}}: client's initial CP204 estimate for target {{ya}}
 * - {{currentYaRevisions}} (alias: {{priorCp204Revisions}}): 6th/9th/11th month CP204A revisions for target {{ya}}
 */
export function resolveClientCp204PlaceholderData(params: {
  client: ClientRecord | null;
  ya?: string | number | null;
  cp204Records?: ReadonlyArray<Cp204Record>;
  cp204Record?: Cp204Record | null;
  priorCp204Record?: Cp204Record | null;
}): ResolvedCp204LetterValues {
  const rawYa = toSafeTrimmedString(params.ya);
  const yaNumber = extractYaYear(rawYa);
  const prevYa = yaNumber !== null ? String(yaNumber - 1) : '';
  const records = params.cp204Records || [];

  let currentRec: Cp204Record | null = null;
  if (
    params.cp204Record &&
    (!params.client || cp204MatchesClient(params.cp204Record, params.client)) &&
    (!rawYa || cp204MatchesYa(params.cp204Record, yaNumber, rawYa))
  ) {
    currentRec = params.cp204Record;
  }
  if (params.client && records.length > 0 && rawYa) {
    const foundCurrent = findBestMatchingCp204Record(records, params.client, yaNumber, rawYa);
    if (
      foundCurrent &&
      (!currentRec ||
        scoreCp204RecordCompleteness(foundCurrent) > scoreCp204RecordCompleteness(currentRec))
    ) {
      currentRec = foundCurrent;
    }
  }

  let priorRec: Cp204Record | null = null;
  if (
    params.priorCp204Record &&
    (!params.client || cp204MatchesClient(params.priorCp204Record, params.client)) &&
    (yaNumber === null ||
      cp204MatchesYa(params.priorCp204Record, yaNumber - 1, String(yaNumber - 1)))
  ) {
    priorRec = params.priorCp204Record;
  }
  if (params.client && records.length > 0 && yaNumber !== null) {
    const targetPriorYa = yaNumber - 1;
    const foundPrior = findBestMatchingCp204Record(
      records,
      params.client,
      targetPriorYa,
      String(targetPriorYa)
    );
    if (
      foundPrior &&
      (!priorRec ||
        scoreCp204RecordCompleteness(foundPrior) > scoreCp204RecordCompleteness(priorRec))
    ) {
      priorRec = foundPrior;
    }
  }

  // Prior-YA ({{prevYa}}) values
  const priorEstAmt = getLatestEstimateFromCp204Record(priorRec);
  const hasPriorEstimateValue = priorEstAmt !== null;
  const priorCp204Estimate = hasPriorEstimateValue
    ? formatRmAmount(priorEstAmt)
    : 'Pending client confirmation';

  const priorRevisionsFallback = prevYa
    ? `None recorded yet for YA ${prevYa}`
    : 'None recorded yet for prior YA';
  const priorYaRevisionsSummary = formatCp204RevisionsSummary(priorRec, priorRevisionsFallback);

  // Target-YA ({{ya}}) values (numeric 0 is a valid recorded estimate -> "RM 0.00")
  const hasAnyCurrentRevs =
    Array.isArray(currentRec?.revisions) && currentRec.revisions.length > 0;
  const origEstAmt =
    toFiniteNonNegativeAmount(currentRec?.originalEstimatedTax) ??
    (!hasAnyCurrentRevs ? toFiniteNonNegativeAmount(currentRec?.currentEstimatedTax) : null);
  const hasOriginalEstimateValue = origEstAmt !== null;
  const originalCp204Estimate = hasOriginalEstimateValue
    ? formatRmAmount(origEstAmt)
    : '[Original CP204 Estimate on File]';

  const currentYaRevisionsSummary = formatCp204RevisionsSummary(
    currentRec,
    'None recorded yet for this YA'
  );

  return {
    yaNumber,
    prevYa,
    currentCp204Record: currentRec,
    priorCp204Record: priorRec,
    priorCp204Estimate,
    priorYaRevisions: priorYaRevisionsSummary.text,
    originalCp204Estimate,
    currentYaRevisions: currentYaRevisionsSummary.text,
    priorCp204Revisions: currentYaRevisionsSummary.text,
    hasPriorEstimateValue,
    hasPriorYaRevisionsValue: priorYaRevisionsSummary.hasValue,
    hasOriginalEstimateValue,
    hasCurrentYaRevisionsValue: currentYaRevisionsSummary.hasValue,
    hasRevisionsValue: currentYaRevisionsSummary.hasValue,
  };
}

export interface ResolvedBasisPeriodDates {
  fyeMonth: number | null;
  yaNumber: number | null;
  hasValidDates: boolean;
  fyeFullDate: string;
  basisStartDate: string;
  cp204a6th15th: string;
  cp204a6thEnd: string;
  cp204a9th15th: string;
  cp204a9thEnd: string;
  cp204a11th15th: string;
}

function getExactDaysInMonth(year: number, month1To12: number): number {
  return new Date(Date.UTC(year, month1To12, 0)).getUTCDate();
}

function formatYmdPartsDDMMYYYY(year: number, month1To12: number, day: number): string {
  return `${String(day).padStart(2, '0')}/${String(month1To12).padStart(2, '0')}/${year}`;
}

/**
 * Formats a letter date ISO string into DD/MM/YYYY, defaulting to today's date in DD/MM/YYYY.
 */
export function formatLetterDateOrTodayDDMMYYYY(letterDateIso?: string | null): string {
  const trimmed = (letterDateIso || '').trim();
  if (trimmed) {
    const formatted = formatDateDDMMYYYY(trimmed);
    if (formatted && formatted !== '-' && formatted !== '—') {
      return formatted;
    }
  }
  const now = new Date();
  return formatYmdPartsDDMMYYYY(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

/**
 * Dynamically computes DD/MM/YYYY financial year-end, basis period start, and 6th/9th/11th
 * month CP204A milestone dates from a client's FYE month ("01"-"12") and target 4-digit YA.
 */
export function resolveClientBasisPeriodDates(params: {
  fye?: string | null;
  ya?: string | number | null;
}): ResolvedBasisPeriodDates {
  const fyeMonth = extractFyeMonth(params.fye);
  const yaNumber = extractYaYear(toSafeTrimmedString(params.ya));

  if (!fyeMonth || fyeMonth < 1 || fyeMonth > 12 || yaNumber === null) {
    return {
      fyeMonth: fyeMonth || null,
      yaNumber,
      hasValidDates: false,
      fyeFullDate: '',
      basisStartDate: '',
      cp204a6th15th: '',
      cp204a6thEnd: '',
      cp204a9th15th: '',
      cp204a9thEnd: '',
      cp204a11th15th: '',
    };
  }

  // Exact financial year-end date (handles 28/29 Feb, 30, and 31 day months accurately)
  const fyeEndDay = getExactDaysInMonth(yaNumber, fyeMonth);
  const fyeFullDate = formatYmdPartsDDMMYYYY(yaNumber, fyeMonth, fyeEndDay);

  // Day after the preceding financial year-end (always the 1st of the following month in UTC)
  const prevFyeEndDay = getExactDaysInMonth(yaNumber - 1, fyeMonth);
  const basisStartUtc = new Date(Date.UTC(yaNumber - 1, fyeMonth - 1, prevFyeEndDay + 1));
  const startYear = basisStartUtc.getUTCFullYear();
  const startMonth1 = basisStartUtc.getUTCMonth() + 1;
  const startDay = basisStartUtc.getUTCDate();
  const basisStartDate = formatYmdPartsDDMMYYYY(startYear, startMonth1, startDay);

  const getBasisNthMonthDates = (nthMonth: number): { fifteenth: string; monthEnd: string } => {
    const totalMonths0 = startYear * 12 + (startMonth1 - 1) + (nthMonth - 1);
    const y = Math.floor(totalMonths0 / 12);
    const m1 = (totalMonths0 % 12) + 1;
    const endDay = getExactDaysInMonth(y, m1);
    return {
      fifteenth: formatYmdPartsDDMMYYYY(y, m1, 15),
      monthEnd: formatYmdPartsDDMMYYYY(y, m1, endDay),
    };
  };

  const month6 = getBasisNthMonthDates(6);
  const month9 = getBasisNthMonthDates(9);
  const month11 = getBasisNthMonthDates(11);

  return {
    fyeMonth,
    yaNumber,
    hasValidDates: true,
    fyeFullDate,
    basisStartDate,
    cp204a6th15th: month6.fifteenth,
    cp204a6thEnd: month6.monthEnd,
    cp204a9th15th: month9.fifteenth,
    cp204a9thEnd: month9.monthEnd,
    cp204a11th15th: month11.fifteenth,
  };
}

function resolveClientTokens(
  client: ClientRecord | null,
  fallbackFye?: string | null
): {
  clientName: string;
  clientId: string;
  tin: string;
  eNumber: string;
  companyNo: string;
  fyeDisplay: string;
} {
  if (!client) {
    return {
      clientName: '[Client Name]',
      clientId: '[Client ID]',
      tin: '[TIN / Tax Ref No.]',
      eNumber: '[E Number]',
      companyNo: '[SSM / Reg. No.]',
      fyeDisplay: fallbackFye?.trim() ? formatClientFyeDisplay(fallbackFye) : '[FYE]',
    };
  }
  const fyeRaw = (client.fye || '').trim() || (fallbackFye || '').trim();
  return {
    clientName: (client.clientName || '').trim() || 'N/A',
    clientId: (client.clientId || '').trim() || 'N/A',
    tin: (client.tin || '').trim() || 'N/A',
    eNumber: (client.eNumber || '').trim() || '-',
    companyNo: (client.companyNo || '').trim() || 'N/A',
    fyeDisplay: fyeRaw ? formatClientFyeDisplay(fyeRaw) : 'N/A',
  };
}

const INLINE_FORMAT_NOISE = '(?:<\\/?(?:b|i|u|strong|em)>|[\\s\\u200B-\\u200D\\uFEFF])*';
const INLINE_TAG_EXTRACTOR = /<\/?(?:b|i|u|strong|em)>/gi;

function extractInlineTagsOnly(fragment: string): string {
  const matches = fragment.match(INLINE_TAG_EXTRACTOR);
  return matches ? matches.join('') : '';
}

/**
 * Replaces `{{tokenName}}` even if the rich-text editor split braces or wrapped
 * the token with inline formatting tags (e.g. `{{<b>prevYa</b>}}` or `{<b>{prevYa}</b>}`)
 * or zero-width characters, while keeping inline formatting tags balanced.
 */
function replaceDoubleBraceToken(
  input: string,
  tokenName: string,
  replacement: string
): string {
  if (!input || !input.includes('{')) return input;
  const pattern = new RegExp(
    `(\\{${INLINE_FORMAT_NOISE}\\{${INLINE_FORMAT_NOISE})${tokenName}(${INLINE_FORMAT_NOISE}\\}${INLINE_FORMAT_NOISE}\\})`,
    'gi'
  );
  return input.replace(pattern, (_full, prefix: string, suffix: string) => {
    const preTags = extractInlineTagsOnly(prefix);
    const sufTags = extractInlineTagsOnly(suffix);
    return `${preTags}${replacement}${sufTags}`;
  });
}

function replaceGuillemetToken(
  input: string,
  tokenName: string,
  replacement: string
): string {
  if (!input || !input.includes('«')) return input;
  const pattern = new RegExp(
    `(«${INLINE_FORMAT_NOISE})${tokenName}(${INLINE_FORMAT_NOISE}»)`,
    'gi'
  );
  return input.replace(pattern, (_full, prefix: string, suffix: string) => {
    const preTags = extractInlineTagsOnly(prefix);
    const sufTags = extractInlineTagsOnly(suffix);
    return `${preTags}${replacement}${sufTags}`;
  });
}

const KNOWN_PLACEHOLDER_DETECT_REGEX = new RegExp(
  `\\{${INLINE_FORMAT_NOISE}\\{${INLINE_FORMAT_NOISE}(clientName|clientId|tin|eNumber|eNo|companyNo|fye|fyeFullDate|basisStartDate|cp204a6th15th|cp204a6thEnd|cp204a9th15th|cp204a9thEnd|cp204a11th15th|ya|prevYa|priorCp204Estimate|priorYaRevisions|originalCp204Estimate|currentYaRevisions|priorCp204Revisions|date|pic)${INLINE_FORMAT_NOISE}\\}${INLINE_FORMAT_NOISE}\\}`,
  'i'
);

const KNOWN_GUILLEMET_PLACEHOLDER_DETECT_REGEX = new RegExp(
  `«${INLINE_FORMAT_NOISE}E_No${INLINE_FORMAT_NOISE}»`,
  'i'
);

export function hasLetterPlaceholders(text?: string | null): boolean {
  if (!text) return false;
  return (
    KNOWN_PLACEHOLDER_DETECT_REGEX.test(text) ||
    KNOWN_GUILLEMET_PLACEHOLDER_DETECT_REGEX.test(text) ||
    /\[(Client Name|Client ID|TIN \/ Tax Ref No\.|E Number|SSM \/ Reg\. No\.|FYE|Original CP204 Estimate on File)\]/i.test(
      text
    )
  );
}

export function replaceLetterPlaceholdersInText(
  text: string,
  values: LetterPlaceholderValues
): string {
  if (!text) return text;
  const {
    client,
    cp204Records,
    cp204Record,
    priorCp204Record,
    fallbackFye,
    ya,
    letterDateIso,
    pic,
  } = values;
  let result = text;

  const cp204Data = resolveClientCp204PlaceholderData({
    client,
    ya,
    cp204Records,
    cp204Record,
    priorCp204Record,
  });

  const anyClientCp204Fye =
    client && cp204Records && cp204Records.length > 0
      ? cp204Records.find((r) => cp204MatchesClient(r, client) && r.fye?.trim())?.fye || ''
      : '';

  const effectiveFallbackFye =
    fallbackFye ||
    cp204Data.currentCp204Record?.fye ||
    cp204Data.priorCp204Record?.fye ||
    anyClientCp204Fye;

  if (client) {
    const tokens = resolveClientTokens(client, effectiveFallbackFye);
    result = replaceDoubleBraceToken(result, 'clientName', tokens.clientName);
    result = replaceDoubleBraceToken(result, 'clientId', tokens.clientId);
    result = replaceDoubleBraceToken(result, 'tin', tokens.tin);
    result = replaceDoubleBraceToken(result, 'eNumber', tokens.eNumber);
    result = replaceDoubleBraceToken(result, 'eNo', tokens.eNumber);
    result = replaceGuillemetToken(result, 'E_No', tokens.eNumber);
    result = replaceDoubleBraceToken(result, 'companyNo', tokens.companyNo);
    result = replaceDoubleBraceToken(result, 'fye', tokens.fyeDisplay);
    result = result
      .replace(/\[Client Name\]/gi, tokens.clientName)
      .replace(/\[Client ID\]/gi, tokens.clientId)
      .replace(/\[TIN \/ Tax Ref No\.\]/gi, tokens.tin)
      .replace(/\[E Number\]/gi, tokens.eNumber)
      .replace(/\[SSM \/ Reg\. No\.\]/gi, tokens.companyNo)
      .replace(/\[FYE\]/gi, tokens.fyeDisplay);
  } else if (effectiveFallbackFye?.trim()) {
    const fyeDisplay = formatClientFyeDisplay(effectiveFallbackFye);
    result = replaceDoubleBraceToken(result, 'fye', fyeDisplay);
    result = result.replace(/\[FYE\]/gi, fyeDisplay);
  }

  const yaVal = toSafeTrimmedString(ya);
  if (yaVal) {
    result = replaceDoubleBraceToken(result, 'ya', yaVal);
  }

  const basisDates = resolveClientBasisPeriodDates({
    fye: (client?.fye || '').trim() || (effectiveFallbackFye || '').trim(),
    ya,
  });
  if (basisDates.hasValidDates) {
    result = replaceDoubleBraceToken(result, 'fyeFullDate', basisDates.fyeFullDate);
    result = replaceDoubleBraceToken(result, 'basisStartDate', basisDates.basisStartDate);
    result = replaceDoubleBraceToken(result, 'cp204a6th15th', basisDates.cp204a6th15th);
    result = replaceDoubleBraceToken(result, 'cp204a6thEnd', basisDates.cp204a6thEnd);
    result = replaceDoubleBraceToken(result, 'cp204a9th15th', basisDates.cp204a9th15th);
    result = replaceDoubleBraceToken(result, 'cp204a9thEnd', basisDates.cp204a9thEnd);
    result = replaceDoubleBraceToken(result, 'cp204a11th15th', basisDates.cp204a11th15th);
  } else if (client) {
    result = replaceDoubleBraceToken(result, 'fyeFullDate', 'N/A');
    result = replaceDoubleBraceToken(result, 'basisStartDate', 'N/A');
    result = replaceDoubleBraceToken(result, 'cp204a6th15th', 'N/A');
    result = replaceDoubleBraceToken(result, 'cp204a6thEnd', 'N/A');
    result = replaceDoubleBraceToken(result, 'cp204a9th15th', 'N/A');
    result = replaceDoubleBraceToken(result, 'cp204a9thEnd', 'N/A');
    result = replaceDoubleBraceToken(result, 'cp204a11th15th', 'N/A');
  }

  const resolvedPrevYa = cp204Data.prevYa || (client ? 'Prior YA' : '');
  if (resolvedPrevYa) {
    result = replaceDoubleBraceToken(result, 'prevYa', resolvedPrevYa);
  }
  if (client || cp204Data.currentCp204Record || cp204Data.priorCp204Record) {
    result = replaceDoubleBraceToken(result, 'priorCp204Estimate', cp204Data.priorCp204Estimate);
    result = replaceDoubleBraceToken(result, 'priorYaRevisions', cp204Data.priorYaRevisions);
    result = replaceDoubleBraceToken(
      result,
      'originalCp204Estimate',
      cp204Data.originalCp204Estimate
    );
    result = replaceDoubleBraceToken(result, 'currentYaRevisions', cp204Data.currentYaRevisions);
    // Alias for currentYaRevisions (target YA 6th/9th/11th month CP204A revisions)
    result = replaceDoubleBraceToken(result, 'priorCp204Revisions', cp204Data.currentYaRevisions);
    if (cp204Data.hasOriginalEstimateValue) {
      result = result.replace(
        /\[Original CP204 Estimate on File\]/gi,
        cp204Data.originalCp204Estimate
      );
    }
  }

  if (client || letterDateIso?.trim()) {
    const dateVal = formatLetterDateOrTodayDDMMYYYY(letterDateIso);
    result = replaceDoubleBraceToken(result, 'date', dateVal);
  }
  const picVal = (pic || client?.taxPic || '').trim();
  if (picVal) {
    result = replaceDoubleBraceToken(result, 'pic', picVal);
  }

  return result;
}

export function replaceClientPlaceholdersInText(
  text: string,
  client: ClientRecord | null,
  fallbackFye?: string | null
): string {
  return replaceLetterPlaceholdersInText(text, { client, fallbackFye });
}

function stripRtfToPlainText(rtf: string): string {
  return rtf
    .replace(/\r\n?/g, '\n')
    .replace(/\{\\\*?[^{}]*\}/g, '')
    .replace(/\\par[d]?/g, '\n')
    .replace(/\\line\b/g, '\n')
    .replace(/\\tab\b/g, '\t')
    .replace(/\\'([0-9a-fA-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\[a-z]+-?\d* ?/gi, '')
    .replace(/[{}]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function stripHtmlToPlainText(html: string): string {
  const prepared = html
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n');
  if (typeof DOMParser !== 'undefined') {
    const parsed = new DOMParser().parseFromString(prepared, 'text/html');
    const txt = parsed.body?.textContent || '';
    return txt.replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  return prepared
    .replace(/<[^>]+>/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Extracts plain text locally in the browser from .txt, .md, .csv, .rtf, .html,
 * or .docx files without uploading anything to cloud storage or Firestore.
 */
export async function extractTextFromLocalLetterFile(file: File): Promise<string> {
  const name = (file.name || '').toLowerCase();
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.')) : '';

  if (ext === '.docx') {
    const buffer = await file.arrayBuffer();
    const zip = await JSZip.loadAsync(buffer);
    const docXmlFile = zip.file('word/document.xml');
    if (!docXmlFile) {
      throw new Error('Could not read document text from this .docx file.');
    }
    const xmlStr = await docXmlFile.async('string');
    const parser = new DOMParser();
    const xmlDoc = parser.parseFromString(xmlStr, 'application/xml');
    const paragraphs = Array.from(xmlDoc.getElementsByTagName('w:p'));
    const lines: string[] = [];

    for (const p of paragraphs) {
      let line = '';
      const walk = (node: Node) => {
        if (node.nodeType === Node.ELEMENT_NODE) {
          const el = node as Element;
          const tag = el.tagName.toLowerCase();
          if (tag === 'w:t') {
            line += el.textContent || '';
            return;
          }
          if (tag === 'w:tab') {
            line += '  ';
            return;
          }
          if (tag === 'w:br') {
            const brType = (el.getAttribute('w:type') || el.getAttribute('type') || '').toLowerCase();
            if (brType === 'page') {
              line += `\n${LETTER_PAGE_BREAK_MARKER}\n`;
            } else {
              line += '\n';
            }
            return;
          }
          if (tag === 'w:cr') {
            line += '\n';
            return;
          }
        }
        node.childNodes.forEach(walk);
      };
      walk(p);
      lines.push(line.replace(/\s+$/g, ''));
    }

    const extracted = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    if (!extracted) {
      throw new Error('No extractable text was found in this .docx file.');
    }
    return cleanStrayMarkdownAsterisks(extracted, 'body').slice(0, 12000);
  }

  const rawText = await file.text();
  if (!rawText || !rawText.trim()) {
    throw new Error('The selected file appears to be empty.');
  }

  // Guard against binary files (e.g., PDF/legacy .doc) accidentally chosen
  const sample = rawText.slice(0, 2000);
  let nonPrintable = 0;
  for (let i = 0; i < sample.length; i += 1) {
    const code = sample.charCodeAt(i);
    if (code === 0 || (code < 9 && code > 0) || (code > 13 && code < 32)) {
      nonPrintable += 1;
    }
  }
  if (nonPrintable > 20) {
    throw new Error(
      'This file format cannot be read as plain text. Please upload a .txt, .md, .docx, .rtf, or .html file, or paste your text directly.'
    );
  }

  let cleaned = rawText.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (ext === '.rtf' || cleaned.trimStart().startsWith('{\\rtf')) {
    cleaned = stripRtfToPlainText(cleaned);
  } else if (ext === '.html' || ext === '.htm' || /<(html|body|p|div)\b/i.test(cleaned.slice(0, 400))) {
    cleaned = stripHtmlToPlainText(cleaned);
  }

  const finalText = cleaned.trim();
  if (!finalText) {
    throw new Error('No readable text content found in the selected file.');
  }
  return cleanStrayMarkdownAsterisks(finalText, 'body').slice(0, 12000);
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
    build: ({
      client,
      cp204Record,
      priorCp204Record,
      cp204Records,
      ya,
      pic,
      letterDateIso,
      periodLabel,
      commonRemarks,
    }) => {
      const yaDisplay = ya || cp204Record?.ya || String(new Date().getFullYear());
      const cp204Data = resolveClientCp204PlaceholderData({
        client,
        ya: yaDisplay,
        cp204Records,
        cp204Record,
        priorCp204Record,
      });
      const { clientName, clientId, tin, fyeDisplay } = resolveClientTokens(
        client,
        cp204Data.currentCp204Record?.fye ||
          cp204Data.priorCp204Record?.fye ||
          cp204Record?.fye
      );
      const picDisplay = pic || client?.taxPic || 'Tax Department';
      const isTemplateClone = yaDisplay === '{{ya}}';
      const prevYaDisplay = isTemplateClone ? '{{prevYa}}' : cp204Data.prevYa || 'Prior YA';
      const priorEstDisplay = isTemplateClone
        ? '{{priorCp204Estimate}}'
        : cp204Data.priorCp204Estimate;
      const origEst = isTemplateClone
        ? '{{originalCp204Estimate}}'
        : cp204Data.hasOriginalEstimateValue
          ? cp204Data.originalCp204Estimate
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
          `- Prior Year (YA ${prevYaDisplay}) CP204 Estimate: ${priorEstDisplay}`,
          `- Recorded CP204 Estimate on File (YA ${yaDisplay}): ${origEst}`,
          `- Letter Date: ${formatDateDDMMYYYY(letterDateIso)}`,
          '',
          `Please note that under Section 107C(3), the initial tax estimate furnished must not be less than 85% of the revised estimate (or original estimate if no revision was made) of the immediately preceding Year of Assessment (YA ${prevYaDisplay}), unless SME exemption or specific LHDNM approval applies.`,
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
    build: ({
      client,
      cp204Record,
      priorCp204Record,
      cp204Records,
      ya,
      pic,
      letterDateIso,
      periodLabel,
      commonRemarks,
    }) => {
      const yaDisplay = ya || cp204Record?.ya || String(new Date().getFullYear());
      const cp204Data = resolveClientCp204PlaceholderData({
        client,
        ya: yaDisplay,
        cp204Records,
        cp204Record,
        priorCp204Record,
      });
      const { clientName, clientId, tin, fyeDisplay } = resolveClientTokens(
        client,
        cp204Data.currentCp204Record?.fye ||
          cp204Data.priorCp204Record?.fye ||
          cp204Record?.fye
      );
      const picDisplay = pic || client?.taxPic || 'Tax Department';
      const isTemplateClone = yaDisplay === '{{ya}}';
      const origEst = isTemplateClone
        ? '{{originalCp204Estimate}}'
        : cp204Data.originalCp204Estimate;
      const revSummary = isTemplateClone
        ? '{{currentYaRevisions}}'
        : cp204Data.currentYaRevisions;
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
          `- Recorded CP204A Revisions: ${revSummary}`,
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
      const { clientName, clientId, tin, fyeDisplay } = resolveClientTokens(client, job?.fye);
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
      const { clientName, clientId, tin, fyeDisplay } = resolveClientTokens(
        client,
        cp204Record?.fye
      );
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
    build: ({
      client,
      cp204Record,
      priorCp204Record,
      cp204Records,
      ya,
      pic,
      letterDateIso,
      commonRemarks,
    }) => {
      const yaDisplay = ya || cp204Record?.ya || String(new Date().getFullYear());
      const cp204Data = resolveClientCp204PlaceholderData({
        client,
        ya: yaDisplay,
        cp204Records,
        cp204Record,
        priorCp204Record,
      });
      const { clientName, clientId, tin, fyeDisplay } = resolveClientTokens(
        client,
        cp204Data.currentCp204Record?.fye ||
          cp204Data.priorCp204Record?.fye ||
          cp204Record?.fye
      );
      const picDisplay = pic || client?.taxPic || 'Tax Department';
      const isTemplateClone = yaDisplay === '{{ya}}';
      const prevYaDisplay = isTemplateClone ? '{{prevYa}}' : cp204Data.prevYa || 'Prior YA';
      const priorEstDisplay = isTemplateClone
        ? '{{priorCp204Estimate}}'
        : cp204Data.priorCp204Estimate;
      const origEst = isTemplateClone
        ? '{{originalCp204Estimate}}'
        : cp204Data.originalCp204Estimate;
      const revSummary = isTemplateClone
        ? '{{currentYaRevisions}}'
        : cp204Data.currentYaRevisions;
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
          `- Prior Year (YA ${prevYaDisplay}) CP204 Estimate: ${priorEstDisplay}`,
          `- Original CP204 Estimate (YA ${yaDisplay}): ${origEst}`,
          `- Recorded CP204A Revisions (YA ${yaDisplay}): ${revSummary}`,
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
      const { clientName, clientId, companyNo, tin, fyeDisplay } = resolveClientTokens(
        client,
        job?.fye
      );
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
      const { clientName, clientId, companyNo, tin, fyeDisplay } = resolveClientTokens(
        client,
        job?.fye
      );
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
      const { clientName, clientId, companyNo, tin, fyeDisplay } = resolveClientTokens(client);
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
      const { clientName, clientId, tin, fyeDisplay } = resolveClientTokens(client, job?.fye);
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
      const { clientName, clientId, companyNo, tin, fyeDisplay } = resolveClientTokens(client);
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
      const { clientName, clientId, tin, fyeDisplay } = resolveClientTokens(client);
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

export function isBuiltInLetterTemplateKey(key?: string | null): boolean {
  if (!key) return false;
  return LETTER_TEMPLATES.some((t) => t.key === key);
}

// =============================================================================
// Shared Firm Custom Letter Templates (Persisted in existing Firestore `settings`
// collection under group = 'CUSTOM_LETTER_TEMPLATE' — zero extra queries;
// built-in LETTER_TEMPLATES remain strictly read-only for everyone).
// =============================================================================
export const CUSTOM_LETTER_TEMPLATE_SETTING_GROUP = 'CUSTOM_LETTER_TEMPLATE';

const CUSTOM_LETTER_TEMPLATES_STORAGE_KEY = 'tpms_custom_letter_templates_v1';
let inMemoryCustomTemplatesCache: SavedCustomLetterTemplate[] | null = null;

function sanitizeSharedTemplateDocId(rawId?: string | null): string {
  const cleaned = (rawId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return cleaned;
}

function coerceTimestampToIso(val: unknown, fallbackIso: string): string {
  if (typeof val === 'string' && val.trim()) return val.trim();
  if (val && typeof val === 'object') {
    const maybeTs = val as { toDate?: () => Date; toMillis?: () => number };
    if (typeof maybeTs.toDate === 'function') {
      try {
        return maybeTs.toDate().toISOString();
      } catch {
        return fallbackIso;
      }
    }
    if (typeof maybeTs.toMillis === 'function') {
      try {
        return new Date(maybeTs.toMillis()).toISOString();
      } catch {
        return fallbackIso;
      }
    }
  }
  return fallbackIso;
}

function normalizeSavedCustomTemplate(
  raw: Partial<SavedCustomLetterTemplate>
): SavedCustomLetterTemplate | null {
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  const body = typeof raw.body === 'string' ? raw.body : '';
  if (!id || !name || !body.trim() || isBuiltInLetterTemplateKey(id)) {
    return null;
  }
  const nowIso = new Date().toISOString();
  const resolvedGroup =
    typeof raw.group === 'string' && raw.group.trim()
      ? raw.group.trim().slice(0, 80)
      : 'Custom / General';
  return {
    id,
    name: name.slice(0, 100),
    group: resolvedGroup,
    description:
      typeof raw.description === 'string' && raw.description.trim()
        ? raw.description.trim().slice(0, 220)
        : 'Reusable custom letter template.',
    subject:
      typeof raw.subject === 'string' && raw.subject.trim()
        ? cleanStrayMarkdownAsterisks(raw.subject.trim(), 'plain').slice(0, 200)
        : name.toUpperCase().slice(0, 200),
    body: cleanStrayMarkdownAsterisks(body, 'body').slice(0, 12000),
    defaultCategory: raw.defaultCategory || 'Client',
    defaultLetterType: raw.defaultLetterType || 'Reminder',
    isCustom: true,
    createdAt: typeof raw.createdAt === 'string' && raw.createdAt ? raw.createdAt : nowIso,
    updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : nowIso,
    createdBy: typeof raw.createdBy === 'string' ? raw.createdBy.trim().slice(0, 160) : undefined,
    updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy.trim().slice(0, 160) : undefined,
  };
}

/**
 * Extracts shared custom letter templates from the existing Firestore `settings`
 * snapshot documents without issuing any additional Firestore queries.
 */
export function extractCustomLetterTemplatesFromSettings(
  rawDocs: Array<Record<string, unknown> & { id: string }>
): SavedCustomLetterTemplate[] {
  const nowIso = new Date().toISOString();
  const parsed: SavedCustomLetterTemplate[] = [];
  for (const docItem of rawDocs) {
    if (docItem.group !== CUSTOM_LETTER_TEMPLATE_SETTING_GROUP) continue;
    const name =
      typeof docItem.displayName === 'string' && docItem.displayName.trim()
        ? docItem.displayName
        : typeof docItem.name === 'string'
          ? docItem.name
          : '';
    const templateGroup =
      typeof docItem.templateGroup === 'string' && docItem.templateGroup.trim()
        ? docItem.templateGroup
        : typeof docItem.templateCategory === 'string' && docItem.templateCategory.trim()
          ? docItem.templateCategory
          : 'Custom / General';
    const description =
      typeof docItem.templateDescription === 'string'
        ? docItem.templateDescription
        : typeof docItem.description === 'string'
          ? docItem.description
          : '';
    const subject =
      typeof docItem.templateSubject === 'string'
        ? docItem.templateSubject
        : typeof docItem.subject === 'string'
          ? docItem.subject
          : '';
    const body =
      typeof docItem.templateBody === 'string'
        ? docItem.templateBody
        : typeof docItem.body === 'string'
          ? docItem.body
          : '';
    const normalized = normalizeSavedCustomTemplate({
      id: docItem.id,
      name,
      group: templateGroup,
      description,
      subject,
      body,
      defaultCategory:
        typeof docItem.defaultCategory === 'string'
          ? (docItem.defaultCategory as CorrespondenceCategory)
          : 'Client',
      defaultLetterType:
        typeof docItem.defaultLetterType === 'string'
          ? (docItem.defaultLetterType as CorrespondenceLetterType)
          : 'Reminder',
      isCustom: true,
      createdAt: coerceTimestampToIso(docItem.templateCreatedAt ?? docItem.createdAt, nowIso),
      updatedAt: coerceTimestampToIso(docItem.templateUpdatedAt ?? docItem.updatedAt, nowIso),
      createdBy: typeof docItem.createdBy === 'string' ? docItem.createdBy : undefined,
      updatedBy: typeof docItem.updatedBy === 'string' ? docItem.updatedBy : undefined,
    });
    if (normalized) {
      parsed.push(normalized);
    }
  }
  return parsed.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/**
 * Validates and builds a Firestore `settings/{docId}` payload for a shared custom
 * letter template that satisfies `isValidSetting()` and protects built-in keys.
 */
export function buildCustomLetterTemplateSettingDoc(
  input: SaveCustomLetterTemplateInput,
  existing?: SavedCustomLetterTemplate | null,
  actor?: string
): {
  docId: string;
  saved: SavedCustomLetterTemplate;
  firestoreFields: Record<string, unknown>;
} {
  const cleanName = input.name.trim();
  const cleanBody = input.body.trim();
  if (!cleanName) {
    throw new Error('Template Name is required.');
  }
  if (!cleanBody) {
    throw new Error('Template Body cannot be empty.');
  }
  const cleanSubject = input.subject.trim() || cleanName.toUpperCase();
  const cleanGroup =
    (input.group || '').trim().slice(0, 80) || existing?.group || 'Custom / General';

  const requestedId = (input.id || '').trim();
  if (requestedId && isBuiltInLetterTemplateKey(requestedId)) {
    throw new Error('Built-in standard templates are read-only and cannot be modified.');
  }

  const existingValidId =
    existing && !isBuiltInLetterTemplateKey(existing.id)
      ? sanitizeSharedTemplateDocId(existing.id)
      : '';
  const requestedValidId = requestedId ? sanitizeSharedTemplateDocId(requestedId) : '';
  const docId =
    existingValidId ||
    (requestedValidId && !isBuiltInLetterTemplateKey(requestedValidId)
      ? requestedValidId
      : `LTR_TPL_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);

  const nowIso = new Date().toISOString();
  const cleanActor = (actor || '').trim().slice(0, 160);
  const saved: SavedCustomLetterTemplate = {
    id: docId,
    name: cleanName.slice(0, 100),
    group: cleanGroup,
    description:
      (input.description || '').trim().slice(0, 220) || 'Reusable custom letter template.',
    subject: cleanStrayMarkdownAsterisks(cleanSubject, 'plain').slice(0, 200),
    body: cleanStrayMarkdownAsterisks(input.body, 'body').slice(0, 12000),
    defaultCategory: input.defaultCategory || existing?.defaultCategory || 'Client',
    defaultLetterType: input.defaultLetterType || existing?.defaultLetterType || 'Reminder',
    isCustom: true,
    createdAt: existing?.createdAt || nowIso,
    updatedAt: nowIso,
    createdBy: existing?.createdBy || cleanActor || undefined,
    updatedBy: cleanActor || existing?.updatedBy || undefined,
  };

  const firestoreFields: Record<string, unknown> = {
    group: CUSTOM_LETTER_TEMPLATE_SETTING_GROUP,
    code: docId.slice(0, 64),
    displayName: saved.name.slice(0, 160),
    module: 'Correspondence',
    badgeColor: '#0F766E',
    active: true,
    sortOrder: 0,
    isCustom: true,
    templateGroup: saved.group,
    templateDescription: saved.description,
    templateSubject: saved.subject,
    templateBody: saved.body,
    defaultCategory: saved.defaultCategory,
    defaultLetterType: saved.defaultLetterType,
    templateCreatedAt: saved.createdAt,
    templateUpdatedAt: saved.updatedAt,
    createdBy: saved.createdBy || cleanActor,
    updatedBy: cleanActor || saved.updatedBy || '',
  };

  return { docId, saved, firestoreFields };
}

export function clearLocalCustomLetterTemplates(): void {
  inMemoryCustomTemplatesCache = [];
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(CUSTOM_LETTER_TEMPLATES_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

function persistCustomTemplatesCache(list: SavedCustomLetterTemplate[]): void {
  inMemoryCustomTemplatesCache = list;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(CUSTOM_LETTER_TEMPLATES_STORAGE_KEY, JSON.stringify(list));
    }
  } catch {
    // Keep in-memory cache active even if localStorage quota is constrained
  }
}

export function loadCustomLetterTemplates(): SavedCustomLetterTemplate[] {
  if (inMemoryCustomTemplatesCache) {
    return inMemoryCustomTemplatesCache.map((t) => ({ ...t }));
  }
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return [];
    }
    const raw = window.localStorage.getItem(CUSTOM_LETTER_TEMPLATES_STORAGE_KEY);
    if (!raw) {
      inMemoryCustomTemplatesCache = [];
      return [];
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      inMemoryCustomTemplatesCache = [];
      return [];
    }
    const normalized = parsed
      .map((item) => normalizeSavedCustomTemplate(item as Partial<SavedCustomLetterTemplate>))
      .filter((item): item is SavedCustomLetterTemplate => item !== null)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    inMemoryCustomTemplatesCache = normalized;
    return normalized.map((t) => ({ ...t }));
  } catch {
    return [];
  }
}

export interface SaveCustomLetterTemplateInput {
  id?: string;
  name: string;
  group?: string;
  description?: string;
  subject: string;
  body: string;
  defaultCategory?: CorrespondenceCategory;
  defaultLetterType?: CorrespondenceLetterType;
}

export function saveCustomLetterTemplate(input: SaveCustomLetterTemplateInput): {
  saved: SavedCustomLetterTemplate;
  all: SavedCustomLetterTemplate[];
} {
  const cleanName = input.name.trim();
  const cleanBody = input.body.trim();
  if (!cleanName) {
    throw new Error('Template Name is required.');
  }
  if (!cleanBody) {
    throw new Error('Template Body cannot be empty.');
  }
  const cleanSubject = input.subject.trim() || cleanName.toUpperCase();

  const existingList = loadCustomLetterTemplates();
  const nowIso = new Date().toISOString();

  // Protect built-in standard templates: never allow saving under a built-in key
  const requestedId = (input.id || '').trim();
  const canUpdateExisting =
    Boolean(requestedId) &&
    !isBuiltInLetterTemplateKey(requestedId) &&
    existingList.some((t) => t.id === requestedId);

  const existingRecord = canUpdateExisting
    ? existingList.find((t) => t.id === requestedId) || null
    : null;

  const targetId = existingRecord
    ? existingRecord.id
    : `custom_tpl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  const saved: SavedCustomLetterTemplate = {
    id: targetId,
    name: cleanName.slice(0, 100),
    group: (input.group || '').trim().slice(0, 80) || existingRecord?.group || 'Custom / General',
    description:
      (input.description || '').trim().slice(0, 220) || 'Reusable custom letter template.',
    subject: cleanStrayMarkdownAsterisks(cleanSubject, 'plain').slice(0, 200),
    body: cleanStrayMarkdownAsterisks(input.body, 'body').slice(0, 12000),
    defaultCategory: input.defaultCategory || existingRecord?.defaultCategory || 'Client',
    defaultLetterType: input.defaultLetterType || existingRecord?.defaultLetterType || 'Reminder',
    isCustom: true,
    createdAt: existingRecord?.createdAt || nowIso,
    updatedAt: nowIso,
  };

  const nextList = [saved, ...existingList.filter((t) => t.id !== targetId)];
  persistCustomTemplatesCache(nextList);
  return {
    saved: { ...saved },
    all: nextList.map((t) => ({ ...t })),
  };
}

export function deleteCustomLetterTemplate(id: string): SavedCustomLetterTemplate[] {
  const cleanId = (id || '').trim();
  const existingList = loadCustomLetterTemplates();
  // Protect built-in templates from deletion
  if (!cleanId || isBuiltInLetterTemplateKey(cleanId)) {
    return existingList;
  }
  const nextList = existingList.filter((t) => t.id !== cleanId);
  persistCustomTemplatesCache(nextList);
  return nextList.map((t) => ({ ...t }));
}

export function customTemplateToSpec(tpl: SavedCustomLetterTemplate): LetterTemplateSpec {
  return {
    key: tpl.id,
    name: tpl.name,
    shortLabel: tpl.name.length > 34 ? `${tpl.name.slice(0, 31)}...` : tpl.name,
    group: tpl.group || 'Custom / General',
    description: tpl.description || 'Saved custom template.',
    defaultCategory: tpl.defaultCategory || 'Client',
    defaultLetterType: tpl.defaultLetterType || 'Reminder',
    badgeColor: '#0F766E',
    isCustom: true,
    build: ({
      client,
      job,
      cp204Record,
      priorCp204Record,
      cp204Records,
      ya,
      pic,
      letterDateIso,
      commonRemarks,
    }) => {
      const placeholderValues: LetterPlaceholderValues = {
        client,
        cp204Records,
        cp204Record,
        priorCp204Record,
        fallbackFye: cp204Record?.fye || priorCp204Record?.fye || job?.fye,
        ya,
        letterDateIso,
        pic: pic || job?.taxPic || client?.taxPic || '',
      };

      const recipientName = client
        ? getDefaultRecipientNameForClient(client)
        : 'The Board of Directors\n{{clientName}}';
      const recipientAddress = getClientAddressForLetter(client);
      const subject = cleanStrayMarkdownAsterisks(
        replaceLetterPlaceholdersInText(tpl.subject, placeholderValues),
        'plain'
      );
      let body = cleanStrayMarkdownAsterisks(
        replaceLetterPlaceholdersInText(tpl.body, placeholderValues),
        'body'
      );

      if (commonRemarks?.trim()) {
        const resolvedNote = cleanStrayMarkdownAsterisks(
          replaceLetterPlaceholdersInText(commonRemarks.trim(), placeholderValues),
          'body'
        );
        body = `${body.trimEnd()}\n\nAdditional Note: ${resolvedNote}`;
      }

      return {
        recipientName,
        recipientAddress,
        subject,
        body,
      };
    },
  };
}

export function extractRawTemplateForCloning(builtIn: LetterTemplateSpec): {
  name: string;
  description: string;
  subject: string;
  body: string;
  defaultCategory: CorrespondenceCategory;
  defaultLetterType: CorrespondenceLetterType;
} {
  const sentinelDateIso = '1999-12-31';
  const rendered = builtIn.build({
    client: null,
    job: null,
    cp204Record: null,
    ya: '{{ya}}',
    pic: '{{pic}}',
    letterDateIso: sentinelDateIso,
    referenceNo: '',
  });

  const toReusableTokens = (text: string): string =>
    text
      .replace(/\[Client Name\]/gi, '{{clientName}}')
      .replace(/\[Client ID\]/gi, '{{clientId}}')
      .replace(/\[TIN \/ Tax Ref No\.\]/gi, '{{tin}}')
      .replace(/\[SSM \/ Reg\. No\.\]/gi, '{{companyNo}}')
      .replace(/\[FYE\]/gi, '{{fye}}')
      .replace(/31\/12\/1999/g, '{{date}}');

  return {
    name: `${builtIn.shortLabel || builtIn.name} (Custom)`,
    description: builtIn.description,
    subject: toReusableTokens(rendered.subject),
    body: toReusableTokens(rendered.body),
    defaultCategory: builtIn.defaultCategory,
    defaultLetterType: builtIn.defaultLetterType,
  };
}

export function findLetterTemplateByKey(
  key?: string | null,
  customTemplates?: SavedCustomLetterTemplate[]
): LetterTemplateSpec | undefined {
  if (!key) return undefined;
  const builtIn = LETTER_TEMPLATES.find((t) => t.key === key);
  if (builtIn) return builtIn;
  const pool = customTemplates ?? loadCustomLetterTemplates();
  const matchedCustom = pool.find((t) => t.id === key);
  return matchedCustom ? customTemplateToSpec(matchedCustom) : undefined;
}

export function getLetterTemplateByKey(key?: string | null): LetterTemplateSpec | undefined {
  return findLetterTemplateByKey(key);
}
