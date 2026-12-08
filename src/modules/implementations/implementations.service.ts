import { Prisma } from "../../generated/prisma/client.js";

import { prisma } from "../../database/prisma.js";
import { ApiError } from "../../shared/http/api-error.js";
import { assertSameIdSet } from "../templates/templates.rules.js";
import {
  captureFromUnit,
  ImplementationsRepository,
} from "./implementations.repository.js";
import {
  assertImplementationTemplatePublished,
  assertTemplateHasExecutableStructure,
  assertResponsibleCanBeAssigned,
  resolveReceiptOverride,
  resolveOrganization,
} from "./implementations.rules.js";
import type {
  CatalogUnitsQuery,
  CreateImplementationInput,
  ImplementationDashboardQuery,
  ListImplementationsQuery,
  ReorderStagesInput,
  StageInput,
  UpdateImplementationInput,
} from "./implementations.schemas.js";
import {
  buildImplementationSnapshot,
  listReferencedFormTemplateIds,
} from "./implementations.snapshot.js";
import {
  toCatalogTemplate,
  toImplementationDetail,
  toImplementationSummary,
  toUnitContext,
} from "./implementations.presenter.js";

function notFound(message: string, code: string): never {
  throw new ApiError(message, 404, code);
}

export class ImplementationsService {
  private readonly repository = new ImplementationsRepository();

  async create(input: CreateImplementationInput) {
    try {
      const id = await prisma.$transaction(async (tx) => {
        const unit = input.unitId
          ? await this.repository.findUnitContext(input.unitId, tx)
          : null;
        if (input.unitId && !unit) {
          notFound("Unidade não encontrada.", "IMPLEMENTATION_UNIT_NOT_FOUND");
        }

        const organization = resolveOrganization({
          companyId: input.companyId,
          unit,
        });
        const company =
          !unit && organization.companyId
            ? await this.repository.findCompany(organization.companyId, tx)
            : null;
        if (organization.companyId && !unit && !company) {
          notFound("Cliente não encontrado.", "IMPLEMENTATION_COMPANY_NOT_FOUND");
        }

        let snapshot = null;
        if (input.templateId) {
          const template = await this.repository.findTemplateForCopy(input.templateId, tx);
          if (!template) {
            notFound("Template não encontrado.", "IMPLEMENTATION_TEMPLATE_NOT_FOUND");
          }
          assertImplementationTemplatePublished(template.status);
          assertTemplateHasExecutableStructure(template);
          const forms = await this.repository.findFormsForCopy(
            listReferencedFormTemplateIds(template),
            tx,
          );
          snapshot = buildImplementationSnapshot(template, forms);
        }

        const captured = captureFromUnit(organization.companyId, unit);
        if (!unit && company) captured.companyTradeName = company.tradeName;

        const created = await this.repository.createFromSnapshot(tx, {
          name: input.name,
          description: input.description,
          originalExpectedCompletionAt: input.originalExpectedCompletionAt
            ? new Date(`${input.originalExpectedCompletionAt}T00:00:00.000Z`)
            : null,
          commercialNotes: input.commercialNotes ?? null,
          templateId: input.templateId,
          captured,
          snapshot,
        });
        return created.id;
      });

      return this.findById(id);
    } catch (error) {
      if (error instanceof ApiError) throw error;
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === "P2002" || error.code === "P2003")
      ) {
        throw new ApiError(
          "Não foi possível copiar a estrutura do template.",
          409,
          "IMPLEMENTATION_SNAPSHOT_CONFLICT",
        );
      }
      throw error;
    }
  }

  async findAll(query: ListImplementationsQuery) {
    const page = await this.repository.findPage(query);
    return {
      items: page.items.map((item) =>
        toImplementationSummary({
          ...item,
          completedActivityCount:
            page.completedActivityCountByImplementationId[item.id] ?? 0,
        }),
      ),
      page: query.page,
      pageSize: query.pageSize,
      total: page.total,
      totalPages: page.total === 0 ? 0 : Math.ceil(page.total / query.pageSize),
    };
  }

  async dashboard(filters: ImplementationDashboardQuery) {
    const rows = await this.repository.findDashboardRows();
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const isActive = (status: string) => status === "IN_PROGRESS";
    const flatten = (row: typeof rows[number]) => [...row.activities, ...row.stages.flatMap((stage) => stage.activities)];
    const progress = (row: typeof rows[number]) => {
      const activities = flatten(row);
      return activities.length ? Math.round(activities.filter((activity) => activity.status === "COMPLETED").length * 100 / activities.length) : 0;
    };
    const selectedRows = rows.filter((row) => {
      if (filters.responsibleId && row.responsibleUser?.id !== filters.responsibleId) return false;
      if (filters.companyId && row.companyId !== filters.companyId) return false;
      if (filters.unitId && row.unitId !== filters.unitId) return false;
      if (filters.status && row.status !== filters.status) return false;
      if (filters.from && (!row.currentExpectedCompletionAt || row.currentExpectedCompletionAt < new Date(`${filters.from}T00:00:00.000Z`))) return false;
      if (filters.to && (!row.currentExpectedCompletionAt || row.currentExpectedCompletionAt > new Date(`${filters.to}T23:59:59.999Z`))) return false;
      if (filters.deadline === "OVERDUE" && !(isActive(row.status) && row.currentExpectedCompletionAt && row.currentExpectedCompletionAt < today)) return false;
      if (filters.deadline === "ON_TIME" && !(isActive(row.status) && row.currentExpectedCompletionAt && row.currentExpectedCompletionAt >= today)) return false;
      if (filters.deadline === "NO_FORECAST" && !(isActive(row.status) && !row.currentExpectedCompletionAt)) return false;
      if (filters.deadline === "COMPLETED" && row.status !== "COMPLETED") return false;
      return true;
    });
    const overdue = selectedRows.filter((row) => isActive(row.status) && row.currentExpectedCompletionAt && row.currentExpectedCompletionAt < today);
    const attention = overdue.slice(0, 50).map((row) => ({
      id: row.id,
      name: row.name,
      status: row.status,
      companyName: row.companyTradeName,
      unitName: row.unitName,
      responsible: row.responsibleUser?.name?.trim() || row.responsibleUser?.email || null,
      originalExpectedCompletionAt: row.originalExpectedCompletionAt,
      currentExpectedCompletionAt: row.currentExpectedCompletionAt,
      daysLate: Math.floor((today.getTime() - row.currentExpectedCompletionAt!.getTime()) / 86_400_000),
      progress: progress(row),
    }));
    return {
      counts: {
        active: selectedRows.filter((row) => isActive(row.status)).length,
        overdue: overdue.length,
        onTime: selectedRows.filter((row) => isActive(row.status) && row.currentExpectedCompletionAt && row.currentExpectedCompletionAt >= today).length,
        awaitingAssignment: selectedRows.filter((row) => row.status === "WAITING_ASSIGNMENT").length,
        awaitingReceipt: selectedRows.filter((row) => row.status === "WAITING_RECEIPT").length,
        completed: selectedRows.filter((row) => row.status === "COMPLETED").length,
      },
      attention,
      riskCriteria: null as null,
      filterOptions: {
        responsibles: Array.from(new Map(rows.filter((row) => row.responsibleUser).map((row) => [row.responsibleUser!.id, { id: row.responsibleUser!.id, name: row.responsibleUser!.name?.trim() || row.responsibleUser!.email }])).values()),
        companies: Array.from(new Map(rows.filter((row) => row.companyId && row.companyTradeName).map((row) => [row.companyId!, { id: row.companyId!, name: row.companyTradeName! }])).values()),
        units: Array.from(new Map(rows.filter((row) => row.unitId && row.unitName).map((row) => [row.unitId!, { id: row.unitId!, name: row.unitName! }])).values()),
      },
    };
  }

  async findById(id: string) {
    const implementation = await this.repository.findById(id);
    if (!implementation) notFound("Implantação não encontrada.", "IMPLEMENTATION_NOT_FOUND");
    const liveUnit = implementation.unitId
      ? await this.repository.findUnitContext(implementation.unitId)
      : null;
    return toImplementationDetail(implementation, liveUnit);
  }

  async listResponsibleCandidates() {
    return this.repository.listResponsibleCandidates();
  }

  async assignResponsible(implementationId: string, responsibleUserId: string, actorUserId: string) {
    await prisma.$transaction(async (tx) => {
      const current = await this.repository.findById(implementationId, tx);
      if (!current) notFound("Implantação não encontrada.", "IMPLEMENTATION_NOT_FOUND");
      assertResponsibleCanBeAssigned(current.status);
      if (current.responsibleUserId === responsibleUserId) {
        throw new ApiError("Este usuário já é o responsável atual.", 409, "IMPLEMENTATION_RESPONSIBLE_UNCHANGED");
      }
      const responsible = await this.repository.findActiveUser(responsibleUserId, tx);
      if (!responsible) notFound("Responsável ativo não encontrado.", "IMPLEMENTATION_RESPONSIBLE_NOT_FOUND");
      const responsiblePermissions = responsible.accessProfile.profilePermissions.map((item) => item.permission.code);
      if (!responsiblePermissions.includes("IMPLEMENTATIONS_ACCESS") || !responsiblePermissions.includes("IMPLEMENTATIONS_RECEIVE")) {
        throw new ApiError("O usuário selecionado precisa ter acesso às implantações e permissão para confirmar recebimento.", 422, "IMPLEMENTATION_RESPONSIBLE_NOT_ELIGIBLE");
      }
      const actor = await this.repository.findActiveUser(actorUserId, tx);
      if (!actor) notFound("Usuário autenticado não encontrado.", "USER_NOT_FOUND");
      const previous = current.responsibleUserId
        ? await this.repository.findActiveUser(current.responsibleUserId, tx)
        : null;
      await this.repository.assignResponsible(tx, {
        implementationId,
        responsibleUserId: responsible.id,
        actorUserId: actor.id,
        actorName: (actor.name?.trim() || actor.email).slice(0, 150),
        responsibleName: (responsible.name?.trim() || responsible.email).slice(0, 150),
        implementationName: current.name,
        previousResponsibleUserId: current.responsibleUserId,
        previousResponsibleName: (previous?.name?.trim() || previous?.email || "").slice(0, 150) || null,
        assignedAt: new Date(),
      });
    });
    return this.findById(implementationId);
  }

  async confirmReceipt(implementationId: string, actorUserId: string, hasOverridePermission: boolean, reason?: string) {
    await prisma.$transaction(async (tx) => {
      const implementation = await this.repository.findById(implementationId, tx);
      if (!implementation) notFound("Implantação não encontrada.", "IMPLEMENTATION_NOT_FOUND");
      const isOverride = resolveReceiptOverride({
        status: implementation.status,
        responsibleUserId: implementation.responsibleUserId,
        actorUserId,
        hasOverridePermission,
        reason,
      });
      const actor = await this.repository.findActiveUser(actorUserId, tx);
      if (!actor) notFound("Usuário autenticado não encontrado.", "USER_NOT_FOUND");
      await this.repository.confirmReceipt(tx, {
        implementationId,
        actorUserId,
        actorName: (actor.name?.trim() || actor.email).slice(0, 150),
        receivedAt: new Date(),
        overrideReason: isOverride ? reason?.trim() : undefined,
      });
    });
    return this.findById(implementationId);
  }

  async update(id: string, input: UpdateImplementationInput) {
    await this.findById(id);
    await this.repository.update(id, input);
    return this.findById(id);
  }

  async updateCurrentForecast(id: string, actorUserId: string, currentExpectedCompletionAt: string | null, reason: string) {
    await prisma.$transaction(async (tx) => {
      const current = await this.repository.findById(id, tx);
      if (!current) notFound("Implantação não encontrada.", "IMPLEMENTATION_NOT_FOUND");
      const actor = await this.repository.findActiveUser(actorUserId, tx);
      if (!actor) notFound("Usuário autenticado não encontrado.", "USER_NOT_FOUND");
      const previous = current.currentExpectedCompletionAt;
      const next = currentExpectedCompletionAt ? new Date(`${currentExpectedCompletionAt}T00:00:00.000Z`) : null;
      if ((previous?.getTime() ?? null) === (next?.getTime() ?? null)) {
        throw new ApiError("A previsão atual já possui essa data.", 409, "IMPLEMENTATION_FORECAST_UNCHANGED");
      }
      await this.repository.updateCurrentForecast(id, next, tx);
      await tx.implementationEvent.create({ data: {
        implementationId: id,
        actorUserId,
        actorName: (actor.name?.trim() || actor.email).slice(0, 150),
        eventType: "IMPLEMENTATION_FORECAST_UPDATED",
        description: "Previsão operacional de conclusão revisada.",
        entityType: "IMPLEMENTATION",
        entityId: id,
        previousValues: { currentExpectedCompletionAt: previous?.toISOString().slice(0, 10) ?? null },
        newValues: { currentExpectedCompletionAt: next?.toISOString().slice(0, 10) ?? null },
        reason,
      } });
    });
    return this.findById(id);
  }

  async cancel(id: string, actorUserId: string) {
    await prisma.$transaction(async (tx) => {
      const current = await this.repository.findById(id, tx);
      if (!current) notFound("Implantação não encontrada.", "IMPLEMENTATION_NOT_FOUND");
      if (current.status === "CANCELLED") {
        throw new ApiError("A implantação já está cancelada.", 409, "IMPLEMENTATION_ALREADY_CANCELLED");
      }
      await this.repository.cancel(id, tx);
      await this.logEvent(tx, id, actorUserId, "IMPLEMENTATION_CANCELLED", "Implantação cancelada.", "IMPLEMENTATION", id, { status: current.status }, { status: "CANCELLED" });
    });
    return this.findById(id);
  }

  async listPublishedTemplates() {
    const templates = await this.repository.findPublishedTemplates();
    return templates.map(toCatalogTemplate);
  }

  async previewTemplate(id: string) {
    const template = await this.repository.findTemplatePreview(id);
    if (!template) notFound("Template não encontrado.", "IMPLEMENTATION_TEMPLATE_NOT_FOUND");
    assertImplementationTemplatePublished(template.status);
    return {
      id: template.id,
      name: template.name,
      description: template.description,
      stages: template.stages.map((stage) => ({
        id: stage.id,
        name: stage.name,
        description: stage.description,
        order: stage.order,
        activities: stage.activities.map((activity) => ({
          id: activity.id,
          name: activity.name,
          description: activity.description,
          order: activity.order,
          requirements: activity.requirements.map((requirement) => ({
            id: requirement.id,
            type: requirement.type,
            isRequired: requirement.isRequired,
          })),
        })),
      })),
    };
  }

  async listUnits(query: CatalogUnitsQuery) {
    const units = await this.repository.findCatalogUnits(query.companyId);
    return units.map(toUnitContext);
  }

  async listCompanies() {
    return this.repository.findCatalogCompanies();
  }

  async createStage(implementationId: string, input: StageInput, actorUserId: string) {
    return prisma.$transaction(async (tx) => {
      const implementation = await this.repository.findById(implementationId, tx);
      if (!implementation) notFound("Implantação não encontrada.", "IMPLEMENTATION_NOT_FOUND");
      this.assertOperationalPlanningAllowed(implementation.status);
      const last = await this.repository.nextStageOrder(implementationId, tx);
      const stage = await this.repository.createStage(tx, {
        implementationId,
        name: input.name,
        description: input.description,
        plannedStartAt: input.plannedStartAt ? new Date(`${input.plannedStartAt}T00:00:00.000Z`) : null,
        plannedEndAt: input.plannedEndAt ? new Date(`${input.plannedEndAt}T00:00:00.000Z`) : null,
        order: (last?.order ?? -1) + 1,
      });
      await this.logEvent(tx, implementationId, actorUserId, "STAGE_CREATED", `Etapa “${stage.name}” criada.`, "IMPLEMENTATION_STAGE", stage.id, null, { name: stage.name, description: stage.description, plannedStartAt: stage.plannedStartAt?.toISOString() ?? null, plannedEndAt: stage.plannedEndAt?.toISOString() ?? null, order: stage.order });
      return stage;
    });
  }

  async updateStage(implementationId: string, stageId: string, input: StageInput, actorUserId: string) {
    return prisma.$transaction(async (tx) => {
      const stage = await this.requireStage(implementationId, stageId, tx);
      await this.assertImplementationOperational(stage.implementationId, tx);
      const updated = await this.repository.updateStage(tx, stage.id, {
        name: input.name,
        description: input.description,
        plannedStartAt: input.plannedStartAt ? new Date(`${input.plannedStartAt}T00:00:00.000Z`) : null,
        plannedEndAt: input.plannedEndAt ? new Date(`${input.plannedEndAt}T00:00:00.000Z`) : null,
      });
      await this.logEvent(tx, implementationId, actorUserId, "STAGE_UPDATED", `Etapa “${updated.name}” atualizada.`, "IMPLEMENTATION_STAGE", stage.id, { name: stage.name, description: stage.description, plannedStartAt: stage.plannedStartAt?.toISOString() ?? null, plannedEndAt: stage.plannedEndAt?.toISOString() ?? null }, { name: updated.name, description: updated.description, plannedStartAt: updated.plannedStartAt?.toISOString() ?? null, plannedEndAt: updated.plannedEndAt?.toISOString() ?? null });
      return updated;
    });
  }

  async deleteStage(implementationId: string, stageId: string, actorUserId: string) {
    await prisma.$transaction(async (tx) => {
      const stage = await this.requireStage(implementationId, stageId, tx);
      await this.assertImplementationOperational(implementationId, tx);
      await this.repository.deleteStage(tx, stageId, implementationId);
      await this.logEvent(tx, implementationId, actorUserId, "STAGE_DELETED", `Etapa “${stage.name}” removida; atividades relacionadas foram preservadas como atividades diretas.`, "IMPLEMENTATION_STAGE", stageId, { name: stage.name, description: stage.description, order: stage.order });
    });
  }

  async reorderStages(implementationId: string, input: ReorderStagesInput, actorUserId: string) {
    await prisma.$transaction(async (tx) => {
      const implementation = await this.repository.findById(implementationId, tx);
      if (!implementation) notFound("Implantação não encontrada.", "IMPLEMENTATION_NOT_FOUND");
      this.assertOperationalPlanningAllowed(implementation.status);
      const stages = await this.repository.listStageIds(implementationId, tx);
      assertSameIdSet(stages.map((stage) => stage.id), input.ids);
      for (const [order, id] of input.ids.entries()) {
        await this.repository.setStageOrder(tx, id, -(order + 1));
      }
      for (const [order, id] of input.ids.entries()) {
        await this.repository.setStageOrder(tx, id, order);
      }
      await this.logEvent(tx, implementationId, actorUserId, "STAGES_REORDERED", "Ordem das etapas atualizada.", "IMPLEMENTATION", implementationId, { stageIds: stages.map((stage) => stage.id) }, { stageIds: input.ids });
    });
  }

  private async logEvent(tx: Prisma.TransactionClient, implementationId: string, actorUserId: string, eventType: string, description: string, entityType: string, entityId: string, previousValues?: Prisma.InputJsonValue | null, newValues?: Prisma.InputJsonValue | null) {
    const actor = await tx.user.findUnique({ where: { id: actorUserId }, select: { id: true, name: true, email: true } });
    if (!actor) throw new ApiError("Usuário não encontrado.", 404, "USER_NOT_FOUND");
    await tx.implementationEvent.create({ data: {
      implementationId,
      actorUserId: actor.id,
      actorName: actor.name?.trim() || actor.email,
      eventType,
      description,
      entityType,
      entityId,
      previousValues: previousValues ?? Prisma.DbNull,
      newValues: newValues ?? Prisma.DbNull,
    } });
  }

  private async requireStage(
    implementationId: string,
    stageId: string,
    db?: Parameters<ImplementationsRepository["findStage"]>[1],
  ) {
    const stage = await this.repository.findStage(stageId, db);
    if (!stage || stage.implementationId !== implementationId) {
      notFound("Etapa não encontrada.", "IMPLEMENTATION_STAGE_NOT_FOUND");
    }
    return stage;
  }

  private async assertImplementationOperational(implementationId: string, db?: Parameters<ImplementationsRepository["findById"]>[1]) {
    const implementation = await this.repository.findById(implementationId, db);
    if (!implementation) notFound("Implantação não encontrada.", "IMPLEMENTATION_NOT_FOUND");
    this.assertOperationalPlanningAllowed(implementation.status);
  }

  private assertOperationalPlanningAllowed(status: string) {
    if (status === "WAITING_ASSIGNMENT" || status === "WAITING_RECEIPT") {
      throw new ApiError("O planejamento operacional só pode ser alterado após a confirmação de recebimento.", 409, "IMPLEMENTATION_RECEIPT_REQUIRED");
    }
  }
}
