import { createHash } from "node:crypto";

import { PrismaPg } from "@prisma/adapter-pg";

import { PrismaClient } from "../../src/generated/prisma/client.js";
import {
  assertNotProductionEnvironment,
  describeDatabaseUrl,
  parseDatabaseUrl,
} from "../../src/shared/database/database-target.js";

export type SeedClient = PrismaClient;

export function createSeedClient(connectionString: string): SeedClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
}

/**
 * Homologação: o servidor roda com NODE_ENV=production (cookies seguros,
 * segredos fortes). Seeds só são aceitos ali com MEGA_ENV=homolog explícito
 * E banco cujo nome termina em "_homolog" (nunca o banco de produção).
 */
export function isHomologSeedTarget(url: string) {
  return process.env.MEGA_ENV?.trim().toLowerCase() === "homolog" && /_homolog$/i.test(parseDatabaseUrl(url).database);
}

/** Mostra explicitamente o banco de destino antes de qualquer escrita. */
export function announceTarget(label: string, url: string) {
  if (!isHomologSeedTarget(url)) assertNotProductionEnvironment(label);
  console.info(`\n[${label}] banco de destino: ${describeDatabaseUrl(url)}\n`);
}

/**
 * UUID v4-compatível derivado de uma chave estável. Permite reexecutar o
 * seed de demonstração sem duplicar registros e identificar o que pertence
 * ao conjunto de demonstração.
 */
export function stableId(namespace: string, key: string) {
  const bytes = createHash("sha256").update(`${namespace}:${key}`).digest().subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function requirePassword(variableName: string, purpose: string) {
  const value = process.env[variableName]?.trim();
  if (!value) {
    throw new Error(`${variableName} não definida. Configure no .env local a senha de ${purpose} (não versionado).`);
  }
  if (value.length < 10) {
    throw new Error(`${variableName} precisa ter pelo menos 10 caracteres.`);
  }
  if (value === "Mega@123456") {
    throw new Error(`${variableName} não pode usar a senha padrão antiga, que está publicada no histórico do repositório.`);
  }
  return value;
}
