import { getHandle } from "@/server/db/client";

export const dynamic = "force-dynamic";

/** Para el healthcheck de Docker. Público: no revela datos. */
export async function GET() {
  try {
    const h = await getHandle();
    h.sqlite.prepare("SELECT 1").get();
    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ ok: false }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
