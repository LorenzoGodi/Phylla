import { ReactFlowProvider } from '@xyflow/react';
import { Database, Leaf, Monitor, Moon, Search, Sun, TriangleAlert } from 'lucide-react';
import { useEffect, useLayoutEffect, useState, type MouseEvent } from 'react';
import { flushSync } from 'react-dom';
import { ensureSeeded } from './db';
import { usePresence } from './hooks/usePresence';
import { useRetainedValue } from './hooks/useRetainedValue';
import { OVERLAY_EXIT_MS, prefersReducedMotion } from './motion';
import { useUiStore, type ThemeMode } from './store';
import { AddTaxonDialog } from './components/AddTaxonDialog';
import { AuditDialog } from './components/AuditDialog';
import { BackupDialog } from './components/BackupDialog';
import { Inspector } from './components/Inspector';
import { ShortcutsPopover } from './components/ShortcutsPopover';
import { Sidebar } from './components/Sidebar';
import { TreeCanvas } from './components/TreeCanvas';

const NEXT_THEME: Record<ThemeMode, ThemeMode> = { system: 'light', light: 'dark', dark: 'system' };
const THEME_LABEL: Record<ThemeMode, string> = {
  system: 'Tema: automatico',
  light: 'Tema: chiaro',
  dark: 'Tema: scuro'
};
const THEME_COLOR = { light: '#eef0ec', dark: '#101310' } as const;

type ViewTransitionDocument = Document & { startViewTransition?: (update: () => void) => unknown };

function ThemeIcon({ theme }: { theme: ThemeMode }) {
  if (theme === 'light') return <Sun size={16} />;
  if (theme === 'dark') return <Moon size={16} />;
  return <Monitor size={16} />;
}

function isEditingTarget(target: EventTarget | null) {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    Boolean((target as HTMLElement | null)?.isContentEditable)
  );
}

export default function App() {
  const [ready, setReady] = useState(false);
  const [fatalError, setFatalError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<'taxon' | 'audit' | 'backup' | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const nodeAppearance = useUiStore((state) => state.nodeAppearance);
  const theme = useUiStore((state) => state.theme);
  const activeOverlay = useUiStore((state) => state.activeOverlay);
  const selectedNodeId = useUiStore((state) => state.selectedNodeId);
  const hydratePreferences = useUiStore((state) => state.hydratePreferences);
  const setNodeAppearance = useUiStore((state) => state.setNodeAppearance);
  const setTheme = useUiStore((state) => state.setTheme);
  const setActiveOverlay = useUiStore((state) => state.setActiveOverlay);
  const selectNode = useUiStore((state) => state.selectNode);
  const requestFocus = useUiStore((state) => state.requestFocus);

  const searchPresence = usePresence(activeOverlay === 'search', OVERLAY_EXIT_MS);
  const inspectorPresence = usePresence(activeOverlay === 'inspector' && Boolean(selectedNodeId), OVERLAY_EXIT_MS);
  const inspectedNodeId = useRetainedValue(selectedNodeId);

  useEffect(() => {
    void ensureSeeded()
      .then(hydratePreferences)
      .then(() => setReady(true))
      .catch((error) => setFatalError(error instanceof Error ? error.message : 'Database non disponibile'));
  }, [hydratePreferences]);

  // Layout effect so the theme lands in the same frame a view transition snapshots.
  useLayoutEffect(() => {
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

  const cycleTheme = (event: MouseEvent<HTMLButtonElement>) => {
    const next = NEXT_THEME[theme];
    const doc = document as ViewTransitionDocument;
    if (!doc.startViewTransition || prefersReducedMotion()) {
      setTheme(next);
      return;
    }
    const { left, top, width, height } = event.currentTarget.getBoundingClientRect();
    const rootStyle = document.documentElement.style;
    rootStyle.setProperty('--theme-origin-x', `${left + width / 2}px`);
    rootStyle.setProperty('--theme-origin-y', `${top + height / 2}px`);
    doc.startViewTransition(() => flushSync(() => setTheme(next)));
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (dialog || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      if (event.key === 'Escape' && activeOverlay) {
        event.preventDefault();
        if (activeOverlay === 'inspector') selectNode(null);
        else setActiveOverlay(null);
        return;
      }
      if (isEditingTarget(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === '/') {
        event.preventDefault();
        setActiveOverlay('search');
        window.requestAnimationFrame(() => document.querySelector<HTMLInputElement>('[data-search-input]')?.focus());
      } else if (event.key === '?') {
        event.preventDefault();
        setShortcutsOpen((open) => !open);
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
      <main className="splash" aria-busy="true">
        <span className="splash__logo">
          <Leaf size={26} />
        </span>
        <p>Preparazione dell’albero filogenetico…</p>
        <span className="splash__progress" aria-hidden="true" />
      </main>
    );
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand__logo">
            <Leaf size={17} />
          </span>
          <h1>Phylla</h1>
        </div>
        <div
          className="segmented appearance-switcher"
          role="group"
          aria-label="Aspetto dei blocchi"
          style={
            { '--segment-index': nodeAppearance === 'compact' ? 0 : 1, '--segment-count': 2 } as React.CSSProperties
          }
        >
          <span className="segmented__indicator" aria-hidden="true" />
          <button
            type="button"
            aria-pressed={nodeAppearance === 'compact'}
            onClick={() => setNodeAppearance('compact')}
          >
            Compatti
          </button>
          <button
            type="button"
            aria-pressed={nodeAppearance === 'detailed'}
            onClick={() => setNodeAppearance('detailed')}
          >
            Dettagliati
          </button>
        </div>
        <div className="topbar__actions">
          <button
            className="search-trigger"
            type="button"
            onClick={() => setActiveOverlay('search')}
            aria-label="Cerca"
            aria-expanded={activeOverlay === 'search'}
            aria-controls="search-drawer"
          >
            <Search size={15} aria-hidden="true" />
            <span className="search-trigger__text">Cerca taxon, tag, esemplari…</span>
            <kbd>/</kbd>
          </button>
          <span className="topbar__divider" aria-hidden="true" />
          <ShortcutsPopover
            open={shortcutsOpen}
            onToggle={() => setShortcutsOpen((open) => !open)}
            onClose={() => setShortcutsOpen(false)}
          />
          <button
            className="icon-button"
            type="button"
            onClick={cycleTheme}
            aria-label={THEME_LABEL[theme]}
            data-tooltip={THEME_LABEL[theme]}
          >
            <ThemeIcon theme={theme} />
          </button>
          <button
            className="icon-button"
            type="button"
            onClick={() => setDialog('backup')}
            aria-label="Backup"
            data-tooltip="Backup locale"
            data-tooltip-align="end"
          >
            <Database size={16} />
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
        {searchPresence && (
          <Sidebar
            presence={searchPresence}
            onAddTaxon={() => setDialog('taxon')}
            onAudit={() => setDialog('audit')}
            onClose={() => setActiveOverlay(null)}
          />
        )}
        {inspectorPresence && inspectedNodeId && <Inspector nodeId={inspectedNodeId} presence={inspectorPresence} />}
      </main>

      {dialog === 'taxon' && <AddTaxonDialog onClose={() => setDialog(null)} onAdded={(id) => requestFocus(id)} />}
      {dialog === 'audit' && <AuditDialog onClose={() => setDialog(null)} />}
      {dialog === 'backup' && <BackupDialog onClose={() => setDialog(null)} />}
    </div>
  );
}
