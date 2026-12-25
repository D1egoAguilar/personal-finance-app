import Link from "next/link";
import { getDb } from "@/server/db/client";
import { listMovements, type MovementFilters } from "@/server/services/transactions";
import { formOptions } from "@/server/services/options";
import { saveMovement } from "../actions";
import { MovementForm, type MovementInitial } from "@/components/movement-form";
import { getRule } from "@/server/services/plans";
import { activeTripsForSelect } from "@/server/services/planning";
import { centsToInput } from "@/domain/money";
import { Badge, Card, Empty, Money, PageHeader } from "@/components/ui";
import { TX_TYPE_LABELS, TX_TYPES, type TxType } from "@/domain/ledger";
import { formatDate, formatMonth, isMonth, todayISO } from "@/domain/dates";
import { formatMoney } from "@/domain/money";

type SP = Promise<Record<string, string | string[] | undefined>>;

export default async function MovimientosPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const str = (k: string) => (typeof sp[k] === "string" && sp[k] ? (sp[k] as string) : undefined);
  const filters: MovementFilters = {
    q: str("q"),
    type: TX_TYPES.includes(str("type") as TxType) ? (str("type") as TxType) : undefined,
    accountId: str("account"),
    categoryId: str("category"),
    month: str("month") && isMonth(str("month")!) ? str("month") : undefined,
    certainty: str("certainty") === "pendiente" ? "pendiente" : str("certainty") === "confirmado" ? "confirmado" : undefined,
  };
  const db = await getDb();
  const rows = listMovements(db, filters);
  const opts = formOptions(db);
  const totals = rows.reduce(
    (t, r) => {
      if (r.flow === "income") t.income += r.amountCents;
      if (r.flow === "expense") t.expense += r.amountCents;
      return t;
    },
    { income: 0, expense: 0 },
  );
  const hasFilters = Object.values(filters).some(Boolean);

  // Plantilla desde un recurrente: prellena el formulario (el usuario confirma el importe real).
  const rule = str("plantilla") ? getRule(db, str("plantilla")!) : null;
  const initial: MovementInitial = rule
    ? {
        type: rule.kind === "ingreso" ? "ingreso" : "gasto",
        date: todayISO(),
        description: rule.name,
        amount: centsToInput(rule.amountCents),
        accountId: rule.accountId ?? undefined,
        categoryId: rule.categoryId ?? undefined,
        isRecurring: true,
      }
    : { type: "gasto", date: todayISO(), description: "", amount: "" };

  return (
    <>
      <PageHeader title="Movimientos" subtitle="Ingresos, gastos, transferencias y pagos. Cada movimiento cuadra en partida doble." />

      <details id="nuevo" className="card mb-6 p-5" open={!!rule || (rows.length === 0 && !hasFilters)}>
        <summary className="cursor-pointer text-sm font-semibold">+ Registrar movimiento</summary>
        {rule && (
          <p className="mt-2 text-xs text-muted">
            Plantilla: <strong>{rule.name}</strong>
            {rule.certainty === "estimado" && " · el importe es aproximado, ajústalo al real"}.
          </p>
        )}
        <div className="mt-4">
          {opts.accounts.length === 0 ? (
            <Empty>
              Primero crea una cuenta en <Link href="/cuentas" className="underline">Cuentas</Link>.
            </Empty>
          ) : (
            <MovementForm
              action={saveMovement}
              accounts={opts.accounts}
              categories={opts.categories}
              defaultInterestCategoryId={opts.interestCategoryId}
              key={rule?.id ?? "nuevo"}
              trips={activeTripsForSelect(db)}
              initial={initial}
            />
          )}
        </div>
      </details>

      <Card className="mb-4">
        <form method="get">
          <div className="flex gap-2">
            <input name="q" defaultValue={filters.q} placeholder="Buscar en descripción y notas…" className="input" aria-label="Buscar" />
            <button className="btn-ghost shrink-0" type="submit">
              Filtrar
            </button>
            {hasFilters && (
              <Link href="/movimientos" className="btn-ghost shrink-0">
                Limpiar
              </Link>
            )}
          </div>
          <details className="mt-3" open={!!(filters.month || filters.type || filters.accountId || filters.categoryId || filters.certainty)}>
            <summary className="cursor-pointer text-xs font-medium text-muted">Más filtros (mes, tipo, cuenta, categoría, certeza)</summary>
          <div className="mt-3 grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <input name="month" type="month" defaultValue={filters.month} className="input" aria-label="Mes" />
          <select name="type" defaultValue={filters.type ?? ""} className="input" aria-label="Tipo">
            <option value="">Todos los tipos</option>
            {TX_TYPES.map((t) => (
              <option key={t} value={t}>
                {TX_TYPE_LABELS[t]}
              </option>
            ))}
          </select>
          <select name="account" defaultValue={filters.accountId ?? ""} className="input" aria-label="Cuenta">
            <option value="">Todas las cuentas</option>
            {opts.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <select name="category" defaultValue={filters.categoryId ?? ""} className="input" aria-label="Categoría">
            <option value="">Todas las categorías</option>
            {opts.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.kind === "income" ? "ingreso" : "gasto"})
              </option>
            ))}
          </select>
          <select name="certainty" defaultValue={filters.certainty ?? ""} className="input" aria-label="Certeza">
            <option value="">Confirmados y pendientes</option>
            <option value="confirmado">Solo confirmados</option>
            <option value="pendiente">Solo pendientes</option>
          </select>
          </div>
          </details>
        </form>
      </Card>

      <div className="mb-3 flex flex-wrap gap-x-6 gap-y-1 text-sm text-muted">
        <span>
          {rows.length} movimiento(s){filters.month ? ` · ${formatMonth(filters.month)}` : ""}
        </span>
        <span>
          Ingresos: <span className="num text-pos">{formatMoney(totals.income)}</span>
        </span>
        <span>
          Gastos: <span className="num text-neg">{formatMoney(totals.expense)}</span>
        </span>
      </div>

      {rows.length === 0 ? (
        <Empty>No hay movimientos{hasFilters ? " con estos filtros" : ""}.</Empty>
      ) : (
        <div className="card overflow-hidden">
          <div className="hidden grid-cols-[90px_1fr_180px_150px_130px] gap-3 border-b border-line px-4 py-2 text-xs font-medium text-muted md:grid">
            <span>Fecha</span>
            <span>Descripción</span>
            <span>Cuenta</span>
            <span>Categoría</span>
            <span className="text-right">Importe</span>
          </div>
          <ul className="divide-y divide-line">
            {rows.map((m) => (
              <li key={m.id}>
                <Link
                  href={`/movimientos/${m.id}`}
                  className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 px-4 py-3 text-sm hover:bg-surface-2 md:grid-cols-[90px_1fr_180px_150px_130px] md:items-center"
                >
                  <span className="order-3 text-xs text-muted md:order-none md:text-sm md:text-fg">{formatDate(m.date)}</span>
                  <span className="order-1 min-w-0 md:order-none">
                    <span className="block truncate font-medium">{m.description}</span>
                    <span className="mt-0.5 flex flex-wrap gap-1">
                      <Badge tone={m.flow === "income" ? "pos" : m.flow === "expense" ? "neg" : "neutral"}>{TX_TYPE_LABELS[m.type]}</Badge>
                      {m.certainty === "pendiente" && <Badge tone="warn">Pendiente</Badge>}
                      {m.isRecurring && <Badge>Recurrente</Badge>}
                      {m.tags.map((t) => (
                        <Badge key={t} tone="info">
                          #{t}
                        </Badge>
                      ))}
                    </span>
                  </span>
                  <span className="order-4 truncate text-xs text-muted md:order-none md:text-sm">
                    {m.fromName && m.toName ? `${m.fromName} → ${m.toName}` : (m.fromName ?? m.toName ?? "—")}
                  </span>
                  <span className="order-5 hidden truncate text-muted md:order-none md:block">
                    {m.categoryName ? (
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2 w-2 rounded-full" style={{ background: m.categoryColor ?? "var(--muted)" }} />
                        {m.categoryName}
                      </span>
                    ) : (
                      "—"
                    )}
                  </span>
                  <span className="order-2 text-right md:order-none">
                    <Money
                      cents={m.flow === "expense" ? -m.amountCents : m.amountCents}
                      signed={m.flow !== "neutral"}
                      className={m.flow === "neutral" ? "text-fg" : "font-medium"}
                    />
                    {m.interestCents > 0 && <span className="block text-xs text-neg">interés {formatMoney(m.interestCents)}</span>}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}
