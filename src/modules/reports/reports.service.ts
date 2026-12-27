import { z } from "zod";

import { prisma } from "../../database/prisma.js";
import { ApiError } from "../../shared/http/api-error.js";
import { permissionCodesOf, type Actor } from "../activities/activities.authorization.js";
import { operationalToday } from "../implementations/implementation-deadline.js";
import { analyticsFiltersShape, resolvePeriod, type Period } from "../analytics/analytics.scope.js";
import { ACTIVITY_REPORTS } from "./reports.activities.js";
import { DAILY_REPORT_REPORTS } from "./reports.daily-reports.js";
import { IMPLEMENTATION_REPORTS } from "./reports.implementations.js";
import { TICKET_REPORTS } from "./reports.tickets.js";
import { UNIT_REPORTS } from "./reports.units.js";
import type { ReportCategory, ReportDefinition, ReportFilters, ReportResult } from "./reports.types.js";

export const REPORTS: ReportDefinition[] = [
  ...IMPLEMENTATION_REPORTS,
  ...ACTIVITY_REPORTS,
  ...TICKET_REPORTS,
  ...DAILY_REPORT_REPORTS,
  ...UNIT_REPORTS,
];

export const CATEGORY_LABEL: Record<ReportCategory, string> = {
  implementations: "Implantações",
  activities: "Atividades",
  tickets: "Chamados",
  "daily-reports": "Diário de Obra",
  units: "Unidades e clientes",
};

/** Limite de linhas por exportação (a tela pagina no servidor). */
export const EXPORT_ROW_LIMIT = 5000;

export const reportQuerySchema = z
  .object({
    ...analyticsFiltersShape,
    status: z.string().trim().max(40).optional(),
    columns: z
      .string()
      .max(1000)
      .optional()
      .transform((value) => (value ? value.split(",").map((item) => item.trim()).filter(Boolean) : undefined)),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict()
  .refine((value) => !value.from || !value.to || value.from <= value.to, {
    message: "A data inicial não pode ser posterior à final.",
    path: ["to"],
  });

export type ReportQuery = z.infer<typeof reportQuerySchema>;

export interface ExecutedReport {
  definition: ReportDefinition;
  period: Period | null;
  result: ReportResult;
  /** Filtros aplicados, já com nomes (para PDF/Excel). */
  appliedFilters: { label: string; value: string }[];
  generatedAt: Date;
}

function summary(definition: ReportDefinition) {
  return {
    key: definition.key,
    category: definition.category,
    categoryLabel: CATEGORY_LABEL[definition.category],
    title: definition.title,
    description: definition.description,
    filters: definition.filters,
    periodMode: definition.periodMode,
    defaultDays: definition.defaultDays ?? null,
    periodField: definition.periodField ?? null,
    statusOptions: definition.statusOptions ?? [],
    customizable: Boolean(definition.customizable),
  };
}

export class ReportsService {
  async catalog(actor: Actor) {
    const codes = await permissionCodesOf(actor);
    return REPORTS.filter((report) => report.permissions.every((code) => codes.has(code))).map(summary);
  }

  async definitionFor(actor: Actor, key: string) {
    const definition = REPORTS.find((report) => report.key === key);
    if (!definition) throw new ApiError("Relatório não encontrado.", 404, "REPORT_NOT_FOUND");
    const codes = await permissionCodesOf(actor);
    if (!definition.permissions.every((code) => codes.has(code))) {
      throw new ApiError("Você não tem permissão para este relatório.", 403, "REPORT_FORBIDDEN");
    }
    return definition;
  }

  async execute(actor: Actor, key: string, query: ReportQuery): Promise<ExecutedReport> {
    const definition = await this.definitionFor(actor, key);
    if (query.status && !definition.statusOptions?.some((option) => option.value === query.status)) {
      throw new ApiError("Status inválido para este relatório.", 422, "REPORT_STATUS_INVALID");
    }
    // Filtros que o relatório não oferece são ignorados (não alteram o resultado em silêncio).
    const allows = (filter: string) => (definition.filters as string[]).includes(filter);
    const filters: ReportFilters = {
      view: allows("view") ? query.view : "all",
      companyId: allows("company") ? query.companyId : undefined,
      implementationId: allows("implementation") ? query.implementationId : undefined,
      responsibleId: allows("responsible") ? query.responsibleId : undefined,
      status: allows("status") ? query.status : undefined,
      from: query.from,
      to: query.to,
      columns: query.columns,
    };
    const period =
      definition.periodMode === "none"
        ? null
        : definition.periodMode === "default"
          ? resolvePeriod(query, definition.defaultDays ?? 30)
          : query.from || query.to
            ? resolvePeriod(query, 3650)
            : null;

    const result = await definition.run({ filters, actorId: actor.id, today: operationalToday(), period });

    if (definition.customizable && query.columns?.length) {
      const chosen = new Set(query.columns);
      result.columns = result.columns.filter((column) => !column.optional || chosen.has(column.key));
    }

    return {
      definition,
      period,
      result,
      appliedFilters: await this.describeFilters(filters, period, definition),
      generatedAt: new Date(),
    };
  }

  /** Resultado para a tela: tabela paginada no servidor. */
  async run(actor: Actor, key: string, query: ReportQuery) {
    const executed = await this.execute(actor, key, query);
    const { rows, ...rest } = executed.result;
    const total = rows.length;
    const start = (query.page - 1) * query.pageSize;
    return {
      report: summary(executed.definition),
      period: executed.period,
      appliedFilters: executed.appliedFilters,
      generatedAt: executed.generatedAt.toISOString(),
      ...rest,
      rows: rows.slice(start, start + query.pageSize),
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / query.pageSize),
    };
  }

  private async describeFilters(filters: ReportFilters, period: Period | null, definition: ReportDefinition) {
    const [company, implementation, responsible] = await Promise.all([
      filters.companyId ? prisma.company.findUnique({ where: { id: filters.companyId }, select: { tradeName: true } }) : null,
      filters.implementationId ? prisma.implementation.findUnique({ where: { id: filters.implementationId }, select: { name: true } }) : null,
      filters.responsibleId ? prisma.user.findUnique({ where: { id: filters.responsibleId }, select: { name: true } }) : null,
    ]);
    const br = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
    const items: { label: string; value: string }[] = [];
    if (period) items.push({ label: `Período (${definition.periodField ?? "data"})`, value: `${br(period.from)} a ${br(period.to)}` });
    if (company) items.push({ label: "Cliente", value: company.tradeName });
    if (implementation) items.push({ label: "Implantação / obra", value: implementation.name });
    if (filters.view === "mine") items.push({ label: "Visão", value: "Somente meus registros" });
    else if (responsible) items.push({ label: "Responsável", value: responsible.name?.trim() || "Usuário sem nome" });
    if (filters.status) {
      items.push({ label: "Status", value: definition.statusOptions?.find((option) => option.value === filters.status)?.label ?? filters.status });
    }
    return items;
  }
}
