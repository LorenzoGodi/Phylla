import { CladogramLayoutError } from './cladogram';
import type { LayoutRequest, LayoutResponse } from './layout.worker';

let worker: Worker | null = null;
const pending = new Map<
  string,
  { resolve: (value: Omit<LayoutResponse, 'requestId' | 'error'>) => void; reject: (error: Error) => void }
>();

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./layout.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<LayoutResponse>) => {
      const request = pending.get(event.data.requestId);
      if (!request) return;
      pending.delete(event.data.requestId);
      if (event.data.error) request.reject(new CladogramLayoutError(event.data.error));
      else {
        request.resolve({
          positions: event.data.positions,
          nodeWidths: event.data.nodeWidths,
          occupiedColumns: event.data.occupiedColumns,
          rankBands: event.data.rankBands,
          junctionCorridors: event.data.junctionCorridors,
          metrics: event.data.metrics
        });
      }
    };
    worker.onerror = (event) => {
      const error = new Error(event.message || 'Worker di layout non disponibile');
      for (const request of pending.values()) request.reject(error);
      pending.clear();
      worker?.terminate();
      worker = null;
    };
  }
  return worker;
}

export function calculateLayout(
  input: Omit<LayoutRequest, 'requestId'>
): Promise<Omit<LayoutResponse, 'requestId' | 'error'>> {
  const requestId = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    pending.set(requestId, { resolve, reject });
    getWorker().postMessage({ ...input, requestId } satisfies LayoutRequest);
  });
}
