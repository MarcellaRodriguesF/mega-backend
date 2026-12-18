import type { ErrorRequestHandler, RequestHandler } from "express";
import { ZodError } from "zod";

import { Prisma } from "../generated/prisma/client.js";
import { ApiError, RateLimitError } from "../shared/http/api-error.js";

/**
 * Registro de erro inesperado sem dados sensíveis: nunca o corpo da
 * requisição, cabeçalhos, cookies ou tokens. Fora de produção inclui a pilha
 * para depuração; em produção, só nome, código e mensagem.
 */
function logUnexpected(error: unknown, method: string, path: string) {
  const isProduction = process.env.NODE_ENV === "production";
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    console.error(
      `[erro] ${method} ${path}: ${error.name}${typeof code === "string" ? ` (${code})` : ""}: ${error.message}`,
      isProduction ? "" : `\n${error.stack ?? ""}`,
    );
    return;
  }
  console.error(`[erro] ${method} ${path}: erro não identificado`);
}

export const notFoundMiddleware: RequestHandler = (_req, res) => {
  res.status(404).json({
    status: "error",
    message: "Recurso não encontrado.",
    error: { code: "ROUTE_NOT_FOUND" },
  });
};

export const errorMiddleware: ErrorRequestHandler = (
  error,
  req,
  res,
  next,
) => {
  if (res.headersSent) {
    return next(error);
  }

  if (error instanceof ApiError) {
    if (error instanceof RateLimitError) {
      res.setHeader("Retry-After", String(error.retryAfterSeconds));
    }
    return res.status(error.statusCode).json({
      status: "error",
      message: error.message,
      error: {
        code: error.code,
        ...(error.details ? { details: error.details } : {}),
      },
    });
  }

  if (error instanceof ZodError) {
    return res.status(422).json({
      status: "error",
      message: "Os dados enviados são inválidos.",
      error: {
        code: "VALIDATION_ERROR",
        details: error.issues.map((issue) => ({
          field: issue.path.join("."),
          message: issue.message,
        })),
      },
    });
  }

  if (error instanceof SyntaxError && "body" in error) {
    return res.status(400).json({
      status: "error",
      message: "O corpo da requisição contém JSON inválido.",
      error: {
        code: "INVALID_JSON",
      },
    });
  }

  // body-parser: corpo acima do limite configurado.
  if ((error as { type?: unknown })?.type === "entity.too.large") {
    return res.status(413).json({
      status: "error",
      message: "O corpo da requisição excede o tamanho permitido.",
      error: { code: "PAYLOAD_TOO_LARGE" },
    });
  }

  // Erros conhecidos do Prisma sem expor tabela, coluna ou consulta.
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2025") {
      return res.status(404).json({
        status: "error",
        message: "Registro não encontrado.",
        error: { code: "RECORD_NOT_FOUND" },
      });
    }
    if (error.code === "P2002") {
      return res.status(409).json({
        status: "error",
        message: "Já existe um registro com esses dados.",
        error: { code: "RECORD_CONFLICT" },
      });
    }
    if (error.code === "P2023" || error.code === "P2007") {
      // Identificador em formato inválido (ex.: UUID malformado na URL).
      return res.status(400).json({
        status: "error",
        message: "Identificador inválido.",
        error: { code: "INVALID_IDENTIFIER" },
      });
    }
    if (error.code === "P2003") {
      return res.status(409).json({
        status: "error",
        message: "O registro está relacionado a outros dados e não pode ser alterado assim.",
        error: { code: "RECORD_RELATION_CONFLICT" },
      });
    }
  }

  logUnexpected(error, req.method, req.path);

  return res.status(500).json({
    status: "error",
    message: "Ocorreu um erro interno. Tente novamente.",
    error: {
      code: "INTERNAL_SERVER_ERROR",
    },
  });
};
