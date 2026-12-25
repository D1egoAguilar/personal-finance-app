/**
 * Sesión local firmada con HMAC. No depende de la base de datos para que el proxy
 * pueda verificar cada petición sin abrir SQLite.
 *
 * Token: v1.<emitidoMs>.<expiraMs>.<firma base64url>
 * El secreto vive en data/.session-secret-<dataset> (se crea solo). Rotarlo cierra
 * todas las sesiones abiertas.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const SESSION_COOKIE = "finance_session";
export const SESSION_DAYS = 30;

function dataset(): string {
  return process.env.FINANCE_DATASET === "demo" ? "demo" : "real";
}

/** ¿Se exige PIN? Por omisión sí con datos reales y no en la demo. FINANCE_AUTH=on|off lo fuerza. */
export function authEnabled(): boolean {
  const v = process.env.FINANCE_AUTH?.toLowerCase();
  if (v === "on" || v === "1" || v === "true") return true;
  if (v === "off" || v === "0" || v === "false") return false;
  return dataset() === "real";
}

export function secretFile(dir = path.join(/*turbopackIgnore: true*/ process.cwd(), "data")): string {
  return path.join(dir, `.session-secret-${dataset()}`);
}

let cache: { file: string; mtimeMs: number; key: Buffer } | null = null;

export function getSecret(file = secretFile()): Buffer {
  let st: fs.Stats | null = null;
  try {
    st = fs.statSync(/*turbopackIgnore: true*/ file);
  } catch {
    st = null;
  }
  if (!st) return rotateSecret(file);
  if (cache && cache.file === file && cache.mtimeMs === st.mtimeMs) return cache.key;
  const key = Buffer.from(fs.readFileSync(/*turbopackIgnore: true*/ file, "utf8").trim(), "hex");
  if (key.length < 32) return rotateSecret(file);
  cache = { file, mtimeMs: st.mtimeMs, key };
  return key;
}

/** Genera un secreto nuevo: invalida todas las sesiones. */
export function rotateSecret(file = secretFile()): Buffer {
  fs.mkdirSync(/*turbopackIgnore: true*/ path.dirname(file), { recursive: true });
  const key = randomBytes(32);
  fs.writeFileSync(/*turbopackIgnore: true*/ file, key.toString("hex"), { mode: 0o600 });
  cache = { file, mtimeMs: fs.statSync(/*turbopackIgnore: true*/ file).mtimeMs, key };
  return key;
}

function sign(payload: string, key: Buffer): string {
  return createHmac("sha256", key).update(payload).digest("base64url");
}

export function createToken(key: Buffer, now = Date.now(), days = SESSION_DAYS): string {
  const payload = `v1.${now}.${now + days * 86_400_000}`;
  return `${payload}.${sign(payload, key)}`;
}

export function verifyToken(token: string | undefined | null, key: Buffer, now = Date.now()): boolean {
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") return false;
  const exp = Number(parts[2]);
  if (!Number.isFinite(exp) || exp <= now) return false;
  const expected = Buffer.from(sign(parts.slice(0, 3).join("."), key));
  const given = Buffer.from(parts[3] ?? "");
  return expected.length === given.length && timingSafeEqual(expected, given);
}
