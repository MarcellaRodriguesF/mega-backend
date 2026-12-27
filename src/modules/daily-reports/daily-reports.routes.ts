import { Router, type NextFunction, type Request, type Response } from "express";

import { authMiddleware } from "../../middlewares/auth.middleware.js";
import { authorizePermission } from "../../middlewares/authorization.middleware.js";
import { uploadSingleFile } from "../../middlewares/upload.middleware.js";
import { PERMISSIONS } from "../authorization/authorization.permissions.js";
import { DailyReportsController } from "./daily-reports.controller.js";

/**
 * Diário de Obra. A permissão de rota é a condição mínima; o service decide a
 * ação pelo estado do diário, pela obra e pelo autor (ex.: excluir rascunho,
 * remover foto de outro usuário, ajustar evolução manualmente).
 */
const dailyReportsRoutes = Router();
const controller = new DailyReportsController();
const run = (handler: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => {
  handler(req, res).catch(next);
};

const ACCESS = authorizePermission(PERMISSIONS.DAILY_REPORTS);
const EDIT = authorizePermission(PERMISSIONS.DAILY_REPORTS_EDIT);

dailyReportsRoutes.use(authMiddleware);

// Catálogos (cadastros existentes da MEGA).
dailyReportsRoutes.get("/catalog/implementations", ACCESS, run(controller.catalogImplementations));
dailyReportsRoutes.get("/catalog/companies", ACCESS, run(controller.catalogCompanies));
dailyReportsRoutes.get("/catalog/previous-labor", EDIT, run(controller.previousLabor));
dailyReportsRoutes.get("/catalog/weather-conditions", ACCESS, run(controller.weatherConditions));
dailyReportsRoutes.post("/catalog/weather-conditions", authorizePermission(PERMISSIONS.DAILY_REPORTS_MANAGE), run(controller.createWeatherCondition));
dailyReportsRoutes.patch("/catalog/weather-conditions/:id", authorizePermission(PERMISSIONS.DAILY_REPORTS_MANAGE), run(controller.updateWeatherCondition));
dailyReportsRoutes.get("/catalog/labor", EDIT, run(controller.laborSuggestions));
dailyReportsRoutes.get("/catalog/planned-activities", ACCESS, run(controller.plannedActivities));
dailyReportsRoutes.get("/activity-executions", ACCESS, run(controller.activityExecutions));

// Relatórios PDF.
dailyReportsRoutes.get("/export/pdf", ACCESS, run(controller.exportPdf));

dailyReportsRoutes.get("/", ACCESS, run(controller.list));
dailyReportsRoutes.post("/", EDIT, run(controller.create));
dailyReportsRoutes.get("/:id", ACCESS, run(controller.findById));
dailyReportsRoutes.put("/:id/content", EDIT, run(controller.saveContent));
dailyReportsRoutes.delete("/:id", EDIT, run(controller.delete));
dailyReportsRoutes.get("/:id/pdf", ACCESS, run(controller.reportPdf));
dailyReportsRoutes.get("/:id/history", ACCESS, run(controller.history));
dailyReportsRoutes.get("/:id/revisions", ACCESS, run(controller.revisions));

// Fluxo de aprovação.
dailyReportsRoutes.post("/:id/submit", EDIT, run(controller.submit));
dailyReportsRoutes.post("/:id/approve", authorizePermission(PERMISSIONS.DAILY_REPORTS_APPROVE), run(controller.approve));
dailyReportsRoutes.post("/:id/reject", authorizePermission(PERMISSIONS.DAILY_REPORTS_APPROVE), run(controller.reject));
dailyReportsRoutes.post("/:id/rectify", authorizePermission(PERMISSIONS.DAILY_REPORTS_RECTIFY), run(controller.rectify));

// Fotografias.
dailyReportsRoutes.post("/:id/photos", EDIT, uploadSingleFile, run(controller.addPhoto));
dailyReportsRoutes.patch("/:id/photos/:photoId", EDIT, run(controller.updatePhoto));
dailyReportsRoutes.delete("/:id/photos/:photoId", EDIT, run(controller.deletePhoto));
dailyReportsRoutes.get("/:id/photos/:photoId/file", ACCESS, run(controller.photoFile));

export { dailyReportsRoutes };
