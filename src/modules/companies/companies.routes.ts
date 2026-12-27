import { Router } from "express";

import { authMiddleware } from "../../middlewares/auth.middleware.js";
import { authorizePermission } from "../../middlewares/authorization.middleware.js";

import { CompaniesController } from "./companies.controller.js";
import { contactsRoutes } from "../contacts/contacts.routes.js";
import { companyUnitsRoutes } from "../units/units.routes.js";
import { companyDocumentsRoutes } from "../provider-documents/company-documents.routes.js";
import { PERMISSIONS } from "../authorization/authorization.permissions.js";
import { CnpjLookupController } from "../cnpj-lookup/cnpj-lookup.controller.js";

const companiesRoutes = Router();
const companiesController = new CompaniesController();
const cnpjLookupController = new CnpjLookupController();

// Rotas de contatos
companiesRoutes.use("/:companyId/contacts", contactsRoutes);
companiesRoutes.use("/:companyId/units", companyUnitsRoutes);
companiesRoutes.use("/:companyId/documents", companyDocumentsRoutes);

// Consulta de CNPJ em fonte externa para preencher o formulário (não grava nada).
companiesRoutes.get(
  "/cnpj-lookup/:cnpj",
  authMiddleware,
  authorizePermission(PERMISSIONS.CLIENTS),
  (req, res, next) => {
    cnpjLookupController.lookup(req, res).catch(next);
  },
);

// Rotas de empresas
companiesRoutes.post(
  "/",
  authMiddleware,
  authorizePermission(PERMISSIONS.CLIENTS),
  (req, res, next) => {
    companiesController.create(req, res).catch(next);
  },
);

companiesRoutes.get(
  "/",
  authMiddleware,
  authorizePermission(PERMISSIONS.CLIENTS),
  (req, res, next) => {
    companiesController.findAll(req, res).catch(next);
  },
);

companiesRoutes.get(
  "/:id",
  authMiddleware,
  authorizePermission(PERMISSIONS.CLIENTS),
  (req, res, next) => {
    companiesController.findById(req, res).catch(next);
  },
);

companiesRoutes.patch(
  "/:id",
  authMiddleware,
  authorizePermission(PERMISSIONS.CLIENTS),
  (req, res, next) => {
    companiesController.update(req, res).catch(next);
  },
);

companiesRoutes.delete(
  "/:id",
  authMiddleware,
  authorizePermission(PERMISSIONS.CLIENTS),
  (req, res, next) => {
    companiesController.delete(req, res).catch(next);
  },
);

export { companiesRoutes };
