import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../database/prisma.js";
import { PERMISSIONS } from "../authorization/authorization.permissions.js";
import { dailyReportScope, dateRange, isoDay, timestampRange } from "../analytics/analytics.scope.js";
import { average, barChart, byCountDesc, monthOfDate, monthlyChart, monthsOf, percent, tally, timeOrNull } from "./reports.helpers.js";
import {
  DAILY_REPORT_ACTIVITY_STATUS_LABEL,
  DAILY_REPORT_STATUS_LABEL,
  options,
  type CellValue,
  type ReportContext,
  type ReportDefinition,
} from "./reports.types.js";

const FILTERS = ["company", "implementation", "responsible", "view"] as const;

async function loadReports(context: ReportContext, extra: Prisma.DailyReportWhereInput = {}, useStatusFilter = true) {
  const { filters, actorId } = context;
  const rows = await prisma.dailyReport.findMany({
    where: {
      AND: [dailyReportScope(filters, actorId), useStatusFilter && filters.status ? { status: filters.status as never } : {}, extra],
    },
    select: {
      id: true,
      number: true,
      reportDate: true,
      status: true,
      workName: true,
      createdByName: true,
      approvedByName: true,
      submittedAt: true,
      approvedAt: true,
      implementation: { select: { id: true, name: true } },
      company: { select: { tradeName: true } },
      _count: { select: { activities: true, photos: true } },
      labor: { select: { quantity: true } },
    },
    orderBy: [{ reportDate: "desc" }, { number: "desc" }],
  });
  return rows.map((row) => ({
    ...row,
    workLabel: row.workName ?? row.implementation?.name ?? null,
    workers: row.labor.reduce((sum, item) => sum + item.quantity, 0),
  }));
}

type ReportRow = Awaited<ReturnType<typeof loadReports>>[number];

const LIST_COLUMNS = [
  { key: "number", label: "Nº", format: "number" as const, linkKey: "href" },
  { key: "reportDate", label: "Data", format: "date" as const },
  { key: "work", label: "Obra / serviço", linkKey: "href" },
  { key: "client", label: "Cliente" },
  { key: "createdBy", label: "Criado por" },
  { key: "status", label: "Status" },
  { key: "workers", label: "Profissionais", format: "number" as const },
  { key: "activities", label: "Atividades", format: "number" as const },
  { key: "photos", label: "Fotos", format: "number" as const },
];

function listRow(row: ReportRow): Record<string, CellValue> {
  return {
    href: `/daily-reports/${row.id}`,
    number: row.number,
    reportDate: isoDay(row.reportDate),
    work: row.workLabel,
    client: row.company?.tradeName ?? null,
    createdBy: row.createdByName,
    approvedBy: row.approvedByName,
    status: DAILY_REPORT_STATUS_LABEL[row.status],
    workers: row.workers,
    activities: row._count.activities,
    photos: row._count.photos,
    submittedAt: timeOrNull(row.submittedAt),
    approvedAt: timeOrNull(row.approvedAt),
  };
}

function statusChart(rows: ReportRow[]) {
  const counts = tally(rows, (row) => row.status);
  return barChart(
    "Diários por status",
    Object.entries(DAILY_REPORT_STATUS_LABEL).map(([status, label]) => ({ status: label, count: counts.get(status) ?? 0 })),
    "status",
    [{ key: "count", label: "Diários" }],
  );
}

const byWork: ReportDefinition = {
  key: "daily-reports-by-work",
  category: "daily-reports",
  title: "Diários por obra",
  description: "Quantidade de diários por obra/serviço, aprovados, em análise e período coberto.",
  permissions: [PERMISSIONS.DAILY_REPORTS],
  filters: ["period", ...FILTERS],
  periodMode: "default",
  defaultDays: 90,
  periodField: "data do diário",
  async run(context) {
    const rows = await loadReports(context, { reportDate: dateRange(context.period!) });
    const groups = new Map<string, ReportRow[]>();
    for (const row of rows) {
      const key = row.workLabel ?? "Sem obra informada";
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    const grouped = [...groups.entries()]
      .map(([work, items]) => {
        const dates = items.map((item) => isoDay(item.reportDate)).sort();
        return {
          work,
          total: items.length,
          approved: items.filter((item) => item.status === "APPROVED").length,
          inReview: items.filter((item) => item.status === "IN_REVIEW").length,
          open: items.filter((item) => !["APPROVED", "IN_REVIEW"].includes(item.status)).length,
          first: dates[0],
          last: dates[dates.length - 1],
        } as Record<string, CellValue>;
      })
      .sort(byCountDesc("total", "work"));
    return {
      kpis: [
        { label: "Diários", value: rows.length, format: "number" },
        { label: "Obras", value: grouped.length, format: "number" },
        { label: "Aprovados", value: rows.filter((row) => row.status === "APPROVED").length, format: "number" },
      ],
      chart: barChart("Diários por obra", grouped, "work", [
        { key: "approved", label: "Aprovados" },
        { key: "inReview", label: "Em análise" },
        { key: "open", label: "Em aberto" },
      ]),
      columns: [
        { key: "work", label: "Obra / serviço" },
        { key: "total", label: "Diários", format: "number" },
        { key: "approved", label: "Aprovados", format: "number" },
        { key: "inReview", label: "Em análise", format: "number" },
        { key: "open", label: "Em aberto", format: "number" },
        { key: "first", label: "Primeiro", format: "date" },
        { key: "last", label: "Último", format: "date" },
      ],
      rows: grouped,
      notes: ["Obra = campo \"Obra / serviço\" do diário (padrão: nome da implantação vinculada)."],
    };
  },
};

const byPeriod: ReportDefinition = {
  key: "daily-reports-by-period",
  category: "daily-reports",
  title: "Diários por período",
  description: "Diários registrados no período, com equipe, atividades e fotos.",
  permissions: [PERMISSIONS.DAILY_REPORTS],
  filters: ["period", ...FILTERS, "status"],
  periodMode: "default",
  defaultDays: 90,
  periodField: "data do diário",
  statusOptions: options(DAILY_REPORT_STATUS_LABEL),
  async run(context) {
    const rows = await loadReports(context, { reportDate: dateRange(context.period!) });
    return {
      kpis: [
        { label: "Diários", value: rows.length, format: "number" },
        { label: "Aprovados", value: rows.filter((row) => row.status === "APPROVED").length, format: "number" },
        { label: "Em análise", value: rows.filter((row) => row.status === "IN_REVIEW").length, format: "number" },
        { label: "Profissionais por diário (média)", value: average(rows.map((row) => row.workers)), format: "number" },
      ],
      chart: monthlyChart("Diários por mês", monthsOf(context.period!), [
        { key: "reports", label: "Diários", counts: tally(rows, (row) => monthOfDate(row.reportDate)) },
      ]),
      columns: LIST_COLUMNS,
      rows: rows.map(listRow),
      notes: [],
    };
  },
};

const approved: ReportDefinition = {
  key: "daily-reports-approved",
  category: "daily-reports",
  title: "Diários aprovados",
  description: "Diários aprovados no período, com aprovador e data de aprovação.",
  permissions: [PERMISSIONS.DAILY_REPORTS],
  filters: ["period", ...FILTERS],
  periodMode: "default",
  defaultDays: 90,
  periodField: "data de aprovação",
  async run(context) {
    const rows = await loadReports(context, { status: "APPROVED", approvedAt: timestampRange(context.period!) }, false);
    const leadDays = rows
      .filter((row) => row.approvedAt)
      .map((row) => Math.max(0, Math.round(((row.approvedAt!.getTime() - row.reportDate.getTime()) / 86_400_000) * 10) / 10));
    return {
      kpis: [
        { label: "Aprovados", value: rows.length, format: "number" },
        { label: "Dias entre o diário e a aprovação (média)", value: average(leadDays), format: "days" },
      ],
      chart: barChart(
        "Aprovados por aprovador",
        [...tally(rows, (row) => row.approvedByName ?? "—").entries()].map(([approver, count]) => ({ approver, count })).sort(byCountDesc("count", "approver")),
        "approver",
        [{ key: "count", label: "Diários" }],
      ),
      columns: [...LIST_COLUMNS.slice(0, 5), { key: "approvedBy", label: "Aprovado por" }, { key: "approvedAt", label: "Aprovação", format: "datetime" }],
      rows: rows.map(listRow),
      notes: [],
    };
  },
};

const inReview: ReportDefinition = {
  key: "daily-reports-review",
  category: "daily-reports",
  title: "Diários aguardando aprovação",
  description: "Diários em análise, do envio mais antigo para o mais recente.",
  permissions: [PERMISSIONS.DAILY_REPORTS],
  filters: [...FILTERS],
  periodMode: "none",
  async run(context) {
    const rows = (await loadReports(context, { status: "IN_REVIEW" }, false)).sort(
      (a, b) => (a.submittedAt?.getTime() ?? 0) - (b.submittedAt?.getTime() ?? 0),
    );
    const waiting = rows.map((row) => (row.submittedAt ? Math.floor((Date.now() - row.submittedAt.getTime()) / 86_400_000) : null));
    return {
      kpis: [
        { label: "Em análise", value: rows.length, format: "number" },
        { label: "Espera média", value: average(waiting.filter((value): value is number => value !== null)), format: "days" },
        { label: "Maior espera", value: waiting.length ? Math.max(...waiting.map((value) => value ?? 0)) : null, format: "days" },
      ],
      chart: null,
      columns: [...LIST_COLUMNS.slice(0, 5), { key: "submittedAt", label: "Enviado em", format: "datetime" }, { key: "waitingDays", label: "Dias aguardando", format: "number" }],
      rows: rows.map((row, index) => ({ ...listRow(row), waitingDays: waiting[index] })),
      notes: [],
    };
  },
};

const activities: ReportDefinition = {
  key: "daily-reports-activities",
  category: "daily-reports",
  title: "Atividades executadas",
  description: "Atividades registradas nos diários, com status, quantidades orçada/realizada e evolução. Inclui as suspensas e não executadas.",
  permissions: [PERMISSIONS.DAILY_REPORTS],
  filters: ["period", ...FILTERS, "status"],
  periodMode: "default",
  defaultDays: 30,
  periodField: "data do diário",
  statusOptions: options(DAILY_REPORT_ACTIVITY_STATUS_LABEL),
  async run(context) {
    const { filters, actorId } = context;
    const rows = await prisma.dailyReportActivity.findMany({
      where: {
        ...(filters.status ? { status: filters.status as never } : {}),
        dailyReport: { AND: [dailyReportScope(filters, actorId), { reportDate: dateRange(context.period!) }] },
      },
      select: {
        name: true,
        status: true,
        plannedQuantity: true,
        executedQuantity: true,
        unit: true,
        progressPercent: true,
        parentId: true,
        dailyReport: { select: { id: true, number: true, reportDate: true, workName: true, implementation: { select: { name: true } } } },
      },
      orderBy: [{ dailyReport: { reportDate: "desc" } }, { dailyReport: { number: "desc" } }, { sortOrder: "asc" }],
    });
    const counts = tally(rows, (row) => row.status);
    return {
      kpis: [
        { label: "Registros", value: rows.length, format: "number" },
        { label: "Finalizadas", value: counts.get("COMPLETED") ?? 0, format: "number" },
        { label: "Em andamento", value: counts.get("IN_PROGRESS") ?? 0, format: "number" },
        { label: "Suspensas", value: counts.get("SUSPENDED") ?? 0, format: "number" },
        { label: "Não executadas", value: counts.get("NOT_EXECUTED") ?? 0, format: "number" },
      ],
      chart: barChart(
        "Atividades por status",
        Object.entries(DAILY_REPORT_ACTIVITY_STATUS_LABEL).map(([status, label]) => ({ status: label, count: counts.get(status) ?? 0 })),
        "status",
        [{ key: "count", label: "Atividades" }],
      ),
      columns: [
        { key: "number", label: "Diário", format: "number", linkKey: "href" },
        { key: "reportDate", label: "Data", format: "date" },
        { key: "work", label: "Obra / serviço" },
        { key: "name", label: "Atividade" },
        { key: "status", label: "Status" },
        { key: "planned", label: "Orçada", format: "number" },
        { key: "executed", label: "Realizada", format: "number" },
        { key: "unit", label: "Unid." },
        { key: "progress", label: "Evolução", format: "percent" },
      ],
      rows: rows.map((row) => ({
        href: `/daily-reports/${row.dailyReport.id}`,
        number: row.dailyReport.number,
        reportDate: isoDay(row.dailyReport.reportDate),
        work: row.dailyReport.workName ?? row.dailyReport.implementation?.name ?? null,
        name: row.parentId ? `↳ ${row.name}` : row.name,
        status: DAILY_REPORT_ACTIVITY_STATUS_LABEL[row.status],
        planned: row.plannedQuantity === null ? null : Number(row.plannedQuantity),
        executed: row.executedQuantity === null ? null : Number(row.executedQuantity),
        unit: row.unit,
        progress: Number(row.progressPercent),
      })),
      notes: ["O diário não tem registro de \"ocorrências\"; atividades suspensas e não executadas são o sinal disponível de interrupção."],
    };
  },
};

const labor: ReportDefinition = {
  key: "daily-reports-labor",
  category: "daily-reports",
  title: "Mão de obra registrada",
  description: "Profissionais registrados nos diários, por função e por empresa/fornecedor.",
  permissions: [PERMISSIONS.DAILY_REPORTS],
  filters: ["period", ...FILTERS],
  periodMode: "default",
  defaultDays: 30,
  periodField: "data do diário",
  async run(context) {
    const { filters, actorId } = context;
    const rows = await prisma.dailyReportLabor.findMany({
      where: { dailyReport: { AND: [dailyReportScope(filters, actorId), { reportDate: dateRange(context.period!) }] } },
      select: { role: true, quantity: true, companyName: true, dailyReportId: true, provider: { select: { name: true } } },
    });
    const groups = new Map<string, { quantity: number; reports: Set<string>; companies: Set<string> }>();
    for (const row of rows) {
      const key = row.role.trim() || "Sem função";
      const entry = groups.get(key) ?? { quantity: 0, reports: new Set<string>(), companies: new Set<string>() };
      entry.quantity += row.quantity;
      entry.reports.add(row.dailyReportId);
      const company = row.provider?.name ?? row.companyName;
      if (company) entry.companies.add(company);
      groups.set(key, entry);
    }
    const reportCount = new Set(rows.map((row) => row.dailyReportId)).size;
    const total = rows.reduce((sum, row) => sum + row.quantity, 0);
    const grouped = [...groups.entries()]
      .map(([role, entry]) => ({
        role,
        quantity: entry.quantity,
        reports: entry.reports.size,
        share: percent(entry.quantity, total),
        companies: [...entry.companies].sort().join(", ") || null,
      }) as Record<string, CellValue>)
      .sort(byCountDesc("quantity", "role"));
    return {
      kpis: [
        { label: "Profissionais-dia", value: total, format: "number", hint: "Soma das quantidades registradas em cada diário." },
        { label: "Diários com equipe", value: reportCount, format: "number" },
        { label: "Média por diário", value: reportCount ? Math.round((total / reportCount) * 10) / 10 : null, format: "number" },
        { label: "Funções", value: grouped.length, format: "number" },
      ],
      chart: barChart("Profissionais-dia por função", grouped, "role", [{ key: "quantity", label: "Profissionais-dia" }]),
      columns: [
        { key: "role", label: "Função" },
        { key: "quantity", label: "Profissionais-dia", format: "number" },
        { key: "share", label: "Participação", format: "percent" },
        { key: "reports", label: "Diários", format: "number" },
        { key: "companies", label: "Empresas / fornecedores" },
      ],
      rows: grouped,
      notes: [],
    };
  },
};

export const DAILY_REPORT_REPORTS = [byWork, byPeriod, approved, inReview, activities, labor];
