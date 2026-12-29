import type { Prisma } from "../../generated/prisma/client.js";
import type { prisma } from "../../database/prisma.js";
import type { AuditChanges } from "./audit.diff.js";
import { AuditRepository, type AuditLogFilters } from "./audit.repository.js";

type Db = Prisma.TransactionClient | typeof prisma;

/** Quem executou a ação, extraído da requisição autenticada. */
export interface AuditActor {
  id: string | null;
  ip?: string | null;
}

export const AUDIT_ENTITIES = {
  USER: "USER",
  ACCESS_PROFILE: "ACCESS_PROFILE",
  COMPANY: "COMPANY",
  UNIT: "UNIT",
  PROVIDER: "PROVIDER",
  UNIT_CONNECTIVITY: "UNIT_CONNECTIVITY",
  PROFESSIONAL_FUNCTION: "PROFESSIONAL_FUNCTION",
} as const;
export type AuditEntity = (typeof AUDIT_ENTITIES)[keyof typeof AUDIT_ENTITIES];

export const AUDIT_ACTIONS = {
  USER_CREATED: "USER_CREATED",
  USER_DATA_UPDATED: "USER_DATA_UPDATED",
  USER_PROFILE_CHANGED: "USER_PROFILE_CHANGED",
  USER_STATUS_CHANGED: "USER_STATUS_CHANGED",
  USER_PASSWORD_CHANGED: "USER_PASSWORD_CHANGED",
  USER_PASSWORD_RESET: "USER_PASSWORD_RESET",
  ACCESS_PROFILE_CREATED: "ACCESS_PROFILE_CREATED",
  ACCESS_PROFILE_UPDATED: "ACCESS_PROFILE_UPDATED",
  ACCESS_PROFILE_PERMISSIONS_CHANGED: "ACCESS_PROFILE_PERMISSIONS_CHANGED",
  ACCESS_PROFILE_STATUS_CHANGED: "ACCESS_PROFILE_STATUS_CHANGED",
  COMPANY_CREATED: "COMPANY_CREATED",
  COMPANY_UPDATED: "COMPANY_UPDATED",
  COMPANY_DELETED: "COMPANY_DELETED",
  UNIT_CREATED: "UNIT_CREATED",
  UNIT_UPDATED: "UNIT_UPDATED",
  UNIT_DELETED: "UNIT_DELETED",
  PROVIDER_CREATED: "PROVIDER_CREATED",
  PROVIDER_UPDATED: "PROVIDER_UPDATED",
  PROVIDER_DELETED: "PROVIDER_DELETED",
  UNIT_CONNECTIVITY_CREATED: "UNIT_CONNECTIVITY_CREATED",
  UNIT_CONNECTIVITY_UPDATED: "UNIT_CONNECTIVITY_UPDATED",
  UNIT_CONNECTIVITY_DELETED: "UNIT_CONNECTIVITY_DELETED",
  PROFESSIONAL_FUNCTION_CREATED: "PROFESSIONAL_FUNCTION_CREATED",
  PROFESSIONAL_FUNCTION_UPDATED: "PROFESSIONAL_FUNCTION_UPDATED",
  PROFESSIONAL_FUNCTION_DELETED: "PROFESSIONAL_FUNCTION_DELETED",
  USER_PROFESSIONAL_FUNCTION_CHANGED: "USER_PROFESSIONAL_FUNCTION_CHANGED",
} as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[keyof typeof AUDIT_ACTIONS];

export interface AuditEntry {
  action: AuditAction;
  entityType: AuditEntity;
  entityId: string;
  /** Campos alterados; null registra a ação sem detalhes (ex.: troca de senha). */
  changes: AuditChanges | Record<string, Prisma.InputJsonValue> | null;
}

const repository = new AuditRepository();

/**
 * Grava registros de auditoria no MESMO cliente/transação da alteração, para
 * que a ação e seu registro sejam confirmados ou desfeitos juntos.
 */
export async function recordAudit(db: Db, actor: AuditActor, entries: AuditEntry | AuditEntry[]) {
  const list = Array.isArray(entries) ? entries : [entries];
  await repository.createMany(
    db,
    list.map((entry) => ({
      actorUserId: actor.id,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      changes: entry.changes as Prisma.InputJsonValue | null,
      ipAddress: actor.ip?.slice(0, 64) ?? null,
    })),
  );
}

export class AuditService {
  async list(filters: AuditLogFilters) {
    const { total, items } = await repository.list(filters);
    return {
      items,
      page: filters.page,
      pageSize: filters.pageSize,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / filters.pageSize),
    };
  }
}
