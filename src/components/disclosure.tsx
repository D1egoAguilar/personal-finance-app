"use client";

import { useState, type ReactNode } from "react";

/** <details> que conserva lo que abriste aunque la página se actualice (p. ej. al agregar varias cosas seguidas). */
export function Disclosure({ summary, defaultOpen = false, children, className }: { summary: ReactNode; defaultOpen?: boolean; children: ReactNode; className?: string }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <details className={className} open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer text-sm text-accent">{summary}</summary>
      {children}
    </details>
  );
}
