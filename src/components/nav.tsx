"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowLeftRight,
  BarChart3,
  FileText,
  CalendarClock,
  Menu as MenuIcon,
  X,
  LayoutDashboard,
  LineChart as LineChartIcon,
  ListChecks,
  PiggyBank,
  Plane,
  Repeat,
  Settings,
  ShoppingBag,
  Tags,
  Target,
  Upload,
  Wallet,
  LogOut,
  type LucideIcon,
} from "lucide-react";
import { cx } from "./ui";
import { ThemeToggle } from "./theme-toggle";
import { logout } from "@/app/login/actions";
import { APP } from "@/lib/app-info";

interface Item {
  href: string;
  label: string;
  short: string;
  icon: LucideIcon;
}

type Group = { title: string | null; items: Item[] };

const FINANCE_GROUPS: Group[] = [
  { title: null, items: [{ href: "/", label: "Inicio", short: "Inicio", icon: LayoutDashboard }] },
  {
    title: "Finanzas",
    items: [
      { href: "/pagos", label: "Pagos de tarjetas", short: "Pagos", icon: CalendarClock },
      { href: "/movimientos", label: "Movimientos", short: "Movs.", icon: ArrowLeftRight },
      { href: "/cuentas", label: "Cuentas y deudas", short: "Cuentas", icon: Wallet },
      { href: "/planes", label: "Meses y recurrentes", short: "Meses", icon: Repeat },
      { href: "/presupuestos", label: "Presupuestos", short: "Presup.", icon: PiggyBank },
      { href: "/importar", label: "Importar CSV", short: "Importar", icon: Upload },
    ],
  },
  {
    title: "Planeación",
    items: [
      { href: "/metas", label: "Metas de ahorro", short: "Metas", icon: Target },
      { href: "/compras", label: "Compras planeadas", short: "Compras", icon: ShoppingBag },
      { href: "/viajes", label: "Viajes", short: "Viajes", icon: Plane },
      { href: "/simulador", label: "Simulador", short: "Simular", icon: LineChartIcon },
    ],
  },
  {
    title: "Análisis",
    items: [
      { href: "/analitica", label: "Analítica", short: "Análisis", icon: BarChart3 },
      { href: "/reportes", label: "Reporte mensual", short: "Reporte", icon: FileText },
    ],
  },
  {
    title: "Sistema",
    items: [
      { href: "/pendientes", label: "Pendientes", short: "Pend.", icon: ListChecks },
      { href: "/categorias", label: "Categorías", short: "Categ.", icon: Tags },
      { href: "/ajustes", label: "Ajustes", short: "Más", icon: Settings },
    ],
  },
];

const MOBILE = ["/", "/pagos", "/movimientos", "/cuentas"];

function isActive(pathname: string, href: string) {
  if (href === "/") return pathname === href;
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function Sidebar({
  openCount,
  dataset,
  auth,
}: {
  openCount: number;
  dataset: string;
  auth: boolean;
}) {
  const pathname = usePathname();
  const groups = FINANCE_GROUPS;
  return (
    <aside className="sticky top-0 hidden h-screen print:!hidden w-60 shrink-0 flex-col overflow-y-auto bg-[var(--rail)] px-3 py-5 text-[var(--rail-fg)] lg:flex">
      <div className="mb-4 px-3">
        <div className="flex items-center titulo text-4xl !font-extrabold">{APP.name}</div>
      </div>
      <nav className="flex flex-col gap-3">
        {groups.map((g, gi) => (
          <div key={gi} className="flex flex-col gap-0.5">
            {g.title && <div className="px-3 pb-1 text-xs font-semibold text-[var(--rail-muted)]">{g.title}</div>}
            {g.items.map(({ href, label, icon: Icon }) => (
              <Link
                key={href}
                href={href}
                className={cx(
                  "flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition",
                  isActive(pathname, href) ? "bg-[var(--ambar)] !font-semibold text-[var(--tinta)]" : "hover:bg-white/10",
                )}
              >
                <Icon size={18} strokeWidth={2} />
                <span className="flex-1">{label}</span>
                {href === "/pendientes" && openCount > 0 && (
                  <span className="num rounded-full bg-white px-1.5 text-xs font-semibold text-[var(--tinta)]">{openCount}</span>
                )}
              </Link>
            ))}
          </div>
        ))}
      </nav>
      <div className="mt-auto flex items-center justify-between px-3 pt-4">
        <span className="text-xs text-[var(--rail-muted)]">Datos: {dataset === "demo" ? "DEMO" : "reales"}</span>
        <span className="flex items-center gap-1">
          {auth && (
            <form action={logout}>
              <button type="submit" className="grid h-10 w-10 place-items-center rounded-xl opacity-80 hover:opacity-100" title="Cerrar sesión" aria-label="Cerrar sesión">
                <LogOut size={16} strokeWidth={1.8} />
              </button>
            </form>
          )}
          <ThemeToggle />
        </span>
      </div>
    </aside>
  );
}

export function BottomNav({ openCount, auth }: { openCount: number; auth: boolean }) {
  const pathname = usePathname();
  const groups = FINANCE_GROUPS;
  const all = groups.flatMap((g) => g.items);
  const items = MOBILE.map((h) => all.find((i) => i.href === h)!);
  const inMore = !items.some((i) => isActive(pathname, i.href));
  const sheet = useRef<HTMLDialogElement>(null);
  useEffect(() => sheet.current?.close(), [pathname]);
  return (
    <>
      <nav className="barra print:hidden lg:!hidden" aria-label="Secciones">
        {items.map(({ href, short, icon: Icon }) => (
          <Link key={href} href={href} data-activo={isActive(pathname, href)} aria-current={isActive(pathname, href) ? "page" : undefined}>
            <Icon size={20} strokeWidth={2} />
            {short}
          </Link>
        ))}
        <button type="button" data-activo={inMore} aria-haspopup="dialog" onClick={() => sheet.current?.showModal()}>
          <MenuIcon size={20} strokeWidth={2} />
          Más
          {openCount > 0 && <span className="absolute right-[24%] top-2 h-2.5 w-2.5 rounded-full bg-[var(--ambar)]" aria-label={`${openCount} pendientes`} />}
        </button>
      </nav>
      <dialog ref={sheet} className="hoja" aria-label="Todas las secciones" onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="titulo text-4xl !font-extrabold">Todo</h2>
          <span className="flex items-center gap-1">
            <ThemeToggle />
            <button type="button" className="grid h-11 w-11 place-items-center rounded-xl bg-surface-2" aria-label="Cerrar" onClick={() => sheet.current?.close()}>
              <X size={20} />
            </button>
          </span>
        </div>
        {groups.map((g, i) => (
          <div key={i} className="mb-4">
            {g.title && <div className="mb-1.5 text-sm font-semibold text-muted">{g.title}</div>}
            <div className="grid grid-cols-2 gap-2">
              {g.items.map(({ href, label, icon: Icon }) => {
                const n = href === "/pendientes" ? openCount : 0;
                return (
                  <Link
                    key={href}
                    href={href}
                    onClick={() => sheet.current?.close()}
                    className={cx("flex min-h-13 items-center gap-2.5 rounded-2xl px-3 py-2 text-sm font-semibold leading-tight", isActive(pathname, href) ? "bg-[var(--ambar)] text-[var(--tinta)]" : "bg-surface-2")}
                  >
                    <Icon size={20} strokeWidth={2} className="shrink-0" />
                    <span className="min-w-0 flex-1">{label}</span>
                    {n > 0 && <span className="num rounded-full bg-surface px-1.5 text-xs text-fg">{n}</span>}
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
        <div className="flex gap-2">
          {auth && (
            <form action={logout}>
              <button type="submit" className="btn-ghost min-h-12">Cerrar sesión</button>
            </form>
          )}
        </div>
      </dialog>
    </>
  );
}
