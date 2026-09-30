// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest';
import { buildAnchorIndex, makeAssigner, unitVerdict } from './evidence.mjs';
import { buildLocalTree } from './local-tree.mjs';
import { indexTree, parseNewick, preorderOf } from './newick.mjs';
import { collapse, parseExemplified, tipChains, tipSynthNode, unreliableTips } from './source-trees.mjs';
import { disableNetwork, fixture, repoJson } from './test-support.mjs';

beforeAll(disableNetwork);

const nexson = (tips, edges, ingroup = 'root') => ({
  nexml: {
    otusById: { g: { otuById: Object.fromEntries(tips.map(([node, ott]) => [`o_${node}`, { '^ot:ottId': ott }])) } },
    treesById: {
      t: {
        treeById: {
          tree1: {
            '^ot:inGroupClade': ingroup,
            nodeById: Object.fromEntries([
              ...tips.map(([node]) => [node, { '@otu': `o_${node}` }]),
              ...Object.keys(edges).map((node) => [node, {}])
            ]),
            edgeBySourceId: Object.fromEntries(
              Object.entries(edges).map(([source, targets]) => [
                source,
                Object.fromEntries(
                  targets.map((target, i) => [`e_${source}_${i}`, { '@source': source, '@target': target }])
                )
              ])
            )
          }
        }
      }
    }
  }
});

describe('copie inaffidabili (regola per taxon)', () => {
  it('ot_2089: 56 dei 58 taxa duplicati non sono monofiletici', () => {
    const result = unreliableTips(fixture('ot_2089-snapshot.json'), 'Tr65393');
    expect(result.duplicatedTaxa).toBe(58);
    expect(result.nonMonophyleticTaxa).toBe(56);
    expect(result.nodes.size).toBe(424);
  });

  it('conserva le copie multiple che formano un clade', () => {
    // ((x1,x2),(y1,z1),y2): x is monophyletic, y is not.
    const data = nexson(
      [
        ['x1', 1],
        ['x2', 1],
        ['y1', 2],
        ['z1', 3],
        ['y2', 2]
      ],
      { root: ['n1', 'n2', 'y2'], n1: ['x1', 'x2'], n2: ['y1', 'z1'] }
    );
    const result = unreliableTips(data, 'tree1');
    expect(result.duplicatedTaxa).toBe(2);
    expect(result.nonMonophyleticTaxa).toBe(1);
    expect([...result.nodes].sort()).toEqual(['y1', 'y2']);
  });

  it('ignora le punte fuori dall’ingroup', () => {
    const data = nexson(
      [
        ['a1', 1],
        ['b1', 2],
        ['a2', 1]
      ],
      { root: ['ing', 'a2'], ing: ['a1', 'b1'] },
      'ing'
    );
    expect(unreliableTips(data, 'tree1')).toMatchObject({ duplicatedTaxa: 0, nonMonophyleticTaxa: 0 });
  });
});

describe('proiezione degli alberi sorgente', () => {
  it('tipChains restituisce l’ancora più bassa sul percorso verso la radice', () => {
    const chains = tipChains('((ott1,(ott2)A)B,ott3)R;', new Set(['A', 'B', 'ott3']));
    expect(chains.get('ott1')).toBe('B');
    expect(chains.get('ott2')).toBe('A');
    expect(chains.get('ott3')).toBe('ott3');
    expect(chains.has('R')).toBe(false);
    expect(tipSynthNode('5', { ott5: 'mrcaott1ott2' })).toBe('mrcaott1ott2');
    expect(tipSynthNode('6', {})).toBe('ott6');
  });

  it('collassa i sottoalberi con un’unica etichetta e contrae i nodi unari', () => {
    const tree = parseExemplified(
      "((('a_Tn1_ott1','b_Tn2_ott2')'_Tn3 ','c_Tn4_ott3')'_Tn5 ',('d_Tn6_ott4','e_Tn7_ott5')'_Tn8 ')'_Tn9 ';"
    );
    const anchors = { 1: 'X', 2: 'X', 3: 'Y', 4: 'Z', 5: null };
    const result = collapse(tree, (ott) => anchors[ott] ?? null, new Set(['Tn6']));
    expect(result.newick).toBe('(X*2,Y*1)Tn5;');
    expect(result).toMatchObject({ mappedTips: 3, droppedUnreliable: 1, droppedNoChain: 1, droppedLabels: { Z: 1 } });
  });

  it('il collasso non cambia i verdetti (tre alberi registrati)', () => {
    const cases = fixture('split-cases.json');
    const tree = buildLocalTree(repoJson('src/data/seed.json'));
    const gIndex = indexTree(parseNewick(cases.globalNewick));
    const anchorIndex = buildAnchorIndex(
      gIndex,
      new Set(Object.keys(cases.owners)),
      (label) => cases.owners[label] ?? []
    );
    const assignerFor = (units) => {
      const set = new Set(units);
      return makeAssigner(anchorIndex, (localId) => {
        for (let current = localId; current != null; current = tree.parentOf.get(current))
          if (set.has(current)) return current;
        return null;
      });
    };
    let compared = 0;
    for (const item of fixture('lossless.json')) {
      const exemplified = parseExemplified(item.exemplified);
      const unreliable = new Set(item.unreliable);
      const projection = collapse(exemplified, (ott) => item.tipAnchors[ott] ?? null, unreliable);
      expect(projection.newick, item.tree).toBe(item.collapsed);
      // Uncollapsed reference: every surviving tip keeps its own leaf.
      const full = parseExemplified(item.exemplified);
      for (const node of preorderOf(full)) {
        if (node.children.length) {
          node.label = node.srcId ?? '';
          continue;
        }
        const anchor = unreliable.has(node.srcId) ? null : (item.tipAnchors[node.ott] ?? null);
        node.label = anchor ? `${anchor}*1` : 'unassigned*1';
      }
      const collapsed = parseNewick(item.collapsed);
      for (const claim of item.claims) {
        const assign = assignerFor(claim.contextUnits);
        const guarded = (label) => (label === 'unassigned' ? null : assign(label));
        const before = unitVerdict(full, guarded, claim.contextUnits, claim.X);
        const after = unitVerdict(collapsed, guarded, claim.contextUnits, claim.X);
        const strip = ({ verdict, inside, excluded, presentX, presentO }) => ({
          verdict,
          inside,
          excluded,
          presentX,
          presentO
        });
        expect(strip(after), `${item.tree} ${claim.contextId}`).toEqual(strip(before));
        compared++;
      }
    }
    expect(compared).toBeGreaterThanOrEqual(10);
  });
});
