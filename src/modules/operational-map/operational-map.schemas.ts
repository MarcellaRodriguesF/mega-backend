import { z } from "zod";

import { ACTIVITY_SITUATIONS } from "../activities/activities.central.js";

/**
 * Situações de implantação aceitas no mapa: os status abertos e o atraso de
 * previsão (mesma regra de `deadlineWhere("OVERDUE")`). Concluídas e
 * canceladas não aparecem no mapa.
 */
export const MAP_IMPLEMENTATION_SITUATIONS = [
  "WAITING_ASSIGNMENT",
  "WAITING_RECEIPT",
  "IN_PROGRESS",
  "OVERDUE",
] as const;
export type MapImplementationSituation = (typeof MAP_IMPLEMENTATION_SITUATIONS)[number];

/** Atividades no mapa nunca estão concluídas: status abertos + situações da Central. */
export const MAP_ACTIVITY_STATUSES = ["NOT_STARTED", "IN_PROGRESS"] as const;

const optionalUuid = (message: string) =>
  z.preprocess((value) => (value === "" ? undefined : value), z.string().uuid(message).optional());
const optionalEnum = <T extends readonly [string, ...string[]]>(values: T) =>
  z.preprocess((value) => (value === "" ? undefined : value), z.enum(values).optional());

export const operationalMapQuerySchema = z.object({
  companyId: optionalUuid("Cliente inválido."),
  unitId: optionalUuid("Unidade inválida."),
  implementationSituation: optionalEnum(MAP_IMPLEMENTATION_SITUATIONS),
  activityStatus: optionalEnum(MAP_ACTIVITY_STATUSES),
  activitySituation: optionalEnum(ACTIVITY_SITUATIONS),
  responsibleId: optionalUuid("Responsável inválido."),
  executorId: optionalUuid("Executor inválido."),
});

export type OperationalMapQuery = z.infer<typeof operationalMapQuerySchema>;
