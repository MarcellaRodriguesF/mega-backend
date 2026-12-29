import type { Server } from "node:http";

import { logger } from "../logging/logger.js";
import { markShuttingDown } from "./process-state.js";

interface ShutdownOptions {
  /** Tempo máximo para concluir as requisições em andamento. */
  timeoutMs: number;
  /** Recursos a liberar depois que o servidor parar (ex.: Prisma). */
  cleanup: () => Promise<void>;
}

/**
 * Encerramento gracioso (SIGTERM do systemd/PM2, SIGINT no terminal):
 * 1. o healthcheck de prontidão passa a responder 503 (o proxy para de enviar tráfego);
 * 2. o servidor para de aceitar conexões e fecha as ociosas;
 * 3. as requisições em andamento têm até `timeoutMs` para terminar;
 * 4. as conexões restantes são encerradas, os recursos liberados e o processo sai.
 *
 * Erros não tratados são registrados; uma exceção não capturada encerra o
 * processo (estado incerto) para o gerenciador reiniciar, sempre passando
 * pelo mesmo encerramento ordenado.
 */
export function installGracefulShutdown(server: Server, options: ShutdownOptions) {
  let closing: Promise<void> | null = null;

  const shutdown = (reason: string, exitCode: number) => {
    if (closing) return closing;
    markShuttingDown();
    logger.info("Encerrando a API", { reason });

    closing = new Promise<void>((resolve) => {
      const force = setTimeout(() => {
        logger.warn("Tempo de encerramento esgotado; fechando conexões restantes", { timeoutMs: options.timeoutMs });
        server.closeAllConnections();
      }, options.timeoutMs);
      force.unref();

      server.close(() => {
        clearTimeout(force);
        resolve();
      });
      server.closeIdleConnections();
    })
      .then(() => options.cleanup())
      .catch((error: unknown) => logger.error("Falha ao liberar recursos no encerramento", { error }))
      .finally(() => {
        logger.info("API encerrada", { exitCode });
        process.exit(exitCode);
      });
    return closing;
  };

  process.once("SIGTERM", () => void shutdown("SIGTERM", 0));
  process.once("SIGINT", () => void shutdown("SIGINT", 0));
  process.on("unhandledRejection", (error) => {
    logger.error("Promise rejeitada sem tratamento", { error });
  });
  process.on("uncaughtException", (error) => {
    logger.error("Exceção não capturada", { error });
    void shutdown("uncaughtException", 1);
  });

  return shutdown;
}
