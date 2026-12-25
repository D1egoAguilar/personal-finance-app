import { describe, expect, it } from "vitest";
import { applyMapping, decodeText, detectDelimiter, guessHeaderRow, guessMapping, parseAmount, parseCsv, parseDate, suggestCategory, type CsvMapping } from "@/domain/csv";
import { activeVersion, budgetStatus } from "@/domain/budgets";
import { memDb, catId } from "./helpers";
import { createAccount, listAccounts } from "@/server/services/accounts";
import { createMovement, listMovements } from "@/server/services/transactions";
import { applyBatchMapping, confirmBatch, createBatch, getBatch, movementsCsv } from "@/server/services/imports";
import { monthBudgets, removeBudget, setBudget } from "@/server/services/budgets";
import { createRule } from "@/server/services/plans";

describe("CSV (dominio)", () => {
  it("lee comillas, comas dentro de comillas y delimitador ;", () => {
    expect(parseCsv('a,b,c\n"1,5","dijo ""hola""",x\r\n')).toEqual([["a", "b", "c"], ["1,5", 'dijo "hola"', "x"]]);
    const t = "Fecha;Concepto;Importe\n01/11/2026;OXXO;-45,50\n";
    expect(detectDelimiter(t)).toBe(";");
    expect(parseCsv(t)[1]).toEqual(["01/11/2026", "OXXO", "-45,50"]);
  });

  it("decodifica Windows-1252 cuando no es UTF-8", () => {
    const latin1 = new Uint8Array([0x44, 0x45, 0x50, 0xd3, 0x53, 0x49, 0x54, 0x4f]); // "DEPÓSITO"
    expect(decodeText(latin1)).toBe("DEPÓSITO");
    expect(decodeText(new TextEncoder().encode("﻿AñO"))).toBe("AñO");
  });

  it("importes de bancos", () => {
    expect(parseAmount("$1,234.56")).toBe(123456);
    expect(parseAmount("-1,234.56")).toBe(-123456);
    expect(parseAmount("(98.52)")).toBe(-9852);
    expect(parseAmount("1.234,56", ",")).toBe(123456);
    expect(parseAmount("+ $5.00")).toBe(500);
    expect(parseAmount("2,500.25 CR")).toBe(250025);
    expect(parseAmount("410.00 DB")).toBe(-41000);
    expect(parseAmount("MXN$238.00")).toBe(23800);
    expect(parseAmount("")).toBeNull();
    expect(parseAmount("abc")).toBeNull();
  });

  it("fechas", () => {
    expect(parseDate("08/11/2026", "DD/MM/YYYY")).toBe("2026-11-08");
    expect(parseDate("2026-11-08", "YYYY-MM-DD")).toBe("2026-11-08");
    expect(parseDate("11/08/2026", "MM/DD/YYYY")).toBe("2026-11-08");
    expect(parseDate("08-nov-2026", "DD/MM/YYYY")).toBe("2026-11-08");
    expect(parseDate("01 NOV. 2026", "DD/MM/YYYY")).toBe("2026-11-01");
    expect(parseDate("8/11/26 13:28", "DD/MM/YYYY")).toBe("2026-11-08");
    expect(parseDate("31/02/2026", "DD/MM/YYYY")).toBeNull();
  });

  it("encabezado, mapeo y columnas cargo/abono", () => {
    const grid = parseCsv("Estado de cuenta\nCuenta ••0001\nFecha,Descripción,Cargo,Abono,Saldo\n05/11/2026,DEPOSITO,,12000.50,15000.50\n06/11/2026,PAGO TDC,2500.25,,12500.25\n");
    const h = guessHeaderRow(grid);
    expect(h).toBe(2);
    const g = guessMapping(grid[h]!);
    expect(g).toMatchObject({ dateCol: 0, descCol: 1, amountCol: null, debitCol: 2, creditCol: 3 });
    const rows = applyMapping(grid, { headerRow: h, dateFormat: "DD/MM/YYYY", decimal: ".", positiveIs: "abono", ...g } as CsvMapping);
    expect(rows.map((r) => [r.date, r.amountCents])).toEqual([
      ["2026-11-05", 1200050],
      ["2026-11-06", -250025],
    ]);
  });

  it("sugerencia de categoría: historial primero, luego palabras clave", () => {
    const hist = new Map([["oxxo centro", "Alimentación"]]);
    expect(suggestCategory("OXXO CENTRO", hist)).toBe("Alimentación");
    expect(suggestCategory("PAYPAL *SPOTIFY", new Map())).toBe("Suscripciones");
    expect(suggestCategory("AUTOB METROTAP", new Map())).toBe("Transporte");
    expect(suggestCategory("DESCONOCIDO SA", new Map())).toBeNull();
  });
});

describe("presupuestos (dominio)", () => {
  it("estados", () => {
    expect(budgetStatus(100000, 30000, 80, "2026-11", "2026-11-15").state).toBe("ok"); // esperado 50,000
    expect(budgetStatus(100000, 40000, 80, "2026-11", "2026-11-06").state).toBe("ritmo"); // esperado 20,000
    expect(budgetStatus(100000, 85000, 80, "2026-11", "2026-11-28").state).toBe("alerta");
    expect(budgetStatus(100000, 100000, 80, "2026-11", "2026-11-20").state).toBe("excedido");
    expect(budgetStatus(100000, 10000, 80, "2026-11", "2026-11-02").state).toBe("ok"); // poco gasto: no alarma de ritmo
  });
  it("versión vigente", () => {
    const v = [
      { startMonth: "2026-10", endMonth: "2026-11" },
      { startMonth: "2026-12", endMonth: null },
    ];
    expect(activeVersion(v, "2026-11")).toBe(v[0]);
    expect(activeVersion(v, "2027-03")).toBe(v[1]);
    expect(activeVersion(v, "2026-09")).toBeNull();
  });
});

describe("presupuestos (servicio)", () => {
  it("versiona por mes, suma reembolsos y proyecta recurrentes", () => {
    const { db } = memDb();
    const bank = createAccount(db, { name: "Banco", subtype: "bank" }, { opening: { amountCents: 1000000, date: "2026-10-01" } });
    const subs = catId(db, "Suscripciones");
    setBudget(db, { categoryId: subs, limitCents: 100000, alertPct: 80, fromMonth: "2026-11" });
    setBudget(db, { categoryId: subs, limitCents: 120000, alertPct: 90, fromMonth: "2027-01" });
    createMovement(db, { type: "suscripcion", accountId: bank, categoryId: subs, amountCents: 20000 }, { date: "2026-11-15", description: "Spotify" });
    createMovement(db, { type: "reembolso", accountId: bank, categoryId: subs, amountCents: 5000 }, { date: "2026-11-16", description: "Reembolso" });
    createRule(db, { name: "YouTube", kind: "gasto", amountCents: 31900, categoryId: subs, frequency: "mensual", dayOfMonth: 25, startDate: "2026-11-01", certainty: "confirmado" });
    const nov = monthBudgets(db, "2026-11", "2026-11-20").find((r) => r.categoryId === subs)!;
    expect(nov).toMatchObject({ spentCents: 15000, committedCents: 31900, budget: { limitCents: 100000 } });
    expect(monthBudgets(db, "2027-02", "2026-11-20").find((r) => r.categoryId === subs)!.budget!.limitCents).toBe(120000);
    removeBudget(db, subs, "2027-01");
    expect(monthBudgets(db, "2027-02", "2026-11-20").find((r) => r.categoryId === subs)?.budget ?? null).toBeNull();
    expect(monthBudgets(db, "2026-12", "2026-11-20").find((r) => r.categoryId === subs)!.budget!.limitCents).toBe(100000);
    expect(() => setBudget(db, { categoryId: catId(db, "Sueldo"), limitCents: 1, alertPct: 80, fromMonth: "2026-11" })).toThrow();
  });
});

describe("importación CSV (servicio)", () => {
  const CSV = [
    "Movimientos cuenta",
    "Fecha,Descripción,Cargo,Abono",
    "03/11/2026,ANTES DEL SALDO INICIAL,100.00,",
    "06/11/2026,OXXO CENTRO,45.50,",
    "06/11/2026,AUTOB METROTAP,5.00,",
    "06/11/2026,AUTOB METROTAP,5.00,",
    "07/11/2026,PAGO TARJETA,1500.75,",
    "08/11/2026,TRANSFERENCIA RECIBIDA,,500.00",
    "xx/11/2026,FILA ROTA,1.00,",
  ].join("\n");

  function setup() {
    const { db } = memDb();
    const bank = createAccount(db, { name: "Banco", subtype: "bank" }, { opening: { amountCents: 500000, date: "2026-11-04" } });
    const mp = createAccount(db, { name: "Tarjeta", subtype: "credit_card" }, { opening: { amountCents: 300000, date: "2026-11-01" } });
    // Ya registrado a mano: el pago a la tarjeta (debe detectarse como duplicado)
    createMovement(db, { type: "pago_tarjeta", fromAccountId: bank, toAccountId: mp, amountCents: 150075 }, { date: "2026-11-07", description: "Pago tarjeta" });
    return { db, bank, mp };
  }

  it("flujo completo: mapeo, duplicados, revisión y confirmación", () => {
    const { db, bank } = setup();
    const id = createBatch(db, { filename: "banco.csv", accountId: bank, text: CSV });
    const b = getBatch(db, id)!;
    expect(b.mapping).toMatchObject({ headerRow: 1, dateCol: 0, descCol: 1, debitCol: 2, creditCol: 3 });
    applyBatchMapping(db, id, b.mapping);
    const rows = getBatch(db, id)!.rows;
    const by = (d: string) => rows.filter((r) => r.description === d);
    expect(by("ANTES DEL SALDO INICIAL")[0]).toMatchObject({ flag: "anterior_saldo_inicial", decision: "omitir" });
    expect(by("PAGO TARJETA")[0]).toMatchObject({ flag: "duplicado", decision: "omitir" });
    expect(by("AUTOB METROTAP")[1]).toMatchObject({ flag: "repetido_en_archivo", decision: "importar" });
    expect(by("FILA ROTA")[0]).toMatchObject({ flag: "error", decision: "omitir" });
    expect(by("OXXO CENTRO")[0]).toMatchObject({ kind: "gasto", decision: "importar" });
    expect(by("AUTOB METROTAP")[0]!.categoryId).toBe(catId(db, "Transporte"));
    expect(by("TRANSFERENCIA RECIBIDA")[0]).toMatchObject({ kind: "ingreso", amountCents: 50000 });

    // El usuario decide: OXXO → Alimentación, la transferencia recibida → Otros ingresos
    const decisions = rows.map((r) => ({
      id: r.id,
      decision: r.decision,
      kind: r.kind ?? "gasto",
      categoryId: r.description === "OXXO CENTRO" ? catId(db, "Alimentación") : r.description === "TRANSFERENCIA RECIBIDA" ? catId(db, "Otros ingresos") : r.categoryId,
      counterAccountId: null,
      description: r.description ?? "",
    }));
    expect(confirmBatch(db, id, decisions)).toEqual({ imported: 4, skipped: 3 });
    const bal = listAccounts(db).find((a) => a.id === bank)!.balanceCents;
    expect(bal).toBe(500000 - 150075 - 4550 - 500 - 500 + 50000);
    expect(listMovements(db, { q: "OXXO" })[0]!.tags).toContain("importado");

    // Re-importar el mismo archivo: todo sale como duplicado u omitido
    const id2 = createBatch(db, { filename: "banco.csv", accountId: bank, text: CSV });
    applyBatchMapping(db, id2, getBatch(db, id2)!.mapping);
    expect(getBatch(db, id2)!.rows.filter((r) => r.decision === "importar")).toHaveLength(0);
    expect(movementsCsv(db)).toContain("OXXO CENTRO");
  });

  it("en una tarjeta, los abonos se omiten por defecto (son pagos ya registrados desde el banco)", () => {
    const { db, mp } = setup();
    const csv = "Fecha,Concepto,Importe\n09/11/2026,AMAZON,250.00\n10/11/2026,PAGO RECIBIDO,-1000.00\n";
    const id = createBatch(db, { filename: "mp.csv", accountId: mp, text: csv });
    const b = getBatch(db, id)!;
    expect(b.mapping.positiveIs).toBe("cargo");
    applyBatchMapping(db, id, b.mapping);
    const rows = getBatch(db, id)!.rows;
    expect(rows[0]).toMatchObject({ amountCents: -25000, kind: "gasto", decision: "importar" });
    expect(rows[1]).toMatchObject({ amountCents: 100000, kind: "entre_cuentas", decision: "omitir" });
    expect(() =>
      confirmBatch(db, id, [{ id: rows[0]!.id, decision: "importar", kind: "gasto", categoryId: null, counterAccountId: null, description: "AMAZON" }]),
    ).toThrow(/Fila 1: elige categoría/);
  });
});
