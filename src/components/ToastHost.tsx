import React, { useEffect, useState } from 'react';
import { AlertTriangle, Bell, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { subscribeToasts, ToastMessage, ToastVariant } from '../lib/toast';

function getVariantStyle(variant: ToastVariant): {
  container: string;
  icon: React.ReactNode;
} {
  switch (variant) {
    case 'notification':
      return {
        container:
          'bg-white border-teal-200 border-l-4 border-l-rose-600 text-slate-900 hover:bg-slate-50',
        icon: <Bell className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />,
      };
    case 'success':
      return {
        container: 'bg-emerald-50 border-emerald-200 text-emerald-900',
        icon: <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />,
      };
    case 'warning':
      return {
        container: 'bg-amber-50 border-amber-300 text-amber-950',
        icon: <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />,
      };
    case 'error':
      return {
        container: 'bg-rose-50 border-rose-300 text-rose-950',
        icon: <XCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />,
      };
    default:
      return {
        container: 'bg-slate-900 border-slate-700 text-white',
        icon: <Info className="w-4 h-4 text-teal-400 shrink-0 mt-0.5" />,
      };
  }
}

export const ToastHost: React.FC = () => {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  useEffect(() => {
    const timers = new Map<string, number>();

    const unsubscribe = subscribeToasts((toast) => {
      setToasts((prev) => [...prev.slice(-4), toast]);
      const timerId = window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== toast.id));
        timers.delete(toast.id);
      }, toast.durationMs);
      timers.set(toast.id, timerId);
    });

    return () => {
      unsubscribe();
      timers.forEach((id) => window.clearTimeout(id));
      timers.clear();
    };
  }, []);

  if (toasts.length === 0) return null;

  const dismissToast = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  return (
    <div
      className="fixed bottom-4 right-4 z-[100] flex flex-col gap-2 max-w-md w-[calc(100vw-2rem)] pointer-events-none no-print"
      aria-live="polite"
    >
      {toasts.map((toast) => {
        const { container, icon } = getVariantStyle(toast.variant);
        const clickable = Boolean(toast.onClick);
        return (
          <div
            key={toast.id}
            role={clickable ? 'button' : 'status'}
            tabIndex={clickable ? 0 : undefined}
            onClick={() => {
              if (!toast.onClick) return;
              toast.onClick();
              dismissToast(toast.id);
            }}
            onKeyDown={(e) => {
              if (!toast.onClick) return;
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                toast.onClick();
                dismissToast(toast.id);
              }
            }}
            className={`pointer-events-auto flex items-start gap-2.5 px-3.5 py-2.5 rounded-lg border shadow-lg text-xs leading-relaxed transition-colors ${container} ${
              clickable ? 'cursor-pointer' : ''
            }`}
          >
            {icon}
            <div className="flex-1 min-w-0 break-words">
              <div className="font-semibold">{toast.message}</div>
              {toast.subtitle && (
                <div className="text-[11px] opacity-80 mt-0.5 line-clamp-2">{toast.subtitle}</div>
              )}
              {toast.actionLabel && (
                <div className="text-[11px] font-semibold text-teal-700 mt-1">
                  {toast.actionLabel}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                dismissToast(toast.id);
              }}
              className="p-0.5 rounded opacity-70 hover:opacity-100 shrink-0"
              aria-label="Dismiss notification"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
