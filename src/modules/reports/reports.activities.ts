import { businessDayOf } from "../../shared/dates/business-date.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../database/prisma.js";
import { PERMISSIONS } from "../authorization/authorization.permissions.js";
import { resolveActivityDeadline, situationWhere } from "../activities/activities.central.js";
import { activityScope, dateRange, isoDay, timestampRange, type Period } from "../analytics/analytics.scope.js";
import {
  average,
  barChart,
  byCountDesc,
  dayOrNull,
  monthOfDate,
  monthOfTimestamp,
  monthlyChart,
  monthsOf,
  percent,
  tally,
  timeOrNull,
} from "./reports.helpers.js";
import {
  ACTIVITY_DEADLINE_LABEL,
  WORK_STATUS_LABEL,
  options,
  type CellValue,
  type ReportContext,
  type ReportDefinition,
} from "./reports.types.js";

const FILTERS = ["company", "implementation", "responsible", "view"] as const;

/** Intervalo planejado que cruza o período (mesma regra do filtro de período da Central). */
function plannedOverlap(period: Period): Prisma.ActivityWhereInput {
  const range = dateRange(period);
  return { AND: [{ plannedEndAt: { gte: range.gte } }, { plannedStartAt: { lte: range.lte } }] };
}

async function loadActivities(context: ReportContext, extra: Prisma.ActivityWhereInput = {}) {
  const { filters, actorId, today } = context;
  const rows = await prisma.activity.findMany({
    where: { AND: [activityScope(filters, actorId), filters.status ? { status: filters.status as never } : {}, extra] },
    select: {
      id: true,
      name: true,
      status: true,
      plannedStartAt: true,
      plannedEndAt: true,
      completedAt: true,
      companyTradeName: true,
      implementation: { select: { id: true, name: true, status: true, companyTradeName: true } },
      stage: { select: { name: true } },
      assignments: { select: { userName: true, role: true } },
    },
    orderBy: [{ plannedEndAt: { sort: "asc", nulls: "last" } }, { name: "asc" }],
  });
  return rows.map((row) => {
    const executors = row.assignments.filter((item) => item.role === "EXECUTOR").map((item) => item.userName);
    const supervisors = row.assignments.filter((item) => item.role === "SUPERVISOR").map((item) => item.userName);
    return { ...row, executors, supervisors, deadline: resolveActivityDeadline(row, today) };
  });
}

type ActivityRow = Awaited<ReturnType<typeof loadActivities>>[number];

const LIST_COLUMNS = [
  { key: "name", label: "Atividade", linkKey: "href" },
  { key: "implementation", label: "Implantação" },
  { key: "executors", label: "Executor(es)" },
  { key: "plannedEnd", label: "Prazo", format: "date" as const },
  { key: "status", label: "Status" },
  { key: "deadline", label: "Situação do prazo" },
];

function listRow(row: ActivityRow): Record<string, CellValue> {
  return {
    href: `/activities/${row.id}`,
    name: row.name,
    implementation: row.implementation?.name ?? "Independente",
    client: row.companyTradeName ?? row.implementation?.companyTradeName ?? null,
    executors: row.executors.join(", ") || null,
    supervisors: row.supervisors.join(", ") || null,
    plannedStart: dayOrNull(row.plannedStartAt),
    plannedEnd: dayOrNull(row.plannedEndAt),
    completedAt: timeOrNull(row.completedAt),
    status: WORK_STATUS_LABEL[row.status],
    deadline: ACTIVITY_DEADLINE_LABEL[row.deadline.status],
    daysOverdue: row.deadline.daysOverdue,
  };
}

function statusKpis(rows: ActivityRow[]) {
  return [
    { label: "Atividades", value: rows.length, format: "number" as const },
    { label: "Não iniciadas", value: rows.filter((row) => row.status === "NOT_STARTED").length, format: "number" as const },
    { label: "Em andamento", value: rows.filter((row) => row.status === "IN_PROGRESS").length, format: "number" as const },
    { label: "Concluídas", value: rows.filter((row) => row.status === "COMPLETED").length, format: "number" as const },
    { label: "Atrasadas", value: rows.filter((row) => row.deadline.status === "OVERDUE").length, format: "number" as const },
  ];
}

function statusChart(rows: ActivityRow[]) {
  const counts = tally(rows, (row) => row.status);
  return barChart(
    "Atividades por status",
    Object.entries(WORK_STATUS_LABEL).map(([status, label]) => ({ status: label, count: counts.get(status) ?? 0 })),
    "status",
    [{ key: "count", label: "Atividades" }],
  );
}

/** Concluída no prazo: data de conclusão (São Paulo) até a data final planejada. */
function completedOnTime(row: ActivityRow) {
  if (!row.completedAt || !row.plannedEndAt) return null;
  const completedDay = businessDayOf(row.completedAt);
  return completedDay <= isoDay(row.plannedEndAt);
}

const byPeriod: ReportDefinition = {
  key: "activities-by-period",
  category: "activities",
  title: "Atividades por período",
  description: "Atividades cujo intervalo planejado cruza o período, com status e situação do prazo.",
  permissions: [PERMISSIONS.ACTIVITIES],
  filters: ["period", ...FILTERS, "status"],
  periodMode: "default",
  defaultDays: 30,
  periodField: "intervalo planejado",
  statusOptions: options(WORK_STATUS_LABEL),
  async run(context) {
    const rows = await loadActivities(context, plannedOverlap(context.period!));
    return { kpis: statusKpis(rows), chart: statusChart(rows), columns: LIST_COLUMNS, rows: rows.map(listRow), notes: ["Atividades sem datas planejadas não entram neste recorte."] };
  },
};

const pending: ReportDefinition = {
  key: "activities-pending",
  category: "activities",
  title: "Atividades pendentes",
  description: "Atividades não concluídas, com executores, prazo e situação.",
  permissions: [PERMISSIONS.ACTIVITIES],
  filters: [...FILTERS],
  periodMode: "none",
  async run(context) {
    const rows = await loadActivities(context, { status: { not: "COMPLETED" } });
    return {
      kpis: [
        { label: "Pendentes", value: rows.length, format: "number" },
        { label: "Não iniciadas", value: rows.filter((row) => row.status === "NOT_STARTED").length, format: "number" },
        { label: "Em andamento", value: rows.filter((row) => row.status === "IN_PROGRESS").length, format: "number" },
        { label: "Atrasadas", value: rows.filter((row) => row.deadline.status === "OVERDUE").length, format: "number" },
        { label: "Não planejadas", value: rows.filter((row) => row.deadline.status === "NO_DATES").length, format: "number" },
      ],
      chart: barChart(
        "Pendentes por situação do prazo",
        [...tally(rows, (row) => ACTIVITY_DEADLINE_LABEL[row.deadline.status]).entries()].map(([situation, count]) => ({ situation, count })).sort(byCountDesc("count", "situation")),
        "situation",
        [{ key: "count", label: "Atividades" }],
      ),
      columns: LIST_COLUMNS,
      rows: rows.map(listRow),
      notes: [],
    };
  },
};

const overdue: ReportDefinition = {
  key: "activities-overdue",
  category: "activities",
  title: "Atividades atrasadas",
  description: "Data final planejada vencida e atividade não concluída (independentes ou de implantação em andamento).",
  permissions: [PERMISSIONS.ACTIVITIES],
  filters: [...FILTERS],
  periodMode: "none",
  async run(context) {
    const rows = (await loadActivities(context, situationWhere("OVERDUE", context.today))).sort(
      (a, b) => (b.deadline.daysOverdue ?? 0) - (a.deadline.daysOverdue ?? 0),
    );
    const days = rows.map((row) => row.deadline.daysOverdue ?? 0);
    const byImplementation = [...tally(rows, (row) => row.implementation?.name ?? "Independentes").entries()]
      .map(([implementation, count]) => ({ implementation, count }))
      .sort(byCountDesc("count", "implementation"));
    return {
      kpis: [
        { label: "Atrasadas", value: rows.length, format: "number" },
        { label: "Atraso médio", value: average(days), format: "days" },
        { label: "Sem executor", value: rows.filter((row) => !row.executors.length).length, format: "number" },
      ],
      chart: barChart("Atrasadas por implantação", byImplementation, "implementation", [{ key: "count", label: "Atividades" }]),
      columns: [...LIST_COLUMNS.slice(0, 4), { key: "daysOverdue", label: "Dias de atraso", format: "number" as const }, { key: "status", label: "Status" }],
      rows: rows.map(listRow),
      notes: [],
    };
  },
};

const completed: ReportDefinition = {
  key: "activities-completed",
  category: "activities",
  title: "Atividades concluídas",
  description: "Atividades concluídas no período e se a conclusão ocorreu dentro do prazo planejado.",
  permissions: [PERMISSIONS.ACTIVITIES],
  filters: ["period", ...FILTERS],
  periodMode: "default",
  defaultDays: 30,
  periodField: "data de conclusão",
  async run(context) {
    const rows = (await loadActivities(context, { status: "COMPLETED", completedAt: timestampRange(context.period!) })).sort(
      (a, b) => (b.completedAt?.getTime() ?? 0) - (a.completedAt?.getTime() ?? 0),
    );
    const evaluated = rows.filter((row) => completedOnTime(row) !== null);
    const onTime = evaluated.filter((row) => completedOnTime(row)).length;
    return {
      kpis: [
        { label: "Concluídas", value: rows.length, format: "number" },
        { label: "No prazo", value: onTime, format: "number" },
        { label: "Após o prazo", value: evaluated.length - onTime, format: "number" },
        { label: "Concluídas no prazo", value: evaluated.length ? percent(onTime, evaluated.length) : null, format: "percent", hint: "Entre as que tinham data final planejada." },
      ],
      chart: monthlyChart("Concluídas por mês", monthsOf(context.period!), [
        { key: "completed", label: "Concluídas", counts: tally(rows, (row) => monthOfTimestamp(row.completedAt!)) },
      ]),
      columns: [
        { key: "name", label: "Atividade", linkKey: "href" },
        { key: "implementation", label: "Implantação" },
        { key: "executors", label: "Executor(es)" },
        { key: "plannedEnd", label: "Prazo", format: "date" },
        { key: "completedAt", label: "Conclusão", format: "datetime" },
        { key: "onTime", label: "No prazo" },
      ],
      rows: rows.map((row) => ({ ...listRow(row), onTime: completedOnTime(row) === null ? "Sem prazo" : completedOnTime(row) ? "Sim" : "Não" })),
      notes: [],
    };
  },
};

const byResponsible: ReportDefinition = {
  key: "activities-by-responsible",
  category: "activities",
  title: "Atividades por responsável",
  description: "Atividades por executor atribuído: não iniciadas, em andamento, concluídas e atrasadas.",
  permissions: [PERMISSIONS.ACTIVITIES],
  filters: ["period", "company", "implementation", "responsible"],
  periodMode: "optional",
  periodField: "intervalo planejado",
  async run(context) {
    const rows = await loadActivities(context, context.period ? plannedOverlap(context.period) : {});
    const groups = new Map<string, ActivityRow[]>();
    for (const row of rows) {
      for (const name of row.executors.length ? row.executors : ["Sem executor"]) groups.set(name, [...(groups.get(name) ?? []), row]);
    }
    const grouped = [...groups.entries()]
      .map(([responsible, items]) => ({
        responsible,
        total: items.length,
        notStarted: items.filter((item) => item.status === "NOT_STARTED").length,
        inProgress: items.filter((item) => item.status === "IN_PROGRESS").length,
        completed: items.filter((item) => item.status === "COMPLETED").length,
        overdue: items.filter((item) => item.deadline.status === "OVERDUE").length,
      }))
      .sort(byCountDesc("total", "responsible"));
    return {
      kpis: [
        { label: "Executores", value: grouped.filter((row) => row.responsible !== "Sem executor").length, format: "number" },
        { label: "Atividades", value: rows.length, format: "number" },
        { label: "Sem executor", value: rows.filter((row) => !row.executors.length).length, format: "number" },
      ],
      chart: barChart("Pendentes e atrasadas por executor", grouped, "responsible", [
        { key: "inProgress", label: "Em andamento" },
        { key: "overdue", label: "Atrasadas" },
      ]),
      columns: [
        { key: "responsible", label: "Executor" },
        { key: "total", label: "Total", format: "number" },
        { key: "notStarted", label: "Não iniciadas", format: "number" },
        { key: "inProgress", label: "Em andamento", format: "number" },
        { key: "completed", label: "Concluídas", format: "number" },
        { key: "overdue", label: "Atrasadas", format: "number" },
      ],
      rows: grouped,
      notes: ["Atividades com mais de um executor contam para cada um deles."],
    };
  },
};

const byImplementation: ReportDefinition = {
  key: "activities-by-implementation",
  category: "activities",
  title: "Atividades por implantação",
  description: "Total, concluídas, atrasadas e percentual concluído de cada implantação.",
  permissions: [PERMISSIONS.ACTIVITIES],
  filters: ["period", ...FILTERS],
  periodMode: "optional",
  periodField: "intervalo planejado",
  async run(context) {
    const rows = await loadActivities(context, context.period ? plannedOverlap(context.period) : {});
    const groups = new Map<string, { id: string | null; items: ActivityRow[] }>();
    for (const row of rows) {
      const key = row.implementation?.name ?? "Independentes";
      const entry = groups.get(key) ?? { id: row.implementation?.id ?? null, items: [] };
      entry.items.push(row);
      groups.set(key, entry);
    }
    const grouped = [...groups.entries()]
      .map(([implementation, { id, items }]) => {
        const done = items.filter((item) => item.status === "COMPLETED").length;
        return {
          href: id ? `/implementations/${id}` : null,
          implementation,
          total: items.length,
          completed: done,
          pending: items.length - done,
          overdue: items.filter((item) => item.deadline.status === "OVERDUE").length,
          progress: percent(done, items.length),
        } as Record<string, CellValue>;
      })
      .sort(byCountDesc("total", "implementation"));
    return {
      kpis: statusKpis(rows),
      chart: barChart("Concluídas e pendentes por implantação", grouped, "implementation", [
        { key: "completed", label: "Concluídas" },
        { key: "pending", label: "Pendentes" },
      ]),
      columns: [
        { key: "implementation", label: "Implantação", linkKey: "href" },
        { key: "total", label: "Atividades", format: "number" },
        { key: "completed", label: "Concluídas", format: "number" },
        { key: "pending", label: "Pendentes", format: "number" },
        { key: "overdue", label: "Atrasadas", format: "number" },
        { key: "progress", label: "Concluído", format: "percent" },
      ],
      rows: grouped,
      notes: [],
    };
  },
};

const planning: ReportDefinition = {
  key: "activities-planning",
  category: "activities",
  title: "Evolução do planejamento",
  description: "Por mês: atividades com término planejado, concluídas e concluídas dentro do prazo.",
  permissions: [PERMISSIONS.ACTIVITIES],
  filters: ["period", ...FILTERS],
  periodMode: "default",
  defaultDays: 180,
  periodField: "término planejado ou conclusão",
  async run(context) {
    const period = context.period!;
    const rows = await loadActivities(context, {
      OR: [{ plannedEndAt: dateRange(period) }, { completedAt: timestampRange(period) }],
    });
    const months = monthsOf(period);
    const inMonths = (month: string | null) => (month && months.includes(month) ? month : null);
    const planned = tally(rows, (row) => (row.plannedEndAt ? inMonths(monthOfDate(row.plannedEndAt)) : null));
    const done = tally(rows, (row) => (row.completedAt ? inMonths(monthOfTimestamp(row.completedAt)) : null));
    const onTime = tally(rows.filter((row) => completedOnTime(row)), (row) => inMonths(monthOfTimestamp(row.completedAt!)));
    const plannedTotal = [...planned.values()].reduce((sum, value) => sum + value, 0);
    const doneTotal = [...done.values()].reduce((sum, value) => sum + value, 0);
    const onTimeTotal = [...onTime.values()].reduce((sum, value) => sum + value, 0);
    return {
      kpis: [
        { label: "Término planejado no período", value: plannedTotal, format: "number" },
        { label: "Concluídas no período", value: doneTotal, format: "number" },
        { label: "Concluídas no prazo", value: doneTotal ? percent(onTimeTotal, doneTotal) : null, format: "percent" },
      ],
      chart: monthlyChart("Planejado x concluído por mês", months, [
        { key: "planned", label: "Término planejado", counts: planned },
        { key: "completed", label: "Concluídas", counts: done },
      ]),
      columns: [
        { key: "month", label: "Mês" },
        { key: "planned", label: "Término planejado", format: "number" },
        { key: "completed", label: "Concluídas", format: "number" },
        { key: "onTime", label: "Concluídas no prazo", format: "number" },
      ],
      rows: months.map((month) => ({
        month: `${month.slice(5)}/${month.slice(0, 4)}`,
        planned: planned.get(month) ?? 0,
        completed: done.get(month) ?? 0,
        onTime: onTime.get(month) ?? 0,
      })),
      notes: ["O planejamento não guarda versões anteriores: o término planejado é o valor atual de cada atividade."],
    };
  },
};

export const ACTIVITY_REPORTS = [byPeriod, pending, overdue, completed, byResponsible, byImplementation, planning];
