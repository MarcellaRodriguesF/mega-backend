import type { Prisma } from "../../generated/prisma/client.js";

import { prisma } from "../../database/prisma.js";

export type NotificationReadFilter = "all" | "unread" | "read";

function whereFor(userId: string, filter: NotificationReadFilter): Prisma.NotificationWhereInput {
  if (filter === "unread") return { userId, readAt: null };
  if (filter === "read") return { userId, readAt: { not: null } };
  return { userId };
}

export class NotificationsRepository {
  /** Página de notificações do usuário (ordem estável: mais recente primeiro, id como desempate). */
  async findPage(userId: string, filter: NotificationReadFilter, page: number, pageSize: number) {
    const where = whereFor(userId, filter);
    const [total, unread, items] = await prisma.$transaction([
      prisma.notification.count({ where }),
      prisma.notification.count({ where: { userId, readAt: null } }),
      prisma.notification.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return { total, unread, items };
  }

  countUnread(userId: string) {
    return prisma.notification.count({ where: { userId, readAt: null } });
  }

  markRead(id: string, userId: string, readAt: Date) {
    return prisma.notification.updateMany({
      where: { id, userId, readAt: null },
      data: { readAt },
    });
  }

  markAllRead(userId: string, readAt: Date) {
    return prisma.notification.updateMany({ where: { userId, readAt: null }, data: { readAt } });
  }

  findById(id: string, userId: string) {
    return prisma.notification.findFirst({ where: { id, userId } });
  }
}
