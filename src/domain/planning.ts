/**
 * Metas, ahorro por quincena, costo de financiamiento y evaluador de compras.
 * Todo es proyección: se muestra como tal en la UI y nunca entra al libro mayor.
 */
import { divRoundHalfEven, type Cents } from "./money";
import { addDays, monthBounds, monthOf, shiftMonth } from "./dates";
import { dayInMonth } from "./card-calendar";

// ───────── Metas ─────────

export function goalProgress(accumulated: Cents, target: Cents) {
  const remaining = Math.max(0, target - accumulated);
  return { ratio: target > 0 ? Math.min(1, Math.max(0, accumulated / target)) : 0, remaining, done: accumulated >= target };
}

/** Meses calendario entre hoy y la fecha meta (mínimo 1 si la fecha no ha pasado). */
export function monthsUntil(today: string, target: string): number {
  const [y1, m1] = today.split("-").map(Number) as [number, number];
  const [y2, m2] = target.split("-").map(Number) as [number, number];
  const diff = (y2 - y1) * 12 + (m2 - m1);
  if (target < today) return 0;
  return Math.max(1, diff);
}

/** Aportación mensual necesaria para llegar a la fecha. null si la fecha ya pasó. */
export function requiredMonthly(remaining: Cents, today: string, targetDate: string): Cents | null {
  const n = monthsUntil(today, targetDate);
  if (n === 0) return null;
  return Math.ceil(remaining / n); // hacia arriba: mejor sobrar un centavo que no llegar
}

/** Fecha estimada de cumplimiento con la aportación mensual actual. */
export function estimatedCompletion(remaining: Cents, monthly: Cents | null, today: string): string | null {
  if (remaining <= 0) return today;
  if (!monthly || monthly <= 0) return null;
  const months = Math.ceil(remaining / monthly);
  return dayInMonth(shiftMonth(monthOf(today), months), Number(today.slice(8, 10)));
}

/** Quincenas (días 15 y último de mes) después de hoy y hasta la fecha, inclusive. */
export function quincenasUntil(today: string, until: string): string[] {
  const out: string[] = [];
  for (let m = monthOf(today); m <= monthOf(until); m = shiftMonth(m, 1)) {
    for (const d of [dayInMonth(m, 15), monthBounds(m).end]) if (d > today && d <= until) out.push(d);
  }
  return out;
}

export function perPeriod(remaining: Cents, periods: number): Cents | null {
  if (periods <= 0) return null;
  return Math.ceil(remaining / periods);
}

// ───────── Financiamiento ─────────

export interface AmortizationResult {
  payment: Cents;
  totalPaid: Cents;
  totalInterest: Cents;
  schedule: { n: number; payment: Cents; interest: Cents; principal: Cents; balance: Cents }[];
}

/**
 * Pago fijo mensual (sistema francés). La cuota se calcula con float y se redondea una sola vez;
 * el calendario se lleva en centavos enteros y la última cuota absorbe la diferencia.
 */
export function amortize(principal: Cents, annualRateBp: number, months: number): AmortizationResult {
  if (months < 1) throw new Error("Meses inválidos");
  const r = annualRateBp / 10000 / 12;
  const payment = r === 0 ? Math.ceil(principal / months) : Math.round((principal * r) / (1 - Math.pow(1 + r, -months)));
  let balance = principal;
  const schedule: AmortizationResult["schedule"] = [];
  for (let n = 1; n <= months; n++) {
    const interest = Number(divRoundHalfEven(BigInt(balance) * BigInt(annualRateBp), 120000n));
    let pay = payment;
    let princ = pay - interest;
    if (n === months || princ > balance) {
      princ = balance;
      pay = princ + interest;
    }
    balance -= princ;
    schedule.push({ n, payment: pay, interest, principal: princ, balance });
  }
  const totalPaid = schedule.reduce((s, x) => s + x.payment, 0);
  return { payment, totalPaid, totalInterest: totalPaid - principal, schedule };
}

/** Interés de un mes sobre un saldo revolvente. */
export function monthlyInterest(balance: Cents, annualRateBp: number): Cents {
  return Number(divRoundHalfEven(BigInt(balance) * BigInt(annualRateBp), 120000n));
}

// ───────── Evaluador de compras ─────────

export interface AffordabilityInput {
  priceCents: Cents;
  method: "contado" | "tarjeta" | "msi" | "financiado";
  msiMonths?: number | null;
  annualRateBp?: number | null;
  /** Dinero disponible hoy (bancos + efectivo). */
  liquidCents: Cents;
  /** Lo que tienes que pagar en los próximos 30 días: tarjetas, cuotas, fijos. */
  next30ObligationsCents: Cents;
  /** Colchón que no quieres tocar. */
  reserveCents: Cents;
  /** Ingreso − fijos − cuotas − gasto variable estimado (por mes). */
  monthlySurplusCents: Cents;
  /** Deuda revolvente con interés, de mayor a menor tasa. */
  costlyDebts: { name: string; balanceCents: Cents; annualRateBp: number }[];
  priority: number;
  desiredDate?: string | null;
  today: string;
  emergencyFund?: { accumulated: Cents; target: Cents } | null;
}

export type CanAfford = "si" | "ajustado" | "no";
export type Convenience = "buen_momento" | "considera_esperar" | "mejor_esperar";

export interface AffordabilityResult {
  canAfford: CanAfford;
  convenience: Convenience;
  safeToSpendCents: Cents;
  cashAfterCents: Cents;
  monthlyPaymentCents: Cents | null;
  financingInterestCents: Cents;
  recoveryMonths: number | null;
  /** Hechos, no órdenes. */
  notes: { tone: "pos" | "warn" | "neg" | "info"; text: string }[];
}

const fmt = (c: Cents) => `$${(c / 100).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function evaluatePurchase(i: AffordabilityInput): AffordabilityResult {
  const notes: AffordabilityResult["notes"] = [];
  const safe = i.liquidCents - i.next30ObligationsCents - i.reserveCents;
  let monthlyPayment: Cents | null = null;
  let financingInterest = 0;
  let canAfford: CanAfford;

  if (i.method === "msi" || i.method === "financiado") {
    const months = Math.max(1, i.msiMonths ?? 1);
    const rate = i.method === "msi" ? 0 : (i.annualRateBp ?? 0);
    const a = amortize(i.priceCents, rate, months);
    monthlyPayment = a.payment;
    financingInterest = a.totalInterest;
    canAfford = i.monthlySurplusCents <= 0 ? "no" : a.payment <= i.monthlySurplusCents * 0.5 ? "si" : a.payment <= i.monthlySurplusCents ? "ajustado" : "no";
    notes.push({ tone: "info", text: `Cuota de ${fmt(a.payment)} durante ${months} meses${rate ? `, con ${fmt(a.totalInterest)} de intereses (total ${fmt(a.totalPaid)})` : " sin intereses"}.` });
    if (i.monthlySurplusCents > 0) notes.push({ tone: "info", text: `Usaría el ${Math.round((a.payment / i.monthlySurplusCents) * 100)}% de lo que te queda libre al mes (${fmt(i.monthlySurplusCents)}).` });
    if (rate > 0) notes.push({ tone: "warn", text: `Financiarla cuesta ${fmt(a.totalInterest)} extra.` });
  } else {
    canAfford = i.priceCents <= safe ? "si" : i.priceCents <= i.liquidCents - i.next30ObligationsCents ? "ajustado" : "no";
    if (i.method === "tarjeta") notes.push({ tone: "info", text: "Con tarjeta solo es igual a contado si pagas el total antes de la fecha límite; si no, genera intereses." });
  }

  const cashAfter = i.method === "msi" || i.method === "financiado" ? i.liquidCents - (monthlyPayment ?? 0) : i.liquidCents - i.priceCents;
  if (canAfford === "si") notes.push({ tone: "pos", text: `Cabe sin tocar tus pagos de los próximos 30 días ni tu colchón (${fmt(i.reserveCents)}).` });
  if (canAfford === "ajustado") notes.push({ tone: "warn", text: "Alcanza, pero se come parte de tu colchón o de tu margen mensual." });
  if (canAfford === "no") notes.push({ tone: "neg", text: i.method === "msi" || i.method === "financiado" ? "La cuota no cabe en lo que te queda libre al mes." : "No alcanza sin dejar de cubrir pagos de los próximos 30 días." });

  const recoveryMonths = i.monthlySurplusCents > 0 ? Math.ceil((i.priceCents + financingInterest) / i.monthlySurplusCents) : null;
  if (recoveryMonths !== null) notes.push({ tone: "info", text: `Recuperarías ese dinero en ~${recoveryMonths} ${recoveryMonths === 1 ? "mes" : "meses"} con tu excedente actual.` });

  // ¿Me conviene? (señales, no prohibiciones)
  let flags = 0;
  const top = i.costlyDebts.filter((d) => d.balanceCents > 0 && d.annualRateBp > 0).sort((a, b) => b.annualRateBp - a.annualRateBp)[0];
  if (top) {
    flags++;
    const saved = monthlyInterest(Math.min(top.balanceCents, i.priceCents), top.annualRateBp);
    notes.push({
      tone: "warn",
      text: `Tienes ${fmt(top.balanceCents)} en ${top.name} al ${(top.annualRateBp / 100).toFixed(1)}% anual. Si ese dinero fuera a esa deuda, dejarías de pagar ~${fmt(saved)} de interés al mes.`,
    });
  }
  if (financingInterest > 0) flags++;
  if (i.emergencyFund && i.emergencyFund.accumulated < i.emergencyFund.target) {
    const pct = Math.round((i.emergencyFund.accumulated / i.emergencyFund.target) * 100);
    notes.push({ tone: "info", text: `Tu fondo de emergencia va al ${pct}%.` });
    if (pct < 50) flags++;
  }
  if (i.priority >= 4) {
    flags++;
    notes.push({ tone: "info", text: "La marcaste como prioridad baja." });
  }
  if (i.desiredDate && i.desiredDate > addDays(i.today, 60) && i.monthlySurplusCents > 0) {
    const months = monthsUntil(i.today, i.desiredDate);
    notes.push({ tone: "info", text: `Para la fecha deseada faltan ${months} meses: ahorrando ${fmt(Math.ceil(i.priceCents / months))} al mes la pagarías de contado.` });
  }
  if (canAfford === "no") flags += 2;
  const convenience: Convenience = flags === 0 ? "buen_momento" : flags <= 2 ? "considera_esperar" : "mejor_esperar";

  return {
    canAfford,
    convenience,
    safeToSpendCents: safe,
    cashAfterCents: cashAfter,
    monthlyPaymentCents: monthlyPayment,
    financingInterestCents: financingInterest,
    recoveryMonths,
    notes,
  };
}
