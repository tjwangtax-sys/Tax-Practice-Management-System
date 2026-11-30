import { emailToStaffKey } from './firebase';
import {
  NavRoute,
  NotificationItem,
  NotificationType,
  StaffMember,
  StaffRole,
  SuggestionReviewStatus,
} from '../types/tpms';

export interface NotificationTypeMeta {
  type: NotificationType;
  label: string;
  shortLabel: string;
  purpose: string;
  badgeClass: string;
  dotClass: string;
}

export const NOTIFICATION_TYPE_META: Record<NotificationType, NotificationTypeMeta> = {
  new_client: {
    type: 'new_client',
    label: 'New Client Added',
    shortLabel: 'New Client',
    purpose: 'Notify relevant staff when a new client is created',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    dotClass: 'bg-emerald-500',
  },
  client_status_changed: {
    type: 'client_status_changed',
    label: 'Client Status Changed',
    shortLabel: 'Status Change',
    purpose: 'Notify staff when a client status changes, e.g. Active to Resigned',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    dotClass: 'bg-amber-500',
  },
  job_assigned: {
    type: 'job_assigned',
    label: 'Job Assigned',
    shortLabel: 'Job Assigned',
    purpose: 'Notify PIC when a job is assigned to them',
    badgeClass: 'bg-sky-50 text-sky-800 border-sky-200',
    dotClass: 'bg-sky-500',
  },
  job_reassigned: {
    type: 'job_reassigned',
    label: 'Job Reassigned',
    shortLabel: 'Job Reassigned',
    purpose: 'Notify the affected PIC when a job is reassigned',
    badgeClass: 'bg-violet-50 text-violet-800 border-violet-200',
    dotClass: 'bg-violet-500',
  },
  announcement: {
    type: 'announcement',
    label: 'Announcement',
    shortLabel: 'Announcement',
    purpose: 'Share internal announcements with staff',
    badgeClass: 'bg-teal-50 text-teal-800 border-teal-200',
    dotClass: 'bg-teal-600',
  },
  suggestion: {
    type: 'suggestion',
    label: 'Suggestions',
    shortLabel: 'Suggestion',
    purpose: 'Allow staff to submit suggestions for management review',
    badgeClass: 'bg-indigo-50 text-indigo-800 border-indigo-200',
    dotClass: 'bg-indigo-500',
  },
  system: {
    type: 'system',
    label: 'System Notice',
    shortLabel: 'System',
    purpose: 'System-level practice alerts',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
    dotClass: 'bg-slate-500',
  },
};

export const SUGGESTION_REVIEW_STYLES: Record<SuggestionReviewStatus, string> = {
  'Pending Review': 'bg-amber-50 text-amber-800 border-amber-200',
  'Under Review': 'bg-sky-50 text-sky-800 border-sky-200',
  Approved: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  Implemented: 'bg-teal-50 text-teal-800 border-teal-200',
  Declined: 'bg-rose-50 text-rose-700 border-rose-200',
};

function normToken(val: string | undefined | null): string {
  return String(val ?? '').trim().toLowerCase();
}

/**
 * Resolves a list of PIC names / staffIds / emails against the Staff Directory
 * into bounded staff email keys + clean display names.
 */
export function resolveStaffTargets(
  rawValues: Array<string | undefined | null>,
  staffList: StaffMember[]
): { targetStaffKeys: string[]; targetStaffNames: string[] } {
  const keys = new Set<string>();
  const names = new Set<string>();

  for (const raw of rawValues) {
    const cleaned = String(raw ?? '').trim();
    if (!cleaned || cleaned.toLowerCase() === 'unassigned') continue;

    const norm = cleaned.toLowerCase();
    const matched = staffList.find(
      (s) =>
        normToken(s.staffName) === norm ||
        normToken(s.staffId) === norm ||
        (s.email && normToken(s.email) === norm)
    );

    if (matched) {
      if (matched.email && matched.email.trim()) {
        keys.add(emailToStaffKey(matched.email));
      }
      names.add(matched.staffName.trim().slice(0, 120));
    } else {
      if (cleaned.includes('@')) {
        keys.add(emailToStaffKey(cleaned));
      }
      names.add(cleaned.slice(0, 120));
    }
  }

  return {
    targetStaffKeys: Array.from(keys).slice(0, 50),
    targetStaffNames: Array.from(names).slice(0, 50),
  };
}

export function jobModuleToNavRoute(moduleName: string | undefined | null): NavRoute {
  switch (moduleName) {
    case 'Corporate':
      return 'corporate';
    case 'Individual':
      return 'individual';
    case 'Form E':
      return 'form-e';
    case 'Ad Hoc':
      return 'ad-hoc';
    case 'CP204':
      return 'cp204';
    case 'Tax Payment Monitor':
      return 'tax-payment-monitor';
    case 'Correspondence':
      return 'correspondence';
    default:
      return 'all-jobs';
  }
}

export function isUserTargetedByNotification(
  item: NotificationItem,
  userEmail: string | null | undefined,
  staffProfile: StaffMember | null
): boolean {
  if (!userEmail && !staffProfile) return false;
  const myKey = userEmail ? emailToStaffKey(userEmail) : '';
  if (myKey && Array.isArray(item.targetStaffKeys) && item.targetStaffKeys.includes(myKey)) {
    return true;
  }

  if (Array.isArray(item.targetStaffNames) && item.targetStaffNames.length > 0) {
    const myTokens = new Set(
      [staffProfile?.staffName, staffProfile?.staffId, staffProfile?.email, userEmail]
        .map(normToken)
        .filter(Boolean)
    );
    for (const targetName of item.targetStaffNames) {
      if (myTokens.has(normToken(targetName))) {
        return true;
      }
    }
  }

  return false;
}

export function isNotificationVisibleToUser(
  item: NotificationItem,
  userEmail: string | null | undefined,
  staffProfile: StaffMember | null,
  role: StaffRole | null
): boolean {
  const emailLower = normToken(userEmail);
  const isAuthor = Boolean(emailLower && normToken(item.authorEmail) === emailLower);
  const isTargeted = isUserTargetedByNotification(item, userEmail, staffProfile);
  const isMgmt = role === 'Admin' || role === 'Manager-HOD';

  switch (item.type) {
    case 'announcement':
    case 'system':
      if (item.targetRole === 'Admin') return role === 'Admin' || isAuthor;
      if (item.targetRole === 'Manager-HOD') return isMgmt || isAuthor;
      return true;

    case 'suggestion':
      // Visible to management for review and to the staff member who submitted it
      return isMgmt || isAuthor;

    case 'new_client':
      if (item.targetRole === 'ALL') return true;
      return isTargeted || isMgmt || role === 'Senior' || isAuthor;

    case 'client_status_changed':
      if (item.targetRole === 'ALL') return true;
      return isTargeted || isMgmt || role === 'Senior' || isAuthor;

    case 'job_assigned':
    case 'job_reassigned':
      // Visible to the affected PIC(s), management oversight, and the person who assigned/reassigned it
      return isTargeted || isMgmt || isAuthor;

    default:
      return true;
  }
}

export function isNotificationUnreadForUser(
  item: NotificationItem,
  userEmail: string | null | undefined,
  staffProfile: StaffMember | null,
  role: StaffRole | null,
  localReadIds: string[]
): boolean {
  if (!isNotificationVisibleToUser(item, userEmail, staffProfile, role)) {
    return false;
  }

  if (role === 'Report Viewer') {
    return !localReadIds.includes(item.id);
  }

  const myKey = userEmail ? emailToStaffKey(userEmail) : '';
  if (!myKey) return false;
  if (Array.isArray(item.readBy) && item.readBy.includes(myKey)) {
    return false;
  }

  // For PIC-targeted job notifications, only count as unread for the affected PIC(s)
  // so managers observing other staff's job assignments do not get noisy badge counts.
  if (
    (item.type === 'job_assigned' || item.type === 'job_reassigned') &&
    item.targetRole === 'TARGETED'
  ) {
    return isUserTargetedByNotification(item, userEmail, staffProfile);
  }

  // For targeted new_client alerts, count as unread for targeted staff & management
  if (item.type === 'new_client' && item.targetRole === 'TARGETED') {
    const isMgmt = role === 'Admin' || role === 'Manager-HOD';
    return isMgmt || isUserTargetedByNotification(item, userEmail, staffProfile);
  }

  return true;
}
