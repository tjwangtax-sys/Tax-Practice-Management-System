import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  clampLetterheadLogoHeightPx,
  computeLetterheadLogoDimensionsPx,
  convertLogoFileToBase64DataUrl,
  FirmLetterheadConfig,
  getEffectiveLetterheadLogoSrc,
  getFirmMonogram,
  isBase64DataImageUrl,
  LETTERHEAD_LOGO_SIZE_PRESETS,
  loadFirmLetterheadConfig,
  MAX_LETTERHEAD_LOGO_HEIGHT_PX,
  MAX_LETTERHEAD_LOGO_WIDTH_PX,
  MIN_LETTERHEAD_LOGO_HEIGHT_PX,
  resetFirmLetterheadConfig,
  saveFirmLetterheadConfig,
} from './letterTemplates';
import { resolveLogoAssetForPdf } from '../../lib/exportUtils';
import { showToast } from '../../lib/toast';

export interface LetterheadLogoImageProps {
  src: string;
  alt: string;
  firmName: string;
  accentColor?: string;
  targetHeightPx?: number;
  maxWidthPx?: number;
  loadError: boolean;
  onError: () => void;
}

/**
 * Renders the right-aligned letterhead logo at the exact user-selected height,
 * computing width proportionally from the image's natural aspect ratio (up to
 * maxWidthPx, default 320px) so wide horizontal logos scale cleanly without
 * flex or container clamping.
 */
export const LetterheadLogoImage: React.FC<LetterheadLogoImageProps> = ({
  src,
  alt,
  firmName,
  accentColor,
  targetHeightPx,
  maxWidthPx = MAX_LETTERHEAD_LOGO_WIDTH_PX,
  loadError,
  onError,
}) => {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);

  useEffect(() => {
    setNaturalSize(null);
    const el = imgRef.current;
    if (el && el.complete && el.naturalWidth > 0 && el.naturalHeight > 0) {
      setNaturalSize({ w: el.naturalWidth, h: el.naturalHeight });
    }
  }, [src]);

  const clampedH = clampLetterheadLogoHeightPx(targetHeightPx);
  const dims = computeLetterheadLogoDimensionsPx(
    clampedH,
    naturalSize?.w,
    naturalSize?.h,
    maxWidthPx
  );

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
      ref={imgRef}
      src={src}
      alt={alt}
      onLoad={(e) => {
        const el = e.currentTarget;
        if (el.naturalWidth > 0 && el.naturalHeight > 0) {
          setNaturalSize({ w: el.naturalWidth, h: el.naturalHeight });
        }
      }}
      onError={onError}
      style={{
        height: `${dims.heightPx}px`,
        width: dims.widthPx ? `${dims.widthPx}px` : 'auto',
        minHeight: `${dims.heightPx}px`,
        maxHeight: 'none',
        maxWidth: `${maxWidthPx}px`,
        objectFit: 'contain',
        objectPosition: 'right center',
        display: 'block',
        flexShrink: 0,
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

const MAX_LOGO_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB raw upload; auto-resized to compact PNG/JPEG base64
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
  const [expanded, setExpanded] = useState(false);
  const [logoLoadError, setLogoLoadError] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [remoteCorsStatus, setRemoteCorsStatus] = useState<'idle' | 'ok' | 'blocked'>('idle');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const logoSrc = getEffectiveLetterheadLogoSrc(config);
  const hasEmbeddedDataLogo = isBase64DataImageUrl(logoSrc);
  const logoHeightPx = clampLetterheadLogoHeightPx(config.logoHeightPx);
  const [sizeInput, setSizeInput] = useState<string>(String(logoHeightPx));

  useEffect(() => {
    setSizeInput(String(logoHeightPx));
  }, [logoHeightPx]);

  // Silently check whether a remote logo URL can be converted to base64 for PDF embedding.
  // If CORS blocks canvas/fetch, display a clear 1-click prompt to upload a local PNG/JPG.
  useEffect(() => {
    if (!includeLetterhead || !logoSrc || hasEmbeddedDataLogo) {
      setRemoteCorsStatus('idle');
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

  const updateField = <K extends keyof FirmLetterheadConfig>(
    key: K,
    value: FirmLetterheadConfig[K]
  ) => {
    if (key === 'logoUrl' || key === 'uploadedLogoDataUrl') {
      setLogoLoadError(false);
    }
    const next: FirmLetterheadConfig = { ...config, [key]: value };
    saveFirmLetterheadConfig(next);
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
      const latestBase = { ...loadFirmLetterheadConfig(), ...config };
      const next: FirmLetterheadConfig = {
        ...latestBase,
        uploadedLogoDataUrl: base64DataUrl,
      };
      setLogoLoadError(false);
      saveFirmLetterheadConfig(next);
      onChangeConfig(next);
      // Warm PDF logo asset cache immediately so export draws the real logo with zero delay
      void resolveLogoAssetForPdf(base64DataUrl);
      showToast('Firm logo saved and ready to embed directly in exported PDFs.', 'success', 2800);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Could not load the selected logo image.',
        'error',
        3200
      );
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleResetDefaults = () => {
    setLogoLoadError(false);
    const fresh = resetFirmLetterheadConfig();
    onChangeConfig(fresh);
    showToast('Firm letterhead reset to WANG & PARTNERS PLT defaults.', 'info', 2200);
  };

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
            </>
          ) : (
            <span className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded">
              Pre-printed paper mode — header &amp; firm footer omitted
            </span>
          )}
        </div>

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
              className="bg-white rounded border border-slate-200 px-4 py-3 flex items-center justify-between gap-4 overflow-x-auto"
              style={{ borderBottom: `2px solid ${config.accentColor || '#790D16'}` }}
            >
              <div className="min-w-[180px] flex-1 text-left space-y-0.5">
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
                {(config.email?.trim() || config.website?.trim()) && (
                  <div className="text-[10px] text-slate-500">
                    {[config.email?.trim(), config.website?.trim()].filter(Boolean).join(' · ')}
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
                    disabled={disabled || uploadingLogo}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded hover:bg-teal-100 disabled:opacity-50"
                  >
                    <Upload className="w-3 h-3" />
                    {uploadingLogo ? 'Processing Logo...' : 'Upload Logo Image'}
                  </button>
                  {config.uploadedLogoDataUrl && (
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => updateField('uploadedLogoDataUrl', '')}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded hover:bg-rose-100 disabled:opacity-50"
                    >
                      <Trash2 className="w-3 h-3" />
                      Use URL Instead
                    </button>
                  )}
                </div>
                <p className="text-[10px] text-slate-500 leading-snug max-w-xl">
                  Uploaded PNG/JPG/WEBP/SVG logos (or pasted data URLs) are converted to base64 and embedded directly into exported PDFs. Remote logo URLs blocked by browser CORS fall back to the firm monogram badge unless a local PNG/JPG is uploaded here.
                </p>
              </div>

              <button
                type="button"
                disabled={disabled}
                onClick={handleResetDefaults}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-600 bg-white border border-slate-200 rounded hover:bg-slate-100 disabled:opacity-50"
              >
                <RotateCcw className="w-3 h-3" />
                Reset Defaults
              </button>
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
              <label className={labelCls}>Department / Subtitle (Optional)</label>
              <input
                disabled={disabled}
                maxLength={80}
                value={config.department}
                onChange={(e) => updateField('department', e.target.value)}
                placeholder="Optional"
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
