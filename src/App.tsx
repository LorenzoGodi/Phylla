import { ReactFlowProvider } from '@xyflow/react';
import { Database, Leaf, LoaderCircle, Monitor, Moon, Search, Sun, TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ensureSeeded } from './db';
import { useUiStore, type ThemeMode } from './store';
import { AddTaxonDialog } from './components/AddTaxonDialog';
import { AuditDialog } from './components/AuditDialog';
import { BackupDialog } from './components/BackupDialog';
import { Inspector } from './components/Inspector';
import { Sidebar } from './components/Sidebar';
import { TreeCanvas } from './components/TreeCanvas';

const NEXT_THEME: Record<ThemeMode, ThemeMode> = { system: 'light', light: 'dark', dark: 'system' };
const THEME_LABEL: Record<ThemeMode, string> = {
  system: 'Tema: automatico',
  light: 'Tema: chiaro',
  dark: 'Tema: scuro'
};
const THEME_COLOR = { light: '#eef0ec', dark: '#101310' } as const;

function ThemeIcon({ theme }: { theme: ThemeMode }) {
  if (theme === 'light') return <Sun size={16} />;
  if (theme === 'dark') return <Moon size={16} />;
  return <Monitor size={16} />;
}

export default function App() {
  const [ready, setReady] = useState(false);
  const [fatalError, setFatalError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<'taxon' | 'audit' | 'backup' | null>(null);
  const nodeAppearance = useUiStore((state) => state.nodeAppearance);
  const theme = useUiStore((state) => state.theme);
  const activeOverlay = useUiStore((state) => state.activeOverlay);
  const hydratePreferences = useUiStore((state) => state.hydratePreferences);
  const setNodeAppearance = useUiStore((state) => state.setNodeAppearance);
  const setTheme = useUiStore((state) => state.setTheme);
  const setActiveOverlay = useUiStore((state) => state.setActiveOverlay);
  const selectNode = useUiStore((state) => state.selectNode);
  const requestFocus = useUiStore((state) => state.requestFocus);

  useEffect(() => {
    void ensureSeeded()
      .then(hydratePreferences)
      .then(() => setReady(true))
      .catch((error) => setFatalError(error instanceof Error ? error.message : 'Database non disponibile'));
  }, [hydratePreferences]);

  useEffect(() => {
    const root = document.documentElement;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      if (theme === 'system') root.removeAttribute('data-theme');
      else root.setAttribute('data-theme', theme);
      const resolved = theme === 'system' ? (media.matches ? 'dark' : 'light') : theme;
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[resolved]);
    };
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [theme]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (dialog || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      if (event.key === 'Escape' && activeOverlay) {
        event.preventDefault();
        activeOverlay === 'inspector' ? selectNode(null) : setActiveOverlay(null);
        return;
      }
      const target = event.target as HTMLElement | null;
      const editing =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        Boolean(target?.isContentEditable);
      if (event.key === '/' && !editing && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        setActiveOverlay('search');
        window.requestAnimationFrame(() => document.querySelector<HTMLInputElement>('[data-search-input]')?.focus());
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeOverlay, dialog, selectNode, setActiveOverlay]);

  if (fatalError) {
    return (
      <main className="fatal-screen">
        <TriangleAlert size={32} />
        <h1>Phylla non può avviarsi</h1>
        <p>{fatalError}</p>
      </main>
    );
  }
  if (!ready) {
    return (
      <main className="splash">
        <span className="splash__logo">
          <LoaderCircle size={28} className="spin" />
        </span>
        <p>Preparazione dell’albero filogenetico…</p>
      </main>
    );
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand__logo">
            <Leaf size={20} />
          </span>
          <h1>Phylla</h1>
        </div>
        <div className="appearance-switcher" role="group" aria-label="Aspetto dei blocchi">
          <button
            className={nodeAppearance === 'compact' ? 'is-active' : ''}
            type="button"
            aria-pressed={nodeAppearance === 'compact'}
            onClick={() => setNodeAppearance('compact')}
          >
            Compatti
          </button>
          <button
            className={nodeAppearance === 'detailed' ? 'is-active' : ''}
            type="button"
            aria-pressed={nodeAppearance === 'detailed'}
            onClick={() => setNodeAppearance('detailed')}
          >
            Dettagliati
          </button>
        </div>
        <div className="topbar__actions">
          <button
            className="icon-button"
            type="button"
            onClick={() => setTheme(NEXT_THEME[theme])}
            aria-label={THEME_LABEL[theme]}
            title={THEME_LABEL[theme]}
          >
            <ThemeIcon theme={theme} />
          </button>
          <button
            className="button button--secondary"
            type="button"
            onClick={() => setActiveOverlay('search')}
            aria-expanded={activeOverlay === 'search'}
            aria-controls="search-drawer"
          >
            <Search size={16} /> Cerca
          </button>
          <button className="button button--secondary" type="button" onClick={() => setDialog('backup')}>
            <Database size={16} /> Backup
          </button>
        </div>
      </header>

      <div className="desktop-warning">
        <div className="desktop-gate">
          <div className="desktop-gate__logo">
            <Leaf size={28} />
          </div>
          <h1>Phylla è pensata per il desktop</h1>
          <p>
            L’albero filogenetico ha bisogno di uno schermo largo almeno 1024&nbsp;px. Riapri Phylla da un monitor o
            allarga la finestra per continuare.
          </p>
        </div>
      </div>

      <main className="workspace workspace--poster" data-overlay={activeOverlay ?? 'none'}>
        <ReactFlowProvider>
          <TreeCanvas />
        </ReactFlowProvider>
        {activeOverlay === 'search' && (
          <Sidebar
            onAddTaxon={() => setDialog('taxon')}
            onAudit={() => setDialog('audit')}
            onClose={() => setActiveOverlay(null)}
          />
        )}
        {activeOverlay === 'inspector' && <Inspector />}
      </main>

      {dialog === 'taxon' && <AddTaxonDialog onClose={() => setDialog(null)} onAdded={(id) => requestFocus(id)} />}
      {dialog === 'audit' && <AuditDialog onClose={() => setDialog(null)} />}
      {dialog === 'backup' && <BackupDialog onClose={() => setDialog(null)} />}
    </div>
  );
}
