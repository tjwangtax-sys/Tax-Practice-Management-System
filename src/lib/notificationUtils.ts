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
  return String(val ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function compactCodeToken(val: string | undefined | null): string {
  return normToken(val).replace(/[\s_-]+/g, '');
}

/**
 * Extracts normalized identity tokens from any staff reference string
 * (Staff ID/code, Display Name, Email, "CODE - Name", "Name (CODE)", "Name <email>").
 */
function extractIdentityTokens(raw: string | undefined | null): string[] {
  const norm = normToken(raw);
  if (!norm) return [];

  const tokens = new Set<string>([norm]);

  // Extract angle-bracketed email e.g. "Alice <alice@tjwang.com.my>"
  const angleEmail = /<([^>]+@[^>]+)>/.exec(norm);
  if (angleEmail?.[1]) {
    const emailPart = normToken(angleEmail[1]);
    if (emailPart) {
      tokens.add(emailPart);
      tokens.add(emailToStaffKey(emailPart));
    }
    const beforeAngle = normToken(norm.replace(/<[^>]+>/g, ''));
    if (beforeAngle) tokens.add(beforeAngle);
  }

  // Direct email handling
  if (norm.includes('@')) {
    tokens.add(emailToStaffKey(norm));
  }

  // Handle "Name (CODE)" or "Name [CODE]"
  const parenMatch = /^(.+?)\s*[(\[]([^)\]]+)[)\]]$/.exec(norm);
  if (parenMatch) {
    const outer = normToken(parenMatch[1]);
    const inner = normToken(parenMatch[2]);
    if (outer) tokens.add(outer);
    if (inner) {
      tokens.add(inner);
      if (inner.includes('@')) {
        tokens.add(emailToStaffKey(inner));
      } else {
        const compactInner = compactCodeToken(inner);
        if (compactInner.length >= 2) tokens.add(compactInner);
      }
    }
  }

  // Handle "CODE - Name" or "CODE | Name"
  const splitParts = norm.split(/\s*(?:—|–|-|\|)\s*/).map(normToken).filter(Boolean);
  if (splitParts.length === 2) {
    for (const part of splitParts) {
      tokens.add(part);
      if (part.includes('@')) {
        tokens.add(emailToStaffKey(part));
      } else if (!part.includes(' ') && part.length <= 16) {
        const compact = compactCodeToken(part);
        if (compact.length >= 2) tokens.add(compact);
      }
    }
  }

  // Compact alphanumeric version for Staff IDs / codes (e.g. "STF-01" -> "stf01")
  if (!norm.includes('@') && norm.length <= 20) {
    const compact = compactCodeToken(norm);
    if (compact.length >= 2) tokens.add(compact);
  }

  return Array.from(tokens);
}

function buildTokensForStaffMember(member: StaffMember): Set<string> {
  const set = new Set<string>();
  const add = (val: string | undefined | null) => {
    for (const tok of extractIdentityTokens(val)) {
      set.add(tok);
    }
  };
  add(member.staffId);
  add(member.staffName);
  add(member.email);
  if (member.id) set.add(normToken(member.id));
  if (member.staffId) set.add(emailToStaffKey(member.staffId));
  if (member.email) {
    const normEmail = normToken(member.email);
    set.add(normEmail);
    set.add(emailToStaffKey(normEmail));
  }
  return set;
}

/**
 * Resolves a list of PIC names / staffIds / emails against the Staff Directory
 * into bounded staff keys (email key + staffId key) + clean display names.
 */
export function resolveStaffTargets(
  rawValues: Array<string | undefined | null>,
  staffList: StaffMember[]
): { targetStaffKeys: string[]; targetStaffNames: string[] } {
  const keys = new Set<string>();
  const names = new Set<string>();

  const directoryEntries = staffList.map((s) => ({
    member: s,
    tokens: buildTokensForStaffMember(s),
    emailLocal: s.email && s.email.includes('@') ? normToken(s.email.split('@')[0]) : '',
  }));

  for (const raw of rawValues) {
    const cleaned = String(raw ?? '').trim();
    if (!cleaned || cleaned.toLowerCase() === 'unassigned') continue;

    const candidateTokens = extractIdentityTokens(cleaned);
    let matched: StaffMember | undefined;

    for (const entry of directoryEntries) {
      if (candidateTokens.some((tok) => entry.tokens.has(tok))) {
        matched = entry.member;
        break;
      }
    }

    // Fallback: unique match on email local-part (e.g. "siti" -> "siti@tjwang.com.my")
    if (!matched) {
      const norm = normToken(cleaned);
      const localMatches = directoryEntries.filter(
        (e) => e.emailLocal && e.emailLocal.length >= 2 && e.emailLocal === norm
      );
      if (localMatches.length === 1) {
        matched = localMatches[0].member;
      }
    }

    if (matched) {
      if (matched.email && matched.email.trim()) {
        keys.add(emailToStaffKey(matched.email));
      }
      if (matched.staffId && matched.staffId.trim()) {
        keys.add(emailToStaffKey(matched.staffId));
      }
      if (matched.id && matched.id.trim()) {
        keys.add(normToken(matched.id));
      }
      names.add((matched.staffName || matched.staffId || cleaned).trim().slice(0, 120));
    } else {
      if (cleaned.includes('@')) {
        keys.add(emailToStaffKey(cleaned));
      } else {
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

/**
 * Builds the complete case-insensitive identity token set for the logged-in user:
 * Staff ID / Code, Staff Display Name, and Staff Email (including @tjwang.com.my and emailToStaffKey).
 */
export function buildUserIdentityTokenSet(
  userEmail: string | null | undefined,
  staffProfile: StaffMember | null,
  staffList?: StaffMember[]
): Set<string> {
  const myTokens = new Set<string>();

  const addRaw = (val: string | undefined | null) => {
    for (const tok of extractIdentityTokens(val)) {
      myTokens.add(tok);
    }
  };

  if (userEmail) {
    const cleanEmail = normToken(userEmail);
    myTokens.add(cleanEmail);
    myTokens.add(emailToStaffKey(cleanEmail));
    if (cleanEmail.includes('@')) {
      const local = normToken(cleanEmail.split('@')[0]);
      if (local.length >= 2) myTokens.add(local);
    }
  }

  if (staffProfile) {
    for (const tok of buildTokensForStaffMember(staffProfile)) {
      myTokens.add(tok);
    }
  }

  // Enrich from live Staff Directory by email or staffId match (handles partial profile or alias email)
  if (Array.isArray(staffList) && staffList.length > 0) {
    const emailLower = normToken(userEmail || staffProfile?.email);
    const staffIdLower = normToken(staffProfile?.staffId);
    for (const s of staffList) {
      const matchEmail = emailLower && normToken(s.email) === emailLower;
      const matchId =
        staffIdLower &&
        (normToken(s.staffId) === staffIdLower ||
          compactCodeToken(s.staffId) === compactCodeToken(staffIdLower));
      if (matchEmail || matchId) {
        for (const tok of buildTokensForStaffMember(s)) {
          myTokens.add(tok);
        }
        addRaw(s.staffName);
        addRaw(s.staffId);
        addRaw(s.email);
      }
    }
  }

  return myTokens;
}

export function isUserTargetedByNotification(
  item: NotificationItem,
  userEmail: string | null | undefined,
  staffProfile: StaffMember | null,
  staffList?: StaffMember[]
): boolean {
  if (!userEmail && !staffProfile) return false;

  const myTokens = buildUserIdentityTokenSet(userEmail, staffProfile, staffList);
  if (myTokens.size === 0) return false;

  if (Array.isArray(item.targetStaffKeys) && item.targetStaffKeys.length > 0) {
    for (const rawKey of item.targetStaffKeys) {
      const normKey = normToken(rawKey);
      if (normKey && myTokens.has(normKey)) {
        return true;
      }
      for (const tok of extractIdentityTokens(rawKey)) {
        if (myTokens.has(tok)) return true;
      }
    }
  }

  if (Array.isArray(item.targetStaffNames) && item.targetStaffNames.length > 0) {
    for (const targetName of item.targetStaffNames) {
      for (const tok of extractIdentityTokens(targetName)) {
        if (myTokens.has(tok)) {
          return true;
        }
      }
    }
  }

  return false;
}

export function isNotificationVisibleToUser(
  item: NotificationItem,
  userEmail: string | null | undefined,
  staffProfile: StaffMember | null,
  role: StaffRole | null,
  staffList?: StaffMember[]
): boolean {
  const emailLower = normToken(userEmail);
  const profileEmailLower = normToken(staffProfile?.email);
  const authorLower = normToken(item.authorEmail);
  const isAuthor = Boolean(
    authorLower && (authorLower === emailLower || (profileEmailLower && authorLower === profileEmailLower))
  );
  const isTargeted = isUserTargetedByNotification(item, userEmail, staffProfile, staffList);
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
  localReadIds: string[],
  staffList?: StaffMember[]
): boolean {
  if (!isNotificationVisibleToUser(item, userEmail, staffProfile, role, staffList)) {
    return false;
  }

  if (role === 'Report Viewer') {
    return !localReadIds.includes(item.id);
  }

  const myReadKeys = new Set<string>();
  if (userEmail) myReadKeys.add(emailToStaffKey(userEmail));
  if (staffProfile?.email) myReadKeys.add(emailToStaffKey(staffProfile.email));
  if (myReadKeys.size === 0) return false;

  if (
    Array.isArray(item.readBy) &&
    item.readBy.some((rk) => myReadKeys.has(normToken(rk)))
  ) {
    return false;
  }

  // For PIC-targeted job notifications, only count as unread for the affected PIC(s)
  // so managers observing other staff's job assignments do not get noisy badge counts.
  if (
    (item.type === 'job_assigned' || item.type === 'job_reassigned') &&
    item.targetRole === 'TARGETED'
  ) {
    return isUserTargetedByNotification(item, userEmail, staffProfile, staffList);
  }

  // For targeted new_client alerts, count as unread for targeted staff & management
  if (item.type === 'new_client' && item.targetRole === 'TARGETED') {
    const isMgmt = role === 'Admin' || role === 'Manager-HOD';
    return isMgmt || isUserTargetedByNotification(item, userEmail, staffProfile, staffList);
  }

  return true;
}

/**
 * Formats a concise single-line summary for live pop-up notification toasts,
 * e.g. "Job Assigned: JOB-0268 — Client Name".
 */
export function formatNotificationToastHeadline(item: NotificationItem): string {
  const meta = NOTIFICATION_TYPE_META[item.type] || NOTIFICATION_TYPE_META.system;
  const label = meta.label;
  const cleanTitle = String(item.title || '').trim();

  if (item.relatedRecordId && item.relatedClientName) {
    return `${label}: ${item.relatedRecordId} — ${item.relatedClientName}`;
  }

  if (cleanTitle) {
    const stripped = cleanTitle.toLowerCase().startsWith(label.toLowerCase())
      ? cleanTitle.slice(label.length).replace(/^[\s:—–-]+/, '').trim()
      : cleanTitle;
    if (stripped) {
      return `${label}: ${stripped}`;
    }
  }

  const firstLine = String(item.message || '')
    .split('\n')
    .map((l) => l.trim())
    .find(Boolean);
  return firstLine ? `${label}: ${firstLine}` : label;
}
