import { describe, expect, it } from "vitest";
import { occurrences, planSchedule, upcomingInstallmentAmounts } from "@/domain/obligations";
import { buildPostings, decodeMovement } from "@/domain/ledger";
import { memDb, catId } from "./helpers";
import { createAccount, listAccounts } from "@/server/services/accounts";
import { setCardTerms } from "@/server/services/cards";
import { billCut, createPlan, createRule, listPlans, projectMonths } from "@/server/services/plans";
import { getDashboard } from "@/server/services/dashboard";

const TERMS = { statementDay: 8, dueDay: 28 };

describe("cuotas (dominio)", () => {
  // La última cuota absorbe el redondeo
  it.each([
    ["12 meses", { months: 12, billedCount: 9, installmentCents: 10000, remainingCents: 29000 }, [10000, 10000, 9000]],
    ["15 meses", { months: 15, billedCount: 8, installmentCents: 30000, remainingCents: 209900 }, [30000, 30000, 30000, 30000, 30000, 30000, 29900]],
    ["9 meses", { months: 9, billedCount: 6, installmentCents: 50000, remainingCents: 149900 }, [50000, 50000, 49900]],
    ["última cuota", { months: 6, billedCount: 5, installmentCents: 70000, remainingCents: 69500 }, [69500]],
  ])("%s", (_n, p, expected) => {
    const amounts = upcomingInstallmentAmounts(p);
    expect(amounts).toEqual(expected);
    expect(amounts.reduce((s, a) => s + a, 0)).toBe(p.remainingCents);
  });

  it("calendario de cuotas con el corte de la tarjeta", () => {
    const s = planSchedule({ months: 12, billedCount: 9, installmentCents: 10000, remainingCents: 29000, asOf: "2026-11-08" }, TERMS, null);
    expect(s.map((e) => [e.number, e.cutDate, e.dueDate, e.amountCents])).toEqual([
      [10, "2026-12-08", "2026-12-28", 10000],
      [11, "2027-01-08", "2027-01-28", 10000],
      [12, "2027-02-08", "2027-02-28", 9000],
    ]);
  });

  it("calendario sin tarjeta (día de pago)", () => {
    const s = planSchedule({ months: 3, billedCount: 1, installmentCents: 25000, remainingCents: 50000, asOf: "2026-11-10" }, null, 25);
    expect(s.map((e) => e.dueDate)).toEqual(["2026-11-25", "2026-12-25"]);
  });

  it("ocurrencias de recurrentes", () => {
    expect(occurrences({ frequency: "mensual", dayOfMonth: 31, startDate: "2026-11-01", endDate: null }, "2026-11-01", "2027-02-28")).toEqual([
      "2026-11-30",
      "2026-12-31",
      "2027-01-31",
      "2027-02-28",
    ]);
    expect(occurrences({ frequency: "bimestral", dayOfMonth: 31, startDate: "2026-10-31", endDate: null }, "2026-11-01", "2027-03-31")).toEqual([
      "2026-12-31",
      "2027-02-28",
    ]);
    expect(occurrences({ frequency: "quincenal", dayOfMonth: 15, startDate: "2026-11-01", endDate: null }, "2026-11-01", "2026-11-30")).toEqual([
      "2026-11-15",
      "2026-11-30",
    ]);
    expect(occurrences({ frequency: "semanal", dayOfMonth: null, startDate: "2026-11-02", endDate: "2026-11-20" }, "2026-11-05", "2026-11-30")).toEqual([
      "2026-11-09",
      "2026-11-16",
    ]);
    expect(occurrences({ frequency: "anual", dayOfMonth: 22, startDate: "2026-11-22", endDate: null }, "2026-01-01", "2027-12-31")).toEqual([
      "2026-11-22",
      "2027-11-22",
    ]);
  });

  it("fin de semana: el depósito del 15 se adelanta al viernes", () => {
    const deposito = { frequency: "mensual" as const, dayOfMonth: 15, startDate: "2026-11-01", endDate: null, weekendAdjust: "anterior" as const };
    // 15-nov-2026 es domingo → viernes 13; 15-ago-2027 es domingo → viernes 13; 15-may-2027 sábado → viernes 14
    expect(occurrences(deposito, "2026-11-01", "2026-11-30")).toEqual(["2026-11-13"]);
    expect(occurrences(deposito, "2026-12-01", "2027-01-31")).toEqual(["2026-12-15", "2027-01-15"]);
    expect(occurrences(deposito, "2027-05-01", "2027-05-31")).toEqual(["2027-05-14"]);
    // Un ajuste que cruza de mes cae en el mes correcto
    const dia1 = { frequency: "mensual" as const, dayOfMonth: 1, startDate: "2026-01-01", endDate: null, weekendAdjust: "anterior" as const };
    // 1-oct-2026 es jueves (se queda) y 1-nov-2026 es domingo → viernes 30-oct
    expect(occurrences(dia1, "2026-10-01", "2026-10-31")).toEqual(["2026-10-01", "2026-10-30"]);
    expect(occurrences(dia1, "2026-11-01", "2026-11-30")).toEqual([]);
    expect(occurrences({ ...deposito, weekendAdjust: "siguiente" }, "2026-11-01", "2026-11-30")).toEqual(["2026-11-16"]);
  });

  it("cargo_msi cuadra, no toca categorías y se puede reconstruir", () => {
    const input = { type: "cargo_msi" as const, planAccountId: "msi", cardAccountId: "card", amountCents: 10000 };
    const ps = buildPostings(input);
    expect(ps.reduce((s, p) => s + p.amountCents, 0)).toBe(0);
    expect(ps.every((p) => p.categoryId === null)).toBe(true);
    expect(decodeMovement("cargo_msi", ps, () => "liability")).toEqual(input);
  });
});

describe("planes y recurrentes (servicio)", () => {
  function setup() {
    const { db } = memDb();
    const card = createAccount(db, { name: "Tarjeta A", subtype: "credit_card" }, { opening: { amountCents: 1200000, date: "2026-11-08" } });
    const msi = createAccount(db, { name: "Tarjeta A MSI", subtype: "financing_plan", parentAccountId: card }, { opening: { amountCents: 29000, date: "2026-11-08" } });
    setCardTerms(db, card, { ...TERMS, certainty: "reportado", effectiveFrom: "2026-11-01" });
    const plan = createPlan(db, {
      accountId: msi,
      billingAccountId: card,
      kind: "msi",
      description: "Compra a meses",
      months: 12,
      installmentCents: 10000,
      billedCount: 9,
      remainingCents: 29000,
      asOf: "2026-11-08",
      certainty: "confirmado",
    });
    return { db, card, msi, plan };
  }
  const bal = (db: ReturnType<typeof memDb>["db"], id: string) => listAccounts(db).find((a) => a.id === id)!.balanceCents;

  it("facturar la cuota mueve deuda de meses a regular, sin gasto ni doble cobro", () => {
    const { db, card, msi, plan } = setup();
    expect(() => billCut(db, card, "2026-12-07")).toThrow(/no es un día de corte/);
    expect(billCut(db, card, "2026-12-08")).toEqual({ billed: 1, totalCents: 10000 });
    expect(bal(db, msi)).toBe(29000 - 10000);
    expect(bal(db, card)).toBe(1200000 + 10000);
    expect(getDashboard(db, "2026-12-10").current.expenseCents).toBe(0);
    expect(() => billCut(db, card, "2026-12-08")).toThrow(/No hay cuotas/); // no se factura dos veces
    const p = listPlans(db).find((x) => x.id === plan)!;
    expect(p).toMatchObject({ billedCount: 10, remainingCents: 19000, asOf: "2026-12-08" });
    billCut(db, card, "2027-01-08");
    billCut(db, card, "2027-02-08");
    expect(bal(db, msi)).toBe(0);
    expect(listPlans(db, { includeClosed: true }).find((x) => x.id === plan)!.status).toBe("terminado");
    expect(listPlans(db)).toHaveLength(0);
  });

  it("% comprometido = (cuotas + gastos recurrentes) / ingresos recurrentes", () => {
    const { db } = setup();
    expect(projectMonths(db, ["2026-12"])[0]!).toMatchObject({ installmentsCents: 10000, incomeCents: 0, committed: null });
    createRule(db, { name: "Suscripción", kind: "gasto", amountCents: 30000, frequency: "mensual", dayOfMonth: 7, startDate: "2026-11-07", certainty: "estimado", categoryId: catId(db, "Suscripciones") });
    createRule(db, { name: "Sueldo", kind: "ingreso", amountCents: 1500000, frequency: "mensual", dayOfMonth: 15, startDate: "2026-11-01", certainty: "estimado" });
    const dec = projectMonths(db, ["2026-12"])[0]!;
    expect(dec).toMatchObject({ installmentsCents: 10000, recurringExpenseCents: 30000, obligationsCents: 40000, incomeCents: 1500000 });
    expect(dec.committed).toBeCloseTo(40000 / 1500000);
    expect(() => createRule(db, { name: "x", kind: "ingreso", amountCents: 1, frequency: "mensual", startDate: "2026-11-01", certainty: "estimado", categoryId: catId(db, "Suscripciones") })).toThrow(/no corresponde/);
  });
});

describe("compra a MSI desde el formulario de movimientos", () => {
  it("registra el gasto total y crea el plan facturado por la tarjeta padre", async () => {
    const { memDb, catId } = await import("./helpers");
    const { createAccount } = await import("@/server/services/accounts");
    const { createMsiPurchase, estimateInstallmentCents, listPlans } = await import("@/server/services/plans");
    const { db } = memDb();
    const card = createAccount(db, { name: "Tarjeta A", subtype: "credit_card" });
    const msiAcc = createAccount(db, { name: "Tarjeta A MSI", subtype: "financing_plan", parentAccountId: card });
    createMsiPurchase(
      db,
      { type: "compra", accountId: msiAcc, categoryId: catId(db, "Tecnología"), amountCents: 240000 },
      { date: "2026-11-08", description: "Audífonos" },
      { months: 6 },
    );
    const [p] = listPlans(db);
    expect(p).toMatchObject({ accountId: msiAcc, billingAccountId: card, months: 6, billedCount: 0, remainingCents: 240000, installmentCents: 40000 });
    expect(estimateInstallmentCents(500000, 6)).toBe(83400);
    expect(() =>
      createMsiPurchase(db, { type: "compra", accountId: card, categoryId: catId(db, "Tecnología"), amountCents: 100 }, { date: "2026-11-08", description: "x" }, { months: 1 }),
    ).toThrow(/meses/);
  });
});
