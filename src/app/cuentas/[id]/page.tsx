import Link from "next/link";
import { notFound } from "next/navigation";
import { getDb } from "@/server/db/client";
import { getAccountDetail, listAccounts, SUBTYPE_LABELS } from "@/server/services/accounts";
import {
  adjustSnapshot,
  changeDebtStatus,
  removeSnapshot,
  saveAccount,
  saveCardTerms,
  saveOpeningBalance,
  saveSnapshot,
  toggleArchiveAccount,
} from "../../actions";
import { ActionForm } from "@/components/action-form";
import { AccountFields } from "@/components/account-fields";
import { Badge, CERTAINTY_LABEL, Card, DEBT_STATUS_LABEL, Empty, Money, Notice, PageHeader, cx } from "@/components/ui";
import { TX_TYPE_LABELS } from "@/domain/ledger";
import { cardSchedule } from "@/domain/card-calendar";
import { currentTerms } from "@/server/services/cards";
import { formatDate, todayISO } from "@/domain/dates";
import { formatMoney, formatMoneySigned } from "@/domain/money";

export default async function AccountPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const db = await getDb();
  const d = getAccountDetail(db, id);
  if (!d || d.account.isSystem) notFound();
  const { account: a, debt } = d;
  const isLiability = a.kind === "liability";
  const parents = listAccounts(db).filter((x) => x.id !== id).map((x) => ({ id: x.id, name: x.name }));
  const st = debt ? DEBT_STATUS_LABEL[debt.status]! : null;
  const terms = a.subtype === "credit_card" ? currentTerms(db, id) : null;
  const schedule = terms ? cardSchedule(terms, todayISO()) : null;
  const zeroWithMovements = isLiability && d.ledger.length > 0 && d.balanceCents === 0 && debt?.status !== "liquidada";

  return (
    <>
      <PageHeader
        title={a.name}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            {SUBTYPE_LABELS[a.subtype]}
            {a.institution && <>· {a.institution}</>}
            {a.last4 && <>· ••••{a.last4}</>}
            {d.parent && (
              <>
                · parte de{" "}
                <Link href={`/cuentas/${d.parent.id}`} className="underline">
                  {d.parent.name}
                </Link>
              </>
            )}
            {st && <Badge tone={st.tone}>{st.label}</Badge>}
            {a.archivedAt && <Badge>Archivada</Badge>}
          </span>
        }
        actions={
          <>
            <Link href={`/movimientos?account=${id}`} className="btn-ghost">
              Ver movimientos
            </Link>
            <Link href="/cuentas" className="btn-ghost">
              ← Cuentas
            </Link>
          </>
        }
      />

      {a.notes && (
        <div className="mb-4">
          <Notice tone="info">{a.notes}</Notice>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <div className="text-xs text-muted">{isLiability ? "Deuda según el libro mayor" : "Saldo según el libro mayor"}</div>
            <div className={cx("num mt-1 text-3xl font-semibold", isLiability && d.balanceCents > 0 && "text-neg")}>{formatMoney(d.balanceCents)}</div>
            {isLiability && debt?.status === "pendiente_confirmacion" && (
              <p className="mt-2 text-sm text-warn">
                Esta deuda está pendiente de confirmar. El libro mayor solo refleja lo registrado aquí; los saldos de documentos están abajo como
                “reportados”. Cuando tengas el saldo real, registra el saldo inicial o un saldo confirmado y cambia el estado.
              </p>
            )}
            {d.childrenBalanceCents !== null && (
              <div className="mt-2 text-sm">
                Total con subcuentas: <span className="num font-semibold">{formatMoney(d.balanceCents + d.childrenBalanceCents)}</span>
                <span className="text-muted"> (este es el que se compara con el “saldo total” del banco)</span>
              </div>
            )}
            {d.children.length > 0 && (
              <div className="mt-3 text-sm text-muted">
                Subcuentas:{" "}
                {d.children.map((c, i) => (
                  <span key={c.id}>
                    {i > 0 && ", "}
                    <Link href={`/cuentas/${c.id}`} className="underline">
                      {c.name}
                    </Link>
                  </span>
                ))}
              </div>
            )}
          </Card>

          <Card title="Saldos registrados y conciliación">
            {d.snapshots.length === 0 ? (
              <Empty>Registra el saldo que ves en tu banco o estado de cuenta para conciliar.</Empty>
            ) : (
              <ul className="divide-y divide-line">
                {d.snapshots.map((s) => {
                  const c = CERTAINTY_LABEL[s.certainty] ?? { label: s.certainty, tone: "neutral" as const };
                  const r = s.reconciliation;
                  return (
                    <li key={s.id} className="flex flex-wrap items-start justify-between gap-3 py-3 text-sm">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="num font-semibold">{formatMoney(s.balanceCents)}</span>
                          <span className="text-muted">al {formatDate(s.asOf)}</span>
                          <Badge tone={c.tone}>{c.label}</Badge>
                          {s.sourceLabel && <span className="text-xs text-muted">· {s.sourceLabel}</span>}
                        </div>
                        {s.note && <div className="mt-0.5 text-xs text-muted">{s.note}</div>}
                        <div className="mt-1 text-xs">
                          {r.status === "ok" && <span className="text-pos">✓ Coincide con el libro mayor</span>}
                          {r.status === "sin_movimientos" && <span className="text-muted">Informativo: no hay movimientos registrados hasta esa fecha</span>}
                          {r.status === "diferencia" && (
                            <span className="text-warn">
                              Diferencia {formatMoneySigned(r.differenceCents)} (libro mayor: {formatMoney(r.ledgerCents)})
                            </span>
                          )}
                          {s.adjusted && <span className="ml-2 text-muted">· ajustado</span>}
                        </div>
                        {s.childrenAtCents !== null && s.childrenAtCents !== 0 && r.status === "diferencia" && (
                          <div className="mt-1 text-xs text-muted">
                            Esta cuenta tiene subcuentas ({formatMoney(s.childrenAtCents)} a esa fecha). Si registraste el saldo total del estado de cuenta,
                            el total con subcuentas es {formatMoney(r.ledgerCents + s.childrenAtCents)} (diferencia{" "}
                            {formatMoneySigned(s.balanceCents - r.ledgerCents - s.childrenAtCents)}). En ese caso elimina este saldo y registra solo la parte
                            de esta cuenta.
                          </div>
                        )}
                      </div>
                      <div className="flex gap-2">
                        {r.status === "diferencia" && s.certainty === "confirmado" && (
                          <ActionForm
                            action={adjustSnapshot}
                            confirmText={
                              (d.children.length > 0
                                ? `Ojo: esta cuenta tiene subcuentas (${d.children.map((c) => c.name).join(", ")}). Este saldo debe ser SOLO de esta cuenta, sin las subcuentas; si es el saldo total del estado de cuenta, NO crees el ajuste.\n\n`
                                : "") +
                              `Se creará un ajuste de ${formatMoneySigned(r.differenceCents)} contra "Ajustes de conciliación". Antes revisa si falta registrar algún movimiento. ¿Continuar?`
                            }
                          >
                            <input type="hidden" name="id" value={s.id} />
                            <input type="hidden" name="accountId" value={id} />
                            <button className="btn-ghost px-2.5 py-1 text-xs" type="submit">
                              Crear ajuste
                            </button>
                          </ActionForm>
                        )}
                        <ActionForm
                          action={removeSnapshot}
                          confirmText={
                            s.adjusted
                              ? "¿Eliminar este saldo registrado? También se eliminará el ajuste de conciliación que se creó con él."
                              : "¿Eliminar este saldo registrado?"
                          }
                        >
                          <input type="hidden" name="id" value={s.id} />
                          <input type="hidden" name="accountId" value={id} />
                          <button className="btn-ghost px-2.5 py-1 text-xs text-muted" type="submit">
                            Eliminar
                          </button>
                        </ActionForm>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            <ActionForm action={saveSnapshot} resetOnSuccess className="mt-4 grid gap-3 rounded-xl border border-line p-3 sm:grid-cols-4">
              <input type="hidden" name="accountId" value={id} />
              <div>
                <label className="label" htmlFor="balance">{isLiability ? "Deuda" : "Saldo"}</label>
                <input id="balance" name="balance" className="input num" required inputMode="decimal" placeholder="0.00" />
              </div>
              {d.children.length > 0 && (
                <p className="text-xs text-muted sm:col-span-4 sm:order-last">
                  Registra solo el saldo de esta cuenta, sin {d.children.map((c) => c.name).join(", ")}. El “saldo total” del estado de cuenta ya las
                  incluye; ese número se compara con el “Total con subcuentas” de arriba.
                </p>
              )}
              <div>
                <label className="label" htmlFor="asOf">Al día</label>
                <input id="asOf" name="asOf" type="date" className="input" required defaultValue={todayISO()} />
              </div>
              <div>
                <label className="label" htmlFor="certainty">Certeza</label>
                <select id="certainty" name="certainty" className="input" defaultValue="confirmado">
                  <option value="confirmado">Confirmado (lo vi en el banco)</option>
                  <option value="reportado">Reportado / estimado</option>
                  <option value="historico">Histórico</option>
                </select>
              </div>
              <div>
                <label className="label" htmlFor="note">Nota</label>
                <input id="note" name="note" className="input" placeholder="Ej. app del banco" />
              </div>
              <div className="flex justify-end sm:col-span-4">
                <button className="btn-primary" type="submit">Registrar saldo</button>
              </div>
            </ActionForm>
          </Card>

          <Card title="Libro mayor">
            {d.ledger.length === 0 ? (
              <Empty>Sin movimientos.</Empty>
            ) : (
              <div className="-mx-5 overflow-x-auto">
                <table className="w-full min-w-[520px] text-sm">
                  <thead>
                    <tr className="border-b border-line text-left text-xs text-muted">
                      <th className="px-5 py-2 font-medium">Fecha</th>
                      <th className="py-2 font-medium">Descripción</th>
                      <th className="py-2 text-right font-medium">{isLiability ? "Cambio en deuda" : "Cambio"}</th>
                      <th className="px-5 py-2 text-right font-medium">{isLiability ? "Deuda" : "Saldo"}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {d.ledger.map((r, i) => (
                      <tr key={`${r.transactionId}-${i}`}>
                        <td className="whitespace-nowrap px-5 py-2 text-muted">{formatDate(r.date)}</td>
                        <td className="py-2">
                          <Link href={`/movimientos/${r.transactionId}`} className="hover:underline">
                            {r.description}
                          </Link>
                          <span className="ml-2 text-xs text-muted">{TX_TYPE_LABELS[r.type]}</span>
                          {r.certainty === "pendiente" && <span className="ml-1"><Badge tone="warn">Pendiente</Badge></span>}
                        </td>
                        <td className={cx("num py-2 text-right", isLiability ? (r.naturalDeltaCents > 0 ? "text-neg" : "text-pos") : r.naturalDeltaCents > 0 ? "text-pos" : "text-neg")}>
                          {formatMoneySigned(r.naturalDeltaCents)}
                        </td>
                        <td className="num px-5 py-2 text-right">{formatMoney(r.balanceCents)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>

        <div className="space-y-4">
          {a.subtype === "credit_card" && (
            <Card title="Calendario de la tarjeta" action={<Link href="/pagos" className="text-xs text-accent">Todos los pagos</Link>}>
              {terms ? (
                <div className="mb-3 space-y-1 text-sm">
                  <div>
                    Corte el día <strong>{terms.statementDay}</strong> · pago límite el día <strong>{terms.dueDay}</strong>{" "}
                    {terms.certainty === "reportado" ? <Badge tone="warn">Por validar</Badge> : <Badge tone="pos">Validado</Badge>}
                  </div>
                  {schedule && (
                    <div className="text-xs text-muted">
                      Último corte {formatDate(schedule.lastCut)} → límite {formatDate(schedule.lastDue)}
                      <br />
                      Próximo corte {formatDate(schedule.nextCut)} → límite {formatDate(schedule.nextDue)}
                    </div>
                  )}
                </div>
              ) : (
                <p className="mb-3 text-xs text-muted">Sin calendario. Captura los días para recibir los avisos de pago.</p>
              )}
              <ActionForm action={saveCardTerms} className="space-y-3">
                <input type="hidden" name="accountId" value={id} />
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="label" htmlFor="statementDay">Día de corte</label>
                    <input id="statementDay" name="statementDay" type="number" min={1} max={31} required defaultValue={terms?.statementDay} className="input num" />
                  </div>
                  <div>
                    <label className="label" htmlFor="dueDay">Día límite de pago</label>
                    <input id="dueDay" name="dueDay" type="number" min={1} max={31} required defaultValue={terms?.dueDay} className="input num" />
                  </div>
                </div>
                <select name="certainty" className="input" aria-label="Certeza" defaultValue={terms?.certainty ?? "reportado"}>
                  <option value="reportado">Por validar</option>
                  <option value="confirmado">Validado con estado de cuenta</option>
                </select>
                <button className="btn-ghost w-full" type="submit">Guardar calendario</button>
              </ActionForm>
            </Card>
          )}

          {debt && (
            <Card title="Estado de la deuda">
              <div className="mb-3 space-y-1 text-sm">
                <div>
                  Estado actual: <Badge tone={st!.tone}>{st!.label}</Badge>
                </div>
                {debt.statusConfirmedAt && <div className="text-xs text-muted">Confirmado el {formatDate(debt.statusConfirmedAt)}</div>}
                {d.statusSource && <div className="text-xs text-muted">Fuente: {d.statusSource.label}</div>}
                {debt.statusNote && <div className="text-xs text-muted">{debt.statusNote}</div>}
                {debt.annualRateBp !== null && (
                  <div className="text-xs text-muted">Tasa anual reportada: {(debt.annualRateBp / 100).toFixed(2)}%</div>
                )}
              </div>
              {zeroWithMovements && (
                <div className="mb-3">
                  <Notice>El libro mayor está en $0. ¿Quieres marcarla como liquidada? (Solo cambia si tú lo confirmas.)</Notice>
                </div>
              )}
              <ActionForm action={changeDebtStatus} className="space-y-3">
                <input type="hidden" name="accountId" value={id} />
                <div>
                  <label className="label" htmlFor="status">Nuevo estado</label>
                  <select id="status" name="status" className="input" defaultValue={debt.status}>
                    <option value="activa">Activa (tiene saldo)</option>
                    <option value="liquidada">Liquidada</option>
                    <option value="pendiente_confirmacion">Pendiente de confirmar</option>
                  </select>
                </div>
                <div>
                  <label className="label" htmlFor="date">Fecha de la confirmación</label>
                  <input id="date" name="date" type="date" className="input" defaultValue={todayISO()} />
                </div>
                <div>
                  <label className="label" htmlFor="sourceLabel">¿Cómo lo confirmaste?</label>
                  <input id="sourceLabel" name="sourceLabel" className="input" placeholder="Ej. App del banco, estado de cuenta nov" />
                </div>
                <div>
                  <label className="label" htmlFor="dnote">Nota</label>
                  <input id="dnote" name="note" className="input" />
                </div>
                <button className="btn-primary w-full" type="submit">Guardar estado</button>
              </ActionForm>
            </Card>
          )}

          <Card title="Registrar saldo inicial">
            <p className="mb-3 text-xs text-muted">
              Crea un movimiento de saldo inicial (contra “Saldos iniciales”). Úsalo una vez, con el saldo real a una fecha
              {isLiability ? "; captura la deuda como número positivo" : ""}. Los movimientos posteriores se registran normalmente.
            </p>
            <ActionForm action={saveOpeningBalance} resetOnSuccess className="space-y-3">
              <input type="hidden" name="accountId" value={id} />
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label" htmlFor="ob-amount">{isLiability ? "Deuda" : "Saldo"}</label>
                  <input id="ob-amount" name="amount" className="input num" required inputMode="decimal" placeholder="0.00" />
                </div>
                <div>
                  <label className="label" htmlFor="ob-date">Fecha</label>
                  <input id="ob-date" name="date" type="date" className="input" required defaultValue={todayISO()} />
                </div>
              </div>
              <select name="certainty" className="input" aria-label="Certeza" defaultValue="confirmado">
                <option value="confirmado">Confirmado</option>
                <option value="pendiente">Pendiente de confirmar</option>
              </select>
              <input name="note" className="input" placeholder="Nota / fuente (ej. estado de cuenta nov)" />
              <button className="btn-ghost w-full" type="submit">Registrar saldo inicial</button>
            </ActionForm>
          </Card>

          <Card title="Editar cuenta">
            <ActionForm action={saveAccount} className="space-y-3">
              <input type="hidden" name="id" value={id} />
              <AccountFields initial={a} parents={parents} editing />
              <button className="btn-primary w-full" type="submit">Guardar</button>
            </ActionForm>
          </Card>

          <Card title={a.archivedAt ? "Restaurar" : "Archivar"}>
            <p className="mb-3 text-xs text-muted">Archivar oculta la cuenta de listas y formularios, pero conserva su historial y sigue contando en saldos.</p>
            <ActionForm action={toggleArchiveAccount}>
              <input type="hidden" name="id" value={id} />
              <input type="hidden" name="archived" value={a.archivedAt ? "0" : "1"} />
              <button className="btn-ghost w-full" type="submit">{a.archivedAt ? "Restaurar cuenta" : "Archivar cuenta"}</button>
            </ActionForm>
          </Card>
        </div>
      </div>
    </>
  );
}
