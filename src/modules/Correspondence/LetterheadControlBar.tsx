import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  areFirmLetterheadsEqual,
  clampLetterheadLogoHeightPx,
  convertLogoFileToBase64DataUrl,
  DEFAULT_FIRM_LETTERHEAD,
  FirmLetterheadConfig,
  getEffectiveLetterheadLogoSrc,
  getFirmMonogram,
  isBase64DataImageUrl,
  LETTERHEAD_LOGO_SIZE_PRESETS,
  MAX_LETTERHEAD_LOGO_HEIGHT_PX,
  MIN_LETTERHEAD_LOGO_HEIGHT_PX,
  sanitizeLetterheadWebsite,
} from './letterTemplates';
import { useData } from '../../context/DataContext';
import { resolveLogoAssetForPdf } from '../../lib/exportUtils';
import { showToast } from '../../lib/toast';

export interface LetterheadLogoImageProps {
  src: string;
  alt: string;
  firmName: string;
  accentColor?: string;
  targetHeightPx?: number;
  loadError: boolean;
  onError: () => void;
}

/**
 * Renders the right-aligned letterhead logo directly at the selected logoHeightPx
 * with proportional auto width and no fixed container/width clamping.
 */
export const LetterheadLogoImage: React.FC<LetterheadLogoImageProps> = ({
  src,
  alt,
  firmName,
  accentColor,
  targetHeightPx,
  loadError,
  onError,
}) => {
  const clampedH = clampLetterheadLogoHeightPx(targetHeightPx);

  if (!src || loadError) {
    return (
      <span
        className="inline-flex items-center justify-center px-3.5 rounded font-display font-bold text-white tracking-wider shrink-0"
        style={{
          backgroundColor: accentColor || '#790D16',
          height: `${clampedH}px`,
          minWidth: `${Math.round(clampedH * 1.45)}px`,
          fontSize: `${Math.round(Math.max(11, clampedH * 0.28))}px`,
        }}
      >
        {getFirmMonogram(firmName)}
      </span>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      onError={onError}
      className="shrink-0 block"
      style={{
        height: `${clampedH}px`,
        width: 'auto',
        maxWidth: 'none',
        maxHeight: 'none',
      }}
    />
  );
};

interface LetterheadControlBarProps {
  includeLetterhead: boolean;
  onToggleInclude: (next: boolean) => void;
  config: FirmLetterheadConfig;
  onChangeConfig: (next: FirmLetterheadConfig) => void;
  disabled?: boolean;
}

const MAX_LOGO_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB raw upload; auto-resized & compressed under ~200 KB
const IMAGE_EXT_REGEX = /\.(png|jpe?g|webp|svg|gif)$/i;

const inputCls =
  'w-full px-2 py-1 text-[11px] bg-white border border-slate-200 rounded focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700 disabled:bg-slate-50';
const labelCls = 'block text-[10px] font-medium text-slate-500 mb-0.5';

export const LetterheadControlBar: React.FC<LetterheadControlBarProps> = ({
  includeLetterhead,
  onToggleInclude,
  config,
  onChangeConfig,
  disabled = false,
}) => {
  const {
    firmLetterhead,
    canManageFirmLetterhead,
    saveSharedFirmLetterhead,
    resetSharedFirmLetterhead,
  } = useData();
  const [expanded, setExpanded] = useState(false);
  const [logoLoadError, setLogoLoadError] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [savingShared, setSavingShared] = useState(false);
  const [remoteCorsStatus, setRemoteCorsStatus] = useState<'idle' | 'ok' | 'blocked'>('idle');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const latestConfigRef = useRef<FirmLetterheadConfig>(config);

  latestConfigRef.current = config;

  const logoSrc = getEffectiveLetterheadLogoSrc(config);
  const hasEmbeddedDataLogo = isBase64DataImageUrl(logoSrc);
  const logoHeightPx = clampLetterheadLogoHeightPx(config.logoHeightPx);
  const [sizeInput, setSizeInput] = useState<string>(String(logoHeightPx));

  useEffect(() => {
    setSizeInput(String(logoHeightPx));
  }, [logoHeightPx]);

  useEffect(() => {
    setLogoLoadError(false);
  }, [logoSrc]);

  // Warm embedded base64 logo PDF cache immediately; for remote URLs check CORS accessibility
  useEffect(() => {
    if (!includeLetterhead || !logoSrc) {
      setRemoteCorsStatus('idle');
      return;
    }
    if (hasEmbeddedDataLogo) {
      setRemoteCorsStatus('idle');
      void resolveLogoAssetForPdf(logoSrc);
      return;
    }
    let cancelled = false;
    void resolveLogoAssetForPdf(logoSrc).then((asset) => {
      if (cancelled) return;
      setRemoteCorsStatus(asset ? 'ok' : 'blocked');
    });
    return () => {
      cancelled = true;
    };
  }, [includeLetterhead, logoSrc, hasEmbeddedDataLogo]);

  const buildCommitConfig = (override?: Partial<FirmLetterheadConfig>): FirmLetterheadConfig => {
    const parsedSize = Number(sizeInput.trim());
    const resolvedSizePx =
      sizeInput.trim() !== '' && Number.isFinite(parsedSize)
        ? clampLetterheadLogoHeightPx(parsedSize)
        : clampLetterheadLogoHeightPx(latestConfigRef.current.logoHeightPx);
    return {
      ...latestConfigRef.current,
      logoHeightPx: resolvedSizePx,
      ...override,
    };
  };

  const hasUnsavedChanges = useMemo(() => {
    const parsedSize = Number(sizeInput.trim());
    const resolvedSizePx =
      sizeInput.trim() !== '' && Number.isFinite(parsedSize)
        ? clampLetterheadLogoHeightPx(parsedSize)
        : logoHeightPx;
    return !areFirmLetterheadsEqual({ ...config, logoHeightPx: resolvedSizePx }, firmLetterhead);
  }, [config, sizeInput, logoHeightPx, firmLetterhead]);

  const persistSharedConfig = async (
    next: FirmLetterheadConfig,
    toastSuccessMessage: string
  ) => {
    if (!canManageFirmLetterhead) {
      showToast(
        'Only Admin or Manager-HOD users can save shared firm letterhead settings.',
        'warning',
        3200
      );
      return;
    }
    setSavingShared(true);
    try {
      const saved = await saveSharedFirmLetterhead(next);
      latestConfigRef.current = saved;
      setSizeInput(String(clampLetterheadLogoHeightPx(saved.logoHeightPx)));
      onChangeConfig(saved);
      showToast(toastSuccessMessage, 'success', 3000);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Could not save shared firm letterhead settings.',
        'error',
        4200
      );
    } finally {
      setSavingShared(false);
    }
  };

  const updateField = <K extends keyof FirmLetterheadConfig>(
    key: K,
    value: FirmLetterheadConfig[K]
  ) => {
    if (key === 'logoUrl' || key === 'uploadedLogoDataUrl') {
      setLogoLoadError(false);
    }
    const next: FirmLetterheadConfig = { ...latestConfigRef.current, [key]: value };
    latestConfigRef.current = next;
    onChangeConfig(next);
  };

  const handleUploadLogo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const isImageFile =
      (file.type && file.type.startsWith('image/')) || IMAGE_EXT_REGEX.test(file.name || '');
    if (!isImageFile) {
      showToast('Please select a PNG, JPG, WEBP, or SVG image file.', 'warning', 3000);
      return;
    }
    if (file.size > MAX_LOGO_UPLOAD_BYTES) {
      showToast('Logo image must be 5 MB or smaller.', 'warning', 3200);
      return;
    }
    setUploadingLogo(true);
    try {
      const base64DataUrl = await convertLogoFileToBase64DataUrl(file);
      const sizeKb = Math.max(1, Math.round(base64DataUrl.length / 1024));
      const next = buildCommitConfig({ uploadedLogoDataUrl: base64DataUrl });
      latestConfigRef.current = next;
      setLogoLoadError(false);
      onChangeConfig(next);
      // Warm PDF logo asset cache immediately so export draws the real logo with zero delay
      void resolveLogoAssetForPdf(base64DataUrl);
      if (canManageFirmLetterhead) {
        await persistSharedConfig(
          next,
          `Firm logo optimized (${sizeKb} KB) and saved for all users.`
        );
      } else {
        showToast(
          `Logo embedded (${sizeKb} KB) for this letter (Admin / Manager-HOD can save it firm-wide).`,
          'success',
          3400
        );
      }
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Could not load or compress the selected logo image.',
        'error',
        4200
      );
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleResetDefaults = async () => {
    setLogoLoadError(false);
    if (canManageFirmLetterhead) {
      setSavingShared(true);
      try {
        const fresh = await resetSharedFirmLetterhead();
        latestConfigRef.current = fresh;
        setSizeInput(String(clampLetterheadLogoHeightPx(fresh.logoHeightPx)));
        onChangeConfig(fresh);
        showToast('Shared firm letterhead reset to WANG & PARTNERS PLT defaults.', 'success', 2800);
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : 'Could not reset shared letterhead.',
          'error',
          3800
        );
      } finally {
        setSavingShared(false);
      }
    } else {
      const fresh = { ...DEFAULT_FIRM_LETTERHEAD };
      latestConfigRef.current = fresh;
      setSizeInput(String(clampLetterheadLogoHeightPx(fresh.logoHeightPx)));
      onChangeConfig(fresh);
      showToast('Letterhead preview reset to WANG & PARTNERS PLT defaults.', 'info', 2400);
    }
  };

  const previewWebsite = sanitizeLetterheadWebsite(config.website);
  const previewEmail = (config.email || '').trim().replace(/^(?:e|email)\s*:\s*/i, '').trim();

  return (
    <div className="border border-slate-200 rounded-lg bg-white overflow-hidden">
      {/* Keep file input mounted at all times so 1-click Upload Logo works even when collapsed */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/svg+xml,image/gif"
        className="hidden"
        onChange={(e) => void handleUploadLogo(e)}
      />

      {/* Compact Top Row */}
      <div className="px-3 py-2 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer select-none">
            <input
              type="checkbox"
              disabled={disabled}
              checked={includeLetterhead}
              onChange={(e) => onToggleInclude(e.target.checked)}
              className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
            />
            <span>Include Letterhead</span>
          </label>

          {includeLetterhead ? (
            <>
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-medium bg-white border border-slate-200 text-slate-600">
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: config.accentColor || '#790D16' }}
                />
                <span className="font-semibold text-slate-800">{config.firmName}</span>
                {config.department && <span>· {config.department}</span>}
              </span>

              {hasEmbeddedDataLogo || remoteCorsStatus === 'ok' ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                  <CheckCircle2 className="w-3 h-3" />
                  PDF Logo Ready
                </span>
              ) : remoteCorsStatus === 'blocked' ? (
                <button
                  type="button"
                  disabled={disabled || uploadingLogo}
                  onClick={() => fileInputRef.current?.click()}
                  title="Remote logo URL is blocked by browser CORS during PDF export. Click to upload a local PNG/JPG logo once so it embeds directly into PDFs."
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-300 hover:bg-amber-100 disabled:opacity-50"
                >
                  <AlertTriangle className="w-3 h-3 shrink-0" />
                  {uploadingLogo ? 'Processing...' : 'Remote Logo Blocked for PDF — Upload PNG/JPG'}
                </button>
              ) : null}

              {canManageFirmLetterhead && hasUnsavedChanges && (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                  Unsaved changes
                </span>
              )}
            </>
          ) : (
            <span className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded">
              Pre-printed paper mode — header &amp; firm footer omitted
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {includeLetterhead && canManageFirmLetterhead && hasUnsavedChanges && !expanded && (
            <button
              type="button"
              disabled={disabled || savingShared || uploadingLogo}
              onClick={() =>
                void persistSharedConfig(
                  buildCommitConfig(),
                  'Firm letterhead settings saved for all users.'
                )
              }
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-teal-700 border border-teal-700 rounded hover:bg-teal-800 disabled:opacity-50"
            >
              <Save className="w-3 h-3" />
              {savingShared ? 'Saving...' : 'Save for All Users'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 bg-white border border-slate-200 rounded hover:bg-slate-50"
          >
            <Building2 className="w-3 h-3 text-slate-500" />
            <span>Letterhead Settings</span>
            {expanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          </button>
        </div>
      </div>

      {/* Compact Logo Size Control (always accessible when letterhead is enabled) */}
      {includeLetterhead && (
        <div className="px-3 py-1.5 border-t border-slate-200/80 bg-white flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold text-slate-600">Logo Size</span>
            <div className="inline-flex rounded border border-slate-200 bg-slate-50 p-0.5">
              {LETTERHEAD_LOGO_SIZE_PRESETS.map((preset) => {
                const isActive = logoHeightPx === preset.px;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    disabled={disabled}
                    onClick={() => updateField('logoHeightPx', preset.px)}
                    className={`px-2 py-0.5 text-[10.5px] font-medium rounded transition-colors disabled:opacity-50 ${
                      isActive
                        ? 'bg-teal-700 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-white'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-2 flex-1 min-w-[180px] max-w-[300px]">
            <input
              type="range"
              aria-label="Logo Height Slider"
              disabled={disabled}
              min={MIN_LETTERHEAD_LOGO_HEIGHT_PX}
              max={MAX_LETTERHEAD_LOGO_HEIGHT_PX}
              step={1}
              value={logoHeightPx}
              onChange={(e) =>
                updateField('logoHeightPx', clampLetterheadLogoHeightPx(Number(e.target.value)))
              }
              className="flex-1 h-1.5 accent-teal-700 cursor-pointer disabled:opacity-50"
            />
            <div className="inline-flex items-center border border-slate-200 rounded bg-white overflow-hidden">
              <input
                type="number"
                aria-label="Logo Height in Pixels"
                disabled={disabled}
                min={MIN_LETTERHEAD_LOGO_HEIGHT_PX}
                max={MAX_LETTERHEAD_LOGO_HEIGHT_PX}
                step={1}
                value={sizeInput}
                onChange={(e) => {
                  const raw = e.target.value;
                  setSizeInput(raw);
                  const num = Number(raw);
                  if (
                    raw.trim() !== '' &&
                    Number.isFinite(num) &&
                    num >= MIN_LETTERHEAD_LOGO_HEIGHT_PX &&
                    num <= MAX_LETTERHEAD_LOGO_HEIGHT_PX
                  ) {
                    updateField('logoHeightPx', Math.round(num));
                  }
                }}
                onBlur={() => {
                  const num = Number(sizeInput);
                  const clamped = clampLetterheadLogoHeightPx(
                    sizeInput.trim() === '' || Number.isNaN(num) ? logoHeightPx : num
                  );
                  setSizeInput(String(clamped));
                  if (clamped !== logoHeightPx) {
                    updateField('logoHeightPx', clamped);
                  }
                }}
                className="w-12 px-1.5 py-0.5 text-[11px] font-mono text-right text-slate-800 focus:outline-none disabled:bg-slate-50"
              />
              <span className="px-1.5 py-0.5 text-[10px] font-mono text-slate-500 bg-slate-50 border-l border-slate-200">
                px
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Collapsible Firm Letterhead Editor */}
      {expanded && (
        <div className="p-3 border-t border-slate-200 space-y-3 bg-white">
          {/* Live Left-Text / Right-Logo Letterhead Preview */}
          <div className="rounded-md border border-slate-200 bg-slate-50/60 p-3 space-y-2.5">
            <div
              className="bg-white rounded border border-slate-200 px-4 py-3 flex items-center justify-between gap-4"
              style={{ borderBottom: `2px solid ${config.accentColor || '#790D16'}` }}
            >
              <div className="min-w-0 flex-1 text-left space-y-0.5">
                <div
                  className="font-display font-bold text-sm tracking-tight"
                  style={{ color: config.accentColor || '#790D16' }}
                >
                  {config.firmName || 'WANG & PARTNERS PLT'}
                </div>
                {config.department?.trim() && (
                  <div className="text-[11px] font-semibold text-slate-800">
                    {config.department}
                  </div>
                )}
                {config.tagline?.trim() && (
                  <div className="text-[10px] text-slate-500">{config.tagline}</div>
                )}
                {config.address?.trim() && (
                  <div className="text-[10px] text-slate-500">{config.address}</div>
                )}
                {(config.phone?.trim() || config.whatsapp?.trim()) && (
                  <div className="text-[10px] text-slate-500">
                    {[
                      config.phone?.trim() ? `Tel: ${config.phone.trim()}` : '',
                      config.whatsapp?.trim() ? `WhatsApp: ${config.whatsapp.trim()}` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                )}
                {(previewEmail || previewWebsite) && (
                  <div className="text-[10px] text-slate-500">
                    {[previewEmail, previewWebsite].filter(Boolean).join(' · ')}
                  </div>
                )}
              </div>

              <div className="shrink-0 flex items-center justify-end">
                <LetterheadLogoImage
                  src={logoSrc}
                  alt={`${config.firmName} Logo`}
                  firmName={config.firmName}
                  accentColor={config.accentColor}
                  targetHeightPx={logoHeightPx}
                  loadError={logoLoadError}
                  onError={() => setLogoLoadError(true)}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={disabled || uploadingLogo || savingShared}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded hover:bg-teal-100 disabled:opacity-50"
                  >
                    <Upload className="w-3 h-3" />
                    {uploadingLogo ? 'Optimizing Logo...' : 'Upload Logo Image'}
                  </button>
                  {config.uploadedLogoDataUrl && (
                    <button
                      type="button"
                      disabled={disabled || savingShared}
                      onClick={() => updateField('uploadedLogoDataUrl', '')}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded hover:bg-rose-100 disabled:opacity-50"
                    >
                      <Trash2 className="w-3 h-3" />
                      Use URL Instead
                    </button>
                  )}
                </div>
                <p className="text-[10px] text-slate-500 leading-snug max-w-xl">
                  {canManageFirmLetterhead
                    ? 'Uploaded logos are auto-compressed under 200 KB. Click "Save for All Users" to persist letterhead details & logo size to shared firm settings for every logged-in user.'
                    : 'Shared firm letterhead settings are managed by Admin / Manager-HOD. Any adjustments here apply to your current letter only.'}
                </p>
              </div>

              <div className="flex items-center gap-1.5">
                {canManageFirmLetterhead && (
                  <button
                    type="button"
                    disabled={disabled || savingShared || uploadingLogo}
                    onClick={() =>
                      void persistSharedConfig(
                        buildCommitConfig(),
                        'Firm letterhead settings saved for all users.'
                      )
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-teal-700 border border-teal-700 rounded hover:bg-teal-800 disabled:opacity-50"
                  >
                    <Save className="w-3 h-3" />
                    {savingShared ? 'Saving...' : 'Save for All Users'}
                  </button>
                )}
                <button
                  type="button"
                  disabled={disabled || savingShared || uploadingLogo}
                  onClick={() => void handleResetDefaults()}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-600 bg-white border border-slate-200 rounded hover:bg-slate-100 disabled:opacity-50"
                >
                  <RotateCcw className="w-3 h-3" />
                  Reset Defaults
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5">
            <div className="lg:col-span-4">
              <label className={labelCls}>Firm Name</label>
              <input
                disabled={disabled}
                maxLength={80}
                value={config.firmName}
                onChange={(e) => updateField('firmName', e.target.value)}
                className={inputCls}
              />
            </div>
            <div className="lg:col-span-3">
              <label className={labelCls}>Company No. / Subtitle</label>
              <input
                disabled={disabled}
                maxLength={80}
                value={config.department}
                onChange={(e) => updateField('department', e.target.value)}
                placeholder="Company No: 202106000027 (LLP0029631-LCA)"
                className={inputCls}
              />
            </div>
            <div className="lg:col-span-3">
              <label className={labelCls}>Logo Image URL (or Data URL)</label>
              <input
                disabled={disabled}
                value={config.logoUrl}
                onChange={(e) => updateField('logoUrl', e.target.value)}
                placeholder="https://... or data:image/..."
                className={`${inputCls} font-mono`}
              />
            </div>
            <div className="lg:col-span-2">
              <label className={labelCls}>Accent Color</label>
              <div className="flex items-center gap-1.5">
                <input
                  type="color"
                  disabled={disabled}
                  value={config.accentColor || '#790D16'}
                  onChange={(e) => updateField('accentColor', e.target.value.toUpperCase())}
                  className="h-6 w-7 rounded border border-slate-200 cursor-pointer p-0.5 bg-white shrink-0"
                />
                <input
                  disabled={disabled}
                  maxLength={7}
                  value={config.accentColor}
                  onChange={(e) => updateField('accentColor', e.target.value)}
                  className={`${inputCls} font-mono uppercase`}
                />
              </div>
            </div>

            <div className="lg:col-span-6">
              <label className={labelCls}>Office Address (Johor Bahru)</label>
              <input
                disabled={disabled}
                maxLength={240}
                value={config.address}
                onChange={(e) => updateField('address', e.target.value)}
                placeholder="No 24, Jalan Sulam, Taman Sentosa, 80150 Johor Bahru, Johor."
                className={inputCls}
              />
            </div>
            <div className="lg:col-span-3">
              <label className={labelCls}>Office Phone (Optional)</label>
              <input
                disabled={disabled}
                maxLength={60}
                value={config.phone}
                onChange={(e) => updateField('phone', e.target.value)}
                placeholder="e.g. +607-XXX XXXX"
                className={inputCls}
              />
            </div>
            <div className="lg:col-span-3">
              <label className={labelCls}>WhatsApp</label>
              <input
                disabled={disabled}
                maxLength={60}
                value={config.whatsapp}
                onChange={(e) => updateField('whatsapp', e.target.value)}
                placeholder="+6010-941 3963"
                className={inputCls}
              />
            </div>

            <div className="lg:col-span-4">
              <label className={labelCls}>Email</label>
              <input
                disabled={disabled}
                maxLength={100}
                value={config.email}
                onChange={(e) => updateField('email', e.target.value)}
                className={inputCls}
              />
            </div>
            <div className="lg:col-span-4">
              <label className={labelCls}>Website</label>
              <input
                disabled={disabled}
                maxLength={100}
                value={config.website}
                onChange={(e) => updateField('website', e.target.value)}
                placeholder="www.tjwang.com.my"
                className={inputCls}
              />
            </div>
            <div className="lg:col-span-4">
              <label className={labelCls}>Tagline (Optional)</label>
              <input
                disabled={disabled}
                maxLength={120}
                value={config.tagline}
                onChange={(e) => updateField('tagline', e.target.value)}
                className={inputCls}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
