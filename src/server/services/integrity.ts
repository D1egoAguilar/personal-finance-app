/**
 * Validación contable y de integridad de la base. Solo lee: nunca corrige nada por sí sola.
 */
import { sql } from "drizzle-orm";
import type { Exec } from "../db/client";

export interface IntegrityCheck {
  key: string;
  label: string;
  ok: boolean;
  detail: string;
  /** Hasta 20 ejemplos de lo que falló. */
  items?: string[];
}

export interface IntegrityReport {
  ok: boolean;
  checkedAt: string;
  checks: IntegrityCheck[];
}

const LIMIT = 20;

export function checkIntegrity(ex: Exec): IntegrityReport {
  const checks: IntegrityCheck[] = [];

  const integ = ex.all<{ integrity_check: string }>(sql`PRAGMA integrity_check`).map((r) => r.integrity_check);
  checks.push({
    key: "sqlite",
    label: "Archivo SQLite íntegro",
    ok: integ.length === 1 && integ[0] === "ok",
    detail: integ.length === 1 && integ[0] === "ok" ? "PRAGMA integrity_check = ok" : `${integ.length} problema(s)`,
    items: integ[0] === "ok" ? undefined : integ.slice(0, LIMIT),
  });

  const fk = ex.all<{ table: string; rowid: number; parent: string }>(sql`PRAGMA foreign_key_check`);
  checks.push({
    key: "fk",
    label: "Referencias válidas (llaves foráneas)",
    ok: fk.length === 0,
    detail: fk.length === 0 ? "Sin referencias rotas" : `${fk.length} referencia(s) rota(s)`,
    items: fk.slice(0, LIMIT).map((r) => `${r.table} #${r.rowid} → ${r.parent}`),
  });

  const unbalanced = ex.all<{ id: string; date: string; description: string; total: number }>(sql`
    SELECT t.id, t.date, t.description, SUM(p.amount_cents) AS total
    FROM transactions t JOIN postings p ON p.transaction_id = t.id
    WHERE t.deleted_at IS NULL
    GROUP BY t.id HAVING SUM(p.amount_cents) <> 0
    ORDER BY t.date DESC`);
  checks.push({
    key: "balanced",
    label: "Cada movimiento suma 0 (partida doble)",
    ok: unbalanced.length === 0,
    detail: unbalanced.length === 0 ? "Todos cuadran" : `${unbalanced.length} movimiento(s) no cuadran`,
    items: unbalanced.slice(0, LIMIT).map((r) => `${r.date} · ${r.description} · diferencia ${(r.total / 100).toFixed(2)}`),
  });

  const thin = ex.all<{ id: string; date: string; description: string; n: number }>(sql`
    SELECT t.id, t.date, t.description, COUNT(p.id) AS n
    FROM transactions t LEFT JOIN postings p ON p.transaction_id = t.id
    WHERE t.deleted_at IS NULL
    GROUP BY t.id HAVING COUNT(p.id) < 2
    ORDER BY t.date DESC`);
  checks.push({
    key: "postings",
    label: "Cada movimiento tiene al menos 2 partidas",
    ok: thin.length === 0,
    detail: thin.length === 0 ? "Correcto" : `${thin.length} movimiento(s) incompletos`,
    items: thin.slice(0, LIMIT).map((r) => `${r.date} · ${r.description} · ${r.n} partida(s)`),
  });

  const total = ex.get<{ s: number | null }>(sql`
    SELECT SUM(p.amount_cents) AS s FROM postings p JOIN transactions t ON t.id = p.transaction_id WHERE t.deleted_at IS NULL`);
  const sum = total?.s ?? 0;
  checks.push({
    key: "trial",
    label: "Balanza de comprobación (suma global = 0)",
    ok: sum === 0,
    detail: sum === 0 ? "Activos = pasivos + capital + resultado" : `Descuadre global de ${(sum / 100).toFixed(2)}`,
  });

  const cat = ex.all<{ description: string; date: string; name: string }>(sql`
    SELECT t.description, t.date, c.name
    FROM postings p
    JOIN transactions t ON t.id = p.transaction_id
    JOIN categories c ON c.id = p.category_id
    WHERE t.deleted_at IS NULL AND t.type IN ('transferencia','cargo_msi','saldo_inicial','ajuste')
    ORDER BY t.date DESC`);
  checks.push({
    key: "neutral",
    label: "Transferencias, cargos a meses y saldos iniciales no son ingreso ni gasto",
    ok: cat.length === 0,
    detail:
      cat.length === 0
        ? "Ninguno toca una categoría (en los pagos de tarjeta o préstamo solo el interés es gasto)"
        : `${cat.length} partida(s) con categoría`,
    items: cat.slice(0, LIMIT).map((r) => `${r.date} · ${r.description} → ${r.name}`),
  });

  const last4 = ex.all<{ name: string }>(sql`
    SELECT name FROM accounts WHERE last4 IS NOT NULL AND (length(last4) <> 4 OR last4 GLOB '*[^0-9]*')`);
  checks.push({
    key: "last4",
    label: "Solo se guardan los últimos 4 dígitos",
    ok: last4.length === 0,
    detail: last4.length === 0 ? "Correcto" : `${last4.length} cuenta(s) con un número no permitido`,
    items: last4.map((r) => r.name),
  });

  return { ok: checks.every((c) => c.ok), checkedAt: new Date().toISOString(), checks };
}
