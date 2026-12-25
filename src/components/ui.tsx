import type { ReactNode } from "react";
import { formatMoney } from "@/domain/money";

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(" ");
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="titulo text-[2.75rem] !font-extrabold !leading-[.92] text-balance sm:text-[3.5rem]">{title}</h1>
        {subtitle && <p className="mt-2 max-w-2xl text-base text-fg/80">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Card({ title, action, children, className }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx("card min-w-0 p-5", className)}>
      {(title || action) && (
        <div className="mb-4 flex items-center justify-between gap-2">
          {title && <h2 className="titulo text-[1.625rem]">{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function Stat({
  label,
  value,
  hint,
  tone = "default",
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: "default" | "pos" | "neg" | "warn";
}) {
  return (
    <div className="card p-4">
      <div className="text-xs font-medium text-muted">{label}</div>
      <div
        className={cx(
          "num mt-1 font-display text-[1.75rem] font-bold leading-none sm:text-[2.125rem]",
          tone === "pos" && "text-pos",
          tone === "neg" && "text-neg",
          tone === "warn" && "text-warn",
        )}
      >
        {value}
      </div>
      {hint && <div className="mt-1 text-xs text-muted">{hint}</div>}
    </div>
  );
}

const BADGE: Record<string, string> = {
  neutral: "bg-surface-2 text-muted",
  pos: "bg-pos/12 text-pos",
  neg: "bg-neg/12 text-neg",
  warn: "bg-warn-bg text-warn",
  info: "bg-info-bg text-accent",
};

export function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: keyof typeof BADGE }) {
  return <span className={cx("inline-flex items-center rounded-full px-2 py-0.5 text-[0.8125rem] font-medium whitespace-nowrap", BADGE[tone])}>{children}</span>;
}

export function Money({ cents, signed, className }: { cents: number; signed?: boolean; className?: string }) {
  const tone = signed ? (cents > 0 ? "text-pos" : cents < 0 ? "text-neg" : "") : "";
  return (
    <span className={cx("num", tone, className)}>
      {signed && cents > 0 ? "+" : ""}
      {formatMoney(cents)}
    </span>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-muted">{children}</div>;
}

export function Notice({ children, tone = "warn" }: { children: ReactNode; tone?: "warn" | "info" }) {
  return (
    <div className={cx("rounded-xl px-4 py-3 text-sm", tone === "warn" ? "bg-warn-bg text-warn" : "bg-info-bg text-accent")}>{children}</div>
  );
}

export function Progress({ value, tone = "accent" }: { value: number; tone?: "accent" | "pos" | "warn" | "neg" }) {
  const pct = Math.max(0, Math.min(1, value)) * 100;
  const color = { accent: "bg-accent", pos: "bg-pos", warn: "bg-warn", neg: "bg-neg" }[tone];
  return (
    <div className="h-3 w-full overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuenow={Math.round(pct)}>
      <div className={cx("h-full rounded-full", color)} style={{ width: `${pct}%` }} />
    </div>
  );
}

export const CERTAINTY_LABEL: Record<string, { label: string; tone: keyof typeof BADGE }> = {
  confirmado: { label: "Confirmado", tone: "pos" },
  pendiente: { label: "Pendiente", tone: "warn" },
  reportado: { label: "Reportado", tone: "info" },
  historico: { label: "Histórico", tone: "neutral" },
  proyeccion: { label: "Proyección", tone: "neutral" },
};

export const DEBT_STATUS_LABEL: Record<string, { label: string; tone: keyof typeof BADGE }> = {
  activa: { label: "Activa", tone: "neg" },
  liquidada: { label: "Liquidada", tone: "pos" },
  pendiente_confirmacion: { label: "Pendiente de confirmar", tone: "warn" },
};
