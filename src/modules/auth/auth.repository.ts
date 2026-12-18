import type { Prisma } from "../../generated/prisma/client.js";

import { prisma } from "../../database/prisma.js";

type Db = Prisma.TransactionClient | typeof prisma;

export type SessionRevokeReason =
  | "LOGOUT"
  | "REUSE_DETECTED"
  | "EXPIRED"
  | "USER_DEACTIVATED"
  | "PASSWORD_CHANGED"
  | "ACCOUNT_UNAVAILABLE";

export class AuthRepository {
  findByEmail(email: string) {
    return prisma.user.findUnique({
      where: { email },
      include: {
        accessProfile: true,
      },
    });
  }

  findById(id: string) {
    return prisma.user.findUnique({
      where: { id },
      include: {
        accessProfile: true,
      },
    });
  }

  updateLastLogin(userId: string, db: Db = prisma) {
    return db.user.update({
      where: { id: userId },
      data: {
        lastLoginAt: new Date(),
      },
      select: { id: true },
    });
  }

  /** Sessão com o usuário e o perfil atuais: base de toda requisição autenticada. */
  findSessionForAuth(sessionId: string) {
    return prisma.authSession.findUnique({
      where: { id: sessionId },
      select: {
        id: true,
        userId: true,
        expiresAt: true,
        revokedAt: true,
        user: {
          select: {
            id: true,
            status: true,
            accessProfileId: true,
            accessProfile: { select: { status: true } },
          },
        },
      },
    });
  }

  findSession(sessionId: string, db: Db = prisma) {
    return db.authSession.findUnique({
      where: { id: sessionId },
      include: {
        user: { select: { id: true, status: true, accessProfileId: true, accessProfile: { select: { status: true } } } },
      },
    });
  }

  createSession(
    data: { userId: string; currentTokenHash: string; expiresAt: Date; userAgent: string | null; ipAddress: string | null },
    db: Db = prisma,
  ) {
    return db.authSession.create({ data, select: { id: true } });
  }

  /**
   * Rotação condicional: só troca o identificador se o apresentado ainda for o
   * atual e a sessão estiver ativa. Retorna 0 quando outra requisição já rotacionou.
   */
  async rotateSession(
    sessionId: string,
    presentedHash: string,
    nextHash: string,
    expiresAt: Date,
    db: Db = prisma,
  ) {
    const now = new Date();
    const result = await db.authSession.updateMany({
      where: { id: sessionId, currentTokenHash: presentedHash, revokedAt: null, expiresAt: { gt: now } },
      data: {
        previousTokenHash: presentedHash,
        currentTokenHash: nextHash,
        rotatedAt: now,
        lastUsedAt: now,
        expiresAt,
      },
    });
    return result.count;
  }

  touchSession(sessionId: string, db: Db = prisma) {
    return db.authSession.updateMany({ where: { id: sessionId }, data: { lastUsedAt: new Date() } });
  }

  revokeSession(sessionId: string, reason: SessionRevokeReason, db: Db = prisma) {
    return db.authSession.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: reason },
    });
  }

  revokeUserSessions(userId: string, reason: SessionRevokeReason, db: Db = prisma, exceptSessionId?: string) {
    return db.authSession.updateMany({
      where: { userId, revokedAt: null, ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}) },
      data: { revokedAt: new Date(), revokedReason: reason },
    });
  }
}
