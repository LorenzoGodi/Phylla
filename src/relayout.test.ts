import type { Node } from '@xyflow/react';
import { describe, expect, it } from 'vitest';
import { buildVisualCladogram, calculateCladogramGeometry, layoutMetricsFor } from './cladogram';
import { seed } from './db';
import { visibleTree } from './domain';
import { cladogramEdgePath } from './edgePath';
import { carryMeasurements, drawnTree, movedBranches, type DrawnBranch } from './relayout';
import type { NodeAppearance, ScientificNode } from './types';

const card = (id: string, width: number, height = 36): Node => ({
  id,
  type: 'phylla',
  position: { x: 0, y: 0 },
  data: {},
  style: { width, height }
});
const junction = (id: string): Node => ({ id, type: 'phylla', position: { x: 0, y: 0 }, data: {}, style: {} });
const band = (id: string, height: number): Node => ({
  id,
  type: 'rankBand',
  position: { x: 0, y: 0 },
  data: {},
  style: { width: 188, height, pointerEvents: 'none' }
});
const measured = (node: Node): Node => ({
  ...node,
  measured: { width: Number(node.style?.width ?? 1), height: Number(node.style?.height ?? 1) }
});

describe('misure di un nuovo layout', () => {
  it('conserva la misura di un nodo disegnato alla stessa dimensione, anche se si sposta', () => {
    const previous = [measured(card('a', 148)), measured(junction('split')), measured(band('band-genus', 900))];
    const next = [
      { ...card('a', 148), position: { x: 400, y: 120 } },
      { ...junction('split'), position: { x: 12, y: 40 } },
      band('band-genus', 900)
    ];
    const carried = carryMeasurements(previous, next);
    expect(carried.map((node) => node.measured)).toEqual([
      { width: 148, height: 36 },
      { width: 1, height: 1 },
      { width: 188, height: 900 }
    ]);
    // Everything else comes from the new layout.
    expect(carried[0].position).toEqual({ x: 400, y: 120 });
  });

  it('fa rimisurare una scheda che cambia dimensione, tipo o che è nuova', () => {
    const previous = [
      measured(card('wider', 148)),
      measured(card('detailed', 148)),
      measured(card('retyped', 148)),
      card('unmeasured', 148)
    ];
    const next = [
      card('wider', 188),
      card('detailed', 244, 164),
      { ...card('retyped', 148), type: 'rankBand' },
      card('unmeasured', 148),
      card('new', 148),
      band('band-new', 640)
    ];
    expect(carryMeasurements(previous, next).map((node) => node.measured)).toEqual(Array(6).fill(undefined));
  });

  it('dà a una fascia di rango già misurata la nuova altezza del suo stile', () => {
    // A collapse changes the height of every rank band; a band has no handles to measure.
    const [carried] = carryMeasurements([measured(band('band-genus', 900))], [band('band-genus', 640)]);
    expect(carried.measured).toEqual({ width: 188, height: 640 });
  });

  it('non scambia una giunzione per una scheda con lo stesso id', () => {
    expect(carryMeasurements([measured(junction('x'))], [card('x', 148)])[0].measured).toBeUndefined();
    expect(carryMeasurements([measured(card('x', 148))], [junction('x')])[0].measured).toBeUndefined();
  });
});

const taxon = (id: string, kind: ScientificNode['kind'] = 'taxon'): ScientificNode => ({
  id,
  kind,
  rank: null,
  canonicalName: id,
  authorship: null,
  commonNames: [],
  note: null,
  verificationStatus: 'verified_source',
  externalIds: {},
  sourceIds: [],
  createdAt: '',
  updatedAt: ''
});

/** An order forking into two species, compact: the trunk runs order → fork, the arms fork → a and fork → b. */
const TREE_NODES = [taxon('order'), taxon('fork', 'branch'), taxon('a'), taxon('b')];
const TREE_PLACEMENTS = [
  { id: 'trunk', parentId: 'order', childId: 'fork' },
  { id: 'arm-a', parentId: 'fork', childId: 'a' },
  { id: 'arm-b', parentId: 'fork', childId: 'b' }
];
const TREE_POSITIONS = {
  order: { x: 0, y: 100 },
  fork: { x: 200, y: 118 },
  a: { x: 300, y: 60 },
  b: { x: 300, y: 140 }
};
const TREE_WIDTHS = { order: 148, a: 148, b: 148 };

function drawnExample(
  positions: Record<string, { x: number; y: number }> = TREE_POSITIONS,
  nodeWidths: Record<string, number> = TREE_WIDTHS
) {
  return drawnTree(TREE_NODES, TREE_PLACEMENTS, { positions, nodeWidths, metrics: layoutMetricsFor('compact') });
}

describe('rami che un nuovo layout sposta', () => {
  const before = drawnExample();
  const movedTo = (positions: Record<string, { x: number; y: number }>, widths = TREE_WIDTHS) =>
    movedBranches(before, drawnExample({ ...TREE_POSITIONS, ...positions }, { ...TREE_WIDTHS, ...widths }));

  it('lascia al loro posto i rami tra schede ferme, anche se una si stringe', () => {
    expect(movedTo({})).toEqual([]);
    // Float noise is not a move.
    expect(movedTo({ b: { x: 300.3, y: 139.6 } })).toEqual([]);
    // A narrower card keeps its left border, where its branch arrives.
    expect(movedTo({}, { ...TREE_WIDTHS, a: 100 })).toEqual([]);
  });

  it('sposta i rami che finiscono altrove o le cui schede scivolano', () => {
    // A wider card moves the trunk that leaves its right border.
    expect(movedTo({}, { ...TREE_WIDTHS, order: 188 })).toEqual(['trunk']);
    // A card that moves as it narrows keeps its right border, but glides away from the trunk.
    expect(movedTo({ order: { x: 40, y: 100 } }, { ...TREE_WIDTHS, order: 108 })).toEqual(['trunk']);
    expect(movedTo({ b: { x: 300, y: 180 } })).toEqual(['arm-b']);
    // A junction that moves takes the trunk into it and both its arms.
    expect(movedTo({ fork: { x: 220, y: 118 } })).toEqual(['trunk', 'arm-a', 'arm-b']);
  });

  it('sposta i rami nuovi o che uniscono altri nodi', () => {
    // Another parent that stays put, and the same edge drawn in the same place, now from it.
    const positions = { ...TREE_POSITIONS, other: { x: 0, y: 300 } };
    const branches = new Map<string, DrawnBranch>(before.branches);
    branches.set('arm-b', { ...before.branches.get('arm-b')!, parentId: 'other' });
    branches.set('arm-c', { ...before.branches.get('arm-a')!, childId: 'c' });
    expect(movedBranches({ ...before, positions }, { positions, branches })).toEqual(['arm-b', 'arm-c']);
    expect(movedBranches(null, before)).toEqual(['trunk', 'arm-a', 'arm-b']);
  });
});

describe('rami di un collasso sul seed', () => {
  function drawnScenario(collapsedIds: string[], appearance: NodeAppearance) {
    const view = visibleTree({ nodes: seed.nodes, placements: seed.placements, collapsedIds, rankFilter: null });
    const visual = buildVisualCladogram(view.nodes, view.placements, view);
    const layout = calculateCladogramGeometry({
      appearance,
      nodes: visual.nodes,
      placements: visual.placements,
      ranks: seed.ranks
    });
    return { layout, drawn: drawnTree(visual.nodes, visual.placements, layout) };
  }
  // As CladogramEdge draws it: an inner arm of a rake turns a sharp corner.
  const pathOf = ({ anchors, fromJunction, innerArm }: DrawnBranch) =>
    cladogramEdgePath(anchors.sx, anchors.sy, anchors.tx, anchors.ty, fromJunction, innerArm ? 0 : undefined);
  const idOf = (name: string) => seed.nodes.find((node) => node.canonicalName === name)!.id;

  it('nasconde solo i rami che cambiano o le cui schede scivolano, non quelli verso una colonna che si stringe', () => {
    const dracaena = idOf('Dracaena');
    const ginkgo = idOf('Ginkgo biloba');
    for (const appearance of ['compact', 'detailed'] satisfies NodeAppearance[]) {
      const expanded = drawnScenario([], appearance);
      const collapsed = drawnScenario([dracaena], appearance);
      for (const [label, from, to] of [
        ['collapse', expanded, collapsed],
        ['expand', collapsed, expanded]
      ] as const) {
        const context = `${appearance} · ${label} Dracaena`;
        const glides = (id: string) => {
          const [start, end] = [from.drawn.positions[id], to.drawn.positions[id]];
          return !start || !end || start.x !== end.x || start.y !== end.y;
        };
        const expected = [...to.drawn.branches]
          .filter(([id, branch]) => {
            const previous = from.drawn.branches.get(id);
            return (
              !previous || pathOf(previous) !== pathOf(branch) || glides(branch.parentId) || glides(branch.childId)
            );
          })
          .map(([id]) => id);
        const moved = movedBranches(from.drawn, to.drawn);
        expect(moved, context).toEqual(expected);
        expect(moved.length, context).toBeGreaterThan(0);

        // Not vacuous: the species column narrows with the long name inside Dracaena,
        // and the branches that reach its cards in place stay drawn.
        const narrowedInPlace = [...to.drawn.branches].filter(
          ([id, { childId }]) =>
            !moved.includes(id) && from.layout.nodeWidths[childId] !== to.layout.nodeWidths[childId]
        );
        expect(narrowedInPlace.length, context).toBeGreaterThan(50);
        expect(
          narrowedInPlace.some(([, { childId }]) => childId === ginkgo),
          context
        ).toBe(true);
      }
    }
  });
});

describe('bracci di un rastrello', () => {
  const idOf = (name: string) => seed.nodes.find((node) => node.canonicalName === name)!.id;

  it('i bracci fra i due estremi lasciano la barra con un angolo netto', () => {
    // Crassula's three species are a rake in the plan; Larix with five more species
    // is one too, unverified. Forks of two have no inner arm.
    const larix = seed.nodes.find((node) => node.canonicalName === 'Larix')!;
    const added: ScientificNode[] = ['kaempferi', 'gmelinii', 'laricina', 'occidentalis', 'sibirica'].map(
      (epithet) => ({
        ...larix,
        id: `aggiunto-${epithet}`,
        rank: 'specie',
        canonicalName: `Larix ${epithet}`
      })
    );
    const nodes = [...seed.nodes, ...added];
    const placements = [
      ...seed.placements,
      ...added.map((node, index) => ({
        id: `aggiunta-${node.id}`,
        parentId: larix.id,
        childId: node.id,
        order: 10 + index,
        status: 'active' as const,
        sourceIds: [],
        createdAt: node.createdAt
      }))
    ];
    const view = visibleTree({ nodes, placements, collapsedIds: [], rankFilter: null });
    const visual = buildVisualCladogram(view.nodes, view.placements, view);
    for (const appearance of ['compact', 'detailed'] satisfies NodeAppearance[]) {
      const layout = calculateCladogramGeometry({
        appearance,
        nodes: visual.nodes,
        placements: visual.placements,
        ranks: seed.ranks
      });
      const drawn = drawnTree(visual.nodes, visual.placements, layout);
      const armsOf = (junctionId: string) =>
        [...drawn.branches.values()]
          .filter((branch) => branch.parentId === junctionId)
          .sort((a, b) => a.anchors.ty - b.anchors.ty);
      for (const [name, count] of [
        ['Crassula', 3],
        ['Larix', 6]
      ] as const) {
        const arms = armsOf(`visual-split:${idOf(name)}:root`);
        expect(arms, `${appearance} · ${name}`).toHaveLength(count);
        expect(
          arms.map((arm) => arm.innerArm),
          `${appearance} · ${name}`
        ).toEqual(arms.map((_, index) => index > 0 && index < count - 1));
        // One bar: every arm leaves the same point.
        expect(new Set(arms.map((arm) => `${arm.anchors.sx},${arm.anchors.sy}`)).size).toBe(1);
      }
      const forks = visual.nodes.filter((node) => node.visualShape === 'fork');
      expect(forks.length).toBeGreaterThan(100);
      expect(forks.flatMap((node) => armsOf(node.id)).some((arm) => arm.innerArm)).toBe(false);
    }
  });
});
