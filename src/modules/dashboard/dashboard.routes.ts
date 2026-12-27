import { Router } from "express";

import { authMiddleware } from "../../middlewares/auth.middleware.js";
import { authorizePermission } from "../../middlewares/authorization.middleware.js";
import { PERMISSIONS } from "../authorization/authorization.permissions.js";
import { DashboardController } from "./dashboard.controller.js";

const dashboardRoutes = Router();
const controller = new DashboardController();

// Somente leitura. Cada seção depende também da permissão do módulo (service).
dashboardRoutes.get(
  "/",
  authMiddleware,
  authorizePermission(PERMISSIONS.DASHBOARD),
  (req, res, next) => controller.load(req, res).catch(next),
);

dashboardRoutes.get(
  "/filter-options",
  authMiddleware,
  authorizePermission(PERMISSIONS.DASHBOARD),
  (req, res, next) => controller.filterOptions(req, res).catch(next),
);

export { dashboardRoutes };
