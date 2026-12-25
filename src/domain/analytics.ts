/**
 * Analítica determinista sobre tus movimientos. Sin IA: reglas explícitas y umbrales documentados.
 * Cada insight dice si es un DATO (de tus registros), una PROYECCIÓN (supuestos) o una REFERENCIA (documentos).
 */
import type { Cents } from "./money";
import { addDays, daysBetween, monthOf } from "./dates";
import { descriptionKey } from "./csv";

export interface ExpenseRow {
  transactionId: string;
  date: string;
  description: string;
  categoryId: string;
  categoryName: string;
  amountCents: Cents;
  isRecurring: boolean;
}

// ───────── Recurrentes detectados ─────────

export interface DetectedRecurring {
  key: string;
  name: string;
  categoryName: string;
  avgCents: Cents;
  count: number;
  frequency: "mensual" | "anual" | "irregular";
  lastDate: string;
  nextExpected: string | null;
}

/**
 * Agrupa gastos por "clave" de descripción. Es recurrente si aparece en ≥2 meses distintos,
 * los importes varían ≤20% respecto al promedio y el intervalo típico es ~mensual (25–35 días) o ~anual (350–380).
 */
export function detectRecurring(rows: readonly ExpenseRow[]): DetectedRecurring[] {
  const groups = new Map<string, ExpenseRow[]>();
  for (const r of rows) {
    const k = descriptionKey(r.description);
    if (!k) continue;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const out: DetectedRecurring[] = [];
  for (const [key, g] of groups) {
    const sorted = [...g].sort((a, b) => a.date.localeCompare(b.date));
    const months = new Set(sorted.map((r) => monthOf(r.date)));
    if (months.size < 2) continue;
    const avg = Math.round(sorted.reduce((s, r) => s + r.amountCents, 0) / sorted.length);
    if (sorted.some((r) => Math.abs(r.amountCents - avg) > avg * 0.2)) continue;
    const gaps = sorted.slice(1).map((r, i) => daysBetween(sorted[i]!.date, r.date));
    const median = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)]!;
    const frequency = median >= 25 && median <= 35 ? "mensual" : median >= 350 && median <= 380 ? "anual" : "irregular";
    const last = sorted.at(-1)!;
    out.push({
      key,
      name: last.description,
      categoryName: last.categoryName,
      avgCents: avg,
      count: sorted.length,
      frequency,
      lastDate: last.date,
      nextExpected: frequency === "mensual" ? addDays(last.date, median) : frequency === "anual" ? addDays(last.date, 365) : null,
    });
  }
  return out.sort((a, b) => b.avgCents - a.avgCents);
}

// ───────── Gastos inusuales ─────────

/**
 * Inusual: ≥ 3× la mediana de su categoría y al menos $500 más que esa mediana,
 * solo si la categoría tiene ≥ 4 gastos previos (si no, no hay base para comparar).
 */
export function unusualExpenses(rows: readonly ExpenseRow[], from: string): ExpenseRow[] {
  const byCat = new Map<string, ExpenseRow[]>();
  for (const r of rows) byCat.set(r.categoryId, [...(byCat.get(r.categoryId) ?? []), r]);
  const out: ExpenseRow[] = [];
  for (const g of byCat.values()) {
    for (const r of g) {
      if (r.date < from) continue;
      const prior = g.filter((x) => x.transactionId !== r.transactionId && x.date <= r.date).map((x) => x.amountCents).sort((a, b) => a - b);
      if (prior.length < 4) continue;
      const median = prior[Math.floor(prior.length / 2)]!;
      if (r.amountCents >= median * 3 && r.amountCents - median >= 50000) out.push(r);
    }
  }
  return out.sort((a, b) => b.amountCents - a.amountCents);
}

// ───────── Cambios por categoría ─────────

export interface CategoryChange {
  categoryName: string;
  currentCents: Cents;
  avgCents: Cents;
  change: number;
}

/** Mes actual contra el promedio de los meses previos con datos (mín. 2). Umbral: ±25% y ≥ $200. */
export function categoryChanges(byMonth: ReadonlyMap<string, ReadonlyMap<string, Cents>>, month: string, prevMonths: readonly string[]): CategoryChange[] {
  const withData = prevMonths.filter((m) => (byMonth.get(m)?.size ?? 0) > 0);
  if (withData.length < 2) return [];
  const current = byMonth.get(month) ?? new Map();
  const names = new Set<string>([...current.keys(), ...withData.flatMap((m) => [...(byMonth.get(m)?.keys() ?? [])])]);
  const out: CategoryChange[] = [];
  for (const n of names) {
    const avg = Math.round(withData.reduce((s, m) => s + (byMonth.get(m)?.get(n) ?? 0), 0) / withData.length);
    const cur = current.get(n) ?? 0;
    if (avg <= 0) continue;
    const change = (cur - avg) / avg;
    if (Math.abs(change) >= 0.25 && Math.abs(cur - avg) >= 20000) out.push({ categoryName: n, currentCents: cur, avgCents: avg, change });
  }
  return out.sort((a, b) => Math.abs(b.currentCents - b.avgCents) - Math.abs(a.currentCents - a.avgCents));
}

// ───────── Insights ─────────

export type InsightKind = "dato" | "proyeccion" | "referencia";
export interface Insight {
  kind: InsightKind;
  tone: "pos" | "warn" | "neg" | "info";
  title: string;
  detail?: string;
  href?: string;
}

export function average(values: readonly Cents[]): Cents | null {
  const v = values.filter((x) => x > 0);
  return v.length ? Math.round(v.reduce((s, x) => s + x, 0) / v.length) : null;
}
