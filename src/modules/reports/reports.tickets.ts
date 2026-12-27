import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../database/prisma.js";
import { PERMISSIONS } from "../authorization/authorization.permissions.js";
import { ticketScope, timestampRange } from "../analytics/analytics.scope.js";
import {
  average,
  barChart,
  byCountDesc,
  median,
  monthOfTimestamp,
  monthlyChart,
  monthsOf,
  nameOf,
  percent,
  tally,
  timeOrNull,
} from "./reports.helpers.js";
import { TICKET_STATUS_LABEL, options, type CellValue, type ReportContext, type ReportDefinition } from "./reports.types.js";

/** Chamados não têm vínculo com implantação: o filtro de implantação não se aplica. */
const FILTERS = ["company", "responsible", "view"] as const;
const HOUR_MS = 3_600_000;

async function loadTickets(context: ReportContext, extra: Prisma.TicketWhereInput = {}, withEvents = false) {
  const { filters, actorId } = context;
  return prisma.ticket.findMany({
    where: { AND: [ticketScope(filters, actorId), filters.status ? { status: filters.status as never } : {}, extra] },
    select: {
      id: true,
      number: true,
      name: true,
      status: true,
      openedAt: true,
      closedAt: true,
      company: { select: { tradeName: true } },
      unit: { select: { name: true } },
      reason: { select: { name: true } },
      assignedTo: { select: { name: true, email: true } },
      ...(withEvents
        ? { events: { select: { eventType: true, newValues: true, createdAt: true }, orderBy: { createdAt: "asc" as const } } }
        : {}),
    },
    orderBy: [{ openedAt: "desc" }],
  });
}

type TicketRow = Awaited<ReturnType<typeof loadTickets>>[number] & {
  events?: { eventType: string; newValues: Prisma.JsonValue; createdAt: Date }[];
};

const hoursBetween = (start: Date, end: Date) => Math.round(((end.getTime() - start.getTime()) / HOUR_MS) * 10) / 10;

/**
 * Início do atendimento: primeiro registro do histórico em que o chamado passa
 * a "Em andamento" (inclusive se já foi criado ou importado assim).
 */
function attendanceStart(row: TicketRow) {
  const event = row.events?.find((item) => {
    const values = item.newValues as { status?: string } | null;
    return values?.status === "IN_PROGRESS";
  });
  return event?.createdAt ?? null;
}

function baseRow(row: TicketRow): Record<string, CellValue> {
  return {
    href: `/tickets/${row.id}`,
    number: row.number,
    name: row.name,
    client: row.company.tradeName,
    unit: row.unit?.name ?? null,
    reason: row.reason.name,
    responsible: nameOf(row.assignedTo),
    status: TICKET_STATUS_LABEL[row.status],
    openedAt: timeOrNull(row.openedAt),
    closedAt: timeOrNull(row.closedAt),
  };
}

function statusKpis(rows: TicketRow[]) {
  return [
    { label: "Chamados", value: rows.length, format: "number" as const },
    { label: "Abertos", value: rows.filter((row) => row.status === "OPEN").length, format: "number" as const },
    { label: "Em andamento", value: rows.filter((row) => row.status === "IN_PROGRESS").length, format: "number" as const },
    { label: "Concluídos", value: rows.filter((row) => row.status === "CLOSED").length, format: "number" as const },
  ];
}

const LIST_COLUMNS = [
  { key: "number", label: "Nº", format: "number" as const, linkKey: "href" },
  { key: "name", label: "Chamado", linkKey: "href" },
  { key: "client", label: "Cliente" },
  { key: "reason", label: "Motivo" },
  { key: "responsible", label: "Responsável" },
  { key: "status", label: "Status" },
  { key: "openedAt", label: "Abertura", format: "datetime" as const },
];

const byStatus: ReportDefinition = {
  key: "tickets-by-status",
  category: "tickets",
  title: "Chamados por status",
  description: "Distribuição dos chamados entre Aberto, Em andamento e Concluído.",
  permissions: [PERMISSIONS.OCCURRENCES],
  filters: ["period", ...FILTERS],
  periodMode: "optional",
  periodField: "data de abertura",
  async run(context) {
    const rows = await loadTickets(context, context.period ? { openedAt: timestampRange(context.period) } : {});
    const counts = tally(rows, (row) => row.status);
    const grouped = Object.entries(TICKET_STATUS_LABEL).map(([status, label]) => ({
      status: label,
      count: counts.get(status) ?? 0,
      share: percent(counts.get(status) ?? 0, rows.length),
    }));
    return {
      kpis: statusKpis(rows),
      chart: barChart("Chamados por status", grouped, "status", [{ key: "count", label: "Chamados" }]),
      columns: [
        { key: "status", label: "Status" },
        { key: "count", label: "Chamados", format: "number" },
        { key: "share", label: "Participação", format: "percent" },
      ],
      rows: grouped,
      notes: [],
    };
  },
};

const byPeriod: ReportDefinition = {
  key: "tickets-by-period",
  category: "tickets",
  title: "Chamados por período",
  description: "Chamados abertos e concluídos mês a mês, com a lista do período.",
  permissions: [PERMISSIONS.OCCURRENCES],
  filters: ["period", ...FILTERS, "status"],
  periodMode: "default",
  defaultDays: 180,
  periodField: "data de abertura (lista) e de conclusão (gráfico)",
  statusOptions: options(TICKET_STATUS_LABEL),
  async run(context) {
    const period = context.period!;
    const range = timestampRange(period);
    const rows = await loadTickets(context, { OR: [{ openedAt: range }, { closedAt: range }] });
    const opened = rows.filter((row) => row.openedAt >= range.gte && row.openedAt <= range.lte);
    const closed = rows.filter((row) => row.status === "CLOSED" && row.closedAt && row.closedAt >= range.gte && row.closedAt <= range.lte);
    return {
      kpis: [
        { label: "Abertos no período", value: opened.length, format: "number" },
        { label: "Concluídos no período", value: closed.length, format: "number" },
        { label: "Ainda não concluídos", value: opened.filter((row) => row.status !== "CLOSED").length, format: "number", hint: "Entre os abertos no período." },
      ],
      chart: monthlyChart("Abertos e concluídos por mês", monthsOf(period), [
        { key: "opened", label: "Abertos", counts: tally(opened, (row) => monthOfTimestamp(row.openedAt)) },
        { key: "closed", label: "Concluídos", counts: tally(closed, (row) => monthOfTimestamp(row.closedAt!)) },
      ]),
      columns: LIST_COLUMNS,
      rows: opened.map(baseRow),
      notes: [],
    };
  },
};

const byResponsible: ReportDefinition = {
  key: "tickets-by-responsible",
  category: "tickets",
  title: "Chamados por responsável",
  description: "Chamados de cada responsável atribuído e tempo médio até a conclusão.",
  permissions: [PERMISSIONS.OCCURRENCES],
  filters: ["period", "company", "responsible"],
  periodMode: "optional",
  periodField: "data de abertura",
  async run(context) {
    const rows = await loadTickets(context, context.period ? { openedAt: timestampRange(context.period) } : {});
    const groups = new Map<string, TicketRow[]>();
    for (const row of rows) {
      const key = nameOf(row.assignedTo) ?? "Sem responsável";
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    const grouped = [...groups.entries()]
      .map(([responsible, items]) => ({
        responsible,
        total: items.length,
        open: items.filter((item) => item.status === "OPEN").length,
        inProgress: items.filter((item) => item.status === "IN_PROGRESS").length,
        closed: items.filter((item) => item.status === "CLOSED").length,
        averageResolution: average(items.filter((item) => item.closedAt).map((item) => hoursBetween(item.openedAt, item.closedAt!))),
      }) as Record<string, CellValue>)
      .sort(byCountDesc("total", "responsible"));
    return {
      kpis: [
        { label: "Responsáveis", value: grouped.filter((row) => row.responsible !== "Sem responsável").length, format: "number" },
        { label: "Chamados", value: rows.length, format: "number" },
        { label: "Sem responsável", value: rows.filter((row) => !row.assignedTo).length, format: "number" },
      ],
      chart: barChart("Abertos e em andamento por responsável", grouped, "responsible", [
        { key: "open", label: "Abertos" },
        { key: "inProgress", label: "Em andamento" },
      ]),
      columns: [
        { key: "responsible", label: "Responsável" },
        { key: "total", label: "Total", format: "number" },
        { key: "open", label: "Abertos", format: "number" },
        { key: "inProgress", label: "Em andamento", format: "number" },
        { key: "closed", label: "Concluídos", format: "number" },
        { key: "averageResolution", label: "Tempo médio até concluir", format: "hours" },
      ],
      rows: grouped,
      notes: [],
    };
  },
};

const byReason: ReportDefinition = {
  key: "tickets-by-reason",
  category: "tickets",
  title: "Chamados por motivo",
  description: "Motivos mais frequentes dos chamados.",
  permissions: [PERMISSIONS.OCCURRENCES],
  filters: ["period", ...FILTERS, "status"],
  periodMode: "optional",
  periodField: "data de abertura",
  statusOptions: options(TICKET_STATUS_LABEL),
  async run(context) {
    const rows = await loadTickets(context, context.period ? { openedAt: timestampRange(context.period) } : {});
    const grouped = [...tally(rows, (row) => row.reason.name).entries()]
      .map(([reason, count]) => ({ reason, count, share: percent(count, rows.length) }))
      .sort(byCountDesc("count", "reason"));
    return {
      kpis: statusKpis(rows),
      chart: barChart("Chamados por motivo", grouped, "reason", [{ key: "count", label: "Chamados" }]),
      columns: [
        { key: "reason", label: "Motivo" },
        { key: "count", label: "Chamados", format: "number" },
        { key: "share", label: "Participação", format: "percent" },
      ],
      rows: grouped,
      notes: [],
    };
  },
};

const attendanceTime: ReportDefinition = {
  key: "tickets-attendance-time",
  category: "tickets",
  title: "Tempo de atendimento",
  description: "Tempo entre a abertura e o início do atendimento (primeira passagem para Em andamento).",
  permissions: [PERMISSIONS.OCCURRENCES],
  filters: ["period", ...FILTERS],
  periodMode: "default",
  defaultDays: 90,
  periodField: "data de abertura",
  async run(context) {
    const rows = await loadTickets(context, { openedAt: timestampRange(context.period!) }, true);
    const measured = rows
      .map((row) => ({ row, start: attendanceStart(row) }))
      .filter((item): item is { row: TicketRow; start: Date } => item.start !== null);
    const hours = measured.map((item) => Math.max(0, hoursBetween(item.row.openedAt, item.start)));
    const months = monthsOf(context.period!);
    const byMonth = new Map<string, number[]>();
    measured.forEach((item, index) => {
      const month = monthOfTimestamp(item.row.openedAt);
      byMonth.set(month, [...(byMonth.get(month) ?? []), hours[index] ?? 0]);
    });
    return {
      kpis: [
        { label: "Com atendimento registrado", value: measured.length, format: "number" },
        { label: "Tempo médio", value: average(hours), format: "hours" },
        { label: "Mediana", value: median(hours), format: "hours" },
        { label: "Sem registro de atendimento", value: rows.length - measured.length, format: "number", hint: "Ainda abertos ou concluídos sem passar por Em andamento." },
      ],
      chart: monthlyChart(
        "Tempo médio de atendimento por mês (horas)",
        months,
        [{ key: "average", label: "Horas", counts: new Map([...byMonth.entries()].map(([month, values]) => [month, average(values) ?? 0])) }],
      ),
      columns: [...LIST_COLUMNS.slice(0, 5), { key: "openedAt", label: "Abertura", format: "datetime" }, { key: "attendanceAt", label: "Início do atendimento", format: "datetime" }, { key: "attendanceHours", label: "Tempo", format: "hours" }],
      rows: measured.map((item, index) => ({ ...baseRow(item.row), attendanceAt: item.start.toISOString(), attendanceHours: hours[index] })),
      notes: ["Calculado pelo histórico do chamado. Chamados importados sem histórico de status não entram na medição."],
    };
  },
};

const resolutionTime: ReportDefinition = {
  key: "tickets-resolution-time",
  category: "tickets",
  title: "Tempo de resolução",
  description: "Tempo entre a abertura e a conclusão dos chamados concluídos no período.",
  permissions: [PERMISSIONS.OCCURRENCES],
  filters: ["period", ...FILTERS],
  periodMode: "default",
  defaultDays: 90,
  periodField: "data de conclusão",
  async run(context) {
    const rows = await loadTickets(context, { status: "CLOSED", closedAt: timestampRange(context.period!) });
    const hours = rows.map((row) => hoursBetween(row.openedAt, row.closedAt!));
    const byMonth = new Map<string, number[]>();
    rows.forEach((row, index) => {
      const month = monthOfTimestamp(row.closedAt!);
      byMonth.set(month, [...(byMonth.get(month) ?? []), hours[index] ?? 0]);
    });
    return {
      kpis: [
        { label: "Concluídos", value: rows.length, format: "number" },
        { label: "Tempo médio", value: average(hours), format: "hours" },
        { label: "Mediana", value: median(hours), format: "hours" },
        { label: "Maior tempo", value: hours.length ? Math.max(...hours) : null, format: "hours" },
      ],
      chart: monthlyChart("Tempo médio de resolução por mês (horas)", monthsOf(context.period!), [
        { key: "average", label: "Horas", counts: new Map([...byMonth.entries()].map(([month, values]) => [month, average(values) ?? 0])) },
      ]),
      columns: [...LIST_COLUMNS.slice(0, 5), { key: "openedAt", label: "Abertura", format: "datetime" }, { key: "closedAt", label: "Conclusão", format: "datetime" }, { key: "resolutionHours", label: "Tempo", format: "hours" }],
      rows: rows.map((row, index) => ({ ...baseRow(row), resolutionHours: hours[index] })),
      notes: ["Tempo corrido (inclui noites e fins de semana): não há calendário de atendimento definido."],
    };
  },
};

export const TICKET_REPORTS = [byStatus, byPeriod, byResponsible, byReason, attendanceTime, resolutionTime];
