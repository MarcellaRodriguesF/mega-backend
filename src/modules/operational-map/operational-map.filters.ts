import type { Prisma } from "../../generated/prisma/client.js";
import { buildCentralWhere } from "../activities/activities.central.js";
import { deadlineWhere } from "../implementations/implementation-deadline.js";
import { TERMINAL_STATUSES } from "../implementations/implementation-lifecycle.js";
import type { MapImplementationSituation, OperationalMapQuery } from "./operational-map.schemas.js";

/**
 * Filtros do Mapa Operacional. Só compõem regras existentes:
 * - situação da atividade e executor: `buildCentralWhere` da Central de Atividades;
 * - atraso de implantação: `deadlineWhere("OVERDUE")` do painel de implantações;
 * - implantação aberta: fora de TERMINAL_STATUSES (concluída/cancelada).
 *
 * Combinação entre camadas: filtros de atividade restringem as implantações às
 * que têm ao menos uma atividade correspondente, e filtros de implantação
 * restringem as atividades às dessas implantações. Assim o mapa mostra um
 * recorte coerente, e não camadas filtradas de forma independente.
 */

export const OPEN_IMPLEMENTATION: Prisma.ImplementationWhereInput = {
  status: { notIn: [...TERMINAL_STATUSES] },
};

/** Atividade em aberto de trabalho: não concluída e sem implantação encerrada. */
export const PENDING_ACTIVITY: Prisma.ActivityWhereInput = {
  AND: [
    { status: { not: "COMPLETED" } },
    { OR: [{ implementationId: null }, { implementation: OPEN_IMPLEMENTATION }] },
  ],
};

function implementationSituationWhere(
  situation: MapImplementationSituation,
  today: Date,
): Prisma.ImplementationWhereInput {
  return situation === "OVERDUE" ? deadlineWhere("OVERDUE", today) : { status: situation };
}

/** Condições próprias da camada de implantações (sem cliente/unidade). */
export function implementationRecordFilters(query: OperationalMapQuery, today: Date): Prisma.ImplementationWhereInput[] {
  const and: Prisma.ImplementationWhereInput[] = [];
  if (query.implementationSituation) and.push(implementationSituationWhere(query.implementationSituation, today));
  if (query.responsibleId) and.push({ responsibleUserId: query.responsibleId });
  return and;
}

/** Condições próprias da camada de atividades (sem cliente/unidade). */
export function activityRecordFilters(
  query: OperationalMapQuery,
  actorId: string,
  today: Date,
): Prisma.ActivityWhereInput[] {
  if (!query.activityStatus && !query.activitySituation && !query.executorId) return [];
  return [
    buildCentralWhere(
      {
        scope: "all",
        assignee: "ALL",
        status: query.activityStatus,
        situation: query.activitySituation,
        executorId: query.executorId,
      },
      actorId,
      today,
    ),
  ];
}

export function hasRecordFilters(query: OperationalMapQuery) {
  return Boolean(
    query.implementationSituation || query.responsibleId || query.activityStatus || query.activitySituation || query.executorId,
  );
}

export function implementationsWhere(
  query: OperationalMapQuery,
  actorId: string,
  today: Date,
): Prisma.ImplementationWhereInput {
  const and: Prisma.ImplementationWhereInput[] = [OPEN_IMPLEMENTATION, ...implementationRecordFilters(query, today)];
  if (query.companyId) {
    and.push({ OR: [{ companyId: query.companyId }, { companyId: null, unit: { companyId: query.companyId } }] });
  }
  if (query.unitId) and.push({ unitId: query.unitId });
  const activityFilters = activityRecordFilters(query, actorId, today);
  if (activityFilters.length) {
    and.push({ activities: { some: { AND: [PENDING_ACTIVITY, ...activityFilters] } } });
  }
  return { AND: and };
}

export function activitiesWhere(query: OperationalMapQuery, actorId: string, today: Date): Prisma.ActivityWhereInput {
  const and: Prisma.ActivityWhereInput[] = [PENDING_ACTIVITY, ...activityRecordFilters(query, actorId, today)];
  if (query.companyId) {
    // Mesma regra da Central: o cliente da implantação vale quando a atividade não tem o próprio.
    and.push({
      OR: [{ companyId: query.companyId }, { companyId: null, implementation: { companyId: query.companyId } }],
    });
  }
  if (query.unitId) {
    // Unidade de localização (ver operational-map.rules.ts).
    and.push({
      OR: [
        { implementationId: null, unitId: query.unitId },
        { implementationId: { not: null }, implementation: { unitId: query.unitId } },
      ],
    });
  }
  const implementationFilters = implementationRecordFilters(query, today);
  if (implementationFilters.length) and.push({ implementation: { AND: implementationFilters } });
  return { AND: and };
}
