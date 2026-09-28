import { describe, expect, it } from 'vitest';
import { matchRange } from './highlight';

describe('evidenziazione della ricerca', () => {
  it('trova la corrispondenza ignorando maiuscole e accenti', () => {
    expect(matchRange('Larix decidua', 'DECID')).toEqual([6, 11]);
    expect(matchRange('Larice comune', 'larice')).toEqual([0, 6]);
    expect(matchRange('Tribù', 'tribu')).toEqual([0, 5]);
    expect(matchRange('Rosa × damascena', 'dama')).toEqual([7, 11]);
  });

  it('mantiene gli indici del testo originale con caratteri scomposti', () => {
    // "é" written as "e" + combining accent is two code units in the original.
    const text = 'Caf\u0065\u0301 arabica';
    const range = matchRange(text, 'arabica');
    expect(range && text.slice(range[0], range[1])).toBe('arabica');
    const accented = matchRange(text, 'cafe');
    expect(accented && text.slice(accented[0], accented[1])).toBe('Caf\u0065');
  });

  it('non evidenzia nulla senza corrispondenza o con query vuota', () => {
    expect(matchRange('Ginkgo biloba', 'pinus')).toBeNull();
    expect(matchRange('Ginkgo biloba', '   ')).toBeNull();
  });
});
