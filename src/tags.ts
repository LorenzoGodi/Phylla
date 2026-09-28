import type { AssignedTaxonTag, TagDefinition, TagTheme, TaxonTagAssignment } from './types';

export const TAG_CATALOG_VERSION = 'botanical-tags-2026-07-19-v1';
const CATALOG_DATE = '2026-07-19T00:00:00.000Z';

export const BUNDLED_TAG_THEMES: TagTheme[] = [
  {
    id: 'theme:portamento',
    slug: 'portamento',
    label: 'Portamento',
    color: '#557864',
    order: 10,
    origin: 'bundled',
    createdAt: CATALOG_DATE,
    updatedAt: CATALOG_DATE
  },
  {
    id: 'theme:ciclo-vitale',
    slug: 'ciclo-vitale',
    label: 'Ciclo vitale',
    color: '#9a7449',
    order: 20,
    origin: 'bundled',
    createdAt: CATALOG_DATE,
    updatedAt: CATALOG_DATE
  },
  {
    id: 'theme:fogliame',
    slug: 'fogliame',
    label: 'Fogliame',
    color: '#728a58',
    order: 30,
    origin: 'bundled',
    createdAt: CATALOG_DATE,
    updatedAt: CATALOG_DATE
  },
  {
    id: 'theme:sicurezza',
    slug: 'sicurezza',
    label: 'Sicurezza',
    color: '#985f5a',
    order: 40,
    origin: 'bundled',
    createdAt: CATALOG_DATE,
    updatedAt: CATALOG_DATE
  },
  {
    id: 'theme:utilizzo',
    slug: 'utilizzo',
    label: 'Utilizzo',
    color: '#83714f',
    order: 50,
    origin: 'bundled',
    createdAt: CATALOG_DATE,
    updatedAt: CATALOG_DATE
  }
];

export const BUNDLED_TAG_DEFINITIONS: TagDefinition[] = [
  {
    id: 'tag:portamento:rampicante',
    themeId: 'theme:portamento',
    slug: 'rampicante',
    label: 'Rampicante',
    order: 10,
    origin: 'bundled',
    createdAt: CATALOG_DATE,
    updatedAt: CATALOG_DATE
  },
  {
    id: 'tag:portamento:arborea',
    themeId: 'theme:portamento',
    slug: 'arborea',
    label: 'Arborea',
    order: 20,
    origin: 'bundled',
    createdAt: CATALOG_DATE,
    updatedAt: CATALOG_DATE
  },
  {
    id: 'tag:portamento:arbustiva',
    themeId: 'theme:portamento',
    slug: 'arbustiva',
    label: 'Arbustiva',
    order: 30,
    origin: 'bundled',
    createdAt: CATALOG_DATE,
    updatedAt: CATALOG_DATE
  },
  {
    id: 'tag:portamento:erbacea',
    themeId: 'theme:portamento',
    slug: 'erbacea',
    label: 'Erbacea',
    order: 40,
    origin: 'bundled',
    createdAt: CATALOG_DATE,
    updatedAt: CATALOG_DATE
  },
  {
    id: 'tag:portamento:succulenta',
    themeId: 'theme:portamento',
    slug: 'succulenta',
    label: 'Succulenta',
    order: 50,
    origin: 'bundled',
    createdAt: CATALOG_DATE,
    updatedAt: CATALOG_DATE
  },
  {
    id: 'tag:portamento:epifita',
    themeId: 'theme:portamento',
    slug: 'epifita',
    label: 'Epifita',
    order: 60,
    origin: 'bundled',
    createdAt: CATALOG_DATE,
    updatedAt: CATALOG_DATE
  },
  {
    id: 'tag:ciclo-vitale:annuale',
    themeId: 'theme:ciclo-vitale',
    slug: 'annuale',
    label: 'Annuale',
    order: 10,
    origin: 'bundled',
    createdAt: CATALOG_DATE,
    updatedAt: CATALOG_DATE
  },
  {
    id: 'tag:ciclo-vitale:biennale',
    themeId: 'theme:ciclo-vitale',
    slug: 'biennale',
    label: 'Biennale',
    order: 20,
    origin: 'bundled',
    createdAt: CATALOG_DATE,
    updatedAt: CATALOG_DATE
  },
  {
    id: 'tag:ciclo-vitale:perenne',
    themeId: 'theme:ciclo-vitale',
    slug: 'perenne',
    label: 'Perenne',
    order: 30,
    origin: 'bundled',
    createdAt: CATALOG_DATE,
    updatedAt: CATALOG_DATE
  },
  {
    id: 'tag:fogliame:sempreverde',
    themeId: 'theme:fogliame',
    slug: 'sempreverde',
    label: 'Sempreverde',
    order: 10,
    origin: 'bundled',
    createdAt: CATALOG_DATE,
    updatedAt: CATALOG_DATE
  },
  {
    id: 'tag:fogliame:caducifoglia',
    themeId: 'theme:fogliame',
    slug: 'caducifoglia',
    label: 'Caducifoglia',
    order: 20,
    origin: 'bundled',
    createdAt: CATALOG_DATE,
    updatedAt: CATALOG_DATE
  },
  {
    id: 'tag:fogliame:semisempreverde',
    themeId: 'theme:fogliame',
    slug: 'semisempreverde',
    label: 'Semisempreverde',
    order: 30,
    origin: 'bundled',
    createdAt: CATALOG_DATE,
    updatedAt: CATALOG_DATE
  },
  {
    id: 'tag:sicurezza:velenosa',
    themeId: 'theme:sicurezza',
    slug: 'velenosa',
    label: 'Velenosa',
    order: 10,
    origin: 'bundled',
    createdAt: CATALOG_DATE,
    updatedAt: CATALOG_DATE
  },
  {
    id: 'tag:utilizzo:commestibile',
    themeId: 'theme:utilizzo',
    slug: 'commestibile',
    label: 'Commestibile',
    order: 10,
    origin: 'bundled',
    createdAt: CATALOG_DATE,
    updatedAt: CATALOG_DATE
  }
];

export function cleanTagLabel(value: string): string {
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ');
}

export function tagSlug(value: string): string {
  return cleanTagLabel(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('it')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function buildAssignedTaxonTags(
  themes: TagTheme[],
  definitions: TagDefinition[],
  assignments: TaxonTagAssignment[]
): Map<string, AssignedTaxonTag[]> {
  const themesById = new Map(themes.map((theme) => [theme.id, theme]));
  const definitionsById = new Map(definitions.map((definition) => [definition.id, definition]));
  const result = new Map<string, AssignedTaxonTag[]>();

  for (const assignment of assignments) {
    const definition = definitionsById.get(assignment.tagId);
    const theme = definition ? themesById.get(definition.themeId) : undefined;
    if (!definition || !theme) continue;
    const entry: AssignedTaxonTag = {
      themeId: theme.id,
      themeLabel: theme.label,
      themeColor: theme.color,
      themeOrder: theme.order,
      tagId: definition.id,
      tagLabel: definition.label,
      tagOrder: definition.order
    };
    const current = result.get(assignment.taxonId) ?? [];
    current.push(entry);
    result.set(assignment.taxonId, current);
  }

  for (const tags of result.values()) {
    tags.sort(
      (first, second) =>
        first.themeOrder - second.themeOrder ||
        first.tagOrder - second.tagOrder ||
        first.tagLabel.localeCompare(second.tagLabel, 'it')
    );
  }
  return result;
}
