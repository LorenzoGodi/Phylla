import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { importInto } from 'dexie-export-import';
import { createBackup, inspectBackup } from './backup';
import { db, ensureSeeded, saveTaxonTagSelection, seed } from './db';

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

  it('esegue un round-trip atomico conservando tutte le tabelle', async () => {
    const taxon = seed.nodes.find((node) => node.canonicalName === 'Ginkgo biloba')!;
    await saveTaxonTagSelection({
      taxonId: taxon.id,
      selectedTagIds: ['tag:fogliame:sempreverde'],
      customTag: { themeLabel: 'Collezione', tagLabel: 'Preferita' }
    });
    const blob = await createBackup();
    await db.transaction(
      'rw',
      db.tables,
      async () => Promise.all(db.tables.map((table) => table.clear()))
    );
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
