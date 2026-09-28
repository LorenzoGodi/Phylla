import { useLiveQuery } from 'dexie-react-hooks';
import { ChevronRight, FlaskConical, Leaf, Plus, Search, X } from 'lucide-react';
import { useMemo } from 'react';
import { db, seed } from '../db';
import { matchesNode, normalizeSearch } from '../domain';
import type { PresenceState } from '../hooks/usePresence';
import { useUiStore } from '../store';
import { buildAssignedTaxonTags } from '../tags';

export function Sidebar({
  presence,
  onAddTaxon,
  onAudit,
  onClose
}: {
  presence: PresenceState;
  onAddTaxon: () => void;
  onAudit: () => void;
  onClose: () => void;
}) {
  const nodes = useLiveQuery(() => db.nodes.toArray(), []) ?? [];
  const specimens = useLiveQuery(() => db.specimens.toArray(), []) ?? [];
  const tagThemes = useLiveQuery(() => db.tagThemes.toArray(), []) ?? [];
  const tagDefinitions = useLiveQuery(() => db.tagDefinitions.toArray(), []) ?? [];
  const tagAssignments = useLiveQuery(() => db.taxonTagAssignments.toArray(), []) ?? [];
  const query = useUiStore((state) => state.searchQuery);
  const rankFilter = useUiStore((state) => state.rankFilter);
  const setQuery = useUiStore((state) => state.setSearchQuery);
  const setRankFilter = useUiStore((state) => state.setRankFilter);
  const requestFocus = useUiStore((state) => state.requestFocus);
  const assignedTagsByTaxon = useMemo(
    () => buildAssignedTaxonTags(tagThemes, tagDefinitions, tagAssignments),
    [tagAssignments, tagDefinitions, tagThemes]
  );

  const results = useMemo(() => {
    const eligible = nodes.filter((node) => node.kind !== 'branch' && (!rankFilter || node.rank === rankFilter));
    if (!query.trim())
      return eligible
        .filter((node) => node.verificationStatus !== 'verified_source')
        .sort((first, second) => {
          const firstPriority = first.verificationStatus === 'legacy_incomplete' ? 0 : 1;
          const secondPriority = second.verificationStatus === 'legacy_incomplete' ? 0 : 1;
          return (
            firstPriority - secondPriority || (first.canonicalName ?? '').localeCompare(second.canonicalName ?? '')
          );
        })
        .slice(0, 80);
    const normalized = normalizeSearch(query);
    const specimenTaxa = new Set(
      specimens
        .filter(
          (item) =>
            normalizeSearch(item.displayName).includes(normalized) ||
            item.tags.some((tag) => normalizeSearch(tag).includes(normalized))
        )
        .map((item) => item.taxonId)
    );
    const taggedTaxa = new Set(
      [...assignedTagsByTaxon.entries()]
        .filter(([, tags]) =>
          tags.some((tag) => normalizeSearch(`${tag.themeLabel} ${tag.tagLabel}`).includes(normalized))
        )
        .map(([taxonId]) => taxonId)
    );
    return eligible
      .filter((node) => matchesNode(node, query) || specimenTaxa.has(node.id) || taggedTaxa.has(node.id))
      .slice(0, 80);
  }, [assignedTagsByTaxon, nodes, query, rankFilter, specimens]);

  const reviewCount = nodes.filter(
    (node) => node.kind !== 'branch' && node.verificationStatus !== 'verified_source'
  ).length;
  const verifiedCount = nodes.filter(
    (node) => node.kind !== 'branch' && node.verificationStatus === 'verified_source'
  ).length;

  return (
    <aside
      id="search-drawer"
      className="sidebar sidebar--overlay sidebar--search-drawer is-open"
      aria-labelledby="search-drawer-title"
      data-state={presence}
      inert={presence === 'closing'}
    >
      <header className="sidebar__header">
        <div>
          <p className="eyebrow">Navigazione</p>
          <h2 id="search-drawer-title">Cerca nell’albero</h2>
        </div>
        <button className="icon-button sidebar__close" type="button" onClick={onClose} aria-label="Chiudi ricerca">
          <X size={18} />
        </button>
      </header>
      <div className="sidebar__search">
        <Search size={17} />
        <input
          autoFocus
          data-search-input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Taxon, nome comune, tag, esemplare…"
          aria-label="Cerca nell’albero"
        />
      </div>

      <div className="sidebar__actions">
        <button className="button button--primary" type="button" onClick={onAddTaxon}>
          <Plus size={16} /> Aggiungi taxon
        </button>
        <button className="button button--ghost" type="button" onClick={onAudit} title="Controllo scientifico globale">
          <FlaskConical size={16} /> Audit
        </button>
      </div>

      <section className="rank-filter" aria-label="Filtra per rango">
        <button className={!rankFilter ? 'is-active' : ''} onClick={() => setRankFilter(null)} type="button">
          Tutti
        </button>
        {seed.ranks
          .filter((rank) => rank.label)
          .map((rank) => (
            <button
              key={rank.key}
              className={rankFilter === rank.key ? 'is-active' : ''}
              onClick={() => setRankFilter(rankFilter === rank.key ? null : rank.key)}
              style={{ '--chip': rank.chip } as React.CSSProperties}
              type="button"
            >
              {rank.label}
            </button>
          ))}
      </section>

      <div className="sidebar__section-title">
        <span>{query ? `${results.length} risultati` : 'Da completare'}</span>
        <span>{nodes.length} nodi</span>
      </div>
      <div className="search-results">
        {results.map((node) => {
          const tags = assignedTagsByTaxon.get(node.id) ?? [];
          return (
            <button className="search-result" type="button" key={node.id} onClick={() => requestFocus(node.id)}>
              <span className="search-result__icon">
                <Leaf size={14} />
              </span>
              <span>
                <strong
                  className={['genere', 'specie', 'sottospecie'].includes(node.rank ?? '') ? 'is-scientific' : ''}
                >
                  {node.canonicalName || 'Snodo anonimo'}
                </strong>
                <small>
                  {node.rank || 'clade'}
                  {node.commonNames[0] ? ` · ${node.commonNames[0]}` : ''}
                </small>
                {tags.length > 0 && (
                  <span className="search-result__tags">
                    {tags
                      .slice(0, 2)
                      .map((tag) => `${tag.themeLabel}: ${tag.tagLabel}`)
                      .join(' · ')}
                    {tags.length > 2 ? ` · +${tags.length - 2}` : ''}
                  </span>
                )}
              </span>
              <ChevronRight size={14} />
            </button>
          );
        })}
        {!results.length && <p className="empty-state">Nessun elemento corrisponde alla ricerca.</p>}
      </div>

      <footer className="sidebar__footer">
        <span className="status-dot" />
        <span>
          {verifiedCount} verificati · {reviewCount} da revisionare
        </span>
      </footer>
    </aside>
  );
}
