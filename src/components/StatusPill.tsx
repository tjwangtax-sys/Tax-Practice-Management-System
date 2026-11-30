import React from 'react';
import { useData } from '../context/DataContext';
import { useTheme } from '../context/ThemeContext';
import { normalizeSettingGroup } from '../lib/settingsDropdown';

interface StatusPillProps {
  group: string;
  value: string | undefined | null;
  customColor?: string;
}

function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return null;
  const num = parseInt(clean, 16);
  if (Number.isNaN(num)) return null;
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

/** Lightens an RGB color toward white so dark/saturated badge colors stay crisp on dark slate backgrounds. */
function lightenForDarkMode(rgb: { r: number; g: number; b: number }): string {
  const mix = (c: number) => Math.round(c + (255 - c) * 0.48);
  return `rgb(${mix(rgb.r)}, ${mix(rgb.g)}, ${mix(rgb.b)})`;
}

export const StatusPill: React.FC<StatusPillProps> = ({ group, value, customColor }) => {
  const { resolveSettingBadge } = useData();
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const resolved = customColor
    ? { label: value || '—', color: customColor }
    : resolveSettingBadge(group, value);

  if (!value) {
    return <span className="text-slate-400 text-xs">—</span>;
  }

  const normalized = value.trim().toLowerCase();

  // Explicit corporate workflow styling: Pending MITRS (light-blue), SME Exempted (soft green/teal), & Completed (bright yellow)
  if (!customColor && normalized === 'pending mitrs') {
    return (
      <span
        className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold leading-tight whitespace-nowrap"
        style={
          isDark
            ? {
                backgroundColor: 'rgba(14, 165, 233, 0.2)',
                borderColor: 'rgba(56, 189, 248, 0.45)',
                borderWidth: '1px',
                color: '#7dd3fc',
              }
            : {
                backgroundColor: '#e0f2fe',
                borderColor: '#bae6fd',
                borderWidth: '1px',
                color: '#0369a1',
              }
        }
      >
        {resolved.label || 'Pending MITRS'}
      </span>
    );
  }

  if (
    !customColor &&
    (normalized === 'sme exempted' ||
      normalized === 'sme exempt' ||
      normalized === 'sme 2-yr exempt')
  ) {
    return (
      <span
        className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold leading-tight whitespace-nowrap"
        style={
          isDark
            ? {
                backgroundColor: 'rgba(16, 185, 129, 0.2)',
                borderColor: 'rgba(52, 211, 153, 0.45)',
                borderWidth: '1px',
                color: '#6ee7b7',
              }
            : {
                backgroundColor: '#ecfdf5',
                borderColor: '#a7f3d0',
                borderWidth: '1px',
                color: '#047857',
              }
        }
      >
        {resolved.label || value}
      </span>
    );
  }

  const normalizedGroup = normalizeSettingGroup(group);

  if (
    !customColor &&
    normalized === 'completed' &&
    (normalizedGroup === 'JOB STATUS' ||
      normalizedGroup === 'CORP STATUS' ||
      normalizedGroup === 'INDIV STATUS' ||
      normalizedGroup === 'FORM E STATUS' ||
      normalizedGroup === 'CP204 STATUS' ||
      normalizedGroup === 'CP204 SUBMISSION STATUS' ||
      normalizedGroup === 'CP204A REVISIONS SUBMISSION STATUS')
  ) {
    return (
      <span
        className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold leading-tight whitespace-nowrap"
        style={
          isDark
            ? {
                backgroundColor: 'rgba(234, 179, 8, 0.22)',
                borderColor: 'rgba(250, 204, 21, 0.5)',
                borderWidth: '1px',
                color: '#fde047',
              }
            : {
                backgroundColor: '#fef08a',
                borderColor: '#ca8a04',
                borderWidth: '1px',
                color: '#a16207',
              }
        }
      >
        {resolved.label || 'Completed'}
      </span>
    );
  }

  const rgb = hexToRgb(resolved.color) ?? { r: 71, g: 85, b: 105 };
  const bg = isDark
    ? `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.22)`
    : `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.11)`;
  const border = isDark
    ? `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.45)`
    : `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.30)`;
  const textColor = isDark ? lightenForDarkMode(rgb) : resolved.color;

  return (
    <span
      className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold leading-tight whitespace-nowrap"
      style={{
        backgroundColor: bg,
        borderColor: border,
        borderWidth: '1px',
        color: textColor,
      }}
    >
      {resolved.label}
    </span>
  );
};
