/**
 * Importación CSV en 3 pasos: subir (mapeo) → aplicar columnas (revisión) → confirmar.
 * Nada entra al libro mayor hasta confirmar. Duplicados y filas anteriores al saldo inicial
 * se marcan como "omitir" por defecto.
 */
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { accounts, appSettings, categories, importBatches, importRows, postings, sources, transactions } from "../db/schema";
import type { DB, Exec } from "../db/client";
import { applyMapping, descriptionKey, guessHeaderRow, guessMapping, parseCsv, suggestCategory, type CsvMapping } from "@/domain/csv";
import { addDays } from "@/domain/dates";
import { naturalBalance, type MovementInput } from "@/domain/ledger";
import { audit, ServiceError } from "./audit";
import { createMovementIn } from "./transactions";

const MAX_BYTES = 2_000_000;
const settingKey = (accountId: string) => `csv_mapping:${accountId}`;

export function createBatch(db: DB, input: { filename: string; accountId: string; text: string }): string {
  if (!input.text.trim()) throw new ServiceError("El archivo está vacío.");
  if (input.text.length > MAX_BYTES) throw new ServiceError("El archivo es demasiado grande (máx. 2 MB).");
  return db.transaction((tx) => {
    const acc = tx.select().from(accounts).where(eq(accounts.id, input.accountId)).get();
    if (!acc || acc.kind === "equity") throw new ServiceError("Elige la cuenta a la que pertenece el archivo.");
    const rows = parseCsv(input.text);
    if (rows.length < 2) throw new ServiceError("No se encontraron filas en el archivo.");
    const row = tx
      .insert(importBatches)
      .values({ filename: input.filename, accountId: input.accountId, status: "mapeo", rawText: input.text, rowCount: rows.length })
      .returning()
      .get();
    audit(tx, { entity: "import_batch", entityId: row.id, action: "create", after: { filename: input.filename, accountId: input.accountId, rows: rows.length } });
    return row.id;
  });
}

export function getBatch(ex: Exec, id: string) {
  const batch = ex.select().from(importBatches).where(eq(importBatches.id, id)).get();
  if (!batch) return null;
  const account = ex.select().from(accounts).where(eq(accounts.id, batch.accountId)).get()!;
  const grid = parseCsv(batch.rawText);
  const saved = ex.select().from(appSettings).where(eq(appSettings.key, settingKey(batch.accountId))).get();
  const headerRow = guessHeaderRow(grid);
  const defaults: CsvMapping = {
    headerRow,
    dateCol: 0,
    descCol: 1,
    amountCol: 2,
    debitCol: null,
    creditCol: null,
    dateFormat: "DD/MM/YYYY",
    decimal: ".",
    positiveIs: account.kind === "liability" ? "cargo" : "abono",
    ...guessMapping(grid[headerRow] ?? []),
  } as CsvMapping;
  const mapping: CsvMapping = batch.mappingJson
    ? JSON.parse(batch.mappingJson)
    : saved
      ? { ...defaults, ...JSON.parse(saved.value), headerRow: JSON.parse(saved.value).headerRow ?? headerRow }
      : defaults;
  const rows = ex.select().from(importRows).where(eq(importRows.batchId, id)).orderBy(asc(importRows.idx)).all();
  return { batch, account, grid, mapping, rows, usedSavedMapping: !batch.mappingJson && !!saved };
}

export function listBatches(ex: Exec) {
  const accs = new Map(ex.select().from(accounts).all().map((a) => [a.id, a.name]));
  return ex
    .select({ id: importBatches.id, filename: importBatches.filename, accountId: importBatches.accountId, status: importBatches.status, rowCount: importBatches.rowCount, importedCount: importBatches.importedCount, createdAt: importBatches.createdAt })
    .from(importBatches)
    .orderBy(desc(importBatches.createdAt))
    .all()
    .map((b) => ({ ...b, accountName: accs.get(b.accountId) ?? "—" }));
}

/** Historial "clave de descripción → nombre de categoría", del movimiento más reciente. */
export function categoryHistory(ex: Exec): Map<string, string> {
  const rows = ex
    .select({ description: transactions.description, name: categories.name })
    .from(postings)
    .innerJoin(transactions, eq(postings.transactionId, transactions.id))
    .innerJoin(categories, eq(postings.categoryId, categories.id))
    .where(and(isNull(transactions.deletedAt), isNull(categories.archivedAt)))
    .orderBy(asc(transactions.date))
    .all();
  const m = new Map<string, string>();
  for (const r of rows) m.set(descriptionKey(r.description), r.name);
  return m;
}

/** Paso 2: aplica las columnas elegidas, detecta duplicados y sugiere categorías. */
export function applyBatchMapping(db: DB, id: string, mapping: CsvMapping): void {
  db.transaction((tx) => {
    const data = getBatch(tx, id);
    if (!data) throw new ServiceError("La importación no existe.");
    if (data.batch.status === "confirmado" || data.batch.status === "descartado") throw new ServiceError("Esta importación ya se cerró.");
    const { account, grid } = data;
    const parsed = applyMapping(grid, mapping);
    if (parsed.length === 0) throw new ServiceError("No hay filas después del encabezado.");
    if (parsed.every((r) => r.error)) throw new ServiceError(`Ninguna fila se pudo leer (${parsed[0]!.error}). Revisa las columnas y el formato de fecha.`);

    // Movimientos existentes de la cuenta (para duplicados) y fecha del último saldo inicial
    const existing = tx
      .select({ txId: transactions.id, date: transactions.date, type: transactions.type, amount: postings.amountCents })
      .from(postings)
      .innerJoin(transactions, eq(postings.transactionId, transactions.id))
      .where(and(eq(postings.accountId, account.id), isNull(transactions.deletedAt)))
      .all();
    const openingDate = existing.filter((e) => e.type === "saldo_inicial").reduce<string | null>((m, e) => (!m || e.date > m ? e.date : m), null);
    const used = new Set<string>();
    const seen = new Set<string>();
    const history = categoryHistory(tx);
    const catByName = new Map(tx.select().from(categories).where(isNull(categories.archivedAt)).all().map((c) => [`${c.kind}:${c.name}`, c.id]));

    tx.delete(importRows).where(eq(importRows.batchId, id)).run();
    for (const r of parsed) {
      let flag: "duplicado" | "anterior_saldo_inicial" | "repetido_en_archivo" | "error" | null = null;
      let flagDetail: string | null = null;
      let duplicateOf: string | null = null;
      let decision: "importar" | "omitir" = "importar";
      let kind: "gasto" | "ingreso" | "reembolso" | "entre_cuentas" | null = null;
      let categoryId: string | null = null;
      let suggested = false;

      if (r.error) {
        flag = "error";
        flagDetail = r.error;
        decision = "omitir";
      } else {
        const amount = r.amountCents!;
        // Delta natural en la cuenta: activo +entra; pasivo: un abono reduce la deuda.
        const natural = account.kind === "liability" ? -amount : amount;
        const match = existing.find(
          (e) =>
            !used.has(e.txId) &&
            e.type !== "saldo_inicial" &&
            naturalBalance(account.kind, e.amount) === natural &&
            e.date >= addDays(r.date!, -3) &&
            e.date <= addDays(r.date!, 3),
        );
        const key = `${r.date}|${amount}|${r.description.toLowerCase()}`;
        if (openingDate && r.date! <= openingDate) {
          flag = "anterior_saldo_inicial";
          flagDetail = `Es del ${r.date}; el saldo inicial de la cuenta (${openingDate}) ya lo incluye.`;
          decision = "omitir";
        } else if (match) {
          used.add(match.txId);
          flag = "duplicado";
          duplicateOf = match.txId;
          flagDetail = `Ya existe un movimiento del ${match.date} por el mismo importe.`;
          decision = "omitir";
        } else if (seen.has(key)) {
          flag = "repetido_en_archivo";
          flagDetail = "Hay otra fila idéntica en el archivo (puede ser legítimo, p. ej. dos pasajes).";
        }
        seen.add(key);

        if (amount < 0) kind = "gasto";
        else if (account.kind === "liability") {
          kind = "entre_cuentas";
          if (decision === "importar") {
            decision = "omitir";
            flagDetail = flagDetail ?? "Abono a la tarjeta: normalmente es un pago que ya registras desde tu banco. Si no, elige la cuenta de origen e impórtalo.";
          }
        } else kind = "ingreso";

        const name = suggestCategory(r.description, history);
        const catKind = kind === "ingreso" ? "income" : "expense";
        if (name && kind !== "entre_cuentas") {
          categoryId = catByName.get(`${catKind}:${name}`) ?? null;
          suggested = !!categoryId;
        }
      }
      tx.insert(importRows)
        .values({
          batchId: id,
          idx: r.idx,
          rawJson: JSON.stringify(r.raw),
          date: r.date,
          description: r.description || null,
          amountCents: r.amountCents,
          kind,
          categoryId,
          categorySuggested: suggested,
          decision,
          flag,
          flagDetail,
          duplicateOfTransactionId: duplicateOf,
        })
        .run();
    }
    tx.update(importBatches).set({ status: "revision", mappingJson: JSON.stringify(mapping), rowCount: parsed.length }).where(eq(importBatches.id, id)).run();
    const value = JSON.stringify(mapping);
    tx.insert(appSettings).values({ key: settingKey(account.id), value }).onConflictDoUpdate({ target: appSettings.key, set: { value } }).run();
  });
}

export interface RowDecision {
  id: string;
  decision: "importar" | "omitir";
  kind: "gasto" | "ingreso" | "reembolso" | "entre_cuentas";
  categoryId: string | null;
  counterAccountId: string | null;
  description: string;
}

function toInput(account: { id: string; kind: "asset" | "liability" | "equity" }, amount: number, d: RowDecision, counterKind: string | undefined, rowLabel: string): MovementInput {
  const abs = Math.abs(amount);
  const out = amount < 0;
  const need = <T,>(v: T | null, msg: string): T => {
    if (!v) throw new ServiceError(`${rowLabel}: ${msg}`);
    return v;
  };
  switch (d.kind) {
    case "gasto":
      if (!out) throw new ServiceError(`${rowLabel}: un gasto debe ser una salida (cargo). Para una entrada usa "Reembolso".`);
      return { type: account.kind === "liability" ? "compra" : "gasto", accountId: account.id, categoryId: need(d.categoryId, "elige categoría."), amountCents: abs };
    case "ingreso":
      if (out || account.kind !== "asset") throw new ServiceError(`${rowLabel}: un ingreso debe ser una entrada a una cuenta de activo.`);
      return { type: "ingreso", accountId: account.id, categoryId: need(d.categoryId, "elige categoría de ingreso."), amountCents: abs };
    case "reembolso":
      if (out) throw new ServiceError(`${rowLabel}: un reembolso debe ser una entrada (abono).`);
      return { type: "reembolso", accountId: account.id, categoryId: need(d.categoryId, "elige la categoría del gasto original."), amountCents: abs };
    case "entre_cuentas": {
      const counter = need(d.counterAccountId, "elige la otra cuenta.");
      if (account.kind === "asset") {
        if (counterKind === "liability") {
          if (!out) throw new ServiceError(`${rowLabel}: una entrada desde una tarjeta no es un pago; revisa el tipo.`);
          return { type: "pago_tarjeta", fromAccountId: account.id, toAccountId: counter, amountCents: abs };
        }
        return out
          ? { type: "transferencia", fromAccountId: account.id, toAccountId: counter, amountCents: abs }
          : { type: "transferencia", fromAccountId: counter, toAccountId: account.id, amountCents: abs };
      }
      // Cuenta importada = tarjeta: un abono es un pago desde la otra cuenta (activo).
      if (out || counterKind !== "asset") throw new ServiceError(`${rowLabel}: en una tarjeta, "entre cuentas" es un pago (abono) desde un banco o efectivo.`);
      return { type: "pago_tarjeta", fromAccountId: counter, toAccountId: account.id, amountCents: abs };
    }
  }
}

/** Paso 3: crea los movimientos de las filas marcadas "importar", todo o nada. */
export function confirmBatch(db: DB, id: string, decisions: RowDecision[]): { imported: number; skipped: number } {
  return db.transaction((tx) => {
    const batch = tx.select().from(importBatches).where(eq(importBatches.id, id)).get();
    if (!batch || batch.status !== "revision") throw new ServiceError("La importación no está lista para confirmar.");
    const account = tx.select().from(accounts).where(eq(accounts.id, batch.accountId)).get()!;
    const kinds = new Map(tx.select({ id: accounts.id, kind: accounts.kind }).from(accounts).all().map((a) => [a.id, a.kind]));
    const rows = new Map(tx.select().from(importRows).where(eq(importRows.batchId, id)).all().map((r) => [r.id, r]));
    const source = tx
      .insert(sources)
      .values({ label: `Importación CSV: ${batch.filename}`, kind: "import", sourceDate: new Date().toISOString().slice(0, 10), notes: `Cuenta ${account.name}` })
      .returning()
      .get();
    let imported = 0;
    let skipped = 0;
    for (const d of decisions) {
      const row = rows.get(d.id);
      if (!row) throw new ServiceError("Fila desconocida.");
      const label = `Fila ${row.idx + 1}`;
      tx.update(importRows)
        .set({ decision: d.decision, kind: d.kind, categoryId: d.categoryId, counterAccountId: d.counterAccountId, description: d.description || row.description })
        .where(eq(importRows.id, row.id))
        .run();
      if (d.decision === "omitir") {
        skipped++;
        continue;
      }
      if (row.flag === "error" || !row.date || row.amountCents === null) throw new ServiceError(`${label}: no se puede importar (${row.flagDetail ?? "datos incompletos"}).`);
      const input = toInput(account, row.amountCents, d, d.counterAccountId ? kinds.get(d.counterAccountId) : undefined, label);
      let txId: string;
      try {
        txId = createMovementIn(tx, input, {
          date: row.date,
          description: (d.description || row.description || "Movimiento importado").slice(0, 200),
          paymentMethod: account.subtype === "credit_card" ? "credito" : null,
          certainty: "confirmado",
          sourceId: source.id,
          tags: ["importado"],
          notes: `Importado de ${batch.filename}`,
        });
      } catch (e) {
        throw new ServiceError(`${label}: ${(e as Error).message}`);
      }
      tx.update(importRows).set({ transactionId: txId }).where(eq(importRows.id, row.id)).run();
      imported++;
    }
    tx.update(importBatches)
      .set({ status: "confirmado", importedCount: imported, sourceId: source.id, confirmedAt: new Date().toISOString() })
      .where(eq(importBatches.id, id))
      .run();
    audit(tx, { entity: "import_batch", entityId: id, action: "status_change", after: { status: "confirmado", imported, skipped } });
    return { imported, skipped };
  });
}

export function discardBatch(db: DB, id: string): void {
  db.transaction((tx) => {
    const b = tx.select().from(importBatches).where(eq(importBatches.id, id)).get();
    if (!b || b.status === "confirmado") throw new ServiceError("No se puede descartar.");
    tx.update(importBatches).set({ status: "descartado" }).where(eq(importBatches.id, id)).run();
    audit(tx, { entity: "import_batch", entityId: id, action: "status_change", after: { status: "descartado" } });
  });
}

/** CSV de movimientos (para Excel): fecha, tipo, descripción, cuenta(s), categoría, importe. */
export function movementsCsv(ex: Exec): string {
  const rows = ex
    .select({
      date: transactions.date,
      type: transactions.type,
      description: transactions.description,
      certainty: transactions.certainty,
      account: accounts.name,
      category: categories.name,
      amount: postings.amountCents,
      notes: transactions.notes,
    })
    .from(postings)
    .innerJoin(transactions, eq(postings.transactionId, transactions.id))
    .leftJoin(accounts, eq(postings.accountId, accounts.id))
    .leftJoin(categories, eq(postings.categoryId, categories.id))
    .where(and(isNull(transactions.deletedAt), sql`(${accounts.isSystem} IS NULL OR ${accounts.isSystem} = 0)`))
    .orderBy(asc(transactions.date))
    .all();
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const cents = (c: number) => `${c < 0 ? "-" : ""}${Math.trunc(Math.abs(c) / 100)}.${String(Math.abs(c) % 100).padStart(2, "0")}`;
  const lines = ["fecha,tipo,descripcion,cuenta,categoria,importe_posting,certeza,notas"];
  for (const r of rows) lines.push([r.date, r.type, r.description, r.account, r.category, cents(r.amount), r.certainty, r.notes].map(esc).join(","));
  return "﻿" + lines.join("\r\n") + "\r\n";
}
