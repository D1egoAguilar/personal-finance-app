import { dbFileFor, openDb, pendingMigrationCount, runMigrations, type Dataset } from "./client";
import { ensureBaseData } from "../services/base-data";

for (const dataset of ["real", "demo"] as Dataset[]) {
  const handle = openDb(dbFileFor(dataset), dataset);
  const pending = pendingMigrationCount(handle);
  await runMigrations(handle);
  ensureBaseData(handle.db);
  console.log(`✓ ${dataset}.db: ${pending > 0 ? `${pending} migración(es) aplicada(s)` : "al día"}`);
  handle.sqlite.close();
}
