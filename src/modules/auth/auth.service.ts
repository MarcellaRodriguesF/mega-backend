import bcrypt from "bcrypt";
import { randomUUID } from "node:crypto";

import { env } from "../../config/env.js";
import { prisma } from "../../database/prisma.js";
import { ApiError, RateLimitError } from "../../shared/http/api-error.js";
import { FixedWindowCounter } from "../../shared/security/rate-limiter.js";
import { AuthorizationRepository } from "../authorization/authorization.repository.js";
import { AuthRepository } from "./auth.repository.js";
import type { LoginInput } from "./auth.schemas.js";
import {
  TokenError,
  hashTokenId,
  newTokenId,
  signAccessToken,
  signRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
} from "./auth.tokens.js";

export interface ClientMeta {
  ip: string | null;
  userAgent: string | null;
}

export interface IssuedTokens {
  accessToken: string;
  /** Ausente quando a sessão só emitiu novo access token (requisição simultânea). */
  refreshToken: string | null;
  /** "Manter conectado": cookies persistentes (true) ou da sessão do navegador (false). */
  persistent: boolean;
}

/**
 * Hash usado quando o e-mail não existe: o bcrypt roda do mesmo jeito, para que
 * o tempo de resposta não revele se a conta existe.
 */
const DUMMY_PASSWORD_HASH = bcrypt.hashSync(randomUUID(), 10);

const invalidCredentials = () =>
  new ApiError("E-mail ou senha inválidos.", 401, "INVALID_CREDENTIALS");

/**
 * Conta inativa ou com perfil inativo. Só é informado depois de a senha
 * correta ser apresentada, então não serve para descobrir contas.
 */
const accountUnavailable = () =>
  new ApiError(
    "Acesso indisponível. Procure o administrador da plataforma.",
    403,
    "ACCOUNT_UNAVAILABLE",
  );

const sessionInvalid = (code = "REFRESH_TOKEN_INVALID") =>
  new ApiError("Sua sessão expirou. Entre novamente.", 401, code);

/**
 * Limite de tentativas de login. Só falhas contam: quem acerta a senha não é
 * prejudicado. Chaves por IP e por e-mail informado (exista ou não a conta).
 */
export const loginAttempts = {
  ip: new FixedWindowCounter(env.loginRateLimit.windowMs),
  account: new FixedWindowCounter(env.loginRateLimit.windowMs),
  clear() {
    this.ip.clear();
    this.account.clear();
  },
};

export class AuthService {
  private readonly authRepository = new AuthRepository();
  private authorizationRepository = new AuthorizationRepository();

  private assertLoginAllowed(ipKey: string, accountKey: string) {
    const ipBlocked = loginAttempts.ip.count(ipKey) >= env.loginRateLimit.maxFailuresPerIp;
    const accountBlocked = loginAttempts.account.count(accountKey) >= env.loginRateLimit.maxFailuresPerAccount;
    if (!ipBlocked && !accountBlocked) return;
    const retryAfterMs = Math.max(
      ipBlocked ? loginAttempts.ip.retryAfterMs(ipKey) : 0,
      accountBlocked ? loginAttempts.account.retryAfterMs(accountKey) : 0,
    );
    throw new RateLimitError(
      "Muitas tentativas de acesso. Aguarde alguns minutos e tente novamente.",
      "TOO_MANY_LOGIN_ATTEMPTS",
      Math.max(1, Math.ceil(retryAfterMs / 1000)),
    );
  }

  async login({ email, password, remember }: LoginInput, meta: ClientMeta) {
    const accountKey = email.trim().toLowerCase();
    const ipKey = meta.ip ?? "unknown";
    this.assertLoginAllowed(ipKey, accountKey);

    // Busca exata, como antes; minúsculas só na chave do limite de tentativas.
    const user = await this.authRepository.findByEmail(email.trim());
    const passwordIsValid = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_PASSWORD_HASH);

    if (!user || !passwordIsValid) {
      loginAttempts.ip.increment(ipKey);
      loginAttempts.account.increment(accountKey);
      throw invalidCredentials();
    }

    loginAttempts.account.reset(accountKey);

    if (user.status !== "ACTIVE" || user.accessProfile.status !== "ACTIVE") {
      throw accountUnavailable();
    }

    const tokenId = newTokenId();
    const session = await prisma.$transaction(async (tx) => {
      const created = await this.authRepository.createSession(
        {
          userId: user.id,
          currentTokenHash: hashTokenId(tokenId),
          expiresAt: new Date(Date.now() + env.jwtRefreshTtlMs),
          userAgent: meta.userAgent?.slice(0, 255) ?? null,
          ipAddress: meta.ip?.slice(0, 64) ?? null,
        },
        tx,
      );
      await this.authRepository.updateLastLogin(user.id, tx);
      return created;
    });

    return {
      accessToken: signAccessToken({ userId: user.id, sessionId: session.id, accessProfileId: user.accessProfileId }),
      refreshToken: signRefreshToken({ userId: user.id, sessionId: session.id, tokenId, persistent: remember }),
      persistent: remember,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        accessProfile: {
          id: user.accessProfile.id,
          name: user.accessProfile.name,
        },
      },
    };
  }

  /**
   * Renova a sessão. O refresh token é de uso único: cada uso devolve um novo
   * par e invalida o anterior. Apresentar de novo um token já substituído
   * (fora da curta tolerância para requisições simultâneas) é tratado como
   * roubo de token e revoga a sessão inteira.
   */
  async refresh(refreshToken: string | null): Promise<IssuedTokens> {
    if (!refreshToken) throw sessionInvalid("REFRESH_TOKEN_MISSING");

    let claims;
    try {
      claims = verifyRefreshToken(refreshToken);
    } catch (error) {
      throw sessionInvalid(error instanceof TokenError && error.reason === "EXPIRED" ? "REFRESH_TOKEN_EXPIRED" : "REFRESH_TOKEN_INVALID");
    }

    const session = await this.authRepository.findSession(claims.sid);
    if (!session || session.userId !== claims.sub) throw sessionInvalid();
    if (session.revokedAt) throw sessionInvalid("AUTH_SESSION_REVOKED");
    if (session.expiresAt.getTime() <= Date.now()) {
      await this.authRepository.revokeSession(session.id, "EXPIRED");
      throw sessionInvalid("REFRESH_TOKEN_EXPIRED");
    }
    if (session.user.status !== "ACTIVE" || session.user.accessProfile.status !== "ACTIVE") {
      await this.authRepository.revokeSession(session.id, "ACCOUNT_UNAVAILABLE");
      throw accountUnavailable();
    }

    const presentedHash = hashTokenId(claims.jti);
    const persistent = claims.pst !== false;
    const accessToken = () =>
      signAccessToken({ userId: session.userId, sessionId: session.id, accessProfileId: session.user.accessProfileId });

    if (presentedHash === session.currentTokenHash) {
      const nextTokenId = newTokenId();
      const rotated = await this.authRepository.rotateSession(
        session.id,
        presentedHash,
        hashTokenId(nextTokenId),
        new Date(Date.now() + env.jwtRefreshTtlMs),
      );
      if (rotated) {
        return {
          accessToken: accessToken(),
          refreshToken: signRefreshToken({ userId: session.userId, sessionId: session.id, tokenId: nextTokenId, persistent }),
          persistent,
        };
      }
      // Outra requisição rotacionou entre a leitura e a gravação: reavalia.
      return this.refreshAfterConcurrentRotation(session.id, presentedHash, accessToken, persistent);
    }

    return this.refreshAfterConcurrentRotation(session.id, presentedHash, accessToken, persistent);
  }

  private async refreshAfterConcurrentRotation(
    sessionId: string,
    presentedHash: string,
    accessToken: () => string,
    persistent: boolean,
  ): Promise<IssuedTokens> {
    const session = await this.authRepository.findSession(sessionId);
    const withinGrace =
      session &&
      !session.revokedAt &&
      session.previousTokenHash === presentedHash &&
      session.rotatedAt !== null &&
      Date.now() - session.rotatedAt.getTime() <= env.refreshReuseGraceMs;
    if (withinGrace) {
      // Aba/requisição simultânea do mesmo navegador: o cookie novo já foi
      // entregue pela outra resposta; aqui só renovamos o access token.
      await this.authRepository.touchSession(sessionId);
      return { accessToken: accessToken(), refreshToken: null, persistent };
    }
    await this.authRepository.revokeSession(sessionId, "REUSE_DETECTED");
    throw sessionInvalid("REFRESH_TOKEN_REUSED");
  }

  /**
   * Encerra a sessão identificada pelo refresh token (mesmo expirado) ou, na
   * falta dele, pelo access token. Tokens inválidos apenas limpam os cookies.
   */
  async logout(tokens: { refreshToken: string | null; accessToken: string | null }) {
    let sessionId: string | null = null;
    let userId: string | null = null;
    if (tokens.refreshToken) {
      try {
        const claims = verifyRefreshToken(tokens.refreshToken, { ignoreExpiration: true });
        sessionId = claims.sid;
        userId = claims.sub;
      } catch {
        // segue para o access token
      }
    }
    if (!sessionId && tokens.accessToken) {
      try {
        const claims = verifyAccessToken(tokens.accessToken);
        sessionId = claims.sid;
        userId = claims.sub;
      } catch {
        // nada a revogar
      }
    }
    if (!sessionId || !userId) return;
    const session = await this.authRepository.findSession(sessionId);
    if (session && session.userId === userId) {
      await this.authRepository.revokeSession(sessionId, "LOGOUT");
    }
  }

  async me(userId: string) {
    const user = await this.authRepository.findById(userId);

    if (!user) {
      throw new ApiError("Usuário não encontrado.", 404, "USER_NOT_FOUND");
    }

    if (user.status !== "ACTIVE") {
      throw new ApiError("Usuário inativo.", 403, "USER_INACTIVE");
    }

    const permissions =
      await this.authorizationRepository.findPermissionCodesByProfileId(
        user.accessProfileId,
      );

    return {
      id: user.id,
      name: user.name,
      email: user.email,
      accessProfile: {
        id: user.accessProfile.id,
        name: user.accessProfile.name,
      },
      permissions,
    };
  }
}
