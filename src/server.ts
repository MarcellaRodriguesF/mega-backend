import { app } from "./app.js";
import { env } from "./config/env.js";
import { prisma } from "./database/prisma.js";
import { installGracefulShutdown } from "./shared/lifecycle/graceful-shutdown.js";
import { logger } from "./shared/logging/logger.js";

const PORT = env.port;
const SHUTDOWN_TIMEOUT_MS = 10_000;

const server = app.listen(PORT, () => {
  logger.info("MEGA Backend rodando", { port: PORT, env: process.env.NODE_ENV ?? "development" });
});

// Atrás de proxy reverso, mantém conexões ociosas por mais tempo que o proxy
// (evita 502 por conexão reaproveitada que o Node acabou de fechar).
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;

installGracefulShutdown(server, {
  timeoutMs: SHUTDOWN_TIMEOUT_MS,
  cleanup: () => prisma.$disconnect(),
});
