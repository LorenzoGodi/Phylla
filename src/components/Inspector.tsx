import { useLiveQuery } from 'dexie-react-hooks';
import {
  CalendarDays,
  Camera,
  CircleAlert,
  ExternalLink,
  GitBranch,
  ImagePlus,
  Leaf,
  MapPin,
  PencilLine,
  Plus,
  Tags,
  Trash2,
  Undo2,
  X
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { describeBranches } from '../cladogram';
import {
  applyPlacementProposal,
  db,
  importedPlacementFor,
  type PlacementValidation,
  restoreImportedPlacement,
  seed,
  validatePlacementChange
} from '../db';
import {
  buildRelations,
  collapsedTaxaCount,
  normalizeSearch,
  sameChildren,
  scientificParents,
  taxonDisplayName,
  taxonRelations,
  visibleTree,
  type TaxonRelative
} from '../domain';
import {
  collapsedBranchLine,
  coverageLines,
  filteredBranchesLine,
  lineText,
  nodeNamer,
  placementLines,
  provenanceLine,
  UNVERIFIED_LINE,
  type VerdictLine
} from '../forkLabels';
import { optimizePhoto } from '../photo';
import type { PresenceState } from '../hooks/usePresence';
import { useUiStore } from '../store';
import { buildAssignedTaxonTags } from '../tags';
import type { NodeKind, PhotoAsset, Placement, ScientificNode, Specimen } from '../types';
import { ConfirmDialog } from './ConfirmDialog';
import { Modal, ModalDismiss } from './Modal';
import { TaxonTagEditorDialog, TaxonTagsSection } from './TaxonTags';

const INSPECTOR_TABS = ['taxon', 'specimens', 'sources'] as const;
const RANK_CHIPS = new Map(seed.ranks.map((rank) => [rank.key, rank.chip]));
// An anonymous junction is never selected, so 'Snodo' only completes the record.
const KIND_LABELS: Record<NodeKind, string> = { taxon: 'Taxon', clade: 'Clade', branch: 'Snodo' };
// Longer lists of children or sisters open on request.
const RELATIVES_SHOWN = 8;

function statusLabel(status: ScientificNode['verificationStatus']) {
  return {
    verified_source: 'Verificato con fonte',
    legacy_review: 'Migrazione da revisionare',
    legacy_incomplete: 'Informazioni incomplete',
    local_override: 'Override locale con fonte'
  }[status];
}

/** A parent's name; an anonymous one is named after its nearest named ancestor, as in the canvas alerts. */
function parentLabel(parent: ScientificNode, nodes: ScientificNode[], placements: Placement[]): string {
  if (parent.canonicalName) return taxonDisplayName(parent);
  const nodeById = new Map(nodes.map((candidate) => [candidate.id, candidate]));
  const parentByChild = scientificParents(placements);
  const seen = new Set<string>();
  for (let cursor = parentByChild.get(parent.id); cursor && !seen.has(cursor); cursor = parentByChild.get(cursor)) {
    seen.add(cursor);
    const ancestor = nodeById.get(cursor);
    if (ancestor?.canonicalName) return `uno snodo anonimo sotto ${taxonDisplayName(ancestor)}`;
  }
  return 'uno snodo anonimo';
}

function PhotoThumb({ photo, alt }: { photo: PhotoAsset; alt: string }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const objectUrl = URL.createObjectURL(photo.thumbnail);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [photo.thumbnail]);
  return url ? <img src={url} alt={alt} /> : <span />;
}

const LIST_FORMAT = new Intl.ListFormat('it', { type: 'conjunction' });

/** Lines of Open Tree's verdicts, one per line, with the studies they name linked to Open Tree, in a new tab. */
function VerdictLines({ lines }: { lines: VerdictLine[] }) {
  return lines.map((line, index) => (
    <span key={index}>
      {line.map((part, partIndex) =>
        typeof part === 'string' ? (
          part
        ) : (
          <a
            key={partIndex}
            href={part.url}
            target="_blank"
            rel="noopener noreferrer"
            title="Apre lo studio su Open Tree in una nuova scheda"
          >
            {part.label}
          </a>
        )
      )}
    </span>
  ));
}

/** Row of a child or sister. Anonymous clades are not cards, so they are named by the taxa they group. */
function RelativeRow({ relative, onFocus }: { relative: TaxonRelative; onFocus: (id: string) => void }) {
  const { node, members } = relative;
  if (node.kind === 'branch') {
    const names = members.map(taxonDisplayName);
    const shown = names.length > 4 ? [...names.slice(0, 4), `altri ${names.length - 4}`] : names;
    // Focusable from script only, for when 'Mostra tutti' reveals it first.
    return (
      <div className="taxon-links__row" tabIndex={-1}>
        <span>snodo</span>
        <strong>
          Snodo anonimo
          {shown.length > 0 && <small>con {LIST_FORMAT.format(shown)}</small>}
        </strong>
      </div>
    );
  }
  return (
    <button type="button" className="taxon-links__row" onClick={() => onFocus(node.id)} title="Mostra nell’albero">
      <span>{node.rank || (node.kind === 'clade' ? 'clade' : 'taxon')}</span>
      <strong>{taxonDisplayName(node)}</strong>
    </button>
  );
}

/** A taxon's children or sisters, as buttons that show each one in the tree. */
function RelativesSection({
  title,
  label,
  relatives,
  expanded,
  onExpand,
  onFocus
}: {
  title: string;
  label: string;
  relatives: TaxonRelative[];
  expanded: boolean;
  onExpand: () => void;
  onFocus: (id: string) => void;
}) {
  const shown = expanded ? relatives : relatives.slice(0, RELATIVES_SHOWN);
  const listRef = useRef<HTMLUListElement>(null);
  const revealing = useRef(false);
  // 'Mostra tutti' goes away once pressed: focus moves on to the first row it revealed.
  useEffect(() => {
    if (!expanded || !revealing.current) return;
    revealing.current = false;
    listRef.current?.children[RELATIVES_SHOWN]?.querySelector<HTMLElement>('.taxon-links__row')?.focus();
  }, [expanded]);
  return (
    <section className="inspector-section">
      <h3>
        {title} ({relatives.length})
      </h3>
      <ul ref={listRef} className="taxon-links" aria-label={label}>
        {shown.map((relative) => (
          <li key={relative.node.id}>
            <RelativeRow relative={relative} onFocus={onFocus} />
          </li>
        ))}
      </ul>
      {shown.length < relatives.length && (
        <button
          type="button"
          className="text-button taxon-links__more"
          onClick={() => {
            revealing.current = true;
            onExpand();
          }}
        >
          Mostra tutti ({relatives.length})
        </button>
      )}
    </section>
  );
}

function SpecimenDialog({
  taxonId,
  specimen: existing,
  onClose
}: {
  taxonId: string;
  specimen?: Specimen;
  onClose: () => void;
}) {
  const [name, setName] = useState(existing?.displayName ?? '');
  const [eventType, setEventType] = useState<Specimen['eventType']>(existing?.eventType ?? 'acquisition');
  const [eventDate, setEventDate] = useState(existing?.eventDate ?? '');
  const [location, setLocation] = useState(existing?.location ?? '');
  const [notes, setNotes] = useState(existing?.notes ?? '');
  const [tags, setTags] = useState(existing?.tags.join(', ') ?? '');
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    if (!name.trim()) return;
    setSaving(true);
    setError(null);
    const now = new Date().toISOString();
    const specimen: Specimen = {
      id: existing?.id ?? crypto.randomUUID(),
      taxonId,
      displayName: name.trim(),
      eventType,
      eventDate: eventDate || null,
      location: location.trim(),
      notes: notes.trim(),
      tags: tags
        .split(',')
        .map((tag) => tag.trim())
        .filter(Boolean),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now
    };
    try {
      const photo = file ? await optimizePhoto(file, specimen.id) : null;
      await db.transaction('rw', [db.specimens, db.photos], async () => {
        await db.specimens.put(specimen);
        if (photo) {
          await db.photos.where('specimenId').equals(specimen.id).delete();
          await db.photos.add(photo);
        }
      });
      useUiStore.getState().pushToast(existing ? 'Modifiche all’esemplare salvate' : 'Esemplare salvato');
      onClose();
    } catch (reason) {
      const quota = reason instanceof DOMException && reason.name === 'QuotaExceededError';
      setError(
        quota
          ? 'Spazio locale insufficiente: l’esemplare non è stato salvato.'
          : reason instanceof Error
            ? reason.message
            : 'Salvataggio non riuscito'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={existing ? 'Modifica esemplare' : 'Nuovo esemplare'}
      subtitle="La scheda rimane collegata al taxon selezionato."
      onClose={onClose}
      footer={
        <>
          <ModalDismiss className="button button--ghost">Annulla</ModalDismiss>
          <button
            className="button button--primary"
            disabled={!name.trim() || saving}
            onClick={() => void save()}
            type="button"
          >
            <Leaf size={16} /> {saving ? 'Salvataggio…' : existing ? 'Salva modifiche' : 'Salva esemplare'}
          </button>
        </>
      }
    >
      {error && (
        <div className="notice notice--error">
          <CircleAlert size={17} /> {error}
        </div>
      )}
      <div className="form-grid">
        <label className="form-field form-field--full">
          <span>Nome personale *</span>
          <input
            autoFocus
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Es. Monstera del salotto"
          />
        </label>
        <label className="form-field">
          <span>Tipo</span>
          <select value={eventType} onChange={(event) => setEventType(event.target.value as Specimen['eventType'])}>
            <option value="acquisition">Acquisizione</option>
            <option value="observation">Osservazione</option>
          </select>
        </label>
        <label className="form-field">
          <span>Data</span>
          <input type="date" value={eventDate} onChange={(event) => setEventDate(event.target.value)} />
        </label>
        <label className="form-field form-field--full">
          <span>Luogo</span>
          <input
            value={location}
            onChange={(event) => setLocation(event.target.value)}
            placeholder="Casa, serra, giardino botanico…"
          />
        </label>
        <label className="form-field form-field--full">
          <span>Etichette esemplare</span>
          <input
            value={tags}
            onChange={(event) => setTags(event.target.value)}
            placeholder="interno, regalo, osservazione — separate da virgole"
          />
        </label>
        <label className="form-field form-field--full">
          <span>Note</span>
          <textarea rows={4} value={notes} onChange={(event) => setNotes(event.target.value)} />
        </label>
        <label className="photo-picker form-field--full">
          <ImagePlus size={22} />
          <span>{file ? file.name : 'Aggiungi una fotografia'}</span>
          <small>Verrà convertita in WebP e privata dei metadati.</small>
          <input type="file" accept="image/*" onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
        </label>
      </div>
    </Modal>
  );
}

function CorrectionDialog({ node, onClose }: { node: ScientificNode; onClose: () => void }) {
  const nodes = useLiveQuery(() => db.nodes.toArray(), []) ?? [];
  const [query, setQuery] = useState('');
  const [parentId, setParentId] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [rationale, setRationale] = useState('');
  const [validation, setValidation] = useState<PlacementValidation | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const candidates = useMemo(
    () =>
      nodes
        .filter(
          (candidate) =>
            candidate.id !== node.id &&
            candidate.canonicalName &&
            // Matched as listed, like the sidebar search.
            (!query || normalizeSearch(taxonDisplayName(candidate)).includes(normalizeSearch(query)))
        )
        .slice(0, 80),
    [node.id, nodes, query]
  );

  useEffect(() => {
    if (!parentId) return void setValidation(null);
    // A slow verdict for an earlier pick must not overwrite the current one.
    let cancelled = false;
    void validatePlacementChange(node.id, parentId).then((result) => {
      if (!cancelled) setValidation(result);
    });
    return () => {
      cancelled = true;
    };
  }, [node.id, parentId]);

  const apply = async () => {
    setSaving(true);
    setError(null);
    try {
      await applyPlacementProposal({ nodeId: node.id, proposedParentId: parentId, sourceUrl, rationale });
      useUiStore.getState().pushToast('Nuova collocazione applicata');
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Proposta non applicata');
    } finally {
      setSaving(false);
    }
  };

  const canApply = Boolean(validation?.valid && sourceUrl.trim() && rationale.trim() && !saving);
  return (
    <Modal
      title="Proposta topologica"
      subtitle={`Nuovo genitore per ${taxonDisplayName(node)}`}
      onClose={onClose}
      wide
      footer={
        <>
          <ModalDismiss className="button button--ghost">Annulla</ModalDismiss>
          <button className="button button--primary" disabled={!canApply} onClick={() => void apply()} type="button">
            <GitBranch size={16} /> Applica override
          </button>
        </>
      }
    >
      {error && (
        <div className="notice notice--error">
          <CircleAlert size={17} /> {error}
        </div>
      )}
      <div className="proposal-layout">
        <div>
          <label className="form-field">
            <span>Cerca nuovo genitore</span>
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Nome del clade o taxon"
            />
          </label>
          <div className="parent-list">
            {candidates.map((candidate) => (
              <button
                type="button"
                key={candidate.id}
                className={parentId === candidate.id ? 'is-selected' : ''}
                onClick={() => setParentId(candidate.id)}
              >
                <strong>{taxonDisplayName(candidate)}</strong>
                <small>{candidate.rank || 'clade'}</small>
              </button>
            ))}
          </div>
        </div>
        <div className="proposal-evidence">
          <label className="form-field">
            <span>Fonte URL *</span>
            <input
              type="url"
              value={sourceUrl}
              onChange={(event) => setSourceUrl(event.target.value)}
              placeholder="https://doi.org/…"
            />
          </label>
          <label className="form-field">
            <span>Motivazione e citazione *</span>
            <textarea
              rows={5}
              value={rationale}
              onChange={(event) => setRationale(event.target.value)}
              placeholder="Descrivi l’evidenza che supporta la nuova collocazione."
            />
          </label>
          {validation && (
            <div className={`notice ${validation.valid ? 'notice--success' : 'notice--error'}`}>
              {validation.valid ? <GitBranch size={17} /> : <CircleAlert size={17} />}
              {validation.valid
                ? `Proposta valida. Coinvolge ${validation.impactedDescendants} discendenti.`
                : validation.reason}
            </div>
          )}
          <p className="muted">
            La relazione precedente sarà conservata nella cronologia e l’override rimarrà visivamente distinto dal
            nucleo importato.
          </p>
        </div>
      </div>
    </Modal>
  );
}

export function Inspector({ nodeId, presence }: { nodeId: string; presence: PresenceState }) {
  const tab = useUiStore((state) => state.inspectorTab);
  const setTab = useUiStore((state) => state.setInspectorTab);
  const selectNode = useUiStore((state) => state.selectNode);
  const requestFocus = useUiStore((state) => state.requestFocus);
  const node = useLiveQuery(() => (nodeId ? db.nodes.get(nodeId) : undefined), [nodeId]);
  const placements =
    useLiveQuery(() => db.placements.where('status').anyOf('active', 'local_override').toArray(), []) ?? [];
  const allNodes = useLiveQuery(() => db.nodes.toArray(), []) ?? [];
  const tagThemes = useLiveQuery(() => db.tagThemes.orderBy('order').toArray(), []) ?? [];
  const tagDefinitions = useLiveQuery(() => db.tagDefinitions.toArray(), []) ?? [];
  const tagAssignments =
    useLiveQuery(() => (nodeId ? db.taxonTagAssignments.where('taxonId').equals(nodeId).toArray() : []), [nodeId]) ??
    [];
  const specimens =
    useLiveQuery(() => (nodeId ? db.specimens.where('taxonId').equals(nodeId).toArray() : []), [nodeId]) ?? [];
  const photos =
    useLiveQuery(async () => {
      if (!specimens.length) return [];
      return db.photos
        .where('specimenId')
        .anyOf(specimens.map((item) => item.id))
        .toArray();
    }, [specimens.map((item) => item.id).join(',')]) ?? [];
  const sources =
    useLiveQuery(async () => {
      if (!node?.sourceIds.length) return [];
      return db.sources.where('id').anyOf(node.sourceIds).toArray();
    }, [node?.sourceIds.join(',')]) ?? [];
  const [specimenEditor, setSpecimenEditor] = useState<Specimen | 'new' | null>(null);
  const [correct, setCorrect] = useState(false);
  const [tagEditor, setTagEditor] = useState(false);
  const [deleting, setDeleting] = useState<Specimen | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [restoringBusy, setRestoringBusy] = useState(false);
  const importedPlacement = useLiveQuery(() => (nodeId ? importedPlacementFor(nodeId) : undefined), [nodeId]);
  // What the canvas draws (collapsed branches, rank filter), so the fork is described as it is drawn.
  const posterLayout = useLiveQuery(() => db.layoutStates.get('poster'), []);
  const rankFilter = useUiStore((state) => state.rankFilter);
  // Lists opened in full, as `${nodeId}:${list}`: another taxon starts with them capped.
  const [expandedLists, setExpandedLists] = useState<ReadonlySet<string>>(() => new Set());
  const assignedTags = useMemo(
    () => (nodeId ? (buildAssignedTaxonTags(tagThemes, tagDefinitions, tagAssignments).get(nodeId) ?? []) : []),
    [nodeId, tagAssignments, tagDefinitions, tagThemes]
  );
  const { lineage, children, sisters, forkLines, placementVerdict, coverageVerdict } = useMemo(() => {
    const none = { forkLines: [], placementVerdict: [], coverageVerdict: [] };
    if (!nodeId) return { lineage: [], children: [], sisters: [], ...none };
    const view = visibleTree({
      nodes: allNodes,
      placements,
      collapsedIds: posterLayout?.collapsedIds ?? [],
      rankFilter
    });
    const branches = describeBranches(nodeId, view.nodes, view.placements, view);
    // A collapsed branch draws nothing below it, so it has no fork: the line says
    // what it hides, the count the canvas shows beside its wedge.
    const hiddenTaxa = posterLayout?.collapsedIds.includes(nodeId)
      ? collapsedTaxaCount(
          buildRelations(placements).children,
          nodeId,
          new Map(allNodes.map((candidate) => [candidate.id, candidate.kind]))
        )
      : 0;
    const nameOf = nodeNamer(allNodes, placements);
    const self = allNodes.find((candidate) => candidate.id === nodeId);
    // The verification counted the bundled children: after a local change its numbers say so
    // (once the placements have loaded, not while they are still empty), and name the units by
    // the ranks of the children it counted.
    const childrenChanged = placements.length > 0 && !sameChildren(nodeId, placements, seed.placements);
    const coverageVerdict = self
      ? coverageLines(
          nodeId,
          taxonDisplayName(self),
          childrenChanged ? nodeNamer(allNodes, seed.placements) : nameOf,
          undefined,
          childrenChanged
        )
      : [];
    return {
      ...taxonRelations(nodeId, allNodes, placements),
      forkLines:
        hiddenTaxa > 0
          ? [collapsedBranchLine(hiddenTaxa)]
          : branches.hiddenChildCount > 0
            ? [filteredBranchesLine(branches.hiddenChildCount)]
            : [],
      // Open Tree's verdict on the grouping above the taxon, and on how many of its members the poster shows.
      placementVerdict: placementLines(branches.above, nameOf, undefined, {
        nodeId,
        placements: branches.uncertain
      }),
      coverageVerdict
    };
  }, [allNodes, placements, nodeId, posterLayout, rankFilter]);

  if (!node) {
    return (
      <aside
        className="inspector inspector--overlay inspector--loading is-open"
        aria-label="Dettagli taxon"
        aria-busy="true"
        data-state={presence}
        inert={presence === 'closing'}
      >
        <button
          className="icon-button inspector__close"
          type="button"
          onClick={() => selectNode(null)}
          aria-label="Chiudi inspector"
        >
          <X size={18} />
        </button>
        <p>Caricamento dei dettagli…</p>
      </aside>
    );
  }

  const activePlacement =
    placements.find((placement) => placement.childId === node.id && placement.status === 'local_override') ??
    placements.find((placement) => placement.childId === node.id && placement.status === 'active');
  const parent = allNodes.find((candidate) => candidate.id === activePlacement?.parentId);
  const parentName = parent ? parentLabel(parent, allNodes, placements) : null;
  // A local move can be undone only when the placement it replaced is known.
  const importedParent =
    activePlacement?.status === 'local_override' && importedPlacement
      ? allNodes.find((candidate) => candidate.id === importedPlacement.parentId)
      : undefined;
  const photoBySpecimen = new Map(photos.map((photo) => [photo.specimenId, photo]));

  return (
    <aside
      className="inspector inspector--overlay is-open"
      aria-labelledby="inspector-title"
      data-state={presence}
      inert={presence === 'closing'}
    >
      <header className="inspector__header">
        <div className="inspector__heading-row">
          <p className="eyebrow">
            <span
              className="rank-dot"
              aria-hidden="true"
              style={
                { '--chip': RANK_CHIPS.get(node.rank ?? '') ?? 'var(--rank-fallback-chip)' } as React.CSSProperties
              }
            />
            {node.rank || (node.kind === 'clade' ? 'CLADE' : 'SNODO')}
          </p>
          <button
            className="icon-button inspector__close"
            type="button"
            onClick={() => selectNode(null)}
            aria-label="Chiudi inspector"
          >
            <X size={18} />
          </button>
        </div>
        <h2
          id="inspector-title"
          className={['genere', 'specie', 'sottospecie'].includes(node.rank ?? '') ? 'is-scientific' : ''}
        >
          {node.canonicalName ? taxonDisplayName(node) : 'Snodo anonimo'}
        </h2>
        {node.authorship && <p className="authorship">{node.authorship}</p>}
        <span className={`verification verification--${node.verificationStatus}`}>
          <CircleAlert size={13} /> {statusLabel(node.verificationStatus)}
        </span>
      </header>

      <nav
        className="inspector-tabs segmented"
        aria-label="Dettagli selezione"
        style={{ '--segment-index': INSPECTOR_TABS.indexOf(tab), '--segment-count': 3 } as React.CSSProperties}
      >
        <span className="segmented__indicator" aria-hidden="true" />
        <button type="button" aria-pressed={tab === 'taxon'} onClick={() => setTab('taxon')}>
          Taxon
        </button>
        <button type="button" aria-pressed={tab === 'specimens'} onClick={() => setTab('specimens')}>
          Esemplari <span className="count-badge">{specimens.length}</span>
        </button>
        <button type="button" aria-pressed={tab === 'sources'} onClick={() => setTab('sources')}>
          Fonti
        </button>
      </nav>

      <div className="inspector__content" key={tab}>
        {tab === 'taxon' && (
          <>
            <dl className="detail-list">
              <div>
                <dt>Genitore attivo</dt>
                {/* Plain text: the path below already links to it. */}
                <dd>
                  {parentName
                    ? (parent?.canonicalName && taxonDisplayName(parent)) ||
                      parentName.charAt(0).toLocaleUpperCase('it') + parentName.slice(1)
                    : 'Radice'}
                </dd>
              </div>
              {placementVerdict.length > 0 && (
                <div>
                  <dt>Relazione</dt>
                  <dd className="verdict-lines" data-verdict="placement">
                    <VerdictLines lines={placementVerdict} />
                  </dd>
                </div>
              )}
              {coverageVerdict.length > 0 && (
                <div>
                  <dt>Copertura</dt>
                  <dd className="verdict-lines" data-verdict="coverage">
                    <VerdictLines lines={coverageVerdict} />
                  </dd>
                </div>
              )}
              {/* A fork changed since the verification has no verdict to cite: no provenance beside it alone. */}
              {(coverageVerdict.length > 0 || placementVerdict.some((line) => lineText(line) !== UNVERIFIED_LINE)) && (
                <div>
                  <dt>Verifica</dt>
                  <dd className="verdict-provenance">{provenanceLine()}</dd>
                </div>
              )}
              {forkLines.length > 0 && (
                <div>
                  <dt>Diramazione</dt>
                  <dd className="fork-status">
                    {forkLines.map((line) => (
                      <span key={line}>{line}</span>
                    ))}
                  </dd>
                </div>
              )}
              <div>
                <dt>Tipo</dt>
                <dd>{KIND_LABELS[node.kind]}</dd>
              </div>
              {node.sourceRank && (
                <div>
                  <dt>Rango nella fonte</dt>
                  <dd>{node.sourceRank}</dd>
                </div>
              )}
              <div>
                <dt>Identificatori</dt>
                <dd>
                  {Object.entries(node.externalIds)
                    .map(([key, value]) => `${key.toUpperCase()} ${value}`)
                    .join(', ') || 'Nessuno'}
                </dd>
              </div>
            </dl>
            {children.length > 0 && (
              <RelativesSection
                title="Figli nella collezione"
                label={`Figli di ${taxonDisplayName(node)} nella collezione`}
                relatives={children}
                expanded={expandedLists.has(`${node.id}:children`)}
                onExpand={() => setExpandedLists((lists) => new Set(lists).add(`${node.id}:children`))}
                onFocus={requestFocus}
              />
            )}
            {parentName && sisters.length > 0 && (
              <RelativesSection
                title={`Altri figli di ${parentName}`}
                label={`Altri figli di ${parentName}`}
                relatives={sisters}
                expanded={expandedLists.has(`${node.id}:sisters`)}
                onExpand={() => setExpandedLists((lists) => new Set(lists).add(`${node.id}:sisters`))}
                onFocus={requestFocus}
              />
            )}
            <section className="inspector-section">
              <h3>Percorso nell’albero</h3>
              {lineage.length > 0 ? (
                <ol className="lineage-list" aria-label="Percorso completo dalla radice al taxon selezionato">
                  {lineage.map((ancestor) => {
                    const row = (
                      <>
                        <span>
                          {ancestor.rank ||
                            (ancestor.kind === 'clade' ? 'clade' : ancestor.kind === 'branch' ? 'snodo' : 'taxon')}
                        </span>
                        <strong>
                          {(ancestor.canonicalName && taxonDisplayName(ancestor)) ||
                            (ancestor.kind === 'branch'
                              ? 'Snodo anonimo'
                              : ancestor.kind === 'clade'
                                ? 'Clade senza nome'
                                : 'Taxon senza nome')}
                        </strong>
                      </>
                    );
                    const navigable = ancestor.id !== node.id && ancestor.kind !== 'branch';
                    const target = ancestor.id === node.id;
                    return (
                      <li
                        key={ancestor.id}
                        className={target ? 'is-target' : undefined}
                        aria-current={target ? 'location' : undefined}
                      >
                        {navigable ? (
                          <button
                            type="button"
                            className="lineage-list__row"
                            onClick={() => requestFocus(ancestor.id)}
                            title="Mostra nell’albero"
                          >
                            {row}
                          </button>
                        ) : (
                          <div className="lineage-list__row">{row}</div>
                        )}
                      </li>
                    );
                  })}
                </ol>
              ) : (
                <p className="empty-state">Il percorso di questo taxon non è ancora disponibile.</p>
              )}
            </section>
            {node.commonNames.length > 0 && (
              <section className="inspector-section">
                <h3>Nomi comuni</h3>
                <p>{node.commonNames.join(', ')}</p>
              </section>
            )}
            {node.kind === 'taxon' && <TaxonTagsSection tags={assignedTags} onEdit={() => setTagEditor(true)} />}
            {node.note && (
              <section className="inspector-section">
                <h3>Nota</h3>
                <p>{node.note}</p>
              </section>
            )}
            {activePlacement && (
              <div className="inspector-actions">
                <button
                  className="button button--secondary button--full"
                  type="button"
                  onClick={() => setCorrect(true)}
                >
                  <PencilLine size={16} /> Proponi una nuova collocazione
                </button>
                {importedParent && (
                  <button
                    className="button button--ghost button--full"
                    type="button"
                    onClick={() => setRestoring(true)}
                  >
                    <Undo2 size={16} /> Ripristina collocazione importata
                  </button>
                )}
              </div>
            )}
          </>
        )}

        {tab === 'specimens' && (
          <>
            <button
              className="button button--primary button--full"
              type="button"
              onClick={() => setSpecimenEditor('new')}
            >
              <Plus size={16} /> Nuovo esemplare
            </button>
            <div className="specimen-list">
              {specimens.map((specimen) => {
                const photo = photoBySpecimen.get(specimen.id);
                return (
                  <article className="specimen-card" key={specimen.id}>
                    {photo ? (
                      <PhotoThumb photo={photo} alt={specimen.displayName} />
                    ) : (
                      <div className="specimen-card__placeholder">
                        <Camera size={22} />
                      </div>
                    )}
                    <div className="specimen-card__body">
                      <div className="specimen-card__title">
                        <h3>{specimen.displayName}</h3>
                        <div className="specimen-card__actions">
                          <button
                            type="button"
                            aria-label="Modifica esemplare"
                            onClick={() => setSpecimenEditor(specimen)}
                          >
                            <PencilLine size={14} />
                          </button>
                          <button type="button" aria-label="Elimina esemplare" onClick={() => setDeleting(specimen)}>
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                      {specimen.eventDate && (
                        <p>
                          <CalendarDays size={13} /> {specimen.eventType === 'acquisition' ? 'Acquisita' : 'Osservata'}{' '}
                          il {specimen.eventDate}
                        </p>
                      )}
                      {specimen.location && (
                        <p>
                          <MapPin size={13} /> {specimen.location}
                        </p>
                      )}
                      {specimen.tags.length > 0 && (
                        <p>
                          <Tags size={13} /> {specimen.tags.join(' · ')}
                        </p>
                      )}
                      {specimen.notes && <p className="specimen-notes">{specimen.notes}</p>}
                    </div>
                  </article>
                );
              })}
              {!specimens.length && <p className="empty-state">Non hai ancora collegato esemplari a questo taxon.</p>}
            </div>
          </>
        )}

        {tab === 'sources' && (
          <div className="source-list">
            {sources.map((source) => (
              <article key={source.id}>
                <span>{source.provider}</span>
                <h3>{source.citation}</h3>
                <p>
                  {source.datasetVersion || (source.provider === 'user' ? 'Fonte personale' : 'Versione non indicata')}{' '}
                  · consultata {new Date(source.accessedAt).toLocaleDateString('it-IT')}
                </p>
                {source.url && (
                  <a href={source.url} target="_blank" rel="noreferrer">
                    Apri fonte <ExternalLink size={13} />
                  </a>
                )}
              </article>
            ))}
            {!sources.length && <p className="empty-state">Nessuna fonte associata.</p>}
          </div>
        )}
      </div>

      {specimenEditor && (
        <SpecimenDialog
          taxonId={node.id}
          specimen={specimenEditor === 'new' ? undefined : specimenEditor}
          onClose={() => setSpecimenEditor(null)}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title="Eliminare l’esemplare?"
          message={`“${deleting.displayName}” e la sua fotografia verranno rimossi definitivamente. L’operazione non è reversibile.`}
          confirmLabel={deletingBusy ? 'Eliminazione…' : 'Elimina'}
          tone="danger"
          busy={deletingBusy}
          onConfirm={async () => {
            setDeletingBusy(true);
            try {
              await db.transaction('rw', [db.specimens, db.photos], async () => {
                await db.photos.where('specimenId').equals(deleting.id).delete();
                await db.specimens.delete(deleting.id);
              });
              setDeleting(null);
              useUiStore.getState().pushToast('Esemplare eliminato');
            } finally {
              setDeletingBusy(false);
            }
          }}
          onCancel={() => setDeleting(null)}
        />
      )}
      {correct && <CorrectionDialog node={node} onClose={() => setCorrect(false)} />}
      {restoring && importedParent && (
        <ConfirmDialog
          title="Ripristinare la collocazione importata?"
          message={`${node.canonicalName ? taxonDisplayName(node) : 'Il taxon'} tornerà sotto ${parentLabel(importedParent, allNodes, placements)}, dove si trovava prima degli spostamenti locali, e riprenderà lo stato di verifica precedente. Gli override applicati e le loro fonti restano nella cronologia.`}
          confirmLabel={restoringBusy ? 'Ripristino…' : 'Ripristina'}
          busy={restoringBusy}
          onConfirm={async () => {
            setRestoringBusy(true);
            try {
              await restoreImportedPlacement(node.id);
              useUiStore.getState().pushToast('Collocazione importata ripristinata');
            } catch (reason) {
              useUiStore
                .getState()
                .pushToast(reason instanceof Error ? reason.message : 'Ripristino non riuscito', 'error');
            } finally {
              setRestoringBusy(false);
              setRestoring(false);
            }
          }}
          onCancel={() => setRestoring(false)}
        />
      )}
      {tagEditor && (
        <TaxonTagEditorDialog
          taxonId={node.id}
          taxonName={taxonDisplayName(node)}
          themes={tagThemes}
          definitions={tagDefinitions}
          assignedTagIds={tagAssignments.map((assignment) => assignment.tagId)}
          onClose={() => setTagEditor(false)}
        />
      )}
    </aside>
  );
}
