import type { Request, Response } from "express";

import { ApiError } from "../../shared/http/api-error.js";
import { successResponse } from "../../shared/http/api-response.js";
import { CnpjLookupService } from "./cnpj-lookup.service.js";

/** Instância única: cache, consultas em andamento e limite por usuário são compartilhados. */
export const cnpjLookupService = new CnpjLookupService();

export class CnpjLookupController {
  lookup = async (req: Request, res: Response) => {
    if (!req.user) throw new ApiError("Usuário não autenticado.", 401, "AUTH_TOKEN_MISSING");
    const result = await cnpjLookupService.lookup(String(req.params.cnpj ?? ""), req.user.id);
    res.setHeader("Cache-Control", "private, no-store");
    return successResponse(res, result, "Dados do CNPJ consultados com sucesso.");
  };
}
