import type { NextFunction, Request, Response } from "express";
import type { CorsOptions } from "cors";
import helmet from "helmet";

import { env } from "../../config/env.js";
import { ApiError } from "../http/api-error.js";

/**
 * CORS: somente as origens de CORS_ORIGINS, com credenciais. Origem fora da
 * lista não recebe cabeçalhos CORS (o navegador bloqueia a leitura) e, em
 * métodos que alteram dados, é recusada pela verificação de origem abaixo.
 * Requisições sem Origin (curl, servidores, mesma origem) seguem normalmente.
 */
export function corsOptions(allowed: readonly string[] = env.corsOrigins): CorsOptions {
  const allowedSet = new Set(allowed);
  return {
    origin(origin, callback) {
      callback(null, !origin || allowedSet.has(origin));
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    exposedHeaders: ["Content-Disposition", "Retry-After"],
    maxAge: 600,
  };
}

const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function originOf(value: string | undefined) {
  if (!value) return null;
  try {
    return new URL(value).origin;
  } catch {
    return "invalid";
  }
}

/**
 * Proteção contra CSRF compatível com a arquitetura atual.
 *
 * A API aceita sessão por cookie httpOnly (navegador) e por Bearer (clientes de
 * API). Só o cookie é enviado automaticamente pelo navegador, então só ele é
 * alvo de CSRF. Os cookies já são SameSite=Lax (bloqueia POST/PATCH/DELETE
 * vindos de outros sites); como defesa adicional, requisições que alteram
 * dados precisam vir de uma origem permitida quando o navegador informa
 * Origin (ou, na falta dele, Referer). Requisições sem nenhum dos dois não
 * partem de páginas web e não são afetadas. Bearer não é verificado aqui.
 */
export function originGuard(allowed: readonly string[] = env.corsOrigins) {
  const allowedSet = new Set(allowed);
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!UNSAFE_METHODS.has(req.method)) return next();
    const usesBearer = req.headers.authorization?.startsWith("Bearer ") && !req.headers.cookie;
    if (usesBearer) return next();
    const origin = originOf(req.get("origin")) ?? originOf(req.get("referer"));
    if (origin === null || allowedSet.has(origin)) return next();
    return next(new ApiError("Origem da requisição não permitida.", 403, "ORIGIN_NOT_ALLOWED"));
  };
}

/**
 * Cabeçalhos de segurança. A API só devolve JSON e arquivos para download
 * (o frontend baixa via fetch e exibe como blob na própria origem), então a
 * CSP pode ser restritiva sem quebrar a pré-visualização de documentos.
 * CORP "same-site": o frontend roda em outra porta do mesmo site.
 */
export function securityHeaders() {
  return helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'none'"],
      },
    },
    crossOriginResourcePolicy: { policy: "same-site" },
    crossOriginEmbedderPolicy: false,
    hsts: env.isProduction ? { maxAge: 15_552_000, includeSubDomains: true } : false,
    referrerPolicy: { policy: "no-referrer" },
  });
}
