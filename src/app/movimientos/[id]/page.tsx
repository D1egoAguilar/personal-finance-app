import Link from "next/link";
import { notFound } from "next/navigation";
import { desc, eq, and } from "drizzle-orm";
import { getDb } from "@/server/db/client";
import { auditLog, sources } from "@/server/db/schema";
import { getMovementForEdit } from "@/server/services/transactions";
import { formOptions } from "@/server/services/options";
import { activeTripsForSelect } from "@/server/services/planning";
import { removeMovement, saveMovement } from "../../actions";
import { MovementForm, type MovementInitial } from "@/components/movement-form";
import { ActionForm } from "@/components/action-form";
import { Badge, Card, Notice, PageHeader } from "@/components/ui";
import { TX_TYPE_LABELS, type MovementInput } from "@/domain/ledger";
import { centsToInput } from "@/domain/money";
import { formatDate } from "@/domain/dates";

function toInitial(id: string, input: MovementInput): Partial<MovementInitial> {
  switch (input.type) {
    case "transferencia":
      return { fromAccountId: input.fromAccountId, toAccountId: input.toAccountId, amount: centsToInput(input.amountCents) };
    case "pago_tarjeta":
    case "pago_prestamo":
      return {
        fromAccountId: input.fromAccountId,
        toAccountId: input.toAccountId,
        amount: centsToInput(input.amountCents),
        interest: input.interestCents ? centsToInput(input.interestCents) : "",
        interestCategoryId: input.interestCategoryId,
      };
    case "saldo_inicial":
    case "ajuste":
      return { accountId: input.accountId, amount: centsToInput(input.naturalAmountCents) };
    case "cargo_msi":
      return { amount: centsToInput(input.amountCents) };
    default:
      return { accountId: input.accountId, categoryId: input.categoryId, amount: centsToInput(input.amountCents) };
  }
}

export default async function MovementDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const db = await getDb();
  const data = getMovementForEdit(db, id);
  if (!data) notFound();
  const { tx, input, tags } = data;
  const opts = formOptions(db);
  const source = tx.sourceId ? db.select().from(sources).where(eq(sources.id, tx.sourceId)).get() : null;
  const history = db
    .select()
    .from(auditLog)
    .where(and(eq(auditLog.entity, "transaction"), eq(auditLog.entityId, id)))
    .orderBy(desc(auditLog.at))
    .all();
  const systemType = tx.type === "saldo_inicial" || tx.type === "ajuste" || tx.type === "cargo_msi";

  return (
    <>
      <PageHeader
        title={tx.description}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            {TX_TYPE_LABELS[tx.type]} · {formatDate(tx.date)}
            <Badge tone={tx.certainty === "confirmado" ? "pos" : "warn"}>{tx.certainty === "confirmado" ? "Confirmado" : "Pendiente"}</Badge>
            {source && <Badge tone="info">Fuente: {source.code ?? source.label}</Badge>}
          </span>
        }
        actions={
          <Link href="/movimientos" className="btn-ghost">
            ← Volver
          </Link>
        }
      />

      {tx.notes && (
        <div className="mb-4">
          <Notice tone="info">{tx.notes}</Notice>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Editar" className="lg:col-span-2">
          {systemType ? (
            <p className="text-sm text-muted">
              Los movimientos de <strong>{TX_TYPE_LABELS[tx.type].toLowerCase()}</strong> no se editan desde aquí. Si el saldo es incorrecto,
              elimínalo y registra uno nuevo desde la cuenta, o crea un ajuste de conciliación.
            </p>
          ) : (
            <MovementForm
              action={saveMovement}
              accounts={opts.accounts}
              categories={opts.categories}
              defaultInterestCategoryId={opts.interestCategoryId}
              trips={activeTripsForSelect(db)}
              initial={{
                id,
                type: tx.type,
                date: tx.date,
                description: tx.description,
                amount: "",
                paymentMethod: tx.paymentMethod,
                notes: tx.notes,
                tags: tags.join(", "),
                isRecurring: tx.isRecurring,
                certainty: tx.certainty,
                tripId: tx.tripId,
                ...toInitial(id, input),
              }}
            />
          )}
        </Card>

        <div className="space-y-4">
          <Card title="Eliminar">
            <ActionForm action={removeMovement} confirmText="¿Eliminar este movimiento? Dejará de contar en saldos y estadísticas (queda en el historial).">
              <input type="hidden" name="id" value={id} />
              <input type="hidden" name="redirect" value="/movimientos" />
              <input name="reason" className="input mb-2" placeholder="Motivo (opcional)" />
              <button className="btn-danger w-full" type="submit">
                Eliminar movimiento
              </button>
            </ActionForm>
          </Card>
          <Card title="Historial de cambios">
            <ul className="space-y-2 text-xs text-muted">
              {history.map((h) => (
                <li key={h.id}>
                  <span className="font-medium text-fg">{{ create: "Creado", update: "Editado", delete: "Eliminado" }[h.action as string] ?? h.action}</span>{" "}
                  · {new Date(h.at).toLocaleString("es-MX")}
                  {h.reason && <div>Motivo: {h.reason}</div>}
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}
