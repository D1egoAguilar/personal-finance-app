import { datasetFromEnv, dbFileFor, openDb } from "./client";
import { createBackup } from "../services/backup";

const dataset = datasetFromEnv();
const handle = openDb(dbFileFor(dataset), dataset);
const r = await createBackup(handle, "manual", "Respaldo desde la línea de comandos");
console.log(`✓ Respaldo: ${r.file} (${r.sizeBytes} bytes, sha256 ${r.sha256.slice(0, 12)}…)`);
handle.sqlite.close();
