/**
 * Datos estructurales mínimos (idempotente): usuario, cuentas de sistema y categorías por defecto.
 * NO contiene datos financieros: los ficticios están en seed/demo-data.ts.
 */
import { eq } from "drizzle-orm";
import { accounts, categories, users } from "../db/schema";
import type { DB, Exec } from "../db/client";

export const SYSTEM_ACCOUNTS = {
  opening_balances: "Saldos iniciales",
  reconciliation_adjustments: "Ajustes de conciliación",
} as const;
export type SystemAccountKey = keyof typeof SYSTEM_ACCOUNTS;

export const SYSTEM_CATEGORIES = {
  interest_fees: { name: "Intereses y comisiones", kind: "expense", color: "#ef4444" },
  salary: { name: "Sueldo", kind: "income", color: "#10b981" },
  employer_contribution: { name: "Aportación patronal (caja)", kind: "income", color: "#14b8a6", nonLiquid: true },
  savings_yield: { name: "Rendimientos", kind: "income", color: "#06b6d4", nonLiquid: true },
} as const;

/**
 * "Deudas" y "Ahorro" no son categorías de gasto a propósito: pagar una deuda o apartar
 * ahorro son transferencias/pagos (no cambian el gasto).
 */
const DEFAULT_EXPENSE = [
  ["Vivienda", "#6366f1"],
  ["Alimentación", "#f59e0b"],
  ["Transporte", "#3b82f6"],
  ["Mascotas", "#a855f7"],
  ["Servicios", "#0ea5e9"],
  ["Suscripciones", "#ec4899"],
  ["Entretenimiento", "#f97316"],
  ["Tecnología", "#8b5cf6"],
  ["Compras personales", "#d946ef"],
  ["Educación", "#22c55e"],
  ["Salud", "#14b8a6"],
  ["Viajes", "#06b6d4"],
  ["Otros gastos", "#94a3b8"],
] as const;
const DEFAULT_INCOME = [["Otros ingresos", "#84cc16"]] as const;

export function ensureBaseData(db: DB): void {
  db.transaction((tx) => {
    if (!tx.select({ id: users.id }).from(users).get()) {
      tx.insert(users).values({ name: "Usuario" }).run();
    }
    for (const [key, name] of Object.entries(SYSTEM_ACCOUNTS)) {
      if (!tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.systemKey, key)).get()) {
        tx.insert(accounts).values({ name, kind: "equity", subtype: "system", isSystem: true, systemKey: key }).run();
      }
    }
    const hadCategories = !!tx.select({ id: categories.id }).from(categories).get();
    for (const [key, c] of Object.entries(SYSTEM_CATEGORIES)) {
      if (!tx.select({ id: categories.id }).from(categories).where(eq(categories.systemKey, key)).get()) {
        tx.insert(categories)
          .values({
            name: c.name,
            kind: c.kind,
            color: c.color,
            isSystem: true,
            systemKey: key,
            excludeFromAverages: "nonLiquid" in c ? c.nonLiquid : false,
          })
          .run();
      }
    }
    // Las categorías editables por defecto solo se crean la primera vez (respeta si el usuario las borra).
    if (!hadCategories) {
      for (const [name, color] of DEFAULT_EXPENSE) tx.insert(categories).values({ name, kind: "expense", color }).run();
      for (const [name, color] of DEFAULT_INCOME) tx.insert(categories).values({ name, kind: "income", color }).run();
    }
  });
}

export function systemAccountId(ex: Exec, key: SystemAccountKey): string {
  const row = ex.select({ id: accounts.id }).from(accounts).where(eq(accounts.systemKey, key)).get();
  if (!row) throw new Error(`Falta la cuenta de sistema ${key}. ¿Se ejecutó ensureBaseData?`);
  return row.id;
}

export function systemCategoryId(ex: Exec, key: keyof typeof SYSTEM_CATEGORIES): string {
  const row = ex.select({ id: categories.id }).from(categories).where(eq(categories.systemKey, key)).get();
  if (!row) throw new Error(`Falta la categoría de sistema ${key}.`);
  return row.id;
}
