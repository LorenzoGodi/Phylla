import { Keyboard } from 'lucide-react';
import { useEffect, useId, useRef } from 'react';
import { usePresence } from '../hooks/usePresence';
import { OVERLAY_EXIT_MS } from '../motion';

const SHORTCUTS: Array<{ keys: string[]; label: string }> = [
  { keys: ['/'], label: 'Cerca nell’albero' },
  { keys: ['F'], label: 'Adatta l’albero alla vista' },
  { keys: ['+', '−'], label: 'Ingrandisci o riduci' },
  { keys: ['Esc'], label: 'Chiudi pannello o selezione' },
  { keys: ['?'], label: 'Mostra queste scorciatoie' }
];

const GESTURES = [
  'Scorri o trascina per spostarti',
  'Pizzica, oppure ⌘/Ctrl + scorri, per lo zoom',
  'Doppio clic su un taxon per centrarlo'
];

export function ShortcutsPopover({
  open,
  onToggle,
  onClose
}: {
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
}) {
  const presence = usePresence(open, OVERLAY_EXIT_MS);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      onClose();
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [onClose, open]);

  return (
    <div className="popover-anchor" ref={rootRef}>
      <button
        className="icon-button"
        type="button"
        aria-label="Scorciatoie da tastiera"
        aria-expanded={open}
        aria-controls={panelId}
        data-tooltip="Scorciatoie  ?"
        onClick={onToggle}
      >
        <Keyboard size={16} />
      </button>
      {presence && (
        <div className="popover" id={panelId} role="dialog" aria-label="Scorciatoie da tastiera" data-state={presence}>
          <p className="popover__title">Scorciatoie</p>
          <dl className="shortcut-list">
            {SHORTCUTS.map((shortcut) => (
              <div key={shortcut.label}>
                <dt>
                  {shortcut.keys.map((key) => (
                    <kbd key={key}>{key}</kbd>
                  ))}
                </dt>
                <dd>{shortcut.label}</dd>
              </div>
            ))}
          </dl>
          <ul className="gesture-list">
            {GESTURES.map((gesture) => (
              <li key={gesture}>{gesture}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
