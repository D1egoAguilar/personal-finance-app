import Link from "next/link";
import { getDb } from "@/server/db/client";
import { evaluateStoredPurchase, financialContext, listGoals, listPurchases } from "@/server/services/planning";
import { formOptions } from "@/server/services/options";
import { savePurchaseAction } from "../actions";
import { ActionForm } from "@/components/action-form";
import { MoneyContext, VerdictBadges } from "@/components/planning-ui";
import { Badge, Card, Empty, PageHeader, cx } from "@/components/ui";
import { formatDate, monthOf, todayISO } from "@/domain/dates";
import { centsToInput, formatMoney } from "@/domain/money";

type Purchase = ReturnType<typeof listPurchases>[number];
const STATUS: Record<string, string> = { idea: "Idea", evaluando: "Evaluando", ahorrando: "Ahorrando", aprobada: "Aprobada", comprada: "Comprada", descartada: "Descartada" };
const METHOD: Record<string, string> = { contado: "De contado / débito", tarjeta: "Tarjeta (pago total)", msi: "Meses sin intereses", financiado: "Financiado con intereses" };

function PurchaseFields({ p, opts, goals }: { p?: Purchase; opts: ReturnType<typeof formOptions>; goals: { id: string; name: string }[] }) {
  const k = p?.id ?? "new";
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <div className="sm:col-span-2">
        <label className="label" htmlFor={`pn-${k}`}>¿Qué quieres comprar?</label>
        <input id={`pn-${k}`} name="name" required maxLength={120} className="input" defaultValue={p?.name} placeholder="Ej. Monitor, bicicleta, boletos" />
      </div>
      <div>
        <label className="label" htmlFor={`pp-${k}`}>Precio estimado</label>
        <input id={`pp-${k}`} name="price" required inputMode="decimal" className="input num" defaultValue={p ? centsToInput(p.estimatedPriceCents) : ""} placeholder="0.00" />
      </div>
      <div>
        <label className="label" htmlFor={`pr-${k}`}>Prioridad</label>
        <select id={`pr-${k}`} name="priority" className="input" defaultValue={p?.priority ?? 3}>
          <option value="1">1 · Alta (necesidad)</option>
          <option value="2">2</option>
          <option value="3">3 · Media</option>
          <option value="4">4</option>
          <option value="5">5 · Baja (gusto)</option>
        </select>
      </div>
      <div>
        <label className="label" htmlFor={`pm-${k}`}>¿Cómo la pagarías?</label>
        <select id={`pm-${k}`} name="paymentMethod" className="input" defaultValue={p?.paymentMethod ?? "contado"}>
          {Object.entries(METHOD).map(([v, l]) => (
            <option key={v} value={v}>{l}</option>
          ))}
        </select>
      </div>
      <div>
        <label className="label" htmlFor={`pmo-${k}`}>Meses (si es a meses)</label>
        <input id={`pmo-${k}`} name="months" type="number" min={2} max={60} className="input num" defaultValue={p?.msiMonths ?? ""} />
      </div>
      <div>
        <label className="label" htmlFor={`prt-${k}`}>Tasa anual % (si es financiado)</label>
        <input id={`prt-${k}`} name="ratePct" inputMode="decimal" className="input num" defaultValue={p?.annualRateBp ? String(p.annualRateBp / 100) : ""} />
      </div>
      <div>
        <label className="label" htmlFor={`pd-${k}`}>¿Para cuándo?</label>
        <input id={`pd-${k}`} name="desiredDate" type="date" className="input" defaultValue={p?.desiredDate ?? ""} />
      </div>
      <div>
        <label className="label" htmlFor={`pc-${k}`}>Categoría</label>
        <select id={`pc-${k}`} name="categoryId" className="input" defaultValue={p?.categoryId ?? ""}>
          <option value="">—</option>
          {opts.categories.filter((c) => c.kind === "expense").map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
      </div>
      <div>
        <label className="label" htmlFor={`pca-${k}`}>Tarjeta (si aplica)</label>
        <select id={`pca-${k}`} name="cardAccountId" className="input" defaultValue={p?.cardAccountId ?? ""}>
          <option value="">—</option>
          {opts.accounts.filter((a) => a.subtype === "credit_card").map((a) => (
            <option key={a.id} value={a.id}>{a.name}</option>
          ))}
        </select>
      </div>
      <div>
        <label className="label" htmlFor={`ps-${k}`}>Estado</label>
        <select id={`ps-${k}`} name="status" className="input" defaultValue={p?.status ?? "idea"}>
          {Object.entries(STATUS).map(([v, l]) => (
            <option key={v} value={v}>{l}</option>
          ))}
        </select>
      </div>
      <div>
        <label className="label" htmlFor={`pg-${k}`}>Meta de ahorro (opcional)</label>
        <select id={`pg-${k}`} name="goalId" className="input" defaultValue={p?.goalId ?? ""}>
          <option value="">—</option>
          {goals.map((g) => (
            <option key={g.id} value={g.id}>{g.name}</option>
          ))}
        </select>
      </div>
      <div className="sm:col-span-2">
        <label className="label" htmlFor={`pu-${k}`}>Enlace (opcional)</label>
        <input id={`pu-${k}`} name="url" type="url" className="input" defaultValue={p?.url ?? ""} placeholder="https://" />
      </div>
      <div className="sm:col-span-2 lg:col-span-4">
        <label className="label" htmlFor={`pno-${k}`}>Notas</label>
        <input id={`pno-${k}`} name="notes" className="input" defaultValue={p?.notes ?? ""} />
      </div>
    </div>
  );
}

export default async function ComprasPage() {
  const db = await getDb();
  const today = todayISO();
  const ctx = financialContext(db, today);
  const purchases = listPurchases(db);
  const opts = formOptions(db);
  const goals = listGoals(db, today).filter((g) => g.status === "activa").map((g) => ({ id: g.id, name: g.name }));
  const open = purchases.filter((p) => p.status !== "comprada" && p.status !== "descartada");
  const closed = purchases.filter((p) => p.status === "comprada" || p.status === "descartada");

  return (
    <>
      <PageHeader
        title="Compras planeadas"
        subtitle="Anota lo que quieres antes de comprarlo. La app te dice si puedes y si te conviene ahora, con tus números reales. Tú decides."
      />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="min-w-0 space-y-4 lg:col-span-2">
          {open.length === 0 && <Empty>No hay compras en evaluación. Agrega abajo lo que estés pensando comprar.</Empty>}
          {open.map((p) => {
            const r = evaluateStoredPurchase(db, p.id, ctx);
            return (
              <Card
                key={p.id}
                title={
                  <span className="flex flex-wrap items-center gap-2">
                    {p.url ? <a href={p.url} target="_blank" rel="noreferrer" className="hover:underline">{p.name}</a> : p.name}
                    <Badge>{STATUS[p.status]}</Badge>
                  </span>
                }
                action={<span className="num text-sm font-semibold">{formatMoney(p.estimatedPriceCents)}</span>}
              >
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                  <span>
                    {METHOD[p.paymentMethod]}
                    {p.msiMonths && <> · {p.msiMonths} meses</>}
                    {p.desiredDate && <> · para el {formatDate(p.desiredDate)}</>}
                    {p.categoryName && <> · {p.categoryName}</>} · prioridad {p.priority}
                  </span>
                  <VerdictBadges canAfford={r.canAfford} convenience={r.convenience} />
                </div>
                <dl className="mb-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                  <div><dt className="text-xs text-muted">Margen hoy</dt><dd className={cx("num", r.safeToSpendCents < 0 && "text-neg")}>{formatMoney(r.safeToSpendCents)}</dd></div>
                  <div><dt className="text-xs text-muted">{r.monthlyPaymentCents ? "Cuota mensual" : "Te quedaría disponible"}</dt><dd className="num">{formatMoney(r.monthlyPaymentCents ?? r.cashAfterCents)}</dd></div>
                  <div><dt className="text-xs text-muted">Intereses</dt><dd className="num">{formatMoney(r.financingInterestCents)}</dd></div>
                  <div><dt className="text-xs text-muted">La recuperas en</dt><dd>{r.recoveryMonths !== null ? `~${r.recoveryMonths} mes(es)` : "—"}</dd></div>
                </dl>
                <ul className="space-y-1 text-sm">
                  {r.notes.map((n, i) => (
                    <li key={i} className={cx("flex gap-2", n.tone === "neg" && "text-neg", n.tone === "warn" && "text-warn", n.tone === "pos" && "text-pos")}>
                      <span aria-hidden>•</span>
                      <span>{n.text}</span>
                    </li>
                  ))}
                </ul>
                <div className="mt-3 flex flex-wrap gap-2 text-xs">
                  <Link
                    className="btn-ghost px-2.5 py-1 text-xs"
                    href={`/simulador?compra=${centsToInput(p.estimatedPriceCents)}&compraMes=${monthOf(p.desiredDate ?? today)}&compraMsi=${p.paymentMethod === "msi" ? (p.msiMonths ?? 1) : 1}`}
                  >
                    Simular su efecto a 12 meses
                  </Link>
                </div>
                <details className="mt-2">
                  <summary className="cursor-pointer text-xs text-accent">Editar / cambiar estado</summary>
                  <ActionForm action={savePurchaseAction} className="mt-3 space-y-3">
                    <input type="hidden" name="id" value={p.id} />
                    <PurchaseFields p={p} opts={opts} goals={goals} />
                    <button className="btn-ghost" type="submit">Guardar</button>
                  </ActionForm>
                </details>
              </Card>
            );
          })}

          <Card title="Nueva compra a evaluar">
            <ActionForm action={savePurchaseAction} resetOnSuccess className="space-y-3">
              <PurchaseFields opts={opts} goals={goals} />
              <button className="btn-primary" type="submit">Agregar y evaluar</button>
            </ActionForm>
          </Card>

          {closed.length > 0 && (
            <Card title="Compradas y descartadas">
              <ul className="divide-y divide-line text-sm">
                {closed.map((p) => (
                  <li key={p.id} className="flex justify-between gap-2 py-2">
                    <span>{p.name} <Badge>{STATUS[p.status]}</Badge></span>
                    <span className="num text-muted">{formatMoney(p.estimatedPriceCents)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
        <div className="min-w-0">
          <MoneyContext ctx={ctx} />
        </div>
      </div>
    </>
  );
}
