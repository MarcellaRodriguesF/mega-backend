import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../database/prisma.js";
import { PERMISSIONS } from "../authorization/authorization.permissions.js";
import { permissionCodesOf, type Actor } from "../activities/activities.authorization.js";
import { resolveActivityDeadline, situationWhere } from "../activities/activities.central.js";
import { deadlineWhere, operationalToday, resolveDeadline } from "../implementations/implementation-deadline.js";
import {
  activityScope,
  addDays,
  dailyReportScope,
  dateRange,
  implementationScope,
  isoDay,
  previousPeriod,
  resolvePeriod,
  ticketScope,
  timestampRange,
  userLabel,
  variation,
  type AnalyticsFilters,
  type Period,
} from "../analytics/analytics.scope.js";

/** Janela de "vence em breve" e de "obra sem diário recente" (parâmetros de exibição, EM VALIDAÇÃO). */
export const DUE_SOON_DAYS = 7;
export const STALE_DAILY_REPORT_DAYS = 7;
const LIST_SIZE = 6;

const OPEN_IMPLEMENTATION_STATUSES = ["IN_PROGRESS", "WAITING_ASSIGNMENT", "WAITING_RECEIPT"] as const;
const OPEN_DAILY_REPORT_STATUSES = ["DRAFT", "IN_PROGRESS", "REJECTED", "RECTIFIED"] as const;

interface Comparison {
  current: number;
  previous: number;
  variation: number | null;
}

function compare(current: number, previous: number): Comparison {
  return { current, previous, variation: variation(current, previous) };
}

const and = <T>(...parts: (T | null | undefined)[]) => ({ AND: parts.filter(Boolean) as T[] });

/** Atividades cujo prazo é medido: independentes ou de implantação em andamento (mesma regra da Central). */
const OPERATIONAL_ACTIVITY: Prisma.ActivityWhereInput = {
  status: { not: "COMPLETED" },
  OR: [{ implementationId: null }, { implementation: { status: "IN_PROGRESS" } }],
};

const activitySelect = {
  id: true,
  name: true,
  status: true,
  plannedEndAt: true,
  completedAt: true,
  implementation: { select: { id: true, name: true, status: true } },
  assignments: { select: { userName: true, role: true } },
} satisfies Prisma.ActivitySelect;

type ActivityRow = Prisma.ActivityGetPayload<{ select: typeof activitySelect }>;

function presentActivity(row: ActivityRow, today: Date) {
  const deadline = resolveActivityDeadline(row, today);
  const executors = row.assignments.filter((item) => item.role === "EXECUTOR").map((item) => item.userName);
  return {
    id: row.id,
    name: row.name,
    status: row.status,
    plannedEndAt: row.plannedEndAt ? isoDay(row.plannedEndAt) : null,
    completedAt: row.completedAt?.toISOString() ?? null,
    deadlineStatus: deadline.status,
    daysOverdue: deadline.daysOverdue,
    implementation: row.implementation ? { id: row.implementation.id, name: row.implementation.name } : null,
    responsible: executors.length ? executors.join(", ") : row.assignments[0]?.userName ?? null,
  };
}

export class DashboardService {
  async load(actor: Actor, filters: AnalyticsFilters) {
    const codes = await permissionCodesOf(actor);
    const period = resolvePeriod(filters);
    const previous = previousPeriod(period);
    const today = operationalToday();

    const can = {
      implementations: codes.has(PERMISSIONS.IMPLEMENTATIONS),
      activities: codes.has(PERMISSIONS.ACTIVITIES),
      tickets: codes.has(PERMISSIONS.OCCURRENCES),
      dailyReports: codes.has(PERMISSIONS.DAILY_REPORTS),
      approveDailyReports: codes.has(PERMISSIONS.DAILY_REPORTS_APPROVE),
    };

    const [implementations, activities, tickets, dailyReports] = await Promise.all([
      can.implementations ? this.implementations(actor.id, filters, period, previous, today) : null,
      can.activities ? this.activities(actor.id, filters, period, previous, today) : null,
      can.tickets ? this.tickets(actor.id, filters, period, previous) : null,
      can.dailyReports ? this.dailyReports(actor.id, filters, period, previous, today) : null,
    ]);

    return {
      period,
      previousPeriod: previous,
      view: filters.view,
      parameters: { dueSoonDays: DUE_SOON_DAYS, staleDailyReportDays: STALE_DAILY_REPORT_DAYS },
      implementations,
      activities,
      tickets,
      dailyReports,
      attention: this.attention({ implementations, activities, tickets, dailyReports }, can.approveDailyReports),
    };
  }

  /** Opções dos filtros: só nomes e identificadores, sem dados de contato. */
  async filterOptions() {
    const [companies, implementations, users] = await Promise.all([
      prisma.company.findMany({ where: { status: "ACTIVE" }, select: { id: true, tradeName: true }, orderBy: { tradeName: "asc" } }),
      prisma.implementation.findMany({
        select: { id: true, name: true, companyId: true, status: true },
        orderBy: { name: "asc" },
      }),
      prisma.user.findMany({ where: { status: "ACTIVE" }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    ]);
    return {
      companies: companies.map((item) => ({ id: item.id, name: item.tradeName })),
      implementations,
      responsibles: users.map((item) => ({ id: item.id, name: item.name?.trim() || "Usuário sem nome" })),
    };
  }

  private async implementations(actorId: string, filters: AnalyticsFilters, period: Period, previous: Period, today: Date) {
    const scope = implementationScope(filters, actorId);
    const count = (where: Prisma.ImplementationWhereInput) => prisma.implementation.count({ where: and(scope, where) });
    const [total, inProgress, overdue, completed, awaitingAssignment, awaitingReceipt, startedNow, startedBefore, completedNow, completedBefore, openRows] =
      await Promise.all([
        count({}),
        count({ status: "IN_PROGRESS" }),
        count(deadlineWhere("OVERDUE", today)),
        count({ status: "COMPLETED" }),
        count({ status: "WAITING_ASSIGNMENT" }),
        count({ status: "WAITING_RECEIPT" }),
        count({ startedAt: timestampRange(period) }),
        count({ startedAt: timestampRange(previous) }),
        count({ status: "COMPLETED", completedAt: timestampRange(period) }),
        count({ status: "COMPLETED", completedAt: timestampRange(previous) }),
        prisma.implementation.findMany({
          where: and(scope, { status: { in: [...OPEN_IMPLEMENTATION_STATUSES] } }),
          select: {
            id: true,
            name: true,
            status: true,
            companyTradeName: true,
            currentExpectedCompletionAt: true,
            responsibleUser: { select: { name: true, email: true } },
          },
          orderBy: [{ currentExpectedCompletionAt: { sort: "asc", nulls: "last" } }, { name: "asc" }],
          take: 300,
        }),
      ]);

    const ids = openRows.map((row) => row.id);
    const progressRows = ids.length
      ? await prisma.activity.groupBy({ by: ["implementationId", "status"], where: { implementationId: { in: ids } }, _count: { _all: true } })
      : [];
    const progress = new Map<string, { total: number; done: number }>();
    for (const row of progressRows) {
      if (!row.implementationId) continue;
      const entry = progress.get(row.implementationId) ?? { total: 0, done: 0 };
      entry.total += row._count._all;
      if (row.status === "COMPLETED") entry.done += row._count._all;
      progress.set(row.implementationId, entry);
    }

    // Prioridade de atenção: atrasadas (mais dias primeiro), aguardando atribuição/recebimento,
    // no prazo (previsão mais próxima) e, por fim, sem previsão.
    const rank = { OVERDUE: 0, AWAITING_HANDOFF: 1, ON_TIME: 2, NO_FORECAST: 3, COMPLETED: 4, CANCELLED: 5 } as const;
    const watchlist = openRows
      .map((row) => {
        const deadline = resolveDeadline(row, today);
        const entry = progress.get(row.id) ?? { total: 0, done: 0 };
        return {
          id: row.id,
          name: row.name,
          status: row.status,
          clientName: row.companyTradeName,
          responsible: userLabel(row.responsibleUser),
          currentExpectedCompletionAt: row.currentExpectedCompletionAt ? isoDay(row.currentExpectedCompletionAt) : null,
          deadlineStatus: deadline.status,
          daysOverdue: deadline.daysOverdue,
          activityCount: entry.total,
          completedActivityCount: entry.done,
          progress: entry.total ? Math.round((entry.done * 100) / entry.total) : 0,
        };
      })
      .sort((a, b) => rank[a.deadlineStatus] - rank[b.deadlineStatus] || (b.daysOverdue ?? 0) - (a.daysOverdue ?? 0))
      .slice(0, 8);

    return {
      counts: { total, inProgress, overdue, completed, awaitingAssignment, awaitingReceipt },
      started: compare(startedNow, startedBefore),
      completedInPeriod: compare(completedNow, completedBefore),
      watchlist,
    };
  }

  private async activities(actorId: string, filters: AnalyticsFilters, period: Period, previous: Period, today: Date) {
    const scope = activityScope(filters, actorId);
    const soonLimit = new Date(`${addDays(isoDay(today), DUE_SOON_DAYS)}T00:00:00.000Z`);
    const overdueWhere = situationWhere("OVERDUE", today);
    const dueSoonWhere: Prisma.ActivityWhereInput = and(OPERATIONAL_ACTIVITY, { plannedEndAt: { gte: today, lte: soonLimit } });
    const count = (where: Prisma.ActivityWhereInput) => prisma.activity.count({ where: and(scope, where) });
    const list = (where: Prisma.ActivityWhereInput, orderBy: Prisma.ActivityOrderByWithRelationInput[]) =>
      prisma.activity.findMany({ where: and(scope, where), select: activitySelect, orderBy, take: LIST_SIZE });

    const [notStarted, inProgress, overdue, dueSoon, completedNow, completedBefore, overdueRows, dueSoonRows, completedRows] = await Promise.all([
      count({ status: "NOT_STARTED" }),
      count({ status: "IN_PROGRESS" }),
      count(overdueWhere),
      count(dueSoonWhere),
      count({ status: "COMPLETED", completedAt: timestampRange(period) }),
      count({ status: "COMPLETED", completedAt: timestampRange(previous) }),
      list(overdueWhere, [{ plannedEndAt: "asc" }, { name: "asc" }]),
      list(dueSoonWhere, [{ plannedEndAt: "asc" }, { name: "asc" }]),
      list({ status: "COMPLETED", completedAt: { not: null } }, [{ completedAt: "desc" }]),
    ]);

    return {
      counts: { notStarted, inProgress, overdue, dueSoon },
      completedInPeriod: compare(completedNow, completedBefore),
      overdue: overdueRows.map((row) => presentActivity(row, today)),
      dueSoon: dueSoonRows.map((row) => presentActivity(row, today)),
      recentlyCompleted: completedRows.map((row) => presentActivity(row, today)),
    };
  }

  private async tickets(actorId: string, filters: AnalyticsFilters, period: Period, previous: Period) {
    const scope = ticketScope(filters, actorId);
    const count = (where: Prisma.TicketWhereInput) => prisma.ticket.count({ where: and(scope, where) });
    const ticketSelect = {
      id: true,
      number: true,
      name: true,
      status: true,
      openedAt: true,
      closedAt: true,
      company: { select: { tradeName: true } },
      assignedTo: { select: { name: true, email: true } },
    } satisfies Prisma.TicketSelect;

    const [open, inProgress, unassigned, openedNow, openedBefore, closedNow, closedBefore, closedInPeriod, oldestOpen, recentlyClosed] = await Promise.all([
      count({ status: "OPEN" }),
      count({ status: "IN_PROGRESS" }),
      count({ status: { not: "CLOSED" }, assignedToId: null }),
      count({ openedAt: timestampRange(period) }),
      count({ openedAt: timestampRange(previous) }),
      count({ status: "CLOSED", closedAt: timestampRange(period) }),
      count({ status: "CLOSED", closedAt: timestampRange(previous) }),
      prisma.ticket.findMany({ where: and(scope, { status: "CLOSED", closedAt: timestampRange(period) }), select: { openedAt: true, closedAt: true } }),
      prisma.ticket.findMany({ where: and(scope, { status: { not: "CLOSED" } }), select: ticketSelect, orderBy: [{ openedAt: "asc" }], take: LIST_SIZE }),
      prisma.ticket.findMany({ where: and(scope, { status: "CLOSED", closedAt: { not: null } }), select: ticketSelect, orderBy: [{ closedAt: "desc" }], take: 5 }),
    ]);

    const hours = closedInPeriod.map((row) => ((row.closedAt ?? row.openedAt).getTime() - row.openedAt.getTime()) / 3_600_000);
    const present = (row: (typeof oldestOpen)[number]) => ({
      id: row.id,
      number: row.number,
      name: row.name,
      status: row.status,
      openedAt: row.openedAt.toISOString(),
      closedAt: row.closedAt?.toISOString() ?? null,
      clientName: row.company.tradeName,
      responsible: userLabel(row.assignedTo),
    });

    return {
      counts: { open, inProgress, unassigned },
      opened: compare(openedNow, openedBefore),
      closed: compare(closedNow, closedBefore),
      averageResolutionHours: hours.length ? Math.round((hours.reduce((sum, value) => sum + value, 0) / hours.length) * 10) / 10 : null,
      implementationFilterIgnored: Boolean(filters.implementationId),
      oldestOpen: oldestOpen.map(present),
      recentlyClosed: recentlyClosed.map(present),
    };
  }

  private async dailyReports(actorId: string, filters: AnalyticsFilters, period: Period, previous: Period, today: Date) {
    const scope = dailyReportScope(filters, actorId);
    const count = (where: Prisma.DailyReportWhereInput) => prisma.dailyReport.count({ where: and(scope, where) });
    const reportSelect = {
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
    } satisfies Prisma.DailyReportSelect;
    const list = (where: Prisma.DailyReportWhereInput, orderBy: Prisma.DailyReportOrderByWithRelationInput[], take = LIST_SIZE) =>
      prisma.dailyReport.findMany({ where: and(scope, where), select: reportSelect, orderBy, take });

    const staleBefore = new Date(`${addDays(isoDay(today), -STALE_DAILY_REPORT_DAYS)}T00:00:00.000Z`);
    const [inReview, open, inPeriod, approvedNow, approvedBefore, interruptedActivities, latest, reviewQueue, recentlyApproved, lastByWork] =
      await Promise.all([
        count({ status: "IN_REVIEW" }),
        count({ status: { in: [...OPEN_DAILY_REPORT_STATUSES] } }),
        count({ reportDate: dateRange(period) }),
        count({ status: "APPROVED", approvedAt: timestampRange(period) }),
        count({ status: "APPROVED", approvedAt: timestampRange(previous) }),
        prisma.dailyReportActivity.count({
          where: { status: { in: ["SUSPENDED", "NOT_EXECUTED"] }, dailyReport: and(scope, { reportDate: dateRange(period) }) },
        }),
        list({}, [{ reportDate: "desc" }, { number: "desc" }]),
        list({ status: "IN_REVIEW" }, [{ submittedAt: "asc" }]),
        list({ status: "APPROVED", approvedAt: { not: null } }, [{ approvedAt: "desc" }], 5),
        // Obras sem registro recente: só implantações em andamento que já usam o diário.
        prisma.dailyReport.groupBy({
          by: ["implementationId"],
          where: and(scope, { implementationId: { not: null }, implementation: { status: "IN_PROGRESS" } }),
          _max: { reportDate: true },
        }),
      ]);

    const staleRows = lastByWork.filter((row) => row.implementationId && row._max.reportDate && row._max.reportDate < staleBefore);
    const staleNames = staleRows.length
      ? await prisma.implementation.findMany({ where: { id: { in: staleRows.map((row) => row.implementationId!) } }, select: { id: true, name: true } })
      : [];
    const names = new Map(staleNames.map((item) => [item.id, item.name]));
    const staleWorks = staleRows
      .map((row) => ({
        implementationId: row.implementationId!,
        name: names.get(row.implementationId!) ?? "Implantação",
        lastReportDate: isoDay(row._max.reportDate!),
        daysWithoutReport: Math.floor((today.getTime() - row._max.reportDate!.getTime()) / 86_400_000),
      }))
      .sort((a, b) => b.daysWithoutReport - a.daysWithoutReport);

    const present = (row: (typeof latest)[number]) => ({
      id: row.id,
      number: row.number,
      reportDate: isoDay(row.reportDate),
      status: row.status,
      workLabel: row.workName ?? row.implementation?.name ?? null,
      clientName: row.company?.tradeName ?? null,
      createdByName: row.createdByName,
      approvedByName: row.approvedByName,
      submittedAt: row.submittedAt?.toISOString() ?? null,
      approvedAt: row.approvedAt?.toISOString() ?? null,
    });

    return {
      counts: { inReview, open, inPeriod, interruptedActivities, staleWorks: staleWorks.length },
      approved: compare(approvedNow, approvedBefore),
      latest: latest.map(present),
      reviewQueue: reviewQueue.map(present),
      recentlyApproved: recentlyApproved.map(present),
      staleWorks: staleWorks.slice(0, LIST_SIZE),
    };
  }

  /** Só entram sinais com dado real e contagem maior que zero. */
  private attention(
    sections: {
      implementations: Awaited<ReturnType<DashboardService["implementations"]>> | null;
      activities: Awaited<ReturnType<DashboardService["activities"]>> | null;
      tickets: Awaited<ReturnType<DashboardService["tickets"]>> | null;
      dailyReports: Awaited<ReturnType<DashboardService["dailyReports"]>> | null;
    },
    canApprove: boolean,
  ) {
    const items: { key: string; label: string; description: string; count: number; tone: "red" | "yellow" | "blue"; href: string }[] = [];
    const push = (item: (typeof items)[number]) => {
      if (item.count > 0) items.push(item);
    };
    const { implementations, activities, tickets, dailyReports } = sections;
    if (implementations) {
      push({ key: "implementations-overdue", label: "Implantações atrasadas", description: "Previsão atual vencida e implantação em andamento.", count: implementations.counts.overdue, tone: "red", href: "/implementations?deadline=OVERDUE" });
      push({
        key: "implementations-handoff",
        label: "Implantações aguardando responsável ou recebimento",
        description: "Ainda não passaram para a execução.",
        count: implementations.counts.awaitingAssignment + implementations.counts.awaitingReceipt,
        tone: "yellow",
        href: "/implementations",
      });
    }
    if (activities) {
      push({ key: "activities-overdue", label: "Atividades vencidas", description: "Data final planejada já passou e a atividade não foi concluída.", count: activities.counts.overdue, tone: "red", href: "/activities?situation=OVERDUE" });
    }
    if (tickets) {
      push({ key: "tickets-unassigned", label: "Chamados sem responsável", description: "Abertos ou em andamento sem pessoa atribuída.", count: tickets.counts.unassigned, tone: "yellow", href: "/tickets" });
    }
    if (dailyReports) {
      if (canApprove) {
        push({ key: "daily-reports-review", label: "Diários aguardando aprovação", description: "Enviados para análise.", count: dailyReports.counts.inReview, tone: "blue", href: "/daily-reports?status=IN_REVIEW" });
      }
      push({ key: "daily-reports-interrupted", label: "Atividades suspensas ou não executadas nos diários", description: "Registradas nos diários do período.", count: dailyReports.counts.interruptedActivities, tone: "yellow", href: "/reports/daily-reports-activities" });
      push({ key: "daily-reports-stale", label: `Obras sem diário há mais de ${STALE_DAILY_REPORT_DAYS} dias`, description: "Implantações em andamento que já usam o diário.", count: dailyReports.counts.staleWorks, tone: "yellow", href: "/daily-reports" });
    }
    return items;
  }
}
