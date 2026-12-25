import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import "@fontsource/barlow/latin-400.css";
import "@fontsource/barlow/latin-500.css";
import "@fontsource/barlow/latin-600.css";
import "@fontsource/barlow/latin-700.css";
import "@fontsource/barlow-condensed/latin-600.css";
import "@fontsource/barlow-condensed/latin-700.css";
import "@fontsource/barlow-condensed/latin-700-italic.css";
import "@fontsource/barlow-condensed/latin-800-italic.css";
import "./globals.css";
import { BottomNav, Sidebar } from "@/components/nav";
import { APP } from "@/lib/app-info";
import { themeScript } from "@/components/theme-toggle";
import { ThemeToggle } from "@/components/theme-toggle";
import { getHandle } from "@/server/db/client";
import { countOpen } from "@/server/services/pending";
import { authEnabled } from "@/server/auth/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { default: APP.name, template: `%s · ${APP.name}` },
  description: APP.description,
  robots: { index: false, follow: false },
  applicationName: APP.name,
  manifest: "/api/manifest",
  icons: {
    icon: [{ url: "/api/app-icon?size=192", type: "image/png", sizes: "192x192" }],
    apple: [{ url: "/api/app-icon?size=180", sizes: "180x180" }],
  },
  appleWebApp: { capable: true, title: APP.name, statusBarStyle: "default" },
};

export async function generateViewport(): Promise<Viewport> {
  return {
    width: "device-width",
    initialScale: 1,
    viewportFit: "cover",
    themeColor: [
      { media: "(prefers-color-scheme: light)", color: "#cfe3f8" },
      { media: "(prefers-color-scheme: dark)", color: "#0d1330" },
    ],
  };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const handle = await getHandle();
  // El proxy marca la ruta; /login se muestra sin navegación ni datos.
  const bare = (await headers()).get("x-app-path") === "/login";
  const head = (
    <head>
      <script dangerouslySetInnerHTML={{ __html: themeScript }} />
    </head>
  );
  if (bare) {
    return (
      <html lang="es-MX" suppressHydrationWarning>
        {head}
        <body className="lienzo min-h-screen font-sans antialiased">
          <main className="mx-auto max-w-6xl px-4 py-10">{children}</main>
        </body>
      </html>
    );
  }
  const open = countOpen(handle.db);
  const openCount = open.pending + open.conflicts;
  return (
    <html lang="es-MX" suppressHydrationWarning>
      {head}
      <body className="min-h-screen font-sans antialiased">
        {handle.dataset === "demo" && (
          <div className="sticky top-0 z-40 bg-warn-bg px-4 py-1.5 text-center text-xs font-semibold text-warn">
            MODO DEMO · datos ficticios (data/demo.db). Tus datos reales no se ven ni se modifican aquí.
          </div>
        )}
        <div className="flex">
          <Sidebar openCount={openCount} dataset={handle.dataset} auth={authEnabled()} />
          <div className="lienzo relative min-w-0 flex-1">
            <header className="flex items-center justify-between px-4 pb-1 pt-3 lg:hidden print:hidden">
              <span className="flex items-center titulo text-2xl">
                {APP.name}
              </span>
              <span className="flex items-center gap-2">
                <ThemeToggle />
              </span>
            </header>
            <main className="mx-auto max-w-6xl px-4 pb-32 pt-4 sm:px-6 lg:pb-12 lg:pt-8">{children}</main>
          </div>
        </div>
        <BottomNav openCount={openCount} auth={authEnabled()} />
      </body>
    </html>
  );
}
