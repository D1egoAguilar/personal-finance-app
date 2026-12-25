import { describe, expect, it } from "vitest";
import { amortize, estimatedCompletion, evaluatePurchase, goalProgress, monthsUntil, quincenasUntil, requiredMonthly } from "@/domain/planning";
import { simulate } from "@/domain/simulator";
import { memDb, catId } from "./helpers";
import { createAccount, listAccounts } from "@/server/services/accounts";
import { createMovement } from "@/server/services/transactions";
import { createRule, createPlan } from "@/server/services/plans";
import { setCardTerms } from "@/server/services/cards";
import { addContribution, createGoal, evaluateStoredPurchase, financialContext, listGoals, listTrips, revolvingDebts, runSimulator, savePurchase, saveTrip, setPlanningSettings } from "@/server/services/planning";

const TODAY = "2026-11-07";

describe("metas (dominio)", () => {
  it("progreso, aportación requerida y fecha estimada", () => {
    expect(goalProgress(750000, 3000000)).toMatchObject({ ratio: 0.25, remaining: 2250000, done: false });
    expect(monthsUntil(TODAY, "2027-03-31")).toBe(4);
    expect(requiredMonthly(2250000, TODAY, "2027-03-31")).toBe(562500);
    expect(requiredMonthly(100, TODAY, "2026-10-01")).toBeNull();
    expect(estimatedCompletion(3000000, 250000, TODAY)).toBe("2027-11-07"); // 12 meses
    expect(estimatedCompletion(1, null, TODAY)).toBeNull();
  });
  it("quincenas reales (15 y fin de mes)", () => {
    expect(quincenasUntil(TODAY, "2026-12-20")).toEqual(["2026-11-15", "2026-11-30", "2026-12-15"]);
    expect(quincenasUntil("2027-02-10", "2027-03-01")).toEqual(["2027-02-15", "2027-02-28"]);
  });
});

describe("financiamiento", () => {
  it("MSI sin intereses", () => {
    const a = amortize(500000, 0, 6);
    expect(a.totalInterest).toBe(0);
    expect(a.totalPaid).toBe(500000);
    expect(a.schedule.at(-1)!.balance).toBe(0);
  });
  it("sistema francés con tasa", () => {
    // $10,000 a 12 meses al 48% anual (4% mensual): 400 / (1 − 1.04^−12) = $1,065.52
    const a = amortize(1000000, 4800, 12);
    expect(a.payment).toBe(106552);
    expect(a.schedule.at(-1)!.balance).toBe(0);
    expect(a.totalInterest).toBeGreaterThan(270000);
    expect(a.totalInterest).toBeLessThan(280000);
  });
});

describe("evaluador de compras", () => {
  const base = {
    liquidCents: 4200000,
    next30ObligationsCents: 3500000,
    reserveCents: 500000,
    monthlySurplusCents: 400000,
    costlyDebts: [{ name: "Tarjeta A", balanceCents: 1000000, annualRateBp: 8000 }],
    priority: 3,
    today: TODAY,
  };
  it("¿puedo? de contado", () => {
    expect(evaluatePurchase({ ...base, priceCents: 200000, method: "contado" }).canAfford).toBe("si"); // libre: 200,000
    expect(evaluatePurchase({ ...base, priceCents: 600000, method: "contado" }).canAfford).toBe("ajustado");
    expect(evaluatePurchase({ ...base, priceCents: 900000, method: "contado" }).canAfford).toBe("no");
  });
  it("¿me conviene? avisa de la deuda cara, sin prohibir", () => {
    const r = evaluatePurchase({ ...base, priceCents: 500000, method: "msi", msiMonths: 6 });
    expect(r.monthlyPaymentCents).toBe(83334);
    expect(r.canAfford).toBe("si");
    expect(r.notes.some((n) => n.text.includes("Tarjeta A"))).toBe(true);
    expect(r.convenience).not.toBe("buen_momento");
    const sinDeuda = evaluatePurchase({ ...base, costlyDebts: [], priceCents: 100000, method: "contado" });
    expect(sinDeuda.convenience).toBe("buen_momento");
  });
  it("financiada: cuenta los intereses", () => {
    const r = evaluatePurchase({ ...base, costlyDebts: [], priceCents: 1000000, method: "financiado", msiMonths: 12, annualRateBp: 4800 });
    expect(r.financingInterestCents).toBeGreaterThan(0);
    expect(r.recoveryMonths).toBe(Math.ceil((1000000 + r.financingInterestCents) / 400000));
  });
});

describe("simulador", () => {
  const months = ["2026-11", "2026-12", "2027-01", "2027-02"].map((m) => ({ month: m, incomeCents: 1400000, fixedCents: 300000, installmentsCents: 0 }));
  const debts = [
    { id: "a", name: "Cara", balanceCents: 1000000, annualRateBp: 8000 },
    { id: "b", name: "Barata chica", balanceCents: 200000, annualRateBp: 2500 },
  ];
  it("pagar todo con el excedente: cero intereses y libre de deuda", () => {
    const r = simulate({ startCashCents: 4000000, months, variableSpendCents: 400000, savingsContributionCents: 0, extraPaymentCents: 0, cashFloorCents: 500000, strategy: "avalancha", debts });
    expect(r.debtFreeMonth).toBe("2026-11");
    expect(r.totalInterestCents).toBe(0);
    expect(r.rows[0]!.cashCents).toBe(4000000 + 1400000 - 300000 - 400000 - 1200000);
  });
  it("solo mínimos genera intereses; avalancha paga menos interés que bola de nieve", () => {
    const p = { startCashCents: 0, months, variableSpendCents: 400000, savingsContributionCents: 0, extraPaymentCents: 300000, cashFloorCents: null };
    const min = simulate({ ...p, extraPaymentCents: 0, strategy: "minimos", debts });
    const av = simulate({ ...p, strategy: "avalancha", debts });
    const sb = simulate({ ...p, strategy: "bola_nieve", debts });
    expect(min.totalInterestCents).toBeGreaterThan(av.totalInterestCents);
    expect(av.totalInterestCents).toBeLessThanOrEqual(sb.totalInterestCents);
    expect(min.rows.every((r) => r.debtCents > 0)).toBe(true);
  });
  it("detecta faltante de caja", () => {
    const r = simulate({ startCashCents: 0, months, variableSpendCents: 1500000, savingsContributionCents: 0, extraPaymentCents: 0, cashFloorCents: null, strategy: "minimos", debts: [] });
    expect(r.firstShortfallMonth).toBe("2026-11");
  });
});

describe("planeación (servicios)", () => {
  function setup() {
    const { db } = memDb();
    const bank = createAccount(db, { name: "Banco", subtype: "bank" }, { opening: { amountCents: 4200000, date: "2026-11-01" } });
    const fondo = createAccount(db, { name: "Fondo", subtype: "savings" });
    const card = createAccount(db, { name: "Tarjeta A", subtype: "credit_card" }, { opening: { amountCents: 1000000, date: "2026-11-01" }, annualRateBp: 8000 });
    const cardB = createAccount(db, { name: "Tarjeta B", subtype: "credit_card" }, { opening: { amountCents: 900000, date: "2026-11-01" }, annualRateBp: 5000 });
    setCardTerms(db, card, { statementDay: 30, dueDay: 28, certainty: "reportado", effectiveFrom: "2026-11-01" });
    setCardTerms(db, cardB, { statementDay: 18, dueDay: 28, certainty: "reportado", effectiveFrom: "2026-11-01" });
    createPlan(db, { accountId: cardB, billingAccountId: cardB, kind: "financiamiento", description: "Plan B", months: 12, billedCount: 7, installmentCents: 120000, remainingCents: 600000, asOf: "2026-10-18", certainty: "reportado" });
    createRule(db, { name: "Sueldo", kind: "ingreso", amountCents: 1400000, frequency: "mensual", dayOfMonth: 15, startDate: "2026-11-01", certainty: "estimado" });
    return { db, bank, fondo, card, cardB };
  }

  it("deuda revolvente = saldo − planes; contexto de 30 días", () => {
    const { db, cardB } = setup();
    const rev = revolvingDebts(db);
    expect(rev.find((d) => d.id === cardB)!.balanceCents).toBe(900000 - 600000);
    const ctx = financialContext(db, TODAY);
    expect(ctx.liquidCents).toBe(4200000);
    expect(ctx.next30.inflowsCents).toBe(1400000);
    expect(ctx.next30.lines.some((l) => l.kind === "cuota" && l.label.startsWith("Plan B"))).toBe(true);
    expect(ctx.safeToSpendCents).toBe(ctx.liquidCents - ctx.next30.netCents - ctx.reserveCents);
  });

  it("metas: apartado virtual y meta con cuenta (transferencia real)", () => {
    const { db, bank, fondo } = setup();
    const v = createGoal(db, { name: "Curso", kind: "educacion", targetCents: 600000, priority: 2 });
    addContribution(db, { goalId: v, date: TODAY, amountCents: 200000 });
    const f = createGoal(db, { name: "Fondo de emergencia", kind: "emergencia", targetCents: 3000000, monthlyContributionCents: 250000, accountId: fondo, priority: 1, targetDate: "2027-03-31" });
    expect(() => addContribution(db, { goalId: f, date: TODAY, amountCents: 250000 })).toThrow(/elige de qué cuenta/);
    addContribution(db, { goalId: f, date: TODAY, amountCents: 250000, fromAccountId: bank });
    const gs = listGoals(db, TODAY);
    expect(gs.find((g) => g.id === v)).toMatchObject({ accumulatedCents: 200000, remainingCents: 400000 });
    expect(gs.find((g) => g.id === f)).toMatchObject({ accumulatedCents: 250000, requiredMonthlyCents: Math.ceil(2750000 / 4) });
    expect(listAccounts(db).find((a) => a.id === bank)!.balanceCents).toBe(4200000 - 250000);
  });

  it("compra planeada evaluada con el contexto de la base", () => {
    const { db } = setup();
    setPlanningSettings(db, { variableCents: 600000, reserveCents: 500000 });
    const id = savePurchase(db, null, { name: "Monitor", estimatedPriceCents: 800000, priority: 4, paymentMethod: "msi", msiMonths: 12, status: "evaluando" });
    const r = evaluateStoredPurchase(db, id, financialContext(db, TODAY));
    expect(r.monthlyPaymentCents).toBe(66667);
    expect(r.notes.some((n) => n.text.includes("Tarjeta A"))).toBe(true);
    expect(() => savePurchase(db, null, { name: "x", estimatedPriceCents: 1, priority: 3, paymentMethod: "msi", status: "idea" })).toThrow(/meses/);
  });

  it("viaje: quincenas, plan vs real", () => {
    const { db, bank } = setup();
    const goal = createGoal(db, { name: "Viaje Oaxaca", kind: "viaje", targetCents: 800000, priority: 2 });
    addContribution(db, { goalId: goal, date: TODAY, amountCents: 100000 });
    const t = saveTrip(db, null, { name: "Oaxaca", startDate: "2027-01-20", status: "ahorrando", goalId: goal, items: { transporte: 300000, hospedaje: 350000, imprevistos: 150000 } });
    createMovement(db, { type: "gasto", accountId: bank, categoryId: catId(db, "Viajes"), amountCents: 120000 }, { date: TODAY, description: "Boletos", tripId: t });
    const trip = listTrips(db, TODAY).find((x) => x.id === t)!;
    expect(trip).toMatchObject({ plannedCents: 800000, savedCents: 100000, remainingToSaveCents: 700000, quincenas: 5, actualCents: 120000 });
    expect(trip.perQuincenaCents).toBe(140000);
  });

  it("simulador con datos de la base", () => {
    const { db } = setup();
    const r = runSimulator(db, TODAY, { months: 12, incomeCents: null, variableCents: 600000, savingsCents: 0, extraCents: 0, strategy: "avalancha", useCashAboveFloor: true, floorCents: 500000, purchase: null });
    expect(r.scenarios).toHaveLength(3);
    const normal = r.scenarios.find((s) => s.key === "normal")!.result;
    expect(normal.debtFreeMonth).toBe("2026-11");
    expect(normal.rows).toHaveLength(12);
    const cons = r.scenarios.find((s) => s.key === "conservador")!.result;
    expect(cons.rows.at(-1)!.cashCents).toBeLessThan(normal.rows.at(-1)!.cashCents);
  });
});
