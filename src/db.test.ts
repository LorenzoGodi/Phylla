import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ScientificNode } from './types';
import {
  applyPlacementProposal,
  ensureSeeded,
  getOrCreatePosterLayout,
  normalizeStoredRanks,
  PhyllaDatabase,
  restoreImportedPlacement,
  saveTaxonTagSelection,
  seed,
  validatePlacementChange
} from './db';

let database: PhyllaDatabase;
const byName = (name: string) => seed.nodes.find((node) => node.canonicalName === name)!;
const move = (nodeName: string, parentName: string, rationale = `Prova ${nodeName} → ${parentName}`) =>
  applyPlacementProposal(
    {
      nodeId: byName(nodeName).id,
      proposedParentId: byName(parentName).id,
      sourceUrl: 'https://example.org/prova',
      rationale
    },
    database
  );

beforeEach(async () => {
  database = new PhyllaDatabase(`phylla-test-${crypto.randomUUID()}`);
  await ensureSeeded(database);
});

afterEach(async () => {
  await database.delete();
});

describe('database locale', () => {
  it('inizializza il seed una sola volta', async () => {
    await ensureSeeded(database);
    expect(await database.nodes.count()).toBe(seed.stats.nodes);
    expect(await database.placements.count()).toBe(seed.stats.placements);
    expect(await database.layoutStates.count()).toBe(1);
    expect((await database.layoutStates.toArray()).map((layout) => layout.id)).toEqual(['poster']);
    expect(await database.appMeta.get('nodeAppearance')).toEqual({ key: 'nodeAppearance', value: 'compact' });
    expect((await database.appMeta.get('curatedEnrichmentVersion'))?.value).toBe('curated-enrichment-2026-07-19-v1');
    expect(await database.tagThemes.count()).toBe(5);
    expect(await database.tagDefinitions.count()).toBe(14);
    expect(await database.taxonTagAssignments.count()).toBe(0);
    expect((await database.appMeta.get('tagCatalogVersion'))?.value).toBe('botanical-tags-2026-07-19-v1');
    const ginkgo = await database.nodes.get('legacy-0014');
    expect(ginkgo?.commonNames.filter((name) => name === 'Ginco')).toHaveLength(1);
  });

  it('salva tag predefiniti e personali senza confonderli con le etichette degli esemplari', async () => {
    const ginkgo = seed.nodes.find((node) => node.canonicalName === 'Ginkgo biloba')!;
    await database.specimens.add({
      id: 'specimen-with-flat-label',
      taxonId: ginkgo.id,
      displayName: 'Ginkgo personale',
      eventType: 'observation',
      eventDate: null,
      location: '',
      notes: '',
      tags: ['balcone'],
      createdAt: '2026-07-19T00:00:00.000Z',
      updatedAt: '2026-07-19T00:00:00.000Z'
    });

    await saveTaxonTagSelection(
      {
        taxonId: ginkgo.id,
        selectedTagIds: ['tag:fogliame:sempreverde'],
        customTag: { themeLabel: '  Collezione ', tagLabel: ' Preferita  ' }
      },
      database
    );

    const customTheme = await database.tagThemes.where('slug').equals('collezione').first();
    const customTag = await database.tagDefinitions
      .where('[themeId+slug]')
      .equals([customTheme!.id, 'preferita'])
      .first();
    expect(customTheme).toMatchObject({ label: 'Collezione', origin: 'user' });
    expect(customTag).toMatchObject({ label: 'Preferita', origin: 'user' });
    expect(
      (await database.taxonTagAssignments.where('taxonId').equals(ginkgo.id).toArray()).map(
        (assignment) => assignment.tagId
      )
    ).toEqual(expect.arrayContaining(['tag:fogliame:sempreverde', customTag!.id]));
    expect((await database.specimens.get('specimen-with-flat-label'))?.tags).toEqual(['balcone']);

    await ensureSeeded(database);
    expect(await database.tagThemes.where('slug').equals('collezione').count()).toBe(1);
    expect(await database.tagDefinitions.where('[themeId+slug]').equals([customTheme!.id, 'preferita']).count()).toBe(
      1
    );
  });

  it('sostituisce atomicamente le assegnazioni e impedisce i duplicati taxon-tag', async () => {
    const taxon = seed.nodes.find((node) => node.canonicalName === 'Ginkgo biloba')!;
    await saveTaxonTagSelection(
      {
        taxonId: taxon.id,
        selectedTagIds: ['tag:fogliame:sempreverde', 'tag:sicurezza:velenosa']
      },
      database
    );
    await saveTaxonTagSelection({ taxonId: taxon.id, selectedTagIds: ['tag:fogliame:sempreverde'] }, database);
    const assignments = await database.taxonTagAssignments.where('taxonId').equals(taxon.id).toArray();
    expect(assignments).toHaveLength(1);
    expect(assignments[0].tagId).toBe('tag:fogliame:sempreverde');
    await expect(
      database.taxonTagAssignments.add({
        ...assignments[0],
        id: 'duplicate-assignment'
      })
    ).rejects.toThrow();
  });

  it('migra un database v1 preservando dati ed etichette esemplare', async () => {
    const name = `phylla-v1-upgrade-${crypto.randomUUID()}`;
    const legacy = new Dexie(name);
    legacy.version(1).stores({
      nodes: 'id, canonicalName, rank, verificationStatus, *commonNames',
      specimens: 'id, taxonId, displayName, *tags, updatedAt',
      appMeta: 'key'
    });
    await legacy.open();
    const legacyNode = {
      ...seed.nodes.find((node) => node.canonicalName === 'Ginkgo biloba')!,
      id: 'legacy-preserved-node'
    };
    await legacy.table('nodes').put(legacyNode);
    await legacy.table('specimens').put({
      id: 'legacy-specimen',
      taxonId: legacyNode.id,
      displayName: 'Prima della v2',
      eventType: 'observation',
      eventDate: null,
      location: '',
      notes: '',
      tags: ['storica'],
      createdAt: '2026-07-19T00:00:00.000Z',
      updatedAt: '2026-07-19T00:00:00.000Z'
    });
    await legacy.table('appMeta').bulkPut([
      { key: 'seeded', value: true },
      { key: 'datasetVersion', value: seed.datasetVersion }
    ]);
    legacy.close();

    const upgraded = new PhyllaDatabase(name);
    try {
      await upgraded.open();
      await ensureSeeded(upgraded);
      expect(await upgraded.nodes.get(legacyNode.id)).toBeDefined();
      expect((await upgraded.specimens.get('legacy-specimen'))?.tags).toEqual(['storica']);
      expect(await upgraded.tagThemes.count()).toBe(5);
      expect(await upgraded.tagDefinitions.count()).toBe(14);
      expect(await upgraded.taxonTagAssignments.count()).toBe(0);
    } finally {
      await upgraded.delete();
    }
  });

  it('applica la revisione al database esistente senza sovrascrivere dati personali o override', async () => {
    const reviewed = seed.nodes.find(
      (node) => node.canonicalName === 'Ginkgo biloba' && node.verificationStatus === 'verified_source'
    )!;
    const personalNote = seed.nodes.find((node) => node.canonicalName === 'Pilea peperomioides')!;
    const overridden = seed.nodes.find(
      (node) => node.canonicalName === 'Solanum' && node.verificationStatus === 'verified_source'
    )!;
    await database.nodes.update(reviewed.id, {
      authorship: null,
      commonNames: reviewed.commonNames.filter((name) => name !== 'Ginco'),
      note: null,
      verificationStatus: 'legacy_review',
      externalIds: {},
      sourceIds: reviewed.sourceIds.filter((sourceId) => sourceId !== 'treccani-ginco')
    });
    await database.nodes.update(personalNote.id, {
      commonNames: ['Moneta di Lorenzo'],
      note: 'Nota personale da preservare',
      sourceIds: personalNote.sourceIds.filter((sourceId) => sourceId !== 'uzh-vetpharm-pilea-peperomioides')
    });
    await database.nodes.update(overridden.id, { verificationStatus: 'local_override' });
    await database.appMeta.put({ key: 'datasetVersion', value: 'legacy-2026-05-18' });
    await database.specimens.add({
      id: 'specimen-review-migration',
      taxonId: reviewed.id,
      displayName: 'Ginkgo personale',
      eventType: 'observation',
      eventDate: null,
      location: 'Terrazzo',
      notes: 'Da preservare',
      tags: ['personale'],
      createdAt: '2026-07-19T00:00:00.000Z',
      updatedAt: '2026-07-19T00:00:00.000Z'
    });

    await ensureSeeded(database);

    expect(await database.nodes.get(reviewed.id)).toMatchObject({
      verificationStatus: 'verified_source',
      externalIds: reviewed.externalIds,
      authorship: reviewed.authorship,
      commonNames: expect.arrayContaining(['Ginco']),
      note: reviewed.note,
      sourceIds: expect.arrayContaining(['treccani-ginco'])
    });
    expect(await database.nodes.get(personalNote.id)).toMatchObject({
      commonNames: expect.arrayContaining(['Moneta di Lorenzo', 'Pianta delle monete cinesi']),
      note: 'Nota personale da preservare',
      sourceIds: expect.arrayContaining(['uzh-vetpharm-pilea-peperomioides'])
    });
    expect((await database.nodes.get(overridden.id))?.verificationStatus).toBe('local_override');
    expect(await database.specimens.get('specimen-review-migration')).toMatchObject({
      taxonId: reviewed.id,
      displayName: 'Ginkgo personale'
    });
    expect((await database.appMeta.get('scientificReviewSkippedIds'))?.value).toContain(overridden.id);
    expect((await database.appMeta.get('curatedEnrichmentNoteConflictIds'))?.value).toContain(personalNote.id);
    expect((await database.appMeta.get('datasetVersion'))?.value).toBe(seed.datasetVersion);
  });

  it('preserva una nota svuotata intenzionalmente pur documentando il nome comune aggiunto', async () => {
    const rubus = seed.nodes.find((node) => node.canonicalName === 'Rubus ulmifolius')!;
    await database.nodes.update(rubus.id, {
      commonNames: rubus.commonNames.filter((name) => name !== 'Rovo comune'),
      note: null,
      sourceIds: rubus.sourceIds.filter((sourceId) => sourceId !== 'flora-italia-rubus-ulmifolius')
    });
    await database.appMeta.put({ key: 'datasetVersion', value: 'pre-curated-enrichment' });

    await ensureSeeded(database);

    const migrated = await database.nodes.get(rubus.id);
    expect(migrated?.note).toBeNull();
    expect(migrated?.commonNames).toContain('Rovo comune');
    expect(migrated?.sourceIds).toContain('flora-italia-rubus-ulmifolius');
    expect((await database.appMeta.get('curatedEnrichmentNoteConflictIds'))?.value).toContain(rubus.id);
  });

  it('arricchisce l’identità invariata senza annullare un override topologico', async () => {
    const ginkgo = seed.nodes.find((node) => node.canonicalName === 'Ginkgo biloba')!;
    const placement = await database.placements.where('childId').equals(ginkgo.id).first();
    await database.nodes.update(ginkgo.id, {
      commonNames: ginkgo.commonNames.filter((name) => name !== 'Ginco'),
      note: null,
      verificationStatus: 'local_override',
      sourceIds: ginkgo.sourceIds.filter((sourceId) => sourceId !== 'treccani-ginco')
    });
    await database.placements.update(placement!.id, { status: 'local_override' });
    await database.appMeta.put({ key: 'datasetVersion', value: 'pre-curated-enrichment' });

    await ensureSeeded(database);

    expect(await database.nodes.get(ginkgo.id)).toMatchObject({
      verificationStatus: 'local_override',
      commonNames: expect.arrayContaining(['Ginco']),
      note: ginkgo.note
    });
    expect((await database.placements.get(placement!.id))?.status).toBe('local_override');
  });

  it('salta un arricchimento quando il rango locale non coincide più', async () => {
    const pilea = seed.nodes.find((node) => node.canonicalName === 'Pilea peperomioides')!;
    await database.nodes.update(pilea.id, {
      rank: 'genus',
      commonNames: [],
      note: null,
      sourceIds: pilea.sourceIds.filter((sourceId) => sourceId !== 'uzh-vetpharm-pilea-peperomioides')
    });
    await database.appMeta.put({ key: 'datasetVersion', value: 'pre-curated-enrichment' });

    await ensureSeeded(database);

    const migrated = await database.nodes.get(pilea.id);
    expect(migrated?.commonNames).not.toContain('Pianta delle monete cinesi');
    expect(migrated?.note).toBeNull();
    expect(migrated?.sourceIds).not.toContain('uzh-vetpharm-pilea-peperomioides');
    expect((await database.appMeta.get('curatedEnrichmentSkippedIds'))?.value).toContain(pilea.id);
  });

  it('riporta al vocabolario del Poster i ranghi salvati come li scrive una fonte, una sola volta', async () => {
    expect(await normalizeStoredRanks(database)).toBe(0);
    const added = (id: string, kind: ScientificNode['kind'], rank: string | null): ScientificNode => ({
      ...byName('Larix decidua'),
      id,
      kind,
      rank,
      canonicalName: id
    });
    await database.nodes.bulkAdd([
      added('aggiunto-specie', 'taxon', 'species'),
      added('aggiunto-senza-rango', 'taxon', 'no rank'),
      added('aggiunto-clade', 'clade', null),
      added('aggiunta-varieta', 'taxon', 'variety'),
      added('aggiunto-genere', 'taxon', 'GENUS')
    ]);

    expect(await normalizeStoredRanks(database)).toBe(5);
    const stored = await database.nodes.bulkGet([
      'aggiunto-specie',
      'aggiunto-senza-rango',
      'aggiunto-clade',
      'aggiunta-varieta',
      'aggiunto-genere'
    ]);
    expect(stored.map((node) => [node?.kind, node?.rank, node?.sourceRank])).toEqual([
      ['taxon', 'specie', 'species'],
      ['clade', 'clade', 'no rank'],
      ['clade', 'clade', undefined],
      ['taxon', 'sottospecie', 'variety'],
      ['taxon', 'genere', 'genus']
    ]);

    const snapshot = await database.nodes.toArray();
    expect(await normalizeStoredRanks(database)).toBe(0);
    expect(await database.nodes.toArray()).toEqual(snapshot);
    for (const node of seed.nodes) {
      expect((await database.nodes.get(node.id))?.rank, node.id).toBe(node.rank);
    }
  });

  it('normalizza i ranghi salvati all’avvio di un database già inizializzato', async () => {
    await database.nodes.add({ ...byName('Larix decidua'), id: 'aggiunto-prima', rank: 'species' });
    await ensureSeeded(database);
    expect(await database.nodes.get('aggiunto-prima')).toMatchObject({ rank: 'specie', sourceRank: 'species' });
  });

  it('ricrea il layout Poster predefinito quando manca', async () => {
    await database.layoutStates.delete('poster');
    const layout = await getOrCreatePosterLayout(database);
    expect(layout.id).toBe('poster');
    expect(await database.layoutStates.get('poster')).toEqual(layout);
  });

  it('rifiuta un override che crea un ciclo', async () => {
    const root = seed.nodes.find((node) => node.canonicalName === 'Eukaryota')!;
    const descendant = seed.nodes.find((node) => node.canonicalName === 'Ginkgo biloba')!;
    const validation = await validatePlacementChange(root.id, descendant.id, database);
    expect(validation.valid).toBe(false);
    expect(validation.reason).toMatch(/ciclo/i);
  });

  it('accetta salti di rango quando non introducono cicli', async () => {
    const species = seed.nodes.find((node) => node.canonicalName === 'Ginkgo biloba')!;
    const clade = seed.nodes.find((node) => node.canonicalName === 'Gimnosperme')!;
    const validation = await validatePlacementChange(species.id, clade.id, database);
    expect(validation.valid).toBe(true);
  });

  it('rifiuta un genitore dello stesso rango formale', async () => {
    const family = seed.nodes.find((node) => node.canonicalName === 'Ginkgoaceae')!;
    const otherFamily = seed.nodes.find((node) => node.canonicalName === 'Pinaceae')!;
    const validation = await validatePlacementChange(family.id, otherFamily.id, database);
    expect(validation.valid).toBe(false);
    expect(validation.reason).toMatch(/rango tassonomico superiore/i);
  });

  it('confronta i ranghi nel vocabolario del Poster anche su righe scritte come nella fonte', async () => {
    // Rows added before ranks were normalised, not yet rewritten by a start-up.
    await database.nodes.bulkAdd([
      { ...byName('Larix'), id: 'genere-della-fonte', canonicalName: 'Genus fontis', rank: 'GENUS' },
      { ...byName('Larix decidua'), id: 'specie-della-fonte', canonicalName: 'Species fontis', rank: 'species' }
    ]);
    const validation = await validatePlacementChange('genere-della-fonte', 'specie-della-fonte', database);
    expect(validation).toMatchObject({
      valid: false,
      reason: 'Il genitore deve appartenere a un rango tassonomico superiore.'
    });
  });

  it('rifiuta gli spostamenti che il Poster non potrebbe disegnare', async () => {
    const cladeUnderGenus = await validatePlacementChange(byName('Gimnosperme').id, byName('Monstera').id, database);
    expect(cladeUnderGenus).toMatchObject({ valid: false, impactedDescendants: 25 });
    expect(cladeUnderGenus.reason).toBe(
      'Il ramo contiene taxa di rango classe: non può stare sotto Monstera (colonna genere).'
    );

    // Angiosperme is drawn in the CLASSE column, and so are the clades below it.
    const classUnderAnchor = await validatePlacementChange(
      byName('Cycadopsida').id,
      byName('Angiosperme').id,
      database
    );
    expect(classUnderAnchor.valid).toBe(false);
    expect(classUnderAnchor.reason).toMatch(/rango classe: non può stare sotto Angiosperme \(colonna classe\)/);
    const classUnderClade = await validatePlacementChange(byName('Cycadopsida').id, byName('rosidi').id, database);
    expect(classUnderClade.valid).toBe(false);
    expect(classUnderClade.reason).toMatch(/sotto rosidi, che nel Poster discende da Angiosperme/);
  });

  it('accoda il taxon spostato dopo i figli del nuovo genitore', async () => {
    // Larix decidua had order 0 under Larix; Pinaceae already has Larix at 0.
    await move('Larix decidua', 'Pinaceae');
    const override = await database.placements
      .where('[childId+status]')
      .equals([byName('Larix decidua').id, 'local_override'])
      .first();
    expect(override).toMatchObject({ parentId: byName('Pinaceae').id, order: 1 });
  });

  it('accetta lo spostamento di un clade sotto un altro clade disegnabile', async () => {
    const validation = await validatePlacementChange(byName('magnoliidi').id, byName('rosidi').id, database);
    expect(validation).toMatchObject({ valid: true, reason: null });
  });

  it('non attribuisce alla proposta un albero già impossibile da disegnare', async () => {
    // Corrupted directly in IndexedDB: the Poster cannot draw the current tree.
    const gymnosperms = seed.placements.find((placement) => placement.childId === byName('Gimnosperme').id)!;
    await database.placements.update(gymnosperms.id, { parentId: byName('Monstera').id });
    const validation = await validatePlacementChange(byName('magnoliidi').id, byName('rosidi').id, database);
    expect(validation).toMatchObject({ valid: true, reason: null });
  });

  it('ripristina la collocazione importata dopo spostamenti locali', async () => {
    const larch = byName('Larix decidua');
    const imported = seed.placements.find((placement) => placement.childId === larch.id)!;
    await move('Larix decidua', 'Pinaceae');
    // Proposing the old parent again still leaves an override behind.
    await move('Larix decidua', 'Larix');
    expect(await database.nodes.get(larch.id)).toMatchObject({ verificationStatus: 'local_override' });
    expect((await database.placements.get(imported.id))?.status).toBe('replaced');

    const restore = await restoreImportedPlacement(larch.id, database);
    expect(restore).toMatchObject({
      kind: 'restore',
      proposedParentId: imported.parentId,
      sourceId: null,
      status: 'applied',
      previousVerificationStatus: 'local_override'
    });
    const current = (await database.placements.where('childId').equals(larch.id).toArray()).filter(
      (placement) => placement.status !== 'replaced'
    );
    expect(current).toEqual([expect.objectContaining({ id: imported.id, status: 'active' })]);
    expect((await database.placements.get(imported.id))?.replacedAt).toBeUndefined();
    // The status and sources it had before the first move, not after the second.
    expect(await database.nodes.get(larch.id)).toMatchObject({
      verificationStatus: larch.verificationStatus,
      sourceIds: larch.sourceIds
    });

    const history = await database.proposals.where('nodeId').equals(larch.id).sortBy('createdAt');
    expect(history.map((proposal) => proposal.kind)).toEqual(['move', 'move', 'restore']);
    expect(history[0].previousVerificationStatus).toBe('verified_source');
    expect(await database.sources.where('provider').equals('user').count()).toBe(2);
    await expect(restoreImportedPlacement(larch.id, database)).rejects.toThrow(/non ha una collocazione locale/);

    // Back on its imported placement, it receives bundled review updates again.
    await database.appMeta.put({ key: 'datasetVersion', value: 'revisione-precedente' });
    await ensureSeeded(database);
    expect((await database.appMeta.get('scientificReviewSkippedIds'))?.value).not.toContain(larch.id);
  });

  it('ripristina lo stato che il taxon aveva prima dell’ultima serie di spostamenti', async () => {
    const larch = byName('Larix decidua');
    // An install from before the bundled review confirmed it.
    await database.nodes.update(larch.id, { verificationStatus: 'legacy_review' });
    await move('Larix decidua', 'Pinaceae');
    await restoreImportedPlacement(larch.id, database);
    expect(await database.nodes.get(larch.id)).toMatchObject({ verificationStatus: 'legacy_review' });

    // A new dataset version confirms it while it sits on its imported placement.
    await database.appMeta.put({ key: 'datasetVersion', value: 'revisione-precedente' });
    await ensureSeeded(database);
    expect(await database.nodes.get(larch.id)).toMatchObject({ verificationStatus: 'verified_source' });

    await move('Larix decidua', 'Pinaceae');
    await move('Larix decidua', 'Larix');
    await restoreImportedPlacement(larch.id, database);
    expect(await database.nodes.get(larch.id)).toMatchObject({
      verificationStatus: 'verified_source',
      sourceIds: larch.sourceIds
    });
    const history = await database.proposals.where('nodeId').equals(larch.id).sortBy('createdAt');
    expect(history.map((proposal) => proposal.kind)).toEqual(['move', 'restore', 'move', 'move', 'restore']);
  });

  it('non ripristina una collocazione diventata un ciclo', async () => {
    await move('magnoliidi', 'Angiosperme');
    await move('mesangiosperme', 'magnoliidi');
    await expect(restoreImportedPlacement(byName('magnoliidi').id, database)).rejects.toThrow(/ciclo/);
    expect((await database.placements.where('childId').equals(byName('magnoliidi').id).toArray()).length).toBe(2);
  });
});
