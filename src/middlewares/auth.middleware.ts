import type { NextFunction, Request, Response } from "express";

import { AuthRepository } from "../modules/auth/auth.repository.js";
import { TokenError, verifyAccessToken } from "../modules/auth/auth.tokens.js";
import { ApiError } from "../shared/http/api-error.js";
import { ACCESS_COOKIE, readCookie } from "../shared/security/cookies.js";

const authRepository = new AuthRepository();

function getTokenFromRequest(req: Request): string | null {
  const cookieToken = readCookie(req, ACCESS_COOKIE);
  if (cookieToken) return cookieToken;

  const authorization = req.headers.authorization;

  if (authorization) {
    const [scheme, token] = authorization.split(" ");

    if (scheme === "Bearer" && token) {
      return token;
    }
  }

  return null;
}

/**
 * Autenticação de toda rota protegida:
 * 1. access token válido (assinatura, expiração, tipo "access", algoritmo fixo);
 * 2. sessão existente, do mesmo usuário, não revogada e não expirada;
 * 3. usuário e perfil ativos AGORA (desativar alguém corta o acesso na hora).
 * O perfil usado nas permissões é o do banco, nunca a claim do token.
 *
 * Códigos: AUTH_TOKEN_MISSING / AUTH_TOKEN_EXPIRED permitem ao frontend tentar
 * renovar a sessão; os demais encerram a sessão.
 */
export async function authMiddleware(
  req: Request,
  _res: Response,
  next: NextFunction,
) {
  try {
    const token = getTokenFromRequest(req);

    if (!token) {
      throw new ApiError(
        "Token de autenticação não informado.",
        401,
        "AUTH_TOKEN_MISSING",
      );
    }

    let claims;
    try {
      claims = verifyAccessToken(token);
    } catch (error) {
      if (error instanceof TokenError && error.reason === "EXPIRED") {
        throw new ApiError("Sessão expirada.", 401, "AUTH_TOKEN_EXPIRED");
      }
      throw new ApiError(
        "Token de autenticação inválido ou expirado.",
        401,
        "AUTH_TOKEN_INVALID",
      );
    }

    const session = await authRepository.findSessionForAuth(claims.sid);

    if (
      !session ||
      session.userId !== claims.sub ||
      session.revokedAt ||
      session.expiresAt.getTime() <= Date.now()
    ) {
      throw new ApiError(
        "Sessão encerrada. Entre novamente.",
        401,
        "AUTH_SESSION_REVOKED",
      );
    }

    if (session.user.status !== "ACTIVE") {
      throw new ApiError(
        "Usuário não encontrado ou inativo.",
        401,
        "USER_INACTIVE",
      );
    }

    if (session.user.accessProfile.status !== "ACTIVE") {
      throw new ApiError(
        "Perfil de acesso inativo.",
        403,
        "ACCESS_PROFILE_INACTIVE",
      );
    }

    req.user = {
      id: session.user.id,
      accessProfileId: session.user.accessProfileId,
      sessionId: session.id,
    };

    return next();
  } catch (error) {
    return next(error);
  }
}
