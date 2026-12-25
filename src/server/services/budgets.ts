import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { budgets, categories, postings, transactions } from "../db/schema";
import type { DB, Exec } from "../db/client";
import { activeVersion, budgetStatus, type BudgetStatus } from "@/domain/budgets";
import { addDays, isMonth, monthBounds, monthOf, shiftMonth } from "@/domain/dates";
import { occurrences } from "@/domain/obligations";
import { audit, ServiceError } from "./audit";
import { listRules } from "./plans";

export interface BudgetInput {
  categoryId: string;
  limitCents: number;
  alertPct: number;
  fromMonth: string;
  notes?: string | null;
}

/** Fija el límite desde un mes. Conserva el historial: la versión anterior termina el mes previo. */
export function setBudget(db: DB, b: BudgetInput): void {
  if (!isMonth(b.fromMonth)) throw new ServiceError("Mes inválido.");
  if (!Number.isSafeInteger(b.limitCents) || b.limitCents <= 0) throw new ServiceError("El límite debe ser mayor a 0.");
  if (!Number.isInteger(b.alertPct) || b.alertPct < 1 || b.alertPct > 100) throw new ServiceError("La alerta debe estar entre 1% y 100%.");
  db.transaction((tx) => {
    const cat = tx.select().from(categories).where(eq(categories.id, b.categoryId)).get();
    if (!cat || cat.kind !== "expense") throw new ServiceError("Los presupuestos son para categorías de gasto.");
    const versions = tx.select().from(budgets).where(eq(budgets.categoryId, b.categoryId)).all();
    const current = activeVersion(versions, b.fromMonth);
    const now = new Date().toISOString();
    if (current && current.startMonth === b.fromMonth) {
      tx.update(budgets)
        .set({ limitCents: b.limitCents, alertPct: b.alertPct, notes: b.notes ?? current.notes, updatedAt: now })
        .where(eq(budgets.id, current.id))
        .run();
    } else {
      if (current) tx.update(budgets).set({ endMonth: shiftMonth(b.fromMonth, -1), updatedAt: now }).where(eq(budgets.id, current.id)).run();
      // Si había una versión futura, la nueva termina justo antes de ella.
      const nextFuture = versions.filter((v) => v.startMonth > b.fromMonth).sort((a, c) => a.startMonth.localeCompare(c.startMonth))[0];
      tx.insert(budgets)
        .values({
          categoryId: b.categoryId,
          limitCents: b.limitCents,
          alertPct: b.alertPct,
          startMonth: b.fromMonth,
          endMonth: nextFuture ? shiftMonth(nextFuture.startMonth, -1) : null,
          notes: b.notes ?? null,
        })
        .run();
    }
    audit(tx, { entity: "budget", entityId: b.categoryId, action: current ? "update" : "create", before: current, after: b });
  });
}

/** Quita el presupuesto desde un mes (el historial anterior se conserva). */
export function removeBudget(db: DB, categoryId: string, fromMonth: string): void {
  db.transaction((tx) => {
    const versions = tx.select().from(budgets).where(eq(budgets.categoryId, categoryId)).all();
    const current = activeVersion(versions, fromMonth);
    if (!current) throw new ServiceError("No hay presupuesto vigente en ese mes.");
    if (current.startMonth === fromMonth) tx.delete(budgets).where(eq(budgets.id, current.id)).run();
    else tx.update(budgets).set({ endMonth: shiftMonth(fromMonth, -1), updatedAt: new Date().toISOString() }).where(eq(budgets.id, current.id)).run();
    audit(tx, { entity: "budget", entityId: categoryId, action: "delete", before: current, reason: `Sin presupuesto desde ${fromMonth}` });
  });
}

export interface CategoryBudgetRow {
  categoryId: string;
  name: string;
  color: string | null;
  spentCents: number;
  budget: { id: string; limitCents: number; alertPct: number; startMonth: string } | null;
  status: BudgetStatus | null;
  committedCents: number;
}

/** Gasto neto por categoría en el mes (los reembolsos lo reducen). */
function spentByCategory(ex: Exec, month: string): Map<string, number> {
  const { start, end } = monthBounds(month);
  const rows = ex
    .select({ categoryId: postings.categoryId, total: sql<number>`sum(${postings.amountCents})` })
    .from(postings)
    .innerJoin(transactions, eq(postings.transactionId, transactions.id))
    .innerJoin(categories, eq(postings.categoryId, categories.id))
    .where(and(isNull(transactions.deletedAt), eq(categories.kind, "expense"), sql`${transactions.date} BETWEEN ${start} AND ${end}`))
    .groupBy(postings.categoryId)
    .all();
  return new Map(rows.map((r) => [r.categoryId!, Number(r.total)]));
}

export function monthBudgets(ex: Exec, month: string, today: string): CategoryBudgetRow[] {
  const spent = spentByCategory(ex, month);
  const allVersions = ex.select().from(budgets).all();
  const cats = ex.select().from(categories).where(eq(categories.kind, "expense")).orderBy(asc(categories.name)).all();

  // Recurrentes por categoría que faltan en el mes (desde mañana si es el mes actual).
  const { start, end } = monthBounds(month);
  const from = monthOf(today) === month ? addDays(today, 1) : start;
  const committed = new Map<string, number>();
  if (from <= end && month >= monthOf(today)) {
    for (const r of listRules(ex)) {
      if (r.kind !== "gasto" || !r.categoryId) continue;
      const n = occurrences(r, from, end).length;
      if (n) committed.set(r.categoryId, (committed.get(r.categoryId) ?? 0) + n * r.amountCents);
    }
  }

  return cats
    .map((c) => {
      const v = activeVersion(
        allVersions.filter((b) => b.categoryId === c.id),
        month,
      );
      const s = spent.get(c.id) ?? 0;
      const com = committed.get(c.id) ?? 0;
      return {
        categoryId: c.id,
        name: c.name,
        color: c.color,
        spentCents: s,
        committedCents: com,
        budget: v ? { id: v.id, limitCents: v.limitCents, alertPct: v.alertPct, startMonth: v.startMonth } : null,
        status: v ? budgetStatus(v.limitCents, s, v.alertPct, month, today, com) : null,
      };
    })
    .filter((r) => r.budget || r.spentCents !== 0 || r.committedCents !== 0);
}
