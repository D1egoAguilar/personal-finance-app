/**
 * Datos FICTICIOS para explorar la app. Solo se escriben en data/demo.db.
 * Ningún nombre, saldo ni movimiento corresponde a datos reales.
 */
import { eq } from "drizzle-orm";
import { categories, creditCardTerms, installmentPlans, recurringRules, sources } from "../db/schema";
import type { DB } from "../db/client";
import { parseMoney } from "@/domain/money";
import { shiftMonth } from "@/domain/dates";
import { createAccountIn } from "../services/accounts";
import { createMovementIn } from "../services/transactions";
import { systemCategoryId } from "../services/base-data";
import { createPending } from "../services/pending";

const $ = parseMoney;

export function seedDemo(db: DB, currentMonth: string): void {
  db.transaction((tx) => {
    if (tx.select().from(sources).where(eq(sources.code, "DEMO")).get()) {
      throw new Error("La base demo ya tiene datos.");
    }
    const demo = tx
      .insert(sources)
      .values({ code: "DEMO", label: "Datos ficticios de demostración", kind: "manual" })
      .returning()
      .get().id;
    const catId = (name: string) => tx.select().from(categories).where(eq(categories.name, name)).get()!.id;

    const start = shiftMonth(currentMonth, -4);
    const banco = createAccountIn(
      tx,
      { name: "Banco Ejemplo", institution: "Banco Demo", subtype: "bank", last4: "0001" },
      { opening: { amountCents: $("8000"), date: `${start}-01`, sourceId: demo } },
    );
    const efectivo = createAccountIn(
      tx,
      { name: "Cartera", subtype: "cash" },
      { opening: { amountCents: $("600"), date: `${start}-01`, sourceId: demo } },
    );
    const fondo = createAccountIn(tx, { name: "Fondo de emergencia (demo)", subtype: "savings", isLiquid: false });
    const tarjeta = createAccountIn(
      tx,
      { name: "Tarjeta Demo", institution: "Banco Demo", subtype: "credit_card", last4: "0002" },
      { opening: { amountCents: $("4200"), date: `${start}-01`, sourceId: demo }, annualRateBp: 4500 },
    );
    createAccountIn(tx, { name: "Préstamo Demo (sin confirmar)", institution: "Financiera Demo", subtype: "loan" });
    tx.insert(creditCardTerms)
      .values({ accountId: tarjeta, statementDay: 3, dueDay: 23, certainty: "reportado", effectiveFrom: `${start}-01`, sourceId: demo })
      .run();
    const otra = createAccountIn(
      tx,
      { name: "Tarjeta Demo 2", institution: "Banco Demo", subtype: "credit_card", last4: "0003" },
      { opening: { amountCents: $("950"), date: `${start}-01`, sourceId: demo } },
    );
    tx.insert(creditCardTerms)
      .values({ accountId: otra, statementDay: 20, dueDay: 10, certainty: "reportado", effectiveFrom: `${start}-01`, sourceId: demo })
      .run();

    tx.insert(installmentPlans)
      .values({
        accountId: tarjeta,
        billingAccountId: tarjeta,
        kind: "msi",
        description: "Audífonos a 6 MSI (demo)",
        months: 6,
        installmentCents: $("500"),
        billedCount: 2,
        remainingCents: $("2000"),
        asOf: `${shiftMonth(currentMonth, -1)}-03`,
        certainty: "confirmado",
        sourceId: demo,
      })
      .run();
    tx.insert(recurringRules)
      .values([
        { name: "Sueldo (demo)", kind: "ingreso", amountCents: $("15000"), accountId: banco, frequency: "mensual", dayOfMonth: 1, startDate: `${start}-01`, certainty: "confirmado", sourceId: demo },
        { name: "Renta (demo)", kind: "gasto", amountCents: $("4500"), accountId: banco, frequency: "mensual", dayOfMonth: 3, startDate: `${start}-01`, certainty: "confirmado", sourceId: demo },
      ])
      .run();

    const sueldo = systemCategoryId(tx, "salary");
    const interes = systemCategoryId(tx, "interest_fees");
    for (let i = 0; i < 5; i++) {
      const m = shiftMonth(start, i);
      const meta = (day: number, description: string) => ({ date: `${m}-${String(day).padStart(2, "0")}`, description, sourceId: demo });
      createMovementIn(tx, { type: "ingreso", accountId: banco, categoryId: sueldo, amountCents: $("15000") }, meta(1, "Sueldo (demo)"));
      createMovementIn(tx, { type: "gasto", accountId: banco, categoryId: catId("Vivienda"), amountCents: $("4500") }, meta(3, "Renta (demo)"));
      createMovementIn(tx, { type: "gasto", accountId: efectivo, categoryId: catId("Alimentación"), amountCents: $(String(1800 + i * 150)) }, meta(8, "Súper (demo)"));
      createMovementIn(tx, { type: "compra", accountId: tarjeta, categoryId: catId("Tecnología"), amountCents: $(String(600 + i * 220)) }, meta(12, "Accesorio (demo)"));
      createMovementIn(tx, { type: "suscripcion", accountId: tarjeta, categoryId: catId("Suscripciones"), amountCents: $("199") }, { ...meta(15, "Streaming (demo)"), isRecurring: true });
      createMovementIn(tx, { type: "gasto", accountId: banco, categoryId: catId("Transporte"), amountCents: $(String(900 + (i % 2) * 300)) }, meta(18, "Transporte (demo)"));
      createMovementIn(tx, { type: "transferencia", fromAccountId: banco, toAccountId: efectivo, amountCents: $("2000") }, meta(5, "Retiro de cajero (demo)"));
      createMovementIn(tx, { type: "transferencia", fromAccountId: banco, toAccountId: fondo, amountCents: $("1500") }, meta(10, "Aportación al fondo (demo)"));
      createMovementIn(
        tx,
        { type: "pago_tarjeta", fromAccountId: banco, toAccountId: tarjeta, amountCents: $("1500"), interestCents: i === 0 ? $("120") : 0, interestCategoryId: interes },
        meta(20, "Pago Tarjeta Demo"),
      );
    }
    createPending(tx, { question: "Ejemplo de pendiente: confirmar el saldo del Préstamo Demo", sourceId: demo });
  });
}
