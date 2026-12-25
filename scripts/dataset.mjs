// Uso: node scripts/dataset.mjs <real|demo> <comando...>
// Fija FINANCE_DATASET de forma multiplataforma (Windows incluido) y ejecuta el comando.
import { spawn } from "node:child_process";

const [dataset, ...cmd] = process.argv.slice(2);
if (!["real", "demo"].includes(dataset) || cmd.length === 0) {
  console.error("Uso: node scripts/dataset.mjs <real|demo> <comando...>");
  process.exit(1);
}

const child = spawn(cmd.join(" "), {
  stdio: "inherit",
  shell: true,
  env: { ...process.env, FINANCE_DATASET: dataset },
});
child.on("exit", (code) => process.exit(code ?? 0));
