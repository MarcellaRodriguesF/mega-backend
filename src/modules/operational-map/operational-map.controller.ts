import type { Request, Response } from "express";

import { ApiError } from "../../shared/http/api-error.js";
import { successResponse } from "../../shared/http/api-response.js";
import { operationalMapQuerySchema } from "./operational-map.schemas.js";
import { OperationalMapService } from "./operational-map.service.js";

export class OperationalMapController {
  private readonly service = new OperationalMapService();

  load = async (req: Request, res: Response) => {
    if (!req.user) throw new ApiError("Usuário não autenticado.", 401, "AUTH_TOKEN_MISSING");
    const query = operationalMapQuerySchema.parse(req.query);
    const data = await this.service.load(req.user, query);
    return successResponse(res, data, "Mapa operacional carregado com sucesso.");
  };
}
