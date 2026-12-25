import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  appSettings,
  categories,
  goalContributions,
  goals,
  GOAL_KINDS,
  plannedPurchases,
  postings,
  transactions,
  tripBudgetItems,
  trips,
  TRIP_BUCKETS,
  accounts,
} from "../db/schema";
import type { DB, Exec } from "../db/client";
import { addDays, isISODate, monthOf, shiftMonth } from "@/domain/dates";
import { naturalBalance } from "@/domain/ledger";
import {
  estimatedCompletion,
  evaluatePurchase,
  goalProgress,
  perPeriod,
  quincenasUntil,
  requiredMonthly,
  type AffordabilityResult,
} from "@/domain/planning";
import { simulate, SCENARIOS, type SimDebt, type SimParams, type Strategy } from "@/domain/simulator";
import { audit, ServiceError } from "./audit";
import { listAccounts } from "./accounts";
import { listCardPayments } from "./cards";
import { listPlans, projectMonths } from "./plans";
import { createMovementIn } from "./transactions";
import { occurrences } from "@/domain/obligations";
import { listRules } from "./plans";

// ───────────────────────── Ajustes de planeación ─────────────────────────

export const SETTING_VARIABLE = "plan:gasto_variable_mensual";
export const SETTING_RESERVE = "plan:colchon_minimo";

function getSetting(ex: Exec, key: string): number | null {
  const r = ex.select().from(appSettings).where(eq(appSettings.key, key)).get();
  return r ? Number(r.value) : null;
}

export function setPlanningSettings(db: DB, s: { variableCents: number | null; reserveCents: number | null }): void {
  db.transaction((tx) => {
    for (const [key, v] of [
      [SETTING_VARIABLE, s.variableCents],
      [SETTING_RESERVE, s.reserveCents],
    ] as const) {
      if (v === null) tx.delete(appSettings).where(eq(appSettings.key, key)).run();
      else {
        if (!Number.isSafeInteger(v) || v < 0) throw new ServiceError("Importe inválido.");
        tx.insert(appSettings).values({ key, value: String(v) }).onConflictDoUpdate({ target: appSettings.key, set: { value: String(v) } }).run();
      }
    }
    audit(tx, { entity: "app_settings", entityId: "planning", action: "update", after: s });
  });
}

// ───────────────────────── Contexto financiero ─────────────────────────

export interface RevolvingDebt extends SimDebt {
  totalBalanceCents: number;
}

/** Deuda que genera interés: saldo de cada pasivo activo menos lo que está en planes a meses. */
export function revolvingDebts(ex: Exec): RevolvingDebt[] {
  const plans = listPlans(ex);
  const inPlans = new Map<string, number>();
  for (const p of plans) inPlans.set(p.accountId, (inPlans.get(p.accountId) ?? 0) + p.remainingCents);
  return listAccounts(ex)
    .filter((a) => a.kind === "liability" && a.debtStatus !== "liquidada")
    .map((a) => {
      const revolving = Math.max(0, a.balanceCents - (inPlans.get(a.id) ?? 0));
      return {
        id: a.id,
        name: a.name,
        balanceCents: revolving,
        totalBalanceCents: a.balanceCents,
        annualRateBp: a.annualRateBp ?? 0,
        rateAssumed: a.annualRateBp === null,
      };
    })
    .filter((d) => d.balanceCents > 0);
}

export interface ObligationLine {
  date: string;
  label: string;
  amountCents: number;
  kind: "tarjeta" | "cuota" | "fijo" | "ingreso";
  basis: string;
}

export function financialContext(ex: Exec, today: string) {
  const accs = listAccounts(ex);
  const liquid = accs.filter((a) => a.kind === "asset" && a.isLiquid).reduce((s, a) => s + a.balanceCents, 0);
  const debts = revolvingDebts(ex);
  const horizon = addDays(today, 30);

  // Próximos 30 días: tarjetas (monto del estado de cuenta o saldo revolvente), cuotas fuera de estado, fijos e ingresos.
  const lines: ObligationLine[] = [];
  const cards = listCardPayments(ex, today).filter((c) => c.state !== "sin_saldo" && c.dueDate <= horizon);
  const cardsWithStatement = new Set<string>();
  for (const c of cards) {
    const rev = debts.find((d) => d.id === c.accountId)?.balanceCents ?? 0;
    const amount = c.noInterestPaymentCents ?? rev;
    if (c.noInterestPaymentCents !== null) cardsWithStatement.add(c.accountId);
    if (amount > 0)
      lines.push({
        date: c.dueDate,
        label: c.name,
        amountCents: amount,
        kind: "tarjeta",
        basis: c.noInterestPaymentCents !== null ? "pago para no generar intereses (estado de cuenta)" : "saldo revolvente actual (supuesto: pagar completo)",
      });
  }
  for (const p of listPlans(ex)) {
    // Si la tarjeta ya tiene estado de cuenta, sus cuotas del periodo ya van incluidas en ese monto.
    if (p.billingAccountId && cardsWithStatement.has(p.billingAccountId)) continue;
    for (const e of p.schedule) {
      if (e.dueDate >= today && e.dueDate <= horizon) lines.push({ date: e.dueDate, label: `${p.description} (${e.number}/${p.months})`, amountCents: e.amountCents, kind: "cuota", basis: "plan a meses" });
    }
  }
  for (const r of listRules(ex)) {
    for (const d of occurrences(r, addDays(today, 1), horizon)) {
      lines.push({ date: d, label: r.name, amountCents: r.amountCents, kind: r.kind === "ingreso" ? "ingreso" : "fijo", basis: r.certainty === "estimado" ? "recurrente (estimado)" : "recurrente" });
    }
  }
  lines.sort((a, b) => a.date.localeCompare(b.date));
  const outflows = lines.filter((l) => l.kind !== "ingreso").reduce((s, l) => s + l.amountCents, 0);
  const inflows = lines.filter((l) => l.kind === "ingreso").reduce((s, l) => s + l.amountCents, 0);

  // Mes típico (siguiente mes completo) para el excedente mensual
  const nextMonth = projectMonths(ex, [shiftMonth(monthOf(today), 1)])[0]!;
  const variable = getSetting(ex, SETTING_VARIABLE);
  const reserveSetting = getSetting(ex, SETTING_RESERVE);
  const reserve = reserveSetting ?? nextMonth.obligationsCents;
  const monthlySurplus = nextMonth.incomeCents - nextMonth.obligationsCents - (variable ?? 0);

  const emergency = listGoals(ex).find((g) => g.kind === "emergencia" && g.status === "activa") ?? null;

  return {
    today,
    liquidCents: liquid,
    debts,
    next30: { lines, outflowsCents: outflows, inflowsCents: inflows, netCents: outflows - inflows },
    typicalMonth: nextMonth,
    variableCents: variable,
    reserveCents: reserve,
    reserveIsDefault: reserveSetting === null,
    monthlySurplusCents: monthlySurplus,
    emergency: emergency ? { accumulated: emergency.accumulatedCents, target: emergency.targetCents } : null,
    /** Lo que podrías gastar hoy sin dejar de cubrir 30 días ni tu colchón. */
    safeToSpendCents: liquid - (outflows - inflows) - reserve,
  };
}

export type FinancialContext = ReturnType<typeof financialContext>;

// ───────────────────────── Metas ─────────────────────────

export interface GoalInput {
  name: string;
  kind: (typeof GOAL_KINDS)[number];
  targetCents: number;
  targetDate?: string | null;
  monthlyContributionCents?: number | null;
  accountId?: string | null;
  priority: number;
  description?: string | null;
  sourceId?: string | null;
}

function checkGoal(ex: Exec, g: GoalInput) {
  if (!g.name.trim()) throw new ServiceError("El nombre es obligatorio.");
  if (!Number.isSafeInteger(g.targetCents) || g.targetCents <= 0) throw new ServiceError("El monto objetivo debe ser mayor a 0.");
  if (g.targetDate && !isISODate(g.targetDate)) throw new ServiceError("Fecha inválida.");
  if (g.monthlyContributionCents != null && (!Number.isSafeInteger(g.monthlyContributionCents) || g.monthlyContributionCents < 0)) throw new ServiceError("Aportación inválida.");
  if (!Number.isInteger(g.priority) || g.priority < 1 || g.priority > 5) throw new ServiceError("Prioridad entre 1 (alta) y 5 (baja).");
  if (g.accountId) {
    const a = ex.select().from(accounts).where(eq(accounts.id, g.accountId)).get();
    if (!a || a.kind !== "asset") throw new ServiceError("La cuenta de la meta debe ser un activo (ahorro, banco).");
  }
}

const goalValues = (g: GoalInput) => ({
  name: g.name.trim(),
  kind: g.kind,
  targetCents: g.targetCents,
  targetDate: g.targetDate || null,
  monthlyContributionCents: g.monthlyContributionCents ?? null,
  accountId: g.accountId || null,
  priority: g.priority,
  description: g.description?.trim() || null,
  sourceId: g.sourceId ?? null,
});

export function createGoal(db: DB, g: GoalInput): string {
  return db.transaction((tx) => {
    checkGoal(tx, g);
    const row = tx.insert(goals).values(goalValues(g)).returning().get();
    audit(tx, { entity: "goal", entityId: row.id, action: "create", after: row });
    return row.id;
  });
}

export function updateGoal(db: DB, id: string, g: GoalInput & { status?: "activa" | "pausada" | "cumplida" | "cancelada" }): void {
  db.transaction((tx) => {
    const before = tx.select().from(goals).where(eq(goals.id, id)).get();
    if (!before) throw new ServiceError("La meta no existe.");
    checkGoal(tx, g);
    tx.update(goals).set({ ...goalValues(g), status: g.status ?? before.status, updatedAt: new Date().toISOString() }).where(eq(goals.id, id)).run();
    audit(tx, { entity: "goal", entityId: id, action: "update", before, after: g });
  });
}

/**
 * Aportación (o retiro si es negativa). Si la meta tiene cuenta propia y se indica de dónde sale,
 * se registra además la transferencia real; si no tiene cuenta, es un apartado virtual.
 */
export function addContribution(db: DB, input: { goalId: string; date: string; amountCents: number; fromAccountId?: string | null; note?: string | null }): void {
  if (!isISODate(input.date)) throw new ServiceError("Fecha inválida.");
  if (!Number.isSafeInteger(input.amountCents) || input.amountCents === 0) throw new ServiceError("El importe no puede ser 0.");
  db.transaction((tx) => {
    const g = tx.select().from(goals).where(eq(goals.id, input.goalId)).get();
    if (!g) throw new ServiceError("La meta no existe.");
    let transactionId: string | null = null;
    if (g.accountId) {
      if (!input.fromAccountId) throw new ServiceError("Esta meta tiene cuenta propia: elige de qué cuenta sale (o a cuál regresa) el dinero.");
      const abs = Math.abs(input.amountCents);
      transactionId = createMovementIn(
        tx,
        input.amountCents > 0
          ? { type: "transferencia", fromAccountId: input.fromAccountId, toAccountId: g.accountId, amountCents: abs }
          : { type: "transferencia", fromAccountId: g.accountId, toAccountId: input.fromAccountId, amountCents: abs },
        { date: input.date, description: `${input.amountCents > 0 ? "Aportación" : "Retiro"} · ${g.name}`, notes: input.note ?? null },
      );
    }
    tx.insert(goalContributions).values({ goalId: g.id, date: input.date, amountCents: input.amountCents, transactionId, note: input.note ?? null }).run();
    audit(tx, { entity: "goal", entityId: g.id, action: "update", after: { contribution: input.amountCents, date: input.date } });
  });
}

export interface GoalRow {
  id: string;
  name: string;
  kind: (typeof GOAL_KINDS)[number];
  targetCents: number;
  targetDate: string | null;
  monthlyContributionCents: number | null;
  accountId: string | null;
  accountName: string | null;
  priority: number;
  status: "activa" | "pausada" | "cumplida" | "cancelada";
  description: string | null;
  accumulatedCents: number;
  ratio: number;
  remainingCents: number;
  requiredMonthlyCents: number | null;
  etaDate: string | null;
  onTrack: boolean | null;
  history: { date: string; cents: number }[];
  contributions: { id: string; date: string; amountCents: number; note: string | null }[];
}

export function listGoals(ex: Exec, today: string = new Date().toISOString().slice(0, 10)): GoalRow[] {
  const rows = ex.select().from(goals).orderBy(asc(goals.priority), asc(goals.createdAt)).all();
  const accs = new Map(listAccounts(ex, { includeArchived: true }).map((a) => [a.id, a]));
  return rows.map((g) => {
    const contribs = ex.select().from(goalContributions).where(eq(goalContributions.goalId, g.id)).orderBy(asc(goalContributions.date)).all();
    let accumulated: number;
    let history: { date: string; cents: number }[];
    if (g.accountId) {
      const acc = accs.get(g.accountId);
      accumulated = acc?.balanceCents ?? 0;
      const ledger = ex
        .select({ date: transactions.date, amount: postings.amountCents })
        .from(postings)
        .innerJoin(transactions, eq(postings.transactionId, transactions.id))
        .where(and(eq(postings.accountId, g.accountId), isNull(transactions.deletedAt)))
        .orderBy(asc(transactions.date))
        .all();
      let run = 0;
      history = ledger.map((l) => ({ date: l.date, cents: (run += naturalBalance("asset", l.amount)) }));
    } else {
      let run = 0;
      history = contribs.map((c) => ({ date: c.date, cents: (run += c.amountCents) }));
      accumulated = run;
    }
    const p = goalProgress(accumulated, g.targetCents);
    const required = g.targetDate ? requiredMonthly(p.remaining, today, g.targetDate) : null;
    const eta = estimatedCompletion(p.remaining, g.monthlyContributionCents, today);
    return {
      id: g.id,
      name: g.name,
      kind: g.kind,
      targetCents: g.targetCents,
      targetDate: g.targetDate,
      monthlyContributionCents: g.monthlyContributionCents,
      accountId: g.accountId,
      accountName: g.accountId ? (accs.get(g.accountId)?.name ?? null) : null,
      priority: g.priority,
      status: g.status,
      description: g.description,
      accumulatedCents: accumulated,
      ratio: p.ratio,
      remainingCents: p.remaining,
      requiredMonthlyCents: required,
      etaDate: eta,
      onTrack: g.targetDate && eta ? eta <= g.targetDate : null,
      history,
      contributions: contribs.map((c) => ({ id: c.id, date: c.date, amountCents: c.amountCents, note: c.note })).reverse(),
    };
  });
}

// ───────────────────────── Compras planeadas ─────────────────────────

export interface PurchaseInput {
  name: string;
  estimatedPriceCents: number;
  priority: number;
  categoryId?: string | null;
  desiredDate?: string | null;
  paymentMethod: "contado" | "tarjeta" | "msi" | "financiado";
  msiMonths?: number | null;
  annualRateBp?: number | null;
  cardAccountId?: string | null;
  status: "idea" | "evaluando" | "ahorrando" | "aprobada" | "comprada" | "descartada";
  goalId?: string | null;
  url?: string | null;
  notes?: string | null;
}

function checkPurchase(p: PurchaseInput) {
  if (!p.name.trim()) throw new ServiceError("El nombre es obligatorio.");
  if (!Number.isSafeInteger(p.estimatedPriceCents) || p.estimatedPriceCents <= 0) throw new ServiceError("El precio debe ser mayor a 0.");
  if (!Number.isInteger(p.priority) || p.priority < 1 || p.priority > 5) throw new ServiceError("Prioridad entre 1 (alta) y 5 (baja).");
  if (p.desiredDate && !isISODate(p.desiredDate)) throw new ServiceError("Fecha inválida.");
  if ((p.paymentMethod === "msi" || p.paymentMethod === "financiado") && (!p.msiMonths || p.msiMonths < 2 || p.msiMonths > 60)) {
    throw new ServiceError("Indica a cuántos meses (2 a 60).");
  }
  if (p.url && !/^https?:\/\//i.test(p.url)) throw new ServiceError("El enlace debe empezar con http:// o https://");
}

const purchaseValues = (p: PurchaseInput) => ({
  name: p.name.trim(),
  estimatedPriceCents: p.estimatedPriceCents,
  priority: p.priority,
  categoryId: p.categoryId || null,
  desiredDate: p.desiredDate || null,
  paymentMethod: p.paymentMethod,
  msiMonths: p.paymentMethod === "msi" || p.paymentMethod === "financiado" ? (p.msiMonths ?? null) : null,
  annualRateBp: p.paymentMethod === "financiado" ? (p.annualRateBp ?? null) : null,
  cardAccountId: p.cardAccountId || null,
  status: p.status,
  goalId: p.goalId || null,
  url: p.url?.trim() || null,
  notes: p.notes?.trim() || null,
});

export function savePurchase(db: DB, id: string | null, p: PurchaseInput): string {
  checkPurchase(p);
  return db.transaction((tx) => {
    if (id) {
      const before = tx.select().from(plannedPurchases).where(eq(plannedPurchases.id, id)).get();
      if (!before) throw new ServiceError("La compra no existe.");
      tx.update(plannedPurchases).set({ ...purchaseValues(p), updatedAt: new Date().toISOString() }).where(eq(plannedPurchases.id, id)).run();
      audit(tx, { entity: "planned_purchase", entityId: id, action: "update", before, after: p });
      return id;
    }
    const row = tx.insert(plannedPurchases).values(purchaseValues(p)).returning().get();
    audit(tx, { entity: "planned_purchase", entityId: row.id, action: "create", after: row });
    return row.id;
  });
}

export function listPurchases(ex: Exec) {
  const cats = new Map(ex.select().from(categories).all().map((c) => [c.id, c.name]));
  return ex
    .select()
    .from(plannedPurchases)
    .orderBy(sql`CASE ${plannedPurchases.status} WHEN 'comprada' THEN 2 WHEN 'descartada' THEN 3 ELSE 1 END`, asc(plannedPurchases.priority), desc(plannedPurchases.createdAt))
    .all()
    .map((p) => ({ ...p, categoryName: p.categoryId ? (cats.get(p.categoryId) ?? null) : null }));
}

export function evaluateStoredPurchase(ex: Exec, id: string, ctx: FinancialContext): AffordabilityResult {
  const p = ex.select().from(plannedPurchases).where(eq(plannedPurchases.id, id)).get();
  if (!p) throw new ServiceError("La compra no existe.");
  return evaluatePurchase({
    priceCents: p.estimatedPriceCents,
    method: p.paymentMethod,
    msiMonths: p.msiMonths,
    annualRateBp: p.annualRateBp,
    liquidCents: ctx.liquidCents,
    next30ObligationsCents: ctx.next30.netCents,
    reserveCents: ctx.reserveCents,
    monthlySurplusCents: ctx.monthlySurplusCents,
    costlyDebts: ctx.debts.map((d) => ({ name: d.name, balanceCents: d.balanceCents, annualRateBp: d.annualRateBp })),
    priority: p.priority,
    desiredDate: p.desiredDate,
    today: ctx.today,
    emergencyFund: ctx.emergency,
  });
}

// ───────────────────────── Viajes ─────────────────────────

export interface TripInput {
  name: string;
  destination?: string | null;
  startDate: string;
  endDate?: string | null;
  status: "planeado" | "ahorrando" | "en_curso" | "terminado" | "cancelado";
  goalId?: string | null;
  notes?: string | null;
  items: Partial<Record<(typeof TRIP_BUCKETS)[number], number>>;
}

export function saveTrip(db: DB, id: string | null, t: TripInput): string {
  if (!t.name.trim()) throw new ServiceError("El nombre es obligatorio.");
  if (!isISODate(t.startDate)) throw new ServiceError("Fecha de inicio inválida.");
  if (t.endDate && (!isISODate(t.endDate) || t.endDate < t.startDate)) throw new ServiceError("Fecha de regreso inválida.");
  for (const v of Object.values(t.items)) if (v != null && (!Number.isSafeInteger(v) || v < 0)) throw new ServiceError("Importe inválido.");
  return db.transaction((tx) => {
    const values = { name: t.name.trim(), destination: t.destination?.trim() || null, startDate: t.startDate, endDate: t.endDate || null, status: t.status, goalId: t.goalId || null, notes: t.notes?.trim() || null };
    let tripId = id;
    if (tripId) {
      const before = tx.select().from(trips).where(eq(trips.id, tripId)).get();
      if (!before) throw new ServiceError("El viaje no existe.");
      tx.update(trips).set({ ...values, updatedAt: new Date().toISOString() }).where(eq(trips.id, tripId)).run();
      audit(tx, { entity: "trip", entityId: tripId, action: "update", before, after: t });
    } else {
      tripId = tx.insert(trips).values(values).returning().get().id;
      audit(tx, { entity: "trip", entityId: tripId, action: "create", after: t });
    }
    tx.delete(tripBudgetItems).where(eq(tripBudgetItems.tripId, tripId)).run();
    for (const bucket of TRIP_BUCKETS) {
      const v = t.items[bucket];
      if (v) tx.insert(tripBudgetItems).values({ tripId, bucket, plannedCents: v }).run();
    }
    return tripId;
  });
}

export function listTrips(ex: Exec, today: string) {
  const all = ex.select().from(trips).orderBy(asc(trips.startDate)).all();
  if (all.length === 0) return [];
  const items = ex.select().from(tripBudgetItems).where(inArray(tripBudgetItems.tripId, all.map((t) => t.id))).all();
  const goalsById = new Map(listGoals(ex, today).map((g) => [g.id, g]));
  const actual = ex
    .select({ tripId: transactions.tripId, category: categories.name, total: sql<number>`sum(${postings.amountCents})` })
    .from(postings)
    .innerJoin(transactions, eq(postings.transactionId, transactions.id))
    .innerJoin(categories, eq(postings.categoryId, categories.id))
    .where(and(isNull(transactions.deletedAt), inArray(transactions.tripId, all.map((t) => t.id)), eq(categories.kind, "expense")))
    .groupBy(transactions.tripId, categories.name)
    .all();
  return all.map((t) => {
    const its = items.filter((i) => i.tripId === t.id);
    const planned = its.reduce((s, i) => s + i.plannedCents, 0);
    const goal = t.goalId ? goalsById.get(t.goalId) : undefined;
    const saved = goal?.accumulatedCents ?? 0;
    const remaining = Math.max(0, planned - saved);
    const qs = quincenasUntil(today, addDays(t.startDate, -1));
    const monthsLeft = Math.max(0, qs.length / 2);
    const byCat = actual.filter((a) => a.tripId === t.id).map((a) => ({ category: a.category, cents: Number(a.total) }));
    return {
      ...t,
      items: its,
      plannedCents: planned,
      goalName: goal?.name ?? null,
      savedCents: saved,
      remainingToSaveCents: remaining,
      quincenas: qs.length,
      perQuincenaCents: perPeriod(remaining, qs.length),
      perMonthCents: monthsLeft >= 1 ? Math.ceil(remaining / monthsLeft) : null,
      actualByCategory: byCat,
      actualCents: byCat.reduce((s, a) => s + a.cents, 0),
    };
  });
}

export function activeTripsForSelect(ex: Exec) {
  return ex
    .select({ id: trips.id, name: trips.name })
    .from(trips)
    .where(inArray(trips.status, ["planeado", "ahorrando", "en_curso", "terminado"]))
    .orderBy(desc(trips.startDate))
    .all();
}

// ───────────────────────── Simulador ─────────────────────────

export interface SimulatorParams {
  months: number;
  incomeCents: number | null;
  variableCents: number;
  savingsCents: number;
  extraCents: number;
  strategy: Strategy;
  useCashAboveFloor: boolean;
  floorCents: number;
  purchase: { amountCents: number; month: string; msiMonths: number } | null;
}

export function runSimulator(ex: Exec, today: string, params: SimulatorParams) {
  const ctx = financialContext(ex, today);
  const months = Array.from({ length: params.months }, (_, i) => shiftMonth(monthOf(today), i));
  const proj = projectMonths(ex, months);
  const base: Omit<SimParams, "months" | "variableSpendCents"> = {
    startCashCents: ctx.liquidCents,
    savingsContributionCents: params.savingsCents,
    extraPaymentCents: params.extraCents,
    cashFloorCents: params.useCashAboveFloor ? params.floorCents : null,
    strategy: params.strategy,
    debts: ctx.debts,
    purchases: params.purchase ? [{ month: params.purchase.month, amountCents: params.purchase.amountCents, msiMonths: params.purchase.msiMonths }] : [],
  };
  const scenarios = SCENARIOS.map((s) => {
    const mi = proj.map((m) => ({
      month: m.month,
      incomeCents: Math.round((params.incomeCents ?? m.incomeCents) * s.incomeFactor),
      fixedCents: m.recurringExpenseCents,
      installmentsCents: m.installmentsCents,
    }));
    return { ...s, result: simulate({ ...base, months: mi, variableSpendCents: Math.round(params.variableCents * s.variableFactor) }) };
  });
  return { ctx, months, scenarios, assumedRates: ctx.debts.filter((d) => d.rateAssumed).map((d) => d.name) };
}
