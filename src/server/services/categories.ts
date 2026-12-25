import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { categories, postings, transactions } from "../db/schema";
import type { DB, Exec } from "../db/client";
import { audit, ServiceError } from "./audit";

export interface CategoryInput {
  name: string;
  kind: "income" | "expense";
  color?: string | null;
  parentId?: string | null;
  excludeFromAverages?: boolean;
}

export function listCategories(ex: Exec, opts: { includeArchived?: boolean } = {}) {
  const usage = new Map(
    ex
      .select({ categoryId: postings.categoryId, n: sql<number>`count(*)` })
      .from(postings)
      .innerJoin(transactions, eq(postings.transactionId, transactions.id))
      .where(isNull(transactions.deletedAt))
      .groupBy(postings.categoryId)
      .all()
      .map((r) => [r.categoryId, Number(r.n)]),
  );
  return ex
    .select()
    .from(categories)
    .where(opts.includeArchived ? undefined : isNull(categories.archivedAt))
    .orderBy(asc(categories.kind), asc(categories.name))
    .all()
    .map((c) => ({ ...c, usageCount: usage.get(c.id) ?? 0 }));
}

function check(ex: Exec, input: CategoryInput, selfId?: string) {
  if (!input.name.trim()) throw new ServiceError("El nombre es obligatorio.");
  if (input.color && !/^#[0-9a-fA-F]{6}$/.test(input.color)) throw new ServiceError("Color inválido.");
  const dup = ex
    .select({ id: categories.id })
    .from(categories)
    .where(and(eq(categories.name, input.name.trim()), eq(categories.kind, input.kind)))
    .get();
  if (dup && dup.id !== selfId) throw new ServiceError("Ya existe una categoría con ese nombre.");
}

export function createCategory(db: DB, input: CategoryInput): string {
  return db.transaction((tx) => {
    check(tx, input);
    const row = tx
      .insert(categories)
      .values({
        name: input.name.trim(),
        kind: input.kind,
        color: input.color || null,
        parentId: input.parentId || null,
        excludeFromAverages: input.excludeFromAverages ?? false,
      })
      .returning()
      .get();
    audit(tx, { entity: "category", entityId: row.id, action: "create", after: row });
    return row.id;
  });
}

export function updateCategory(db: DB, id: string, input: Omit<CategoryInput, "kind">): void {
  db.transaction((tx) => {
    const before = tx.select().from(categories).where(eq(categories.id, id)).get();
    if (!before) throw new ServiceError("La categoría no existe.");
    check(tx, { ...input, kind: before.kind }, id);
    tx.update(categories)
      .set({
        name: before.isSystem ? before.name : input.name.trim(),
        color: input.color || null,
        excludeFromAverages: before.isSystem ? before.excludeFromAverages : (input.excludeFromAverages ?? false),
      })
      .where(eq(categories.id, id))
      .run();
    audit(tx, { entity: "category", entityId: id, action: "update", before, after: input });
  });
}

/** Si la categoría tiene movimientos se archiva (no se pierde historial); si no, se elimina. */
export function removeCategory(db: DB, id: string): "archived" | "deleted" {
  return db.transaction((tx) => {
    const before = tx.select().from(categories).where(eq(categories.id, id)).get();
    if (!before) throw new ServiceError("La categoría no existe.");
    if (before.isSystem) throw new ServiceError("Las categorías de sistema no se pueden eliminar.");
    const used = tx.select({ id: postings.id }).from(postings).where(eq(postings.categoryId, id)).get();
    if (used) {
      tx.update(categories).set({ archivedAt: new Date().toISOString() }).where(eq(categories.id, id)).run();
      audit(tx, { entity: "category", entityId: id, action: "update", before, after: { archived: true } });
      return "archived";
    }
    tx.delete(categories).where(eq(categories.id, id)).run();
    audit(tx, { entity: "category", entityId: id, action: "delete", before });
    return "deleted";
  });
}

export function restoreCategory(db: DB, id: string): void {
  db.transaction((tx) => {
    tx.update(categories).set({ archivedAt: null }).where(eq(categories.id, id)).run();
    audit(tx, { entity: "category", entityId: id, action: "update", after: { archived: false } });
  });
}
