import { and, asc, eq } from "drizzle-orm";
import { accounts, categories, installmentPlans, recurringRules } from "../db/schema";
import type { DB, Exec } from "../db/client";
import {
  committedRatio,
  occurrences,
  planSchedule,
  remainingInstallments,
  type Frequency,
  type InstallmentEvent,
  type WeekendAdjust,
} from "@/domain/obligations";
import { isValidDay, lastCutOnOrBefore } from "@/domain/card-calendar";
import { isISODate, monthBounds } from "@/domain/dates";
import { audit, ServiceError } from "./audit";
import { currentTerms } from "./cards";
import { createMovementIn, type MovementMeta } from "./transactions";
import type { ExpenseLikeType, MovementInput } from "@/domain/ledger";

// ───────────────────────── Planes a meses ─────────────────────────

export interface PlanInput {
  accountId: string;
  billingAccountId?: string | null;
  kind: "msi" | "financiamiento" | "prestamo";
  description: string;
  purchaseDate?: string | null;
  originalCents?: number | null;
  months: number;
  installmentCents: number;
  billedCount: number;
  remainingCents: number;
  asOf: string;
  annualRateBp?: number;
  dueDay?: number | null;
  certainty: "confirmado" | "reportado";
  sourceId?: string | null;
  notes?: string | null;
}

function checkPlan(ex: Exec, p: PlanInput) {
  if (!p.description.trim()) throw new ServiceError("La descripción es obligatoria.");
  if (!Number.isInteger(p.months) || p.months < 1) throw new ServiceError("El número de meses debe ser al menos 1.");
  if (!Number.isInteger(p.billedCount) || p.billedCount < 0 || p.billedCount > p.months) {
    throw new ServiceError("Las cuotas facturadas deben estar entre 0 y el total de meses.");
  }
  if (!Number.isSafeInteger(p.installmentCents) || p.installmentCents <= 0) throw new ServiceError("La cuota debe ser mayor a 0.");
  if (!Number.isSafeInteger(p.remainingCents) || p.remainingCents < 0) throw new ServiceError("El saldo pendiente no puede ser negativo.");
  if (!isISODate(p.asOf)) throw new ServiceError("Fecha inválida.");
  if (p.dueDay != null && !isValidDay(p.dueDay)) throw new ServiceError("Día de pago inválido.");
  const acc = ex.select().from(accounts).where(eq(accounts.id, p.accountId)).get();
  if (!acc || acc.kind !== "liability") throw new ServiceError("El plan debe pertenecer a una deuda (tarjeta, préstamo o plan).");
  if (p.billingAccountId) {
    const card = ex.select().from(accounts).where(eq(accounts.id, p.billingAccountId)).get();
    if (!card || card.subtype !== "credit_card") throw new ServiceError("La cuenta que factura debe ser una tarjeta de crédito.");
  } else if (p.dueDay == null) {
    throw new ServiceError("Indica la tarjeta que factura la cuota o el día de pago.");
  }
}

function planValues(p: PlanInput) {
  const done = p.billedCount >= p.months || p.remainingCents === 0;
  return {
    accountId: p.accountId,
    billingAccountId: p.billingAccountId || null,
    kind: p.kind,
    description: p.description.trim(),
    purchaseDate: p.purchaseDate || null,
    originalCents: p.originalCents ?? null,
    months: p.months,
    installmentCents: p.installmentCents,
    billedCount: p.billedCount,
    remainingCents: p.remainingCents,
    asOf: p.asOf,
    annualRateBp: p.annualRateBp ?? 0,
    dueDay: p.dueDay ?? null,
    certainty: p.certainty,
    sourceId: p.sourceId ?? null,
    notes: p.notes?.trim() || null,
    status: done ? ("terminado" as const) : ("activo" as const),
  };
}

export function createPlan(db: DB, p: PlanInput): string {
  return db.transaction((tx) => {
    checkPlan(tx, p);
    const row = tx.insert(installmentPlans).values(planValues(p)).returning().get();
    audit(tx, { entity: "installment_plan", entityId: row.id, action: "create", after: row });
    return row.id;
  });
}

/**
 * Cuota de una compra a MSI cuando el usuario no la captura: el banco redondea al peso hacia arriba
 * (p. ej. $5,000 / 6 = $833.33 → $834). Es estimada; se puede corregir en Meses y recurrentes.
 */
export function estimateInstallmentCents(totalCents: number, months: number): number {
  return Math.ceil(totalCents / months / 100) * 100;
}

/**
 * Registra una compra con tarjeta a meses en un solo paso: el movimiento (gasto por el importe total)
 * y su plan de cuotas. Si la compra se cargó a una subcuenta de MSI, la tarjeta que cobra es la cuenta padre.
 */
export function createMsiPurchase(
  db: DB,
  input: Extract<MovementInput, { type: ExpenseLikeType }>,
  meta: MovementMeta,
  msi: { months: number; installmentCents?: number | null },
): { transactionId: string; planId: string } {
  return db.transaction((tx) => {
    const acc = tx.select().from(accounts).where(eq(accounts.id, input.accountId)).get();
    if (!acc || acc.kind !== "liability") throw new ServiceError("Las compras a meses se pagan con una tarjeta de crédito.");
    const parent = acc.parentAccountId ? tx.select().from(accounts).where(eq(accounts.id, acc.parentAccountId)).get() : null;
    const billing = acc.subtype === "credit_card" ? acc : parent?.subtype === "credit_card" ? parent : null;
    if (!billing) throw new ServiceError("Elige la tarjeta (o su subcuenta de MSI) con la que compraste a meses.");
    if (!Number.isInteger(msi.months) || msi.months < 2 || msi.months > 60) throw new ServiceError("Los meses deben estar entre 2 y 60.");

    const transactionId = createMovementIn(tx, input, meta);
    const plan: PlanInput = {
      accountId: acc.id,
      billingAccountId: billing.id,
      kind: "msi",
      description: meta.description,
      purchaseDate: meta.date,
      originalCents: input.amountCents,
      months: msi.months,
      installmentCents: msi.installmentCents || estimateInstallmentCents(input.amountCents, msi.months),
      billedCount: 0,
      remainingCents: input.amountCents,
      asOf: meta.date,
      annualRateBp: 0,
      certainty: meta.certainty === "pendiente" ? "reportado" : "confirmado",
      notes: msi.installmentCents ? null : "Cuota estimada al registrar la compra; corrígela con el estado de cuenta.",
    };
    checkPlan(tx, plan);
    const row = tx.insert(installmentPlans).values(planValues(plan)).returning().get();
    audit(tx, { entity: "installment_plan", entityId: row.id, action: "create", after: row });
    return { transactionId, planId: row.id };
  });
}

export function updatePlan(db: DB, id: string, p: PlanInput, reason?: string): void {
  db.transaction((tx) => {
    const before = tx.select().from(installmentPlans).where(eq(installmentPlans.id, id)).get();
    if (!before) throw new ServiceError("El plan no existe.");
    checkPlan(tx, p);
    tx.update(installmentPlans)
      .set({ ...planValues(p), updatedAt: new Date().toISOString() })
      .where(eq(installmentPlans.id, id))
      .run();
    audit(tx, { entity: "installment_plan", entityId: id, action: "update", before, after: p, reason });
  });
}

export function cancelPlan(db: DB, id: string, reason?: string): void {
  db.transaction((tx) => {
    const before = tx.select().from(installmentPlans).where(eq(installmentPlans.id, id)).get();
    if (!before) throw new ServiceError("El plan no existe.");
    tx.update(installmentPlans).set({ status: "cancelado", updatedAt: new Date().toISOString() }).where(eq(installmentPlans.id, id)).run();
    audit(tx, { entity: "installment_plan", entityId: id, action: "status_change", before, after: { status: "cancelado" }, reason });
  });
}

function billingDays(ex: Exec, billingAccountId: string | null) {
  if (!billingAccountId) return null;
  const t = currentTerms(ex, billingAccountId);
  return t ? { statementDay: t.statementDay, dueDay: t.dueDay } : null;
}

export interface PlanRow {
  id: string;
  accountId: string;
  accountName: string;
  billingAccountId: string | null;
  billingAccountName: string | null;
  kind: "msi" | "financiamiento" | "prestamo";
  description: string;
  purchaseDate: string | null;
  originalCents: number | null;
  months: number;
  installmentCents: number;
  billedCount: number;
  remainingCents: number;
  asOf: string;
  annualRateBp: number;
  dueDay: number | null;
  status: "activo" | "terminado" | "cancelado";
  certainty: "confirmado" | "reportado";
  notes: string | null;
  remainingInstallments: number;
  schedule: InstallmentEvent[];
  /** La tarjeta que factura no tiene calendario: no se puede proyectar. */
  missingCalendar: boolean;
}

export function listPlans(ex: Exec, opts: { includeClosed?: boolean } = {}): PlanRow[] {
  const accs = new Map(ex.select().from(accounts).all().map((a) => [a.id, a]));
  return ex
    .select()
    .from(installmentPlans)
    .orderBy(asc(installmentPlans.description))
    .all()
    .filter((p) => opts.includeClosed || p.status === "activo")
    .map((p) => {
      const billing = billingDays(ex, p.billingAccountId);
      const missingCalendar = !!p.billingAccountId && !billing;
      return {
        ...p,
        accountName: accs.get(p.accountId)?.name ?? "—",
        billingAccountName: p.billingAccountId ? (accs.get(p.billingAccountId)?.name ?? null) : null,
        remainingInstallments: remainingInstallments(p),
        schedule: p.status === "activo" && !missingCalendar ? planSchedule(p, billing, p.dueDay) : [],
        missingCalendar,
      };
    });
}

/**
 * Registra las cuotas que la tarjeta facturó en un corte (acción explícita del usuario).
 * Si el saldo a meses vive en otra cuenta, crea un movimiento "cargo_msi" (no es gasto).
 */
export function billCut(db: DB, cardAccountId: string, cutDate: string): { billed: number; totalCents: number } {
  if (!isISODate(cutDate)) throw new ServiceError("Fecha de corte inválida.");
  return db.transaction((tx) => {
    const card = tx.select().from(accounts).where(eq(accounts.id, cardAccountId)).get();
    if (!card || card.subtype !== "credit_card") throw new ServiceError("La cuenta debe ser una tarjeta.");
    const terms = currentTerms(tx, cardAccountId);
    if (!terms) throw new ServiceError("La tarjeta no tiene calendario de corte.");
    if (lastCutOnOrBefore(cutDate, terms.statementDay) !== cutDate) throw new ServiceError("Esa fecha no es un día de corte de la tarjeta.");

    const plans = tx
      .select()
      .from(installmentPlans)
      .where(and(eq(installmentPlans.billingAccountId, cardAccountId), eq(installmentPlans.status, "activo")))
      .all()
      .filter((p) => p.asOf < cutDate);
    let total = 0;
    let billed = 0;
    for (const p of plans) {
      const next = planSchedule(p, { statementDay: terms.statementDay, dueDay: terms.dueDay }, null)[0];
      if (!next || next.cutDate !== cutDate) continue; // la cuota de este plan cae en otro corte
      const amount = next.amountCents;
      if (p.accountId !== cardAccountId) {
        createMovementIn(
          tx,
          { type: "cargo_msi", planAccountId: p.accountId, cardAccountId, amountCents: amount },
          { date: cutDate, description: `${p.description} · cuota ${next.number} de ${p.months}`, notes: `Plan ${p.id}` },
        );
      }
      const remaining = p.remainingCents - amount;
      const billedCount = p.billedCount + 1;
      const done = billedCount >= p.months || remaining <= 0;
      tx.update(installmentPlans)
        .set({ billedCount, remainingCents: Math.max(0, remaining), asOf: cutDate, status: done ? "terminado" : "activo", updatedAt: new Date().toISOString() })
        .where(eq(installmentPlans.id, p.id))
        .run();
      audit(tx, { entity: "installment_plan", entityId: p.id, action: "update", before: p, after: { billedCount, remaining, cutDate }, reason: "Cuota facturada en el corte" });
      total += amount;
      billed++;
    }
    if (billed === 0) throw new ServiceError("No hay cuotas pendientes de registrar en ese corte.");
    return { billed, totalCents: total };
  });
}

// ───────────────────────── Recurrentes ─────────────────────────

export interface RuleInput {
  name: string;
  kind: "ingreso" | "gasto";
  amountCents: number;
  accountId?: string | null;
  categoryId?: string | null;
  frequency: Frequency;
  dayOfMonth?: number | null;
  weekendAdjust?: WeekendAdjust;
  startDate: string;
  endDate?: string | null;
  certainty: "confirmado" | "estimado";
  sourceId?: string | null;
  notes?: string | null;
}

function checkRule(ex: Exec, r: RuleInput) {
  if (!r.name.trim()) throw new ServiceError("El nombre es obligatorio.");
  if (!Number.isSafeInteger(r.amountCents) || r.amountCents <= 0) throw new ServiceError("El importe debe ser mayor a 0.");
  if (!isISODate(r.startDate)) throw new ServiceError("Fecha de inicio inválida.");
  if (r.endDate && (!isISODate(r.endDate) || r.endDate < r.startDate)) throw new ServiceError("Fecha de fin inválida.");
  if (r.dayOfMonth != null && !isValidDay(r.dayOfMonth)) throw new ServiceError("Día inválido.");
  if (r.categoryId) {
    const c = ex.select().from(categories).where(eq(categories.id, r.categoryId)).get();
    if (!c) throw new ServiceError("La categoría no existe.");
    if ((r.kind === "ingreso") !== (c.kind === "income")) throw new ServiceError("La categoría no corresponde al tipo (ingreso/gasto).");
  }
}

const ruleValues = (r: RuleInput) => ({
  name: r.name.trim(),
  kind: r.kind,
  amountCents: r.amountCents,
  accountId: r.accountId || null,
  categoryId: r.categoryId || null,
  frequency: r.frequency,
  dayOfMonth: r.dayOfMonth ?? null,
  weekendAdjust: r.weekendAdjust ?? ("ninguno" as const),
  startDate: r.startDate,
  endDate: r.endDate || null,
  certainty: r.certainty,
  sourceId: r.sourceId ?? null,
  notes: r.notes?.trim() || null,
});

export function createRule(db: DB, r: RuleInput): string {
  return db.transaction((tx) => {
    checkRule(tx, r);
    const row = tx.insert(recurringRules).values(ruleValues(r)).returning().get();
    audit(tx, { entity: "recurring_rule", entityId: row.id, action: "create", after: row });
    return row.id;
  });
}

export function updateRule(db: DB, id: string, r: RuleInput): void {
  db.transaction((tx) => {
    const before = tx.select().from(recurringRules).where(eq(recurringRules.id, id)).get();
    if (!before) throw new ServiceError("La regla no existe.");
    checkRule(tx, r);
    tx.update(recurringRules).set({ ...ruleValues(r), updatedAt: new Date().toISOString() }).where(eq(recurringRules.id, id)).run();
    audit(tx, { entity: "recurring_rule", entityId: id, action: "update", before, after: r });
  });
}

export function setRuleActive(db: DB, id: string, active: boolean): void {
  db.transaction((tx) => {
    const before = tx.select().from(recurringRules).where(eq(recurringRules.id, id)).get();
    if (!before) throw new ServiceError("La regla no existe.");
    tx.update(recurringRules).set({ active, updatedAt: new Date().toISOString() }).where(eq(recurringRules.id, id)).run();
    audit(tx, { entity: "recurring_rule", entityId: id, action: "update", before, after: { active } });
  });
}

export function listRules(ex: Exec, opts: { includeInactive?: boolean } = {}) {
  const accs = new Map(ex.select().from(accounts).all().map((a) => [a.id, a.name]));
  const cats = new Map(ex.select().from(categories).all().map((c) => [c.id, c.name]));
  return ex
    .select()
    .from(recurringRules)
    .orderBy(asc(recurringRules.kind), asc(recurringRules.name))
    .all()
    .filter((r) => opts.includeInactive || r.active)
    .map((r) => ({ ...r, accountName: r.accountId ? (accs.get(r.accountId) ?? null) : null, categoryName: r.categoryId ? (cats.get(r.categoryId) ?? null) : null }));
}

export function getRule(ex: Exec, id: string) {
  return ex.select().from(recurringRules).where(eq(recurringRules.id, id)).get() ?? null;
}

// ───────────────────────── Proyección mensual ─────────────────────────

export interface ObligationItem {
  date: string;
  label: string;
  kind: "cuota" | "gasto_recurrente" | "ingreso_recurrente";
  amountCents: number;
  certainty: string;
  refId: string;
}

export interface MonthProjection {
  month: string;
  installmentsCents: number;
  recurringExpenseCents: number;
  obligationsCents: number;
  incomeCents: number;
  committed: number | null;
  items: ObligationItem[];
}

/**
 * Compromisos por mes: cuotas de planes (por fecha límite de pago) + gastos recurrentes,
 * contra ingresos recurrentes. No incluye compras con tarjeta ya hechas (eso es saldo, no compromiso).
 */
export function projectMonths(ex: Exec, months: readonly string[]): MonthProjection[] {
  const plans = listPlans(ex);
  const rules = listRules(ex);
  return months.map((month) => {
    const { start, end } = monthBounds(month);
    const items: ObligationItem[] = [];
    for (const p of plans) {
      for (const e of p.schedule) {
        if (e.dueDate >= start && e.dueDate <= end) {
          items.push({ date: e.dueDate, label: `${p.description} (${e.number}/${p.months})`, kind: "cuota", amountCents: e.amountCents, certainty: p.certainty, refId: p.id });
        }
      }
    }
    for (const r of rules) {
      for (const d of occurrences(r, start, end)) {
        items.push({
          date: d,
          label: r.name,
          kind: r.kind === "ingreso" ? "ingreso_recurrente" : "gasto_recurrente",
          amountCents: r.amountCents,
          certainty: r.certainty,
          refId: r.id,
        });
      }
    }
    items.sort((a, b) => a.date.localeCompare(b.date));
    const sum = (k: ObligationItem["kind"]) => items.filter((i) => i.kind === k).reduce((s, i) => s + i.amountCents, 0);
    const installmentsCents = sum("cuota");
    const recurringExpenseCents = sum("gasto_recurrente");
    const incomeCents = sum("ingreso_recurrente");
    const obligationsCents = installmentsCents + recurringExpenseCents;
    return { month, installmentsCents, recurringExpenseCents, obligationsCents, incomeCents, committed: committedRatio(obligationsCents, incomeCents), items };
  });
}
