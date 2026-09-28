import { calculateCladogramGeometry, layoutMetricsFor } from './cladogram';
import type { CladogramGeometry } from './cladogram';
import type { NodeAppearance, Placement, RankDefinition, ScientificNode } from './types';

export interface LayoutRequest {
  requestId: string;
  appearance: NodeAppearance;
  nodes: ScientificNode[];
  placements: Placement[];
  ranks: RankDefinition[];
}

export interface LayoutResponse extends CladogramGeometry {
  requestId: string;
  error?: string;
}

self.onmessage = (event: MessageEvent<LayoutRequest>) => {
  const request = event.data;
  try {
    const geometry = calculateCladogramGeometry(request);
    self.postMessage({ requestId: request.requestId, ...geometry } satisfies LayoutResponse);
  } catch (error) {
    self.postMessage({
      requestId: request.requestId,
      positions: {},
      nodeWidths: {},
      occupiedColumns: [],
      rankBands: [],
      junctionCorridors: [],
      metrics: layoutMetricsFor(request.appearance),
      error: error instanceof Error ? error.message : 'Layout non disponibile'
    } satisfies LayoutResponse);
  }
};
