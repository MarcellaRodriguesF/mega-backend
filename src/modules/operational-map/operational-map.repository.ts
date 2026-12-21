import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../database/prisma.js";
import { situationWhere } from "../activities/activities.central.js";
import { OPEN_IMPLEMENTATION, PENDING_ACTIVITY } from "./operational-map.filters.js";

/** Teto por camada: acima disso a resposta informa `truncated`. */
export const MAP_LAYER_LIMIT = 2000;

/**
 * Consultas do Mapa Operacional. Cada uma traz só os campos exibidos; as
 * contagens usam groupBy ou linhas mínimas, nunca uma consulta por registro.
 */
export class OperationalMapRepository {
  /** Todas as unidades, com o mínimo para posição, filtros e marcador. */
  findUnits() {
    return prisma.unit.findMany({
      select: {
        id: true,
        name: true,
        status: true,
        companyId: true,
        company: { select: { tradeName: true } },
        address: {
          select: {
            street: true,
            number: true,
            neighborhood: true,
            city: true,
            state: true,
            zipCode: true,
            latitude: true,
            longitude: true,
          },
        },
      },
      orderBy: { name: "asc" },
    });
  }

  findImplementations(where: Prisma.ImplementationWhereInput) {
    return prisma.implementation.findMany({
      where,
      take: MAP_LAYER_LIMIT + 1,
      orderBy: [{ currentExpectedCompletionAt: { sort: "asc", nulls: "last" } }, { id: "asc" }],
      select: {
        id: true,
        name: true,
        status: true,
        unitId: true,
        unitName: true,
        companyTradeName: true,
        originalExpectedCompletionAt: true,
        currentExpectedCompletionAt: true,
        company: { select: { tradeName: true } },
        responsibleUser: { select: { id: true, name: true, email: true } },
      },
    });
  }

  findActivities(where: Prisma.ActivityWhereInput) {
    return prisma.activity.findMany({
      where,
      take: MAP_LAYER_LIMIT + 1,
      orderBy: [{ plannedEndAt: { sort: "asc", nulls: "last" } }, { id: "asc" }],
      select: {
        id: true,
        name: true,
        status: true,
        plannedStartAt: true,
        plannedEndAt: true,
        implementationId: true,
        unitId: true,
        companyTradeName: true,
        implementation: { select: { id: true, name: true, status: true, unitId: true, companyTradeName: true } },
        assignments: { select: { userId: true, userName: true, role: true }, orderBy: { createdAt: "asc" } },
        predecessors: { select: { predecessor: { select: { name: true, status: true } } } },
      },
    });
  }

  /** Implantações abertas por unidade (totais, sem os filtros de camada). */
  countOpenImplementationsByUnit() {
    return prisma.implementation.groupBy({
      by: ["unitId"],
      where: { AND: [OPEN_IMPLEMENTATION, { unitId: { not: null } }] },
      _count: { _all: true },
    });
  }

  /** Linhas mínimas das atividades pendentes, para contar por unidade de localização. */
  findPendingActivityLocations() {
    return prisma.activity.findMany({
      where: PENDING_ACTIVITY,
      select: { implementationId: true, unitId: true, implementation: { select: { unitId: true } } },
    });
  }

  /** Pendentes e atrasadas (regra da Central) por implantação listada. */
  async countActivitiesByImplementation(implementationIds: string[], today: Date) {
    if (implementationIds.length === 0) return { pending: [], overdue: [] };
    const inList: Prisma.ActivityWhereInput = { implementationId: { in: implementationIds } };
    const [pending, overdue] = await Promise.all([
      prisma.activity.groupBy({
        by: ["implementationId"],
        where: { AND: [inList, { status: { not: "COMPLETED" } }] },
        _count: { _all: true },
      }),
      prisma.activity.groupBy({
        by: ["implementationId"],
        where: { AND: [inList, situationWhere("OVERDUE", today)] },
        _count: { _all: true },
      }),
    ]);
    return { pending, overdue };
  }

  findResponsibleOptions() {
    return prisma.implementation.findMany({
      where: { AND: [OPEN_IMPLEMENTATION, { responsibleUserId: { not: null } }] },
      distinct: ["responsibleUserId"],
      select: { responsibleUser: { select: { id: true, name: true, email: true } } },
    });
  }

  findExecutorOptions() {
    return prisma.activityAssignment.findMany({
      where: { role: "EXECUTOR", activity: PENDING_ACTIVITY },
      distinct: ["userId"],
      select: { userId: true, userName: true },
    });
  }
}
