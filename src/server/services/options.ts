import type { Exec } from "../db/client";
import { listAccounts } from "./accounts";
import { listCategories } from "./categories";
import { systemCategoryId } from "./base-data";

/** Listas para selects de formularios (solo cuentas/categorías activas). */
export function formOptions(ex: Exec) {
  return {
    accounts: listAccounts(ex).map((a) => ({ id: a.id, name: a.name, kind: a.kind, subtype: a.subtype })),
    categories: listCategories(ex).map((c) => ({ id: c.id, name: c.name, kind: c.kind })),
    interestCategoryId: systemCategoryId(ex, "interest_fees"),
  };
}
