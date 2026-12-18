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
