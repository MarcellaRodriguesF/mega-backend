import { logger, setLogService } from "../shared/logging/logger.js";

export interface PeriodicWorkerOptions {
  /** Nome do serviço nos logs (ex.: "mega-worker-notifications"). */
  name: string;
  intervalMs: number;
  /** Uma execução. Erros são registrados e não derrubam o worker. */
  tick: () => Promise<void>;
  /** Executa uma vez e sai (código 1 se a execução falhar). */
  once?: boolean;
  /** Liberação de recursos ao sair (ex.: Prisma). */
  cleanup: () => Promise<void>;
  /** Tempo máximo para a execução em andamento terminar ao encerrar. */
  shutdownTimeoutMs?: number;
}

/**
 * Laço de um worker independente da API (processo próprio no PM2/systemd).
 *
 * - Nunca sobrepõe execuções: se uma demorar mais que o intervalo, a próxima
 *   é pulada (e registrada), em vez de acumular trabalho em paralelo.
 * - Uma execução com erro é registrada e o laço continua.
 * - SIGTERM/SIGINT: para de agendar, espera a execução em andamento (até
 *   `shutdownTimeoutMs`), libera recursos e sai com código 0.
 * - Exceção não capturada: registra e sai com código 1 para o gerenciador
 *   de processos reiniciar.
 * A trava entre instâncias (advisory lock) é responsabilidade de cada tick.
 */
export async function runPeriodicWorker(options: PeriodicWorkerOptions) {
  setLogService(options.name);
  const shutdownTimeoutMs = options.shutdownTimeoutMs ?? 30_000;
  let current: Promise<boolean> | null = null;
  let timer: NodeJS.Timeout | null = null;
  let stopping = false;

  const runOnce = () => {
    if (current) {
      logger.warn("Execução anterior ainda em andamento; esta foi pulada");
      return current;
    }
    const startedAt = Date.now();
    current = options
      .tick()
      .then(() => {
        logger.info("Execução concluída", { durationMs: Date.now() - startedAt });
        return true;
      })
      .catch((error: unknown) => {
        logger.error("Execução falhou", { durationMs: Date.now() - startedAt, error });
        return false;
      })
      .finally(() => {
        current = null;
      });
    return current;
  };

  const exit = async (code: number) => {
    await options.cleanup().catch((error: unknown) => logger.error("Falha ao liberar recursos", { error }));
    logger.info("Worker encerrado", { exitCode: code });
    process.exit(code);
  };

  const stop = async (reason: string, code: number) => {
    if (stopping) return;
    stopping = true;
    logger.info("Encerrando o worker", { reason });
    if (timer) clearInterval(timer);
    if (current) {
      const timeout = new Promise((resolve) => setTimeout(resolve, shutdownTimeoutMs).unref());
      await Promise.race([current, timeout]);
    }
    await exit(code);
  };

  process.once("SIGTERM", () => void stop("SIGTERM", 0));
  process.once("SIGINT", () => void stop("SIGINT", 0));
  process.on("unhandledRejection", (error) => logger.error("Promise rejeitada sem tratamento", { error }));
  process.on("uncaughtException", (error) => {
    logger.error("Exceção não capturada", { error });
    void stop("uncaughtException", 1);
  });

  if (options.once) {
    const ok = await runOnce();
    await exit(ok ? 0 : 1);
    return;
  }

  logger.info("Worker iniciado", { intervalMs: options.intervalMs });
  await runOnce();
  if (!stopping) timer = setInterval(() => void runOnce(), options.intervalMs);
}
