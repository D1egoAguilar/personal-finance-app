/** Presupuesto mensual por categoría: avance, ritmo y alertas. Funciones puras. */
import type { Cents } from "./money";
import { monthBounds } from "./dates";

export type BudgetState = "ok" | "ritmo" | "alerta" | "excedido";

export interface BudgetStatus {
  limitCents: Cents;
  spentCents: Cents;
  /** Gastos recurrentes de esa categoría que aún no ocurren este mes (proyección). */
  committedCents: Cents;
  remainingCents: Cents;
  ratio: number;
  /** Lo que "debería" llevar gastado a esta fecha si gastara parejo. */
  expectedCents: Cents;
  state: BudgetState;
}

/**
 * - excedido: gastado ≥ límite
 * - alerta: gastado ≥ alertPct del límite
 * - ritmo: va más rápido de lo esperado para el día del mes (≥ 115% de lo esperado y al menos 25% del límite)
 */
export function budgetStatus(
  limitCents: Cents,
  spentCents: Cents,
  alertPct: number,
  month: string,
  today: string,
  committedCents: Cents = 0,
): BudgetStatus {
  const { start, end } = monthBounds(month);
  const daysInMonth = Number(end.slice(8, 10));
  const elapsed = today < start ? 0 : today > end ? daysInMonth : Number(today.slice(8, 10));
  const expectedCents = Math.round((limitCents * elapsed) / daysInMonth);
  const ratio = limitCents > 0 ? spentCents / limitCents : 0;
  let state: BudgetState = "ok";
  if (spentCents >= limitCents) state = "excedido";
  else if (ratio * 100 >= alertPct) state = "alerta";
  else if (elapsed < daysInMonth && spentCents >= expectedCents * 1.15 && ratio >= 0.25) state = "ritmo";
  return { limitCents, spentCents, committedCents, remainingCents: limitCents - spentCents, ratio, expectedCents, state };
}

/** El presupuesto vigente para un mes: la versión con startMonth más reciente que cubra el mes. */
export function activeVersion<T extends { startMonth: string; endMonth: string | null }>(versions: readonly T[], month: string): T | null {
  return (
    [...versions]
      .filter((v) => v.startMonth <= month && (v.endMonth === null || v.endMonth >= month))
      .sort((a, b) => b.startMonth.localeCompare(a.startMonth))[0] ?? null
  );
}
