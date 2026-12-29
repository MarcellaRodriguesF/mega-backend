/**
 * Banco descartável dos testes E2E (mega_e2e), copiado do banco de
 * demonstração (só dados fictícios) e removido ao final da validação.
 *
 *   tsx scripts/e2e-db.ts create --confirm mega_e2e   cópia de DEMO_DATABASE_URL + arquivos da demo
 *   tsx scripts/e2e-db.ts serve                       API apontando para o mega_e2e (PORT, CORS_ORIGINS)
 *   tsx scripts/e2e-db.ts drop --confirm mega_e2e     remove o banco e os arquivos de teste
 *
 * Origem (mega_demo) só é lida (pg_dump). O destino deve terminar em "_e2e" e
 * nunca coincidir com DATABASE_URL (banco de desenvolvimento). Arquivos em
 * storage-e2e/ (ignorado pelo Git).
 */
import dotenv from "dotenv";
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, rmSync } from "node:fs";
import path from "node:path";

import pg from "pg";

import {
  assertDisposableDatabase,
  assertNotProductionEnvironment,
  describeDatabaseUrl,
  parseDatabaseUrl,
} from "../src/shared/database/database-target.js";

const fileEnv: Record<string, string> = {};
dotenv.config({ quiet: true, processEnv: fileEnv });
const read = (name: string) => (process.env[name] ?? fileEnv[name])?.trim();

assertNotProductionEnvironment("Banco E2E");
const command = process.argv[2];
const option = (name: string) => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
};

const demoUrl = read("DEMO_DATABASE_URL");
const developmentUrl = read("DATABASE_URL");
if (!demoUrl) throw new Error("DEMO_DATABASE_URL não definida.");
const demo = assertDisposableDatabase(demoUrl, "demo", { developmentUrl, variableName: "DEMO_DATABASE_URL" });

const e2eUrl = (() => {
  const explicit = read("E2E_DATABASE_URL");
  if (explicit) return explicit;
  const url = new URL(demoUrl);
  url.pathname = `/${demo.database.replace(/_demo$/i, "")}_e2e`;
  return url.toString();
})();
const target = assertDisposableDatabase(e2eUrl, "e2e", { developmentUrl, variableName: "E2E_DATABASE_URL" });
if (!/^[A-Za-z0-9_]+$/.test(target.database)) throw new Error("Nome de banco inválido.");

const demoStorage = path.resolve(read("DEMO_FILE_STORAGE_PATH") || "storage-demo");
const e2eStorage = path.resolve("storage-e2e");
const binary = (name: string) => (process.env.PG_BIN ? path.join(process.env.PG_BIN, name) : name);

function pgEnv(url: string) {
  const info = parseDatabaseUrl(url);
  return { PGHOST: info.host, PGPORT: info.port, PGUSER: info.user, PGPASSWORD: decodeURIComponent(new URL(url).password), PGDATABASE: info.database };
}

async function maintenance<T>(work: (client: pg.Client) => Promise<T>) {
  const url = new URL(e2eUrl);
  url.pathname = "/postgres";
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

async function dropDatabase() {
  await maintenance(async (client) => {
    const exists = (await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [target.database])).rowCount === 1;
    if (exists) {
      await client.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()", [target.database]);
      await client.query(`DROP DATABASE "${target.database}"`);
    }
    const still = (await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [target.database])).rowCount === 1;
    if (still) throw new Error(`Falha ao remover ${target.database}.`);
    console.info(`Banco ${target.database} ${exists ? "removido" : "não existia"} (confirmado em pg_database).`);
  });
}

function copyDemo() {
  return new Promise<void>((resolve, reject) => {
    const dump = spawn(binary("pg_dump"), ["--format=custom", "--no-owner", "--no-privileges"], { env: { ...process.env, ...pgEnv(demoUrl!) }, stdio: ["ignore", "pipe", "pipe"] });
    const restore = spawn(binary("pg_restore"), ["--no-owner", "--no-privileges", "--exit-on-error", "--dbname", target.database], {
      env: { ...process.env, ...pgEnv(e2eUrl) },
      stdio: ["pipe", "ignore", "pipe"],
    });
    const errors: string[] = [];
    dump.stderr.on("data", (chunk) => errors.push(`[pg_dump] ${chunk}`));
    restore.stderr.on("data", (chunk) => errors.push(`[pg_restore] ${chunk}`));
    dump.stdout.pipe(restore.stdin);
    let pending = 2;
    let failed = false;
    const done = (name: string) => (code: number | null) => {
      if (code !== 0) {
        failed = true;
        errors.push(`${name} saiu com código ${code}`);
      }
      if (--pending === 0) (failed ? reject(new Error(errors.join("\n"))) : resolve());
    };
    dump.on("close", done("pg_dump"));
    restore.on("close", done("pg_restore"));
    dump.on("error", reject);
    restore.on("error", reject);
  });
}

function requireConfirm() {
  if (option("confirm") !== target.database) throw new Error(`Operação bloqueada: confirme com --confirm ${target.database}`);
}

if (command === "create") {
  requireConfirm();
  console.info(`Origem (somente leitura): ${describeDatabaseUrl(demoUrl)}\nDestino: ${describeDatabaseUrl(e2eUrl)}`);
  await dropDatabase();
  await maintenance((client) => client.query(`CREATE DATABASE "${target.database}"`));
  await copyDemo();
  const status = spawnSync(process.execPath, [path.resolve("node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: e2eUrl },
    encoding: "utf8",
  });
  if (status.status !== 0) throw new Error(`migrate deploy falhou:\n${status.stdout}\n${status.stderr}`);
  rmSync(e2eStorage, { recursive: true, force: true });
  if (existsSync(demoStorage)) cpSync(demoStorage, e2eStorage, { recursive: true });
  console.info(`Banco ${target.database} pronto (cópia da demo, migrations em dia). Arquivos em ${e2eStorage}.`);
} else if (command === "drop") {
  requireConfirm();
  await dropDatabase();
  rmSync(e2eStorage, { recursive: true, force: true });
  console.info(`Arquivos ${existsSync(e2eStorage) ? "AINDA EXISTEM" : "removidos"}: ${e2eStorage}`);
} else if (command === "serve") {
  process.env.DATABASE_URL = e2eUrl;
  process.env.FILE_STORAGE_PATH = e2eStorage;
  console.info(`[e2e] API usando ${describeDatabaseUrl(e2eUrl)} e arquivos em ${e2eStorage}`);
  await import("../src/server.js");
} else {
  console.error("Uso: tsx scripts/e2e-db.ts create|serve|drop [--confirm mega_e2e]");
  process.exit(1);
}
