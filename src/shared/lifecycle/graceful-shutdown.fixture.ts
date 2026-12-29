/**
 * Processo auxiliar do teste de encerramento gracioso: um servidor HTTP com
 * uma rota lenta. O teste pede o SIGTERM pelo canal IPC (no Windows não há
 * envio de SIGTERM entre processos), o que dispara o mesmo tratador.
 */
import http from "node:http";

import { installGracefulShutdown } from "./graceful-shutdown.js";

let cleaned = false;
const server = http.createServer((req, res) => {
  if (req.url === "/slow") {
    setTimeout(() => res.end("concluída"), 600);
    return;
  }
  res.end("ok");
});

installGracefulShutdown(server, {
  timeoutMs: Number(process.env.SHUTDOWN_TIMEOUT_MS ?? 5_000),
  cleanup: async () => {
    cleaned = true;
    process.send?.({ type: "cleaned", cleaned });
  },
});

server.listen(0, "127.0.0.1", () => {
  const address = server.address();
  process.send?.({ type: "ready", port: typeof address === "object" && address ? address.port : 0 });
});

process.on("message", (message) => {
  if (message === "term") process.emit("SIGTERM");
});
