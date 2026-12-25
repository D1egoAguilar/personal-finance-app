import { and, desc, eq, gt, isNull, lte, sql } from "drizzle-orm";
import { accounts, cardStatements, creditCardTerms, debts, postings, transactions } from "../db/schema";
import type { DB, Exec } from "../db/client";
import { cardSchedule, isValidDay, paymentStatus, type CycleMark, type PaymentState } from "@/domain/card-calendar";
import { daysBetween, isISODate } from "@/domain/dates";
import { naturalBalance } from "@/domain/ledger";
import { audit, ServiceError } from "./audit";
import { ledgerSumsByAccount } from "./ledger-queries";

export interface TermsInput {
  statementDay: number;
  dueDay: number;
  certainty: "confirmado" | "reportado";
  effectiveFrom: string;
  creditLimitCents?: number | null;
  note?: string | null;
  sourceId?: string | null;
}

function requireCard(ex: Exec, accountId: string) {
  const acc = ex.select().from(accounts).where(eq(accounts.id, accountId)).get();
  if (!acc || acc.subtype !== "credit_card") throw new ServiceError("El calendario solo aplica a tarjetas de crédito.");
  return acc;
}

/** Guarda una nueva versión de los días de corte/pago (la anterior queda en el historial). */
export function setCardTerms(db: DB, accountId: string, input: TermsInput): string {
  if (!isValidDay(input.statementDay) || !isValidDay(input.dueDay)) throw new ServiceError("Los días deben estar entre 1 y 31.");
  if (!isISODate(input.effectiveFrom)) throw new ServiceError("Fecha de vigencia inválida.");
  return db.transaction((tx) => {
    requireCard(tx, accountId);
    const before = currentTerms(tx, accountId);
    const row = tx
      .insert(creditCardTerms)
      .values({
        accountId,
        statementDay: input.statementDay,
        dueDay: input.dueDay,
        certainty: input.certainty,
        effectiveFrom: input.effectiveFrom,
        creditLimitCents: input.creditLimitCents ?? before?.creditLimitCents ?? null,
        note: input.note ?? null,
        sourceId: input.sourceId ?? null,
      })
      .returning()
      .get();
    audit(tx, { entity: "credit_card_terms", entityId: accountId, action: before ? "update" : "create", before, after: row });
    return row.id;
  });
}

export function currentTerms(ex: Exec, accountId: string) {
  return (
    ex
      .select()
      .from(creditCardTerms)
      .where(eq(creditCardTerms.accountId, accountId))
      .orderBy(desc(creditCardTerms.effectiveFrom), desc(creditCardTerms.createdAt))
      .get() ?? null
  );
}

export function termsHistory(ex: Exec, accountId: string) {
  return ex
    .select()
    .from(creditCardTerms)
    .where(eq(creditCardTerms.accountId, accountId))
    .orderBy(desc(creditCardTerms.effectiveFrom), desc(creditCardTerms.createdAt))
    .all();
}

/** El usuario indica qué pasó con un periodo (pagado, no pagado, sin saldo). Nunca es automático. */
export function markCycle(
  db: DB,
  input: { accountId: string; closingDate: string; dueDate: string; status: CycleMark; note?: string | null; sourceId?: string | null },
): void {
  if (!isISODate(input.closingDate) || !isISODate(input.dueDate)) throw new ServiceError("Fechas inválidas.");
  db.transaction((tx) => {
    requireCard(tx, input.accountId);
    const before =
      tx
        .select()
        .from(cardStatements)
        .where(and(eq(cardStatements.accountId, input.accountId), eq(cardStatements.closingDate, input.closingDate)))
        .get() ?? null;
    const values = {
      status: input.status,
      statusAt: new Date().toISOString(),
      note: input.note ?? before?.note ?? null,
      sourceId: input.sourceId ?? before?.sourceId ?? null,
      dueDate: input.dueDate,
    };
    if (before) tx.update(cardStatements).set(values).where(eq(cardStatements.id, before.id)).run();
    else tx.insert(cardStatements).values({ accountId: input.accountId, closingDate: input.closingDate, ...values }).run();
    audit(tx, { entity: "card_statement", entityId: input.accountId, action: "status_change", before, after: { ...input } });
  });
}

/**
 * Registra (o actualiza) los montos y la fecha límite de un estado de cuenta.
 * El estado de cuenta tiene prioridad sobre la fecha calculada con el calendario.
 */
export function setStatementAmounts(
  db: DB,
  input: {
    accountId: string;
    closingDate: string;
    dueDate: string;
    statementBalanceCents?: number | null;
    minimumPaymentCents?: number | null;
    noInterestPaymentCents?: number | null;
    note?: string | null;
    sourceId?: string | null;
  },
): void {
  if (!isISODate(input.closingDate) || !isISODate(input.dueDate)) throw new ServiceError("Fechas inválidas.");
  if (input.dueDate <= input.closingDate) throw new ServiceError("La fecha límite debe ser posterior al corte.");
  for (const v of [input.statementBalanceCents, input.minimumPaymentCents, input.noInterestPaymentCents]) {
    if (v != null && (!Number.isSafeInteger(v) || v < 0)) throw new ServiceError("Importe inválido.");
  }
  db.transaction((tx) => {
    requireCard(tx, input.accountId);
    const before =
      tx
        .select()
        .from(cardStatements)
        .where(and(eq(cardStatements.accountId, input.accountId), eq(cardStatements.closingDate, input.closingDate)))
        .get() ?? null;
    const values = {
      dueDate: input.dueDate,
      statementBalanceCents: input.statementBalanceCents ?? before?.statementBalanceCents ?? null,
      minimumPaymentCents: input.minimumPaymentCents ?? before?.minimumPaymentCents ?? null,
      noInterestPaymentCents: input.noInterestPaymentCents ?? before?.noInterestPaymentCents ?? null,
      note: input.note ?? before?.note ?? null,
      sourceId: input.sourceId ?? before?.sourceId ?? null,
    };
    if (before) tx.update(cardStatements).set(values).where(eq(cardStatements.id, before.id)).run();
    else tx.insert(cardStatements).values({ accountId: input.accountId, closingDate: input.closingDate, ...values }).run();
    audit(tx, { entity: "card_statement", entityId: input.accountId, action: before ? "update" : "create", before, after: input });
  });
}

export interface CardPaymentRow {
  accountId: string;
  name: string;
  last4: string | null;
  debtStatus: "activa" | "liquidada" | "pendiente_confirmacion" | null;
  balanceCents: number;
  hasPostings: boolean;
  statementDay: number;
  dueDay: number;
  certainty: "confirmado" | "reportado";
  lastCut: string;
  lastDue: string;
  nextCut: string;
  nextDue: string;
  state: PaymentState;
  closingDate: string;
  dueDate: string;
  daysLeft: number;
  /** Pagos registrados en el libro mayor entre el corte y la fecha límite (pista, no marca automática). */
  ledgerPaymentCents: number;
  markNote: string | null;
  /** Marca del usuario para el último periodo cortado (p. ej. pago_minimo). */
  lastMark: CycleMark | null;
  /** Montos del estado de cuenta del periodo mostrado (si se registró). */
  statementBalanceCents: number | null;
  minimumPaymentCents: number | null;
  noInterestPaymentCents: number | null;
  /** true si la fecha límite viene de un estado de cuenta (no del calendario). */
  dueFromStatement: boolean;
}

export function listCardPayments(ex: Exec, today: string): CardPaymentRow[] {
  const cards = ex
    .select({ acc: accounts, debtStatus: debts.status })
    .from(accounts)
    .leftJoin(debts, eq(debts.accountId, accounts.id))
    .where(and(eq(accounts.subtype, "credit_card"), isNull(accounts.archivedAt)))
    .all();
  const sums = ledgerSumsByAccount(ex);
  const rows: CardPaymentRow[] = [];
  for (const { acc, debtStatus } of cards) {
    const terms = currentTerms(ex, acc.id);
    if (!terms) continue;
    const sched = cardSchedule(terms, today);
    const stmt = (closingDate: string) =>
      ex
        .select()
        .from(cardStatements)
        .where(and(eq(cardStatements.accountId, acc.id), eq(cardStatements.closingDate, closingDate)))
        .get();
    const mark = stmt(sched.lastCut);
    const nextStmt = stmt(sched.nextCut);
    // El estado de cuenta manda sobre la fecha calculada (p. ej. límite recorrido por fin de semana).
    if (mark) sched.lastDue = mark.dueDate;
    if (nextStmt) sched.nextDue = nextStmt.dueDate;
    const s = sums.get(acc.id);
    const balanceCents = naturalBalance("liability", s?.sum ?? 0);
    const status = paymentStatus(sched, today, mark?.status ?? null, {
      liquidatedWithZeroBalance: debtStatus === "liquidada" && balanceCents === 0,
    });
    const paid = ex
      .select({ total: sql<number>`coalesce(sum(${postings.amountCents}), 0)` })
      .from(postings)
      .innerJoin(transactions, eq(postings.transactionId, transactions.id))
      .where(
        and(
          eq(postings.accountId, acc.id),
          isNull(transactions.deletedAt),
          eq(transactions.type, "pago_tarjeta"),
          gt(transactions.date, status.state === "proximo" ? sched.nextCut : sched.lastCut),
          lte(transactions.date, status.dueDate),
        ),
      )
      .get();
    rows.push({
      accountId: acc.id,
      name: acc.name,
      last4: acc.last4,
      debtStatus: debtStatus ?? null,
      balanceCents,
      hasPostings: (s?.count ?? 0) > 0,
      statementDay: terms.statementDay,
      dueDay: terms.dueDay,
      certainty: terms.certainty,
      ...sched,
      state: status.state,
      closingDate: status.closingDate,
      dueDate: status.dueDate,
      daysLeft: daysBetween(today, status.dueDate),
      ledgerPaymentCents: Number(paid?.total ?? 0),
      markNote: mark?.note ?? null,
      lastMark: mark?.status ?? null,
      ...(() => {
        const shown = status.closingDate === sched.lastCut ? mark : status.closingDate === sched.nextCut ? nextStmt : undefined;
        return {
          statementBalanceCents: shown?.statementBalanceCents ?? null,
          minimumPaymentCents: shown?.minimumPaymentCents ?? null,
          noInterestPaymentCents: shown?.noInterestPaymentCents ?? null,
          dueFromStatement: !!shown,
        };
      })(),
    });
  }
  const priority: Record<PaymentState, number> = { vencido: 0, vencido_sin_confirmar: 1, por_pagar: 2, proximo: 3, sin_saldo: 4 };
  return rows.sort((a, b) => priority[a.state] - priority[b.state] || a.dueDate.localeCompare(b.dueDate));
}

/** Tarjetas sin calendario registrado (para invitar a capturarlo). */
export function cardsWithoutTerms(ex: Exec) {
  return ex
    .select({ id: accounts.id, name: accounts.name })
    .from(accounts)
    .where(and(eq(accounts.subtype, "credit_card"), isNull(accounts.archivedAt)))
    .all()
    .filter((a) => !currentTerms(ex, a.id));
}
