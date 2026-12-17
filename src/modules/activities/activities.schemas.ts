import { z } from "zod";

import { IMPLEMENTATION_WORK_STATUSES } from "../implementations/implementations.rules.js";
import { ACTIVITY_ASSIGNEE_VIEWS, ACTIVITY_SITUATIONS } from "./activities.central.js";

const uuid = (message: string) => z.string().uuid(message);
const optionalUuid = (message: string) =>
  uuid(message).nullish().transform((value) => value ?? null);

const descriptionSchema = z
  .string()
  .trim()
  .max(5000)
  .nullish()
  .transform((value) => (value == null || value.length === 0 ? null : value));

export const ACTIVITY_SCOPES = ["all", "independent", "linked"] as const;

export const createActivitySchema = z.object({
  name: z.string().trim().min(1, "Informe o nome da atividade.").max(255),
  description: descriptionSchema,
  companyId: optionalUuid("Cliente inválido."),
  unitId: optionalUuid("Unidade inválida."),
  implementationId: optionalUuid("Implantação inválida."),
  stageId: optionalUuid("Etapa inválida."),
});

export const updateActivitySchema = z.object({
  name: z.string().trim().min(1, "Informe o nome da atividade.").max(255),
  description: descriptionSchema,
});

export const updateActivityPlanningSchema = z.object({
  plannedStartAt: z.iso.date().nullable().optional(),
  plannedEndAt: z.iso.date().nullable().optional(),
  plannedDurationDays: z.number().int().positive().nullable().optional(),
  planningNotes: descriptionSchema.optional(),
  reason: z.string().trim().max(2000).nullable().optional(),
}).refine((input) => Object.keys(input).some((key) => key !== "reason"), "Informe ao menos um dado do planejamento.");

export const activityDependencySchema = z.object({ predecessorActivityId: uuid("Atividade predecessora inválida.") });

export const scheduleImportSchema = z.object({
  rows: z.array(z.object({
    key: z.string().trim().min(1).max(100),
    name: z.string().trim().min(1).max(255),
    description: descriptionSchema,
    stageName: z.string().trim().max(255).nullable().optional(),
    stageStartAt: z.iso.date().nullable().optional(),
    stageEndAt: z.iso.date().nullable().optional(),
    startAt: z.iso.date().nullable(),
    endAt: z.iso.date().nullable(),
    predecessors: z.array(z.string().trim().min(1).max(100)).default([]),
    executorEmails: z.array(z.string().trim().min(1).max(255)).default([]),
    supervisorEmail: z.string().trim().max(255).nullable().optional(),
  })).min(1).max(500),
});

const optionalQueryUuid = (message: string) =>
  z.preprocess((value) => (value === "" ? undefined : value), uuid(message).optional());
const optionalQueryDate = (message: string) =>
  z.preprocess((value) => (value === "" ? undefined : value), z.iso.date(message).optional());
const optionalQueryEnum = <T extends readonly [string, ...string[]]>(values: T) =>
  z.preprocess((value) => (value === "" ? undefined : value), z.enum(values).optional());

/** Filtros da Central de Atividades: todos combináveis entre si. */
export const activityCentralFiltersSchema = z
  .object({
    scope: z.enum(ACTIVITY_SCOPES).default("all"),
    assignee: z.enum(ACTIVITY_ASSIGNEE_VIEWS).default("ALL"),
    status: optionalQueryEnum(IMPLEMENTATION_WORK_STATUSES),
    situation: optionalQueryEnum(ACTIVITY_SITUATIONS),
    companyId: optionalQueryUuid("Cliente inválido."),
    unitId: optionalQueryUuid("Unidade inválida."),
    implementationId: optionalQueryUuid("Implantação inválida."),
    executorId: optionalQueryUuid("Executor inválido."),
    supervisorId: optionalQueryUuid("Supervisor inválido."),
    from: optionalQueryDate("Data inicial do período inválida."),
    to: optionalQueryDate("Data final do período inválida."),
    search: z
      .string()
      .trim()
      .max(120, "A busca aceita até 120 caracteres.")
      .optional()
      .transform((value) => (value ? value : undefined)),
  })
  .refine((input) => !input.from || !input.to || input.from <= input.to, {
    message: "A data inicial do período não pode ser posterior à data final.",
    path: ["from"],
  });

export const listActivitiesQuerySchema = activityCentralFiltersSchema.and(
  z.object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  }),
);

export const activityHistoryQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});

export const assignmentSchema = z.object({
  userId: uuid("Usuário inválido."),
  role: z.enum(["EXECUTOR", "SUPERVISOR"]),
});

export const placementSchema = z.object({
  implementationId: uuid("Implantação inválida."),
  stageId: optionalUuid("Etapa inválida."),
  acknowledgeCompleted: z.boolean().default(false),
  reason: descriptionSchema,
});

export const detachSchema = z.object({
  acknowledgeCompleted: z.boolean().default(false),
  reason: descriptionSchema,
});

export type CreateActivityInput = z.infer<typeof createActivitySchema>;
export type UpdateActivityInput = z.infer<typeof updateActivitySchema>;
export type UpdateActivityPlanningInput = z.infer<typeof updateActivityPlanningSchema>;
export type ActivityDependencyInput = z.infer<typeof activityDependencySchema>;
export type ScheduleImportInput = z.infer<typeof scheduleImportSchema>;
export type ListActivitiesQuery = z.infer<typeof listActivitiesQuerySchema>;
export type ActivityCentralFiltersQuery = z.infer<typeof activityCentralFiltersSchema>;
export type ActivityHistoryQuery = z.infer<typeof activityHistoryQuerySchema>;
export type AssignmentInput = z.infer<typeof assignmentSchema>;
export type PlacementInput = z.infer<typeof placementSchema>;
export type DetachInput = z.infer<typeof detachSchema>;
