import Link from "next/link";
import { getDb } from "@/server/db/client";
import { listConflicts, listPending } from "@/server/services/pending";
import { resolvePendingAction } from "../actions";
import { ActionForm } from "@/components/action-form";
import { Badge, Card, Empty, PageHeader } from "@/components/ui";
import { daysBetween, formatDate, todayISO } from "@/domain/dates";

function ResolveForm({ id, kind, status }: { id: string; kind: "pending" | "conflict"; status: string }) {
  if (status !== "abierto") {
    return (
      <ActionForm action={resolvePendingAction}>
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="kind" value={kind} />
        <input type="hidden" name="status" value="abierto" />
        <button className="text-xs text-muted underline" type="submit">Reabrir</button>
      </ActionForm>
    );
  }
  return (
    <details className="mt-2">
      <summary className="cursor-pointer text-xs font-medium text-accent">Responder / resolver</summary>
      <ActionForm action={resolvePendingAction} className="mt-2 space-y-2">
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="kind" value={kind} />
        <textarea
          name="resolution"
          rows={2}
          required
          className="input"
          placeholder={kind === "conflict" ? "¿Qué versión es la correcta y por qué? (ej. estado de cuenta nov)" : "Respuesta / cómo se resolvió"}
        />
        <div className="flex flex-wrap gap-2">
          <button className="btn-primary" type="submit" name="status" value="resuelto">Marcar resuelto</button>
          <button className="btn-ghost" type="submit" name="status" value="descartado">Descartar</button>
        </div>
        <p className="text-xs text-muted">
          Resolver aquí solo guarda tu respuesta. Si implica un cambio de saldo o estado, regístralo también en la cuenta correspondiente.
        </p>
      </ActionForm>
    </details>
  );
}

export default async function PendientesPage() {
  const db = await getDb();
  const pending = listPending(db);
  const conflicts = listConflicts(db);
  const today = todayISO();
  const openP = pending.filter((p) => p.status === "abierto");
  const openC = conflicts.filter((c) => c.status === "abierto");

  return (
    <>
      <PageHeader
        title="Pendientes y contradicciones"
        subtitle="Lo que no está confirmado vive aquí, con su fuente. Nada se da por hecho hasta que tú lo confirmas."
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={`Preguntas pendientes (${openP.length} abiertas)`}>
          {pending.length === 0 ? (
            <Empty>Sin pendientes.</Empty>
          ) : (
            <ul className="divide-y divide-line">
              {pending.map((p) => {
                const days = p.dueDate ? daysBetween(today, p.dueDate) : null;
                return (
                  <li key={p.id} className={`py-3 ${p.status !== "abierto" ? "opacity-60" : ""}`}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="text-sm font-medium">{p.question}</div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        {p.status !== "abierto" && <Badge tone="pos">{p.status === "resuelto" ? "Resuelto" : "Descartado"}</Badge>}
                        {p.dueDate && p.status === "abierto" && (
                          <Badge tone={days! < 0 ? "neg" : days! <= 3 ? "warn" : "neutral"}>{formatDate(p.dueDate)}</Badge>
                        )}
                        {p.sourceCode && <Badge tone="info">{p.sourceCode}</Badge>}
                      </div>
                    </div>
                    {p.detail && <p className="mt-1 text-xs text-muted">{p.detail}</p>}
                    {p.entity === "account" && p.entityId && (
                      <Link href={`/cuentas/${p.entityId}`} className="mt-1 inline-block text-xs text-accent underline">
                        Ir a la cuenta
                      </Link>
                    )}
                    {p.resolution && <p className="mt-1 text-xs"><span className="text-muted">Respuesta:</span> {p.resolution}</p>}
                    <ResolveForm id={p.id} kind="pending" status={p.status} />
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card title={`Contradicciones entre documentos (${openC.length} abiertas)`}>
          {conflicts.length === 0 ? (
            <Empty>Sin contradicciones registradas.</Empty>
          ) : (
            <ul className="divide-y divide-line">
              {conflicts.map((c) => (
                <li key={c.id} className={`py-3 ${c.status !== "abierto" ? "opacity-60" : ""}`}>
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-sm font-medium">
                      <span className="mr-1.5 text-muted">{c.code}</span>
                      {c.topic}
                    </div>
                    {c.status !== "abierto" && <Badge tone="pos">{c.status === "resuelto" ? "Resuelto" : "Descartado"}</Badge>}
                  </div>
                  <ul className="mt-2 space-y-1">
                    {c.values.map((v, i) => (
                      <li key={i} className="flex flex-wrap items-baseline gap-2 text-xs">
                        <span className="text-muted">{v.label}:</span>
                        <span className="num font-medium">{v.value}</span>
                        {v.sourceCode && <Badge tone="info">{v.sourceCode}</Badge>}
                      </li>
                    ))}
                  </ul>
                  {c.note && <p className="mt-1 text-xs text-muted">{c.note}</p>}
                  {c.resolution && <p className="mt-1 text-xs"><span className="text-muted">Resolución:</span> {c.resolution}</p>}
                  <ResolveForm id={c.id} kind="conflict" status={c.status} />
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
