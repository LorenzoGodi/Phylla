import { useEffect, useState } from 'react';
import { exitDuration } from '../motion';

export type PresenceState = 'open' | 'closing';

/**
 * Keeps a component mounted for `exitMs` after `open` turns false so it can
 * play an exit animation. Returns `null` once it should unmount.
 */
export function usePresence(open: boolean, exitMs: number): PresenceState | null {
  const [closing, setClosing] = useState<PresenceState | null>(open ? 'open' : null);

  useEffect(() => {
    if (open) {
      setClosing('open');
      return;
    }
    setClosing((current) => (current === null ? null : 'closing'));
    const timer = window.setTimeout(() => setClosing(null), exitDuration(exitMs));
    return () => window.clearTimeout(timer);
  }, [exitMs, open]);

  if (open) return 'open';
  return closing === null ? null : 'closing';
}
