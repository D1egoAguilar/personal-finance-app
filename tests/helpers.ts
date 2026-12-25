import { eq } from "drizzle-orm";
import { migrateSync, openDb } from "@/server/db/client";
import { categories } from "@/server/db/schema";
import { ensureBaseData } from "@/server/services/base-data";

export function memDb() {
  const handle = openDb(":memory:", "memory");
  migrateSync(handle);
  ensureBaseData(handle.db);
  return handle;
}

export function catId(db: ReturnType<typeof memDb>["db"], name: string): string {
  const row = db.select().from(categories).where(eq(categories.name, name)).get();
  if (!row) throw new Error(`Categoría ${name} no existe`);
  return row.id;
}
