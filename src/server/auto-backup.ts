import { getHandle } from "./db/client";
import { autoBackupConfig, runAutoBackup } from "./services/backup";

const g = globalThis as unknown as { __financeAutoBackup?: NodeJS.Timeout };

/** Revisa cada hora si toca un respaldo automático. La primera revisión es al minuto de arrancar. */
export function startAutoBackups() {
  const cfg = autoBackupConfig();
  if (cfg.everyHours <= 0 || g.__financeAutoBackup) return;
  const tick = async () => {
    try {
      const r = await runAutoBackup(await getHandle(), cfg);
      if (r.created || r.pruned) console.log(`[respaldo automático] ${r.reason}${r.pruned ? `, ${r.pruned} antiguo(s) borrado(s)` : ""}`);
    } catch (e) {
      console.error("[respaldo automático] falló:", e);
    }
  };
  setTimeout(tick, 60_000).unref();
  g.__financeAutoBackup = setInterval(tick, 3_600_000);
  g.__financeAutoBackup.unref();
}
