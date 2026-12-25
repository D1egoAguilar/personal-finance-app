import { createHash } from "node:crypto";
import { and, desc, eq, inArray, isNull, like, or, sql, type SQL } from "drizzle-orm";
import { accounts, categories, postings, tags, transactionTags, transactions } from "../db/schema";
import type { DB, Exec } from "../db/client";
import {
  buildPostings,
  decodeMovement,
  movementAmount,
  validateMovementRefs,
  validatePostings,
  type MovementInput,
  type PostingDraft,
  type TxType,
} from "@/domain/ledger";
import { isISODate, monthBounds } from "@/domain/dates";
import { audit, ServiceError } from "./audit";
import { kindMaps } from "./ledger-queries";

export interface MovementMeta {
  date: string;
  description: string;
  paymentMethod?: string | null;
  notes?: string | null;
  certainty?: "confirmado" | "pendiente";
  sourceId?: string | null;
  isRecurring?: boolean;
  tags?: string[];
  externalId?: string | null;
  /** Viaje al que pertenece (opcional). */
  tripId?: string | null;
}

function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function dedupHash(date: string, ps: readonly PostingDraft[], description: string): string {
  const accountsPart = ps
    .filter((p) => p.accountId)
    .map((p) => `${p.accountId}:${p.amountCents}`)
    .sort()
    .join(",");
  return createHash("sha256").update(`${date}|${accountsPart}|${normalize(description)}`).digest("hex");
}

function checkMeta(meta: MovementMeta) {
  if (!isISODate(meta.date)) throw new ServiceError("Fecha inválida.");
  if (!meta.description.trim()) throw new ServiceError("La descripción es obligatoria.");
}

function prepare(ex: Exec, input: MovementInput): PostingDraft[] {
  validateMovementRefs(input, kindMaps(ex));
  const ps = buildPostings(input);
  validatePostings(ps);
  return ps;
}

function setTags(ex: Exec, transactionId: string, names: readonly string[] | undefined) {
  ex.delete(transactionTags).where(eq(transactionTags.transactionId, transactionId)).run();
  const unique = [...new Set((names ?? []).map((n) => n.trim().toLowerCase()).filter(Boolean))];
  for (const name of unique) {
    let tag = ex.select().from(tags).where(eq(tags.name, name)).get();
    if (!tag) tag = ex.insert(tags).values({ name }).returning().get();
    ex.insert(transactionTags).values({ transactionId, tagId: tag.id }).run();
  }
}

function snapshotOf(ex: Exec, id: string) {
  const tx = ex.select().from(transactions).where(eq(transactions.id, id)).get();
  if (!tx) return null;
  const ps = ex.select().from(postings).where(eq(postings.transactionId, id)).all();
  return { ...tx, postings: ps };
}

export function createMovementIn(ex: Exec, input: MovementInput, meta: MovementMeta): string {
  checkMeta(meta);
  const ps = prepare(ex, input);
  const row = ex
    .insert(transactions)
    .values({
      date: meta.date,
      description: meta.description.trim(),
      type: input.type,
      paymentMethod: meta.paymentMethod || null,
      notes: meta.notes || null,
      certainty: meta.certainty ?? "confirmado",
      sourceId: meta.sourceId ?? null,
      isRecurring: meta.isRecurring ?? false,
      externalId: meta.externalId ?? null,
      tripId: meta.tripId || null,
      dedupHash: dedupHash(meta.date, ps, meta.description),
    })
    .returning({ id: transactions.id })
    .get();
  for (const p of ps) ex.insert(postings).values({ ...p, transactionId: row.id }).run();
  setTags(ex, row.id, meta.tags);
  audit(ex, { entity: "transaction", entityId: row.id, action: "create", after: snapshotOf(ex, row.id) });
  return row.id;
}

export function createMovement(db: DB, input: MovementInput, meta: MovementMeta): string {
  return db.transaction((tx) => createMovementIn(tx, input, meta));
}

export function updateMovement(db: DB, id: string, input: MovementInput, meta: MovementMeta, reason?: string): void {
  checkMeta(meta);
  db.transaction((tx) => {
    const before = snapshotOf(tx, id);
    if (!before || before.deletedAt) throw new ServiceError("El movimiento no existe.");
    const ps = prepare(tx, input);
    tx.update(transactions)
      .set({
        date: meta.date,
        description: meta.description.trim(),
        type: input.type,
        paymentMethod: meta.paymentMethod || null,
        notes: meta.notes || null,
        certainty: meta.certainty ?? before.certainty,
        isRecurring: meta.isRecurring ?? false,
        tripId: meta.tripId || null,
        dedupHash: dedupHash(meta.date, ps, meta.description),
        updatedAt: new Date().toISOString(),
      })
      .where(eq(transactions.id, id))
      .run();
    tx.delete(postings).where(eq(postings.transactionId, id)).run();
    for (const p of ps) tx.insert(postings).values({ ...p, transactionId: id }).run();
    setTags(tx, id, meta.tags);
    audit(tx, { entity: "transaction", entityId: id, action: "update", before, after: snapshotOf(tx, id), reason });
  });
}

/** Borrado lógico: el movimiento deja de contar pero queda en el historial. */
export function deleteMovement(db: DB, id: string, reason?: string): void {
  db.transaction((tx) => {
    const before = snapshotOf(tx, id);
    if (!before || before.deletedAt) throw new ServiceError("El movimiento no existe.");
    tx.update(transactions).set({ deletedAt: new Date().toISOString() }).where(eq(transactions.id, id)).run();
    audit(tx, { entity: "transaction", entityId: id, action: "delete", before, reason });
  });
}

export interface MovementFilters {
  q?: string;
  type?: TxType;
  accountId?: string;
  categoryId?: string;
  month?: string;
  certainty?: "confirmado" | "pendiente";
  limit?: number;
}

export interface MovementRow {
  id: string;
  date: string;
  description: string;
  type: TxType;
  certainty: "confirmado" | "pendiente";
  paymentMethod: string | null;
  notes: string | null;
  isRecurring: boolean;
  tags: string[];
  amountCents: number;
  interestCents: number;
  fromName: string | null;
  toName: string | null;
  categoryName: string | null;
  categoryColor: string | null;
  /** Efecto para el resumen: + ingreso, − gasto, 0 movimiento neutro (transferencia/pago/ajuste). */
  flow: "income" | "expense" | "neutral";
}

export function listMovements(ex: Exec, f: MovementFilters = {}): MovementRow[] {
  const conds: (SQL | undefined)[] = [isNull(transactions.deletedAt)];
  if (f.q?.trim()) {
    const q = `%${f.q.trim()}%`;
    conds.push(or(like(transactions.description, q), like(transactions.notes, q)));
  }
  if (f.type) conds.push(eq(transactions.type, f.type));
  if (f.certainty) conds.push(eq(transactions.certainty, f.certainty));
  if (f.month) {
    const { start, end } = monthBounds(f.month);
    conds.push(sql`${transactions.date} BETWEEN ${start} AND ${end}`);
  }
  if (f.accountId) {
    conds.push(
      sql`EXISTS (SELECT 1 FROM ${postings} p WHERE p.transaction_id = ${transactions.id} AND p.account_id = ${f.accountId})`,
    );
  }
  if (f.categoryId) {
    conds.push(
      sql`EXISTS (SELECT 1 FROM ${postings} p WHERE p.transaction_id = ${transactions.id} AND p.category_id = ${f.categoryId})`,
    );
  }
  const txs = ex
    .select()
    .from(transactions)
    .where(and(...conds))
    .orderBy(desc(transactions.date), desc(transactions.createdAt))
    .limit(f.limit ?? 500)
    .all();
  if (txs.length === 0) return [];

  const ids = txs.map((t) => t.id);
  const ps = ex.select().from(postings).where(inArray(postings.transactionId, ids)).all();
  const accMap = new Map(ex.select().from(accounts).all().map((a) => [a.id, a]));
  const catMap = new Map(ex.select().from(categories).all().map((c) => [c.id, c]));
  const tagRows = ex
    .select({ transactionId: transactionTags.transactionId, name: tags.name })
    .from(transactionTags)
    .innerJoin(tags, eq(transactionTags.tagId, tags.id))
    .where(inArray(transactionTags.transactionId, ids))
    .all();

  const byTx = new Map<string, typeof ps>();
  for (const p of ps) byTx.set(p.transactionId, [...(byTx.get(p.transactionId) ?? []), p]);

  return txs.map((t) => {
    const tps = byTx.get(t.id) ?? [];
    const accPs = tps.filter((p) => p.accountId);
    const catP = tps.find((p) => p.categoryId);
    const category = catP ? catMap.get(catP.categoryId!) : undefined;
    const pos = accPs.find((p) => p.amountCents > 0);
    const neg = accPs.find((p) => p.amountCents < 0);
    const name = (p?: (typeof ps)[number]) => (p ? (accMap.get(p.accountId!)?.name ?? null) : null);

    let fromName: string | null = null;
    let toName: string | null = null;
    let flow: MovementRow["flow"] = "neutral";
    switch (t.type) {
      case "ingreso":
        toName = name(pos);
        flow = "income";
        break;
      case "reembolso":
        toName = name(pos);
        flow = "income";
        break;
      case "gasto":
      case "compra":
      case "suscripcion":
      case "cargo_financiero":
        fromName = name(neg);
        flow = "expense";
        break;
      case "saldo_inicial":
      case "ajuste": {
        const main = accPs.find((p) => accMap.get(p.accountId!)?.kind !== "equity");
        toName = name(main);
        break;
      }
      default:
        fromName = name(neg);
        toName = name(pos);
    }
    const isPayment = t.type === "pago_tarjeta" || t.type === "pago_prestamo";
    return {
      id: t.id,
      date: t.date,
      description: t.description,
      type: t.type,
      certainty: t.certainty,
      paymentMethod: t.paymentMethod,
      notes: t.notes,
      isRecurring: t.isRecurring,
      tags: tagRows.filter((r) => r.transactionId === t.id).map((r) => r.name),
      amountCents: isPayment ? -(neg?.amountCents ?? 0) : movementAmount(tps),
      interestCents: isPayment && catP ? catP.amountCents : 0,
      fromName,
      toName,
      categoryName: category?.name ?? null,
      categoryColor: category?.color ?? null,
      flow,
    };
  });
}

export function getMovementForEdit(ex: Exec, id: string) {
  const tx = ex.select().from(transactions).where(and(eq(transactions.id, id), isNull(transactions.deletedAt))).get();
  if (!tx) return null;
  const ps = ex.select().from(postings).where(eq(postings.transactionId, id)).all();
  const kinds = kindMaps(ex);
  const input = decodeMovement(tx.type, ps, kinds.account);
  const tagNames = ex
    .select({ name: tags.name })
    .from(transactionTags)
    .innerJoin(tags, eq(transactionTags.tagId, tags.id))
    .where(eq(transactionTags.transactionId, id))
    .all()
    .map((r) => r.name);
  return { tx, input, tags: tagNames };
}

/** Movimientos activos que coinciden con el hash (base para detectar duplicados en importaciones). */
export function findByDedupHash(ex: Exec, hash: string) {
  return ex
    .select()
    .from(transactions)
    .where(and(eq(transactions.dedupHash, hash), isNull(transactions.deletedAt)))
    .all();
}
