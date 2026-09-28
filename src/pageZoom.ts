const PAGE_ZOOM_KEYS = new Set(['+', '-', '=', '_', '0', 'Add', 'Subtract']);
const PAGE_ZOOM_CODES = new Set(['NumpadAdd', 'NumpadSubtract', 'Numpad0']);
const GESTURE_EVENTS = ['gesturestart', 'gesturechange', 'gestureend'] as const;

/**
 * Keeps browser-level zoom gestures from changing the whole application.
 * React Flow still receives Ctrl+wheel/pinch events and applies them to its
 * own viewport because preventDefault does not stop event propagation.
 */
export function installPageZoomGuard(
  targetWindow: Window = window,
  targetDocument: Document = document
): () => void {
  const preventWheelZoom = (event: WheelEvent) => {
    if (event.ctrlKey || event.metaKey) event.preventDefault();
  };
  const preventKeyboardZoom = (event: KeyboardEvent) => {
    const isZoomShortcut = PAGE_ZOOM_KEYS.has(event.key) || PAGE_ZOOM_CODES.has(event.code);
    if ((event.ctrlKey || event.metaKey) && isZoomShortcut) event.preventDefault();
  };
  const preventGestureZoom: EventListener = (event) => event.preventDefault();

  targetWindow.addEventListener('wheel', preventWheelZoom, { capture: true, passive: false });
  targetWindow.addEventListener('keydown', preventKeyboardZoom, { capture: true });
  for (const eventName of GESTURE_EVENTS) {
    targetDocument.addEventListener(eventName, preventGestureZoom, { capture: true, passive: false });
  }

  return () => {
    targetWindow.removeEventListener('wheel', preventWheelZoom, true);
    targetWindow.removeEventListener('keydown', preventKeyboardZoom, true);
    for (const eventName of GESTURE_EVENTS) {
      targetDocument.removeEventListener(eventName, preventGestureZoom, true);
    }
  };
}
