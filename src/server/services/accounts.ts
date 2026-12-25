import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { accounts, balanceSnapshots, debts, postings, reconciliations, sources, transactions } from "../db/schema";
import type { DB, Exec } from "../db/client";
import { naturalBalance, type AccountKind } from "@/domain/ledger";
import type { AccountBalanceRow, AccountSubtype, DebtStatus } from "@/domain/dashboard";
import { reconcile, runningBalance } from "@/domain/balances";
import { isISODate } from "@/domain/dates";
import { audit, ServiceError } from "./audit";
import { systemAccountId } from "./base-data";
import { ledgerSumsByAccount } from "./ledger-queries";
import { createMovementIn } from "./transactions";

export const SUBTYPE_LABELS: Record<AccountSubtype, string> = {
  bank: "Cuenta bancaria",
  cash: "Efectivo",
  savings: "Ahorro / inversión",
  receivable: "Por cobrar (te deben)",
  credit_card: "Tarjeta de crédito",
  loan: "Préstamo",
  financing_plan: "Plan de financiamiento / MSI",
  other_liability: "Otra obligación",
  system: "Sistema",
};

export const SUBTYPE_KIND: Record<Exclude<AccountSubtype, "system">, AccountKind> = {
  bank: "asset",
  cash: "asset",
  savings: "asset",
  receivable: "asset",
  credit_card: "liability",
  loan: "liability",
  financing_plan: "liability",
  other_liability: "liability",
};

const DEBT_TYPE_FOR: Partial<Record<AccountSubtype, "tarjeta" | "prestamo" | "plan_financiamiento" | "otra">> = {
  credit_card: "tarjeta",
  loan: "prestamo",
  financing_plan: "plan_financiamiento",
  other_liability: "otra",
};

export interface AccountInput {
  name: string;
  institution?: string | null;
  subtype: Exclude<AccountSubtype, "system">;
  last4?: string | null;
  isLiquid?: boolean;
  parentAccountId?: string | null;
  notes?: string | null;
}

function checkAccount(input: AccountInput) {
  if (!input.name.trim()) throw new ServiceError("El nombre es obligatorio.");
  if (input.last4 && !/^\d{4}$/.test(input.last4)) {
    throw new ServiceError("Solo se guardan los últimos 4 dígitos (exactamente 4 números).");
  }
}

export interface OpeningBalance {
  /** Natural: saldo (activo) o deuda (pasivo). */
  amountCents: number;
  date: string;
  certainty?: "confirmado" | "pendiente";
  sourceId?: string | null;
  note?: string | null;
}

export function createAccountIn(
  ex: Exec,
  input: AccountInput,
  opts: { opening?: OpeningBalance; debtStatus?: DebtStatus; debtStatusSourceId?: string | null; annualRateBp?: number | null } = {},
): string {
  checkAccount(input);
  const kind = SUBTYPE_KIND[input.subtype];
  const row = ex
    .insert(accounts)
    .values({
      name: input.name.trim(),
      institution: input.institution?.trim() || null,
      kind,
      subtype: input.subtype,
      last4: input.last4 || null,
      // Lo que te deben nunca es dinero disponible.
      isLiquid: kind === "asset" && input.subtype !== "receivable" ? (input.isLiquid ?? input.subtype !== "savings") : false,
      parentAccountId: input.parentAccountId || null,
      notes: input.notes?.trim() || null,
    })
    .returning()
    .get();
  audit(ex, { entity: "account", entityId: row.id, action: "create", after: row });

  if (kind === "liability") {
    const status = opts.debtStatus ?? (opts.opening ? "activa" : "pendiente_confirmacion");
    ex.insert(debts)
      .values({
        accountId: row.id,
        debtType: DEBT_TYPE_FOR[input.subtype] ?? "otra",
        status,
        statusConfirmedAt: status === "pendiente_confirmacion" ? null : new Date().toISOString(),
        statusSourceId: opts.debtStatusSourceId ?? null,
        annualRateBp: opts.annualRateBp ?? null,
      })
      .run();
  }

  if (opts.opening && opts.opening.amountCents !== 0) {
    if (!isISODate(opts.opening.date)) throw new ServiceError("Fecha del saldo inicial inválida.");
    createMovementIn(
      ex,
      {
        type: "saldo_inicial",
        accountId: row.id,
        accountKind: kind,
        equityAccountId: systemAccountId(ex, "opening_balances"),
        naturalAmountCents: opts.opening.amountCents,
      },
      {
        date: opts.opening.date,
        description: `Saldo inicial · ${row.name}`,
        certainty: opts.opening.certainty ?? "confirmado",
        sourceId: opts.opening.sourceId ?? null,
        notes: opts.opening.note ?? null,
      },
    );
  }
  return row.id;
}

export function createAccount(db: DB, input: AccountInput, opts: Parameters<typeof createAccountIn>[2] = {}): string {
  return db.transaction((tx) => createAccountIn(tx, input, opts));
}

export function updateAccount(db: DB, id: string, input: AccountInput): void {
  checkAccount(input);
  db.transaction((tx) => {
    const before = tx.select().from(accounts).where(eq(accounts.id, id)).get();
    if (!before || before.isSystem) throw new ServiceError("Cuenta no editable.");
    const newKind = SUBTYPE_KIND[input.subtype];
    if (newKind !== before.kind) {
      throw new ServiceError("No se puede cambiar una cuenta de activo a pasivo (o viceversa). Crea una cuenta nueva.");
    }
    tx.update(accounts)
      .set({
        name: input.name.trim(),
        institution: input.institution?.trim() || null,
        subtype: input.subtype,
        last4: input.last4 || null,
        isLiquid: newKind === "asset" && input.subtype !== "receivable" ? (input.isLiquid ?? false) : false,
        parentAccountId: input.parentAccountId || null,
        notes: input.notes?.trim() || null,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(accounts.id, id))
      .run();
    const after = tx.select().from(accounts).where(eq(accounts.id, id)).get();
    audit(tx, { entity: "account", entityId: id, action: "update", before, after });
  });
}

export function setAccountArchived(db: DB, id: string, archived: boolean): void {
  db.transaction((tx) => {
    const before = tx.select().from(accounts).where(eq(accounts.id, id)).get();
    if (!before || before.isSystem) throw new ServiceError("Cuenta no editable.");
    tx.update(accounts)
      .set({ archivedAt: archived ? new Date().toISOString() : null })
      .where(eq(accounts.id, id))
      .run();
    audit(tx, { entity: "account", entityId: id, action: "update", before, after: { archived } });
  });
}

export interface AccountListRow extends AccountBalanceRow {
  institution: string | null;
  last4: string | null;
  parentAccountId: string | null;
  archived: boolean;
  notes: string | null;
  latestSnapshot: { asOf: string; balanceCents: number; certainty: string } | null;
  annualRateBp: number | null;
}

export function listAccounts(ex: Exec, opts: { includeArchived?: boolean; includeSystem?: boolean } = {}): AccountListRow[] {
  const sums = ledgerSumsByAccount(ex);
  const rows = ex.select().from(accounts).orderBy(asc(accounts.kind), asc(accounts.name)).all();
  const debtRows = new Map(ex.select().from(debts).all().map((d) => [d.accountId, d]));
  const snaps = ex.select().from(balanceSnapshots).orderBy(desc(balanceSnapshots.asOf)).all();

  return rows
    .filter((a) => (opts.includeSystem || !a.isSystem) && (opts.includeArchived || !a.archivedAt))
    .map((a) => {
      const s = sums.get(a.id);
      const own = snaps.filter((x) => x.accountId === a.id);
      // Si hay un saldo confirmado se usa el más reciente; si no, el rango de lo reportado.
      const latestConfirmed = own.find((x) => x.certainty === "confirmado");
      const reported = latestConfirmed
        ? [latestConfirmed.balanceCents]
        : own.filter((x) => x.certainty !== "confirmado").map((x) => x.balanceCents);
      const debt = debtRows.get(a.id);
      return {
        id: a.id,
        name: a.name,
        kind: a.kind,
        subtype: a.subtype,
        isLiquid: a.isLiquid,
        balanceCents: naturalBalance(a.kind, s?.sum ?? 0),
        hasPostings: (s?.count ?? 0) > 0,
        debtStatus: debt?.status ?? null,
        reportedMinCents: reported.length ? Math.min(...reported) : null,
        reportedMaxCents: reported.length ? Math.max(...reported) : null,
        institution: a.institution,
        last4: a.last4,
        parentAccountId: a.parentAccountId,
        archived: !!a.archivedAt,
        notes: a.notes,
        latestSnapshot: own[0] ? { asOf: own[0].asOf, balanceCents: own[0].balanceCents, certainty: own[0].certainty } : null,
        annualRateBp: debt?.annualRateBp ?? null,
      };
    });
}

export function getAccountDetail(ex: Exec, id: string) {
  const account = ex.select().from(accounts).where(eq(accounts.id, id)).get();
  if (!account) return null;
  const debt = ex.select().from(debts).where(eq(debts.accountId, id)).get() ?? null;

  const ledgerRows = ex
    .select({
      transactionId: transactions.id,
      date: transactions.date,
      description: transactions.description,
      type: transactions.type,
      certainty: transactions.certainty,
      amountCents: postings.amountCents,
      createdAt: transactions.createdAt,
    })
    .from(postings)
    .innerJoin(transactions, eq(postings.transactionId, transactions.id))
    .where(and(eq(postings.accountId, id), isNull(transactions.deletedAt)))
    .orderBy(asc(transactions.date), asc(transactions.createdAt))
    .all();
  const ledger = runningBalance(
    ledgerRows.map((r) => ({ ...r, naturalDeltaCents: naturalBalance(account.kind, r.amountCents) })),
  ).reverse();
  const balanceCents = ledger[0]?.balanceCents ?? 0;

  const snaps = ex
    .select({ snap: balanceSnapshots, sourceLabel: sources.label })
    .from(balanceSnapshots)
    .leftJoin(sources, eq(balanceSnapshots.sourceId, sources.id))
    .where(eq(balanceSnapshots.accountId, id))
    .orderBy(desc(balanceSnapshots.asOf), desc(balanceSnapshots.createdAt))
    .all();
  // Un ajuste cuyo movimiento se eliminó ya no cuenta como "ajustado".
  const recs = ex
    .select({ snapshotId: reconciliations.snapshotId, status: reconciliations.status, adjDeletedAt: transactions.deletedAt })
    .from(reconciliations)
    .leftJoin(transactions, eq(reconciliations.adjustmentTransactionId, transactions.id))
    .where(eq(reconciliations.accountId, id))
    .all();

  // Subcuentas (p. ej. MSI de una tarjeta): el estado de cuenta del banco muestra el total de todas.
  const children = ex.select().from(accounts).where(eq(accounts.parentAccountId, id)).all();
  const childRows = children.length
    ? ex
        .select({ date: transactions.date, amountCents: postings.amountCents, kind: accounts.kind })
        .from(postings)
        .innerJoin(transactions, eq(postings.transactionId, transactions.id))
        .innerJoin(accounts, eq(postings.accountId, accounts.id))
        .where(and(eq(accounts.parentAccountId, id), isNull(transactions.deletedAt)))
        .all()
    : [];
  const childrenAt = (date: string | null) =>
    childRows.filter((r) => date === null || r.date <= date).reduce((s, r) => s + naturalBalance(r.kind, r.amountCents), 0);

  const snapshots = snaps.map(({ snap, sourceLabel }) => {
    const ledgerAt = ledgerRows
      .filter((r) => r.date <= snap.asOf)
      .reduce((s, r) => s + naturalBalance(account.kind, r.amountCents), 0);
    const hasPostingsAtDate = ledgerRows.some((r) => r.date <= snap.asOf);
    return {
      ...snap,
      sourceLabel,
      reconciliation: reconcile(snap.balanceCents, ledgerAt, hasPostingsAtDate),
      /** Saldo de las subcuentas a la fecha del snapshot (null si no tiene). */
      childrenAtCents: children.length ? childrenAt(snap.asOf) : null,
      adjusted: recs.some((r) => r.snapshotId === snap.id && r.status === "ajustado" && !r.adjDeletedAt),
    };
  });
  const childrenBalanceCents = children.length ? childrenAt(null) : null;

  const parent = account.parentAccountId
    ? (ex.select().from(accounts).where(eq(accounts.id, account.parentAccountId)).get() ?? null)
    : null;
  const statusSource = debt?.statusSourceId
    ? (ex.select().from(sources).where(eq(sources.id, debt.statusSourceId)).get() ?? null)
    : null;

  return { account, debt, statusSource, ledger, balanceCents, snapshots, children, childrenBalanceCents, parent };
}

/** Registra el saldo inicial de una cuenta ya existente (p. ej. al confirmar una deuda reportada). */
export function addOpeningBalance(db: DB, accountId: string, opening: OpeningBalance): string {
  if (!isISODate(opening.date)) throw new ServiceError("Fecha inválida.");
  return db.transaction((tx) => {
    const acc = tx.select().from(accounts).where(eq(accounts.id, accountId)).get();
    if (!acc || acc.isSystem) throw new ServiceError("Cuenta inválida.");
    return createMovementIn(
      tx,
      {
        type: "saldo_inicial",
        accountId,
        accountKind: acc.kind,
        equityAccountId: systemAccountId(tx, "opening_balances"),
        naturalAmountCents: opening.amountCents,
      },
      {
        date: opening.date,
        description: `Saldo inicial · ${acc.name}`,
        certainty: opening.certainty ?? "confirmado",
        sourceId: opening.sourceId ?? null,
        notes: opening.note ?? null,
      },
    );
  });
}

// ───────────── Snapshots y conciliación ─────────────

export function addSnapshot(
  db: DB,
  input: {
    accountId: string;
    asOf: string;
    balanceCents: number;
    certainty: "confirmado" | "reportado" | "historico";
    note?: string | null;
    sourceId?: string | null;
  },
): string {
  if (!isISODate(input.asOf)) throw new ServiceError("Fecha inválida.");
  if (!Number.isSafeInteger(input.balanceCents)) throw new ServiceError("Importe inválido.");
  return db.transaction((tx) => {
    const acc = tx.select().from(accounts).where(eq(accounts.id, input.accountId)).get();
    if (!acc || acc.isSystem) throw new ServiceError("Cuenta inválida.");
    const row = tx
      .insert(balanceSnapshots)
      .values({ ...input, note: input.note || null, sourceId: input.sourceId ?? null })
      .returning()
      .get();
    audit(tx, { entity: "balance_snapshot", entityId: row.id, action: "create", after: row });
    return row.id;
  });
}

export function deleteSnapshot(db: DB, id: string): void {
  db.transaction((tx) => {
    const before = tx.select().from(balanceSnapshots).where(eq(balanceSnapshots.id, id)).get();
    if (!before) throw new ServiceError("El saldo no existe.");
    // El ajuste de conciliación existe solo por este saldo: si el saldo estaba mal, el ajuste también.
    const adjIds = tx
      .select({ txId: reconciliations.adjustmentTransactionId })
      .from(reconciliations)
      .where(eq(reconciliations.snapshotId, id))
      .all()
      .map((r) => r.txId)
      .filter((x): x is string => !!x);
    for (const txId of adjIds) {
      const adj = tx.select().from(transactions).where(eq(transactions.id, txId)).get();
      if (!adj || adj.deletedAt) continue;
      tx.update(transactions).set({ deletedAt: new Date().toISOString() }).where(eq(transactions.id, txId)).run();
      audit(tx, { entity: "transaction", entityId: txId, action: "delete", before: adj, reason: "Se eliminó el saldo registrado que lo originó." });
    }
    tx.delete(balanceSnapshots).where(eq(balanceSnapshots.id, id)).run();
    audit(tx, { entity: "balance_snapshot", entityId: id, action: "delete", before });
  });
}

/**
 * Crea un ajuste explícito (contra "Ajustes de conciliación") para que el libro mayor
 * coincida con el snapshot. Queda trazado en reconciliations y audit_log.
 */
export function adjustToSnapshot(db: DB, snapshotId: string): string {
  return db.transaction((tx) => {
    const snap = tx.select().from(balanceSnapshots).where(eq(balanceSnapshots.id, snapshotId)).get();
    if (!snap) throw new ServiceError("El saldo no existe.");
    const acc = tx.select().from(accounts).where(eq(accounts.id, snap.accountId)).get()!;
    const sum = ledgerSumsByAccount(tx, snap.asOf).get(acc.id)?.sum ?? 0;
    const ledgerAt = naturalBalance(acc.kind, sum);
    const diff = snap.balanceCents - ledgerAt;
    if (diff === 0) throw new ServiceError("La cuenta ya está conciliada a esa fecha.");
    const txId = createMovementIn(
      tx,
      {
        type: "ajuste",
        accountId: acc.id,
        accountKind: acc.kind,
        equityAccountId: systemAccountId(tx, "reconciliation_adjustments"),
        naturalAmountCents: diff,
      },
      { date: snap.asOf, description: `Ajuste de conciliación · ${acc.name}`, notes: `Snapshot ${snap.id}` },
    );
    tx.insert(reconciliations)
      .values({
        accountId: acc.id,
        snapshotId: snap.id,
        ledgerBalanceCents: ledgerAt,
        differenceCents: diff,
        status: "ajustado",
        adjustmentTransactionId: txId,
      })
      .run();
    return txId;
  });
}

// ───────────── Estado de deudas (solo por acción explícita del usuario) ─────────────

export function setDebtStatus(
  db: DB,
  accountId: string,
  status: DebtStatus,
  opts: { note?: string | null; sourceLabel?: string | null; date?: string | null } = {},
): void {
  db.transaction((tx) => {
    const before = tx.select().from(debts).where(eq(debts.accountId, accountId)).get();
    if (!before) throw new ServiceError("Esta cuenta no tiene registro de deuda.");
    const date = opts.date && isISODate(opts.date) ? opts.date : new Date().toISOString().slice(0, 10);
    const source = tx
      .insert(sources)
      .values({
        label: opts.sourceLabel?.trim() || "Confirmación manual del usuario",
        kind: "manual",
        sourceDate: date,
        notes: opts.note ?? null,
      })
      .returning()
      .get();
    tx.update(debts)
      .set({
        status,
        statusConfirmedAt: status === "pendiente_confirmacion" ? null : date,
        statusSourceId: source.id,
        statusNote: opts.note ?? null,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(debts.accountId, accountId))
      .run();
    const after = tx.select().from(debts).where(eq(debts.accountId, accountId)).get();
    audit(tx, { entity: "debt", entityId: before.id, action: "status_change", before, after, reason: opts.note });
  });
}
