import { Router, type NextFunction, type Request, type Response } from "express";

import { authMiddleware } from "../../middlewares/auth.middleware.js";
import { authorizePermission } from "../../middlewares/authorization.middleware.js";
import { PERMISSIONS } from "../authorization/authorization.permissions.js";
import { AuditController } from "./audit.controller.js";

const auditRoutes = Router();
const controller = new AuditController();

auditRoutes.use(authMiddleware);
auditRoutes.use(authorizePermission(PERMISSIONS.AUDIT_LOGS));

// Somente leitura: a trilha é gravada pelos próprios módulos, nunca por API.
auditRoutes.get("/", (req: Request, res: Response, next: NextFunction) => {
  controller.list(req, res).catch(next);
});

export { auditRoutes };
