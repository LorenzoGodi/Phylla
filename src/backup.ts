import { exportDB, importInto, peakImportFile, type DexieExportJsonMeta } from 'dexie-export-import';
import { z } from 'zod';
import { DATABASE_VERSION, db, normalizeStoredRanks } from './db';

const metaSchema = z.object({
  formatName: z.literal('dexie'),
  formatVersion: z.literal(1),
  data: z.object({
    databaseName: z.string(),
    databaseVersion: z.literal(DATABASE_VERSION),
    tables: z.array(z.object({ name: z.string(), schema: z.string(), rowCount: z.number() }))
  })
});

// Only the tables whose topology decides whether the tree can be drawn.
const contentSchema = z.object({
  data: z.object({
    data: z.array(z.object({ tableName: z.string(), rows: z.array(z.unknown()) }))
  })
});
const nodeRowSchema = z.object({ id: z.string(), canonicalName: z.string().nullish() });
const placementRowSchema = z.object({
  id: z.string(),
  childId: z.string(),
  parentId: z.string(),
  status: z.string()
});
const layoutRowSchema = z.object({ id: z.string(), collapsedIds: z.array(z.string()) });

export interface BackupSummary {
  databaseVersion: number;
  tables: Array<{ name: string; rows: number }>;
  totalRows: number;
}

function timestamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}

export async function createBackup(): Promise<Blob> {
  return exportDB(db, { prettyJson: false });
}

export async function downloadBackup(prefix = 'phylla-backup'): Promise<void> {
  downloadBlob(await createBackup(), `${prefix}-${timestamp()}.phylla`);
}

function readText(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Lettura del file non riuscita'));
    reader.readAsText(file);
  });
}

/**
 * Why the tree in a backup could not be drawn, or null. Mirrors what the
 * Poster needs: one active parent per taxon, existing endpoints, no cycles and
 * collapsed branches that exist.
 */
function topologyProblem(
  nodes: z.infer<typeof nodeRowSchema>[],
  placements: z.infer<typeof placementRowSchema>[],
  layouts: z.infer<typeof layoutRowSchema>[]
): string | null {
  const nameById = new Map(nodes.map((node) => [node.id, node.canonicalName ?? null]));
  const nameOf = (id: string) => nameById.get(id) ?? `uno snodo anonimo (${id})`;
  const parentByChild = new Map<string, string>();
  for (const placement of placements) {
    if (placement.status !== 'active' && placement.status !== 'local_override') continue;
    if (!nameById.has(placement.childId)) {
      return `Il backup contiene una relazione per un taxon mancante (${placement.childId}).`;
    }
    if (!nameById.has(placement.parentId)) {
      return `Il backup colloca ${nameOf(placement.childId)} sotto un taxon mancante (${placement.parentId}).`;
    }
    if (placement.childId === placement.parentId) {
      return `Il backup rende ${nameOf(placement.childId)} genitore di sé stesso.`;
    }
    if (parentByChild.has(placement.childId)) {
      return `Il backup assegna più genitori attivi a ${nameOf(placement.childId)}.`;
    }
    parentByChild.set(placement.childId, placement.parentId);
  }

  const acyclic = new Set<string>();
  for (const start of parentByChild.keys()) {
    const path: string[] = [];
    for (let cursor: string | undefined = start; cursor && !acyclic.has(cursor); cursor = parentByChild.get(cursor)) {
      const index = path.indexOf(cursor);
      if (index >= 0) {
        // The walk goes child → parent; name the cycle parent → child, as elsewhere.
        const cycle = [...path.slice(index), cursor].reverse();
        return `Il backup contiene un ciclo: ${cycle.map(nameOf).join(' → ')}.`;
      }
      path.push(cursor);
    }
    for (const id of path) acyclic.add(id);
  }

  const missing = layouts.flatMap((layout) => layout.collapsedIds.filter((id) => !nameById.has(id)));
  if (missing.length) return `Il backup comprime rami che non esistono (${missing.join(', ')}).`;
  return null;
}

export async function inspectBackup(file: Blob): Promise<BackupSummary> {
  let parsed: z.infer<typeof metaSchema>;
  let problem: string | null;
  try {
    const meta: DexieExportJsonMeta = await peakImportFile(file);
    parsed = metaSchema.parse(meta);
    const content = contentSchema.parse(JSON.parse(await readText(file)));
    const rowsOf = (tableName: string) =>
      content.data.data.filter((table) => table.tableName === tableName).flatMap((table) => table.rows);
    problem = topologyProblem(
      z.array(nodeRowSchema).parse(rowsOf('nodes')),
      z.array(placementRowSchema).parse(rowsOf('placements')),
      z.array(layoutRowSchema).parse(rowsOf('layoutStates'))
    );
  } catch {
    throw new Error('Il file non è un backup Phylla valido');
  }
  // Rejected before restoreBackup clears anything: the Poster could not draw it.
  if (problem) throw new Error(problem);
  return {
    databaseVersion: parsed.data.databaseVersion,
    tables: parsed.data.tables.map((table) => ({ name: table.name, rows: table.rowCount })),
    totalRows: parsed.data.tables.reduce((sum, table) => sum + table.rowCount, 0)
  };
}

export async function restoreBackup(file: Blob): Promise<BackupSummary> {
  const summary = await inspectBackup(file);
  await downloadBackup('phylla-prima-del-ripristino');
  await importInto(db, file, {
    acceptVersionDiff: false,
    acceptNameDiff: true,
    acceptMissingTables: false,
    clearTablesBeforeImport: true,
    overwriteValues: true,
    noTransaction: false
  });
  // A backup may predate rank normalisation; the Poster reads only its own keys.
  await normalizeStoredRanks();
  return summary;
}
