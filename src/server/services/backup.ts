import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { and, desc, eq, gt, sql } from "drizzle-orm";
import * as schema from "../db/schema";
import { BACKUP_DIR, type DbHandle, type Exec } from "../db/client";
import { audit } from "./audit";

export type BackupKind = (typeof schema.backups.kind.enumValues)[number];

/** Ruta guardada en la tabla: relativa al proyecto si está dentro, absoluta si no. */
function storedPath(file: string): string {
  const rel = path.relative(process.cwd(), file);
  return rel.startsWith("..") || path.isAbsolute(rel) ? file : rel;
}
export function resolveBackupPath(filePath: string): string {
  return path.resolve(/*turbopackIgnore: true*/ process.cwd(), filePath);
}

function sha256File(file: string): { sha256: string; size: number } {
  const buf = fs.readFileSync(/*turbopackIgnore: true*/ file);
  return { sha256: createHash("sha256").update(buf).digest("hex"), size: buf.length };
}

/** Copia consistente del archivo SQLite (API de backup en línea de SQLite). */
export async function createBackup(
  handle: DbHandle,
  kind: BackupKind = "manual",
  note?: string,
  dir: string = BACKUP_DIR,
): Promise<{ id: string; file: string; sizeBytes: number; sha256: string }> {
  if (handle.file === ":memory:") throw new Error("No se respalda una base en memoria.");
  fs.mkdirSync(/*turbopackIgnore: true*/ dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const file = path.join(/*turbopackIgnore: true*/ dir, `${handle.dataset}-${stamp}-${kind}.db`);
  await handle.sqlite.backup(file);
  const { sha256, size } = sha256File(file);
  const row = handle.db
    .insert(schema.backups)
    .values({ filePath: storedPath(file), sizeBytes: size, sha256, kind, note: note ?? null })
    .returning()
    .get();
  return { id: row.id, file, sizeBytes: size, sha256 };
}

export function listBackups(ex: Exec) {
  return ex
    .select()
    .from(schema.backups)
    .orderBy(desc(schema.backups.createdAt))
    .all()
    .map((b) => ({ ...b, exists: fs.existsSync(/*turbopackIgnore: true*/ resolveBackupPath(b.filePath)) }));
}

/**
 * Registra en la tabla los archivos de respaldo de este conjunto que existan en la carpeta
 * pero no estén en la base (p. ej. después de restaurar una copia anterior).
 */
export function syncBackupFiles(handle: DbHandle, dir: string = BACKUP_DIR): number {
  if (!fs.existsSync(/*turbopackIgnore: true*/ dir)) return 0;
  const known = new Set(handle.db.select({ p: schema.backups.filePath }).from(schema.backups).all().map((r) => path.basename(r.p)));
  const re = new RegExp(`^${handle.dataset}-(\\d{4}-\\d{2}-\\d{2}T\\d{2}-\\d{2}-\\d{2}-\\d{3}Z)-(manual|auto|pre_restore|pre_migration)\\.db$`);
  let added = 0;
  for (const name of fs.readdirSync(/*turbopackIgnore: true*/ dir).sort()) {
    const m = re.exec(name);
    if (!m || known.has(name)) continue;
    const file = path.join(/*turbopackIgnore: true*/ dir, name);
    const { sha256, size } = sha256File(file);
    const iso = (m[1] ?? "").replace(/T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/, "T$1:$2:$3.$4Z");
    handle.db
      .insert(schema.backups)
      .values({ filePath: storedPath(file), sizeBytes: size, sha256, kind: m[2] as BackupKind, createdAt: iso, note: "Registrado desde la carpeta de respaldos" })
      .run();
    added++;
  }
  return added;
}

/** Revisa un archivo de respaldo sin modificarlo: integridad SQLite y que sea una base de esta app. */
export function inspectBackupFile(file: string): { ok: true; accounts: number; transactions: number } | { ok: false; error: string } {
  if (!fs.existsSync(/*turbopackIgnore: true*/ file)) return { ok: false, error: "El archivo no existe." };
  let db: Database.Database | null = null;
  try {
    db = new Database(/*turbopackIgnore: true*/ file, { readonly: true, fileMustExist: true });
    const integrity = db.pragma("integrity_check", { simple: true });
    if (integrity !== "ok") return { ok: false, error: `El archivo está dañado (${String(integrity)}).` };
    const has = (t: string) => !!db!.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);
    if (!has("accounts") || !has("transactions") || !has("postings")) return { ok: false, error: "No parece una base de esta app." };
    const n = (t: string) => (db!.prepare(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n;
    return { ok: true, accounts: n("accounts"), transactions: n("transactions") };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "No se pudo abrir el archivo." };
  } finally {
    db?.close();
  }
}

/**
 * Reemplaza la base activa por un respaldo. Antes crea un respaldo "pre_restore".
 * Cierra la conexión del handle: quien llama debe reabrir la base después.
 */
export async function restoreBackupFile(handle: DbHandle, backupId: string, dir: string = BACKUP_DIR): Promise<{ preRestoreFile: string; restoredFrom: string }> {
  const row = handle.db.select().from(schema.backups).where(eq(schema.backups.id, backupId)).get();
  if (!row) throw new Error("Respaldo no encontrado.");
  const src = resolveBackupPath(row.filePath);
  if (!path.basename(src).startsWith(`${handle.dataset}-`)) throw new Error(`Ese respaldo no es del conjunto "${handle.dataset}".`);
  if (!fs.existsSync(/*turbopackIgnore: true*/ src)) throw new Error("El archivo del respaldo ya no existe.");
  if (sha256File(src).sha256 !== row.sha256) throw new Error("El archivo cambió desde que se creó (la huella sha256 no coincide). No se restaura.");
  const check = inspectBackupFile(src);
  if (!check.ok) throw new Error(check.error);

  const pre = await createBackup(handle, "pre_restore", `Antes de restaurar ${path.basename(src)}`, dir);
  handle.sqlite.close();

  const target = handle.file;
  const tmp = `${target}.restore-tmp`;
  fs.copyFileSync(/*turbopackIgnore: true*/ src, tmp);
  for (const ext of ["-wal", "-shm"]) fs.rmSync(/*turbopackIgnore: true*/ target + ext, { force: true });
  fs.renameSync(/*turbopackIgnore: true*/ tmp, target);
  return { preRestoreFile: pre.file, restoredFrom: path.basename(src) };
}

/** Deja constancia en la base restaurada. */
export function recordRestore(ex: Exec, restoredFrom: string, preRestoreFile: string) {
  audit(ex, {
    entity: "backup",
    entityId: restoredFrom,
    action: "update",
    reason: `Base restaurada desde ${restoredFrom}. Copia previa: ${path.basename(preRestoreFile)}`,
  });
}

// ───────── Respaldos automáticos ─────────

export interface AutoBackupConfig {
  /** Horas mínimas entre respaldos automáticos (0 = desactivado). */
  everyHours: number;
  /** Cuántos respaldos automáticos conservar. */
  keep: number;
}

export function autoBackupConfig(env = process.env): AutoBackupConfig {
  const h = Number(env.FINANCE_BACKUP_HOURS ?? 24);
  const k = Number(env.FINANCE_BACKUP_KEEP ?? 14);
  return { everyHours: Number.isFinite(h) && h >= 0 ? h : 24, keep: Number.isFinite(k) && k >= 1 ? Math.floor(k) : 14 };
}

/** ¿Hubo cambios registrados (audit_log) después de `iso`? */
function changedSince(ex: Exec, iso: string): boolean {
  return !!ex.select({ one: sql`1` }).from(schema.auditLog).where(gt(schema.auditLog.at, iso)).limit(1).get();
}

/**
 * Crea un respaldo automático si pasó el intervalo y hubo cambios desde el último respaldo,
 * y borra los automáticos más viejos que excedan `keep`. Los manuales nunca se borran.
 */
export async function runAutoBackup(
  handle: DbHandle,
  cfg: AutoBackupConfig = autoBackupConfig(),
  now = new Date(),
  dir: string = BACKUP_DIR,
): Promise<{ created: boolean; reason: string; pruned: number }> {
  if (cfg.everyHours <= 0) return { created: false, reason: "desactivado", pruned: 0 };
  const lastAuto = handle.db
    .select()
    .from(schema.backups)
    .where(eq(schema.backups.kind, "auto"))
    .orderBy(desc(schema.backups.createdAt))
    .limit(1)
    .get();
  const lastAny = handle.db.select().from(schema.backups).orderBy(desc(schema.backups.createdAt)).limit(1).get();
  let created = false;
  let reason = "";
  if (lastAuto && now.getTime() - Date.parse(lastAuto.createdAt) < cfg.everyHours * 3_600_000) reason = "aún no toca";
  else if (lastAny && !changedSince(handle.db, lastAny.createdAt)) reason = "sin cambios desde el último respaldo";
  else {
    await createBackup(handle, "auto", "Respaldo automático", dir);
    created = true;
    reason = "creado";
  }
  return { created, reason, pruned: pruneAutoBackups(handle.db, cfg.keep) };
}

export function pruneAutoBackups(ex: Exec, keep: number): number {
  const autos = ex.select().from(schema.backups).where(eq(schema.backups.kind, "auto")).orderBy(desc(schema.backups.createdAt)).all();
  let n = 0;
  for (const b of autos.slice(keep)) {
    fs.rmSync(/*turbopackIgnore: true*/ resolveBackupPath(b.filePath), { force: true });
    ex.delete(schema.backups).where(and(eq(schema.backups.id, b.id), eq(schema.backups.kind, "auto"))).run();
    n++;
  }
  return n;
}

/**
 * Exportación JSON completa: todas las tablas de la base (nombres de columna de SQLite).
 * Los importes van en centavos. Nunca incluye el hash del PIN ni otros ajustes de acceso.
 */
export function exportAll(ex: Exec) {
  const names = ex
    .all<{ name: string }>(sql`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle%' ORDER BY name`)
    .map((r) => r.name);
  const tables: Record<string, unknown[]> = {};
  for (const name of names) {
    const rows = ex.all<Record<string, unknown>>(sql.raw(`SELECT * FROM "${name.replace(/"/g, '""')}"`));
    tables[name] = name === "app_settings" ? rows.filter((r) => !String(r.key).startsWith("auth.")) : rows;
  }
  return { format: "finance-life-os/v2", exportedAt: new Date().toISOString(), moneyUnit: "cents", tables };
}
