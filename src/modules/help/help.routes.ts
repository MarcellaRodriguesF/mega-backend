import { Router, type RequestHandler } from "express";

import { authMiddleware } from "../../middlewares/auth.middleware.js";
import { authorizePermission } from "../../middlewares/authorization.middleware.js";
import { uploadSingleFile } from "../../middlewares/upload.middleware.js";
import { PERMISSIONS } from "../authorization/authorization.permissions.js";
import { HelpController } from "./help.controller.js";

const helpRoutes = Router();
const controller = new HelpController();
const run = (handler: (req: Parameters<RequestHandler>[0], res: Parameters<RequestHandler>[1]) => Promise<unknown>): RequestHandler =>
  (req, res, next) => {
    handler(req, res).catch(next);
  };
const MANAGE = [authMiddleware, authorizePermission(PERMISSIONS.HELP_MANAGE)];

// Leitura: todos os usuários autenticados; o service filtra pelo que o perfil pode ver.
helpRoutes.get("/", authMiddleware, run(controller.home));
helpRoutes.get("/search", authMiddleware, run(controller.search));
helpRoutes.get("/categories/:slug", authMiddleware, run(controller.category));
helpRoutes.get("/articles/:slug", authMiddleware, run(controller.article));
helpRoutes.get("/context/:key", authMiddleware, run(controller.context));
helpRoutes.get("/images/:id", authMiddleware, run(controller.image));

// Administração da documentação.
helpRoutes.get("/admin/articles", ...MANAGE, run(controller.listArticles));
helpRoutes.post("/admin/articles", ...MANAGE, run(controller.createArticle));
helpRoutes.get("/admin/articles/:id", ...MANAGE, run(controller.getArticle));
helpRoutes.put("/admin/articles/:id", ...MANAGE, run(controller.updateArticle));
helpRoutes.post("/admin/articles/:id/publish", ...MANAGE, run(controller.changeStatus("publish")));
helpRoutes.post("/admin/articles/:id/unpublish", ...MANAGE, run(controller.changeStatus("unpublish")));
helpRoutes.post("/admin/articles/:id/archive", ...MANAGE, run(controller.changeStatus("archive")));
helpRoutes.post("/admin/articles/:id/restore", ...MANAGE, run(controller.changeStatus("restore")));
helpRoutes.delete("/admin/articles/:id", ...MANAGE, run(controller.deleteArticle));
helpRoutes.get("/admin/categories", ...MANAGE, run(controller.listCategories));
helpRoutes.post("/admin/categories", ...MANAGE, run(controller.createCategory));
helpRoutes.post("/admin/categories/reorder", ...MANAGE, run(controller.reorderCategories));
helpRoutes.put("/admin/categories/:id", ...MANAGE, run(controller.updateCategory));
helpRoutes.delete("/admin/categories/:id", ...MANAGE, run(controller.deleteCategory));
helpRoutes.post("/admin/images", ...MANAGE, uploadSingleFile, run(controller.uploadImage));

export { helpRoutes };
