import { prisma } from "../../database/prisma.js";

export class NotificationsRepository {
  findAllForUser(userId: string) {
    return prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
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
