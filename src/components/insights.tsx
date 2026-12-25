import Link from "next/link";
import type { Insight } from "@/domain/analytics";
import { Badge, cx } from "./ui";

const KIND = {
  dato: { label: "Dato", tone: "neutral" },
  proyeccion: { label: "Proyección", tone: "info" },
  referencia: { label: "Referencia", tone: "neutral" },
} as const;

export function InsightList({ items, compact }: { items: Insight[]; compact?: boolean }) {
  return (
    <ul className="divide-y divide-line">
      {items.map((i, idx) => {
        const body = (
          <div className="flex items-start gap-3 py-2.5">
            <span
              className={cx(
                "mt-1.5 h-2 w-2 shrink-0 rounded-full",
                i.tone === "pos" && "bg-pos",
                i.tone === "warn" && "bg-warn",
                i.tone === "neg" && "bg-neg",
                i.tone === "info" && "bg-accent",
              )}
              aria-hidden
            />
            <div className="min-w-0 flex-1">
              <div className="text-sm">{i.title}</div>
              {i.detail && !compact && <div className="mt-0.5 text-xs text-muted">{i.detail}</div>}
            </div>
            <Badge tone={KIND[i.kind].tone}>{KIND[i.kind].label}</Badge>
          </div>
        );
        return <li key={idx}>{i.href ? <Link href={i.href} className="block hover:bg-surface-2">{body}</Link> : body}</li>;
      })}
    </ul>
  );
}
