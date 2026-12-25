import Link from "next/link";
import { getDb } from "@/server/db/client";
import { monthBudgets, type CategoryBudgetRow } from "@/server/services/budgets";
import { listCategories } from "@/server/services/categories";
import { deleteBudget, saveBudget } from "../actions";
import { ActionForm } from "@/components/action-form";
import { Badge, Card, Empty, Money, PageHeader, Stat, cx } from "@/components/ui";
import { formatMonth, isMonth, monthOf, shiftMonth, todayISO } from "@/domain/dates";
import { centsToInput, formatMoney, formatPercent } from "@/domain/money";
import type { BudgetState } from "@/domain/budgets";

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const STATE: Record<BudgetState, { label: string; tone: "pos" | "warn" | "neg" | "info"; bar: string }> = {
  ok: { label: "En orden", tone: "pos", bar: "bg-pos" },
  ritmo: { label: "Vas rápido", tone: "info", bar: "bg-accent" },
  alerta: { label: "Cerca del límite", tone: "warn", bar: "bg-warn" },
  excedido: { label: "Excedido", tone: "neg", bar: "bg-neg" },
};

function BudgetRow({ r, month, isCurrent }: { r: CategoryBudgetRow; month: string; isCurrent: boolean }) {
  const s = r.status!;
  const st = STATE[s.state];
  const pct = Math.min(1, s.ratio) * 100;
  const committedPct = Math.min(100 - pct, (r.committedCents / s.limitCents) * 100);
  const expectedPct = Math.min(100, (s.expectedCents / s.limitCents) * 100);
  return (
    <li className="py-4">
      <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-2">
        <span className="flex items-center gap-2 text-sm font-medium">
          <span className="h-2.5 w-2.5 rounded-full" style={{ background: r.color ?? "var(--muted)" }} />
          {r.name}
          <Badge tone={st.tone}>{st.label}</Badge>
        </span>
        <span className="num text-sm">
          <strong>{formatMoney(r.spentCents)}</strong> <span className="text-muted">de {formatMoney(s.limitCents)}</span>
        </span>
      </div>
      <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-surface-2">
        <div className={cx("absolute inset-y-0 left-0 rounded-full", st.bar)} style={{ width: `${pct}%` }} />
        {committedPct > 0 && (
          <div className="absolute inset-y-0 rounded-r-full bg-[repeating-linear-gradient(45deg,var(--muted)_0,var(--muted)_3px,transparent_3px,transparent_6px)] opacity-50" style={{ left: `${pct}%`, width: `${committedPct}%` }} />
        )}
        {isCurrent && <div className="absolute inset-y-0 w-0.5 bg-fg/60" style={{ left: `${expectedPct}%` }} title="Ritmo esperado a hoy" />}
      </div>
      <div className="mt-1.5 flex flex-wrap justify-between gap-2 text-xs text-muted">
        <span>
          {s.remainingCents >= 0 ? `Quedan ${formatMoney(s.remainingCents)}` : `Te pasaste ${formatMoney(-s.remainingCents)}`} · {formatPercent(s.ratio, 0)}
          {r.committedCents > 0 && <> · comprometido por recurrentes: {formatMoney(r.committedCents)}</>}
          {isCurrent && <> · ritmo esperado a hoy: {formatMoney(s.expectedCents)}</>}
        </span>
        <span>alerta al {r.budget!.alertPct}%</span>
      </div>
      <details className="mt-2">
        <summary className="cursor-pointer text-xs text-accent">Cambiar</summary>
        <ActionForm action={saveBudget} className="mt-2 flex flex-wrap items-end gap-2" messageClassName="w-full">
          <input type="hidden" name="categoryId" value={r.categoryId} />
          <div>
            <label className="label" htmlFor={`l-${r.categoryId}`}>Límite mensual</label>
            <input id={`l-${r.categoryId}`} name="limit" required inputMode="decimal" className="input num w-32" defaultValue={centsToInput(s.limitCents)} />
          </div>
          <div>
            <label className="label" htmlFor={`a-${r.categoryId}`}>Alerta %</label>
            <input id={`a-${r.categoryId}`} name="alertPct" type="number" min={1} max={100} className="input num w-20" defaultValue={r.budget!.alertPct} />
          </div>
          <div>
            <label className="label" htmlFor={`f-${r.categoryId}`}>Desde</label>
            <input id={`f-${r.categoryId}`} name="fromMonth" type="month" required className="input" defaultValue={month} />
          </div>
          <button className="btn-ghost" type="submit">Guardar</button>
        </ActionForm>
        <ActionForm action={deleteBudget} confirmText="¿Quitar el presupuesto desde este mes? Los meses anteriores se conservan." className="mt-2">
          <input type="hidden" name="categoryId" value={r.categoryId} />
          <input type="hidden" name="fromMonth" value={month} />
          <button className="btn-danger px-2.5 py-1 text-xs" type="submit">Quitar desde {formatMonth(month)}</button>
        </ActionForm>
      </details>
    </li>
  );
}

export default async function PresupuestosPage({ searchParams }: { searchParams: Promise<{ mes?: string }> }) {
  const { mes } = await searchParams;
  const today = todayISO();
  const month = mes && isMonth(mes) ? mes : monthOf(today);
  const isCurrent = month === monthOf(today);
  const db = await getDb();
  const rows = monthBudgets(db, month, today);
  const withBudget = rows.filter((r) => r.budget);
  const without = rows.filter((r) => !r.budget);
  const totalLimit = withBudget.reduce((s, r) => s + r.budget!.limitCents, 0);
  const totalSpentBudgeted = withBudget.reduce((s, r) => s + r.spentCents, 0);
  const totalSpent = rows.reduce((s, r) => s + r.spentCents, 0);
  const alerts = withBudget.filter((r) => r.status!.state !== "ok");
  const budgeted = new Set(withBudget.map((r) => r.categoryId));
  const budgetable = listCategories(db).filter((c) => c.kind === "expense" && !budgeted.has(c.id));

  return (
    <>
      <PageHeader
        title="Presupuestos"
        subtitle="Un límite mensual por categoría. La idea no es prohibir: es ver a tiempo hacia dónde va el mes."
        actions={
          <div className="flex items-center gap-1">
            <Link href={`/presupuestos?mes=${shiftMonth(month, -1)}`} className="btn-ghost px-2.5" aria-label="Mes anterior">←</Link>
            <span className="min-w-36 text-center text-sm font-medium">{cap(formatMonth(month))}</span>
            <Link href={`/presupuestos?mes=${shiftMonth(month, 1)}`} className="btn-ghost px-2.5" aria-label="Mes siguiente">→</Link>
          </div>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Presupuestado" value={<Money cents={totalLimit} />} hint={`${withBudget.length} categoría(s)`} />
        <Stat label="Gastado en esas categorías" value={<Money cents={totalSpentBudgeted} />} hint={totalLimit ? formatPercent(totalSpentBudgeted / totalLimit, 0) + " del total" : "—"} />
        <Stat label="Gasto total del mes" value={<Money cents={totalSpent} />} hint="Incluye categorías sin presupuesto" />
        <Stat label="Alertas" value={alerts.length} tone={alerts.some((a) => a.status!.state === "excedido") ? "neg" : alerts.length ? "warn" : "default"} hint={alerts.map((a) => a.name).join(", ") || "Ninguna"} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Con presupuesto" className="lg:col-span-2">
          {withBudget.length === 0 ? (
            <Empty>Aún no defines presupuestos. Empieza por 2 o 3 categorías donde más gastas.</Empty>
          ) : (
            <ul className="-my-4 divide-y divide-line">
              {withBudget.map((r) => (
                <BudgetRow key={r.categoryId} r={r} month={month} isCurrent={isCurrent} />
              ))}
            </ul>
          )}
          <p className="mt-4 text-xs text-muted">
            La raya vertical marca cuánto “deberías” llevar gastado a hoy si gastaras parejo. La parte rayada es lo que ya está comprometido por
            recurrentes que aún no se cobran este mes. Los reembolsos reducen el gasto.
          </p>
        </Card>

        <div className="min-w-0 space-y-4">
          <Card title="Nuevo presupuesto">
            <ActionForm action={saveBudget} resetOnSuccess className="space-y-3">
              <div>
                <label className="label" htmlFor="nb-cat">Categoría</label>
                <select id="nb-cat" name="categoryId" required className="input" defaultValue="">
                  <option value="" disabled>Selecciona…</option>
                  {budgetable.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label" htmlFor="nb-limit">Límite mensual</label>
                  <input id="nb-limit" name="limit" required inputMode="decimal" className="input num" placeholder="0.00" />
                </div>
                <div>
                  <label className="label" htmlFor="nb-alert">Alerta al %</label>
                  <input id="nb-alert" name="alertPct" type="number" min={1} max={100} defaultValue={80} className="input num" />
                </div>
              </div>
              <div>
                <label className="label" htmlFor="nb-from">Desde</label>
                <input id="nb-from" name="fromMonth" type="month" required defaultValue={month} className="input" />
              </div>
              <button className="btn-primary w-full" type="submit">Crear presupuesto</button>
            </ActionForm>
          </Card>

          <Card title="Sin presupuesto este mes">
            {without.length === 0 ? (
              <Empty>Nada.</Empty>
            ) : (
              <ul className="space-y-2 text-sm">
                {without.map((r) => (
                  <li key={r.categoryId} className="flex justify-between gap-2">
                    <span className="flex items-center gap-2">
                      <span className="h-2 w-2 rounded-full" style={{ background: r.color ?? "var(--muted)" }} />
                      {r.name}
                    </span>
                    <span className="num text-muted">
                      {formatMoney(r.spentCents)}
                      {r.committedCents > 0 && <> + {formatMoney(r.committedCents)} comprometido</>}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
