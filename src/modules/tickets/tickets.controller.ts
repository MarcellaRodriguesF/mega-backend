import { businessTodayIso } from "../../shared/dates/business-date.js";
import type { Request, Response } from "express";
import { ApiError } from "../../shared/http/api-error.js";
import { successResponse } from "../../shared/http/api-response.js";
import {
  createTicketReasonSchema,
  createTicketSchema,
  importOptionsSchema,
  listReasonsQuerySchema,
  listTicketsQuerySchema,
  ticketFiltersSchema,
  ticketStatusSchema,
  ticketUpdateSchema,
  updateTicketReasonSchema,
  updateTicketSchema,
} from "./tickets.schemas.js";
import { TicketsService } from "./tickets.service.js";
import { AuthorizationRepository } from "../authorization/authorization.repository.js";
import { streamStoredFile } from "../../shared/storage/stream-stored-file.js";
import { TicketAttachmentsService } from "./ticket-attachments.service.js";

const authorizationRepository = new AuthorizationRepository();
const attachmentsService = new TicketAttachmentsService();

function sessionActor(req: Request) {
  if (!req.user) throw new ApiError("Usuário não autenticado.", 401, "AUTH_TOKEN_MISSING");
  return { id: req.user.id, accessProfileId: req.user.accessProfileId };
}

/** Anexos (evidências) do chamado. */
export const ticketAttachmentsController = {
  list: async (req: Request, res: Response) => {
    const data = await attachmentsService.list(param(req.params.id, "ID do chamado"), sessionActor(req));
    return successResponse(res, data, "Anexos listados.");
  },
  create: async (req: Request, res: Response) => {
    const file = req.file ? { buffer: req.file.buffer, originalName: req.file.originalname, mimeType: req.file.mimetype } : undefined;
    const data = await attachmentsService.create(param(req.params.id, "ID do chamado"), file, sessionActor(req));
    return successResponse(res, data, "Anexo adicionado.", 201);
  },
  file: async (req: Request, res: Response) => {
    const file = await attachmentsService.open(param(req.params.id, "ID do chamado"), param(req.params.attachmentId, "ID do anexo"), req.query.disposition === "inline" ? "inline" : "attachment");
    streamStoredFile(res, file);
  },
  delete: async (req: Request, res: Response) => {
    await attachmentsService.delete(param(req.params.id, "ID do chamado"), param(req.params.attachmentId, "ID do anexo"), sessionActor(req));
    return successResponse(res, null, "Anexo removido.");
  },
};

function actorId(req: Request) {
  if (!req.user)
    throw new ApiError("Usuário não autenticado.", 401, "AUTH_TOKEN_MISSING");
  return req.user.id;
}
function param(value: string | string[] | undefined, label: string) {
  if (!value || Array.isArray(value))
    throw new ApiError(`${label} inválido.`, 400, "BAD_REQUEST");
  return value;
}
function upload(req: Request) {
  if (!req.file)
    throw new ApiError(
      "Selecione um arquivo CSV ou XLSX.",
      422,
      "TICKET_IMPORT_FILE_REQUIRED",
    );
  const extension = req.file.originalname.toLowerCase().split(".").pop();
  if (
    (extension === "csv" &&
      req.file.mimetype !== "text/csv" &&
      req.file.mimetype !== "application/vnd.ms-excel" &&
      req.file.mimetype !== "application/octet-stream") ||
    (extension === "xlsx" &&
      req.file.mimetype !==
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" &&
      req.file.mimetype !== "application/octet-stream") ||
    (extension !== "csv" && extension !== "xlsx")
  ) {
    throw new ApiError(
      "O formato do arquivo não corresponde a CSV/XLSX.",
      415,
      "TICKET_IMPORT_FORMAT_UNSUPPORTED",
    );
  }
  return req.file;
}
function mappingFromBody(req: Request) {
  const body = { ...(req.body ?? {}) };
  if (typeof req.body?.mapping === "string") {
    try {
      body.mapping = JSON.parse(req.body.mapping);
    } catch {
      throw new ApiError(
        "Mapeamento de colunas inválido.",
        422,
        "TICKET_IMPORT_MAPPING_INVALID",
      );
    }
  }
  const parsed = importOptionsSchema.parse(body);
  return {
    mapping: parsed.mapping,
    importValidRowsOnly: parsed.importValidRowsOnly === "true",
  };
}

export class TicketsController {
  private readonly service = new TicketsService();

  catalogs = async (_req: Request, res: Response) =>
    successResponse(res, await this.service.catalogs(), "Catálogos listados.");
  unitsForCompany = async (req: Request, res: Response) =>
    successResponse(
      res,
      await this.service.unitsForCompany(
        param(req.params.companyId, "Cliente"),
      ),
      "Unidades listadas.",
    );
  listReasons = async (req: Request, res: Response) => {
    const query = listReasonsQuerySchema.parse(req.query);
    return successResponse(
      res,
      await this.service.listReasons(query.includeInactive === "true"),
      "Motivos listados.",
    );
  };
  createReason = async (req: Request, res: Response) =>
    successResponse(
      res,
      await this.service.createReason(createTicketReasonSchema.parse(req.body)),
      "Motivo criado.",
      201,
    );
  updateReason = async (req: Request, res: Response) =>
    successResponse(
      res,
      await this.service.updateReason(
        param(req.params.reasonId, "Motivo"),
        updateTicketReasonSchema.parse(req.body),
      ),
      "Motivo atualizado.",
    );
  create = async (req: Request, res: Response) =>
    successResponse(
      res,
      await this.service.create(
        createTicketSchema.parse(req.body),
        actorId(req),
      ),
      "Chamado criado.",
      201,
    );
  list = async (req: Request, res: Response) =>
    successResponse(
      res,
      await this.service.list(listTicketsQuerySchema.parse(req.query)),
      "Chamados listados.",
    );
  stats = async (req: Request, res: Response) =>
    successResponse(
      res,
      await this.service.stats(ticketFiltersSchema.parse(req.query)),
      "Indicadores calculados.",
    );
  findById = async (req: Request, res: Response) =>
    successResponse(
      res,
      await this.service.findById(param(req.params.id, "Chamado")),
      "Chamado encontrado.",
    );
  update = async (req: Request, res: Response) =>
    successResponse(
      res,
      await this.service.update(
        param(req.params.id, "Chamado"),
        updateTicketSchema.parse(req.body),
        actorId(req),
      ),
      "Chamado atualizado.",
    );
  softDelete = async (req: Request, res: Response) =>
    successResponse(
      res,
      await this.service.softDelete(
        param(req.params.id, "Chamado"),
        actorId(req),
      ),
      "Chamado excluído.",
    );
  registerUpdate = async (req: Request, res: Response) => {
    const input = ticketUpdateSchema.parse(req.body ?? {});
    const codes = new Set(
      await authorizationRepository.findPermissionCodesByProfileId(req.user!.accessProfileId),
    );
    const result = await this.service.registerUpdate(param(req.params.id, "Chamado"), input, actorId(req), codes);
    return successResponse(
      res,
      result.ticket,
      result.replayed ? "Atualização já registrada." : "Atualização registrada.",
      result.replayed ? 200 : 201,
    );
  };

  start = async (req: Request, res: Response) =>
    successResponse(
      res,
      await this.service.changeStatus(
        param(req.params.id, "Chamado"),
        ticketStatusSchema.parse({
          status: "IN_PROGRESS",
          reason: req.body?.reason,
        }),
        actorId(req),
      ),
      "Chamado iniciado.",
    );
  close = async (req: Request, res: Response) =>
    successResponse(
      res,
      await this.service.changeStatus(
        param(req.params.id, "Chamado"),
        ticketStatusSchema.parse({
          status: "CLOSED",
          reason: req.body?.reason,
          closedAt: req.body?.closedAt,
        }),
        actorId(req),
      ),
      "Chamado concluído.",
    );
  reopen = async (req: Request, res: Response) =>
    successResponse(
      res,
      await this.service.changeStatus(
        param(req.params.id, "Chamado"),
        ticketStatusSchema.parse({ status: "OPEN", reason: req.body?.reason }),
        actorId(req),
      ),
      "Chamado reaberto.",
    );
  events = async (req: Request, res: Response) => {
    const page = req.query.page === undefined ? 1 : Number(req.query.page);
    const pageSize =
      req.query.pageSize === undefined ? 25 : Number(req.query.pageSize);
    if (
      !Number.isInteger(page) ||
      page < 1 ||
      !Number.isInteger(pageSize) ||
      pageSize < 1 ||
      pageSize > 100
    )
      throw new ApiError(
        "Paginação inválida.",
        422,
        "TICKET_HISTORY_PAGINATION_INVALID",
      );
    return successResponse(
      res,
      await this.service.events(
        param(req.params.id, "Chamado"),
        page,
        pageSize,
      ),
      "Histórico listado.",
    );
  };
  previewImport = async (req: Request, res: Response) => {
    const file = upload(req);
    const { mapping } = mappingFromBody(req);
    return successResponse(
      res,
      await this.service.previewImport(file.buffer, file.originalname, mapping),
      "Prévia da importação validada.",
    );
  };
  importFile = async (req: Request, res: Response) => {
    const file = upload(req);
    const options = mappingFromBody(req);
    return successResponse(
      res,
      await this.service.importFile(
        file.buffer,
        file.originalname,
        options.mapping,
        options.importValidRowsOnly,
        actorId(req),
      ),
      "Importação concluída.",
    );
  };
  export = async (req: Request, res: Response) => {
    const format = req.query.format === "xlsx" ? "xlsx" : "csv";
    if (
      req.query.format !== undefined &&
      req.query.format !== "csv" &&
      req.query.format !== "xlsx"
    )
      throw new ApiError(
        "Formato de exportação inválido.",
        422,
        "TICKET_EXPORT_FORMAT_INVALID",
      );
    const data = await this.service.export(
      ticketFiltersSchema.parse(req.query),
      format,
    );
    res.setHeader("Content-Type", data.contentType);
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="chamados-${businessTodayIso()}.${data.extension}"`,
    );
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).send(data.buffer);
  };
  importTemplate = async (req: Request, res: Response) => {
    const format = req.query.format === "xlsx" ? "xlsx" : "csv";
    if (
      req.query.format !== undefined &&
      req.query.format !== "csv" &&
      req.query.format !== "xlsx"
    )
      throw new ApiError(
        "Formato de modelo inválido.",
        422,
        "TICKET_TEMPLATE_FORMAT_INVALID",
      );
    const data = await this.service.importTemplate(format);
    res.setHeader("Content-Type", data.contentType);
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="modelo-chamados.${data.extension}"`,
    );
    return res.status(200).send(data.buffer);
  };
}
