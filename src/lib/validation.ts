/** Esquemas Zod compartidos entre formularios y Server Actions. */
import { z } from "zod";
import { isISODate } from "@/domain/dates";
import { parseMoney } from "@/domain/money";
import { USER_TX_TYPES, type MovementInput } from "@/domain/ledger";
import { ACCOUNT_SUBTYPES } from "@/server/db/schema";

const optText = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v : null));

export const isoDate = z.string().trim().refine(isISODate, "Fecha inválida.");

/** Importe capturado como texto → centavos. */
export const money = (opts: { allowZero?: boolean; allowNegative?: boolean } = {}) =>
  z
    .string()
    .trim()
    .min(1, "Captura un importe.")
    .transform((v, ctx) => {
      try {
        const c = parseMoney(v);
        if (!opts.allowNegative && c < 0) {
          ctx.addIssue({ code: "custom", message: "El importe no puede ser negativo." });
          return z.NEVER;
        }
        if (!opts.allowZero && c === 0) {
          ctx.addIssue({ code: "custom", message: "El importe debe ser mayor a 0." });
          return z.NEVER;
        }
        return c;
      } catch (e) {
        ctx.addIssue({ code: "custom", message: (e as Error).message });
        return z.NEVER;
      }
    });

const optMoney = z
  .string()
  .trim()
  .optional()
  .transform((v, ctx) => {
    if (!v) return 0;
    try {
      const c = parseMoney(v);
      if (c < 0) throw new Error("El importe no puede ser negativo.");
      return c;
    } catch (e) {
      ctx.addIssue({ code: "custom", message: (e as Error).message });
      return z.NEVER;
    }
  });

export const movementForm = z.object({
  type: z.enum(USER_TX_TYPES as [string, ...string[]]),
  date: isoDate,
  description: z.string().trim().min(1, "La descripción es obligatoria.").max(200),
  amount: money(),
  accountId: optText,
  categoryId: optText,
  fromAccountId: optText,
  toAccountId: optText,
  interest: optMoney,
  interestCategoryId: optText,
  paymentMethod: optText,
  notes: z.string().trim().max(2000).optional().transform((v) => v || null),
  tags: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(",").map((t) => t.trim()).filter(Boolean) : [])),
  isRecurring: z.string().optional().transform((v) => v === "on"),
  certainty: z.enum(["confirmado", "pendiente"]).default("confirmado"),
  tripId: optText,
});

export type MovementForm = z.infer<typeof movementForm>;

export function toMovementInput(f: MovementForm): MovementInput {
  const req = (v: string | null, label: string) => {
    if (!v) throw new Error(`Selecciona ${label}.`);
    return v;
  };
  switch (f.type) {
    case "ingreso":
    case "reembolso":
    case "gasto":
    case "compra":
    case "suscripcion":
    case "cargo_financiero":
      return {
        type: f.type,
        accountId: req(f.accountId, "la cuenta"),
        categoryId: req(f.categoryId, "la categoría"),
        amountCents: f.amount,
      } as MovementInput;
    case "transferencia":
      return { type: "transferencia", fromAccountId: req(f.fromAccountId, "la cuenta de origen"), toAccountId: req(f.toAccountId, "la cuenta de destino"), amountCents: f.amount };
    case "pago_tarjeta":
    case "pago_prestamo":
      return {
        type: f.type,
        fromAccountId: req(f.fromAccountId, "la cuenta de origen"),
        toAccountId: req(f.toAccountId, "la deuda a pagar"),
        amountCents: f.amount,
        ...(f.interest > 0 ? { interestCents: f.interest, interestCategoryId: req(f.interestCategoryId, "la categoría del interés") } : {}),
      };
    default:
      throw new Error("Tipo de movimiento no soportado.");
  }
}

export const accountForm = z.object({
  name: z.string().trim().min(1, "El nombre es obligatorio.").max(80),
  institution: optText,
  subtype: z.enum(ACCOUNT_SUBTYPES.filter((s) => s !== "system") as [Exclude<(typeof ACCOUNT_SUBTYPES)[number], "system">, ...Exclude<(typeof ACCOUNT_SUBTYPES)[number], "system">[]]),
  last4: z
    .string()
    .trim()
    .optional()
    .transform((v) => v || null)
    .refine((v) => v === null || /^\d{4}$/.test(v), "Solo los últimos 4 dígitos (4 números)."),
  isLiquid: z.string().optional().transform((v) => v === "on"),
  parentAccountId: optText,
  notes: optText,
  openingAmount: z.string().trim().optional(),
  openingDate: z.string().trim().optional(),
  openingCertainty: z.enum(["confirmado", "pendiente"]).default("confirmado"),
});

export const snapshotForm = z.object({
  accountId: z.string().min(1),
  asOf: isoDate,
  balance: money({ allowZero: true, allowNegative: true }),
  certainty: z.enum(["confirmado", "reportado", "historico"]),
  note: optText,
});

export const categoryForm = z.object({
  name: z.string().trim().min(1, "El nombre es obligatorio.").max(60),
  kind: z.enum(["income", "expense"]),
  color: z
    .string()
    .trim()
    .optional()
    .transform((v) => v || null),
  excludeFromAverages: z.string().optional().transform((v) => v === "on"),
});

export const resolveForm = z.object({
  id: z.string().min(1),
  status: z.enum(["resuelto", "descartado", "abierto"]),
  resolution: z.string().trim().max(2000).default(""),
});

const dayOfMonth = (label: string) =>
  z.coerce
    .number({ message: `${label}: escribe un número de día.` })
    .int(`${label}: debe ser un día entero.`)
    .min(1, `${label}: entre 1 y 31.`)
    .max(31, `${label}: entre 1 y 31.`);

export const cardTermsForm = z.object({
  accountId: z.string().min(1),
  statementDay: dayOfMonth("Día de corte"),
  dueDay: dayOfMonth("Día límite de pago"),
  certainty: z.enum(["confirmado", "reportado"]),
  note: optText,
});

export const markCycleForm = z.object({
  accountId: z.string().min(1),
  closingDate: isoDate,
  dueDate: isoDate,
  status: z.enum(["pendiente", "pagado", "pago_minimo", "no_pagado", "sin_saldo"]),
  note: optText,
});

const intField = (label: string, min: number, max?: number) =>
  z.coerce
    .number({ message: `${label}: escribe un número.` })
    .int(`${label}: debe ser entero.`)
    .min(min, `${label}: mínimo ${min}.`)
    .max(max ?? Number.MAX_SAFE_INTEGER, `${label}: máximo ${max}.`);

const optDay = z
  .string()
  .trim()
  .optional()
  .transform((v, ctx) => {
    if (!v) return null;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1 || n > 31) {
      ctx.addIssue({ code: "custom", message: "El día debe estar entre 1 y 31." });
      return z.NEVER;
    }
    return n;
  });

export const planForm = z.object({
  accountId: z.string().min(1, "Selecciona la deuda donde vive el saldo."),
  billingAccountId: optText,
  kind: z.enum(["msi", "financiamiento", "prestamo"]),
  description: z.string().trim().min(1, "La descripción es obligatoria.").max(120),
  purchaseDate: optText,
  months: intField("Meses", 1, 120),
  installment: money(),
  billedCount: intField("Cuotas ya facturadas", 0, 120),
  remaining: money({ allowZero: true }),
  asOf: isoDate,
  ratePct: z
    .string()
    .trim()
    .optional()
    .transform((v, ctx) => {
      if (!v) return 0;
      const n = Number(v.replace(",", "."));
      if (!Number.isFinite(n) || n < 0 || n > 1000) {
        ctx.addIssue({ code: "custom", message: "Tasa inválida." });
        return z.NEVER;
      }
      return Math.round(n * 100);
    }),
  dueDay: optDay,
  certainty: z.enum(["confirmado", "reportado"]),
  notes: optText,
});

export const ruleForm = z.object({
  name: z.string().trim().min(1, "El nombre es obligatorio.").max(80),
  kind: z.enum(["ingreso", "gasto"]),
  amount: money(),
  accountId: optText,
  categoryId: optText,
  frequency: z.enum(["semanal", "quincenal", "mensual", "bimestral", "anual"]),
  dayOfMonth: optDay,
  weekendAdjust: z.enum(["ninguno", "anterior", "siguiente"]).default("ninguno"),
  startDate: isoDate,
  endDate: optText,
  certainty: z.enum(["confirmado", "estimado"]),
  notes: optText,
});

export const debtStatusForm = z.object({
  accountId: z.string().min(1),
  status: z.enum(["activa", "liquidada", "pendiente_confirmacion"]),
  date: isoDate,
  sourceLabel: optText,
  note: optText,
});
