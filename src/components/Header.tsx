import React from 'react';
import { Bell, RefreshCw, LogOut, Menu } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { isNotificationUnreadForUser } from '../lib/notificationUtils';
import { StaffRole } from '../types/tpms';

interface HeaderProps {
  onOpenNotifications: () => void;
  onToggleMobileSidebar: () => void;
}

const ROLE_STYLES: Record<StaffRole, string> = {
  Admin: 'bg-teal-50 text-teal-800 border-teal-200',
  'Manager-HOD': 'bg-indigo-50 text-indigo-800 border-indigo-200',
  Senior: 'bg-violet-50 text-violet-800 border-violet-200',
  Reviewer: 'bg-amber-50 text-amber-800 border-amber-200',
  Staff: 'bg-sky-50 text-sky-800 border-sky-200',
  'Report Viewer': 'bg-slate-100 text-slate-700 border-slate-300',
};

export const Header: React.FC<HeaderProps> = ({
  onOpenNotifications,
  onToggleMobileSidebar,
}) => {
  const { user, staffProfile, role, logout } = useAuth();
  const { notifications, staff, refreshing, refreshAll, localReadIds } = useData();

  const unreadCount = notifications.filter((n) =>
    isNotificationUnreadForUser(n, user?.email, staffProfile, role, localReadIds, staff)
  ).length;
  const unreadLabel = unreadCount > 9 ? '9+' : String(unreadCount);

  return (
    <header className="no-print h-13 bg-white border-b border-slate-200 px-4 flex items-center justify-between gap-4 shrink-0">
      {/* Left: Mobile toggle + App Title */}
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onToggleMobileSidebar}
          className="md:hidden p-1.5 rounded-md text-slate-600 hover:bg-slate-100"
          aria-label="Toggle navigation"
        >
          <Menu className="w-5 h-5" />
        </button>
        <h1 className="font-display font-bold text-sm sm:text-base tracking-tight text-slate-900 whitespace-nowrap truncate">
          Tax Practice Management System
        </h1>
      </div>

      {/* Right: User + Role Badge, Notification Bell, Refresh, Logout */}
      <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
        {staffProfile && role && (
          <div className="hidden sm:flex items-center gap-2 pr-1">
            <span className="text-xs font-medium text-slate-700 max-w-[160px] truncate">
              {staffProfile.staffName}
            </span>
            <span
              className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border whitespace-nowrap ${ROLE_STYLES[role]}`}
            >
              {role}
            </span>
          </div>
        )}

        {/* Notification Bell */}
        <button
          type="button"
          onClick={onOpenNotifications}
          className={`relative p-2 rounded-md border transition-colors ${
            unreadCount > 0
              ? 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100 hover:text-rose-800'
              : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-100'
          }`}
          title={
            unreadCount > 0
              ? `${unreadCount} unread notification${unreadCount === 1 ? '' : 's'} — Click to view`
              : 'Notifications, Suggestions & Announcements'
          }
          aria-label={
            unreadCount > 0 ? `Open notifications (${unreadCount} unread)` : 'Open notifications'
          }
        >
          <Bell className="w-4 h-4" />
          {unreadCount > 0 && (
            <span className="absolute -top-1 -right-1 flex items-center justify-center">
              <span
                className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-500 opacity-60"
                aria-hidden="true"
              />
              <span className="relative min-w-[20px] h-[20px] px-1.5 rounded-full bg-rose-600 text-white text-[11px] font-bold font-mono leading-none flex items-center justify-center shadow-sm ring-2 ring-white">
                {unreadLabel}
              </span>
            </span>
          )}
        </button>

        {/* Refresh Button */}
        <button
          type="button"
          onClick={refreshAll}
          disabled={refreshing}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
          title="Refresh Firestore registers"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-teal-700' : 'text-slate-500'}`} />
          <span className="hidden md:inline">Refresh</span>
        </button>

        {/* Logout */}
        <button
          type="button"
          onClick={() => void logout()}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 transition-colors whitespace-nowrap shrink-0"
          title="Sign out"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span className="hidden md:inline">Logout</span>
        </button>
      </div>
    </header>
  );
};
