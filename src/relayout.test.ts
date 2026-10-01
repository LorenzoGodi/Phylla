import type { Node } from '@xyflow/react';
import { describe, expect, it } from 'vitest';
import { BRANCH_SUPPORT } from './branchSupport';
import { COVERAGE_DOTS } from './branchStroke';
import {
  buildVisualCladogram,
  calculateCladogramGeometry,
  layoutMetricsFor,
  type VisualCladogram,
  type VisualNode
} from './cladogram';
import { seed } from './db';
import { visibleTree } from './domain';
import { cladogramEdgeLength, cladogramEdgePath, cladogramEdgePoints } from './edgePath';
import { carryMeasurements, drawnTree, movedBranches, type DrawnBranch } from './relayout';
import type { NodeAppearance, ScientificNode } from './types';
import { edgeScaleFor, LOD_NEAR_ZOOM, LONE_COVERAGE_EDGE_SCALE } from './viewport';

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
        // The lowest arm too, when the bar goes on into a coverage mark (both are partial).
        expect(BRANCH_SUPPORT.coverage[idOf(name)].status).toBe('partial');
        expect(
          arms.map((arm) => arm.innerArm),
          `${appearance} · ${name}`
        ).toEqual(arms.map((_, index) => index > 0));
        // One bar: every arm leaves the same point.
        expect(new Set(arms.map((arm) => `${arm.anchors.sx},${arm.anchors.sy}`)).size).toBe(1);
      }
      // A fork of two has an inner arm only below a coverage mark: its lowest.
      const forks = visual.nodes.filter((node) => node.visualShape === 'fork');
      expect(forks.length).toBeGreaterThan(90);
      for (const node of forks) {
        expect(
          armsOf(node.id).map((arm) => arm.innerArm),
          node.id
        ).toEqual([false, node.visualCoverage === 'partial']);
      }
    }
  });
});

describe('trattini sulla barra di un rastrello', () => {
  const lengthOf = ({ anchors, fromJunction, innerArm }: DrawnBranch) =>
    cladogramEdgeLength(anchors.sx, anchors.sy, anchors.tx, anchors.ty, fromJunction, innerArm ? 0 : undefined);

  it('i bracci tratteggiati dalla stessa parte della barra ripetono i trattini del più esterno, che li contiene', () => {
    const view = visibleTree({ nodes: seed.nodes, placements: seed.placements, collapsedIds: [], rankFilter: null });
    const visual = buildVisualCladogram(view.nodes, view.placements, view);
    for (const appearance of ['compact', 'detailed'] satisfies NodeAppearance[]) {
      const layout = calculateCladogramGeometry({
        appearance,
        nodes: visual.nodes,
        placements: visual.placements,
        ranks: seed.ranks
      });
      const drawn = drawnTree(visual.nodes, visual.placements, layout);
      const branches = [...drawn.branches.entries()];
      const rakes = visual.nodes.filter((node) => node.visualShape === 'rake');
      expect(rakes.map((node) => node.id)).toContain('legacy-0357');
      const sharing = new Set<string>();
      for (const node of visual.nodes.filter((candidate) => candidate.kind === 'branch')) {
        const arms = branches.filter(([, branch]) => branch.parentId === node.id);
        for (const side of [-1, 1]) {
          const onSide = arms.filter(([, arm]) => Math.sign(Math.round(arm.anchors.ty - arm.anchors.sy)) === side);
          const dashed = onSide.filter(([, arm]) => arm.dashed);
          // A solid arm draws no dashes to share, nor takes any.
          for (const [, arm] of onSide.filter(([, candidate]) => !candidate.dashed)) {
            expect(arm.barDashLength, `${appearance} · ${node.id}`).toBeUndefined();
          }
          if (!dashed.length) continue;
          const [, outer] = dashed.reduce((best, entry) =>
            Math.abs(entry[1].anchors.ty - entry[1].anchors.sy) > Math.abs(best[1].anchors.ty - best[1].anchors.sy)
              ? entry
              : best
          );
          expect(outer.barDashLength, `${appearance} · ${node.id}`).toBeUndefined();
          for (const [edgeId, arm] of dashed.filter(([, candidate]) => candidate !== outer)) {
            // The outer arm's run down the bar holds the inner arm's, up to the T where
            // it turns, and the inner arm leaves the bar there in a sharp T.
            expect(arm.barDashLength, `${appearance} · ${node.id}`).toBeCloseTo(lengthOf(outer), 6);
            expect(Math.abs(arm.anchors.ty - arm.anchors.sy)).toBeLessThan(
              Math.abs(outer.anchors.ty - outer.anchors.sy)
            );
            expect(arm.innerArm).toBe(true);
            sharing.add(visual.placements.find((placement) => placement.id === edgeId)!.childId);
          }
        }
        // An arm level with the junction has no bar to share; a fork's two arms leave on either side.
        for (const [, arm] of arms.filter(
          ([, candidate]) => Math.abs(candidate.anchors.ty - candidate.anchors.sy) < 0.5
        )) {
          expect(arm.barDashLength).toBeUndefined();
        }
        if (node.visualShape === 'fork')
          expect(
            arms.every(([, arm]) => arm.barDashLength === undefined),
            node.id
          ).toBe(true);
      }
      // The inner arms of the dashed rake of #0357, Bruniales and Paracryphiales, share its bar.
      const nameOf = (id: string) => visual.nodes.find((node) => node.id === id)?.canonicalName;
      expect([...sharing].map(nameOf), appearance).toEqual(expect.arrayContaining(['Bruniales', 'Paracryphiales']));
      // Cards' own branches never share one.
      expect(branches.filter(([, branch]) => !branch.fromJunction).every(([, branch]) => !branch.barDashLength)).toBe(
        true
      );
    }
  });
});

describe('segni di copertura', () => {
  const idOf = (name: string) => seed.nodes.find((node) => node.canonicalName === name)!.id;
  const layoutOf = (visual: VisualCladogram, appearance: NodeAppearance) =>
    calculateCladogramGeometry({ appearance, nodes: visual.nodes, placements: visual.placements, ranks: seed.ranks });
  const full = visibleTree({ nodes: seed.nodes, placements: seed.placements, collapsedIds: [], rankFilter: null });

  it('segna ogni gruppo parziale sotto la barra della sua biforcazione o sotto il ramo del figlio solo', () => {
    const visual = buildVisualCladogram(full.nodes, full.placements, full);
    const partial = Object.entries(BRANCH_SUPPORT.coverage)
      .filter(([, coverage]) => coverage.status === 'partial')
      .map(([parentId]) => parentId)
      .sort();
    for (const appearance of ['compact', 'detailed'] satisfies NodeAppearance[]) {
      const layout = layoutOf(visual, appearance);
      const drawn = drawnTree(visual.nodes, visual.placements, layout);
      const marks = [...drawn.coverageMarks];
      // One per partial parent, whatever its other statuses: complete, unknown and not applicable have none.
      expect(marks.map(([, mark]) => mark.parentId).sort(), appearance).toEqual(partial);
      expect(
        marks.filter(([, mark]) => !mark.lone),
        appearance
      ).toHaveLength(29);
      for (const [edgeId, mark] of marks) {
        const branch = drawn.branches.get(edgeId)!;
        const label = `${appearance} · ${mark.parentId}`;
        if (!mark.lone) {
          // Under the lowest arm of the parent's own root junction, on its bar, which meets that arm in a T.
          const arms = [...drawn.branches.values()].filter((arm) => arm.parentId === branch.parentId);
          expect(branch.parentId, label).toBe(
            seed.nodes.find((node) => node.id === mark.parentId)!.kind === 'branch'
              ? mark.parentId
              : `visual-split:${mark.parentId}:root`
          );
          expect(branch.anchors.ty, label).toBe(Math.max(...arms.map((arm) => arm.anchors.ty)));
          expect([mark.x, mark.y, mark.dx], label).toEqual([branch.anchors.sx, branch.anchors.ty, 0]);
          expect(branch.innerArm, label).toBe(true);
          continue;
        }
        // Below the parent card's only branch, which runs straight to a card: in the lane just before that card.
        expect(branch.parentId, label).toBe(mark.parentId);
        expect(branch.anchors.ty, label).toBe(branch.anchors.sy);
        expect([mark.y, mark.dx], label).toEqual([branch.anchors.sy, 0]);
        expect(mark.x, label).toBe(branch.anchors.tx - layout.metrics.bandPadding - layout.metrics.corridorMargin);
        expect(mark.x, label).toBeGreaterThan(branch.anchors.sx);
      }
    }
  });

  // Synthetic trees, compact: cards 148 wide, placed by hand.
  const metrics = layoutMetricsFor('compact');
  const node = (id: string, extra: Partial<VisualNode> = {}): VisualNode => ({
    ...seed.nodes[0],
    id,
    canonicalName: id,
    ...extra
  });
  const at = (x: number, y: number) => ({ x, y });

  it('lascia ogni segno del poster lontano da altro inchiostro', () => {
    const visual = buildVisualCladogram(full.nodes, full.placements, full);
    for (const appearance of ['compact', 'detailed'] satisfies NodeAppearance[]) {
      const layout = layoutOf(visual, appearance);
      const drawn = drawnTree(visual.nodes, visual.placements, layout);
      // Nearest distance from each drawn dot to the branches of other nodes and to the cards.
      const nodeById = new Map(visual.nodes.map((node) => [node.id, node]));
      for (const [edgeId, mark] of drawn.coverageMarks) {
        const k = mark.lone ? LONE_COVERAGE_EDGE_SCALE : edgeScaleFor(LOD_NEAR_ZOOM);
        const source = drawn.branches.get(edgeId)!.parentId;
        const dots = Array.from({ length: mark.dots }, (_, index) => [
          mark.x + mark.dx * k,
          mark.y + (COVERAGE_DOTS.first + index * COVERAGE_DOTS.pitch) * k
        ]);
        let nearest = Infinity;
        for (const branch of drawn.branches.values()) {
          if (branch.parentId === source) continue;
          const { sx, sy, tx, ty } = branch.anchors;
          const points = cladogramEdgePoints(sx, sy, tx, ty, branch.fromJunction);
          for (let index = 1; index < points.length; index += 1) {
            const [[ax, ay], [bx, by]] = [points[index - 1], points[index]];
            for (const [x, y] of dots) {
              const cx = Math.min(Math.max(x, Math.min(ax, bx)), Math.max(ax, bx));
              const cy = Math.min(Math.max(y, Math.min(ay, by)), Math.max(ay, by));
              nearest = Math.min(nearest, Math.hypot(x - cx, y - cy));
            }
          }
        }
        for (const [id, position] of Object.entries(layout.positions)) {
          if (nodeById.get(id)?.kind === 'branch') continue;
          const width = layout.nodeWidths[id];
          for (const [x, y] of dots) {
            const cx = Math.min(Math.max(x, position.x), position.x + width);
            const cy = Math.min(Math.max(y, position.y), position.y + layout.metrics.cardHeight);
            nearest = Math.min(nearest, Math.hypot(x - cx, y - cy));
          }
        }
        // Clear by a dot's radius, half the heaviest stroke and one more, all scaled.
        expect(nearest, `${appearance} · ${mark.parentId}`).toBeGreaterThanOrEqual(
          (COVERAGE_DOTS.radius + 2.5) * k - 1e-6
        );
      }
    }
  });

  describe('un segno stretto da altro inchiostro', () => {
    // 'parent' forks into cards 'a' and 'b': its lowest arm, to 'b', runs at y 168.
    const forkWith = (
      extraNodes: VisualNode[],
      extraPlacements: { id: string; parentId: string; childId: string }[],
      positions: Record<string, { x: number; y: number }>
    ) =>
      drawnTree(
        [
          node('parent'),
          node('split', { kind: 'branch', visualOnly: true, visualOriginId: 'parent', visualCoverage: 'partial' }),
          node('a'),
          node('b'),
          ...extraNodes
        ],
        [
          { id: 'trunk', parentId: 'parent', childId: 'split' },
          { id: 'arm-a', parentId: 'split', childId: 'a' },
          { id: 'arm-b', parentId: 'split', childId: 'b' },
          ...extraPlacements
        ],
        {
          metrics,
          nodeWidths: Object.fromEntries(
            ['parent', 'a', 'b', ...extraNodes.map((extra) => extra.id)].map((id) => [id, 148])
          ),
          positions: { parent: at(0, 100), split: at(219, 117.5), a: at(300, 50), b: at(300, 150), ...positions }
        }
      );
    const free = forkWith([], [], {}).coverageMarks.get('arm-b')!;
    // At the largest stroke factor a fork's mark is drawn at, a dot's radius and the clearance.
    const k = edgeScaleFor(LOD_NEAR_ZOOM);
    const margin = (COVERAGE_DOTS.radius + 2.5) * k;
    // How far down a column of two or three dots reaches, with that margin.
    const reach = (dots: number) => free.y + (COVERAGE_DOTS.first + (dots - 1) * COVERAGE_DOTS.pitch) * k + margin;
    const passingAt = (y: number) =>
      forkWith([node('left'), node('right')], [{ id: 'passing', parentId: 'left', childId: 'right' }], {
        left: at(0, y - 18),
        right: at(300, y - 18)
      });
    const cardAt = (x: number, y: number) => forkWith([node('card')], [], { card: at(x, y) });

    it('è intero finché nulla lo tocca', () => {
      expect(free).toMatchObject({ parentId: 'parent', y: 168, dx: 0, lone: false, dots: 3 });
      expect(k).toBeGreaterThan(2.7);
    });

    it('accorcia a due punti un segno il cui terzo punto toccherebbe un ramo, e solo allora', () => {
      expect(passingAt(reach(3) + 0.01).coverageMarks.get('arm-b')?.dots).toBe(3);
      expect(passingAt(reach(3) - 0.01).coverageMarks.get('arm-b')?.dots).toBe(2);
      expect(passingAt(reach(2) + 0.01).coverageMarks.get('arm-b')?.dots).toBe(2);
      expect(passingAt(reach(3) - 0.01).branches.get('arm-b')?.innerArm).toBe(true);
    });

    it('non disegna un segno i cui primi due punti toccherebbero un ramo', () => {
      const drawn = passingAt(reach(2) - 0.01);
      expect(drawn.coverageMarks.has('arm-b')).toBe(false);
      // Without its mark, the lowest arm rounds its corner again.
      expect(drawn.branches.get('arm-b')?.innerArm).toBe(false);
    });

    it('tiene lo stesso margine dalle schede', () => {
      // A card below the column.
      expect(cardAt(free.x - 50, reach(3) + 0.01).coverageMarks.get('arm-b')?.dots).toBe(3);
      expect(cardAt(free.x - 50, reach(3) - 0.01).coverageMarks.get('arm-b')?.dots).toBe(2);
      // A card beside it, level with the dots.
      expect(cardAt(free.x + margin + 0.01, free.y - 10).coverageMarks.get('arm-b')?.dots).toBe(3);
      expect(cardAt(free.x + margin - 0.01, free.y - 10).coverageMarks.has('arm-b')).toBe(false);
    });
  });

  it('mette il segno di un figlio solo nella corsia prima della sua scheda, o accanto alla scheda del genitore', () => {
    const partial = { visualCoverage: 'partial' } as const;
    const drawn = drawnTree(
      [
        node('straight', partial),
        node('child'),
        node('stepping', partial),
        node('lower'),
        node('clade-parent', partial),
        node('clade', { kind: 'branch' }),
        node('c'),
        node('d')
      ],
      [
        { id: 'to-child', parentId: 'straight', childId: 'child' },
        { id: 'to-lower', parentId: 'stepping', childId: 'lower' },
        { id: 'to-clade', parentId: 'clade-parent', childId: 'clade' },
        { id: 'to-c', parentId: 'clade', childId: 'c' },
        { id: 'to-d', parentId: 'clade', childId: 'd' }
      ],
      {
        metrics,
        nodeWidths: { straight: 148, child: 148, stepping: 148, lower: 148, 'clade-parent': 148, c: 148, d: 148 },
        positions: {
          straight: at(0, 0),
          child: at(400, 0),
          stepping: at(0, 100),
          lower: at(400, 140),
          'clade-parent': at(0, 300),
          clade: at(219, 317.5),
          c: at(300, 250),
          d: at(300, 350)
        }
      }
    );
    const markOf = (edgeId: string) => {
      const branch = drawn.branches.get(edgeId)!;
      return { branch: branch.anchors, mark: drawn.coverageMarks.get(edgeId)! };
    };
    // A branch straight to a card: in the lane before it, where a fork's bar would stand.
    const straight = markOf('to-child');
    expect(straight.mark).toMatchObject({ parentId: 'straight', y: straight.branch.sy, dx: 0, lone: true, dots: 3 });
    expect(straight.mark.x).toBe(400 - metrics.bandPadding - metrics.corridorMargin);
    // A branch that steps down, or reaches a junction in a lane of its own: next to the parent card.
    for (const [edgeId, parentId] of [
      ['to-lower', 'stepping'],
      ['to-clade', 'clade-parent']
    ]) {
      const { branch, mark } = markOf(edgeId);
      expect(mark, edgeId).toEqual({
        parentId,
        x: branch.sx,
        y: branch.sy,
        dx: COVERAGE_DOTS.gutter,
        lone: true,
        dots: 3
      });
    }
    expect(drawn.coverageMarks.size).toBe(3);
  });

  it('non segna un gruppo di cui il poster mostra ogni membro, né uno che non si può misurare', () => {
    const rosales = idOf('Rosales');
    const laurales = idOf('Laurales');
    for (const status of ['complete', 'unknown', 'not_applicable'] as const) {
      const support = {
        parents: BRANCH_SUPPORT.parents,
        coverage: { ...BRANCH_SUPPORT.coverage, [rosales]: { status }, [laurales]: { status } }
      };
      const visual = buildVisualCladogram(full.nodes, full.placements, full, support);
      const drawn = drawnTree(visual.nodes, visual.placements, layoutOf(visual, 'compact'));
      const parents = [...drawn.coverageMarks.values()].map((mark) => mark.parentId);
      expect(parents, status).not.toContain(rosales);
      expect(parents, status).not.toContain(laurales);
      expect(parents, status).toHaveLength(165);
      // Rosales' lowest arm then rounds its corner again.
      const arms = [...drawn.branches.values()].filter((arm) => arm.parentId === `visual-split:${rosales}:root`);
      expect(arms.some((arm) => arm.innerArm)).toBe(false);
    }
    expect(BRANCH_SUPPORT.coverage[rosales].status).toBe('partial');
    expect(BRANCH_SUPPORT.coverage[laurales].status).toBe('partial');
  });

  it('segna la copertura dei figli che un filtro lascia soli, e non quella di un ramo compresso', () => {
    const view = visibleTree({
      nodes: seed.nodes,
      placements: seed.placements,
      collapsedIds: [idOf('Rosaceae')],
      rankFilter: 'famiglia'
    });
    const visual = buildVisualCladogram(view.nodes, view.placements, view);
    const drawn = drawnTree(visual.nodes, visual.placements, layoutOf(visual, 'compact'));
    const parents = new Set([...drawn.coverageMarks.values()].map((mark) => mark.parentId));
    // Rosales: its families drawn as a fork. Rosaceae collapsed, and families (leaves here), draw none.
    expect(parents.has(idOf('Rosales'))).toBe(true);
    expect(parents.has(idOf('Rosaceae'))).toBe(false);
    expect(parents.has(idOf('Lauraceae'))).toBe(false);
    // Laurales keeps one family: a lone child's mark, from its whole data.
    expect([...drawn.coverageMarks.values()].find((mark) => mark.parentId === idOf('Laurales'))?.lone).toBe(true);
  });
});
