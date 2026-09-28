import { describe, expect, it } from 'vitest';
import { BUNDLED_TAG_DEFINITIONS, BUNDLED_TAG_THEMES, buildAssignedTaxonTags, cleanTagLabel, tagSlug } from './tags';

describe('catalogo tag botanici', () => {
  it('ha esattamente due livelli e contiene le caratteristiche richieste', () => {
    const themeById = new Map(BUNDLED_TAG_THEMES.map((theme) => [theme.id, theme.label]));
    expect(BUNDLED_TAG_DEFINITIONS.every((tag) => themeById.has(tag.themeId))).toBe(true);
    expect(BUNDLED_TAG_DEFINITIONS.map((tag) => `${themeById.get(tag.themeId)} → ${tag.label}`)).toEqual(
      expect.arrayContaining([
        'Portamento → Rampicante',
        'Ciclo vitale → Annuale',
        'Fogliame → Sempreverde',
        'Sicurezza → Velenosa',
        'Utilizzo → Commestibile'
      ])
    );
  });

  it('non contiene slug duplicati o etichette vuote', () => {
    expect(new Set(BUNDLED_TAG_THEMES.map((theme) => theme.slug)).size).toBe(BUNDLED_TAG_THEMES.length);
    expect(new Set(BUNDLED_TAG_DEFINITIONS.map((tag) => `${tag.themeId}:${tag.slug}`)).size).toBe(
      BUNDLED_TAG_DEFINITIONS.length
    );
    expect(BUNDLED_TAG_THEMES.every((theme) => theme.label.trim())).toBeTruthy();
    expect(BUNDLED_TAG_DEFINITIONS.every((tag) => tag.label.trim())).toBeTruthy();
  });

  it('normalizza spazi, maiuscole e accenti per il riuso del catalogo', () => {
    expect(cleanTagLabel('  Ciclo   vitale  ')).toBe('Ciclo vitale');
    expect(tagSlug('  PÉRÈNNE  ')).toBe('perenne');
  });

  it('indicizza soltanto i tag realmente assegnati', () => {
    const map = buildAssignedTaxonTags(BUNDLED_TAG_THEMES, BUNDLED_TAG_DEFINITIONS, [
      {
        id: 'assignment:taxon:tag:fogliame:sempreverde',
        taxonId: 'taxon',
        tagId: 'tag:fogliame:sempreverde',
        createdAt: '2026-07-19T00:00:00.000Z',
        updatedAt: '2026-07-19T00:00:00.000Z'
      }
    ]);
    expect(map.get('taxon')).toEqual([expect.objectContaining({ themeLabel: 'Fogliame', tagLabel: 'Sempreverde' })]);
    expect([...map.values()].flat()).not.toContainEqual(expect.objectContaining({ tagLabel: 'Velenosa' }));
  });
});
