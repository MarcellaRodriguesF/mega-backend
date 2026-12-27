import { createHash, randomBytes } from "node:crypto";
import jwt from "jsonwebtoken";

import { env } from "../../config/env.js";

/**
 * Tokens da sessão.
 * - access: curto, vai no cookie `mega_session`; carrega `sid` (sessão).
 * - refresh: longo, vai no cookie `mega_refresh` restrito a /api/v1/auth;
 *   carrega `sid` e `jti` (identificador rotacionado a cada uso).
 * `typ` impede usar um tipo no lugar do outro, e o algoritmo é fixado.
 */

const ALGORITHM = "HS256" as const;

export interface AccessClaims {
  sub: string;
  sid: string;
  accessProfileId: string;
  typ: "access";
}

export interface RefreshClaims {
  sub: string;
  sid: string;
  jti: string;
  typ: "refresh";
  /** "Manter conectado": false = cookies só da sessão do navegador. Ausente (tokens antigos) = true. */
  pst?: boolean;
}

// Lidos a cada chamada: os testes HTTP isolados definem o segredo em tempo de execução.
const accessSecret = () => process.env.JWT_ACCESS_SECRET || env.jwtAccessSecret;
const refreshSecret = () => process.env.JWT_REFRESH_SECRET || env.jwtRefreshSecret;

export function newTokenId() {
  return randomBytes(32).toString("base64url");
}

/** O banco guarda só o hash do identificador do refresh token. */
export function hashTokenId(tokenId: string) {
  return createHash("sha256").update(tokenId).digest("hex");
}

export function signAccessToken(input: { userId: string; sessionId: string; accessProfileId: string }) {
  return jwt.sign(
    { sid: input.sessionId, accessProfileId: input.accessProfileId, typ: "access" },
    accessSecret(),
    { subject: input.userId, algorithm: ALGORITHM, expiresIn: Math.floor(env.jwtAccessTtlMs / 1000) },
  );
}

export function signRefreshToken(input: { userId: string; sessionId: string; tokenId: string; persistent?: boolean }) {
  return jwt.sign(
    { sid: input.sessionId, typ: "refresh", pst: input.persistent ?? true },
    refreshSecret(),
    { subject: input.userId, jwtid: input.tokenId, algorithm: ALGORITHM, expiresIn: Math.floor(env.jwtRefreshTtlMs / 1000) },
  );
}

export type TokenFailure = "EXPIRED" | "INVALID";

export class TokenError extends Error {
  constructor(public readonly reason: TokenFailure) {
    super(reason);
  }
}

function verify(token: string, secret: string, ignoreExpiration = false) {
  try {
    const payload = jwt.verify(token, secret, { algorithms: [ALGORITHM], ignoreExpiration });
    if (typeof payload === "string") throw new TokenError("INVALID");
    return payload;
  } catch (error) {
    if (error instanceof TokenError) throw error;
    if (error instanceof jwt.TokenExpiredError) throw new TokenError("EXPIRED");
    throw new TokenError("INVALID");
  }
}

export function verifyAccessToken(token: string): AccessClaims {
  const payload = verify(token, accessSecret());
  if (payload.typ !== "access" || typeof payload.sub !== "string" || typeof payload.sid !== "string") {
    throw new TokenError("INVALID");
  }
  return payload as AccessClaims;
}

export function verifyRefreshToken(token: string, options: { ignoreExpiration?: boolean } = {}): RefreshClaims {
  const payload = verify(token, refreshSecret(), options.ignoreExpiration);
  if (
    payload.typ !== "refresh" ||
    typeof payload.sub !== "string" ||
    typeof payload.sid !== "string" ||
    typeof payload.jti !== "string"
  ) {
    throw new TokenError("INVALID");
  }
  return payload as RefreshClaims;
}
