import { describe, expect, it } from 'vitest';
import {
  BRANCH_SUPPORT,
  shapeOf,
  strokeOf,
  type BranchSupport,
  type Junction,
  type JunctionStatus
} from './branchSupport';
import { isDashedBranch } from './branchStroke';
import {
  buildVisualCladogram,
  calculateCladogramGeometry,
  cladogramAnchorBox,
  CladogramLayoutError,
  cladogramNodeHeight,
  cladogramNodeWidth,
  createAlignedIndex,
  describeBranches,
  describeFork,
  describeLayoutIssue,
  forkJunctions,
  type DrawnJunction,
  cardTitleName,
  estimateCanonicalNameCardWidth,
  posterLayoutIssue,
  TRAILING_RANK_KEY,
  type VisualCladogram,
  type CladogramGeometry
} from './cladogram';
import { seed } from './db';
import { activePlacements, buildRelations, nextChildOrder, visibleNodeIds, visibleTree } from './domain';
import { cladogramAnchors, type EdgeAnchors } from './edgePath';
import { collapsedBranchLine, filteredBranchesLine } from './forkLabels';
import { normalizeRank } from './ranks';
import type { NodeAppearance, Placement, ScientificNode } from './types';

const visualTree = buildVisualCladogram(seed.nodes, seed.placements);
const geometryFor = (appearance: NodeAppearance) =>
  calculateCladogramGeometry({
    appearance,
    nodes: visualTree.nodes,
    placements: visualTree.placements,
    ranks: seed.ranks
  });
const geometry = geometryFor('compact');
const nodeById = new Map(visualTree.nodes.map((node) => [node.id, node]));
const idOfName = (name: string) => seed.nodes.find((node) => node.canonicalName === name)!.id;
const seedNameOf = new Map(seed.nodes.map((node) => [node.id, node.canonicalName ?? node.id]));

/** A plan in the notation of the README: children by name, `~` after a dashed group. */
function planNotation(junction: Junction): string {
  const arms = junction.arms.map((arm) => ('childId' in arm ? seedNameOf.get(arm.childId)! : planNotation(arm)));
  return `(${arms.join(', ')})${junction.stroke === 'dashed' ? '~' : ''}`;
}

/** The junctions of a plan, from its root down. */
function planJunctions(junction: Junction): Junction[] {
  return [junction, ...junction.arms.flatMap((arm) => ('childId' in arm ? [] : planJunctions(arm)))];
}

/** The fork drawn below `parentId`, in the notation of planNotation. */
function drawnNotation(visual: VisualCladogram, parentId: string): string {
  const visualNodeById = new Map(visual.nodes.map((node) => [node.id, node]));
  const armsOf = (id: string) =>
    visual.placements.filter((placement) => placement.parentId === id).sort((a, b) => a.order - b.order);
  // The parent's own junctions: its display junctions, or itself for an anonymous clade.
  const ownJunction = (id: string) => id === parentId || visualNodeById.get(id)?.visualOriginId === parentId;
  const notate = (id: string): string => {
    const node = visualNodeById.get(id)!;
    if (!ownJunction(id)) return node.canonicalName ?? node.id;
    const arms = armsOf(id).map((arm) => notate(arm.childId));
    return `(${arms.join(', ')})${node.visualStroke === 'dashed' ? '~' : ''}`;
  };
  const parent = visualNodeById.get(parentId)!;
  return notate(parent.kind === 'branch' ? parentId : armsOf(parentId)[0].childId);
}

interface Segment {
  edgeId: string;
  sourceId: string;
  targetId: string;
  orientation: 'h' | 'v';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

function edgeSegments(layout = geometry, visual = visualTree): Segment[] {
  const segments: Segment[] = [];
  const visualNodeById = new Map(visual.nodes.map((node) => [node.id, node]));
  for (const placement of visual.placements) {
    const source = visualNodeById.get(placement.parentId)!;
    const target = visualNodeById.get(placement.childId)!;
    // The anchors the canvas draws with, so the checks below see the rendered geometry.
    const {
      sx: sourceX,
      sy: sourceY,
      tx: targetX,
      ty: targetY
    } = cladogramAnchors(anchorBoxOf(source, layout), anchorBoxOf(target, layout));
    if (source.kind === 'branch') {
      if (Math.abs(sourceY - targetY) > 0.01) {
        segments.push({
          edgeId: placement.id,
          sourceId: source.id,
          targetId: target.id,
          orientation: 'v',
          x1: sourceX,
          y1: Math.min(sourceY, targetY),
          x2: sourceX,
          y2: Math.max(sourceY, targetY)
        });
      }
      segments.push({
        edgeId: placement.id,
        sourceId: source.id,
        targetId: target.id,
        orientation: 'h',
        x1: sourceX,
        y1: targetY,
        x2: targetX,
        y2: targetY
      });
    } else {
      expect(sourceY).toBeCloseTo(targetY, 5);
      segments.push({
        edgeId: placement.id,
        sourceId: source.id,
        targetId: target.id,
        orientation: 'h',
        x1: sourceX,
        y1: sourceY,
        x2: targetX,
        y2: sourceY
      });
    }
  }
  return segments;
}

function anchorBoxOf(node: ScientificNode, layout: CladogramGeometry) {
  return cladogramAnchorBox(node, layout.positions[node.id], layout.metrics, layout.nodeWidths);
}

function intervalsOverlap(a1: number, a2: number, b1: number, b2: number, epsilon = 0.01) {
  return Math.max(Math.min(a1, a2), Math.min(b1, b2)) < Math.min(Math.max(a1, a2), Math.max(b1, b2)) - epsilon;
}

describe('cladogramma planare', () => {
  it('mantiene la topologia originale: ogni collocazione arriva al suo figlio', () => {
    for (const original of seed.placements) {
      const arm = visualTree.placements.filter((placement) => placement.originalPlacementId === original.id);
      expect(arm, original.id).toHaveLength(1);
      expect(arm[0].childId).toBe(original.childId);
      let cursor = arm[0].parentId;
      const seen = new Set<string>();
      while (cursor !== original.parentId) {
        expect(seen.has(cursor), `ciclo visuale per ${original.id}`).toBe(false);
        seen.add(cursor);
        const incoming = visualTree.placements.find((placement) => placement.childId === cursor);
        expect(incoming, `percorso visuale mancante per ${original.id}`).toBeDefined();
        cursor = incoming!.parentId;
      }
    }
    // Forks of two, or rakes of three or more arms, and nothing else.
    expect(expectJunctionsFork(visualTree, 'seme')).toBeGreaterThan(100);
    expectArmsCarryTheirStroke(visualTree, 'seme');
  });

  it('disegna ogni diramazione come la dice il piano di Open Tree, senza inventare ordini', () => {
    for (const [parentId, plan] of Object.entries(BRANCH_SUPPORT.parents)) {
      expect(drawnNotation(visualTree, parentId), parentId).toBe(planNotation(plan.root));
    }
    const junctions = visualTree.nodes.filter((node) => node.kind === 'branch');
    const { counts } = BRANCH_SUPPORT;
    expect(junctions).toHaveLength(counts.junctions.total);
    expect(junctions.filter((node) => node.visualStroke === 'dashed')).toHaveLength(counts.junctions.dashed);
    expect(junctions.filter((node) => node.visualShape === 'rake')).toHaveLength(counts.junctions.rakes);
    // Each junction carries the verdict of the plan junction it stands for.
    for (const junction of junctions) {
      const ref = junction.visualPlanRef!;
      const planned = planJunctions(BRANCH_SUPPORT.parents[ref.parentId].root).find(
        (candidate) => candidate.id === ref.junctionId
      );
      expect(planned, junction.id).toBeDefined();
      expect(
        { status: junction.visualStatus, stroke: junction.visualStroke, shape: junction.visualShape },
        junction.id
      ).toEqual({ status: planned!.status, stroke: planned!.stroke, shape: planned!.shape });
      if (junction.visualOnly) expect(junction.id).toBe(`visual-split:${ref.parentId}:${ref.junctionId}`);
      else expect(junction.id).toBe(ref.parentId);
    }

    // The gymnosperms' four classes: two supported pairs. Open Tree puts Pinales
    // outside Gnetopsida and the other conifers, which leaves the pair solid: the
    // uncertainty is Pinales' placement (uncertainPlacements).
    expect(drawnNotation(visualTree, idOfName('Gimnosperme'))).toBe(
      '((Cycadopsida, Ginkgoopsida), (Pinopsida, Gnetopsida))'
    );
    // The groupings the studies reject are not drawn: their arms hang from the
    // rake above (the mesangiosperm backbone, Faboideae, the core campanulids).
    expect(drawnNotation(visualTree, idOfName('mesangiosperme'))).toBe(
      '((Chloranthales, magnoliidi), monocotiledoni, Ceratophyllales, eudicotiledoni)'
    );
    expect(drawnNotation(visualTree, idOfName('Faboideae'))).toBe('(Fabeae, Laburnum, Dalbergieae)');
  });

  it('disegna come rastrelli i figli di Crassula e di Rubus, senza ordine di divergenza', () => {
    for (const name of ['Crassula', 'Rubus']) {
      const root = visualTree.nodes.find((node) => node.id === `visual-split:${idOfName(name)}:root`)!;
      expect(root, name).toMatchObject({ visualShape: 'rake', visualStroke: 'solid', visualStatus: 'given' });
      const arms = visualTree.placements.filter((placement) => placement.parentId === root.id);
      expect(arms, name).toHaveLength(3);
      // All three arms leave the one bar and reach cards: no junction nests two of them.
      expect(arms.every((arm) => nodeById.get(arm.childId)?.kind !== 'branch')).toBe(true);
    }
  });

  it('un rastrello di molti figli resta chiuso e planare su una sola barra', () => {
    const larix = seed.nodes.find((node) => node.canonicalName === 'Larix')!;
    const added: ScientificNode[] = ['kaempferi', 'gmelinii', 'laricina', 'occidentalis', 'sibirica'].map(
      (epithet) => ({
        ...larix,
        id: `aggiunto-${epithet}`,
        rank: 'specie',
        canonicalName: `Larix ${epithet}`
      })
    );
    const visual = buildVisualCladogram(
      [...seed.nodes, ...added],
      [
        ...activePlacements(seed.placements),
        ...added.map((node, index) => ({
          id: `aggiunta-${node.id}`,
          parentId: larix.id,
          childId: node.id,
          order: 10 + index,
          status: 'active' as const,
          sourceIds: [],
          createdAt: node.createdAt
        }))
      ]
    );
    const root = visual.nodes.find((node) => node.id === `visual-split:${larix.id}:root`)!;
    expect(root).toMatchObject({ visualShape: 'rake', visualStatus: 'unverified', visualStroke: 'solid' });
    expect(visual.placements.filter((placement) => placement.parentId === root.id)).toHaveLength(6);
    for (const appearance of ['compact', 'detailed'] satisfies NodeAppearance[]) {
      const layout = calculateCladogramGeometry({
        appearance,
        nodes: visual.nodes,
        placements: visual.placements,
        ranks: seed.ranks
      });
      expectJunctionsFork(visual, appearance);
      expectForksMeet(layout, visual, appearance);
      expectRightward(layout, visual, appearance);
      expectPlanar(layout, visual, appearance);
      // One lane for the whole rake, however many arms it has.
      const corridor = layout.junctionCorridors.find((candidate) => candidate.junctionIds.includes(root.id))!;
      expect(
        corridor.junctionIds.filter((id) => visual.nodes.find((node) => node.id === id)?.visualOriginId === larix.id)
      ).toEqual([root.id]);
    }
  });

  it('tratteggia i bracci delle relazioni incerte e lascia continuo il tronco entrante', () => {
    const spermatophyta = idOfName('Spermatophyta');
    const trunk = visualTree.placements.find((placement) => placement.id === `visual-trunk:${spermatophyta}`)!;
    expect(trunk.visualStroke).toBeUndefined();
    const arms = visualTree.placements.filter((placement) => placement.parentId === trunk.childId);
    expect(arms.map((arm) => arm.visualStroke)).toEqual(['solid', 'solid']);

    // (Poales, (Commelinales, Zingiberales)) is dashed, contested by four studies
    // against three: both its arms are, and the arm into it is not.
    const poales = visualTree.placements.find((placement) => placement.childId === idOfName('Poales'))!;
    const uncertain = nodeById.get(poales.parentId)!;
    expect(uncertain).toMatchObject({ visualStroke: 'dashed', visualStatus: 'contested' });
    expect(
      visualTree.placements.filter((placement) => placement.parentId === uncertain.id).map(isDashedBranch)
    ).toEqual([true, true]);
    expect(isDashedBranch(visualTree.placements.find((placement) => placement.childId === uncertain.id)!)).toBe(false);
    // A branch to a lone child leaves no junction, and is never dashed.
    const pinales = visualTree.placements.find((placement) => placement.parentId === idOfName('Pinales'))!;
    expect(pinales.visualStroke).toBeUndefined();
  });

  it('tratteggia il ramo entrante di ogni taxon che Open Tree colloca altrove, non la biforcazione che attraversa', () => {
    const into = (visual: VisualCladogram, name: string) =>
      visual.placements.find((placement) => placement.childId === idOfName(name))!;
    // Every taxon of uncertainPlacements, and only those, has an uncertain arm in the default view.
    const uncertain = visualTree.placements.filter((placement) => placement.visualPlacementUncertain);
    expect(uncertain.map((placement) => placement.childId).sort()).toEqual(
      Object.keys(BRANCH_SUPPORT.uncertainPlacements).sort()
    );
    expect(uncertain.every(isDashedBranch)).toBe(true);
    // The lead's sanity checks: each fork solid, the arm into the taxon that crosses dashed.
    for (const [name, forkOf] of [
      ['Metteniusales', 'euasteridi I (lamiidi)'],
      ['Pinales', 'Pinopsida'],
      ['Dilleniales', 'Pentapetalae'],
      ['Vitales', 'rosidi']
    ]) {
      expect(isDashedBranch(into(visualTree, name)), name).toBe(true);
      const fork = nodeById.get(into(visualTree, forkOf).parentId)!;
      expect(fork.visualStroke, forkOf).toBe('solid');
      expect(isDashedBranch(into(visualTree, forkOf)), forkOf).toBe(false);
    }

    // A lone child's branch is dashed too: Pinales alone under Pinopsida.
    const pinopsida = idOfName('Pinopsida');
    const lone = seed.placements.filter(
      (placement) => placement.parentId !== pinopsida || placement.childId === idOfName('Pinales')
    );
    const loneTree = buildVisualCladogram(seed.nodes, lone, { allActivePlacements: lone });
    expect(into(loneTree, 'Pinales')).toMatchObject({ parentId: pinopsida, visualPlacementUncertain: true });
    expect(isDashedBranch(into(loneTree, 'Pinales'))).toBe(true);

    // Moved away from the group Open Tree judged it in, a taxon is no longer uncertain there.
    const moved = seed.placements.map((placement) =>
      placement.childId === idOfName('Pinales') ? { ...placement, parentId: idOfName('Cycadopsida') } : placement
    );
    expect(into(buildVisualCladogram(seed.nodes, moved), 'Pinales').visualPlacementUncertain).toBeUndefined();
    // So is a taxon whose group moved away, with it inside: Pinopsida under Cycadopsida, Gnetopsida still under
    // Gimnosperme. Open Tree judged Pinales within Pinopsida as a child of Gimnosperme, which it no longer is.
    const groupMoved = seed.placements.map((placement) =>
      placement.childId === idOfName('Pinopsida') ? { ...placement, parentId: idOfName('Cycadopsida') } : placement
    );
    const groupMovedTree = buildVisualCladogram(seed.nodes, groupMoved);
    expect(into(groupMovedTree, 'Pinales').visualPlacementUncertain).toBeUndefined();
    expect(describeBranches(idOfName('Pinales'), seed.nodes, groupMoved).uncertain).toEqual([]);
    // With every sibling it is placed against hidden, the drawing claims nothing Open Tree disputes.
    const withoutGnetopsida = seed.placements.filter((placement) => placement.childId !== idOfName('Gnetopsida'));
    expect(
      into(buildVisualCladogram(seed.nodes, withoutGnetopsida, { allActivePlacements: seed.placements }), 'Pinales')
        .visualPlacementUncertain
    ).toBeUndefined();
    // The Inspector reads the same answer.
    expect(describeBranches(idOfName('Pinales'), seed.nodes, seed.placements).uncertain).toEqual(
      BRANCH_SUPPORT.uncertainPlacements[idOfName('Pinales')]
    );
    // A placement holds while the view draws one of the taxa Open Tree puts the taxon beside, not just any other child
    // of the fork: with the superrosids hidden, drawing Santalales beside Dilleniales at Pentapetalae claims nothing Open
    // Tree disputes, and only its placement among the superasterids (beside Caryophyllales) is left.
    const superrosids = idOfName('superrosidi');
    const santalales = idOfName('Santalales');
    const placedAt = (nodes: ScientificNode[], placements: Placement[]) =>
      describeBranches(santalales, nodes, placements, {
        allActivePlacements: seed.placements,
        allNodes: seed.nodes
      }).uncertain.map((entry) => entry.parentId);
    expect(placedAt(seed.nodes, seed.placements)).toEqual([idOfName('Pentapetalae'), idOfName('superasteridi')]);
    expect(
      placedAt(
        seed.nodes.filter((node) => node.id !== superrosids),
        seed.placements.filter((placement) => placement.childId !== superrosids)
      )
    ).toEqual([idOfName('superasteridi')]);
    // A collapsed card stands for the taxa it hides: with the campanulids collapsed, Metteniusales is still drawn among
    // the lamiids where Open Tree puts it beside Asterales and the other campanulid orders. So for Aquifoliales beside
    // Garryales with the lamiids collapsed (its placement inside them is no longer drawn), and for the COM clade beside
    // the malvid orders with the malvids collapsed.
    for (const [name, collapsed, parentId] of [
      ['Metteniusales', 'euasteridi II (campanulidi)', 'legacy-0313'],
      ['Aquifoliales', 'euasteridi I (lamiidi)', 'legacy-0313'],
      ['clade COM', 'eurosidi II (malvidi)', 'legacy-0177']
    ]) {
      const view = visibleTree({
        nodes: seed.nodes,
        placements: seed.placements,
        collapsedIds: [idOfName(collapsed)],
        rankFilter: null
      });
      const placedAt = (options: Parameters<typeof describeBranches>[3]) =>
        describeBranches(idOfName(name), view.nodes, view.placements, options).uncertain.map((entry) => entry.parentId);
      expect(placedAt(view), name).toContain(parentId);
      expect(into(buildVisualCladogram(view.nodes, view.placements, view), name).visualPlacementUncertain, name).toBe(
        true
      );
      // The same taxa left out with no card standing for them claim nothing.
      expect(placedAt({ ...view, collapsedIds: [] }), name).not.toContain(parentId);
    }
    expect(describeBranches(idOfName('Gnetopsida'), seed.nodes, seed.placements).uncertain).toEqual([]);
    // A taxon that moves into a grouping from outside (Aquifoliales among the lamiids, beside Garryales) is uncertain
    // there while it stays outside it; moved into the lamiids, it is no longer where Open Tree judged it, at either fork.
    const aquifoliales = idOfName('Aquifoliales');
    expect(
      describeBranches(aquifoliales, seed.nodes, seed.placements).uncertain.map((entry) => entry.parentId)
    ).toEqual(['legacy-0313', idOfName('euasteridi I (lamiidi)')]);
    const intoLamiids = withMoves({ Aquifoliales: 'euasteridi I (lamiidi)' });
    expect(describeBranches(aquifoliales, seed.nodes, intoLamiids).uncertain).toEqual([]);
  });

  it('dissolve nel rastrello sopra i raggruppamenti che gli studi respingono', () => {
    // Every rejected grouping is gone from the drawing, its arms hang from the junction that absorbed it.
    const absorbing = Object.values(BRANCH_SUPPORT.parents).flatMap((plan) =>
      planJunctions(plan.root)
        .filter((junction) => junction.dissolved?.length)
        .map((junction) => ({ plan, junction }))
    );
    expect(absorbing.flatMap(({ junction }) => junction.dissolved!)).toHaveLength(
      BRANCH_SUPPORT.counts.junctions.dissolved
    );
    const drawnRefs = new Set(
      visualTree.nodes.flatMap((node) =>
        node.visualPlanRef ? [`${node.visualPlanRef.parentId}:${node.visualPlanRef.junctionId}`] : []
      )
    );
    for (const { plan, junction } of absorbing) {
      const node = visualTree.nodes.find(
        (candidate) =>
          candidate.visualPlanRef?.parentId === plan.parentId && candidate.visualPlanRef.junctionId === junction.id
      )!;
      expect(node, junction.id).toMatchObject({ visualShape: 'rake', visualStroke: junction.stroke });
      for (const grouping of junction.dissolved!) {
        expect(drawnRefs.has(`${plan.parentId}:${grouping.id}`), grouping.id).toBe(false);
        // Each of its children is still drawn, below the absorbing rake.
        for (const childId of grouping.arms.flat()) {
          let cursor = visualTree.placements.find((placement) => placement.childId === childId)?.parentId;
          while (cursor && cursor !== node.id) {
            cursor = visualTree.placements.find((placement) => placement.childId === cursor)?.parentId;
          }
          expect(cursor, `${grouping.id} · ${childId}`).toBe(node.id);
        }
      }
    }
    // The only dashed rake: #0357, which Open Tree contradicts.
    expect(
      visualTree.nodes.filter((node) => node.visualShape === 'rake' && node.visualStroke === 'dashed').map((n) => n.id)
    ).toEqual(['legacy-0357']);
  });

  it('porta la copertura del genitore dove partono i suoi rami: la giunzione radice o la scheda di un figlio solo', () => {
    const roots = visualTree.nodes.filter((node) => node.visualPlanRef?.junctionId === 'root');
    expect(roots).toHaveLength(Object.keys(BRANCH_SUPPORT.parents).length);
    // A lone child's branch, not the trunk into a fork.
    const childCount = (id: string) =>
      visualTree.placements.filter(
        (placement) => placement.parentId === id && !placement.id.startsWith('visual-trunk:')
      ).length;
    for (const node of visualTree.nodes) {
      const ref = node.visualPlanRef;
      const parentId =
        ref?.junctionId === 'root'
          ? ref.parentId
          : node.kind !== 'branch' && childCount(node.id) === 1
            ? node.id
            : null;
      expect(node.visualCoverage, node.id).toBe(parentId ? BRANCH_SUPPORT.coverage[parentId]?.status : undefined);
    }
    expect(roots.filter((node) => node.visualCoverage === 'partial')).toHaveLength(29);
    // Every partial parent of the data is marked once: 29 forks and 138 lone children (Vitales is complete once
    // Leeaceae counts as Vitaceae, as in APG IV).
    expect(visualTree.nodes.filter((node) => node.visualCoverage === 'partial')).toHaveLength(
      Object.values(BRANCH_SUPPORT.coverage).filter((coverage) => coverage.status === 'partial').length
    );
    expect(visualTree.nodes.filter((node) => node.visualCoverage === 'partial')).toHaveLength(167);
  });

  it('conta su ogni scheda i figli che un filtro lascia fuori, anche oltre i cladi anonimi', () => {
    const anonymous = new Set(seed.nodes.filter((node) => node.kind === 'branch').map((node) => node.id));
    // Named members hidden, reached through anonymous children: a naive walk of the whole data.
    const hiddenMembers = (id: string, visible: ReadonlySet<string>, children: Map<string, string[]>): number =>
      (children.get(id) ?? []).reduce(
        (total, childId) =>
          total + (anonymous.has(childId) ? hiddenMembers(childId, visible, children) : visible.has(childId) ? 0 : 1),
        0
      );
    let counted = 0;
    for (const rankFilter of [null, ...seed.ranks.map((rank) => rank.key)]) {
      const view = visibleTree({ nodes: seed.nodes, placements: seed.placements, collapsedIds: [], rankFilter });
      const visual = buildVisualCladogram(view.nodes, view.placements, view);
      const visible = new Set(view.nodes.map((node) => node.id));
      const { children } = buildRelations(view.allActivePlacements);
      for (const node of visual.nodes) {
        const expected = node.kind === 'branch' ? 0 : hiddenMembers(node.id, visible, children);
        expect(node.visualHiddenChildCount ?? 0, `${rankFilter} · ${node.canonicalName}`).toBe(expected);
        counted += expected ? 1 : 0;
        // The Inspector names the same number.
        const fork = node.kind === 'branch' ? null : describeFork(node.id, view.nodes, view.placements, view);
        if (fork) expect(fork.hiddenChildCount, `${rankFilter} · ${node.canonicalName}`).toBe(expected);
      }
      if (!rankFilter) expect(visual.nodes.some((node) => node.visualHiddenChildCount)).toBe(false);
    }
    expect(counted).toBeGreaterThan(300);

    // FAMIGLIA: magnoliidi's hidden orders hang from anonymous clades, one of them drawn.
    const view = visibleTree({
      nodes: seed.nodes,
      placements: seed.placements,
      collapsedIds: [],
      rankFilter: 'famiglia'
    });
    const count = (name: string) =>
      buildVisualCladogram(view.nodes, view.placements, view).nodes.find((node) => node.canonicalName === name)
        ?.visualHiddenChildCount;
    expect(count('magnoliidi')).toBe(3);
    expect(count('Lauraceae')).toBe(1);
    expect(count('Cupressaceae')).toBe(2);
    expect(count('Pinopsida')).toBeUndefined();
  });

  it('non riusa il piano quando il gruppo è cambiato: un rastrello non verificato', () => {
    const solanum = idOfName('Solanum');
    const tomato = seed.nodes.find((node) => node.canonicalName === 'Solanum lycopersicum')!;
    const pepino: ScientificNode = { ...tomato, id: 'aggiunto-pepino', canonicalName: 'Solanum muricatum' };
    const allActivePlacements: Placement[] = [
      ...activePlacements(seed.placements),
      {
        id: 'aggiunta-pepino',
        parentId: solanum,
        childId: pepino.id,
        order: nextChildOrder(seed.placements, solanum),
        status: 'active',
        sourceIds: [],
        createdAt: tomato.createdAt
      }
    ];
    const allNodes = [...seed.nodes, pepino];
    const shown = (visual: VisualCladogram) => {
      const root = visual.nodes.find((node) => node.id === `visual-split:${solanum}:root`)!;
      return {
        root: { stroke: root.visualStroke, shape: root.visualShape, status: root.visualStatus },
        arms: visual.placements.filter((placement) => placement.parentId === root.id).length,
        junctions: visual.nodes.filter((node) => node.visualOriginId === solanum).length
      };
    };
    expect(shown(buildVisualCladogram(allNodes, allActivePlacements))).toEqual({
      root: { stroke: 'solid', shape: 'rake', status: 'unverified' },
      arms: 4,
      junctions: 1
    });
    // Nor when the view hides the new child: the plan knows nothing about it.
    const withoutPepino = buildVisualCladogram(
      seed.nodes,
      allActivePlacements.filter((placement) => placement.childId !== pepino.id),
      { allActivePlacements, allNodes }
    );
    expect(shown(withoutPepino)).toEqual({
      root: { stroke: 'solid', shape: 'rake', status: 'unverified' },
      arms: 3,
      junctions: 1
    });

    // A child moved away leaves the plan valid for the others: Solanum's pair stays.
    const melongena = idOfName('Solanum melongena');
    const moved = buildVisualCladogram(seed.nodes, activePlacements(withMoves({ 'Solanum melongena': 'Brassica' })));
    expect(drawnNotation(moved, solanum)).toBe('(Solanum lycopersicum, Solanum tuberosum)');
    expect(shown(moved).root).toEqual({ stroke: 'solid', shape: 'fork', status: 'given' });
    // Brassica, which gains it, has no plan for three children: a rake.
    expect(moved.placements.find((placement) => placement.childId === melongena)?.parentId).toBe(
      `visual-split:${idOfName('Brassica')}:root`
    );
    expect(drawnNotation(moved, idOfName('Brassica'))).toBe('(Brassica oleracea, Brassica rapa, Solanum melongena)');
  });

  it('un filtro di rango pota il piano e fonde gli snodi rimasti con un solo braccio', () => {
    const drawnIn = (rankFilter: string, name: string) => {
      const view = visibleTree({ nodes: seed.nodes, placements: seed.placements, collapsedIds: [], rankFilter });
      return drawnNotation(buildVisualCladogram(view.nodes, view.placements, view), idOfName(name));
    };
    // With the families only, the rake of the core lamiid orders keeps the three
    // that show a family, and the junctions above it, left with that one arm, go.
    expect(drawnIn('famiglia', 'euasteridi I (lamiidi)')).toBe('(Gentianales, Lamiales, Solanales)');
    // Pentapetalae's rake is a fork once Dilleniales is hidden: the given
    // grouping of its children, solid, though Open Tree nests superasteridi in
    // superrosidi (Santalales and Caryophyllales are the uncertain arms).
    expect(drawnIn('clade', 'Pentapetalae')).toBe('(superrosidi, superasteridi)');
    // The fork described to the Inspector says which child is nested.
    const clades = visibleTree({
      nodes: seed.nodes,
      placements: seed.placements,
      collapsedIds: [],
      rankFilter: 'clade'
    });
    expect(describeFork(idOfName('Pentapetalae'), clades.nodes, clades.placements, clades)?.root).toMatchObject({
      id: 'root',
      status: 'given',
      stroke: 'solid',
      shape: 'fork',
      nestedMembers: [idOfName('superasteridi')]
    });
    expect(drawnIn('famiglia', 'Gimnosperme')).toBe('(Ginkgoopsida, Pinopsida)');
  });

  it('una giunzione che ne assorbe un’altra è continua se una delle due lo è', () => {
    const plan = (id: string, status: JunctionStatus, arms: Junction['arms'], nestedMembers: string[] = []) =>
      ({
        id,
        arms,
        status,
        stroke: strokeOf(status, {
          supportingStudies: ['s1'],
          contestingStudies: ['s2'],
          unsampledUnits: []
        }),
        shape: shapeOf(arms.length),
        reasons: [],
        nestedMembers,
        unresolvedMembers: [],
        unplacedMembers: [],
        evidence: { supportingStudies: ['s1'], contestingStudies: ['s2'], unsampledUnits: [] }
      }) satisfies Junction;
    const leaf = (childId: string) => ({ childId });
    const parent = seed.nodes.find((node) => node.canonicalName === 'Pinales')!;
    const children = ['a', 'b', 'c', 'd'].map((id): ScientificNode => ({
      ...parent,
      id,
      canonicalName: id.toUpperCase(),
      rank: 'famiglia'
    }));
    const placements: Placement[] = children.map((child, order) => ({
      id: `p-${child.id}`,
      parentId: parent.id,
      childId: child.id,
      order,
      status: 'active',
      sourceIds: [],
      createdAt: parent.createdAt
    }));
    const drawnWith = (root: Junction, hidden: string[]) => {
      const support: BranchSupport = {
        parents: {
          [parent.id]: {
            parentId: parent.id,
            parentName: parent.canonicalName,
            parentKind: 'taxon',
            childIds: children.map((child) => child.id),
            overridePlacementIds: [],
            root,
            children: {}
          }
        },
        coverage: {}
      };
      const visual = buildVisualCladogram(
        [parent, ...children.filter((child) => !hidden.includes(child.id))],
        placements.filter((placement) => !hidden.includes(placement.childId)),
        { allActivePlacements: placements, allNodes: [parent, ...children] },
        support
      );
      return {
        notation: drawnNotation(visual, parent.id),
        junctions: visual.nodes
          .filter((node) => node.kind === 'branch')
          .map(
            (node) =>
              `${node.visualPlanRef!.junctionId}:${node.visualStatus}:${node.visualStroke}` +
              (node.visualShape === 'rake' ? ':rake' : '')
          )
          .sort()
      };
    };
    const tree = (outer: JunctionStatus, inner: JunctionStatus) =>
      plan('root', 'given', [plan('j1', outer, [plan('j2', inner, [leaf('a'), leaf('b')]), leaf('c')]), leaf('d')]);

    // Drawn in full, each keeps its own stroke: contested 1 to 1 is dashed.
    expect(drawnWith(tree('contested', 'supported'), []).notation).toBe('(((A, B), C)~, D)');
    // With C hidden, j1 and j2 group the same children: the solid one stands for both.
    expect(drawnWith(tree('contested', 'supported'), ['c'])).toEqual({
      notation: '((A, B), D)',
      junctions: ['j2:supported:solid', 'root:given:solid']
    });
    expect(drawnWith(tree('supported', 'contested'), ['c'])).toEqual({
      notation: '((A, B), D)',
      junctions: ['j1:supported:solid', 'root:given:solid']
    });
    // Both solid: the inner one, the closer grouping, stands for both.
    expect(drawnWith(tree('supported', 'supported'), ['c']).junctions).toEqual([
      'j2:supported:solid',
      'root:given:solid'
    ]);
    expect(drawnWith(tree('contested', 'contradicted'), ['c'])).toEqual({
      notation: '((A, B)~, D)',
      junctions: ['j2:contradicted:dashed', 'root:given:solid']
    });
    // With D hidden too, the parent's own fork takes j2's children: a given grouping.
    expect(drawnWith(tree('contested', 'contradicted'), ['c', 'd'])).toEqual({
      notation: '(A, B)',
      junctions: ['root:given:solid']
    });
    // A child Open Tree nests in a sibling does not dash the fork, whose stroke
    // follows its evidence, shown or hidden.
    const nested = plan('root', 'given', [
      plan('j3', 'supported', [plan('j4', 'supported', [leaf('a'), leaf('c')]), leaf('b')], ['c']),
      leaf('d')
    ]);
    expect(drawnWith(nested, []).notation).toBe('(((A, C), B), D)');
    expect(drawnWith(nested, ['c']).notation).toBe('((A, B), D)');
    // A junction with a nested child that another absorbs keeps its verdict.
    const nestedInside = plan('root', 'given', [
      plan('j5', 'supported', [plan('j6', 'supported', [leaf('a'), leaf('b')], ['b']), leaf('c')]),
      leaf('d')
    ]);
    expect(drawnWith(nestedInside, ['c'])).toEqual({
      notation: '((A, B), D)',
      junctions: ['j6:supported:solid', 'root:given:solid']
    });
    expect(drawnWith(nestedInside, ['c', 'd'])).toEqual({
      notation: '(A, B)',
      junctions: ['root:given:solid']
    });
    // Nor does a nested child keep an absorbed junction's dash: the displayed grouping is implied by the solid one.
    const nestedDashed = plan('root', 'given', [
      plan('j8', 'supported', [plan('j9', 'contested', [leaf('a'), leaf('b')], ['b']), leaf('c')]),
      leaf('d')
    ]);
    expect(drawnWith(nestedDashed, []).junctions).toContain('j9:contested:dashed');
    expect(drawnWith(nestedDashed, ['c'])).toEqual({
      notation: '((A, B), D)',
      junctions: ['j8:supported:solid', 'root:given:solid']
    });
    // Arms Open Tree mixes beyond a few taxa that move (`arms_mixed`) dash the split while its nested child is drawn;
    // with that child hidden, the junction follows its evidence again.
    const mixedArms = plan('root', 'given', [
      {
        ...plan('j10', 'supported', [leaf('a'), leaf('b'), leaf('c')], ['c']),
        reasons: ['members_nested', 'arms_mixed'],
        stroke: 'dashed'
      },
      leaf('d')
    ]);
    expect(drawnWith(mixedArms, []).junctions).toEqual(['j10:supported:dashed:rake', 'root:given:solid']);
    expect(drawnWith(mixedArms, ['c']).junctions).toEqual(['j10:supported:solid', 'root:given:solid']);
    // Folded into the parent's own fork (D hidden), the junction stands for the given grouping but still draws the
    // arms Open Tree mixes: the split stays dashed while the nested child is drawn.
    expect(drawnWith(mixedArms, ['d'])).toEqual({ notation: '(A, B, C)~', junctions: ['root:given:dashed:rake'] });
    expect(drawnWith(mixedArms, ['c', 'd']).junctions).toEqual(['root:given:solid']);
    // A junction dashed by its own evidence as well keeps that dash to itself once the nested child is hidden: the
    // parent's fork that absorbs it draws no mixed arms, and stands for the given grouping.
    const mixedContested = plan('root', 'given', [
      {
        ...plan('j11', 'contested', [leaf('a'), leaf('b'), leaf('c')], ['c']),
        reasons: ['members_nested', 'arms_mixed']
      },
      leaf('d')
    ]);
    expect(drawnWith(mixedContested, ['c']).junctions).toEqual(['j11:contested:dashed', 'root:given:solid']);
    expect(drawnWith(mixedContested, ['c', 'd']).junctions).toEqual(['root:given:solid']);
    // A rake the view leaves with two arms is a fork.
    const rake = plan('root', 'given', [plan('j7', 'supported', [leaf('a'), leaf('b'), leaf('c')]), leaf('d')]);
    expect(drawnWith(rake, []).junctions).toEqual(['j7:supported:solid:rake', 'root:given:solid']);
    expect(drawnWith(rake, ['c'])).toEqual({
      notation: '((A, B), D)',
      junctions: ['j7:supported:solid', 'root:given:solid']
    });
  });

  it('riproduce le topologie di Open Tree dei piani', () => {
    const idByName = new Map(
      visualTree.nodes.filter((node) => node.canonicalName).map((node) => [node.canonicalName!, node.id])
    );
    const visualParent = new Map(visualTree.placements.map((placement) => [placement.childId, placement.parentId]));
    const ancestors = (name: string) => {
      const chain = [idByName.get(name)!];
      while (visualParent.has(chain.at(-1)!)) chain.push(visualParent.get(chain.at(-1)!)!);
      return chain;
    };
    const lca = (first: string, second: string) => {
      const secondAncestors = new Set(ancestors(second));
      return ancestors(first).find((id) => secondAncestors.has(id))!;
    };

    expect(lca('Araucariales', 'Cupressales')).not.toBe(lca('Araucariales', 'Pinales'));
    expect(lca('Cupressaceae', 'Taxaceae')).not.toBe(lca('Cupressaceae', 'Sciadopityaceae'));
    expect(lca('Primulaceae', 'Ebenaceae')).not.toBe(lca('Primulaceae', 'Theaceae'));
    expect(lca('Theaceae', 'Actinidiaceae')).not.toBe(lca('Theaceae', 'Primulaceae'));
    expect(lca('Solanum tuberosum', 'Solanum lycopersicum')).not.toBe(lca('Solanum tuberosum', 'Solanum melongena'));
  });

  it('allinea i ranghi richiesti senza sovrapporre i blocchi', () => {
    for (const appearance of ['compact', 'detailed'] satisfies NodeAppearance[]) {
      const layout = geometryFor(appearance);
      for (const rank of ['classe', 'ordine', 'famiglia', 'tribù', 'genere']) {
        const xs = new Set(
          visualTree.nodes
            .filter((node) => !node.visualOnly && node.rank === rank)
            .map((node) => layout.positions[node.id].x)
        );
        expect(xs.size, `${appearance} · ${rank}`).toBe(1);
      }

      const cards = visualTree.nodes.filter((node) => node.kind !== 'branch');
      for (let first = 0; first < cards.length; first += 1) {
        for (let second = first + 1; second < cards.length; second += 1) {
          const a = cards[first];
          const b = cards[second];
          const ap = layout.positions[a.id];
          const bp = layout.positions[b.id];
          const overlap =
            intervalsOverlap(
              ap.x,
              ap.x + cladogramNodeWidth(a, layout.metrics, layout.nodeWidths),
              bp.x,
              bp.x + cladogramNodeWidth(b, layout.metrics, layout.nodeWidths)
            ) &&
            intervalsOverlap(
              ap.y,
              ap.y + cladogramNodeHeight(a, layout.metrics),
              bp.y,
              bp.y + cladogramNodeHeight(b, layout.metrics)
            );
          expect(overlap, `${appearance} · ${a.canonicalName} sovrapposto a ${b.canonicalName}`).toBe(false);
        }
      }
    }
  });

  it('porta ogni segmento verso destra senza attraversare blocchi estranei', () => {
    for (const appearance of ['compact', 'detailed'] satisfies NodeAppearance[]) {
      const layout = geometryFor(appearance);
      const segments = edgeSegments(layout);
      for (const segment of segments.filter((item) => item.orientation === 'h')) {
        expect(segment.x2, `${appearance} · ${segment.edgeId}`).toBeGreaterThan(segment.x1);
      }
      for (const segment of segments) {
        for (const node of visualTree.nodes.filter((candidate) => candidate.kind !== 'branch')) {
          if (node.id === segment.sourceId || node.id === segment.targetId) continue;
          const position = layout.positions[node.id];
          const left = position.x;
          const right = left + cladogramNodeWidth(node, layout.metrics, layout.nodeWidths);
          const top = position.y;
          const bottom = top + cladogramNodeHeight(node, layout.metrics);
          const crosses =
            segment.orientation === 'h'
              ? segment.y1 > top + 0.01 &&
                segment.y1 < bottom - 0.01 &&
                intervalsOverlap(segment.x1, segment.x2, left, right)
              : segment.x1 > left + 0.01 &&
                segment.x1 < right - 0.01 &&
                intervalsOverlap(segment.y1, segment.y2, top, bottom);
          expect(crosses, `${appearance} · ${segment.edgeId} attraversa ${node.canonicalName}`).toBe(false);
        }
      }
    }
  });

  it('non genera incroci o sovrapposizioni tra rami non adiacenti', () => {
    for (const appearance of ['compact', 'detailed'] satisfies NodeAppearance[]) {
      expectPlanar(geometryFor(appearance), visualTree, appearance);
    }
  });

  it('centra le corsie nei gutter e mantiene ogni verticale fuori dalle colonne', () => {
    for (const appearance of ['compact', 'detailed'] satisfies NodeAppearance[]) {
      const layout = geometryFor(appearance);
      for (const column of layout.occupiedColumns) {
        const widths = new Set(column.nodeIds.map((nodeId) => layout.nodeWidths[nodeId]));
        expect(widths.size, `${appearance} · larghezza uniforme ${column.key}`).toBe(1);
        const expectedCardWidth = Math.max(
          layout.metrics.cardWidth,
          ...column.nodeIds.map((nodeId) =>
            estimateCanonicalNameCardWidth(cardTitleName(nodeById.get(nodeId)), appearance)
          )
        );
        expect([...widths][0], `${appearance} · testo più lungo ${column.key}`).toBe(expectedCardWidth);
        expect(column.width, `${appearance} · ${column.key}`).toBe(expectedCardWidth + 2 * layout.metrics.bandPadding);
        expect(column.right - column.left, `${appearance} · ${column.key}`).toBeCloseTo(column.width, 6);
      }
      for (let index = 1; index < layout.occupiedColumns.length; index += 1) {
        expect(layout.occupiedColumns[index].left - layout.occupiedColumns[index - 1].right).toBeGreaterThanOrEqual(
          layout.metrics.minimumGutter - 0.01
        );
      }
      for (const corridor of layout.junctionCorridors) {
        expect(corridor.right - corridor.left).toBeGreaterThanOrEqual(layout.metrics.minimumGutter - 0.01);
        expect(corridor.laneXs.reduce((sum, lane) => sum + lane, 0) / corridor.laneXs.length).toBeCloseTo(
          corridor.centerX,
          6
        );
        if (corridor.laneXs.length === 1) expect(corridor.laneXs[0]).toBeCloseTo(corridor.centerX, 6);
        for (let lane = 1; lane < corridor.laneXs.length; lane += 1) {
          expect(corridor.laneXs[lane] - corridor.laneXs[lane - 1]).toBeCloseTo(layout.metrics.corridorLanePitch, 6);
        }
        for (const nodeId of corridor.junctionIds) {
          const splitX =
            layout.positions[nodeId].x + cladogramNodeWidth(nodeById.get(nodeId)!, layout.metrics, layout.nodeWidths);
          expect(
            corridor.laneXs.some((lane) => Math.abs(lane - splitX) < 0.01),
            `${appearance} · ${nodeId}`
          ).toBe(true);
        }
      }
      for (const segment of edgeSegments(layout).filter((item) => item.orientation === 'v')) {
        expect(
          layout.occupiedColumns.some((column) => segment.x1 > column.left && segment.x1 < column.right),
          `${appearance} · ${segment.edgeId}`
        ).toBe(false);
      }
    }
  });

  it('chiude ogni biforcazione: il ramo entrante finisce dove partono le braccia, sulla corsia', () => {
    for (const appearance of ['compact', 'detailed'] satisfies NodeAppearance[]) {
      const layout = geometryFor(appearance);
      expect(expectForksMeet(layout, visualTree, appearance)).toBeGreaterThan(0);
      // Cards are joined on their outer borders: trunks leave the right edge, arms reach the stripe.
      for (const placement of visualTree.placements) {
        const source = nodeById.get(placement.parentId)!;
        const target = nodeById.get(placement.childId)!;
        const anchors = cladogramAnchors(anchorBoxOf(source, layout), anchorBoxOf(target, layout));
        if (source.kind !== 'branch') {
          expect(anchors.sx, placement.id).toBe(layout.positions[source.id].x + layout.nodeWidths[source.id]);
        }
        if (target.kind !== 'branch') expect(anchors.tx, placement.id).toBe(layout.positions[target.id].x);
      }
    }
  });

  it('dipinge soltanto le colonne da classe a genere e lascia invisibile il backbone', () => {
    for (const appearance of ['compact', 'detailed'] satisfies NodeAppearance[]) {
      const layout = geometryFor(appearance);
      expect(layout.rankBands.map((band) => band.key)).toEqual([
        'classe',
        'ordine',
        'famiglia',
        'sottofamiglia',
        'tribù',
        'sottotribù',
        'genere'
      ]);
      expect(
        layout.rankBands.every((band) => {
          const column = layout.occupiedColumns.find((candidate) => candidate.key === band.key);
          return column?.visible === true && column.left === band.left && column.right === band.right;
        })
      ).toBe(true);
      const angiosperms = visualTree.nodes.find((node) => node.canonicalName === 'Angiosperme')!;
      const classColumn = layout.occupiedColumns.find((column) => column.rankKey === 'classe')!;
      expect(classColumn.nodeIds).toContain(angiosperms.id);
      expect(layout.positions[angiosperms.id].x).toBe(classColumn.left + layout.metrics.bandPadding);
      expect(
        layout.occupiedColumns
          .filter(
            (column) =>
              column.key.startsWith('backbone-') ||
              (column.rankKey && ['specie', 'sottospecie', 'cultivar'].includes(column.rankKey))
          )
          .every((column) => !column.visible)
      ).toBe(true);
    }
  });

  it('preserva il sister group Celastrales–(Oxalidales, Malpighiales)', () => {
    const idByName = new Map(
      visualTree.nodes.filter((node) => node.canonicalName).map((node) => [node.canonicalName!, node.id])
    );
    const visualParent = new Map(visualTree.placements.map((placement) => [placement.childId, placement.parentId]));
    const ancestors = (id: string) => {
      const chain = [id];
      while (visualParent.has(chain.at(-1)!)) chain.push(visualParent.get(chain.at(-1)!)!);
      return chain;
    };
    const oxalis = ancestors(idByName.get('Oxalidales')!);
    const malpighiales = new Set(ancestors(idByName.get('Malpighiales')!));
    const celastrales = new Set(ancestors(idByName.get('Celastrales')!));
    const oxalisMalpighialesLca = oxalis.find((id) => malpighiales.has(id))!;
    const celastralesOxalisLca = oxalis.find((id) => celastrales.has(id))!;
    expect(oxalisMalpighialesLca).not.toBe(celastralesOxalisLca);
    expect(nodeById.get(oxalisMalpighialesLca)?.kind).toBe('branch');
  });

  it('mantiene gli invarianti con ogni ramo compresso, ogni filtro di rango ed entrambe le apparenze', () => {
    expect(collapsibleTaxa().length).toBeGreaterThan(200);
    for (const { label, visual, layout } of sweepLayouts()) {
      expectJunctionsFork(visual, label);
      expectArmsCarryTheirStroke(visual, label);
      expect(Object.keys(layout.positions), label).toHaveLength(visual.nodes.length);
      expectRightward(layout, visual, label);
      expectForksMeet(layout, visual, label);
      for (const position of Object.values(layout.positions)) {
        expect(Number.isFinite(position.x) && Number.isFinite(position.y), label).toBe(true);
      }
    }

    const collapsed = seed.nodes.find((node) => node.canonicalName === 'Gimnosperme')!;
    const { layout: collapsedLayout } = layoutScenario({ collapsedIds: [collapsed.id], rankFilter: null }, 'compact');
    expect(collapsedLayout.positions[collapsed.id].x).toBeLessThan(
      collapsedLayout.occupiedColumns.find((column) => column.rankKey != null)!.left
    );
  });

  it('passa diritto per i nodi anonimi che un filtro di rango lascia con un solo figlio', () => {
    const parentOfOriginal = new Map(seed.placements.map((placement) => [placement.id, placement.parentId]));
    for (const rankFilter of ['genere', 'sottofamiglia']) {
      for (const appearance of ['compact', 'detailed'] satisfies NodeAppearance[]) {
        const label = `${rankFilter} · ${appearance}`;
        const { visual, layout } = layoutScenario({ collapsedIds: [], rankFilter }, appearance);
        // Not vacuous: the filter leaves anonymous nodes with one child. The
        // arm through them is an arm of the fork above them, drawn as its others.
        const through = visual.placements.filter((placement) => placement.absorbedPlacementIds?.length);
        expect(through.length, label).toBeGreaterThan(0);
        for (const arm of through) {
          const parentId = parentOfOriginal.get(arm.absorbedPlacementIds![0])!;
          // A junction of that fork, or the parent itself when the view leaves it one child.
          const from = visual.nodes.find((node) => node.id === arm.parentId)!;
          expect(from.kind === 'branch' ? from.visualPlanRef?.parentId : from.id, `${label} · ${arm.id}`).toBe(
            parentId
          );
          expect(arm.visualStroke, `${label} · ${arm.id}`).toBe(from.visualStroke);
        }
        expectJunctionsFork(visual, label);
        expectArmsCarryTheirStroke(visual, label);
        expectRightward(layout, visual, label);
        expectForksMeet(layout, visual, label);
        expectPlanar(layout, visual, label);
      }
    }
  });

  it('non disegna un nodo anonimo che la vista lascia senza figli', () => {
    // Only a restored layout can collapse one: junctions have no chevron.
    const canellales = seed.nodes.find((node) => node.canonicalName === 'Canellales')!;
    const fork = seed.placements.find((placement) => placement.childId === canellales.id)!.parentId;
    const magnoliids = seed.placements.find((placement) => placement.childId === fork)!.parentId;
    const view = visibleTree({
      nodes: seed.nodes,
      placements: seed.placements,
      collapsedIds: [fork],
      rankFilter: null
    });
    const visual = buildVisualCladogram(view.nodes, view.placements, view);
    expect(visual.nodes.map((node) => node.id)).not.toContain(fork);
    expectJunctionsFork(visual, 'compresso');
    // magnoliidi draws its one other child: the view hides the collapsed one.
    expect(describeFork(magnoliids, view.nodes, view.placements, view)).toBeNull();
    for (const appearance of ['compact', 'detailed'] satisfies NodeAppearance[]) {
      const layout = calculateCladogramGeometry({
        appearance,
        nodes: visual.nodes,
        placements: visual.placements,
        ranks: seed.ranks
      });
      expectRightward(layout, visual, appearance);
      expectForksMeet(layout, visual, appearance);
    }
  });

  it('nessuna colonna di blocchi fra una biforcazione e il figlio più vicino', () => {
    let forks = 0;
    for (const { label, visual, layout } of sweepLayouts()) {
      forks += expectForksBesideChildren(layout, visual, label);
      expectAlignedForksInOneCorridor(layout, visual, label);
    }
    // Not vacuous: more forks than layouts, however polytomies are drawn.
    expect(forks).toBeGreaterThan(sweepLayouts().length);

    // The sister pairs among the orders fork in the corridor right before the
    // ORDINE column, not next to the class or clade they hang from.
    const visualParent = new Map(visualTree.placements.map((placement) => [placement.childId, placement.parentId]));
    const forkOf = (first: string, second: string) => {
      const [a, b] = [first, second].map((name) => {
        const node = visualTree.nodes.find((candidate) => candidate.canonicalName === name)!;
        return visualParent.get(node.id)!;
      });
      expect(a, `${first}, ${second}`).toBe(b);
      return a;
    };
    const sisterForks = [
      forkOf('Araucariales', 'Cupressales'),
      forkOf('Canellales', 'Piperales'),
      forkOf('Laurales', 'Magnoliales'),
      forkOf('Dioscoreales', 'Pandanales'),
      forkOf('Commelinales', 'Zingiberales')
    ];
    for (const appearance of ['compact', 'detailed'] satisfies NodeAppearance[]) {
      const layout = geometryFor(appearance);
      const orderColumn = layout.occupiedColumns.find((column) => column.rankKey === 'ordine')!;
      for (const fork of sisterForks) {
        const corridor = layout.junctionCorridors.find((candidate) => candidate.junctionIds.includes(fork));
        expect(corridor?.right, `${appearance} · ${fork}`).toBe(orderColumn.left);
      }
    }
  });

  it('allinea i figli di una stessa diramazione: le biforcazioni non contano come livelli', () => {
    const cladeNames = ['magnoliidi', 'monocotiledoni', 'eudicotiledoni'];
    let aligned = 0;
    for (const { label, visual, layout } of sweepLayouts()) {
      expectCardsAtTheirLevel(layout, visual, label);
      // mesangiosperme's fork: its three clades share one column,
      // and every junction of its fork sits before it.
      const clades = cladeNames.map((name) => visual.nodes.find((node) => node.canonicalName === name));
      if (clades.some((clade) => !clade)) continue;
      aligned += 1;
      expect(new Set(clades.map((clade) => layout.positions[clade!.id].x)).size, label).toBe(1);
      const column = layout.occupiedColumns.find((candidate) => candidate.nodeIds.includes(clades[0]!.id))!;
      const mesangiosperms = visual.nodes.find((node) => node.canonicalName === 'mesangiosperme')!;
      const rungs = visual.nodes.filter((node) => node.visualOriginId === mesangiosperms.id);
      expect(rungs.length, label).toBeGreaterThan(0);
      for (const rung of rungs) expect(laneOf(rung, layout), `${label} · ${rung.id}`).toBeLessThan(column.left);
    }
    expect(aligned).toBeGreaterThan(300);

    // In the full tree those junctions take consecutive lanes of one corridor.
    for (const appearance of ['compact', 'detailed'] satisfies NodeAppearance[]) {
      const layout = geometryFor(appearance);
      const mesangiosperms = visualTree.nodes.find((node) => node.canonicalName === 'mesangiosperme')!;
      const lanes = visualTree.nodes
        .filter((node) => node.visualOriginId === mesangiosperms.id)
        .map((node) => laneOf(node, layout))
        .sort((a, b) => a - b);
      expect(lanes.length, appearance).toBeGreaterThan(0);
      for (let index = 1; index < lanes.length; index += 1) {
        expect(lanes[index] - lanes[index - 1], appearance).toBeCloseTo(layout.metrics.corridorLanePitch, 6);
      }
    }
  });

  it('tiene in un solo corridoio ogni scala di figli allineati, anche con catene di cladi senza rango', () => {
    for (const length of [3, 8]) {
      const { nodes, placements } = withUnrankedChain(length);
      const visual = buildVisualCladogram(nodes, placements);
      for (const appearance of ['compact', 'detailed'] satisfies NodeAppearance[]) {
        const label = `${length} cladi · ${appearance}`;
        const layout = calculateCladogramGeometry({
          appearance,
          nodes: visual.nodes,
          placements: visual.placements,
          ranks: seed.ranks
        });
        // The chain adds its columns before FAMIGLIA to every row, but the
        // forks of unrelated orders stay whole in the corridor before it.
        const checked = expectAlignedForksInOneCorridor(layout, visual, label);
        expect(checked, label).toEqual(expect.arrayContaining(['Asparagales', 'Cupressales', 'Ericales', 'Rosales']));
        expectForksBesideChildren(layout, visual, label);
        expectCardsAtTheirLevel(layout, visual, label);
        expectRightward(layout, visual, label);
        expectForksMeet(layout, visual, label);
      }
    }
  });

  it('tiene un clade compresso sotto Angiosperme fra CLASSE e ORDINE, alla stessa x', () => {
    const magnoliids = seed.nodes.find((node) => node.canonicalName === 'magnoliidi')!;
    for (const appearance of ['compact', 'detailed'] satisfies NodeAppearance[]) {
      const expanded = layoutScenario({ collapsedIds: [], rankFilter: null }, appearance).layout;
      const { layout, visual } = layoutScenario({ collapsedIds: [magnoliids.id], rankFilter: null }, appearance);
      const x = layout.positions[magnoliids.id].x;
      const classColumn = layout.occupiedColumns.find((column) => column.rankKey === 'classe')!;
      const orderColumn = layout.occupiedColumns.find((column) => column.rankKey === 'ordine')!;
      expect(x, appearance).toBeGreaterThan(classColumn.right);
      expect(x + layout.nodeWidths[magnoliids.id], appearance).toBeLessThan(orderColumn.left);
      expect(x, appearance).toBe(expanded.positions[magnoliids.id].x);
      expectRightward(layout, visual, appearance);
      expectForksMeet(layout, visual, appearance);
    }
  });

  it('disegna il filtro CLADE senza spostare le braccia a sinistra di Angiosperme', () => {
    for (const appearance of ['compact', 'detailed'] satisfies NodeAppearance[]) {
      const { layout, visual } = layoutScenario({ collapsedIds: [], rankFilter: 'clade' }, appearance);
      expect(visual.nodes.some((node) => node.canonicalName === 'magnoliidi')).toBe(true);
      expectRightward(layout, visual, appearance);
      expectForksMeet(layout, visual, appearance);
    }
  });

  it('colloca un taxon senza rango sotto una cultivar nella regione dopo l’ultima colonna', () => {
    const cultivar = seed.nodes.find((node) => node.canonicalName === 'cv. Vialone Nano')!;
    const leaves: ScientificNode[] = ['Clone A', 'Clone B'].map((name, index) => ({
      ...cultivar,
      id: `synthetic-leaf-${index}`,
      kind: 'taxon',
      rank: 'no rank',
      canonicalName: name
    }));
    const placements: Placement[] = [
      ...activePlacements(seed.placements),
      ...leaves.map((leaf, index) => ({
        id: `synthetic-placement-${index}`,
        childId: leaf.id,
        parentId: cultivar.id,
        order: index,
        status: 'active' as const,
        sourceIds: [],
        createdAt: cultivar.createdAt
      }))
    ];
    const visual = buildVisualCladogram([...seed.nodes, ...leaves], placements);
    for (const appearance of ['compact', 'detailed'] satisfies NodeAppearance[]) {
      const layout = calculateCladogramGeometry({
        appearance,
        nodes: visual.nodes,
        placements: visual.placements,
        ranks: seed.ranks
      });
      const cultivarColumn = layout.occupiedColumns.find((column) => column.rankKey === 'cultivar')!;
      const trailingCorridor = layout.junctionCorridors.find(
        (corridor) => corridor.beforeRankKey === TRAILING_RANK_KEY
      );
      expect(trailingCorridor?.left, appearance).toBeGreaterThanOrEqual(cultivarColumn.right);
      const leafColumn = layout.occupiedColumns.find((column) => column.nodeIds.includes(leaves[0].id))!;
      expect(leafColumn.nodeIds, appearance).toEqual(leaves.map((leaf) => leaf.id));
      expect(leafColumn.visible, appearance).toBe(false);
      expect(leafColumn.left, appearance).toBeGreaterThan(trailingCorridor!.right - 0.01);
      expect(layout.rankBands.map((band) => band.key)).not.toContain(TRAILING_RANK_KEY);
      expectRightward(layout, visual, appearance);
      expectForksMeet(layout, visual, appearance);
    }
  });

  it('mette un taxon aggiunto nella colonna del suo rango, anche se scritto come nella fonte', () => {
    const larix = seed.nodes.find((node) => node.canonicalName === 'Larix')!;
    const larch = seed.nodes.find((node) => node.canonicalName === 'Larix decidua')!;
    // As addResolvedTaxon stores them, and as older additions stored them
    // before normalisation: the solver must read both the same way.
    const added: Array<[ScientificNode, string]> = [
      [
        { ...larch, id: 'aggiunto-specie', canonicalName: 'Larix kaempferi', rank: normalizeRank('SPECIES').rank },
        larix.id
      ],
      [{ ...larch, id: 'aggiunto-species', canonicalName: 'Larix gmelinii', rank: 'species' }, larix.id],
      [{ ...larch, id: 'aggiunta-varieta', canonicalName: 'Larix decidua var. polonica', rank: 'variety' }, larch.id]
    ];
    const placements: Placement[] = [
      ...activePlacements(seed.placements),
      ...added.map(([node, parentId], index) => ({
        id: `aggiunta-${index}`,
        childId: node.id,
        parentId,
        order: index + 1,
        status: 'active' as const,
        sourceIds: [],
        createdAt: node.createdAt
      }))
    ];
    const visual = buildVisualCladogram([...seed.nodes, ...added.map(([node]) => node)], placements);
    for (const appearance of ['compact', 'detailed'] satisfies NodeAppearance[]) {
      const layout = calculateCladogramGeometry({
        appearance,
        nodes: visual.nodes,
        placements: visual.placements,
        ranks: seed.ranks
      });
      const speciesColumn = layout.occupiedColumns.find((column) => column.rankKey === 'specie')!;
      expect(speciesColumn.nodeIds, appearance).toEqual(
        expect.arrayContaining([larch.id, 'aggiunto-specie', 'aggiunto-species'])
      );
      expect(layout.positions['aggiunto-specie'].x, appearance).toBe(layout.positions[larch.id].x);
      expect(layout.positions['aggiunto-species'].x, appearance).toBe(layout.positions[larch.id].x);
      const subspeciesColumn = layout.occupiedColumns.find((column) => column.rankKey === 'sottospecie')!;
      expect(subspeciesColumn.nodeIds, appearance).toContain('aggiunta-varieta');
      // No unranked column is inserted for them.
      const backboneCount = (columns: CladogramGeometry['occupiedColumns']) =>
        columns.filter((column) => column.key.startsWith('backbone-')).length;
      expect(backboneCount(layout.occupiedColumns), appearance).toBe(
        backboneCount(geometryFor(appearance).occupiedColumns)
      );
      expectRightward(layout, visual, appearance);
      expectForksMeet(layout, visual, appearance);
    }
  });

  it('passa diritto per un nodo anonimo che uno spostamento lascia con un solo figlio', () => {
    const idOf = (name: string) => seed.nodes.find((node) => node.canonicalName === name)!.id;
    const parentPlacementOf = (id: string) => seed.placements.find((placement) => placement.childId === id)!;
    // Nymphaeales leaves the fork it shares with the rest of the angiosperms but Amborellales.
    const fork = parentPlacementOf(idOf('Nymphaeales')).parentId;
    const into = parentPlacementOf(fork);
    const [out] = seed.placements.filter(
      (placement) => placement.parentId === fork && placement.childId !== idOf('Nymphaeales')
    );
    const visual = buildVisualCladogram(seed.nodes, activePlacements(withMoves({ Nymphaeales: 'mesangiosperme' })));
    expect(visual.nodes.map((node) => node.id)).not.toContain(fork);
    const arm = visual.placements.find((placement) => placement.childId === out.childId)!;
    expect(arm).toMatchObject({
      id: out.id,
      originalPlacementId: out.id,
      absorbedPlacementIds: [into.id],
      status: 'active'
    });
    // It takes the place of the arm into the fork, in Angiosperme's fork. Its
    // children are not those Open Tree verified any more: a plain, unverified fork.
    const before = visualTree.placements.find((placement) => placement.id === into.id)!;
    expect(arm.parentId).toBe(before.parentId);
    expect(visual.nodes.find((node) => node.id === arm.parentId)).toMatchObject({
      visualStatus: 'unverified',
      visualStroke: 'solid',
      visualShape: 'fork'
    });
    expect(arm.visualStroke).toBe('solid');
    for (const appearance of ['compact', 'detailed'] satisfies NodeAppearance[]) {
      const layout = calculateCladogramGeometry({
        appearance,
        nodes: visual.nodes,
        placements: visual.placements,
        ranks: seed.ranks
      });
      expectJunctionsFork(visual, appearance);
      expectRightward(layout, visual, appearance);
      expectForksMeet(layout, visual, appearance);
      expectPlanar(layout, visual, appearance);
    }

    // Moved on its own, Canellales leaves Piperales alone in their fork. Both
    // reach magnoliidi's fork, now an unverified rake, drawn the same way.
    const single = buildVisualCladogram(seed.nodes, activePlacements(withMoves({ Canellales: 'magnoliidi' })));
    const armInto = (name: string) => single.placements.find((placement) => placement.childId === idOf(name))!;
    for (const name of ['Canellales', 'Piperales']) {
      expect(armInto(name), name).toMatchObject({
        visualStroke: 'solid',
        parentId: `visual-split:${idOf('magnoliidi')}:root`
      });
    }
    expect(single.nodes.find((node) => node.id === armInto('Canellales').parentId)).toMatchObject({
      visualStatus: 'unverified',
      visualShape: 'rake'
    });
    expect(armInto('Canellales').status).toBe('local_override');
    expect(armInto('Piperales').status).toBe('active');
    expectJunctionsFork(single, 'Canellales');
  });

  it('disegna una biforcazione anonima svuotata da due spostamenti come se non ci fosse mai stata', () => {
    const magnoliids = seed.nodes.find((node) => node.canonicalName === 'magnoliidi')!;
    const canellales = seed.nodes.find((node) => node.canonicalName === 'Canellales')!;
    const emptied = seed.placements.find((placement) => placement.childId === canellales.id)!.parentId;
    const placements = withMoves({ Canellales: 'magnoliidi', Piperales: 'magnoliidi' });
    const withoutFork = {
      nodes: seed.nodes.filter((node) => node.id !== emptied),
      placements: placements.filter((placement) => placement.childId !== emptied)
    };
    // In every view, including those that hide the fork, whose children must not count as hidden.
    for (const rankFilter of [null, ...seed.ranks.map((rank) => rank.key)]) {
      const label = rankFilter ?? 'tutti';
      const view = visibleTree({ nodes: seed.nodes, placements, collapsedIds: [], rankFilter });
      const clean = visibleTree({ ...withoutFork, collapsedIds: [], rankFilter });
      expect(buildVisualCladogram(view.nodes, view.placements, view), label).toEqual(
        buildVisualCladogram(clean.nodes, clean.placements, clean)
      );
      expect(describeFork(magnoliids.id, view.nodes, view.placements, view), label).toEqual(
        describeFork(magnoliids.id, clean.nodes, clean.placements, clean)
      );
    }
    expect(describeFork(magnoliids.id, seed.nodes, activePlacements(placements))).toMatchObject({
      childCount: 3,
      hiddenChildCount: 0,
      root: { status: 'unverified', stroke: 'solid', shape: 'rake' }
    });

    const visual = buildVisualCladogram(seed.nodes, activePlacements(placements));
    expect(visual.nodes.map((node) => node.id)).not.toContain(emptied);
    for (const appearance of ['compact', 'detailed'] satisfies NodeAppearance[]) {
      const layout = calculateCladogramGeometry({
        appearance,
        nodes: visual.nodes,
        placements: visual.placements,
        ranks: seed.ranks
      });
      expect(Object.keys(layout.positions)).toHaveLength(visual.nodes.length);
      expectJunctionsFork(visual, appearance);
      expectRightward(layout, visual, appearance);
      expectForksMeet(layout, visual, appearance);
    }
  });
});

describe('diramazioni descritte', () => {
  const idOf = (name: string) => seed.nodes.find((node) => node.canonicalName === name)!.id;
  const fork = (id: string) => describeFork(id, seed.nodes, seed.placements);
  const shape = (junction: DrawnJunction) => ({ id: junction.id, status: junction.status, stroke: junction.stroke });

  it('descrive la diramazione con il piano di Open Tree', () => {
    const gymnosperms = fork(idOf('Gimnosperme'))!;
    expect(gymnosperms).toMatchObject({ childCount: 4, hiddenChildCount: 0, coverage: 'complete' });
    expect(forkJunctions(gymnosperms.root).map(shape)).toEqual([
      { id: 'root', status: 'given', stroke: 'solid' },
      { id: 'j7570fdcf', status: 'supported', stroke: 'solid' },
      { id: 'ja5be5cd7', status: 'supported', stroke: 'solid' }
    ]);
    // An anonymous clade is its own root: Open Tree's verdict on the clade.
    expect(shape(fork('legacy-0357')!.root)).toEqual({ id: 'root', status: 'contradicted', stroke: 'dashed' });
    expect(fork(idOf('Crassula'))!.root).toMatchObject({ shape: 'rake', status: 'given' });
    // No fork: a single child, or none.
    expect(fork(idOf('Pinales'))).toBeNull();
    expect(fork(idOf('Larix decidua'))).toBeNull();
  });

  it('dice ciò che il canvas disegna, con ogni filtro di rango, ogni ramo compresso e dopo gli spostamenti', () => {
    const moves = withMoves({ Nymphaeales: 'mesangiosperme', Canellales: 'magnoliidi' });
    const views: Array<{ collapsedIds: string[]; rankFilter: string | null; placements?: Placement[] }> = [
      { collapsedIds: [], rankFilter: null },
      ...seed.ranks.map((rank) => ({ collapsedIds: [], rankFilter: rank.key })),
      { collapsedIds: [idOf('Pinopsida'), idOf('Ericales')], rankFilter: null },
      { collapsedIds: [], rankFilter: null, placements: moves },
      { collapsedIds: [], rankFilter: 'genere', placements: moves }
    ];
    let forks = 0;
    for (const view of views) {
      const visible = visibleTree({ nodes: seed.nodes, placements: seed.placements, ...view });
      const drawn = buildVisualCladogram(visible.nodes, visible.placements, visible);
      for (const parentId of new Set(visible.allActivePlacements.map((placement) => placement.parentId))) {
        const described = describeFork(parentId, visible.nodes, visible.placements, visible);
        // The junctions drawn for the parent's fork, whatever anonymous nodes its arms pass through.
        const junctions = drawn.nodes.filter((node) => node.visualPlanRef?.parentId === parentId);
        const label = `${view.placements ? 'spostamenti · ' : ''}${view.rankFilter ?? 'tutti'} · ${parentId}`;
        if (!junctions.length) {
          expect(described, label).toBeNull();
          continue;
        }
        forks += 1;
        const arms = drawn.placements.filter((placement) => junctions.some((node) => node.id === placement.parentId));
        expect(described?.childCount, label).toBe(arms.length - junctions.length + 1);
        const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id);
        expect(
          junctions
            .map((node) => ({
              id: node.visualPlanRef!.junctionId,
              status: node.visualStatus,
              stroke: node.visualStroke,
              shape: node.visualShape
            }))
            .sort(byId),
          label
        ).toEqual(
          forkJunctions(described!.root)
            .map(({ id, status, stroke, shape }) => ({ id, status, stroke, shape }))
            .sort(byId)
        );
        // A child Open Tree nests in a sibling does not dash its junction, whatever junctions the view merged, when a
        // few taxa that move explain it: a given or supported grouping stays solid (the arm of each taxon that moves
        // is the uncertain one). When none do (`arms_mixed`), the split itself is dashed.
        const plan = BRANCH_SUPPORT.parents[parentId];
        for (const junction of forkJunctions(described!.root)) {
          if (!junction.nestedMembers.length || !['given', 'supported'].includes(junction.status)) continue;
          const planned = plan && planJunctions(plan.root).find((item) => item.id === junction.armsFrom);
          const mixed = planned?.reasons.includes('arms_mixed') ?? false;
          expect(junction.stroke, `${label} · ${junction.id}`).toBe(mixed ? 'dashed' : 'solid');
        }
      }
    }
    expect(forks).toBeGreaterThan(80);
  });

  it('conta i figli che la vista lascia fuori, e pota il piano senza abbandonarlo', () => {
    const solanum = idOf('Solanum');
    const allActivePlacements = activePlacements(seed.placements);
    const shown = allActivePlacements.filter((placement) => placement.parentId === solanum).slice(0, 2);
    const ids = new Set([solanum, ...shown.map((placement) => placement.childId)]);
    const filtered = describeFork(
      solanum,
      seed.nodes.filter((node) => ids.has(node.id)),
      shown,
      { allActivePlacements }
    );
    expect(filtered).toMatchObject({ childCount: 2, hiddenChildCount: 1 });
    // The pair Open Tree supports takes the parent's own fork.
    expect(forkJunctions(filtered!.root).map(shape)).toEqual([{ id: 'root', status: 'given', stroke: 'solid' }]);
    // The Inspector counts them as the card's '+N' does, with a fork below or not.
    const loneNodes = seed.nodes.filter((node) => node.id === solanum || node.id === shown[0].childId);
    const lone = describeBranches(solanum, loneNodes, shown.slice(0, 1), { allActivePlacements });
    expect(describeFork(solanum, loneNodes, shown.slice(0, 1), { allActivePlacements })).toBeNull();
    expect(lone.hiddenChildCount).toBe(2);
    // Branches: the hidden children the card would branch to, through the anonymous clades they hang from; not the
    // taxa below them, which only the collapsed wedge counts.
    expect(filteredBranchesLine(2)).toBe('2\u00a0rami nascosti dai filtri');
    expect(filteredBranchesLine(1)).toBe('1\u00a0ramo nascosto dai filtri');
  });

  it('trova la giunzione che il canvas disegna sopra ogni taxon, in ogni vista', () => {
    const moves = withMoves({ Nymphaeales: 'mesangiosperme', Canellales: 'magnoliidi' });
    const views: Array<{ rankFilter: string | null; placements?: Placement[] }> = [
      { rankFilter: null },
      { rankFilter: 'ordine' },
      { rankFilter: 'famiglia' },
      { rankFilter: 'genere' },
      { rankFilter: null, placements: moves }
    ];
    let arms = 0;
    for (const view of views) {
      const visible = visibleTree({
        nodes: seed.nodes,
        placements: view.placements ?? seed.placements,
        collapsedIds: [],
        rankFilter: view.rankFilter
      });
      const drawn = buildVisualCladogram(visible.nodes, visible.placements, visible);
      const junctionById = new Map(drawn.nodes.filter((node) => node.visualPlanRef).map((node) => [node.id, node]));
      const label = `${view.placements ? 'spostamenti · ' : ''}${view.rankFilter ?? 'tutti'}`;
      for (const placement of drawn.placements) {
        const junction = junctionById.get(placement.parentId);
        const above = describeBranches(placement.childId, visible.nodes, visible.placements, visible).above;
        if (!junction) {
          // A trunk, or a lone child's branch: no grouping above the child.
          if (!placement.childId.startsWith('visual-split:'))
            expect(above, `${label} · ${placement.childId}`).toBeNull();
          continue;
        }
        if (placement.childId.startsWith('visual-split:')) continue;
        arms += 1;
        expect(
          above && { parentId: above.parentId, junctionId: above.junction.id, status: above.junction.status },
          `${label} · ${placement.childId}`
        ).toEqual({ ...junction.visualPlanRef, status: junction.visualStatus });
      }
    }
    expect(arms).toBeGreaterThan(500);
  });

  it('segue un braccio attraverso lo snodo anonimo che la vista lascia con un solo figlio', () => {
    const austrobaileyales = idOf('Austrobaileyales');
    const allActivePlacements = activePlacements(seed.placements);
    const view = {
      nodes: seed.nodes.filter((node) => node.id !== austrobaileyales),
      placements: allActivePlacements.filter((placement) => placement.childId !== austrobaileyales)
    };
    const { above } = describeBranches(idOf('mesangiosperme'), view.nodes, view.placements, {
      allActivePlacements,
      allNodes: seed.nodes
    });
    // mesangiosperme is drawn as the anonymous clade's arm, beside Nymphaeales.
    expect(above).toMatchObject({
      parentId: 'legacy-0035',
      armId: 'legacy-0037',
      junction: { id: 'root', status: 'contested', stroke: 'solid' },
      planned: { id: 'root', status: 'contested' }
    });
    expect(above!.plan!.parentId).toBe('legacy-0035');
  });

  it('dice quanti taxa nasconde un ramo compresso, che non ha diramazione', () => {
    const pinaceae = idOf('Pinaceae');
    const view = visibleTree({
      nodes: seed.nodes,
      placements: seed.placements,
      collapsedIds: [pinaceae],
      rankFilter: null
    });
    expect(describeFork(pinaceae, view.nodes, view.placements, view)).toBeNull();
    // The count keeps its noun with a no-break space.
    expect(collapsedBranchLine(2)).toBe('Ramo compresso · 2\u00a0taxa nascosti');
    expect(collapsedBranchLine(1)).toBe('Ramo compresso · 1\u00a0taxon nascosto');
  });
});

describe('larghezza stimata delle schede', () => {
  it('lascia al titolo compatto più spazio del testo disegnato', () => {
    // Title widths rendered by Chromium and WebKit on macOS (system-ui, 600, 10.5 px;
    // the engines agree within 0.02 px): the seed names with the least room to
    // spare, and the subspecies that used to end in an ellipsis.
    const rendered: Array<[string, number]> = [
      ['Cucurbita maxima subsp. maxima', 188.11],
      ['Chlorophytum comosum', 135.76],
      ['Epipremnum aureum', 118.22],
      ['Cinnamomum verum', 116.47],
      ['Solanum melongena', 112.67]
    ];
    // Stripe, border and padding around the compact title (see canvas.css).
    const chrome = 3 + 1 + 10 + 26;
    for (const [name, textWidth] of rendered) {
      // At least 2 px to spare, for fonts that set a little wider.
      expect(estimateCanonicalNameCardWidth(name, 'compact') - chrome, name).toBeGreaterThanOrEqual(textWidth + 2);
    }
  });
});

describe('errori del layout', () => {
  const byName = (name: string) => seed.nodes.find((node) => node.canonicalName === name)!;
  const failure = (visual: VisualCladogram) => {
    try {
      calculateCladogramGeometry({
        appearance: 'compact',
        nodes: visual.nodes,
        placements: visual.placements,
        ranks: seed.ranks
      });
    } catch (error) {
      expect(error).toBeInstanceOf(CladogramLayoutError);
      return (error as CladogramLayoutError).issue;
    }
    throw new Error('Il layout doveva fallire');
  };
  const reparent = (childName: string, parentName: string, status: Placement['status'] = 'active') => {
    const child = byName(childName);
    return seed.placements.map((placement) =>
      placement.childId === child.id ? { ...placement, parentId: byName(parentName).id, status } : placement
    );
  };

  it('nomina il taxon con due genitori attivi', () => {
    const larch = byName('Larix decidua');
    const placement = seed.placements.find((candidate) => candidate.childId === larch.id)!;
    const visual = buildVisualCladogram(seed.nodes, [
      ...seed.placements,
      { ...placement, id: 'second-parent', parentId: byName('Ginkgo').id }
    ]);
    const issue = failure(visual);
    expect(issue).toMatchObject({ code: 'multiple-parents', childId: larch.id });
    expect(describeLayoutIssue(issue, visual)).toBe(
      'Impossibile disegnare Larix decidua: ha più di un genitore attivo.'
    );
  });

  it('rifiuta un ciclo invece di lasciare i nodi senza posizione', () => {
    const visual = buildVisualCladogram(seed.nodes, reparent('Pinaceae', 'Larix decidua'));
    const issue = failure(visual);
    expect(issue.code).toBe('unreachable');
    expect(issue.nodeIds).toEqual(
      expect.arrayContaining(['Pinaceae', 'Larix', 'Larix decidua'].map((name) => byName(name).id))
    );
    const description = describeLayoutIssue(issue, visual);
    expect(description).toMatch(/^Nodi non collegati alla radice: .*Pinaceae/);
    expect(description).not.toMatch(/legacy-|visual-/);
  });

  it('descrive un ramo che non procede verso destra con i nomi dei taxa', () => {
    const visual = buildVisualCladogram(
      seed.nodes,
      activePlacements(reparent('Gimnosperme', 'Monstera', 'local_override'))
    );
    const issue = failure(visual);
    expect(issue.code).toBe('not-rightward');
    expect(describeLayoutIssue(issue, visual)).toMatch(/^Impossibile disegnare il ramo [^→]+ → [^→]+\.$/);
    expect(describeLayoutIssue(issue, visual)).not.toMatch(/legacy-|visual-/);

    // Junctions resolve to the node they expand, anonymous nodes to their named ancestor.
    const angiosperms = byName('Angiosperme');
    expect(
      describeLayoutIssue(
        {
          code: 'not-rightward',
          message: '',
          parentId: angiosperms.id,
          childId: `visual-split:${angiosperms.id}:root`
        },
        visualTree
      )
    ).toBe('Impossibile disegnare la diramazione di Angiosperme.');
    expect(
      describeLayoutIssue(
        {
          code: 'not-rightward',
          message: '',
          parentId: angiosperms.id,
          childId: `visual-split:${angiosperms.id}:root`,
          descendantId: byName('magnoliidi').id
        },
        visualTree
      )
    ).toBe('Impossibile disegnare il ramo Angiosperme → magnoliidi.');
    const canellales = byName('Canellales');
    const anonymousParent = seed.placements.find((placement) => placement.childId === canellales.id)!.parentId;
    expect(
      describeLayoutIssue(
        { code: 'not-rightward', message: '', parentId: anonymousParent, childId: canellales.id },
        visualTree
      )
    ).toBe('Impossibile disegnare il ramo uno snodo anonimo sotto magnoliidi → Canellales.');
  });

  it('prova il Poster senza disegnarlo', () => {
    expect(posterLayoutIssue(seed.nodes, activePlacements(seed.placements), seed.ranks)).toBeNull();
    const issue = posterLayoutIssue(
      seed.nodes,
      activePlacements(reparent('Gimnosperme', 'Monstera', 'local_override')),
      seed.ranks
    );
    expect(issue?.code).toBe('not-rightward');
    expect(issue?.description).toMatch(/^Impossibile disegnare il ramo/);
  });
});

function layoutScenario(
  scenario: { collapsedIds: string[]; rankFilter: string | null },
  appearance: NodeAppearance
): { visual: VisualCladogram; layout: CladogramGeometry } {
  const visible = visibleNodeIds({ nodes: seed.nodes, placements: seed.placements, ...scenario });
  const visual = buildVisualCladogram(
    seed.nodes.filter((node) => visible.has(node.id)),
    activePlacements(seed.placements).filter(
      (placement) => visible.has(placement.parentId) && visible.has(placement.childId)
    ),
    { allActivePlacements: activePlacements(seed.placements), allNodes: seed.nodes }
  );
  const layout = calculateCladogramGeometry({
    appearance,
    nodes: visual.nodes,
    placements: visual.placements,
    ranks: seed.ranks
  });
  return { visual, layout };
}

let sweep: Array<{ label: string; visual: VisualCladogram; layout: CladogramGeometry }> | undefined;

/** The seed taxa with children, which the sweep collapses one at a time. */
function collapsibleTaxa() {
  const { children } = buildRelations(activePlacements(seed.placements));
  return seed.nodes.filter((node) => node.kind !== 'branch' && children.has(node.id));
}

/** Every collapsible taxon collapsed on its own, and every rank filter, in both appearances. */
function sweepLayouts() {
  if (sweep) return sweep;
  const scenarios: Array<{ collapsedIds: string[]; rankFilter: string | null }> = [
    { collapsedIds: [], rankFilter: null },
    ...collapsibleTaxa().map((node) => ({ collapsedIds: [node.id], rankFilter: null })),
    ...seed.ranks.map((rank) => ({ collapsedIds: [], rankFilter: rank.key }))
  ];
  sweep = scenarios.flatMap((scenario) =>
    (['compact', 'detailed'] satisfies NodeAppearance[]).map((appearance) => ({
      label: `${appearance} · ${JSON.stringify(scenario)}`,
      ...layoutScenario(scenario, appearance)
    }))
  );
  return sweep;
}

/**
 * The seed's placements after moving each named taxon under a named parent, as
 * `applyPlacementProposal` records a move: the placement it had is replaced, and
 * a local override puts it after its new siblings.
 */
function withMoves(moves: Record<string, string>): Placement[] {
  const idOf = (name: string) => seed.nodes.find((node) => node.canonicalName === name)!.id;
  let placements: Placement[] = seed.placements;
  for (const [childName, parentName] of Object.entries(moves)) {
    const parentId = idOf(parentName);
    const current = activePlacements(placements).find((placement) => placement.childId === idOf(childName))!;
    placements = [
      ...placements.map((placement): Placement =>
        placement === current ? { ...placement, status: 'replaced' } : placement
      ),
      {
        ...current,
        id: `spostamento-${current.id}`,
        parentId,
        order: nextChildOrder(placements, parentId),
        status: 'local_override'
      }
    ];
  }
  return placements;
}

/**
 * The seed with `length` unranked clades between Pinales and Pinaceae, as a
 * lineage imported from a source can bring them.
 */
function withUnrankedChain(length: number): { nodes: ScientificNode[]; placements: Placement[] } {
  const pinales = seed.nodes.find((node) => node.canonicalName === 'Pinales')!;
  const pinaceae = seed.nodes.find((node) => node.canonicalName === 'Pinaceae')!;
  const clades: ScientificNode[] = Array.from({ length }, (_, index) => ({
    ...pinales,
    id: `catena-${index}`,
    kind: 'clade',
    rank: 'clade',
    canonicalName: `Cladus${index}idae`
  }));
  const placements: Placement[] = [
    ...activePlacements(seed.placements).map((placement) =>
      placement.childId === pinaceae.id ? { ...placement, parentId: clades.at(-1)!.id } : placement
    ),
    ...clades.map((clade, index) => ({
      id: `catena-collocazione-${index}`,
      childId: clade.id,
      parentId: index ? clades[index - 1].id : pinales.id,
      order: 0,
      status: 'active' as const,
      sourceIds: [],
      createdAt: pinales.createdAt
    }))
  ];
  return { nodes: [...seed.nodes, ...clades], placements };
}

/** The x of a junction's lane, where its incoming branch ends and its arms start. */
function laneOf(node: ScientificNode, layout: CladogramGeometry) {
  return layout.positions[node.id].x + cladogramNodeWidth(node, layout.metrics, layout.nodeWidths);
}

/**
 * Every fork is drawn next to its children: no column of cards lies between a
 * junction's lane and its nearest child. Returns the number of forks checked.
 */
function expectForksBesideChildren(layout: CladogramGeometry, visual: VisualCladogram, label: string): number {
  const childXs = new Map<string, number[]>();
  for (const placement of visual.placements) {
    childXs.set(placement.parentId, [
      ...(childXs.get(placement.parentId) ?? []),
      layout.positions[placement.childId].x
    ]);
  }
  let forks = 0;
  for (const junction of visual.nodes.filter((node) => node.kind === 'branch')) {
    const xs = childXs.get(junction.id);
    if (!xs) continue;
    const lane = laneOf(junction, layout);
    const nearest = Math.min(...xs);
    const between = layout.occupiedColumns.filter((column) => column.left > lane && column.right < nearest);
    expect(
      between.map((column) => column.key),
      `${label} · ${junction.id}`
    ).toEqual([]);
    forks += 1;
  }
  return forks;
}

/**
 * The junctions that draw one taxon's fork share a corridor when all of its
 * children are aligned, whatever else widens the tree. Returns the forks checked.
 */
function expectAlignedForksInOneCorridor(layout: CladogramGeometry, visual: VisualCladogram, label: string): string[] {
  const visualNodeById = new Map(visual.nodes.map((node) => [node.id, node]));
  const aligned = createAlignedIndex(seed.ranks);
  const corridorOf = new Map(
    layout.junctionCorridors.flatMap((corridor) => corridor.junctionIds.map((id) => [id, corridor.id] as const))
  );
  const forks = new Map<string, Set<string>>();
  for (const node of visual.nodes) {
    if (node.kind !== 'branch') continue;
    const origin = node.visualOriginId ?? node.id;
    forks.set(origin, (forks.get(origin) ?? new Set<string>()).add(node.id));
  }
  const checked: string[] = [];
  for (const [origin, junctionIds] of forks) {
    const children = visual.placements
      .filter((placement) => junctionIds.has(placement.parentId) && !junctionIds.has(placement.childId))
      .map((placement) => visualNodeById.get(placement.childId)!);
    if (!children.length || children.some((child) => aligned(child) == null)) continue;
    const name = visualNodeById.get(origin)?.canonicalName ?? origin;
    expect(new Set([...junctionIds].map((id) => corridorOf.get(id))).size, `${label} · ${name}`).toBe(1);
    checked.push(name);
  }
  return checked;
}

/**
 * Junctions draw forks, not levels of nesting, whether they are drawn for a
 * polytomy or stand for an anonymous clade: an unranked card sits in the
 * backbone column of its level, the number of unranked cards above it in the
 * region before its rank column. Siblings and cousins of one level line up.
 */
function expectCardsAtTheirLevel(layout: CladogramGeometry, visual: VisualCladogram, label: string) {
  const visualNodeById = new Map(visual.nodes.map((node) => [node.id, node]));
  const visualParent = new Map(visual.placements.map((placement) => [placement.childId, placement.parentId]));
  const aligned = createAlignedIndex(seed.ranks);
  // A backbone column's index sits half a rank before the column it leads to.
  const regionOf = new Map(
    layout.occupiedColumns.flatMap((column) => column.nodeIds.map((id) => [id, column.index] as const))
  );
  const xsByLevel = new Map<number, Map<number, Set<number>>>();
  for (const node of visual.nodes) {
    if (node.kind === 'branch' || aligned(node) != null) continue;
    const region = regionOf.get(node.id)!;
    let level = 0;
    for (let id = visualParent.get(node.id); id; id = visualParent.get(id)) {
      const ancestor = visualNodeById.get(id)!;
      if (ancestor.kind === 'branch') continue;
      if (aligned(ancestor) != null || regionOf.get(id) !== region) break;
      level += 1;
    }
    const levels = xsByLevel.get(region) ?? new Map<number, Set<number>>();
    levels.set(level, (levels.get(level) ?? new Set<number>()).add(layout.positions[node.id].x));
    xsByLevel.set(region, levels);
  }
  for (const [region, levels] of xsByLevel) {
    const before = `prima di ${seed.ranks.find((rank) => rank.index === region + 0.5)?.key ?? TRAILING_RANK_KEY}`;
    const columns = [...levels].sort(([a], [b]) => a - b);
    for (const [level, xs] of columns) expect(xs.size, `${label} · ${before} · livello ${level}`).toBe(1);
    for (let index = 1; index < columns.length; index += 1) {
      expect([...columns[index][1]][0], `${label} · ${before}`).toBeGreaterThan([...columns[index - 1][1]][0]);
    }
  }
}

/** No two branches that share no node cross or run over each other. */
function expectPlanar(layout: CladogramGeometry, visual: VisualCladogram, label: string) {
  const segments = edgeSegments(layout, visual);
  for (let first = 0; first < segments.length; first += 1) {
    for (let second = first + 1; second < segments.length; second += 1) {
      const a = segments[first];
      const b = segments[second];
      if (a.edgeId === b.edgeId) continue;
      const adjacent =
        a.sourceId === b.sourceId ||
        a.sourceId === b.targetId ||
        a.targetId === b.sourceId ||
        a.targetId === b.targetId;
      if (adjacent) continue;
      let intersects = false;
      if (a.orientation === b.orientation) {
        if (a.orientation === 'h' && Math.abs(a.y1 - b.y1) < 0.01) {
          intersects = intervalsOverlap(a.x1, a.x2, b.x1, b.x2);
        } else if (a.orientation === 'v' && Math.abs(a.x1 - b.x1) < 0.01) {
          intersects = intervalsOverlap(a.y1, a.y2, b.y1, b.y2);
        }
      } else {
        const horizontal = a.orientation === 'h' ? a : b;
        const vertical = a.orientation === 'v' ? a : b;
        intersects =
          vertical.x1 > Math.min(horizontal.x1, horizontal.x2) + 0.01 &&
          vertical.x1 < Math.max(horizontal.x1, horizontal.x2) - 0.01 &&
          horizontal.y1 > Math.min(vertical.y1, vertical.y2) + 0.01 &&
          horizontal.y1 < Math.max(vertical.y1, vertical.y2) - 0.01;
      }
      expect(intersects, `${label} · ${a.edgeId} incrocia ${b.edgeId}`).toBe(false);
    }
  }
}

/**
 * Every junction forks: no junction is left with one arm or none, whether it is
 * a display junction or an anonymous clade. Two arms make a fork, three or more
 * a rake. Returns the number of junctions.
 */
function expectJunctionsFork(visual: VisualCladogram, label: string): number {
  const arms = new Map<string, number>();
  for (const placement of visual.placements) arms.set(placement.parentId, (arms.get(placement.parentId) ?? 0) + 1);
  const junctions = visual.nodes.filter((node) => node.kind === 'branch');
  for (const junction of junctions) {
    const count = arms.get(junction.id) ?? 0;
    expect(count, `${label} · ${junction.id}`).toBeGreaterThanOrEqual(2);
    expect(junction.visualShape, `${label} · ${junction.id}`).toBe(count >= 3 ? 'rake' : 'fork');
  }
  return junctions.length;
}

/**
 * Every arm leaving a junction carries the junction's stroke, so it is dashed
 * exactly when the grouping is uncertain; a trunk, or the branch to a lone
 * child, leaves no junction and carries none.
 */
function expectArmsCarryTheirStroke(visual: VisualCladogram, label: string) {
  const visualNodeById = new Map(visual.nodes.map((node) => [node.id, node]));
  for (const node of visual.nodes) {
    if (node.kind === 'branch') expect(node.visualStroke, `${label} · ${node.id}`).toMatch(/^(solid|dashed)$/);
  }
  for (const placement of visual.placements) {
    const parent = visualNodeById.get(placement.parentId)!;
    expect(placement.visualStroke, `${label} · ${placement.id}`).toBe(
      parent.kind === 'branch' ? parent.visualStroke : undefined
    );
  }
}

function expectRightward(layout: CladogramGeometry, visual: VisualCladogram, label: string) {
  for (const segment of edgeSegments(layout, visual).filter((item) => item.orientation === 'h')) {
    expect(segment.x2, `${label} · ${segment.edgeId}`).toBeGreaterThan(segment.x1);
  }
}

/**
 * At every junction the edge into it ends exactly where each of its arms starts,
 * on one of its corridor's lanes, so the fork is drawn as one continuous T.
 * Returns the number of junctions checked.
 */
function expectForksMeet(layout: CladogramGeometry, visual: VisualCladogram, label: string): number {
  const visualNodeById = new Map(visual.nodes.map((node) => [node.id, node]));
  const incoming = new Map<string, EdgeAnchors>();
  const outgoing = new Map<string, EdgeAnchors[]>();
  for (const placement of visual.placements) {
    const anchors = cladogramAnchors(
      anchorBoxOf(visualNodeById.get(placement.parentId)!, layout),
      anchorBoxOf(visualNodeById.get(placement.childId)!, layout)
    );
    incoming.set(placement.childId, anchors);
    outgoing.set(placement.parentId, [...(outgoing.get(placement.parentId) ?? []), anchors]);
  }
  const lanesOf = new Map(
    layout.junctionCorridors.flatMap((corridor) => corridor.junctionIds.map((id) => [id, corridor.laneXs] as const))
  );
  const junctions = visual.nodes.filter((node) => node.kind === 'branch');
  for (const junction of junctions) {
    const into = incoming.get(junction.id);
    const arms = outgoing.get(junction.id) ?? [];
    expect(into ?? arms[0], `${label} · ${junction.id} has no branch`).toBeDefined();
    const point = into ? { x: into.tx, y: into.ty } : { x: arms[0].sx, y: arms[0].sy };
    for (const arm of arms) {
      expect(arm.sx, `${label} · ${junction.id}`).toBe(point.x);
      expect(arm.sy, `${label} · ${junction.id}`).toBe(point.y);
    }
    expect(lanesOf.get(junction.id), `${label} · ${junction.id}`).toContain(point.x);
  }
  return junctions.length;
}
