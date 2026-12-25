import { ImageResponse } from "next/og";
import { APP } from "@/lib/app-info";

/** Ícono PNG (también sirve como apple-touch-icon, que no acepta SVG). */
export function GET(request: Request) {
  const size = Math.min(1024, Math.max(32, Number(new URL(request.url).searchParams.get("size")) || 192));
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: APP.color }}>
        <svg width={size * 0.62} height={size * 0.62} viewBox="0 0 32 32">
          <path d="M5 22l6-6 5 4 11-11" fill="none" stroke="#fff" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
    ),
    { width: size, height: size, headers: { "Cache-Control": "public, max-age=86400" } },
  );
}
