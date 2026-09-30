// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest';
import { NewickError, indexTree, parseNewick, preorderOf, toNewick } from './newick.mjs';
import { parseExemplified } from './source-trees.mjs';
import { disableNetwork, fixture, fixtureText } from './test-support.mjs';
import { restrict } from './split-analysis.mjs';

beforeAll(disableNetwork);

const labels = (root) => preorderOf(root).map((node) => node.label);

describe('parseNewick', () => {
  it('toglie gli apici e gestisce gli apici raddoppiati', () => {
    const root = parseNewick("('Pinus ''nigra''',b)'x y';");
    expect(labels(root)).toEqual(['x y', "Pinus 'nigra'", 'b']);
  });

  it('ignora lunghezze e commenti', () => {
    const root = parseNewick('((a:1.5,b:2e-3)ab:0.1[&&NHX:x=1],c[commento]):0;');
    expect(labels(root)).toEqual(['', 'ab', 'a', 'b', 'c']);
    expect(root.children[0].children.map((node) => node.label)).toEqual(['a', 'b']);
  });

  it('conserva i nodi unari (knuckle) e le etichette interne', () => {
    const root = parseNewick('(((a)k1)k2,b)r;');
    expect(labels(root)).toEqual(['r', 'k2', 'k1', 'a', 'b']);
    expect(root.children[0].children).toHaveLength(1);
    expect(toNewick(root)).toBe('(((a)k1)k2,b)r;');
  });

  it('non esaurisce lo stack su alberi molto profondi', () => {
    const depth = 20000;
    const text = `${'('.repeat(depth)}a${')'.repeat(depth)};`;
    const root = parseNewick(text);
    expect(preorderOf(root)).toHaveLength(depth + 1);
    expect(toNewick(root)).toBe(text);
  });

  it('segnala parentesi sbilanciate e dati dopo la fine', () => {
    expect(() => parseNewick('((a,b);')).toThrow(NewickError);
    expect(() => parseNewick('(a,b));')).toThrow(NewickError);
    expect(() => parseNewick('(a,b); c')).toThrow(NewickError);
    expect(() => parseNewick("('a,b);")).toThrow(NewickError);
  });

  it('legge l’estratto esemplificato di ot_2089 con etichette interne tra apici', () => {
    const text = fixtureText('ot_2089-exemplified-excerpt.tre');
    const root = parseExemplified(text);
    const nodes = preorderOf(root);
    const tips = nodes.filter((node) => !node.children.length);
    expect(tips.length).toBeGreaterThan(5);
    for (const tip of tips) {
      expect(tip.ott).toMatch(/^\d+$/);
      expect(tip.srcId).toMatch(/^(Tn|node)\d+$/);
    }
    const internal = nodes.filter((node) => node.children.length && node.label);
    expect(internal.length).toBeGreaterThan(0);
    for (const node of internal) expect(node.srcId).toMatch(/^(Tn|node)\d+$/);
  });
});

describe('indexTree', () => {
  it('calcola antenati e LCA', () => {
    const index = indexTree(parseNewick('((a,b)ab,(c,(d)k)cd)r;'));
    const node = (label) => index.byLabel.get(label);
    expect(index.lca(node('a'), node('b')).label).toBe('ab');
    expect(index.lca(node('a'), node('d')).label).toBe('r');
    expect(index.isAncestor(node('cd'), node('d'))).toBe(true);
    expect(index.isAncestor(node('d'), node('d'))).toBe(true);
    expect(index.isAncestor(node('ab'), node('d'))).toBe(false);
    expect(index.postorder.at(-1).label).toBe('r');
    expect(index.postorder.map((n) => n.label)).toEqual(['a', 'b', 'ab', 'c', 'd', 'k', 'cd', 'r']);
  });

  it('la restrizione dell’albero globale a Gimnosperme conserva i knuckle', () => {
    const { global, gymnosperms } = fixture('global-induced.json');
    const index = indexTree(parseNewick(global.newick));
    const restricted = restrict(index, gymnosperms.anchors);
    expect(restricted.newick()).toBe(gymnosperms.restrictedNewick);
  });
});
