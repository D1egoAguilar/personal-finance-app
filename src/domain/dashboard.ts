/**
 * Métricas del dashboard. Funciones puras: reciben filas ya agregadas y devuelven números.
 * Reglas:
 *  - "Disponible" = solo activos líquidos (bancos, efectivo). No es patrimonio.
 *  - La deuda se separa en CONFIRMADA (libro mayor de deudas con estado confirmado)
 *    y REPORTADA SIN CONFIRMAR (snapshots de documentos, como rango mín–máx).
 *  - El patrimonio neto confirmado no incluye deuda sin confirmar; se muestra aparte el rango.
 */
import type { Cents } from "./money";
import type { AccountKind } from "./ledger";

export type DebtStatus = "activa" | "liquidada" | "pendiente_confirmacion";
export type AccountSubtype =
  | "bank"
  | "cash"
  | "savings"
  | "receivable"
  | "credit_card"
  | "loan"
  | "financing_plan"
  | "other_liability"
  | "system";

export interface AccountBalanceRow {
  id: string;
  name: string;
  kind: AccountKind;
  subtype: AccountSubtype;
  isLiquid: boolean;
  /** Saldo natural según el libro mayor (activo: saldo; pasivo: deuda). */
  balanceCents: Cents;
  hasPostings: boolean;
  debtStatus: DebtStatus | null;
  /** Rango de saldos reportados por documentos (solo relevante si la deuda está pendiente). */
  reportedMinCents: Cents | null;
  reportedMaxCents: Cents | null;
}

export interface AccountSummary {
  liquidCents: Cents;
  cashCents: Cents;
  bankCents: Cents;
  savingsCents: Cents;
  /** Dinero que te deben (amigos, reembolsos pendientes). Activo no líquido. */
  receivablesCents: Cents;
  nonLiquidAssetsCents: Cents;
  totalAssetsCents: Cents;
  confirmedDebtCents: Cents;
  reportedDebtMinCents: Cents;
  reportedDebtMaxCents: Cents;
  pendingDebtCount: number;
  pendingDebtWithoutReportCount: number;
  netWorthConfirmedCents: Cents;
  /** Patrimonio si la deuda reportada fuera cierta (peor y mejor caso). */
  netWorthWithReportedLowCents: Cents;
  netWorthWithReportedHighCents: Cents;
}

export function summarizeAccounts(rows: readonly AccountBalanceRow[]): AccountSummary {
  const s: AccountSummary = {
    liquidCents: 0,
    cashCents: 0,
    bankCents: 0,
    savingsCents: 0,
    receivablesCents: 0,
    nonLiquidAssetsCents: 0,
    totalAssetsCents: 0,
    confirmedDebtCents: 0,
    reportedDebtMinCents: 0,
    reportedDebtMaxCents: 0,
    pendingDebtCount: 0,
    pendingDebtWithoutReportCount: 0,
    netWorthConfirmedCents: 0,
    netWorthWithReportedLowCents: 0,
    netWorthWithReportedHighCents: 0,
  };
  for (const r of rows) {
    if (r.kind === "asset") {
      s.totalAssetsCents += r.balanceCents;
      if (r.isLiquid) {
        s.liquidCents += r.balanceCents;
        if (r.subtype === "cash") s.cashCents += r.balanceCents;
        else if (r.subtype === "bank") s.bankCents += r.balanceCents;
      } else {
        s.nonLiquidAssetsCents += r.balanceCents;
      }
      if (r.subtype === "savings") s.savingsCents += r.balanceCents;
      if (r.subtype === "receivable") s.receivablesCents += r.balanceCents;
    } else if (r.kind === "liability") {
      if (r.debtStatus === "pendiente_confirmacion") {
        s.pendingDebtCount += 1;
        if (r.reportedMinCents === null || r.reportedMaxCents === null) {
          s.pendingDebtWithoutReportCount += 1;
        } else {
          s.reportedDebtMinCents += r.reportedMinCents;
          s.reportedDebtMaxCents += r.reportedMaxCents;
        }
      } else {
        s.confirmedDebtCents += r.balanceCents;
      }
    }
  }
  s.netWorthConfirmedCents = s.totalAssetsCents - s.confirmedDebtCents;
  s.netWorthWithReportedLowCents = s.netWorthConfirmedCents - s.reportedDebtMaxCents;
  s.netWorthWithReportedHighCents = s.netWorthConfirmedCents - s.reportedDebtMinCents;
  return s;
}

export interface CategoryFlowRow {
  month: string;
  categoryKind: "income" | "expense";
  excludeFromAverages: boolean;
  /** Suma de postings de la categoría (ingreso: negativo; gasto: positivo). */
  postingSumCents: Cents;
}

export interface MonthFlow {
  month: string;
  incomeCents: Cents;
  expenseCents: Cents;
  /** Ingreso no líquido (aportación patronal, rendimientos): no se suma a "ingresos del mes". */
  nonLiquidIncomeCents: Cents;
  netCents: Cents;
}

export function monthFlows(rows: readonly CategoryFlowRow[], months: readonly string[]): MonthFlow[] {
  const map = new Map<string, MonthFlow>(
    months.map((m) => [m, { month: m, incomeCents: 0, expenseCents: 0, nonLiquidIncomeCents: 0, netCents: 0 }]),
  );
  for (const r of rows) {
    const f = map.get(r.month);
    if (!f) continue;
    if (r.categoryKind === "income") {
      if (r.excludeFromAverages) f.nonLiquidIncomeCents += -r.postingSumCents;
      else f.incomeCents += -r.postingSumCents;
    } else {
      f.expenseCents += r.postingSumCents;
    }
  }
  for (const f of map.values()) f.netCents = f.incomeCents - f.expenseCents;
  return months.map((m) => map.get(m)!);
}

/** Cambio relativo; null si no hay base de comparación. */
export function pctChange(current: Cents, previous: Cents): number | null {
  if (previous === 0) return null;
  return (current - previous) / Math.abs(previous);
}

export interface DebtProgress {
  total: number;
  liquidated: number;
  active: number;
  pending: number;
}

export function debtProgress(statuses: readonly DebtStatus[]): DebtProgress {
  return {
    total: statuses.length,
    liquidated: statuses.filter((s) => s === "liquidada").length,
    active: statuses.filter((s) => s === "activa").length,
    pending: statuses.filter((s) => s === "pendiente_confirmacion").length,
  };
}
