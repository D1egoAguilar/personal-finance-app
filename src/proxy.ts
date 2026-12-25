import { NextResponse, type NextRequest } from "next/server";
import { authEnabled, getSecret, SESSION_COOKIE, verifyToken } from "@/server/auth/session";

/** Rutas que no requieren sesión. */
const PUBLIC = ["/login", "/api/health", "/api/manifest", "/api/app-icon"];

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  // El servidor escucha en otro puerto (3000 dentro de Docker): las redirecciones usan la dirección que pidió el navegador.
  const host = request.headers.get("host");
  const here = (path: string) => (host ? `${request.nextUrl.protocol}//${host}${path}` : new URL(path, request.url).toString());

  // El layout necesita la ruta para mostrar /login sin navegación.
  const headers = new Headers(request.headers);
  headers.set("x-app-path", pathname);
  const pass = () => NextResponse.next({ request: { headers } });

  if (!authEnabled() || PUBLIC.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return pass();
  if (verifyToken(request.cookies.get(SESSION_COOKIE)?.value, getSecret())) return pass();

  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Sesión requerida" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  const next = pathname !== "/" ? `?next=${encodeURIComponent(pathname + search)}` : "";
  // 303: también convierte en GET los POST de Server Actions sin sesión.
  return NextResponse.redirect(here(`/login${next}`), 303);
}

export const config = {
  // Todo excepto archivos estáticos de Next y el ícono.
  matcher: ["/((?!_next/static|_next/image|icon.svg|favicon.ico).*)"],
};
