import { z } from "zod";

export const ticketStatuses = ["OPEN", "IN_PROGRESS", "CLOSED"] as const;
const uuid = (message: string) => z.string().uuid(message);
const text = (max: number, message: string) =>
  z.string().trim().min(1, message).max(max);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => value || null);
const isoDateTime = z.iso.datetime({ offset: true });

export const createTicketSchema = z
  .object({
    name: text(255, "Informe o nome do chamado.").optional(),
    description: optionalText(10000),
    companyId: uuid("Selecione um cliente válido."),
    unitId: uuid("Selecione uma unidade válida.").nullable().optional(),
    // Opcional quando há unidade: o provedor vem da conectividade ativa da
    // unidade (resolvido e validado no service). Sem unidade, é obrigatório.
    providerId: uuid("Selecione um provedor válido.").optional(),
    reasonId: uuid("Selecione um motivo válido."),
    assignedToId: uuid("Selecione um responsável válido.")
      .nullable()
      .optional(),
    status: z.enum(ticketStatuses).default("OPEN"),
    openedAt: isoDateTime.optional(),
    closedAt: isoDateTime.nullable().optional(),
  })
  .superRefine((value, context) => {
    if (!value.unitId && !value.providerId) {
      context.addIssue({
        code: "custom",
        path: ["providerId"],
        message: "Selecione o provedor ou uma unidade com provedor vinculado.",
      });
    }
    if (value.status !== "CLOSED" && value.closedAt) {
      context.addIssue({
        code: "custom",
        path: ["closedAt"],
        message:
          "A data de conclusão só pode ser informada para chamados fechados.",
      });
    }
    if (
      value.openedAt &&
      value.closedAt &&
      new Date(value.closedAt) < new Date(value.openedAt)
    ) {
      context.addIssue({
        code: "custom",
        path: ["closedAt"],
        message: "A conclusão não pode anteceder a abertura.",
      });
    }
    if (value.closedAt && new Date(value.closedAt) > new Date()) {
      context.addIssue({
        code: "custom",
        path: ["closedAt"],
        message: "A conclusão não pode estar no futuro.",
      });
    }
  });

export const updateTicketSchema = z
  .object({
    name: text(255, "Informe o nome do chamado.").optional(),
    description: optionalText(10000).optional(),
    openedAt: isoDateTime.optional(),
    closedAt: isoDateTime.nullable().optional(),
    companyId: uuid("Selecione um cliente válido.").optional(),
    unitId: uuid("Selecione uma unidade válida.").nullable().optional(),
    providerId: uuid("Selecione um provedor válido.").optional(),
    reasonId: uuid("Selecione um motivo válido.").optional(),
    assignedToId: uuid("Selecione um responsável válido.")
      .nullable()
      .optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (
      value.openedAt &&
      value.closedAt &&
      new Date(value.closedAt) < new Date(value.openedAt)
    ) {
      context.addIssue({
        code: "custom",
        path: ["closedAt"],
        message: "A conclusão não pode anteceder a abertura.",
      });
    }
    if (value.closedAt && new Date(value.closedAt) > new Date()) {
      context.addIssue({
        code: "custom",
        path: ["closedAt"],
        message: "A conclusão não pode estar no futuro.",
      });
    }
  })
  .refine(
    (value) => Object.keys(value).length > 0,
    "Informe ao menos um campo para atualizar.",
  );

export const ticketStatusSchema = z
  .object({
    status: z.enum(ticketStatuses),
    reason: optionalText(2000),
    closedAt: isoDateTime.optional(),
  })
  .superRefine((value, context) => {
    if (value.status !== "CLOSED" && value.closedAt) {
      context.addIssue({
        code: "custom",
        path: ["closedAt"],
        message: "A data de conclusão só pode ser informada ao concluir.",
      });
    }
    if (value.closedAt && new Date(value.closedAt) > new Date()) {
      context.addIssue({
        code: "custom",
        path: ["closedAt"],
        message: "A conclusão não pode estar no futuro.",
      });
    }
  });

export const createTicketReasonSchema = z.object({
  name: text(120, "Informe o motivo.").transform((value) =>
    value.replace(/\s+/g, " "),
  ),
  description: optionalText(500),
});

export const updateTicketReasonSchema = z
  .object({
    name: text(120, "Informe o motivo.")
      .transform((value) => value.replace(/\s+/g, " "))
      .optional(),
    description: optionalText(500).optional(),
    isActive: z.boolean().optional(),
  })
  .refine(
    (value) => Object.keys(value).length > 0,
    "Informe ao menos um campo para atualizar.",
  );

const ticketQueryShape = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(255).optional(),
  companyId: uuid("Cliente inválido.").optional(),
  unitId: uuid("Unidade inválida.").optional(),
  providerId: uuid("Provedor inválido.").optional(),
  reasonId: uuid("Motivo inválido.").optional(),
  status: z.enum(ticketStatuses).optional(),
  openedFrom: z.iso.date().optional(),
  openedTo: z.iso.date().optional(),
  closedFrom: z.iso.date().optional(),
  closedTo: z.iso.date().optional(),
  sortBy: z
    .enum([
      "openedAt",
      "closedAt",
      "name",
      "number",
      "status",
      "createdAt",
      "company",
      "unit",
      "provider",
      "reason",
    ])
    .default("openedAt"),
  sortDirection: z.enum(["asc", "desc"]).default("desc"),
};

const ticketFiltersObjectSchema = z.object({
  search: ticketQueryShape.search,
  companyId: ticketQueryShape.companyId,
  unitId: ticketQueryShape.unitId,
  providerId: ticketQueryShape.providerId,
  reasonId: ticketQueryShape.reasonId,
  status: ticketQueryShape.status,
  openedFrom: ticketQueryShape.openedFrom,
  openedTo: ticketQueryShape.openedTo,
  closedFrom: ticketQueryShape.closedFrom,
  closedTo: ticketQueryShape.closedTo,
  sortBy: ticketQueryShape.sortBy,
  sortDirection: ticketQueryShape.sortDirection,
});

export const ticketFiltersSchema = ticketFiltersObjectSchema
  .refine(
    (query) =>
      !query.openedFrom ||
      !query.openedTo ||
      query.openedFrom <= query.openedTo,
    {
      message: "O início do período de abertura não pode ser posterior ao fim.",
      path: ["openedFrom"],
    },
  )
  .refine(
    (query) =>
      !query.closedFrom ||
      !query.closedTo ||
      query.closedFrom <= query.closedTo,
    {
      message:
        "O início do período de conclusão não pode ser posterior ao fim.",
      path: ["closedFrom"],
    },
  );

export const listTicketsQuerySchema = z
  .object(ticketQueryShape)
  .refine(
    (query) =>
      !query.openedFrom ||
      !query.openedTo ||
      query.openedFrom <= query.openedTo,
    {
      message: "O início do período de abertura não pode ser posterior ao fim.",
      path: ["openedFrom"],
    },
  )
  .refine(
    (query) =>
      !query.closedFrom ||
      !query.closedTo ||
      query.closedFrom <= query.closedTo,
    {
      message:
        "O início do período de conclusão não pode ser posterior ao fim.",
      path: ["closedFrom"],
    },
  );

export const listReasonsQuerySchema = z.object({
  includeInactive: z.enum(["true", "false"]).default("false"),
});

export const importMappingSchema = z.object({
  number: z.string().optional(),
  name: z.string().optional(),
  description: z.string().optional(),
  company: z.string().optional(),
  unit: z.string().optional(),
  provider: z.string().optional(),
  reason: z.string().optional(),
  status: z.string().optional(),
  openedAt: z.string().optional(),
  closedAt: z.string().optional(),
});

export const importOptionsSchema = z.object({
  mapping: importMappingSchema.optional(),
  importValidRowsOnly: z.enum(["true", "false"]).default("false"),
});

export type CreateTicketInput = z.input<typeof createTicketSchema>;
export type UpdateTicketInput = z.infer<typeof updateTicketSchema>;
/**
 * Registro de atualização do chamado: status e/ou descrição (ao menos um).
 * `requestId` (gerado pelo cliente) torna o envio idempotente: repetir o
 * mesmo envio não cria um segundo registro.
 */
export const ticketUpdateSchema = z
  .object({
    status: z.enum(ticketStatuses).optional(),
    description: z
      .string()
      .trim()
      .max(5000, "A descrição aceita até 5000 caracteres.")
      .optional()
      .transform((value) => value || undefined),
    closedAt: isoDateTime.optional(),
    requestId: z.string().uuid("Identificador de envio inválido.").optional(),
  })
  .superRefine((value, context) => {
    if (!value.status && !value.description) {
      context.addIssue({
        code: "custom",
        path: ["description"],
        message: "Informe um novo status ou uma descrição da atualização.",
      });
    }
    if (value.closedAt && value.status !== "CLOSED") {
      context.addIssue({
        code: "custom",
        path: ["closedAt"],
        message: "A data de conclusão só vale para a conclusão do chamado.",
      });
    }
    if (value.closedAt && new Date(value.closedAt) > new Date()) {
      context.addIssue({
        code: "custom",
        path: ["closedAt"],
        message: "A conclusão não pode estar no futuro.",
      });
    }
  });

export type TicketStatusInput = z.infer<typeof ticketStatusSchema>;
/** Saída validada; `description` vazia já chega como ausente. */
export type TicketUpdateInput = Partial<z.infer<typeof ticketUpdateSchema>>;
export type CreateTicketReasonInput = z.infer<typeof createTicketReasonSchema>;
export type UpdateTicketReasonInput = z.infer<typeof updateTicketReasonSchema>;
export type ListTicketsQuery = z.infer<typeof listTicketsQuerySchema>;
export type TicketFilters = z.infer<typeof ticketFiltersSchema>;
export type ImportMapping = z.infer<typeof importMappingSchema>;
