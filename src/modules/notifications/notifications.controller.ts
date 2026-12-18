import type { Request, Response } from "express";
import { z } from "zod";

import { ApiError } from "../../shared/http/api-error.js";
import { successResponse } from "../../shared/http/api-response.js";
import { NotificationsService } from "./notifications.service.js";

function userId(req: Request) {
  if (!req.user?.id) throw new ApiError("Usuário não autenticado.", 401, "AUTH_TOKEN_MISSING");
  return req.user.id;
}

export const listNotificationsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(["all", "unread", "read"]).default("all"),
});

export class NotificationsController {
  private readonly service = new NotificationsService();

  list = async (req: Request, res: Response) =>
    successResponse(
      res,
      await this.service.list(userId(req), listNotificationsQuerySchema.parse(req.query)),
      "Notificações listadas com sucesso.",
    );

  unreadCount = async (req: Request, res: Response) =>
    successResponse(res, { count: await this.service.unreadCount(userId(req)) }, "Contagem de não lidas consultada com sucesso.");

  markRead = async (req: Request, res: Response) => {
    const id = req.params.id;
    if (!id || Array.isArray(id)) throw new ApiError("ID da notificação inválido.", 400, "BAD_REQUEST");
    return successResponse(res, await this.service.markRead(id, userId(req)), "Notificação marcada como lida.");
  };

  markAllRead = async (req: Request, res: Response) => {
    return successResponse(res, await this.service.markAllRead(userId(req)), "Notificações marcadas como lidas.");
  };
}
