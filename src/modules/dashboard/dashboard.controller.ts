import type { Request, Response } from "express";

import { ApiError } from "../../shared/http/api-error.js";
import { successResponse } from "../../shared/http/api-response.js";
import { analyticsFiltersSchema } from "../analytics/analytics.scope.js";
import { DashboardService } from "./dashboard.service.js";

export class DashboardController {
  private readonly service = new DashboardService();

  load = async (req: Request, res: Response) => {
    if (!req.user) throw new ApiError("Usuário não autenticado.", 401, "AUTH_TOKEN_MISSING");
    const filters = analyticsFiltersSchema.parse(req.query);
    const data = await this.service.load(req.user, filters);
    return successResponse(res, data, "Dashboard carregado com sucesso.");
  };

  filterOptions = async (_req: Request, res: Response) => {
    const data = await this.service.filterOptions();
    return successResponse(res, data, "Opções de filtro carregadas com sucesso.");
  };
}
