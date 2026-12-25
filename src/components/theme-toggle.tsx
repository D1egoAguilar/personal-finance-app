"use client";

import { Moon, Sun } from "lucide-react";

export function ThemeToggle() {
  function toggle() {
    const dark = !document.documentElement.classList.contains("dark");
    document.documentElement.classList.toggle("dark", dark);
    try {
      localStorage.setItem("theme", dark ? "dark" : "light");
    } catch {
      /* almacenamiento no disponible: el cambio aplica solo a esta sesión */
    }
  }
  return (
    <button type="button" onClick={toggle} className="grid h-10 w-10 place-items-center rounded-xl opacity-80 hover:opacity-100" aria-label="Cambiar tema claro/oscuro">
      <Sun size={19} className="hidden dark:block" />
      <Moon size={19} className="dark:hidden" />
    </button>
  );
}

/** Se ejecuta antes de pintar para evitar el parpadeo de tema. */
export const themeScript = `(function(){try{var t=localStorage.getItem('theme');var d=t?t==='dark':window.matchMedia('(prefers-color-scheme: dark)').matches;if(d)document.documentElement.classList.add('dark');}catch(e){}})();`;
