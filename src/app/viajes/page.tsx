import Link from "next/link";
import { getDb } from "@/server/db/client";
import { listGoals, listTrips } from "@/server/services/planning";
import { saveTripAction } from "../actions";
import { ActionForm } from "@/components/action-form";
import { Badge, Card, Empty, Money, PageHeader, Progress, cx } from "@/components/ui";
import { formatDate, todayISO } from "@/domain/dates";
import { centsToInput, formatMoney } from "@/domain/money";
import { TRIP_BUCKETS } from "@/server/db/schema";

type Trip = ReturnType<typeof listTrips>[number];
const BUCKET: Record<(typeof TRIP_BUCKETS)[number], string> = {
  transporte: "Transporte",
  hospedaje: "Hospedaje",
  alimentacion: "Alimentación",
  actividades: "Entradas y actividades",
  adicionales: "Gastos adicionales",
  imprevistos: "Fondo de imprevistos",
};
const STATUS: Record<string, string> = { planeado: "Planeado", ahorrando: "Ahorrando", en_curso: "En curso", terminado: "Terminado", cancelado: "Cancelado" };

function TripFields({ t, goals }: { t?: Trip; goals: { id: string; name: string }[] }) {
  const k = t?.id ?? "new";
  const planned = (b: string) => t?.items.find((i) => i.bucket === b)?.plannedCents;
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label className="label" htmlFor={`tn-${k}`}>Nombre</label>
          <input id={`tn-${k}`} name="name" required maxLength={80} className="input" defaultValue={t?.name} placeholder="Ej. Fin de semana en Oaxaca" />
        </div>
        <div>
          <label className="label" htmlFor={`td-${k}`}>Destino</label>
          <input id={`td-${k}`} name="destination" className="input" defaultValue={t?.destination ?? ""} />
        </div>
        <div>
          <label className="label" htmlFor={`ts-${k}`}>Salida</label>
          <input id={`ts-${k}`} name="startDate" type="date" required className="input" defaultValue={t?.startDate} />
        </div>
        <div>
          <label className="label" htmlFor={`te-${k}`}>Regreso</label>
          <input id={`te-${k}`} name="endDate" type="date" className="input" defaultValue={t?.endDate ?? ""} />
        </div>
        <div>
          <label className="label" htmlFor={`tst-${k}`}>Estado</label>
          <select id={`tst-${k}`} name="status" className="input" defaultValue={t?.status ?? "planeado"}>
            {Object.entries(STATUS).map(([v, l]) => (
              <option key={v} value={v}>{l}</option>
            ))}
          </select>
        </div>
        <div className="sm:col-span-2">
          <label className="label" htmlFor={`tg-${k}`}>Meta de ahorro vinculada</label>
          <select id={`tg-${k}`} name="goalId" className="input" defaultValue={t?.goalId ?? ""}>
            <option value="">— (crea una meta tipo “Viaje” en Metas para ir apartando)</option>
            {goals.map((g) => (
              <option key={g.id} value={g.id}>{g.name}</option>
            ))}
          </select>
        </div>
      </div>
      <fieldset className="grid gap-3 rounded-xl border border-line p-3 sm:grid-cols-3">
        <legend className="px-1 text-xs font-medium text-muted">Presupuesto por rubro</legend>
        {TRIP_BUCKETS.map((b) => (
          <div key={b}>
            <label className="label" htmlFor={`i_${b}-${k}`}>{BUCKET[b]}</label>
            <input id={`i_${b}-${k}`} name={`i_${b}`} inputMode="decimal" className="input num" defaultValue={planned(b) ? centsToInput(planned(b)!) : ""} placeholder="0.00" />
          </div>
        ))}
      </fieldset>
      <div>
        <label className="label" htmlFor={`tno-${k}`}>Notas</label>
        <input id={`tno-${k}`} name="notes" className="input" defaultValue={t?.notes ?? ""} />
      </div>
    </div>
  );
}

export default async function ViajesPage() {
  const db = await getDb();
  const today = todayISO();
  const tripList = listTrips(db, today);
  const goals = listGoals(db, today).filter((g) => g.status === "activa").map((g) => ({ id: g.id, name: g.name }));
  return (
    <>
      <PageHeader
        title="Viajes"
        subtitle="Arma el presupuesto, mira cuánto apartar por quincena y, al volver, compáralo con lo que realmente gastaste."
      />
      <div className="grid gap-4 lg:grid-cols-2">
        {tripList.length === 0 && <Empty>Aún no planeas viajes.</Empty>}
        {tripList.map((t) => {
          const over = t.actualCents > t.plannedCents && t.plannedCents > 0;
          return (
            <Card
              key={t.id}
              title={
                <span className="flex flex-wrap items-center gap-2">
                  {t.name}
                  <Badge>{STATUS[t.status]}</Badge>
                </span>
              }
              action={<span className="text-xs text-muted">{formatDate(t.startDate)}{t.endDate && ` → ${formatDate(t.endDate)}`}</span>}
            >
              <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                <div><div className="text-xs text-muted">Presupuesto</div><div className="num font-semibold">{formatMoney(t.plannedCents)}</div></div>
                <div><div className="text-xs text-muted">Ahorrado {t.goalName ? "" : "(sin meta)"}</div><div className="num">{formatMoney(t.savedCents)}</div></div>
                <div><div className="text-xs text-muted">Por quincena</div><div className="num font-semibold text-accent">{t.perQuincenaCents !== null ? formatMoney(t.perQuincenaCents) : "—"}</div><div className="text-xs text-muted">{t.quincenas} quincenas</div></div>
                <div><div className="text-xs text-muted">Por mes</div><div className="num">{t.perMonthCents !== null ? formatMoney(t.perMonthCents) : "—"}</div></div>
              </div>
              {t.plannedCents > 0 && <div className="mt-3"><Progress value={t.savedCents / t.plannedCents} tone="pos" /></div>}
              <div className="mt-4 -mx-5 overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-line text-left text-xs text-muted">
                      <th className="px-5 py-1.5 font-medium">Rubro</th>
                      <th className="px-5 py-1.5 text-right font-medium">Planeado</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {t.items.map((i) => (
                      <tr key={i.id}>
                        <td className="px-5 py-1.5">{BUCKET[i.bucket]}</td>
                        <td className="num px-5 py-1.5 text-right">{formatMoney(i.plannedCents)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-3 rounded-xl bg-surface-2 px-3 py-2 text-sm">
                <div className="flex justify-between">
                  <span>Gasto real registrado</span>
                  <span className={cx("num font-semibold", over && "text-neg")}>{formatMoney(t.actualCents)}</span>
                </div>
                {t.actualByCategory.length > 0 && (
                  <ul className="mt-1 space-y-0.5 text-xs text-muted">
                    {t.actualByCategory.map((a) => (
                      <li key={a.category} className="flex justify-between"><span>{a.category}</span><Money cents={a.cents} /></li>
                    ))}
                  </ul>
                )}
                <p className="mt-1 text-xs text-muted">
                  Para que un gasto cuente aquí, al registrarlo en <Link href="/movimientos#nuevo" className="underline">Movimientos</Link> elige este viaje en “Más detalles”.
                  {over && ` Te pasaste por ${formatMoney(t.actualCents - t.plannedCents)}.`}
                </p>
              </div>
              <details className="mt-2">
                <summary className="cursor-pointer text-xs text-accent">Editar viaje</summary>
                <ActionForm action={saveTripAction} className="mt-3 space-y-3">
                  <input type="hidden" name="id" value={t.id} />
                  <TripFields t={t} goals={goals} />
                  <button className="btn-ghost" type="submit">Guardar</button>
                </ActionForm>
              </details>
            </Card>
          );
        })}
      </div>
      <Card title="Nuevo viaje" className="mt-4">
        <ActionForm action={saveTripAction} resetOnSuccess className="space-y-3">
          <TripFields goals={goals} />
          <button className="btn-primary" type="submit">Crear viaje</button>
        </ActionForm>
      </Card>
    </>
  );
}
