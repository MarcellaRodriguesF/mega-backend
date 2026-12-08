import type { Request, Response } from "express";
import { ApiError } from "../../shared/http/api-error.js";
import { successResponse } from "../../shared/http/api-response.js";
import { scheduleImportSchema } from "./activities.schemas.js";
import { ScheduleImportService } from "./schedule-import.service.js";

export class ScheduleImportController {
  private readonly service = new ScheduleImportService();

  preview = async (req: Request, res: Response) => {
    const id = req.params.id;
    if (!id || Array.isArray(id)) throw new ApiError("ID da implantação inválido.", 400, "BAD_REQUEST");
    const data = scheduleImportSchema.parse(req.body);
    return successResponse(res, await this.service.preview(id, data), "Prévia do cronograma validada.");
  };

  import = async (req: Request, res: Response) => {
    const id = req.params.id;
    const userId = req.user?.id;
    if (!id || Array.isArray(id)) throw new ApiError("ID da implantação inválido.", 400, "BAD_REQUEST");
    if (!userId) throw new ApiError("Usuário não autenticado.", 401, "AUTH_TOKEN_MISSING");
    const data = scheduleImportSchema.parse(req.body);
    return successResponse(res, await this.service.import(userId, id, data), "Cronograma importado com sucesso.", 201);
  };
}
