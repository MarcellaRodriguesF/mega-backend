import { Router } from "express";
import { authMiddleware } from "../../middlewares/auth.middleware.js";
import {
  authorizeAnyPermission,
  authorizeTicketCloseDate,
  authorizePermission,
  authorizeTicketCreateStatus,
} from "../../middlewares/authorization.middleware.js";
import { uploadSingleFile, uploadSingleFileWithLimit } from "../../middlewares/upload.middleware.js";
import { PERMISSIONS } from "../authorization/authorization.permissions.js";
import { ticketAttachmentsController, TicketsController } from "./tickets.controller.js";

const routes = Router();
const controller = new TicketsController();
const uploadTicketFile = uploadSingleFileWithLimit(5 * 1024 * 1024);
routes.use(authMiddleware, authorizePermission(PERMISSIONS.OCCURRENCES));

routes.get("/catalog", (req, res, next) =>
  controller.catalogs(req, res).catch(next),
);
routes.get("/catalog/companies/:companyId/units", (req, res, next) =>
  controller.unitsForCompany(req, res).catch(next),
);
routes.get("/reasons", (req, res, next) =>
  controller.listReasons(req, res).catch(next),
);
routes.post(
  "/reasons",
  authorizePermission(PERMISSIONS.TICKETS_MANAGE_REASONS),
  (req, res, next) => controller.createReason(req, res).catch(next),
);
routes.patch(
  "/reasons/:reasonId",
  authorizePermission(PERMISSIONS.TICKETS_MANAGE_REASONS),
  (req, res, next) => controller.updateReason(req, res).catch(next),
);
routes.get("/stats", (req, res, next) =>
  controller.stats(req, res).catch(next),
);
routes.get(
  "/export",
  authorizePermission(PERMISSIONS.TICKETS_EXPORT),
  (req, res, next) => controller.export(req, res).catch(next),
);
routes.get(
  "/import-template",
  authorizePermission(PERMISSIONS.TICKETS_IMPORT),
  (req, res, next) => controller.importTemplate(req, res).catch(next),
);
routes.post(
  "/import/preview",
  authorizePermission(PERMISSIONS.TICKETS_IMPORT),
  uploadTicketFile,
  (req, res, next) => controller.previewImport(req, res).catch(next),
);
routes.post(
  "/import",
  authorizePermission(PERMISSIONS.TICKETS_IMPORT),
  uploadTicketFile,
  (req, res, next) => controller.importFile(req, res).catch(next),
);
routes.get("/", (req, res, next) => controller.list(req, res).catch(next));
routes.post(
  "/",
  authorizePermission(PERMISSIONS.TICKETS_CREATE),
  authorizeTicketCreateStatus(),
  (req, res, next) => controller.create(req, res).catch(next),
);
// Anexos (evidências): consultar com OCCURRENCES_ACCESS (todas as rotas);
// anexar com TICKETS_UPDATE; remover: o service confere autor ou TICKETS_DELETE.
routes.get("/:id/attachments", (req, res, next) => ticketAttachmentsController.list(req, res).catch(next));
routes.post(
  "/:id/attachments",
  authorizePermission(PERMISSIONS.TICKETS_UPDATE),
  uploadSingleFile,
  (req, res, next) => ticketAttachmentsController.create(req, res).catch(next),
);
routes.get("/:id/attachments/:attachmentId/file", (req, res, next) => ticketAttachmentsController.file(req, res).catch(next));
routes.delete(
  "/:id/attachments/:attachmentId",
  authorizeAnyPermission([PERMISSIONS.TICKETS_UPDATE, PERMISSIONS.TICKETS_DELETE]),
  (req, res, next) => ticketAttachmentsController.delete(req, res).catch(next),
);
routes.delete(
  "/:id",
  authorizePermission(PERMISSIONS.TICKETS_DELETE),
  (req, res, next) => controller.softDelete(req, res).catch(next),
);
routes.get(
  "/:id/events",
  authorizePermission(PERMISSIONS.TICKETS_HISTORY),
  (req, res, next) => controller.events(req, res).catch(next),
);
// Registro de atualização (status e/ou descrição). A rota exige ao menos uma
// permissão operacional do chamado; o service confere a da transição pedida.
routes.post(
  "/:id/updates",
  authorizeAnyPermission([
    PERMISSIONS.TICKETS_UPDATE,
    PERMISSIONS.TICKETS_CHANGE_STATUS,
    PERMISSIONS.TICKETS_CLOSE,
    PERMISSIONS.TICKETS_REOPEN,
  ]),
  (req, res, next) => controller.registerUpdate(req, res).catch(next),
);
routes.post(
  "/:id/start",
  authorizePermission(PERMISSIONS.TICKETS_CHANGE_STATUS),
  (req, res, next) => controller.start(req, res).catch(next),
);
routes.post(
  "/:id/close",
  authorizePermission(PERMISSIONS.TICKETS_CLOSE),
  (req, res, next) => controller.close(req, res).catch(next),
);
routes.post(
  "/:id/reopen",
  authorizePermission(PERMISSIONS.TICKETS_REOPEN),
  (req, res, next) => controller.reopen(req, res).catch(next),
);
routes.get("/:id", (req, res, next) =>
  controller.findById(req, res).catch(next),
);
routes.patch(
  "/:id",
  authorizePermission(PERMISSIONS.TICKETS_UPDATE),
  authorizeTicketCloseDate(),
  (req, res, next) => controller.update(req, res).catch(next),
);

export { routes as ticketsRoutes };
