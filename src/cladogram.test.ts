import { describe, expect, it } from 'vitest';
import {
  buildBinaryCladogram,
  calculateCladogramGeometry,
  cladogramAnchorBox,
  CladogramLayoutError,
  cladogramNodeHeight,
  cladogramNodeWidth,
  createAlignedIndex,
  describeFork,
  describeLayoutIssue,
  estimateCanonicalNameCardWidth,
  posterLayoutIssue,
  TRAILING_RANK_KEY,
  type BinaryCladogram,
  type CladogramGeometry,
  type VisualPlacement
} from './cladogram';
import { seed } from './db';
import { activePlacements, buildRelations, nextChildOrder, visibleNodeIds, visibleTree } from './domain';
import { cladogramAnchors, type EdgeAnchors } from './edgePath';
import { collapsedBranchLine, forkStatusLines } from './forkLabels';
import { normalizeRank } from './ranks';
import type { NodeAppearance, Placement, ScientificNode } from './types';

const binary = buildBinaryCladogram(seed.nodes, seed.placements);
const geometryFor = (appearance: NodeAppearance) =>
  calculateCladogramGeometry({
    appearance,
    nodes: binary.nodes,
    placements: binary.placements,
    ranks: seed.ranks
  });
const geometry = geometryFor('compact');
const nodeById = new Map(binary.nodes.map((node) => [node.id, node]));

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

function edgeSegments(layout = geometry, visual = binary): Segment[] {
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
  it('mantiene la topologia originale e rende ogni diramazione al massimo binaria', () => {
    const degree = new Map<string, number>();
    for (const placement of binary.placements)
      degree.set(placement.parentId, (degree.get(placement.parentId) ?? 0) + 1);
    expect(Math.max(...degree.values())).toBe(2);

    for (const original of seed.placements) {
      const arm = binary.placements.filter((placement) => placement.originalPlacementId === original.id);
      expect(arm, original.id).toHaveLength(1);
      expect(arm[0].childId).toBe(original.childId);
      let cursor = arm[0].parentId;
      const seen = new Set<string>();
      while (cursor !== original.parentId) {
        expect(seen.has(cursor), `ciclo visuale per ${original.id}`).toBe(false);
        seen.add(cursor);
        const incoming = binary.placements.find((placement) => placement.childId === cursor);
        expect(incoming, `percorso visuale mancante per ${original.id}`).toBeDefined();
        cursor = incoming!.parentId;
      }
    }
  });

  it('usa solo risoluzioni OpenTree documentate e marca le altre politomie come irrisolte', () => {
    const originalDegree = new Map<string, number>();
    for (const placement of seed.placements) {
      originalDegree.set(placement.parentId, (originalDegree.get(placement.parentId) ?? 0) + 1);
    }
    const polytomies = [...originalDegree].filter(([, degree]) => degree > 2).map(([id]) => id);
    expect(polytomies).toHaveLength(18);

    const sourceBackedOrigins = new Set(
      binary.nodes.filter((node) => node.visualResolutionStatus === 'source_backed').map((node) => node.visualOriginId)
    );
    const sourceBackedNames = [...sourceBackedOrigins].map((id) => nodeById.get(id!)?.canonicalName).sort();
    expect(sourceBackedNames).toEqual(['Cupressales', 'Ericales', 'Pinopsida', 'Solanum']);

    // A display junction stands for its origin; an anonymous polytomy is itself
    // a junction its children fork from, so it is marked itself.
    const unresolvedOrigins = new Set(
      binary.nodes
        .filter((node) => node.visualResolutionStatus === 'unresolved')
        .map((node) => node.visualOriginId ?? node.id)
    );
    expect(unresolvedOrigins.size).toBe(14);
    expect(nodeById.get('legacy-0357')?.visualResolutionStatus).toBe('unresolved');
    expect(
      binary.nodes
        .filter((node) => node.visualResolutionStatus === 'unresolved')
        .every((node) => node.verificationStatus === 'legacy_review')
    ).toBe(true);
    expect(
      binary.placements.filter((placement) => placement.visualResolutionStatus === 'unresolved').length
    ).toBeGreaterThan(0);
    expect(
      binary.placements
        .filter((placement) => placement.visualResolutionStatus === 'source_backed')
        .every((placement) => placement.resolutionSource?.datasetVersion === 'opentree16.1')
    ).toBe(true);
  });

  it('tratteggia solo la staffa dei rami parziali e lascia continuo il tratto entrante', () => {
    const spermatophyta = seed.nodes.find((node) => node.canonicalName === 'Spermatophyta')!;
    const spermatophytaTrunk = binary.placements.find(
      (placement) => placement.id === `visual-trunk:${spermatophyta.id}`
    )!;
    expect(spermatophytaTrunk.visualBranchCompleteness).toBeUndefined();
    const spermatophytaJunction = binary.nodes.find((node) => node.id === spermatophytaTrunk.childId)!;
    expect(spermatophytaJunction.visualBranchCompleteness).toBe('partial');
    expect(binary.placements.filter((placement) => placement.parentId === spermatophytaJunction.id)).toHaveLength(2);
    expect(
      binary.placements
        .filter((placement) => placement.parentId === spermatophytaJunction.id)
        .every((placement) => placement.visualBranchCompleteness === 'partial')
    ).toBe(true);

    const solanum = seed.nodes.find((node) => node.canonicalName === 'Solanum')!;
    const solanumTrunk = binary.placements.find((placement) => placement.id === `visual-trunk:${solanum.id}`)!;
    expect(solanumTrunk.visualBranchCompleteness).toBeUndefined();
    const solanumJunctions = new Set(
      binary.nodes.filter((node) => node.visualOriginId === solanum.id).map((node) => node.id)
    );
    const solanumStaff = binary.placements.filter((placement) => solanumJunctions.has(placement.parentId));
    expect(solanumStaff.length).toBeGreaterThan(2);
    expect(solanumStaff.every((placement) => placement.visualResolutionStatus === 'source_backed')).toBe(true);
    expect(solanumStaff.every((placement) => placement.visualBranchCompleteness === 'partial')).toBe(true);
  });

  it('considera completo un clade anonimo binario e parziale un child-set filtrato', () => {
    const allActivePlacements = activePlacements(seed.placements);
    const degree = new Map<string, number>();
    for (const placement of allActivePlacements) {
      degree.set(placement.parentId, (degree.get(placement.parentId) ?? 0) + 1);
    }
    const anonymousBinary = seed.nodes.find((node) => node.kind === 'branch' && degree.get(node.id) === 2)!;
    const anonymousStaff = binary.placements.filter((placement) => placement.parentId === anonymousBinary.id);
    expect(anonymousStaff).toHaveLength(2);
    expect(anonymousStaff.every((placement) => placement.visualBranchCompleteness === 'complete')).toBe(true);

    const solanum = seed.nodes.find((node) => node.canonicalName === 'Solanum')!;
    const visiblePlacements = allActivePlacements.filter((placement) => placement.parentId === solanum.id).slice(0, 2);
    const visibleIds = new Set([solanum.id, ...visiblePlacements.map((placement) => placement.childId)]);
    const filtered = buildBinaryCladogram(
      seed.nodes.filter((node) => visibleIds.has(node.id)),
      visiblePlacements,
      { allActivePlacements }
    );
    const filteredTrunk = filtered.placements.find((placement) => placement.id === `visual-trunk:${solanum.id}`)!;
    expect(filteredTrunk.visualBranchCompleteness).toBeUndefined();
    expect(
      filtered.placements
        .filter((placement) => placement.parentId === filteredTrunk.childId)
        .every((placement) => placement.visualBranchCompleteness === 'partial')
    ).toBe(true);
  });

  it('riproduce le quattro topologie indotte complete da OpenTree', () => {
    const idByName = new Map(
      binary.nodes.filter((node) => node.canonicalName).map((node) => [node.canonicalName!, node.id])
    );
    const visualParent = new Map(binary.placements.map((placement) => [placement.childId, placement.parentId]));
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
          binary.nodes
            .filter((node) => !node.visualOnly && node.rank === rank)
            .map((node) => layout.positions[node.id].x)
        );
        expect(xs.size, `${appearance} · ${rank}`).toBe(1);
      }

      const cards = binary.nodes.filter((node) => node.kind !== 'branch');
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
        for (const node of binary.nodes.filter((candidate) => candidate.kind !== 'branch')) {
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
      expectPlanar(geometryFor(appearance), binary, appearance);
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
            estimateCanonicalNameCardWidth(nodeById.get(nodeId)?.canonicalName ?? null, appearance)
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
      expect(expectForksMeet(layout, binary, appearance)).toBeGreaterThan(0);
      // Cards are joined on their outer borders: trunks leave the right edge, arms reach the stripe.
      for (const placement of binary.placements) {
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
      const angiosperms = binary.nodes.find((node) => node.canonicalName === 'Angiosperme')!;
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
      binary.nodes.filter((node) => node.canonicalName).map((node) => [node.canonicalName!, node.id])
    );
    const visualParent = new Map(binary.placements.map((placement) => [placement.childId, placement.parentId]));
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
      const degree = new Map<string, number>();
      for (const placement of visual.placements)
        degree.set(placement.parentId, (degree.get(placement.parentId) ?? 0) + 1);
      expect(Math.max(0, ...degree.values()), label).toBeLessThanOrEqual(2);
      expectJunctionsFork(visual, label);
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
      const view = visibleTree({ nodes: seed.nodes, placements: seed.placements, collapsedIds: [], rankFilter });
      for (const appearance of ['compact', 'detailed'] satisfies NodeAppearance[]) {
        const label = `${rankFilter} · ${appearance}`;
        const { visual, layout } = layoutScenario({ collapsedIds: [], rankFilter }, appearance);
        // Not vacuous: the filter leaves anonymous nodes with one child. The
        // arm through them is an arm of the fork above them, drawn as its others.
        const through = visual.placements.filter((placement) => placement.absorbedPlacementIds?.length);
        expect(through.length, label).toBeGreaterThan(0);
        for (const arm of through) {
          const parentId = parentOfOriginal.get(arm.absorbedPlacementIds![0])!;
          const fork = describeFork(parentId, view.nodes, view.placements, view);
          expect(arm.visualBranchCompleteness, `${label} · ${arm.id}`).toBe(fork?.completeness);
        }
        expect(new Set(through.map((arm) => arm.visualBranchCompleteness)), label).toContain('partial');
        expectJunctionsFork(visual, label);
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
    const visual = buildBinaryCladogram(view.nodes, view.placements, view);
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
    const visualParent = new Map(binary.placements.map((placement) => [placement.childId, placement.parentId]));
    const forkOf = (first: string, second: string) => {
      const [a, b] = [first, second].map((name) => {
        const node = binary.nodes.find((candidate) => candidate.canonicalName === name)!;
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
      // mesangiosperme's unresolved polytomy: its three clades share one column,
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
      const mesangiosperms = binary.nodes.find((node) => node.canonicalName === 'mesangiosperme')!;
      const lanes = binary.nodes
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
      const visual = buildBinaryCladogram(nodes, placements);
      for (const appearance of ['compact', 'detailed'] satisfies NodeAppearance[]) {
        const label = `${length} cladi · ${appearance}`;
        const layout = calculateCladogramGeometry({
          appearance,
          nodes: visual.nodes,
          placements: visual.placements,
          ranks: seed.ranks
        });
        // The chain adds its columns before FAMIGLIA to every row, but the
        // ladders of unrelated orders stay whole in the corridor before it.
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
    const visual = buildBinaryCladogram([...seed.nodes, ...leaves], placements);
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
    const visual = buildBinaryCladogram([...seed.nodes, ...added.map(([node]) => node)], placements);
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
    const visual = buildBinaryCladogram(seed.nodes, activePlacements(withMoves({ Nymphaeales: 'mesangiosperme' })));
    expect(visual.nodes.map((node) => node.id)).not.toContain(fork);
    const arm = visual.placements.find((placement) => placement.childId === out.childId)!;
    expect(arm).toMatchObject({
      id: out.id,
      originalPlacementId: out.id,
      absorbedPlacementIds: [into.id],
      status: 'active'
    });
    // It takes the place of the arm into the fork, in Angiosperme's fork, dashed as that arm was.
    const before = binary.placements.find((placement) => placement.id === into.id)!;
    expect(arm.parentId).toBe(before.parentId);
    expect(before.visualBranchCompleteness).toBe('partial');
    expect(arm.visualBranchCompleteness).toBe(before.visualBranchCompleteness);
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
    // reach magnoliidi's polytomy drawn the same way.
    const single = buildBinaryCladogram(seed.nodes, activePlacements(withMoves({ Canellales: 'magnoliidi' })));
    const armInto = (name: string) => single.placements.find((placement) => placement.childId === idOf(name))!;
    for (const name of ['Canellales', 'Piperales']) {
      expect(armInto(name), name).toMatchObject({
        visualBranchCompleteness: 'partial',
        visualResolutionStatus: 'unresolved'
      });
    }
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
      expect(buildBinaryCladogram(view.nodes, view.placements, view), label).toEqual(
        buildBinaryCladogram(clean.nodes, clean.placements, clean)
      );
      expect(describeFork(magnoliids.id, view.nodes, view.placements, view), label).toEqual(
        describeFork(magnoliids.id, clean.nodes, clean.placements, clean)
      );
    }
    expect(describeFork(magnoliids.id, seed.nodes, activePlacements(placements))).toMatchObject({
      childCount: 3,
      hiddenChildCount: 0,
      resolution: 'unresolved'
    });

    const visual = buildBinaryCladogram(seed.nodes, activePlacements(placements));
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
  // The labels keep counts and releases together with no-break spaces.
  const lines = (status: Parameters<typeof forkStatusLines>[0]) =>
    forkStatusLines(status).map((line) => line.replace(/\u00a0/g, ' '));

  it('descrive risoluzione e completezza di una diramazione', () => {
    expect(fork(idOf('Gimnosperme'))).toEqual({
      childCount: 4,
      hiddenChildCount: 0,
      resolution: 'unresolved',
      completeness: 'partial',
      source: null,
      supportingStudies: null
    });
    expect(fork(idOf('Pinopsida'))).toMatchObject({
      childCount: 3,
      resolution: 'source_backed',
      completeness: 'partial',
      source: { provider: 'OpenTree', datasetVersion: 'opentree16.1' },
      supportingStudies: 6
    });
    // The anonymous five-child polytomy under the campanulids.
    expect(fork('legacy-0357')).toMatchObject({ childCount: 5, resolution: 'unresolved', completeness: 'partial' });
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
      const drawn = buildBinaryCladogram(visible.nodes, visible.placements, visible);
      const parentOfOriginal = new Map(visible.placements.map((placement) => [placement.id, placement.parentId]));
      for (const parentId of new Set(visible.allActivePlacements.map((placement) => placement.parentId))) {
        const described = describeFork(parentId, visible.nodes, visible.placements, visible);
        // The arms that reach the parent's children, whatever junctions lie
        // between, and whatever anonymous nodes they pass through.
        const arms = drawn.placements.filter((placement) =>
          [placement.originalPlacementId, ...(placement.absorbedPlacementIds ?? [])].some(
            (id) => id && parentOfOriginal.get(id) === parentId
          )
        );
        const label = `${view.placements ? 'spostamenti · ' : ''}${view.rankFilter ?? 'tutti'} · ${parentId}`;
        if (arms.length < 2) {
          expect(described, label).toBeNull();
          continue;
        }
        forks += 1;
        expect(described?.childCount, label).toBe(arms.length);
        for (const arm of arms) {
          expect(arm.visualResolutionStatus ?? null, label).toBe(described?.resolution);
          expect(arm.visualBranchCompleteness, label).toBe(described?.completeness);
          expect(arm.resolutionSource ?? null, label).toEqual(described?.source);
        }
      }
    }
    expect(forks).toBeGreaterThan(80);
  });

  it('conta i figli che la vista lascia fuori, e allora non usa la risoluzione OpenTree', () => {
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
    expect(filtered).toMatchObject({ childCount: 2, hiddenChildCount: 1, resolution: null, completeness: 'partial' });
    expect(lines(filtered!)).toEqual(['Ramo parziale · 1 figlio nascosto dalla vista']);
  });

  it('compone il testo di ogni fatto invece di sceglierne uno', () => {
    // Every arm of an unresolved polytomy is partial and unresolved: both are said.
    const arm = (placement: VisualPlacement) =>
      lines({
        completeness: placement.visualBranchCompleteness,
        resolution: placement.visualResolutionStatus,
        source: placement.resolutionSource
      });
    const unresolvedArms = binary.placements.filter((placement) => placement.visualResolutionStatus === 'unresolved');
    expect(unresolvedArms.length).toBeGreaterThan(0);
    for (const placement of unresolvedArms) {
      expect(arm(placement)).toEqual(['Ramo parziale', 'Politomia irrisolta']);
    }
    const openTreeArm = binary.placements.find((placement) => placement.visualResolutionStatus === 'source_backed')!;
    expect(arm(openTreeArm)).toEqual([
      'Ramo parziale',
      expect.stringMatching(/^Risoluzione OpenTree synth 16\.1 · \d studi$/)
    ]);

    expect(lines(fork(idOf('Pinopsida'))!)).toEqual([
      'Ramo parziale · copertura dei figli non dimostrata',
      'Risoluzione OpenTree synth 16.1 · 6 studi'
    ]);
    // Nothing about how the polytomy is drawn: the words hold for any drawing of it.
    expect(lines(fork(idOf('Gimnosperme'))!)).toEqual([
      'Ramo parziale · copertura dei figli non dimostrata',
      'Politomia irrisolta'
    ]);
    // A binary anonymous clade with both children drawn is the only complete fork.
    const anonymousBinary = seed.nodes.find(
      (node) => node.kind === 'branch' && fork(node.id)?.completeness === 'complete'
    )!;
    expect(lines(fork(anonymousBinary.id)!)).toEqual(['Ramo completo']);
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
  const failure = (visual: BinaryCladogram) => {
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
    const visual = buildBinaryCladogram(seed.nodes, [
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
    const visual = buildBinaryCladogram(seed.nodes, reparent('Pinaceae', 'Larix decidua'));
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
    const visual = buildBinaryCladogram(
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
        { code: 'not-rightward', message: '', parentId: angiosperms.id, childId: `visual-split:${angiosperms.id}:0` },
        binary
      )
    ).toBe('Impossibile disegnare la diramazione di Angiosperme.');
    expect(
      describeLayoutIssue(
        {
          code: 'not-rightward',
          message: '',
          parentId: angiosperms.id,
          childId: `visual-split:${angiosperms.id}:0`,
          descendantId: byName('magnoliidi').id
        },
        binary
      )
    ).toBe('Impossibile disegnare il ramo Angiosperme → magnoliidi.');
    const canellales = byName('Canellales');
    const anonymousParent = seed.placements.find((placement) => placement.childId === canellales.id)!.parentId;
    expect(
      describeLayoutIssue(
        { code: 'not-rightward', message: '', parentId: anonymousParent, childId: canellales.id },
        binary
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
): { visual: BinaryCladogram; layout: CladogramGeometry } {
  const visible = visibleNodeIds({ nodes: seed.nodes, placements: seed.placements, ...scenario });
  const visual = buildBinaryCladogram(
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

let sweep: Array<{ label: string; visual: BinaryCladogram; layout: CladogramGeometry }> | undefined;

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
function expectForksBesideChildren(layout: CladogramGeometry, visual: BinaryCladogram, label: string): number {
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
function expectAlignedForksInOneCorridor(layout: CladogramGeometry, visual: BinaryCladogram, label: string): string[] {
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
function expectCardsAtTheirLevel(layout: CladogramGeometry, visual: BinaryCladogram, label: string) {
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
function expectPlanar(layout: CladogramGeometry, visual: BinaryCladogram, label: string) {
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
 * Every junction forks: exactly two arms leave it, whether it is drawn for a
 * polytomy or stands for an anonymous clade. Returns the number of junctions.
 */
function expectJunctionsFork(visual: BinaryCladogram, label: string): number {
  const arms = new Map<string, number>();
  for (const placement of visual.placements) arms.set(placement.parentId, (arms.get(placement.parentId) ?? 0) + 1);
  const junctions = visual.nodes.filter((node) => node.kind === 'branch');
  for (const junction of junctions) expect(arms.get(junction.id) ?? 0, `${label} · ${junction.id}`).toBe(2);
  return junctions.length;
}

function expectRightward(layout: CladogramGeometry, visual: BinaryCladogram, label: string) {
  for (const segment of edgeSegments(layout, visual).filter((item) => item.orientation === 'h')) {
    expect(segment.x2, `${label} · ${segment.edgeId}`).toBeGreaterThan(segment.x1);
  }
}

/**
 * At every junction the edge into it ends exactly where each of its arms starts,
 * on one of its corridor's lanes, so the fork is drawn as one continuous T.
 * Returns the number of junctions checked.
 */
function expectForksMeet(layout: CladogramGeometry, visual: BinaryCladogram, label: string): number {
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
