import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../database/prisma.js";
import { PERMISSIONS } from "../authorization/authorization.permissions.js";
import { situationWhere } from "../activities/activities.central.js";
import { resolveDeadline } from "../implementations/implementation-deadline.js";
import { implementationScope, timestampRange, dateRange } from "../analytics/analytics.scope.js";
import {
  average,
  barChart,
  byCountDesc,
  dayOrNull,
  monthOfDate,
  monthOfTimestamp,
  monthlyChart,
  monthsOf,
  nameOf,
  percent,
  tally,
} from "./reports.helpers.js";
import {
  DEADLINE_LABEL,
  IMPLEMENTATION_STATUS_LABEL,
  options,
  type CellValue,
  type ReportContext,
  type ReportDefinition,
} from "./reports.types.js";

const FILTERS = ["company", "implementation", "responsible", "view"] as const;

async function loadImplementations(context: ReportContext, extra: Prisma.ImplementationWhereInput = {}) {
  const { filters, actorId, today } = context;
  const where: Prisma.ImplementationWhereInput = {
    AND: [implementationScope(filters, actorId), filters.status ? { status: filters.status as never } : {}, extra],
  };
  const rows = await prisma.implementation.findMany({
    where,
    select: {
      id: true,
      name: true,
      status: true,
      companyTradeName: true,
      unitName: true,
      startedAt: true,
      completedAt: true,
      originalExpectedCompletionAt: true,
      currentExpectedCompletionAt: true,
      responsibleUserId: true,
      responsibleUser: { select: { name: true, email: true } },
    },
    orderBy: [{ startedAt: "desc" }, { name: "asc" }],
  });
  const ids = rows.map((row) => row.id);
  const [statusCounts, overdueCounts] = ids.length
    ? await Promise.all([
        prisma.activity.groupBy({ by: ["implementationId", "status"], where: { implementationId: { in: ids } }, _count: { _all: true } }),
        prisma.activity.groupBy({
          by: ["implementationId"],
          where: { AND: [{ implementationId: { in: ids } }, situationWhere("OVERDUE", today)] },
          _count: { _all: true },
        }),
      ])
    : [[], []];
  const activities = new Map<string, { total: number; done: number }>();
  for (const row of statusCounts) {
    if (!row.implementationId) continue;
    const entry = activities.get(row.implementationId) ?? { total: 0, done: 0 };
    entry.total += row._count._all;
    if (row.status === "COMPLETED") entry.done += row._count._all;
    activities.set(row.implementationId, entry);
  }
  const overdue = new Map(overdueCounts.map((row) => [row.implementationId, row._count._all]));
  return rows.map((row) => {
    const deadline = resolveDeadline(row, today);
    const entry = activities.get(row.id) ?? { total: 0, done: 0 };
    return {
      ...row,
      responsible: nameOf(row.responsibleUser),
      deadline,
      activityCount: entry.total,
      completedActivityCount: entry.done,
      overdueActivityCount: overdue.get(row.id) ?? 0,
      progress: entry.total ? Math.round((entry.done * 100) / entry.total) : 0,
    };
  });
}

type ImplementationRow = Awaited<ReturnType<typeof loadImplementations>>[number];

function statusKpis(rows: ImplementationRow[]) {
  return [
    { label: "Implantações", value: rows.length, format: "number" as const },
    { label: "Em andamento", value: rows.filter((row) => row.status === "IN_PROGRESS").length, format: "number" as const },
    { label: "Atrasadas", value: rows.filter((row) => row.deadline.status === "OVERDUE").length, format: "number" as const, hint: "Em andamento com previsão atual vencida." },
    { label: "Concluídas", value: rows.filter((row) => row.status === "COMPLETED").length, format: "number" as const },
  ];
}

function statusRows(rows: ImplementationRow[]) {
  const counts = tally(rows, (row) => row.status);
  return Object.entries(IMPLEMENTATION_STATUS_LABEL).map(([status, label]) => ({
    status: label,
    count: counts.get(status) ?? 0,
    share: percent(counts.get(status) ?? 0, rows.length),
  }));
}

const general: ReportDefinition = {
  key: "implementations-general",
  category: "implementations",
  title: "Relatório geral de implantações",
  description: "Identificação, cliente, responsável, status, cronograma, evolução e pendências de cada implantação. Escolha as colunas.",
  permissions: [PERMISSIONS.IMPLEMENTATIONS],
  filters: ["period", ...FILTERS, "status"],
  periodMode: "optional",
  periodField: "data de início",
  statusOptions: options(IMPLEMENTATION_STATUS_LABEL),
  customizable: true,
  async run(context) {
    const rows = await loadImplementations(context, context.period ? { startedAt: timestampRange(context.period) } : {});
    return {
      kpis: statusKpis(rows),
      chart: barChart("Implantações por status", statusRows(rows), "status", [{ key: "count", label: "Implantações" }]),
      columns: [
        { key: "name", label: "Implantação", linkKey: "href" },
        { key: "client", label: "Cliente", optional: true },
        { key: "unit", label: "Unidade", optional: true },
        { key: "responsible", label: "Responsável", optional: true },
        { key: "status", label: "Status", optional: true },
        { key: "startedAt", label: "Início", format: "date", optional: true },
        { key: "originalForecast", label: "Previsão original", format: "date", optional: true },
        { key: "currentForecast", label: "Previsão atual", format: "date", optional: true },
        { key: "deadline", label: "Prazo", optional: true },
        { key: "activities", label: "Atividades", format: "number", optional: true },
        { key: "completedActivities", label: "Concluídas", format: "number", optional: true },
        { key: "progress", label: "Evolução", format: "percent", optional: true },
        { key: "overdueActivities", label: "Atividades atrasadas", format: "number", optional: true },
      ],
      rows: rows.map((row) => ({
        href: `/implementations/${row.id}`,
        name: row.name,
        client: row.companyTradeName,
        unit: row.unitName,
        responsible: row.responsible,
        status: IMPLEMENTATION_STATUS_LABEL[row.status],
        startedAt: dayOrNull(row.startedAt),
        originalForecast: dayOrNull(row.originalExpectedCompletionAt),
        currentForecast: dayOrNull(row.currentExpectedCompletionAt),
        deadline: DEADLINE_LABEL[row.deadline.status],
        activities: row.activityCount,
        completedActivities: row.completedActivityCount,
        progress: row.progress,
        overdueActivities: row.overdueActivityCount,
      })),
      notes: ["Evolução = atividades concluídas ÷ atividades da implantação.", "Atividades atrasadas: data final planejada vencida, sem conclusão (regra da Central de Atividades)."],
    };
  },
};

const byStatus: ReportDefinition = {
  key: "implementations-by-status",
  category: "implementations",
  title: "Implantações por status",
  description: "Distribuição das implantações entre os status do ciclo de vida.",
  permissions: [PERMISSIONS.IMPLEMENTATIONS],
  filters: ["period", ...FILTERS],
  periodMode: "optional",
  periodField: "data de início",
  async run(context) {
    const rows = await loadImplementations(context, context.period ? { startedAt: timestampRange(context.period) } : {});
    const grouped = statusRows(rows);
    return {
      kpis: statusKpis(rows),
      chart: barChart("Implantações por status", grouped, "status", [{ key: "count", label: "Implantações" }]),
      columns: [
        { key: "status", label: "Status" },
        { key: "count", label: "Implantações", format: "number" },
        { key: "share", label: "Participação", format: "percent" },
      ],
      rows: grouped,
      notes: [],
    };
  },
};

const overdue: ReportDefinition = {
  key: "implementations-overdue",
  category: "implementations",
  title: "Implantações atrasadas",
  description: "Implantações em andamento com a previsão atual vencida, das mais atrasadas para as menos.",
  permissions: [PERMISSIONS.IMPLEMENTATIONS],
  filters: [...FILTERS],
  periodMode: "none",
  async run(context) {
    const rows = (await loadImplementations(context, { status: "IN_PROGRESS", currentExpectedCompletionAt: { lt: context.today } }))
      .sort((a, b) => (b.deadline.daysOverdue ?? 0) - (a.deadline.daysOverdue ?? 0));
    const days = rows.map((row) => row.deadline.daysOverdue ?? 0);
    return {
      kpis: [
        { label: "Atrasadas", value: rows.length, format: "number" },
        { label: "Atraso médio", value: average(days), format: "days" },
        { label: "Maior atraso", value: days.length ? Math.max(...days) : null, format: "days" },
      ],
      chart: barChart("Dias de atraso", rows.map((row) => ({ name: row.name, days: row.deadline.daysOverdue ?? 0 })), "name", [{ key: "days", label: "Dias de atraso" }]),
      columns: [
        { key: "name", label: "Implantação", linkKey: "href" },
        { key: "client", label: "Cliente" },
        { key: "responsible", label: "Responsável" },
        { key: "currentForecast", label: "Previsão atual", format: "date" },
        { key: "daysOverdue", label: "Dias de atraso", format: "number" },
        { key: "progress", label: "Evolução", format: "percent" },
        { key: "overdueActivities", label: "Atividades atrasadas", format: "number" },
      ],
      rows: rows.map((row) => ({
        href: `/implementations/${row.id}`,
        name: row.name,
        client: row.companyTradeName,
        responsible: row.responsible,
        currentForecast: dayOrNull(row.currentExpectedCompletionAt),
        daysOverdue: row.deadline.daysOverdue,
        progress: row.progress,
        overdueActivities: row.overdueActivityCount,
      })),
      notes: ["Atraso = dias desde a previsão atual (fuso de São Paulo). Não há classificação de \"em risco\" validada."],
    };
  },
};

const evolution: ReportDefinition = {
  key: "implementations-evolution",
  category: "implementations",
  title: "Evolução das implantações",
  description: "Implantações iniciadas e concluídas mês a mês.",
  permissions: [PERMISSIONS.IMPLEMENTATIONS],
  filters: ["period", ...FILTERS],
  periodMode: "default",
  defaultDays: 365,
  periodField: "data de início ou de conclusão",
  async run(context) {
    const period = context.period!;
    const range = timestampRange(period);
    const rows = await loadImplementations(context, { OR: [{ startedAt: range }, { completedAt: range }] });
    const months = monthsOf(period);
    const started = tally(rows.filter((row) => row.startedAt >= range.gte && row.startedAt <= range.lte), (row) => monthOfTimestamp(row.startedAt));
    const completed = tally(
      rows.filter((row) => row.status === "COMPLETED" && row.completedAt && row.completedAt >= range.gte && row.completedAt <= range.lte),
      (row) => monthOfTimestamp(row.completedAt!),
    );
    const totalStarted = [...started.values()].reduce((sum, value) => sum + value, 0);
    const totalCompleted = [...completed.values()].reduce((sum, value) => sum + value, 0);
    return {
      kpis: [
        { label: "Iniciadas no período", value: totalStarted, format: "number" },
        { label: "Concluídas no período", value: totalCompleted, format: "number" },
      ],
      chart: monthlyChart("Iniciadas e concluídas por mês", months, [
        { key: "started", label: "Iniciadas", counts: started },
        { key: "completed", label: "Concluídas", counts: completed },
      ]),
      columns: [
        { key: "month", label: "Mês" },
        { key: "started", label: "Iniciadas", format: "number" },
        { key: "completed", label: "Concluídas", format: "number" },
      ],
      rows: months.map((month) => ({ month: `${month.slice(5)}/${month.slice(0, 4)}`, started: started.get(month) ?? 0, completed: completed.get(month) ?? 0 })),
      notes: [],
    };
  },
};

const byResponsible: ReportDefinition = {
  key: "implementations-by-responsible",
  category: "implementations",
  title: "Desempenho por responsável",
  description: "Carteira de cada responsável geral: em andamento, atrasadas, concluídas e evolução média.",
  permissions: [PERMISSIONS.IMPLEMENTATIONS],
  filters: ["period", "company", "implementation", "responsible"],
  periodMode: "optional",
  periodField: "data de início",
  async run(context) {
    const rows = await loadImplementations(context, context.period ? { startedAt: timestampRange(context.period) } : {});
    const groups = new Map<string, ImplementationRow[]>();
    for (const row of rows) {
      const key = row.responsible ?? "Sem responsável";
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    const grouped = [...groups.entries()]
      .map(([responsible, items]) => {
        const open = items.filter((item) => item.status === "IN_PROGRESS");
        return {
          responsible,
          total: items.length,
          inProgress: open.length,
          overdue: items.filter((item) => item.deadline.status === "OVERDUE").length,
          completed: items.filter((item) => item.status === "COMPLETED").length,
          onTimeShare: percent(open.filter((item) => item.deadline.status === "ON_TIME").length, open.length),
          averageProgress: average(open.map((item) => item.progress)),
        } as Record<string, CellValue>;
      })
      .sort(byCountDesc("total", "responsible"));
    return {
      kpis: [
        { label: "Responsáveis", value: grouped.filter((row) => row.responsible !== "Sem responsável").length, format: "number" },
        { label: "Implantações", value: rows.length, format: "number" },
        { label: "Sem responsável", value: rows.filter((row) => !row.responsibleUserId).length, format: "number" },
      ],
      chart: barChart("Em andamento e atrasadas por responsável", grouped, "responsible", [
        { key: "inProgress", label: "Em andamento" },
        { key: "overdue", label: "Atrasadas" },
      ]),
      columns: [
        { key: "responsible", label: "Responsável" },
        { key: "total", label: "Total", format: "number" },
        { key: "inProgress", label: "Em andamento", format: "number" },
        { key: "overdue", label: "Atrasadas", format: "number" },
        { key: "completed", label: "Concluídas", format: "number" },
        { key: "onTimeShare", label: "No prazo (em andamento)", format: "percent" },
        { key: "averageProgress", label: "Evolução média (em andamento)", format: "percent" },
      ],
      rows: grouped,
      notes: ["Indicadores descritivos da carteira; não há meta de desempenho definida."],
    };
  },
};

const forecasts: ReportDefinition = {
  key: "implementations-forecasts",
  category: "implementations",
  title: "Previsões de conclusão",
  description: "Implantações abertas com a previsão atual, a previsão prometida ao cliente e se houve revisão.",
  permissions: [PERMISSIONS.IMPLEMENTATIONS],
  filters: ["period", ...FILTERS],
  periodMode: "optional",
  periodField: "previsão atual",
  async run(context) {
    const extra: Prisma.ImplementationWhereInput = {
      status: { in: ["IN_PROGRESS", "WAITING_ASSIGNMENT", "WAITING_RECEIPT"] },
      ...(context.period ? { currentExpectedCompletionAt: dateRange(context.period) } : {}),
    };
    const rows = (await loadImplementations(context, extra)).sort(
      (a, b) => (a.currentExpectedCompletionAt?.getTime() ?? Infinity) - (b.currentExpectedCompletionAt?.getTime() ?? Infinity),
    );
    const revised = (row: ImplementationRow) =>
      Boolean(row.originalExpectedCompletionAt && row.currentExpectedCompletionAt && dayOrNull(row.originalExpectedCompletionAt) !== dayOrNull(row.currentExpectedCompletionAt));
    const withForecast = rows.filter((row) => row.currentExpectedCompletionAt);
    const months = [...new Set(withForecast.map((row) => monthOfDate(row.currentExpectedCompletionAt!)))].sort();
    return {
      kpis: [
        { label: "Abertas", value: rows.length, format: "number" },
        { label: "Com previsão", value: withForecast.length, format: "number" },
        { label: "Previsão revisada", value: rows.filter(revised).length, format: "number", hint: "Previsão atual diferente da prometida ao cliente." },
        { label: "Sem previsão", value: rows.length - withForecast.length, format: "number" },
      ],
      chart: monthlyChart("Conclusões previstas por mês", months, [
        { key: "forecast", label: "Previstas", counts: tally(withForecast, (row) => monthOfDate(row.currentExpectedCompletionAt!)) },
      ]),
      columns: [
        { key: "name", label: "Implantação", linkKey: "href" },
        { key: "client", label: "Cliente" },
        { key: "responsible", label: "Responsável" },
        { key: "status", label: "Status" },
        { key: "originalForecast", label: "Prometida ao cliente", format: "date" },
        { key: "currentForecast", label: "Previsão atual", format: "date" },
        { key: "revised", label: "Revisada" },
        { key: "deadline", label: "Prazo" },
        { key: "progress", label: "Evolução", format: "percent" },
      ],
      rows: rows.map((row) => ({
        href: `/implementations/${row.id}`,
        name: row.name,
        client: row.companyTradeName,
        responsible: row.responsible,
        status: IMPLEMENTATION_STATUS_LABEL[row.status],
        originalForecast: dayOrNull(row.originalExpectedCompletionAt),
        currentForecast: dayOrNull(row.currentExpectedCompletionAt),
        revised: revised(row) ? "Sim" : "Não",
        deadline: DEADLINE_LABEL[row.deadline.status],
        progress: row.progress,
      })),
      notes: [],
    };
  },
};

export const IMPLEMENTATION_REPORTS = [general, byStatus, overdue, evolution, byResponsible, forecasts];
