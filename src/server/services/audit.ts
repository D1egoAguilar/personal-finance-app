import { auditLog } from "../db/schema";
import type { Exec } from "../db/client";

export function audit(
  ex: Exec,
  entry: {
    entity: string;
    entityId: string;
    action: "create" | "update" | "delete" | "status_change" | "resolve";
    before?: unknown;
    after?: unknown;
    reason?: string | null;
  },
): void {
  ex.insert(auditLog)
    .values({
      entity: entry.entity,
      entityId: entry.entityId,
      action: entry.action,
      beforeJson: entry.before === undefined ? null : JSON.stringify(entry.before),
      afterJson: entry.after === undefined ? null : JSON.stringify(entry.after),
      reason: entry.reason ?? null,
    })
    .run();
}

export class ServiceError extends Error {}
