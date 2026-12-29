/**
 * Atalho de desenvolvimento para o worker de notificações, que fica em
 * src/workers/notifications.worker.ts (compilado no build de produção).
 *
 *   npm run worker:notifications -- --once     executa uma vez e sai
 *   npm run worker:notifications               executa a cada NOTIFICATION_WORKER_INTERVAL_MINUTES (padrão 60)
 */
import "../src/workers/notifications.worker.js";
