/**
 * Worker das notificações automáticas (Entrega 5).
 *
 *   npm run worker:notifications -- --once     executa uma vez e sai
 *   npm run worker:notifications               executa a cada NOTIFICATION_WORKER_INTERVAL_MINUTES (padrão 60)
 *
 * Não é iniciado pela API nem pelo `npm run dev`: só roda quando chamado.
 * Usa DATABASE_URL (o banco mostrado no início, sem senha). Duas instâncias ao
 * mesmo tempo não processam em dobro (advisory lock no PostgreSQL).
 * Com todas as regras desligadas (padrão), só registra o que está desligado.
 */
import "dotenv/config";

import { describeDatabaseUrl } from "../src/shared/database/database-target.js";
import { readAutomationConfig } from "../src/modules/notifications/automations/automation-config.js";
import { runNotificationAutomations } from "../src/modules/notifications/automations/automation-runner.js";
import { prisma } from "../src/database/prisma.js";

const once = process.argv.includes("--once");
const intervalMinutes = Number(process.env.NOTIFICATION_WORKER_INTERVAL_MINUTES ?? 60);
if (!Number.isInteger(intervalMinutes) || intervalMinutes < 1) {
  throw new Error("NOTIFICATION_WORKER_INTERVAL_MINUTES deve ser um inteiro maior ou igual a 1.");
}

const config = readAutomationConfig();
console.info(`[notificações automáticas] banco: ${describeDatabaseUrl(process.env.DATABASE_URL ?? "")}`);

async function tick() {
  const startedAt = Date.now();
  const { ran, results } = await runNotificationAutomations({ config });
  if (!ran) return;
  for (const result of results) {
    const status = !result.enabled
      ? `desligada — ${result.skippedReason}`
      : result.error
        ? `ERRO — ${result.error}`
        : `${result.created} criada(s) de ${result.candidates} candidato(s)`;
    console.info(`[notificações automáticas] ${result.rule}: ${status}`);
  }
  console.info(`[notificações automáticas] concluído em ${Date.now() - startedAt} ms.`);
}

if (once) {
  await tick().finally(() => prisma.$disconnect());
} else {
  console.info(`[notificações automáticas] executando a cada ${intervalMinutes} min. Ctrl+C para parar.`);
  await tick();
  const timer = setInterval(() => {
    tick().catch((error) => console.error("[notificações automáticas] falha na execução:", error instanceof Error ? error.message : error));
  }, intervalMinutes * 60_000);
  const stop = () => {
    clearInterval(timer);
    void prisma.$disconnect().finally(() => process.exit(0));
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}
