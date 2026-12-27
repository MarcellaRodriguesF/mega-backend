import { z } from "zod";

import { DAILY_REPORT_ACTIVITY_STATUSES, DAILY_REPORT_STATUSES } from "./daily-reports.rules.js";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use o formato AAAA-MM-DD.").refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)), "Data inválida.");
const optionalText = (max: number) => z.string().trim().max(max).nullish().transform((value) => (value ? value : null));
const quantity = z.coerce.number().min(0).max(99_999_999_999).nullish().transform((value) => (value === undefined ? null : value));

export const dailyReportStatusSchema = z.enum(DAILY_REPORT_STATUSES);
export const dailyReportActivityStatusSchema = z.enum(DAILY_REPORT_ACTIVITY_STATUSES);

export const listDailyReportsQuerySchema = z.object({
  implementationId: z.uuid().optional(),
  companyId: z.uuid().optional(),
  status: z.union([dailyReportStatusSchema, z.array(dailyReportStatusSchema)]).optional().transform((value) => (value === undefined ? undefined : Array.isArray(value) ? value : [value])),
  from: isoDate.optional(),
  to: isoDate.optional(),
  createdBy: z.enum(["ALL", "MINE"]).default("ALL"),
  search: z.string().trim().max(120).optional(),
  sortBy: z.enum(["number", "reportDate", "status", "createdBy"]).default("reportDate"),
  sortDirection: z.enum(["asc", "desc"]).default("desc"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
}).strict();

const optionalUuid = z.uuid().nullish().or(z.literal("")).transform((value) => value || null);

/** Vínculos do diário: todos opcionais (o registro pode começar sem cliente nem implantação). */
const linkFields = {
  companyId: optionalUuid,
  implementationId: optionalUuid,
  workName: optionalText(255),
};

export const createDailyReportSchema = z.object({
  reportDate: isoDate,
  ...linkFields,
  /** Copia a mão de obra do último diário da mesma obra (atalho de campo). */
  copyLaborFromPrevious: z.boolean().default(false),
}).strict();

export const previousLaborQuerySchema = z.object({
  companyId: optionalUuid.optional(),
  implementationId: optionalUuid.optional(),
}).strict();

export const laborItemSchema = z.object({
  role: z.string().trim().min(1, "Informe a função.").max(120),
  quantity: z.coerce.number().int().min(1).max(999).default(1),
  userId: z.uuid().nullish().transform((value) => value ?? null),
  providerId: z.uuid().nullish().transform((value) => value ?? null),
  professionalName: optionalText(150),
  companyName: optionalText(150),
  notes: optionalText(2000),
}).strict();

export const activityItemSchema = z.object({
  /** Gerado pelo cliente (UUID) para manter vínculos de fotos criados offline. */
  id: z.uuid(),
  parentId: z.uuid().nullish().transform((value) => value ?? null),
  activityId: z.uuid().nullish().transform((value) => value ?? null),
  name: z.string().trim().min(1, "Informe o nome da atividade.").max(255),
  description: optionalText(5000),
  status: dailyReportActivityStatusSchema,
  plannedQuantity: quantity,
  executedQuantity: quantity,
  unit: optionalText(20),
  progressPercent: z.coerce.number().min(0).max(100).nullish(),
  progressManual: z.boolean().optional(),
  notes: optionalText(5000),
}).strict();

/** Salvamento progressivo: substitui o conteúdo editável inteiro (cabeçalho, mão de obra e atividades). */
export const saveDailyReportContentSchema = z.object({
  version: z.number().int().min(1),
  ...linkFields,
  morningConditionId: z.uuid().nullish().transform((value) => value ?? null),
  afternoonConditionId: z.uuid().nullish().transform((value) => value ?? null),
  weatherNotes: optionalText(2000),
  notes: optionalText(10000),
  labor: z.array(laborItemSchema).max(100),
  activities: z.array(activityItemSchema).max(300),
}).strict();

export const reviewDecisionSchema = z.object({
  notes: optionalText(2000),
}).strict();

export const reasonSchema = z.object({
  reason: z.string().trim().min(5, "Descreva a justificativa (mínimo de 5 caracteres).").max(2000),
}).strict();

export const photoFieldsSchema = z.object({
  caption: optionalText(500),
  locationLabel: optionalText(150),
  dailyReportActivityId: z.uuid().nullish().or(z.literal("")).transform((value) => value || null),
  takenAt: z.iso.datetime({ offset: true }).nullish().or(z.literal("")).transform((value) => (value ? new Date(value) : null)),
  clientRequestId: z.uuid().nullish().or(z.literal("")).transform((value) => value || null),
  width: z.coerce.number().int().min(1).max(20000).nullish().or(z.literal("")).transform((value) => (typeof value === "number" ? value : null)),
  height: z.coerce.number().int().min(1).max(20000).nullish().or(z.literal("")).transform((value) => (typeof value === "number" ? value : null)),
});

export const updatePhotoSchema = z.object({
  caption: optionalText(500).optional(),
  locationLabel: optionalText(150).optional(),
  dailyReportActivityId: z.uuid().nullish(),
  sortOrder: z.number().int().min(0).max(100000).optional(),
}).strict().refine((value) => Object.keys(value).length > 0, "Nada para alterar.");

export const weatherConditionSchema = z.object({
  name: z.string().trim().min(2).max(80),
  workable: z.boolean(),
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(10000).default(100),
}).strict();

export const updateWeatherConditionSchema = weatherConditionSchema.partial().strict().refine((value) => Object.keys(value).length > 0, "Nada para alterar.");

export const exportPdfQuerySchema = z.object({
  implementationId: z.uuid().optional(),
  companyId: z.uuid().optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  /** approved = somente aprovados (padrão, envio ao cliente); all = todos os enviados para análise ou aprovados. */
  scope: z.enum(["approved", "all"]).default("approved"),
  title: z.string().trim().max(200).optional(),
}).strict()
  .refine((value) => !value.from || !value.to || value.from <= value.to, { message: "Período inválido.", path: ["to"] })
  .refine((value) => Boolean(value.implementationId || value.companyId || (value.from && value.to)), {
    message: "Informe a implantação, o cliente ou o período do relatório.",
    path: ["from"],
  });

export const catalogImplementationQuerySchema = z.object({ implementationId: z.uuid() }).strict();
export const laborSuggestionsQuerySchema = previousLaborQuerySchema;
export const activityExecutionsQuerySchema = z.object({ activityId: z.uuid() }).strict();

export type ListDailyReportsQuery = z.infer<typeof listDailyReportsQuerySchema>;
export type CreateDailyReportInput = z.infer<typeof createDailyReportSchema>;
export type SaveDailyReportContentInput = z.infer<typeof saveDailyReportContentSchema>;
export type PhotoFieldsInput = z.infer<typeof photoFieldsSchema>;
export type UpdatePhotoInput = z.infer<typeof updatePhotoSchema>;
export type WeatherConditionInput = z.infer<typeof weatherConditionSchema>;
export type PreviousLaborQuery = z.infer<typeof previousLaborQuerySchema>;
export type ExportPdfQuery = z.infer<typeof exportPdfQuerySchema>;
