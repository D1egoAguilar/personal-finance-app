import Link from "next/link";
import { notFound } from "next/navigation";
import { getDb } from "@/server/db/client";
import { getBatch } from "@/server/services/imports";
import { formOptions } from "@/server/services/options";
import { applyMappingAction, confirmImport, discardImport } from "../../actions";
import { ActionForm } from "@/components/action-form";
import { Badge, Card, Notice, PageHeader, cx } from "@/components/ui";
import { formatDate } from "@/domain/dates";
import { formatMoney } from "@/domain/money";
import type { CsvMapping } from "@/domain/csv";

const FLAG: Record<string, { label: string; tone: "neg" | "warn" | "info" | "neutral" }> = {
  duplicado: { label: "Duplicado", tone: "warn" },
  anterior_saldo_inicial: { label: "Ya incluido en saldo inicial", tone: "neutral" },
  repetido_en_archivo: { label: "Repetido en el archivo", tone: "info" },
  error: { label: "No se pudo leer", tone: "neg" },
};

function MappingForm({ id, grid, mapping }: { id: string; grid: string[][]; mapping: CsvMapping }) {
  const header = grid[mapping.headerRow] ?? [];
  const width = Math.max(...grid.slice(0, 30).map((r) => r.length));
  const cols = Array.from({ length: width }, (_, i) => ({ i, label: `${String.fromCharCode(65 + (i % 26))}: ${header[i] || "(sin título)"}` }));
  const ColSelect = ({ name, value, optional }: { name: string; value: number | null; optional?: boolean }) => (
    <select id={name} name={name} className="input" defaultValue={value === null ? "" : String(value)}>
      {optional && <option value="">—</option>}
      {cols.map((c) => (
        <option key={c.i} value={c.i}>{c.label}</option>
      ))}
    </select>
  );
  return (
    <ActionForm action={applyMappingAction} className="space-y-4">
      <input type="hidden" name="id" value={id} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label className="label" htmlFor="headerRow">Fila de encabezados (0 = primera)</label>
          <input id="headerRow" name="headerRow" type="number" min={0} max={50} className="input num" defaultValue={mapping.headerRow} />
        </div>
        <div>
          <label className="label" htmlFor="dateCol">Columna de fecha</label>
          <ColSelect name="dateCol" value={mapping.dateCol} />
        </div>
        <div>
          <label className="label" htmlFor="dateFormat">Formato de fecha</label>
          <select id="dateFormat" name="dateFormat" className="input" defaultValue={mapping.dateFormat}>
            <option value="DD/MM/YYYY">DD/MM/AAAA (08/11/2026)</option>
            <option value="YYYY-MM-DD">AAAA-MM-DD (2026-11-08)</option>
            <option value="MM/DD/YYYY">MM/DD/AAAA (11/08/2026)</option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor="descCol">Columna de descripción</label>
          <ColSelect name="descCol" value={mapping.descCol} />
        </div>
      </div>
      <fieldset className="grid gap-3 rounded-xl border border-line p-3 sm:grid-cols-2 lg:grid-cols-4">
        <legend className="px-1 text-xs font-medium text-muted">Importe</legend>
        <div className="sm:col-span-2 lg:col-span-4 flex flex-wrap gap-4 text-sm">
          <label className="flex items-center gap-2">
            <input type="radio" name="amountMode" value="una" defaultChecked={mapping.amountCol !== null} /> Una columna con signo
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" name="amountMode" value="dos" defaultChecked={mapping.amountCol === null} /> Dos columnas (cargo / abono)
          </label>
        </div>
        <div>
          <label className="label" htmlFor="amountCol">Columna del importe</label>
          <ColSelect name="amountCol" value={mapping.amountCol} optional />
        </div>
        <div>
          <label className="label" htmlFor="positiveIs">Un número positivo es…</label>
          <select id="positiveIs" name="positiveIs" className="input" defaultValue={mapping.positiveIs}>
            <option value="abono">Entrada / abono</option>
            <option value="cargo">Salida / cargo (típico en tarjetas)</option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor="debitCol">Columna de cargos (salidas)</label>
          <ColSelect name="debitCol" value={mapping.debitCol} optional />
        </div>
        <div>
          <label className="label" htmlFor="creditCol">Columna de abonos (entradas)</label>
          <ColSelect name="creditCol" value={mapping.creditCol} optional />
        </div>
        <div>
          <label className="label" htmlFor="decimal">Separador decimal</label>
          <select id="decimal" name="decimal" className="input" defaultValue={mapping.decimal}>
            <option value=".">Punto (1,234.56)</option>
            <option value=",">Coma (1.234,56)</option>
          </select>
        </div>
      </fieldset>
      <button className="btn-primary" type="submit">Ver vista previa</button>
    </ActionForm>
  );
}

export default async function ImportBatchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const db = await getDb();
  const data = getBatch(db, id);
  if (!data) notFound();
  const { batch, account, grid, mapping, rows, usedSavedMapping } = data;
  const opts = formOptions(db);
  const counters = opts.accounts.filter((a) => a.id !== account.id);
  const toImport = rows.filter((r) => r.decision === "importar").length;
  const closed = batch.status === "confirmado" || batch.status === "descartado";

  return (
    <>
      <PageHeader
        title={batch.filename}
        subtitle={
          <>
            Cuenta: <strong>{account.name}</strong> · {batch.rowCount} filas ·{" "}
            {batch.status === "confirmado" ? `${batch.importedCount} importadas` : batch.status === "descartado" ? "descartada" : batch.status === "mapeo" ? "elige las columnas" : "revisa y confirma"}
          </>
        }
        actions={
          <>
            {!closed && (
              <ActionForm action={discardImport} confirmText="¿Descartar esta importación? No se registró nada todavía.">
                <input type="hidden" name="id" value={id} />
                <button className="btn-ghost" type="submit">Descartar</button>
              </ActionForm>
            )}
            <Link href="/importar" className="btn-ghost">← Importaciones</Link>
          </>
        }
      />

      {batch.status === "confirmado" && (
        <div className="mb-4">
          <Notice tone="info">
            Importación confirmada: {batch.importedCount} movimiento(s) registrados.{" "}
            <Link href={`/movimientos?account=${account.id}`} className="underline">Ver movimientos de la cuenta</Link> ·{" "}
            <Link href={`/cuentas/${account.id}`} className="underline">Conciliar saldo</Link>
          </Notice>
        </div>
      )}

      {!closed && (
        <details className="card mb-4 p-5" open={batch.status === "mapeo"}>
          <summary className="cursor-pointer text-sm font-semibold">2. Columnas del archivo{usedSavedMapping && " (se usó la configuración guardada de esta cuenta)"}</summary>
          <div className="mt-4 -mx-5 mb-4 overflow-x-auto">
            <table className="w-max min-w-full text-xs">
              <tbody>
                {grid.slice(0, Math.min(grid.length, mapping.headerRow + 6)).map((r, i) => (
                  <tr key={i} className={cx("border-b border-line", i === mapping.headerRow && "bg-surface-2 font-semibold")}>
                    <td className="px-5 py-1 text-muted">{i}</td>
                    {r.map((c, j) => (
                      <td key={j} className="max-w-56 truncate px-2 py-1">
                        <span className="mr-1 text-muted">{String.fromCharCode(65 + (j % 26))}</span>
                        {c}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <MappingForm id={id} grid={grid} mapping={mapping} />
        </details>
      )}

      {rows.length > 0 && (
        <Card title={closed ? "Resultado" : `3. Revisión (${toImport} marcadas para importar)`}>
          {!closed && (
            <p className="mb-3 text-xs text-muted">
              Desmarca lo que no quieras importar. Los duplicados y lo anterior al saldo inicial ya vienen desmarcados. “Entre mis cuentas” = transferencia o
              pago de tarjeta: elige la otra cuenta. Las categorías <span className="text-accent">sugeridas</span> salen de tu historial.
            </p>
          )}
          <ActionForm action={confirmImport} className="space-y-3">
            <input type="hidden" name="id" value={id} />
            <div className="-mx-5 overflow-x-auto">
              <table className="w-full min-w-[980px] text-sm">
                <thead>
                  <tr className="border-b border-line text-left text-xs text-muted">
                    <th className="px-5 py-2 font-medium">Importar</th>
                    <th className="py-2 font-medium">Fecha</th>
                    <th className="py-2 font-medium">Descripción</th>
                    <th className="py-2 text-right font-medium">Importe</th>
                    <th className="px-2 py-2 font-medium">Tipo</th>
                    <th className="py-2 font-medium">Categoría / otra cuenta</th>
                    <th className="px-5 py-2 font-medium">Aviso</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {rows.map((r) => {
                    const f = r.flag ? FLAG[r.flag] : null;
                    return (
                      <tr key={r.id} className={cx(r.decision === "omitir" && "opacity-60")}>
                        <td className="px-5 py-2">
                          <input type="checkbox" name={`d_${r.id}`} value="importar" defaultChecked={r.decision === "importar"} disabled={closed || r.flag === "error"} className="h-4 w-4 accent-[var(--accent)]" aria-label="Importar fila" />
                        </td>
                        <td className="whitespace-nowrap py-2 text-xs">{r.date ? formatDate(r.date) : "—"}</td>
                        <td className="py-2 pr-2">
                          {closed ? (
                            <span className="text-xs">{r.description}</span>
                          ) : (
                            <input name={`t_${r.id}`} defaultValue={r.description ?? ""} className="input py-1 text-xs" maxLength={200} aria-label="Descripción" />
                          )}
                        </td>
                        <td className={cx("num whitespace-nowrap py-2 text-right", (r.amountCents ?? 0) < 0 ? "text-neg" : "text-pos")}>
                          {r.amountCents === null ? "—" : `${r.amountCents > 0 ? "+" : ""}${formatMoney(r.amountCents)}`}
                        </td>
                        <td className="px-2 py-2">
                          <select name={`k_${r.id}`} defaultValue={r.kind ?? "gasto"} disabled={closed} className="input py-1 text-xs" aria-label="Tipo">
                            <option value="gasto">Gasto</option>
                            <option value="ingreso">Ingreso</option>
                            <option value="reembolso">Reembolso</option>
                            <option value="entre_cuentas">Entre mis cuentas</option>
                          </select>
                        </td>
                        <td className="py-2">
                          <div className="flex gap-1">
                            <select name={`c_${r.id}`} defaultValue={r.categoryId ?? ""} disabled={closed} className={cx("input py-1 text-xs", r.categorySuggested && "border-accent/60")} aria-label="Categoría">
                              <option value="">— categoría —</option>
                              <optgroup label="Gastos">
                                {opts.categories.filter((c) => c.kind === "expense").map((c) => (
                                  <option key={c.id} value={c.id}>{c.name}</option>
                                ))}
                              </optgroup>
                              <optgroup label="Ingresos">
                                {opts.categories.filter((c) => c.kind === "income").map((c) => (
                                  <option key={c.id} value={c.id}>{c.name}</option>
                                ))}
                              </optgroup>
                            </select>
                            <select name={`x_${r.id}`} defaultValue={r.counterAccountId ?? ""} disabled={closed} className="input py-1 text-xs" aria-label="Otra cuenta">
                              <option value="">— otra cuenta —</option>
                              {counters.map((a) => (
                                <option key={a.id} value={a.id}>{a.name}</option>
                              ))}
                            </select>
                          </div>
                        </td>
                        <td className="px-5 py-2 text-xs">
                          {r.transactionId ? (
                            <Link href={`/movimientos/${r.transactionId}`} className="text-pos underline">Importado</Link>
                          ) : (
                            <>
                              {f && <Badge tone={f.tone}>{f.label}</Badge>}
                              {r.flagDetail && <div className="mt-0.5 max-w-64 text-muted">{r.flagDetail}</div>}
                              {r.duplicateOfTransactionId && (
                                <Link href={`/movimientos/${r.duplicateOfTransactionId}`} className="text-accent underline">ver existente</Link>
                              )}
                            </>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {!closed && (
              <button className="btn-primary" type="submit">
                Confirmar importación
              </button>
            )}
          </ActionForm>
        </Card>
      )}
    </>
  );
}
