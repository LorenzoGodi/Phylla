import { afterEach, describe, expect, it } from 'vitest';
import { installPageZoomGuard } from './pageZoom';

let removeGuard: (() => void) | null = null;

afterEach(() => {
  removeGuard?.();
  removeGuard = null;
});

describe('blocco dello zoom della pagina', () => {
  it('blocca pinch e Ctrl/Cmd + rotella senza intercettare lo scroll normale', () => {
    removeGuard = installPageZoomGuard();
    const pinch = new WheelEvent('wheel', { ctrlKey: true, cancelable: true });
    const commandWheel = new WheelEvent('wheel', { metaKey: true, cancelable: true });
    const scroll = new WheelEvent('wheel', { cancelable: true });

    window.dispatchEvent(pinch);
    window.dispatchEvent(commandWheel);
    window.dispatchEvent(scroll);

    expect(pinch.defaultPrevented).toBe(true);
    expect(commandWheel.defaultPrevented).toBe(true);
    expect(scroll.defaultPrevented).toBe(false);
  });

  it.each(['+', '-', '=', '_', '0', 'Add', 'Subtract'])('blocca la scorciatoia di zoom %s', (key) => {
    removeGuard = installPageZoomGuard();
    const shortcut = new KeyboardEvent('keydown', { key, ctrlKey: true, cancelable: true });
    window.dispatchEvent(shortcut);
    expect(shortcut.defaultPrevented).toBe(true);
  });

  it('riconosce anche i tasti del tastierino numerico', () => {
    removeGuard = installPageZoomGuard();
    const shortcut = new KeyboardEvent('keydown', {
      key: 'Unidentified',
      code: 'NumpadAdd',
      metaKey: true,
      cancelable: true
    });
    window.dispatchEvent(shortcut);
    expect(shortcut.defaultPrevented).toBe(true);
  });

  it('lascia disponibili le scorciatoie non legate allo zoom', () => {
    removeGuard = installPageZoomGuard();
    const shortcut = new KeyboardEvent('keydown', { key: 'f', metaKey: true, cancelable: true });
    window.dispatchEvent(shortcut);
    expect(shortcut.defaultPrevented).toBe(false);
  });

  it('blocca gli eventi gesture usati da Safari per lo zoom del documento', () => {
    removeGuard = installPageZoomGuard();
    const gesture = new Event('gesturestart', { bubbles: true, cancelable: true });
    document.body.dispatchEvent(gesture);
    expect(gesture.defaultPrevented).toBe(true);
  });
});
