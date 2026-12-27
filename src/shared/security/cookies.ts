import type { CookieOptions, Request } from "express";

import { env } from "../../config/env.js";

export const ACCESS_COOKIE = "mega_session";
export const REFRESH_COOKIE = "mega_refresh";
/** O refresh token só é enviado às rotas de autenticação. */
export const REFRESH_COOKIE_PATH = "/api/v1/auth";

export function readCookie(req: Request, name: string): string | null {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(";")) {
    const [rawName, ...rest] = part.trim().split("=");
    if (rawName !== name) continue;
    const value = rest.join("=");
    if (!value) return null;
    try {
      return decodeURIComponent(value);
    } catch {
      return null;
    }
  }
  return null;
}

function base(): CookieOptions {
  return { httpOnly: true, secure: env.cookieSecure, sameSite: "lax" };
}

/**
 * persistent=false ("Manter conectado" desmarcado): cookie da sessão do
 * navegador, sem maxAge, removido ao fechar o navegador. O prazo no servidor
 * (tokens e sessão) não muda.
 */
export function accessCookieOptions(persistent = true): CookieOptions {
  return { ...base(), path: "/", ...(persistent ? { maxAge: env.jwtAccessTtlMs } : {}) };
}

export function refreshCookieOptions(persistent = true): CookieOptions {
  return { ...base(), path: REFRESH_COOKIE_PATH, ...(persistent ? { maxAge: env.jwtRefreshTtlMs } : {}) };
}

export function clearAccessCookieOptions(): CookieOptions {
  return { ...base(), path: "/" };
}

export function clearRefreshCookieOptions(): CookieOptions {
  return { ...base(), path: REFRESH_COOKIE_PATH };
}
