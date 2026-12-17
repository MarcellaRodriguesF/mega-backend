/**
 * Backup LOCAL (fora do Git) com pg_dump em formato custom.
 *
 *   tsx scripts/db-backup.ts            usa DATABASE_URL (desenvolvimento)
 *   tsx scripts/db-backup.ts demo       usa DEMO_DATABASE_URL
 *
 * Os arquivos vão para backups/ (ignorado pelo Git, assim como *.dump).
 * Restaurar: pg_restore --clean --if-exists -d <url-do-banco> backups/<arquivo>.dump
 * Somente leitura no banco de origem. Requer pg_dump no PATH ou PG_BIN.
 */
import "dotenv/config";
import { spawnSync } from "node:child_process";
import { mkdirSync, statSync } from "node:fs";
import path from "node:path";

import { describeDatabaseUrl, parseDatabaseUrl } from "../src/shared/database/database-target.js";

const source = process.argv[2] ?? "dev";
const variables: Record<string, string> = { dev: "DATABASE_URL", demo: "DEMO_DATABASE_URL", test: "TEST_DATABASE_URL" };
const variableName = variables[source];
if (!variableName) {
  console.error("Uso: tsx scripts/db-backup.ts [dev|demo|test]");
  process.exit(1);
}

const url = process.env[variableName]?.trim();
if (!url) {
  console.error(`${variableName} não definida.`);
  process.exit(1);
}

const target = parseDatabaseUrl(url);
const directory = path.resolve("backups");
mkdirSync(directory, { recursive: true });
const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..+/, "").replace("T", "-");
const file = path.join(directory, `${target.database}-${stamp}.dump`);
const password = decodeURIComponent(new URL(url).password);
const pgDump = process.env.PG_BIN ? path.join(process.env.PG_BIN, "pg_dump") : "pg_dump";

console.info(`Origem: ${describeDatabaseUrl(url)}\nDestino: ${file}`);
const result = spawnSync(
  pgDump,
  ["--format=custom", "--no-owner", "--host", target.host, "--port", target.port, "--username", target.user, "--file", file, target.database],
  { stdio: "inherit", env: { ...process.env, PGPASSWORD: password } },
);

if (result.status !== 0) {
  console.error("pg_dump falhou.");
  process.exit(1);
}
console.info(`Backup concluído (${statSync(file).size} bytes).`);
