import { and, asc, desc, eq, gte, isNull, lte, sql } from "drizzle-orm";
import { accounts, categories, postings, transactions } from "../db/schema";
import type { Exec } from "../db/client";
import { addDays, formatMonth, monthBounds, monthOf, shiftMonth } from "@/domain/dates";
import { formatMoney, formatPercent } from "@/domain/money";
import { naturalBalance } from "@/domain/ledger";
import { average, categoryChanges, detectRecurring, unusualExpenses, type ExpenseRow, type Insight } from "@/domain/analytics";
import { descriptionKey } from "@/domain/csv";
import { monthFlows } from "@/domain/dashboard";
import { categoryFlows, expensesByCategory } from "./dashboard";
import { ledgerSumsByAccount } from "./ledger-queries";
import { listRules, projectMonths } from "./plans";
import { financialContext, listGoals, runSimulator } from "./planning";
import { monthBudgets } from "./budgets";
import { listAccounts } from "./accounts";
import { systemCategoryId } from "./base-data";

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function expenseRows(ex: Exec, from: string, to: string): ExpenseRow[] {
  return ex
    .select({
      transactionId: transactions.id,
      date: transactions.date,
      description: transactions.description,
      categoryId: categories.id,
      categoryName: categories.name,
      amountCents: postings.amountCents,
      isRecurring: transactions.isRecurring,
    })
    .from(postings)
    .innerJoin(transactions, eq(postings.transactionId, transactions.id))
    .innerJoin(categories, eq(postings.categoryId, categories.id))
    .where(and(isNull(transactions.deletedAt), eq(categories.kind, "expense"), gte(transactions.date, from), lte(transactions.date, to), sql`${postings.amountCents} > 0`))
    .orderBy(asc(transactions.date))
    .all();
}

/** Primer mes en que TODAS las cuentas ya tienen saldo inicial (antes, los cierres están incompletos). */
export function completeFromMonth(ex: Exec, fallback: string): string {
  const last = ex
    .select({ date: sql<string>`max(${transactions.date})` })
    .from(transactions)
    .where(and(isNull(transactions.deletedAt), eq(transactions.type, "saldo_inicial")))
    .get()?.date;
  return last ? monthOf(last) : fallback;
}

/**
 * Saldos al cierre de cada mes (libro mayor): disponible, deuda, ahorro y por cobrar.
 * Se corta al último día del mes (no a hoy) para incluir lo ya registrado con fecha de ese mes,
 * como un estado de cuenta con fecha de corte próxima; así coincide con el dashboard.
 */
export function monthEndBalances(ex: Exec, months: readonly string[], today: string) {
  const accs = ex.select().from(accounts).all();
  return months.map((m) => {
    const end = monthBounds(m).end;
    const sums = ledgerSumsByAccount(ex, end);
    let liquid = 0;
    let debt = 0;
    let savings = 0;
    let receivables = 0;
    for (const a of accs) {
      const s = sums.get(a.id);
      if (!s || a.kind === "equity") continue;
      const bal = naturalBalance(a.kind, s.sum);
      if (a.kind === "liability") debt += bal;
      else if (a.isLiquid) liquid += bal;
      else if (a.subtype === "receivable") receivables += bal;
      else savings += bal;
    }
    return { month: m, liquidCents: liquid, debtCents: debt, savingsCents: savings, receivablesCents: receivables, netWorthCents: liquid + savings + receivables - debt, partial: end > today };
  });
}

function monthlyEquivalent(amount: number, freq: string): number {
  switch (freq) {
    case "semanal":
      return Math.round((amount * 52) / 12);
    case "quincenal":
      return amount * 2;
    case "bimestral":
      return Math.round(amount / 2);
    case "anual":
      return Math.round(amount / 12);
    default:
      return amount;
  }
}

export function getAnalytics(ex: Exec, today: string, span = 6) {
  const month = monthOf(today);
  const months = Array.from({ length: span }, (_, i) => shiftMonth(month, i - (span - 1)));
  const flows = monthFlows(categoryFlows(ex, months[0]!, month), months);

  // Gasto por categoría y mes
  const byMonth = new Map<string, Map<string, number>>();
  const colors = new Map<string, string | null>();
  for (const m of months) {
    const rows = expensesByCategory(ex, m);
    byMonth.set(m, new Map(rows.map((r) => [r.name, r.totalCents])));
    for (const r of rows) colors.set(r.name, r.color);
  }
  const catTotals = new Map<string, number>();
  for (const mm of byMonth.values()) for (const [n, c] of mm) catTotals.set(n, (catTotals.get(n) ?? 0) + c);
  const topCategories = [...catTotals.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n);

  // Cobertura de datos
  const firstTx = ex.select({ date: transactions.date }).from(transactions).where(and(isNull(transactions.deletedAt), sql`${transactions.type} NOT IN ('saldo_inicial','ajuste','cargo_msi')`)).orderBy(asc(transactions.date)).get();
  const monthsWithData = flows.filter((f) => f.expenseCents > 0).length;
  const movementsThisMonth = Number(
    ex
      .select({ n: sql<number>`count(*)` })
      .from(transactions)
      .where(and(isNull(transactions.deletedAt), gte(transactions.date, monthBounds(month).start), lte(transactions.date, today), sql`${transactions.type} NOT IN ('saldo_inicial','ajuste','cargo_msi')`))
      .get()?.n ?? 0,
  );
  const completeMonths = flows.slice(0, -1).filter((f) => f.expenseCents > 0);
  const avgExpense = average(completeMonths.map((f) => f.expenseCents));

  // Recurrentes detectados vs registrados
  const rows = expenseRows(ex, addDays(today, -400), today);
  const rules = listRules(ex);
  const ruleKeys = rules.map((r) => descriptionKey(r.name).split(" ")[0] ?? "").filter(Boolean);
  const detected = detectRecurring(rows).map((d) => ({ ...d, registered: ruleKeys.some((k) => d.key.split(" ").includes(k)) }));

  // Suscripciones (recurrentes en la categoría Suscripciones)
  const subsCat = ex.select({ id: categories.id }).from(categories).where(eq(categories.name, "Suscripciones")).get()?.id;
  const subs = rules.filter((r) => r.active && r.kind === "gasto" && r.categoryId === subsCat).map((r) => ({ name: r.name, monthlyCents: monthlyEquivalent(r.amountCents, r.frequency), frequency: r.frequency, amountCents: r.amountCents }));
  const subsMonthly = subs.reduce((s, x) => s + x.monthlyCents, 0);

  // Intereses
  const interestId = systemCategoryId(ex, "interest_fees");
  const interestRows = ex
    .select({ month: sql<string>`substr(${transactions.date},1,7)`, total: sql<number>`sum(${postings.amountCents})` })
    .from(postings)
    .innerJoin(transactions, eq(postings.transactionId, transactions.id))
    .where(and(isNull(transactions.deletedAt), eq(postings.categoryId, interestId), gte(transactions.date, monthBounds(months[0]!).start)))
    .groupBy(sql`substr(${transactions.date},1,7)`)
    .all();
  const interestByMonth = new Map(interestRows.map((r) => [r.month, Number(r.total)]));

  // La evolución solo es confiable desde el mes en que TODAS las cuentas ya tienen su saldo inicial.
  const completeFrom = completeFromMonth(ex, months[0]!);
  const balances = monthEndBalances(ex, months.filter((m) => m >= completeFrom), today);
  const ctx = financialContext(ex, today);
  const commitments = projectMonths(ex, [month, shiftMonth(month, 1), shiftMonth(month, 2)]);
  const sim = runSimulator(ex, today, {
    months: 24,
    incomeCents: null,
    variableCents: ctx.variableCents ?? 0,
    savingsCents: 0,
    extraCents: 0,
    strategy: "avalancha",
    useCashAboveFloor: true,
    floorCents: ctx.reserveCents,
    purchase: null,
  });
  const normal = sim.scenarios.find((s) => s.key === "normal")!.result;
  const minimos = runSimulator(ex, today, { months: 24, incomeCents: null, variableCents: ctx.variableCents ?? 0, savingsCents: 0, extraCents: 0, strategy: "minimos", useCashAboveFloor: false, floorCents: ctx.reserveCents, purchase: null }).scenarios.find((s) => s.key === "normal")!.result;
  const accs = listAccounts(ex, { includeArchived: true });
  const receivables = accs.filter((a) => a.subtype === "receivable").reduce((s, a) => s + a.balanceCents, 0);
  const budgetAlerts = monthBudgets(ex, month, today).filter((b) => b.status && b.status.state !== "ok");
  const goals = listGoals(ex, today).filter((g) => g.status === "activa");
  const unusual = unusualExpenses(rows, addDays(today, -45));
  const changes = categoryChanges(byMonth, month, months.slice(0, -1));

  // ───────── Insights (solo reglas sobre tus datos) ─────────
  const insights: Insight[] = [];
  if (monthsWithData < 3 || movementsThisMonth < 10) {
    insights.push({
      kind: "dato",
      tone: "info",
      title: `Hay pocos datos para tendencias: ${monthsWithData} mes(es) con gastos y ${movementsThisMonth} movimiento(s) este mes.`,
      detail: "Las comparaciones contra tu promedio se activan con al menos 2 meses previos con datos. Importa tus movimientos del banco para que sean confiables.",
      href: "/importar",
    });
  }
  for (const c of changes.slice(0, 3)) {
    insights.push({
      kind: "dato",
      tone: c.change > 0 ? "warn" : "pos",
      title: `${c.categoryName}: ${formatMoney(c.currentCents)} este mes, ${c.change > 0 ? "▲" : "▼"} ${formatPercent(Math.abs(c.change), 0)} vs. tu promedio (${formatMoney(c.avgCents)}).`,
    });
  }
  for (const u of unusual.slice(0, 2)) {
    insights.push({ kind: "dato", tone: "warn", title: `Gasto inusual: ${u.description} por ${formatMoney(u.amountCents)} (${u.categoryName}).`, detail: "Es al menos 3 veces lo normal en esa categoría.", href: `/movimientos/${u.transactionId}` });
  }
  const interestNow = interestByMonth.get(month) ?? 0;
  const interestTotal = [...interestByMonth.values()].reduce((s, x) => s + x, 0);
  if (interestTotal > 0) {
    insights.push({
      kind: "dato",
      tone: "neg",
      title: `Intereses y comisiones registrados: ${formatMoney(interestTotal)} en ${span} meses${interestNow ? ` (${formatMoney(interestNow)} este mes)` : ""}.`,
      detail: "Solo cuenta lo registrado como cargo financiero; los planes con interés incluido no se desglosan.",
    });
  }
  if (subsMonthly > 0) {
    insights.push({
      kind: "dato",
      tone: "info",
      title: `Tus suscripciones cuestan ${formatMoney(subsMonthly)} al mes (${formatMoney(subsMonthly * 12)} al año) antes de reembolsos.`,
      detail: subs.map((s) => `${s.name} ${formatMoney(s.monthlyCents)}/mes`).join(" · "),
      href: "/planes",
    });
  }
  const unregistered = detected.filter((d) => !d.registered && d.frequency !== "irregular");
  if (unregistered.length) {
    insights.push({ kind: "dato", tone: "info", title: `Detecté ${unregistered.length} gasto(s) que se repiten y no están en tus recurrentes: ${unregistered.map((d) => d.name).join(", ")}.`, href: "/planes" });
  }
  const nextCommit = commitments[1]!;
  if (nextCommit.committed !== null) {
    insights.push({
      kind: "proyeccion",
      tone: nextCommit.committed > 0.5 ? "warn" : "info",
      title: `En ${formatMonth(nextCommit.month)} tendrás comprometido el ${formatPercent(nextCommit.committed, 0)} de tu ingreso (cuotas + fijos).`,
      href: "/planes",
    });
  }
  const debtFreeRow = normal.debtFreeMonth ? normal.rows.find((r) => r.month === normal.debtFreeMonth) : undefined;
  insights.push(
    normal.debtFreeMonth
      ? {
          kind: "proyeccion",
          tone: "pos",
          title: `Si usas tu dinero por encima del colchón (${formatMoney(ctx.reserveCents)}) para pagar, quedarías sin deudas con interés en ${formatMonth(normal.debtFreeMonth)}, con ${formatMoney(normal.totalInterestCents)} de intereses.`,
          detail: [
            debtFreeRow ? `Implica destinar a deudas ~${formatMoney(normal.rows.filter((r) => r.month <= normal.debtFreeMonth!).reduce((s, r) => s + r.paidToDebtCents, 0))} y quedarte con ~${formatMoney(debtFreeRow.cashCents)} de caja (sin fondo de emergencia aparte).` : "",
            minimos.debtFreeMonth
              ? `Pagando solo mínimos: ${formatMonth(minimos.debtFreeMonth)} y ${formatMoney(minimos.totalInterestCents)} de intereses.`
              : `Pagando solo mínimos no terminarías en 24 meses y pagarías ${formatMoney(minimos.totalInterestCents)} de intereses en ese periodo.`,
          ]
            .filter(Boolean)
            .join(" "),
          href: "/simulador",
        }
      : { kind: "proyeccion", tone: "warn", title: "Con los supuestos actuales no terminarías tus deudas con interés en 24 meses.", href: "/simulador" },
  );
  insights.push({
    kind: "proyeccion",
    tone: ctx.monthlySurplusCents > 0 ? "info" : "neg",
    title: `Capacidad de ahorro estimada: ${formatMoney(ctx.monthlySurplusCents)} al mes (ingreso − fijos − cuotas − gasto variable).`,
    detail: ctx.variableCents === null ? "Falta tu gasto variable: está sobrestimada." : undefined,
    href: "/compras",
  });
  if (receivables > 0) insights.push({ kind: "dato", tone: "info", title: `Te deben ${formatMoney(receivables)}.`, href: "/cuentas" });
  if (budgetAlerts.length) insights.push({ kind: "dato", tone: "warn", title: `Presupuesto: ${budgetAlerts.map((b) => b.name).join(", ")} con alerta.`, href: "/presupuestos" });

  return {
    month,
    months,
    flows,
    byMonth,
    colors,
    topCategories,
    coverage: { firstDate: firstTx?.date ?? null, monthsWithData, movementsThisMonth },
    avgExpenseCents: avgExpense,
    avgMonths: completeMonths.length,
    balances,
    completeFrom,
    detected,
    subs,
    subsMonthly,
    interestByMonth,
    commitments,
    ctx,
    projection: { normal, minimos, cash: normal.rows.slice(0, 12) },
    goals,
    insights,
  };
}

export type Analytics = ReturnType<typeof getAnalytics>;

// ───────────────────────── Reporte mensual ─────────────────────────

export function monthlyReport(ex: Exec, month: string, today: string) {
  const prev = shiftMonth(month, -1);
  const flows = monthFlows(categoryFlows(ex, prev, month), [prev, month]);
  const { start, end } = monthBounds(month);
  const byCat = expensesByCategory(ex, month);
  const prevByCat = new Map(expensesByCategory(ex, prev).map((r) => [r.name, r.totalCents]));
  const budgets = new Map(monthBudgets(ex, month, today).filter((b) => b.budget).map((b) => [b.name, b.budget!.limitCents]));
  const topExpenses = expenseRows(ex, start, end).sort((a, b) => b.amountCents - a.amountCents).slice(0, 10);
  const incomes = ex
    .select({ date: transactions.date, description: transactions.description, amount: postings.amountCents, category: categories.name, nonLiquid: categories.excludeFromAverages })
    .from(postings)
    .innerJoin(transactions, eq(postings.transactionId, transactions.id))
    .innerJoin(categories, eq(postings.categoryId, categories.id))
    .where(and(isNull(transactions.deletedAt), eq(categories.kind, "income"), gte(transactions.date, start), lte(transactions.date, end)))
    .orderBy(asc(transactions.date))
    .all()
    .map((r) => ({ ...r, amount: -r.amount }));
  const [balPrev, balNow] = monthEndBalances(ex, [prev, month], today);
  const interestId = systemCategoryId(ex, "interest_fees");
  const interest = byCat.find((c) => c.categoryId === interestId)?.totalCents ?? 0;
  const movements = ex
    .select({ n: sql<number>`count(*)` })
    .from(transactions)
    .where(and(isNull(transactions.deletedAt), gte(transactions.date, start), lte(transactions.date, end)))
    .get();
  return {
    month,
    title: cap(formatMonth(month)),
    partial: end > today,
    current: flows[1]!,
    previous: flows[0]!,
    byCategory: byCat.map((c) => ({ ...c, prevCents: prevByCat.get(c.name) ?? 0, budgetCents: budgets.get(c.name) ?? null })),
    topExpenses,
    incomes,
    /** null si el cierre anterior es de antes de tener todas las cuentas registradas (no comparable). */
    balPrev: prev >= completeFromMonth(ex, prev) ? balPrev! : null,
    balNow: balNow!,
    interestCents: interest,
    goals: listGoals(ex, today).filter((g) => g.status === "activa"),
    movements: Number(movements?.n ?? 0),
  };
}

export function latestMovementMonths(ex: Exec): string[] {
  return ex
    .selectDistinct({ m: sql<string>`substr(${transactions.date},1,7)` })
    .from(transactions)
    .where(isNull(transactions.deletedAt))
    .orderBy(desc(sql`substr(${transactions.date},1,7)`))
    .limit(24)
    .all()
    .map((r) => r.m);
}
