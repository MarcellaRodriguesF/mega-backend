/**
 * Worker das notificações automáticas: processo independente da API.
 *
 *   Desenvolvimento: npm run worker:notifications [-- --once]
 *   Produção:        npm run build && npm run start:worker:notifications
 *
 * Intervalo: NOTIFICATION_WORKER_INTERVAL_MINUTES (padrão 60). Duas instâncias
 * ao mesmo tempo não processam em dobro (advisory lock no PostgreSQL). Com
 * todas as regras desligadas (padrão), só registra o que está desligado.
 */
import "dotenv/config";

import { prisma } from "../database/prisma.js";
import { readAutomationConfig } from "../modules/notifications/automations/automation-config.js";
import { runNotificationAutomations } from "../modules/notifications/automations/automation-runner.js";
import { describeDatabaseUrl } from "../shared/database/database-target.js";
import { logger, setLogService } from "../shared/logging/logger.js";
import { runPeriodicWorker } from "./worker-runtime.js";

setLogService("mega-worker-notifications");

const intervalMinutes = Number(process.env.NOTIFICATION_WORKER_INTERVAL_MINUTES ?? 60);
if (!Number.isInteger(intervalMinutes) || intervalMinutes < 1) {
  throw new Error("NOTIFICATION_WORKER_INTERVAL_MINUTES deve ser um inteiro maior ou igual a 1.");
}

const config = readAutomationConfig();

async function tick() {
  const { ran, results } = await runNotificationAutomations({
    config,
    log: (message) => logger.warn(message),
  });
  if (!ran) return;
  for (const result of results) {
    if (!result.enabled) logger.info("Regra desligada", { rule: result.rule, reason: result.skippedReason });
    else if (result.error) logger.error("Regra falhou", { rule: result.rule, errorMessage: result.error });
    else logger.info("Regra executada", { rule: result.rule, candidates: result.candidates, created: result.created });
  }
}

logger.info("Banco do worker", { database: describeDatabaseUrl(process.env.DATABASE_URL ?? "") });

await runPeriodicWorker({
  name: "mega-worker-notifications",
  intervalMs: intervalMinutes * 60_000,
  once: process.argv.includes("--once"),
  tick,
  cleanup: () => prisma.$disconnect(),
});
