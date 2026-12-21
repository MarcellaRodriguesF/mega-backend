import { z } from "zod";

import { IMPLEMENTATION_DEADLINE_FILTERS } from "./implementation-deadline.js";
import { IMPLEMENTATION_STATUSES } from "./implementations.rules.js";

const uuid = (message: string) => z.string().uuid(message);
const optionalUuid = (message: string) =>
  uuid(message).nullish().transform((value) => value ?? null);

const descriptionSchema = z
  .string()
  .trim()
  .max(5000)
  .nullish()
  .transform((value) => {
    if (value == null || value.length === 0) return null;
    return value;
  });

export const createImplementationSchema = z.object({
  name: z.string().trim().min(1, "Informe o nome da implantação.").max(255),
  description: descriptionSchema,
  templateId: optionalUuid("Selecione um template publicado."),
  companyId: optionalUuid("Cliente inválido."),
  unitId: optionalUuid("Unidade inválida."),
  originalExpectedCompletionAt: z.iso.date().nullish().transform((value) => value ?? null),
  commercialNotes: descriptionSchema,
  // Atribuição inicial opcional: aplicada na mesma transação da criação, com as
  // mesmas regras de PUT /:id/responsible (exige IMPLEMENTATIONS_ASSIGN_RESPONSIBLE).
  responsibleUserId: optionalUuid("Responsável inválido."),
});

/**
 * PATCH parcial: campo omitido = mantém o valor atual; `null` ou texto vazio
 * = limpa explicitamente. (Antes, omitir `description` apagava a descrição.)
 * A previsão original e o status não são editáveis por aqui.
 */
const patchTextSchema = z
  .string()
  .trim()
  .max(5000)
  .nullable()
  .optional()
  .transform((value) => (value === undefined ? undefined : value === null || value.length === 0 ? null : value));

export const updateImplementationSchema = z
  .object({
    name: z.string().trim().min(1, "Informe o nome da implantação.").max(255).optional(),
    description: patchTextSchema,
    commercialNotes: patchTextSchema,
  })
  .strict()
  .refine((input) => Object.values(input).some((value) => value !== undefined), {
    message: "Informe ao menos um campo para atualização.",
  });

/** Cancelamento: motivo opcional (a obrigatoriedade não foi definida pela MEGA). */
export const cancelImplementationSchema = z
  .object({
    reason: z.string().trim().max(2000).optional().transform((value) => (value ? value : undefined)),
  })
  .strict();

/**
 * Conclusão: corpo vazio. A data é sempre a do servidor; campos como
 * `completedAt` enviados pelo cliente são recusados.
 */
export const completeImplementationSchema = z.object({}).strict();

export const assignImplementationResponsibleSchema = z.object({ userId: z.string().uuid() });
export const confirmImplementationReceiptSchema = z.object({ reason: z.string().trim().min(1).max(2000).optional() });
export const updateImplementationForecastSchema = z.object({
  currentExpectedCompletionAt: z.iso.date().nullable(),
  reason: z.string().trim().min(1, "Informe a justificativa da revisão.").max(2000),
});

export const listImplementationsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  unitId: uuid("Unidade inválida.").optional(),
  companyId: uuid("Empresa inválida.").optional(),
  status: z.enum(IMPLEMENTATION_STATUSES).optional(),
  responsibleId: uuid("Responsável inválido.").optional(),
  deadline: z.enum(IMPLEMENTATION_DEADLINE_FILTERS).optional(),
  includeActivities: z
    .enum(["true", "false"])
    .optional()
    .transform((value) => value === "true"),
});

export const implementationDashboardQuerySchema = z.object({
  responsibleId: uuid("Responsável inválido.").optional(),
  companyId: uuid("Cliente inválido.").optional(),
  unitId: uuid("Unidade inválida.").optional(),
  status: z.enum(IMPLEMENTATION_STATUSES).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  deadline: z.enum(IMPLEMENTATION_DEADLINE_FILTERS).optional(),
}).refine((filters) => !filters.from || !filters.to || filters.from <= filters.to, { message: "O início do período não pode ser posterior ao fim.", path: ["from"] });

export const catalogUnitsQuerySchema = z.object({
  companyId: uuid("Empresa inválida.").optional(),
});

export const stageSchema = z.object({
  name: z.string().trim().min(1, "Informe o nome da etapa.").max(255),
  description: descriptionSchema,
  plannedStartAt: z.iso.date().nullable().optional(),
  plannedEndAt: z.iso.date().nullable().optional(),
}).refine((stage) => Boolean(stage.plannedStartAt) === Boolean(stage.plannedEndAt), {
  message: "Informe as datas inicial e final da etapa.",
}).refine((stage) => !stage.plannedStartAt || !stage.plannedEndAt || stage.plannedEndAt >= stage.plannedStartAt, {
  message: "A data final deve ser igual ou posterior à data inicial.",
});

export const reorderStagesSchema = z.object({
  ids: z.array(uuid("Identificador inválido.")).min(1),
});

type ParsedCreateImplementation = z.infer<typeof createImplementationSchema>;
export type CreateImplementationInput = Omit<ParsedCreateImplementation, "originalExpectedCompletionAt" | "commercialNotes" | "responsibleUserId"> &
  Partial<Pick<ParsedCreateImplementation, "originalExpectedCompletionAt" | "commercialNotes" | "responsibleUserId">>;
export type UpdateImplementationInput = z.infer<typeof updateImplementationSchema>;
export type CancelImplementationInput = z.infer<typeof cancelImplementationSchema>;
export type ListImplementationsQuery = z.infer<typeof listImplementationsQuerySchema>;
export type ImplementationDashboardQuery = z.infer<typeof implementationDashboardQuerySchema>;
export type CatalogUnitsQuery = z.infer<typeof catalogUnitsQuerySchema>;
export type StageInput = z.infer<typeof stageSchema>;
export type ReorderStagesInput = z.infer<typeof reorderStagesSchema>;
