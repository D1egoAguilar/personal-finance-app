import Link from "next/link";
import { getDb } from "@/server/db/client";
import { latestMovementMonths, monthlyReport } from "@/server/services/analytics";
import { PrintButton } from "@/components/charts";
import { Card, Empty, Money, Notice, PageHeader, Progress, cx } from "@/components/ui";
import { formatDate, formatMonth, isMonth, monthOf, shiftMonth, todayISO } from "@/domain/dates";
import { formatMoney, formatMoneySigned, formatPercent } from "@/domain/money";
import { pctChange } from "@/domain/dashboard";

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function Delta({ now, prev, inverse }: { now: number; prev: number; inverse?: boolean }) {
  const c = pctChange(now, prev);
  if (c === null) return <span className="text-xs text-muted">sin datos del mes anterior</span>;
  const good = inverse ? c < 0 : c > 0;
  return (
    <span className={cx("text-xs", c === 0 ? "text-muted" : good ? "text-pos" : "text-neg")}>
      {c > 0 ? "▲" : c < 0 ? "▼" : "="} {formatPercent(Math.abs(c), 0)} vs. mes anterior
    </span>
  );
}

export default async function ReportesPage({ searchParams }: { searchParams: Promise<{ mes?: string }> }) {
  const { mes } = await searchParams;
  const today = todayISO();
  const month = mes && isMonth(mes) ? mes : monthOf(today);
  const db = await getDb();
  const r = monthlyReport(db, month, today);
  const options = Array.from(new Set([monthOf(today), ...latestMovementMonths(db)])).sort().reverse();
  const net = r.current.netCents;

  return (
    <>
      <PageHeader
        title={`Reporte · ${r.title}`}
        subtitle={`Generado el ${formatDate(today)} con tus registros.${r.partial ? " El mes está en curso: las cifras pueden cambiar." : ""}`}
        actions={
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <form method="get" className="flex gap-2">
              <select name="mes" defaultValue={month} className="input" aria-label="Mes">
                {options.map((m) => (
                  <option key={m} value={m}>{cap(formatMonth(m))}</option>
                ))}
              </select>
              <button className="btn-ghost" type="submit">Ver</button>
            </form>
            <PrintButton />
          </div>
        }
      />

      {r.movements < 10 && (
        <div className="mb-4">
          <Notice>Este mes tiene solo {r.movements} movimiento(s) registrados: el reporte refleja lo registrado, no necesariamente todo lo que gastaste.</Notice>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="card p-4"><div className="text-xs text-muted">Ingresos</div><Money cents={r.current.incomeCents} className="text-xl font-semibold text-pos" /><div><Delta now={r.current.incomeCents} prev={r.previous.incomeCents} /></div></div>
        <div className="card p-4"><div className="text-xs text-muted">Gastos</div><Money cents={r.current.expenseCents} className="text-xl font-semibold text-neg" /><div><Delta now={r.current.expenseCents} prev={r.previous.expenseCents} inverse /></div></div>
        <div className="card p-4"><div className="text-xs text-muted">Flujo (ingresos − gastos)</div><Money cents={net} signed className="text-xl font-semibold" /><div className="text-xs text-muted">{r.current.incomeCents > 0 ? `${formatPercent(net / r.current.incomeCents, 0)} del ingreso` : "—"}</div></div>
        <div className="card p-4"><div className="text-xs text-muted">Intereses y comisiones</div><Money cents={r.interestCents} className={cx("text-xl font-semibold", r.interestCents > 0 && "text-neg")} /><div className="text-xs text-muted">registrados</div></div>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title="Gasto por categoría">
          {r.byCategory.length === 0 ? (
            <Empty>Sin gastos registrados.</Empty>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs text-muted">
                  <th className="py-1.5 font-medium">Categoría</th>
                  <th className="py-1.5 text-right font-medium">Este mes</th>
                  <th className="py-1.5 text-right font-medium">Anterior</th>
                  <th className="py-1.5 text-right font-medium">Presupuesto</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {r.byCategory.map((c) => (
                  <tr key={c.categoryId}>
                    <td className="py-1.5">
                      <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: c.color ?? "var(--muted)" }} />{c.name}</span>
                    </td>
                    <td className="num py-1.5 text-right">{formatMoney(c.totalCents)}</td>
                    <td className="num py-1.5 text-right text-muted">{formatMoney(c.prevCents)}</td>
                    <td className={cx("num py-1.5 text-right", c.budgetCents !== null && c.totalCents > c.budgetCents && "text-neg")}>{c.budgetCents !== null ? formatMoney(c.budgetCents) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>

        <Card title="Gastos más grandes">
          {r.topExpenses.length === 0 ? (
            <Empty>Sin gastos.</Empty>
          ) : (
            <ul className="divide-y divide-line text-sm">
              {r.topExpenses.map((e) => (
                <li key={e.transactionId} className="flex justify-between gap-2 py-1.5">
                  <span className="min-w-0">
                    <Link href={`/movimientos/${e.transactionId}`} className="block truncate hover:underline">{e.description}</Link>
                    <span className="text-xs text-muted">{formatDate(e.date)} · {e.categoryName}</span>
                  </span>
                  <Money cents={e.amountCents} />
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Patrimonio al cierre">
          <dl className="space-y-1.5 text-sm">
            {(
              [
                ["Disponible", r.balNow.liquidCents, r.balPrev?.liquidCents, false],
                ["Ahorro", r.balNow.savingsCents, r.balPrev?.savingsCents, false],
                ["Te deben", r.balNow.receivablesCents, r.balPrev?.receivablesCents, false],
                ["Deuda", r.balNow.debtCents, r.balPrev?.debtCents, true],
                ["Patrimonio neto", r.balNow.netWorthCents, r.balPrev?.netWorthCents, false],
              ] as const
            ).map(([label, now, prev, inverse]) => (
              <div key={label} className={cx("flex justify-between gap-2", label === "Patrimonio neto" && "border-t border-line pt-1.5 font-semibold")}>
                <dt>{label}</dt>
                <dd className="num">
                  {formatMoney(now)}{" "}
                  {prev !== undefined && (
                    <span className={cx("text-xs", now - prev === 0 ? "text-muted" : (now - prev > 0) !== inverse ? "text-pos" : "text-neg")}>({formatMoneySigned(now - prev)})</span>
                  )}
                </dd>
              </div>
            ))}
          </dl>
          <p className="mt-2 text-xs text-muted">
            {r.balPrev
              ? `Cambio contra el cierre de ${formatMonth(shiftMonth(month, -1))}, según el libro mayor.`
              : `Sin comparación: el cierre de ${formatMonth(shiftMonth(month, -1))} es de antes de tener todas tus cuentas registradas.`}
            {r.partial && " Mes en curso: incluye lo registrado con fecha de este mes."}
          </p>
        </Card>

        <Card title="Ingresos">
          {r.incomes.length === 0 ? (
            <Empty>Sin ingresos registrados.</Empty>
          ) : (
            <ul className="divide-y divide-line text-sm">
              {r.incomes.map((i, idx) => (
                <li key={idx} className="flex justify-between gap-2 py-1.5">
                  <span>{i.description} <span className="text-xs text-muted">· {formatDate(i.date)} · {i.category}{i.nonLiquid && " (no líquido)"}</span></span>
                  <Money cents={i.amount} className="text-pos" />
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Metas">
          {r.goals.length === 0 ? (
            <Empty>Sin metas activas.</Empty>
          ) : (
            <ul className="space-y-2">
              {r.goals.map((g) => (
                <li key={g.id}>
                  <div className="mb-1 flex justify-between text-sm"><span>{g.name}</span><span className="num text-xs text-muted">{formatMoney(g.accumulatedCents)} de {formatMoney(g.targetCents)}</span></div>
                  <Progress value={g.ratio} tone="pos" />
                </li>
              ))}
            </ul>
          )}
        </Card>

      </div>
    </>
  );
}
