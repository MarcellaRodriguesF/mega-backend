import type { Request, Response } from "express";

import { ApiError } from "../../shared/http/api-error.js";
import { PERMISSIONS } from "../authorization/authorization.permissions.js";
import { successResponse } from "../../shared/http/api-response.js";
import {
  catalogUnitsQuerySchema,
  assignImplementationResponsibleSchema,
  confirmImplementationReceiptSchema,
  createImplementationSchema,
  listImplementationsQuerySchema,
  implementationDashboardQuerySchema,
  reorderStagesSchema,
  stageSchema,
  updateImplementationSchema,
  cancelImplementationSchema,
  completeImplementationSchema,
  updateImplementationForecastSchema,
} from "./implementations.schemas.js";
import { ImplementationsService } from "./implementations.service.js";
import { AuthorizationRepository } from "../authorization/authorization.repository.js";

function routeParam(value: string | string[] | undefined, message: string) {
  if (!value || Array.isArray(value)) {
    throw new ApiError(message, 400, "BAD_REQUEST");
  }
  return value;
}

function actorId(req: Request) {
  if (!req.user?.id) throw new ApiError("Usuário não autenticado.", 401, "AUTH_TOKEN_MISSING");
  return req.user.id;
}

export class ImplementationsController {
  private readonly service = new ImplementationsService();
  private readonly authorizationRepository = new AuthorizationRepository();

  create = async (req: Request, res: Response) => {
    const data = createImplementationSchema.parse(req.body);
    const actorUserId = req.user?.id;
    if (!actorUserId) throw new ApiError("Usuário não autenticado.", 401, "AUTH_TOKEN_MISSING");
    // Atribuir na criação não concede nada novo: exige a mesma permissão da
    // atribuição avulsa (PUT /:id/responsible).
    if (
      data.responsibleUserId &&
      !(await this.authorizationRepository.hasPermission(req.user!.accessProfileId, PERMISSIONS.IMPLEMENTATIONS_ASSIGN_RESPONSIBLE))
    ) {
      throw new ApiError(
        "Você não tem permissão para atribuir o responsável da implantação.",
        403,
        "IMPLEMENTATION_ASSIGN_FORBIDDEN",
      );
    }
    const implementation = await this.service.create(data, actorUserId);
    return successResponse(
      res,
      implementation,
      data.responsibleUserId
        ? "Implantação criada e responsável atribuído. Aguardando confirmação de recebimento."
        : "Implantação criada com sucesso.",
      201,
    );
  };

  findAll = async (req: Request, res: Response) => {
    const query = listImplementationsQuerySchema.parse(req.query);
    const implementations = await this.service.findAll(query);
    return successResponse(res, implementations, "Implantações listadas com sucesso.");
  };

  dashboard = async (req: Request, res: Response) => {
    const filters = implementationDashboardQuerySchema.parse(req.query);
    // Indicadores de atividades só para quem tem acesso ao módulo de atividades.
    const includeActivities = req.user
      ? await new AuthorizationRepository().hasPermission(req.user.accessProfileId, PERMISSIONS.ACTIVITIES)
      : false;
    return successResponse(res, await this.service.dashboard(filters, { includeActivities }), "Painel de implantações carregado.");
  };

  findById = async (req: Request, res: Response) => {
    const id = routeParam(req.params.id, "ID da implantação inválido.");
    const implementation = await this.service.findById(id);
    return successResponse(res, implementation, "Implantação encontrada com sucesso.");
  };

  update = async (req: Request, res: Response) => {
    const id = routeParam(req.params.id, "ID da implantação inválido.");
    const data = updateImplementationSchema.parse(req.body);
    const implementation = await this.service.update(id, data, actorId(req));
    return successResponse(res, implementation, "Implantação atualizada com sucesso.");
  };

  updateForecast = async (req: Request, res: Response) => {
    const id = routeParam(req.params.id, "ID da implantação inválido.");
    const actorUserId = req.user?.id;
    if (!actorUserId) throw new ApiError("Usuário não autenticado.", 401, "AUTH_TOKEN_MISSING");
    const data = updateImplementationForecastSchema.parse(req.body);
    const implementation = await this.service.updateCurrentForecast(id, actorUserId, data.currentExpectedCompletionAt, data.reason);
    return successResponse(res, implementation, "Previsão atualizada e registrada no histórico.");
  };

  cancel = async (req: Request, res: Response) => {
    const id = routeParam(req.params.id, "ID da implantação inválido.");
    const data = cancelImplementationSchema.parse(req.body ?? {});
    const implementation = await this.service.cancel(id, actorId(req), data);
    return successResponse(res, implementation, "Implantação cancelada com sucesso.");
  };

  complete = async (req: Request, res: Response) => {
    const id = routeParam(req.params.id, "ID da implantação inválido.");
    completeImplementationSchema.parse(req.body ?? {});
    const implementation = await this.service.complete(id, actorId(req));
    return successResponse(res, implementation, "Implantação concluída com sucesso.");
  };

  listPublishedTemplates = async (_req: Request, res: Response) => {
    const templates = await this.service.listPublishedTemplates();
    return successResponse(res, templates, "Templates publicados listados com sucesso.");
  };

  previewTemplate = async (req: Request, res: Response) => {
    const id = routeParam(req.params.id, "ID do template inválido.");
    const template = await this.service.previewTemplate(id);
    return successResponse(res, template, "Prévia do template carregada com sucesso.");
  };

  listUnits = async (req: Request, res: Response) => {
    const query = catalogUnitsQuerySchema.parse(req.query);
    const units = await this.service.listUnits(query);
    return successResponse(res, units, "Unidades listadas com sucesso.");
  };

  listCompanies = async (_req: Request, res: Response) => {
    const companies = await this.service.listCompanies();
    return successResponse(res, companies, "Clientes listados com sucesso.");
  };

  listResponsiblesInUse = async (_req: Request, res: Response) => {
    return successResponse(res, await this.service.listResponsiblesInUse(), "Responsáveis listados com sucesso.");
  };

  listResponsibleCandidates = async (_req: Request, res: Response) => {
    const users = await this.service.listResponsibleCandidates();
    return successResponse(
      res,
      users.map((user) => ({ id: user.id, name: user.name?.trim() || user.email, professionalFunction: user.professionalFunction?.name ?? null })),
      "Responsáveis listados com sucesso.",
    );
  };

  assignResponsible = async (req: Request, res: Response) => {
    const id = routeParam(req.params.id, "ID da implantação inválido.");
    const userId = req.user?.id;
    if (!userId) throw new ApiError("Usuário não autenticado.", 401, "AUTH_TOKEN_MISSING");
    const data = assignImplementationResponsibleSchema.parse(req.body);
    const implementation = await this.service.assignResponsible(id, data.userId, userId);
    return successResponse(res, implementation, "Responsável atribuído. Aguardando confirmação de recebimento.");
  };

  confirmReceipt = async (req: Request, res: Response) => {
    const id = routeParam(req.params.id, "ID da implantação inválido.");
    const userId = req.user?.id;
    const accessProfileId = req.user?.accessProfileId;
    if (!userId || !accessProfileId) throw new ApiError("Usuário não autenticado.", 401, "AUTH_TOKEN_MISSING");
    const data = confirmImplementationReceiptSchema.parse(req.body);
    const override = await this.authorizationRepository.hasPermission(accessProfileId, "IMPLEMENTATIONS_RECEIVE_OVERRIDE");
    const implementation = await this.service.confirmReceipt(id, userId, override, data.reason);
    return successResponse(res, implementation, "Recebimento confirmado. O planejamento operacional está liberado.");
  };

  createStage = async (req: Request, res: Response) => {
    const id = routeParam(req.params.id, "ID da implantação inválido.");
    const data = stageSchema.parse(req.body);
    const stage = await this.service.createStage(id, data, actorId(req));
    return successResponse(res, stage, "Etapa criada com sucesso.", 201);
  };

  updateStage = async (req: Request, res: Response) => {
    const id = routeParam(req.params.id, "ID da implantação inválido.");
    const stageId = routeParam(req.params.stageId, "ID da etapa inválido.");
    const data = stageSchema.parse(req.body);
    const stage = await this.service.updateStage(id, stageId, data, actorId(req));
    return successResponse(res, stage, "Etapa atualizada com sucesso.");
  };

  deleteStage = async (req: Request, res: Response) => {
    const id = routeParam(req.params.id, "ID da implantação inválido.");
    const stageId = routeParam(req.params.stageId, "ID da etapa inválido.");
    await this.service.deleteStage(id, stageId, actorId(req));
    return successResponse(res, null, "Etapa removida com sucesso.");
  };

  reorderStages = async (req: Request, res: Response) => {
    const id = routeParam(req.params.id, "ID da implantação inválido.");
    const data = reorderStagesSchema.parse(req.body);
    await this.service.reorderStages(id, data, actorId(req));
    return successResponse(res, null, "Etapas reordenadas com sucesso.");
  };
}
