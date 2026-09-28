import { exportDB, importInto, peakImportFile, type DexieExportJsonMeta } from 'dexie-export-import';
import { z } from 'zod';
import { DATABASE_VERSION, db } from './db';

const metaSchema = z.object({
  formatName: z.literal('dexie'),
  formatVersion: z.literal(1),
  data: z.object({
    databaseName: z.string(),
    databaseVersion: z.literal(DATABASE_VERSION),
    tables: z.array(z.object({ name: z.string(), schema: z.string(), rowCount: z.number() }))
  })
});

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

export async function inspectBackup(file: Blob): Promise<BackupSummary> {
  let parsed: z.infer<typeof metaSchema>;
  try {
    const meta: DexieExportJsonMeta = await peakImportFile(file);
    parsed = metaSchema.parse(meta);
  } catch {
    throw new Error('Il file non è un backup Phylla valido');
  }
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
  return summary;
}
