import { describe, expect, it } from "vitest";
import {
  buildPostings,
  decodeMovement,
  naturalBalance,
  validateMovementRefs,
  validatePostings,
  type AccountKind,
  type MovementInput,
} from "@/domain/ledger";
import { monthFlows, summarizeAccounts } from "@/domain/dashboard";
import { reconcile } from "@/domain/balances";

const kinds: Record<string, AccountKind> = { bank: "asset", cash: "asset", card: "liability", eq: "equity" };
const catKinds = { food: "expense", salary: "income", interest: "expense" } as const;
const lookup = {
  account: (id: string) => kinds[id],
  category: (id: string) => catKinds[id as keyof typeof catKinds],
};

const sum = (ps: { amountCents: number }[]) => ps.reduce((s, p) => s + p.amountCents, 0);

describe("buildPostings", () => {
  const cases: MovementInput[] = [
    { type: "ingreso", accountId: "bank", categoryId: "salary", amountCents: 1500000 },
    { type: "gasto", accountId: "bank", categoryId: "food", amountCents: 25000 },
    { type: "compra", accountId: "card", categoryId: "food", amountCents: 100000 },
    { type: "reembolso", accountId: "card", categoryId: "food", amountCents: 5000 },
    { type: "transferencia", fromAccountId: "bank", toAccountId: "cash", amountCents: 200000 },
    { type: "pago_tarjeta", fromAccountId: "bank", toAccountId: "card", amountCents: 100000 },
    { type: "pago_tarjeta", fromAccountId: "bank", toAccountId: "card", amountCents: 100000, interestCents: 12000, interestCategoryId: "interest" },
    { type: "saldo_inicial", accountId: "card", accountKind: "liability", equityAccountId: "eq", naturalAmountCents: 700000 },
    { type: "ajuste", accountId: "bank", accountKind: "asset", equityAccountId: "eq", naturalAmountCents: -1234 },
  ];

  it.each(cases)("cuadra en 0 y respeta las reglas ($type)", (input) => {
    const ps = buildPostings(input);
    expect(sum(ps)).toBe(0);
    expect(() => validatePostings(ps)).not.toThrow();
    expect(() => validateMovementRefs(input, lookup)).not.toThrow();
  });

  it.each(cases)("decode(build(x)) reconstruye el input ($type)", (input) => {
    const ps = buildPostings(input);
    const decoded = decodeMovement(input.type, ps, lookup.account);
    expect(decoded).toEqual(input);
  });

  it("compra con tarjeta: es gasto y aumenta la deuda", () => {
    const ps = buildPostings({ type: "compra", accountId: "card", categoryId: "food", amountCents: 100000 });
    const cardPosting = ps.find((p) => p.accountId === "card")!;
    expect(naturalBalance("liability", cardPosting.amountCents)).toBe(100000); // deuda +1000
    expect(ps.find((p) => p.categoryId === "food")!.amountCents).toBe(100000); // gasto +1000
  });

  it("pago de tarjeta: no toca categorías (no es gasto) y reduce la deuda", () => {
    const ps = buildPostings({ type: "pago_tarjeta", fromAccountId: "bank", toAccountId: "card", amountCents: 100000 });
    expect(ps.every((p) => p.categoryId === null)).toBe(true);
    expect(naturalBalance("liability", ps.find((p) => p.accountId === "card")!.amountCents)).toBe(-100000);
  });

  it("pago con interés: solo el interés es gasto", () => {
    const ps = buildPostings({
      type: "pago_prestamo",
      fromAccountId: "bank",
      toAccountId: "card",
      amountCents: 250000,
      interestCents: 60000,
      interestCategoryId: "interest",
    });
    expect(ps.find((p) => p.categoryId === "interest")!.amountCents).toBe(60000);
    expect(ps.find((p) => p.accountId === "card")!.amountCents).toBe(250000 - 60000);
    expect(ps.find((p) => p.accountId === "bank")!.amountCents).toBe(-250000);
  });

  it("transferencia entre cuentas propias: no es ingreso ni gasto", () => {
    const ps = buildPostings({ type: "transferencia", fromAccountId: "bank", toAccountId: "cash", amountCents: 1 });
    expect(ps.every((p) => p.categoryId === null)).toBe(true);
  });

  it("rechaza movimientos inválidos", () => {
    expect(() => buildPostings({ type: "gasto", accountId: "bank", categoryId: "food", amountCents: 0 })).toThrow();
    expect(() => buildPostings({ type: "gasto", accountId: "bank", categoryId: "food", amountCents: -5 })).toThrow();
    expect(() => buildPostings({ type: "transferencia", fromAccountId: "bank", toAccountId: "bank", amountCents: 5 })).toThrow();
    expect(() =>
      buildPostings({ type: "pago_tarjeta", fromAccountId: "bank", toAccountId: "card", amountCents: 100, interestCents: 100, interestCategoryId: "interest" }),
    ).toThrow();
    expect(() => validatePostings([{ accountId: "bank", categoryId: null, amountCents: 5 }, { accountId: "cash", categoryId: null, amountCents: -4 }])).toThrow(/no cuadra/);
  });

  it("valida tipos de cuenta y categoría", () => {
    expect(() => validateMovementRefs({ type: "ingreso", accountId: "card", categoryId: "salary", amountCents: 1 }, lookup)).toThrow();
    expect(() => validateMovementRefs({ type: "ingreso", accountId: "bank", categoryId: "food", amountCents: 1 }, lookup)).toThrow();
    expect(() => validateMovementRefs({ type: "transferencia", fromAccountId: "bank", toAccountId: "card", amountCents: 1 }, lookup)).toThrow();
    expect(() => validateMovementRefs({ type: "pago_tarjeta", fromAccountId: "card", toAccountId: "bank", amountCents: 1 }, lookup)).toThrow();
  });
});

describe("dashboard (puro)", () => {
  it("separa disponible, patrimonio, deuda confirmada y deuda reportada", () => {
    const s = summarizeAccounts([
      { id: "a", name: "Banco", kind: "asset", subtype: "bank", isLiquid: true, balanceCents: 3000000, hasPostings: true, debtStatus: null, reportedMinCents: null, reportedMaxCents: null },
      { id: "b", name: "Caja", kind: "asset", subtype: "savings", isLiquid: false, balanceCents: 0, hasPostings: true, debtStatus: null, reportedMinCents: null, reportedMaxCents: null },
      { id: "c", name: "Financiamiento", kind: "liability", subtype: "financing_plan", isLiquid: false, balanceCents: 0, hasPostings: true, debtStatus: "liquidada", reportedMinCents: 2000000, reportedMaxCents: 2000000 },
      { id: "d", name: "Tarjeta", kind: "liability", subtype: "credit_card", isLiquid: false, balanceCents: 0, hasPostings: false, debtStatus: "pendiente_confirmacion", reportedMinCents: 800000, reportedMaxCents: 850000 },
      { id: "e", name: "X", kind: "liability", subtype: "loan", isLiquid: false, balanceCents: 0, hasPostings: false, debtStatus: "pendiente_confirmacion", reportedMinCents: null, reportedMaxCents: null },
    ]);
    expect(s.liquidCents).toBe(3000000);
    expect(s.confirmedDebtCents).toBe(0);
    expect(s.reportedDebtMinCents).toBe(800000);
    expect(s.reportedDebtMaxCents).toBe(850000);
    expect(s.pendingDebtCount).toBe(2);
    expect(s.pendingDebtWithoutReportCount).toBe(1);
    expect(s.netWorthConfirmedCents).toBe(3000000);
    expect(s.netWorthWithReportedLowCents).toBe(3000000 - 850000);
  });

  it("ingreso no líquido (aportación patronal) no infla el ingreso del mes", () => {
    const f = monthFlows(
      [
        { month: "2026-11", categoryKind: "income", excludeFromAverages: false, postingSumCents: -1500000 },
        { month: "2026-11", categoryKind: "income", excludeFromAverages: true, postingSumCents: -195000 },
        { month: "2026-11", categoryKind: "expense", excludeFromAverages: false, postingSumCents: 600000 },
      ],
      ["2026-10", "2026-11"],
    );
    expect(f[0]).toMatchObject({ incomeCents: 0, expenseCents: 0 });
    expect(f[1]).toMatchObject({ incomeCents: 1500000, nonLiquidIncomeCents: 195000, expenseCents: 600000, netCents: 900000 });
  });

  it("conciliación", () => {
    expect(reconcile(3000000, 3000000, true).status).toBe("ok");
    expect(reconcile(2960000, 3000000, true)).toMatchObject({ status: "diferencia", differenceCents: -40000 });
    expect(reconcile(700000, 0, false).status).toBe("sin_movimientos");
  });
});
