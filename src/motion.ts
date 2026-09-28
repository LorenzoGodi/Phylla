/**
 * Exit durations used by components that stay mounted while they animate out.
 * They must be at least as long as the matching CSS animations in
 * src/styles, otherwise the element unmounts before its animation finishes.
 */
export const OVERLAY_EXIT_MS = 190;
export const MODAL_EXIT_MS = 170;

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

/** Exit duration to wait for, collapsed to zero when the user asked for less motion. */
export function exitDuration(ms: number): number {
  return prefersReducedMotion() ? 0 : ms;
}
