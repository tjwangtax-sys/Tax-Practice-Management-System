import React from 'react';
import { X } from 'lucide-react';
import {
  ExcelColumnFilterMap,
  ExcelSortDirection,
  ExcelSortState,
  formatExcelValueLabel,
} from './ExcelColumnFilter';

export interface ActiveFilterChip {
  id: string;
  label: string;
  onClear: () => void;
  tone?: 'teal' | 'amber' | 'rose';
}

export interface ActiveFilterChipsBarProps {
  chips: ActiveFilterChip[];
  onClearAll?: () => void;
  label?: string;
  className?: string;
}

const TONE_CLASSES: Record<NonNullable<ActiveFilterChip['tone']>, string> = {
  teal: 'bg-white border-teal-300 text-teal-800 hover:bg-teal-100',
  amber: 'bg-white border-amber-300 text-amber-800 hover:bg-amber-100',
  rose: 'bg-white border-rose-300 text-rose-700 hover:bg-rose-100',
};

/**
 * Converts active Excel column filters (and optional active column sort) into
 * dismissible ActiveFilterChip entries using the module's column label definitions.
 */
export function buildExcelColumnFilterChips(
  columnFilters: ExcelColumnFilterMap,
  setColumnFilter: (key: string, next: string[] | undefined) => void,
  columns: ReadonlyArray<{ key: string; label: string }>,
  sortState?: ExcelSortState | null,
  setColumnSort?: (key: string, direction: ExcelSortDirection) => void
): ActiveFilterChip[] {
  const labelMap = new Map(columns.map((c) => [c.key, c.label]));
  const chips: ActiveFilterChip[] = [];

  for (const [colKey, vals] of Object.entries(columnFilters)) {
    if (vals === undefined) continue;
    const colLabel = labelMap.get(colKey) || colKey;
    let valueSummary: string;
    if (vals.length === 0) {
      valueSummary = 'None';
    } else if (vals.length === 1) {
      valueSummary = formatExcelValueLabel(vals[0]);
    } else if (vals.length === 2) {
      const joined = vals.map(formatExcelValueLabel).join(', ');
      valueSummary = joined.length <= 36 ? joined : `${vals.length} selected`;
    } else {
      valueSummary = `${vals.length} selected`;
    }
    chips.push({
      id: `col:${colKey}`,
      label: `${colLabel}: ${valueSummary}`,
      onClear: () => setColumnFilter(colKey, undefined),
    });
  }

  if (sortState && setColumnSort) {
    const colLabel = labelMap.get(sortState.key) || sortState.key;
    chips.push({
      id: `sort:${sortState.key}:${sortState.direction}`,
      label: `Sort: ${colLabel} (${sortState.direction === 'asc' ? 'Asc' : 'Desc'})`,
      onClear: () => setColumnSort(sortState.key, sortState.direction),
    });
  }

  return chips;
}

/**
 * Compact green/teal-tinted bar rendering all active search, dropdown, preset,
 * and column filters as dismissible pill chips above a register table.
 */
export const ActiveFilterChipsBar: React.FC<ActiveFilterChipsBarProps> = ({
  chips,
  onClearAll,
  label = 'Active Filters:',
  className = '',
}) => {
  if (chips.length === 0) return null;

  return (
    <div
      className={`flex flex-wrap items-center gap-1.5 px-3 py-2 bg-teal-50/70 border border-teal-200 rounded-lg text-xs no-print ${className}`.trim()}
    >
      <span className="text-[11px] font-semibold text-teal-900 mr-1 whitespace-nowrap">
        {label}
      </span>
      {chips.map((chip) => {
        const toneCls = TONE_CLASSES[chip.tone || 'teal'];
        return (
          <button
            key={chip.id}
            type="button"
            onClick={chip.onClear}
            title={`Clear filter: ${chip.label}`}
            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-[11px] font-medium transition-colors max-w-[280px] ${toneCls}`}
          >
            <span className="truncate">{chip.label}</span>
            <X className="w-3 h-3 shrink-0 opacity-80" />
          </button>
        );
      })}
      {onClearAll && (
        <button
          type="button"
          onClick={onClearAll}
          className="ml-auto text-[11px] font-semibold text-teal-800 hover:text-teal-950 underline underline-offset-2 whitespace-nowrap px-1"
        >
          Clear All
        </button>
      )}
    </div>
  );
};
