import { PERMISSIONS } from "../authorization/authorization.permissions.js";
import { permissionCodesOf, type Actor } from "../activities/activities.authorization.js";
import { resolveActivityDeadline } from "../activities/activities.central.js";
import { operationalToday, resolveDeadline } from "../implementations/implementation-deadline.js";
import { activitiesWhere, hasRecordFilters, implementationsWhere } from "./operational-map.filters.js";
import { MAP_LAYER_LIMIT, OperationalMapRepository } from "./operational-map.repository.js";
import {
  activityLocationUnitId,
  countBy,
  resolveLocation,
  uniqueOptions,
  validCoordinates,
  type Coordinates,
} from "./operational-map.rules.js";
import type { OperationalMapQuery } from "./operational-map.schemas.js";

const displayName = (user: { name: string | null; email: string }) => user.name?.trim() || user.email;
const toIsoDate = (value: Date | null) => (value ? value.toISOString().slice(0, 10) : null);

function formatAddress(address: {
  street: string | null;
  number: string | null;
  neighborhood: string | null;
  city: string | null;
  state: string | null;
} | null) {
  if (!address) return null;
  const line = [address.street, address.number].filter((part) => part?.trim()).join(", ");
  const place = [address.city, address.state].filter((part) => part?.trim()).join(" / ");
  const text = [line, address.neighborhood, place].filter((part) => part?.trim()).join(" · ");
  return text || null;
}

/**
 * Mapa Operacional (página /map). A rota exige UNITS_ACCESS; as
 * camadas de implantações e atividades só são preenchidas para quem tem a
 * permissão de acesso do respectivo módulo, como nas telas desses módulos.
 */
export class OperationalMapService {
  private readonly repository = new OperationalMapRepository();

  async load(actor: Actor, query: OperationalMapQuery) {
    const today = operationalToday();
    const codes = await permissionCodesOf(actor);
    const canImplementations = codes.has(PERMISSIONS.IMPLEMENTATIONS);
    const canActivities = codes.has(PERMISSIONS.ACTIVITIES);

    const [units, implementationRows, activityRows, openByUnit, pendingRows, responsibleRows, executorRows] =
      await Promise.all([
        this.repository.findUnits(),
        canImplementations ? this.repository.findImplementations(implementationsWhere(query, actor.id, today)) : [],
        canActivities ? this.repository.findActivities(activitiesWhere(query, actor.id, today)) : [],
        canImplementations ? this.repository.countOpenImplementationsByUnit() : [],
        canActivities ? this.repository.findPendingActivityLocations() : [],
        canImplementations ? this.repository.findResponsibleOptions() : [],
        canActivities ? this.repository.findExecutorOptions() : [],
      ]);

    const truncated = {
      implementations: implementationRows.length > MAP_LAYER_LIMIT,
      activities: activityRows.length > MAP_LAYER_LIMIT,
    };
    const implementationList = implementationRows.slice(0, MAP_LAYER_LIMIT);
    const activityList = activityRows.slice(0, MAP_LAYER_LIMIT);

    const coordinatesByUnit = new Map<string, Coordinates>();
    const unitNames = new Map<string, string>();
    for (const unit of units) {
      unitNames.set(unit.id, unit.name);
      const coordinates = validCoordinates(unit.address);
      if (coordinates) coordinatesByUnit.set(unit.id, coordinates);
    }

    const counts = await this.repository.countActivitiesByImplementation(
      implementationList.map((item) => item.id),
      today,
    );
    const pendingByImplementation = new Map(counts.pending.map((row) => [row.implementationId, row._count._all]));
    const overdueByImplementation = new Map(counts.overdue.map((row) => [row.implementationId, row._count._all]));
    const openImplementationsByUnit = new Map(openByUnit.map((row) => [row.unitId, row._count._all]));
    const pendingActivitiesByUnit = countBy(pendingRows, activityLocationUnitId);

    const implementations = implementationList.map((item) => {
      const deadline = resolveDeadline(item, today);
      return {
        id: item.id,
        name: item.name,
        status: item.status,
        deadlineStatus: deadline.status,
        daysOverdue: deadline.daysOverdue,
        companyName: item.company?.tradeName ?? item.companyTradeName,
        unitName: (item.unitId && unitNames.get(item.unitId)) || item.unitName,
        responsible: item.responsibleUser
          ? { id: item.responsibleUser.id, name: displayName(item.responsibleUser) }
          : null,
        originalExpectedCompletionAt: toIsoDate(item.originalExpectedCompletionAt),
        currentExpectedCompletionAt: toIsoDate(item.currentExpectedCompletionAt),
        pendingActivities: pendingByImplementation.get(item.id) ?? 0,
        overdueActivities: overdueByImplementation.get(item.id) ?? 0,
        location: resolveLocation(item.unitId, coordinatesByUnit),
      };
    });

    const activities = activityList.map((item) => {
      const deadline = resolveActivityDeadline(item, today);
      const pendingPredecessors = item.predecessors
        .map((dependency) => dependency.predecessor)
        .filter((predecessor) => predecessor.status !== "COMPLETED")
        .map((predecessor) => predecessor.name);
      const locationUnitId = activityLocationUnitId(item);
      return {
        id: item.id,
        name: item.name,
        status: item.status,
        deadlineStatus: deadline.status,
        daysOverdue: deadline.daysOverdue,
        plannedStartAt: toIsoDate(item.plannedStartAt),
        plannedEndAt: toIsoDate(item.plannedEndAt),
        implementation: item.implementation ? { id: item.implementation.id, name: item.implementation.name } : null,
        companyName: item.companyTradeName ?? item.implementation?.companyTradeName ?? null,
        unitName: locationUnitId ? (unitNames.get(locationUnitId) ?? null) : null,
        executors: item.assignments.filter((assignment) => assignment.role === "EXECUTOR").map((assignment) => assignment.userName),
        supervisor: item.assignments.find((assignment) => assignment.role === "SUPERVISOR")?.userName ?? null,
        blocked: pendingPredecessors.length > 0,
        pendingPredecessors,
        location: resolveLocation(locationUnitId, coordinatesByUnit),
      };
    });

    // Com filtros de registro ativos, a camada de unidades mostra só as
    // unidades onde há algum registro filtrado: o mapa reflete o recorte.
    const unitsWithRecords = new Set(
      [...implementations, ...activities].map((item) => item.location.unitId).filter(Boolean),
    );
    const restrictUnits = hasRecordFilters(query);
    const unitLayer = units.flatMap((unit) => {
      const coordinates = coordinatesByUnit.get(unit.id);
      if (!coordinates) return [];
      if (query.companyId && unit.companyId !== query.companyId) return [];
      if (query.unitId && unit.id !== query.unitId) return [];
      if (restrictUnits && !unitsWithRecords.has(unit.id)) return [];
      return [{
        id: unit.id,
        name: unit.name,
        status: unit.status,
        companyName: unit.company.tradeName,
        address: formatAddress(unit.address),
        ...coordinates,
        openImplementations: canImplementations ? (openImplementationsByUnit.get(unit.id) ?? 0) : null,
        pendingActivities: canActivities ? (pendingActivitiesByUnit.get(unit.id) ?? 0) : null,
      }];
    });

    return {
      referenceDate: toIsoDate(today),
      layers: { units: true, implementations: canImplementations, activities: canActivities },
      truncated,
      units: unitLayer,
      implementations,
      activities,
      options: {
        companies: uniqueOptions(units.map((unit) => ({ id: unit.companyId, name: unit.company.tradeName }))),
        units: units.map((unit) => ({ id: unit.id, name: unit.name, companyId: unit.companyId })),
        responsibles: uniqueOptions(
          responsibleRows.map((row) => ({
            id: row.responsibleUser?.id,
            name: row.responsibleUser ? displayName(row.responsibleUser) : null,
          })),
        ),
        executors: uniqueOptions(executorRows.map((row) => ({ id: row.userId, name: row.userName }))),
      },
    };
  }
}
