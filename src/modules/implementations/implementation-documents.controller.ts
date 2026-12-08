import type { Request, Response } from "express";
import { ApiError } from "../../shared/http/api-error.js";
import { successResponse } from "../../shared/http/api-response.js";
import { streamStoredFile } from "../../shared/storage/stream-stored-file.js";
import { ImplementationDocumentsService } from "./implementation-documents.service.js";
import { implementationDocumentFieldsSchema, implementationEventsQuerySchema, updateImplementationDocumentSchema } from "./implementation-documents.schemas.js";

function param(value: string | string[] | undefined, label: string) {
  if (!value || Array.isArray(value)) throw new ApiError(`${label} inválido.`, 400, "BAD_REQUEST");
  return value;
}

function actorId(req: Request) {
  if (!req.user?.id) throw new ApiError("Usuário não autenticado.", 401, "AUTH_TOKEN_INVALID");
  return req.user.id;
}

export class ImplementationDocumentsController {
  private readonly service = new ImplementationDocumentsService();

  list = async (req: Request, res: Response) => {
    const implementationId = param(req.params.id, "ID da implantação");
    return successResponse(res, await this.service.list(implementationId), "Documentos listados com sucesso.");
  };

  listEvents = async (req: Request, res: Response) => {
    const implementationId = param(req.params.id, "ID da implantação");
    const query = implementationEventsQuerySchema.parse(req.query);
    return successResponse(res, await this.service.listEvents(implementationId, query.page, query.pageSize), "Histórico listado com sucesso.");
  };

  create = async (req: Request, res: Response) => {
    const implementationId = param(req.params.id, "ID da implantação");
    const file = req.file;
    if (!file?.buffer) throw new ApiError("Selecione um arquivo.", 422, "FILE_REQUIRED");
    const document = await this.service.create(implementationId, implementationDocumentFieldsSchema.parse(req.body), { buffer: file.buffer, originalName: file.originalname }, actorId(req));
    return successResponse(res, document, "Documento anexado com sucesso.", 201);
  };

  update = async (req: Request, res: Response) => {
    const implementationId = param(req.params.id, "ID da implantação");
    const documentId = param(req.params.documentId, "ID do documento");
    const document = await this.service.update(implementationId, documentId, updateImplementationDocumentSchema.parse(req.body), actorId(req));
    return successResponse(res, document, "Documento atualizado com sucesso.");
  };

  download = async (req: Request, res: Response) => {
    const implementationId = param(req.params.id, "ID da implantação");
    const documentId = param(req.params.documentId, "ID do documento");
    const file = await this.service.open(implementationId, documentId, req.query.disposition === "inline" ? "inline" : "attachment");
    streamStoredFile(res, file);
  };

  delete = async (req: Request, res: Response) => {
    const implementationId = param(req.params.id, "ID da implantação");
    const documentId = param(req.params.documentId, "ID do documento");
    await this.service.delete(implementationId, documentId, actorId(req));
    return successResponse(res, null, "Documento removido com sucesso.");
  };
}
