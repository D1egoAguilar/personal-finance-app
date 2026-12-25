import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { memDb, catId } from "./helpers";
import { auditLog, debts, postings, transactions } from "@/server/db/schema";
import { addSnapshot, adjustToSnapshot, createAccount, deleteSnapshot, getAccountDetail, listAccounts, setDebtStatus } from "@/server/services/accounts";
import { createMovement, deleteMovement, getMovementForEdit, listMovements, updateMovement } from "@/server/services/transactions";
import { getDashboard } from "@/server/services/dashboard";
import { removeCategory } from "@/server/services/categories";
import { systemCategoryId } from "@/server/services/base-data";
import { seedDemo } from "@/server/seed/demo-data";

function setup() {
  const h = memDb();
  const db = h.db;
  const bank = createAccount(db, { name: "Banco", subtype: "bank" }, { opening: { amountCents: 1000000, date: "2026-10-01" } });
  const card = createAccount(db, { name: "Tarjeta", subtype: "credit_card", last4: "1234" }, { opening: { amountCents: 0, date: "2026-10-01" } });
  return { h, db, bank, card };
}

const bal = (db: ReturnType<typeof memDb>["db"], id: string) => listAccounts(db).find((a) => a.id === id)!.balanceCents;

describe("servicios contables (SQLite en memoria)", () => {
  it("compra con tarjeta + pago de la tarjeta = un solo gasto", () => {
    const { db, bank, card } = setup();
    createMovement(db, { type: "compra", accountId: card, categoryId: catId(db, "Tecnología"), amountCents: 300000 }, { date: "2026-11-02", description: "Teclado" });
    createMovement(db, { type: "pago_tarjeta", fromAccountId: bank, toAccountId: card, amountCents: 300000 }, { date: "2026-11-20", description: "Pago tarjeta" });

    const d = getDashboard(db, "2026-11-25");
    expect(d.current.expenseCents).toBe(300000); // no 600000
    expect(d.current.incomeCents).toBe(0);
    expect(bal(db, card)).toBe(0);
    expect(bal(db, bank)).toBe(700000);
  });

  it("cuentas por cobrar: reembolso de un amigo reduce el gasto; su pago no es ingreso", () => {
    const { db, card } = setup();
    const cash = createAccount(db, { name: "Efectivo", subtype: "cash" });
    const friend = createAccount(db, { name: "Por cobrar · Reembolso", subtype: "receivable", isLiquid: true });
    const subs = catId(db, "Suscripciones");
    createMovement(db, { type: "suscripcion", accountId: card, categoryId: subs, amountCents: 20000 }, { date: "2026-11-15", description: "Streaming" });
    createMovement(db, { type: "reembolso", accountId: friend, categoryId: subs, amountCents: 5000 }, { date: "2026-11-15", description: "Parte del amigo" });
    let d = getDashboard(db, "2026-11-20");
    expect(d.current.expenseCents).toBe(20000 - 5000);
    expect(d.summary.receivablesCents).toBe(5000);
    expect(d.summary.liquidCents).toBe(1000000); // lo que te deben no es disponible (aunque se pida líquido)
    createMovement(db, { type: "transferencia", fromAccountId: friend, toAccountId: cash, amountCents: 5000 }, { date: "2026-11-18", description: "Me pagó" });
    d = getDashboard(db, "2026-11-20");
    expect(d.current.incomeCents).toBe(0);
    expect(d.summary.receivablesCents).toBe(0);
    expect(d.summary.liquidCents).toBe(1000000 + 5000);
  });

  it("transferencias no son ingresos ni gastos", () => {
    const { db, bank } = setup();
    const cash = createAccount(db, { name: "Efectivo", subtype: "cash" });
    createMovement(db, { type: "transferencia", fromAccountId: bank, toAccountId: cash, amountCents: 50000 }, { date: "2026-11-03", description: "Cajero" });
    const d = getDashboard(db, "2026-11-25");
    expect(d.current.incomeCents).toBe(0);
    expect(d.current.expenseCents).toBe(0);
    expect(d.summary.liquidCents).toBe(1000000);
  });

  it("reembolso reduce el gasto, no es ingreso", () => {
    const { db, card } = setup();
    const tech = catId(db, "Tecnología");
    createMovement(db, { type: "compra", accountId: card, categoryId: tech, amountCents: 100000 }, { date: "2026-11-02", description: "Mouse" });
    createMovement(db, { type: "reembolso", accountId: card, categoryId: tech, amountCents: 100000 }, { date: "2026-11-05", description: "Devolución mouse" });
    const d = getDashboard(db, "2026-11-25");
    expect(d.current.expenseCents).toBe(0);
    expect(d.current.incomeCents).toBe(0);
  });

  it("editar regenera postings y queda en el historial; borrar es lógico", () => {
    const { db, bank } = setup();
    const food = catId(db, "Alimentación");
    const id = createMovement(db, { type: "gasto", accountId: bank, categoryId: food, amountCents: 10000 }, { date: "2026-11-02", description: "Tacos", tags: ["Comida", "comida"] });
    updateMovement(db, id, { type: "gasto", accountId: bank, categoryId: food, amountCents: 12550 }, { date: "2026-11-02", description: "Tacos al pastor", tags: ["comida"] });
    expect(bal(db, bank)).toBe(1000000 - 12550);
    const edit = getMovementForEdit(db, id)!;
    expect(edit.input).toMatchObject({ amountCents: 12550 });
    expect(edit.tags).toEqual(["comida"]);
    expect(db.select().from(postings).where(eq(postings.transactionId, id)).all()).toHaveLength(2);

    deleteMovement(db, id, "capturado por error");
    expect(bal(db, bank)).toBe(1000000);
    expect(db.select().from(transactions).where(eq(transactions.id, id)).get()!.deletedAt).not.toBeNull();
    const actions = db.select().from(auditLog).where(eq(auditLog.entityId, id)).all().map((a) => a.action);
    expect(actions).toEqual(["create", "update", "delete"]);
  });

  it("búsqueda y filtros", () => {
    const { db, bank, card } = setup();
    createMovement(db, { type: "gasto", accountId: bank, categoryId: catId(db, "Alimentación"), amountCents: 100 }, { date: "2026-11-02", description: "Café" });
    createMovement(db, { type: "compra", accountId: card, categoryId: catId(db, "Tecnología"), amountCents: 100 }, { date: "2026-10-15", description: "Cable USB" });
    expect(listMovements(db, { q: "café" }).map((m) => m.description)).toEqual(["Café"]);
    expect(listMovements(db, { accountId: card }).map((m) => m.description)).toEqual(["Cable USB"]);
    expect(listMovements(db, { month: "2026-11", type: "gasto" })).toHaveLength(1);
  });

  it("la base rechaza números de cuenta completos y postings inválidos", () => {
    const { h, db } = setup();
    expect(() => createAccount(db, { name: "X", subtype: "bank", last4: "123456789" })).toThrow();
    expect(() => h.sqlite.prepare("INSERT INTO accounts (id,name,kind,subtype,last4,is_liquid,is_system,currency,created_at,updated_at) VALUES ('z','X','asset','bank','12345',0,0,'MXN','','')").run()).toThrow();
  });

  it("conciliación y ajuste explícito", () => {
    const { db, bank } = setup();
    const snapId = addSnapshot(db, { accountId: bank, asOf: "2026-11-01", balanceCents: 990000, certainty: "confirmado" });
    let det = getAccountDetail(db, bank)!;
    expect(det.snapshots[0]!.reconciliation).toMatchObject({ status: "diferencia", differenceCents: -10000 });
    adjustToSnapshot(db, snapId);
    det = getAccountDetail(db, bank)!;
    expect(det.snapshots[0]!.reconciliation.status).toBe("ok");
    expect(getDashboard(db, "2026-11-25").current.expenseCents).toBe(0); // el ajuste no es gasto
  });

  it("tarjeta con MSI: muestra el total con subcuentas y borrar un saldo mal registrado revierte su ajuste", () => {
    const { db } = setup();
    const card = createAccount(db, { name: "Tarjeta A", subtype: "credit_card" }, { opening: { amountCents: 1200000, date: "2026-11-08" } });
    const msi = createAccount(db, { name: "Tarjeta A MSI", subtype: "financing_plan", parentAccountId: card }, { opening: { amountCents: 400000, date: "2026-11-08" } });
    void msi;
    // Error típico: registrar el saldo TOTAL del estado de cuenta en la cuenta del saldo regular.
    const snapId = addSnapshot(db, { accountId: card, asOf: "2026-11-08", balanceCents: 1600000, certainty: "confirmado" });
    let det = getAccountDetail(db, card)!;
    expect(det.childrenBalanceCents).toBe(400000);
    expect(det.snapshots[0]!.childrenAtCents).toBe(400000);
    expect(det.snapshots[0]!.balanceCents - det.snapshots[0]!.reconciliation.ledgerCents - det.snapshots[0]!.childrenAtCents!).toBe(0);
    adjustToSnapshot(db, snapId);
    expect(getAccountDetail(db, card)!.balanceCents).toBe(1600000); // MSI contado dos veces
    deleteSnapshot(db, snapId);
    det = getAccountDetail(db, card)!;
    expect(det.balanceCents).toBe(1200000);
    expect(det.snapshots).toHaveLength(0);
  });

  it("el estado de una deuda solo cambia por acción explícita", () => {
    const { db, bank } = setup();
    const loan = createAccount(db, { name: "Préstamo", subtype: "loan" });
    expect(db.select().from(debts).where(eq(debts.accountId, loan)).get()!.status).toBe("pendiente_confirmacion");
    setDebtStatus(db, loan, "liquidada", { note: "Confirmado en la app" });
    expect(db.select().from(debts).where(eq(debts.accountId, loan)).get()!.status).toBe("liquidada");
    void bank;
  });

  it("pago con interés: solo el interés cuenta como gasto", () => {
    const { db, bank, card } = setup();
    createMovement(db, { type: "compra", accountId: card, categoryId: catId(db, "Tecnología"), amountCents: 100000 }, { date: "2026-10-05", description: "Algo" });
    createMovement(
      db,
      { type: "pago_tarjeta", fromAccountId: bank, toAccountId: card, amountCents: 50000, interestCents: 2000, interestCategoryId: systemCategoryId(db, "interest_fees") },
      { date: "2026-11-05", description: "Pago" },
    );
    expect(getDashboard(db, "2026-11-25").current.expenseCents).toBe(2000);
    expect(bal(db, card)).toBe(100000 - 48000);
  });

  it("categoría con movimientos se archiva, sin movimientos se elimina", () => {
    const { db, bank } = setup();
    const food = catId(db, "Alimentación");
    createMovement(db, { type: "gasto", accountId: bank, categoryId: food, amountCents: 100 }, { date: "2026-11-02", description: "x" });
    expect(removeCategory(db, food)).toBe("archived");
    expect(removeCategory(db, catId(db, "Mascotas"))).toBe("deleted");
  });
});

describe("datos de demostración", () => {
  it("los datos demo cuadran", () => {
    const { db } = memDb();
    seedDemo(db, "2026-11");
    const d = getDashboard(db, "2026-11-20");
    expect(d.current.incomeCents).toBe(1500000);
    const total = db.select().from(postings).all().reduce((s, p) => s + p.amountCents, 0);
    expect(total).toBe(0); // todo el libro mayor cuadra
  });
});
