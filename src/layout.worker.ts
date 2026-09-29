import { calculateCladogramGeometry, layoutIssueOf, layoutMetricsFor } from './cladogram';
import type { CladogramGeometry, CladogramLayoutIssue } from './cladogram';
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
  /** Structured, so the canvas can name the taxa involved. */
  error?: CladogramLayoutIssue;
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
      error: layoutIssueOf(error)
    } satisfies LayoutResponse);
  }
};
