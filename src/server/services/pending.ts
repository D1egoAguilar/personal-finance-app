import { asc, desc, eq, sql } from "drizzle-orm";
import { conflicts, pendingItems, sources } from "../db/schema";
import type { DB, Exec } from "../db/client";
import { audit, ServiceError } from "./audit";

export type ResolutionStatus = "resuelto" | "descartado" | "abierto";

export interface ConflictValue {
  label: string;
  value: string;
  sourceCode?: string;
}

export function listPending(ex: Exec) {
  return ex
    .select({ item: pendingItems, sourceLabel: sources.label, sourceCode: sources.code })
    .from(pendingItems)
    .leftJoin(sources, eq(pendingItems.sourceId, sources.id))
    .orderBy(
      sql`CASE ${pendingItems.status} WHEN 'abierto' THEN 0 ELSE 1 END`,
      sql`${pendingItems.dueDate} IS NULL`,
      asc(pendingItems.dueDate),
      asc(pendingItems.createdAt),
    )
    .all()
    .map(({ item, sourceLabel, sourceCode }) => ({ ...item, sourceLabel, sourceCode }));
}

export function listConflicts(ex: Exec) {
  return ex
    .select()
    .from(conflicts)
    .orderBy(sql`CASE ${conflicts.status} WHEN 'abierto' THEN 0 ELSE 1 END`, asc(conflicts.createdAt))
    .all()
    .map((c) => ({ ...c, values: JSON.parse(c.valuesJson) as ConflictValue[] }));
}

export function createPending(
  ex: Exec,
  input: { question: string; detail?: string | null; dueDate?: string | null; sourceId?: string | null; entity?: string; entityId?: string },
): string {
  if (!input.question.trim()) throw new ServiceError("La pregunta es obligatoria.");
  const row = ex
    .insert(pendingItems)
    .values({ ...input, question: input.question.trim() })
    .returning()
    .get();
  audit(ex, { entity: "pending_item", entityId: row.id, action: "create", after: row });
  return row.id;
}

export function resolvePending(db: DB, id: string, status: ResolutionStatus, resolution: string): void {
  db.transaction((tx) => {
    const before = tx.select().from(pendingItems).where(eq(pendingItems.id, id)).get();
    if (!before) throw new ServiceError("El pendiente no existe.");
    if (status !== "abierto" && !resolution.trim()) throw new ServiceError("Escribe cómo se resolvió (queda en el historial).");
    tx.update(pendingItems)
      .set({
        status,
        resolution: status === "abierto" ? null : resolution.trim(),
        resolvedAt: status === "abierto" ? null : new Date().toISOString(),
      })
      .where(eq(pendingItems.id, id))
      .run();
    audit(tx, { entity: "pending_item", entityId: id, action: "resolve", before, after: { status, resolution } });
  });
}

export function resolveConflict(db: DB, id: string, status: ResolutionStatus, resolution: string): void {
  db.transaction((tx) => {
    const before = tx.select().from(conflicts).where(eq(conflicts.id, id)).get();
    if (!before) throw new ServiceError("La contradicción no existe.");
    if (status !== "abierto" && !resolution.trim()) throw new ServiceError("Indica qué versión es la correcta y por qué.");
    tx.update(conflicts)
      .set({
        status,
        resolution: status === "abierto" ? null : resolution.trim(),
        resolvedAt: status === "abierto" ? null : new Date().toISOString(),
      })
      .where(eq(conflicts.id, id))
      .run();
    audit(tx, { entity: "conflict", entityId: id, action: "resolve", before, after: { status, resolution } });
  });
}

export function countOpen(ex: Exec): { pending: number; conflicts: number } {
  const p = ex.select({ n: sql<number>`count(*)` }).from(pendingItems).where(eq(pendingItems.status, "abierto")).get();
  const c = ex.select({ n: sql<number>`count(*)` }).from(conflicts).where(eq(conflicts.status, "abierto")).get();
  return { pending: Number(p?.n ?? 0), conflicts: Number(c?.n ?? 0) };
}

export function listSources(ex: Exec) {
  return ex.select().from(sources).orderBy(desc(sources.createdAt)).all();
}
