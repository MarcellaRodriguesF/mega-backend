import { Prisma } from "../../generated/prisma/client.js";

import { prisma } from "../../database/prisma.js";
import {
  captureFromUnit,
  type CapturedContext,
} from "../implementations/implementations.repository.js";
import { CENTRAL_ORDER_BY } from "./activities.central.js";

const activityDetailInclude = {
  assignments: {
    orderBy: { createdAt: "asc" as const },
    include: { user: { select: { professionalFunction: { select: { name: true } } } } },
  },
  requirements: {
    orderBy: { order: "asc" as const },
    include: {
      evidenceTypes: { orderBy: { type: "asc" as const } },
      evidences: true,
    },
  },
  formSnapshots: {
    orderBy: { name: "asc" as const },
    include: { fields: { orderBy: { order: "asc" as const }, include: { responses: true } } },
  },
  evidences: true,
  predecessors: { include: { predecessor: { select: { id: true, name: true, status: true } } } },
  successors: { include: { successor: { select: { id: true, name: true, status: true } } } },
  placements: { orderBy: { createdAt: "desc" as const } },
  implementation: {
    select: {
      id: true,
      name: true,
      status: true,
      companyId: true,
      companyTradeName: true,
      unitId: true,
      unitName: true,
    },
  },
  stage: { select: { id: true, name: true, implementationId: true } },
  startedBy: { select: { id: true, name: true, email: true } },
  completedBy: { select: { id: true, name: true, email: true } },
} satisfies Prisma.ActivityInclude;

/** Relações da linha da Central: o suficiente para prazo, bloqueio e ações. */
export const activityCentralInclude = {
  assignments: {
    orderBy: [{ createdAt: "asc" as const }, { id: "asc" as const }],
    select: {
      id: true,
      userId: true,
      userName: true,
      role: true,
      user: { select: { professionalFunction: { select: { name: true } } } },
    },
  },
  implementation: {
    select: {
      id: true,
      name: true,
      status: true,
      companyId: true,
      companyTradeName: true,
      unitId: true,
      unitName: true,
    },
  },
  stage: { select: { id: true, name: true } },
  predecessors: {
    orderBy: { createdAt: "asc" as const },
    select: { id: true, predecessor: { select: { id: true, name: true, status: true } } },
  },
} satisfies Prisma.ActivityInclude;

type Db = Prisma.TransactionClient | typeof prisma;

export class ActivitiesRepository {
  findById(id: string, db: Db = prisma) {
    return db.activity.findUnique({ where: { id }, include: activityDetailInclude });
  }

  findImplementationRefOf(id: string) {
    return prisma.activity.findUnique({ where: { id }, select: { id: true, implementationId: true } });
  }

  findUser(id: string, db: Db = prisma) {
    return db.user.findUnique({
      where: { id },
      select: { id: true, name: true, email: true },
    });
  }

  findImplementation(id: string, db: Db = prisma) {
    return db.implementation.findUnique({
      where: { id },
      select: { id: true, name: true, status: true },
    });
  }

  findStage(id: string, db: Db = prisma) {
    return db.implementationStage.findUnique({
      where: { id },
      select: { id: true, name: true, implementationId: true },
    });
  }

  findUnit(id: string, db: Db = prisma) {
    return db.unit.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        companyId: true,
        company: { select: { id: true, tradeName: true } },
        address: {
          select: {
            zipCode: true,
            street: true,
            number: true,
            complement: true,
            neighborhood: true,
            city: true,
            state: true,
          },
        },
        connectivities: {
          where: { status: "ACTIVE" },
          orderBy: { updatedAt: "desc" },
          take: 1,
          select: { provider: { select: { id: true, name: true } } },
        },
      },
    });
  }

  /** Novas atribuições: somente usuário ativo com perfil ativo. */
  findAssignableUser(id: string, db: Db = prisma) {
    return db.user.findFirst({
      where: { id, status: "ACTIVE", accessProfile: { is: { status: "ACTIVE" } } },
      select: { id: true, name: true, email: true },
    });
  }

  listAssignableUsers() {
    return prisma.user.findMany({
      where: { status: "ACTIVE", accessProfile: { is: { status: "ACTIVE" } } },
      orderBy: [{ name: "asc" }, { email: "asc" }],
      select: { id: true, name: true, email: true, professionalFunction: { select: { name: true } } },
    });
  }

  findCompany(id: string, db: Db = prisma) {
    return db.company.findUnique({
      where: { id },
      select: { id: true, tradeName: true },
    });
  }

  nextOrder(
    db: Db,
    input: { implementationId: string | null; stageId: string | null },
  ) {
    if (input.stageId) {
      return db.activity.findFirst({
        where: { stageId: input.stageId },
        orderBy: { order: "desc" },
        select: { order: true },
      });
    }

    if (input.implementationId) {
      return db.activity.findFirst({
        where: { implementationId: input.implementationId, stageId: null },
        orderBy: { order: "desc" },
        select: { order: true },
      });
    }

    return Promise.resolve(null);
  }

  create(
    db: Db,
    data: CapturedContext & {
      name: string;
      description: string | null;
      implementationId: string | null;
      stageId: string | null;
      order: number;
    },
  ) {
    return db.activity.create({
      data: { ...data, status: "NOT_STARTED" },
      select: { id: true },
    });
  }

  /**
   * Página da Central. Total e itens usam o mesmo `where`; as relações vêm em
   * consultas em lote do Prisma (uma por relação, não uma por atividade).
   */
  async findCentralPage(where: Prisma.ActivityWhereInput, page: number, pageSize: number) {
    const [total, items] = await prisma.$transaction([
      prisma.activity.count({ where }),
      prisma.activity.findMany({
        where,
        orderBy: CENTRAL_ORDER_BY,
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: activityCentralInclude,
      }),
    ]);
    return { total, items };
  }

  count(where: Prisma.ActivityWhereInput) {
    return prisma.activity.count({ where });
  }

  findHistory(activityId: string, page: number, pageSize: number) {
    // Eventos gravados pelos services: entidade ACTIVITY (id da atividade) e
    // ACTIVITY_DEPENDENCY (id da dependência; a atividade fica nos valores).
    const where: Prisma.ImplementationEventWhereInput = {
      OR: [
        { entityType: "ACTIVITY", entityId: activityId },
        { entityType: "ACTIVITY_DEPENDENCY", newValues: { path: ["successorActivityId"], equals: activityId } },
        { entityType: "ACTIVITY_DEPENDENCY", newValues: { path: ["predecessorActivityId"], equals: activityId } },
        { entityType: "ACTIVITY_DEPENDENCY", previousValues: { path: ["successorActivityId"], equals: activityId } },
        { entityType: "ACTIVITY_DEPENDENCY", previousValues: { path: ["predecessorActivityId"], equals: activityId } },
      ],
    };
    return prisma.$transaction([
      prisma.implementationEvent.count({ where }),
      prisma.implementationEvent.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          eventType: true,
          description: true,
          actorName: true,
          reason: true,
          previousValues: true,
          newValues: true,
          createdAt: true,
          implementation: { select: { id: true, name: true } },
        },
      }),
    ]);
  }

  /** Opções dos filtros: somente o que de fato aparece em alguma atividade. */
  async findCentralCatalog() {
    const [implementations, companies, units, executors, supervisors] = await prisma.$transaction([
      prisma.implementation.findMany({
        where: { activities: { some: {} } },
        orderBy: [{ name: "asc" }, { id: "asc" }],
        select: { id: true, name: true, status: true, companyId: true, unitId: true },
      }),
      prisma.company.findMany({
        where: {
          OR: [{ activities: { some: {} } }, { implementations: { some: { activities: { some: {} } } } }],
        },
        orderBy: [{ tradeName: "asc" }, { id: "asc" }],
        select: { id: true, tradeName: true },
      }),
      prisma.unit.findMany({
        where: {
          OR: [{ activities: { some: {} } }, { implementations: { some: { activities: { some: {} } } } }],
        },
        orderBy: [{ name: "asc" }, { id: "asc" }],
        select: { id: true, name: true, companyId: true },
      }),
      prisma.user.findMany({
        where: { activityAssignments: { some: { role: "EXECUTOR" } } },
        orderBy: [{ name: "asc" }, { email: "asc" }],
        select: { id: true, name: true, email: true, status: true },
      }),
      prisma.user.findMany({
        where: { activityAssignments: { some: { role: "SUPERVISOR" } } },
        orderBy: [{ name: "asc" }, { email: "asc" }],
        select: { id: true, name: true, email: true, status: true },
      }),
    ]);
    return { implementations, companies, units, executors, supervisors };
  }

  update(id: string, data: { name: string; description: string | null }, db: Db = prisma) {
    return db.activity.update({ where: { id }, data, select: { id: true } });
  }

  place(
    db: Db,
    id: string,
    data: { implementationId: string | null; stageId: string | null; order: number },
  ) {
    return db.activity.update({ where: { id }, data, select: { id: true } });
  }

  addPlacement(
    db: Db,
    data: {
      activityId: string;
      fromImplementationId: string | null;
      toImplementationId: string | null;
      fromStageId: string | null;
      toStageId: string | null;
      fromImplementationName: string | null;
      toImplementationName: string | null;
      fromStageName: string | null;
      toStageName: string | null;
      userId: string;
      userName: string;
      reason: string | null;
      explicitConfirmation: boolean;
    },
  ) {
    return db.activityPlacement.create({ data });
  }

  assign(
    db: Db,
    data: { activityId: string; userId: string; userName: string; role: "EXECUTOR" | "SUPERVISOR" },
  ) {
    return db.activityAssignment.create({ data });
  }

  deleteAssignment(id: string, db: Db = prisma) {
    return db.activityAssignment.delete({ where: { id } });
  }

  findAssignment(id: string) {
    return prisma.activityAssignment.findUnique({ where: { id } });
  }

  updatePlanning(id: string, data: {
    plannedStartAt: Date | null;
    plannedEndAt: Date | null;
    plannedDurationDays: number | null;
    planningNotes: string | null;
  }, db: Db = prisma) {
    return db.activity.update({ where: { id }, data, select: { id: true } });
  }

  listDependencyEdges(implementationId: string, db: Db = prisma) {
    return db.activityDependency.findMany({
      where: { predecessor: { implementationId }, successor: { implementationId } },
      select: { predecessorActivityId: true, successorActivityId: true },
    });
  }

  findDependencyForSuccessor(id: string, successorActivityId: string, db: Db = prisma) {
    return db.activityDependency.findFirst({ where: { id, successorActivityId } });
  }

  createDependency(predecessorActivityId: string, successorActivityId: string, createdById: string, db: Db = prisma) {
    return db.activityDependency.create({ data: { predecessorActivityId, successorActivityId, createdById } });
  }

  deleteDependency(id: string, db: Db = prisma) {
    return db.activityDependency.delete({ where: { id } });
  }

  createImplementationEvent(db: Db, data: {
    implementationId: string;
    actorUserId: string;
    actorName: string;
    eventType: string;
    description: string;
    entityType: string;
    entityId: string;
    previousValues?: Prisma.InputJsonValue;
    newValues?: Prisma.InputJsonValue;
    reason?: string | null;
  }) {
    return db.implementationEvent.create({ data });
  }

  /** Marca a etapa como iniciada só se ainda não começou. Retorna se mudou. */
  async startStageIfNotStarted(stageId: string, startedAt: Date, db: Db = prisma) {
    const result = await db.implementationStage.updateMany({
      where: { id: stageId, status: "NOT_STARTED" },
      data: { status: "IN_PROGRESS", startedAt },
    });
    return result.count > 0;
  }

  /**
   * Transição condicional: só grava se o status ainda for um dos esperados.
   * Devolve quantas linhas mudaram (0 = outra requisição chegou antes).
   */
  async transitionStatus(
    id: string,
    expected: ("NOT_STARTED" | "IN_PROGRESS")[],
    data: {
      status: "IN_PROGRESS" | "COMPLETED";
      startedAt?: Date;
      startedById?: string | null;
      completedAt?: Date;
      completedById?: string | null;
    },
    db: Db = prisma,
  ) {
    const result = await db.activity.updateMany({
      where: { id, status: { in: expected } },
      data,
    });
    return result.count;
  }
}

export { captureFromUnit };
