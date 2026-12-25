"use client";

import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

const tooltipStyle = { background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 12, fontSize: 12, color: "var(--fg)" };
const compactMx = new Intl.NumberFormat("es-MX", { notation: "compact", maximumFractionDigits: 1 });

/** Gasto por categoría, apilado por mes. */
export function CategoryStackChart({ months, series }: { months: string[]; series: { name: string; color: string; values: number[] }[] }) {
  const rows = months.map((m, i) => Object.fromEntries([["month", formatMonthShort(m)], ...series.map((s) => [s.name, (s.values[i] ?? 0) / 100])]));
  return (
    <div className="h-72 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} margin={{ top: 4, right: 4, left: -8, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--line)" />
          <XAxis dataKey="month" tickLine={false} axisLine={false} tick={{ fill: "var(--muted)", fontSize: 12 }} />
          <YAxis tickLine={false} axisLine={false} tick={{ fill: "var(--muted)", fontSize: 12 }} tickFormatter={(v: number) => `$${compactMx.format(v)}`} width={56} />
          <Tooltip cursor={{ fill: "var(--surface-2)" }} contentStyle={tooltipStyle} formatter={(v) => formatMoney(Math.round(Number(v) * 100))} />
          <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 11, color: "var(--muted)" }} />
          {series.map((s) => (
            <Bar key={s.name} dataKey={s.name} stackId="a" fill={s.color} maxBarSize={40} isAnimationActive={false} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Saldos al cierre de mes: disponible, deuda, ahorro y patrimonio. */
export function BalancesChart({ data }: { data: { month: string; liquidCents: number; debtCents: number; savingsCents: number; netWorthCents: number }[] }) {
  const rows = data.map((d) => ({ month: formatMonthShort(d.month), Disponible: d.liquidCents / 100, Deuda: d.debtCents / 100, Ahorro: d.savingsCents / 100, Patrimonio: d.netWorthCents / 100 }));
  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={rows} margin={{ top: 4, right: 8, left: -8, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--line)" />
          <XAxis dataKey="month" tickLine={false} axisLine={false} tick={{ fill: "var(--muted)", fontSize: 12 }} />
          <YAxis tickLine={false} axisLine={false} tick={{ fill: "var(--muted)", fontSize: 12 }} tickFormatter={(v: number) => `$${compactMx.format(v)}`} width={60} />
          <Tooltip contentStyle={tooltipStyle} formatter={(v) => formatMoney(Math.round(Number(v) * 100))} />
          <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, color: "var(--muted)" }} />
          <Line type="monotone" dataKey="Disponible" stroke="var(--accent)" strokeWidth={2} dot isAnimationActive={false} />
          <Line type="monotone" dataKey="Deuda" stroke="var(--neg)" strokeWidth={2} dot isAnimationActive={false} />
          <Line type="monotone" dataKey="Ahorro" stroke="var(--pos)" strokeWidth={2} dot isAnimationActive={false} />
          <Line type="monotone" dataKey="Patrimonio" stroke="var(--muted)" strokeWidth={1.5} strokeDasharray="4 3" dot={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Botón de imprimir / guardar como PDF. */
export function PrintButton() {
  return (
    <button type="button" className="btn-primary print:hidden" onClick={() => window.print()}>
      Imprimir / guardar PDF
    </button>
  );
}

/** Proyección: caja y deuda por mes (escenario elegido). */
export function SimulationChart({ data }: { data: { month: string; cashCents: number; debtCents: number; savingsCents: number }[] }) {
  const rows = data.map((d) => ({ month: formatMonthShort(d.month), Caja: d.cashCents / 100, Deuda: d.debtCents / 100, Ahorro: d.savingsCents / 100 }));
  const compact = new Intl.NumberFormat("es-MX", { notation: "compact", maximumFractionDigits: 1 });
  return (
    <div className="h-72 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={rows} margin={{ top: 4, right: 8, left: -8, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--line)" />
          <XAxis dataKey="month" tickLine={false} axisLine={false} tick={{ fill: "var(--muted)", fontSize: 12 }} />
          <YAxis tickLine={false} axisLine={false} tick={{ fill: "var(--muted)", fontSize: 12 }} tickFormatter={(v: number) => `$${compact.format(v)}`} width={60} />
          <Tooltip
            contentStyle={{ background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 12, fontSize: 12, color: "var(--fg)" }}
            formatter={(v) => formatMoney(Math.round(Number(v) * 100))}
          />
          <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, color: "var(--muted)" }} />
          <Line type="monotone" dataKey="Caja" stroke="var(--accent)" strokeWidth={2} dot={false} isAnimationActive={false} />
          <Line type="monotone" dataKey="Deuda" stroke="var(--neg)" strokeWidth={2} dot={false} isAnimationActive={false} />
          <Line type="monotone" dataKey="Ahorro" stroke="var(--pos)" strokeWidth={2} dot={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
import { formatMoney } from "@/domain/money";
import { formatMonthShort } from "@/domain/dates";

export function IncomeExpenseChart({ data }: { data: { month: string; incomeCents: number; expenseCents: number }[] }) {
  const rows = data.map((d) => ({ month: formatMonthShort(d.month), Ingresos: d.incomeCents / 100, Gastos: d.expenseCents / 100 }));
  const compact = new Intl.NumberFormat("es-MX", { notation: "compact", maximumFractionDigits: 1 });
  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} barGap={4} margin={{ top: 4, right: 4, left: -8, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--line)" />
          <XAxis dataKey="month" tickLine={false} axisLine={false} tick={{ fill: "var(--muted)", fontSize: 12 }} />
          <YAxis tickLine={false} axisLine={false} tick={{ fill: "var(--muted)", fontSize: 12 }} tickFormatter={(v: number) => `$${compact.format(v)}`} width={56} />
          <Tooltip
            cursor={{ fill: "var(--surface-2)" }}
            contentStyle={{ background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 12, fontSize: 12, color: "var(--fg)" }}
            formatter={(v) => formatMoney(Math.round(Number(v) * 100))}
          />
          <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, color: "var(--muted)" }} />
          <Bar dataKey="Ingresos" fill="var(--pos)" radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false} />
          <Bar dataKey="Gastos" fill="var(--neg)" radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
