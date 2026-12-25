import Link from "next/link";
import type { CardPaymentRow } from "@/server/services/cards";
import { markCycleAction } from "@/app/actions";
import { ActionForm } from "./action-form";
import { Badge, cx } from "./ui";
import { formatDate } from "@/domain/dates";
import { formatMoney } from "@/domain/money";

export function stateBadge(r: Pick<CardPaymentRow, "state" | "daysLeft">) {
  const d = r.daysLeft;
  const when = d < 0 ? `venció hace ${-d} d` : d === 0 ? "vence HOY" : d === 1 ? "vence mañana" : `en ${d} días`;
  switch (r.state) {
    case "vencido":
      return <Badge tone="neg">Vencido sin pagar · {when}</Badge>;
    case "vencido_sin_confirmar":
      return <Badge tone="warn">¿Lo pagaste? · {when}</Badge>;
    case "por_pagar":
      return <Badge tone={d <= 1 ? "neg" : d <= 5 ? "warn" : "info"}>Por pagar · {when}</Badge>;
    case "proximo":
      return <Badge tone={d <= 3 ? "warn" : "neutral"}>Próximo · {when}</Badge>;
    case "sin_saldo":
      return <Badge tone="pos">Sin saldo</Badge>;
  }
}

export function needsAttention(r: CardPaymentRow, horizonDays = 35) {
  if (r.state === "sin_saldo") return false;
  if (r.state === "vencido" || r.state === "vencido_sin_confirmar" || r.state === "por_pagar") return true;
  return r.daysLeft <= horizonDays;
}

function MarkButtons({ r }: { r: CardPaymentRow }) {
  if (r.state === "proximo" || r.state === "sin_saldo") return null;
  const overdue = r.daysLeft < 0;
  return (
    <ActionForm action={markCycleAction} className="flex flex-wrap items-center gap-1.5" messageClassName="w-full">
      <input type="hidden" name="accountId" value={r.accountId} />
      <input type="hidden" name="closingDate" value={r.closingDate} />
      <input type="hidden" name="dueDate" value={r.dueDate} />
      <button type="submit" name="status" value="pagado" className="btn-primary px-2.5 py-1 text-xs">
        Ya lo pagué
      </button>
      <button type="submit" name="status" value="pago_minimo" className="btn-ghost px-2.5 py-1 text-xs">
        Pagué el mínimo
      </button>
      <button type="submit" name="status" value="sin_saldo" className="btn-ghost px-2.5 py-1 text-xs">
        No había saldo
      </button>
      {overdue && r.state !== "vencido" && (
        <button type="submit" name="status" value="no_pagado" className="btn-ghost px-2.5 py-1 text-xs">
          No lo pagué
        </button>
      )}
    </ActionForm>
  );
}

/** Fila de pago de tarjeta (dashboard y página de pagos). */
export function CardPaymentItem({ r, compact }: { r: CardPaymentRow; compact?: boolean }) {
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <Link href={`/cuentas/${r.accountId}`} className="text-sm font-medium hover:underline">
            {r.name}
            {r.last4 && <span className="ml-1 text-muted">••••{r.last4}</span>}
          </Link>
          <div className="mt-0.5 text-xs text-muted">
            Pago límite <span className={cx("font-medium", r.daysLeft <= 3 && r.state !== "sin_saldo" ? "text-fg" : "")}>{formatDate(r.dueDate)}</span>{" "}
            · corte {formatDate(r.closingDate)}
            {r.debtStatus === "activa" && r.balanceCents > 0 && <> · deuda {formatMoney(r.balanceCents)}</>}
            {r.dueFromStatement ? <> · según estado de cuenta</> : r.certainty === "reportado" && !compact && <> · días por validar</>}
          </div>
          {(r.noInterestPaymentCents !== null || r.minimumPaymentCents !== null) && (
            <div className="mt-1 flex flex-wrap gap-x-4 text-xs">
              {r.noInterestPaymentCents !== null && (
                <span>
                  Para no generar intereses: <strong className="num">{formatMoney(r.noInterestPaymentCents)}</strong>
                </span>
              )}
              {r.minimumPaymentCents !== null && <span className="text-muted">Mínimo: {formatMoney(r.minimumPaymentCents)}</span>}
            </div>
          )}
          {r.ledgerPaymentCents > 0 && r.state !== "proximo" && (
            <div className="mt-0.5 text-xs text-pos">Registraste un pago de {formatMoney(r.ledgerPaymentCents)} en este periodo.</div>
          )}
          {r.state === "proximo" && r.lastMark === "pago_minimo" && (
            <div className="mt-0.5 text-xs text-warn">
              El periodo anterior pagaste el mínimo: el saldo restante está generando intereses.
            </div>
          )}
          {r.state === "vencido" && (
            <div className="mt-0.5 text-xs text-neg">Paga lo antes posible: cada día suma intereses y puede generar comisión.</div>
          )}
        </div>
        {stateBadge(r)}
      </div>
      <div className="mt-2">
        <MarkButtons r={r} />
      </div>
    </li>
  );
}
