import path from "node:path";
import { dbFileFor, openDb, runMigrations } from "../db/client";
import { ensureBaseData } from "../services/base-data";
import { seedDemo } from "./demo-data";
import { monthOf, todayISO } from "@/domain/dates";

const file = dbFileFor("demo");
// Salvaguarda: los datos ficticios jamás se escriben en la base real.
if (path.basename(file) !== "demo.db") throw new Error("seed-demo solo puede escribir en demo.db");

const handle = openDb(file, "demo");
await runMigrations(handle);
ensureBaseData(handle.db);
try {
  seedDemo(handle.db, monthOf(todayISO()));
  console.log(`✓ Datos de demostración cargados en ${handle.file}`);
} catch (e) {
  console.error(`✗ ${(e as Error).message}`);
  process.exitCode = 1;
} finally {
  handle.sqlite.close();
}
