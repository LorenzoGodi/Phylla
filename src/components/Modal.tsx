import { X } from 'lucide-react';
import type { ButtonHTMLAttributes, PropsWithChildren, ReactNode } from 'react';
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { exitDuration, MODAL_EXIT_MS } from '../motion';

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

const ModalCloseContext = createContext<() => void>(() => undefined);

/** A button that closes the surrounding Modal, letting it play its exit animation. */
export function ModalDismiss({ children, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  const close = useContext(ModalCloseContext);
  return (
    <button type="button" {...props} onClick={close}>
      {children}
    </button>
  );
}

export function Modal({
  title,
  subtitle,
  eyebrow,
  onClose,
  children,
  footer,
  wide = false
}: PropsWithChildren<{
  title: string;
  subtitle?: string;
  eyebrow?: string;
  onClose: () => void;
  footer?: ReactNode;
  wide?: boolean;
}>) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const closeTimer = useRef({ id: 0 });
  const [closing, setClosing] = useState(false);
  const titleId = useId();

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const requestClose = useCallback(() => {
    if (closeTimer.current.id) return;
    setClosing(true);
    closeTimer.current.id = window.setTimeout(() => onCloseRef.current(), exitDuration(MODAL_EXIT_MS));
  }, []);

  useEffect(() => {
    const timer = closeTimer.current;
    return () => window.clearTimeout(timer.id);
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const focusables = () =>
      dialog
        ? Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null)
        : [];

    // Respect an autoFocus'd control; otherwise focus the first interactive element.
    if (dialog && !dialog.contains(document.activeElement)) {
      (focusables()[0] ?? dialog).focus();
    }

    const onKeyDown = (event: KeyboardEvent) => {
      // Only the dialog holding focus responds, so stacked dialogs don't fight.
      if (dialog && !dialog.contains(document.activeElement) && document.activeElement !== document.body) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        requestClose();
        return;
      }
      if (event.key !== 'Tab' || !dialog) return;
      const items = focusables();
      if (!items.length) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || active === dialog)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      previouslyFocused?.focus?.();
    };
  }, [requestClose]);

  // Portalled to <body>: a modal opened from an animated panel must not be
  // positioned relative to that panel's transform.
  return createPortal(
    <ModalCloseContext.Provider value={requestClose}>
      <div
        className="modal-backdrop"
        role="presentation"
        data-state={closing ? 'closing' : 'open'}
        onMouseDown={(event) => event.target === event.currentTarget && requestClose()}
      >
        <div
          className={`modal ${wide ? 'modal--wide' : ''}`}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          tabIndex={-1}
          ref={dialogRef}
        >
          <header className="modal__header">
            <div>
              {eyebrow && <p className="eyebrow">{eyebrow}</p>}
              <h2 id={titleId}>{title}</h2>
              {subtitle && <p>{subtitle}</p>}
            </div>
            <button className="icon-button icon-button--ghost" type="button" onClick={requestClose} aria-label="Chiudi">
              <X size={18} />
            </button>
          </header>
          <div className="modal__body">{children}</div>
          {footer && <footer className="modal__footer">{footer}</footer>}
        </div>
      </div>
    </ModalCloseContext.Provider>,
    document.body
  );
}
