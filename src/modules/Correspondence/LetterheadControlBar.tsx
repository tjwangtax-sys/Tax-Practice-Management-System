import React, { useRef, useState } from 'react';
import {
  Building2,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  convertLogoFileToBase64DataUrl,
  FirmLetterheadConfig,
  getEffectiveLetterheadLogoSrc,
  getFirmMonogram,
  isBase64DataImageUrl,
  resetFirmLetterheadConfig,
  saveFirmLetterheadConfig,
} from './letterTemplates';
import { showToast } from '../../lib/toast';

interface LetterheadControlBarProps {
  includeLetterhead: boolean;
  onToggleInclude: (next: boolean) => void;
  config: FirmLetterheadConfig;
  onChangeConfig: (next: FirmLetterheadConfig) => void;
  disabled?: boolean;
}

const MAX_LOGO_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB raw upload; auto-resized to compact PNG/JPEG base64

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
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const logoSrc = getEffectiveLetterheadLogoSrc(config);
  const hasEmbeddedDataLogo = isBase64DataImageUrl(logoSrc);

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
    if (!file.type.startsWith('image/')) {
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
      updateField('uploadedLogoDataUrl', base64DataUrl);
      showToast('Firm logo converted to PDF-ready image for preview and export.', 'success', 2800);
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
      {/* Compact Top Row */}
      <div className="px-3 py-2 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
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
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-medium bg-white border border-slate-200 text-slate-600">
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: config.accentColor || '#790D16' }}
              />
              <span className="font-semibold text-slate-800">{config.firmName}</span>
              {config.department && <span>· {config.department}</span>}
              {hasEmbeddedDataLogo && (
                <span className="text-emerald-700 font-semibold">(Embedded Logo)</span>
              )}
            </span>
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

      {/* Collapsible Firm Letterhead Editor */}
      {expanded && (
        <div className="p-3 border-t border-slate-200 space-y-3 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
            <div className="flex items-center gap-3 min-w-0">
              <div className="h-11 w-28 rounded border border-slate-200 bg-slate-50 flex items-center justify-center p-1 overflow-hidden shrink-0">
                {logoSrc && !logoLoadError ? (
                  <img
                    src={logoSrc}
                    alt={`${config.firmName} Logo`}
                    onError={() => setLogoLoadError(true)}
                    className="max-h-full max-w-full object-contain"
                  />
                ) : (
                  <span
                    className="font-display font-bold text-xs tracking-wider"
                    style={{ color: config.accentColor || '#790D16' }}
                  >
                    {getFirmMonogram(config.firmName)}
                  </span>
                )}
              </div>

              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/svg+xml,image/gif"
                    className="hidden"
                    onChange={(e) => void handleUploadLogo(e)}
                  />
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
                <p className="text-[10px] text-slate-500 leading-snug max-w-md">
                  Uploaded PNG/JPG/WEBP/SVG logos (or pasted data URLs) are embedded directly into exported PDFs. If a remote logo URL blocks browser CORS during PDF export, the PDF gracefully falls back to the firm monogram badge.
                </p>
              </div>
            </div>

            <button
              type="button"
              disabled={disabled}
              onClick={handleResetDefaults}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-600 bg-slate-50 border border-slate-200 rounded hover:bg-slate-100 disabled:opacity-50"
            >
              <RotateCcw className="w-3 h-3" />
              Reset Defaults
            </button>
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
