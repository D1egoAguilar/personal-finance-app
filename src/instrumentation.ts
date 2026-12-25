/**
 * Se ejecuta una vez al arrancar el servidor de Next. Programa los respaldos automáticos
 * (por omisión: cada 24 h si hubo cambios, conservando los últimos 14).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.FINANCE_DATASET === "demo" && !process.env.FINANCE_BACKUP_HOURS) return;
  const { startAutoBackups } = await import("./server/auto-backup");
  startAutoBackups();
}
