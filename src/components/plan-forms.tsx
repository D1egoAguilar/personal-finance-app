import { centsToInput } from "@/domain/money";
import type { PlanRow } from "@/server/services/plans";

type Opt = { id: string; name: string };

/** Campos de un plan a meses (crear/editar). Server component. */
export function PlanFields({ initial, liabilities, cards, today }: { initial?: PlanRow; liabilities: Opt[]; cards: Opt[]; today: string }) {
  const k = initial?.id ?? "new";
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <div className="sm:col-span-2">
        <label className="label" htmlFor={`desc-${k}`}>Descripción</label>
        <input id={`desc-${k}`} name="description" required maxLength={120} className="input" defaultValue={initial?.description} placeholder="Ej. Mac mini, Amazon a meses" />
      </div>
      <div>
        <label className="label" htmlFor={`kind-${k}`}>Tipo</label>
        <select id={`kind-${k}`} name="kind" className="input" defaultValue={initial?.kind ?? "msi"}>
          <option value="msi">Meses sin intereses</option>
          <option value="financiamiento">Financiamiento con intereses</option>
          <option value="prestamo">Préstamo</option>
        </select>
      </div>
      <div>
        <label className="label" htmlFor={`cert-${k}`}>Certeza</label>
        <select id={`cert-${k}`} name="certainty" className="input" defaultValue={initial?.certainty ?? "confirmado"}>
          <option value="confirmado">Confirmado (estado de cuenta)</option>
          <option value="reportado">Por validar</option>
        </select>
      </div>
      <div className="sm:col-span-2">
        <label className="label" htmlFor={`acc-${k}`}>¿En qué deuda está el saldo pendiente?</label>
        <select id={`acc-${k}`} name="accountId" required className="input" defaultValue={initial?.accountId ?? ""}>
          <option value="" disabled>Selecciona…</option>
          {liabilities.map((a) => (
            <option key={a.id} value={a.id}>{a.name}</option>
          ))}
        </select>
      </div>
      <div>
        <label className="label" htmlFor={`bill-${k}`}>Tarjeta que cobra la cuota</label>
        <select id={`bill-${k}`} name="billingAccountId" className="input" defaultValue={initial?.billingAccountId ?? ""}>
          <option value="">— Ninguna (préstamo con día fijo) —</option>
          {cards.map((a) => (
            <option key={a.id} value={a.id}>{a.name}</option>
          ))}
        </select>
      </div>
      <div>
        <label className="label" htmlFor={`due-${k}`}>Día de pago (si no es tarjeta)</label>
        <input id={`due-${k}`} name="dueDay" type="number" min={1} max={31} className="input num" defaultValue={initial?.dueDay ?? ""} />
      </div>
      <div>
        <label className="label" htmlFor={`months-${k}`}>Total de meses</label>
        <input id={`months-${k}`} name="months" type="number" min={1} max={120} required className="input num" defaultValue={initial?.months} />
      </div>
      <div>
        <label className="label" htmlFor={`billed-${k}`}>Cuotas ya cobradas</label>
        <input id={`billed-${k}`} name="billedCount" type="number" min={0} max={120} required className="input num" defaultValue={initial?.billedCount ?? 0} />
      </div>
      <div>
        <label className="label" htmlFor={`inst-${k}`}>Cuota mensual</label>
        <input id={`inst-${k}`} name="installment" required inputMode="decimal" className="input num" defaultValue={initial ? centsToInput(initial.installmentCents) : ""} placeholder="0.00" />
      </div>
      <div>
        <label className="label" htmlFor={`rem-${k}`}>Saldo pendiente (sin cobrar)</label>
        <input id={`rem-${k}`} name="remaining" required inputMode="decimal" className="input num" defaultValue={initial ? centsToInput(initial.remainingCents) : ""} placeholder="0.00" />
      </div>
      <div>
        <label className="label" htmlFor={`asof-${k}`}>Datos al día</label>
        <input id={`asof-${k}`} name="asOf" type="date" required className="input" defaultValue={initial?.asOf ?? today} />
      </div>
      <div>
        <label className="label" htmlFor={`rate-${k}`}>Tasa anual % (0 si es MSI)</label>
        <input id={`rate-${k}`} name="ratePct" inputMode="decimal" className="input num" defaultValue={initial ? String(initial.annualRateBp / 100) : "0"} />
      </div>
      <div>
        <label className="label" htmlFor={`pd-${k}`}>Fecha de compra (opcional)</label>
        <input id={`pd-${k}`} name="purchaseDate" type="date" className="input" defaultValue={initial?.purchaseDate ?? ""} />
      </div>
      <div className="sm:col-span-2 lg:col-span-3">
        <label className="label" htmlFor={`notes-${k}`}>Notas</label>
        <input id={`notes-${k}`} name="notes" className="input" defaultValue={initial?.notes ?? ""} />
      </div>
    </div>
  );
}

export interface RuleInitial {
  id: string;
  name: string;
  kind: "ingreso" | "gasto";
  amountCents: number;
  accountId: string | null;
  categoryId: string | null;
  frequency: string;
  dayOfMonth: number | null;
  weekendAdjust: "ninguno" | "anterior" | "siguiente";
  startDate: string;
  endDate: string | null;
  certainty: "confirmado" | "estimado";
  notes: string | null;
}

/** Campos de un ingreso/gasto recurrente. */
export function RuleFields({
  initial,
  accounts,
  categories,
  today,
}: {
  initial?: RuleInitial;
  accounts: Opt[];
  categories: (Opt & { kind: "income" | "expense" })[];
  today: string;
}) {
  const k = initial?.id ?? "new";
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <div>
        <label className="label" htmlFor={`rn-${k}`}>Nombre</label>
        <input id={`rn-${k}`} name="name" required maxLength={80} className="input" defaultValue={initial?.name} placeholder="Ej. Sueldo, Internet, Luz" />
      </div>
      <div>
        <label className="label" htmlFor={`rk-${k}`}>Tipo</label>
        <select id={`rk-${k}`} name="kind" className="input" defaultValue={initial?.kind ?? "gasto"}>
          <option value="gasto">Gasto</option>
          <option value="ingreso">Ingreso</option>
        </select>
      </div>
      <div>
        <label className="label" htmlFor={`ra-${k}`}>Importe {initial?.certainty === "estimado" ? "(aprox.)" : ""}</label>
        <input id={`ra-${k}`} name="amount" required inputMode="decimal" className="input num" defaultValue={initial ? centsToInput(initial.amountCents) : ""} placeholder="0.00" />
      </div>
      <div>
        <label className="label" htmlFor={`rc-${k}`}>Certeza</label>
        <select id={`rc-${k}`} name="certainty" className="input" defaultValue={initial?.certainty ?? "estimado"}>
          <option value="confirmado">Monto fijo confirmado</option>
          <option value="estimado">Estimado / variable</option>
        </select>
      </div>
      <div>
        <label className="label" htmlFor={`rf-${k}`}>Frecuencia</label>
        <select id={`rf-${k}`} name="frequency" className="input" defaultValue={initial?.frequency ?? "mensual"}>
          <option value="semanal">Semanal</option>
          <option value="quincenal">Quincenal</option>
          <option value="mensual">Mensual</option>
          <option value="bimestral">Bimestral</option>
          <option value="anual">Anual</option>
        </select>
      </div>
      <div>
        <label className="label" htmlFor={`rd-${k}`}>Día del mes</label>
        <input id={`rd-${k}`} name="dayOfMonth" type="number" min={1} max={31} className="input num" defaultValue={initial?.dayOfMonth ?? ""} />
      </div>
      <div>
        <label className="label" htmlFor={`rw-${k}`}>Si cae en fin de semana</label>
        <select id={`rw-${k}`} name="weekendAdjust" className="input" defaultValue={initial?.weekendAdjust ?? "ninguno"}>
          <option value="ninguno">No se mueve</option>
          <option value="anterior">Se adelanta al viernes</option>
          <option value="siguiente">Se pasa al lunes</option>
        </select>
      </div>
      <div>
        <label className="label" htmlFor={`rs-${k}`}>Desde</label>
        <input id={`rs-${k}`} name="startDate" type="date" required className="input" defaultValue={initial?.startDate ?? today} />
      </div>
      <div>
        <label className="label" htmlFor={`re-${k}`}>Hasta (opcional)</label>
        <input id={`re-${k}`} name="endDate" type="date" className="input" defaultValue={initial?.endDate ?? ""} />
      </div>
      <div>
        <label className="label" htmlFor={`racc-${k}`}>Cuenta</label>
        <select id={`racc-${k}`} name="accountId" className="input" defaultValue={initial?.accountId ?? ""}>
          <option value="">—</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>{a.name}</option>
          ))}
        </select>
      </div>
      <div>
        <label className="label" htmlFor={`rcat-${k}`}>Categoría</label>
        <select id={`rcat-${k}`} name="categoryId" className="input" defaultValue={initial?.categoryId ?? ""}>
          <option value="">—</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>{c.name} ({c.kind === "income" ? "ingreso" : "gasto"})</option>
          ))}
        </select>
      </div>
      <div className="sm:col-span-2">
        <label className="label" htmlFor={`rno-${k}`}>Notas</label>
        <input id={`rno-${k}`} name="notes" className="input" defaultValue={initial?.notes ?? ""} />
      </div>
    </div>
  );
}
