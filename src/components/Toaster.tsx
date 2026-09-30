import { CircleAlert, CircleCheck, Info, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { exitDuration } from '../motion';
import { useUiStore, type Toast } from '../store';

const VISIBLE_MS = 3200;
// A toast with an action stays long enough to be reached, by keyboard too.
const ACTION_VISIBLE_MS = 8000;
// At least as long as the toast exit animation in shell.css.
const TOAST_EXIT_MS = 190;

function ToastItem({ toast }: { toast: Toast }) {
  const dismissToast = useUiStore((state) => state.dismissToast);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setLeaving(true), toast.action ? ACTION_VISIBLE_MS : VISIBLE_MS);
    return () => window.clearTimeout(timer);
  }, [toast.action]);

  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => dismissToast(toast.id), exitDuration(TOAST_EXIT_MS));
    return () => window.clearTimeout(timer);
  }, [dismissToast, leaving, toast.id]);

  const Icon = toast.tone === 'error' ? CircleAlert : toast.tone === 'info' ? Info : CircleCheck;
  return (
    <div className={`toast toast--${toast.tone}`} data-state={leaving ? 'closing' : 'open'}>
      <Icon size={16} aria-hidden="true" />
      <span>{toast.message}</span>
      {toast.action && (
        <button
          type="button"
          className="toast__action"
          onClick={() => {
            toast.action?.run();
            setLeaving(true);
          }}
        >
          {toast.action.label}
        </button>
      )}
      <button type="button" className="toast__close" aria-label="Chiudi notifica" onClick={() => setLeaving(true)}>
        <X size={14} />
      </button>
    </div>
  );
}

export function Toaster() {
  const toasts = useUiStore((state) => state.toasts);
  return (
    <div className="toaster" role="status" aria-live="polite">
      {toasts.map((toast) => (
        <ToastItem key={toast.id} toast={toast} />
      ))}
    </div>
  );
}
