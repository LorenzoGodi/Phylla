import { useLiveQuery } from 'dexie-react-hooks';
import { ChevronRight, FlaskConical, Leaf, Plus, Search, X } from 'lucide-react';
import { useMemo, useRef, type KeyboardEvent } from 'react';
import { db, seed } from '../db';
import { matchesNode, normalizeSearch, taxonDisplayName } from '../domain';
import { matchRange } from '../highlight';
import type { PresenceState } from '../hooks/usePresence';
import { posterRankOf } from '../ranks';
import { useUiStore } from '../store';
import { buildAssignedTaxonTags } from '../tags';

const RANK_CHIPS = new Map(seed.ranks.map((rank) => [rank.key, rank.chip]));
const SCIENTIFIC_RANKS = ['genere', 'specie', 'sottospecie'];

function Highlighted({ text, query }: { text: string; query: string }) {
  const range = matchRange(text, query);
  if (!range) return <>{text}</>;
  return (
    <>
      {text.slice(0, range[0])}
      <mark>{text.slice(range[0], range[1])}</mark>
      {text.slice(range[1])}
    </>
  );
}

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
  const inputRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const assignedTagsByTaxon = useMemo(
    () => buildAssignedTaxonTags(tagThemes, tagDefinitions, tagAssignments),
    [tagAssignments, tagDefinitions, tagThemes]
  );

  const results = useMemo(() => {
    const eligible = nodes.filter(
      (node) => node.kind !== 'branch' && (!rankFilter || posterRankOf(node) === rankFilter)
    );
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

  const focusResult = (index: number) => {
    const items = resultsRef.current?.querySelectorAll<HTMLButtonElement>('.search-result');
    if (!items?.length) return;
    items[Math.max(0, Math.min(items.length - 1, index))].focus();
  };

  const onInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      focusResult(0);
    } else if (event.key === 'Enter' && results[0]) {
      event.preventDefault();
      requestFocus(results[0].id);
    }
  };

  const onResultKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      focusResult(index + 1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (index === 0) inputRef.current?.focus();
      else focusResult(index - 1);
    }
  };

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
        <button
          className="icon-button icon-button--ghost sidebar__close"
          type="button"
          onClick={onClose}
          aria-label="Chiudi ricerca"
        >
          <X size={18} />
        </button>
      </header>
      <div className="sidebar__search">
        <Search size={17} />
        <input
          ref={inputRef}
          autoFocus
          data-search-input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onInputKeyDown}
          placeholder="Taxon, nome comune, tag, esemplare…"
          aria-label="Cerca nell’albero"
          aria-controls="search-results"
        />
        {query && (
          <button
            type="button"
            className="sidebar__clear"
            aria-label="Cancella ricerca"
            onClick={() => {
              setQuery('');
              inputRef.current?.focus();
            }}
          >
            <X size={14} />
          </button>
        )}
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
      <div className="search-results" id="search-results" ref={resultsRef}>
        {results.map((node, index) => {
          const tags = assignedTagsByTaxon.get(node.id) ?? [];
          const name = node.canonicalName ? taxonDisplayName(node) : 'Snodo anonimo';
          return (
            <button
              className="search-result"
              type="button"
              key={node.id}
              onClick={() => requestFocus(node.id)}
              onKeyDown={(event) => onResultKeyDown(event, index)}
            >
              <span
                className="search-result__icon"
                style={
                  { '--chip': RANK_CHIPS.get(node.rank ?? '') ?? 'var(--rank-fallback-chip)' } as React.CSSProperties
                }
              >
                <Leaf size={14} />
              </span>
              <span>
                <strong className={SCIENTIFIC_RANKS.includes(node.rank ?? '') ? 'is-scientific' : ''}>
                  <Highlighted text={name} query={query} />
                </strong>
                <small>
                  {node.rank || 'clade'}
                  {node.commonNames[0] ? ' · ' : ''}
                  {node.commonNames[0] && <Highlighted text={node.commonNames[0]} query={query} />}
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
        {query && results.length > 0 && (
          <span className="sidebar__hint" aria-hidden="true" title="Frecce per scegliere, Invio per aprire">
            <kbd>↑</kbd>
            <kbd>↓</kbd>
            <kbd>↵</kbd>
          </span>
        )}
      </footer>
    </aside>
  );
}
