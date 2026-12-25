"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "@/server/db/client";
import type { ActionState } from "@/lib/action-state";
import { attemptLogin, changePin, hasPin, setInitialPin } from "@/server/services/auth";
import { authEnabled, createToken, getSecret, rotateSecret, SESSION_COOKIE, SESSION_DAYS } from "@/server/auth/session";

const fail = (message: string): ActionState => ({ ok: false, message, at: Date.now() });
const ok = (message: string): ActionState => ({ ok: true, message, at: Date.now() });

/**
 * Solo rutas internas: evita redirecciones abiertas.
 * Se devuelve al navegador para que haga una navegación completa.
 */
function safeNext(v: FormDataEntryValue | null): string {
  const s = typeof v === "string" ? v : "";
  return s.startsWith("/") && !s.startsWith("//") && !s.startsWith("/login") ? s : "/";
}

async function issueSession() {
  const h = await headers();
  // Secure solo si la petición llegó por HTTPS (p. ej. detrás de un proxy); en http://IP no se enviaría.
  const secure = h.get("x-forwarded-proto") === "https" || process.env.FINANCE_COOKIE_SECURE === "1";
  (await cookies()).set(SESSION_COOKIE, createToken(getSecret()), {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: SESSION_DAYS * 86_400,
  });
}

export async function login(_: ActionState, fd: FormData): Promise<ActionState> {
  const db = await getDb();
  const pin = String(fd.get("pin") ?? "").trim();
  const r = attemptLogin(db, pin);
  if (!r.ok) return fail(r.message);
  await issueSession();
  return { ...ok("Entrando…"), redirectTo: safeNext(fd.get("next")) };
}

export async function setupPin(_: ActionState, fd: FormData): Promise<ActionState> {
  const db = await getDb();
  if (hasPin(db)) return fail("Ya hay un PIN configurado.");
  const pin = String(fd.get("pin") ?? "").trim();
  if (pin !== String(fd.get("pin2") ?? "").trim()) return fail("Los PIN no coinciden.");
  try {
    setInitialPin(db, pin);
  } catch (e) {
    return fail(e instanceof Error ? e.message : "No se pudo guardar el PIN.");
  }
  rotateSecret();
  await issueSession();
  return { ...ok("Entrando…"), redirectTo: safeNext(fd.get("next")) };
}

export async function logout(): Promise<void> {
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/login");
}

export async function updatePin(_: ActionState, fd: FormData): Promise<ActionState> {
  if (!authEnabled()) return fail("El PIN está desactivado en este modo (FINANCE_AUTH=off o demo).");
  const next = String(fd.get("pin") ?? "").trim();
  if (next !== String(fd.get("pin2") ?? "").trim()) return fail("Los PIN nuevos no coinciden.");
  try {
    changePin(await getDb(), String(fd.get("current") ?? "").trim(), next);
  } catch (e) {
    return fail(e instanceof Error ? e.message : "No se pudo cambiar el PIN.");
  }
  rotateSecret();
  await issueSession();
  return ok("PIN cambiado. Las demás sesiones se cerraron.");
}

export async function logoutEverywhere(): Promise<void> {
  rotateSecret();
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/login");
}
