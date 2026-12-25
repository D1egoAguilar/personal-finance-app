import { describe, expect, it } from "vitest";
import { categoryChanges, detectRecurring, unusualExpenses, type ExpenseRow } from "@/domain/analytics";
import { memDb, catId } from "./helpers";
import { createAccount } from "@/server/services/accounts";
import { createMovement } from "@/server/services/transactions";
import { createRule } from "@/server/services/plans";
import { getAnalytics, latestMovementMonths, monthEndBalances, monthlyReport } from "@/server/services/analytics";
import { systemCategoryId } from "@/server/services/base-data";

const row = (date: string, description: string, cents: number, categoryName = "Suscripciones", id = `${date}-${description}`): ExpenseRow => ({
  transactionId: id,
  date,
  description,
  categoryId: categoryName,
  categoryName,
  amountCents: cents,
  isRecurring: false,
});

describe("analítica (dominio)", () => {
  it("detecta recurrentes mensuales y anuales, ignora los que varían mucho", () => {
    const d = detectRecurring([
      row("2026-08-15", "PAYPAL *SPOTIFY", 20000),
      row("2026-09-15", "PAYPAL *SPOTIFY", 20000),
      row("2026-10-15", "PAYPAL *SPOTIFY", 20000),
      row("2025-08-29", "CRUNCHYROLL", 24000),
      row("2026-08-29", "CRUNCHYROLL", 24600),
      row("2026-09-02", "OXXO", 4000, "Alimentación"),
      row("2026-10-20", "OXXO", 30000, "Alimentación"),
      row("2026-10-21", "UNA VEZ", 99900),
    ]);
    const spotify = d.find((x) => x.key.includes("spotify"))!;
    expect(spotify).toMatchObject({ frequency: "mensual", count: 3, avgCents: 20000, nextExpected: "2026-11-15" });
    expect(d.find((x) => x.key.includes("crunchyroll"))!.frequency).toBe("anual");
    expect(d.find((x) => x.key.includes("oxxo"))).toBeUndefined(); // importes muy distintos
    expect(d.find((x) => x.key.includes("una"))).toBeUndefined(); // un solo mes
  });

  it("gasto inusual: requiere historial y un salto grande", () => {
    const base = ["2026-08-01", "2026-08-10", "2026-09-01", "2026-09-10"].map((d, i) => row(d, `Súper ${i}`, 30000, "Alimentación"));
    const big = row("2026-11-05", "Banquete", 250000, "Alimentación");
    const small = row("2026-11-06", "Antojo", 60000, "Alimentación");
    expect(unusualExpenses([...base, big, small], "2026-11-01").map((r) => r.description)).toEqual(["Banquete"]);
    expect(unusualExpenses([big], "2026-11-01")).toEqual([]); // sin historial no hay base
  });

  it("cambios por categoría contra el promedio (≥ 2 meses previos)", () => {
    const m = new Map([
      ["2026-09", new Map([["Alimentación", 200000]])],
      ["2026-10", new Map([["Alimentación", 200000]])],
      ["2026-11", new Map([["Alimentación", 300000]])],
    ]);
    expect(categoryChanges(m, "2026-11", ["2026-09", "2026-10"])).toEqual([{ categoryName: "Alimentación", currentCents: 300000, avgCents: 200000, change: 0.5 }]);
    expect(categoryChanges(m, "2026-11", ["2026-10"])).toEqual([]); // 1 mes no alcanza
  });
});

describe("analítica (servicios)", () => {
  function setup() {
    const { db } = memDb();
    const bank = createAccount(db, { name: "Banco", subtype: "bank" }, { opening: { amountCents: 2000000, date: "2026-08-01" } });
    const card = createAccount(db, { name: "Tarjeta", subtype: "credit_card" }, { opening: { amountCents: 500000, date: "2026-08-01" }, annualRateBp: 6000 });
    const subs = catId(db, "Suscripciones");
    const food = catId(db, "Alimentación");
    for (const m of ["2026-08", "2026-09", "2026-10", "2026-11"]) {
      createMovement(db, { type: "suscripcion", accountId: card, categoryId: subs, amountCents: 20000 }, { date: `${m}-05`, description: "PAYPAL *SPOTIFY" });
      createMovement(db, { type: "gasto", accountId: bank, categoryId: food, amountCents: m === "2026-11" ? 400000 : 200000 }, { date: `${m}-06`, description: "Súper" });
      createMovement(db, { type: "ingreso", accountId: bank, categoryId: catId(db, "Sueldo"), amountCents: 1400000 }, { date: `${m}-15`, description: "Sueldo" });
    }
    createMovement(db, { type: "cargo_financiero", accountId: card, categoryId: systemCategoryId(db, "interest_fees"), amountCents: 12000 }, { date: "2026-11-02", description: "Intereses" });
    createRule(db, { name: "Sueldo", kind: "ingreso", amountCents: 1400000, frequency: "mensual", dayOfMonth: 15, startDate: "2026-08-01", certainty: "estimado" });
    return { db, bank, card };
  }

  it("series, insights y recurrentes detectados", () => {
    const { db } = setup();
    const a = getAnalytics(db, "2026-11-20", 4);
    expect(a.months).toEqual(["2026-08", "2026-09", "2026-10", "2026-11"]);
    expect(a.avgExpenseCents).toBe(220000);
    expect(a.flows.at(-1)!.expenseCents).toBe(400000 + 20000 + 12000);
    expect(a.detected.find((d) => d.key.includes("spotify"))).toMatchObject({ frequency: "mensual", registered: false });
    const titles = a.insights.map((i) => i.title).join("\n");
    expect(titles).toMatch(/Alimentación: \$4,000\.00 este mes, ▲ 100%/);
    expect(titles).toMatch(/Intereses y comisiones registrados: \$120\.00/);
    expect(titles).toMatch(/no están en tus recurrentes/);
    expect(a.insights.every((i) => ["dato", "proyeccion", "referencia"].includes(i.kind))).toBe(true);
    expect(a.projection.normal.rows.length).toBe(24);
  });

  it("el cierre del mes en curso incluye lo registrado con fecha posterior a hoy (p. ej. corte de mañana) y coincide con el dashboard", () => {
    const { db } = setup();
    createAccount(db, { name: "Tarjeta A", subtype: "credit_card" }, { opening: { amountCents: 1200000, date: "2026-11-21" } });
    const [nov] = monthEndBalances(db, ["2026-11"], "2026-11-20");
    expect(nov!.debtCents).toBe(500000 + 4 * 20000 + 12000 + 1200000);
    expect(monthlyReport(db, "2026-11", "2026-11-20").balPrev).toBeNull(); // octubre no es comparable (falta la tarjeta)
  });

  it("saldos al cierre de mes y reporte mensual", () => {
    const { db } = setup();
    const [aug, nov] = monthEndBalances(db, ["2026-08", "2026-11"], "2026-11-20");
    expect(aug!.debtCents).toBe(500000 + 20000);
    expect(nov!.partial).toBe(true);
    const r = monthlyReport(db, "2026-11", "2026-11-20");
    expect(r.current.incomeCents).toBe(1400000);
    expect(r.previous.expenseCents).toBe(220000);
    expect(r.byCategory.find((c) => c.name === "Alimentación")).toMatchObject({ totalCents: 400000, prevCents: 200000 });
    expect(r.topExpenses[0]!.amountCents).toBe(400000);
    expect(r.interestCents).toBe(12000);
    expect(latestMovementMonths(db)[0]).toBe("2026-11");
  });
});
