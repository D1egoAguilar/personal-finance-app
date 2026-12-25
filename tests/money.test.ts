import { describe, expect, it } from "vitest";
import { applyRate, centsToInput, divRoundHalfEven, formatMoney, parseMoney, sumCents } from "@/domain/money";
import { formatDate, monthBounds, shiftMonth, isISODate } from "@/domain/dates";

describe("money", () => {
  it("parsea formatos mexicanos a centavos enteros", () => {
    expect(parseMoney("1,234.56")).toBe(123456);
    expect(parseMoney("$12,000.50")).toBe(1200050);
    expect(parseMoney("2500.25")).toBe(250025);
    expect(parseMoney("12.5")).toBe(1250);
    expect(parseMoney("100")).toBe(10000);
    expect(parseMoney("-0.01")).toBe(-1);
  });

  it("rechaza entradas inválidas", () => {
    expect(() => parseMoney("12.345")).toThrow();
    expect(() => parseMoney("abc")).toThrow();
    expect(() => parseMoney("")).toThrow();
  });

  it("no tiene errores de punto flotante", () => {
    // 0.1 + 0.2 en float = 0.30000000000000004
    expect(sumCents([parseMoney("0.10"), parseMoney("0.20")])).toBe(30);
    expect(parseMoney("12000.50") - parseMoney("2500.25")).toBe(parseMoney("9500.25"));
  });

  it("formatea en es-MX", () => {
    expect(formatMoney(950025)).toBe("$9,500.25");
    expect(centsToInput(950025)).toBe("9500.25");
    expect(centsToInput(-5)).toBe("-0.05");
  });

  it("redondea half-even", () => {
    expect(divRoundHalfEven(25n, 10n)).toBe(2n); // 2.5 → 2
    expect(divRoundHalfEven(35n, 10n)).toBe(4n); // 3.5 → 4
    expect(divRoundHalfEven(-25n, 10n)).toBe(-2n);
    expect(divRoundHalfEven(26n, 10n)).toBe(3n);
    // 2,605.46 × 35% = 911.911 → 911.91
    expect(applyRate(260546, 3500)).toBe(91191);
  });
});

describe("dates", () => {
  it("opera meses y fechas", () => {
    expect(shiftMonth("2026-11", 2)).toBe("2027-01");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(monthBounds("2027-02")).toEqual({ start: "2027-02-01", end: "2027-02-28" });
    expect(formatDate("2026-11-07")).toBe("07/11/2026");
    expect(isISODate("2026-02-30")).toBe(false);
    expect(isISODate("2026-11-06")).toBe(true);
  });
});
