import { Router } from "express";

import { authMiddleware } from "../../middlewares/auth.middleware.js";
import { authorizePermission } from "../../middlewares/authorization.middleware.js";
import { PERMISSIONS } from "../authorization/authorization.permissions.js";
import { ReportsController } from "./reports.controller.js";

const reportsRoutes = Router();
const controller = new ReportsController();
const guard = [authMiddleware, authorizePermission(PERMISSIONS.REPORTS)];

// Somente leitura. Cada relatório exige também a permissão do(s) módulo(s) de origem (service).
reportsRoutes.get("/", ...guard, (req, res, next) => controller.catalog(req, res).catch(next));
reportsRoutes.get("/filter-options", ...guard, (req, res, next) => controller.filterOptions(req, res).catch(next));
reportsRoutes.get("/:key/export.pdf", ...guard, (req, res, next) => controller.exportPdf(req, res).catch(next));
reportsRoutes.get("/:key/export.xlsx", ...guard, (req, res, next) => controller.exportXlsx(req, res).catch(next));
reportsRoutes.get("/:key", ...guard, (req, res, next) => controller.run(req, res).catch(next));

export { reportsRoutes };
