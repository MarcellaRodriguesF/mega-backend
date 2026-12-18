import { Router } from "express";

import { authMiddleware } from "../../middlewares/auth.middleware.js";
import { authorizeAnyPermission, authorizePermission } from "../../middlewares/authorization.middleware.js";
import { PERMISSIONS } from "../authorization/authorization.permissions.js";
import { ImplementationsController } from "./implementations.controller.js";
import { uploadSingleFile } from "../../middlewares/upload.middleware.js";
import { ImplementationDocumentsController } from "./implementation-documents.controller.js";
import { ScheduleImportController } from "../activities/schedule-import.controller.js";

const implementationsRoutes = Router();
const controller = new ImplementationsController();
const documentsController = new ImplementationDocumentsController();
const scheduleImportController = new ScheduleImportController();

implementationsRoutes.use(authMiddleware);

implementationsRoutes.get(
  "/catalog/templates",
  authorizePermission(PERMISSIONS.IMPLEMENTATIONS),
  (req, res, next) => controller.listPublishedTemplates(req, res).catch(next),
);

implementationsRoutes.get(
  "/catalog/templates/:id",
  authorizePermission(PERMISSIONS.IMPLEMENTATIONS),
  (req, res, next) => controller.previewTemplate(req, res).catch(next),
);

implementationsRoutes.get(
  "/catalog/units",
  authorizePermission(PERMISSIONS.IMPLEMENTATIONS),
  (req, res, next) => controller.listUnits(req, res).catch(next),
);

implementationsRoutes.get(
  "/catalog/companies",
  authorizePermission(PERMISSIONS.IMPLEMENTATIONS),
  (req, res, next) => controller.listCompanies(req, res).catch(next),
);

implementationsRoutes.get(
  "/catalog/responsibles",
  authorizePermission(PERMISSIONS.IMPLEMENTATIONS),
  (req, res, next) => controller.listResponsiblesInUse(req, res).catch(next),
);

implementationsRoutes.get(
  "/catalog/responsible-users",
  authorizePermission(PERMISSIONS.IMPLEMENTATIONS_ASSIGN_RESPONSIBLE),
  (req, res, next) => controller.listResponsibleCandidates(req, res).catch(next),
);

implementationsRoutes.post(
  "/",
  authorizePermission(PERMISSIONS.IMPLEMENTATIONS_CREATE),
  (req, res, next) => controller.create(req, res).catch(next),
);

implementationsRoutes.get(
  "/",
  authorizePermission(PERMISSIONS.IMPLEMENTATIONS),
  (req, res, next) => controller.findAll(req, res).catch(next),
);

implementationsRoutes.get(
  "/dashboard",
  authorizePermission(PERMISSIONS.IMPLEMENTATIONS),
  (req, res, next) => controller.dashboard(req, res).catch(next),
);

implementationsRoutes.post(
  "/:id/cancel",
  authorizePermission(PERMISSIONS.IMPLEMENTATIONS_CANCEL),
  (req, res, next) => controller.cancel(req, res).catch(next),
);

implementationsRoutes.post(
  "/:id/complete",
  authorizePermission(PERMISSIONS.IMPLEMENTATIONS_COMPLETE),
  (req, res, next) => controller.complete(req, res).catch(next),
);

implementationsRoutes.patch(
  "/:id/forecast",
  authorizePermission(PERMISSIONS.IMPLEMENTATIONS_UPDATE),
  (req, res, next) => controller.updateForecast(req, res).catch(next),
);

implementationsRoutes.put(
  "/:id/responsible",
  authorizePermission(PERMISSIONS.IMPLEMENTATIONS_ASSIGN_RESPONSIBLE),
  (req, res, next) => controller.assignResponsible(req, res).catch(next),
);

implementationsRoutes.post(
  "/:id/receive",
  authorizeAnyPermission([PERMISSIONS.IMPLEMENTATIONS_RECEIVE, PERMISSIONS.IMPLEMENTATIONS_RECEIVE_OVERRIDE]),
  (req, res, next) => controller.confirmReceipt(req, res).catch(next),
);

implementationsRoutes.put(
  "/:id/stages/reorder",
  authorizePermission(PERMISSIONS.IMPLEMENTATIONS_MANAGE_STAGES),
  (req, res, next) => controller.reorderStages(req, res).catch(next),
);

implementationsRoutes.post(
  "/:id/stages",
  authorizePermission(PERMISSIONS.IMPLEMENTATIONS_MANAGE_STAGES),
  (req, res, next) => controller.createStage(req, res).catch(next),
);

implementationsRoutes.post(
  "/:id/schedule-import/preview",
  authorizePermission(PERMISSIONS.ACTIVITIES_PLAN),
  (req, res, next) => scheduleImportController.preview(req, res).catch(next),
);

implementationsRoutes.post(
  "/:id/schedule-import",
  authorizePermission(PERMISSIONS.ACTIVITIES_PLAN),
  (req, res, next) => scheduleImportController.import(req, res).catch(next),
);

implementationsRoutes.patch(
  "/:id/stages/:stageId",
  authorizePermission(PERMISSIONS.IMPLEMENTATIONS_MANAGE_STAGES),
  (req, res, next) => controller.updateStage(req, res).catch(next),
);

implementationsRoutes.delete(
  "/:id/stages/:stageId",
  authorizePermission(PERMISSIONS.IMPLEMENTATIONS_MANAGE_STAGES),
  (req, res, next) => controller.deleteStage(req, res).catch(next),
);

implementationsRoutes.get(
  "/:id/events",
  authorizePermission(PERMISSIONS.IMPLEMENTATIONS),
  (req, res, next) => documentsController.listEvents(req, res).catch(next),
);

implementationsRoutes.get(
  "/:id/documents",
  authorizePermission(PERMISSIONS.IMPLEMENTATIONS),
  (req, res, next) => documentsController.list(req, res).catch(next),
);

implementationsRoutes.post(
  "/:id/documents",
  authorizePermission(PERMISSIONS.IMPLEMENTATIONS_MANAGE_DOCUMENTS),
  uploadSingleFile,
  (req, res, next) => documentsController.create(req, res).catch(next),
);

implementationsRoutes.patch(
  "/:id/documents/:documentId",
  authorizePermission(PERMISSIONS.IMPLEMENTATIONS_MANAGE_DOCUMENTS),
  (req, res, next) => documentsController.update(req, res).catch(next),
);

implementationsRoutes.get(
  "/:id/documents/:documentId/file",
  authorizePermission(PERMISSIONS.IMPLEMENTATIONS),
  (req, res, next) => documentsController.download(req, res).catch(next),
);

implementationsRoutes.delete(
  "/:id/documents/:documentId",
  authorizePermission(PERMISSIONS.IMPLEMENTATIONS_MANAGE_DOCUMENTS),
  (req, res, next) => documentsController.delete(req, res).catch(next),
);

implementationsRoutes.get(
  "/:id",
  authorizePermission(PERMISSIONS.IMPLEMENTATIONS),
  (req, res, next) => controller.findById(req, res).catch(next),
);

implementationsRoutes.patch(
  "/:id",
  authorizePermission(PERMISSIONS.IMPLEMENTATIONS_UPDATE),
  (req, res, next) => controller.update(req, res).catch(next),
);

export { implementationsRoutes };
