/**
 * Libro mayor de partida doble.
 *
 * Convención de signo (débito positivo):
 *  - Activo:   saldo = Σ postings
 *  - Pasivo:   deuda = −Σ postings   (un posting negativo AUMENTA la deuda)
 *  - Capital (equity de sistema): −Σ postings
 *  - Categoría de gasto: posting positivo. Categoría de ingreso: posting negativo.
 *
 * Todo movimiento suma exactamente 0. Ingresos y gastos solo existen cuando hay un
 * posting contra una categoría; transferencias y pagos de deuda no tocan categorías,
 * por eso es imposible contarlos como ingreso o gasto (no hay doble conteo).
 */
import { assertCents, type Cents } from "./money";

export type AccountKind = "asset" | "liability" | "equity";
export type CategoryKind = "income" | "expense";

export const TX_TYPES = [
  "ingreso",
  "gasto",
  "compra",
  "suscripcion",
  "cargo_financiero",
  "reembolso",
  "transferencia",
  "pago_tarjeta",
  "pago_prestamo",
  "saldo_inicial",
  "ajuste",
  "cargo_msi",
] as const;
export type TxType = (typeof TX_TYPES)[number];

export const TX_TYPE_LABELS: Record<TxType, string> = {
  ingreso: "Ingreso",
  gasto: "Gasto",
  compra: "Compra",
  suscripcion: "Suscripción",
  cargo_financiero: "Interés / comisión",
  reembolso: "Reembolso",
  transferencia: "Transferencia",
  pago_tarjeta: "Pago de tarjeta",
  pago_prestamo: "Pago de préstamo",
  saldo_inicial: "Saldo inicial",
  ajuste: "Ajuste de conciliación",
  cargo_msi: "Cuota a meses facturada",
};

/** Tipos que el usuario captura desde el formulario de movimientos. */
export const USER_TX_TYPES = TX_TYPES.filter((t) => t !== "saldo_inicial" && t !== "ajuste" && t !== "cargo_msi");

export type ExpenseLikeType = "gasto" | "compra" | "suscripcion" | "cargo_financiero";
export const EXPENSE_LIKE: readonly TxType[] = ["gasto", "compra", "suscripcion", "cargo_financiero"];

export type MovementInput =
  | { type: "ingreso"; accountId: string; categoryId: string; amountCents: Cents }
  | { type: ExpenseLikeType; accountId: string; categoryId: string; amountCents: Cents }
  | { type: "reembolso"; accountId: string; categoryId: string; amountCents: Cents }
  | { type: "transferencia"; fromAccountId: string; toAccountId: string; amountCents: Cents }
  | {
      type: "pago_tarjeta" | "pago_prestamo";
      fromAccountId: string;
      toAccountId: string;
      /** Total que sale del banco. */
      amountCents: Cents;
      /** Parte del pago que es interés (gasto financiero). El resto reduce la deuda. */
      interestCents?: Cents;
      interestCategoryId?: string;
    }
  | {
      /**
       * El banco factura una cuota: pasa del saldo a meses (planAccountId) al saldo regular (cardAccountId).
       * Ambos son pasivos. No es gasto: la compra ya se reconoció al hacerla.
       */
      type: "cargo_msi";
      planAccountId: string;
      cardAccountId: string;
      amountCents: Cents;
    }
  | {
      type: "saldo_inicial" | "ajuste";
      accountId: string;
      accountKind: AccountKind;
      equityAccountId: string;
      /** En términos naturales: saldo para un activo, deuda para un pasivo. Puede ser negativo en ajustes. */
      naturalAmountCents: Cents;
    };

export interface PostingDraft {
  accountId: string | null;
  categoryId: string | null;
  amountCents: Cents;
  memo?: string | null;
}

export class LedgerError extends Error {}

const acc = (accountId: string, amountCents: Cents, memo?: string): PostingDraft => ({
  accountId,
  categoryId: null,
  amountCents,
  memo: memo ?? null,
});
const cat = (categoryId: string, amountCents: Cents, memo?: string): PostingDraft => ({
  accountId: null,
  categoryId,
  amountCents,
  memo: memo ?? null,
});

function requirePositive(amount: Cents, label = "importe") {
  assertCents(amount, label);
  if (amount <= 0) throw new LedgerError(`El ${label} debe ser mayor a 0.`);
}

/** Signo contable de un saldo natural (activo +, pasivo/capital −). */
export function ledgerSign(kind: AccountKind): 1 | -1 {
  return kind === "asset" ? 1 : -1;
}

/** Convierte la suma de postings de una cuenta a su saldo natural. */
export function naturalBalance(kind: AccountKind, postingSum: Cents): Cents {
  return ledgerSign(kind) * postingSum || 0;
}

export function buildPostings(input: MovementInput): PostingDraft[] {
  switch (input.type) {
    case "ingreso":
      requirePositive(input.amountCents);
      return [acc(input.accountId, input.amountCents), cat(input.categoryId, -input.amountCents)];

    case "gasto":
    case "compra":
    case "suscripcion":
    case "cargo_financiero":
      // Con débito/efectivo el activo baja; con tarjeta el posting negativo aumenta la deuda.
      requirePositive(input.amountCents);
      return [cat(input.categoryId, input.amountCents), acc(input.accountId, -input.amountCents)];

    case "reembolso":
      // Reduce el gasto de la categoría original; no es ingreso.
      requirePositive(input.amountCents);
      return [acc(input.accountId, input.amountCents), cat(input.categoryId, -input.amountCents)];

    case "transferencia":
      requirePositive(input.amountCents);
      if (input.fromAccountId === input.toAccountId) throw new LedgerError("Origen y destino deben ser distintos.");
      return [acc(input.toAccountId, input.amountCents), acc(input.fromAccountId, -input.amountCents)];

    case "pago_tarjeta":
    case "pago_prestamo": {
      requirePositive(input.amountCents);
      if (input.fromAccountId === input.toAccountId) throw new LedgerError("Origen y destino deben ser distintos.");
      const interest = input.interestCents ?? 0;
      assertCents(interest, "interés");
      if (interest < 0) throw new LedgerError("El interés no puede ser negativo.");
      if (interest >= input.amountCents) throw new LedgerError("El interés debe ser menor que el pago total.");
      const postings: PostingDraft[] = [];
      postings.push(acc(input.toAccountId, input.amountCents - interest, "Capital"));
      if (interest > 0) {
        if (!input.interestCategoryId) throw new LedgerError("Falta la categoría del interés.");
        postings.push(cat(input.interestCategoryId, interest, "Interés"));
      }
      postings.push(acc(input.fromAccountId, -input.amountCents));
      return postings;
    }

    case "cargo_msi":
      requirePositive(input.amountCents);
      if (input.planAccountId === input.cardAccountId) throw new LedgerError("La cuota se factura en la misma cuenta: no requiere movimiento.");
      // Deuda a meses baja (+), deuda regular sube (−).
      return [acc(input.planAccountId, input.amountCents), acc(input.cardAccountId, -input.amountCents)];

    case "saldo_inicial":
    case "ajuste": {
      assertCents(input.naturalAmountCents);
      if (input.naturalAmountCents === 0) throw new LedgerError("El importe no puede ser 0.");
      if (input.type === "saldo_inicial" && input.naturalAmountCents < 0 && input.accountKind === "liability") {
        throw new LedgerError("Una deuda inicial no puede ser negativa.");
      }
      const signed = ledgerSign(input.accountKind) * input.naturalAmountCents;
      return [acc(input.accountId, signed), acc(input.equityAccountId, -signed)];
    }
  }
}

export function validatePostings(postings: readonly PostingDraft[]): void {
  if (postings.length < 2) throw new LedgerError("Un movimiento necesita al menos 2 postings.");
  let total = 0;
  for (const p of postings) {
    assertCents(p.amountCents);
    if (p.amountCents === 0) throw new LedgerError("Un posting no puede ser 0.");
    const refs = (p.accountId ? 1 : 0) + (p.categoryId ? 1 : 0);
    if (refs !== 1) throw new LedgerError("Cada posting debe apuntar a una cuenta o a una categoría (solo una).");
    total += p.amountCents;
  }
  if (total !== 0) throw new LedgerError(`El movimiento no cuadra: la suma de postings es ${total}, debe ser 0.`);
}

interface KindLookup {
  account: (id: string) => AccountKind | undefined;
  category: (id: string) => CategoryKind | undefined;
}

/** Reglas de qué tipo de cuenta/categoría acepta cada movimiento. */
export function validateMovementRefs(input: MovementInput, kinds: KindLookup): void {
  const need = (id: string, allowed: AccountKind[], label: string) => {
    const k = kinds.account(id);
    if (!k) throw new LedgerError(`La cuenta de ${label} no existe.`);
    if (!allowed.includes(k)) {
      const names = allowed.map((a) => ({ asset: "activo", liability: "pasivo", equity: "capital" })[a]).join(" o ");
      throw new LedgerError(`La cuenta de ${label} debe ser de tipo ${names}.`);
    }
  };
  const needCat = (id: string, kind: CategoryKind) => {
    const k = kinds.category(id);
    if (!k) throw new LedgerError("La categoría no existe.");
    if (k !== kind) throw new LedgerError(`La categoría debe ser de ${kind === "income" ? "ingreso" : "gasto"}.`);
  };

  switch (input.type) {
    case "ingreso":
      need(input.accountId, ["asset"], "destino");
      needCat(input.categoryId, "income");
      return;
    case "gasto":
    case "compra":
    case "suscripcion":
    case "cargo_financiero":
      need(input.accountId, ["asset", "liability"], "origen");
      needCat(input.categoryId, "expense");
      return;
    case "reembolso":
      need(input.accountId, ["asset", "liability"], "destino");
      needCat(input.categoryId, "expense");
      return;
    case "transferencia":
      need(input.fromAccountId, ["asset"], "origen");
      need(input.toAccountId, ["asset"], "destino");
      return;
    case "pago_tarjeta":
    case "pago_prestamo":
      need(input.fromAccountId, ["asset"], "origen");
      need(input.toAccountId, ["liability"], "la deuda");
      if (input.interestCategoryId) needCat(input.interestCategoryId, "expense");
      return;
    case "cargo_msi":
      need(input.planAccountId, ["liability"], "saldo a meses");
      need(input.cardAccountId, ["liability"], "la tarjeta");
      return;
    case "saldo_inicial":
    case "ajuste":
      need(input.accountId, ["asset", "liability"], "la cuenta");
      need(input.equityAccountId, ["equity"], "capital");
      return;
  }
}

export interface StoredPosting {
  accountId: string | null;
  categoryId: string | null;
  amountCents: Cents;
}

/**
 * Reconstruye el input original a partir de los postings guardados (para editar).
 * Inverso de buildPostings: decode(build(x)) ≡ x.
 */
export function decodeMovement(
  type: TxType,
  postings: readonly StoredPosting[],
  accountKind: (id: string) => AccountKind | undefined,
): MovementInput {
  const accounts = postings.filter((p) => p.accountId);
  const cats = postings.filter((p) => p.categoryId);
  const fail = (): never => {
    throw new LedgerError(`No se pudo reconstruir el movimiento de tipo ${type}.`);
  };
  switch (type) {
    case "ingreso":
    case "reembolso": {
      const a = accounts[0] ?? fail();
      const c = cats[0] ?? fail();
      return { type, accountId: a.accountId!, categoryId: c.categoryId!, amountCents: a.amountCents };
    }
    case "gasto":
    case "compra":
    case "suscripcion":
    case "cargo_financiero": {
      const a = accounts[0] ?? fail();
      const c = cats[0] ?? fail();
      return { type, accountId: a.accountId!, categoryId: c.categoryId!, amountCents: c.amountCents };
    }
    case "transferencia": {
      const to = accounts.find((p) => p.amountCents > 0) ?? fail();
      const from = accounts.find((p) => p.amountCents < 0) ?? fail();
      return { type, fromAccountId: from.accountId!, toAccountId: to.accountId!, amountCents: to.amountCents };
    }
    case "pago_tarjeta":
    case "pago_prestamo": {
      const to = accounts.find((p) => p.amountCents > 0) ?? fail();
      const from = accounts.find((p) => p.amountCents < 0) ?? fail();
      const interest = cats[0];
      return {
        type,
        fromAccountId: from.accountId!,
        toAccountId: to.accountId!,
        amountCents: -from.amountCents,
        ...(interest ? { interestCents: interest.amountCents, interestCategoryId: interest.categoryId! } : {}),
      };
    }
    case "cargo_msi": {
      const plan = accounts.find((p) => p.amountCents > 0) ?? fail();
      const card = accounts.find((p) => p.amountCents < 0) ?? fail();
      return { type, planAccountId: plan.accountId!, cardAccountId: card.accountId!, amountCents: plan.amountCents };
    }
    case "saldo_inicial":
    case "ajuste": {
      const main = accounts.find((p) => accountKind(p.accountId!) !== "equity") ?? fail();
      const eq = accounts.find((p) => accountKind(p.accountId!) === "equity") ?? fail();
      const kind = accountKind(main.accountId!) ?? fail();
      return {
        type,
        accountId: main.accountId!,
        accountKind: kind,
        equityAccountId: eq.accountId!,
        naturalAmountCents: naturalBalance(kind, main.amountCents),
      };
    }
  }
}

/** Importe principal que se muestra en listas (= suma de postings positivos). */
export function movementAmount(postings: readonly StoredPosting[]): Cents {
  return postings.reduce((s, p) => (p.amountCents > 0 ? s + p.amountCents : s), 0);
}
