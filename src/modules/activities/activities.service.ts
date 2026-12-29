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
import { operationalToday } from "../implementations/implementation-deadline.js";
import { dispatchNotifications } from "../notifications/notification-dispatcher.js";
import { activityNotifications } from "../notifications/notification-messages.js";
import {
  assertImplementationOperation,
  assertImplementationOperationLocked,
  lockImplementationStatus,
} from "../implementations/implementation-lifecycle.js";
import {
  assertCanComplete,
  assertCanExecute,
  permissionCodesOf,
  type Actor,
} from "./activities.authorization.js";
import {
  buildCentralWhere,
  resolveCompleteBlock,
  resolveStartBlock,
  situationWhere,
  withExtra,
} from "./activities.central.js";
import { presentDerived, toCentralItem } from "./activities.presenter.js";
import {
  ActivitiesRepository,
  captureFromUnit,
} from "./activities.repository.js";
import type {
  ActivityCentralFiltersQuery,
  ActivityHistoryQuery,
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
        const status = await lockImplementationStatus(tx, implementationId);
        if (!status)
          notFound(
            "Implantação não encontrada.",
            "ACTIVITY_IMPLEMENTATION_NOT_FOUND",
          );
        assertImplementationOperation(status, "PLANNING");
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

  /**
   * Central de Atividades. Todas as atividades são visíveis a quem tem
   * ACTIVITIES_ACCESS (controle de rota): não existe hoje escopo por
   * implantação/empresa no modelo de acesso.
   */
  async findAll(actor: Actor, query: ListActivitiesQuery) {
    const today = operationalToday();
    const where = buildCentralWhere(query, actor.id, today);
    const [codes, page] = await Promise.all([
      permissionCodesOf(actor),
      this.repository.findCentralPage(where, query.page, query.pageSize),
    ]);
    const viewer = { id: actor.id, codes };
    return {
      items: page.items.map((item) => toCentralItem(item, viewer, today)),
      page: query.page,
      pageSize: query.pageSize,
      total: page.total,
      totalPages: page.total === 0 ? 0 : Math.ceil(page.total / query.pageSize),
      referenceDate: today.toISOString().slice(0, 10),
    };
  }

  /**
   * Contagens facetadas: cada número considera todos os filtros atuais, exceto
   * a própria dimensão. Selecionar a opção devolve exatamente esse total.
   */
  async summary(actor: Actor, filters: ActivityCentralFiltersQuery) {
    const today = operationalToday();
    const withoutAssignee = buildCentralWhere(filters, actor.id, today, "assignee");
    const withoutStatus = buildCentralWhere(filters, actor.id, today, "status");
    const withoutSituation = buildCentralWhere(filters, actor.id, today, "situation");
    const count = (where: Prisma.ActivityWhereInput) => this.repository.count(where);
    const [
      total,
      assigneeAll,
      assigneeMine,
      statusAll,
      notStarted,
      inProgress,
      completed,
      situationAll,
      overdue,
      dueToday,
      upcoming,
      blocked,
    ] = await Promise.all([
      count(buildCentralWhere(filters, actor.id, today)),
      count(withoutAssignee),
      count(withExtra(withoutAssignee, { assignments: { some: { userId: actor.id } } })),
      count(withoutStatus),
      count(withExtra(withoutStatus, { status: "NOT_STARTED" })),
      count(withExtra(withoutStatus, { status: "IN_PROGRESS" })),
      count(withExtra(withoutStatus, { status: "COMPLETED" })),
      count(withoutSituation),
      count(withExtra(withoutSituation, situationWhere("OVERDUE", today))),
      count(withExtra(withoutSituation, situationWhere("TODAY", today))),
      count(withExtra(withoutSituation, situationWhere("UPCOMING", today))),
      count(withExtra(withoutSituation, situationWhere("BLOCKED", today))),
    ]);
    return {
      total,
      referenceDate: today.toISOString().slice(0, 10),
      assignee: { ALL: assigneeAll, MINE: assigneeMine },
      status: { ALL: statusAll, NOT_STARTED: notStarted, IN_PROGRESS: inProgress, COMPLETED: completed },
      situation: { ALL: situationAll, OVERDUE: overdue, TODAY: dueToday, UPCOMING: upcoming, BLOCKED: blocked },
    };
  }

  async centralCatalog() {
    const catalog = await this.repository.findCentralCatalog();
    const label = (user: { name: string | null; email: string }) => user.name?.trim() || user.email;
    return {
      implementations: catalog.implementations,
      companies: catalog.companies.map((item) => ({ id: item.id, name: item.tradeName })),
      units: catalog.units,
      executors: catalog.executors.map((user) => ({ id: user.id, name: label(user), active: user.status === "ACTIVE" })),
      supervisors: catalog.supervisors.map((user) => ({ id: user.id, name: label(user), active: user.status === "ACTIVE" })),
    };
  }

  async history(id: string, query: ActivityHistoryQuery) {
    const exists = await this.repository.findImplementationRefOf(id);
    if (!exists) notFound("Atividade não encontrada.", "ACTIVITY_NOT_FOUND");
    const [total, items] = await this.repository.findHistory(id, query.page, query.pageSize);
    return {
      items,
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / query.pageSize),
    };
  }

  /**
   * Detalhe da atividade. Com `actor`, inclui as ações que ele pode executar
   * e o motivo de cada impedimento; sem `actor`, as ações vêm não autorizadas.
   */
  async findById(id: string, actor?: Actor) {
    const today = operationalToday();
    const [activity, codes] = await Promise.all([
      this.repository.findById(id),
      actor ? permissionCodesOf(actor) : Promise.resolve(new Set<string>()),
    ]);
    if (!activity) notFound("Atividade não encontrada.", "ACTIVITY_NOT_FOUND");
    const derived = presentDerived(activity, { id: actor?.id ?? "", codes }, today);
    return {
      ...activity,
      ...derived,
      implementation: activity.implementation
        ? { id: activity.implementation.id, name: activity.implementation.name, status: activity.implementation.status }
        : null,
      predecessors: activity.predecessors.map((item) => ({ dependencyId: item.id, ...item.predecessor })),
      successors: activity.successors.map((item) => ({ dependencyId: item.id, ...item.successor })),
      independent: activity.implementationId === null,
      referenceDate: today.toISOString().slice(0, 10),
      // Autoria da execução (data e hora em startedAt/completedAt).
      startedBy: activity.startedBy ? { id: activity.startedBy.id, name: activity.startedBy.name?.trim() || activity.startedBy.email } : null,
      completedBy: activity.completedBy ? { id: activity.completedBy.id, name: activity.completedBy.name?.trim() || activity.completedBy.email } : null,
    };
  }

  /**
   * Edita nome e descrição. Quando há implantação e algo mudou, registra
   * evento com valores anterior/novo na mesma transação (histórico da atividade).
   */
  async update(id: string, input: UpdateActivityInput, actor?: Actor) {
    const activity = await this.repository.findById(id);
    if (!activity) notFound("Atividade não encontrada.", "ACTIVITY_NOT_FOUND");
    await this.assertImplementationReceived(activity.implementationId);
    const changed =
      activity.name !== input.name || (activity.description ?? null) !== input.description;
    await prisma.$transaction(async (tx) => {
      await this.repository.update(id, input, tx);
      if (!changed || !activity.implementationId || !actor) return;
      const user = await this.repository.findUser(actor.id, tx);
      if (!user) notFound("Usuário não encontrado.", "USER_NOT_FOUND");
      await this.repository.createImplementationEvent(tx, {
        implementationId: activity.implementationId,
        actorUserId: actor.id,
        actorName: (user.name?.trim() || user.email).slice(0, 150),
        eventType: "ACTIVITY_UPDATED",
        description: `Atividade “${input.name}” atualizada.`.slice(0, 500),
        entityType: "ACTIVITY",
        entityId: id,
        previousValues: { name: activity.name, description: activity.description },
        newValues: { name: input.name, description: input.description },
      });
    });
    return this.findById(id, actor);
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
    return this.findById(id, actor);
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
      // Executores precisam saber que não podem iniciar até a predecessora terminar.
      if (predecessor.status !== "COMPLETED" && successor.status !== "COMPLETED") {
        await dispatchNotifications(
          tx,
          successor.assignments
            .filter((item) => item.role === "EXECUTOR")
            .map((item) => activityNotifications.blocked(item.userId, successor, predecessor.name)),
          actor.id,
        );
      }
    });
    return this.findById(activityId, actor);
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
    return this.findById(activityId, actor);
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
        const user = await this.repository.findAssignableUser(input.userId, tx);
        if (!user)
          notFound("Usuário ativo não encontrado para a atribuição.", "ACTIVITY_USER_NOT_FOUND");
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
              description: `${input.role === "SUPERVISOR" ? "Supervisor" : "Executor"} atribuído à atividade “${activity.name}”.`,
              entityType: "ACTIVITY",
              entityId: id,
              newValues: {
                userId: user.id,
                userName: user.name?.trim() || user.email,
                role: input.role,
              },
            });
          }
        }
        // Vale também para atividade independente (antes só notificava com implantação).
        await dispatchNotifications(
          tx,
          [activityNotifications.assigned(user.id, { id, name: activity.name }, input.role, activity.implementation?.name ?? null)],
          actor.id,
        );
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

    return this.findById(id, actor);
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
      await dispatchNotifications(
        tx,
        [activityNotifications.unassigned(assignment.userId, assignment.activity, assignment.role)],
        actor.id,
      );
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
    return this.findById(activityId, actor);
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
      // Destino e origem precisam aceitar alteração de planejamento.
      await assertImplementationOperationLocked(tx, implementation.id, "PLANNING");
      if (activity.implementationId && activity.implementationId !== implementation.id) {
        await assertImplementationOperationLocked(tx, activity.implementationId, "PLANNING");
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

    return this.findById(id, actor);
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

    return this.findById(id, actor);
  }

  /**
   * Inicia a execução. Ordem: existência → autorização (403) → estado
   * (implantação, dependências). Tudo dentro da transação, com transição
   * condicional para que duas requisições simultâneas não gravem duas vezes.
   * Iniciar uma atividade já em andamento continua sendo idempotente.
   */
  async start(actor: Actor, id: string) {
    await prisma.$transaction(async (tx) => {
      const activity = await this.loadForExecution(id, tx);
      await assertCanExecute(actor, activity.assignments);
      if (activity.status === "IN_PROGRESS") return;
      const block = resolveStartBlock(this.executionContext(activity));
      if (block) throw new ApiError(block.message, block.httpStatus, block.code);
      const startedAt = activity.startedAt ?? new Date();
      const changed = await this.repository.transitionStatus(
        id,
        ["NOT_STARTED"],
        { status: "IN_PROGRESS", startedAt, startedById: activity.startedById ?? actor.id },
        tx,
      );
      if (!changed) this.concurrentChange();
      await this.markStageStarted(tx, activity, actor, startedAt);
      // Supervisores acompanham (e concluem) o que foi iniciado.
      const starterName = await this.displayName(tx, actor.id);
      await dispatchNotifications(
        tx,
        activity.assignments
          .filter((item) => item.role === "SUPERVISOR")
          .map((item) => activityNotifications.started(item.userId, activity, starterName)),
        actor.id,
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
    return this.findById(id, actor);
  }

  /**
   * Conclui a atividade. A regra de dependências (só executa com todas as
   * predecessoras concluídas) vale também aqui: concluir implica ter executado.
   * Concluir uma atividade ainda não iniciada continua permitido, como antes.
   */
  async complete(actor: Actor, id: string) {
    await prisma.$transaction(async (tx) => {
      const activity = await this.loadForExecution(id, tx);
      await assertCanComplete(actor, activity.assignments);
      const block = resolveCompleteBlock(this.executionContext(activity));
      if (block) throw new ApiError(block.message, block.httpStatus, block.code);
      const completedAt = new Date();
      const changed = await this.repository.transitionStatus(
        id,
        ["NOT_STARTED", "IN_PROGRESS"],
        {
          status: "COMPLETED",
          startedAt: activity.startedAt ?? completedAt,
          // Concluir direto (sem início registrado) também registra quem iniciou.
          startedById: activity.startedById ?? actor.id,
          completedAt,
          completedById: actor.id,
        },
        tx,
      );
      if (!changed) this.concurrentChange();
      // Concluir direto (sem início registrado) também marca o início da etapa.
      await this.markStageStarted(tx, activity, actor, activity.startedAt ?? completedAt);
      await this.notifyCompletion(tx, activity, actor);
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
    return this.findById(id, actor);
  }

  /**
   * Lê a atividade travando antes a linha da implantação: execução e
   * encerramento da implantação não se cruzam (ver implementation-lifecycle).
   */
  private async loadForExecution(id: string, tx: Prisma.TransactionClient) {
    const first = await this.repository.findById(id, tx);
    if (!first) notFound("Atividade não encontrada.", "ACTIVITY_NOT_FOUND");
    if (!first.implementationId) return first;
    await lockImplementationStatus(tx, first.implementationId);
    const locked = await this.repository.findById(id, tx);
    if (!locked) notFound("Atividade não encontrada.", "ACTIVITY_NOT_FOUND");
    return locked;
  }

  private executionContext(activity: {
    status: string;
    implementation: { status: string } | null;
    predecessors: { predecessor: { name: string; status: string } }[];
  }) {
    return {
      status: activity.status,
      implementation: activity.implementation,
      pendingPredecessors: activity.predecessors
        .filter((item) => item.predecessor.status !== "COMPLETED")
        .map((item) => item.predecessor),
    };
  }

  private concurrentChange(): never {
    throw new ApiError(
      "A atividade foi alterada por outra pessoa. Atualize a página e tente novamente.",
      409,
      "ACTIVITY_CONCURRENT_UPDATE",
    );
  }

  /**
   * Alterações de planejamento (dados, datas, atribuições, dependências,
   * vínculo) seguem a regra central do ciclo de vida: exigem implantação
   * recebida e não encerrada. Atividade independente não tem essa restrição.
   */
  private async assertImplementationReceived(implementationId: string | null) {
    if (!implementationId) return;
    const implementation =
      await this.repository.findImplementation(implementationId);
    if (implementation) assertImplementationOperation(implementation.status, "PLANNING");
  }

  private async assertImplementationReceivedInTransaction(
    implementationId: string | null,
    tx: Prisma.TransactionClient,
  ) {
    if (!implementationId) return;
    await assertImplementationOperationLocked(tx, implementationId, "PLANNING");
  }

  private async displayName(tx: Prisma.TransactionClient, userId: string) {
    const user = await this.repository.findUser(userId, tx);
    return (user?.name?.trim() || user?.email || "Um usuário").slice(0, 150);
  }

  /**
   * Conclusão: avisa executores e supervisores da atividade e, nas sucessoras
   * que acabaram de ficar sem predecessora pendente, os executores — que agora
   * podem agir. Roda depois da transição, na mesma transação.
   */
  private async notifyCompletion(
    tx: Prisma.TransactionClient,
    activity: { id: string; name: string; assignments: { userId: string; role: string }[] },
    actor: Actor,
  ) {
    const name = await this.displayName(tx, actor.id);
    const unblocked = await tx.activity.findMany({
      where: {
        AND: [
          { predecessors: { some: { predecessorActivityId: activity.id } } },
          { predecessors: { every: { predecessor: { status: "COMPLETED" } } } },
          { status: { not: "COMPLETED" } },
        ],
      },
      select: { id: true, name: true, assignments: { where: { role: "EXECUTOR" }, select: { userId: true } } },
    });
    await dispatchNotifications(
      tx,
      [
        ...activity.assignments.map((item) => activityNotifications.completed(item.userId, activity, name)),
        ...unblocked.flatMap((successor) =>
          successor.assignments.map((item) => activityNotifications.unblocked(item.userId, successor)),
        ),
      ],
      actor.id,
    );
  }

  /** Primeira atividade iniciada numa etapa marca o início da etapa (fato, não conclusão automática). */
  private async markStageStarted(
    tx: Prisma.TransactionClient,
    activity: { stageId: string | null; implementationId: string | null; stage: { name: string } | null },
    actor: Actor,
    startedAt: Date,
  ) {
    if (!activity.stageId || !activity.implementationId) return;
    const started = await this.repository.startStageIfNotStarted(activity.stageId, startedAt, tx);
    if (!started) return;
    const user = await this.repository.findUser(actor.id, tx);
    if (!user) return;
    await this.repository.createImplementationEvent(tx, {
      implementationId: activity.implementationId,
      actorUserId: actor.id,
      actorName: (user.name?.trim() || user.email).slice(0, 150),
      eventType: "STAGE_STARTED",
      description: `Etapa “${activity.stage?.name ?? ""}” iniciada com a primeira atividade.`,
      entityType: "IMPLEMENTATION_STAGE",
      entityId: activity.stageId,
      previousValues: { status: "NOT_STARTED" },
      newValues: { status: "IN_PROGRESS", startedAt: startedAt.toISOString() },
    });
  }
}
