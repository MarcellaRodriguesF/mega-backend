import type { Request, Response } from "express";
import { z } from "zod";

import { ApiError } from "../../shared/http/api-error.js";
import { successResponse } from "../../shared/http/api-response.js";
import { buildContentDisposition } from "../../shared/storage/content-disposition.js";
import { streamStoredFile } from "../../shared/storage/stream-stored-file.js";
import { renderDailyReportsPdf } from "./daily-reports.pdf.js";
import {
  activityExecutionsQuerySchema,
  catalogImplementationQuerySchema,
  createDailyReportSchema,
  exportPdfQuerySchema,
  laborSuggestionsQuerySchema,
  listDailyReportsQuerySchema,
  previousLaborQuerySchema,
  photoFieldsSchema,
  reasonSchema,
  reviewDecisionSchema,
  saveDailyReportContentSchema,
  updatePhotoSchema,
  updateWeatherConditionSchema,
  weatherConditionSchema,
} from "./daily-reports.schemas.js";
import { DailyReportsService, type Actor } from "./daily-reports.service.js";

const uuidParam = z.uuid();
const historyQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

function param(req: Request, name: string, label: string) {
  const value = req.params[name];
  const parsed = uuidParam.safeParse(value);
  if (!parsed.success) throw new ApiError(`${label} inválido.`, 400, "BAD_REQUEST");
  return parsed.data;
}

function actor(req: Request): Actor {
  if (!req.user?.id) throw new ApiError("Usuário não autenticado.", 401, "AUTH_TOKEN_INVALID");
  return { id: req.user.id, accessProfileId: req.user.accessProfileId };
}

export class DailyReportsController {
  private readonly service = new DailyReportsService();

  list = async (req: Request, res: Response) => {
    const query = listDailyReportsQuerySchema.parse(req.query);
    return successResponse(res, await this.service.list(query, actor(req)), "Diários listados com sucesso.");
  };

  findById = async (req: Request, res: Response) => {
    return successResponse(res, await this.service.findById(param(req, "id", "ID do diário"), actor(req)), "Diário carregado com sucesso.");
  };

  create = async (req: Request, res: Response) => {
    const report = await this.service.create(createDailyReportSchema.parse(req.body), actor(req));
    return successResponse(res, report, "Diário de obra aberto com sucesso.", 201);
  };

  saveContent = async (req: Request, res: Response) => {
    const report = await this.service.saveContent(param(req, "id", "ID do diário"), saveDailyReportContentSchema.parse(req.body), actor(req));
    return successResponse(res, report, "Diário salvo.");
  };

  submit = async (req: Request, res: Response) => {
    return successResponse(res, await this.service.submit(param(req, "id", "ID do diário"), actor(req)), "Diário enviado para análise.");
  };

  approve = async (req: Request, res: Response) => {
    const { notes } = reviewDecisionSchema.parse(req.body ?? {});
    return successResponse(res, await this.service.approve(param(req, "id", "ID do diário"), notes, actor(req)), "Diário aprovado.");
  };

  reject = async (req: Request, res: Response) => {
    const { reason } = reasonSchema.parse(req.body);
    return successResponse(res, await this.service.reject(param(req, "id", "ID do diário"), reason, actor(req)), "Diário reprovado.");
  };

  rectify = async (req: Request, res: Response) => {
    const { reason } = reasonSchema.parse(req.body);
    return successResponse(res, await this.service.rectify(param(req, "id", "ID do diário"), reason, actor(req)), "Retificação aberta.");
  };

  delete = async (req: Request, res: Response) => {
    await this.service.delete(param(req, "id", "ID do diário"), actor(req));
    return successResponse(res, null, "Diário excluído.");
  };

  history = async (req: Request, res: Response) => {
    const query = historyQuerySchema.parse(req.query);
    return successResponse(res, await this.service.history(param(req, "id", "ID do diário"), query.page, query.pageSize), "Histórico listado com sucesso.");
  };

  revisions = async (req: Request, res: Response) => {
    return successResponse(res, await this.service.revisions(param(req, "id", "ID do diário")), "Revisões listadas com sucesso.");
  };

  addPhoto = async (req: Request, res: Response) => {
    const file = req.file;
    if (!file?.buffer) throw new ApiError("Selecione uma fotografia.", 422, "FILE_REQUIRED");
    const fields = photoFieldsSchema.parse(req.body ?? {});
    const photo = await this.service.addPhoto(param(req, "id", "ID do diário"), fields, { buffer: file.buffer, originalName: file.originalname }, actor(req));
    return successResponse(res, photo, "Fotografia adicionada.", 201);
  };

  updatePhoto = async (req: Request, res: Response) => {
    const photo = await this.service.updatePhoto(param(req, "id", "ID do diário"), param(req, "photoId", "ID da fotografia"), updatePhotoSchema.parse(req.body), actor(req));
    return successResponse(res, photo, "Fotografia atualizada.");
  };

  deletePhoto = async (req: Request, res: Response) => {
    await this.service.deletePhoto(param(req, "id", "ID do diário"), param(req, "photoId", "ID da fotografia"), actor(req));
    return successResponse(res, null, "Fotografia removida.");
  };

  photoFile = async (req: Request, res: Response) => {
    const file = await this.service.openPhoto(param(req, "id", "ID do diário"), param(req, "photoId", "ID da fotografia"), {
      includeDeleted: req.query.revision === "1",
    });
    streamStoredFile(res, file);
  };

  catalogImplementations = async (_req: Request, res: Response) => {
    return successResponse(res, await this.service.catalogImplementations(), "Obras listadas com sucesso.");
  };

  weatherConditions = async (req: Request, res: Response) => {
    return successResponse(res, await this.service.weatherConditions(req.query.includeInactive === "true"), "Condições climáticas listadas.");
  };

  createWeatherCondition = async (req: Request, res: Response) => {
    return successResponse(res, await this.service.createWeatherCondition(weatherConditionSchema.parse(req.body)), "Condição climática criada.", 201);
  };

  updateWeatherCondition = async (req: Request, res: Response) => {
    const condition = await this.service.updateWeatherCondition(param(req, "id", "ID da condição"), updateWeatherConditionSchema.parse(req.body));
    return successResponse(res, condition, "Condição climática atualizada.");
  };

  catalogCompanies = async (_req: Request, res: Response) => {
    return successResponse(res, await this.service.catalogCompanies(), "Clientes listados com sucesso.");
  };

  previousLabor = async (req: Request, res: Response) => {
    const query = previousLaborQuerySchema.parse(req.query);
    return successResponse(res, await this.service.previousLabor(query, actor(req)), "Último diário com mão de obra consultado.");
  };

  laborSuggestions = async (req: Request, res: Response) => {
    const query = laborSuggestionsQuerySchema.parse(req.query);
    return successResponse(res, await this.service.laborSuggestions(query, actor(req)), "Sugestões de mão de obra listadas.");
  };

  plannedActivities = async (req: Request, res: Response) => {
    const { implementationId } = catalogImplementationQuerySchema.parse(req.query);
    return successResponse(res, await this.service.plannedActivities(implementationId), "Atividades planejadas listadas.");
  };

  activityExecutions = async (req: Request, res: Response) => {
    const { activityId } = activityExecutionsQuerySchema.parse(req.query);
    return successResponse(res, await this.service.activityExecutions(activityId), "Execuções listadas.");
  };

  /** Relatório individual de um dia. */
  reportPdf = async (req: Request, res: Response) => {
    const data = await this.service.pdfDataForReport(param(req, "id", "ID do diário"));
    await this.sendPdf(res, data, undefined);
  };

  /** Relatório consolidado de um período ou completo da obra (sem período). */
  exportPdf = async (req: Request, res: Response) => {
    const query = exportPdfQuerySchema.parse(req.query);
    const data = await this.service.pdfDataForPeriod(query);
    await this.sendPdf(res, data, query.title);
  };

  private async sendPdf(res: Response, data: Awaited<ReturnType<DailyReportsService["pdfDataForReport"]>>, title: string | undefined) {
    res.status(200);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", buildContentDisposition("attachment", data.fileName));
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Access-Control-Expose-Headers", "Content-Disposition");
    await renderDailyReportsPdf(
      {
        title: title || data.title,
        clientName: data.clientName,
        period: data.period,
        reports: data.reports,
      },
      res,
      (photoId) => this.service.photoBuffer(photoId),
    );
  }
}
