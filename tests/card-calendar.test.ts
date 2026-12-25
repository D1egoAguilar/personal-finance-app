import { describe, expect, it } from "vitest";
import { cardSchedule, dayInMonth, dueDateForCut, paymentStatus } from "@/domain/card-calendar";
import { memDb } from "./helpers";
import { createAccount, setDebtStatus } from "@/server/services/accounts";
import { listCardPayments, markCycle, setCardTerms, currentTerms, setStatementAmounts } from "@/server/services/cards";

const TODAY = "2026-11-07";

describe("calendario de tarjetas (dominio)", () => {
  it("recorta al último día del mes", () => {
    expect(dayInMonth("2027-02", 30)).toBe("2027-02-28");
    expect(dayInMonth("2028-02", 30)).toBe("2028-02-29");
    expect(dayInMonth("2026-11", 31)).toBe("2026-11-30");
    expect(dayInMonth("2026-12", 31)).toBe("2026-12-31");
  });

  it("la fecha límite es la siguiente ocurrencia del día después del corte (no corte + 20)", () => {
    expect(dueDateForCut("2026-11-08", 28)).toBe("2026-11-28"); // mismo mes
    expect(dueDateForCut("2026-11-27", 7)).toBe("2026-12-07"); // mes siguiente
    expect(dueDateForCut("2026-11-30", 28)).toBe("2026-12-28");
    expect(dueDateForCut("2027-02-28", 28)).toBe("2027-03-28"); // corte recortado = día límite → mes siguiente
    expect(dueDateForCut("2026-12-26", 16)).toBe("2027-01-16"); // cruza de año
  });

  // Combinaciones de corte y límite, vistas el 7-nov-2026
  const cases: [string, number, number, { lastCut: string; lastDue: string; nextCut: string; nextDue: string }][] = [
    ["Tarjeta A", 25, 15, { lastCut: "2026-10-25", lastDue: "2026-11-15", nextCut: "2026-11-25", nextDue: "2026-12-15" }],
    ["Tarjeta B", 5, 25, { lastCut: "2026-11-05", lastDue: "2026-11-25", nextCut: "2026-12-05", nextDue: "2026-12-25" }],
    ["Tarjeta C", 31, 20, { lastCut: "2026-10-31", lastDue: "2026-11-20", nextCut: "2026-11-30", nextDue: "2026-12-20" }],
    ["Tarjeta D", 10, 30, { lastCut: "2026-10-10", lastDue: "2026-10-30", nextCut: "2026-11-10", nextDue: "2026-11-30" }],
    ["Tarjeta E", 15, 2, { lastCut: "2026-10-15", lastDue: "2026-11-02", nextCut: "2026-11-15", nextDue: "2026-12-02" }],
  ];
  it.each(cases)("%s (corte %i, límite %i)", (_n, statementDay, dueDay, expected) => {
    expect(cardSchedule({ statementDay, dueDay }, TODAY)).toEqual(expected);
  });

  it("estado del pago", () => {
    const cardA = cardSchedule({ statementDay: 27, dueDay: 7 }, TODAY);
    expect(paymentStatus(cardA, TODAY, null).state).toBe("por_pagar"); // vence hoy
    expect(paymentStatus(cardA, TODAY, "pagado")).toEqual({ state: "proximo", closingDate: "2026-11-27", dueDate: "2026-12-07" });
    const cardB = cardSchedule({ statementDay: 18, dueDay: 28 }, TODAY);
    expect(paymentStatus(cardB, TODAY, null).state).toBe("vencido_sin_confirmar");
    expect(paymentStatus(cardB, TODAY, "no_pagado").state).toBe("vencido");
    expect(paymentStatus(cardB, TODAY, "sin_saldo").state).toBe("proximo");
    expect(paymentStatus(cardB, TODAY, null, { liquidatedWithZeroBalance: true }).state).toBe("sin_saldo");
  });
});

describe("calendario de tarjetas (servicio)", () => {
  it("versiona los días, nunca marca pagado automáticamente y respeta la marca del usuario", () => {
    const { db } = memDb();
    const cardA = createAccount(db, { name: "Tarjeta A", subtype: "credit_card" }, { opening: { amountCents: 250000, date: TODAY } });
    setCardTerms(db, cardA, { statementDay: 26, dueDay: 6, certainty: "reportado", effectiveFrom: "2026-11-01" });
    setCardTerms(db, cardA, { statementDay: 27, dueDay: 7, certainty: "reportado", effectiveFrom: TODAY });
    expect(currentTerms(db, cardA)).toMatchObject({ statementDay: 27, dueDay: 7 });

    let row = listCardPayments(db, TODAY)[0]!;
    expect(row).toMatchObject({ state: "por_pagar", dueDate: "2026-11-07", daysLeft: 0 });

    markCycle(db, { accountId: cardA, closingDate: "2026-10-27", dueDate: "2026-11-07", status: "pagado" });
    row = listCardPayments(db, TODAY)[0]!;
    expect(row).toMatchObject({ state: "proximo", closingDate: "2026-11-27", dueDate: "2026-12-07", daysLeft: 30, balanceCents: 250000 });
  });

  it("pago mínimo: pasa al siguiente periodo pero queda señalado", () => {
    const { db } = memDb();
    const cardB = createAccount(db, { name: "Tarjeta B", subtype: "credit_card" });
    setCardTerms(db, cardB, { statementDay: 18, dueDay: 28, certainty: "reportado", effectiveFrom: TODAY });
    expect(listCardPayments(db, TODAY)[0]!.state).toBe("vencido_sin_confirmar");
    markCycle(db, { accountId: cardB, closingDate: "2026-10-18", dueDate: "2026-10-28", status: "pago_minimo" });
    expect(listCardPayments(db, TODAY)[0]).toMatchObject({ state: "proximo", dueDate: "2026-11-28", lastMark: "pago_minimo" });
  });

  it("el estado de cuenta manda sobre el calendario (fecha límite y montos)", () => {
    const { db } = memDb();
    const cardC = createAccount(db, { name: "Tarjeta C", subtype: "credit_card" });
    setCardTerms(db, cardC, { statementDay: 8, dueDay: 28, certainty: "reportado", effectiveFrom: TODAY });
    markCycle(db, { accountId: cardC, closingDate: "2026-10-08", dueDate: "2026-10-28", status: "pago_minimo" });
    setStatementAmounts(db, {
      accountId: cardC,
      closingDate: "2026-11-08",
      dueDate: "2026-11-30",
      minimumPaymentCents: 100000,
      noInterestPaymentCents: 1200000,
    });
    // Antes del corte: próximo pago con la fecha del estado de cuenta
    expect(listCardPayments(db, TODAY)[0]).toMatchObject({ state: "proximo", dueDate: "2026-11-30", noInterestPaymentCents: 1200000, dueFromStatement: true });
    // Después del corte: por pagar
    expect(listCardPayments(db, "2026-11-10")[0]).toMatchObject({ state: "por_pagar", dueDate: "2026-11-30", minimumPaymentCents: 100000 });
    // El 29-nov (después del 28 calculado) todavía no está vencido
    expect(listCardPayments(db, "2026-11-29")[0]!.state).toBe("por_pagar");
    expect(() => setStatementAmounts(db, { accountId: cardC, closingDate: "2026-11-08", dueDate: "2026-11-01" })).toThrow();
  });

  it("rechaza días inválidos y cuentas que no son tarjeta", () => {
    const { db } = memDb();
    const card = createAccount(db, { name: "T", subtype: "credit_card" });
    const loan = createAccount(db, { name: "P", subtype: "loan" });
    expect(() => setCardTerms(db, card, { statementDay: 0, dueDay: 7, certainty: "reportado", effectiveFrom: TODAY })).toThrow();
    expect(() => setCardTerms(db, card, { statementDay: 32, dueDay: 7, certainty: "reportado", effectiveFrom: TODAY })).toThrow();
    expect(() => setCardTerms(db, loan, { statementDay: 5, dueDay: 7, certainty: "reportado", effectiveFrom: TODAY })).toThrow();
  });

  it("tarjeta liquidada con saldo $0 queda como informativa", () => {
    const { db } = memDb();
    const card = createAccount(db, { name: "T", subtype: "credit_card" });
    setCardTerms(db, card, { statementDay: 18, dueDay: 28, certainty: "reportado", effectiveFrom: TODAY });
    setDebtStatus(db, card, "liquidada");
    expect(listCardPayments(db, TODAY)[0]!.state).toBe("sin_saldo");
  });
});
