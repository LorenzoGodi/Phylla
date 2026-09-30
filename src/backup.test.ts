import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { importInto } from 'dexie-export-import';
import { createBackup, inspectBackup, restoreBackup } from './backup';
import { db, ensureSeeded, saveTaxonTagSelection, seed } from './db';
import type { LayoutState, Placement } from './types';

interface ExportedTable {
  tableName: string;
  rows: unknown[];
}

/** A backup of the current database whose rows were edited by hand. */
async function editedBackup(edit: (tables: { placements: Placement[]; layoutStates: LayoutState[] }) => void) {
  const json = JSON.parse(await readBlob(await createBackup())) as { data: { data: ExportedTable[] } };
  const rowsOf = <T>(name: string) => json.data.data.find((table) => table.tableName === name)!.rows as T[];
  edit({ placements: rowsOf<Placement>('placements'), layoutStates: rowsOf<LayoutState>('layoutStates') });
  return new Blob([JSON.stringify(json)]);
}

function readBlob(blob: Blob): Promise<string> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsText(blob);
  });
}

const idOf = (name: string) => seed.nodes.find((node) => node.canonicalName === name)!.id;
const placementOf = (placements: Placement[], name: string) =>
  placements.find((placement) => placement.childId === idOf(name) && placement.status === 'active')!;

beforeEach(async () => {
  await db.delete();
  await db.open();
  await ensureSeeded();
});

afterEach(async () => {
  await db.delete();
});

describe('backup Phylla', () => {
  it('contiene tutte le tabelle e i dati del seed', async () => {
    const summary = await inspectBackup(await createBackup());
    expect(summary.databaseVersion).toBe(2);
    expect(summary.tables.find((table) => table.name === 'nodes')?.rows).toBe(seed.stats.nodes);
    expect(summary.tables.find((table) => table.name === 'placements')?.rows).toBe(seed.stats.placements);
    expect(summary.tables.find((table) => table.name === 'tagThemes')?.rows).toBe(5);
    expect(summary.tables.find((table) => table.name === 'tagDefinitions')?.rows).toBe(14);
    expect(summary.tables.find((table) => table.name === 'taxonTagAssignments')?.rows).toBe(0);
  });

  it('rifiuta un file non valido senza toccare il database', async () => {
    await expect(inspectBackup(new Blob(['non è un backup']))).rejects.toThrow(/backup Phylla valido/i);
    expect(await db.nodes.count()).toBe(seed.stats.nodes);
  });

  it('rifiuta un albero che il Poster non può disegnare, nominando i taxa, prima di toccare il database', async () => {
    const cases: Array<[(tables: { placements: Placement[]; layoutStates: LayoutState[] }) => void, RegExp]> = [
      [
        ({ placements }) => placements.push({ ...placementOf(placements, 'Larix decidua'), id: 'secondo-genitore' }),
        /più genitori attivi a Larix decidua/
      ],
      [
        ({ placements }) => {
          placementOf(placements, 'Pinaceae').parentId = idOf('Larix decidua');
        },
        /ciclo: Pinaceae → Larix → Larix decidua → Pinaceae\./
      ],
      [
        ({ placements }) => {
          placementOf(placements, 'Pinaceae').parentId = idOf('Pinaceae');
        },
        /Pinaceae genitore di sé stesso/
      ],
      [
        ({ placements }) => {
          placementOf(placements, 'Pinaceae').parentId = 'taxon-mancante';
        },
        /Pinaceae sotto un taxon mancante/
      ],
      [
        ({ layoutStates }) => {
          layoutStates[0].collapsedIds = ['taxon-mancante'];
        },
        /comprime rami che non esistono/
      ]
    ];
    for (const [edit, reason] of cases) {
      const backup = await editedBackup(edit);
      await expect(inspectBackup(backup)).rejects.toThrow(reason);
      await expect(restoreBackup(backup)).rejects.toThrow(reason);
    }

    expect(await db.placements.count()).toBe(seed.stats.placements);
    expect((await db.placements.get(placementOf(seed.placements, 'Pinaceae').id))?.parentId).toBe(idOf('Pinales'));
    expect((await db.layoutStates.get('poster'))?.collapsedIds).toEqual([]);
  });

  it('ripristina un backup con ranghi scritti come nella fonte nel vocabolario del Poster', async () => {
    // A taxon added before ranks were normalised, saved in the backup as such.
    const larch = seed.nodes.find((node) => node.canonicalName === 'Larix decidua')!;
    await db.nodes.add({ ...larch, id: 'aggiunto-prima', canonicalName: 'Larix kaempferi', rank: 'species' });
    await db.placements.add({
      ...placementOf(seed.placements, 'Larix decidua'),
      id: 'aggiunto-prima-sotto-larix',
      childId: 'aggiunto-prima',
      order: 1
    });
    const backup = await createBackup();

    // restoreBackup first downloads a safety copy; jsdom cannot follow the link.
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    try {
      await restoreBackup(backup);
      expect(click).toHaveBeenCalledOnce();
    } finally {
      click.mockRestore();
    }
    expect(await db.nodes.get('aggiunto-prima')).toMatchObject({
      kind: 'taxon',
      rank: 'specie',
      sourceRank: 'species'
    });
    expect(await db.nodes.count()).toBe(seed.stats.nodes + 1);
  });

  it('esegue un round-trip atomico conservando tutte le tabelle', async () => {
    const taxon = seed.nodes.find((node) => node.canonicalName === 'Ginkgo biloba')!;
    await saveTaxonTagSelection({
      taxonId: taxon.id,
      selectedTagIds: ['tag:fogliame:sempreverde'],
      customTag: { themeLabel: 'Collezione', tagLabel: 'Preferita' }
    });
    const blob = await createBackup();
    await db.transaction('rw', db.tables, async () => Promise.all(db.tables.map((table) => table.clear())));
    expect(await db.nodes.count()).toBe(0);

    await importInto(db, blob, {
      clearTablesBeforeImport: true,
      acceptNameDiff: true,
      acceptVersionDiff: false,
      acceptMissingTables: false,
      acceptChangedPrimaryKey: false
    });

    expect(await db.nodes.count()).toBe(seed.stats.nodes);
    expect(await db.placements.count()).toBe(seed.stats.placements);
    expect(await db.layoutStates.count()).toBe(1);
    expect(await db.tagThemes.where('slug').equals('collezione').count()).toBe(1);
    expect((await db.tagDefinitions.toArray()).filter((tag) => tag.slug === 'preferita')).toHaveLength(1);
    expect(await db.taxonTagAssignments.where('taxonId').equals(taxon.id).count()).toBe(2);
    expect(await db.appMeta.get('nodeAppearance')).toEqual({ key: 'nodeAppearance', value: 'compact' });
    expect(await db.appMeta.get('datasetVersion')).toEqual({
      key: 'datasetVersion',
      value: seed.datasetVersion
    });
  });
});
