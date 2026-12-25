import Link from "next/link";
import { getDb } from "@/server/db/client";
import { getAnalytics } from "@/server/services/analytics";
import { BalancesChart, CategoryStackChart } from "@/components/charts";
import { InsightList } from "@/components/insights";
import { Badge, Card, Empty, Money, PageHeader, Stat, cx } from "@/components/ui";
import { formatDate, formatMonth, formatMonthShort, todayISO } from "@/domain/dates";
import { formatMoney, formatPercent } from "@/domain/money";

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const FALLBACK = ["#6366f1", "#f59e0b", "#10b981", "#ef4444", "#06b6d4", "#d946ef"];

export default async function AnaliticaPage({ searchParams }: { searchParams: Promise<{ meses?: string }> }) {
  const { meses } = await searchParams;
  const span = [3, 6, 12].includes(Number(meses)) ? Number(meses) : 6;
  const db = await getDb();
  const today = todayISO();
  const a = getAnalytics(db, today, span);

  const top = a.topCategories.slice(0, 6);
  const series = top.map((name, i) => ({ name, color: a.colors.get(name) ?? FALLBACK[i % FALLBACK.length]!, values: a.months.map((m) => a.byMonth.get(m)?.get(name) ?? 0) }));
  if (a.topCategories.length > 6) {
    series.push({
      name: "Otras",
      color: "#94a3b8",
      values: a.months.map((m) => [...(a.byMonth.get(m)?.entries() ?? [])].filter(([n]) => !top.includes(n)).reduce((s, [, c]) => s + c, 0)),
    });
  }
  const next = a.commitments[1]!;
  const proj = a.projection.normal;

  return (
    <>
      <PageHeader
        title="Analítica"
        subtitle={`Tendencias y señales calculadas solo con tus registros${a.coverage.firstDate ? ` (desde el ${formatDate(a.coverage.firstDate)})` : ""}. Las proyecciones dependen de supuestos y así se marcan.`}
        actions={
          <>
            {[3, 6, 12].map((n) => (
              <Link key={n} href={`/analitica?meses=${n}`} className={cx("btn-ghost px-3", n === span && "border-accent text-accent")}>
                {n} meses
              </Link>
            ))}
            <Link href="/reportes" className="btn-primary">Reporte mensual</Link>
          </>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Gasto promedio mensual"
          value={a.avgExpenseCents !== null ? <Money cents={a.avgExpenseCents} /> : "—"}
          hint={
            a.avgExpenseCents !== null
              ? `${a.avgMonths} mes(es) cerrado(s) con datos${a.avgMonths < 3 ? " · poco confiable todavía" : ""}`
              : "aún no hay un mes cerrado con gastos"
          }
        />
        <Stat
          label={`Comprometido en ${formatMonthShort(next.month)}`}
          value={formatPercent(next.committed, 0)}
          tone={next.committed !== null && next.committed > 0.5 ? "warn" : "default"}
          hint={`${formatMoney(next.obligationsCents)} en cuotas y fijos · proyección`}
        />
        <Stat label="Capacidad de ahorro" value={<Money cents={a.ctx.monthlySurplusCents} signed />} hint="al mes · proyección" />
        <Stat
          label="Sin deudas con interés"
          value={proj.debtFreeMonth ? cap(formatMonth(proj.debtFreeMonth)) : "no en 24 meses"}
          tone={proj.debtFreeMonth ? "pos" : "warn"}
          hint={<Link href="/simulador" className="underline">usando tu excedente (avalancha) · proyección</Link>}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        <Card title="Insights" className="lg:col-span-2">
          <InsightList items={a.insights} />
          <p className="mt-3 text-xs text-muted">
            Reglas: cambios ≥ 25% y ≥ $200 vs. el promedio de meses previos con datos; gasto inusual ≥ 3× la mediana de su categoría (con ≥ 4 gastos de
            historial); recurrente = mismo concepto en ≥ 2 meses con importes que varían ≤ 20%.
          </p>
        </Card>

        <Card title="Gasto por categoría" className="lg:col-span-3">
          {series.length === 0 ? <Empty>Sin gastos registrados en el periodo.</Empty> : <CategoryStackChart months={a.months} series={series} />}
          <div className="-mx-5 mt-3 overflow-x-auto">
            <table className="w-full min-w-[520px] text-xs">
              <thead>
                <tr className="border-b border-line text-left text-muted">
                  <th className="px-5 py-1.5 font-medium">Mes</th>
                  <th className="py-1.5 text-right font-medium">Ingresos</th>
                  <th className="py-1.5 text-right font-medium">Gastos</th>
                  <th className="py-1.5 text-right font-medium">Flujo</th>
                  <th className="px-5 py-1.5 text-right font-medium">Intereses</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {a.flows.map((f) => (
                  <tr key={f.month}>
                    <td className="px-5 py-1.5">{formatMonthShort(f.month)}{f.month === a.month && <span className="text-muted"> (en curso)</span>}</td>
                    <td className="num py-1.5 text-right text-pos">{formatMoney(f.incomeCents)}</td>
                    <td className="num py-1.5 text-right text-neg">{formatMoney(f.expenseCents)}</td>
                    <td className={cx("num py-1.5 text-right", f.netCents < 0 && "text-neg")}>{formatMoney(f.netCents)}</td>
                    <td className="num px-5 py-1.5 text-right">{formatMoney(a.interestByMonth.get(f.month) ?? 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title="Evolución: disponible, deuda y ahorro (cierre de mes)">
          {a.balances.length >= 2 ? (
            <BalancesChart data={a.balances} />
          ) : (
            <div className="space-y-2">
              <Empty>
                La evolución se grafica desde {formatMonth(a.completeFrom)}, el primer mes en que todas tus cuentas tienen saldo inicial. Verás la línea a
                partir del siguiente cierre de mes.
              </Empty>
              {a.balances[0] && (
                <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                  <div><dt className="text-xs text-muted">Disponible</dt><dd className="num">{formatMoney(a.balances[0].liquidCents)}</dd></div>
                  <div><dt className="text-xs text-muted">Deuda</dt><dd className="num text-neg">{formatMoney(a.balances[0].debtCents)}</dd></div>
                  <div><dt className="text-xs text-muted">Te deben</dt><dd className="num">{formatMoney(a.balances[0].receivablesCents)}</dd></div>
                  <div><dt className="text-xs text-muted">Patrimonio</dt><dd className="num">{formatMoney(a.balances[0].netWorthCents)}</dd></div>
                </dl>
              )}
            </div>
          )}
          <p className="mt-2 text-xs text-muted">Según el libro mayor, al cierre de cada mes. El mes en curso usa los saldos de hoy.</p>
        </Card>
        <Card title="Proyección de liquidez (12 meses)" action={<Badge tone="info">Proyección</Badge>}>
          <div className="-mx-5 overflow-x-auto">
            <table className="w-full min-w-[440px] text-xs">
              <thead>
                <tr className="border-b border-line text-left text-muted">
                  <th className="px-5 py-1.5 font-medium">Mes</th>
                  <th className="py-1.5 text-right font-medium">Caja</th>
                  <th className="py-1.5 text-right font-medium">Deuda c/ interés</th>
                  <th className="px-5 py-1.5 text-right font-medium">Intereses</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {a.projection.cash.map((r) => (
                  <tr key={r.month}>
                    <td className="px-5 py-1.5">{formatMonthShort(r.month)}</td>
                    <td className={cx("num py-1.5 text-right", r.cashCents < 0 && "text-neg")}>{formatMoney(r.cashCents)}</td>
                    <td className="num py-1.5 text-right">{formatMoney(r.debtCents)}</td>
                    <td className="num px-5 py-1.5 text-right">{formatMoney(r.interestCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-muted">
            Escenario normal del <Link href="/simulador" className="underline">Simulador</Link>: ingreso y fijos de tus recurrentes, gasto variable{" "}
            {a.ctx.variableCents !== null ? formatMoney(a.ctx.variableCents) : "sin capturar"}, cuotas de tus planes y el excedente sobre tu colchón a
            deudas (avalancha). Solo mínimos: {a.projection.minimos.debtFreeMonth ? formatMonth(a.projection.minimos.debtFreeMonth) : "más de 24 meses"},{" "}
            {formatMoney(a.projection.minimos.totalInterestCents)} de intereses.
          </p>
        </Card>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title="Suscripciones" action={<span className="num text-sm font-semibold">{formatMoney(a.subsMonthly)}/mes</span>}>
          {a.subs.length === 0 ? (
            <Empty>No hay suscripciones registradas como recurrentes.</Empty>
          ) : (
            <ul className="divide-y divide-line text-sm">
              {a.subs.map((s) => (
                <li key={s.name} className="flex justify-between gap-2 py-2">
                  <span>{s.name} <span className="text-xs text-muted">· {s.frequency}</span></span>
                  <span className="num">{formatMoney(s.monthlyCents)}/mes</span>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-xs text-muted">Al año: {formatMoney(a.subsMonthly * 12)}. Es el cobro completo; los reembolsos lo reducen cuando llegan.</p>
        </Card>
        <Card title="Gastos que se repiten (detectados)">
          {a.detected.length === 0 ? (
            <Empty>Aún no hay suficientes meses de datos para detectar patrones.</Empty>
          ) : (
            <ul className="divide-y divide-line text-sm">
              {a.detected.map((d) => (
                <li key={d.key} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span className="min-w-0">
                    <span className="block truncate">{d.name}</span>
                    <span className="text-xs text-muted">
                      {d.categoryName} · {d.count} veces · {d.frequency}
                      {d.nextExpected && ` · próximo ~${formatDate(d.nextExpected)}`}
                    </span>
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="num">{formatMoney(d.avgCents)}</span>
                    {d.registered ? <Badge tone="pos">registrado</Badge> : <Link href="/planes" className="text-xs text-accent underline">agregar</Link>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
