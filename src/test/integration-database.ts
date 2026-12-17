/**
 * Deve ser o PRIMEIRO import de todo teste que grava no PostgreSQL.
 *
 * Exige TEST_DATABASE_URL apontando para um banco descartável cujo nome
 * termina com "_test" e que seja diferente do DATABASE_URL de desenvolvimento
 * (tanto o do ambiente quanto o do arquivo .env). Em seguida redireciona
 * DATABASE_URL para esse banco antes de o Prisma Client ser criado, de modo
 * que nenhum teste destrutivo alcance o banco de desenvolvimento ou produção.
 */
import dotenv from "dotenv";

import {
  assertDisposableDatabase,
  assertNotProductionEnvironment,
  describeDatabaseUrl,
} from "../shared/database/database-target.js";

const fileEnv: Record<string, string> = {};
dotenv.config({ quiet: true, processEnv: fileEnv });

assertNotProductionEnvironment("Teste de integração");

const testDatabaseUrl = (process.env.TEST_DATABASE_URL ?? fileEnv.TEST_DATABASE_URL)?.trim();

if (!testDatabaseUrl) {
  throw new Error(
    "Testes de integração exigem TEST_DATABASE_URL (banco descartável terminado em _test). " +
      "Crie com `npm run db:test:reset` e rode com `npm run test:integration`.",
  );
}

for (const developmentUrl of [process.env.DATABASE_URL, fileEnv.DATABASE_URL]) {
  assertDisposableDatabase(testDatabaseUrl, "test", {
    developmentUrl,
    variableName: "TEST_DATABASE_URL",
  });
}

process.env.DATABASE_URL = testDatabaseUrl;
dotenv.config({ quiet: true });

console.info(`[integração] banco de teste: ${describeDatabaseUrl(testDatabaseUrl)}`);
