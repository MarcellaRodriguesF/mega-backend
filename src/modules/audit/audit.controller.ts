import type { Request, Response } from "express";

import { successResponse } from "../../shared/http/api-response.js";
import { listAuditLogsSchema } from "./audit.schemas.js";
import { AuditService } from "./audit.service.js";

const service = new AuditService();

export class AuditController {
  list = async (req: Request, res: Response) => {
    const query = listAuditLogsSchema.parse(req.query);
    const data = await service.list(query);
    return successResponse(res, data, "Registros de auditoria listados com sucesso.");
  };
}
