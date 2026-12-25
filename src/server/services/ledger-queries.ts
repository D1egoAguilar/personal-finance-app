import { and, eq, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { accounts, categories, postings, transactions } from "../db/schema";
import type { Exec } from "../db/client";
import type { AccountKind, CategoryKind } from "@/domain/ledger";

export interface LedgerSum {
  sum: number;
  count: number;
}

/** Σ postings por cuenta (movimientos no eliminados), opcionalmente hasta una fecha inclusive. */
export function ledgerSumsByAccount(ex: Exec, asOf?: string): Map<string, LedgerSum> {
  const rows = ex
    .select({
      accountId: postings.accountId,
      sum: sql<number>`coalesce(sum(${postings.amountCents}), 0)`,
      count: sql<number>`count(*)`,
    })
    .from(postings)
    .innerJoin(transactions, eq(postings.transactionId, transactions.id))
    .where(and(isNull(transactions.deletedAt), isNotNull(postings.accountId), asOf ? lte(transactions.date, asOf) : undefined))
    .groupBy(postings.accountId)
    .all();
  return new Map(rows.map((r) => [r.accountId!, { sum: Number(r.sum), count: Number(r.count) }]));
}

export function kindMaps(ex: Exec) {
  const acc = new Map<string, AccountKind>(
    ex
      .select({ id: accounts.id, kind: accounts.kind })
      .from(accounts)
      .all()
      .map((a) => [a.id, a.kind]),
  );
  const cat = new Map<string, CategoryKind>(
    ex
      .select({ id: categories.id, kind: categories.kind })
      .from(categories)
      .all()
      .map((c) => [c.id, c.kind]),
  );
  return { account: (id: string) => acc.get(id), category: (id: string) => cat.get(id) };
}
