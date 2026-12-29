import bcrypt from "bcrypt";

import { env } from "../../config/env.js";
import { prisma } from "../../database/prisma.js";
import { emailMode, sendEmail } from "../../shared/email/email.service.js";
import { passwordChangedEmail, passwordResetEmail } from "../../shared/email/templates/password-reset.js";
import { ApiError, RateLimitError } from "../../shared/http/api-error.js";
import { FixedWindowCounter } from "../../shared/security/rate-limiter.js";
import { AUDIT_ACTIONS, AUDIT_ENTITIES, recordAudit } from "../audit/audit.service.js";
import { AuthRepository } from "./auth.repository.js";
import { loginAttempts, type ClientMeta } from "./auth.service.js";
import { hashTokenId, newTokenId } from "./auth.tokens.js";

/**
 * Recuperação de senha.
 *
 * - Token aleatório de 256 bits (base64url); o banco guarda só o SHA-256.
 * - Validade curta (PASSWORD_RESET_TTL_MINUTES), uso único; uma nova
 *   solicitação invalida os links anteriores do mesmo usuário.
 * - Resposta da solicitação é sempre a mesma (exista ou não a conta) e o envio
 *   do e-mail acontece fora da resposta, para o tempo não revelar a conta.
 * - Limites: por IP (resposta 429) e por conta (silencioso, evita "bombardeio"
 *   de e-mails sem revelar se a conta existe).
 * - Redefinir encerra todas as sessões abertas do usuário (PASSWORD_CHANGED).
 * - Tokens e links nunca vão para os logs.
 */
export const passwordResetLimits = {
  ip: new FixedWindowCounter(env.passwordReset.windowMs),
  account: new FixedWindowCounter(env.passwordReset.windowMs),
  /** Tentativas de verificação/redefinição por IP (proteção extra contra força bruta). */
  attempts: new FixedWindowCounter(env.passwordReset.windowMs),
  clear() {
    this.ip.clear();
    this.account.clear();
    this.attempts.clear();
  },
};

const MAX_ATTEMPTS_PER_IP = 30;
const BCRYPT_COST = 10; // mesmo custo do cadastro de usuários

const invalidToken = () =>
  new ApiError("Este link de redefinição é inválido ou já foi usado. Solicite um novo.", 400, "PASSWORD_RESET_TOKEN_INVALID");
const expiredToken = () =>
  new ApiError("Este link de redefinição expirou. Solicite um novo.", 400, "PASSWORD_RESET_TOKEN_EXPIRED");

function rateLimited(counter: FixedWindowCounter, key: string, message: string, code: string) {
  return new RateLimitError(message, code, Math.max(1, Math.ceil(counter.retryAfterMs(key) / 1000)));
}

export class PasswordResetService {
  private readonly authRepository = new AuthRepository();

  /**
   * Solicita a recuperação. Sempre retorna sem informar se a conta existe.
   * Devolve a promessa do envio apenas para os testes aguardarem.
   */
  async request(email: string, meta: ClientMeta): Promise<{ delivery: Promise<void> }> {
    // Sem serviço de e-mail (produção sem SMTP): indisponível para qualquer e-mail.
    if (emailMode() === "disabled") {
      throw new ApiError("A recuperação de senha está indisponível no momento. Procure o administrador da MEGA.", 503, "EMAIL_NOT_CONFIGURED");
    }
    const ipKey = meta.ip ?? "unknown";
    if (passwordResetLimits.ip.count(ipKey) >= env.passwordReset.maxPerIp) {
      throw rateLimited(passwordResetLimits.ip, ipKey, "Muitas solicitações. Aguarde alguns minutos e tente novamente.", "TOO_MANY_PASSWORD_RESET_REQUESTS");
    }
    passwordResetLimits.ip.increment(ipKey);

    const accountKey = email.trim().toLowerCase();
    const overAccountLimit = passwordResetLimits.account.count(accountKey) >= env.passwordReset.maxPerAccount;
    passwordResetLimits.account.increment(accountKey);

    const user = await prisma.user.findFirst({
      where: { email: { equals: email.trim(), mode: "insensitive" } },
      select: { id: true, name: true, email: true, status: true, accessProfile: { select: { status: true } } },
    });
    const eligible = user && user.status === "ACTIVE" && user.accessProfile.status === "ACTIVE";
    if (!eligible || overAccountLimit) return { delivery: Promise.resolve() };

    const token = newTokenId();
    await prisma.$transaction(async (tx) => {
      // Links anteriores deixam de valer: só o mais recente funciona.
      await tx.passwordResetToken.updateMany({
        where: { userId: user.id, usedAt: null, invalidatedAt: null },
        data: { invalidatedAt: new Date() },
      });
      await tx.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash: hashTokenId(token),
          expiresAt: new Date(Date.now() + env.passwordReset.ttlMs),
          requestedIp: meta.ip?.slice(0, 64) ?? null,
        },
      });
    });

    const resetUrl = `${env.appUrl ?? "http://localhost:3001"}/reset-password?token=${encodeURIComponent(token)}`;
    // Fora da resposta: o tempo de resposta não depende do envio.
    const delivery = sendEmail(
      passwordResetEmail({ to: user.email, name: user.name, resetUrl, validMinutes: Math.round(env.passwordReset.ttlMs / 60_000) }),
    )
      .then(() => undefined)
      .catch(() => {
        console.error("[auth] falha ao enviar o e-mail de redefinição de senha.");
      });
    return { delivery };
  }

  private assertAttemptsAllowed(meta: ClientMeta) {
    const ipKey = meta.ip ?? "unknown";
    if (passwordResetLimits.attempts.count(ipKey) >= MAX_ATTEMPTS_PER_IP) {
      throw rateLimited(passwordResetLimits.attempts, ipKey, "Muitas tentativas. Aguarde alguns minutos e tente novamente.", "TOO_MANY_PASSWORD_RESET_ATTEMPTS");
    }
    passwordResetLimits.attempts.increment(ipKey);
  }

  private async findUsable(token: string) {
    const record = await prisma.passwordResetToken.findUnique({
      where: { tokenHash: hashTokenId(token) },
      include: { user: { select: { id: true, name: true, email: true, status: true, accessProfile: { select: { status: true } } } } },
    });
    if (!record || record.usedAt || record.invalidatedAt) throw invalidToken();
    if (record.expiresAt.getTime() <= Date.now()) throw expiredToken();
    if (record.user.status !== "ACTIVE" || record.user.accessProfile.status !== "ACTIVE") throw invalidToken();
    return record;
  }

  /** Confere o link antes de mostrar o formulário (não consome o token). */
  async verify(token: string, meta: ClientMeta) {
    this.assertAttemptsAllowed(meta);
    const record = await this.findUsable(token);
    return { expiresAt: record.expiresAt.toISOString() };
  }

  async reset(token: string, password: string, meta: ClientMeta): Promise<{ notice: Promise<void> }> {
    this.assertAttemptsAllowed(meta);
    const record = await this.findUsable(token);
    const passwordHash = await bcrypt.hash(password, BCRYPT_COST);

    await prisma.$transaction(async (tx) => {
      // Consome o token de forma atômica: duas redefinições simultâneas não passam.
      const consumed = await tx.passwordResetToken.updateMany({
        where: { id: record.id, usedAt: null, invalidatedAt: null, expiresAt: { gt: new Date() } },
        data: { usedAt: new Date() },
      });
      if (consumed.count !== 1) throw invalidToken();
      await tx.user.update({ where: { id: record.userId }, data: { passwordHash } });
      await tx.passwordResetToken.updateMany({
        where: { userId: record.userId, usedAt: null, invalidatedAt: null },
        data: { invalidatedAt: new Date() },
      });
      await this.authRepository.revokeUserSessions(record.userId, "PASSWORD_CHANGED", tx);
      // O próprio titular redefiniu pelo link enviado ao e-mail; nunca se grava senha ou token.
      await recordAudit(tx, { id: record.userId, ip: meta.ip }, {
        action: AUDIT_ACTIONS.USER_PASSWORD_RESET,
        entityType: AUDIT_ENTITIES.USER,
        entityId: record.userId,
        changes: { method: "EMAIL_LINK" },
      });
    });

    // A conta volta a poder tentar o login normalmente com a nova senha.
    loginAttempts.account.reset(record.user.email.trim().toLowerCase());

    const notice = sendEmail(passwordChangedEmail({ to: record.user.email, name: record.user.name, loginUrl: `${env.appUrl ?? "http://localhost:3001"}/login` }))
      .then(() => undefined)
      .catch(() => console.error("[auth] falha ao enviar o aviso de senha alterada."));
    return { notice };
  }
}
