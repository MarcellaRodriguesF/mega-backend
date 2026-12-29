/**
 * Identificação e proteção do banco de destino de seeds, scripts e testes.
 *
 * Nenhuma função daqui abre conexão: elas só interpretam URLs e decidem se
 * uma operação pode prosseguir. A senha nunca é incluída nas descrições.
 */

export type DisposableDatabaseKind = "demo" | "test" | "rehearsal" | "e2e" | "homolog";

const KIND_LABELS: Record<DisposableDatabaseKind, string> = {
  demo: "demonstração",
  test: "teste",
  rehearsal: "ensaio de migrations",
  e2e: "testes de ponta a ponta",
  homolog: "homologação",
};

export interface DatabaseTarget {
  host: string;
  port: string;
  database: string;
  user: string;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export function parseDatabaseUrl(url: string): DatabaseTarget {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("URL de banco inválida.");
  }

  if (!["postgresql:", "postgres:"].includes(parsed.protocol)) {
    throw new Error("Somente URLs PostgreSQL são aceitas.");
  }

  const database = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
  if (!database) throw new Error("A URL do banco não informa o nome do banco.");

  return {
    host: parsed.hostname.toLowerCase(),
    port: parsed.port || "5432",
    database,
    user: decodeURIComponent(parsed.username),
  };
}

/** Descrição segura (sem senha) para exibir antes de qualquer operação. */
export function describeDatabaseUrl(url: string) {
  const target = parseDatabaseUrl(url);
  return `postgresql://${target.user || "?"}@${target.host}:${target.port}/${target.database}`;
}

function normalizeHost(host: string) {
  return LOCAL_HOSTS.has(host) ? "localhost" : host;
}

export function isSameDatabase(left: string, right: string) {
  const a = parseDatabaseUrl(left);
  const b = parseDatabaseUrl(right);
  return (
    normalizeHost(a.host) === normalizeHost(b.host) &&
    a.port === b.port &&
    a.database.toLowerCase() === b.database.toLowerCase()
  );
}

export function isProductionEnvironment(env: NodeJS.ProcessEnv = process.env) {
  return [env.NODE_ENV, env.APP_ENV, env.MEGA_ENV].some(
    (value) => value?.trim().toLowerCase() === "production",
  );
}

export function assertNotProductionEnvironment(action: string, env: NodeJS.ProcessEnv = process.env) {
  if (isProductionEnvironment(env)) {
    throw new Error(`${action} bloqueado: o ambiente está marcado como produção (NODE_ENV/APP_ENV/MEGA_ENV).`);
  }
}

/**
 * Bancos descartáveis precisam ter o sufixo do seu tipo no nome
 * (`mega_demo`, `mega_test`, `mega_rehearsal`) e nunca podem coincidir com o banco de
 * desenvolvimento configurado em DATABASE_URL.
 */
export function assertDisposableDatabase(
  url: string,
  kind: DisposableDatabaseKind,
  options: { developmentUrl?: string | undefined; variableName: string },
) {
  const target = parseDatabaseUrl(url);
  const suffix = `_${kind}`;

  if (!target.database.toLowerCase().endsWith(suffix)) {
    throw new Error(
      `${options.variableName} aponta para "${target.database}". ` +
        `Bancos descartáveis de ${KIND_LABELS[kind]} devem terminar com "${suffix}" (ex.: mega${suffix}).`,
    );
  }

  if (options.developmentUrl && isSameDatabase(url, options.developmentUrl)) {
    throw new Error(
      `${options.variableName} aponta para o mesmo banco de DATABASE_URL (${describeDatabaseUrl(url)}). ` +
        "Use um banco isolado.",
    );
  }

  return target;
}
