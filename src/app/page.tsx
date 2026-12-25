import Link from "next/link";
import { Plus } from "lucide-react";
import { getDb } from "@/server/db/client";
import { getDashboard } from "@/server/services/dashboard";
import { daysBetween, formatDate, formatMonth, todayISO } from "@/domain/dates";
import { formatMoney, formatPercent } from "@/domain/money";
import { TX_TYPE_LABELS } from "@/domain/ledger";
import { Badge, Card, DEBT_STATUS_LABEL, Empty, Money, Notice, Progress, Stat, cx } from "@/components/ui";
import { IncomeExpenseChart } from "@/components/charts";
import { CardPaymentItem, needsAttention } from "@/components/card-payments";
import { listCardPayments } from "@/server/services/cards";
import { projectMonths } from "@/server/services/plans";
import { monthBudgets } from "@/server/services/budgets";
import { getAnalytics } from "@/server/services/analytics";
import { InsightList } from "@/components/insights";

function range(min: number, max: number) {
  return min === max ? formatMoney(min) : `${formatMoney(min)} – ${formatMoney(max)}`;
}

/** Texto del saldo reportado de deudas pendientes, sin esconder las que no tienen dato. */
function reportedText(s: { reportedDebtMinCents: number; reportedDebtMaxCents: number; pendingDebtCount: number; pendingDebtWithoutReportCount: number }) {
  const withData = s.pendingDebtCount - s.pendingDebtWithoutReportCount;
  if (withData === 0) return "sin saldo reportado";
  const base = range(s.reportedDebtMinCents, s.reportedDebtMaxCents);
  return s.pendingDebtWithoutReportCount > 0 ? `${base} + ${s.pendingDebtWithoutReportCount} sin dato` : base;
}

function Change({ value, inverse }: { value: number | null; inverse?: boolean }) {
  if (value === null) return <span>sin mes anterior para comparar</span>;
  const good = inverse ? value < 0 : value > 0;
  return (
    <span className={good ? "text-pos" : value === 0 ? "" : "text-neg"}>
      {value > 0 ? "▲" : value < 0 ? "▼" : "="} {formatPercent(Math.abs(value))} vs. mes anterior
    </span>
  );
}

export default async function DashboardPage() {
  const today = todayISO();
  const db = await getDb();
  const d = getDashboard(db, today);
  const payments = listCardPayments(db, today).filter((r) => needsAttention(r));
  const commit = projectMonths(db, [d.month])[0]!;
  const budgetAlerts = monthBudgets(db, d.month, today).filter((b) => b.status && b.status.state !== "ok");
  const topInsights = getAnalytics(db, today, 6).insights.filter((i) => !i.title.startsWith("Hay pocos datos")).slice(0, 3);
  const urgent = payments.filter((r) => r.state === "vencido" || r.state === "vencido_sin_confirmar" || r.daysLeft <= 3);
  const s = d.summary;
  const liabilities = d.accounts.filter((a) => a.kind === "liability");
  const maxCat = Math.max(1, ...d.byCategory.map((c) => c.totalCents));

  return (
    <>
      <header className="mb-6 flex flex-wrap items-end justify-between gap-x-8 gap-y-5">
        <div>
          <h1 className="text-lg font-semibold">Tienes disponible</h1>
          <Money cents={s.liquidCents} className="titulo block text-[clamp(3.75rem,17vw,7rem)] !font-extrabold !leading-[.9]" />
          <p className="mt-2 text-base font-medium">
            En bancos y efectivo.
            {s.receivablesCents > 0 && (
              <>
                {" "}
                Además te deben{" "}
                <Link href="/cuentas" className="underline">
                  {formatMoney(s.receivablesCents)}
                </Link>
                .
              </>
            )}
          </p>
        </div>
        <Link href="/movimientos#nuevo" className="btn-primary min-h-12">
          <Plus size={18} /> Registrar movimiento
        </Link>
      </header>

      <div className="mb-4 grid grid-cols-3 divide-x divide-line rounded-[1.375rem] bg-surface py-4">
        {([
          ["Entró", d.current.incomeCents, "text-pos", d.change.income, false],
          ["Salió", d.current.expenseCents, "text-neg", d.change.expense, true],
          ["Te quedó", d.current.netCents, "", undefined, false],
        ] as const).map(([label, cents, tone, change, inverse]) => (
          <div key={label} className="min-w-0 px-2.5 sm:px-5">
            <div className="text-sm font-medium text-muted">{label}</div>
            <Money cents={cents} className={cx("block whitespace-nowrap font-display text-[clamp(1.0625rem,5.2vw,1.5rem)] font-bold leading-tight sm:text-[2.25rem]", tone)} />
            <div className="hidden text-xs text-muted sm:block">{change === undefined ? formatMonth(d.month) : <Change value={change} inverse={inverse} />}</div>
          </div>
        ))}
      </div>

      {urgent.length > 0 && (
        <Link href="/pagos" className="mb-4 block rounded-xl border border-neg/40 bg-neg/10 px-4 py-3 text-sm text-neg hover:bg-neg/15">
          <strong>
            {urgent.length} {urgent.length === 1 ? "pago requiere" : "pagos requieren"} atención:
          </strong>{" "}
          {urgent
            .map((r) => `${r.name} (${r.daysLeft < 0 ? `venció ${formatDate(r.dueDate)}` : r.daysLeft === 0 ? "HOY" : formatDate(r.dueDate)})`)
            .join(" · ")}{" "}
          →
        </Link>
      )}

      {budgetAlerts.length > 0 && (
        <Link href="/presupuestos" className="mb-4 block rounded-xl bg-warn-bg px-4 py-3 text-sm text-warn hover:opacity-90">
          <strong>Presupuesto:</strong>{" "}
          {budgetAlerts
            .map((b) => `${b.name} ${b.status!.state === "excedido" ? "excedido" : b.status!.state === "alerta" ? "cerca del límite" : "va rápido"} (${formatPercent(b.status!.ratio, 0)})`)
            .join(" · ")}{" "}
          →
        </Link>
      )}

      {s.pendingDebtCount > 0 && (
        <div className="mb-6">
          <Notice>
            <strong>
              {s.pendingDebtCount} {s.pendingDebtCount === 1 ? "deuda pendiente" : "deudas pendientes"} de confirmar.
            </strong>{" "}
            Saldo reportado: {reportedText(s)}. Proviene de documentos y <strong>no</strong> se suma a la deuda confirmada.{" "}
            <Link href="/cuentas" className="underline">
              Confirmar en Cuentas
            </Link>
          </Notice>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Bancos · Efectivo" value={<Money cents={s.bankCents} />} hint={<>Efectivo: {formatMoney(s.cashCents)}</>} />
        <Stat label="Ahorro acumulado" value={<Money cents={s.savingsCents} />} hint="Cuentas de ahorro / caja (no líquido)" />
        <Stat
          label="Patrimonio neto confirmado"
          value={<Money cents={s.netWorthConfirmedCents} />}
          hint={s.pendingDebtCount > 0 ? <>Con deuda reportada: {range(s.netWorthWithReportedLowCents, s.netWorthWithReportedHighCents)}</> : "Activos − deuda confirmada"}
        />
        <Stat label="Deuda confirmada" value={<Money cents={s.confirmedDebtCents} />} tone={s.confirmedDebtCents > 0 ? "neg" : "default"} hint="Según el libro mayor" />
        <Stat
          label="Deuda reportada sin confirmar"
          value={s.pendingDebtCount ? reportedText(s) : formatMoney(0)}
          tone={s.pendingDebtCount ? "warn" : "default"}
          hint={`${s.pendingDebtCount} cuenta(s) por confirmar`}
        />
        <Stat
          label="Flujo del mes anterior"
          value={<Money cents={d.previous.netCents} signed />}
          hint={`Ingresos ${formatMoney(d.previous.incomeCents)} · gastos ${formatMoney(d.previous.expenseCents)}`}
        />
        <Stat
          label="% del ingreso comprometido"
          value={formatPercent(commit.committed)}
          tone={commit.committed !== null && commit.committed > 0.5 ? "warn" : "default"}
          hint={
            <Link href="/planes" className="underline">
              {commit.incomeCents > 0
                ? `${formatMoney(commit.obligationsCents)} de ${formatMoney(commit.incomeCents)} (cuotas + fijos)`
                : `${formatMoney(commit.obligationsCents)} en cuotas y fijos · falta tu ingreso`}
            </Link>
          }
        />
        <Stat
          label="Pendientes abiertos"
          value={d.open.pending + d.open.conflicts}
          tone={d.open.pending + d.open.conflicts > 0 ? "warn" : "default"}
          hint={
            <Link href="/pendientes" className="underline">
              {d.open.pending} preguntas · {d.open.conflicts} contradicciones
            </Link>
          }
        />
      </div>

      {topInsights.length > 0 && (
        <Card title="Lo que dicen tus números" action={<Link href="/analitica" className="text-xs text-accent">Analítica</Link>} className="mt-4">
          <div className="-my-2.5">
            <InsightList items={topInsights} compact />
          </div>
        </Card>
      )}

      <div className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-5">
        <Card title="Ingresos vs. gastos (6 meses)" className="lg:col-span-3">
          {d.flows.every((f) => f.incomeCents === 0 && f.expenseCents === 0) ? (
            <Empty>
              Aún no hay ingresos ni gastos registrados. Las transferencias entre tus cuentas y los pagos de deuda no cuentan.
            </Empty>
          ) : (
            <IncomeExpenseChart data={d.flows} />
          )}
        </Card>
        <Card title={`Gastos por categoría · ${formatMonth(d.month)}`} className="lg:col-span-2">
          {d.byCategory.length === 0 ? (
            <Empty>Sin gastos registrados este mes.</Empty>
          ) : (
            <ul className="space-y-3">
              {d.byCategory.slice(0, 8).map((c) => (
                <li key={c.categoryId}>
                  <div className="mb-1 flex justify-between text-sm">
                    <span className="flex items-center gap-2">
                      <span className="h-2.5 w-2.5 rounded-full" style={{ background: c.color ?? "var(--muted)" }} />
                      {c.name}
                    </span>
                    <Money cents={c.totalCents} />
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-surface-2">
                    <div className="h-full rounded-full" style={{ width: `${(c.totalCents / maxCat) * 100}%`, background: c.color ?? "var(--muted)" }} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card
          title="Progreso de liquidación"
          action={
            <span className="text-xs text-muted">
              {d.progress.liquidated} de {d.progress.total} liquidadas
            </span>
          }
        >
          <Progress value={d.progress.total ? d.progress.liquidated / d.progress.total : 0} tone="pos" />
          <ul className="mt-4 divide-y divide-line">
            {liabilities.map((a) => {
              const st = DEBT_STATUS_LABEL[a.debtStatus ?? "pendiente_confirmacion"]!;
              const pending = a.debtStatus === "pendiente_confirmacion";
              return (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 py-2 text-sm">
                  <Link href={`/cuentas/${a.id}`} className="min-w-0 truncate hover:underline">
                    {a.name}
                  </Link>
                  <span className="flex shrink-0 items-center gap-2">
                    <span className={cx("num text-right", pending && "text-muted")}>
                      {pending
                        ? a.reportedMinCents !== null
                          ? `≈ ${range(a.reportedMinCents, a.reportedMaxCents!)}`
                          : "sin dato"
                        : formatMoney(a.balanceCents)}
                    </span>
                    <Badge tone={st.tone}>{st.label}</Badge>
                  </span>
                </li>
              );
            })}
          </ul>
        </Card>

        <div className="min-w-0 space-y-4">
          <Card title="Próximos pagos de tarjetas" action={<Link href="/pagos" className="text-xs text-accent">Calendario</Link>}>
            {payments.length === 0 ? (
              <Empty>Nada por pagar en los próximos 35 días.</Empty>
            ) : (
              <ul className="-my-3 divide-y divide-line">
                {payments.map((r) => (
                  <CardPaymentItem key={r.accountId} r={r} compact />
                ))}
              </ul>
            )}
          </Card>

          <Card title="Otras fechas por confirmar" action={<Link href="/pendientes" className="text-xs text-accent">Ver todo</Link>}>
            {d.upcoming.length === 0 ? (
              <Empty>Sin fechas en los próximos 21 días.</Empty>
            ) : (
              <ul className="space-y-2">
                {d.upcoming.map((p) => {
                  const days = daysBetween(today, p.dueDate!);
                  return (
                    <li key={p.id} className="flex items-start justify-between gap-3 text-sm">
                      <span>{p.question}</span>
                      <Badge tone={days < 0 ? "neg" : days <= 3 ? "warn" : "neutral"}>
                        {days < 0 ? `venció hace ${-days} d` : days === 0 ? "hoy" : `en ${days} d`} · {formatDate(p.dueDate)}
                      </Badge>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <Card title="Últimos movimientos" action={<Link href="/movimientos" className="text-xs text-accent">Ver todos</Link>}>
            {d.recent.length === 0 ? (
              <Empty>Aún no hay movimientos.</Empty>
            ) : (
              <ul className="divide-y divide-line">
                {d.recent.map((m) => (
                  <li key={m.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                    <div className="min-w-0">
                      <Link href={`/movimientos/${m.id}`} className="block truncate hover:underline">
                        {m.description}
                      </Link>
                      <div className="text-xs text-muted">
                        {formatDate(m.date)} · {TX_TYPE_LABELS[m.type]}
                      </div>
                    </div>
                    <Money
                      cents={m.flow === "expense" ? -m.amountCents : m.amountCents}
                      signed={m.flow !== "neutral"}
                      className={m.flow === "neutral" ? "text-muted" : ""}
                    />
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
