/**
 * Log estruturado mínimo, sem dependências.
 *
 * Em produção (NODE_ENV=production) ou com LOG_FORMAT=json, cada linha é um
 * JSON com time, level, service e msg, pronto para o journald/PM2 e para
 * ferramentas de busca. Fora disso, uma linha legível para o terminal.
 *
 * Nunca registrar senhas, tokens, cookies, corpos de requisição ou dados
 * pessoais: os campos extras devem ser identificadores e códigos.
 */
type Level = "info" | "warn" | "error";
type Fields = Record<string, unknown>;

let service = process.env.LOG_SERVICE?.trim() || "mega-api";

export function setLogService(name: string) {
  service = name;
}

function useJson() {
  return process.env.LOG_FORMAT === "json" || (process.env.LOG_FORMAT !== "text" && process.env.NODE_ENV === "production");
}

function describeError(error: unknown) {
  if (!(error instanceof Error)) return { errorName: "Unknown" };
  const code = (error as { code?: unknown }).code;
  return {
    errorName: error.name,
    errorMessage: error.message,
    ...(typeof code === "string" ? { errorCode: code } : {}),
    ...(process.env.NODE_ENV === "production" ? {} : { stack: error.stack }),
  };
}

function write(level: Level, msg: string, fields: Fields = {}) {
  const { error, ...rest } = fields;
  const data: Fields = { ...rest, ...(error === undefined ? {} : describeError(error)) };
  const stream = level === "error" ? console.error : level === "warn" ? console.warn : console.info;
  if (useJson()) {
    stream(JSON.stringify({ time: new Date().toISOString(), level, service, msg, ...data }));
    return;
  }
  const extras = Object.entries(data)
    .filter(([key]) => key !== "stack")
    .map(([key, value]) => `${key}=${typeof value === "string" ? value : JSON.stringify(value)}`)
    .join(" ");
  stream(`[${service}] ${level.toUpperCase()} ${msg}${extras ? ` ${extras}` : ""}`);
  if (typeof data.stack === "string") stream(data.stack);
}

export const logger = {
  info: (msg: string, fields?: Fields) => write("info", msg, fields),
  warn: (msg: string, fields?: Fields) => write("warn", msg, fields),
  error: (msg: string, fields?: Fields) => write("error", msg, fields),
};
