import { describe, expect, it } from "vitest";
import { accountForm, movementForm, snapshotForm, toMovementInput } from "@/lib/validation";

describe("validación de formularios", () => {
  it("gasto desde el formulario", () => {
    const f = movementForm.parse({ type: "gasto", date: "2026-11-07", description: " Súper ", amount: "1,234.50", accountId: "a", categoryId: "c" });
    expect(f.description).toBe("Súper");
    expect(f.certainty).toBe("confirmado");
    expect(f.tags).toEqual([]);
    expect(toMovementInput(f)).toEqual({ type: "gasto", accountId: "a", categoryId: "c", amountCents: 123450 });
  });

  it("pago de tarjeta con interés y etiquetas", () => {
    const f = movementForm.parse({
      type: "pago_tarjeta",
      date: "2026-11-09",
      description: "Pago tarjeta",
      amount: "1500.75",
      fromAccountId: "bank",
      toAccountId: "mp",
      interest: "120.50",
      interestCategoryId: "int",
      tags: "tarjeta, comisión",
      isRecurring: "on",
    });
    expect(f.isRecurring).toBe(true);
    expect(f.tags).toEqual(["tarjeta", "comisión"]);
    expect(toMovementInput(f)).toEqual({
      type: "pago_tarjeta",
      fromAccountId: "bank",
      toAccountId: "mp",
      amountCents: 150075,
      interestCents: 12050,
      interestCategoryId: "int",
    });
  });

  it("rechaza datos inválidos con mensajes en español", () => {
    expect(movementForm.safeParse({ type: "gasto", date: "2026-13-01", description: "x", amount: "1" }).success).toBe(false);
    const r = movementForm.safeParse({ type: "gasto", date: "2026-11-01", description: "x", amount: "0" });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]!.message).toMatch(/mayor a 0/);
    expect(movementForm.safeParse({ type: "saldo_inicial", date: "2026-11-01", description: "x", amount: "1" }).success).toBe(false);
    const f = movementForm.parse({ type: "transferencia", date: "2026-11-01", description: "x", amount: "1" });
    expect(() => toMovementInput(f)).toThrow(/origen/);
  });

  it("cuentas: solo últimos 4 dígitos", () => {
    expect(accountForm.safeParse({ name: "Tarjeta", subtype: "credit_card", last4: "123456789" }).success).toBe(false);
    expect(accountForm.parse({ name: "Tarjeta", subtype: "credit_card", last4: "9158" }).last4).toBe("9158");
    expect(accountForm.parse({ name: "Banco", subtype: "bank", last4: "" }).last4).toBeNull();
  });

  it("snapshots aceptan saldo 0 y negativo (sobregiro)", () => {
    expect(snapshotForm.parse({ accountId: "a", asOf: "2026-11-06", balance: "0", certainty: "confirmado" }).balance).toBe(0);
    expect(snapshotForm.parse({ accountId: "a", asOf: "2026-11-06", balance: "-10", certainty: "reportado" }).balance).toBe(-1000);
  });
});
