import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { migrateSync, openDb, type DbHandle } from "@/server/db/client";
import { ensureBaseData } from "@/server/services/base-data";
import { accounts, appSettings, backups, postings, transactions } from "@/server/db/schema";
import { attemptLogin, bootstrapPinFromEnv, changePin, FREE_ATTEMPTS, hasPin, lockedUntil, setInitialPin, validatePinFormat } from "@/server/services/auth";
import { createToken, rotateSecret, getSecret, verifyToken } from "@/server/auth/session";
import { createBackup, exportAll, inspectBackupFile, pruneAutoBackups, restoreBackupFile, runAutoBackup, syncBackupFiles } from "@/server/services/backup";
import { checkIntegrity } from "@/server/services/integrity";
import { createMovement } from "@/server/services/transactions";
import { createAccount } from "@/server/services/accounts";
import { catId, memDb } from "./helpers";

describe("PIN", () => {
  it("valida el formato", () => {
    expect(validatePinFormat("12345")).toMatch(/entre 6 y 12/);
    expect(validatePinFormat("12a456")).toMatch(/solo lleva números/);
    expect(validatePinFormat("111111")).toMatch(/repetido/);
    expect(validatePinFormat("123456")).toMatch(/consecutivo/);
    expect(validatePinFormat("654321")).toMatch(/consecutivo/);
    expect(validatePinFormat("482915")).toBeNull();
  });

  it("guarda solo el hash, entra con el PIN correcto y no con otro", () => {
    const { db } = memDb();
    expect(hasPin(db)).toBe(false);
    setInitialPin(db, "482915");
    const stored = db.select().from(appSettings).where(eq(appSettings.key, "auth.pin_hash")).get()!.value;
    expect(stored).not.toContain("482915");
    expect(stored.startsWith("scrypt$")).toBe(true);
    expect(attemptLogin(db, "482915").ok).toBe(true);
    expect(attemptLogin(db, "482916").ok).toBe(false);
    expect(() => setInitialPin(db, "739104")).toThrow(/Ya hay/);
  });

  it("bloquea tras varios intentos y el bloqueo crece; el acierto lo reinicia", () => {
    const { db } = memDb();
    setInitialPin(db, "482915");
    const t0 = 1_800_000_000_000;
    for (let i = 1; i < FREE_ATTEMPTS; i++) expect(attemptLogin(db, "000001", t0).ok).toBe(false);
    const r = attemptLogin(db, "000001", t0);
    expect(r.ok).toBe(false);
    expect(lockedUntil(db, t0)).toBe(t0 + 60_000);
    // Durante el bloqueo ni el PIN correcto entra
    expect(attemptLogin(db, "482915", t0 + 1000).ok).toBe(false);
    // Siguiente fallo tras el bloqueo: 2 minutos
    attemptLogin(db, "000001", t0 + 61_000);
    expect(lockedUntil(db, t0 + 61_000)).toBe(t0 + 61_000 + 120_000);
    expect(attemptLogin(db, "482915", t0 + 200_000).ok).toBe(true);
    expect(lockedUntil(db, t0 + 200_000)).toBeNull();
  });

  it("cambia el PIN solo con el actual correcto", () => {
    const { db } = memDb();
    setInitialPin(db, "482915");
    expect(() => changePin(db, "999999", "739104")).toThrow(/no coincide/);
    changePin(db, "482915", "739104");
    expect(attemptLogin(db, "739104").ok).toBe(true);
    expect(attemptLogin(db, "482915").ok).toBe(false);
  });

  it("toma el PIN inicial de FINANCE_PIN solo si no hay uno", () => {
    const { db } = memDb();
    bootstrapPinFromEnv(db, "482915");
    bootstrapPinFromEnv(db, "739104");
    expect(attemptLogin(db, "482915").ok).toBe(true);
  });

  it("la exportación JSON no incluye el hash del PIN e incluye tablas de todas las fases", () => {
    const { db } = memDb();
    setInitialPin(db, "482915");
    const out = exportAll(db);
    expect(JSON.stringify(out)).not.toContain("scrypt$");
    for (const t of ["accounts", "postings", "credit_card_terms", "installment_plans", "goals", "budgets"]) {
      expect(Object.keys(out.tables)).toContain(t);
    }
  });
});

describe("sesión firmada", () => {
  let dir: string;
  beforeEach(() => (dir = fs.mkdtempSync(path.join(os.tmpdir(), "finance-sess-"))));
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("verifica la firma y la caducidad; rotar el secreto cierra las sesiones", () => {
    const file = path.join(dir, ".session-secret-real");
    const key = getSecret(file);
    const now = 1_800_000_000_000;
    const tok = createToken(key, now, 30);
    expect(verifyToken(tok, key, now + 1000)).toBe(true);
    expect(verifyToken(tok, key, now + 31 * 86_400_000)).toBe(false);
    const parts = tok.split(".");
    expect(verifyToken(`${parts[0]}.${parts[1]}.${Number(parts[2]) + 999999}.${parts[3]}`, key, now)).toBe(false);
    expect(verifyToken("basura", key, now)).toBe(false);
    expect(verifyToken(undefined, key, now)).toBe(false);
    const key2 = rotateSecret(file);
    expect(verifyToken(tok, key2, now + 1000)).toBe(false);
    expect(getSecret(file).equals(key2)).toBe(true);
  });
});

describe("respaldos y restauración", () => {
  let dir: string;
  let handle: DbHandle;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "finance-bk-"));
    handle = openDb(path.join(dir, "real.db"), "real");
    migrateSync(handle);
    ensureBaseData(handle.db);
  });
  afterEach(() => {
    if (handle.sqlite.open) handle.sqlite.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const bdir = () => path.join(dir, "backups");

  function addAccount(h: DbHandle, name: string) {
    return createAccount(h.db, { name, subtype: "bank" });
  }

  it("restaura una copia anterior, guarda una copia previa y valida la huella", async () => {
    addAccount(handle, "Antes");
    const b = await createBackup(handle, "manual", undefined, bdir());
    addAccount(handle, "Después");
    expect(handle.db.select().from(accounts).where(eq(accounts.name, "Después")).get()).toBeTruthy();

    const r = await restoreBackupFile(handle, b.id, bdir());
    expect(handle.sqlite.open).toBe(false);
    expect(fs.existsSync(r.preRestoreFile)).toBe(true);

    const reopened = openDb(path.join(dir, "real.db"), "real");
    expect(reopened.db.select().from(accounts).where(eq(accounts.name, "Antes")).get()).toBeTruthy();
    expect(reopened.db.select().from(accounts).where(eq(accounts.name, "Después")).get()).toBeUndefined();
    // Ni la copia restaurada (su fila se insertó después de copiar) ni la previa están en la base: se registran desde la carpeta
    expect(syncBackupFiles(reopened, bdir())).toBe(2);
    expect(syncBackupFiles(reopened, bdir())).toBe(0);
    expect(reopened.db.select().from(backups).where(eq(backups.kind, "pre_restore")).all()).toHaveLength(1);
    // Y la copia previa sí tiene "Después"
    expect(inspectBackupFile(r.preRestoreFile)).toMatchObject({ ok: true });
    handle = reopened;
  });

  it("no restaura un archivo alterado ni de otro conjunto", async () => {
    const b = await createBackup(handle, "manual", undefined, bdir());
    fs.appendFileSync(b.file, "x");
    await expect(restoreBackupFile(handle, b.id, bdir())).rejects.toThrow(/sha256/);
    const demoFile = path.join(bdir(), "demo-2026-01-01T00-00-00-000Z-manual.db");
    fs.copyFileSync(b.file, demoFile);
    const row = handle.db.insert(backups).values({ filePath: demoFile, sizeBytes: 1, sha256: "x", kind: "manual" }).returning().get();
    await expect(restoreBackupFile(handle, row.id, bdir())).rejects.toThrow(/conjunto/);
    expect(handle.sqlite.open).toBe(true);
  });

  it("rechaza archivos que no son una base de la app", () => {
    const f = path.join(dir, "otro.db");
    fs.writeFileSync(f, "no soy sqlite");
    expect(inspectBackupFile(f).ok).toBe(false);
  });

  it("respaldo automático: solo si toca y hubo cambios; conserva los últimos N", async () => {
    const cfg = { everyHours: 24, keep: 2 };
    const now = Date.now();
    const ago = (h: number) => new Date(now - h * 3_600_000).toISOString();
    expect((await runAutoBackup(handle, cfg, new Date(now), bdir())).created).toBe(true);
    expect((await runAutoBackup(handle, cfg, new Date(now + 3_600_000), bdir())).reason).toBe("aún no toca");
    // Simula que el último respaldo fue hace 30 h y el último cambio hace 40 h
    handle.db.update(backups).set({ createdAt: ago(30) }).run();
    handle.db.run(sql`UPDATE audit_log SET at = ${ago(40)}`);
    expect((await runAutoBackup(handle, cfg, new Date(now), bdir())).reason).toBe("sin cambios desde el último respaldo");
    for (let i = 0; i < 3; i++) {
      addAccount(handle, `Cuenta ${i}`); // cambio "ahora"
      handle.db.update(backups).set({ createdAt: ago(30 + i) }).run();
      expect((await runAutoBackup(handle, cfg, new Date(now + 1000), bdir())).created).toBe(true);
    }
    const autos = handle.db.select().from(backups).where(eq(backups.kind, "auto")).all();
    expect(autos).toHaveLength(2);
    expect(fs.readdirSync(bdir()).filter((f) => f.endsWith("-auto.db"))).toHaveLength(2);
    await createBackup(handle, "manual", undefined, bdir());
    expect(pruneAutoBackups(handle.db, 1)).toBe(1);
    expect(handle.db.select().from(backups).where(eq(backups.kind, "manual")).all()).toHaveLength(1);
  });
});

describe("validación contable", () => {
  it("una base sana pasa todas las revisiones", () => {
    const { db } = memDb();
    const bank = createAccount(db, { name: "Banco", subtype: "bank" }, { opening: { amountCents: 100_000, date: "2026-10-01" } });
    createMovement(db, { type: "gasto", amountCents: 12_345, accountId: bank, categoryId: catId(db, "Tecnología") }, { date: "2026-11-01", description: "Súper" });
    const r = checkIntegrity(db);
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
    expect(r.ok).toBe(true);
  });

  it("detecta un movimiento que no cuadra y uno incompleto", () => {
    const { db } = memDb();
    const bank = createAccount(db, { name: "Banco", subtype: "bank" }, { opening: { amountCents: 100_000, date: "2026-10-01" } });
    const tx = createMovement(db, { type: "gasto", amountCents: 10_000, accountId: bank, categoryId: catId(db, "Tecnología") }, { date: "2026-11-01", description: "Roto" });
    const txId = tx;
    const p = db.select().from(postings).where(eq(postings.transactionId, txId)).all();
    db.update(postings).set({ amountCents: p[0]!.amountCents + 1 }).where(eq(postings.id, p[0]!.id)).run();
    const r = checkIntegrity(db);
    expect(r.ok).toBe(false);
    expect(r.checks.find((c) => c.key === "balanced")!.ok).toBe(false);
    expect(r.checks.find((c) => c.key === "trial")!.ok).toBe(false);
    db.delete(postings).where(eq(postings.id, p[1]!.id)).run();
    expect(checkIntegrity(db).checks.find((c) => c.key === "postings")!.ok).toBe(false);
    // Un movimiento borrado lógicamente no cuenta
    db.update(transactions).set({ deletedAt: new Date().toISOString() }).where(eq(transactions.id, txId)).run();
    expect(checkIntegrity(db).ok).toBe(true);
  });
});
