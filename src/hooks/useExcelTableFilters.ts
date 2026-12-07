import { useCallback, useMemo, useState } from 'react';
import {
  compareExcelValues,
  ExcelColumnFilterMap,
  ExcelSortDirection,
  ExcelSortState,
  normalizeExcelCellValue,
} from '../components/ExcelColumnFilter';

export type ColumnValueGetter<T> = (row: T) => unknown;

const EMPTY_COLUMN_VALUES: string[] = [];

/**
 * Reusable hook managing Excel-style per-column multi-select value filters & single-column sort.
 */
export function useExcelTableFilters<T>(
  baseRows: T[],
  valueGetters: Record<string, ColumnValueGetter<T>>
) {
  const [columnFilters, setColumnFilters] = useState<ExcelColumnFilterMap>({});
  const [sortState, setSortState] = useState<ExcelSortState | null>(null);

  const setColumnFilter = useCallback((key: string, selected: string[] | undefined) => {
    setColumnFilters((prev) => {
      if (selected === undefined) {
        if (!(key in prev)) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      }
      const normalized = Array.from(
        new Set(selected.map((v) => normalizeExcelCellValue(v)))
      );
      return { ...prev, [key]: normalized };
    });
  }, []);

  const setColumnSort = useCallback((key: string, direction: ExcelSortDirection) => {
    setSortState((prev) =>
      prev && prev.key === key && prev.direction === direction ? null : { key, direction }
    );
  }, []);

  const resetColumnFilters = useCallback(() => {
    setColumnFilters({});
    setSortState(null);
  }, []);

  const activeFilterSets = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const [key, vals] of Object.entries(columnFilters)) {
      if (vals !== undefined) {
        map.set(key, new Set(vals.map((v) => normalizeExcelCellValue(v))));
      }
    }
    return map;
  }, [columnFilters]);

  const hasActiveColumnFilters = useMemo(
    () => activeFilterSets.size > 0 || sortState !== null,
    [activeFilterSets, sortState]
  );

  // Memoize deduplicated, deterministically sorted option lists per column
  // (cascading across other active column filters while never losing a column's own active values)
  const columnValuesByKey = useMemo<Record<string, string[]>>(() => {
    const keys = Object.keys(valueGetters);
    const out: Record<string, string[]> = {};
    const activeEntries = Array.from(activeFilterSets.entries());

    for (const columnKey of keys) {
      const getter = valueGetters[columnKey];
      if (!getter) {
        out[columnKey] = EMPTY_COLUMN_VALUES;
        continue;
      }
      const otherFilters = activeEntries.filter(([k]) => k !== columnKey);
      const valueSet = new Set<string>();

      for (const row of baseRows) {
        let passesOthers = true;
        for (const [otherKey, allowedSet] of otherFilters) {
          const otherGetter = valueGetters[otherKey];
          if (otherGetter) {
            const val = normalizeExcelCellValue(otherGetter(row));
            if (!allowedSet.has(val)) {
              passesOthers = false;
              break;
            }
          }
        }
        if (passesOthers) {
          valueSet.add(normalizeExcelCellValue(getter(row)));
        }
      }

      const arr = Array.from(valueSet);
      arr.sort((a, b) => compareExcelValues(a, b, 'asc'));
      out[columnKey] = arr;
    }

    return out;
  }, [baseRows, activeFilterSets, valueGetters]);

  const getColumnValues = useCallback(
    (columnKey: string): string[] => columnValuesByKey[columnKey] ?? EMPTY_COLUMN_VALUES,
    [columnValuesByKey]
  );

  const filteredAndSortedRows = useMemo(() => {
    const activeEntries = Array.from(activeFilterSets.entries());

    let rows =
      activeEntries.length === 0
        ? baseRows
        : baseRows.filter((row) =>
            activeEntries.every(([key, allowedSet]) => {
              const getter = valueGetters[key];
              if (!getter) return true;
              const val = normalizeExcelCellValue(getter(row));
              return allowedSet.has(val);
            })
          );

    if (sortState) {
      const getter = valueGetters[sortState.key];
      if (getter) {
        rows = [...rows].sort((a, b) =>
          compareExcelValues(getter(a), getter(b), sortState.direction)
        );
      }
    }

    return rows;
  }, [baseRows, activeFilterSets, sortState, valueGetters]);

  return {
    rows: filteredAndSortedRows,
    columnFilters,
    sortState,
    setColumnFilter,
    setColumnSort,
    resetColumnFilters,
    hasActiveColumnFilters,
    getColumnValues,
  };
}
