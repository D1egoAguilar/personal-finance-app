import Link from "next/link";
import { getDb } from "@/server/db/client";
import { runSimulator } from "@/server/services/planning";
import { SimulationChart } from "@/components/charts";
import { Badge, Card, Notice, PageHeader, cx } from "@/components/ui";
import { formatMonth, formatMonthShort, isMonth, monthOf, todayISO } from "@/domain/dates";
import { centsToInput, formatMoney, parseMoney } from "@/domain/money";
import type { Strategy } from "@/domain/simulator";

type SP = Promise<Record<string, string | undefined>>;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function money(v: string | undefined, fallback: number): number {
  if (!v || !v.trim()) return fallback;
  try {
    return Math.max(0, parseMoney(v));
  } catch {
    return fallback;
  }
}

export default async function SimuladorPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const db = await getDb();
  const today = todayISO();
  // Valores por defecto a partir de tus datos
  const probe = runSimulator(db, today, { months: 1, incomeCents: null, variableCents: 0, savingsCents: 0, extraCents: 0, strategy: "avalancha", useCashAboveFloor: false, floorCents: 0, purchase: null });
  const ctx = probe.ctx;
  const months = [6, 12, 24].includes(Number(sp.meses)) ? Number(sp.meses) : 12;
  const strategy: Strategy = sp.estrategia === "bola_nieve" || sp.estrategia === "minimos" ? sp.estrategia : "avalancha";
  const variableCents = money(sp.variable, ctx.variableCents ?? 0);
  const incomeCents = sp.ingreso ? money(sp.ingreso, 0) : null;
  const savingsCents = money(sp.ahorro, 0);
  const extraCents = money(sp.extra, 0);
  const useCash = sp.usarCaja !== "0";
  const floorCents = money(sp.colchon, ctx.reserveCents);
  const purchaseAmount = money(sp.compra, 0);
  const purchase =
    purchaseAmount > 0
      ? { amountCents: purchaseAmount, month: sp.compraMes && isMonth(sp.compraMes) ? sp.compraMes : monthOf(today), msiMonths: Math.max(1, Number(sp.compraMsi) || 1) }
      : null;
  const view = sp.escenario === "conservador" || sp.escenario === "optimista" ? sp.escenario : "normal";

  const sim = runSimulator(db, today, { months, incomeCents, variableCents, savingsCents, extraCents, strategy, useCashAboveFloor: useCash, floorCents, purchase });
  const chosen = sim.scenarios.find((s) => s.key === view)!;
  const qs = (patch: Record<string, string>) => {
    const p = new URLSearchParams(Object.entries(sp).filter(([, v]) => v !== undefined) as [string, string][]);
    for (const [k, v] of Object.entries(patch)) p.set(k, v);
    return `/simulador?${p.toString()}`;
  };

  return (
    <>
      <PageHeader title="Simulador" subtitle="Proyección mes a mes con tus saldos, cuotas y recurrentes. Es un escenario, no un dato real: cambia los supuestos y compara." />

      {ctx.variableCents === null && !sp.variable && (
        <div className="mb-4">
          <Notice>Falta tu gasto variable mensual (comida, transporte, salidas). Captúralo abajo; con $0 la proyección es demasiado optimista.</Notice>
        </div>
      )}
      {sim.assumedRates.length > 0 && (
        <p className="mb-3 text-xs text-muted">Tasa desconocida (se asume 0%): {sim.assumedRates.join(", ")}. Captúrala en la cuenta si la sabes.</p>
      )}

      <Card title="Supuestos" className="mb-4">
        <form method="get" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <input type="hidden" name="escenario" value={view} />
          <div>
            <label className="label" htmlFor="ingreso">Ingreso mensual (vacío = tus recurrentes)</label>
            <input id="ingreso" name="ingreso" inputMode="decimal" className="input num" defaultValue={sp.ingreso ?? ""} placeholder={centsToInput(ctx.typicalMonth.incomeCents)} />
          </div>
          <div>
            <label className="label" htmlFor="variable">Gasto variable mensual</label>
            <input id="variable" name="variable" inputMode="decimal" className="input num" defaultValue={centsToInput(variableCents)} />
          </div>
          <div>
            <label className="label" htmlFor="ahorro">Aportación al ahorro / mes</label>
            <input id="ahorro" name="ahorro" inputMode="decimal" className="input num" defaultValue={savingsCents ? centsToInput(savingsCents) : ""} placeholder="0.00" />
          </div>
          <div>
            <label className="label" htmlFor="extra">Pago extra a deudas / mes</label>
            <input id="extra" name="extra" inputMode="decimal" className="input num" defaultValue={extraCents ? centsToInput(extraCents) : ""} placeholder="0.00" />
          </div>
          <div>
            <label className="label" htmlFor="estrategia">Estrategia de pago</label>
            <select id="estrategia" name="estrategia" className="input" defaultValue={strategy}>
              <option value="avalancha">Avalancha (primero la tasa más alta)</option>
              <option value="bola_nieve">Bola de nieve (primero la más chica)</option>
              <option value="minimos">Solo mínimos</option>
            </select>
          </div>
          <div>
            <label className="label" htmlFor="usarCaja">¿Usar la caja por encima del colchón para pagar deudas?</label>
            <select id="usarCaja" name="usarCaja" className="input" defaultValue={useCash ? "1" : "0"}>
              <option value="1">Sí</option>
              <option value="0">No</option>
            </select>
          </div>
          <div>
            <label className="label" htmlFor="colchon">Colchón que no se toca</label>
            <input id="colchon" name="colchon" inputMode="decimal" className="input num" defaultValue={centsToInput(floorCents)} />
          </div>
          <div>
            <label className="label" htmlFor="meses">Horizonte</label>
            <select id="meses" name="meses" className="input" defaultValue={String(months)}>
              <option value="6">6 meses</option>
              <option value="12">12 meses</option>
              <option value="24">24 meses</option>
            </select>
          </div>
          <fieldset className="grid gap-3 rounded-xl border border-line p-3 sm:col-span-2 sm:grid-cols-3 lg:col-span-4">
            <legend className="px-1 text-xs font-medium text-muted">¿Y si compro algo? (opcional)</legend>
            <div>
              <label className="label" htmlFor="compra">Monto</label>
              <input id="compra" name="compra" inputMode="decimal" className="input num" defaultValue={sp.compra ?? ""} placeholder="ej. 5000" />
            </div>
            <div>
              <label className="label" htmlFor="compraMes">Mes</label>
              <input id="compraMes" name="compraMes" type="month" className="input" defaultValue={purchase?.month ?? monthOf(today)} />
            </div>
            <div>
              <label className="label" htmlFor="compraMsi">Meses sin intereses (1 = contado)</label>
              <input id="compraMsi" name="compraMsi" type="number" min={1} max={48} className="input num" defaultValue={purchase?.msiMonths ?? 1} />
            </div>
          </fieldset>
          <div className="flex gap-2 sm:col-span-2 lg:col-span-4">
            <button className="btn-primary" type="submit">Simular</button>
            <Link href="/simulador" className="btn-ghost">Restablecer</Link>
          </div>
        </form>
      </Card>

      <div className="mb-4 grid gap-3 md:grid-cols-3">
        {sim.scenarios.map((s) => {
          const r = s.result;
          const last = r.rows.at(-1)!;
          return (
            <Link key={s.key} href={qs({ escenario: s.key })} className={cx("card block p-4 transition hover:border-accent", s.key === view && "border-accent ring-2 ring-accent/20")}>
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold">{s.label}</span>
                <span className="text-xs text-muted">ingreso ×{s.incomeFactor} · variable ×{s.variableFactor}</span>
              </div>
              <dl className="mt-3 space-y-1 text-sm">
                <div className="flex justify-between"><dt className="text-muted">Sin deudas con interés</dt><dd>{r.debtFreeMonth ? cap(formatMonth(r.debtFreeMonth)) : <Badge tone="warn">no en el periodo</Badge>}</dd></div>
                <div className="flex justify-between"><dt className="text-muted">Intereses pagados</dt><dd className="num text-neg">{formatMoney(r.totalInterestCents)}</dd></div>
                <div className="flex justify-between"><dt className="text-muted">Caja al final</dt><dd className="num">{formatMoney(last.cashCents)}</dd></div>
                <div className="flex justify-between"><dt className="text-muted">Ahorro al final</dt><dd className="num text-pos">{formatMoney(last.savingsCents)}</dd></div>
                <div className="flex justify-between"><dt className="text-muted">Punto más bajo de caja</dt><dd className={cx("num", r.minCashCents < 0 && "text-neg")}>{formatMoney(r.minCashCents)}</dd></div>
              </dl>
              {r.firstShortfallMonth && <p className="mt-2 text-xs text-neg">Te faltaría dinero en {formatMonth(r.firstShortfallMonth)}.</p>}
            </Link>
          );
        })}
      </div>

      <Card title={`Escenario ${chosen.label.toLowerCase()} · mes a mes`}>
        <SimulationChart data={chosen.result.rows} />
        <div className="mt-4 -mx-5 overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-muted">
                <th className="px-5 py-2 font-medium">Mes</th>
                <th className="py-2 text-right font-medium">Pagado a deudas</th>
                <th className="py-2 text-right font-medium">Intereses</th>
                <th className="py-2 text-right font-medium">Deuda</th>
                <th className="py-2 text-right font-medium">Ahorro</th>
                <th className="px-5 py-2 text-right font-medium">Caja</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {chosen.result.rows.map((r) => (
                <tr key={r.month}>
                  <td className="px-5 py-1.5">{formatMonthShort(r.month)}</td>
                  <td className="num py-1.5 text-right">{formatMoney(r.paidToDebtCents)}</td>
                  <td className={cx("num py-1.5 text-right", r.interestCents > 0 && "text-neg")}>{formatMoney(r.interestCents)}</td>
                  <td className="num py-1.5 text-right">{formatMoney(r.debtCents)}</td>
                  <td className="num py-1.5 text-right text-pos">{formatMoney(r.savingsCents)}</td>
                  <td className={cx("num px-5 py-1.5 text-right font-medium", r.cashCents < 0 && "text-neg")}>{formatMoney(r.cashCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-muted">
          Supuestos: deuda revolvente = saldo de cada tarjeta menos lo que está en planes a meses; pago mínimo estimado = 5% del saldo (mínimo $200); interés
          mensual = tasa anual ÷ 12 sobre lo que queda después de pagar; las cuotas a meses y los recurrentes salen de tus registros. Los bancos calculan
          mínimos e intereses con reglas propias: úsalo para comparar caminos, no como cifra exacta.
        </p>
      </Card>
    </>
  );
}
