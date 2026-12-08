import { Prisma } from "../../generated/prisma/client.js";

import { prisma } from "../../database/prisma.js";
import { ApiError } from "../../shared/http/api-error.js";
import {
  assertActivityContext,
  assertRelocation,
  assertSupervisorAvailable,
  normalizePlannedSchedule,
  resolveOrganization,
  wouldCreateActivityDependencyCycle,
} from "../implementations/implementations.rules.js";
import {
  assertCanComplete,
  assertCanExecute,
  type Actor,
} from "./activities.authorization.js";
import {
  ActivitiesRepository,
  captureFromUnit,
} from "./activities.repository.js";
import type {
  AssignmentInput,
  CreateActivityInput,
  DetachInput,
  ListActivitiesQuery,
  PlacementInput,
  UpdateActivityInput,
  UpdateActivityPlanningInput,
} from "./activities.schemas.js";

function notFound(message: string, code: string): never {
  throw new ApiError(message, 404, code);
}

export class ActivitiesService {
  private readonly repository = new ActivitiesRepository();

  listAssignableUsers() {
    return this.repository.listAssignableUsers();
  }

  async create(input: CreateActivityInput, actorUserId?: string) {
    const id = await prisma.$transaction(async (tx) => {
      const unit = input.unitId
        ? await this.repository.findUnit(input.unitId, tx)
        : null;
      if (input.unitId && !unit)
        notFound("Unidade não encontrada.", "ACTIVITY_UNIT_NOT_FOUND");

      const organization = resolveOrganization({
        companyId: input.companyId,
        unit,
      });
      const company =
        !unit && organization.companyId
          ? await this.repository.findCompany(organization.companyId, tx)
          : null;
      if (organization.companyId && !unit && !company) {
        notFound("Cliente não encontrado.", "ACTIVITY_COMPANY_NOT_FOUND");
      }

      const stage = input.stageId
        ? await this.repository.findStage(input.stageId, tx)
        : null;
      if (input.stageId && !stage)
        notFound("Etapa não encontrada.", "ACTIVITY_STAGE_NOT_FOUND");

      const implementationId =
        input.implementationId ?? stage?.implementationId ?? null;
      if (implementationId) {
        const implementation = await this.repository.findImplementation(
          implementationId,
          tx,
        );
        if (
          implementation &&
          (implementation.status === "WAITING_ASSIGNMENT" ||
            implementation.status === "WAITING_RECEIPT")
        ) {
          throw new ApiError(
            "A implantação precisa ser recebida antes do planejamento operacional.",
            409,
            "IMPLEMENTATION_RECEIPT_REQUIRED",
          );
        }
        if (!implementation)
          notFound(
            "Implantação não encontrada.",
            "ACTIVITY_IMPLEMENTATION_NOT_FOUND",
          );
      }

      assertActivityContext({
        implementationId,
        stageId: stage?.id ?? null,
        stageImplementationId: stage?.implementationId ?? null,
      });

      const last = await this.repository.nextOrder(tx, {
        implementationId,
        stageId: stage?.id ?? null,
      });
      const captured = captureFromUnit(organization.companyId, unit);
      if (!unit && company) captured.companyTradeName = company.tradeName;

      const created = await this.repository.create(tx, {
        ...captured,
        name: input.name,
        description: input.description,
        implementationId,
        stageId: stage?.id ?? null,
        order: (last?.order ?? -1) + 1,
      });
      if (implementationId && actorUserId) {
        const actor = await tx.user.findUnique({
          where: { id: actorUserId },
          select: { id: true, name: true, email: true },
        });
        if (!actor) notFound("Usuário não encontrado.", "USER_NOT_FOUND");
        await tx.implementationEvent.create({
          data: {
            implementationId,
            actorUserId: actor.id,
            actorName: actor.name?.trim() || actor.email,
            eventType: "ACTIVITY_CREATED",
            description: `Atividade “${input.name}” criada${stage ? ` na etapa “${stage.name}”` : ""}.`,
            entityType: "ACTIVITY",
            entityId: created.id,
            newValues: {
              name: input.name,
              description: input.description,
              stageId: stage?.id ?? null,
            },
          },
        });
      }
      return created.id;
    });

    return this.findById(id);
  }

  async findAll(query: ListActivitiesQuery) {
    const page = await this.repository.findPage(query);
    return {
      items: page.items.map((item) => ({
        id: item.id,
        name: item.name,
        description: item.description,
        status: item.status,
        startedAt: item.startedAt,
        completedAt: item.completedAt,
        plannedStartAt: item.plannedStartAt,
        plannedEndAt: item.plannedEndAt,
        plannedDurationDays: item.plannedDurationDays,
        planningNotes: item.planningNotes,
        companyId: item.companyId,
        companyTradeName: item.companyTradeName,
        unitId: item.unitId,
        unitName: item.unitName,
        implementation: item.implementation,
        stage: item.stage,
        assignments: item.assignments,
        independent: item.implementationId === null,
      })),
      page: query.page,
      pageSize: query.pageSize,
      total: page.total,
      totalPages: page.total === 0 ? 0 : Math.ceil(page.total / query.pageSize),
    };
  }

  async findById(id: string) {
    const activity = await this.repository.findById(id);
    if (!activity) notFound("Atividade não encontrada.", "ACTIVITY_NOT_FOUND");
    return {
      ...activity,
      independent: activity.implementationId === null,
      supervisor:
        activity.assignments.find((item) => item.role === "SUPERVISOR") ?? null,
      executors: activity.assignments.filter(
        (item) => item.role === "EXECUTOR",
      ),
    };
  }

  async update(id: string, input: UpdateActivityInput) {
    const activity = await this.findById(id);
    await this.assertImplementationReceived(activity.implementationId);
    await this.repository.update(id, input);
    return this.findById(id);
  }

  async updatePlanning(
    actor: Actor,
    id: string,
    input: UpdateActivityPlanningInput,
  ) {
    const current = await this.repository.findById(id);
    if (!current) notFound("Atividade não encontrada.", "ACTIVITY_NOT_FOUND");
    await this.assertImplementationReceived(current.implementationId);
    const data = normalizePlannedSchedule(current, input);
    const dateChanged =
      data.plannedStartAt?.getTime() !== current.plannedStartAt?.getTime() ||
      data.plannedEndAt?.getTime() !== current.plannedEndAt?.getTime();
    if (
      dateChanged &&
      (current.plannedStartAt || current.plannedEndAt) &&
      !input.reason?.trim()
    ) {
      throw new ApiError(
        "Informe uma justificativa para alterar as datas planejadas.",
        422,
        "ACTIVITY_PLANNING_REASON_REQUIRED",
      );
    }
    const actorUser = await this.repository.findUser(actor.id);
    if (!actorUser) notFound("Usuário não encontrado.", "USER_NOT_FOUND");
    await prisma.$transaction(async (tx) => {
      await this.repository.updatePlanning(id, data, tx);
      if (current.implementationId) {
        await this.repository.createImplementationEvent(tx, {
          implementationId: current.implementationId,
          actorUserId: actor.id,
          actorName: (actorUser.name?.trim() || actorUser.email).slice(0, 150),
          eventType: "ACTIVITY_PLANNING_UPDATED",
          description: `Planejamento da atividade “${current.name}” atualizado.`,
          entityType: "ACTIVITY",
          entityId: id,
          previousValues: {
            plannedStartAt: current.plannedStartAt?.toISOString() ?? null,
            plannedEndAt: current.plannedEndAt?.toISOString() ?? null,
            plannedDurationDays: current.plannedDurationDays,
            planningNotes: current.planningNotes,
          },
          newValues: {
            plannedStartAt: data.plannedStartAt?.toISOString() ?? null,
            plannedEndAt: data.plannedEndAt?.toISOString() ?? null,
            plannedDurationDays: data.plannedDurationDays,
            planningNotes: data.planningNotes,
          },
          reason: input.reason?.trim() || null,
        });
      }
    });
    return this.findById(id);
  }

  async addDependency(
    actor: Actor,
    activityId: string,
    predecessorActivityId: string,
  ) {
    await prisma.$transaction(async (tx) => {
      const successor = await this.repository.findById(activityId, tx);
      if (!successor)
        notFound("Atividade de destino não encontrada.", "ACTIVITY_NOT_FOUND");
      const predecessor = await this.repository.findById(
        predecessorActivityId,
        tx,
      );
      if (!predecessor)
        notFound(
          "Atividade predecessora não encontrada.",
          "ACTIVITY_DEPENDENCY_PREDECESSOR_NOT_FOUND",
        );
      if (
        !successor.implementationId ||
        successor.implementationId !== predecessor.implementationId
      ) {
        throw new ApiError(
          "As atividades da dependência devem pertencer à mesma implantação.",
          422,
          "ACTIVITY_DEPENDENCY_CONTEXT_MISMATCH",
        );
      }
      await this.assertImplementationReceivedInTransaction(
        successor.implementationId,
        tx,
      );
      const edges = await this.repository.listDependencyEdges(
        successor.implementationId,
        tx,
      );
      if (
        wouldCreateActivityDependencyCycle(
          edges,
          predecessorActivityId,
          activityId,
        )
      ) {
        throw new ApiError(
          "Esta dependência criaria um ciclo no cronograma.",
          422,
          "ACTIVITY_DEPENDENCY_CYCLE",
        );
      }
      const created = await this.repository.createDependency(
        predecessorActivityId,
        activityId,
        actor.id,
        tx,
      );
      const actorUser = await this.repository.findUser(actor.id, tx);
      if (!actorUser) notFound("Usuário não encontrado.", "USER_NOT_FOUND");
      await this.repository.createImplementationEvent(tx, {
        implementationId: successor.implementationId,
        actorUserId: actor.id,
        actorName: (actorUser.name?.trim() || actorUser.email).slice(0, 150),
        eventType: "ACTIVITY_DEPENDENCY_ADDED",
        description: `“${predecessor.name}” definida como predecessora de “${successor.name}”.`,
        entityType: "ACTIVITY_DEPENDENCY",
        entityId: created.id,
        newValues: { predecessorActivityId, successorActivityId: activityId },
      });
    });
    return this.findById(activityId);
  }

  async removeDependency(
    actor: Actor,
    activityId: string,
    dependencyId: string,
  ) {
    await prisma.$transaction(async (tx) => {
      const dependency = await this.repository.findDependencyForSuccessor(
        dependencyId,
        activityId,
        tx,
      );
      if (!dependency)
        notFound(
          "Dependência não encontrada.",
          "ACTIVITY_DEPENDENCY_NOT_FOUND",
        );
      const successor = await this.repository.findById(activityId, tx);
      const predecessor = await this.repository.findById(
        dependency.predecessorActivityId,
        tx,
      );
      if (!successor?.implementationId || !predecessor?.implementationId)
        notFound("Atividade não encontrada.", "ACTIVITY_NOT_FOUND");
      await this.assertImplementationReceivedInTransaction(
        successor.implementationId,
        tx,
      );
      const actorUser = await this.repository.findUser(actor.id, tx);
      if (!actorUser) notFound("Usuário não encontrado.", "USER_NOT_FOUND");
      await this.repository.deleteDependency(dependencyId, tx);
      await this.repository.createImplementationEvent(tx, {
        implementationId: successor.implementationId,
        actorUserId: actor.id,
        actorName: (actorUser.name?.trim() || actorUser.email).slice(0, 150),
        eventType: "ACTIVITY_DEPENDENCY_REMOVED",
        description: `Dependência de “${predecessor.name}” removida de “${successor.name}”.`,
        entityType: "ACTIVITY_DEPENDENCY",
        entityId: dependencyId,
        previousValues: {
          predecessorActivityId: dependency.predecessorActivityId,
          successorActivityId: activityId,
        },
      });
    });
    return this.findById(activityId);
  }

  async assign(actor: Actor, id: string, input: AssignmentInput) {
    try {
      await prisma.$transaction(async (tx) => {
        const activity = await this.repository.findById(id, tx);
        if (!activity)
          notFound("Atividade não encontrada.", "ACTIVITY_NOT_FOUND");
        await this.assertImplementationReceivedInTransaction(
          activity.implementationId,
          tx,
        );
        if (input.role === "SUPERVISOR") {
          assertSupervisorAvailable(activity.assignments, input.userId);
        }
        const duplicate = activity.assignments.find(
          (item) => item.userId === input.userId && item.role === input.role,
        );
        if (duplicate) {
          throw new ApiError(
            "Este responsável já está atribuído com esse papel.",
            409,
            "ASSIGNMENT_DUPLICATE",
          );
        }
        const user = await this.repository.findUser(input.userId, tx);
        if (!user)
          notFound("Usuário não encontrado.", "ACTIVITY_USER_NOT_FOUND");
        await this.repository.assign(tx, {
          activityId: id,
          userId: user.id,
          userName: user.name?.trim() || user.email,
          role: input.role,
        });
        if (activity.implementationId) {
          const actingUser = await this.repository.findUser(actor.id, tx);
          if (actingUser) {
            await this.repository.createImplementationEvent(tx, {
              implementationId: activity.implementationId,
              actorUserId: actor.id,
              actorName: (actingUser.name?.trim() || actingUser.email).slice(
                0,
                150,
              ),
              eventType: "ACTIVITY_ASSIGNED",
              description: `${input.role === "SUPERVISOR" ? "Supervisor" : "Executor"} atribuÃ­do Ã  atividade â€œ${activity.name}â€.`,
              entityType: "ACTIVITY",
              entityId: id,
              newValues: {
                userId: user.id,
                userName: user.name?.trim() || user.email,
                role: input.role,
              },
            });
          }
          await tx.notification.create({
            data: {
              userId: user.id,
              type: "ACTIVITY_ASSIGNED",
              title: "Atividade atribuÃ­da",
              message: `${activity.name} foi atribuÃ­da a vocÃª na implantaÃ§Ã£o ${activity.implementation?.name ?? ""}.`,
              entityType: "ACTIVITY",
              entityId: id,
            },
          });
        }
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new ApiError(
          "Este responsável já está atribuído com esse papel.",
          409,
          "ASSIGNMENT_DUPLICATE",
        );
      }
      throw error;
    }

    return this.findById(id);
  }

  async removeAssignment(
    actor: Actor,
    activityId: string,
    assignmentId: string,
  ) {
    await prisma.$transaction(async (tx) => {
      const assignment = await tx.activityAssignment.findUnique({
        where: { id: assignmentId },
        include: {
          activity: {
            select: { id: true, name: true, implementationId: true },
          },
        },
      });
      if (!assignment || assignment.activityId !== activityId)
        notFound("Atribuição não encontrada.", "ASSIGNMENT_NOT_FOUND");
      await this.assertImplementationReceivedInTransaction(
        assignment.activity.implementationId,
        tx,
      );
      await this.repository.deleteAssignment(assignmentId, tx);
      if (assignment.activity.implementationId) {
        const actingUser = await this.repository.findUser(actor.id, tx);
        if (actingUser)
          await this.repository.createImplementationEvent(tx, {
            implementationId: assignment.activity.implementationId,
            actorUserId: actor.id,
            actorName: (actingUser.name?.trim() || actingUser.email).slice(
              0,
              150,
            ),
            eventType: "ACTIVITY_ASSIGNMENT_REMOVED",
            description: `Atribuição de ${assignment.role === "SUPERVISOR" ? "supervisor" : "executor"} removida da atividade “${assignment.activity.name}”.`,
            entityType: "ACTIVITY",
            entityId: activityId,
            previousValues: {
              userId: assignment.userId,
              userName: assignment.userName,
              role: assignment.role,
            },
          });
      }
    });
    return this.findById(activityId);
  }

  async place(actor: Actor, id: string, input: PlacementInput) {
    await prisma.$transaction(async (tx) => {
      const activity = await this.repository.findById(id, tx);
      if (!activity)
        notFound("Atividade não encontrada.", "ACTIVITY_NOT_FOUND");
      const implementation = await this.repository.findImplementation(
        input.implementationId,
        tx,
      );
      if (!implementation)
        notFound(
          "Implantação não encontrada.",
          "ACTIVITY_IMPLEMENTATION_NOT_FOUND",
        );
      if (implementation.status === "CANCELLED") {
        throw new ApiError(
          "Não é possível vincular uma atividade a uma implantação cancelada.",
          422,
          "IMPLEMENTATION_CANCELLED",
        );
      }
      if (
        implementation.status === "WAITING_ASSIGNMENT" ||
        implementation.status === "WAITING_RECEIPT"
      ) {
        throw new ApiError(
          "A implantação precisa ser recebida antes do planejamento operacional.",
          409,
          "IMPLEMENTATION_RECEIPT_REQUIRED",
        );
      }
      const stage = input.stageId
        ? await this.repository.findStage(input.stageId, tx)
        : null;
      if (input.stageId && !stage)
        notFound("Etapa não encontrada.", "ACTIVITY_STAGE_NOT_FOUND");
      assertActivityContext({
        implementationId: implementation.id,
        stageId: stage?.id ?? null,
        stageImplementationId: stage?.implementationId ?? null,
      });
      assertRelocation({
        status: activity.status,
        currentImplementationId: activity.implementationId,
        targetImplementationId: implementation.id,
        acknowledgeCompleted: input.acknowledgeCompleted,
      });
      if (activity.implementationId !== implementation.id) {
        const dependencyCount = await tx.activityDependency.count({
          where: {
            OR: [{ predecessorActivityId: id }, { successorActivityId: id }],
          },
        });
        if (dependencyCount) {
          throw new ApiError(
            "Remova as dependências da atividade antes de movê-la para outro contexto.",
            409,
            "ACTIVITY_DEPENDENCY_RELOCATION_BLOCKED",
          );
        }
      }
      const last = await this.repository.nextOrder(tx, {
        implementationId: implementation.id,
        stageId: stage?.id ?? null,
      });
      await this.repository.place(tx, id, {
        implementationId: implementation.id,
        stageId: stage?.id ?? null,
        order: (last?.order ?? -1) + 1,
      });
      const actorUser = await this.repository.findUser(actor.id, tx);
      await this.repository.addPlacement(tx, {
        activityId: id,
        fromImplementationId: activity.implementationId,
        toImplementationId: implementation.id,
        fromStageId: activity.stageId,
        toStageId: stage?.id ?? null,
        fromImplementationName: activity.implementation?.name ?? null,
        toImplementationName: implementation.name,
        fromStageName: activity.stage?.name ?? null,
        toStageName: stage?.name ?? null,
        userId: actor.id,
        userName: actorUser?.name?.trim() || actorUser?.email || "Usuário",
        reason: input.reason,
        explicitConfirmation: input.acknowledgeCompleted,
      });
    });

    return this.findById(id);
  }

  async detach(actor: Actor, id: string, input: DetachInput) {
    await prisma.$transaction(async (tx) => {
      const activity = await this.repository.findById(id, tx);
      if (!activity)
        notFound("Atividade não encontrada.", "ACTIVITY_NOT_FOUND");
      if (!activity.implementationId) {
        throw new ApiError(
          "A atividade já está independente.",
          409,
          "ACTIVITY_ALREADY_INDEPENDENT",
        );
      }
      await this.assertImplementationReceivedInTransaction(
        activity.implementationId,
        tx,
      );
      const dependencyCount = await tx.activityDependency.count({
        where: {
          OR: [{ predecessorActivityId: id }, { successorActivityId: id }],
        },
      });
      if (dependencyCount) {
        throw new ApiError(
          "Remova as dependências da atividade antes de torná-la independente.",
          409,
          "ACTIVITY_DEPENDENCY_RELOCATION_BLOCKED",
        );
      }
      assertRelocation({
        status: activity.status,
        currentImplementationId: activity.implementationId,
        targetImplementationId: null,
        acknowledgeCompleted: input.acknowledgeCompleted,
      });
      await this.repository.place(tx, id, {
        implementationId: null,
        stageId: null,
        order: 0,
      });
      const actorUser = await this.repository.findUser(actor.id, tx);
      await this.repository.addPlacement(tx, {
        activityId: id,
        fromImplementationId: activity.implementationId,
        toImplementationId: null,
        fromStageId: activity.stageId,
        toStageId: null,
        fromImplementationName: activity.implementation?.name ?? null,
        toImplementationName: null,
        fromStageName: activity.stage?.name ?? null,
        toStageName: null,
        userId: actor.id,
        userName: actorUser?.name?.trim() || actorUser?.email || "Usuário",
        reason: input.reason,
        explicitConfirmation: input.acknowledgeCompleted,
      });
    });

    return this.findById(id);
  }

  async start(actor: Actor, id: string) {
    const activity = await this.repository.findById(id);
    if (!activity) notFound("Atividade não encontrada.", "ACTIVITY_NOT_FOUND");
    await this.assertImplementationReceived(activity.implementationId);
    const blockers = activity.predecessors.filter(
      (item) => item.predecessor.status !== "COMPLETED",
    );
    if (blockers.length) {
      throw new ApiError(
        `A atividade está bloqueada pelas predecessoras: ${blockers.map((item) => item.predecessor.name).join(", ")}.`,
        409,
        "ACTIVITY_DEPENDENCIES_BLOCKED",
      );
    }
    await assertCanExecute(actor, activity.assignments);
    if (activity.status === "COMPLETED") {
      throw new ApiError(
        "A atividade já foi concluída.",
        409,
        "ACTIVITY_ALREADY_COMPLETED",
      );
    }
    if (activity.status !== "IN_PROGRESS")
      await prisma.$transaction(async (tx) => {
        const startedAt = activity.startedAt ?? new Date();
        await this.repository.setStatus(
          id,
          { status: "IN_PROGRESS", startedAt },
          tx,
        );
        if (activity.implementationId) {
          const user = await this.repository.findUser(actor.id, tx);
          if (user)
            await this.repository.createImplementationEvent(tx, {
              implementationId: activity.implementationId,
              actorUserId: actor.id,
              actorName: (user.name?.trim() || user.email).slice(0, 150),
              eventType: "ACTIVITY_STARTED",
              description: `Atividade “${activity.name}” iniciada.`,
              entityType: "ACTIVITY",
              entityId: id,
              previousValues: { status: activity.status },
              newValues: {
                status: "IN_PROGRESS",
                startedAt: startedAt.toISOString(),
              },
            });
        }
      });
    return this.findById(id);
  }

  async complete(actor: Actor, id: string) {
    const activity = await this.repository.findById(id);
    if (!activity) notFound("Atividade não encontrada.", "ACTIVITY_NOT_FOUND");
    await this.assertImplementationReceived(activity.implementationId);
    await assertCanComplete(actor, activity.assignments);
    if (activity.status === "COMPLETED") {
      throw new ApiError(
        "A atividade já foi concluída.",
        409,
        "ACTIVITY_ALREADY_COMPLETED",
      );
    }
    await prisma.$transaction(async (tx) => {
      const completedAt = new Date();
      await this.repository.setStatus(
        id,
        {
          status: "COMPLETED",
          startedAt: activity.startedAt ?? completedAt,
          completedAt,
        },
        tx,
      );
      if (activity.implementationId) {
        const user = await this.repository.findUser(actor.id, tx);
        if (user)
          await this.repository.createImplementationEvent(tx, {
            implementationId: activity.implementationId,
            actorUserId: actor.id,
            actorName: (user.name?.trim() || user.email).slice(0, 150),
            eventType: "ACTIVITY_COMPLETED",
            description: `Atividade “${activity.name}” concluída.`,
            entityType: "ACTIVITY",
            entityId: id,
            previousValues: { status: activity.status },
            newValues: {
              status: "COMPLETED",
              completedAt: completedAt.toISOString(),
            },
          });
      }
    });
    return this.findById(id);
  }

  private async assertImplementationReceived(implementationId: string | null) {
    if (!implementationId) return;
    const implementation =
      await this.repository.findImplementation(implementationId);
    if (
      implementation?.status === "WAITING_ASSIGNMENT" ||
      implementation?.status === "WAITING_RECEIPT"
    ) {
      throw new ApiError(
        "A implantação precisa ser recebida antes da execução operacional.",
        409,
        "IMPLEMENTATION_RECEIPT_REQUIRED",
      );
    }
  }

  private async assertImplementationReceivedInTransaction(
    implementationId: string | null,
    tx: Prisma.TransactionClient,
  ) {
    if (!implementationId) return;
    const implementation = await this.repository.findImplementation(
      implementationId,
      tx,
    );
    if (
      implementation?.status === "WAITING_ASSIGNMENT" ||
      implementation?.status === "WAITING_RECEIPT"
    ) {
      throw new ApiError(
        "A implantação precisa ser recebida antes da execução operacional.",
        409,
        "IMPLEMENTATION_RECEIPT_REQUIRED",
      );
    }
  }
}
