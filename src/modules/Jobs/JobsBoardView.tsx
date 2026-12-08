import React, { useMemo, useState } from 'react';
import {
  Calendar,
  Clock,
  UserCheck,
  Briefcase,
  Banknote,
  CheckCircle2,
  AlertTriangle,
  ChevronDown,
} from 'lucide-react';
import { formatCurrencyRM, normalizeClientCategory, TaxJob } from '../../types/tpms';
import { useData } from '../../context/DataContext';
import {
  addCalendarDays,
  analyzeJobDeadlines,
  ClientLookupMap,
  findMatchedClient,
  formatDateDDMMYYYY,
  formatFyeTwoDigit,
  getClientAttentionHintByLookup,
  getOverdueDays,
  isClientRedFlagByLookup,
  isClientWipAlertByLookup,
  isIsoDateString,
  isJobOpenForWork,
  resolveJobDisplayFye,
} from '../../lib/jobUtils';

interface JobsBoardViewProps {
  jobs: TaxJob[];
  clientLookup: ClientLookupMap;
  workDoneStatusByJobKey?: Map<string, string>;
  todayStr: string;
  weekEndIso: string;
  loading: boolean;
  onSelectJob: (job: TaxJob) => void;
}

type ColumnKey =
  | 'overdue'
  | 'dueToday'
  | 'dueThisWeek'
  | 'dueNextWeek'
  | 'upcoming'
  | 'completed';

interface PreparedBoardCard {
  job: TaxJob;
  column: ColumnKey;
  finalDeadline: string;
  internalDeadline: string;
  overdueDays: number;
  displayFye: string;
  category: string;
  billingLabel: string;
  feeAmount: number;
  billedAmount: number;
  pendingAmount: number;
  isRedFlagClient: boolean;
  isWipAlertClient: boolean;
  clientAttentionHint: string;
}

interface ColumnConfig {
  key: ColumnKey;
  title: string;
  dotClass: string;
  badgeClass: string;
  headerBorderClass: string;
  emptyText: string;
}

const INITIAL_COLUMN_CAP = 25;
const COLUMN_CAP_STEP = 25;

const AVATAR_PALETTES = [
  'bg-teal-600 text-white',
  'bg-sky-600 text-white',
  'bg-indigo-600 text-white',
  'bg-violet-600 text-white',
  'bg-amber-600 text-white',
  'bg-emerald-600 text-white',
  'bg-rose-600 text-white',
  'bg-cyan-700 text-white',
];

function getInitials(name?: string | null): string {
  const clean = (name ?? '').trim();
  if (!clean || clean === '-' || clean.toLowerCase() === 'to assign') return '—';
  // If already a 1-3 char staff code like "EC" or "YL", use it directly
  if (clean.length <= 3 && !clean.includes(' ')) {
    return clean.toUpperCase();
  }
  const parts = clean.split(/[\s\-_/]+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase();
}

function getAvatarColorClass(name?: string | null): string {
  const clean = (name ?? '').trim().toLowerCase();
  if (!clean || clean === '-' || clean === 'to assign') {
    return 'bg-slate-200 text-slate-500';
  }
  let hash = 0;
  for (let i = 0; i < clean.length; i += 1) {
    hash = (hash * 31 + clean.charCodeAt(i)) % 997;
  }
  return AVATAR_PALETTES[Math.abs(hash) % AVATAR_PALETTES.length];
}

interface WorkflowStageMeta {
  percent: number;
  barClass: string;
  textClass: string;
  label: string;
}

function getWorkflowStageMeta(status?: string | null): WorkflowStageMeta {
  const raw = (status ?? '').trim() || 'Not Started';
  const norm = raw.toLowerCase();

  if (norm === 'cancelled' || norm === 'not applicable' || norm === 'n/a') {
    return {
      percent: 100,
      barClass: 'bg-slate-400',
      textClass: 'text-slate-500',
      label: raw,
    };
  }
  if (
    norm === 'completed' ||
    norm === 'closed' ||
    norm === 'submitted' ||
    norm === 'submitted to lhdn' ||
    norm === 'filed' ||
    norm === 'billed' ||
    norm === 'paid'
  ) {
    return {
      percent: 100,
      barClass: 'bg-emerald-500',
      textClass: 'text-emerald-700',
      label: raw,
    };
  }
  if (
    norm.includes('ready for filing') ||
    norm.includes('ready to file') ||
    norm.includes('pending mitrs') ||
    norm.includes('pending submission')
  ) {
    return {
      percent: 88,
      barClass: 'bg-teal-500',
      textClass: 'text-teal-700',
      label: raw,
    };
  }
  if (
    norm.includes('pic clear') ||
    norm.includes('client approval') ||
    norm.includes('client sign') ||
    norm.includes('approved')
  ) {
    return {
      percent: 75,
      barClass: 'bg-indigo-500',
      textClass: 'text-indigo-700',
      label: raw,
    };
  }
  if (
    norm.includes('1st review') ||
    norm.includes('first review') ||
    norm.includes('manager review') ||
    norm.includes('review')
  ) {
    return {
      percent: 60,
      barClass: 'bg-violet-500',
      textClass: 'text-violet-700',
      label: raw,
    };
  }
  if (norm.includes('in progress') || norm.includes('prepared') || norm.includes('draft')) {
    return {
      percent: 42,
      barClass: 'bg-sky-500',
      textClass: 'text-sky-700',
      label: raw,
    };
  }
  if (norm.includes('pending doc') || norm.includes('follow up') || norm.includes('waiting')) {
    return {
      percent: 25,
      barClass: 'bg-amber-500',
      textClass: 'text-amber-700',
      label: raw,
    };
  }
  if (norm.includes('on hold')) {
    return {
      percent: 18,
      barClass: 'bg-rose-400',
      textClass: 'text-rose-700',
      label: raw,
    };
  }
  // Not Started or unrecognized early status
  return {
    percent: 10,
    barClass: 'bg-slate-400',
    textClass: 'text-slate-600',
    label: raw,
  };
}

function getPaymentStatusBadgeClasses(status?: string | null): string {
  const norm = (status ?? '').trim().toLowerCase();
  if (norm === 'paid') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  if (norm === 'partial') return 'bg-amber-50 text-amber-800 border-amber-200';
  if (norm === 'unpaid') return 'bg-rose-50 text-rose-700 border-rose-200';
  return 'bg-slate-100 text-slate-600 border-slate-200';
}

function getBillingStatusBadgeClasses(status?: string | null): string {
  const norm = (status ?? '').trim().toLowerCase();
  if (norm === 'invoiced' || norm === 'billed' || norm === 'paid') {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  }
  if (norm.includes('ready') || norm.includes('completed')) {
    return 'bg-sky-50 text-sky-700 border-sky-200';
  }
  if (norm.includes('returned')) {
    return 'bg-rose-50 text-rose-700 border-rose-200';
  }
  return 'bg-slate-100 text-slate-600 border-slate-200';
}

function isBilledWorkStatus(status?: string | null): boolean {
  const norm = (status ?? '').trim().toLowerCase();
  return norm === 'invoiced' || norm === 'billed' || norm === 'paid';
}

const WorkCard: React.FC<{
  card: PreparedBoardCard;
  onSelect: (job: TaxJob) => void;
}> = React.memo(({ card, onSelect }) => {
  const { job, finalDeadline, internalDeadline, overdueDays, displayFye, category, billingLabel } =
    card;
  const stage = getWorkflowStageMeta(job.status);
  const picInitials = getInitials(job.taxPic);
  const avatarColor = getAvatarColorClass(job.taxPic);
  const titleLabel = `${job.jobType || job.module || 'Job'} — YA ${job.ya || '—'}`;
  const clientSubtitle = job.clientId
    ? `${job.clientId} — ${job.clientName || 'Unnamed Client'}`
    : job.clientName || 'Unnamed Client';
  const fyeShort = formatFyeTwoDigit(displayFye);
  const isOpen = isJobOpenForWork(job);
  const isDueToday = isOpen && isIsoDateString(finalDeadline) && overdueDays === 0 && card.column === 'dueToday';

  return (
    <button
      type="button"
      onClick={() => onSelect(job)}
      className="w-full text-left bg-white rounded-lg border border-slate-200 hover:border-teal-500 hover:shadow-md shadow-sm p-3.5 cursor-pointer transition-all focus:outline-none focus:ring-2 focus:ring-teal-500/30 group"
    >
      {/* Card Header: Title + Client Subtitle + TAX PIC Avatar */}
      <div className="flex items-start justify-between gap-2.5">
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-semibold text-slate-900 leading-snug group-hover:text-teal-800 transition-colors truncate">
            {titleLabel}
          </div>
          <div
            className={`text-[11px] truncate mt-0.5 ${
              card.isRedFlagClient
                ? 'font-medium text-rose-600 hover:text-rose-700'
                : card.isWipAlertClient
                ? 'font-medium text-amber-700 hover:text-amber-800'
                : 'text-slate-500'
            }`}
            title={
              card.clientAttentionHint
                ? `${clientSubtitle} — ${card.clientAttentionHint}`
                : clientSubtitle
            }
          >
            {clientSubtitle}
          </div>
        </div>
        <div
          className={`w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-bold shrink-0 shadow-xs ${avatarColor}`}
          title={job.taxPic ? `TAX PIC: ${job.taxPic}` : 'TAX PIC: Unassigned'}
        >
          {picInitials}
        </div>
      </div>

      {/* Stage Progress Bar */}
      <div className="mt-3">
        <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
          <div
            className={`h-full rounded-full transition-all ${stage.barClass}`}
            style={{ width: `${stage.percent}%` }}
          />
        </div>
        <div className="mt-1 flex items-center justify-between gap-2">
          <span className={`text-[11px] font-medium truncate ${stage.textClass}`}>
            {stage.label}
          </span>
          {job.jobCode && (
            <span className="text-[10px] font-mono text-slate-400 shrink-0">
              {job.jobCode}
            </span>
          )}
        </div>
      </div>

      {/* Metadata Rows */}
      <div className="mt-2.5 pt-2.5 border-t border-slate-100 space-y-1.5 text-[11px]">
        {/* TAX PIC & Reviewer */}
        <div className="flex items-center justify-between gap-2 text-slate-600">
          <span className="inline-flex items-center gap-1 min-w-0 truncate">
            <UserCheck className="w-3 h-3 text-slate-400 shrink-0" />
            <span className="text-slate-400">PIC:</span>
            <span className="font-medium text-slate-700 truncate">
              {job.taxPic || 'Unassigned'}
            </span>
          </span>
          <span className="text-slate-500 truncate shrink-0 max-w-[48%]">
            <span className="text-slate-400">Rev:</span>{' '}
            <span className="font-medium text-slate-700">{job.reviewer || '—'}</span>
          </span>
        </div>

        {/* Internal Deadline */}
        <div className="flex items-center justify-between gap-2 text-slate-600">
          <span className="inline-flex items-center gap-1 text-slate-500">
            <Clock className="w-3 h-3 text-slate-400 shrink-0" />
            Internal Due
          </span>
          <span className="font-mono tabular-nums text-slate-700">
            {formatDateDDMMYYYY(internalDeadline)}
          </span>
        </div>

        {/* Statutory / Final Deadline + Urgency Label */}
        <div className="flex items-center justify-between gap-2 text-slate-600">
          <span className="inline-flex items-center gap-1 text-slate-500 shrink-0">
            <Calendar className="w-3 h-3 text-slate-400 shrink-0" />
            Final Due
          </span>
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className={`font-mono tabular-nums font-medium ${
                overdueDays > 0
                  ? 'text-rose-700'
                  : isDueToday
                  ? 'text-amber-700'
                  : 'text-slate-800'
              }`}
            >
              {formatDateDDMMYYYY(finalDeadline)}
            </span>
            {overdueDays > 0 && (
              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-semibold whitespace-nowrap">
                <AlertTriangle className="w-2.5 h-2.5" />
                {overdueDays} {overdueDays === 1 ? 'Day' : 'Days'} Overdue
              </span>
            )}
            {isDueToday && (
              <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-semibold whitespace-nowrap">
                Due Today
              </span>
            )}
          </div>
        </div>

        {/* Category & FYE */}
        <div className="flex items-center justify-between gap-2 text-slate-600">
          <span className="inline-flex items-center gap-1 text-slate-500">
            <Briefcase className="w-3 h-3 text-slate-400 shrink-0" />
            {category}
          </span>
          <span className="font-mono tabular-nums text-slate-700">
            FYE {fyeShort || '—'}
          </span>
        </div>

        {/* Fees & Tax Payment / Billing Status */}
        <div className="pt-1.5 mt-1 border-t border-slate-100 flex items-center justify-between gap-1.5 flex-wrap">
          <span className="inline-flex items-center gap-1 font-mono tabular-nums font-semibold text-slate-800">
            <Banknote className="w-3 h-3 text-slate-400 shrink-0" />
            {formatCurrencyRM(job.feeAmount)}
          </span>
          <div className="flex items-center gap-1 flex-wrap justify-end">
            {job.taxPaymentStatus && (
              <span
                className={`px-1.5 py-0.5 rounded border text-[10px] font-medium whitespace-nowrap ${getPaymentStatusBadgeClasses(
                  job.taxPaymentStatus
                )}`}
                title="Tax Payment Status"
              >
                Tax: {job.taxPaymentStatus}
              </span>
            )}
            {billingLabel && (
              <span
                className={`px-1.5 py-0.5 rounded border text-[10px] font-medium whitespace-nowrap max-w-[130px] truncate ${getBillingStatusBadgeClasses(
                  billingLabel
                )}`}
                title={`Billing / Work Done: ${billingLabel}`}
              >
                {billingLabel}
              </span>
            )}
          </div>
        </div>
      </div>
    </button>
  );
});

WorkCard.displayName = 'WorkCard';

export const JobsBoardView: React.FC<JobsBoardViewProps> = ({
  jobs,
  clientLookup,
  workDoneStatusByJobKey,
  todayStr,
  weekEndIso,
  loading,
  onSelectJob,
}) => {
  const { clients, settings } = useData();
  const [showCompleted, setShowCompleted] = useState(false);
  const [colLimits, setColLimits] = useState<Record<ColumnKey, number>>({
    overdue: INITIAL_COLUMN_CAP,
    dueToday: INITIAL_COLUMN_CAP,
    dueThisWeek: INITIAL_COLUMN_CAP,
    dueNextWeek: INITIAL_COLUMN_CAP,
    upcoming: INITIAL_COLUMN_CAP,
    completed: INITIAL_COLUMN_CAP,
  });

  const nextWeekEndIso = useMemo(() => addCalendarDays(weekEndIso, 7), [weekEndIso]);

  const { columnsByKey, summary } = useMemo(() => {
    const grouped: Record<ColumnKey, PreparedBoardCard[]> = {
      overdue: [],
      dueToday: [],
      dueThisWeek: [],
      dueNextWeek: [],
      upcoming: [],
      completed: [],
    };

    let totalFees = 0;
    let totalBilled = 0;
    let totalPending = 0;

    for (const job of jobs) {
      const matchedClient = findMatchedClient(job, clientLookup);
      const displayFye = resolveJobDisplayFye(job, clientLookup);
      const analysis = analyzeJobDeadlines(
        displayFye && !job.fye ? { ...job, fye: displayFye } : job
      );
      const finalDeadline =
        analysis.finalApplicableDeadline || job.finalApplicableDeadline || job.dueDate || '';
      const internalDeadline = job.internalDeadline || '';
      const isOpen = isJobOpenForWork(job);
      const overdueDays = getOverdueDays(finalDeadline, job.status, todayStr);
      const category = normalizeClientCategory(matchedClient?.category || job.module);

      const workDoneMatch =
        workDoneStatusByJobKey?.get(job.id.trim().toLowerCase()) ||
        (job.jobCode ? workDoneStatusByJobKey?.get(job.jobCode.trim().toLowerCase()) : undefined);
      const billingLabel = workDoneMatch || job.billingStatus || 'Unbilled WIP';

      const feeAmount = typeof job.feeAmount === 'number' && Number.isFinite(job.feeAmount) ? job.feeAmount : 0;
      const explicitBilled =
        typeof job.billedAmount === 'number' && Number.isFinite(job.billedAmount) ? job.billedAmount : 0;
      const billedAmount =
        explicitBilled > 0
          ? explicitBilled
          : isBilledWorkStatus(billingLabel)
          ? feeAmount
          : 0;
      const pendingAmount = Math.max(0, feeAmount - billedAmount);

      totalFees += feeAmount;
      totalBilled += billedAmount;
      totalPending += pendingAmount;

      let column: ColumnKey;
      if (!isOpen) {
        column = 'completed';
      } else if (isIsoDateString(finalDeadline) && finalDeadline < todayStr) {
        column = 'overdue';
      } else if (isIsoDateString(finalDeadline) && finalDeadline === todayStr) {
        column = 'dueToday';
      } else if (
        isIsoDateString(finalDeadline) &&
        finalDeadline > todayStr &&
        finalDeadline <= weekEndIso
      ) {
        column = 'dueThisWeek';
      } else if (
        isIsoDateString(finalDeadline) &&
        finalDeadline > weekEndIso &&
        finalDeadline <= nextWeekEndIso
      ) {
        column = 'dueNextWeek';
      } else {
        column = 'upcoming';
      }

      grouped[column].push({
        job,
        column,
        finalDeadline,
        internalDeadline,
        overdueDays,
        displayFye,
        category,
        billingLabel,
        feeAmount,
        billedAmount,
        pendingAmount,
        isRedFlagClient: isClientRedFlagByLookup(
          clients,
          {
            clientDocId: job.clientDocId,
            clientId: job.clientId,
            clientName: job.clientName,
          },
          settings
        ),
        isWipAlertClient: isClientWipAlertByLookup(
          clients,
          {
            clientDocId: job.clientDocId,
            clientId: job.clientId,
            clientName: job.clientName,
          },
          settings
        ),
        clientAttentionHint: getClientAttentionHintByLookup(
          clients,
          {
            clientDocId: job.clientDocId,
            clientId: job.clientId,
            clientName: job.clientName,
          },
          settings
        ),
      });
    }

    const sortByDeadlineAsc = (a: PreparedBoardCard, b: PreparedBoardCard) => {
      if (a.finalDeadline && b.finalDeadline) {
        if (a.finalDeadline !== b.finalDeadline) {
          return a.finalDeadline.localeCompare(b.finalDeadline);
        }
      } else if (a.finalDeadline) {
        return -1;
      } else if (b.finalDeadline) {
        return 1;
      }
      return (a.job.clientName || '').localeCompare(b.job.clientName || '');
    };

    const sortCompletedDesc = (a: PreparedBoardCard, b: PreparedBoardCard) => {
      const aDate = a.job.completedDate || a.job.statusDate || a.finalDeadline || '';
      const bDate = b.job.completedDate || b.job.statusDate || b.finalDeadline || '';
      if (aDate !== bDate) return bDate.localeCompare(aDate);
      return (a.job.clientName || '').localeCompare(b.job.clientName || '');
    };

    grouped.overdue.sort(sortByDeadlineAsc);
    grouped.dueToday.sort(sortByDeadlineAsc);
    grouped.dueThisWeek.sort(sortByDeadlineAsc);
    grouped.dueNextWeek.sort(sortByDeadlineAsc);
    grouped.upcoming.sort(sortByDeadlineAsc);
    grouped.completed.sort(sortCompletedDesc);

    return {
      columnsByKey: grouped,
      summary: {
        totalWorkItems: jobs.length,
        openWorkItems: jobs.length - grouped.completed.length,
        completedCount: grouped.completed.length,
        totalFees,
        totalBilled,
        totalPending,
      },
    };
  }, [jobs, clients, settings, clientLookup, workDoneStatusByJobKey, todayStr, weekEndIso, nextWeekEndIso]);

  const columnConfigs = useMemo<ColumnConfig[]>(() => {
    const base: ColumnConfig[] = [
      {
        key: 'overdue',
        title: 'Overdue',
        dotClass: 'bg-rose-500',
        badgeClass: 'bg-rose-100 text-rose-800',
        headerBorderClass: 'border-t-rose-500',
        emptyText: 'No overdue jobs',
      },
      {
        key: 'dueToday',
        title: 'Due Today',
        dotClass: 'bg-amber-500',
        badgeClass: 'bg-amber-100 text-amber-800',
        headerBorderClass: 'border-t-amber-500',
        emptyText: 'Nothing due today',
      },
      {
        key: 'dueThisWeek',
        title: 'Due This Week',
        dotClass: 'bg-sky-500',
        badgeClass: 'bg-sky-100 text-sky-800',
        headerBorderClass: 'border-t-sky-500',
        emptyText: 'Nothing due this week',
      },
      {
        key: 'dueNextWeek',
        title: 'Due Next Week',
        dotClass: 'bg-indigo-500',
        badgeClass: 'bg-indigo-100 text-indigo-800',
        headerBorderClass: 'border-t-indigo-500',
        emptyText: 'Nothing due next week',
      },
      {
        key: 'upcoming',
        title: 'Upcoming / Later',
        dotClass: 'bg-slate-400',
        badgeClass: 'bg-slate-200 text-slate-700',
        headerBorderClass: 'border-t-slate-400',
        emptyText: 'No upcoming jobs',
      },
    ];
    if (showCompleted) {
      base.push({
        key: 'completed',
        title: 'Completed',
        dotClass: 'bg-emerald-500',
        badgeClass: 'bg-emerald-100 text-emerald-800',
        headerBorderClass: 'border-t-emerald-500',
        emptyText: 'No completed jobs',
      });
    }
    return base;
  }, [showCompleted]);

  const handleShowMore = (key: ColumnKey) => {
    setColLimits((prev) => ({
      ...prev,
      [key]: (prev[key] ?? INITIAL_COLUMN_CAP) + COLUMN_CAP_STEP,
    }));
  };

  if (loading) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-12 text-center text-xs text-slate-500">
        Loading jobs board...
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Summary Metrics Strip + Show Completed Toggle */}
      <div className="bg-white border border-slate-200 rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Work Items
            </div>
            <div className="text-sm font-bold text-slate-900 font-mono tabular-nums">
              {summary.totalWorkItems.toLocaleString()}
              {!showCompleted && summary.completedCount > 0 && (
                <span className="ml-1.5 text-[11px] font-normal text-slate-500">
                  ({summary.openWorkItems.toLocaleString()} open)
                </span>
              )}
            </div>
          </div>

          <div className="h-7 w-px bg-slate-200 hidden sm:block" />

          <div>
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Total Fees
            </div>
            <div className="text-sm font-bold text-slate-900 font-mono tabular-nums">
              {formatCurrencyRM(summary.totalFees)}
            </div>
          </div>

          <div className="h-7 w-px bg-slate-200 hidden sm:block" />

          <div>
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Billed / Work Done
            </div>
            <div className="text-sm font-bold text-emerald-700 font-mono tabular-nums">
              {formatCurrencyRM(summary.totalBilled)}
            </div>
          </div>

          <div className="h-7 w-px bg-slate-200 hidden sm:block" />

          <div>
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Pending / Unbilled
            </div>
            <div className="text-sm font-bold text-amber-700 font-mono tabular-nums">
              {formatCurrencyRM(summary.totalPending)}
            </div>
          </div>
        </div>

        <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer select-none px-2.5 py-1.5 rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 transition-colors">
          <input
            type="checkbox"
            checked={showCompleted}
            onChange={(e) => setShowCompleted(e.target.checked)}
            className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
          />
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
          <span>Show Completed</span>
          <span className="px-1.5 py-0.5 rounded-full bg-slate-200 text-slate-700 text-[10px] font-mono tabular-nums font-semibold">
            {summary.completedCount}
          </span>
        </label>
      </div>

      {/* Horizontal Deadline-Grouped Kanban Columns */}
      <div className="flex items-start gap-3 overflow-x-auto pb-3">
        {columnConfigs.map((col) => {
          const allCards = columnsByKey[col.key];
          const limit = colLimits[col.key] ?? INITIAL_COLUMN_CAP;
          const visibleCards = allCards.slice(0, limit);
          const remaining = allCards.length - visibleCards.length;

          return (
            <div
              key={col.key}
              className={`w-[310px] min-w-[310px] shrink-0 bg-slate-50/90 border border-slate-200 border-t-2 ${col.headerBorderClass} rounded-lg flex flex-col max-h-[calc(100vh-240px)]`}
            >
              {/* Column Header */}
              <div className="px-3 py-2.5 border-b border-slate-200/80 bg-white/80 rounded-t-md flex items-center justify-between gap-2 sticky top-0 z-10">
                <div className="flex items-center gap-2 min-w-0">
                  <span className={`w-2 h-2 rounded-full shrink-0 ${col.dotClass}`} />
                  <h3 className="text-xs font-bold text-slate-800 truncate">{col.title}</h3>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-bold font-mono tabular-nums shrink-0 ${col.badgeClass}`}
                >
                  {allCards.length.toLocaleString()}
                </span>
              </div>

              {/* Column Cards List */}
              <div className="p-2.5 space-y-2.5 overflow-y-auto flex-1">
                {visibleCards.length === 0 ? (
                  <div className="py-8 px-3 text-center text-[11px] text-slate-400 border border-dashed border-slate-200 rounded-md bg-white/50">
                    {col.emptyText}
                  </div>
                ) : (
                  visibleCards.map((card) => (
                    <WorkCard key={card.job.id} card={card} onSelect={onSelectJob} />
                  ))
                )}

                {remaining > 0 && (
                  <button
                    type="button"
                    onClick={() => handleShowMore(col.key)}
                    className="w-full py-2 px-3 rounded-md border border-slate-200 bg-white hover:bg-slate-100 text-xs font-semibold text-teal-700 inline-flex items-center justify-center gap-1.5 transition-colors shadow-xs"
                  >
                    <ChevronDown className="w-3.5 h-3.5" />
                    Show more (+{remaining.toLocaleString()})
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
