import { getHandle } from "@/server/db/client";
import { movementsCsv } from "@/server/services/imports";

export const dynamic = "force-dynamic";

export async function GET() {
  const handle = await getHandle();
  const stamp = new Date().toISOString().slice(0, 10);
  return new Response(movementsCsv(handle.db), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="movimientos-${handle.dataset}-${stamp}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
