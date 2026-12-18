import { ApiError } from "../../shared/http/api-error.js";
import { repairMojibake } from "./notification-text.js";
import { NotificationsRepository, type NotificationReadFilter } from "./notifications.repository.js";

interface StoredNotification {
  id: string;
  userId: string;
  type: string;
  title: string;
  message: string;
  entityType: string;
  entityId: string;
  readAt: Date | null;
  createdAt: Date;
}

/** Contrato da notificação para o frontend (textos antigos com mojibake são reparados na leitura). */
function present(notification: StoredNotification) {
  return {
    id: notification.id,
    type: notification.type,
    title: repairMojibake(notification.title),
    message: repairMojibake(notification.message),
    entityType: notification.entityType,
    entityId: notification.entityId,
    read: notification.readAt !== null,
    readAt: notification.readAt,
    createdAt: notification.createdAt,
  };
}

/** Notificações pertencem ao destinatário: toda consulta e alteração é filtrada por ele. */
export class NotificationsService {
  private readonly repository = new NotificationsRepository();

  async list(userId: string, query: { page: number; pageSize: number; status: NotificationReadFilter }) {
    const result = await this.repository.findPage(userId, query.status, query.page, query.pageSize);
    return {
      items: result.items.map(present),
      page: query.page,
      pageSize: query.pageSize,
      total: result.total,
      totalPages: result.total === 0 ? 0 : Math.ceil(result.total / query.pageSize),
      unreadCount: result.unread,
    };
  }

  unreadCount(userId: string) {
    return this.repository.countUnread(userId);
  }

  async markRead(id: string, userId: string) {
    const current = await this.repository.findById(id, userId);
    if (!current) throw new ApiError("Notificação não encontrada.", 404, "NOTIFICATION_NOT_FOUND");
    if (!current.readAt) await this.repository.markRead(id, userId, new Date());
    const updated = await this.repository.findById(id, userId);
    return updated ? present(updated) : null;
  }

  async markAllRead(userId: string) {
    const result = await this.repository.markAllRead(userId, new Date());
    return { updated: result.count };
  }
}
