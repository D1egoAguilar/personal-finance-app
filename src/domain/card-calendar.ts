/**
 * Calendario de tarjetas de crédito.
 *
 * Reglas:
 *  - Día de corte y día límite son días del mes, recurrentes e independientes.
 *  - Si el día no existe en un mes (31 en noviembre, 30 en febrero) se usa el último día de ese mes.
 *  - La fecha límite de un corte es la PRIMERA fecha con ese día estrictamente posterior al corte:
 *    en el mismo mes si cae después del corte, si no en el mes siguiente.
 *    (No se asume "corte + 20 días".)
 */
import { shiftMonth } from "./dates";

export interface CardDays {
  statementDay: number;
  dueDay: number;
}

export function isValidDay(day: number): boolean {
  return Number.isInteger(day) && day >= 1 && day <= 31;
}

/** Fecha ISO del día `day` en el mes "YYYY-MM", recortando al último día disponible. */
export function dayInMonth(month: string, day: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${month}-${String(Math.min(day, last)).padStart(2, "0")}`;
}

/** Fecha límite de pago correspondiente a un corte. */
export function dueDateForCut(cutISO: string, dueDay: number): string {
  const month = cutISO.slice(0, 7);
  const sameMonth = dayInMonth(month, dueDay);
  return sameMonth > cutISO ? sameMonth : dayInMonth(shiftMonth(month, 1), dueDay);
}

/** Corte más reciente en o antes de hoy. */
export function lastCutOnOrBefore(todayISO: string, statementDay: number): string {
  const month = todayISO.slice(0, 7);
  const thisMonth = dayInMonth(month, statementDay);
  return thisMonth <= todayISO ? thisMonth : dayInMonth(shiftMonth(month, -1), statementDay);
}

/** Primer corte estrictamente después de hoy. */
export function nextCutAfter(todayISO: string, statementDay: number): string {
  const month = todayISO.slice(0, 7);
  const thisMonth = dayInMonth(month, statementDay);
  return thisMonth > todayISO ? thisMonth : dayInMonth(shiftMonth(month, 1), statementDay);
}

export interface CardSchedule {
  lastCut: string;
  lastDue: string;
  nextCut: string;
  nextDue: string;
}

export function cardSchedule(days: CardDays, todayISO: string): CardSchedule {
  const lastCut = lastCutOnOrBefore(todayISO, days.statementDay);
  const nextCut = nextCutAfter(todayISO, days.statementDay);
  return {
    lastCut,
    lastDue: dueDateForCut(lastCut, days.dueDay),
    nextCut,
    nextDue: dueDateForCut(nextCut, days.dueDay),
  };
}

/**
 * pago_minimo: se cubrió el mínimo (sin comisión por atraso), pero el saldo restante genera intereses.
 * Para el calendario cuenta como periodo atendido; la UI lo señala aparte.
 */
export type CycleMark = "pendiente" | "pagado" | "pago_minimo" | "no_pagado" | "sin_saldo";

export type PaymentState =
  /** El periodo anterior ya está pagado (o sin saldo): se muestra el siguiente. */
  | "proximo"
  /** Ya cortó y la fecha límite no ha pasado. */
  | "por_pagar"
  /** La fecha límite pasó y el usuario no ha dicho si pagó. */
  | "vencido_sin_confirmar"
  /** La fecha límite pasó y el usuario indicó que NO pagó. */
  | "vencido"
  /** Deuda liquidada con saldo $0: solo informativo. */
  | "sin_saldo";

export interface PaymentStatus {
  state: PaymentState;
  /** Periodo al que se refiere el estado. */
  closingDate: string;
  dueDate: string;
}

/**
 * Qué pago importa hoy para una tarjeta.
 * Nada se marca como pagado automáticamente: solo con la marca explícita del usuario.
 */
export function paymentStatus(
  schedule: CardSchedule,
  todayISO: string,
  lastCycleMark: CycleMark | null,
  opts: { liquidatedWithZeroBalance?: boolean } = {},
): PaymentStatus {
  if (opts.liquidatedWithZeroBalance) return { state: "sin_saldo", closingDate: schedule.nextCut, dueDate: schedule.nextDue };
  const last = { closingDate: schedule.lastCut, dueDate: schedule.lastDue };
  if (lastCycleMark === "pagado" || lastCycleMark === "pago_minimo" || lastCycleMark === "sin_saldo") {
    return { state: "proximo", closingDate: schedule.nextCut, dueDate: schedule.nextDue };
  }
  if (schedule.lastDue >= todayISO) return { state: "por_pagar", ...last };
  return { state: lastCycleMark === "no_pagado" ? "vencido" : "vencido_sin_confirmar", ...last };
}
