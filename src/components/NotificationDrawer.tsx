import React, { useMemo, useState } from 'react';
import {
  X,
  Megaphone,
  MessageSquarePlus,
  CheckCheck,
  Lock,
  UserPlus,
  RefreshCw,
  Briefcase,
  ArrowRightLeft,
  Bell,
  ExternalLink,
  Trash2,
  ClipboardCheck,
  Check,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import {
  isNotificationUnreadForUser,
  isNotificationVisibleToUser,
  NOTIFICATION_TYPE_META,
  SUGGESTION_REVIEW_STYLES,
} from '../lib/notificationUtils';
import {
  NavigationFilterPreset,
  NavRoute,
  NotificationItem,
  NotificationType,
  SUGGESTION_REVIEW_STATUSES,
  SuggestionReviewStatus,
} from '../types/tpms';

interface NotificationDrawerProps {
  open: boolean;
  onClose: () => void;
  onNavigate?: (route: NavRoute, preset?: Omit<NavigationFilterPreset, 'nonce'>) => void;
}

type FilterKey =
  | 'all'
  | 'new_client'
  | 'client_status_changed'
  | 'job_assigned'
  | 'job_reassigned'
  | 'announcement'
  | 'suggestion';

const FILTER_OPTIONS: Array<{ id: FilterKey; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'new_client', label: 'New Client' },
  { id: 'client_status_changed', label: 'Status Changed' },
  { id: 'job_assigned', label: 'Job Assigned' },
  { id: 'job_reassigned', label: 'Job Reassigned' },
  { id: 'announcement', label: 'Announcements' },
  { id: 'suggestion', label: 'Suggestions' },
];

function renderTypeIcon(type: NotificationType) {
  switch (type) {
    case 'new_client':
      return <UserPlus className="w-3.5 h-3.5 text-emerald-600 shrink-0" />;
    case 'client_status_changed':
      return <RefreshCw className="w-3.5 h-3.5 text-amber-600 shrink-0" />;
    case 'job_assigned':
      return <Briefcase className="w-3.5 h-3.5 text-sky-600 shrink-0" />;
    case 'job_reassigned':
      return <ArrowRightLeft className="w-3.5 h-3.5 text-violet-600 shrink-0" />;
    case 'announcement':
      return <Megaphone className="w-3.5 h-3.5 text-teal-700 shrink-0" />;
    case 'suggestion':
      return <MessageSquarePlus className="w-3.5 h-3.5 text-indigo-600 shrink-0" />;
    default:
      return <Bell className="w-3.5 h-3.5 text-slate-500 shrink-0" />;
  }
}

export const NotificationDrawer: React.FC<NotificationDrawerProps> = ({
  open,
  onClose,
  onNavigate,
}) => {
  const { user, staffProfile, role, isManagerOrAdmin, hasFullOperationalAccess, isReadOnly } =
    useAuth();
  const {
    notifications,
    staff,
    publishAnnouncement,
    sendSuggestion,
    reviewSuggestion,
    deleteNotification,
    markNotificationRead,
    markAllNotificationsRead,
    localReadIds,
  } = useData();

  const [filterTab, setFilterTab] = useState<FilterKey>('all');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [composerMode, setComposerMode] = useState<'none' | 'announcement' | 'suggestion'>('none');

  // Announcement composer state
  const [annTitle, setAnnTitle] = useState('');
  const [annMessage, setAnnMessage] = useState('');
  const [annTarget, setAnnTarget] = useState<'ALL' | 'Admin' | 'Manager-HOD'>('ALL');
  const [annBusy, setAnnBusy] = useState(false);
  const [annFeedback, setAnnFeedback] = useState<string | null>(null);

  // Suggestion composer state
  const [suggTitle, setSuggTitle] = useState('');
  const [suggMessage, setSuggMessage] = useState('');
  const [suggBusy, setSuggBusy] = useState(false);
  const [suggFeedback, setSuggFeedback] = useState<string | null>(null);

  // Management suggestion review inline editor state
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [reviewStatusDraft, setReviewStatusDraft] =
    useState<SuggestionReviewStatus>('Under Review');
  const [reviewNoteDraft, setReviewNoteDraft] = useState('');
  const [reviewBusy, setReviewBusy] = useState(false);

  const visibleNotifications = useMemo(
    () =>
      notifications.filter((n) =>
        isNotificationVisibleToUser(n, user?.email, staffProfile, role, staff)
      ),
    [notifications, user?.email, staffProfile, role, staff]
  );

  const unreadIds = useMemo(() => {
    const set = new Set<string>();
    for (const n of visibleNotifications) {
      if (isNotificationUnreadForUser(n, user?.email, staffProfile, role, localReadIds, staff)) {
        set.add(n.id);
      }
    }
    return set;
  }, [visibleNotifications, user?.email, staffProfile, role, localReadIds, staff]);

  const countsByFilter = useMemo(() => {
    const counts: Record<FilterKey, number> = {
      all: visibleNotifications.length,
      new_client: 0,
      client_status_changed: 0,
      job_assigned: 0,
      job_reassigned: 0,
      announcement: 0,
      suggestion: 0,
    };
    for (const n of visibleNotifications) {
      if (n.type in counts) {
        counts[n.type as Exclude<FilterKey, 'all'>] += 1;
      }
    }
    return counts;
  }, [visibleNotifications]);

  const filtered = useMemo(() => {
    return visibleNotifications.filter((n) => {
      if (filterTab !== 'all' && n.type !== filterTab) return false;
      if (unreadOnly && !unreadIds.has(n.id)) return false;
      return true;
    });
  }, [visibleNotifications, filterTab, unreadOnly, unreadIds]);

  if (!open) return null;

  const handleSendSuggestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!suggTitle.trim() || !suggMessage.trim() || isReadOnly) return;
    setSuggBusy(true);
    setSuggFeedback(null);
    try {
      await sendSuggestion(suggTitle.trim(), suggMessage.trim());
      setSuggTitle('');
      setSuggMessage('');
      setSuggFeedback('Suggestion submitted for management review.');
      setFilterTab('suggestion');
    } finally {
      setSuggBusy(false);
    }
  };

  const handlePublishAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!annTitle.trim() || !annMessage.trim() || !hasFullOperationalAccess) return;
    setAnnBusy(true);
    setAnnFeedback(null);
    try {
      await publishAnnouncement(annTitle.trim(), annMessage.trim(), annTarget);
      setAnnTitle('');
      setAnnMessage('');
      setAnnFeedback('Announcement published to staff.');
      setFilterTab('announcement');
    } finally {
      setAnnBusy(false);
    }
  };

  const openSuggestionReview = (item: NotificationItem) => {
    setReviewingId(item.id);
    setReviewStatusDraft(item.reviewStatus || 'Under Review');
    setReviewNoteDraft(item.reviewNote || '');
  };

  const handleSaveSuggestionReview = async (e: React.FormEvent, notificationId: string) => {
    e.preventDefault();
    if (!isManagerOrAdmin) return;
    setReviewBusy(true);
    try {
      await reviewSuggestion(notificationId, reviewStatusDraft, reviewNoteDraft.trim());
      setReviewingId(null);
    } finally {
      setReviewBusy(false);
    }
  };

  const handleJumpToRecord = (item: NotificationItem, e: React.MouseEvent) => {
    e.stopPropagation();
    if (unreadIds.has(item.id)) {
      void markNotificationRead(item.id);
    }
    if (!onNavigate || !item.relatedModule) return;
    const searchTerm =
      item.relatedRecordId ||
      (item.relatedClientName && !/^\d+\s+Clients$/i.test(item.relatedClientName)
        ? item.relatedClientName
        : undefined);
    onNavigate(item.relatedModule, searchTerm ? { search: searchTerm } : undefined);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end no-print">
      <div
        className="fixed inset-0 bg-slate-900/40 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="relative z-10 w-full max-w-lg bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col">
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="font-display font-semibold text-sm text-slate-900">
                Notification Center
              </h2>
              {unreadIds.size > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-bold font-mono">
                  {unreadIds.size} unread
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Client alerts, job assignments, announcements &amp; staff suggestions
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void markAllNotificationsRead()}
              disabled={unreadIds.size === 0}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-teal-700 hover:bg-teal-50 rounded transition-colors disabled:opacity-40 disabled:pointer-events-none"
              title="Mark all unread notifications as read"
            >
              <CheckCheck className="w-3.5 h-3.5" />
              Mark all read
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              aria-label="Close notifications"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Quick Action Composer Bar + Unread Toggle */}
        <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50/80 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            {hasFullOperationalAccess && (
              <button
                type="button"
                onClick={() => {
                  setAnnFeedback(null);
                  setComposerMode((m) => (m === 'announcement' ? 'none' : 'announcement'));
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold border transition-colors ${
                  composerMode === 'announcement'
                    ? 'bg-teal-700 text-white border-teal-700'
                    : 'bg-white text-teal-800 border-teal-200 hover:bg-teal-50'
                }`}
              >
                <Megaphone className="w-3.5 h-3.5" />
                New Announcement
              </button>
            )}
            {!isReadOnly && (
              <button
                type="button"
                onClick={() => {
                  setSuggFeedback(null);
                  setComposerMode((m) => (m === 'suggestion' ? 'none' : 'suggestion'));
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold border transition-colors ${
                  composerMode === 'suggestion'
                    ? 'bg-indigo-700 text-white border-indigo-700'
                    : 'bg-white text-indigo-800 border-indigo-200 hover:bg-indigo-50'
                }`}
              >
                <MessageSquarePlus className="w-3.5 h-3.5" />
                Submit Suggestion
              </button>
            )}
          </div>

          <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={unreadOnly}
              onChange={(e) => setUnreadOnly(e.target.checked)}
              className="rounded border-slate-300 text-teal-700 focus:ring-teal-600/30"
            />
            Unread only
          </label>
        </div>

        {/* Collapsible Announcement Composer */}
        {composerMode === 'announcement' && hasFullOperationalAccess && (
          <form
            onSubmit={(e) => void handlePublishAnnouncement(e)}
            className="px-4 py-3 border-b border-teal-200 bg-teal-50/50 space-y-2.5"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-teal-900">
                <Megaphone className="w-3.5 h-3.5 text-teal-700" />
                Publish Internal Announcement
              </div>
              <button
                type="button"
                onClick={() => setComposerMode('none')}
                className="text-[11px] text-slate-500 hover:text-slate-800"
              >
                Close
              </button>
            </div>
            <input
              type="text"
              required
              maxLength={160}
              value={annTitle}
              onChange={(e) => setAnnTitle(e.target.value)}
              placeholder="Announcement headline (e.g. Form E Filing Cutoff)"
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-teal-700"
            />
            <textarea
              required
              rows={3}
              maxLength={2000}
              value={annMessage}
              onChange={(e) => setAnnMessage(e.target.value)}
              placeholder="Write internal announcement, LHDN update, or practice directive..."
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-teal-700 resize-none"
            />
            <div className="flex items-center justify-between gap-2">
              <select
                value={annTarget}
                onChange={(e) => setAnnTarget(e.target.value as 'ALL' | 'Admin' | 'Manager-HOD')}
                className="px-2 py-1 text-[11px] bg-white border border-slate-200 rounded-md text-slate-700"
              >
                <option value="ALL">Audience: All Staff</option>
                <option value="Manager-HOD">Audience: Manager-HOD &amp; Admin</option>
                <option value="Admin">Audience: Admin Only</option>
              </select>
              <button
                type="submit"
                disabled={annBusy}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md disabled:opacity-50 transition-colors"
              >
                {annBusy ? 'Publishing...' : 'Publish Announcement'}
              </button>
            </div>
            {annFeedback && <p className="text-[11px] text-emerald-700 font-medium">{annFeedback}</p>}
          </form>
        )}

        {/* Collapsible Suggestion Composer */}
        {composerMode === 'suggestion' && !isReadOnly && (
          <form
            onSubmit={(e) => void handleSendSuggestion(e)}
            className="px-4 py-3 border-b border-indigo-200 bg-indigo-50/40 space-y-2.5"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-indigo-950">
                <MessageSquarePlus className="w-3.5 h-3.5 text-indigo-700" />
                Submit Suggestion for Management Review
              </div>
              <button
                type="button"
                onClick={() => setComposerMode('none')}
                className="text-[11px] text-slate-500 hover:text-slate-800"
              >
                Close
              </button>
            </div>
            <input
              type="text"
              required
              maxLength={160}
              value={suggTitle}
              onChange={(e) => setSuggTitle(e.target.value)}
              placeholder="Suggestion subject (e.g. Checklist improvement for Form C)"
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-indigo-700"
            />
            <textarea
              required
              rows={3}
              maxLength={2000}
              value={suggMessage}
              onChange={(e) => setSuggMessage(e.target.value)}
              placeholder="Share workflow ideas, operational feedback, or improvement requests with management..."
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-indigo-700 resize-none"
            />
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-500">
                Visible to Admin &amp; Manager-HOD for review
              </span>
              <button
                type="submit"
                disabled={suggBusy}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-md disabled:opacity-50 transition-colors"
              >
                {suggBusy ? 'Submitting...' : 'Submit Suggestion'}
              </button>
            </div>
            {suggFeedback && (
              <p className="text-[11px] text-emerald-700 font-medium">{suggFeedback}</p>
            )}
          </form>
        )}

        {/* Category Filter Tabs (all 6 notification categories) */}
        <div className="px-4 py-2 border-b border-slate-200 bg-white overflow-x-auto">
          <div className="flex items-center gap-1 min-w-max">
            {FILTER_OPTIONS.map((tab) => {
              const count = countsByFilter[tab.id];
              const active = filterTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterTab(tab.id)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <span>{tab.label}</span>
                  {count > 0 && (
                    <span
                      className={`text-[10px] font-mono px-1 rounded ${
                        active ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Scrollable Notification Feed */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
          {filtered.length === 0 ? (
            <div className="text-center py-10 px-4 border border-dashed border-slate-200 rounded-lg bg-slate-50/50">
              <Bell className="w-6 h-6 text-slate-300 mx-auto mb-2" />
              <p className="text-xs font-semibold text-slate-700">
                {unreadOnly ? 'All caught up' : 'No notifications in this category'}
              </p>
              <p className="text-[11px] text-slate-400 mt-1 max-w-xs mx-auto">
                {unreadOnly
                  ? 'You have no unread notifications matching this filter.'
                  : 'New clients, status changes, job assignments, announcements, and suggestions will appear here automatically.'}
              </p>
            </div>
          ) : (
            filtered.map((item) => {
              const unread = unreadIds.has(item.id);
              const meta = NOTIFICATION_TYPE_META[item.type] || NOTIFICATION_TYPE_META.system;
              const ts = item.createdAt?.toDate
                ? item.createdAt.toDate().toLocaleString('en-MY', {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  })
                : 'Just now';

              const isSuggestion = item.type === 'suggestion';
              const reviewStatus = item.reviewStatus || 'Pending Review';
              const isEditingReview = reviewingId === item.id;

              return (
                <div
                  key={item.id}
                  onClick={() => unread && void markNotificationRead(item.id)}
                  className={`p-3 rounded-lg border transition-colors ${
                    unread
                      ? 'bg-teal-50/50 border-teal-200 cursor-pointer'
                      : 'bg-white border-slate-200 hover:bg-slate-50/60'
                  }`}
                >
                  {/* Top Row: Category Badge + Status/Actions */}
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                      {unread && (
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${meta.dotClass}`}
                          title="Unread"
                        />
                      )}
                      {renderTypeIcon(item.type)}
                      <span
                        className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-semibold whitespace-nowrap ${meta.badgeClass}`}
                      >
                        {meta.label}
                      </span>
                      {isSuggestion && (
                        <span
                          className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-semibold whitespace-nowrap ${
                            SUGGESTION_REVIEW_STYLES[reviewStatus]
                          }`}
                        >
                          {reviewStatus}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {unread && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void markNotificationRead(item.id);
                          }}
                          title="Mark as read"
                          className="p-1 rounded text-teal-700 hover:bg-teal-100/70 transition-colors"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {hasFullOperationalAccess && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void deleteNotification(item.id);
                          }}
                          title="Delete notification"
                          className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Title & Message */}
                  <div className="text-xs font-semibold text-slate-900 leading-snug">
                    {item.title}
                  </div>
                  <p className="mt-1 text-xs text-slate-600 whitespace-pre-wrap leading-relaxed">
                    {item.message}
                  </p>

                  {/* Targeted PIC / Audience Metadata Row */}
                  {(item.targetStaffNames && item.targetStaffNames.length > 0) ||
                  (item.type === 'announcement' && item.targetRole !== 'ALL') ? (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px]">
                      {item.targetStaffNames && item.targetStaffNames.length > 0 && (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-medium">
                          {item.type === 'job_reassigned'
                            ? `Affected PIC: ${item.targetStaffNames.join(' → ')}`
                            : item.type === 'job_assigned'
                            ? `Assigned PIC: ${item.targetStaffNames.join(', ')}`
                            : `Relevant Staff: ${item.targetStaffNames.join(', ')}`}
                        </span>
                      )}
                      {item.type === 'announcement' && item.targetRole !== 'ALL' && (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-medium">
                          Audience: {item.targetRole}
                        </span>
                      )}
                    </div>
                  ) : null}

                  {/* Management Review Note Display on Suggestions */}
                  {isSuggestion && (item.reviewNote || item.reviewedBy) && !isEditingReview && (
                    <div className="mt-2 p-2 rounded-md bg-slate-50 border border-slate-200 text-[11px] text-slate-700">
                      <div className="font-semibold text-slate-800 flex items-center justify-between gap-2">
                        <span>Management Review</span>
                        {item.reviewedBy && (
                          <span className="text-[10px] font-normal text-slate-500">
                            by {item.reviewedBy}
                          </span>
                        )}
                      </div>
                      {item.reviewNote && (
                        <p className="mt-0.5 text-slate-600 whitespace-pre-wrap">
                          {item.reviewNote}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Inline Management Review Editor for Admin / Manager-HOD */}
                  {isSuggestion && isManagerOrAdmin && isEditingReview && (
                    <form
                      onClick={(e) => e.stopPropagation()}
                      onSubmit={(e) => void handleSaveSuggestionReview(e, item.id)}
                      className="mt-2.5 p-2.5 rounded-md bg-indigo-50/60 border border-indigo-200 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <label className="text-[11px] font-semibold text-indigo-950">
                          Review Status
                        </label>
                        <select
                          value={reviewStatusDraft}
                          onChange={(e) =>
                            setReviewStatusDraft(e.target.value as SuggestionReviewStatus)
                          }
                          className="px-2 py-1 text-[11px] bg-white border border-slate-200 rounded text-slate-800"
                        >
                          {SUGGESTION_REVIEW_STATUSES.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      </div>
                      <textarea
                        rows={2}
                        maxLength={500}
                        value={reviewNoteDraft}
                        onChange={(e) => setReviewNoteDraft(e.target.value)}
                        placeholder="Add management feedback or action plan (optional)..."
                        className="w-full px-2 py-1.5 text-xs bg-white border border-slate-200 rounded focus:outline-none focus:border-indigo-700 resize-none"
                      />
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setReviewingId(null)}
                          className="px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-white rounded"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={reviewBusy}
                          className="px-2.5 py-1 text-[11px] font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded disabled:opacity-50"
                        >
                          {reviewBusy ? 'Saving...' : 'Save Review'}
                        </button>
                      </div>
                    </form>
                  )}

                  {/* Footer: Author, Timestamp & Quick Actions */}
                  <div className="mt-2.5 pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px] text-slate-400">
                    <span className="truncate">
                      {item.authorName} · {item.authorRole}
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      {isSuggestion && isManagerOrAdmin && !isEditingReview && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openSuggestionReview(item);
                          }}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-700 hover:text-indigo-900"
                        >
                          <ClipboardCheck className="w-3 h-3" />
                          {item.reviewedBy ? 'Update Review' : 'Review'}
                        </button>
                      )}
                      {item.relatedModule && onNavigate && (
                        <button
                          type="button"
                          onClick={(e) => handleJumpToRecord(item, e)}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700 hover:text-teal-900"
                        >
                          <span>
                            {item.relatedModule === 'client-master' ? 'View Client' : 'Open Job'}
                          </span>
                          <ExternalLink className="w-3 h-3" />
                        </button>
                      )}
                      <span className="font-mono text-[10px]">{ts}</span>
                    </div>
                  </div>
                </div>
              );
            })
          )}

          {isReadOnly && (
            <div className="border border-slate-200 rounded-lg p-3 bg-slate-50 flex items-center gap-2 text-xs text-slate-500">
              <Lock className="w-3.5 h-3.5 shrink-0" />
              Report Viewer accounts are read-only and cannot publish announcements or submit
              suggestions.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
