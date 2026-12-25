/**
 * Dinero como centavos enteros. Nunca se usa float para guardar ni para sumar.
 * Las tasas se expresan en puntos base (3500 = 35.00%).
 */
export type Cents = number;

export class MoneyError extends Error {}

export function assertCents(value: number, label = "importe"): asserts value is Cents {
  if (!Number.isSafeInteger(value)) {
    throw new MoneyError(`El ${label} debe ser un número entero de centavos (recibido: ${value}).`);
  }
}

/**
 * Convierte texto capturado por el usuario a centavos.
 * Acepta "1234", "1,234.56", "$1,234.5", " -12.30 ". Rechaza más de 2 decimales.
 */
export function parseMoney(input: string): Cents {
  const cleaned = input.trim().replace(/[\s$]/g, "").replace(/,/g, "");
  if (!/^-?\d+(\.\d{1,2})?$/.test(cleaned)) {
    throw new MoneyError(`"${input}" no es un importe válido (usa hasta 2 decimales, ej. 1,234.56).`);
  }
  const negative = cleaned.startsWith("-");
  const [intPart, fracPart = ""] = cleaned.replace("-", "").split(".");
  const cents = Number(intPart) * 100 + Number(fracPart.padEnd(2, "0"));
  if (!Number.isSafeInteger(cents)) throw new MoneyError("Importe demasiado grande.");
  return negative ? -cents : cents;
}

const mxn = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" });

/** Solo para mostrar. La división ocurre al final y Intl redondea a 2 decimales. */
export function formatMoney(cents: Cents): string {
  return mxn.format(cents / 100);
}

export function formatMoneySigned(cents: Cents): string {
  return (cents > 0 ? "+" : "") + formatMoney(cents);
}

/** Valor para un <input>: "1234.56". */
export function centsToInput(cents: Cents): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

export function sumCents(values: readonly Cents[]): Cents {
  let total = 0;
  for (const v of values) {
    assertCents(v);
    total += v;
  }
  assertCents(total, "total");
  return total;
}

/** División entera con redondeo bancario (half-even). Es el único punto de redondeo. */
export function divRoundHalfEven(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) throw new MoneyError("División entre cero.");
  if (denominator < 0n) {
    numerator = -numerator;
    denominator = -denominator;
  }
  const q = numerator / denominator;
  const r = numerator % denominator;
  const twice = (r < 0n ? -r : r) * 2n;
  if (twice < denominator) return q;
  const away = numerator < 0n ? q - 1n : q + 1n;
  if (twice > denominator) return away;
  return q % 2n === 0n ? q : away;
}

/** cents × bp / 10000, redondeado half-even. Ej.: interés = applyRate(saldo, 3500). */
export function applyRate(cents: Cents, basisPoints: number): Cents {
  assertCents(cents);
  if (!Number.isInteger(basisPoints)) throw new MoneyError("La tasa debe estar en puntos base enteros.");
  return Number(divRoundHalfEven(BigInt(cents) * BigInt(basisPoints), 10000n));
}

export function formatPercent(ratio: number | null, digits = 1): string {
  if (ratio === null || !Number.isFinite(ratio)) return "—";
  return new Intl.NumberFormat("es-MX", { style: "percent", maximumFractionDigits: digits }).format(ratio);
}
