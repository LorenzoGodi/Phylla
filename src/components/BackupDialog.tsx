import { CircleAlert, Database, Download, FileCheck2, Upload } from 'lucide-react';
import { useState } from 'react';
import { downloadBackup, inspectBackup, restoreBackup, type BackupSummary } from '../backup';
import { useUiStore } from '../store';
import { ConfirmDialog } from './ConfirmDialog';
import { Modal, ModalDismiss } from './Modal';

export function BackupDialog({ onClose }: { onClose: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [summary, setSummary] = useState<BackupSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmRestore, setConfirmRestore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const choose = async (next: File | null) => {
    setFile(next);
    setSummary(null);
    setError(null);
    if (!next) return;
    try {
      setSummary(await inspectBackup(next));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Backup non valido');
    }
  };

  const performRestore = async () => {
    if (!file || !summary) return;
    setBusy(true);
    setError(null);
    try {
      await restoreBackup(file);
      // A full IndexedDB replacement is cleanest to re-hydrate from: reload once done.
      window.location.reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Ripristino non riuscito');
      setBusy(false);
      setConfirmRestore(false);
    }
  };

  return (
    <Modal
      title="Backup locale"
      subtitle="Esporta o ripristina l’intero spazio Phylla, comprese fotografie e posizioni."
      onClose={onClose}
      footer={<ModalDismiss className="button button--ghost">Chiudi</ModalDismiss>}
    >
      {error && (
        <div className="notice notice--error">
          <CircleAlert size={17} /> {error}
        </div>
      )}
      <div className="backup-actions">
        <section>
          <div className="backup-icon">
            <Download />
          </div>
          <h3>Esporta tutto</h3>
          <p>
            Crea un singolo file <code>.phylla</code>. Conservalo come copia periodica dei tuoi dati.
          </p>
          <button
            className="button button--primary"
            type="button"
            disabled={busy}
            onClick={() =>
              void downloadBackup()
                .then(() => useUiStore.getState().pushToast('Backup scaricato'))
                .catch((reason) => setError(reason instanceof Error ? reason.message : 'Backup non riuscito'))
            }
          >
            <Download size={16} /> Scarica backup
          </button>
        </section>
        <section>
          <div className="backup-icon">
            <Upload />
          </div>
          <h3>Ripristina</h3>
          <p>Il contenuto del file sostituirà il database locale soltanto dopo la verifica.</p>
          <label className="button button--secondary file-button">
            <Upload size={16} /> Scegli file
            <input
              type="file"
              accept=".phylla,application/json"
              onChange={(event) => void choose(event.target.files?.[0] ?? null)}
            />
          </label>
        </section>
      </div>
      {summary && (
        <div className="backup-preview">
          <FileCheck2 size={20} />
          <div>
            <strong>{file?.name}</strong>
            <p>
              Database v{summary.databaseVersion} · {summary.totalRows} record · {summary.tables.length} tabelle
            </p>
          </div>
          <button className="button button--danger" disabled={busy} onClick={() => setConfirmRestore(true)}>
            {busy ? 'Ripristino…' : 'Ripristina'}
          </button>
        </div>
      )}
      <div className="notice">
        <Database size={17} /> Il backup non viene caricato su alcun server.
      </div>
      {confirmRestore && (
        <ConfirmDialog
          title="Ripristinare il backup?"
          message="Il database locale attuale verrà sostituito dal contenuto del file. Prima verrà scaricata automaticamente una copia dei dati correnti."
          confirmLabel={busy ? 'Ripristino…' : 'Ripristina'}
          cancelLabel="Annulla"
          tone="danger"
          busy={busy}
          onConfirm={() => void performRestore()}
          onCancel={() => setConfirmRestore(false)}
        />
      )}
    </Modal>
  );
}
