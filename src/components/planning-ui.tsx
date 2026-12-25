import type { FinancialContext } from "@/server/services/planning";
import { savePlanningSettingsAction } from "@/app/actions";
import { ActionForm } from "./action-form";
import { Badge, Card, cx } from "./ui";
import { formatDate } from "@/domain/dates";
import { centsToInput, formatMoney } from "@/domain/money";

/** Gráfica mínima (SVG en servidor) de un acumulado en el tiempo. */
export function Sparkline({ points, target }: { points: { date: string; cents: number }[]; target: number }) {
  if (points.length < 2) return null;
  const w = 240;
  const h = 48;
  const max = Math.max(target, ...points.map((p) => p.cents), 1);
  const xs = (i: number) => (i / (points.length - 1)) * w;
  const ys = (c: number) => h - (Math.max(0, c) / max) * h;
  const d = points.map((p, i) => `${i ? "L" : "M"}${xs(i).toFixed(1)},${ys(p.cents).toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-12 w-full max-w-60" role="img" aria-label="Progreso histórico">
      <line x1="0" x2={w} y1={ys(target)} y2={ys(target)} stroke="var(--line)" strokeDasharray="4 3" />
      <path d={d} fill="none" stroke="var(--pos)" strokeWidth="2" />
    </svg>
  );
}

/** "¿Cuánto puedo gastar sin poner en riesgo nada?" con el desglose y los supuestos editables. */
export function MoneyContext({ ctx }: { ctx: FinancialContext }) {
  const safe = ctx.safeToSpendCents;
  return (
    <Card title="Tu margen real hoy">
      <div className={cx("num text-2xl font-semibold", safe < 0 ? "text-neg" : "text-pos")}>{formatMoney(safe)}</div>
      <p className="mt-1 text-xs text-muted">
        Lo que podrías gastar hoy sin dejar de cubrir los próximos 30 días ni tocar tu colchón. {safe < 0 && "Negativo = los próximos 30 días ya comprometen más de lo que tienes."}
      </p>
      <dl className="mt-3 space-y-1 text-sm">
        <div className="flex justify-between"><dt>Disponible hoy</dt><dd className="num">{formatMoney(ctx.liquidCents)}</dd></div>
        <div className="flex justify-between"><dt>− Pagos próximos 30 días</dt><dd className="num text-neg">{formatMoney(ctx.next30.outflowsCents)}</dd></div>
        <div className="flex justify-between"><dt>+ Ingresos próximos 30 días</dt><dd className="num text-pos">{formatMoney(ctx.next30.inflowsCents)}</dd></div>
        <div className="flex justify-between"><dt>− Colchón {ctx.reserveIsDefault && <span className="text-xs text-muted">(1 mes de fijos y cuotas)</span>}</dt><dd className="num text-neg">{formatMoney(ctx.reserveCents)}</dd></div>
        <div className="flex justify-between border-t border-line pt-1 text-xs text-muted"><dt>Excedente mensual típico</dt><dd className="num">{formatMoney(ctx.monthlySurplusCents)}</dd></div>
      </dl>
      <details className="mt-3">
        <summary className="cursor-pointer text-xs text-accent">Ver los pagos de los próximos 30 días ({ctx.next30.lines.length})</summary>
        <ul className="mt-2 space-y-1 text-xs">
          {ctx.next30.lines.map((l, i) => (
            <li key={i} className="flex justify-between gap-2">
              <span>
                <span className="num text-muted">{formatDate(l.date).slice(0, 5)}</span> {l.label} <span className="text-muted">· {l.basis}</span>
              </span>
              <span className={cx("num", l.kind === "ingreso" ? "text-pos" : "")}>{l.kind === "ingreso" ? "+" : "−"}{formatMoney(l.amountCents)}</span>
            </li>
          ))}
        </ul>
      </details>
      {ctx.variableCents === null && (
        <p className="mt-3 rounded-lg bg-warn-bg px-3 py-2 text-xs text-warn">
          Falta tu <strong>gasto variable mensual</strong> (comida, transporte, salidas). Sin él, el excedente mensual sale más alto de lo real.
        </p>
      )}
      <details className="mt-3" open={ctx.variableCents === null}>
        <summary className="cursor-pointer text-xs text-accent">Supuestos</summary>
        <ActionForm action={savePlanningSettingsAction} className="mt-2 grid grid-cols-2 gap-2">
          <div>
            <label className="label" htmlFor="variable">Gasto variable al mes</label>
            <input id="variable" name="variable" inputMode="decimal" className="input num" defaultValue={ctx.variableCents !== null ? centsToInput(ctx.variableCents) : ""} placeholder="ej. 5000" />
          </div>
          <div>
            <label className="label" htmlFor="reserve">Colchón mínimo</label>
            <input id="reserve" name="reserve" inputMode="decimal" className="input num" defaultValue={ctx.reserveIsDefault ? "" : centsToInput(ctx.reserveCents)} placeholder={centsToInput(ctx.reserveCents)} />
          </div>
          <button className="btn-ghost col-span-2" type="submit">Guardar supuestos</button>
        </ActionForm>
        <p className="mt-2 text-xs text-muted">
          Las tarjetas se cuentan con el pago para no generar intereses si hay estado de cuenta; si no, con su saldo revolvente (suponer que pagas completo).
          {ctx.debts.some((d) => d.rateAssumed) && <> Tasa desconocida (se asume 0%): {ctx.debts.filter((d) => d.rateAssumed).map((d) => d.name).join(", ")}.</>}
        </p>
      </details>
    </Card>
  );
}

export const VERDICT = {
  canAfford: {
    si: { label: "Puedes", tone: "pos" },
    ajustado: { label: "Puedes, ajustado", tone: "warn" },
    no: { label: "Hoy no alcanza", tone: "neg" },
  },
  convenience: {
    buen_momento: { label: "Buen momento", tone: "pos" },
    considera_esperar: { label: "Considera esperar", tone: "warn" },
    mejor_esperar: { label: "Mejor esperar", tone: "neg" },
  },
} as const;

export function VerdictBadges({ canAfford, convenience }: { canAfford: keyof typeof VERDICT.canAfford; convenience: keyof typeof VERDICT.convenience }) {
  const a = VERDICT.canAfford[canAfford];
  const c = VERDICT.convenience[convenience];
  return (
    <span className="flex flex-wrap gap-1">
      <Badge tone={a.tone}>¿Puedo? {a.label}</Badge>
      <Badge tone={c.tone}>¿Me conviene? {c.label}</Badge>
    </span>
  );
}
