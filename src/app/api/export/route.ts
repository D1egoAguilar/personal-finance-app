import { getHandle } from "@/server/db/client";
import { exportAll } from "@/server/services/backup";

export const dynamic = "force-dynamic";

export async function GET() {
  const handle = await getHandle();
  const data = exportAll(handle.db);
  const stamp = new Date().toISOString().slice(0, 10);
  return new Response(JSON.stringify(data, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="finance-${handle.dataset}-${stamp}.json"`,
      "Cache-Control": "no-store",
    },
  });
}
