/**
 * Vertical pitch (px) between repeated rank-band watermarks, and the offset of
 * the first watermark from the band top. Shared by the band renderer (which
 * positions each watermark) and the layout wiring (which decides how many to
 * emit) so the two can never drift out of sync.
 */
export const RANK_WATERMARK_PITCH = 420;
export const RANK_WATERMARK_OFFSET = 70;

/**
 * Dash and gap (px, at zoom 1) of a partial branch. The canvas edges and the
 * legend swatch that explains them both draw with it, so the key always shows
 * the same rhythm as the branches.
 */
export const PARTIAL_BRANCH_DASH = { on: 5, off: 4 } as const;
export const PARTIAL_BRANCH_DASHARRAY = `${PARTIAL_BRANCH_DASH.on} ${PARTIAL_BRANCH_DASH.off}`;
