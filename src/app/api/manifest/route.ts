import { APP } from "@/lib/app-info";

export const dynamic = "force-dynamic";

export function GET() {
  const icon = (size: number) => ({ src: `/api/app-icon?size=${size}`, sizes: `${size}x${size}`, type: "image/png", purpose: "any" });
  return Response.json(
    {
      id: "/",
      name: APP.name,
      short_name: APP.name,
      description: APP.description,
      start_url: "/",
      scope: "/",
      display: "standalone",
      background_color: "#eef2fa",
      theme_color: "#cfe3f8",
      icons: [icon(192), icon(512), { ...icon(512), purpose: "maskable" }],
    },
    { headers: { "Content-Type": "application/manifest+json", "Cache-Control": "no-cache" } },
  );
}
