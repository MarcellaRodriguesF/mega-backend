/**
 * Processo auxiliar do teste do runtime de workers. Comportamento via env:
 * FIXTURE_MODE=once-fail | periodic. Mensagens IPC informam cada passo.
 */
import { runPeriodicWorker } from "./worker-runtime.js";

const mode = process.env.FIXTURE_MODE;
let calls = 0;

process.on("message", (message) => {
  if (message === "term") process.emit("SIGTERM");
});

await runPeriodicWorker({
  name: "fixture-worker",
  intervalMs: 50,
  once: mode === "once-fail",
  tick: async () => {
    calls += 1;
    process.send?.({ type: "tick", calls });
    if (mode === "once-fail") throw new Error("falha simulada");
    if (calls === 1) throw new Error("primeira execução falha");
    await new Promise((resolve) => setTimeout(resolve, 200)); // mais longa que o intervalo
    process.send?.({ type: "tick-done", calls });
  },
  cleanup: async () => {
    process.send?.({ type: "cleaned" });
  },
});
