// Name → OTT id mapping (§4.2). Pure.
import { TIP_RANKS } from './policy.mjs';

/** Same normalization as `review-scientific-data.mjs`. */
export const normalize = (value) =>
  String(value ?? '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const asOttId = (value) => {
  if (value == null || value === '') return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};

/** Rules 1 and 2: the node's own `externalIds.ott`, then the scientific review's accepted id. */
export function mapFromLocal(node, reviewResult) {
  const own = asOttId(node?.externalIds?.ott);
  if (own) return { ottId: own, via: 'external_id' };
  const openTree = reviewResult?.evidence?.openTree;
  const reviewed = openTree?.accepted === true ? asOttId(openTree.ottId) : null;
  if (reviewed) return { ottId: reviewed, via: 'scientific_review' };
  return null;
}

/**
 * Rule 3: one TNRS result (projection) for the node's canonical name.
 * Accepts the single exact non-synonym match at any rank, or the single exact synonym target at a tip rank.
 * Above the tip ranks a name that TNRS knows only as a synonym of one taxon (Cycadopsida → Cycadidae) is not
 * followed, because the accepted taxon may be circumscribed differently: it is skipped as `synonym_above_tip_rank`,
 * not as ambiguous.
 */
export function resolveTnrs(node, tnrsResult, tipRanks = TIP_RANKS) {
  const name = node.canonicalName;
  const matches = tnrsResult?.matches ?? [];
  const exact = matches.filter((m) => m.score === 1 && !m.is_approximate_match && !m.is_suppressed);
  const accepted = exact.filter((m) => !m.is_synonym && normalize(m.name) === normalize(name));
  const acceptedIds = [...new Set(accepted.map((m) => m.ott_id))];
  if (acceptedIds.length === 1) return { ottId: acceptedIds[0], via: 'tnrs_exact' };
  const ids = [...new Set(exact.map((m) => m.ott_id))];
  if (acceptedIds.length === 0 && ids.length === 1) {
    if (tipRanks.has(node.rank)) return { ottId: ids[0], via: 'tnrs_unique_synonym', acceptedName: exact[0].name };
    if (exact.every((m) => m.is_synonym)) return { skip: 'synonym_above_tip_rank' };
  }
  return { skip: exact.length === 0 ? 'no_ott_mapping' : 'name_ambiguous' };
}
