import { SUBTYPE_LABELS } from "@/server/services/accounts";

/** Campos compartidos del formulario de cuenta (crear y editar). Server component. */
export function AccountFields({
  initial,
  parents,
  editing,
}: {
  initial?: { name: string; institution: string | null; subtype: string; last4: string | null; isLiquid: boolean; parentAccountId: string | null; notes: string | null };
  parents: { id: string; name: string }[];
  editing?: boolean;
}) {
  const subtypes = Object.entries(SUBTYPE_LABELS).filter(([k]) => k !== "system");
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div>
        <label className="label" htmlFor="name">Nombre</label>
        <input id="name" name="name" className="input" required maxLength={80} defaultValue={initial?.name} placeholder="Ej. Cuenta de nómina" />
      </div>
      <div>
        <label className="label" htmlFor="institution">Institución</label>
        <input id="institution" name="institution" className="input" defaultValue={initial?.institution ?? ""} placeholder="Ej. Mi banco" />
      </div>
      <div>
        <label className="label" htmlFor="subtype">Tipo</label>
        <select id="subtype" name="subtype" className="input" defaultValue={initial?.subtype ?? "bank"}>
          {subtypes.map(([k, l]) => (
            <option key={k} value={k}>{l}</option>
          ))}
        </select>
        {editing && <p className="mt-1 text-xs text-muted">No se puede cambiar entre activo y pasivo.</p>}
      </div>
      <div>
        <label className="label" htmlFor="last4">Últimos 4 dígitos (opcional)</label>
        <input id="last4" name="last4" className="input num" inputMode="numeric" pattern="\d{4}" maxLength={4} defaultValue={initial?.last4 ?? ""} placeholder="1234" />
        <p className="mt-1 text-xs text-muted">Nunca captures el número completo, CLABE ni CVV.</p>
      </div>
      <div>
        <label className="label" htmlFor="parentAccountId">Cuenta principal (opcional)</label>
        <select id="parentAccountId" name="parentAccountId" className="input" defaultValue={initial?.parentAccountId ?? ""}>
          <option value="">— Ninguna —</option>
          {parents.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
      </div>
      <label className="flex items-center gap-2 self-end pb-2 text-sm">
        <input type="checkbox" name="isLiquid" defaultChecked={initial ? initial.isLiquid : true} className="h-4 w-4 accent-[var(--accent)]" />
        Dinero disponible (líquido) — solo aplica a activos
      </label>
      <div className="sm:col-span-2">
        <label className="label" htmlFor="notes">Notas</label>
        <textarea id="notes" name="notes" rows={2} className="input" defaultValue={initial?.notes ?? ""} />
      </div>
    </div>
  );
}
