/**
 * Vertical pitch (px) between repeated rank-band watermarks, and the offset of
 * the first watermark from the band top. Shared by the band renderer (which
 * positions each watermark) and the layout wiring (which decides how many to
 * emit) so the two can never drift out of sync.
 */
export const RANK_WATERMARK_PITCH = 420;
export const RANK_WATERMARK_OFFSET = 70;
