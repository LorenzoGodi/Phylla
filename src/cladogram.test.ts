import { describe, expect, it } from 'vitest';
import {
  buildBinaryCladogram,
  calculateCladogramGeometry,
  cladogramNodeHeight,
  cladogramNodeWidth,
  estimateCanonicalNameCardWidth
} from './cladogram';
import { seed } from './db';
import { activePlacements, visibleNodeIds } from './domain';
import type { NodeAppearance } from './types';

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
    const sourcePosition = layout.positions[source.id];
    const targetPosition = layout.positions[target.id];
    const sourceX = sourcePosition.x + cladogramNodeWidth(source, layout.metrics, layout.nodeWidths);
    const sourceY = sourcePosition.y + cladogramNodeHeight(source, layout.metrics) / 2;
    const targetX = targetPosition.x;
    const targetY = targetPosition.y + cladogramNodeHeight(target, layout.metrics) / 2;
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

    const unresolvedOrigins = new Set(
      binary.nodes.filter((node) => node.visualResolutionStatus === 'unresolved').map((node) => node.visualOriginId)
    );
    expect(unresolvedOrigins.size).toBe(14);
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
      const segments = edgeSegments(geometryFor(appearance));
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
          expect(intersects, `${appearance} · ${a.edgeId} incrocia ${b.edgeId}`).toBe(false);
        }
      }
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

  it('mantiene gli invarianti con entrambe le apparenze, collasso e filtro di rango', () => {
    const collapsed = seed.nodes.find((node) => node.canonicalName === 'Gimnosperme')!;
    const scenarios: Array<{
      collapsedIds: string[];
      rankFilter: string | null;
    }> = [
      { collapsedIds: [], rankFilter: null },
      { collapsedIds: [collapsed.id], rankFilter: null },
      { collapsedIds: [], rankFilter: 'ordine' }
    ];

    for (const scenario of scenarios)
      for (const appearance of ['compact', 'detailed'] satisfies NodeAppearance[]) {
        const visible = visibleNodeIds({ nodes: seed.nodes, placements: seed.placements, ...scenario });
        const scientificNodes = seed.nodes.filter((node) => visible.has(node.id));
        const scientificPlacements = activePlacements(seed.placements).filter(
          (placement) => visible.has(placement.parentId) && visible.has(placement.childId)
        );
        const visual = buildBinaryCladogram(scientificNodes, scientificPlacements, {
          allActivePlacements: activePlacements(seed.placements)
        });
        const layout = calculateCladogramGeometry({
          appearance,
          nodes: visual.nodes,
          placements: visual.placements,
          ranks: seed.ranks
        });
        const degree = new Map<string, number>();
        for (const placement of visual.placements)
          degree.set(placement.parentId, (degree.get(placement.parentId) ?? 0) + 1);
        expect(Math.max(0, ...degree.values()), `${appearance} · ${JSON.stringify(scenario)}`).toBeLessThanOrEqual(2);
        for (const segment of edgeSegments(layout, visual).filter((item) => item.orientation === 'h')) {
          expect(segment.x2, `${appearance} · ${JSON.stringify(scenario)} · ${segment.edgeId}`).toBeGreaterThan(
            segment.x1
          );
        }
        for (const position of Object.values(layout.positions)) {
          expect(
            Number.isFinite(position.x) && Number.isFinite(position.y),
            `${appearance} · ${JSON.stringify(scenario)}`
          ).toBe(true);
        }
      }

    const visible = visibleNodeIds({
      nodes: seed.nodes,
      placements: seed.placements,
      collapsedIds: [collapsed.id],
      rankFilter: null
    });
    const collapsedVisual = buildBinaryCladogram(
      seed.nodes.filter((node) => visible.has(node.id)),
      activePlacements(seed.placements).filter(
        (placement) => visible.has(placement.parentId) && visible.has(placement.childId)
      ),
      { allActivePlacements: activePlacements(seed.placements) }
    );
    const collapsedLayout = calculateCladogramGeometry({
      appearance: 'compact',
      nodes: collapsedVisual.nodes,
      placements: collapsedVisual.placements,
      ranks: seed.ranks
    });
    expect(collapsedLayout.positions[collapsed.id].x).toBeLessThan(
      collapsedLayout.occupiedColumns.find((column) => column.rankKey != null)!.left
    );
  });
});
