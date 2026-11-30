import React, { useEffect, useMemo, useState } from 'react';
import { X, Search, CheckSquare, Square, Eye, Layers, AlertCircle, CalendarClock } from 'lucide-react';
import {
  ClientRecord,
  Cp204RevisionMonth,
  Cp204Status,
  FYE_MONTHS,
  isClientInactive,
} from '../../types/tpms';
import { formatDateDDMMYYYY } from '../../lib/deadlineUtils';
import {
  FYE_MONTH_LABELS,
  extractNormalizedFyeMonth,
  formatFyeTwoDigit,
  normalizeClientIdKey,
} from '../../lib/jobUtils';
import { buildCp204SubmissionStatusOptions } from '../../lib/settingsDropdown';
import { BatchCp204SyncItem, useData } from '../../context/DataContext';
import { useStaffOptions } from '../../hooks/useStaffOptions';
import { showToast } from '../../lib/toast';
import { computeCp204BasisDates, computeRevisionDeadline } from './cp204Utils';

interface BatchAddCp204ModalProps {
  open: boolean;
  defaultYa?: string;
  onClose: () => void;
}

type BatchCp204JobType = 'CP204' | 'CP204A' | 'CP204B';

export const BatchAddCp204Modal: React.FC<BatchAddCp204ModalProps> = ({
  open,
  defaultYa,
  onClose,
}) => {
  const { clients, jobs, cp204Records, getSettingsByGroup, batchCreateOrUpdateCp204WithJobs } =
    useData();
  const rawStaffOptions = useStaffOptions();
  const activeStaffOptions = useMemo(
    () => rawStaffOptions.filter((opt) => opt.value !== ''),
    [rawStaffOptions]
  );

  const statusOptions = useMemo(
    () => buildCp204SubmissionStatusOptions(getSettingsByGroup),
    [getSettingsByGroup]
  );

  const [cp204JobType, setCp204JobType] = useState<BatchCp204JobType>('CP204');
  const [revisionMonth, setRevisionMonth] = useState<Cp204RevisionMonth>('6');
  const [ya, setYa] = useState<string>(defaultYa || String(new Date().getFullYear()));
  const [initialStatus, setInitialStatus] = useState<Cp204Status>('In Progress');
  const [picOverride, setPicOverride] = useState('');
  const [reviewer, setReviewer] = useState('');
  const [priority, setPriority] = useState('Normal');
  const [defaultEstimatedTax, setDefaultEstimatedTax] = useState<number>(0);
  const [internalDeadline, setInternalDeadline] = useState('');
  const [batchRemarks, setBatchRemarks] = useState('');

  // Client filter state — scoped to Corporate clients, All FYEs & Active Clients Only by default
  const [clientSearch, setClientSearch] = useState('');
  const [fyeFilter, setFyeFilter] = useState('');
  const [onlyActiveClients, setOnlyActiveClients] = useState(true);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [showPreview, setShowPreview] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setCp204JobType('CP204');
    setRevisionMonth('6');
    setYa(defaultYa || String(new Date().getFullYear()));
    setInitialStatus('In Progress');
    setPicOverride('');
    setReviewer('');
    setPriority('Normal');
    setDefaultEstimatedTax(0);
    setInternalDeadline('');
    setBatchRemarks('');
    setClientSearch('');
    setFyeFilter('');
    setOnlyActiveClients(true);
    setSelectedIds(new Set());
    setShowPreview(false);
    setError(null);
  }, [open, defaultYa]);

  // Existing CP204 records lookup by normalized clientId + ya
  const existingCp204Map = useMemo(() => {
    const map = new Map<string, (typeof cp204Records)[number]>();
    for (const r of cp204Records) {
      const key = `${normalizeClientIdKey(r.clientId)}::${(r.ya || '').trim().toLowerCase()}`;
      map.set(key, r);
    }
    return map;
  }, [cp204Records]);

  // Existing CP204 / CP204A (by month) / CP204B jobs lookup
  const existingJobKeys = useMemo(() => {
    const set = new Set<string>();
    for (const j of jobs) {
      const cidKey = normalizeClientIdKey(j.clientId);
      const yaKey = (j.ya || '').trim().toLowerCase();
      const jt = (j.jobType || j.formType || j.module || '').trim().toLowerCase();
      if (jt === 'cp204a') {
        const code = (j.jobCode || '').toUpperCase();
        const desc = (j.serviceDescription || '').toLowerCase();
        if (code.includes('CP204A6') || desc.includes('6th month')) {
          set.add(`${cidKey}::${yaKey}::cp204a::6`);
        } else if (code.includes('CP204A9') || desc.includes('9th month')) {
          set.add(`${cidKey}::${yaKey}::cp204a::9`);
        } else if (code.includes('CP204A11') || desc.includes('11th month')) {
          set.add(`${cidKey}::${yaKey}::cp204a::11`);
        } else {
          set.add(`${cidKey}::${yaKey}::cp204a::any`);
        }
      } else {
        set.add(`${cidKey}::${yaKey}::${jt}`);
      }
    }
    return set;
  }, [jobs]);

  const getClientSyncState = (c: ClientRecord) => {
    const cidKey = normalizeClientIdKey(c.clientId);
    const yaKey = ya.trim().toLowerCase();
    const existingRec = existingCp204Map.get(`${cidKey}::${yaKey}`);
    const jobDupKey =
      cp204JobType === 'CP204A'
        ? `${cidKey}::${yaKey}::cp204a::${revisionMonth}`
        : `${cidKey}::${yaKey}::${cp204JobType.toLowerCase()}`;
    const hasJob = existingJobKeys.has(jobDupKey);

    if (hasJob && (existingRec || cp204JobType !== 'CP204')) {
      return { duplicate: true, mode: 'skip' as const, existingRec };
    }
    if (existingRec) {
      return { duplicate: false, mode: 'update' as const, existingRec };
    }
    return { duplicate: false, mode: 'create' as const, existingRec: undefined };
  };

  const computeRowDates = (c: ClientRecord) => {
    const normFye = formatFyeTwoDigit(c.fye);
    const basis = computeCp204BasisDates(ya, normFye);
    const rev6 = basis.basisPeriodStart ? computeRevisionDeadline(basis.basisPeriodStart, '6') : '';
    const rev9 = basis.basisPeriodStart ? computeRevisionDeadline(basis.basisPeriodStart, '9') : '';
    const rev11 = basis.basisPeriodStart
      ? computeRevisionDeadline(basis.basisPeriodStart, '11')
      : '';
    const targetDue =
      cp204JobType === 'CP204'
        ? basis.statutoryCp204DueDate || internalDeadline
        : cp204JobType === 'CP204A'
        ? (revisionMonth === '6' ? rev6 : revisionMonth === '9' ? rev9 : rev11) || internalDeadline
        : internalDeadline || basis.statutoryCp204DueDate;
    return {
      normFye,
      ...basis,
      rev6,
      rev9,
      rev11,
      targetDue,
    };
  };

  const filteredClients = useMemo(() => {
    const q = clientSearch.trim().toLowerCase();
    const selectedFyeMonth = fyeFilter ? extractNormalizedFyeMonth(fyeFilter) : null;

    return clients.filter((c) => {
      if (c.category !== 'Corporate') return false;
      if (onlyActiveClients && isClientInactive(c.clientStatus)) return false;

      if (fyeFilter) {
        const clientFyeMonth = extractNormalizedFyeMonth(c.fye);
        if (selectedFyeMonth !== null) {
          if (clientFyeMonth !== selectedFyeMonth) return false;
        } else if ((c.fye || '').trim() !== fyeFilter) {
          return false;
        }
      }

      if (q) {
        const hay = [c.clientId, c.clientName, c.companyNo, c.tin, c.groupId, c.taxPic]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [clients, onlyActiveClients, fyeFilter, clientSearch]);

  const selectableClients = useMemo(
    () => filteredClients.filter((c) => !getClientSyncState(c).duplicate),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filteredClients, existingCp204Map, existingJobKeys, ya, cp204JobType, revisionMonth]
  );

  const selectedClients = useMemo(
    () => clients.filter((c) => selectedIds.has(c.id)),
    [clients, selectedIds]
  );

  const previewRows = useMemo(
    () =>
      selectedClients.map((c) => {
        const syncState = getClientSyncState(c);
        const dates = computeRowDates(c);
        const jobCodePrefix =
          cp204JobType === 'CP204A' ? `CP204A${revisionMonth}` : cp204JobType;
        return {
          client: c,
          syncState,
          dates,
          jobCode: `${jobCodePrefix}-${ya || new Date().getFullYear()}-${c.clientId}`,
          assignedPic: picOverride || c.taxPic || '',
        };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      selectedClients,
      cp204JobType,
      revisionMonth,
      ya,
      picOverride,
      internalDeadline,
      existingCp204Map,
      existingJobKeys,
    ]
  );

  if (!open) return null;

  const toggleOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const c of selectableClients) next.add(c.id);
      return next;
    });
  };

  const clearSelection = () => setSelectedIds(new Set());

  const eligibleSelectedCount = previewRows.filter((r) => !r.syncState.duplicate).length;
  const duplicateSelectedCount = previewRows.filter((r) => r.syncState.duplicate).length;

  const handleCommit = async () => {
    if (selectedClients.length === 0 || busy) return;
    if (!ya.trim()) {
      setError('Year of Assessment (YA) is required.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const payload: BatchCp204SyncItem[] = selectedClients.map((c) => ({
        clientDocId: c.id,
        clientId: c.clientId,
        clientName: c.clientName,
        groupId: c.groupId || '',
        fye: formatFyeTwoDigit(c.fye),
        ya: ya.trim(),
        cp204JobType,
        revisionMonth: cp204JobType === 'CP204A' ? revisionMonth : undefined,
        pic: picOverride || c.taxPic || '',
        reviewer,
        status: initialStatus,
        priority,
        originalEstimatedTax: defaultEstimatedTax,
        internalDeadline,
        remarks: batchRemarks,
      }));

      const res = await batchCreateOrUpdateCp204WithJobs(payload);
      if (res.jobsCreated > 0 || res.cp204Created > 0 || res.cp204Updated > 0) {
        const parts: string[] = [];
        if (res.cp204Created > 0) parts.push(`${res.cp204Created} CP204 created`);
        if (res.cp204Updated > 0) parts.push(`${res.cp204Updated} CP204 updated`);
        if (res.jobsCreated > 0) parts.push(`${res.jobsCreated} linked Job(s) synced to All Jobs`);
        if (res.skippedCount > 0) parts.push(`${res.skippedCount} duplicate skipped`);
        showToast(
          `${cp204JobType}${
            cp204JobType === 'CP204A' ? ` (${revisionMonth}th Month)` : ''
          } YA ${ya}: ${parts.join(', ')}.`,
          'success',
          4600
        );
      } else {
        showToast(
          `No new records created — ${res.skippedCount} duplicate(s) already exist for YA ${ya}.`,
          'info',
          4200
        );
      }
      setSelectedIds(new Set());
      setShowPreview(false);
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Batch CP204 creation failed.';
      setError(msg);
      showToast(msg, 'error', 5000);
    } finally {
      setBusy(false);
    }
  };

  const inputCls =
    'w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 no-print">
      <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]" onClick={onClose} />
      <div className="relative z-10 w-full max-w-6xl max-h-[92vh] bg-white border border-slate-200 rounded-xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
          <div>
            <h3 className="font-display font-bold text-base text-slate-900 flex items-center gap-2">
              <Layers className="w-4 h-4 text-teal-700" />
              Batch Add CP204 &amp; Sync to Jobs
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Batch create or update Corporate CP204 / CP204A / CP204B records with auto-calculated
              s.107C statutory due dates and 6th / 9th / 11th month revision milestones, and sync
              linked jobs into All Jobs.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded text-slate-500 hover:bg-slate-200/70"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {error && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              {error}
            </div>
          )}

          {/* Batch Parameters */}
          <div className="bg-slate-50/80 border border-slate-200 rounded-lg p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                CP204 Job Type *
              </label>
              <select
                value={cp204JobType}
                onChange={(e) => setCp204JobType(e.target.value as BatchCp204JobType)}
                className={inputCls}
              >
                <option value="CP204">CP204 (Initial Tax Estimate)</option>
                <option value="CP204A">CP204A (Revision Estimate)</option>
                <option value="CP204B">CP204B (Change of Accounting Period)</option>
              </select>
            </div>

            {cp204JobType === 'CP204A' ? (
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Revision Milestone *
                </label>
                <select
                  value={revisionMonth}
                  onChange={(e) => setRevisionMonth(e.target.value as Cp204RevisionMonth)}
                  className={inputCls}
                >
                  <option value="6">6th Month Revision (CP204A)</option>
                  <option value="9">9th Month Revision (CP204A)</option>
                  <option value="11">11th Month Revision (CP204A)</option>
                </select>
              </div>
            ) : (
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Initial CP204 Status
                </label>
                <select
                  value={initialStatus}
                  onChange={(e) => setInitialStatus(e.target.value as Cp204Status)}
                  className={inputCls}
                >
                  {statusOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                YA (Year of Assessment) *
              </label>
              <input
                type="text"
                maxLength={16}
                value={ya}
                onChange={(e) => setYa(e.target.value)}
                placeholder="e.g. 2026"
                className={`${inputCls} font-mono`}
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                TAX PIC (Blank = Client Default)
              </label>
              <select
                value={picOverride}
                onChange={(e) => setPicOverride(e.target.value)}
                className={inputCls}
              >
                <option value="">Keep each client&apos;s default PIC</option>
                {activeStaffOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Reviewer</label>
              <select
                value={reviewer}
                onChange={(e) => setReviewer(e.target.value)}
                className={inputCls}
              >
                <option value="">Keep blank / No Reviewer</option>
                {activeStaffOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Priority</label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                className={inputCls}
              >
                <option value="Urgent">Urgent</option>
                <option value="High">High</option>
                <option value="Normal">Normal</option>
                <option value="Low">Low</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Default Est. Tax (RM)
              </label>
              <input
                type="number"
                step="0.01"
                value={defaultEstimatedTax}
                onChange={(e) => setDefaultEstimatedTax(Number(e.target.value))}
                className={`${inputCls} font-mono text-right`}
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Internal Deadline {cp204JobType === 'CP204B' ? '(Target Due Date)' : '(Optional)'}
              </label>
              <input
                type="date"
                value={internalDeadline}
                onChange={(e) => setInternalDeadline(e.target.value)}
                className={`${inputCls} font-mono`}
              />
            </div>

            <div className="sm:col-span-2 lg:col-span-4">
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Batch Remarks (Optional)
              </label>
              <input
                type="text"
                maxLength={500}
                value={batchRemarks}
                onChange={(e) => setBatchRemarks(e.target.value)}
                placeholder="Shared notes applied to created CP204 records and synced Jobs"
                className={inputCls}
              />
            </div>
          </div>

          {/* Client Picker OR Preview Table */}
          {!showPreview ? (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 flex-1">
                  <div className="relative min-w-[220px] flex-1 max-w-sm">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={clientSearch}
                      onChange={(e) => setClientSearch(e.target.value)}
                      placeholder="Search Corporate Client ID, Name, TIN, SSM, PIC..."
                      className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-teal-700"
                    />
                  </div>
                  <select
                    value={fyeFilter}
                    onChange={(e) => setFyeFilter(e.target.value)}
                    className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md font-mono"
                  >
                    <option value="">All FYEs</option>
                    {FYE_MONTHS.map((m) => (
                      <option key={m} value={m}>
                        FYE {FYE_MONTH_LABELS[m] || m}
                      </option>
                    ))}
                  </select>
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={onlyActiveClients}
                      onChange={(e) => setOnlyActiveClients(e.target.checked)}
                      className="rounded border-slate-300 text-teal-700"
                    />
                    Active Clients Only
                  </label>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={selectAllVisible}
                    className="px-2.5 py-1 text-[11px] font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded hover:bg-teal-100"
                  >
                    Select All Eligible ({selectableClients.length})
                  </button>
                  <button
                    type="button"
                    onClick={clearSelection}
                    className="px-2.5 py-1 text-[11px] font-medium text-slate-600 bg-white border border-slate-200 rounded hover:bg-slate-50"
                  >
                    Clear ({selectedIds.size})
                  </button>
                </div>
              </div>

              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <div className="max-h-72 overflow-y-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 text-slate-700">
                      <tr>
                        <th className="px-3 py-2 w-10 text-center">Sel</th>
                        <th className="px-3 py-2 text-left font-semibold">Client ID</th>
                        <th className="px-3 py-2 text-left font-semibold">Corporate Client</th>
                        <th className="px-3 py-2 text-left font-semibold">FYE</th>
                        <th className="px-3 py-2 text-left font-semibold">TAX PIC</th>
                        <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">
                          CP204 Due
                        </th>
                        <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">
                          6th / 9th / 11th Rev
                        </th>
                        <th className="px-3 py-2 text-left font-semibold">Sync Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredClients.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                            No matching Corporate clients found.
                          </td>
                        </tr>
                      ) : (
                        filteredClients.map((c) => {
                          const syncState = getClientSyncState(c);
                          const dates = computeRowDates(c);
                          const checked = selectedIds.has(c.id);
                          return (
                            <tr
                              key={c.id}
                              onClick={() => !syncState.duplicate && toggleOne(c.id)}
                              className={`transition-colors ${
                                syncState.duplicate
                                  ? 'bg-slate-50 text-slate-400 cursor-not-allowed'
                                  : checked
                                  ? 'bg-teal-50/50 cursor-pointer'
                                  : 'hover:bg-slate-50 cursor-pointer'
                              }`}
                            >
                              <td className="px-3 py-2 text-center">
                                {syncState.duplicate ? (
                                  <Square className="w-4 h-4 text-slate-300 mx-auto" />
                                ) : checked ? (
                                  <CheckSquare className="w-4 h-4 text-teal-700 mx-auto" />
                                ) : (
                                  <Square className="w-4 h-4 text-slate-400 mx-auto" />
                                )}
                              </td>
                              <td className="px-3 py-2 font-mono font-medium whitespace-nowrap">
                                {c.clientId}
                              </td>
                              <td className="px-3 py-2 font-medium">{c.clientName}</td>
                              <td className="px-3 py-2 font-mono whitespace-nowrap">
                                {dates.normFye || '—'}
                              </td>
                              <td className="px-3 py-2 whitespace-nowrap">{c.taxPic || '—'}</td>
                              <td className="px-3 py-2 font-mono whitespace-nowrap">
                                {formatDateDDMMYYYY(dates.statutoryCp204DueDate)}
                              </td>
                              <td className="px-3 py-2 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                                {dates.rev6
                                  ? `${formatDateDDMMYYYY(dates.rev6)} · ${formatDateDDMMYYYY(
                                      dates.rev9
                                    )} · ${formatDateDDMMYYYY(dates.rev11)}`
                                  : '—'}
                              </td>
                              <td className="px-3 py-2 whitespace-nowrap">
                                {syncState.duplicate ? (
                                  <span className="text-[11px] font-medium text-amber-700">
                                    Exists ({ya} · {cp204JobType}
                                    {cp204JobType === 'CP204A' ? ` M${revisionMonth}` : ''}) — Skip
                                  </span>
                                ) : syncState.mode === 'update' ? (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded bg-sky-50 border border-sky-200 text-sky-800 text-[11px] font-medium">
                                    Update CP204 + New Job
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-medium">
                                    New CP204 + Job
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                  <CalendarClock className="w-4 h-4 text-teal-700" />
                  CP204 &amp; Jobs Sync Preview — {eligibleSelectedCount} record(s) ready
                  {duplicateSelectedCount > 0 && (
                    <span className="ml-1 text-amber-700 font-normal">
                      ({duplicateSelectedCount} duplicate(s) skipped)
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setShowPreview(false)}
                  className="text-xs font-medium text-teal-700 hover:underline"
                >
                  ← Back to Client Selection
                </button>
              </div>
              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <div className="max-h-72 overflow-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 text-slate-700">
                      <tr>
                        <th className="px-3 py-2 text-left font-semibold">Linked Job Code</th>
                        <th className="px-3 py-2 text-left font-semibold">Client</th>
                        <th className="px-3 py-2 text-left font-semibold">FYE / YA</th>
                        <th className="px-3 py-2 text-left font-semibold">Initial Due</th>
                        <th className="px-3 py-2 text-left font-semibold">6th Rev Due</th>
                        <th className="px-3 py-2 text-left font-semibold">9th Rev Due</th>
                        <th className="px-3 py-2 text-left font-semibold">11th Rev Due</th>
                        <th className="px-3 py-2 text-left font-semibold">Target Job Due</th>
                        <th className="px-3 py-2 text-left font-semibold">TAX PIC</th>
                        <th className="px-3 py-2 text-left font-semibold">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {previewRows.map((row) => (
                        <tr
                          key={row.client.id}
                          className={row.syncState.duplicate ? 'bg-amber-50/40' : ''}
                        >
                          <td className="px-3 py-2 font-mono whitespace-nowrap">{row.jobCode}</td>
                          <td className="px-3 py-2 font-medium">{row.client.clientName}</td>
                          <td className="px-3 py-2 font-mono whitespace-nowrap">
                            {row.dates.normFye || '--'} / {ya}
                          </td>
                          <td className="px-3 py-2 font-mono whitespace-nowrap">
                            {formatDateDDMMYYYY(row.dates.statutoryCp204DueDate)}
                          </td>
                          <td className="px-3 py-2 font-mono whitespace-nowrap">
                            {formatDateDDMMYYYY(row.dates.rev6)}
                          </td>
                          <td className="px-3 py-2 font-mono whitespace-nowrap">
                            {formatDateDDMMYYYY(row.dates.rev9)}
                          </td>
                          <td className="px-3 py-2 font-mono whitespace-nowrap">
                            {formatDateDDMMYYYY(row.dates.rev11)}
                          </td>
                          <td className="px-3 py-2 font-mono font-semibold text-teal-800 whitespace-nowrap">
                            {formatDateDDMMYYYY(row.dates.targetDue)}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">{row.assignedPic || '—'}</td>
                          <td className="px-3 py-2 whitespace-nowrap font-medium">
                            {row.syncState.duplicate ? (
                              <span className="text-amber-700">Skip</span>
                            ) : row.syncState.mode === 'update' ? (
                              <span className="text-sky-700">Update CP204 + Job</span>
                            ) : (
                              <span className="text-emerald-700">Create CP204 + Job</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs text-slate-600">
            Selected: <span className="font-mono font-semibold">{selectedIds.size}</span> · Ready to
            sync:{' '}
            <span className="font-mono font-semibold text-teal-800">{eligibleSelectedCount}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-100"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={selectedIds.size === 0}
              onClick={() => setShowPreview((p) => !p)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50"
            >
              <Eye className="w-3.5 h-3.5" />
              {showPreview ? 'Edit Selection' : 'Preview Dates & Sync'}
            </button>
            <button
              type="button"
              disabled={busy || eligibleSelectedCount === 0}
              onClick={() => void handleCommit()}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md disabled:opacity-50"
            >
              <Layers className="w-3.5 h-3.5" />
              {busy
                ? 'Creating & Syncing...'
                : `Create & Sync ${eligibleSelectedCount} ${cp204JobType} Record(s)`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
