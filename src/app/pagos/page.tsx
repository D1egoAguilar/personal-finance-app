import Link from "next/link";
import { getDb } from "@/server/db/client";
import { cardsWithoutTerms, listCardPayments, type CardPaymentRow } from "@/server/services/cards";
import { saveCardTerms } from "../actions";
import { ActionForm } from "@/components/action-form";
import { CardPaymentItem } from "@/components/card-payments";
import { Badge, Card, Empty, Notice, PageHeader, cx } from "@/components/ui";
import { addDays, daysBetween, formatDate, todayISO } from "@/domain/dates";
import { dayInMonth, dueDateForCut } from "@/domain/card-calendar";
import { shiftMonth } from "@/domain/dates";

interface CalEvent {
  date: string;
  kind: "corte" | "pago";
  card: string;
  accountId: string;
}

/** Cortes y fechas límite de los próximos `days` días, con el calendario real de cada mes. */
function upcomingEvents(rows: CardPaymentRow[], today: string, days: number): CalEvent[] {
  const end = addDays(today, days);
  const events: CalEvent[] = [];
  for (const r of rows) {
    for (let i = -1; i <= Math.ceil(days / 28) + 1; i++) {
      const cut = dayInMonth(shiftMonth(today.slice(0, 7), i), r.statementDay);
      const due = dueDateForCut(cut, r.dueDay);
      if (cut >= today && cut <= end) events.push({ date: cut, kind: "corte", card: r.name, accountId: r.accountId });
      if (due >= today && due <= end) events.push({ date: due, kind: "pago", card: r.name, accountId: r.accountId });
    }
  }
  const seen = new Set<string>();
  return events
    .filter((e) => {
      const k = `${e.date}|${e.kind}|${e.accountId}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((a, b) => a.date.localeCompare(b.date) || (a.kind === "pago" ? -1 : 1));
}

function TermsForm({ accountId, statementDay, dueDay, certainty }: { accountId: string; statementDay?: number; dueDay?: number; certainty?: string }) {
  return (
    <ActionForm action={saveCardTerms} className="flex flex-wrap items-end gap-2" messageClassName="w-full">
      <input type="hidden" name="accountId" value={accountId} />
      <div>
        <label className="label" htmlFor={`sd-${accountId}`}>Corte (día)</label>
        <input id={`sd-${accountId}`} name="statementDay" type="number" min={1} max={31} required defaultValue={statementDay} className="input num w-20" />
      </div>
      <div>
        <label className="label" htmlFor={`dd-${accountId}`}>Límite (día)</label>
        <input id={`dd-${accountId}`} name="dueDay" type="number" min={1} max={31} required defaultValue={dueDay} className="input num w-20" />
      </div>
      <div>
        <label className="label" htmlFor={`ce-${accountId}`}>Certeza</label>
        <select id={`ce-${accountId}`} name="certainty" defaultValue={certainty ?? "reportado"} className="input">
          <option value="reportado">Por validar</option>
          <option value="confirmado">Validado con estado de cuenta</option>
        </select>
      </div>
      <button type="submit" className="btn-ghost">Guardar</button>
    </ActionForm>
  );
}

export default async function PagosPage() {
  const db = await getDb();
  const today = todayISO();
  const rows = listCardPayments(db, today);
  const missing = cardsWithoutTerms(db);
  const attention = rows.filter((r) => r.state === "vencido" || r.state === "vencido_sin_confirmar" || r.state === "por_pagar");
  const next = rows.filter((r) => r.state === "proximo");
  const zero = rows.filter((r) => r.state === "sin_saldo");
  const events = upcomingEvents(rows.filter((r) => r.state !== "sin_saldo"), today, 45);
  const unconfirmed = attention.filter((r) => r.state === "vencido_sin_confirmar").length;

  return (
    <>
      <PageHeader
        title="Pagos de tarjetas"
        subtitle="Fechas de corte y límite de pago calculadas con el calendario real. Nada se marca como pagado sin que tú lo confirmes."
        actions={
          <Link href="/planes" className="btn-ghost">
            Meses y recurrentes →
          </Link>
        }
      />

      {unconfirmed > 0 && (
        <div className="mb-4">
          <Notice>
            Hay {unconfirmed} {unconfirmed === 1 ? "periodo cuya fecha límite ya pasó" : "periodos cuya fecha límite ya pasó"} sin confirmar. Dime si los
            pagaste para que la app sepa cuál es tu siguiente pago.
          </Notice>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-5">
        <div className="min-w-0 space-y-4 lg:col-span-3">
          <Card title={`Requieren atención (${attention.length})`}>
            {attention.length === 0 ? (
              <Empty>Todo al día.</Empty>
            ) : (
              <ul className="divide-y divide-line">
                {attention.map((r) => (
                  <CardPaymentItem key={r.accountId} r={r} />
                ))}
              </ul>
            )}
          </Card>
          <Card title="Próximos pagos">
            {next.length === 0 ? (
              <Empty>Sin pagos próximos confirmados.</Empty>
            ) : (
              <ul className="divide-y divide-line">
                {next.map((r) => (
                  <CardPaymentItem key={r.accountId} r={r} />
                ))}
              </ul>
            )}
            {zero.length > 0 && (
              <p className="mt-3 text-xs text-muted">Liquidadas y sin saldo: {zero.map((z) => z.name).join(", ")}.</p>
            )}
          </Card>
        </div>

        <Card title="Próximos 45 días" className="lg:col-span-2">
          {events.length === 0 ? (
            <Empty>Sin fechas.</Empty>
          ) : (
            <ol className="space-y-1.5">
              {events.map((e, i) => {
                const d = daysBetween(today, e.date);
                return (
                  <li key={i} className="flex items-center justify-between gap-2 text-sm">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className={cx("num w-20 shrink-0 text-xs", d <= 3 ? "font-semibold text-fg" : "text-muted")}>{formatDate(e.date).slice(0, 5)} · {d === 0 ? "hoy" : `${d} d`}</span>
                      <Link href={`/cuentas/${e.accountId}`} className="truncate hover:underline">
                        {e.card}
                      </Link>
                    </span>
                    {e.kind === "pago" ? <Badge tone={d <= 3 ? "warn" : "info"}>Pago límite</Badge> : <Badge>Corte</Badge>}
                  </li>
                );
              })}
            </ol>
          )}
        </Card>
      </div>

      <Card title="Calendario de cada tarjeta" className="mt-4">
        <p className="mb-3 text-xs text-muted">
          Días del mes (1–31). Si un mes no tiene ese día se usa el último día del mes. La fecha límite es la siguiente vez que llega ese día después
          del corte (puede caer en el mes siguiente). Cada cambio queda en el historial.
        </p>
        <ul className="divide-y divide-line">
          {[...rows].sort((a, b) => a.name.localeCompare(b.name)).map((r) => (
            <li key={r.accountId} className="flex flex-wrap items-end justify-between gap-3 py-3">
              <div className="min-w-48">
                <Link href={`/cuentas/${r.accountId}`} className="text-sm font-medium hover:underline">{r.name}</Link>
                <div className="mt-0.5 text-xs text-muted">
                  Próximo corte {formatDate(r.nextCut)} → pago {formatDate(r.nextDue)}
                </div>
                <div className="mt-1">{r.certainty === "reportado" ? <Badge tone="warn">Por validar</Badge> : <Badge tone="pos">Validado</Badge>}</div>
              </div>
              <TermsForm accountId={r.accountId} statementDay={r.statementDay} dueDay={r.dueDay} certainty={r.certainty} />
            </li>
          ))}
          {missing.map((m) => (
            <li key={m.id} className="flex flex-wrap items-end justify-between gap-3 py-3">
              <div>
                <Link href={`/cuentas/${m.id}`} className="text-sm font-medium hover:underline">{m.name}</Link>
                <div className="mt-1"><Badge>Sin calendario</Badge></div>
              </div>
              <TermsForm accountId={m.id} />
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
