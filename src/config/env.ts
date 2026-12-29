import "dotenv/config";
import path from "node:path";

const requiredEnv = [
  "DATABASE_URL",
  "JWT_ACCESS_SECRET",
  "JWT_REFRESH_SECRET",
] as const;

const MAX_FILE_SIZE_BYTES = 2_147_483_647;

function readFileMaxSizeBytes() {
  const raw = process.env.FILE_MAX_SIZE_BYTES ?? String(10 * 1024 * 1024);
  const value = Number(raw);

  if (!Number.isInteger(value) || value <= 0 || value > MAX_FILE_SIZE_BYTES) {
    throw new Error(
      "Variável de ambiente inválida: FILE_MAX_SIZE_BYTES. Use um inteiro positivo de até 2147483647.",
    );
  }

  return value;
}

for (const envName of requiredEnv) {
  if (!process.env[envName]) {
    throw new Error(
      `Variável de ambiente obrigatória não definida: ${envName}`,
    );
  }
}

const nodeEnv = process.env.NODE_ENV?.trim() || "development";
const isProduction = nodeEnv === "production";

export const MIN_JWT_SECRET_LENGTH = 32;
const PLACEHOLDER_SECRETS = new Set(["CHANGE_ME", "changeme", "secret", "segredo"]);

/**
 * Problemas dos segredos JWT. Em produção eles impedem a API de subir;
 * fora dela viram aviso (o .env local de desenvolvimento não é bloqueado).
 * Nunca inclui o valor do segredo na mensagem.
 */
export function jwtSecretProblems(access: string, refresh: string): string[] {
  const problems: string[] = [];
  for (const [name, value] of [["JWT_ACCESS_SECRET", access], ["JWT_REFRESH_SECRET", refresh]] as const) {
    if (PLACEHOLDER_SECRETS.has(value.trim())) problems.push(`${name} ainda usa o valor de exemplo.`);
    else if (value.length < MIN_JWT_SECRET_LENGTH) problems.push(`${name} deve ter pelo menos ${MIN_JWT_SECRET_LENGTH} caracteres.`);
  }
  if (access === refresh) problems.push("JWT_ACCESS_SECRET e JWT_REFRESH_SECRET devem ser diferentes.");
  return problems;
}

const secretProblems = jwtSecretProblems(process.env.JWT_ACCESS_SECRET as string, process.env.JWT_REFRESH_SECRET as string);
if (secretProblems.length) {
  const detail = `${secretProblems.join(" ")} Gere com: node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`;
  if (isProduction) throw new Error(`Segredos JWT inválidos para produção. ${detail}`);
  console.warn(`[env] Aviso (fora de produção): ${detail}`);
}

/** Converte "15m", "7d", "3600s" ou segundos em milissegundos (mesmo formato do jsonwebtoken). */
export function durationToMs(value: string, variableName: string) {
  const match = /^(\d+)\s*(ms|s|m|h|d)?$/i.exec(value.trim());
  if (!match) {
    throw new Error(`Variável de ambiente inválida: ${variableName}. Use, por exemplo, 15m, 12h ou 7d.`);
  }
  const amount = Number(match[1]);
  const unit = (match[2] ?? "s").toLowerCase();
  const factor = { ms: 1, s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 }[unit as "ms"];
  const ms = amount * factor;
  if (!Number.isSafeInteger(ms) || ms <= 0) {
    throw new Error(`Variável de ambiente inválida: ${variableName}.`);
  }
  return ms;
}

function readPositiveInt(name: string, fallback: number) {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`Variável de ambiente inválida: ${name}. Use um inteiro positivo.`);
  }
  return value;
}

function readBoolean(name: string, fallback: boolean) {
  const raw = process.env[name]?.trim().toLowerCase();
  if (!raw) return fallback;
  if (["true", "1", "yes"].includes(raw)) return true;
  if (["false", "0", "no"].includes(raw)) return false;
  throw new Error(`Variável de ambiente inválida: ${name}. Use true ou false.`);
}

/**
 * Origens permitidas (CORS e verificação de origem contra CSRF).
 * CORS_ORIGINS: lista separada por vírgula, cada item uma origem completa
 * (esquema + host + porta). Wildcard é recusado porque as requisições usam
 * credenciais (cookies). Fora de produção, sem a variável, usa o frontend local.
 */
function readCorsOrigins() {
  const raw = process.env.CORS_ORIGINS?.trim();
  if (!raw) {
    if (isProduction) {
      throw new Error("Variável de ambiente obrigatória em produção não definida: CORS_ORIGINS.");
    }
    return ["http://localhost:3001"];
  }
  return raw.split(",").map((item) => {
    const value = item.trim();
    if (value === "*" || value.includes("*")) {
      throw new Error("CORS_ORIGINS não aceita wildcard: as requisições usam cookies de sessão.");
    }
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw new Error(`CORS_ORIGINS contém uma origem inválida: ${value}`);
    }
    if (!["http:", "https:"].includes(url.protocol) || url.pathname !== "/" || url.search || url.hash) {
      throw new Error(`CORS_ORIGINS deve conter apenas origens (ex.: https://app.exemplo.com): ${value}`);
    }
    return url.origin;
  });
}

function readTrustProxy(): boolean | number | string {
  const raw = process.env.TRUST_PROXY?.trim();
  if (!raw || raw === "false") return false;
  if (raw === "true") return true;
  if (/^\d+$/.test(raw)) return Number(raw);
  return raw;
}

/**
 * Endereço do frontend usado nos links enviados por e-mail (ex.: redefinição de
 * senha). Padrão: primeira origem de CORS_ORIGINS. Obrigatório em produção para
 * o envio de e-mails (validado no serviço de e-mail, sem impedir a API de subir).
 */
function readAppUrl(corsOrigins: string[]): string | null {
  const raw = process.env.APP_URL?.trim();
  const value = raw || corsOrigins[0] || null;
  if (!value) return null;
  const parsed = new URL(value);
  if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("APP_URL deve usar http ou https.");
  return parsed.origin;
}

const jwtAccessExpiresIn = process.env.JWT_ACCESS_EXPIRES_IN?.trim() || "15m";
const jwtRefreshExpiresIn = process.env.JWT_REFRESH_EXPIRES_IN?.trim() || "7d";

export const env = {
  nodeEnv,
  isProduction,
  databaseUrl: process.env.DATABASE_URL,
  jwtAccessSecret: process.env.JWT_ACCESS_SECRET as string,
  jwtRefreshSecret: process.env.JWT_REFRESH_SECRET as string,
  jwtAccessExpiresIn,
  jwtRefreshExpiresIn,
  jwtAccessTtlMs: durationToMs(jwtAccessExpiresIn, "JWT_ACCESS_EXPIRES_IN"),
  jwtRefreshTtlMs: durationToMs(jwtRefreshExpiresIn, "JWT_REFRESH_EXPIRES_IN"),
  /** Tolerância para requisições simultâneas que ainda levam o refresh token anterior. */
  refreshReuseGraceMs: readPositiveInt("AUTH_REFRESH_GRACE_SECONDS", 30) * 1_000,
  /** Cookies `Secure`: padrão ligado em produção; COOKIE_SECURE força o valor. */
  cookieSecure: readBoolean("COOKIE_SECURE", isProduction),
  corsOrigins: readCorsOrigins(),
  appUrl: readAppUrl(readCorsOrigins()),
  /** SMTP do serviço de e-mail (qualquer provedor). Sem host: caixa local em desenvolvimento. */
  smtp: {
    host: process.env.SMTP_HOST?.trim() || null,
    port: readPositiveInt("SMTP_PORT", 587),
    secure: readBoolean("SMTP_SECURE", false),
    user: process.env.SMTP_USER?.trim() || null,
    password: process.env.SMTP_PASSWORD || null,
  },
  mailFrom: process.env.MAIL_FROM?.trim() || null,
  passwordReset: {
    ttlMs: readPositiveInt("PASSWORD_RESET_TTL_MINUTES", 60) * 60_000,
    windowMs: readPositiveInt("PASSWORD_RESET_WINDOW_MINUTES", 15) * 60_000,
    maxPerIp: readPositiveInt("PASSWORD_RESET_MAX_PER_IP", 10),
    maxPerAccount: readPositiveInt("PASSWORD_RESET_MAX_PER_ACCOUNT", 3),
  },
  trustProxy: readTrustProxy(),
  loginRateLimit: {
    windowMs: readPositiveInt("LOGIN_RATE_LIMIT_WINDOW_MINUTES", 15) * 60_000,
    maxFailuresPerIp: readPositiveInt("LOGIN_RATE_LIMIT_MAX_PER_IP", 20),
    maxFailuresPerAccount: readPositiveInt("LOGIN_RATE_LIMIT_MAX_PER_ACCOUNT", 5),
  },
  port: Number(process.env.PORT ?? 3000),
  fileStoragePath: path.resolve(
    process.env.FILE_STORAGE_PATH?.trim() || "storage",
  ),
  fileMaxSizeBytes: readFileMaxSizeBytes(),
};
