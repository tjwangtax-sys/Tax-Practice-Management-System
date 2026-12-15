import React, { useMemo, useState } from 'react';
import {
  Briefcase,
  ClipboardList,
  AlertTriangle,
  CalendarClock,
  MailWarning,
  Search,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  ChevronsDownUp,
  ChevronsUpDown,
  ArrowRight,
  ExternalLink,
} from 'lucide-react';
import {
  formatCurrencyRM,
  NavigationFilterPreset,
  NavRoute,
  safeNum,
  TaxJob,
  TaxPaymentFollowUpStatus,
  TaxPaymentRecord,
} from '../../types/tpms';
import { useAuth } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import { extractFyeMonth, formatDateDDMMYYYY, isIsoDateString } from '../../lib/deadlineUtils';
import {
  ACTIVE_COMPLIANCE_STATUS_FILTER,
  buildClientLookupMap,
  buildLoggedInStaffMatchKeys,
  findMatchedClient,
  getClientAttentionHintByLookup,
  getClientNameHighlightClassByLookup,
  getCurrentWeekRangeIso,
  getEffectiveJobDeadline,
  isClientInactive,
  isCp204InScopeCorporateClient,
  isFormCSubmittedStatus,
  isJobAssignedToLoggedInStaff,
  isJobDueThisWeek,
  isJobOpenForWork,
  isMitrsCompletedStatus,
  normalizeClientIdKey,
  resolveJobDisplayFye,
} from '../../lib/jobUtils';

interface DashboardViewProps {
  onNavigate: (route: NavRoute, preset?: Omit<NavigationFilterPreset, 'nonce'>) => void;
}

const CLOSED_CORR_STATUSES = new Set(['completed', 'no action required', 'cancelled']);

const MONTH_SHORT_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function addMonthsToYearMonth(
  year: number,
  month1Based: number,
  deltaMonths: number
): { year: number; month: number } {
  const zeroBased = year * 12 + (month1Based - 1) + deltaMonths;
  const targetYear = Math.floor(zeroBased / 12);
  const targetMonth = ((zeroBased % 12) + 12) % 12 + 1;
  return { year: targetYear, month: targetMonth };
}

function daysBetweenIso(earlierIso: string, laterIso: string): number {
  const d1 = new Date(`${earlierIso}T00:00:00Z`).getTime();
  const d2 = new Date(`${laterIso}T00:00:00Z`).getTime();
  if (Number.isNaN(d1) || Number.isNaN(d2)) return 0;
  return Math.round((d2 - d1) / (1000 * 60 * 60 * 24));
}

function isSpecialIncludedStatus(status: string | undefined): boolean {
  const s = (status || '').trim().toLowerCase();
  return s.includes('re-appoint') || s.includes('reappoint');
}

type PanelKey = 'cp204' | 'formC' | 'payments' | 'overdueJobs' | 'overdueCorr';

function getPaymentFollowUpBadgeClass(status: TaxPaymentFollowUpStatus): string {
  switch (status) {
    case 'Verified Paid':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'Paid - Pending Verification':
      return 'bg-sky-50 text-sky-800 border-sky-200';
    case 'Reminder Sent':
      return 'bg-blue-50 text-blue-800 border-blue-200';
    case 'Partially Paid':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'Overdue':
      return 'bg-rose-50 text-rose-800 border-rose-200';
    case 'Self-Payment':
      return 'bg-slate-100 text-indigo-800 border-indigo-200';
    case 'On Hold':
      return 'bg-slate-100 text-slate-600 border-slate-200';
    default:
      return 'bg-amber-50/70 text-amber-900 border-amber-200';
  }
}

export const DashboardView: React.FC<DashboardViewProps> = ({ onNavigate }) => {
  const { user, staffProfile } = useAuth();
  const {
    clients,
    settings,
    jobs,
    cp204Records,
    taxPayments,
    correspondenceRecords,
    refreshAll,
    refreshing,
    lastRefreshedAt,
  } = useData();

  const [quickSearch, setQuickSearch] = useState('');
  const [timelineNonce, setTimelineNonce] = useState(0);
  const [openPanels, setOpenPanels] = useState<Record<PanelKey, boolean>>({
    cp204: true,
    formC: true,
    payments: true,
    overdueJobs: true,
    overdueCorr: true,
  });

  const now = useMemo(() => new Date(), [timelineNonce]);
  const todayStr = useMemo(() => {
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }, [now]);

  const weekRange = useMemo(() => getCurrentWeekRangeIso(now), [now]);

  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1; // 1..12
  const currentYm = todayStr.slice(0, 7);
  const currentMonthLabel = `${MONTH_SHORT_NAMES[currentMonth - 1]} ${currentYear}`;
  const myStaffMatchKeys = useMemo(
    () =>
      buildLoggedInStaffMatchKeys({
        staffId: staffProfile?.staffId,
        staffName: staffProfile?.staffName,
        email: staffProfile?.email,
        userEmail: user?.email,
        displayName: user?.displayName,
      }),
    [staffProfile, user]
  );

  const allCollapsed = Object.values(openPanels).every((v) => !v);
  const togglePanel = (key: PanelKey) =>
    setOpenPanels((prev) => ({ ...prev, [key]: !prev[key] }));
  const setAllPanels = (open: boolean) =>
    setOpenPanels({
      cp204: open,
      formC: open,
      payments: open,
      overdueJobs: open,
      overdueCorr: open,
    });

  const handleRefreshTimeline = () => {
    setTimelineNonce((n) => n + 1);
    refreshAll();
  };

  // Active Corporate clients for CP204 timeline (Active / blank and Re-appoint only, or Settings override)
  const inScopeCp204Clients = useMemo(
    () => clients.filter((c) => isCp204InScopeCorporateClient(c.clientStatus, c.category)),
    [clients, settings]
  );

  // Inactive / excluded Corporate clients (Inactive, Strike-Off, Winding-Up, Resigned, etc.)
  const excludedCorporateClients = useMemo(
    () =>
      clients.filter((c) => c.category === 'Corporate' && isClientInactive(c.clientStatus, settings)),
    [clients, settings]
  );

  // Normalized Client ID lookup matching JobsModuleView ("C 1085" === "C1085")
  const clientLookup = useMemo(() => buildClientLookupMap(clients), [clients]);

  // Open jobs + Overdue + Due Today + My Work This Week + My Incomplete Jobs
  const {
    myWorkThisWeekCount,
    myIncompleteJobsCount,
    myOverdueCount,
    allOverdueJobs,
    dueTodayCount,
    overdueCorrespondence,
  } = useMemo(() => {
    const openJobs = jobs.filter(isJobOpenForWork);
    const overdue: Array<TaxJob & { effectiveDeadline: string; daysOverdue: number }> = [];
    let dueToday = 0;
    let myThisWeek = 0;
    let myIncomplete = 0;
    let myOverdue = 0;

    for (const j of openJobs) {
      const dl = getEffectiveJobDeadline(j);
      const isOverdue = Boolean(dl && dl < todayStr);
      const isDueToday = Boolean(dl && dl === todayStr);
      const isMine = isJobAssignedToLoggedInStaff(j, myStaffMatchKeys);

      if (isOverdue) {
        overdue.push({
          ...j,
          effectiveDeadline: dl,
          daysOverdue: daysBetweenIso(dl, todayStr),
        });
      }
      if (isDueToday) dueToday += 1;
      if (isMine) {
        myIncomplete += 1;
        if (isOverdue) myOverdue += 1;
        if (isJobDueThisWeek(j, weekRange.weekStartIso, weekRange.weekEndIso)) {
          myThisWeek += 1;
        }
      }
    }

    // Most recently overdue open jobs first (latest effectiveDeadline descending)
    overdue.sort((a, b) => b.effectiveDeadline.localeCompare(a.effectiveDeadline));

    const overdueCorr = correspondenceRecords
      .filter((c) => {
        const statusLower = (c.actionStatus || '').trim().toLowerCase();
        if (CLOSED_CORR_STATUSES.has(statusLower)) return false;
        return isIsoDateString(c.dueDate) && c.dueDate < todayStr;
      })
      .map((c) => ({
        ...c,
        daysOverdue: daysBetweenIso(c.dueDate, todayStr),
      }))
      .sort((a, b) => b.dueDate.localeCompare(a.dueDate));

    return {
      myWorkThisWeekCount: myThisWeek,
      myIncompleteJobsCount: myIncomplete,
      myOverdueCount: myOverdue,
      allOverdueJobs: overdue,
      dueTodayCount: dueToday,
      overdueCorrespondence: overdueCorr,
    };
  }, [jobs, correspondenceRecords, todayStr, myStaffMatchKeys, weekRange]);

  // 1. Current Month Focus — CP204 / CP204A Timeline (Active, Re-appoint, WIP-Strike Off, WIP-Winding Up corporate clients)
  const cp204TimelineRows = useMemo(() => {
    const defs = [
      { category: 'CP204 Initial', offsetMonths: 13 },
      { category: 'CP204A 6th', offsetMonths: 6 },
      { category: 'CP204A 9th', offsetMonths: 3 },
      { category: 'CP204A 11th', offsetMonths: 1 },
    ];

    return defs.map((def) => {
      const target = addMonthsToYearMonth(currentYear, currentMonth, def.offsetMonths);
      const fyeMonthStr = String(target.month).padStart(2, '0');
      const targetYa = String(target.year);

      const matchingClients = inScopeCp204Clients.filter(
        (c) => extractFyeMonth(c.fye) === target.month
      );

      // Track included WIP-Strike Off / WIP-Winding Up / Re-appoint clients for subtle note
      const includedSpecialCounts = new Map<string, number>();
      const includedSpecialLines: string[] = [];
      for (const mc of matchingClients) {
        const rawStatus = (mc.clientStatus || '').trim();
        if (isSpecialIncludedStatus(rawStatus)) {
          includedSpecialCounts.set(rawStatus, (includedSpecialCounts.get(rawStatus) || 0) + 1);
          includedSpecialLines.push(
            `${mc.clientId ? `${mc.clientId} ` : ''}${mc.clientName} (${rawStatus})`
          );
        }
      }
      const includedSpecialNote =
        includedSpecialCounts.size > 0
          ? `incl. ${Array.from(includedSpecialCounts.entries())
              .map(([label, count]) => `${count} ${label}`)
              .join(', ')}`
          : '';
      const includedSpecialTooltip =
        includedSpecialLines.length > 0 ? includedSpecialLines.join('\n') : undefined;

      const excludedForFye = excludedCorporateClients.filter(
        (c) => extractFyeMonth(c.fye) === target.month
      );
      const excludedCounts = new Map<string, number>();
      const excludedClientLines: string[] = [];
      for (const ec of excludedForFye) {
        const label = (ec.clientStatus || 'Other').trim() || 'Other';
        excludedCounts.set(label, (excludedCounts.get(label) || 0) + 1);
        excludedClientLines.push(`${ec.clientId ? `${ec.clientId} ` : ''}${ec.clientName} (${label})`);
      }
      const excludedStatusNote =
        excludedCounts.size > 0
          ? `excl. ${Array.from(excludedCounts.entries())
              .map(([label, count]) => `${count} ${label}`)
              .join(', ')}`
          : '';
      const excludedStatusTooltip =
        excludedClientLines.length > 0 ? excludedClientLines.join('\n') : undefined;

      // Match against cp204Records for targetYa & fyeMonth using normalized Client ID (with Client Master FYE fallback)
      const trackedClientIds = new Set<string>();
      for (const rec of cp204Records) {
        const matchedClient = findMatchedClient({ clientId: rec.clientId }, clientLookup);
        const recFye = extractFyeMonth(rec.fye || matchedClient?.fye);
        if ((rec.ya || '').trim() === targetYa && recFye === target.month) {
          const normKey = normalizeClientIdKey(rec.clientId);
          if (normKey) trackedClientIds.add(normKey);
        }
      }

      const companiesCount = matchingClients.length;
      const foundCount = matchingClients.filter((c) => {
        const normKey = normalizeClientIdKey(c.clientId);
        return Boolean(normKey && trackedClientIds.has(normKey));
      }).length;

      let trackerStatus: 'Tracker records found' | 'Some tracker records missing' | 'No tracker records';
      if (companiesCount === 0 || foundCount === 0) {
        trackerStatus = 'No tracker records';
      } else if (foundCount >= companiesCount) {
        trackerStatus = 'Tracker records found';
      } else {
        trackerStatus = 'Some tracker records missing';
      }

      return {
        category: def.category,
        fyeMonth: target.month,
        fyeMonthStr,
        targetYa,
        dueMonth: currentMonthLabel,
        companiesCount,
        foundCount,
        trackerStatus,
        includedSpecialNote,
        includedSpecialTooltip,
        excludedStatusNote,
        excludedStatusTooltip,
      };
    });
  }, [
    inScopeCp204Clients,
    excludedCorporateClients,
    cp204Records,
    clientLookup,
    currentYear,
    currentMonth,
    currentMonthLabel,
  ]);

  // 2. Current Month Focus — Form C & MITRS Timeline
  const formCMitrsTimelineRows = useMemo(() => {
    const defs = [
      { category: 'Form C' as const, backMonths: 8 },
      { category: 'MITRS' as const, backMonths: 9 },
    ];

    return defs.map((def) => {
      // Form C: FYE + 8m === currentMonth; MITRS: FYE + 9m === currentMonth
      const target = addMonthsToYearMonth(currentYear, currentMonth, -def.backMonths);
      const fyeMonthStr = String(target.month).padStart(2, '0');
      const targetYa = String(target.year);

      // Count all Corporate Form C / MITRS compliance jobs matching target FYE & YA,
      // excluding only clients whose Client Status is explicitly Resigned or Inactive.
      const matchingJobs = jobs.filter((j) => {
        const isCorp =
          j.module === 'Corporate' || j.jobType === 'Form C' || j.jobType === 'MITRS';
        if (!isCorp) return false;
        if ((j.ya || '').trim() !== targetYa) return false;

        const displayFye = resolveJobDisplayFye(j, clientLookup);
        if (extractFyeMonth(displayFye) !== target.month) return false;

        const matchedClient = findMatchedClient(j, clientLookup);
        if (matchedClient && isClientInactive(matchedClient.clientStatus)) {
          return false;
        }
        return true;
      });

      const companiesCount = matchingJobs.length;
      let submittedCount = 0;
      const specialStatusCounts = new Map<string, number>();
      const specialStatusClients: string[] = [];

      for (const job of matchingJobs) {
        if (def.category === 'Form C') {
          const fcDone =
            isFormCSubmittedStatus(job.formCStatus) ||
            (job.status || '').trim().toLowerCase() === 'completed';
          if (fcDone) submittedCount += 1;
        } else {
          const mitrsDone =
            isMitrsCompletedStatus(job.mitrsStatus) ||
            (job.status || '').trim().toLowerCase() === 'completed';
          if (mitrsDone) submittedCount += 1;
        }

        const matchedClient = findMatchedClient(job, clientLookup);
        const rawStatus = (matchedClient?.clientStatus || '').trim();
        if (isSpecialIncludedStatus(rawStatus)) {
          specialStatusCounts.set(rawStatus, (specialStatusCounts.get(rawStatus) || 0) + 1);
          specialStatusClients.push(
            `${job.clientId ? `${job.clientId} ` : ''}${job.clientName} (${rawStatus})`
          );
        }
      }

      const specialStatusNote =
        specialStatusCounts.size > 0
          ? `incl. ${Array.from(specialStatusCounts.entries())
              .map(([label, count]) => `${count} ${label}`)
              .join(', ')}`
          : '';
      const specialStatusTooltip =
        specialStatusClients.length > 0 ? specialStatusClients.join('\n') : undefined;

      let trackerStatus: 'All submitted' | 'Pending' | 'Mixed status';
      if (companiesCount === 0 || submittedCount === 0) {
        trackerStatus = 'Pending';
      } else if (submittedCount >= companiesCount) {
        trackerStatus = 'All submitted';
      } else {
        trackerStatus = 'Mixed status';
      }

      return {
        category: def.category,
        fyeMonth: target.month,
        fyeMonthStr,
        targetYa,
        dueMonth: currentMonthLabel,
        companiesCount,
        submittedCount,
        trackerStatus,
        specialStatusNote,
        specialStatusTooltip,
      };
    });
  }, [jobs, clientLookup, currentYear, currentMonth, currentMonthLabel]);

  // 3. Current Month Focus — Tax Payment Monitor (in-memory taxPayments, no extra Firestore queries)
  const { paymentMetrics, duePaymentsQueue } = useMemo(() => {
    let dueThisMonthCount = 0;
    let dueThisMonthAmount = 0;
    let selfPaymentThisMonthCount = 0;
    let paidToLhdnThisMonthAmount = 0;
    let clientCollectedPendingLhdnAmount = 0;
    let pendingFollowUpCount = 0;
    let pendingFollowUpAmount = 0;
    let reminderSentCount = 0;
    let overdueUnpaidCount = 0;
    let overdueUnpaidAmount = 0;

    const queue: Array<TaxPaymentRecord & { isOverdue: boolean; daysOverdue: number }> = [];

    for (const p of taxPayments) {
      const dueDate = (p.dueDate || '').trim();
      const isDueThisMonth = dueDate.startsWith(currentYm);
      const due = safeNum(p.amountDue);
      const paid = safeNum(p.amountPaid);
      const outstanding = safeNum(p.outstandingAmount);
      const isPaidToLhdnDone =
        p.verificationStatus === 'Verified' || p.followUpStatus === 'Verified Paid';
      const isSelfPayment = p.followUpStatus === 'Self-Payment';
      const isActionableUnpaid = outstanding > 0 && !isPaidToLhdnDone && !isSelfPayment;
      const isOverdue = isActionableUnpaid && Boolean(dueDate) && dueDate < todayStr;

      if (isDueThisMonth) {
        dueThisMonthCount += 1;
        dueThisMonthAmount += due;
        if (isSelfPayment) {
          selfPaymentThisMonthCount += 1;
        }
        if (isPaidToLhdnDone) {
          paidToLhdnThisMonthAmount += paid > 0 ? paid : due;
        } else if (!isSelfPayment) {
          if (paid > 0) {
            clientCollectedPendingLhdnAmount += paid;
          }
          if (outstanding > 0) {
            pendingFollowUpCount += 1;
            pendingFollowUpAmount += outstanding;
            if (p.followUpStatus === 'Reminder Sent') {
              reminderSentCount += 1;
            }
          }
        }
      }

      if (isOverdue) {
        overdueUnpaidCount += 1;
        overdueUnpaidAmount += outstanding;
      }

      if (isActionableUnpaid && (isOverdue || isDueThisMonth)) {
        queue.push({
          ...p,
          isOverdue,
          daysOverdue: isOverdue ? daysBetweenIso(dueDate, todayStr) : 0,
        });
      }
    }

    queue.sort((a, b) => {
      const dateCmp = (a.dueDate || '9999-99-99').localeCompare(b.dueDate || '9999-99-99');
      if (dateCmp !== 0) return dateCmp;
      return a.clientName.localeCompare(b.clientName);
    });

    return {
      paymentMetrics: {
        dueThisMonthCount,
        dueThisMonthAmount,
        selfPaymentThisMonthCount,
        paidToLhdnThisMonthAmount,
        clientCollectedPendingLhdnAmount,
        pendingFollowUpCount,
        pendingFollowUpAmount,
        reminderSentCount,
        overdueUnpaidCount,
        overdueUnpaidAmount,
      },
      duePaymentsQueue: queue,
    };
  }, [taxPayments, currentYm, todayStr]);

  // Apply quick search across tables
  const q = quickSearch.trim().toLowerCase();

  const visibleDuePayments = useMemo(() => {
    const filtered = q
      ? duePaymentsQueue.filter((p) =>
          [
            p.paymentId,
            p.clientName,
            p.clientId,
            p.paymentType,
            p.ya,
            p.pic,
            p.referenceCaseNo,
            p.followUpStatus,
          ]
            .join(' ')
            .toLowerCase()
            .includes(q)
        )
      : duePaymentsQueue;
    return filtered.slice(0, 10);
  }, [duePaymentsQueue, q]);

  const visibleOverdueJobs = useMemo(() => {
    const filtered = q
      ? allOverdueJobs.filter((j) =>
          [j.clientName, j.clientId, j.jobCode, j.jobType, j.ya, j.taxPic, j.status]
            .join(' ')
            .toLowerCase()
            .includes(q)
        )
      : allOverdueJobs;
    return filtered.slice(0, 10);
  }, [allOverdueJobs, q]);

  const visibleOverdueCorr = useMemo(() => {
    if (!q) return overdueCorrespondence;
    return overdueCorrespondence.filter((c) =>
      [
        c.correspondenceId,
        c.clientName,
        c.category,
        c.letterType,
        c.letterSubject,
        c.pic,
        c.actionStatus,
      ]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [overdueCorrespondence, q]);

  const visibleCp204Timeline = useMemo(() => {
    if (!q) return cp204TimelineRows;
    return cp204TimelineRows.filter((r) =>
      `${r.category} FYE ${r.fyeMonth} YA ${r.targetYa} ${r.dueMonth} ${r.trackerStatus}`
        .toLowerCase()
        .includes(q)
    );
  }, [cp204TimelineRows, q]);

  const visibleFormCTimeline = useMemo(() => {
    if (!q) return formCMitrsTimelineRows;
    return formCMitrsTimelineRows.filter((r) =>
      `${r.category} FYE ${r.fyeMonth} YA ${r.targetYa} ${r.dueMonth} ${r.trackerStatus}`
        .toLowerCase()
        .includes(q)
    );
  }, [formCMitrsTimelineRows, q]);

  return (
    <div className="space-y-4">
      {/* Header + Quick Search + Collapse/Expand Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900">Practice Dashboard</h1>
          <p className="text-xs text-slate-500">
            Current Month Focus ({currentMonthLabel}) & overdue compliance action queue.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={quickSearch}
              onChange={(e) => setQuickSearch(e.target.value)}
              placeholder="Quick search dashboard..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
            />
          </div>
          <button
            type="button"
            onClick={() => setAllPanels(allCollapsed)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap"
          >
            {allCollapsed ? (
              <>
                <ChevronsUpDown className="w-3.5 h-3.5 text-slate-500" />
                Expand all
              </>
            ) : (
              <>
                <ChevronsDownUp className="w-3.5 h-3.5 text-slate-500" />
                Collapse all
              </>
            )}
          </button>
        </div>
      </div>

      {/* Top 5 Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <button
          type="button"
          onClick={() =>
            onNavigate('all-jobs', {
              assignedToMe: true,
              dueThisWeek: true,
              openOnly: true,
            })
          }
          className="text-left bg-white border border-slate-200 rounded-lg p-4 hover:border-teal-400 transition-colors"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              My Work This Week
            </span>
            <Briefcase className="w-4 h-4 text-teal-700" />
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
            {myWorkThisWeekCount}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Open jobs due Mon–Sun ({formatDateDDMMYYYY(weekRange.weekStartIso).slice(0, 5)} –{' '}
            {formatDateDDMMYYYY(weekRange.weekEndIso).slice(0, 5)})
          </div>
        </button>

        <button
          type="button"
          onClick={() =>
            onNavigate('all-jobs', {
              assignedToMe: true,
              openOnly: true,
            })
          }
          className="text-left bg-white border border-slate-200 rounded-lg p-4 hover:border-teal-400 transition-colors"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              My Incomplete Jobs
            </span>
            <ClipboardList className="w-4 h-4 text-indigo-700" />
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
            {myIncompleteJobsCount}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            All open jobs assigned to you
            {myOverdueCount > 0 ? (
              <span className="text-rose-700 font-medium"> • {myOverdueCount} overdue</span>
            ) : null}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('all-jobs', { overdueOnly: true, openOnly: true })}
          className="text-left bg-white border border-slate-200 rounded-lg p-4 hover:border-rose-300 transition-colors"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Overdue Jobs
            </span>
            <AlertTriangle className="w-4 h-4 text-rose-600" />
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-rose-700">
            {allOverdueJobs.length}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Open jobs past Final Applicable Deadline
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('all-jobs', { dueTodayOnly: true, openOnly: true })}
          className="text-left bg-white border border-slate-200 rounded-lg p-4 hover:border-amber-300 transition-colors"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Due Today
            </span>
            <CalendarClock className="w-4 h-4 text-amber-600" />
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-amber-700">
            {dueTodayCount}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Deadlines falling on {formatDateDDMMYYYY(todayStr)}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('correspondence')}
          className="text-left bg-white border border-slate-200 rounded-lg p-4 hover:border-rose-300 transition-colors"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Overdue Correspondence
            </span>
            <MailWarning className="w-4 h-4 text-rose-600" />
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-rose-700">
            {overdueCorrespondence.length}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            LHDN / SSM / client letters past due date
          </div>
        </button>
      </div>

      {/* Collapsible Panel 1: Current Month Focus — CP204 / CP204A Timeline */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Current Month Focus — CP204 / CP204A Timeline
            </h2>
            <p className="text-[11px] text-slate-500">
              Active corporate clients (Active &amp; Re-appoint; excluding Inactive, Strike-Off, Winding-Up &amp; Resigned) with CP204 Initial or Revision due in {currentMonthLabel}.
              {lastRefreshedAt ? ` Updated ${lastRefreshedAt.toLocaleTimeString('en-MY', { hour: '2-digit', minute: '2-digit' })}.` : ''}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleRefreshTimeline}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-100 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh timeline
            </button>
            <button
              type="button"
              onClick={() => togglePanel('cp204')}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-md hover:bg-slate-100 whitespace-nowrap"
            >
              {openPanels.cp204 ? (
                <>
                  Hide <ChevronUp className="w-3.5 h-3.5" />
                </>
              ) : (
                <>
                  Show <ChevronDown className="w-3.5 h-3.5" />
                </>
              )}
            </button>
          </div>
        </div>

        {openPanels.cp204 && (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-slate-50/70 border-b border-slate-200">
                <tr className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-2 px-4">Category</th>
                  <th className="py-2 px-4">FYE</th>
                  <th className="py-2 px-4">Due Month</th>
                  <th className="py-2 px-4 text-right">Companies</th>
                  <th className="py-2 px-4">Tracker status</th>
                  <th className="py-2 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {visibleCp204Timeline.map((row) => {
                  const statusClass =
                    row.trackerStatus === 'Tracker records found'
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : row.trackerStatus === 'Some tracker records missing'
                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : 'bg-slate-100 text-slate-600 border-slate-200';
                  return (
                    <tr key={row.category} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4 font-medium text-slate-900 whitespace-nowrap">
                        {row.category}
                        <span className="ml-2 text-[10px] font-mono text-slate-400">
                          YA {row.targetYa}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        Month {row.fyeMonth} ({MONTH_SHORT_NAMES[row.fyeMonth - 1]})
                      </td>
                      <td className="py-2.5 px-4 text-slate-700 whitespace-nowrap">
                        {row.dueMonth}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                        <div>
                          {row.companiesCount}
                          {row.companiesCount > 0 && (
                            <span className="text-[10px] font-normal text-slate-400 ml-1">
                              ({row.foundCount} tracked)
                            </span>
                          )}
                        </div>
                        {row.includedSpecialNote && (
                          <div
                            className="text-[10px] font-normal font-sans text-amber-700 mt-0.5"
                            title={row.includedSpecialTooltip}
                          >
                            {row.includedSpecialNote}
                          </div>
                        )}
                        {row.excludedStatusNote && (
                          <div
                            className="text-[10px] font-normal font-sans text-slate-400 mt-0.5"
                            title={row.excludedStatusTooltip}
                          >
                            {row.excludedStatusNote}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-medium ${statusClass}`}
                        >
                          {row.trackerStatus}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => {
                            if (row.foundCount >= row.companiesCount && row.companiesCount > 0) {
                              onNavigate('cp204', {
                                fye: row.fyeMonthStr,
                                ya: row.targetYa,
                                clientStatus: ACTIVE_COMPLIANCE_STATUS_FILTER,
                              });
                            } else {
                              onNavigate('client-master', {
                                category: 'Corporate',
                                fye: row.fyeMonthStr,
                                clientStatus: ACTIVE_COMPLIANCE_STATUS_FILTER,
                              });
                            }
                          }}
                          className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-900 hover:underline"
                        >
                          View companies
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Collapsible Panel 2: Current Month Focus — Form C & MITRS Timeline */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Current Month Focus — Form C & MITRS Timeline
            </h2>
            <p className="text-[11px] text-slate-500">
              Form C (FYE + 8 months) and MITRS (FYE + 9 months, statutory timeline) due in{' '}
              {currentMonthLabel}.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleRefreshTimeline}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-100 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh timeline
            </button>
            <button
              type="button"
              onClick={() => togglePanel('formC')}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-md hover:bg-slate-100 whitespace-nowrap"
            >
              {openPanels.formC ? (
                <>
                  Hide <ChevronUp className="w-3.5 h-3.5" />
                </>
              ) : (
                <>
                  Show <ChevronDown className="w-3.5 h-3.5" />
                </>
              )}
            </button>
          </div>
        </div>

        {openPanels.formC && (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-slate-50/70 border-b border-slate-200">
                <tr className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-2 px-4">Category</th>
                  <th className="py-2 px-4">FYE</th>
                  <th className="py-2 px-4">Due Month</th>
                  <th className="py-2 px-4 text-right">Companies</th>
                  <th className="py-2 px-4">Tracker status</th>
                  <th className="py-2 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {visibleFormCTimeline.map((row) => {
                  const statusClass =
                    row.trackerStatus === 'All submitted'
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : row.trackerStatus === 'Mixed status'
                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : 'bg-rose-50 text-rose-800 border-rose-200';
                  return (
                    <tr key={row.category} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4 font-medium text-slate-900 whitespace-nowrap">
                        {row.category}
                        <span className="ml-2 text-[10px] font-mono text-slate-400">
                          YA {row.targetYa}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {row.fyeMonth} ({MONTH_SHORT_NAMES[row.fyeMonth - 1]})
                      </td>
                      <td className="py-2.5 px-4 text-slate-700 whitespace-nowrap">
                        {row.dueMonth}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                        <div>
                          {row.companiesCount}
                          {row.companiesCount > 0 && (
                            <span className="text-[10px] font-normal text-slate-400 ml-1">
                              ({row.submittedCount} submitted)
                            </span>
                          )}
                        </div>
                        {row.specialStatusNote && (
                          <div
                            className="text-[10px] font-normal font-sans text-amber-700/90 mt-0.5"
                            title={row.specialStatusTooltip}
                          >
                            {row.specialStatusNote}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-medium ${statusClass}`}
                        >
                          {row.trackerStatus}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() =>
                            onNavigate('corporate', { fye: row.fyeMonthStr, ya: row.targetYa })
                          }
                          className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-900 hover:underline"
                        >
                          View companies
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Collapsible Panel 3: Current Month Focus — Tax Payment Monitor */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Current Month Focus — Tax Payment Monitor ({currentMonthLabel})
            </h2>
            <p className="text-[11px] text-slate-500">
              Engaged client CP204 / CP500 instalments and tax balances due in {currentMonthLabel} or overdue.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('tax-payment-monitor')}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-teal-700 bg-white border border-slate-200 rounded-md hover:bg-slate-100 whitespace-nowrap"
            >
              Open Tax Payment Monitor <ArrowRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => togglePanel('payments')}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-md hover:bg-slate-100 whitespace-nowrap"
            >
              {openPanels.payments ? (
                <>
                  Hide <ChevronUp className="w-3.5 h-3.5" />
                </>
              ) : (
                <>
                  Show <ChevronDown className="w-3.5 h-3.5" />
                </>
              )}
            </button>
          </div>
        </div>

        {openPanels.payments && (
          <div>
            {/* 4-Column Monthly & Overdue Summary Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 p-3.5 border-b border-slate-200 bg-teal-50/30">
              <button
                type="button"
                onClick={() => onNavigate('tax-payment-monitor', { dueMonth: currentYm })}
                className="text-left bg-white border border-teal-100 rounded-md px-3 py-2 hover:border-teal-400 transition-colors cursor-pointer"
              >
                <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                  DUE THIS MONTH
                </div>
                <div className="mt-0.5 flex items-baseline justify-between gap-2">
                  <span className="font-mono tabular-nums text-sm font-bold text-slate-900">
                    {formatCurrencyRM(paymentMetrics.dueThisMonthAmount)}
                  </span>
                  <span className="text-[11px] font-mono text-slate-500 whitespace-nowrap">
                    {paymentMetrics.dueThisMonthCount} item
                    {paymentMetrics.dueThisMonthCount === 1 ? '' : 's'}
                    {paymentMetrics.selfPaymentThisMonthCount > 0
                      ? ` · ${paymentMetrics.selfPaymentThisMonthCount} self-pay`
                      : ''}
                  </span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => onNavigate('tax-payment-monitor', { dueMonth: currentYm })}
                className="text-left bg-white border border-teal-100 rounded-md px-3 py-2 hover:border-emerald-400 transition-colors cursor-pointer"
              >
                <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                  PAID TO LHDN DONE
                </div>
                <div className="mt-0.5 flex items-baseline justify-between gap-2">
                  <span className="font-mono tabular-nums text-sm font-bold text-emerald-700">
                    {formatCurrencyRM(paymentMetrics.paidToLhdnThisMonthAmount)}
                  </span>
                  <span className="text-[10px] font-mono text-sky-700 whitespace-nowrap">
                    Client Collected {formatCurrencyRM(paymentMetrics.clientCollectedPendingLhdnAmount)}
                  </span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => onNavigate('tax-payment-monitor', { dueMonth: currentYm })}
                className="text-left bg-white border border-teal-100 rounded-md px-3 py-2 hover:border-amber-400 transition-colors cursor-pointer"
              >
                <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                  PENDING FOLLOW-UP
                </div>
                <div className="mt-0.5 flex items-baseline justify-between gap-2">
                  <span
                    className={`font-mono tabular-nums text-sm font-bold ${
                      paymentMetrics.pendingFollowUpAmount > 0 ? 'text-amber-700' : 'text-slate-700'
                    }`}
                  >
                    {formatCurrencyRM(paymentMetrics.pendingFollowUpAmount)}
                  </span>
                  <span className="text-[11px] font-mono text-slate-500 whitespace-nowrap">
                    {paymentMetrics.pendingFollowUpCount} item
                    {paymentMetrics.pendingFollowUpCount === 1 ? '' : 's'}
                    {paymentMetrics.reminderSentCount > 0
                      ? ` (${paymentMetrics.reminderSentCount} sent)`
                      : ''}
                  </span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => onNavigate('tax-payment-monitor', { overdueOnly: true })}
                className="text-left bg-white border border-teal-100 rounded-md px-3 py-2 hover:border-rose-400 transition-colors cursor-pointer"
              >
                <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                  OVERDUE
                </div>
                <div className="mt-0.5 flex items-baseline justify-between gap-2">
                  <span
                    className={`font-mono tabular-nums text-sm font-bold ${
                      paymentMetrics.overdueUnpaidCount > 0 ? 'text-rose-700' : 'text-slate-700'
                    }`}
                  >
                    {formatCurrencyRM(paymentMetrics.overdueUnpaidAmount)}
                  </span>
                  <span className="text-[11px] font-mono text-slate-500 whitespace-nowrap">
                    {paymentMetrics.overdueUnpaidCount} item
                    {paymentMetrics.overdueUnpaidCount === 1 ? '' : 's'}
                  </span>
                </div>
              </button>
            </div>

            {/* Compact Urgent / Current-Month Payments Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50/70 border-b border-slate-200">
                  <tr className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <th className="py-2 px-4">Client</th>
                    <th className="py-2 px-3">Payment Type</th>
                    <th className="py-2 px-3">YA</th>
                    <th className="py-2 px-3">PIC</th>
                    <th className="py-2 px-3">Due Date</th>
                    <th className="py-2 px-3 text-right">Outstanding (RM)</th>
                    <th className="py-2 px-3">Follow-Up</th>
                    <th className="py-2 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {visibleDuePayments.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-slate-400">
                        No unpaid tax payments due in {currentMonthLabel} or overdue.
                      </td>
                    </tr>
                  ) : (
                    visibleDuePayments.map((p) => {
                      const lookup = { clientId: p.clientId, clientName: p.clientName };
                      const clientNameClass = getClientNameHighlightClassByLookup(
                        clients,
                        lookup,
                        settings
                      );
                      const attentionHint = getClientAttentionHintByLookup(
                        clients,
                        lookup,
                        settings
                      );
                      return (
                      <tr key={p.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4">
                          <div
                            className={`font-medium leading-tight ${clientNameClass}`}
                            title={attentionHint ? `${p.clientName} — ${attentionHint}` : p.clientName}
                          >
                            {p.clientName}
                          </div>
                          <div className="text-[10px] font-mono text-slate-400">
                            {p.clientId}
                            {p.referenceCaseNo ? ` · ${p.referenceCaseNo}` : ''}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                          {p.paymentType}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-700 whitespace-nowrap">
                          {p.ya || '—'}
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                          {p.pic || '—'}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`font-mono tabular-nums ${
                                p.isOverdue ? 'text-rose-700 font-semibold' : 'text-slate-700'
                              }`}
                            >
                              {formatDateDDMMYYYY(p.dueDate)}
                            </span>
                            {p.isOverdue && (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 text-[10px] font-mono font-semibold">
                                Overdue {p.daysOverdue}d
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-rose-700 whitespace-nowrap">
                          {formatCurrencyRM(p.outstandingAmount)}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-medium ${getPaymentFollowUpBadgeClass(
                              p.followUpStatus
                            )}`}
                          >
                            {p.followUpStatus}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() =>
                              onNavigate('tax-payment-monitor', {
                                search: p.paymentId || p.clientName,
                              })
                            }
                            className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-900 hover:underline"
                          >
                            Open
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* Bottom 2 Collapsible Tables: Overdue Jobs (Top 10) & Overdue Correspondence */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {/* Overdue Jobs (Top 10 Most Recently Overdue) */}
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Overdue Jobs{' '}
                <span className="text-xs font-mono font-normal text-rose-700">
                  (Top 10 most recent of {allOverdueJobs.length})
                </span>
              </h2>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onNavigate('all-jobs')}
                className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-900 whitespace-nowrap"
              >
                All Jobs <ExternalLink className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => togglePanel('overdueJobs')}
                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-md hover:bg-slate-100 whitespace-nowrap"
              >
                {openPanels.overdueJobs ? 'Hide' : 'Show'}
                {openPanels.overdueJobs ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          </div>

          {openPanels.overdueJobs && (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50/70 border-b border-slate-200">
                  <tr className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <th className="py-2 px-3">Client</th>
                    <th className="py-2 px-3">Job / YA</th>
                    <th className="py-2 px-3">PIC</th>
                    <th className="py-2 px-3">Deadline</th>
                    <th className="py-2 px-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {visibleOverdueJobs.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-400">
                        No overdue open jobs found.
                      </td>
                    </tr>
                  ) : (
                    visibleOverdueJobs.map((job) => {
                      const lookup = {
                        clientDocId: job.clientDocId,
                        clientId: job.clientId,
                        clientName: job.clientName,
                      };
                      const clientNameClass = getClientNameHighlightClassByLookup(
                        clients,
                        lookup,
                        settings
                      );
                      const attentionHint = getClientAttentionHintByLookup(
                        clients,
                        lookup,
                        settings
                      );
                      return (
                      <tr key={job.id} className="hover:bg-slate-50/70">
                        <td className="py-2 px-3">
                          <div
                            className={`font-medium leading-tight ${clientNameClass}`}
                            title={
                              attentionHint ? `${job.clientName} — ${attentionHint}` : job.clientName
                            }
                          >
                            {job.clientName}
                          </div>
                          <div className="text-[10px] font-mono text-slate-400">{job.jobCode}</div>
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap text-slate-700">
                          <div>{job.jobType || job.module}</div>
                          <div className="text-[10px] font-mono text-slate-400">
                            YA {job.ya || '—'}
                          </div>
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap text-slate-600">
                          {job.taxPic || '—'}
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap">
                          <div className="font-mono tabular-nums text-rose-700 font-medium">
                            {formatDateDDMMYYYY(job.effectiveDeadline)}
                          </div>
                          <div className="text-[10px] font-mono text-rose-600">
                            {job.daysOverdue}d overdue
                          </div>
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap">
                          <span className="inline-flex items-center px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[11px] font-medium">
                            {job.status}
                          </span>
                        </td>
                      </tr>
                    );
                    })
                  )}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Overdue Correspondence */}
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Overdue Correspondence{' '}
                <span className="text-xs font-mono font-normal text-rose-700">
                  ({overdueCorrespondence.length})
                </span>
              </h2>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onNavigate('correspondence')}
                className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-900 whitespace-nowrap"
              >
                Correspondence <ExternalLink className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => togglePanel('overdueCorr')}
                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-md hover:bg-slate-100 whitespace-nowrap"
              >
                {openPanels.overdueCorr ? 'Hide' : 'Show'}
                {openPanels.overdueCorr ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          </div>

          {openPanels.overdueCorr && (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50/70 border-b border-slate-200">
                  <tr className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <th className="py-2 px-3">Client / Ref</th>
                    <th className="py-2 px-3">Subject</th>
                    <th className="py-2 px-3">PIC</th>
                    <th className="py-2 px-3">Due Date</th>
                    <th className="py-2 px-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {visibleOverdueCorr.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-400">
                        No overdue correspondence items.
                      </td>
                    </tr>
                  ) : (
                    visibleOverdueCorr.slice(0, 10).map((item) => {
                      const lookup = { clientId: item.clientId, clientName: item.clientName };
                      const clientNameClass = getClientNameHighlightClassByLookup(
                        clients,
                        lookup,
                        settings
                      );
                      const attentionHint = getClientAttentionHintByLookup(
                        clients,
                        lookup,
                        settings
                      );
                      return (
                      <tr key={item.id} className="hover:bg-slate-50/70">
                        <td className="py-2 px-3">
                          <div
                            className={`font-medium leading-tight ${clientNameClass}`}
                            title={
                              attentionHint
                                ? `${item.clientName} — ${attentionHint}`
                                : item.clientName
                            }
                          >
                            {item.clientName}
                          </div>
                          <div className="text-[10px] font-mono text-slate-400">
                            {item.correspondenceId} • {item.category}
                          </div>
                        </td>
                        <td className="py-2 px-3 max-w-[200px]">
                          <div className="truncate text-slate-800" title={item.letterSubject}>
                            {item.letterSubject || item.letterType}
                          </div>
                          <div className="text-[10px] text-slate-400">{item.letterType}</div>
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap text-slate-600">
                          {item.pic || '—'}
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap">
                          <div className="font-mono tabular-nums text-rose-700 font-medium">
                            {formatDateDDMMYYYY(item.dueDate)}
                          </div>
                          <div className="text-[10px] font-mono text-rose-600">
                            {item.daysOverdue}d overdue
                          </div>
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap">
                          <span className="inline-flex items-center px-2 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[11px] font-medium">
                            {item.actionStatus}
                          </span>
                        </td>
                      </tr>
                    );
                    })
                  )}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
