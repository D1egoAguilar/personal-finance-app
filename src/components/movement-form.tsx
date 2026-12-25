"use client";

import { useState } from "react";
import { ActionForm } from "./action-form";
import type { ActionState } from "@/lib/action-state";
import { TX_TYPE_LABELS, USER_TX_TYPES, type TxType } from "@/domain/ledger";

export interface AccountOption {
  id: string;
  name: string;
  kind: "asset" | "liability" | "equity";
  subtype: string;
}
export interface CategoryOption {
  id: string;
  name: string;
  kind: "income" | "expense";
}

export interface MovementInitial {
  id?: string;
  type: TxType;
  date: string;
  description: string;
  amount: string;
  accountId?: string;
  categoryId?: string;
  fromAccountId?: string;
  toAccountId?: string;
  interest?: string;
  interestCategoryId?: string;
  paymentMethod?: string | null;
  notes?: string | null;
  tags?: string;
  isRecurring?: boolean;
  certainty?: "confirmado" | "pendiente";
  tripId?: string | null;
}

const HELP: Partial<Record<TxType, string>> = {
  ingreso: "Dinero que entra de fuera (sueldo, venta, etc.). No uses esto para mover dinero entre tus cuentas.",
  gasto: "Con débito o efectivo baja el saldo; con tarjeta de crédito aumenta la deuda. Cuenta una sola vez.",
  compra: "Igual que un gasto. Si la pagas con tarjeta, cuando pagues la tarjeta usa “Pago de tarjeta” (no se duplica).",
  suscripcion: "Gasto que se repite. Marca “recurrente”.",
  cargo_financiero: "Intereses, comisiones o IVA que te cobró el banco directamente en la tarjeta.",
  reembolso: "Te devolvieron dinero de una compra: reduce el gasto de esa categoría (no es ingreso).",
  transferencia: "Entre tus propias cuentas. No es ingreso ni gasto.",
  pago_tarjeta: "Pago a tu tarjeta desde tu banco. Reduce la deuda; no es gasto (las compras ya se registraron).",
  pago_prestamo: "Pago a un préstamo. Si conoces la parte de interés, captúrala: solo esa parte cuenta como gasto.",
};

const METHODS = [
  ["", "—"],
  ["debito", "Débito"],
  ["credito", "Crédito"],
  ["efectivo", "Efectivo"],
  ["transferencia", "Transferencia"],
  ["otro", "Otro"],
] as const;

export function MovementForm({
  action,
  accounts,
  categories,
  initial,
  defaultInterestCategoryId,
  onDone,
  trips = [],
}: {
  trips?: { id: string; name: string }[];
  action: (s: ActionState, fd: FormData) => Promise<ActionState>;
  accounts: AccountOption[];
  categories: CategoryOption[];
  initial: MovementInitial;
  defaultInterestCategoryId?: string;
  onDone?: () => void;
}) {
  const [type, setType] = useState<TxType>(initial.type);
  const [payAccount, setPayAccount] = useState(initial.accountId ?? "");
  const [msiOn, setMsiOn] = useState(false);
  const assets = accounts.filter((a) => a.kind === "asset");
  const liabilities = accounts.filter((a) => a.kind === "liability");
  const spendable = [...assets, ...liabilities];
  const income = categories.filter((c) => c.kind === "income");
  const expense = categories.filter((c) => c.kind === "expense");

  const single = ["ingreso", "gasto", "compra", "suscripcion", "cargo_financiero", "reembolso"].includes(type);
  const isPayment = type === "pago_tarjeta" || type === "pago_prestamo";
  const accountChoices = type === "ingreso" ? assets : spendable;
  const categoryChoices = type === "ingreso" ? income : expense;
  const editing = !!initial.id;
  // Compras a meses: solo al registrar una compra nueva pagada con crédito.
  const canMsi = !editing && (type === "compra" || type === "gasto") && liabilities.some((a) => a.id === payAccount);

  const AccountSelect = ({
    name,
    options,
    label,
    value,
    onChange,
  }: {
    name: string;
    options: AccountOption[];
    label: string;
    value?: string;
    onChange?: (v: string) => void;
  }) => (
    <div>
      <label className="label" htmlFor={name}>
        {label}
      </label>
      <select
        id={name}
        name={name}
        className="input"
        defaultValue={value ?? ""}
        required
        key={`${type}-${name}`}
        onChange={onChange ? (e) => onChange(e.target.value) : undefined}
      >
        <option value="" disabled>
          Selecciona…
        </option>
        {options.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
            {a.kind === "liability" ? " (crédito)" : ""}
          </option>
        ))}
      </select>
    </div>
  );

  return (
    <ActionForm
      action={action}
      resetOnSuccess={!editing}
      onSuccess={() => {
        // form.reset() limpia el DOM pero no el estado de React: lo alineamos.
        if (!editing) {
          setMsiOn(false);
          setPayAccount(initial.accountId ?? "");
        }
        onDone?.();
      }}
      className="space-y-4"
    >
      {initial.id && <input type="hidden" name="id" value={initial.id} />}
      {/* El tipo se envía desde el estado: form.reset() regresaría los radios al tipo
          inicial ("gasto") mientras la pastilla seguía mostrando el tipo elegido. */}
      <input type="hidden" name="type" value={type} />

      <div>
        <span className="label">Tipo</span>
        <div className="flex flex-wrap gap-1.5">
          {USER_TX_TYPES.map((t) => (
            <label
              key={t}
              className={`cursor-pointer rounded-full border px-3 py-1 text-xs transition ${
                t === type ? "border-accent bg-accent text-accent-fg" : "border-line text-muted hover:text-fg"
              }`}
            >
              <input type="radio" name="typeChoice" value={t} checked={t === type} onChange={() => setType(t)} className="sr-only" />
              {TX_TYPE_LABELS[t]}
            </label>
          ))}
        </div>
        {HELP[type] && <p className="mt-2 text-xs text-muted">{HELP[type]}</p>}
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="sm:col-span-2">
          <label className="label" htmlFor="description">
            Descripción
          </label>
          <input id="description" name="description" className="input" required maxLength={200} defaultValue={initial.description} placeholder="Ej. Súper, Sueldo, Pago tarjeta" />
        </div>
        <div>
          <label className="label" htmlFor="amount">
            Importe (MXN)
          </label>
          <input id="amount" name="amount" className="input num" required inputMode="decimal" defaultValue={initial.amount} placeholder="0.00" />
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label className="label" htmlFor="date">
            Fecha
          </label>
          <input id="date" name="date" type="date" className="input" required defaultValue={initial.date} />
        </div>
        {single && (
          <>
            <AccountSelect
              name="accountId"
              options={accountChoices}
              label={type === "ingreso" || type === "reembolso" ? "Cuenta destino" : "Pagado con"}
              value={payAccount || initial.accountId}
              onChange={setPayAccount}
            />
            <div>
              <label className="label" htmlFor="categoryId">
                Categoría
              </label>
              <select id="categoryId" name="categoryId" className="input" required defaultValue={initial.categoryId ?? ""} key={`${type}-cat`}>
                <option value="" disabled>
                  Selecciona…
                </option>
                {categoryChoices.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </>
        )}
        {(type === "transferencia" || isPayment) && (
          <>
            <AccountSelect name="fromAccountId" options={assets} label="Desde" value={initial.fromAccountId} />
            <AccountSelect
              name="toAccountId"
              options={type === "transferencia" ? assets : liabilities}
              label={type === "transferencia" ? "Hacia" : "Deuda que pagas"}
              value={initial.toAccountId}
            />
          </>
        )}
      </div>

      {canMsi && (
        <div className="rounded-xl border border-line p-3">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="msi" checked={msiOn} onChange={(e) => setMsiOn(e.target.checked)} className="h-4 w-4 accent-[var(--accent)]" />
            ¿A meses sin intereses?
          </label>
          {msiOn && (
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <div>
                <label className="label" htmlFor="msiMonths">Meses</label>
                <select id="msiMonths" name="msiMonths" className="input" required defaultValue="6">
                  {[3, 4, 6, 9, 12, 13, 15, 18, 24].map((m) => (
                    <option key={m} value={m}>{m} meses</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="label" htmlFor="msiInstallment">Cuota mensual (opcional)</label>
                <input id="msiInstallment" name="msiInstallment" className="input num" inputMode="decimal" placeholder="Se calcula sola" />
              </div>
              <p className="text-xs text-muted sm:col-span-3">
                Se registra el importe total como gasto hoy y se crea el plan de cuotas, que verás en “Meses y recurrentes” y en tus próximos pagos.
              </p>
            </div>
          )}
        </div>
      )}

      {isPayment && (
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label className="label" htmlFor="interest">
              ¿Cuánto de este pago es interés? (opcional)
            </label>
            <input id="interest" name="interest" className="input num" inputMode="decimal" defaultValue={initial.interest} placeholder="0.00" />
          </div>
          <div>
            <label className="label" htmlFor="interestCategoryId">
              Categoría del interés
            </label>
            <select id="interestCategoryId" name="interestCategoryId" className="input" defaultValue={initial.interestCategoryId ?? defaultInterestCategoryId ?? ""}>
              {expense.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      <details className="group rounded-xl border border-line px-3 py-2" open={editing && !!(initial.notes || initial.tags || initial.paymentMethod)}>
        <summary className="cursor-pointer text-xs font-medium text-muted">Más detalles (método, etiquetas, notas)</summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <div>
            <label className="label" htmlFor="paymentMethod">
              Método de pago
            </label>
            <select id="paymentMethod" name="paymentMethod" className="input" defaultValue={initial.paymentMethod ?? ""}>
              {METHODS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="tags">
              Etiquetas (separadas por coma)
            </label>
            <input id="tags" name="tags" className="input" defaultValue={initial.tags} placeholder="setup, regalo" />
          </div>
          <div>
            <label className="label" htmlFor="certainty">
              Certeza
            </label>
            <select id="certainty" name="certainty" className="input" defaultValue={initial.certainty ?? "confirmado"}>
              <option value="confirmado">Confirmado</option>
              <option value="pendiente">Pendiente de confirmar</option>
            </select>
          </div>
          <div className="sm:col-span-3">
            <label className="label" htmlFor="notes">
              Notas
            </label>
            <textarea id="notes" name="notes" rows={2} className="input" defaultValue={initial.notes ?? ""} />
          </div>
          {trips.length > 0 && (
            <div>
              <label className="label" htmlFor="tripId">Viaje (opcional)</label>
              <select id="tripId" name="tripId" className="input" defaultValue={initial.tripId ?? ""}>
                <option value="">—</option>
                {trips.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
            </div>
          )}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="isRecurring" defaultChecked={initial.isRecurring} className="h-4 w-4 accent-[var(--accent)]" />
            Movimiento recurrente
          </label>
        </div>
      </details>

      {editing && (
        <div>
          <label className="label" htmlFor="reason">
            Motivo del cambio (opcional, queda en el historial)
          </label>
          <input id="reason" name="reason" className="input" placeholder="Ej. corregido con el estado de cuenta" />
        </div>
      )}

      <div className="flex justify-end">
        <button type="submit" className="btn-primary">
          {editing ? "Guardar cambios" : "Registrar movimiento"}
        </button>
      </div>
    </ActionForm>
  );
}
