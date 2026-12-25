import { getDb } from "@/server/db/client";
import { listGoals, type GoalRow } from "@/server/services/planning";
import { listAccounts } from "@/server/services/accounts";
import { contributeGoalAction, saveGoalAction } from "../actions";
import { ActionForm } from "@/components/action-form";
import { Sparkline } from "@/components/planning-ui";
import { Badge, Card, Empty, Money, PageHeader, Progress, Stat } from "@/components/ui";
import { formatDate, todayISO } from "@/domain/dates";
import { centsToInput, formatMoney, formatPercent } from "@/domain/money";
import { GOAL_KINDS } from "@/server/db/schema";

const KIND_LABEL: Record<string, string> = {
  emergencia: "Fondo de emergencia",
  viaje: "Viaje",
  equipo: "Equipo / tecnología",
  educacion: "Educación / carrera",
  proyecto: "Proyecto personal",
  compra: "Compra importante",
  otro: "Otro",
};
const PRIORITY = ["", "Alta", "Media-alta", "Media", "Media-baja", "Baja"];

function GoalFields({ g, assets }: { g?: GoalRow; assets: { id: string; name: string }[] }) {
  const k = g?.id ?? "new";
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <div>
        <label className="label" htmlFor={`gn-${k}`}>Nombre</label>
        <input id={`gn-${k}`} name="name" required maxLength={80} className="input" defaultValue={g?.name} placeholder="Ej. Fondo de emergencia" />
      </div>
      <div>
        <label className="label" htmlFor={`gk-${k}`}>Tipo</label>
        <select id={`gk-${k}`} name="kind" className="input" defaultValue={g?.kind ?? "otro"}>
          {GOAL_KINDS.map((x) => (
            <option key={x} value={x}>{KIND_LABEL[x]}</option>
          ))}
        </select>
      </div>
      <div>
        <label className="label" htmlFor={`gp-${k}`}>Prioridad</label>
        <select id={`gp-${k}`} name="priority" className="input" defaultValue={g?.priority ?? 3}>
          {[1, 2, 3, 4, 5].map((p) => (
            <option key={p} value={p}>{p} · {PRIORITY[p]}</option>
          ))}
        </select>
      </div>
      <div>
        <label className="label" htmlFor={`gt-${k}`}>Monto objetivo</label>
        <input id={`gt-${k}`} name="target" required inputMode="decimal" className="input num" defaultValue={g ? centsToInput(g.targetCents) : ""} placeholder="0.00" />
      </div>
      <div>
        <label className="label" htmlFor={`gd-${k}`}>Fecha deseada (opcional)</label>
        <input id={`gd-${k}`} name="targetDate" type="date" className="input" defaultValue={g?.targetDate ?? ""} />
      </div>
      <div>
        <label className="label" htmlFor={`gm-${k}`}>Aportación mensual planeada</label>
        <input id={`gm-${k}`} name="monthly" inputMode="decimal" className="input num" defaultValue={g?.monthlyContributionCents ? centsToInput(g.monthlyContributionCents) : ""} placeholder="0.00" />
      </div>
      <div className="sm:col-span-2">
        <label className="label" htmlFor={`ga-${k}`}>¿Dónde está el dinero?</label>
        <select id={`ga-${k}`} name="accountId" className="input" defaultValue={g?.accountId ?? ""}>
          <option value="">Apartado virtual (dentro de mi dinero disponible)</option>
          {assets.map((a) => (
            <option key={a.id} value={a.id}>Cuenta separada: {a.name}</option>
          ))}
        </select>
      </div>
      {g && (
        <div>
          <label className="label" htmlFor={`gs-${k}`}>Estado</label>
          <select id={`gs-${k}`} name="status" className="input" defaultValue={g.status}>
            <option value="activa">Activa</option>
            <option value="pausada">Pausada</option>
            <option value="cumplida">Cumplida</option>
            <option value="cancelada">Cancelada</option>
          </select>
        </div>
      )}
      <div className="sm:col-span-2 lg:col-span-3">
        <label className="label" htmlFor={`gde-${k}`}>Descripción</label>
        <input id={`gde-${k}`} name="description" className="input" defaultValue={g?.description ?? ""} />
      </div>
    </div>
  );
}

function GoalCard({ g, assets, liquid, today }: { g: GoalRow; assets: { id: string; name: string }[]; liquid: { id: string; name: string }[]; today: string }) {
  return (
    <Card
      title={
        <span className="flex flex-wrap items-center gap-2">
          {g.name}
          <Badge>{KIND_LABEL[g.kind]}</Badge>
          {g.status !== "activa" && <Badge tone={g.status === "cumplida" ? "pos" : "neutral"}>{g.status}</Badge>}
          {g.onTrack === false && <Badge tone="warn">No llega a tiempo</Badge>}
          {g.onTrack === true && <Badge tone="pos">En camino</Badge>}
        </span>
      }
      action={<span className="text-xs text-muted">Prioridad {g.priority}</span>}
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="num text-2xl font-semibold">{formatMoney(g.accumulatedCents)}</div>
          <div className="text-xs text-muted">de {formatMoney(g.targetCents)} · {formatPercent(g.ratio, 0)}</div>
        </div>
        <Sparkline points={g.history} target={g.targetCents} />
      </div>
      <div className="mt-3"><Progress value={g.ratio} tone={g.ratio >= 1 ? "pos" : "accent"} /></div>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
        <div><dt className="text-xs text-muted">Falta</dt><dd className="num">{formatMoney(g.remainingCents)}</dd></div>
        <div><dt className="text-xs text-muted">Fecha deseada</dt><dd>{g.targetDate ? formatDate(g.targetDate) : "—"}</dd></div>
        <div><dt className="text-xs text-muted">Necesitas al mes</dt><dd className="num">{g.requiredMonthlyCents !== null ? formatMoney(g.requiredMonthlyCents) : g.targetDate ? "fecha pasada" : "—"}</dd></div>
        <div>
          <dt className="text-xs text-muted">Con {g.monthlyContributionCents ? formatMoney(g.monthlyContributionCents) : "tu aportación"}/mes llegas</dt>
          <dd>{g.etaDate ? formatDate(g.etaDate) : "define aportación"}</dd>
        </div>
      </dl>
      <p className="mt-2 text-xs text-muted">
        {g.accountId ? <>Dinero separado en <strong>{g.accountName}</strong> (el acumulado es el saldo de esa cuenta).</> : <>Apartado virtual: el dinero sigue en tus cuentas, solo está etiquetado para esta meta.</>}
        {g.description && <> · {g.description}</>}
      </p>

      {g.status === "activa" && (
        <ActionForm action={contributeGoalAction} resetOnSuccess className="mt-3 flex flex-wrap items-end gap-2 rounded-xl border border-line p-3" messageClassName="w-full">
          <input type="hidden" name="goalId" value={g.id} />
          <div>
            <label className="label" htmlFor={`ca-${g.id}`}>Aportar</label>
            <input id={`ca-${g.id}`} name="amount" required inputMode="decimal" className="input num w-28" placeholder="0.00" />
          </div>
          <div>
            <label className="label" htmlFor={`cd-${g.id}`}>Fecha</label>
            <input id={`cd-${g.id}`} name="date" type="date" required className="input" defaultValue={today} />
          </div>
          {g.accountId && (
            <div>
              <label className="label" htmlFor={`cf-${g.id}`}>Desde / hacia</label>
              <select id={`cf-${g.id}`} name="fromAccountId" required className="input" defaultValue="">
                <option value="" disabled>Cuenta…</option>
                {liquid.map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
            </div>
          )}
          <label className="flex items-center gap-1.5 pb-2 text-xs"><input type="checkbox" name="retiro" /> Es un retiro</label>
          <button className="btn-primary" type="submit">Registrar</button>
        </ActionForm>
      )}

      {g.contributions.length > 0 && (
        <details className="mt-2">
          <summary className="cursor-pointer text-xs text-accent">Historial ({g.contributions.length})</summary>
          <ul className="mt-2 space-y-1 text-xs">
            {g.contributions.map((c) => (
              <li key={c.id} className="flex justify-between">
                <span>{formatDate(c.date)} {c.note && <span className="text-muted">· {c.note}</span>}</span>
                <Money cents={c.amountCents} signed />
              </li>
            ))}
          </ul>
        </details>
      )}
      <details className="mt-2">
        <summary className="cursor-pointer text-xs text-accent">Editar meta</summary>
        <ActionForm action={saveGoalAction} className="mt-3 space-y-3">
          <input type="hidden" name="id" value={g.id} />
          <GoalFields g={g} assets={assets} />
          <button className="btn-ghost" type="submit">Guardar</button>
        </ActionForm>
      </details>
    </Card>
  );
}

export default async function MetasPage() {
  const db = await getDb();
  const today = todayISO();
  const goalsList = listGoals(db, today);
  const accs = listAccounts(db);
  const assets = accs.filter((a) => a.kind === "asset" && a.subtype !== "receivable").map((a) => ({ id: a.id, name: a.name }));
  const liquid = accs.filter((a) => a.kind === "asset" && a.isLiquid).map((a) => ({ id: a.id, name: a.name }));
  const liquidCents = accs.filter((a) => a.kind === "asset" && a.isLiquid).reduce((s, a) => s + a.balanceCents, 0);
  const active = goalsList.filter((g) => g.status === "activa");
  const virtual = active.filter((g) => !g.accountId).reduce((s, g) => s + Math.max(0, g.accumulatedCents), 0);
  const monthly = active.reduce((s, g) => s + (g.monthlyContributionCents ?? 0), 0);

  return (
    <>
      <PageHeader title="Metas de ahorro" subtitle="Cada meta muestra cuánto falta, cuánto apartar al mes y cuándo llegarías con tu ritmo actual." />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Metas activas" value={active.length} />
        <Stat label="Acumulado" value={<Money cents={active.reduce((s, g) => s + g.accumulatedCents, 0)} />} hint={`de ${formatMoney(active.reduce((s, g) => s + g.targetCents, 0))}`} />
        <Stat label="Aportaciones planeadas" value={<Money cents={monthly} />} hint="al mes, sumando todas" />
        <Stat label="Disponible sin apartados" value={<Money cents={liquidCents - virtual} />} hint={`${formatMoney(virtual)} de tu disponible está apartado para metas`} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {goalsList.length === 0 && <Empty>Aún no tienes metas.</Empty>}
        {goalsList.map((g) => (
          <GoalCard key={g.id} g={g} assets={assets} liquid={liquid} today={today} />
        ))}
      </div>
      <Card title="Nueva meta" className="mt-4">
        <ActionForm action={saveGoalAction} resetOnSuccess className="space-y-3">
          <GoalFields assets={assets} />
          <button className="btn-primary" type="submit">Crear meta</button>
        </ActionForm>
      </Card>
    </>
  );
}
