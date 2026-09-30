import { Check, CircleAlert, LoaderCircle, Search, Sprout } from 'lucide-react';
import { useEffect, useState } from 'react';
import { addResolvedTaxon, autocompleteTaxa, resolveTaxon } from '../science';
import { useUiStore } from '../store';
import type { ResolvedTaxon, TaxonCandidate } from '../types';
import { Modal, ModalDismiss } from './Modal';

export function AddTaxonDialog({ onClose, onAdded }: { onClose: () => void; onAdded: (nodeId: string) => void }) {
  const [query, setQuery] = useState('');
  const [candidates, setCandidates] = useState<TaxonCandidate[]>([]);
  const [resolved, setResolved] = useState<ResolvedTaxon | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [controller, setController] = useState<AbortController | null>(null);

  useEffect(() => () => controller?.abort(), [controller]);

  const search = async () => {
    controller?.abort();
    const nextController = new AbortController();
    setController(nextController);
    setLoading(true);
    setError(null);
    setResolved(null);
    try {
      setCandidates(await autocompleteTaxa(query, nextController.signal));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Ricerca non disponibile');
    } finally {
      setLoading(false);
    }
  };

  const choose = async (candidate: TaxonCandidate) => {
    controller?.abort();
    const nextController = new AbortController();
    setController(nextController);
    setLoading(true);
    setError(null);
    try {
      setResolved(await resolveTaxon(candidate, nextController.signal));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Impossibile risolvere il taxon');
    } finally {
      setLoading(false);
    }
  };

  const add = async () => {
    if (!resolved) return;
    setLoading(true);
    setError(null);
    try {
      onAdded(await addResolvedTaxon(resolved));
      useUiStore.getState().pushToast('Taxon aggiunto all’albero');
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Impossibile aggiungere il taxon');
    } finally {
      setLoading(false);
    }
  };

  const blocked = !resolved || resolved.ambiguous || Boolean(resolved.conflict);

  return (
    <Modal
      title="Aggiungi un taxon"
      subtitle="Consulta fonti esterne, poi verifica la linea proposta prima di inserirla."
      onClose={onClose}
      wide
      footer={
        <>
          <ModalDismiss className="button button--ghost">Annulla</ModalDismiss>
          <button
            className="button button--primary"
            type="button"
            disabled={blocked || loading}
            onClick={() => void add()}
          >
            {loading ? <LoaderCircle className="spin" size={16} /> : <Check size={16} />} Conferma inserimento
          </button>
        </>
      }
    >
      <form
        className="scientific-search"
        onSubmit={(event) => {
          event.preventDefault();
          void search();
        }}
      >
        <Search size={18} />
        <input
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Es. Calathea orbifolia"
          minLength={3}
        />
        <button className="button button--secondary" disabled={query.trim().length < 3 || loading}>
          Cerca
        </button>
      </form>

      {error && (
        <div className="notice notice--error">
          <CircleAlert size={17} /> {error}
        </div>
      )}
      {loading && (
        <div className="loading-row">
          <LoaderCircle className="spin" /> Consultazione delle fonti…
        </div>
      )}

      <div className="lookup-layout">
        <div className="candidate-list">
          {candidates.map((candidate) => (
            <button
              key={candidate.ottId}
              type="button"
              className={resolved?.candidate.ottId === candidate.ottId ? 'is-selected' : ''}
              onClick={() => void choose(candidate)}
            >
              <Sprout size={15} />
              <span>
                <strong className="is-scientific">{candidate.name}</strong>
                <small>OTT {candidate.ottId}</small>
              </span>
            </button>
          ))}
          {!loading && query && !candidates.length && (
            <p className="empty-state">Avvia la ricerca per vedere i risultati.</p>
          )}
        </div>

        <div className="resolution-preview">
          {!resolved ? (
            <div className="preview-placeholder">
              <Sprout size={30} />
              <p>Seleziona un risultato per confrontare nome e collocazione.</p>
            </div>
          ) : (
            <>
              <p className="eyebrow">ANTEPRIMA VERIFICATA</p>
              <h3 className="is-scientific">{resolved.canonicalName}</h3>
              {resolved.authorship && <p>{resolved.authorship}</p>}
              <dl className="detail-grid">
                <div>
                  <dt>Rango</dt>
                  <dd>
                    {resolved.rank}
                    {resolved.sourceRank && resolved.sourceRank !== resolved.rank && (
                      <small className="detail-grid__source">fonte: {resolved.sourceRank}</small>
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Stato</dt>
                  <dd>{resolved.accepted ? 'Nome accettato' : 'Da verificare'}</dd>
                </div>
                <div>
                  <dt>Open Tree</dt>
                  <dd>OTT {resolved.candidate.ottId}</dd>
                </div>
              </dl>
              {(resolved.ambiguous || resolved.conflict) && (
                <div className="notice notice--warning">
                  <CircleAlert size={17} />{' '}
                  {resolved.conflict || 'Corrispondenza ambigua: non verrà applicata automaticamente.'}
                </div>
              )}
              <h4>Linea proposta</h4>
              <ol className="lineage-list">
                {resolved.lineage.slice(-12).map((ancestor) => (
                  <li key={ancestor.ottId}>
                    <span>{ancestor.rank}</span>
                    <strong>{ancestor.name}</strong>
                  </li>
                ))}
                <li className="is-target">
                  <span>{resolved.rank}</span>
                  <strong>{resolved.canonicalName}</strong>
                </li>
              </ol>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
