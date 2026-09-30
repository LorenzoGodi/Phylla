import { describe, expect, it } from 'vitest';
import { cladogramAnchors, cladogramEdgePath, roundedPath, type AnchorBox } from './edgePath';
import {
  CONTENT_NODE_Z_INDEX,
  edgeClass,
  edgeZIndex,
  nodeLineageClass,
  RANK_BAND_Z_INDEX,
  traceLineage,
  type VisualParent
} from './lineage';

describe('percorso evolutivo', () => {
  const parents = new Map<string, VisualParent>([
    ['species', { parentId: 'junction', edgeId: 'e3' }],
    ['junction', { parentId: 'genus', edgeId: 'e2' }],
    ['genus', { parentId: 'root', edgeId: 'e1' }]
  ]);

  it('risale dalla selezione alla radice includendo gli snodi', () => {
    const lineage = traceLineage('species', parents);
    expect([...lineage.nodes]).toEqual(['species', 'junction', 'genus', 'root']);
    expect([...lineage.edges]).toEqual(['e3', 'e2', 'e1']);
    expect(traceLineage(null, parents).nodes.size).toBe(0);
  });

  it('non va in loop su un ciclo', () => {
    const cyclic = new Map<string, VisualParent>([
      ['a', { parentId: 'b', edgeId: 'ab' }],
      ['b', { parentId: 'a', edgeId: 'ba' }]
    ]);
    expect(traceLineage('a', cyclic).nodes.size).toBe(2);
  });

  it('assegna le classi di evidenziazione', () => {
    const lineage = traceLineage('species', parents);
    expect(nodeLineageClass('species', 'species', lineage)).toBe('is-focused');
    expect(nodeLineageClass('genus', 'species', lineage)).toBe('is-lineage');
    expect(nodeLineageClass('other', 'species', lineage)).toBeUndefined();
    expect(edgeClass(true, true)).toBe('cladogram-edge cladogram-edge--override is-lineage');
    expect(edgeClass(false, false)).toBe('cladogram-edge');
  });

  it('dipinge il percorso sopra i fratelli attenuati e le schede sopra ogni ramo', () => {
    expect(edgeZIndex(true)).toBe(1);
    expect(edgeZIndex(false)).toBe(0);
    expect(CONTENT_NODE_Z_INDEX).toBeGreaterThan(edgeZIndex(true));
    expect(RANK_BAND_Z_INDEX).toBeLessThan(edgeZIndex(false));
  });
});

describe('ancoraggi dei rami', () => {
  const card = (x: number, y: number, width = 148): AnchorBox => ({ x, y, width, height: 36, junction: false });
  const junction = (laneX: number, centerY: number): AnchorBox => ({
    x: laneX - 1,
    y: centerY - 0.5,
    width: 1,
    height: 1,
    junction: true
  });

  it('collega due schede dal bordo destro al bordo sinistro, a metà altezza', () => {
    expect(cladogramAnchors(card(100, 200, 180), card(400, 200))).toEqual({ sx: 280, sy: 218, tx: 400, ty: 218 });
  });

  it('porta il tronco di una scheda fino al punto di corsia della biforcazione', () => {
    expect(cladogramAnchors(card(100, 200), junction(330, 218))).toEqual({ sx: 248, sy: 218, tx: 330, ty: 218 });
  });

  it('fa partire le braccia dallo stesso punto in cui arriva il tronco', () => {
    const fork = junction(330, 218);
    const trunk = cladogramAnchors(card(100, 200), fork);
    for (const child of [card(400, 150), card(400, 250), junction(360, 300)]) {
      const arm = cladogramAnchors(fork, child);
      expect([arm.sx, arm.sy]).toEqual([trunk.tx, trunk.ty]);
    }
    expect(cladogramAnchors(fork, card(400, 150))).toEqual({ sx: 330, sy: 218, tx: 400, ty: 168 });
    expect(cladogramAnchors(fork, junction(360, 300))).toEqual({ sx: 330, sy: 218, tx: 360, ty: 300 });
  });
});

describe('connettori', () => {
  it('arrotonda gli angoli senza superare metà segmento', () => {
    expect(
      roundedPath(
        [
          [0, 0],
          [0, 100],
          [50, 100]
        ],
        10
      )
    ).toBe('M 0 0 L 0 90 Q 0 100 10 100 L 50 100');
    // A 6px leg only allows a 3px radius.
    expect(
      roundedPath(
        [
          [0, 0],
          [0, 6],
          [40, 6]
        ],
        10
      )
    ).toBe('M 0 0 L 0 3 Q 0 6 3 6 L 40 6');
  });

  it('traccia rami dritti, da snodo e a gradino', () => {
    expect(cladogramEdgePath(0, 20, 100, 20, false)).toBe('M 0 20 L 100 20');
    expect(cladogramEdgePath(0, 0, 100, 80, true)).toContain('Q 0 80');
    const stepped = cladogramEdgePath(0, 0, 100, 80, false);
    expect(stepped.startsWith('M 0 0')).toBe(true);
    expect(stepped.endsWith('L 100 80')).toBe(true);
    expect(stepped.match(/Q/g)).toHaveLength(2);
  });
});
