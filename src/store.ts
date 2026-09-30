import { create } from 'zustand';
import { db } from './db';
import type { NodeAppearance } from './types';

export type ActiveOverlay = 'search' | 'inspector' | null;
export type ThemeMode = 'system' | 'light' | 'dark';
export type ToastTone = 'success' | 'info' | 'error';

/** A button on a toast, for the one thing the message invites the user to do next. */
export interface ToastAction {
  label: string;
  run: () => void;
}

export interface Toast {
  id: number;
  message: string;
  tone: ToastTone;
  action?: ToastAction;
}

let toastCounter = 0;

const DEFAULT_NODE_APPEARANCE: NodeAppearance = 'compact';
const isNodeAppearance = (value: unknown): value is NodeAppearance => value === 'compact' || value === 'detailed';

const DEFAULT_THEME: ThemeMode = 'system';
const isThemeMode = (value: unknown): value is ThemeMode => value === 'system' || value === 'light' || value === 'dark';

interface UiState {
  nodeAppearance: NodeAppearance;
  theme: ThemeMode;
  activeOverlay: ActiveOverlay;
  minimapOpen: boolean;
  selectedNodeId: string | null;
  inspectorTab: 'taxon' | 'specimens' | 'sources';
  searchQuery: string;
  rankFilter: string | null;
  focusNonce: number;
  toasts: Toast[];
  hydratePreferences: () => Promise<void>;
  setNodeAppearance: (appearance: NodeAppearance) => void;
  setTheme: (theme: ThemeMode) => void;
  setActiveOverlay: (overlay: ActiveOverlay) => void;
  setMinimapOpen: (open: boolean) => void;
  toggleMinimap: () => void;
  selectNode: (id: string | null) => void;
  setInspectorTab: (tab: UiState['inspectorTab']) => void;
  setSearchQuery: (query: string) => void;
  setRankFilter: (rank: string | null) => void;
  requestFocus: (nodeId: string) => void;
  pushToast: (message: string, tone?: ToastTone, action?: ToastAction) => void;
  dismissToast: (id: number) => void;
}

export const useUiStore = create<UiState>((set) => ({
  nodeAppearance: DEFAULT_NODE_APPEARANCE,
  theme: DEFAULT_THEME,
  activeOverlay: null,
  minimapOpen: false,
  selectedNodeId: null,
  inspectorTab: 'taxon',
  searchQuery: '',
  rankFilter: null,
  focusNonce: 0,
  toasts: [],
  hydratePreferences: async () => {
    try {
      const [appearance, theme] = await Promise.all([db.appMeta.get('nodeAppearance'), db.appMeta.get('theme')]);
      set({
        nodeAppearance: isNodeAppearance(appearance?.value) ? appearance.value : DEFAULT_NODE_APPEARANCE,
        theme: isThemeMode(theme?.value) ? theme.value : DEFAULT_THEME
      });
    } catch {
      set({ nodeAppearance: DEFAULT_NODE_APPEARANCE, theme: DEFAULT_THEME });
    }
  },
  setNodeAppearance: (nodeAppearance) => {
    set({ nodeAppearance });
    void db.appMeta.put({ key: 'nodeAppearance', value: nodeAppearance }).catch(() => undefined);
  },
  setTheme: (theme) => {
    set({ theme });
    void db.appMeta.put({ key: 'theme', value: theme }).catch(() => undefined);
  },
  setActiveOverlay: (activeOverlay) => set({ activeOverlay }),
  setMinimapOpen: (minimapOpen) => set({ minimapOpen }),
  toggleMinimap: () => set((state) => ({ minimapOpen: !state.minimapOpen })),
  selectNode: (selectedNodeId) =>
    set({
      selectedNodeId,
      activeOverlay: selectedNodeId ? 'inspector' : null
    }),
  setInspectorTab: (inspectorTab) => set({ inspectorTab }),
  setSearchQuery: (searchQuery) => set({ searchQuery }),
  setRankFilter: (rankFilter) => set({ rankFilter }),
  requestFocus: (selectedNodeId) =>
    set((state) => ({
      selectedNodeId,
      activeOverlay: 'inspector',
      focusNonce: state.focusNonce + 1
    })),
  // At most three toasts on screen: the oldest makes room for a new one.
  pushToast: (message, tone = 'success', action) =>
    set((state) => ({ toasts: [...state.toasts.slice(-2), { id: (toastCounter += 1), message, tone, action }] })),
  dismissToast: (id) => set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) }))
}));
