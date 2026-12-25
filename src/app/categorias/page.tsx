import { getDb } from "@/server/db/client";
import { listCategories } from "@/server/services/categories";
import { deleteCategory, saveCategory } from "../actions";
import { ActionForm } from "@/components/action-form";
import { Badge, Card, PageHeader } from "@/components/ui";

type Cat = ReturnType<typeof listCategories>[number];

function CategoryRow({ c }: { c: Cat }) {
  return (
    <li className="py-3">
      <details>
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm">
          <span className="flex items-center gap-2">
            <span className="h-3 w-3 rounded-full" style={{ background: c.color ?? "var(--muted)" }} />
            <span className={c.archivedAt ? "text-muted line-through" : ""}>{c.name}</span>
            {c.isSystem && <Badge>Sistema</Badge>}
            {c.excludeFromAverages && <Badge tone="info">No líquido</Badge>}
            {c.archivedAt && <Badge>Archivada</Badge>}
          </span>
          <span className="text-xs text-muted">{c.usageCount} mov.</span>
        </summary>
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <ActionForm action={saveCategory} className="flex flex-1 flex-wrap items-end gap-2">
            <input type="hidden" name="id" value={c.id} />
            <input type="hidden" name="kind" value={c.kind} />
            <input name="name" defaultValue={c.name} className="input min-w-40 flex-1" disabled={c.isSystem} aria-label="Nombre" />
            {c.isSystem && <input type="hidden" name="name" value={c.name} />}
            <input name="color" type="color" defaultValue={c.color ?? "#94a3b8"} className="h-9 w-12 cursor-pointer rounded-lg border border-line bg-surface" aria-label="Color" />
            {c.kind === "income" && !c.isSystem && (
              <label className="flex items-center gap-1.5 text-xs">
                <input type="checkbox" name="excludeFromAverages" defaultChecked={c.excludeFromAverages} /> No líquido
              </label>
            )}
            <button className="btn-ghost" type="submit">Guardar</button>
          </ActionForm>
          {!c.isSystem && (
            <ActionForm
              action={deleteCategory}
              confirmText={c.archivedAt ? undefined : c.usageCount > 0 ? "Tiene movimientos: se archivará (no se pierde historial). ¿Continuar?" : "¿Eliminar la categoría?"}
            >
              <input type="hidden" name="id" value={c.id} />
              {c.archivedAt && <input type="hidden" name="restore" value="1" />}
              <button className={c.archivedAt ? "btn-ghost" : "btn-danger"} type="submit">
                {c.archivedAt ? "Restaurar" : c.usageCount > 0 ? "Archivar" : "Eliminar"}
              </button>
            </ActionForm>
          )}
        </div>
      </details>
    </li>
  );
}

export default async function CategoriasPage() {
  const cats = listCategories(await getDb(), { includeArchived: true });
  const groups = [
    { kind: "expense", title: "Gastos" },
    { kind: "income", title: "Ingresos" },
  ] as const;
  return (
    <>
      <PageHeader
        title="Categorías"
        subtitle="Pagos de deuda, transferencias y aportaciones al ahorro no usan categorías: así nunca se cuentan como gasto."
      />
      <div className="grid gap-4 lg:grid-cols-3">
        {groups.map((g) => (
          <Card key={g.kind} title={g.title} className="lg:col-span-1">
            <ul className="divide-y divide-line">
              {cats
                .filter((c) => c.kind === g.kind)
                .map((c) => (
                  <CategoryRow key={c.id} c={c} />
                ))}
            </ul>
          </Card>
        ))}
        <Card title="Nueva categoría">
          <ActionForm action={saveCategory} resetOnSuccess className="space-y-3">
            <div>
              <label className="label" htmlFor="cname">Nombre</label>
              <input id="cname" name="name" className="input" required maxLength={60} />
            </div>
            <div className="grid grid-cols-[1fr_auto] gap-3">
              <div>
                <label className="label" htmlFor="ckind">Tipo</label>
                <select id="ckind" name="kind" className="input" defaultValue="expense">
                  <option value="expense">Gasto</option>
                  <option value="income">Ingreso</option>
                </select>
              </div>
              <div>
                <label className="label" htmlFor="ccolor">Color</label>
                <input id="ccolor" name="color" type="color" defaultValue="#6366f1" className="h-9 w-12 cursor-pointer rounded-lg border border-line bg-surface" />
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs text-muted">
              <input type="checkbox" name="excludeFromAverages" /> Ingreso no líquido (no cuenta como ingreso del mes)
            </label>
            <button className="btn-primary w-full" type="submit">Crear</button>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
