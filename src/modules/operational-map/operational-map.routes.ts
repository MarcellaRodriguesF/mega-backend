import { Router } from "express";

import { authMiddleware } from "../../middlewares/auth.middleware.js";
import { authorizePermission } from "../../middlewares/authorization.middleware.js";
import { PERMISSIONS } from "../authorization/authorization.permissions.js";
import { OperationalMapController } from "./operational-map.controller.js";

const operationalMapRoutes = Router();
const controller = new OperationalMapController();

// Somente leitura. Página /map (menu lateral), com a permissão de Unidades; as camadas de
// implantações e atividades dependem das permissões desses módulos (service).
operationalMapRoutes.get(
  "/",
  authMiddleware,
  authorizePermission(PERMISSIONS.UNITS),
  (req, res, next) => controller.load(req, res).catch(next),
);

export { operationalMapRoutes };
