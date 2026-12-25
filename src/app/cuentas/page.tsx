import { Fragment } from "react";
import Link from "next/link";
import { getDb } from "@/server/db/client";
import { listAccounts, SUBTYPE_LABELS, type AccountListRow } from "@/server/services/accounts";
import { saveAccount } from "../actions";
import { ActionForm } from "@/components/action-form";
import { AccountFields } from "@/components/account-fields";
import { Badge, Card, DEBT_STATUS_LABEL, Empty, Money, PageHeader, cx } from "@/components/ui";
import { formatMoney } from "@/domain/money";
import { formatDate, todayISO } from "@/domain/dates";

function Row({ a, child }: { a: AccountListRow; child?: boolean }) {
  const pending = a.debtStatus === "pendiente_confirmacion";
  const st = a.debtStatus ? DEBT_STATUS_LABEL[a.debtStatus] : null;
  return (
    <li>
      <Link href={`/cuentas/${a.id}`} className={cx("flex items-center justify-between gap-3 px-4 py-3 hover:bg-surface-2", child && "pl-9")}>
        <div className="min-w-0">
          <div className="truncate text-sm font-medium">
            {child && <span className="mr-1 text-muted">↳</span>}
            {a.name}
            {a.last4 && <span className="ml-1 text-muted">••••{a.last4}</span>}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted">
            {SUBTYPE_LABELS[a.subtype]}
            {a.institution && <> · {a.institution}</>}
            {a.kind === "asset" && !a.isLiquid && <Badge>No líquido</Badge>}
            {st && <Badge tone={st.tone}>{st.label}</Badge>}
            {a.archived && <Badge>Archivada</Badge>}
          </div>
        </div>
        <div className="shrink-0 text-right">
          {pending ? (
            <>
              <div className="num text-sm text-muted">
                {a.reportedMinCents === null
                  ? "sin dato"
                  : a.reportedMinCents === a.reportedMaxCents
                    ? `≈ ${formatMoney(a.reportedMinCents)}`
                    : `≈ ${formatMoney(a.reportedMinCents)} – ${formatMoney(a.reportedMaxCents!)}`}
              </div>
              <div className="text-xs text-warn">reportado, sin confirmar</div>
            </>
          ) : (
            <>
              <Money cents={a.balanceCents} className={cx("text-sm font-semibold", a.kind === "liability" && a.balanceCents > 0 && "text-neg")} />
              {a.latestSnapshot && <div className="text-xs text-muted">último saldo registrado {formatDate(a.latestSnapshot.asOf)}</div>}
            </>
          )}
        </div>
      </Link>
    </li>
  );
}

function Group({ title, rows, total }: { title: string; rows: AccountListRow[]; total?: React.ReactNode }) {
  const tops = rows.filter((r) => !r.parentAccountId || !rows.some((p) => p.id === r.parentAccountId));
  return (
    <Card title={title} action={total} className="p-0 [&>div:first-child]:px-4 [&>div:first-child]:pt-4">
      {rows.length === 0 ? (
        <div className="p-4">
          <Empty>Sin cuentas.</Empty>
        </div>
      ) : (
        <ul className="divide-y divide-line border-t border-line">
          {tops.map((a) => (
            <Fragment key={a.id}>
              <Row a={a} />
              {rows
                .filter((c) => c.parentAccountId === a.id)
                .map((c) => (
                  <Row key={c.id} a={c} child />
                ))}
            </Fragment>
          ))}
        </ul>
      )}
    </Card>
  );
}

export default async function CuentasPage({ searchParams }: { searchParams: Promise<{ archivadas?: string }> }) {
  const { archivadas } = await searchParams;
  const db = await getDb();
  const all = listAccounts(db, { includeArchived: archivadas === "1" });
  const assets = all.filter((a) => a.kind === "asset");
  const liabilities = all.filter((a) => a.kind === "liability");
  const confirmedDebt = liabilities.filter((a) => a.debtStatus !== "pendiente_confirmacion").reduce((s, a) => s + a.balanceCents, 0);

  return (
    <>
      <PageHeader
        title="Cuentas y deudas"
        subtitle="Los saldos se calculan desde los movimientos. Los saldos de estados de cuenta se registran aparte para conciliar."
        actions={
          <Link href={archivadas === "1" ? "/cuentas" : "/cuentas?archivadas=1"} className="btn-ghost">
            {archivadas === "1" ? "Ocultar archivadas" : "Ver archivadas"}
          </Link>
        }
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <Group title="Activos" rows={assets} total={<Money cents={assets.reduce((s, a) => s + a.balanceCents, 0)} className="text-sm font-semibold" />} />
        <Group
          title="Pasivos (tarjetas, préstamos, MSI)"
          rows={liabilities}
          total={<span className="text-xs text-muted">Confirmada: <Money cents={confirmedDebt} /></span>}
        />
      </div>

      <Card title="Nueva cuenta" className="mt-6">
        <ActionForm action={saveAccount} className="space-y-4">
          <AccountFields parents={all.map((a) => ({ id: a.id, name: a.name }))} />
          <div className="grid gap-3 rounded-xl border border-line p-3 sm:grid-cols-3">
            <div className="sm:col-span-3 text-xs text-muted">
              Saldo inicial (opcional). Para tarjetas y préstamos captura la <strong>deuda</strong> como número positivo. Si no lo capturas, una
              deuda queda como “pendiente de confirmar”.
            </div>
            <div>
              <label className="label" htmlFor="openingAmount">Saldo / deuda inicial</label>
              <input id="openingAmount" name="openingAmount" className="input num" inputMode="decimal" placeholder="0.00" />
            </div>
            <div>
              <label className="label" htmlFor="openingDate">Fecha</label>
              <input id="openingDate" name="openingDate" type="date" className="input" defaultValue={todayISO()} />
            </div>
            <div>
              <label className="label" htmlFor="openingCertainty">Certeza</label>
              <select id="openingCertainty" name="openingCertainty" className="input">
                <option value="confirmado">Confirmado</option>
                <option value="pendiente">Pendiente de confirmar</option>
              </select>
            </div>
          </div>
          <div className="flex justify-end">
            <button className="btn-primary" type="submit">Crear cuenta</button>
          </div>
        </ActionForm>
      </Card>
    </>
  );
}
