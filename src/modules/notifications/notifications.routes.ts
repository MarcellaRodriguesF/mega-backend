import { Router } from "express";
import { authMiddleware } from "../../middlewares/auth.middleware.js";
import { NotificationsController } from "./notifications.controller.js";

const routes = Router();
const controller = new NotificationsController();

routes.use(authMiddleware);
routes.get("/", (req, res, next) => controller.list(req, res).catch(next));
routes.get("/unread-count", (req, res, next) => controller.unreadCount(req, res).catch(next));
routes.patch("/read-all", (req, res, next) => controller.markAllRead(req, res).catch(next));
routes.patch("/:id/read", (req, res, next) => controller.markRead(req, res).catch(next));

export { routes as notificationsRoutes };
