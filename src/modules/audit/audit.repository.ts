import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../database/prisma.js";

type Db = Prisma.TransactionClient | typeof prisma;

export interface AuditLogInsert {
  actorUserId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  changes: Prisma.InputJsonValue | null;
  ipAddress: string | null;
}

export interface AuditLogFilters {
  entityType?: string;
  entityId?: string;
  actorUserId?: string;
  action?: string;
  from?: Date;
  to?: Date;
  page: number;
  pageSize: number;
}

export class AuditRepository {
  async createMany(db: Db, entries: AuditLogInsert[]) {
    if (!entries.length) return;
    await db.auditLog.createMany({
      data: entries.map((entry) => ({
        actorUserId: entry.actorUserId,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId,
        ipAddress: entry.ipAddress,
        ...(entry.changes !== null && { changes: entry.changes }),
      })),
    });
  }

  async list(filters: AuditLogFilters) {
    const where: Prisma.AuditLogWhereInput = {
      ...(filters.entityType && { entityType: filters.entityType }),
      ...(filters.entityId && { entityId: filters.entityId }),
      ...(filters.actorUserId && { actorUserId: filters.actorUserId }),
      ...(filters.action && { action: filters.action }),
      ...((filters.from || filters.to) && {
        createdAt: { ...(filters.from && { gte: filters.from }), ...(filters.to && { lte: filters.to }) },
      }),
    };
    const [total, items] = await Promise.all([
      prisma.auditLog.count({ where }),
      prisma.auditLog.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (filters.page - 1) * filters.pageSize,
        take: filters.pageSize,
        select: {
          id: true,
          action: true,
          entityType: true,
          entityId: true,
          changes: true,
          ipAddress: true,
          createdAt: true,
          actor: { select: { id: true, name: true, email: true } },
        },
      }),
    ]);
    return { total, items };
  }
}
