import { and, eq, isNull, sql } from "drizzle-orm";
import { categories, debts, pendingItems, postings, transactions } from "../db/schema";
import type { Exec } from "../db/client";
import { addDays, monthBounds, monthOf, shiftMonth } from "@/domain/dates";
import { debtProgress, monthFlows, pctChange, summarizeAccounts, type CategoryFlowRow } from "@/domain/dashboard";
import { listAccounts } from "./accounts";
import { countOpen } from "./pending";
import { listMovements } from "./transactions";

export function categoryFlows(ex: Exec, fromMonth: string, toMonth: string): CategoryFlowRow[] {
  const start = monthBounds(fromMonth).start;
  const end = monthBounds(toMonth).end;
  return ex
    .select({
      month: sql<string>`substr(${transactions.date}, 1, 7)`,
      categoryKind: categories.kind,
      excludeFromAverages: categories.excludeFromAverages,
      postingSumCents: sql<number>`sum(${postings.amountCents})`,
    })
    .from(postings)
    .innerJoin(transactions, eq(postings.transactionId, transactions.id))
    .innerJoin(categories, eq(postings.categoryId, categories.id))
    .where(and(isNull(transactions.deletedAt), sql`${transactions.date} BETWEEN ${start} AND ${end}`))
    .groupBy(sql`substr(${transactions.date}, 1, 7)`, categories.kind, categories.excludeFromAverages)
    .all()
    .map((r) => ({ ...r, postingSumCents: Number(r.postingSumCents) }));
}

export function expensesByCategory(ex: Exec, month: string) {
  const { start, end } = monthBounds(month);
  return ex
    .select({
      categoryId: categories.id,
      name: categories.name,
      color: categories.color,
      totalCents: sql<number>`sum(${postings.amountCents})`,
    })
    .from(postings)
    .innerJoin(transactions, eq(postings.transactionId, transactions.id))
    .innerJoin(categories, eq(postings.categoryId, categories.id))
    .where(
      and(
        isNull(transactions.deletedAt),
        eq(categories.kind, "expense"),
        sql`${transactions.date} BETWEEN ${start} AND ${end}`,
      ),
    )
    .groupBy(categories.id)
    .all()
    .map((r) => ({ ...r, totalCents: Number(r.totalCents) }))
    .filter((r) => r.totalCents !== 0)
    .sort((a, b) => b.totalCents - a.totalCents);
}

export function getDashboard(ex: Exec, today: string) {
  const month = monthOf(today);
  const prevMonth = shiftMonth(month, -1);
  const months = Array.from({ length: 6 }, (_, i) => shiftMonth(month, i - 5));

  // Las cuentas archivadas siguen contando: archivar solo las oculta de los formularios.
  const accounts = listAccounts(ex, { includeArchived: true });
  const summary = summarizeAccounts(accounts);
  const flows = monthFlows(categoryFlows(ex, months[0]!, month), months);
  const current = flows.at(-1)!;
  const previous = flows.at(-2)!;

  const debtRows = ex.select({ status: debts.status }).from(debts).all();
  const progress = debtProgress(debtRows.map((d) => d.status));

  const horizon = addDays(today, 21);
  const upcoming = ex
    .select()
    .from(pendingItems)
    .where(and(eq(pendingItems.status, "abierto"), sql`${pendingItems.dueDate} IS NOT NULL AND ${pendingItems.dueDate} <= ${horizon}`))
    .orderBy(pendingItems.dueDate)
    .all();

  const pendingTx = ex
    .select({ n: sql<number>`count(*)` })
    .from(transactions)
    .where(and(isNull(transactions.deletedAt), eq(transactions.certainty, "pendiente")))
    .get();

  return {
    today,
    month,
    prevMonth,
    accounts,
    summary,
    flows,
    current,
    previous,
    change: {
      income: pctChange(current.incomeCents, previous.incomeCents),
      expense: pctChange(current.expenseCents, previous.expenseCents),
    },
    byCategory: expensesByCategory(ex, month),
    progress,
    upcoming,
    open: countOpen(ex),
    pendingTransactions: Number(pendingTx?.n ?? 0),
    recent: listMovements(ex, { limit: 6 }),
  };
}

export type DashboardData = ReturnType<typeof getDashboard>;
