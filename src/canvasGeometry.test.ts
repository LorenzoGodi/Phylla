import { describe, expect, it } from 'vitest';
import { cladogramEdgePath, roundedPath } from './edgePath';
import { edgeClass, nodeLineageClass, traceLineage, type VisualParent } from './lineage';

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
