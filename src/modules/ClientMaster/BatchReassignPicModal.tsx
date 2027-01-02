import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  CheckSquare,
  Search,
  Square,
  Users,
  X,
  AlertTriangle,
  Briefcase,
  FileSpreadsheet,
} from 'lucide-react';
import { ClientRecord, StaffMember } from '../../types/tpms';
import { useData } from '../../context/DataContext';
import { getStaffOptions } from '../../lib/settingsDropdown';
import {
  buildStaffPicMatchTokens,
  classifyHandoverJobPic,
  HANDOVER_JOB_CATEGORIES,
  HandoverCp204Scope,
  HandoverJobCategory,
  HandoverJobStatusScope,
  isUnassignedPicValue,
  matchesHandoverCp204Scope,
  matchesHandoverJobStatus,
  normalizeClientIdKey,
  resolveHandoverJobCategory,
  selectHandoverTargetJobs,
  splitStaffPicTokens,
} from '../../lib/jobUtils';
import { showToast } from '../../lib/toast';
import { StatusPill } from '../../components/StatusPill';

interface BatchReassignPicModalProps {
  open: boolean;
  initialFromPic?: string;
  onClose: () => void;
}

interface FromStaffBucket {
  key: string; // canonical uppercase key or '__UNASSIGNED__'
  rawValue: string; // representative raw value for display/audit
  label: string;
  isInactive: boolean;
  matchedStaff?: StaffMember;
  clients: ClientRecord[];
}

const UNASSIGNED_KEY = '__UNASSIGNED__';

function matchStaffDirectoryMember(rawPic: string, staffList: StaffMember[]): StaffMember | undefined {
  const tokens = splitStaffPicTokens(rawPic);
  if (tokens.length === 0) return undefined;
  return staffList.find((s) => {
    const id = (s.staffId || '').trim().toUpperCase();
    const name = (s.staffName || '').trim().toUpperCase();
    return (id && tokens.includes(id)) || (name && tokens.includes(name));
  });
}

const JOB_STATUS_OPTIONS: Array<{
  value: HandoverJobStatusScope;
  label: string;
  shortLabel: string;
}> = [
  { value: 'open', label: 'Open / Incomplete Only', shortLabel: 'open' },
  { value: 'completed', label: 'Completed Only', shortLabel: 'completed' },
  { value: 'all', label: 'All Jobs (Open + Completed)', shortLabel: 'open & completed' },
];

const CP204_SCOPE_OPTIONS: Array<{
  value: HandoverCp204Scope;
  label: string;
}> = [
  { value: 'active', label: 'Active CP204 only' },
  { value: 'all', label: 'All CP204' },
  { value: 'none', label: 'Do not update CP204' },
];

export const BatchReassignPicModal: React.FC<BatchReassignPicModalProps> = ({
  open,
  initialFromPic,
  onClose,
}) => {
  // All React hooks declared unconditionally before any early return
  const { clients, jobs, cp204Records, staff, batchReassignClientPic } = useData();

  const [fromKey, setFromKey] = useState<string>('');
  const [toPic, setToPic] = useState<string>('');
  const [clientSearch, setClientSearch] = useState<string>('');
  const [selectedClientIds, setSelectedClientIds] = useState<Set<string>>(new Set());
  const [cascadeToJobsAndCp204, setCascadeToJobsAndCp204] = useState<boolean>(true);
  const [jobStatusScope, setJobStatusScope] = useState<HandoverJobStatusScope>('open');
  const [selectedJobCategories, setSelectedJobCategories] = useState<Set<HandoverJobCategory>>(
    () => new Set(HANDOVER_JOB_CATEGORIES)
  );
  const [includeUnassignedJobs, setIncludeUnassignedJobs] = useState<boolean>(false);
  const [cp204Scope, setCp204Scope] = useState<HandoverCp204Scope>('active');
  const [lastEnabledCp204Scope, setLastEnabledCp204Scope] = useState<'active' | 'all'>('active');
  const [handoverNote, setHandoverNote] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // Build From Staff buckets from every distinct taxPic currently assigned to >= 1 client
  const fromBuckets = useMemo<FromStaffBucket[]>(() => {
    const map = new Map<string, { rawCounts: Map<string, number>; clients: ClientRecord[] }>();
    for (const c of clients) {
      const raw = (c.taxPic || '').trim();
      const key = raw ? raw.toUpperCase() : UNASSIGNED_KEY;
      let entry = map.get(key);
      if (!entry) {
        entry = { rawCounts: new Map(), clients: [] };
        map.set(key, entry);
      }
      entry.clients.push(c);
      entry.rawCounts.set(raw, (entry.rawCounts.get(raw) ?? 0) + 1);
    }

    const buckets: FromStaffBucket[] = [];
    for (const [key, entry] of map.entries()) {
      // Pick most common raw casing for display
      let rawValue = '';
      let maxCount = -1;
      for (const [val, cnt] of entry.rawCounts.entries()) {
        if (cnt > maxCount) {
          maxCount = cnt;
          rawValue = val;
        }
      }

      const sortedClients = [...entry.clients].sort((a, b) =>
        (a.clientId || '').localeCompare(b.clientId || '', undefined, { numeric: true })
      );

      if (key === UNASSIGNED_KEY) {
        buckets.push({
          key,
          rawValue: 'Unassigned',
          label: `Unassigned / Blank (${sortedClients.length} client${sortedClients.length === 1 ? '' : 's'})`,
          isInactive: false,
          clients: sortedClients,
        });
        continue;
      }

      const matched = matchStaffDirectoryMember(rawValue, staff);
      const isInactive = Boolean(matched && !matched.active);
      const code = (matched?.staffId || '').trim();
      const name = (matched?.staffName || '').trim();
      const baseName =
        matched && code && name && code.toLowerCase() !== name.toLowerCase()
          ? `${code} — ${name}`
          : rawValue;

      const suffix = isInactive
        ? `Inactive · ${sortedClients.length} client${sortedClients.length === 1 ? '' : 's'}`
        : `${sortedClients.length} client${sortedClients.length === 1 ? '' : 's'}`;

      buckets.push({
        key,
        rawValue,
        label: `${baseName} (${suffix})`,
        isInactive,
        matchedStaff: matched,
        clients: sortedClients,
      });
    }

    // Sort: Inactive staff first, then Unassigned / TO ASSIGN, then Active alphabetically
    return buckets.sort((a, b) => {
      if (a.isInactive !== b.isInactive) return a.isInactive ? -1 : 1;
      const aSpecial = a.key === UNASSIGNED_KEY || a.key === 'TO ASSIGN' ? 0 : 1;
      const bSpecial = b.key === UNASSIGNED_KEY || b.key === 'TO ASSIGN' ? 0 : 1;
      if (aSpecial !== bSpecial) return aSpecial - bSpecial;
      return a.label.localeCompare(b.label);
    });
  }, [clients, staff]);

  // Strictly Active staff from staffDirectory + TO ASSIGN
  const toStaffOptions = useMemo(() => {
    return getStaffOptions(staff).filter((opt) => opt.value !== '');
  }, [staff]);

  const initializedOpenRef = useRef(false);
  const fromBucketsRef = useRef(fromBuckets);
  fromBucketsRef.current = fromBuckets;

  // Sync modal state only on open / initialFromPic change (never clobber user selections on background snapshots)
  useEffect(() => {
    if (!open) {
      initializedOpenRef.current = false;
      return;
    }
    initializedOpenRef.current = true;
    const currentBuckets = fromBucketsRef.current;

    setError(null);
    setClientSearch('');
    setHandoverNote('');
    setCascadeToJobsAndCp204(true);
    setJobStatusScope('open');
    setSelectedJobCategories(new Set(HANDOVER_JOB_CATEGORIES));
    setIncludeUnassignedJobs(false);
    setCp204Scope('active');
    setLastEnabledCp204Scope('active');
    setToPic('');

    if (initialFromPic && initialFromPic.trim()) {
      const targetTokens = splitStaffPicTokens(initialFromPic);
      const matchedBucket = currentBuckets.find((b) => {
        if (b.key === UNASSIGNED_KEY) return false;
        const bTokens = splitStaffPicTokens(b.rawValue);
        if (bTokens.some((t) => targetTokens.includes(t))) return true;
        if (b.matchedStaff) {
          const mId = (b.matchedStaff.staffId || '').trim().toUpperCase();
          const mName = (b.matchedStaff.staffName || '').trim().toUpperCase();
          if ((mId && targetTokens.includes(mId)) || (mName && targetTokens.includes(mName))) {
            return true;
          }
        }
        return false;
      });

      if (matchedBucket) {
        setFromKey(matchedBucket.key);
        setSelectedClientIds(new Set(matchedBucket.clients.map((c) => c.id)));
        return;
      }
    }

    // Default to first inactive staff bucket if any exist, else empty
    const firstInactive = currentBuckets.find((b) => b.isInactive);
    if (firstInactive) {
      setFromKey(firstInactive.key);
      setSelectedClientIds(new Set(firstInactive.clients.map((c) => c.id)));
    } else {
      setFromKey('');
      setSelectedClientIds(new Set());
    }
  }, [open, initialFromPic]);

  const activeBucket = useMemo(
    () => fromBuckets.find((b) => b.key === fromKey) ?? null,
    [fromBuckets, fromKey]
  );

  const visibleClients = useMemo(() => {
    if (!activeBucket) return [];
    const q = clientSearch.trim().toLowerCase();
    if (!q) return activeBucket.clients;
    return activeBucket.clients.filter((c) =>
      [c.clientId, c.clientName, c.fye, c.clientStatus, c.groupId]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [activeBucket, clientSearch]);

  const fromIsUnassigned =
    !activeBucket || activeBucket.key === UNASSIGNED_KEY || isUnassignedPicValue(activeBucket.rawValue);

  // Live impact preview: uses the exact same selectHandoverTargetJobs predicate as DataContext
  const cascadeImpact = useMemo(() => {
    const availableByCategory: Record<HandoverJobCategory, number> = {
      Corporate: 0,
      Individual: 0,
      'Ad Hoc': 0,
      'Form E': 0,
    };
    const selectedByCategory: Record<HandoverJobCategory, number> = {
      Corporate: 0,
      Individual: 0,
      'Ad Hoc': 0,
      'Form E': 0,
    };

    if (selectedClientIds.size === 0 || !activeBucket) {
      return {
        jobsCount: 0,
        fromStaffJobsCount: 0,
        unassignedJobsCount: 0,
        otherStaffJobsCount: 0,
        cp204Count: 0,
        availableByCategory,
        selectedByCategory,
        activeCp204Available: 0,
        allCp204Available: 0,
      };
    }

    const selectedClients = clients.filter((c) => selectedClientIds.has(c.id));
    const normIds = new Set(
      selectedClients.map((c) => normalizeClientIdKey(c.clientId)).filter(Boolean)
    );
    const fromPicRaw = activeBucket.rawValue;
    const effectiveIncludeUnassigned = !fromIsUnassigned && includeUnassignedJobs;
    const fromTokens = buildStaffPicMatchTokens(fromPicRaw, staff);

    // Exact target jobs matching the final DataContext execution predicate
    const targetJobs = cascadeToJobsAndCp204
      ? selectHandoverTargetJobs(jobs, {
          selectedClientDocIds: selectedClientIds,
          selectedNormClientIds: normIds,
          fromPic: fromPicRaw,
          staff,
          jobStatusScope,
          selectedCategories: selectedJobCategories,
          includeUnassignedJobs: effectiveIncludeUnassigned,
        })
      : [];

    for (const j of targetJobs) {
      const cat = resolveHandoverJobCategory(j);
      if (cat) selectedByCategory[cat] += 1;
    }

    // Per-category available counts + separate unassigned & other-staff transparency counts
    let fromStaffJobsCount = 0;
    let unassignedJobsCount = 0;
    let otherStaffJobsCount = 0;
    for (const j of jobs) {
      const belongsToSelected =
        (Boolean(j.clientDocId) && selectedClientIds.has(j.clientDocId!)) ||
        normIds.has(normalizeClientIdKey(j.clientId));
      if (!belongsToSelected) continue;
      if (!matchesHandoverJobStatus(j, jobStatusScope)) continue;
      const cat = resolveHandoverJobCategory(j);
      if (!cat) continue;

      const picMatch = classifyHandoverJobPic(j.taxPic, fromPicRaw, fromTokens);
      if (picMatch === 'from_staff' || (effectiveIncludeUnassigned && picMatch === 'unassigned')) {
        availableByCategory[cat] += 1;
      }

      if (selectedJobCategories.has(cat)) {
        if (picMatch === 'from_staff') {
          fromStaffJobsCount += 1;
        } else if (picMatch === 'unassigned') {
          unassignedJobsCount += 1;
        } else {
          otherStaffJobsCount += 1;
        }
      }
    }

    let activeCp204Available = 0;
    let allCp204Available = 0;
    let cp204Count = 0;
    for (const r of cp204Records) {
      if (!normIds.has(normalizeClientIdKey(r.clientId))) continue;
      allCp204Available += 1;
      if (matchesHandoverCp204Scope(r, 'active')) {
        activeCp204Available += 1;
      }
      if (cascadeToJobsAndCp204 && matchesHandoverCp204Scope(r, cp204Scope)) {
        cp204Count += 1;
      }
    }

    return {
      jobsCount: targetJobs.length,
      fromStaffJobsCount,
      unassignedJobsCount,
      otherStaffJobsCount,
      cp204Count,
      availableByCategory,
      selectedByCategory,
      activeCp204Available,
      allCp204Available,
    };
  }, [
    selectedClientIds,
    activeBucket,
    fromIsUnassigned,
    clients,
    jobs,
    cp204Records,
    staff,
    cascadeToJobsAndCp204,
    jobStatusScope,
    selectedJobCategories,
    includeUnassignedJobs,
    cp204Scope,
  ]);

  if (!open) return null;

  const handleChangeFromStaff = (nextKey: string) => {
    setFromKey(nextKey);
    setIncludeUnassignedJobs(false);
    setError(null);
    const bucket = fromBuckets.find((b) => b.key === nextKey);
    if (bucket) {
      setSelectedClientIds(new Set(bucket.clients.map((c) => c.id)));
    } else {
      setSelectedClientIds(new Set());
    }
  };

  const toggleClient = (docId: string) => {
    setSelectedClientIds((prev) => {
      const next = new Set(prev);
      if (next.has(docId)) {
        next.delete(docId);
      } else {
        next.add(docId);
      }
      return next;
    });
  };

  const handleSelectAllVisible = () => {
    setSelectedClientIds((prev) => {
      const next = new Set(prev);
      for (const c of visibleClients) next.add(c.id);
      return next;
    });
  };

  const handleDeselectAllVisible = () => {
    setSelectedClientIds((prev) => {
      const next = new Set(prev);
      for (const c of visibleClients) next.delete(c.id);
      return next;
    });
  };

  const toggleJobCategory = (cat: HandoverJobCategory) => {
    setSelectedJobCategories((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) {
        next.delete(cat);
      } else {
        next.add(cat);
      }
      return next;
    });
  };

  const handleSelectAllCategories = () => {
    setSelectedJobCategories(new Set(HANDOVER_JOB_CATEGORIES));
  };

  const handleClearCategories = () => {
    setSelectedJobCategories(new Set());
  };

  const handleToggleCp204Checkbox = (checked: boolean) => {
    if (checked) {
      setCp204Scope(lastEnabledCp204Scope);
    } else {
      setCp204Scope('none');
    }
  };

  const handleSelectCp204Scope = (scope: HandoverCp204Scope) => {
    setCp204Scope(scope);
    if (scope !== 'none') {
      setLastEnabledCp204Scope(scope);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBucket) {
      setError('Please select a From Staff portfolio.');
      return;
    }
    if (!toPic) {
      setError('Please select a To Staff assignee.');
      return;
    }
    if (selectedClientIds.size === 0) {
      setError('Please select at least one client to reassign.');
      return;
    }
    if (activeBucket.rawValue.trim().toUpperCase() === toPic.trim().toUpperCase()) {
      setError('From Staff and To Staff cannot be the same.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const res = await batchReassignClientPic({
        fromPic: activeBucket.rawValue,
        toPic,
        clientDocIds: Array.from(selectedClientIds),
        cascadeToJobsAndCp204,
        jobStatusScope,
        jobCategories: Array.from(selectedJobCategories),
        includeUnassignedJobs: !fromIsUnassigned && includeUnassignedJobs,
        cp204Scope,
        note: handoverNote.trim() || undefined,
      });

      const statusWord =
        jobStatusScope === 'open'
          ? 'open'
          : jobStatusScope === 'completed'
            ? 'completed'
            : 'all';
      const cp204Word = cp204Scope === 'active' ? 'active ' : '';

      const detailParts: string[] = [];
      if (cascadeToJobsAndCp204 && selectedJobCategories.size > 0) {
        detailParts.push(`${res.jobsUpdated} ${statusWord} job${res.jobsUpdated === 1 ? '' : 's'}`);
      }
      if (cascadeToJobsAndCp204 && cp204Scope !== 'none') {
        detailParts.push(`${res.cp204Updated} ${cp204Word}CP204`);
      }
      const cascadePart = detailParts.length > 0 ? ` (+ ${detailParts.join(', ')})` : '';

      showToast(
        `Reassigned ${res.clientsUpdated} client${res.clientsUpdated === 1 ? '' : 's'} from ${activeBucket.rawValue} to ${toPic}${cascadePart}.`,
        'success',
        5400
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to batch reassign client PIC.');
    } finally {
      setSubmitting(false);
    }
  };

  const allVisibleSelected =
    visibleClients.length > 0 && visibleClients.every((c) => selectedClientIds.has(c.id));

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 no-print">
      <div className="fixed inset-0 bg-slate-900/50" onClick={() => !submitting && onClose()} />
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="relative z-10 w-full max-w-2xl max-h-[90vh] flex flex-col bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-teal-50 border border-teal-200 flex items-center justify-center shrink-0">
              <ArrowLeftRight className="w-4 h-4 text-teal-700" />
            </div>
            <div className="min-w-0">
              <h3 className="font-display font-bold text-sm text-slate-900">
                Batch Portfolio Handover — Reassign Tax PIC
              </h3>
              <p className="text-[11px] text-slate-500">
                Transfer clients from an inactive or departing staff member to an active PIC in one
                audited batch.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700 rounded hover:bg-slate-200/60"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto flex-1 text-xs">
          {error && (
            <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* From -> To Dropdowns */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                From Staff (Current Tax PIC) *
              </label>
              <select
                value={fromKey}
                onChange={(e) => handleChangeFromStaff(e.target.value)}
                required
                className="w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-md text-slate-800 focus:outline-none focus:border-teal-700"
              >
                <option value="">— Select current PIC portfolio —</option>
                {fromBuckets.map((b) => (
                  <option key={b.key} value={b.key}>
                    {b.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                To Staff (New Active Tax PIC) *
              </label>
              <select
                value={toPic}
                onChange={(e) => {
                  setToPic(e.target.value);
                  setError(null);
                }}
                required
                className="w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-md text-slate-800 focus:outline-none focus:border-teal-700"
              >
                <option value="">— Select new active staff —</option>
                {toStaffOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Client Selection Checklist */}
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Users className="w-3.5 h-3.5 text-teal-700" />
                <span className="font-semibold text-slate-800">Clients to Transfer</span>
                {activeBucket && (
                  <span className="px-1.5 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200 font-mono text-[10px] font-semibold">
                    {selectedClientIds.size} / {activeBucket.clients.length} selected
                  </span>
                )}
              </div>

              {activeBucket && activeBucket.clients.length > 0 && (
                <div className="flex items-center gap-2">
                  <div className="relative">
                    <Search className="w-3 h-3 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={clientSearch}
                      onChange={(e) => setClientSearch(e.target.value)}
                      placeholder="Filter list..."
                      className="pl-6 pr-2 py-1 text-[11px] bg-white border border-slate-200 rounded w-36 focus:outline-none focus:border-teal-700"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={allVisibleSelected ? handleDeselectAllVisible : handleSelectAllVisible}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-teal-700 bg-white border border-slate-200 rounded hover:bg-teal-50"
                  >
                    {allVisibleSelected ? (
                      <>
                        <Square className="w-3 h-3" /> Deselect All
                      </>
                    ) : (
                      <>
                        <CheckSquare className="w-3 h-3" /> Select All
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>

            {!activeBucket ? (
              <div className="px-4 py-8 text-center text-slate-500">
                Choose a <span className="font-semibold text-slate-700">From Staff</span> above to
                preview and select their assigned clients.
              </div>
            ) : visibleClients.length === 0 ? (
              <div className="px-4 py-6 text-center text-slate-500">
                No clients match your search filter.
              </div>
            ) : (
              <div className="max-h-60 overflow-y-auto divide-y divide-slate-100">
                {visibleClients.map((c) => {
                  const checked = selectedClientIds.has(c.id);
                  return (
                    <label
                      key={c.id}
                      className={`flex items-center gap-2.5 px-3 py-2 cursor-pointer transition-colors ${
                        checked ? 'bg-teal-50/40 hover:bg-teal-50/70' : 'hover:bg-slate-50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleClient(c.id)}
                        className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                      />
                      <span className="font-mono font-semibold text-slate-800 w-16 shrink-0">
                        {c.clientId}
                      </span>
                      <span className="font-medium text-slate-900 truncate flex-1">
                        {c.clientName}
                      </span>
                      <span className="font-mono text-[11px] text-slate-500 shrink-0">
                        FYE {c.fye || '—'}
                      </span>
                      <div className="shrink-0">
                        <StatusPill group="CLIENT_STATUS" value={c.clientStatus} />
                      </div>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          {/* Handover Note (Optional) */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
              Handover Note (Optional)
            </label>
            <input
              type="text"
              maxLength={240}
              value={handoverNote}
              onChange={(e) => setHandoverNote(e.target.value)}
              placeholder="e.g. Staff departure handover, workload rebalancing, maternity cover..."
              className="w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-md text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-teal-700"
            />
          </div>

          {/* Granular Jobs & CP204 Handover Controls */}
          <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-3">
            {/* Master Toggle */}
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={cascadeToJobsAndCp204}
                onChange={(e) => setCascadeToJobsAndCp204(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
              />
              <div>
                <div className="font-semibold text-slate-800">
                  Also update PIC on Jobs &amp; CP204 records for selected clients
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  Choose which Job statuses, Job categories, and CP204 records to hand over alongside
                  Client Master records.
                </div>
              </div>
            </label>

            {cascadeToJobsAndCp204 && (
              <div className="pl-6 space-y-3 pt-1 border-t border-slate-200/80">
                {/* 1. Job Status Selector */}
                <div className="space-y-1.5 pt-2">
                  <div className="text-[11px] font-semibold text-slate-700">Job Status</div>
                  <div
                    role="radiogroup"
                    aria-label="Job Status Scope"
                    className="grid grid-cols-1 sm:grid-cols-3 gap-1.5"
                  >
                    {JOB_STATUS_OPTIONS.map((opt) => {
                      const active = jobStatusScope === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() => setJobStatusScope(opt.value)}
                          className={`px-2.5 py-1.5 rounded-md text-[11px] font-semibold border text-left sm:text-center transition-colors ${
                            active
                              ? 'bg-teal-700 text-white border-teal-700 shadow-xs'
                              : 'bg-white text-slate-700 border-slate-200 hover:border-teal-400 hover:bg-teal-50/40'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                  {jobStatusScope !== 'open' && (
                    <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1">
                      Completed historical jobs will also have their PIC updated. Previous PIC and
                      immutable handover history entries are preserved for audit trail.
                    </p>
                  )}
                </div>

                {/* 2. Job Category Multi-Select */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-slate-700">Job Categories</span>
                    <div className="flex items-center gap-2 text-[11px]">
                      <button
                        type="button"
                        onClick={handleSelectAllCategories}
                        disabled={selectedJobCategories.size === HANDOVER_JOB_CATEGORIES.length}
                        className="font-semibold text-teal-700 hover:text-teal-800 disabled:opacity-40"
                      >
                        Select All
                      </button>
                      <span className="text-slate-300">|</span>
                      <button
                        type="button"
                        onClick={handleClearCategories}
                        disabled={selectedJobCategories.size === 0}
                        className="font-semibold text-slate-600 hover:text-slate-800 disabled:opacity-40"
                      >
                        None
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                    {HANDOVER_JOB_CATEGORIES.map((cat) => {
                      const checked = selectedJobCategories.has(cat);
                      const countForCat = cascadeImpact.availableByCategory[cat];
                      return (
                        <label
                          key={cat}
                          className={`flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-md border cursor-pointer transition-colors ${
                            checked
                              ? 'bg-teal-50/70 border-teal-300 text-teal-900'
                              : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          <span className="flex items-center gap-1.5 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleJobCategory(cat)}
                              className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                            />
                            <span className="font-medium text-[11px] truncate">{cat}</span>
                          </span>
                          {selectedClientIds.size > 0 && (
                            <span
                              className={`font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                                checked
                                  ? 'bg-teal-100 text-teal-800'
                                  : 'bg-slate-100 text-slate-500'
                              }`}
                            >
                              {countForCat}
                            </span>
                          )}
                        </label>
                      );
                    })}
                  </div>

                  {/* Opt-in for Unassigned Jobs on Selected Clients (only when From Staff is a named PIC) */}
                  {activeBucket && !fromIsUnassigned && (
                    <div className="pt-1 flex flex-wrap items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-2 cursor-pointer text-[11px] text-slate-700">
                        <input
                          type="checkbox"
                          checked={includeUnassignedJobs}
                          onChange={(e) => setIncludeUnassignedJobs(e.target.checked)}
                          className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                        />
                        <span>Also include unassigned (blank PIC) jobs on selected clients</span>
                      </label>
                      {selectedClientIds.size > 0 && (
                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200">
                          {cascadeImpact.unassignedJobsCount} unassigned
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {/* 3. CP204 Records Checkbox & Status Option */}
                <div className="space-y-1.5 pt-1 border-t border-slate-200/70">
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={cp204Scope !== 'none'}
                        onChange={(e) => handleToggleCp204Checkbox(e.target.checked)}
                        className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                      />
                      <span className="text-[11px] font-semibold text-slate-700">
                        Update CP204 records
                      </span>
                    </label>
                    {selectedClientIds.size > 0 && (
                      <span className="text-[10px] font-mono text-slate-500">
                        {cascadeImpact.activeCp204Available} active · {cascadeImpact.allCp204Available}{' '}
                        total
                      </span>
                    )}
                  </div>
                  <div
                    role="radiogroup"
                    aria-label="CP204 Status Scope"
                    className="grid grid-cols-1 sm:grid-cols-3 gap-1.5"
                  >
                    {CP204_SCOPE_OPTIONS.map((opt) => {
                      const active = cp204Scope === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() => handleSelectCp204Scope(opt.value)}
                          className={`px-2.5 py-1.5 rounded-md text-[11px] font-semibold border text-left sm:text-center transition-colors ${
                            active
                              ? opt.value === 'none'
                                ? 'bg-slate-700 text-white border-slate-700'
                                : 'bg-teal-700 text-white border-teal-700 shadow-xs'
                              : 'bg-white text-slate-700 border-slate-200 hover:border-teal-400 hover:bg-teal-50/40'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

                {/* Dynamic Live Handover Summary Counter */}
            {selectedClientIds.size > 0 && (
              <div className="mt-2 p-2.5 rounded-md bg-white border border-slate-200 space-y-1.5 text-[11px]">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-700">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <Briefcase className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                    {!cascadeToJobsAndCp204 ? (
                      <span className="text-slate-500">Jobs untouched</span>
                    ) : selectedJobCategories.size === 0 ? (
                      <span className="text-slate-500">0 jobs (no category selected)</span>
                    ) : (
                      <>
                        <strong className="text-slate-900 font-mono">
                          {cascadeImpact.jobsCount}
                        </strong>{' '}
                        {JOB_STATUS_OPTIONS.find((o) => o.value === jobStatusScope)?.shortLabel}{' '}
                        job{cascadeImpact.jobsCount === 1 ? '' : 's'}
                        {activeBucket && !fromIsUnassigned && (
                          <span className="text-slate-500">
                            {' '}
                            for{' '}
                            <span className="font-semibold text-slate-700">
                              {activeBucket.rawValue}
                            </span>
                            {includeUnassignedJobs && cascadeImpact.unassignedJobsCount > 0
                              ? ` (${cascadeImpact.fromStaffJobsCount} ${activeBucket.rawValue} + ${cascadeImpact.unassignedJobsCount} unassigned)`
                              : ''}
                          </span>
                        )}{' '}
                        will be reassigned
                      </>
                    )}
                  </span>
                  <span className="text-slate-300">·</span>
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <FileSpreadsheet className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                    {!cascadeToJobsAndCp204 || cp204Scope === 'none' ? (
                      <span className="text-slate-500">CP204 untouched</span>
                    ) : (
                      <>
                        <strong className="text-slate-900 font-mono">
                          {cascadeImpact.cp204Count}
                        </strong>{' '}
                        {cp204Scope === 'active' ? 'active ' : ''}CP204 record
                        {cascadeImpact.cp204Count === 1 ? '' : 's'}
                        {cp204Scope === 'all' ? ' (all)' : ''} will be reassigned
                      </>
                    )}
                  </span>
                </div>

                {cascadeToJobsAndCp204 && selectedJobCategories.size > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5 pl-5">
                    {HANDOVER_JOB_CATEGORIES.filter((cat) => selectedJobCategories.has(cat)).map(
                      (cat) => (
                        <span
                          key={cat}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 text-[10px] font-medium"
                        >
                          <span>{cat}:</span>
                          <span className="font-mono font-semibold text-slate-900">
                            {cascadeImpact.selectedByCategory[cat]}
                          </span>
                        </span>
                      )
                    )}
                  </div>
                )}

                {cascadeToJobsAndCp204 &&
                  selectedJobCategories.size > 0 &&
                  ((!fromIsUnassigned && !includeUnassignedJobs && cascadeImpact.unassignedJobsCount > 0) ||
                    cascadeImpact.otherStaffJobsCount > 0) && (
                    <div className="pl-5 text-[10px] text-slate-500">
                      Excluded on selected clients:{' '}
                      {[
                        !fromIsUnassigned && !includeUnassignedJobs && cascadeImpact.unassignedJobsCount > 0
                          ? `${cascadeImpact.unassignedJobsCount} unassigned`
                          : null,
                        cascadeImpact.otherStaffJobsCount > 0
                          ? `${cascadeImpact.otherStaffJobsCount} assigned to other staff`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  )}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3">
          <div className="text-[11px] text-slate-500">
            Client PIC history, job previous PIC, and audit trail entries are logged automatically.
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !activeBucket || !toPic || selectedClientIds.size === 0}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md disabled:opacity-50"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              {submitting
                ? 'Transferring...'
                : `Reassign ${selectedClientIds.size} Client${selectedClientIds.size === 1 ? '' : 's'}`}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
