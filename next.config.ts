import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
];

const nextConfig: NextConfig = {
  // Servidor autocontenido (.next/standalone) para la imagen de Docker.
  output: "standalone",
  // better-sqlite3 es un módulo nativo: no se empaqueta, se carga desde node_modules.
  serverExternalPackages: ["better-sqlite3"],
  // Tus datos nunca van dentro del build (viven en un volumen).
  outputFileTracingExcludes: { "*": ["data/**", "*.pdf", "*.jpg", "*.md"] },
  poweredByHeader: false,
  // Archivos CSV de bancos (hasta ~2 MB) se suben con Server Actions.
  experimental: { serverActions: { bodySizeLimit: "3mb" } },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
