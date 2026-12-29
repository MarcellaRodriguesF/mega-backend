import type { Request, Response } from "express";
import { z } from "zod";

import { successResponse } from "../../shared/http/api-response.js";
import { auditActorFrom } from "../audit/audit.actor.js";
import {
  createProfessionalFunctionSchema,
  listProfessionalFunctionsSchema,
  updateProfessionalFunctionSchema,
} from "./professional-functions.schemas.js";
import { ProfessionalFunctionsService } from "./professional-functions.service.js";

const service = new ProfessionalFunctionsService();
const idParam = z.object({ id: z.uuid("Identificador inválido.") });

export class ProfessionalFunctionsController {
  list = async (req: Request, res: Response) => {
    const data = await service.list(listProfessionalFunctionsSchema.parse(req.query));
    return successResponse(res, data, "Funções profissionais listadas com sucesso.");
  };

  create = async (req: Request, res: Response) => {
    const data = await service.create(createProfessionalFunctionSchema.parse(req.body), auditActorFrom(req));
    return successResponse(res, data, "Função profissional cadastrada com sucesso.", 201);
  };

  update = async (req: Request, res: Response) => {
    const { id } = idParam.parse(req.params);
    const data = await service.update(id, updateProfessionalFunctionSchema.parse(req.body), auditActorFrom(req));
    return successResponse(res, data, "Função profissional atualizada com sucesso.");
  };

  delete = async (req: Request, res: Response) => {
    const { id } = idParam.parse(req.params);
    await service.delete(id, auditActorFrom(req));
    return successResponse(res, null, "Função profissional excluída com sucesso.");
  };
}
