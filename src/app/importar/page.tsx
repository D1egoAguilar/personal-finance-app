import Link from "next/link";
import { getDb } from "@/server/db/client";
import { listBatches } from "@/server/services/imports";
import { listAccounts } from "@/server/services/accounts";
import { uploadCsv } from "../actions";
import { ActionForm } from "@/components/action-form";
import { Badge, Card, Empty, PageHeader } from "@/components/ui";

const STATUS: Record<string, { label: string; tone: "info" | "warn" | "pos" | "neutral" }> = {
  mapeo: { label: "Falta elegir columnas", tone: "warn" },
  revision: { label: "En revisión", tone: "info" },
  confirmado: { label: "Confirmada", tone: "pos" },
  descartado: { label: "Descartada", tone: "neutral" },
};

export default async function ImportarPage() {
  const db = await getDb();
  const batches = listBatches(db);
  const accounts = listAccounts(db).filter((a) => a.subtype !== "receivable");
  return (
    <>
      <PageHeader
        title="Importar movimientos"
        subtitle="Sube el CSV que exporta tu banco o app. Nada se registra hasta que revises la vista previa y confirmes."
        actions={
          <a href="/api/export/movimientos" className="btn-ghost">
            Exportar movimientos (CSV)
          </a>
        }
      />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="1. Subir archivo">
          <ActionForm action={uploadCsv} className="space-y-3">
            <div>
              <label className="label" htmlFor="accountId">¿De qué cuenta es el archivo?</label>
              <select id="accountId" name="accountId" required className="input" defaultValue="">
                <option value="" disabled>Selecciona…</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                    {a.last4 ? ` ••••${a.last4}` : ""}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="file">Archivo CSV (máx. 2 MB)</label>
              <input id="file" name="file" type="file" required accept=".csv,.txt,text/csv" className="input file:mr-3 file:rounded-md file:border-0 file:bg-surface-2 file:px-2 file:py-1 file:text-xs" />
            </div>
            <button className="btn-primary w-full" type="submit">Subir y continuar</button>
          </ActionForm>
          <p className="mt-3 text-xs text-muted">
            Acepta separador coma, punto y coma o tabulador, y archivos de Excel en español. Si tu banco solo da PDF, ábrelo en Excel o Google Sheets
            y guárdalo como CSV. La importación desde PDF llegará más adelante.
          </p>
        </Card>

        <Card title="Importaciones" className="lg:col-span-2">
          {batches.length === 0 ? (
            <Empty>Aún no has importado archivos.</Empty>
          ) : (
            <ul className="divide-y divide-line">
              {batches.map((b) => {
                const st = STATUS[b.status]!;
                return (
                  <li key={b.id}>
                    <Link href={`/importar/${b.id}`} className="flex flex-wrap items-center justify-between gap-2 py-3 hover:bg-surface-2">
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium">{b.filename}</span>
                        <span className="text-xs text-muted">
                          {b.accountName} · {new Date(b.createdAt).toLocaleString("es-MX")} · {b.rowCount} filas
                          {b.status === "confirmado" && <> · {b.importedCount} importadas</>}
                        </span>
                      </span>
                      <Badge tone={st.tone}>{st.label}</Badge>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
