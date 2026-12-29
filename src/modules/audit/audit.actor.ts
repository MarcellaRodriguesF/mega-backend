import type { Request } from "express";

import { ApiError } from "../../shared/http/api-error.js";
import type { AuditActor } from "./audit.service.js";

/** Autor da ação para a auditoria: usuário autenticado e IP (respeita TRUST_PROXY). */
export function auditActorFrom(req: Request): AuditActor {
  if (!req.user) throw new ApiError("Usuário não autenticado.", 401, "AUTH_TOKEN_MISSING");
  return { id: req.user.id, ip: req.ip ?? null };
}
