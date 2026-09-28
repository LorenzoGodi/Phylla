import { Map as MapIcon, Maximize2, Minus, Plus } from 'lucide-react';

export function CanvasControls({
  zoom,
  canZoomIn,
  canZoomOut,
  minimapOpen,
  onZoomIn,
  onZoomOut,
  onFit,
  onToggleMinimap
}: {
  zoom: number;
  canZoomIn: boolean;
  canZoomOut: boolean;
  minimapOpen: boolean;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFit: () => void;
  onToggleMinimap: () => void;
}) {
  const percent = Math.round(zoom * 100);
  return (
    <div className="canvas-controls" role="toolbar" aria-label="Controlli della vista">
      <button
        type="button"
        className="canvas-controls__button"
        onClick={onZoomOut}
        disabled={!canZoomOut}
        aria-label="Riduci"
        data-tooltip="Riduci  −"
        data-tooltip-side="top"
      >
        <Minus size={15} />
      </button>
      <output className="canvas-controls__zoom" aria-label="Livello di zoom">
        {percent < 1 ? '<1' : percent}%
      </output>
      <button
        type="button"
        className="canvas-controls__button"
        onClick={onZoomIn}
        disabled={!canZoomIn}
        aria-label="Ingrandisci"
        data-tooltip="Ingrandisci  +"
        data-tooltip-side="top"
      >
        <Plus size={15} />
      </button>
      <span className="canvas-controls__divider" aria-hidden="true" />
      <button
        type="button"
        className="canvas-controls__button"
        onClick={onFit}
        aria-label="Adatta alla vista"
        data-tooltip="Adatta  F"
        data-tooltip-side="top"
      >
        <Maximize2 size={15} />
      </button>
      <button type="button" className="canvas-controls__toggle" aria-pressed={minimapOpen} onClick={onToggleMinimap}>
        <MapIcon size={15} /> Mappa
      </button>
    </div>
  );
}
