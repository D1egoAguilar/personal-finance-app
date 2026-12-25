/**
 * PIN local. Se guarda solo el hash scrypt en app_settings; los intentos fallidos
 * también se guardan ahí para que el bloqueo sobreviva a un reinicio.
 */
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import { appSettings } from "../db/schema";
import type { Exec } from "../db/client";
import { audit } from "./audit";

const K_HASH = "auth.pin_hash";
const K_FAILS = "auth.failures";
const K_LOCK = "auth.locked_until";

export const PIN_MIN = 6;
export const PIN_MAX = 12;
export const FREE_ATTEMPTS = 5;
const LOCK_BASE_MS = 60_000;
const LOCK_MAX_MS = 60 * 60_000;

function get(ex: Exec, key: string): string | null {
  return ex.select().from(appSettings).where(eq(appSettings.key, key)).get()?.value ?? null;
}
function put(ex: Exec, key: string, value: string | null) {
  if (value === null) ex.delete(appSettings).where(eq(appSettings.key, key)).run();
  else ex.insert(appSettings).values({ key, value }).onConflictDoUpdate({ target: appSettings.key, set: { value } }).run();
}

export function validatePinFormat(pin: string): string | null {
  if (!/^\d+$/.test(pin)) return "El PIN solo lleva números.";
  if (pin.length < PIN_MIN || pin.length > PIN_MAX) return `El PIN debe tener entre ${PIN_MIN} y ${PIN_MAX} dígitos.`;
  if (/^(\d)\1+$/.test(pin)) return "Evita un PIN con el mismo dígito repetido.";
  if ("01234567890123".includes(pin) || "98765432109876".includes(pin)) return "Evita un PIN consecutivo (123456…).";
  return null;
}

export function hashPin(pin: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(pin, salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$${salt.toString("hex")}$${hash.toString("hex")}`;
}

export function checkPinHash(pin: string, stored: string): boolean {
  const [alg, n, saltHex, hashHex] = stored.split("$");
  if (alg !== "scrypt" || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  const got = scryptSync(pin, Buffer.from(saltHex, "hex"), expected.length, { N: Number(n), r: 8, p: 1 });
  return timingSafeEqual(expected, got);
}

export function hasPin(ex: Exec): boolean {
  return get(ex, K_HASH) !== null;
}

/** Primer PIN. Falla si ya existe uno (para cambiarlo usa changePin). */
export function setInitialPin(ex: Exec, pin: string) {
  if (hasPin(ex)) throw new Error("Ya hay un PIN configurado.");
  const err = validatePinFormat(pin);
  if (err) throw new Error(err);
  put(ex, K_HASH, hashPin(pin));
  audit(ex, { entity: "auth", entityId: "pin", action: "create", reason: "PIN configurado" });
}

/** Si FINANCE_PIN viene en el entorno y aún no hay PIN, lo usa como PIN inicial. */
export function bootstrapPinFromEnv(ex: Exec, envPin = process.env.FINANCE_PIN) {
  if (!envPin || hasPin(ex)) return;
  setInitialPin(ex, envPin.trim());
}

export type LoginResult = { ok: true } | { ok: false; message: string; lockedUntil?: number };

export function lockedUntil(ex: Exec, now = Date.now()): number | null {
  const v = Number(get(ex, K_LOCK) ?? 0);
  return v > now ? v : null;
}

export function attemptLogin(ex: Exec, pin: string, now = Date.now()): LoginResult {
  const stored = get(ex, K_HASH);
  if (!stored) return { ok: false, message: "Aún no hay PIN configurado." };
  const locked = lockedUntil(ex, now);
  if (locked) return { ok: false, message: lockMessage(locked, now), lockedUntil: locked };

  if (checkPinHash(pin, stored)) {
    put(ex, K_FAILS, null);
    put(ex, K_LOCK, null);
    return { ok: true };
  }
  const fails = Number(get(ex, K_FAILS) ?? 0) + 1;
  put(ex, K_FAILS, String(fails));
  if (fails >= FREE_ATTEMPTS) {
    const ms = Math.min(LOCK_MAX_MS, LOCK_BASE_MS * 2 ** (fails - FREE_ATTEMPTS));
    const until = now + ms;
    put(ex, K_LOCK, String(until));
    audit(ex, { entity: "auth", entityId: "pin", action: "update", reason: `Bloqueo tras ${fails} intentos fallidos` });
    return { ok: false, message: lockMessage(until, now), lockedUntil: until };
  }
  const left = FREE_ATTEMPTS - fails;
  return { ok: false, message: `PIN incorrecto. ${left} intento${left === 1 ? "" : "s"} antes de un bloqueo temporal.` };
}

function lockMessage(until: number, now: number) {
  const min = Math.max(1, Math.ceil((until - now) / 60_000));
  return `Demasiados intentos. Espera ${min} minuto${min === 1 ? "" : "s"}.`;
}

export function changePin(ex: Exec, current: string, next: string, now = Date.now()) {
  const r = attemptLogin(ex, current, now);
  if (!r.ok) throw new Error(r.message.startsWith("PIN incorrecto") ? "El PIN actual no coincide." : r.message);
  const err = validatePinFormat(next);
  if (err) throw new Error(err);
  put(ex, K_HASH, hashPin(next));
  audit(ex, { entity: "auth", entityId: "pin", action: "update", reason: "PIN cambiado" });
}
