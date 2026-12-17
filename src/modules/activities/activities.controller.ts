import type { Request, Response } from "express";

import { ApiError } from "../../shared/http/api-error.js";
import { successResponse } from "../../shared/http/api-response.js";
import {
  activityCentralFiltersSchema,
  activityHistoryQuerySchema,
  assignmentSchema,
  createActivitySchema,
  detachSchema,
  listActivitiesQuerySchema,
  placementSchema,
  updateActivitySchema,
  updateActivityPlanningSchema,
  activityDependencySchema,
} from "./activities.schemas.js";
import { ActivitiesService } from "./activities.service.js";

function routeParam(value: string | string[] | undefined, message: string) {
  if (!value || Array.isArray(value)) throw new ApiError(message, 400, "BAD_REQUEST");
  return value;
}

function actor(req: Request) {
  if (!req.user) throw new ApiError("Usuário não autenticado.", 401, "AUTH_TOKEN_MISSING");
  return req.user;
}

export class ActivitiesController {
  private readonly service = new ActivitiesService();

  listAssignableUsers = async (_req: Request, res: Response) => {
    const users = await this.service.listAssignableUsers();
    return successResponse(res, users, "Usuários listados com sucesso.");
  };

  create = async (req: Request, res: Response) => {
    const data = createActivitySchema.parse(req.body);
    const activity = await this.service.create(data, actor(req).id);
    return successResponse(res, activity, "Atividade criada com sucesso.", 201);
  };

  findAll = async (req: Request, res: Response) => {
    const query = listActivitiesQuerySchema.parse(req.query);
    const activities = await this.service.findAll(actor(req), query);
    return successResponse(res, activities, "Atividades listadas com sucesso.");
  };

  summary = async (req: Request, res: Response) => {
    const filters = activityCentralFiltersSchema.parse(req.query);
    const summary = await this.service.summary(actor(req), filters);
    return successResponse(res, summary, "Resumo das atividades calculado com sucesso.");
  };

  centralCatalog = async (_req: Request, res: Response) => {
    const catalog = await this.service.centralCatalog();
    return successResponse(res, catalog, "Opções de filtro listadas com sucesso.");
  };

  history = async (req: Request, res: Response) => {
    const id = routeParam(req.params.id, "ID da atividade inválido.");
    const query = activityHistoryQuerySchema.parse(req.query);
    const history = await this.service.history(id, query);
    return successResponse(res, history, "Histórico da atividade listado com sucesso.");
  };

  findById = async (req: Request, res: Response) => {
    const id = routeParam(req.params.id, "ID da atividade inválido.");
    const activity = await this.service.findById(id, actor(req));
    return successResponse(res, activity, "Atividade encontrada com sucesso.");
  };

  update = async (req: Request, res: Response) => {
    const id = routeParam(req.params.id, "ID da atividade inválido.");
    const data = updateActivitySchema.parse(req.body);
    const activity = await this.service.update(id, data, actor(req));
    return successResponse(res, activity, "Atividade atualizada com sucesso.");
  };


  updatePlanning = async (req: Request, res: Response) => {
    const id = routeParam(req.params.id, "ID da atividade inválido.");
    const activity = await this.service.updatePlanning(actor(req), id, updateActivityPlanningSchema.parse(req.body));
    return successResponse(res, activity, "Planejamento da atividade atualizado com sucesso.");
  };
  addDependency = async (req: Request, res: Response) => {
    const id = routeParam(req.params.id, "ID da atividade inválido.");
    const data = activityDependencySchema.parse(req.body);
    const activity = await this.service.addDependency(actor(req), id, data.predecessorActivityId);
    return successResponse(res, activity, "Dependência adicionada ao cronograma.", 201);
  };

  removeDependency = async (req: Request, res: Response) => {
    const id = routeParam(req.params.id, "ID da atividade inválido.");
    const dependencyId = routeParam(req.params.dependencyId, "ID da dependência inválido.");
    const activity = await this.service.removeDependency(actor(req), id, dependencyId);
    return successResponse(res, activity, "Dependência removida do cronograma.");
  };



  assign = async (req: Request, res: Response) => {
    const id = routeParam(req.params.id, "ID da atividade inválido.");
    const data = assignmentSchema.parse(req.body);
    const activity = await this.service.assign(actor(req), id, data);
    return successResponse(res, activity, "Responsável atribuído com sucesso.", 201);
  };

  removeAssignment = async (req: Request, res: Response) => {
    const id = routeParam(req.params.id, "ID da atividade inválido.");
    const assignmentId = routeParam(req.params.assignmentId, "ID da atribuição inválido.");
    const activity = await this.service.removeAssignment(actor(req), id, assignmentId);
    return successResponse(res, activity, "Atribuição removida com sucesso.");
  };

  place = async (req: Request, res: Response) => {
    const id = routeParam(req.params.id, "ID da atividade inválido.");
    const data = placementSchema.parse(req.body);
    const activity = await this.service.place(actor(req), id, data);
    return successResponse(res, activity, "Atividade vinculada com sucesso.");
  };

  detach = async (req: Request, res: Response) => {
    const id = routeParam(req.params.id, "ID da atividade inválido.");
    const data = detachSchema.parse(req.body);
    const activity = await this.service.detach(actor(req), id, data);
    return successResponse(res, activity, "Atividade desvinculada com sucesso.");
  };

  start = async (req: Request, res: Response) => {
    const id = routeParam(req.params.id, "ID da atividade inválido.");
    const activity = await this.service.start(actor(req), id);
    return successResponse(res, activity, "Execução iniciada com sucesso.");
  };

  complete = async (req: Request, res: Response) => {
    const id = routeParam(req.params.id, "ID da atividade inválido.");
    const activity = await this.service.complete(actor(req), id);
    return successResponse(res, activity, "Atividade concluída com sucesso.");
  };
}
