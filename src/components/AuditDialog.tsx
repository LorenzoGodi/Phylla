import { useLiveQuery } from 'dexie-react-hooks';
import { CircleAlert, FlaskConical, LoaderCircle, Pause, Play, RotateCcw } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { db } from '../db';
import { taxonDisplayName } from '../domain';
import { runScientificAudit } from '../science';
import type { AuditCategory, AuditResult } from '../types';
import { Modal, ModalDismiss } from './Modal';

const labels: Record<AuditCategory, string> = {
  unchanged: 'Invariati',
  synonym: 'Nome o sinonimo',
  rank_changed: 'Rango differente',
  placement_changed: 'Collocazione differente',
  ambiguous: 'Ambigui',
  error: 'Errori'
};

export function AuditDialog({ onClose }: { onClose: () => void }) {
  const nodes = useLiveQuery(() => db.nodes.toArray(), []) ?? [];
  const placements = useLiveQuery(() => db.placements.toArray(), []) ?? [];
  const stored = useLiveQuery(() => db.auditResults.orderBy('checkedAt').reverse().toArray(), []) ?? [];
  const [runId, setRunId] = useState<string | null>(null);
  const [results, setResults] = useState<AuditResult[]>([]);
  const [state, setState] = useState<'idle' | 'running' | 'paused' | 'done'>('idle');
  const [progress, setProgress] = useState({ done: 0, total: nodes.filter((node) => node.canonicalName).length });
  const [error, setError] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);

  const displayed = results.length ? results : stored.slice(0, 250);
  const groups = useMemo(
    () =>
      Object.entries(labels).map(([category, label]) => ({
        category: category as AuditCategory,
        label,
        items: displayed.filter((result) => result.category === category)
      })),
    [displayed]
  );

  const start = async (resume = false) => {
    const activeRunId = resume && runId ? runId : crypto.randomUUID();
    const existing = resume ? results : [];
    if (!resume) {
      setResults([]);
      setProgress({ done: 0, total: nodes.filter((node) => node.canonicalName).length });
    }
    setRunId(activeRunId);
    setState('running');
    setError(null);
    controller.current = new AbortController();
    try {
      await runScientificAudit({
        nodes,
        placements,
        signal: controller.current.signal,
        runId: activeRunId,
        skipNodeIds: new Set(existing.map((result) => result.nodeId)),
        onProgress: (done, total) => setProgress({ done, total }),
        onResult: async (result) => {
          setResults((current) => [...current, result]);
          await db.auditResults.put(result);
        }
      });
      setState('done');
    } catch (reason) {
      if (reason instanceof DOMException && reason.name === 'AbortError') setState('paused');
      else {
        setState('paused');
        setError(reason instanceof Error ? reason.message : 'Audit interrotto');
      }
    }
  };

  const pause = () => controller.current?.abort();
  const changed = displayed.filter((result) => result.category !== 'unchanged');

  return (
    <Modal
      title="Controllo scientifico globale"
      subtitle="Confronta i taxa nominati con Catalogue of Life e Open Tree senza modificare l’albero."
      onClose={() => {
        controller.current?.abort();
        onClose();
      }}
      wide
      footer={
        <>
          <ModalDismiss className="button button--ghost">Chiudi</ModalDismiss>
          {state === 'running' ? (
            <button className="button button--secondary" type="button" onClick={pause}>
              <Pause size={16} /> Sospendi
            </button>
          ) : state === 'paused' ? (
            <button className="button button--primary" type="button" onClick={() => void start(true)}>
              <Play size={16} /> Riprendi
            </button>
          ) : (
            <button
              className="button button--primary"
              type="button"
              onClick={() => void start(false)}
              disabled={!nodes.length}
            >
              {state === 'done' ? <RotateCcw size={16} /> : <FlaskConical size={16} />}{' '}
              {state === 'done' ? 'Nuovo controllo' : 'Avvia controllo'}
            </button>
          )}
        </>
      }
    >
      {error && (
        <div className="notice notice--error">
          <CircleAlert size={17} /> {error}
        </div>
      )}
      <div className="audit-summary">
        <div className="audit-progress-ring">
          <strong>{progress.total ? Math.round((progress.done / progress.total) * 100) : 0}%</strong>
          <span>
            {progress.done}/{progress.total}
          </span>
        </div>
        <div>
          <p className="eyebrow">
            {state === 'running'
              ? 'CONTROLLO IN CORSO'
              : state === 'paused'
                ? 'CONTROLLO SOSPESO'
                : state === 'done'
                  ? 'CONTROLLO COMPLETATO'
                  : 'PRONTO'}
          </p>
          <h3>{changed.length} elementi richiedono attenzione</h3>
          <p>
            Le risposte vengono memorizzate per 30 giorni. Nessun nome o collegamento viene aggiornato automaticamente.
          </p>
        </div>
        {state === 'running' && <LoaderCircle className="spin" />}
      </div>
      <div className="audit-groups">
        {groups.map((group) => (
          <section key={group.category} className={`audit-group audit-group--${group.category}`}>
            <header>
              <h3>{group.label}</h3>
              <span>{group.items.length}</span>
            </header>
            {group.items.slice(0, 30).map((result) => {
              const node = nodes.find((candidate) => candidate.id === result.nodeId);
              return (
                <article key={result.id}>
                  <strong>{node?.canonicalName ? taxonDisplayName(node) : 'Taxon'}</strong>
                  <p>{result.summary}</p>
                </article>
              );
            })}
          </section>
        ))}
      </div>
    </Modal>
  );
}
