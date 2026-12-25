import Link from "next/link";
import { getDb } from "@/server/db/client";
import { listPlans, listRules, projectMonths, type PlanRow } from "@/server/services/plans";
import { currentTerms } from "@/server/services/cards";
import { formOptions } from "@/server/services/options";
import { billCutAction, cancelPlanAction, savePlan, saveRule, toggleRule } from "../actions";
import { ActionForm } from "@/components/action-form";
import { PlanFields, RuleFields } from "@/components/plan-forms";
import { Badge, Card, Empty, Money, Notice, PageHeader, Progress, cx } from "@/components/ui";
import { formatDate, formatMonth, shiftMonth, todayISO, monthOf } from "@/domain/dates";
import { formatMoney, formatPercent } from "@/domain/money";
import { lastCutOnOrBefore } from "@/domain/card-calendar";

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const FREQ: Record<string, string> = { semanal: "semanal", quincenal: "quincenal", mensual: "mensual", bimestral: "cada 2 meses", anual: "anual" };

function PlanItem({ p, liabilities, cards, today }: { p: PlanRow; liabilities: { id: string; name: string }[]; cards: { id: string; name: string }[]; today: string }) {
  const next = p.schedule[0];
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-sm font-medium">{p.description}</div>
          <div className="mt-0.5 text-xs text-muted">
            Cuota {formatMoney(p.installmentCents)} · {p.billedCount} de {p.months} cobradas · faltan {p.remainingInstallments} ({formatMoney(p.remainingCents)})
            {p.annualRateBp > 0 && <> · tasa {(p.annualRateBp / 100).toFixed(2)}%</>}
          </div>
          {next && (
            <div className="mt-0.5 text-xs">
              Siguiente: <strong className="num">{formatMoney(next.amountCents)}</strong>, pagadera el {formatDate(next.dueDate)}
              {next.cutDate && <span className="text-muted"> (se cobra en el corte del {formatDate(next.cutDate)})</span>}
            </div>
          )}
          {p.missingCalendar && <div className="mt-0.5 text-xs text-warn">La tarjeta no tiene calendario: captúralo en Pagos para proyectar las cuotas.</div>}
        </div>
        <div className="flex flex-wrap gap-1">
          {p.kind !== "msi" && <Badge tone="neg">Con intereses</Badge>}
          {p.certainty === "reportado" ? <Badge tone="warn">Por validar</Badge> : <Badge tone="pos">Confirmado</Badge>}
        </div>
      </div>
      <div className="mt-2 max-w-md">
        <Progress value={p.billedCount / p.months} tone="pos" />
      </div>
      <details className="mt-2">
        <summary className="cursor-pointer text-xs text-accent">Editar o cancelar</summary>
        <ActionForm action={savePlan} className="mt-3 space-y-3">
          <input type="hidden" name="id" value={p.id} />
          <PlanFields initial={p} liabilities={liabilities} cards={cards} today={today} />
          <input name="reason" className="input" placeholder="Motivo del cambio (opcional)" />
          <button className="btn-ghost" type="submit">Guardar cambios</button>
        </ActionForm>
        <ActionForm action={cancelPlanAction} confirmText="¿Cancelar este plan? Dejará de proyectarse (no borra movimientos)." className="mt-2">
          <input type="hidden" name="id" value={p.id} />
          <button className="btn-danger px-2.5 py-1 text-xs" type="submit">Cancelar plan</button>
        </ActionForm>
      </details>
    </li>
  );
}

export default async function PlanesPage() {
  const db = await getDb();
  const today = todayISO();
  const month = monthOf(today);
  const plans = listPlans(db);
  const rules = listRules(db, { includeInactive: true });
  const projection = projectMonths(db, Array.from({ length: 6 }, (_, i) => shiftMonth(month, i)));
  const opts = formOptions(db);
  const liabilities = opts.accounts.filter((a) => a.kind === "liability");
  const cards = opts.accounts.filter((a) => a.subtype === "credit_card");
  const spendable = opts.accounts.filter((a) => a.kind !== "equity");
  const hasIncome = rules.some((r) => r.kind === "ingreso" && r.active);

  // Agrupar planes por la tarjeta que los cobra (o por la deuda si no hay tarjeta)
  const groups = new Map<string, { title: string; cardId: string | null; plans: PlanRow[] }>();
  for (const p of plans) {
    const key = p.billingAccountId ?? p.accountId;
    const g = groups.get(key) ?? { title: p.billingAccountName ?? p.accountName, cardId: p.billingAccountId, plans: [] };
    g.plans.push(p);
    groups.set(key, g);
  }

  return (
    <>
      <PageHeader
        title="Meses y recurrentes"
        subtitle="Compras a meses, planes de pago e ingresos/gastos que se repiten. Son proyecciones: el dinero real se registra en Movimientos."
      />

      {!hasIncome && (
        <div className="mb-4">
          <Notice>
            Falta tu <strong>ingreso recurrente</strong>. Sin él no se puede calcular el % del ingreso comprometido. Agrégalo abajo en
            “Recurrentes”.
          </Notice>
        </div>
      )}

      <Card title="Compromisos de los próximos 6 meses" className="mb-4">
        <div className="-mx-5 overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-muted">
                <th className="px-5 py-2 font-medium">Mes</th>
                <th className="py-2 pl-3 text-right font-medium">Cuotas a meses</th>
                <th className="py-2 pl-3 text-right font-medium">Gastos fijos</th>
                <th className="py-2 pl-3 text-right font-medium">Total</th>
                <th className="py-2 pl-3 text-right font-medium">Ingreso</th>
                <th className="px-5 py-2 text-right font-medium">% comprometido</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {projection.map((m) => (
                <tr key={m.month}>
                  <td className="px-5 py-2">{cap(formatMonth(m.month))}</td>
                  <td className="num py-2 pl-3 text-right">{formatMoney(m.installmentsCents)}</td>
                  <td className="num py-2 pl-3 text-right">{formatMoney(m.recurringExpenseCents)}</td>
                  <td className="num py-2 pl-3 text-right font-semibold">{formatMoney(m.obligationsCents)}</td>
                  <td className="num py-2 pl-3 text-right text-pos">{m.incomeCents ? formatMoney(m.incomeCents) : "—"}</td>
                  <td className={cx("num px-5 py-2 text-right font-semibold", m.committed !== null && m.committed > 0.5 && "text-warn")}>
                    {formatPercent(m.committed)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <details className="mt-3">
          <summary className="cursor-pointer text-xs text-accent">Ver el detalle de {formatMonth(month)} y {formatMonth(shiftMonth(month, 1))}</summary>
          {projection.slice(0, 2).map((m) => (
            <div key={m.month} className="mt-3">
              <div className="mb-1 text-xs font-semibold">{cap(formatMonth(m.month))}</div>
              {m.items.length === 0 ? (
                <p className="text-xs text-muted">Sin compromisos.</p>
              ) : (
                <ul className="space-y-1 text-xs">
                  {m.items.map((i, idx) => (
                    <li key={idx} className="flex justify-between gap-3">
                      <span>
                        <span className="num text-muted">{formatDate(i.date).slice(0, 5)}</span> {i.label}
                        {i.certainty !== "confirmado" && <span className="text-muted"> (estimado)</span>}
                      </span>
                      <Money cents={i.kind === "ingreso_recurrente" ? i.amountCents : -i.amountCents} signed />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </details>
        <p className="mt-3 text-xs text-muted">
          Compromisos = cuotas de compras a meses (en la fecha límite de pago de la tarjeta) + gastos recurrentes. No incluye el saldo regular de
          tus tarjetas: eso está en <Link href="/pagos" className="underline">Pagos</Link>.
        </p>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="min-w-0 space-y-4">
          {groups.size === 0 ? (
            <Card title="Compras a meses y planes">
              <Empty>Sin planes registrados.</Empty>
            </Card>
          ) : (
            [...groups.values()].map((g) => {
              const terms = g.cardId ? currentTerms(db, g.cardId) : null;
              const lastCut = terms ? lastCutOnOrBefore(today, terms.statementDay) : null;
              const pendingBilling = lastCut ? g.plans.filter((p) => p.schedule[0]?.cutDate === lastCut) : [];
              const total = g.plans.reduce((s, p) => s + p.remainingCents, 0);
              return (
                <Card key={g.title} title={g.title} action={<span className="text-xs text-muted">Saldo a meses: <Money cents={total} /></span>}>
                  {pendingBilling.length > 0 && lastCut && (
                    <div className="mb-3 rounded-xl bg-info-bg px-3 py-2 text-xs text-accent">
                      <div className="mb-2">
                        La tarjeta cortó el {formatDate(lastCut)}: {pendingBilling.length} cuota(s) por{" "}
                        {formatMoney(pendingBilling.reduce((s, p) => s + p.schedule[0]!.amountCents, 0))} pasan a tu saldo regular. Regístralas
                        cuando veas el estado de cuenta.
                      </div>
                      <ActionForm action={billCutAction}>
                        <input type="hidden" name="cardAccountId" value={g.cardId!} />
                        <input type="hidden" name="cutDate" value={lastCut} />
                        <button className="btn-primary px-2.5 py-1 text-xs" type="submit">Registrar cuotas del corte</button>
                      </ActionForm>
                    </div>
                  )}
                  <ul className="divide-y divide-line">
                    {g.plans.map((p) => (
                      <PlanItem key={p.id} p={p} liabilities={liabilities} cards={cards} today={today} />
                    ))}
                  </ul>
                </Card>
              );
            })
          )}

          <Card title="Nueva compra a meses o plan">
            <ActionForm action={savePlan} resetOnSuccess className="space-y-3">
              <PlanFields liabilities={liabilities} cards={cards} today={today} />
              <p className="text-xs text-muted">
                “Cuotas ya cobradas” y “saldo pendiente” son los del estado de cuenta (ej. “9 de 12” → 9 cobradas). Si el saldo a meses está
                separado del saldo regular, elige la subcuenta de meses; si no, la misma tarjeta.
              </p>
              <button className="btn-primary" type="submit">Registrar plan</button>
            </ActionForm>
          </Card>
        </div>

        <div className="min-w-0 space-y-4">
          <Card title="Recurrentes">
            {rules.length === 0 ? (
              <Empty>Sin ingresos o gastos recurrentes.</Empty>
            ) : (
              <ul className="divide-y divide-line">
                {rules.map((r) => (
                  <li key={r.id} className={cx("py-3", !r.active && "opacity-60")}>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-medium">{r.name}</div>
                        <div className="mt-0.5 text-xs text-muted">
                          {FREQ[r.frequency]}
                          {r.dayOfMonth && <> · día {r.dayOfMonth}</>}
                          {r.weekendAdjust === "anterior" && <> (o viernes anterior)</>}
                          {r.weekendAdjust === "siguiente" && <> (o lunes siguiente)</>}
                          {r.frequency === "semanal" && <> · desde {formatDate(r.startDate)}</>}
                          {r.accountName && <> · {r.accountName}</>}
                          {r.categoryName && <> · {r.categoryName}</>}
                          {!r.active && <> · inactivo</>}
                        </div>
                      </div>
                      <div className="text-right">
                        <Money cents={r.kind === "ingreso" ? r.amountCents : -r.amountCents} signed className="text-sm font-semibold" />
                        <div className="text-xs text-muted">{r.certainty === "estimado" ? "aprox." : "fijo"}</div>
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {r.active && (
                        <Link href={`/movimientos?plantilla=${r.id}#nuevo`} className="btn-ghost px-2.5 py-1 text-xs">
                          Registrar ahora
                        </Link>
                      )}
                      <ActionForm action={toggleRule}>
                        <input type="hidden" name="id" value={r.id} />
                        <input type="hidden" name="active" value={r.active ? "0" : "1"} />
                        <button className="btn-ghost px-2.5 py-1 text-xs" type="submit">{r.active ? "Desactivar" : "Activar"}</button>
                      </ActionForm>
                    </div>
                    <details className="mt-2">
                      <summary className="cursor-pointer text-xs text-accent">Editar</summary>
                      <ActionForm action={saveRule} className="mt-3 space-y-3">
                        <input type="hidden" name="id" value={r.id} />
                        <RuleFields initial={r} accounts={spendable} categories={opts.categories} today={today} />
                        <button className="btn-ghost" type="submit">Guardar</button>
                      </ActionForm>
                    </details>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="Nuevo ingreso o gasto recurrente">
            <ActionForm action={saveRule} resetOnSuccess className="space-y-3">
              <RuleFields accounts={spendable} categories={opts.categories} today={today} />
              <button className="btn-primary" type="submit">Registrar recurrente</button>
            </ActionForm>
          </Card>
        </div>
      </div>
    </>
  );
}
