import { Router } from "express";

import { authMiddleware } from "../../middlewares/auth.middleware.js";
import { authorizePermission } from "../../middlewares/authorization.middleware.js";
import { PERMISSIONS } from "../authorization/authorization.permissions.js";
import { ProfessionalFunctionsController } from "./professional-functions.controller.js";

/** Gestão das funções profissionais: quem administra usuários (USERS_ACCESS). */
export const professionalFunctionsRoutes = Router();
const controller = new ProfessionalFunctionsController();

professionalFunctionsRoutes.use(authMiddleware, authorizePermission(PERMISSIONS.USERS));
professionalFunctionsRoutes.get("/", (req, res, next) => void controller.list(req, res).catch(next));
professionalFunctionsRoutes.post("/", (req, res, next) => void controller.create(req, res).catch(next));
professionalFunctionsRoutes.patch("/:id", (req, res, next) => void controller.update(req, res).catch(next));
professionalFunctionsRoutes.delete("/:id", (req, res, next) => void controller.delete(req, res).catch(next));
