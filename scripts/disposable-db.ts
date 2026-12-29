/**
 * Cria ou recria bancos DESCARTÁVEIS de demonstração (DEMO_DATABASE_URL) e de
 * teste (TEST_DATABASE_URL) e aplica as migrations versionadas neles.
 *
 *   tsx scripts/disposable-db.ts demo create            cria se não existir + migrate deploy
 *   tsx scripts/disposable-db.ts demo reset --confirm mega_demo [--seed]
 *   tsx scripts/disposable-db.ts test create
 *   tsx scripts/disposable-db.ts test reset --confirm mega_test
 *
 * Proteções: recusa produção; o nome do banco precisa terminar em _demo/_test;
 * o banco nunca pode ser o mesmo de DATABASE_URL; "reset" (DROP) exige
 * --confirm com o nome exato do banco. O banco de desenvolvimento nunca é tocado.
 */
import "dotenv/config";
import { spawnSync } from "node:child_process";

import pg from "pg";

import {
  assertDisposableDatabase,
  assertNotProductionEnvironment,
  type DisposableDatabaseKind,
  describeDatabaseUrl,
} from "../src/shared/database/database-target.js";

const [kindArg, action, ...rest] = process.argv.slice(2);
const kinds: Record<Exclude<DisposableDatabaseKind, "rehearsal" | "e2e" | "homolog">, string> = { demo: "DEMO_DATABASE_URL", test: "TEST_DATABASE_URL" };

function usage(): never {
  console.error("Uso: tsx scripts/disposable-db.ts <demo|test> <create|reset> [--confirm <banco>] [--seed]");
  process.exit(1);
}

if (kindArg !== "demo" && kindArg !== "test") usage();
if (action !== "create" && action !== "reset") usage();
const kind: DisposableDatabaseKind = kindArg;
const variableName = kinds[kind];

function option(name: string) {
  const inline = rest.find((value) => value.startsWith(`--${name}=`));
  if (inline) return inline.split("=")[1];
  const index = rest.indexOf(`--${name}`);
  return index >= 0 ? rest[index + 1] : undefined;
}

async function main() {
  assertNotProductionEnvironment("Gerenciamento de banco descartável");
  const url = process.env[variableName]?.trim();
  if (!url) throw new Error(`${variableName} não definida no ambiente/.env.`);
  const target = assertDisposableDatabase(url, kind, { developmentUrl: process.env.DATABASE_URL, variableName });
  if (!/^[A-Za-z0-9_]+$/.test(target.database)) throw new Error("Nome de banco inválido: use apenas letras, números e _.");

  console.info(`Banco descartável (${kind}): ${describeDatabaseUrl(url)}`);
  if (process.env.DATABASE_URL) console.info(`Banco de desenvolvimento (não será alterado): ${describeDatabaseUrl(process.env.DATABASE_URL)}`);

  const maintenanceUrl = new URL(url);
  maintenanceUrl.pathname = "/postgres";
  const client = new pg.Client({ connectionString: maintenanceUrl.toString() });
  await client.connect();
  try {
    const exists = (await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [target.database])).rowCount === 1;

    if (action === "reset") {
      const confirmation = option("confirm");
      if (confirmation !== target.database) {
        throw new Error(`Recriação bloqueada. Confirme com: --confirm ${target.database}`);
      }
      if (exists) {
        await client.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()", [target.database]);
        await client.query(`DROP DATABASE "${target.database}"`);
        console.info(`Banco ${target.database} removido.`);
      }
      await client.query(`CREATE DATABASE "${target.database}"`);
      console.info(`Banco ${target.database} criado.`);
    } else if (!exists) {
      await client.query(`CREATE DATABASE "${target.database}"`);
      console.info(`Banco ${target.database} criado.`);
    } else {
      console.info(`Banco ${target.database} já existe; aplicando migrations pendentes.`);
    }
  } finally {
    await client.end();
  }

  const env = { ...process.env, DATABASE_URL: url };
  run("npx", ["prisma", "migrate", "deploy"], env);

  if (rest.includes("--seed")) {
    if (kind !== "demo") throw new Error("--seed só é aceito para o banco de demonstração.");
    run("npx", ["tsx", "prisma/seed-demo.ts"], process.env);
  }
}

function run(command: string, args: string[], env: NodeJS.ProcessEnv) {
  // Argumentos fixos do próprio script (sem entrada do usuário); no Windows o npx exige shell.
  const result =
    process.platform === "win32"
      ? spawnSync(`${command} ${args.join(" ")}`, { stdio: "inherit", env, shell: true })
      : spawnSync(command, args, { stdio: "inherit", env });
  if (result.status !== 0) throw new Error(`Falha ao executar: ${command} ${args.join(" ")}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
