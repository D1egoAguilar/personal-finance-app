/**
 * Simulador mensual de caja y deudas. Determinista, en centavos, sin IA.
 *
 * Cada mes, en este orden:
 *  1. Entra el ingreso.
 *  2. Salen gastos fijos, gasto variable, cuotas a meses y la aportación al ahorro.
 *  3. Se pagan los mínimos de cada deuda revolvente.
 *  4. Lo que sobra por encima del colchón (si se elige) + pago extra + pagos únicos va a deudas según la estrategia.
 *  5. Sobre el saldo que queda se cobran intereses (pagar todo = $0 de interés).
 * Es una aproximación: los mínimos y tasas reales los define cada banco.
 */
import type { Cents } from "./money";
import { monthlyInterest } from "./planning";

export type Strategy = "avalancha" | "bola_nieve" | "minimos";

export interface SimDebt {
  id: string;
  name: string;
  balanceCents: Cents;
  annualRateBp: number;
  /** true si la tasa no se conoce (se usa annualRateBp como supuesto). */
  rateAssumed?: boolean;
}

export interface SimMonthInput {
  month: string;
  incomeCents: Cents;
  fixedCents: Cents;
  installmentsCents: Cents;
}

export interface SimParams {
  startCashCents: Cents;
  months: SimMonthInput[];
  variableSpendCents: Cents;
  savingsContributionCents: Cents;
  extraPaymentCents: Cents;
  oneTimePayments?: { month: string; amountCents: Cents }[];
  purchases?: { month: string; amountCents: Cents; msiMonths?: number }[];
  /** Usar la caja por encima de este colchón para pagar deudas. null = no usarla. */
  cashFloorCents: Cents | null;
  strategy: Strategy;
  debts: SimDebt[];
  /** Pago mínimo estimado: % del saldo, con un piso. */
  minPaymentPct?: number;
  minPaymentFloorCents?: Cents;
}

export interface SimRow {
  month: string;
  cashCents: Cents;
  savingsCents: Cents;
  debtCents: Cents;
  interestCents: Cents;
  paidToDebtCents: Cents;
  shortfallCents: Cents;
  debts: Record<string, Cents>;
}

export interface SimResult {
  rows: SimRow[];
  totalInterestCents: Cents;
  debtFreeMonth: string | null;
  minCashCents: Cents;
  firstShortfallMonth: string | null;
}

function order(debts: { id: string; balance: number; rate: number }[], s: Strategy) {
  const live = debts.filter((d) => d.balance > 0);
  if (s === "avalancha") return live.sort((a, b) => b.rate - a.rate || a.balance - b.balance);
  if (s === "bola_nieve") return live.sort((a, b) => a.balance - b.balance || b.rate - a.rate);
  return [];
}

export function simulate(p: SimParams): SimResult {
  const minPct = p.minPaymentPct ?? 0.05;
  const minFloor = p.minPaymentFloorCents ?? 20000;
  const debts = p.debts.map((d) => ({ id: d.id, balance: d.balanceCents, rate: d.annualRateBp }));
  const extraInstallments = new Map<string, number>();
  let cash = p.startCashCents;
  let savings = 0;
  let totalInterest = 0;
  let debtFreeMonth: string | null = debts.every((d) => d.balance <= 0) ? (p.months[0]?.month ?? null) : null;
  let minCash = cash;
  let firstShortfall: string | null = null;
  const rows: SimRow[] = [];

  p.months.forEach((m, idx) => {
    // Compras simuladas
    for (const pu of p.purchases ?? []) {
      if (pu.month !== m.month) continue;
      if (pu.msiMonths && pu.msiMonths > 1) {
        const cuota = Math.ceil(pu.amountCents / pu.msiMonths);
        for (let k = 0; k < pu.msiMonths; k++) {
          const target = p.months[idx + k]?.month;
          if (!target) break;
          const amt = k === pu.msiMonths - 1 ? pu.amountCents - cuota * (pu.msiMonths - 1) : cuota;
          extraInstallments.set(target, (extraInstallments.get(target) ?? 0) + amt);
        }
      } else cash -= pu.amountCents;
    }

    cash += m.incomeCents;
    cash -= m.fixedCents + p.variableSpendCents + m.installmentsCents + (extraInstallments.get(m.month) ?? 0);
    const contribution = Math.max(0, Math.min(p.savingsContributionCents, cash));
    cash -= contribution;
    savings += contribution;

    let paid = 0;
    // Mínimos
    for (const d of debts) {
      if (d.balance <= 0) continue;
      const min = Math.min(d.balance, Math.max(minFloor, Math.round(d.balance * minPct)));
      d.balance -= min;
      cash -= min;
      paid += min;
    }
    // Extra
    let extra = p.extraPaymentCents + (p.oneTimePayments ?? []).filter((o) => o.month === m.month).reduce((s, o) => s + o.amountCents, 0);
    if (p.cashFloorCents !== null) extra += Math.max(0, cash - extra - p.cashFloorCents);
    extra = Math.max(0, Math.min(extra, Math.max(0, cash)));
    for (const d of order(debts, p.strategy)) {
      if (extra <= 0) break;
      const pay = Math.min(extra, d.balance);
      d.balance -= pay;
      cash -= pay;
      paid += pay;
      extra -= pay;
    }
    // Intereses sobre lo que queda
    let interest = 0;
    for (const d of debts) {
      if (d.balance <= 0) continue;
      const i = monthlyInterest(d.balance, d.rate);
      d.balance += i;
      interest += i;
    }
    totalInterest += interest;

    const debt = debts.reduce((s, d) => s + Math.max(0, d.balance), 0);
    if (debt === 0 && debtFreeMonth === null) debtFreeMonth = m.month;
    minCash = Math.min(minCash, cash);
    const shortfall = cash < 0 ? -cash : 0;
    if (shortfall && !firstShortfall) firstShortfall = m.month;
    rows.push({
      month: m.month,
      cashCents: cash,
      savingsCents: savings,
      debtCents: debt,
      interestCents: interest,
      paidToDebtCents: paid,
      shortfallCents: shortfall,
      debts: Object.fromEntries(debts.map((d) => [d.id, Math.max(0, d.balance)])),
    });
  });

  return { rows, totalInterestCents: totalInterest, debtFreeMonth, minCashCents: minCash, firstShortfallMonth: firstShortfall };
}

export interface ScenarioPreset {
  key: "conservador" | "normal" | "optimista";
  label: string;
  incomeFactor: number;
  variableFactor: number;
}

export const SCENARIOS: ScenarioPreset[] = [
  { key: "conservador", label: "Conservador", incomeFactor: 0.9, variableFactor: 1.15 },
  { key: "normal", label: "Normal", incomeFactor: 1, variableFactor: 1 },
  { key: "optimista", label: "Optimista", incomeFactor: 1, variableFactor: 0.9 },
];
