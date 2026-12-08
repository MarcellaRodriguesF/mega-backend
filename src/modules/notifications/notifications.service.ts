import { ApiError } from "../../shared/http/api-error.js";
import { NotificationsRepository } from "./notifications.repository.js";

export class NotificationsService {
  private readonly repository = new NotificationsRepository();

  list(userId: string) {
    return this.repository.findAllForUser(userId);
  }

  unreadCount(userId: string) {
    return this.repository.countUnread(userId);
  }

  async markRead(id: string, userId: string) {
    const current = await this.repository.findById(id, userId);
    if (!current) throw new ApiError("Notificação não encontrada.", 404, "NOTIFICATION_NOT_FOUND");
    if (!current.readAt) await this.repository.markRead(id, userId, new Date());
    return this.repository.findById(id, userId);
  }

  markAllRead(userId: string) {
    return this.repository.markAllRead(userId, new Date());
  }
}
