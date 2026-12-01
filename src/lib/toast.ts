export type ToastVariant = 'info' | 'success' | 'warning' | 'error' | 'notification';

export interface ToastOptions {
  subtitle?: string;
  actionLabel?: string;
  onClick?: () => void;
}

export interface ToastMessage {
  id: string;
  message: string;
  subtitle?: string;
  actionLabel?: string;
  variant: ToastVariant;
  durationMs: number;
  onClick?: () => void;
}

type ToastListener = (toast: ToastMessage) => void;

const listeners = new Set<ToastListener>();

export function subscribeToasts(listener: ToastListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function showToast(
  message: string,
  variant: ToastVariant = 'info',
  durationMs = 5500,
  options?: ToastOptions
): void {
  const payload: ToastMessage = {
    id: `toast_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    message,
    subtitle: options?.subtitle,
    actionLabel: options?.actionLabel,
    variant,
    durationMs,
    onClick: options?.onClick,
  };
  listeners.forEach((fn) => fn(payload));
}
