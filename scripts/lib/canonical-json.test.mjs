// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest';
import { canonicalJson, compareCodeUnits, legacyHash, seedTopologyHash, sha256Canonical } from './canonical-json.mjs';
import { disableNetwork, repoJson } from './test-support.mjs';

beforeAll(disableNetwork);

describe('canonicalJson', () => {
  it('non dipende dall’ordine delle chiavi', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, 2], c: null } })).toBe(canonicalJson({ a: { c: null, d: [1, 2] }, b: 1 }));
    expect(canonicalJson({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
    expect(sha256Canonical({ x: 1, y: 2 })).toBe(sha256Canonical({ y: 2, x: 1 }));
  });

  it('conserva l’ordine degli array', () => {
    expect(canonicalJson([2, 1])).toBe('[2,1]');
    expect(canonicalJson([2, 1])).not.toBe(canonicalJson([1, 2]));
  });

  it('ordina le chiavi per unità di codice, non per locale', () => {
    expect(canonicalJson({ b: 1, B: 2, á: 3, a: 4 })).toBe('{"B":2,"a":4,"b":1,"á":3}');
    expect(['b', 'B', 'a'].sort(compareCodeUnits)).toEqual(['B', 'a', 'b']);
  });

  it('rifiuta NaN, infiniti, -0, undefined negli array, BigInt e cicli', () => {
    expect(() => canonicalJson({ a: Number.NaN })).toThrow();
    expect(() => canonicalJson([Infinity])).toThrow();
    expect(() => canonicalJson({ a: -0 })).toThrow();
    expect(() => canonicalJson([1, undefined])).toThrow();
    expect(() => canonicalJson({ a: 1n })).toThrow();
    const cycle = { a: {} };
    cycle.a.self = cycle;
    expect(() => canonicalJson(cycle)).toThrow();
    expect(canonicalJson({ a: undefined, b: 1 })).toBe('{"b":1}');
  });

  it('legacyHash coincide con l’hash della topologia della revisione scientifica', () => {
    const seed = repoJson('src/data/seed.json');
    const review = repoJson('src/data/scientific-review.json');
    expect(seedTopologyHash(seed)).toBe('71c00d9f4674ac9426792547514875cc3f0eb20ea641fe9ac3a67d629c39d071');
    expect(seedTopologyHash(seed)).toBe(review.input.sha256);
    expect(legacyHash('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});
