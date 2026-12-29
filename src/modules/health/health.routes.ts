import { access, constants } from "node:fs/promises";

import { Router } from "express";

import { env } from "../../config/env.js";
import { prisma } from "../../database/prisma.js";
import { isShuttingDown } from "../../shared/lifecycle/process-state.js";
import { successResponse } from "../../shared/http/api-response.js";
import { logger } from "../../shared/logging/logger.js";

/**
 * Healthchecks públicos e sem dados sensíveis (sem versões, caminhos,
 * mensagens de erro ou nomes de banco):
 *
 * - GET /api/v1/health        vivacidade: o processo responde.
 * - GET /api/v1/health/ready  prontidão: banco e armazenamento acessíveis e
 *                             a API não está encerrando. 503 caso contrário.
 */
export const healthRoutes = Router();

const CHECK_TIMEOUT_MS = 3_000;

function withTimeout<T>(work: Promise<T>) {
  return Promise.race([
    work,
    new Promise<never>((_resolve, reject) => {
      setTimeout(() => reject(new Error("timeout")), CHECK_TIMEOUT_MS).unref();
    }),
  ]);
}

async function check(name: string, work: () => Promise<unknown>) {
  try {
    await withTimeout(work());
    return "ok" as const;
  } catch (error) {
    logger.warn("Healthcheck com falha", { check: name, error });
    return "fail" as const;
  }
}

healthRoutes.get("/", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  return successResponse(res, { status: "ok", uptimeSeconds: Math.round(process.uptime()) }, "API em funcionamento.");
});

healthRoutes.get("/ready", async (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const [database, storage] = await Promise.all([
    check("database", () => prisma.$queryRaw`SELECT 1`),
    check("storage", () => access(env.fileStoragePath, constants.R_OK | constants.W_OK)),
  ]);
  const checks = { database, storage, shuttingDown: isShuttingDown() };
  const ready = database === "ok" && storage === "ok" && !checks.shuttingDown;

  if (ready) return successResponse(res, { status: "ok", checks }, "API pronta.");
  return res.status(503).json({
    status: "error",
    message: "A API não está pronta para receber requisições.",
    error: { code: "SERVICE_UNAVAILABLE", details: [checks] },
  });
});
