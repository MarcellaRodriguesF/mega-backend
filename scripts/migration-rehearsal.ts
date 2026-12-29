/**
 * ENSAIO das migrations pendentes numa cópia ANONIMIZADA do banco de origem.
 *
 *   tsx scripts/migration-rehearsal.ts run --confirm mega_rehearsal [--keep]
 *   tsx scripts/migration-rehearsal.ts drop --confirm mega_rehearsal
 *
 * Origem: DATABASE_URL (somente leitura: pg_dump e consultas READ ONLY).
 * Destino: REHEARSAL_DATABASE_URL ou, se ausente, o mesmo servidor com o nome
 * "<origem>_rehearsal". O destino é RECRIADO (DROP + CREATE) a cada "run".
 *
 * Etapas do "run":
 *  1. Copia a origem para o destino por pipe (pg_dump | pg_restore): nenhum
 *     arquivo com dados reais é gravado em disco.
 *  2. Anonimiza o destino numa transação (regras explícitas por coluna) e
 *     verifica que nenhum dado sensível da origem restou em coluna alguma.
 *  3. Fotografa o estado (contagens, permissões por perfil, migrations).
 *  4. Aplica as migrations pendentes (prisma migrate deploy) NO DESTINO.
 *  5. Fotografa de novo, compara, confere o schema (migrate diff vazio) e
 *     faz verificações reais pela API (login e permissões por perfil).
 *  6. Remove o destino, salvo com --keep.
 *
 * Proteções: recusa produção; o destino precisa terminar em "_rehearsal" e
 * nunca pode ser o banco de origem; DROP exige --confirm com o nome exato;
 * a API do passo 5 só roda depois de confirmar que está conectada ao destino.
 * Nenhum dado pessoal é impresso: o relatório só traz contagens, nomes de
 * tabelas, perfis e códigos de permissão.
 */
import "dotenv/config";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import type { Server } from "node:http";
import path from "node:path";

import bcrypt from "bcrypt";
import pg from "pg";

import {
  assertDisposableDatabase,
  assertNotProductionEnvironment,
  describeDatabaseUrl,
  parseDatabaseUrl,
} from "../src/shared/database/database-target.js";

const [action, ...rest] = process.argv.slice(2);
const option = (name: string) => {
  const index = rest.indexOf(`--${name}`);
  return index >= 0 ? rest[index + 1] : undefined;
};
const flag = (name: string) => rest.includes(`--${name}`);

if (action !== "run" && action !== "drop") {
  console.error("Uso: tsx scripts/migration-rehearsal.ts <run|drop> --confirm <banco> [--keep]");
  process.exit(1);
}

assertNotProductionEnvironment("Ensaio de migrations");
const sourceUrl = process.env.DATABASE_URL?.trim();
if (!sourceUrl) throw new Error("DATABASE_URL (origem) não definida.");
const targetUrl = (() => {
  const explicit = process.env.REHEARSAL_DATABASE_URL?.trim();
  if (explicit) return explicit;
  const url = new URL(sourceUrl);
  url.pathname = `/${parseDatabaseUrl(sourceUrl).database}_rehearsal`;
  return url.toString();
})();
const target = assertDisposableDatabase(targetUrl, "rehearsal", { developmentUrl: sourceUrl, variableName: "REHEARSAL_DATABASE_URL" });
if (!/^[A-Za-z0-9_]+$/.test(target.database)) throw new Error("Nome de banco inválido: use apenas letras, números e _.");
if (option("confirm") !== target.database) {
  throw new Error(`Operação bloqueada: confirme com --confirm ${target.database}`);
}

/** Gestão de acessos: exclusiva do ADMINISTRADOR (Etapa D). */
const ACCESS_MANAGEMENT_CODES = ["USERS_ACCESS", "ACCESS_PROFILES_ACCESS", "AUDIT_LOGS_ACCESS"];

const binary = (name: string) => (process.env.PG_BIN ? path.join(process.env.PG_BIN, name) : name);
function pgEnv(url: string) {
  const parsed = new URL(url);
  const info = parseDatabaseUrl(url);
  return { PGHOST: info.host, PGPORT: info.port, PGUSER: info.user, PGPASSWORD: decodeURIComponent(parsed.password), PGDATABASE: info.database };
}
const log = (message: string) => console.info(message);

// ---------------------------------------------------------------------------
// Banco de destino
// ---------------------------------------------------------------------------

async function maintenance<T>(work: (client: pg.Client) => Promise<T>) {
  const url = new URL(targetUrl);
  url.pathname = "/postgres";
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

async function dropTarget() {
  await maintenance(async (client) => {
    const exists = (await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [target.database])).rowCount === 1;
    if (!exists) {
      log(`Banco ${target.database} não existe (nada a remover).`);
      return;
    }
    await client.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()", [target.database]);
    await client.query(`DROP DATABASE "${target.database}"`);
    const still = (await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [target.database])).rowCount === 1;
    if (still) throw new Error(`Falha ao remover ${target.database}.`);
    log(`Banco ${target.database} removido (confirmado em pg_database).`);
  });
}

async function recreateTarget() {
  await dropTarget();
  await maintenance((client) => client.query(`CREATE DATABASE "${target.database}"`));
  log(`Banco ${target.database} criado.`);
}

function copySourceToTarget() {
  return new Promise<void>((resolve, reject) => {
    const dump = spawn(binary("pg_dump"), ["--format=custom", "--no-owner", "--no-privileges"], {
      env: { ...process.env, ...pgEnv(sourceUrl!) },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const restore = spawn(binary("pg_restore"), ["--no-owner", "--no-privileges", "--exit-on-error", "--dbname", target.database], {
      env: { ...process.env, ...pgEnv(targetUrl) },
      stdio: ["pipe", "ignore", "pipe"],
    });
    const errors: string[] = [];
    dump.stderr.on("data", (chunk) => errors.push(`[pg_dump] ${chunk}`));
    restore.stderr.on("data", (chunk) => errors.push(`[pg_restore] ${chunk}`));
    dump.stdout.pipe(restore.stdin);
    let pending = 2;
    let failed = false;
    const done = (name: string) => (code: number | null) => {
      if (code !== 0) failed = true;
      if (code !== 0) errors.push(`${name} saiu com código ${code}`);
      if (--pending === 0) (failed ? reject(new Error(errors.join("\n"))) : resolve());
    };
    dump.on("close", done("pg_dump"));
    restore.on("close", done("pg_restore"));
    dump.on("error", reject);
    restore.on("error", reject);
  });
}

// ---------------------------------------------------------------------------
// Anonimização (regras explícitas, coluna a coluna)
// ---------------------------------------------------------------------------

type Rule =
  | { kind: "label"; prefix: string }
  | { kind: "email" }
  | { kind: "text"; value?: string }
  | { kind: "null" }
  | { kind: "ip" }
  | { kind: "storageKey" }
  | { kind: "passwordHash" };

const label = (prefix: string): Rule => ({ kind: "label", prefix });
const text = (value?: string): Rule => (value ? { kind: "text", value } : { kind: "text" });
const NULL: Rule = { kind: "null" };
const FILE = text("arquivo-anonimizado");
const ADDRESS_LINE = text("Rua Anonimizada");
const IP: Rule = { kind: "ip" };
/** Os arquivos não são copiados; chaves antigas podem conter nomes legíveis no caminho. */
const STORAGE_KEY: Rule = { kind: "storageKey" };

/**
 * Colunas preservadas de propósito: status, tipos, códigos, perfis,
 * permissões, catálogos e configuração de templates (sem dados pessoais),
 * e medidas técnicas. Chaves de armazenamento são substituídas (os arquivos
 * não são copiados e chaves antigas trazem nomes no caminho). Cidade e UF
 * são mantidas; logradouro, número, CEP e coordenadas não.
 */
const RULES: Record<string, Record<string, Rule>> = {
  users: { name: label("Usuário"), email: { kind: "email" }, password_hash: { kind: "passwordHash" } },
  companies: { corporate_name: label("Razão Social"), trade_name: label("Empresa"), cnpj: NULL, observations: text() },
  company_addresses: {
    name: label("Endereço"), zip_code: NULL, street: ADDRESS_LINE, number: NULL, complement: NULL, neighborhood: NULL,
    latitude: NULL, longitude: NULL, observations: text(),
  },
  company_contacts: { name: label("Contato"), email: { kind: "email" }, phone: NULL, whatsapp: NULL },
  provider_contacts: { name: label("Contato"), email: { kind: "email" }, phone: NULL },
  providers: { name: label("Provedor"), phone: NULL, observations: text() },
  provider_documents: { name: label("Documento"), file_name: FILE, storage_key: STORAGE_KEY, observations: text() },
  unit_documents: { name: label("Documento"), file_name: FILE, storage_key: STORAGE_KEY, observations: text() },
  implementation_documents: { name: label("Documento"), original_name: FILE, storage_key: STORAGE_KEY, uploader_name: label("Usuário") },
  activity_evidences: { file_name: FILE, storage_key: STORAGE_KEY },
  units: { name: label("Unidade"), observations: text() },
  unit_addresses: {
    zip_code: NULL, street: ADDRESS_LINE, number: NULL, complement: NULL, neighborhood: NULL,
    latitude: NULL, longitude: NULL, observations: text(),
  },
  unit_connectivities: { name: label("Conectividade"), public_ip: IP, gateway_ip: IP, local_ip: IP, wan_ip: IP, network_name: NULL, observations: text() },
  activities: {
    name: label("Atividade"), description: text(), unit_name: label("Unidade"), company_trade_name: label("Empresa"),
    address_zip_code: NULL, address_street: NULL, address_number: NULL, address_complement: NULL, address_neighborhood: NULL,
    initial_provider_name: label("Provedor"), planning_notes: text(),
  },
  activity_assignments: { user_name: label("Usuário") },
  activity_field_responses: { value_text: text() },
  activity_placements: {
    from_implementation_name: label("Implantação"), to_implementation_name: label("Implantação"), user_name: label("Usuário"), reason: text(),
  },
  implementations: {
    name: label("Implantação"), description: text(), commercial_notes: text(), unit_name: label("Unidade"),
    company_trade_name: label("Empresa"), address_zip_code: NULL, address_street: NULL, address_number: NULL,
    address_complement: NULL, address_neighborhood: NULL, initial_provider_name: label("Provedor"),
  },
  implementation_events: { actor_name: label("Usuário"), description: text(), previous_values: NULL, new_values: NULL, reason: text() },
  notifications: { title: text("Notificação"), message: text("Mensagem anonimizada") },
  opportunities: { title: label("Oportunidade"), description: text(), estimated_value: NULL, lost_reason: text() },
  tickets: { name: label("Chamado"), description: text(), creator_name: label("Usuário"), deleted_by_name: label("Usuário") },
  ticket_events: { actor_name: label("Usuário"), description: text(), previous_values: NULL, new_values: NULL, reason: text() },
  // Tabelas das migrations pendentes (vazias na origem; tratadas se existirem).
  help_images: { storage_key: STORAGE_KEY },
  daily_report_photos: { storage_key: STORAGE_KEY, caption: text() },
  auth_sessions: { current_token_hash: text("anonimizado"), previous_token_hash: NULL, ip_address: NULL, user_agent: NULL },
  password_reset_tokens: { token_hash: text("anonimizado"), requested_ip: NULL },
};

function expression(column: string, rule: Rule, nullable: boolean) {
  const quoted = `"${column}"`;
  const keepNull = (value: string) => (nullable ? `CASE WHEN ${quoted} IS NULL THEN NULL ELSE ${value} END` : value);
  switch (rule.kind) {
    case "label":
      return keepNull(`'${rule.prefix} ' || left("id"::text, 8)`);
    case "email":
      return keepNull(`'anon-' || left("id"::text, 8) || '@anon.invalid'`);
    case "text":
      return keepNull(`'${(rule.value ?? "Texto anonimizado").replace(/'/g, "''")}'`);
    case "null":
      return "NULL";
    case "ip":
      // Faixa reservada para documentação (RFC 5737, TEST-NET-1).
      return keepNull(`'192.0.2.' || (1 + abs(hashtext("id"::text)) % 254)::text`);
    case "storageKey":
      return keepNull(`'anonimizado/' || "id"::text || '.bin'`);
    case "passwordHash":
      return "$1";
  }
}

async function anonymize(client: pg.Client, passwordHash: string) {
  const columns = await client.query<{ table_name: string; column_name: string; is_nullable: string }>(
    "SELECT table_name, column_name, is_nullable FROM information_schema.columns WHERE table_schema = 'public'",
  );
  const existing = new Map<string, Map<string, boolean>>();
  for (const row of columns.rows) {
    if (!existing.has(row.table_name)) existing.set(row.table_name, new Map());
    existing.get(row.table_name)!.set(row.column_name, row.is_nullable === "YES");
  }

  const applied: string[] = [];
  await client.query("BEGIN");
  try {
    for (const [table, rules] of Object.entries(RULES)) {
      const tableColumns = existing.get(table);
      if (!tableColumns) continue;
      if (!tableColumns.has("id")) throw new Error(`Tabela ${table} sem coluna id: revise as regras.`);
      const sets = Object.entries(rules)
        .filter(([column]) => tableColumns.has(column))
        .map(([column, rule]) => `"${column}" = ${expression(column, rule, tableColumns.get(column)!)}`);
      if (!sets.length) continue;
      const usesHash = Object.values(rules).some((rule) => rule.kind === "passwordHash");
      const result = await client.query(`UPDATE "${table}" SET ${sets.join(", ")}`, usesHash ? [passwordHash] : []);
      applied.push(`${table}: ${sets.length} coluna(s), ${result.rowCount} linha(s)`);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
  return applied;
}

/** Valores sensíveis da origem (só em memória; nunca impressos). */
async function sensitiveValues() {
  const client = new pg.Client({ connectionString: sourceUrl });
  await client.connect();
  try {
    await client.query("BEGIN READ ONLY");
    const queries = [
      "SELECT email AS v FROM users UNION SELECT name FROM users",
      "SELECT cnpj AS v FROM companies UNION SELECT corporate_name FROM companies UNION SELECT trade_name FROM companies",
      "SELECT email AS v FROM company_contacts UNION SELECT phone FROM company_contacts UNION SELECT name FROM company_contacts UNION SELECT whatsapp FROM company_contacts",
      "SELECT email AS v FROM provider_contacts UNION SELECT phone FROM provider_contacts UNION SELECT name FROM provider_contacts",
      "SELECT phone AS v FROM providers",
      "SELECT public_ip AS v FROM unit_connectivities UNION SELECT gateway_ip FROM unit_connectivities UNION SELECT local_ip FROM unit_connectivities UNION SELECT wan_ip FROM unit_connectivities",
      "SELECT street AS v FROM company_addresses UNION SELECT street FROM unit_addresses",
    ];
    const values = new Set<string>();
    for (const sql of queries) {
      for (const row of (await client.query<{ v: string | null }>(sql)).rows) {
        const value = row.v?.trim();
        if (value && value.length >= 5) values.add(value);
      }
    }
    await client.query("ROLLBACK");
    return [...values];
  } finally {
    await client.end();
  }
}

/** Procura os valores sensíveis em todas as colunas de texto/JSON do destino. */
async function residualCheck(client: pg.Client, values: string[]) {
  if (!values.length) return [];
  const patterns = values.map((value) => `%${value.replace(/[\\%_]/g, (char) => `\\${char}`)}%`);
  const columns = await client.query<{ table_name: string; column_name: string }>(
    `SELECT c.table_name, c.column_name FROM information_schema.columns c
     JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
     WHERE c.table_schema = 'public' AND c.table_name <> '_prisma_migrations'
       AND c.data_type IN ('text', 'character varying', 'jsonb', 'json')`,
  );
  const residual: string[] = [];
  for (const { table_name: table, column_name: column } of columns.rows) {
    const result = await client.query<{ total: string }>(
      `SELECT count(*)::text AS total FROM "${table}" WHERE "${column}"::text ILIKE ANY($1::text[])`,
      [patterns],
    );
    const total = Number(result.rows[0]?.total ?? 0);
    if (total > 0) residual.push(`${table}.${column}: ${total} linha(s)`);
  }
  return residual;
}

// ---------------------------------------------------------------------------
// Fotografias do estado e verificações
// ---------------------------------------------------------------------------

interface Snapshot {
  counts: Record<string, number>;
  profiles: Record<string, string[]>;
  migrations: string[];
  permissions: number;
}

async function snapshot(client: pg.Client): Promise<Snapshot> {
  const tables = await client.query<{ table_name: string }>(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name",
  );
  const counts: Record<string, number> = {};
  for (const { table_name: table } of tables.rows) {
    counts[table] = Number((await client.query<{ n: string }>(`SELECT count(*)::text AS n FROM "${table}"`)).rows[0]!.n);
  }
  const profileRows = await client.query<{ name: string; code: string | null }>(
    `SELECT ap.name, p.code FROM access_profiles ap
     LEFT JOIN profile_permissions pp ON pp.access_profile_id = ap.id
     LEFT JOIN permissions p ON p.id = pp.permission_id ORDER BY ap.name, p.code`,
  );
  const profiles: Record<string, string[]> = {};
  for (const row of profileRows.rows) {
    profiles[row.name] ??= [];
    if (row.code) profiles[row.name]!.push(row.code);
  }
  const migrations = (await client.query<{ migration_name: string }>(
    "SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name",
  )).rows.map((row) => row.migration_name);
  const permissions = Number((await client.query<{ n: string }>("SELECT count(*)::text AS n FROM permissions")).rows[0]!.n);
  return { counts, profiles, migrations, permissions };
}

function runPrisma(args: string[]) {
  // Chama o CLI do Prisma pelo node, sem shell (argumentos não são concatenados).
  return spawnSync(process.execPath, [path.resolve("node_modules/prisma/build/index.js"), ...args], {
    env: { ...process.env, DATABASE_URL: targetUrl },
    encoding: "utf8",
  });
}

interface Check {
  name: string;
  ok: boolean;
  detail?: string;
}

async function apiChecks(password: string): Promise<Check[]> {
  process.env.DATABASE_URL = targetUrl;
  const { prisma } = await import("../src/database/prisma.js");
  const connected = (await prisma.$queryRaw<{ db: string }[]>`SELECT current_database() AS db`)[0]?.db;
  if (connected !== target.database) throw new Error(`A API conectou em "${connected}", não no banco de ensaio. Abortado.`);

  const { app } = await import("../src/app.js");
  const server = await new Promise<Server>((resolve) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Servidor de verificação sem porta.");
  const base = `http://127.0.0.1:${address.port}/api/v1`;
  const checks: Check[] = [];

  async function login(email: string) {
    const res = await fetch(`${base}/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const cookies = (res.headers.getSetCookie?.() ?? []).map((cookie) => cookie.split(";")[0]).join("; ");
    return { status: res.status, cookies };
  }
  const call = async (cookies: string, method: string, url: string) =>
    (await fetch(`${base}${url}`, { method, headers: { cookie: cookies, "content-type": "application/json" }, body: method === "GET" ? undefined : "{}" })).status;

  try {
    const expectations: Record<string, [string, string, number][]> = {
      ADMINISTRADOR: [
        ["GET", "/auth/me", 200],
        ["GET", "/daily-reports", 200],
        ["GET", "/help", 200],
        ["GET", "/audit-logs", 200],
        ["GET", "/implementations", 200],
      ],
      ENGENHEIRO: [
        ["GET", "/daily-reports", 200],
        ["POST", `/daily-reports/${randomUUID()}/approve`, 403],
        ["POST", `/daily-reports/${randomUUID()}/rectify`, 403],
        ["GET", "/audit-logs", 403],
      ],
      EXECUTOR: [
        ["GET", "/daily-reports", 200],
        ["GET", "/help", 200],
        ["POST", `/daily-reports/${randomUUID()}/approve`, 403],
        ["GET", "/audit-logs", 403],
      ],
    };
    for (const [profile, calls] of Object.entries(expectations)) {
      const user = await prisma.user.findFirst({
        where: { status: "ACTIVE", accessProfile: { name: profile, status: "ACTIVE" } },
        select: { email: true },
      });
      if (!user) {
        checks.push({ name: `${profile}: login`, ok: false, detail: "nenhum usuário ativo com este perfil" });
        continue;
      }
      const session = await login(user.email);
      checks.push({ name: `${profile}: login com a tabela auth_sessions`, ok: session.status === 200, detail: `HTTP ${session.status}` });
      if (session.status !== 200) continue;
      for (const [method, url, expected] of calls) {
        const status = await call(session.cookies, method, url);
        checks.push({ name: `${profile}: ${method} ${url.replace(/[0-9a-f-]{36}/, ":id")} → ${expected}`, ok: status === expected, detail: `HTTP ${status}` });
      }
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.$disconnect();
  }
  return checks;
}

// ---------------------------------------------------------------------------

async function run() {
  log(`Origem (somente leitura): ${describeDatabaseUrl(sourceUrl!)}`);
  log(`Destino (descartável):    ${describeDatabaseUrl(targetUrl)}\n`);

  log("1) Cópia da origem por pipe (sem arquivo em disco)…");
  await recreateTarget();
  await copySourceToTarget();

  log("2) Anonimização…");
  const password = randomBytes(24).toString("base64url"); // só em memória, para o login de verificação
  const passwordHash = await bcrypt.hash(password, 10);
  const client = new pg.Client({ connectionString: targetUrl });
  await client.connect();
  let failed = false;
  try {
    const db = (await client.query<{ db: string }>("SELECT current_database() AS db")).rows[0]!.db;
    if (db !== target.database) throw new Error(`Conectado em "${db}", esperado "${target.database}".`);
    for (const line of await anonymize(client, passwordHash)) log(`   ${line}`);
    const residual = await residualCheck(client, await sensitiveValues());
    log(residual.length ? `   ⚠ Valores sensíveis remanescentes:\n     ${residual.join("\n     ")}` : "   Nenhum dado sensível da origem encontrado no destino (todas as colunas de texto/JSON).");
    if (residual.length) failed = true;

    log("\n3) Estado antes das migrations…");
    const before = await snapshot(client);
    const folder = readdirSync("prisma/migrations", { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
    const pending = folder.filter((name) => !before.migrations.includes(name));
    log(`   ${before.migrations.length} aplicadas; ${pending.length} pendentes:\n     ${pending.join("\n     ")}`);
    log(`   Permissões no catálogo: ${before.permissions}`);
    for (const [profile, codes] of Object.entries(before.profiles)) log(`   ${profile}: ${codes.length} permissões`);

    log("\n4) prisma migrate deploy no destino…");
    await client.end();
    const deploy = runPrisma(["migrate", "deploy"]);
    const deployLines = `${deploy.stdout}\n${deploy.stderr}`.split(/\r?\n/).filter((line) => /migration|Applying|applied|Error|error/i.test(line) && !/Update available|major|pris\.ly|npm i/.test(line));
    for (const line of deployLines) log(`   ${line.trim()}`);
    if (deploy.status !== 0) throw new Error(`migrate deploy falhou (código ${deploy.status}).`);

    log("\n5) Estado depois e comparação…");
    const after = new pg.Client({ connectionString: targetUrl });
    await after.connect();
    const afterSnapshot = await snapshot(after);
    await after.end();
    const newlyApplied = afterSnapshot.migrations.filter((name) => !before.migrations.includes(name));
    log(`   Migrations aplicadas agora (${newlyApplied.length}): ${newlyApplied.join(", ")}`);
    const changedCounts = Object.keys({ ...before.counts, ...afterSnapshot.counts })
      .filter((table) => before.counts[table] !== afterSnapshot.counts[table])
      .map((table) => `${table}: ${before.counts[table] ?? "(nova)"} → ${afterSnapshot.counts[table] ?? "(removida)"}`);
    log(`   Tabelas com contagem alterada:\n     ${changedCounts.join("\n     ")}`);
    const allowedChanges = new Set(["permissions", "profile_permissions", "_prisma_migrations", "daily_report_weather_conditions"]);
    const unexpected = Object.keys(before.counts).filter((table) => before.counts[table] !== afterSnapshot.counts[table] && !allowedChanges.has(table));
    if (unexpected.length) {
      failed = true;
      log(`   ⚠ Tabelas existentes alteradas sem previsão: ${unexpected.join(", ")}`);
    } else {
      log("   Nenhuma tabela pré-existente com dados alterada além de permissões, vínculos de perfil e histórico de migrations.");
    }
    log(`   Permissões no catálogo: ${before.permissions} → ${afterSnapshot.permissions}`);
    for (const [profile, codes] of Object.entries(afterSnapshot.profiles)) {
      const previous = new Set(before.profiles[profile] ?? []);
      const added = codes.filter((code) => !previous.has(code));
      const removed = [...previous].filter((code) => !codes.includes(code));
      log(`   ${profile}: ${previous.size} → ${codes.length}${added.length ? ` (+ ${added.join(", ")})` : ""}${removed.length ? ` (− ${removed.join(", ")})` : ""}`);
      // Única retirada prevista (Etapa D): gestão de acessos sai dos perfis
      // que não são o ADMINISTRADOR. Qualquer outra remoção reprova o ensaio.
      const unexpectedRemoval = removed.filter((code) => profile === "ADMINISTRADOR" || !ACCESS_MANAGEMENT_CODES.includes(code));
      if (unexpectedRemoval.length) {
        log(`   ⚠ ${profile}: permissões retiradas sem previsão: ${unexpectedRemoval.join(", ")}`);
        failed = true;
      }
      const leftover = profile === "ADMINISTRADOR" ? [] : codes.filter((code) => ACCESS_MANAGEMENT_CODES.includes(code));
      if (leftover.length) {
        log(`   ⚠ ${profile} ainda tem gestão de acessos: ${leftover.join(", ")}`);
        failed = true;
      }
    }
    const total = afterSnapshot.permissions;
    const admin = afterSnapshot.profiles.ADMINISTRADOR?.length ?? 0;
    const orphan = await (async () => {
      const check = new pg.Client({ connectionString: targetUrl });
      await check.connect();
      const rows = (await check.query<{ code: string }>(
        "SELECT code FROM permissions p WHERE NOT EXISTS (SELECT 1 FROM profile_permissions pp WHERE pp.permission_id = p.id) ORDER BY code",
      )).rows.map((row) => row.code);
      await check.end();
      return rows;
    })();
    log(`   ADMINISTRADOR com ${admin} de ${total} permissões; permissões sem nenhum perfil: ${orphan.length ? orphan.join(", ") : "nenhuma"}`);
    if (orphan.length) failed = true;

    const diff = runPrisma(["migrate", "diff", "--from-config-datasource", "--to-schema", "prisma/schema.prisma", "--exit-code"]);
    const schemaOk = diff.status === 0;
    log(`   Schema do banco = schema.prisma: ${schemaOk ? "sim (diff vazio)" : `NÃO (código ${diff.status})`}`);
    if (!schemaOk) failed = true;

    log("\n6) Verificações reais pela API no banco de ensaio…");
    const checks = await apiChecks(password);
    for (const check of checks) log(`   ${check.ok ? "✔" : "✖"} ${check.name}${check.detail ? ` (${check.detail})` : ""}`);
    if (checks.some((check) => !check.ok)) failed = true;
  } finally {
    await client.end().catch(() => undefined);
  }

  if (flag("keep")) log(`\nBanco ${target.database} mantido (--keep). Remova com: tsx scripts/migration-rehearsal.ts drop --confirm ${target.database}`);
  else {
    log("\n7) Remoção do banco de ensaio…");
    await dropTarget();
  }
  log(failed ? "\nRESULTADO: FALHOU — revise os itens marcados." : "\nRESULTADO: ensaio aprovado.");
  if (failed) process.exitCode = 1;
}

(action === "drop" ? dropTarget() : run()).catch(async (error) => {
  console.error(`\nErro: ${error instanceof Error ? error.message : error}`);
  if (action === "run" && !flag("keep")) {
    await dropTarget().catch((dropError) => console.error(`Falha ao remover o banco de ensaio: ${dropError}`));
  }
  process.exitCode = 1;
});
