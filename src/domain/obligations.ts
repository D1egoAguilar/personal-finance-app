/**
 * Cuotas de planes a meses y ocurrencias de ingresos/gastos recurrentes.
 * Todo es proyección: nada de aquí entra al libro mayor por sí solo.
 */
import type { Cents } from "./money";
import { addDays, monthOf, shiftMonth } from "./dates";
import { dayInMonth, dueDateForCut, nextCutAfter } from "./card-calendar";

// ───────── Planes a meses ─────────

export interface PlanState {
  months: number;
  billedCount: number;
  installmentCents: Cents;
  /** Saldo aún no facturado. */
  remainingCents: Cents;
}

export function remainingInstallments(p: PlanState): number {
  return Math.max(0, p.months - p.billedCount);
}

/**
 * Importes de las cuotas que faltan. La última absorbe la diferencia (redondeos del banco):
 * ej. $1,994.05 en 7 cuotas de $285 → 6 × $285 + $284.05.
 */
export function upcomingInstallmentAmounts(p: PlanState): Cents[] {
  const n = remainingInstallments(p);
  const out: Cents[] = [];
  let left = p.remainingCents;
  for (let i = 0; i < n && left > 0; i++) {
    const amount = i === n - 1 ? left : Math.min(p.installmentCents, left);
    out.push(amount);
    left -= amount;
  }
  return out;
}

export interface InstallmentEvent {
  number: number;
  /** Corte en el que se factura (si la factura una tarjeta). */
  cutDate: string | null;
  /** Fecha límite en la que hay que pagarla. */
  dueDate: string;
  amountCents: Cents;
}

/**
 * Calendario de cuotas futuras. Con tarjeta: una cuota por corte posterior a asOf, pagadera en la
 * fecha límite de ese corte. Sin tarjeta: una cuota mensual el dueDay, después de asOf.
 */
export function planSchedule(
  p: PlanState & { asOf: string },
  billing: { statementDay: number; dueDay: number } | null,
  dueDay: number | null,
): InstallmentEvent[] {
  const amounts = upcomingInstallmentAmounts(p);
  const events: InstallmentEvent[] = [];
  let cursor = p.asOf;
  for (let i = 0; i < amounts.length; i++) {
    let cutDate: string | null = null;
    let dueDate: string;
    if (billing) {
      cutDate = nextCutAfter(cursor, billing.statementDay);
      dueDate = dueDateForCut(cutDate, billing.dueDay);
      cursor = cutDate;
    } else {
      const day = dueDay ?? 1;
      const thisMonth = dayInMonth(monthOf(cursor), day);
      dueDate = thisMonth > cursor ? thisMonth : dayInMonth(shiftMonth(monthOf(cursor), 1), day);
      cursor = dueDate;
    }
    events.push({ number: p.billedCount + i + 1, cutDate, dueDate, amountCents: amounts[i]! });
  }
  return events;
}

// ───────── Recurrentes ─────────

export type Frequency = "semanal" | "quincenal" | "mensual" | "bimestral" | "anual";

export type WeekendAdjust = "ninguno" | "anterior" | "siguiente";

export interface RecurringRuleLike {
  frequency: Frequency;
  dayOfMonth: number | null;
  startDate: string;
  endDate: string | null;
  weekendAdjust?: WeekendAdjust;
}

/** 0 = domingo … 6 = sábado */
export function weekday(iso: string): number {
  return new Date(`${iso}T00:00:00Z`).getUTCDay();
}

/** Mueve sábado/domingo al viernes anterior o al lunes siguiente. (No considera días festivos.) */
export function adjustForWeekend(iso: string, mode: WeekendAdjust): string {
  if (mode === "ninguno") return iso;
  const wd = weekday(iso);
  if (wd !== 0 && wd !== 6) return iso;
  if (mode === "anterior") return addDays(iso, wd === 6 ? -1 : -2);
  return addDays(iso, wd === 6 ? 2 : 1);
}

function monthIndex(month: string): number {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return y * 12 + (m - 1);
}

/**
 * Fechas en las que ocurre una regla dentro de [from, to] (inclusive), ya ajustadas por fin de semana.
 * Se calcula con un margen de 3 días para que un ajuste que cruza de mes caiga en el periodo correcto.
 */
export function occurrences(rule: RecurringRuleLike, from: string, to: string): string[] {
  const mode = rule.weekendAdjust ?? "ninguno";
  if (mode === "ninguno") return rawOccurrences(rule, from, to);
  const start = rule.startDate > from ? rule.startDate : from;
  const end = rule.endDate && rule.endDate < to ? rule.endDate : to;
  return rawOccurrences(rule, addDays(from, -3), addDays(to, 3))
    .map((d) => adjustForWeekend(d, mode))
    .filter((d) => d >= start && d <= end);
}

function rawOccurrences(rule: RecurringRuleLike, from: string, to: string): string[] {
  const start = rule.startDate > from ? rule.startDate : from;
  const end = rule.endDate && rule.endDate < to ? rule.endDate : to;
  if (start > end) return [];
  const out: string[] = [];

  if (rule.frequency === "semanal") {
    let d = rule.startDate;
    while (d < start) d = addDays(d, 7);
    for (; d <= end; d = addDays(d, 7)) out.push(d);
    return out;
  }

  const day = rule.dayOfMonth ?? Number(rule.startDate.slice(8, 10));
  const startIdx = monthIndex(monthOf(rule.startDate));
  for (let m = monthOf(start); m <= monthOf(end); m = shiftMonth(m, 1)) {
    const diff = monthIndex(m) - startIdx;
    let dates: string[] = [];
    if (rule.frequency === "mensual") dates = [dayInMonth(m, day)];
    else if (rule.frequency === "bimestral" && diff % 2 === 0) dates = [dayInMonth(m, day)];
    else if (rule.frequency === "anual" && diff % 12 === 0) dates = [dayInMonth(m, day)];
    else if (rule.frequency === "quincenal") {
      const first = ((day - 1) % 15) + 1;
      dates = [dayInMonth(m, first), dayInMonth(m, first + 15)];
    }
    for (const d of dates) if (d >= start && d <= end && d >= rule.startDate) out.push(d);
  }
  return out;
}

/** % del ingreso comprometido. null si no hay ingreso registrado para comparar. */
export function committedRatio(obligationsCents: Cents, incomeCents: Cents): number | null {
  return incomeCents > 0 ? obligationsCents / incomeCents : null;
}
