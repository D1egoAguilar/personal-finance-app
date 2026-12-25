import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { getHandle } from "@/server/db/client";
import { backups } from "@/server/db/schema";
import { resolveBackupPath } from "@/server/services/backup";

export const dynamic = "force-dynamic";

/** Descarga un archivo de respaldo (para guardarlo fuera del servidor). */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const handle = await getHandle();
  const row = handle.db.select().from(backups).where(eq(backups.id, id)).get();
  if (!row) return new Response("No encontrado", { status: 404 });
  const file = resolveBackupPath(row.filePath);
  if (!fs.existsSync(/*turbopackIgnore: true*/ file)) return new Response("El archivo ya no existe", { status: 410 });
  return new Response(fs.readFileSync(/*turbopackIgnore: true*/ file), {
    headers: {
      "Content-Type": "application/vnd.sqlite3",
      "Content-Disposition": `attachment; filename="${path.basename(file)}"`,
      "Cache-Control": "no-store",
    },
  });
}
