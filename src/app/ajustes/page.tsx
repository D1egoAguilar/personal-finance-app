import path from "node:path";
import { getHandle } from "@/server/db/client";
import { autoBackupConfig, listBackups, syncBackupFiles } from "@/server/services/backup";
import { checkIntegrity } from "@/server/services/integrity";
import { listSources } from "@/server/services/pending";
import { hasPin, PIN_MAX, PIN_MIN } from "@/server/services/auth";
import { authEnabled } from "@/server/auth/session";
import { backupNow, restoreBackup } from "../actions";
import { logout, logoutEverywhere, updatePin } from "../login/actions";
import { ActionForm } from "@/components/action-form";
import { Badge, Card, Empty, Notice, PageHeader } from "@/components/ui";
import { formatDate } from "@/domain/dates";

const KIND_LABEL: Record<string, { label: string; tone: "neutral" | "info" | "warn" | "pos" }> = {
  manual: { label: "manual", tone: "neutral" },
  auto: { label: "automático", tone: "pos" },
  pre_migration: { label: "antes de migrar", tone: "info" },
  pre_restore: { label: "antes de restaurar", tone: "warn" },
};

export default async function AjustesPage({ searchParams }: { searchParams: Promise<{ restaurado?: string }> }) {
  const { restaurado } = await searchParams;
  const handle = await getHandle();
  syncBackupFiles(handle);
  const backups = listBackups(handle.db);
  const srcs = listSources(handle.db);
  const integrity = checkIntegrity(handle.db);
  const auth = authEnabled();
  const pinSet = hasPin(handle.db);
  const auto = autoBackupConfig();
  const pinField = (name: string, label: string) => (
    <div>
      <label className="label" htmlFor={`pin-${name}`}>{label}</label>
      <input
        id={`pin-${name}`}
        name={name}
        type="password"
        inputMode="numeric"
        pattern="[0-9]*"
        maxLength={PIN_MAX}
        required
        autoComplete={name === "current" ? "current-password" : "new-password"}
        className="input num"
      />
    </div>
  );

  return (
    <>
      <PageHeader title="Ajustes" subtitle="Acceso, datos, respaldos y fuentes de información." />
      {restaurado && (
        <div className="mb-4">
          <Notice tone="info">
            Base restaurada desde <code>{restaurado}</code>. Se guardó una copia del estado anterior (&quot;antes de restaurar&quot;) por si necesitas deshacerlo.
          </Notice>
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Base de datos">
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Conjunto de datos</dt>
              <dd>{handle.dataset === "demo" ? <Badge tone="warn">DEMO (ficticio)</Badge> : <Badge tone="pos">Reales</Badge>}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Archivo</dt>
              <dd className="truncate font-mono text-xs">{path.relative(process.cwd(), handle.file) || handle.file}</dd>
            </div>
          </dl>
          <p className="mt-3 text-xs text-muted">
            Real: <code>npm run dev</code> · Demo: <code>npm run dev:demo</code> (puerto 3001). Son archivos distintos: los datos ficticios nunca tocan tus datos reales.
          </p>
        </Card>

        <Card title="Acceso con PIN">
          {!auth ? (
            <p className="text-sm text-muted">
              El PIN está desactivado en este modo ({handle.dataset === "demo" ? "demo" : "FINANCE_AUTH=off"}). Con datos reales se pide siempre.
            </p>
          ) : (
            <>
              <p className="mb-3 text-sm text-muted">
                {pinSet ? "Cada dispositivo pide el PIN una vez y la sesión dura 30 días." : "Aún no hay PIN."} Tras 5 intentos fallidos el acceso se bloquea unos minutos.
              </p>
              <ActionForm action={updatePin} resetOnSuccess className="grid gap-2 sm:grid-cols-3">
                {pinField("current", "PIN actual")}
                {pinField("pin", `Nuevo (${PIN_MIN}–${PIN_MAX} dígitos)`)}
                {pinField("pin2", "Repite el nuevo")}
                <div className="sm:col-span-3">
                  <button className="btn-primary" type="submit">Cambiar PIN</button>
                </div>
              </ActionForm>
              <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-3">
                <form action={logout}>
                  <button className="btn-ghost" type="submit">Cerrar sesión</button>
                </form>
                <form action={logoutEverywhere}>
                  <button className="btn-ghost" type="submit">Cerrar sesión en todos los dispositivos</button>
                </form>
              </div>
            </>
          )}
        </Card>

        <Card
          title="Salud de los datos"
          action={integrity.ok ? <Badge tone="pos">todo cuadra</Badge> : <Badge tone="neg">revisar</Badge>}
          className="lg:col-span-2"
        >
          <ul className="divide-y divide-line text-sm">
            {integrity.checks.map((c) => (
              <li key={c.key} className="py-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span>
                    <span className={c.ok ? "text-pos" : "text-neg"} aria-hidden>{c.ok ? "✓" : "✗"}</span> {c.label}
                  </span>
                  <span className="text-xs text-muted">{c.detail}</span>
                </div>
                {!c.ok && c.items && c.items.length > 0 && (
                  <ul className="mt-1 list-disc pl-6 text-xs text-muted">
                    {c.items.map((it, i) => <li key={i}>{it}</li>)}
                  </ul>
                )}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted">Se revisa cada vez que abres esta página. Solo lee: no corrige nada por sí sola.</p>
        </Card>

        <Card title="Exportar">
          <p className="mb-3 text-sm text-muted">JSON: todas las tablas (importes en centavos), útil como respaldo legible. CSV: movimientos para Excel.</p>
          <div className="flex flex-wrap gap-2">
            <a href="/api/export" className="btn-ghost">Descargar JSON</a>
            <a href="/api/export/movimientos" className="btn-ghost">Movimientos CSV</a>
          </div>
        </Card>

        <Card title="Más secciones">
          <div className="flex flex-wrap gap-2">
            <a href="/analitica" className="btn-ghost">Analítica</a>
            <a href="/reportes" className="btn-ghost">Reporte mensual</a>
            <a href="/pendientes" className="btn-ghost">Pendientes</a>
            <a href="/metas" className="btn-ghost">Metas</a>
            <a href="/compras" className="btn-ghost">Compras planeadas</a>
            <a href="/viajes" className="btn-ghost">Viajes</a>
            <a href="/simulador" className="btn-ghost">Simulador</a>
            <a href="/presupuestos" className="btn-ghost">Presupuestos</a>
            <a href="/planes" className="btn-ghost">Meses y recurrentes</a>
            <a href="/importar" className="btn-ghost">Importar CSV</a>
            <a href="/categorias" className="btn-ghost">Categorías</a>
          </div>
        </Card>

        <Card title="Respaldos" className="lg:col-span-2">
          <ActionForm action={backupNow} className="mb-3">
            <button className="btn-primary" type="submit">Crear respaldo ahora</button>
          </ActionForm>
          <p className="mb-3 text-xs text-muted">
            Copias consistentes del archivo SQLite en <code>data/backups/</code>.{" "}
            {auto.everyHours > 0
              ? `Automático cada ${auto.everyHours} h si hubo cambios; se conservan los últimos ${auto.keep} automáticos (los manuales nunca se borran).`
              : "Los respaldos automáticos están desactivados (FINANCE_BACKUP_HOURS=0)."}{" "}
            También se respalda antes de migrar y antes de restaurar. Descarga uno de vez en cuando y guárdalo fuera del servidor.
          </p>
          {backups.length === 0 ? (
            <Empty>Aún no hay respaldos.</Empty>
          ) : (
            <ul className="divide-y divide-line text-sm">
              {backups.map((b) => (
                <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span className="flex min-w-0 flex-col">
                    <span className="flex items-center gap-2">
                      {new Date(b.createdAt).toLocaleString("es-MX", { timeZone: "America/Mexico_City" })}
                      <Badge tone={KIND_LABEL[b.kind]?.tone ?? "neutral"}>{KIND_LABEL[b.kind]?.label ?? b.kind}</Badge>
                      {!b.exists && <Badge tone="neg">archivo no encontrado</Badge>}
                    </span>
                    <span className="truncate font-mono text-xs text-muted">
                      {path.basename(b.filePath)} · {Math.round(b.sizeBytes / 1024)} KB
                    </span>
                  </span>
                  {b.exists && (
                    <span className="flex flex-wrap items-center gap-2">
                      <a href={`/api/backups/${b.id}`} className="btn-ghost text-xs">Descargar</a>
                      <details className="relative">
                        <summary className="btn-ghost cursor-pointer list-none text-xs">Restaurar…</summary>
                        <ActionForm action={restoreBackup} className="mt-2 flex flex-wrap items-end gap-2 rounded-lg border border-line bg-surface-2 p-3">
                          <input type="hidden" name="id" value={b.id} />
                          <div>
                            <label className="label" htmlFor={`confirm-${b.id}`}>Escribe RESTAURAR</label>
                            <input id={`confirm-${b.id}`} name="confirm" className="input" autoComplete="off" required />
                          </div>
                          <button className="btn-primary" type="submit">Restaurar esta copia</button>
                          <p className="w-full text-xs text-muted">
                            Reemplaza todos tus datos actuales por los de esta copia. Antes se guarda un respaldo del estado actual.
                          </p>
                        </ActionForm>
                      </details>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Fuentes de información" className="lg:col-span-2">
          <ul className="divide-y divide-line text-sm">
            {srcs.map((s) => (
              <li key={s.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                <span>
                  {s.code && <span className="mr-2 font-medium">{s.code}</span>}
                  {s.label}
                  {s.notes && <span className="ml-2 text-xs text-muted">{s.notes}</span>}
                </span>
                <span className="text-xs text-muted">{formatDate(s.sourceDate)}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}
