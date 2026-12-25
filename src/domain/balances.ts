import type { Cents } from "./money";

export type ReconciliationStatus = "ok" | "diferencia" | "sin_movimientos";

export interface ReconciliationResult {
  snapshotCents: Cents;
  ledgerCents: Cents;
  differenceCents: Cents;
  status: ReconciliationStatus;
}

/**
 * Compara el saldo confirmado/reportado (estado de cuenta, app del banco) con el saldo
 * del libro mayor a esa fecha. diferencia = snapshot − libro mayor.
 * Si la cuenta no tiene movimientos, el snapshot es solo informativo.
 */
export function reconcile(snapshotCents: Cents, ledgerCents: Cents, accountHasPostings: boolean): ReconciliationResult {
  const differenceCents = snapshotCents - ledgerCents;
  const status: ReconciliationStatus = !accountHasPostings
    ? "sin_movimientos"
    : differenceCents === 0
      ? "ok"
      : "diferencia";
  return { snapshotCents, ledgerCents, differenceCents, status };
}

/** Saldo acumulado línea por línea (para la vista de libro mayor de una cuenta). */
export function runningBalance<T extends { naturalDeltaCents: Cents }>(rowsOldestFirst: readonly T[]) {
  let acc = 0;
  return rowsOldestFirst.map((r) => {
    acc += r.naturalDeltaCents;
    return { ...r, balanceCents: acc };
  });
}
