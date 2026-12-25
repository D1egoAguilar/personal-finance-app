import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import fs from "node:fs";
import path from "node:path";
import * as schema from "./schema";

export type DB = BetterSQLite3Database<typeof schema>;
export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
/** Cualquier cosa que pueda ejecutar consultas: la DB o una transacción abierta. */
export type Exec = DB | Tx;

export type Dataset = "real" | "demo";

export interface DbHandle {
  db: DB;
  sqlite: Database.Database;
  file: string;
  dataset: Dataset | "memory";
}

export const DATA_DIR = path.join(/*turbopackIgnore: true*/ process.cwd(), "data");
export const BACKUP_DIR = path.join(/*turbopackIgnore: true*/ DATA_DIR, "backups");
export const MIGRATIONS_DIR = path.join(process.cwd(), "drizzle");

export function datasetFromEnv(): Dataset {
  const v = process.env.FINANCE_DATASET ?? "real";
  if (v !== "real" && v !== "demo") throw new Error(`FINANCE_DATASET inválido: ${v} (usa real o demo)`);
  return v;
}

export function dbFileFor(dataset: Dataset): string {
  return path.join(/*turbopackIgnore: true*/ DATA_DIR, `${dataset}.db`);
}

export function openDb(file: string, dataset: DbHandle["dataset"]): DbHandle {
  if (file !== ":memory:") fs.mkdirSync(/*turbopackIgnore: true*/ path.dirname(file), { recursive: true });
  const sqlite = new Database(/*turbopackIgnore: true*/ file);
  sqlite.pragma("foreign_keys = ON");
  if (file !== ":memory:") sqlite.pragma("journal_mode = WAL");
  const db = drizzle(sqlite, { schema });
  return { db, sqlite, file, dataset };
}

/** Número de migraciones pendientes (según drizzle/meta/_journal.json). */
export function pendingMigrationCount(handle: DbHandle): number {
  const journalPath = path.join(MIGRATIONS_DIR, "meta", "_journal.json");
  const journal = JSON.parse(fs.readFileSync(/*turbopackIgnore: true*/ journalPath, "utf8")) as { entries: unknown[] };
  const hasTable = handle.sqlite
    .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='__drizzle_migrations'")
    .get();
  const applied = hasTable
    ? (handle.sqlite.prepare("SELECT count(*) AS n FROM __drizzle_migrations").get() as { n: number }).n
    : 0;
  return journal.entries.length - applied;
}

/**
 * Aplica migraciones. Si la base ya tiene datos y hay migraciones pendientes,
 * crea primero una copia de seguridad del archivo (kind = pre_migration).
 */
export async function runMigrations(handle: DbHandle): Promise<void> {
  const pending = pendingMigrationCount(handle);
  if (pending <= 0) return;
  const hasData =
    handle.file !== ":memory:" &&
    handle.sqlite.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='accounts'").get();
  if (hasData) {
    fs.mkdirSync(/*turbopackIgnore: true*/ BACKUP_DIR, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    await handle.sqlite.backup(path.join(/*turbopackIgnore: true*/ BACKUP_DIR, `${handle.dataset}-${stamp}-pre_migration.db`));
  }
  migrate(handle.db, { migrationsFolder: MIGRATIONS_DIR });
}

/** Versión síncrona para pruebas en memoria (no requiere respaldo). */
export function migrateSync(handle: DbHandle): void {
  migrate(handle.db, { migrationsFolder: MIGRATIONS_DIR });
}

// ───────── Singleton para la app (sobrevive al hot-reload de Next en desarrollo) ─────────

const globalForDb = globalThis as unknown as { __financeDb?: Promise<DbHandle> };

export function getHandle(): Promise<DbHandle> {
  if (!globalForDb.__financeDb) {
    globalForDb.__financeDb = (async () => {
      const dataset = datasetFromEnv();
      const handle = openDb(dbFileFor(dataset), dataset);
      await runMigrations(handle);
      const { ensureBaseData } = await import("../services/base-data");
      ensureBaseData(handle.db);
      const { bootstrapPinFromEnv } = await import("../services/auth");
      bootstrapPinFromEnv(handle.db);
      return handle;
    })();
    globalForDb.__financeDb.catch(() => {
      globalForDb.__financeDb = undefined;
    });
  }
  return globalForDb.__financeDb;
}

/** Olvida la conexión actual (p. ej. tras restaurar un respaldo); la siguiente llamada reabre la base. */
export async function resetHandle(): Promise<void> {
  const current = globalForDb.__financeDb;
  globalForDb.__financeDb = undefined;
  if (!current) return;
  try {
    const h = await current;
    if (h.sqlite.open) h.sqlite.close();
  } catch {
    // ya estaba cerrada o nunca abrió
  }
}

export async function getDb(): Promise<DB> {
  return (await getHandle()).db;
}
