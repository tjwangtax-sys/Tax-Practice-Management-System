import React, { useMemo, useState } from 'react';
import {
  FileSpreadsheet,
  FileDown,
  Lock,
  Search,
  RotateCcw,
  ShieldAlert,
  ChevronDown,
  ChevronUp,
  Calendar,
} from 'lucide-react';
import {
  AuditLogEntry,
  ColumnDef,
  JobHistoryEntry,
  StaffMember,
  TaxJob,
} from '../../types/tpms';
import { useAuth } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import { useColumnVisibility } from '../../hooks/useColumnVisibility';
import { useExcelTableFilters } from '../../hooks/useExcelTableFilters';
import { ExcelColumnFilter } from '../../components/ExcelColumnFilter';
import { RegisterToolbar } from '../../components/RegisterToolbar';
import { exportToCsv, exportToExcel, printRegisterHtml } from '../../lib/exportUtils';

const AUDIT_COLUMNS: ColumnDef[] = [
  { key: 'timestamp', label: 'Timestamp', defaultVisible: true },
  { key: 'user', label: 'User / Staff', defaultVisible: true },
  { key: 'module', label: 'Module', defaultVisible: true },
  { key: 'action', label: 'Action', defaultVisible: true },
  { key: 'recordClient', label: 'Record ID / Client', defaultVisible: true },
  { key: 'details', label: 'Details', defaultVisible: true },
];

const DEFAULT_VISIBLE_LIMIT = 200;
const LOAD_OLDER_STEP = 200;

export interface NormalizedAuditRow {
  id: string;
  timestampMs: number;
  timestampDisplay: string;
  userDisplay: string;
  userName: string;
  userStaffId: string;
  userEmail: string;
  module: string;
  action: string;
  recordId: string;
  clientId: string;
  clientName: string;
  recordClientDisplay: string;
  details: string;
  source: 'auditLogs' | 'history';
}

function formatAuditTimestamp(ms: number): string {
  if (!ms) return '—';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '—';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${min}:${ss}`;
}

function formatActionLabel(raw: string): string {
  const s = (raw || '').trim();
  if (!s) return 'Updated';
  const upper = s.toUpperCase();
  if (upper === 'CREATED') return 'Created';
  if (upper === 'UPDATED') return 'Updated';
  if (upper === 'DELETED') return 'Deleted';
  if (upper === 'STATUS_CHANGED') return 'Status Changed';
  if (upper === 'PIC_HANDOVER') return 'PIC Handover';
  if (upper === 'BATCH_CREATED') return 'Batch Created';
  if (upper === 'BATCH_UPDATED') return 'Batch Updated';
  if (upper === 'RECOMPUTED') return 'Recomputed';
  return s;
}

function getActionBadgeClasses(action: string): string {
  const lower = action.toLowerCase();
  if (lower.includes('delete') || lower.includes('remove')) {
    return 'bg-rose-50 text-rose-700 border-rose-200';
  }
  if (lower.includes('handover') || lower.includes('transfer')) {
    return 'bg-indigo-50 text-indigo-700 border-indigo-200';
  }
  if (lower.includes('import')) {
    return 'bg-purple-50 text-purple-700 border-purple-200';
  }
  if (lower.includes('create') || lower.includes('seed')) {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  }
  if (lower.includes('status')) {
    return 'bg-amber-50 text-amber-800 border-amber-200';
  }
  return 'bg-sky-50 text-sky-700 border-sky-200';
}

function getModuleBadgeClasses(mod: string): string {
  const lower = mod.toLowerCase();
  if (lower.includes('import')) return 'bg-purple-50 text-purple-800 border-purple-200';
  if (lower.includes('client')) return 'bg-teal-50 text-teal-800 border-teal-200';
  if (lower.includes('cp204')) return 'bg-cyan-50 text-cyan-800 border-cyan-200';
  if (lower.includes('job')) return 'bg-blue-50 text-blue-800 border-blue-200';
  if (lower.includes('work done') || lower.includes('finance')) {
    return 'bg-emerald-50 text-emerald-800 border-emerald-200';
  }
  if (lower.includes('payment')) return 'bg-amber-50 text-amber-800 border-amber-200';
  if (lower.includes('correspondence')) return 'bg-orange-50 text-orange-800 border-orange-200';
  if (lower.includes('calendar')) return 'bg-violet-50 text-violet-800 border-violet-200';
  if (lower.includes('staff') || lower.includes('controlled')) {
    return 'bg-slate-100 text-slate-700 border-slate-200';
  }
  return 'bg-slate-100 text-slate-700 border-slate-200';
}

function parseLegacyUserLabel(rawUser: string): { name: string; email: string } {
  const s = (rawUser || '').trim();
  if (!s) return { name: 'System', email: '' };
  const match = s.match(/^(.+?)\s*\(([^)]+@[^)]+)\)$/);
  if (match) {
    return { name: match[1].trim(), email: match[2].trim() };
  }
  if (s.includes('@')) {
    return { name: s.split('@')[0], email: s };
  }
  return { name: s, email: '' };
}

function parseLocalDateBound(isoDate: string, endOfDay: boolean): number | null {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null;
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = endOfDay
    ? new Date(y, m - 1, d, 23, 59, 59, 999)
    : new Date(y, m - 1, d, 0, 0, 0, 0);
  const ms = dt.getTime();
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Shared combiner used by both StaffSettingsView (for exact sub-tab badge count)
 * and AuditTrailTab (for rendering & full export).
 */
export function buildCombinedAuditRows(
  auditLogs: AuditLogEntry[],
  history: JobHistoryEntry[],
  jobs: TaxJob[],
  staff: StaffMember[]
): NormalizedAuditRow[] {
  const staffByEmail = new Map<string, { staffId: string; staffName: string }>();
  for (const s of staff) {
    if (s.email) {
      staffByEmail.set(s.email.trim().toLowerCase(), {
        staffId: s.staffId || '',
        staffName: s.staffName || '',
      });
    }
  }

  const jobsById = new Map<
    string,
    { jobCode: string; module: string; clientId: string; clientName: string }
  >();
  for (const j of jobs) {
    jobsById.set(j.id, {
      jobCode: j.jobCode || j.id,
      module: j.module || 'Jobs',
      clientId: j.clientId || '',
      clientName: j.clientName || '',
    });
  }

  const rows: NormalizedAuditRow[] = [];
  // O(1) lookup index for deduplicating mirrored `history` records within 15 seconds
  const auditTimestampsByRecordId = new Map<string, number[]>();

  for (const entry of auditLogs) {
    const ms = entry.timestamp?.toMillis?.() ?? 0;
    const matchedStaff = entry.userEmail
      ? staffByEmail.get(entry.userEmail.trim().toLowerCase())
      : undefined;
    const userStaffId = entry.userStaffId || matchedStaff?.staffId || '';
    const userName = entry.userName || matchedStaff?.staffName || entry.userEmail || 'System';
    const userEmail = entry.userEmail || '';
    const userDisplay = userStaffId ? `${userStaffId} — ${userName}` : userName;
    const recordId = entry.recordId || '—';
    const clientPart = [entry.clientId, entry.clientName].filter(Boolean).join(' · ');
    const recordClientDisplay = clientPart ? `${recordId} (${clientPart})` : recordId;

    rows.push({
      id: `aud_${entry.id}`,
      timestampMs: ms,
      timestampDisplay: formatAuditTimestamp(ms),
      userDisplay,
      userName,
      userStaffId,
      userEmail,
      module: entry.module || 'General',
      action: formatActionLabel(entry.action),
      recordId,
      clientId: entry.clientId || '',
      clientName: entry.clientName || '',
      recordClientDisplay,
      details: entry.details || '—',
      source: 'auditLogs',
    });

    if (recordId && recordId !== '—') {
      const list = auditTimestampsByRecordId.get(recordId);
      if (list) list.push(ms);
      else auditTimestampsByRecordId.set(recordId, [ms]);
    }
  }

  const hasMirroredAudit = (key: string | undefined, targetMs: number): boolean => {
    if (!key) return false;
    const timestamps = auditTimestampsByRecordId.get(key);
    if (!timestamps) return false;
    for (const t of timestamps) {
      if (Math.abs(t - targetMs) < 15000) return true;
    }
    return false;
  };

  for (const h of history) {
    const hMs = h.timestamp?.toMillis?.() ?? 0;
    const jobMeta = jobsById.get(h.jobId);
    const resolvedRecordId =
      h.jobId === 'BATCH_PIC_TRANSFER'
        ? 'BATCH_PIC_TRANSFER'
        : jobMeta?.jobCode || h.jobId || '—';

    if (
      hasMirroredAudit(resolvedRecordId, hMs) ||
      (h.jobId !== resolvedRecordId && hasMirroredAudit(h.jobId, hMs))
    ) {
      continue;
    }

    const parsed = parseLegacyUserLabel(h.user);
    const matchedStaff = parsed.email
      ? staffByEmail.get(parsed.email.trim().toLowerCase())
      : undefined;
    const userStaffId = matchedStaff?.staffId || '';
    const userName = matchedStaff?.staffName || parsed.name || 'System';
    const userDisplay = userStaffId ? `${userStaffId} — ${userName}` : userName;

    const isBatchTransfer = h.jobId === 'BATCH_PIC_TRANSFER';
    const modName = isBatchTransfer
      ? 'Client Master'
      : jobMeta
      ? `Jobs (${jobMeta.module})`
      : 'Jobs';
    const actionLabel = isBatchTransfer ? 'Batch PIC Handover' : formatActionLabel(h.action);
    const clientId = jobMeta?.clientId || '';
    const clientName = jobMeta?.clientName || '';
    const clientPart = [clientId, clientName].filter(Boolean).join(' · ');
    const recordClientDisplay = clientPart
      ? `${resolvedRecordId} (${clientPart})`
      : resolvedRecordId;

    const statusSuffix =
      !isBatchTransfer &&
      h.oldStatus &&
      h.newStatus &&
      h.oldStatus !== h.newStatus &&
      !h.remarks?.includes(h.newStatus)
        ? ` (${h.oldStatus} → ${h.newStatus})`
        : '';

    rows.push({
      id: `hist_${h.id}`,
      timestampMs: hMs,
      timestampDisplay: formatAuditTimestamp(hMs),
      userDisplay,
      userName,
      userStaffId,
      userEmail: parsed.email,
      module: modName,
      action: actionLabel,
      recordId: resolvedRecordId,
      clientId,
      clientName,
      recordClientDisplay,
      details: `${h.remarks || actionLabel}${statusSuffix}`,
      source: 'history',
    });
  }

  rows.sort((a, b) => b.timestampMs - a.timestampMs);
  return rows;
}

interface AuditTrailTabProps {
  precomputedRows?: NormalizedAuditRow[];
}

export const AuditTrailTab: React.FC<AuditTrailTabProps> = ({ precomputedRows }) => {
  const { canAccessAdmin } = useAuth();
  const { auditLogs, history, jobs, staff } = useData();

  const [search, setSearch] = useState('');
  const [moduleFilter, setModuleFilter] = useState('');
  const [userFilter, setUserFilter] = useState('');
  const [actionFilter, setActionFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [displayLimit, setDisplayLimit] = useState(DEFAULT_VISIBLE_LIMIT);
  const [showAllLoaded, setShowAllLoaded] = useState(false);

  const colVis = useColumnVisibility('admin_audit_trail', AUDIT_COLUMNS);

  const computedRows = useMemo<NormalizedAuditRow[]>(() => {
    if (precomputedRows) return precomputedRows;
    return buildCombinedAuditRows(auditLogs, history, jobs, staff);
  }, [precomputedRows, auditLogs, history, jobs, staff]);

  const allRows = computedRows;

  const distinctModules = useMemo(() => {
    const set = new Set<string>();
    for (const r of allRows) {
      if (r.module) set.add(r.module);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [allRows]);

  const distinctUsers = useMemo(() => {
    const set = new Set<string>();
    for (const r of allRows) {
      if (r.userDisplay) set.add(r.userDisplay);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [allRows]);

  const distinctActions = useMemo(() => {
    const set = new Set<string>();
    for (const r of allRows) {
      if (r.action) set.add(r.action);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [allRows]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const fromMs = parseLocalDateBound(fromDate, false);
    const toMs = parseLocalDateBound(toDate, true);

    return allRows.filter((r) => {
      if (moduleFilter && r.module !== moduleFilter) return false;
      if (userFilter && r.userDisplay !== userFilter) return false;
      if (actionFilter && r.action !== actionFilter) return false;
      if (fromMs !== null && (!r.timestampMs || r.timestampMs < fromMs)) return false;
      if (toMs !== null && (!r.timestampMs || r.timestampMs > toMs)) return false;
      if (q) {
        const hay = [
          r.timestampDisplay,
          r.userDisplay,
          r.userEmail,
          r.module,
          r.action,
          r.recordId,
          r.clientId,
          r.clientName,
          r.details,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allRows, search, moduleFilter, userFilter, actionFilter, fromDate, toDate]);

  const valueGetters = useMemo(
    () => ({
      timestamp: (r: NormalizedAuditRow) => r.timestampDisplay,
      user: (r: NormalizedAuditRow) => r.userDisplay,
      module: (r: NormalizedAuditRow) => r.module,
      action: (r: NormalizedAuditRow) => r.action,
      recordClient: (r: NormalizedAuditRow) => r.recordClientDisplay,
      details: (r: NormalizedAuditRow) => r.details,
    }),
    []
  );

  const excelTable = useExcelTableFilters(filteredRows, valueGetters);
  const displayedRows = excelTable.rows;

  const visibleRows = useMemo(
    () => (showAllLoaded ? displayedRows : displayedRows.slice(0, displayLimit)),
    [displayedRows, showAllLoaded, displayLimit]
  );

  const visibleCols = AUDIT_COLUMNS.filter((c) => colVis.visibleColumns[c.key]);

  // Always exports ALL matching records across active filters (never truncated by the 200-row table view)
  const buildExportRows = () =>
    displayedRows.map((r) => ({
      timestamp: r.timestampDisplay,
      user: r.userEmail ? `${r.userDisplay} (${r.userEmail})` : r.userDisplay,
      module: r.module,
      action: r.action,
      recordClient: r.recordClientDisplay,
      details: r.details,
    }));

  const resetPagination = () => {
    setShowAllLoaded(false);
    setDisplayLimit(DEFAULT_VISIBLE_LIMIT);
  };

  const resetAllFilters = () => {
    setSearch('');
    setModuleFilter('');
    setUserFilter('');
    setActionFilter('');
    setFromDate('');
    setToDate('');
    excelTable.resetColumnFilters();
    resetPagination();
  };

  if (!canAccessAdmin) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-8 text-center">
        <ShieldAlert className="w-8 h-8 text-amber-600 mx-auto mb-2" />
        <h3 className="font-display font-bold text-sm text-slate-900">
          Admin / Manager-HOD Privileges Required
        </h3>
        <p className="text-xs text-slate-500 mt-1">
          The practice-wide Audit Trail is restricted to Admin and Manager-HOD users.
        </p>
      </div>
    );
  }

  const todayStamp = new Date().toISOString().slice(0, 10);
  const hasFilters = Boolean(
    search ||
      moduleFilter ||
      userFilter ||
      actionFilter ||
      fromDate ||
      toDate ||
      excelTable.hasActiveColumnFilters
  );
  const isTruncated = !showAllLoaded && displayedRows.length > visibleRows.length;
  const remainingCount = Math.max(0, displayedRows.length - visibleRows.length);

  return (
    <div className="space-y-3">
      {/* Read-Only Notice Bar + Lightweight View Toggle */}
      <div className="px-3.5 py-2.5 rounded-lg bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 text-slate-700 flex-wrap">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-200/80 text-slate-800 font-semibold text-[11px]">
            <Lock className="w-3 h-3" />
            Read-Only Audit Log
          </span>
          <span className="text-slate-600">
            Chronological, tamper-proof record of live edits, bulk imports, status changes, and PIC
            handovers (newest first).
          </span>
        </div>
        <div className="flex items-center gap-2.5 flex-wrap">
          <span className="font-mono text-[11px] text-slate-600 tabular-nums">
            Showing <span className="font-semibold text-slate-900">{visibleRows.length.toLocaleString()}</span> of{' '}
            <span className="font-semibold text-slate-900">{displayedRows.length.toLocaleString()}</span>
            {displayedRows.length !== allRows.length && (
              <span className="text-slate-400"> ({allRows.length.toLocaleString()} total)</span>
            )}{' '}
            entries
          </span>
          {displayedRows.length > DEFAULT_VISIBLE_LIMIT && (
            <button
              type="button"
              onClick={() => {
                if (showAllLoaded) {
                  resetPagination();
                } else {
                  setShowAllLoaded(true);
                }
              }}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold border transition-colors whitespace-nowrap ${
                showAllLoaded
                  ? 'bg-teal-50 text-teal-800 border-teal-200 hover:bg-teal-100'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
              }`}
            >
              {showAllLoaded ? (
                <>
                  <ChevronUp className="w-3 h-3" />
                  Latest {DEFAULT_VISIBLE_LIMIT} Only
                </>
              ) : (
                <>
                  <ChevronDown className="w-3 h-3" />
                  Show All Loaded ({displayedRows.length.toLocaleString()})
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Toolbar: Search, Date Range, Module/User/Action Filters, Full Export Excel & CSV */}
      <RegisterToolbar
        searchValue={search}
        onSearchChange={(val) => {
          setSearch(val);
          resetPagination();
        }}
        searchPlaceholder="Search timestamp, user, module, action, record ID, client, or details..."
        hasActiveFilters={hasFilters}
        onResetFilters={resetAllFilters}
        columns={AUDIT_COLUMNS}
        visibleColumns={colVis.visibleColumns}
        onToggleColumn={colVis.toggleColumn}
        onResetColumns={colVis.resetColumns}
        recordCount={displayedRows.length}
        totalCount={allRows.length}
        onExportExcel={() =>
          exportToExcel(
            `TPMS_Audit_Trail_${todayStamp}.xlsx`,
            'Audit Trail',
            visibleCols,
            buildExportRows()
          )
        }
        onPrint={() =>
          printRegisterHtml(
            'Practice Audit Trail',
            `Read-only activity log — ${displayedRows.length.toLocaleString()} records (newest first)`,
            visibleCols,
            buildExportRows(),
            false
          )
        }
        onSavePdf={() =>
          printRegisterHtml(
            'Practice Audit Trail',
            `Read-only activity log — ${displayedRows.length.toLocaleString()} records (newest first)`,
            visibleCols,
            buildExportRows(),
            true
          )
        }
        filters={
          <>
            <div className="inline-flex items-center gap-1.5 px-2 py-1 bg-slate-50 border border-slate-200 rounded-md">
              <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <label className="inline-flex items-center gap-1 text-[11px] text-slate-500 whitespace-nowrap">
                <span>From</span>
                <input
                  type="date"
                  value={fromDate}
                  max={toDate || undefined}
                  onChange={(e) => {
                    setFromDate(e.target.value);
                    resetPagination();
                  }}
                  aria-label="From Date"
                  className="bg-white border border-slate-200 rounded px-1.5 py-0.5 text-[11px] font-mono text-slate-700 focus:outline-none focus:border-teal-700"
                />
              </label>
              <span className="text-slate-300">–</span>
              <label className="inline-flex items-center gap-1 text-[11px] text-slate-500 whitespace-nowrap">
                <span>To</span>
                <input
                  type="date"
                  value={toDate}
                  min={fromDate || undefined}
                  onChange={(e) => {
                    setToDate(e.target.value);
                    resetPagination();
                  }}
                  aria-label="To Date"
                  className="bg-white border border-slate-200 rounded px-1.5 py-0.5 text-[11px] font-mono text-slate-700 focus:outline-none focus:border-teal-700"
                />
              </label>
            </div>
            <select
              value={moduleFilter}
              onChange={(e) => {
                setModuleFilter(e.target.value);
                resetPagination();
              }}
              aria-label="Filter by Module"
              className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-700"
            >
              <option value="">All Modules</option>
              {distinctModules.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
            <select
              value={userFilter}
              onChange={(e) => {
                setUserFilter(e.target.value);
                resetPagination();
              }}
              aria-label="Filter by User / Staff"
              className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-700 max-w-[200px]"
            >
              <option value="">All Users / Staff</option>
              {distinctUsers.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
            <select
              value={actionFilter}
              onChange={(e) => {
                setActionFilter(e.target.value);
                resetPagination();
              }}
              aria-label="Filter by Action"
              className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-700"
            >
              <option value="">All Actions</option>
              {distinctActions.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          </>
        }
        primaryAction={
          <div className="inline-flex items-center gap-1.5">
            <button
              type="button"
              disabled={displayedRows.length === 0}
              onClick={() =>
                exportToExcel(
                  `TPMS_Audit_Trail_${todayStamp}.xlsx`,
                  'Audit Trail',
                  visibleCols,
                  buildExportRows()
                )
              }
              title={`Export all ${displayedRows.length.toLocaleString()} matching audit entries to Excel`}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md whitespace-nowrap disabled:opacity-50"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Export Excel
            </button>
            <button
              type="button"
              disabled={displayedRows.length === 0}
              onClick={() =>
                exportToCsv(
                  `TPMS_Audit_Trail_${todayStamp}.csv`,
                  visibleCols,
                  buildExportRows()
                )
              }
              title={`Export all ${displayedRows.length.toLocaleString()} matching audit entries to CSV`}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-md whitespace-nowrap disabled:opacity-50"
            >
              <FileDown className="w-3.5 h-3.5" />
              Export CSV
            </button>
          </div>
        }
      />

      {/* Audit Trail Table */}
      <div className="max-h-[calc(100vh-120px)] overflow-auto relative bg-white border border-slate-200 rounded-lg">
        <table className="w-full text-xs border-collapse">
          <thead className="sticky top-0 z-20 bg-slate-50 shadow-sm border-b border-slate-200 text-slate-700">
            <tr>
              {visibleCols.map((col) => {
                const widthCls =
                  col.key === 'timestamp'
                    ? 'w-[148px] min-w-[142px]'
                    : col.key === 'user'
                    ? 'w-[185px] min-w-[165px]'
                    : col.key === 'module'
                    ? 'w-[145px] min-w-[130px]'
                    : col.key === 'action'
                    ? 'w-[135px] min-w-[120px]'
                    : col.key === 'recordClient'
                    ? 'w-[220px] min-w-[185px]'
                    : 'min-w-[280px]';
                return (
                  <th
                    key={col.key}
                    className={`sticky top-0 z-20 bg-slate-50 px-3 py-2 text-left text-xs font-semibold whitespace-nowrap border-b border-slate-200 ${widthCls}`}
                  >
                    <ExcelColumnFilter
                      columnKey={col.key}
                      title={col.label}
                      values={excelTable.getColumnValues(col.key)}
                      selectedValues={excelTable.columnFilters[col.key]}
                      onChangeSelected={(next) => excelTable.setColumnFilter(col.key, next)}
                      sortDirection={
                        excelTable.sortState?.key === col.key
                          ? excelTable.sortState.direction
                          : null
                      }
                      onSort={(dir) => excelTable.setColumnSort(col.key, dir)}
                    />
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {visibleRows.length === 0 ? (
              <tr>
                <td colSpan={Math.max(1, visibleCols.length)} className="px-6 py-12 text-center">
                  <Search className="w-6 h-6 text-slate-300 mx-auto mb-2" />
                  <p className="text-xs font-semibold text-slate-700">
                    {allRows.length === 0
                      ? 'No audit trail entries recorded yet'
                      : 'No audit entries match your current filters'}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1">
                    {allRows.length === 0
                      ? 'Live edits, data imports, status updates, and portfolio handovers will appear here automatically.'
                      : 'Try adjusting the date range, search query, or module/user filters.'}
                  </p>
                  {hasFilters && (
                    <button
                      type="button"
                      onClick={resetAllFilters}
                      className="mt-3 inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-teal-700 bg-teal-50 hover:bg-teal-100 rounded-md"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Reset Filters
                    </button>
                  )}
                </td>
              </tr>
            ) : (
              visibleRows.map((row) => (
                <tr key={row.id} className="hover:bg-slate-50/80 transition-colors align-top">
                  {colVis.visibleColumns.timestamp && (
                    <td className="px-3 py-2 font-mono text-[11px] tabular-nums text-slate-600 whitespace-nowrap">
                      {row.timestampDisplay}
                    </td>
                  )}
                  {colVis.visibleColumns.user && (
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {row.userStaffId && (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 font-mono text-[10px] font-semibold text-slate-700">
                            {row.userStaffId}
                          </span>
                        )}
                        <span className="font-medium text-slate-900">{row.userName}</span>
                      </div>
                      {row.userEmail && (
                        <div className="text-[10px] font-mono text-slate-400 truncate max-w-[200px]">
                          {row.userEmail}
                        </div>
                      )}
                    </td>
                  )}
                  {colVis.visibleColumns.module && (
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded border text-[10px] font-semibold ${getModuleBadgeClasses(
                          row.module
                        )}`}
                      >
                        {row.module}
                      </span>
                    </td>
                  )}
                  {colVis.visibleColumns.action && (
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded border text-[10px] font-semibold ${getActionBadgeClasses(
                          row.action
                        )}`}
                      >
                        {row.action}
                      </span>
                    </td>
                  )}
                  {colVis.visibleColumns.recordClient && (
                    <td className="px-3 py-2">
                      <div className="font-mono text-[11px] font-semibold text-slate-800 break-all">
                        {row.recordId}
                      </div>
                      {(row.clientId || row.clientName) && (
                        <div className="text-[11px] text-slate-600 mt-0.5 leading-snug">
                          {row.clientId && (
                            <span className="font-mono text-[10px] text-slate-500 mr-1">
                              {row.clientId}
                            </span>
                          )}
                          <span>{row.clientName}</span>
                        </div>
                      )}
                    </td>
                  )}
                  {colVis.visibleColumns.details && (
                    <td className="px-3 py-2 text-slate-700 leading-relaxed break-words">
                      {row.details}
                    </td>
                  )}
                </tr>
              ))
            )}
          </tbody>
        </table>

        {isTruncated && (
          <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-slate-600">
              Showing latest <span className="font-mono font-semibold text-slate-900">{visibleRows.length.toLocaleString()}</span> of{' '}
              <span className="font-mono font-semibold text-slate-900">{displayedRows.length.toLocaleString()}</span> matching entries
              <span className="text-slate-400"> · Export Excel / CSV includes all {displayedRows.length.toLocaleString()} matching records</span>
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setDisplayLimit((prev) => prev + LOAD_OLDER_STEP)}
                className="inline-flex items-center gap-1 px-3 py-1 font-semibold text-teal-800 bg-white border border-slate-300 hover:bg-slate-100 rounded-md"
              >
                <ChevronDown className="w-3.5 h-3.5" />
                Load Older Entries (+{Math.min(LOAD_OLDER_STEP, remainingCount).toLocaleString()})
              </button>
              <button
                type="button"
                onClick={() => setShowAllLoaded(true)}
                className="px-2.5 py-1 font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md"
              >
                Show All Loaded ({displayedRows.length.toLocaleString()})
              </button>
            </div>
          </div>
        )}

        {showAllLoaded && displayedRows.length > DEFAULT_VISIBLE_LIMIT && (
          <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-slate-600">
              Showing all <span className="font-mono font-semibold text-slate-900">{displayedRows.length.toLocaleString()}</span> matching entries
            </span>
            <button
              type="button"
              onClick={resetPagination}
              className="inline-flex items-center gap-1 px-3 py-1 font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-md"
            >
              <ChevronUp className="w-3.5 h-3.5" />
              Collapse to Latest {DEFAULT_VISIBLE_LIMIT}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
