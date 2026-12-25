import { redirect } from "next/navigation";
import { APP } from "@/lib/app-info";
import { getDb } from "@/server/db/client";
import { hasPin, lockedUntil, PIN_MAX, PIN_MIN } from "@/server/services/auth";
import { authEnabled } from "@/server/auth/session";
import { ActionForm } from "@/components/action-form";
import { login, setupPin } from "./actions";

export const metadata = { title: "Entrar" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  if (!authEnabled()) redirect("/");
  const { next } = await searchParams;
  const db = await getDb();
  const configured = hasPin(db);
  const locked = lockedUntil(db);
  const pinInput = (id: string, label: string, autoFocus = false) => (
    <div>
      <label className="label" htmlFor={id}>{label}</label>
      <input
        id={id}
        name={id}
        type="password"
        inputMode="numeric"
        pattern="[0-9]*"
        autoComplete={configured ? "current-password" : "new-password"}
        minLength={configured ? 1 : PIN_MIN}
        maxLength={PIN_MAX}
        required
        autoFocus={autoFocus}
        className="input num text-center text-lg tracking-[0.4em]"
      />
    </div>
  );

  return (
    <div className="flex min-h-[70vh] items-center justify-center">
      <div className="w-full max-w-xs rounded-2xl border border-line bg-surface p-6 shadow-sm">
        <h1 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
          <span className="h-3 w-3 rounded-full" style={{ background: APP.color }} />
          {APP.name}
        </h1>
        {configured ? (
          <>
            <p className="mb-4 mt-1 text-sm text-muted">Escribe tu PIN para entrar.</p>
            <ActionForm action={login} className="space-y-3">
              <input type="hidden" name="next" value={next ?? "/"} />
              {pinInput("pin", "PIN", true)}
              <button className="btn-primary w-full" type="submit">Entrar</button>
            </ActionForm>
            {locked && <p className="mt-3 text-xs text-warn">Acceso bloqueado temporalmente por intentos fallidos.</p>}
          </>
        ) : (
          <>
            <p className="mb-4 mt-1 text-sm text-muted">
              Primera vez: crea un PIN de {PIN_MIN} a {PIN_MAX} dígitos. Lo pedirá cada dispositivo (la sesión dura 30 días).
            </p>
            <ActionForm action={setupPin} className="space-y-3">
              <input type="hidden" name="next" value={next ?? "/"} />
              {pinInput("pin", "PIN nuevo", true)}
              {pinInput("pin2", "Repite el PIN")}
              <button className="btn-primary w-full" type="submit">Guardar PIN y entrar</button>
            </ActionForm>
          </>
        )}
      </div>
    </div>
  );
}
