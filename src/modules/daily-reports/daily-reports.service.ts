import type { Prisma } from "../../generated/prisma/client.js";

import { prisma } from "../../database/prisma.js";
import { ApiError } from "../../shared/http/api-error.js";
import { buildContentDisposition } from "../../shared/storage/content-disposition.js";
import { removeStoredFileIfUnreferenced } from "../../shared/storage/file-references.js";
import { inspectFile } from "../../shared/storage/file-signature.js";
import { fileStorage } from "../../shared/storage/file-storage.service.js";
import type { IncomingStoredFile } from "../../shared/storage/storage.types.js";
import { AuthorizationRepository } from "../authorization/authorization.repository.js";
import { PERMISSIONS } from "../authorization/authorization.permissions.js";
import {
  assertImplementationOperationLocked,
  implementationOperationBlock,
} from "../implementations/implementation-lifecycle.js";
import { dispatchNotifications } from "../notifications/notification-dispatcher.js";
import { dailyReportNotifications } from "../notifications/notification-messages.js";
import {
  dailyReportFullInclude,
  presentDailyReportContent,
  presentPhoto,
  reportClientName,
  reportWorkLabel,
  type DailyReportContent,
  type DailyReportFull,
} from "./daily-reports.presenter.js";
import {
  DAILY_REPORT_STATUS_LABEL,
  dailyReportActions,
  describeReportDate,
  isFutureReportDate,
  resolveProgress,
  statusAfterContentSave,
  submitIssues,
  validateActivityTree,
  type ActionState,
  type DailyReportAction,
  type DailyReportStatus,
} from "./daily-reports.rules.js";
import type {
  CreateDailyReportInput,
  ExportPdfQuery,
  ListDailyReportsQuery,
  PhotoFieldsInput,
  PreviousLaborQuery,
  SaveDailyReportContentInput,
  UpdatePhotoInput,
  WeatherConditionInput,
} from "./daily-reports.schemas.js";

const PHOTO_CONTEXT = "evidences" as const;
/** Formatos que o PDF incorpora sem conversão. O app comprime as fotos para JPEG antes do envio. */
const PHOTO_MIME_TYPES = new Set(["image/jpeg", "image/png"]);
const MAX_PHOTOS_PER_REPORT = 200;
const MAX_REPORTS_PER_EXPORT = 400;

export interface Actor {
  id: string;
  accessProfileId: string;
}

interface ActorContext {
  id: string;
  name: string;
  permissions: Set<string>;
}

const dateOnly = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

interface LinkInput {
  companyId: string | null;
  implementationId: string | null;
  workName: string | null;
}

interface ResolvedLinks {
  companyId: string | null;
  implementationId: string | null;
  implementationName: string | null;
}

function listOrder(sortBy: ListDailyReportsQuery["sortBy"], direction: "asc" | "desc"): Prisma.DailyReportOrderByWithRelationInput[] {
  const primary: Prisma.DailyReportOrderByWithRelationInput =
    sortBy === "number" ? { number: direction } : sortBy === "status" ? { status: direction } : sortBy === "createdBy" ? { createdByName: direction } : { reportDate: direction };
  return [primary, { number: direction }, { id: "asc" }];
}

const slugify = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase()
    .slice(0, 60);

function notFound(): never {
  throw new ApiError("Diário de obra não encontrado.", 404, "DAILY_REPORT_NOT_FOUND");
}

function denyIfNot(state: ActionState) {
  if (state.allowed) return;
  const isForbidden = state.code === "FORBIDDEN";
  throw new ApiError(state.reason ?? "Operação não permitida.", isForbidden ? 403 : 409, state.code ?? "DAILY_REPORT_INVALID_STATUS");
}

export class DailyReportsService {
  private readonly authorization = new AuthorizationRepository();

  // -------------------------------------------------------------------------
  // Contexto
  // -------------------------------------------------------------------------

  private async actorContext(actor: Actor): Promise<ActorContext> {
    const [user, codes] = await Promise.all([
      prisma.user.findUnique({ where: { id: actor.id }, select: { id: true, name: true, email: true } }),
      this.authorization.findPermissionCodesByProfileId(actor.accessProfileId),
    ]);
    if (!user) throw new ApiError("Usuário não encontrado.", 404, "USER_NOT_FOUND");
    return { id: user.id, name: user.name?.trim() || user.email, permissions: new Set(codes) };
  }

  private actionsFor(report: Pick<DailyReportFull, "status" | "deletedAt" | "submittedAt" | "createdById"> & { implementation: { status: string } | null }, actor: ActorContext) {
    return dailyReportActions({
      status: report.status as DailyReportStatus,
      deleted: Boolean(report.deletedAt),
      everSubmitted: Boolean(report.submittedAt),
      isCreator: report.createdById === actor.id,
      // Sem implantação vinculada não há ciclo de vida a respeitar.
      implementationBlock: report.implementation ? implementationOperationBlock(report.implementation.status, "DAILY_REPORT") : null,
      permissions: {
        edit: actor.permissions.has(PERMISSIONS.DAILY_REPORTS_EDIT),
        approve: actor.permissions.has(PERMISSIONS.DAILY_REPORTS_APPROVE),
        rectify: actor.permissions.has(PERMISSIONS.DAILY_REPORTS_RECTIFY),
        manage: actor.permissions.has(PERMISSIONS.DAILY_REPORTS_MANAGE),
        adjustProgress: actor.permissions.has(PERMISSIONS.DAILY_REPORTS_ADJUST_PROGRESS),
      },
    });
  }

  /**
   * Lê e trava a linha do diário até o fim da transação. Ordem de travas do
   * módulo: diário primeiro, depois a implantação vinculada (`implementation`),
   * que bloqueia a operação durante o encerramento da obra.
   */
  private async lockReport(tx: Prisma.TransactionClient, id: string, options: { implementation?: boolean } = {}) {
    await tx.$queryRaw`SELECT id FROM daily_reports WHERE id = ${id}::uuid FOR UPDATE`;
    const report = await tx.dailyReport.findUnique({ where: { id }, include: dailyReportFullInclude });
    if (!report || report.deletedAt) notFound();
    if (options.implementation && report.implementationId) {
      await assertImplementationOperationLocked(tx, report.implementationId, "DAILY_REPORT");
    }
    return report;
  }

  private async ensureReport(id: string) {
    const report = await prisma.dailyReport.findFirst({ where: { id, deletedAt: null }, select: { id: true } });
    if (!report) notFound();
  }

  /**
   * Valida cliente e implantação informados. Uma implantação nova é travada e
   * precisa aceitar diários; o cliente, se informado, deve ser o da implantação.
   */
  private async resolveLinks(tx: Prisma.TransactionClient, input: LinkInput, current: ResolvedLinks | null): Promise<ResolvedLinks> {
    let companyId = input.companyId;
    let implementationName: string | null = null;
    if (input.implementationId) {
      if (input.implementationId !== current?.implementationId) {
        await assertImplementationOperationLocked(tx, input.implementationId, "DAILY_REPORT");
      }
      const implementation = await tx.implementation.findUnique({ where: { id: input.implementationId }, select: { id: true, name: true, companyId: true } });
      if (!implementation) throw new ApiError("Implantação não encontrada.", 404, "IMPLEMENTATION_NOT_FOUND");
      if (companyId && implementation.companyId && companyId !== implementation.companyId) {
        throw new ApiError("A implantação selecionada pertence a outro cliente.", 422, "DAILY_REPORT_COMPANY_MISMATCH", [
          { field: "implementationId", message: "A implantação não é do cliente selecionado." },
        ]);
      }
      companyId = companyId ?? implementation.companyId;
      implementationName = implementation.name;
    }
    if (companyId && companyId !== current?.companyId) {
      const company = await tx.company.findUnique({ where: { id: companyId }, select: { id: true } });
      if (!company) throw new ApiError("Cliente não encontrado.", 404, "COMPANY_NOT_FOUND");
    }
    return { companyId, implementationId: input.implementationId, implementationName };
  }

  /** Escopo da "mesma obra" para copiar e sugerir mão de obra: implantação, senão cliente, senão os diários sem vínculo do próprio usuário. */
  private previousScope(input: { implementationId?: string | null; companyId?: string | null }, actorId: string): Prisma.DailyReportWhereInput {
    if (input.implementationId) return { implementationId: input.implementationId };
    if (input.companyId) return { companyId: input.companyId };
    return { createdById: actorId, implementationId: null, companyId: null };
  }

  private async logEvent(
    tx: Prisma.TransactionClient,
    report: { id: string; implementationId: string | null; number: number },
    actor: ActorContext,
    eventType: string,
    description: string,
    values: { previous?: Prisma.InputJsonValue; next?: Prisma.InputJsonValue; reason?: string | null } = {},
  ) {
    const common = {
      actorUserId: actor.id,
      actorName: actor.name,
      eventType,
      description,
      previousValues: values.previous,
      newValues: values.next,
      reason: values.reason ?? null,
    };
    await tx.dailyReportEvent.create({ data: { dailyReportId: report.id, ...common } });
    // Espelho no histórico da obra, quando houver implantação vinculada.
    if (report.implementationId) {
      await tx.implementationEvent.create({ data: { implementationId: report.implementationId, entityType: "DAILY_REPORT", entityId: report.id, ...common } });
    }
  }

  private notificationRef(report: DailyReportFull) {
    return { id: report.id, number: report.number, reportDate: report.reportDate, workLabel: report.workName ?? report.implementation?.name ?? null };
  }

  private async detail(id: string, actor: ActorContext) {
    const report = await prisma.dailyReport.findUnique({ where: { id }, include: dailyReportFullInclude });
    if (!report || report.deletedAt) notFound();
    return this.presentDetail(report, actor);
  }

  private presentDetail(report: DailyReportFull, actor: ActorContext) {
    const content = presentDailyReportContent(report);
    return {
      ...content,
      version: report.version,
      updatedAt: report.updatedAt.toISOString(),
      actions: this.actionsFor(report, actor),
      submitIssues: submitIssues({
        morningConditionId: report.morningConditionId,
        afternoonConditionId: report.afternoonConditionId,
        activityCount: report.activities.length,
      }),
    };
  }

  // -------------------------------------------------------------------------
  // Consulta
  // -------------------------------------------------------------------------

  async list(query: ListDailyReportsQuery, actor: Actor) {
    const base: Prisma.DailyReportWhereInput = {
      deletedAt: null,
      ...(query.implementationId ? { implementationId: query.implementationId } : {}),
      ...(query.companyId ? { companyId: query.companyId } : {}),
      ...(query.createdBy === "MINE" ? { createdById: actor.id } : {}),
      ...(query.from || query.to
        ? { reportDate: { ...(query.from ? { gte: dateOnly(query.from) } : {}), ...(query.to ? { lte: dateOnly(query.to) } : {}) } }
        : {}),
    };
    if (query.search) {
      const asNumber = Number(query.search);
      base.OR = [
        { workName: { contains: query.search, mode: "insensitive" } },
        { implementation: { name: { contains: query.search, mode: "insensitive" } } },
        { company: { tradeName: { contains: query.search, mode: "insensitive" } } },
        { createdByName: { contains: query.search, mode: "insensitive" } },
        ...(Number.isInteger(asNumber) && asNumber > 0 ? [{ number: asNumber }] : []),
      ];
    }
    const where: Prisma.DailyReportWhereInput = query.status?.length ? { ...base, status: { in: query.status } } : base;

    const [items, total, byStatus] = await prisma.$transaction([
      prisma.dailyReport.findMany({
        where,
        orderBy: listOrder(query.sortBy, query.sortDirection),
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: {
          implementation: { select: { id: true, name: true, companyTradeName: true, company: { select: { id: true, tradeName: true } } } },
          company: { select: { id: true, tradeName: true } },
          labor: { select: { quantity: true } },
          _count: { select: { activities: true, photos: { where: { deletedAt: null } } } },
        },
      }),
      prisma.dailyReport.count({ where }),
      prisma.dailyReport.groupBy({ by: ["status"], where: base, orderBy: { status: "asc" }, _count: { _all: true } }),
    ]);

    const counts = Object.fromEntries(Object.keys(DAILY_REPORT_STATUS_LABEL).map((status) => [status, 0])) as Record<DailyReportStatus, number>;
    for (const row of byStatus) {
      const count = row._count;
      counts[row.status as DailyReportStatus] = typeof count === "object" && count ? (count._all ?? 0) : 0;
    }

    return {
      items: items.map((report) => {
        const date = describeReportDate(report.reportDate);
        return {
          id: report.id,
          number: report.number,
          reportDate: report.reportDate.toISOString().slice(0, 10),
          weekday: date.weekday,
          status: report.status,
          statusLabel: DAILY_REPORT_STATUS_LABEL[report.status as DailyReportStatus],
          revision: report.revision,
          workName: report.workName,
          workLabel: report.workName ?? report.implementation?.name ?? null,
          implementation: report.implementation ? { id: report.implementation.id, name: report.implementation.name } : null,
          company: report.company
            ? { id: report.company.id, name: report.company.tradeName }
            : report.implementation?.company
              ? { id: report.implementation.company.id, name: report.implementation.company.tradeName }
              : report.implementation?.companyTradeName
                ? { id: null, name: report.implementation.companyTradeName }
                : null,
          createdBy: { id: report.createdById, name: report.createdByName },
          approvedBy: report.approvedByName ? { id: report.approvedById, name: report.approvedByName } : null,
          morningConditionName: report.morningConditionName,
          afternoonConditionName: report.afternoonConditionName,
          workers: report.labor.reduce((sum, item) => sum + item.quantity, 0),
          activities: report._count.activities,
          photos: report._count.photos,
          updatedAt: report.updatedAt.toISOString(),
        };
      }),
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.ceil(total / query.pageSize),
      counts,
    };
  }

  async findById(id: string, actor: Actor) {
    return this.detail(id, await this.actorContext(actor));
  }

  async history(id: string, page: number, pageSize: number) {
    await this.ensureReport(id);
    const where = { dailyReportId: id };
    const [items, total] = await prisma.$transaction([
      prisma.dailyReportEvent.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: { id: true, actorName: true, eventType: true, description: true, previousValues: true, newValues: true, reason: true, createdAt: true },
      }),
      prisma.dailyReportEvent.count({ where }),
    ]);
    return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
  }

  async revisions(id: string) {
    await this.ensureReport(id);
    const rows = await prisma.dailyReportRevision.findMany({ where: { dailyReportId: id }, orderBy: { revision: "desc" } });
    return rows.map((row) => ({
      id: row.id,
      revision: row.revision,
      approvedBy: { id: row.approvedById, name: row.approvedByName },
      approvedAt: row.approvedAt.toISOString(),
      snapshot: row.snapshot,
    }));
  }

  // -------------------------------------------------------------------------
  // Catálogos (reaproveitam cadastros existentes)
  // -------------------------------------------------------------------------

  async catalogImplementations() {
    const rows = await prisma.implementation.findMany({
      where: { status: { not: "CANCELLED" } },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      select: {
        id: true,
        name: true,
        status: true,
        companyTradeName: true,
        unitName: true,
        company: { select: { id: true, tradeName: true } },
        _count: { select: { dailyReports: { where: { deletedAt: null } } } },
      },
    });
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      status: row.status,
      companyId: row.company?.id ?? null,
      companyName: row.company?.tradeName ?? row.companyTradeName,
      unitName: row.unitName,
      dailyReportCount: row._count.dailyReports,
      canOpenDailyReport: implementationOperationBlock(row.status, "DAILY_REPORT") === null,
    }));
  }

  /** Clientes ativos (mesmo critério do catálogo de Chamados). */
  catalogCompanies() {
    return prisma.company.findMany({ where: { status: "ACTIVE" }, orderBy: [{ tradeName: "asc" }, { id: "asc" }], select: { id: true, tradeName: true } });
  }

  /** Último diário da mesma obra com mão de obra registrada (para a opção de copiar na abertura). */
  async previousLabor(query: PreviousLaborQuery, actor: Actor) {
    const previous = await prisma.dailyReport.findFirst({
      where: { ...this.previousScope(query, actor.id), deletedAt: null, labor: { some: {} } },
      orderBy: [{ reportDate: "desc" }, { number: "desc" }],
      select: { id: true, number: true, reportDate: true, labor: { select: { quantity: true } } },
    });
    if (!previous) return null;
    return {
      id: previous.id,
      number: previous.number,
      reportDate: previous.reportDate.toISOString().slice(0, 10),
      rows: previous.labor.length,
      workers: previous.labor.reduce((sum, item) => sum + item.quantity, 0),
    };
  }

  weatherConditions(includeInactive: boolean) {
    return prisma.dailyReportWeatherCondition.findMany({
      where: includeInactive ? {} : { isActive: true },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: { id: true, name: true, workable: true, isActive: true, sortOrder: true },
    });
  }

  createWeatherCondition(input: WeatherConditionInput) {
    return prisma.dailyReportWeatherCondition.create({ data: input, select: { id: true, name: true, workable: true, isActive: true, sortOrder: true } });
  }

  async updateWeatherCondition(id: string, input: Partial<WeatherConditionInput>) {
    const existing = await prisma.dailyReportWeatherCondition.findUnique({ where: { id } });
    if (!existing) throw new ApiError("Condição climática não encontrada.", 404, "WEATHER_CONDITION_NOT_FOUND");
    // Diários guardam nome e praticabilidade da época; renomear não altera registros anteriores.
    return prisma.dailyReportWeatherCondition.update({ where: { id }, data: input, select: { id: true, name: true, workable: true, isActive: true, sortOrder: true } });
  }

  /** Usuários ativos, provedores ativos e a equipe já registrada em diários recentes da mesma obra. */
  async laborSuggestions(query: PreviousLaborQuery, actor: Actor) {
    const [users, providers, recentReports] = await Promise.all([
      prisma.user.findMany({
        where: { status: "ACTIVE", accessProfile: { is: { status: "ACTIVE" } } },
        orderBy: [{ name: "asc" }, { email: "asc" }],
        select: { id: true, name: true, email: true, professionalFunction: { select: { name: true } } },
      }),
      prisma.provider.findMany({ where: { status: "ACTIVE" }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
      prisma.dailyReport.findMany({
        where: { ...this.previousScope(query, actor.id), deletedAt: null },
        orderBy: [{ reportDate: "desc" }, { number: "desc" }],
        take: 10,
        select: { labor: { orderBy: { sortOrder: "asc" } } },
      }),
    ]);
    const seen = new Set<string>();
    const recent: { role: string; professionalName: string | null; companyName: string | null; userId: string | null; providerId: string | null }[] = [];
    for (const report of recentReports) {
      for (const item of report.labor) {
        const key = [item.role, item.professionalName, item.companyName, item.userId, item.providerId].join("|").toLocaleUpperCase("pt-BR");
        if (seen.has(key)) continue;
        seen.add(key);
        recent.push({ role: item.role, professionalName: item.professionalName, companyName: item.companyName, userId: item.userId, providerId: item.providerId });
      }
    }
    // Sugestões de "Função": as usadas nos diários recentes e as funções
    // profissionais ativas do cadastro central (o campo continua livre).
    const registered = await prisma.professionalFunction.findMany({ where: { isActive: true }, select: { name: true } });
    const roles = [...new Set([...recent.map((item) => item.role), ...registered.map((item) => item.name)])].sort((a, b) =>
      a.localeCompare(b, "pt-BR"),
    );
    return {
      users: users.map((user) => ({
        id: user.id,
        name: user.name?.trim() || user.email,
        professionalFunction: user.professionalFunction?.name ?? null,
      })),
      providers,
      recent: recent.slice(0, 50),
      roles,
    };
  }

  /**
   * Atividades planejadas da obra para o usuário registrar a execução.
   * Inclui a última quantidade orçada e o total realizado em diários anteriores,
   * apenas como referência: nada aqui altera o planejamento.
   */
  async plannedActivities(implementationId: string) {
    await this.ensureImplementation(implementationId);
    const activities = await prisma.activity.findMany({
      where: { implementationId },
      orderBy: [{ stage: { order: "asc" } }, { order: "asc" }, { name: "asc" }, { id: "asc" }],
      select: {
        id: true,
        name: true,
        description: true,
        status: true,
        plannedStartAt: true,
        plannedEndAt: true,
        stage: { select: { id: true, name: true, order: true } },
      },
    });
    const ids = activities.map((activity) => activity.id);
    const entries = ids.length
      ? await prisma.dailyReportActivity.findMany({
          where: { activityId: { in: ids }, dailyReport: { deletedAt: null } },
          orderBy: [{ dailyReport: { reportDate: "desc" } }],
          select: { activityId: true, plannedQuantity: true, executedQuantity: true, unit: true, dailyReport: { select: { reportDate: true } } },
        })
      : [];
    const stats = new Map<string, { executedTotal: number; lastPlannedQuantity: number | null; unit: string | null; lastReportDate: string | null; entries: number }>();
    for (const entry of entries) {
      if (!entry.activityId) continue;
      const current = stats.get(entry.activityId) ?? { executedTotal: 0, lastPlannedQuantity: null, unit: null, lastReportDate: null, entries: 0 };
      current.entries += 1;
      current.executedTotal += entry.executedQuantity ? Number(entry.executedQuantity) : 0;
      if (current.lastReportDate === null) {
        current.lastReportDate = entry.dailyReport.reportDate.toISOString().slice(0, 10);
        current.lastPlannedQuantity = entry.plannedQuantity === null ? null : Number(entry.plannedQuantity);
        current.unit = entry.unit;
      }
      stats.set(entry.activityId, current);
    }
    return activities.map((activity) => ({
      id: activity.id,
      name: activity.name,
      description: activity.description,
      status: activity.status,
      plannedStartAt: activity.plannedStartAt?.toISOString().slice(0, 10) ?? null,
      plannedEndAt: activity.plannedEndAt?.toISOString().slice(0, 10) ?? null,
      stage: activity.stage ? { id: activity.stage.id, name: activity.stage.name } : null,
      execution: stats.get(activity.id) ?? { executedTotal: 0, lastPlannedQuantity: null, unit: null, lastReportDate: null, entries: 0 },
    }));
  }

  /** Execuções registradas em diários para uma atividade da Central de Atividades. */
  async activityExecutions(activityId: string) {
    const activity = await prisma.activity.findUnique({ where: { id: activityId }, select: { id: true } });
    if (!activity) throw new ApiError("Atividade não encontrada.", 404, "ACTIVITY_NOT_FOUND");
    const rows = await prisma.dailyReportActivity.findMany({
      where: { activityId, dailyReport: { deletedAt: null } },
      orderBy: [{ dailyReport: { reportDate: "desc" } }, { sortOrder: "asc" }],
      take: 200,
      include: { dailyReport: { select: { id: true, number: true, reportDate: true, status: true, implementationId: true } } },
    });
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      status: row.status,
      plannedQuantity: row.plannedQuantity === null ? null : Number(row.plannedQuantity),
      executedQuantity: row.executedQuantity === null ? null : Number(row.executedQuantity),
      unit: row.unit,
      progressPercent: Number(row.progressPercent),
      dailyReport: {
        id: row.dailyReport.id,
        number: row.dailyReport.number,
        reportDate: row.dailyReport.reportDate.toISOString().slice(0, 10),
        status: row.dailyReport.status,
        statusLabel: DAILY_REPORT_STATUS_LABEL[row.dailyReport.status as DailyReportStatus],
      },
    }));
  }

  private async ensureImplementation(id: string) {
    const implementation = await prisma.implementation.findUnique({ where: { id }, select: { id: true } });
    if (!implementation) throw new ApiError("Implantação não encontrada.", 404, "IMPLEMENTATION_NOT_FOUND");
  }

  // -------------------------------------------------------------------------
  // Abertura e salvamento progressivo
  // -------------------------------------------------------------------------

  async create(input: CreateDailyReportInput, actor: Actor) {
    const context = await this.actorContext(actor);
    if (isFutureReportDate(input.reportDate)) {
      throw new ApiError("O diário registra o que foi executado: não é possível abri-lo para uma data futura.", 422, "DAILY_REPORT_FUTURE_DATE");
    }
    const reportDate = dateOnly(input.reportDate);

    const id = await prisma.$transaction(async (tx) => {
      // Implantação vinculada: travada e precisa aceitar diários (nenhuma abertura durante o encerramento).
      const links = await this.resolveLinks(tx, input, null);

      // Sequência única geral: a trava transacional serializa as aberturas simultâneas.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('daily_reports.number'))`;
      const last = await tx.dailyReport.aggregate({ _max: { number: true } });
      const number = (last._max.number ?? 0) + 1;

      let labor: Prisma.DailyReportLaborCreateWithoutDailyReportInput[] = [];
      if (input.copyLaborFromPrevious) {
        const previous = await tx.dailyReport.findFirst({
          where: { ...this.previousScope(links, context.id), deletedAt: null, labor: { some: {} } },
          orderBy: [{ reportDate: "desc" }, { number: "desc" }],
          select: { labor: { orderBy: { sortOrder: "asc" } } },
        });
        labor = (previous?.labor ?? []).map((item, index) => ({
          role: item.role,
          quantity: item.quantity,
          professionalName: item.professionalName,
          companyName: item.companyName,
          notes: item.notes,
          sortOrder: index,
          ...(item.userId ? { user: { connect: { id: item.userId } } } : {}),
          ...(item.providerId ? { provider: { connect: { id: item.providerId } } } : {}),
        }));
      }

      const workName = input.workName ?? links.implementationName;
      const report = await tx.dailyReport.create({
        data: {
          number,
          reportDate,
          implementationId: links.implementationId,
          companyId: links.companyId,
          workName,
          status: labor.length ? "IN_PROGRESS" : "DRAFT",
          createdById: context.id,
          createdByName: context.name,
          labor: { create: labor },
        },
      });
      await this.logEvent(tx, report, context, "DAILY_REPORT_CREATED", `Diário de obra nº ${number} aberto para ${describeReportDate(reportDate).short}.`, {
        next: { number, reportDate: input.reportDate, companyId: links.companyId, implementationId: links.implementationId, workName, copiedLabor: labor.length },
      });
      return report.id;
    });

    return this.detail(id, context);
  }

  async saveContent(id: string, input: SaveDailyReportContentInput, actor: Actor) {
    const context = await this.actorContext(actor);

    await prisma.$transaction(async (tx) => {
      const report = await this.lockReport(tx, id, { implementation: true });
      denyIfNot(this.actionsFor(report, context).edit);

      if (report.version !== input.version) {
        throw new ApiError(
          "O diário foi alterado em outro dispositivo ou aba. Recarregue para continuar a partir da versão mais recente.",
          409,
          "DAILY_REPORT_VERSION_CONFLICT",
          [{ field: "version", message: String(report.version) }],
        );
      }

      const treeIssues = validateActivityTree(input.activities);
      if (treeIssues.length) {
        throw new ApiError("A estrutura de atividades é inválida.", 422, "DAILY_REPORT_INVALID_ACTIVITIES", treeIssues.map((issue) => ({ field: `activities.${issue.index}`, message: issue.message })));
      }

      const links = await this.resolveLinks(tx, input, { companyId: report.companyId, implementationId: report.implementationId, implementationName: null });
      const weather = await this.resolveWeather(tx, report, input);
      await this.assertReferences(tx, links.implementationId, input);

      const payloadIds = input.activities.map((item) => item.id);
      const foreign = payloadIds.length
        ? await tx.dailyReportActivity.findMany({ where: { id: { in: payloadIds }, dailyReportId: { not: id } }, select: { id: true } })
        : [];
      if (foreign.length) throw new ApiError("Atividade informada pertence a outro diário.", 409, "DAILY_REPORT_ACTIVITY_CONFLICT");

      const existing = new Map(report.activities.map((item) => [item.id, { progressPercent: Number(item.progressPercent), progressManual: item.progressManual }]));
      const canOverride = context.permissions.has(PERMISSIONS.DAILY_REPORTS_ADJUST_PROGRESS);
      const resolved = input.activities.map((item, index) => {
        const progress = resolveProgress({
          status: item.status,
          plannedQuantity: item.plannedQuantity,
          executedQuantity: item.executedQuantity,
          requestedPercent: item.progressPercent,
          requestedManual: item.progressManual,
          canOverride,
          existing: existing.get(item.id) ?? null,
        });
        if (!progress.ok) throw new ApiError(progress.message, 403, progress.code, [{ field: `activities.${index}.progressPercent`, message: progress.message }]);
        return { item, index, progress };
      });

      // Mão de obra não tem referências externas: substituição integral.
      await tx.dailyReportLabor.deleteMany({ where: { dailyReportId: id } });
      if (input.labor.length) {
        await tx.dailyReportLabor.createMany({
          data: input.labor.map((item, index) => ({ ...item, dailyReportId: id, sortOrder: index })),
        });
      }

      // Atividades: preserva ids (fotos vinculadas continuam vinculadas). Solta os pais antes
      // de remover as excluídas, para que uma subatividade movida não seja apagada em cascata.
      if (payloadIds.length) await tx.dailyReportActivity.updateMany({ where: { dailyReportId: id, id: { in: payloadIds } }, data: { parentId: null } });
      await tx.dailyReportActivity.deleteMany({ where: { dailyReportId: id, id: { notIn: payloadIds } } });

      const plannedNames = new Map(
        (await tx.activity.findMany({ where: { id: { in: input.activities.flatMap((item) => (item.activityId ? [item.activityId] : [])) } }, select: { id: true, name: true } })).map((row) => [row.id, row.name]),
      );
      const ordered = [...resolved.filter(({ item }) => !item.parentId), ...resolved.filter(({ item }) => item.parentId)];
      for (const { item, index, progress } of ordered) {
        const data = {
          parentId: item.parentId,
          activityId: item.activityId,
          activityName: item.activityId ? (plannedNames.get(item.activityId) ?? null) : null,
          name: item.name,
          description: item.description,
          status: item.status,
          plannedQuantity: item.plannedQuantity,
          executedQuantity: item.executedQuantity,
          unit: item.unit,
          progressPercent: progress.progressPercent,
          progressManual: progress.progressManual,
          notes: item.notes,
          sortOrder: index,
        };
        await tx.dailyReportActivity.upsert({ where: { id: item.id }, create: { id: item.id, dailyReportId: id, ...data }, update: data });
      }

      await tx.dailyReport.update({
        where: { id },
        data: {
          companyId: links.companyId,
          implementationId: links.implementationId,
          workName: input.workName,
          ...weather,
          weatherNotes: input.weatherNotes,
          notes: input.notes,
          status: statusAfterContentSave(report.status as DailyReportStatus),
          version: { increment: 1 },
        },
      });

      const linksChanged =
        links.companyId !== report.companyId || links.implementationId !== report.implementationId || input.workName !== report.workName;
      if (linksChanged) {
        await this.logEvent(tx, { ...report, implementationId: links.implementationId ?? report.implementationId }, context, "DAILY_REPORT_LINKS_CHANGED", `Identificação do diário de obra nº ${report.number} alterada.`, {
          previous: { companyId: report.companyId, implementationId: report.implementationId, workName: report.workName },
          next: { companyId: links.companyId, implementationId: links.implementationId, workName: input.workName },
        });
      }
    });

    return this.detail(id, context);
  }

  private async resolveWeather(tx: Prisma.TransactionClient, report: DailyReportFull, input: SaveDailyReportContentInput) {
    const resolveOne = async (conditionId: string | null, current: { id: string | null; name: string | null; workable: boolean | null }) => {
      if (!conditionId) return { id: null, name: null, workable: null };
      // Mantida a mesma condição, preserva o texto gravado na época.
      if (conditionId === current.id) return current;
      const condition = await tx.dailyReportWeatherCondition.findFirst({ where: { id: conditionId, isActive: true } });
      if (!condition) throw new ApiError("Condição climática inválida ou inativa.", 422, "WEATHER_CONDITION_INVALID");
      return { id: condition.id, name: condition.name, workable: condition.workable };
    };
    const morning = await resolveOne(input.morningConditionId, { id: report.morningConditionId, name: report.morningConditionName, workable: report.morningWorkable });
    const afternoon = await resolveOne(input.afternoonConditionId, { id: report.afternoonConditionId, name: report.afternoonConditionName, workable: report.afternoonWorkable });
    return {
      morningConditionId: morning.id,
      morningConditionName: morning.name,
      morningWorkable: morning.workable,
      afternoonConditionId: afternoon.id,
      afternoonConditionName: afternoon.name,
      afternoonWorkable: afternoon.workable,
    };
  }

  /** Vínculos só com registros existentes; atividade planejada precisa ser da implantação vinculada ao diário. */
  private async assertReferences(tx: Prisma.TransactionClient, implementationId: string | null, input: SaveDailyReportContentInput) {
    const unique = (values: (string | null)[]) => [...new Set(values.filter((value): value is string => Boolean(value)))];
    const activityIds = unique(input.activities.map((item) => item.activityId));
    const userIds = unique(input.labor.map((item) => item.userId));
    const providerIds = unique(input.labor.map((item) => item.providerId));
    // Sequencial: consultas paralelas no mesmo cliente de transação não são suportadas pelo driver.
    if (activityIds.length && !implementationId) {
      throw new ApiError("Vincule a implantação ao diário para relacionar atividades planejadas.", 422, "DAILY_REPORT_INVALID_PLANNED_ACTIVITY");
    }
    const activities = activityIds.length ? await tx.activity.count({ where: { id: { in: activityIds }, implementationId: implementationId! } }) : 0;
    const users = userIds.length ? await tx.user.count({ where: { id: { in: userIds } } }) : 0;
    const providers = providerIds.length ? await tx.provider.count({ where: { id: { in: providerIds } } }) : 0;
    if (activities !== activityIds.length) throw new ApiError("Atividade planejada inexistente ou de outra obra.", 422, "DAILY_REPORT_INVALID_PLANNED_ACTIVITY");
    if (users !== userIds.length) throw new ApiError("Profissional (usuário) informado não existe.", 422, "DAILY_REPORT_INVALID_USER");
    if (providers !== providerIds.length) throw new ApiError("Fornecedor informado não existe.", 422, "DAILY_REPORT_INVALID_PROVIDER");
    input.labor.forEach((item, index) => {
      if (!item.userId && !item.providerId && !item.professionalName && !item.companyName) {
        throw new ApiError("Informe o profissional ou o fornecedor em cada linha de mão de obra.", 422, "DAILY_REPORT_INVALID_LABOR", [{ field: `labor.${index}`, message: "Profissional ou fornecedor obrigatório." }]);
      }
    });
  }

  // -------------------------------------------------------------------------
  // Fluxo de aprovação
  // -------------------------------------------------------------------------

  async submit(id: string, actor: Actor) {
    const context = await this.actorContext(actor);
    await prisma.$transaction(async (tx) => {
      const report = await this.lockReport(tx, id, { implementation: true });
      denyIfNot(this.actionsFor(report, context).submit);
      const issues = submitIssues({ morningConditionId: report.morningConditionId, afternoonConditionId: report.afternoonConditionId, activityCount: report.activities.length });
      if (issues.length) throw new ApiError("Complete o diário antes de enviar para análise.", 422, "DAILY_REPORT_INCOMPLETE", issues.map((message) => ({ message })));

      await tx.dailyReport.update({
        where: { id },
        data: { status: "IN_REVIEW", submittedAt: new Date(), submittedById: context.id, rejectedReason: null, version: { increment: 1 } },
      });
      await this.logEvent(tx, report, context, "DAILY_REPORT_SUBMITTED", `Diário de obra nº ${report.number} enviado para análise.`, {
        previous: { status: report.status },
        next: { status: "IN_REVIEW" },
      });
      await dispatchNotifications(tx, [dailyReportNotifications.submitted(report.implementation?.responsibleUserId ?? null, this.notificationRef(report), context.name)], context.id);
    });
    return this.detail(id, context);
  }

  async approve(id: string, notes: string | null, actor: Actor) {
    const context = await this.actorContext(actor);
    await prisma.$transaction(async (tx) => {
      const report = await this.lockReport(tx, id);
      denyIfNot(this.actionsFor(report, context).approve);
      const now = new Date();
      const last = await tx.dailyReportRevision.aggregate({ where: { dailyReportId: id }, _max: { revision: true } });
      const revision = last._max.revision === null ? 0 : last._max.revision + 1;

      const updated = await tx.dailyReport.update({
        where: { id },
        data: { status: "APPROVED", approvedById: context.id, approvedByName: context.name, approvedAt: now, revision, rejectedReason: null, version: { increment: 1 } },
        include: dailyReportFullInclude,
      });
      // Conteúdo congelado: base da integridade do aprovado e do PDF durante uma retificação.
      await tx.dailyReportRevision.create({
        data: {
          dailyReportId: id,
          revision,
          snapshot: presentDailyReportContent(updated) as unknown as Prisma.InputJsonValue,
          approvedById: context.id,
          approvedByName: context.name,
          approvedAt: now,
        },
      });
      await this.logEvent(tx, report, context, "DAILY_REPORT_APPROVED", revision > 0 ? `Diário de obra nº ${report.number} aprovado (retificação ${revision}).` : `Diário de obra nº ${report.number} aprovado.`, {
        previous: { status: report.status },
        next: { status: "APPROVED", revision },
        reason: notes,
      });
      await dispatchNotifications(
        tx,
        [report.createdById, report.submittedById].map((userId) => dailyReportNotifications.approved(userId, this.notificationRef(report), context.name)),
        context.id,
      );
    });
    return this.detail(id, context);
  }

  async reject(id: string, reason: string, actor: Actor) {
    const context = await this.actorContext(actor);
    await prisma.$transaction(async (tx) => {
      const report = await this.lockReport(tx, id);
      denyIfNot(this.actionsFor(report, context).reject);
      await tx.dailyReport.update({ where: { id }, data: { status: "REJECTED", rejectedReason: reason, version: { increment: 1 } } });
      await this.logEvent(tx, report, context, "DAILY_REPORT_REJECTED", `Diário de obra nº ${report.number} reprovado.`, {
        previous: { status: report.status },
        next: { status: "REJECTED" },
        reason,
      });
      await dispatchNotifications(
        tx,
        [report.createdById, report.submittedById].map((userId) => dailyReportNotifications.rejected(userId, this.notificationRef(report), context.name, reason)),
        context.id,
      );
    });
    return this.detail(id, context);
  }

  /** Reabre um aprovado para correção. A aprovação anterior fica preservada em daily_report_revisions. */
  async rectify(id: string, reason: string, actor: Actor) {
    const context = await this.actorContext(actor);
    await prisma.$transaction(async (tx) => {
      const report = await this.lockReport(tx, id, { implementation: true });
      denyIfNot(this.actionsFor(report, context).rectify);
      await tx.dailyReport.update({
        where: { id },
        data: { status: "RECTIFIED", approvedById: null, approvedByName: null, approvedAt: null, version: { increment: 1 } },
      });
      await this.logEvent(tx, report, context, "DAILY_REPORT_RECTIFICATION_OPENED", `Retificação aberta no diário de obra nº ${report.number}.`, {
        previous: { status: report.status, revision: report.revision, approvedBy: report.approvedByName, approvedAt: report.approvedAt?.toISOString() ?? null },
        next: { status: "RECTIFIED" },
        reason,
      });
      await dispatchNotifications(tx, [dailyReportNotifications.rectificationOpened(report.createdById, this.notificationRef(report), context.name, reason)], context.id);
    });
    return this.detail(id, context);
  }

  /** Exclusão lógica de diário nunca enviado. O número não é reaproveitado. */
  async delete(id: string, actor: Actor) {
    const context = await this.actorContext(actor);
    await prisma.$transaction(async (tx) => {
      const report = await this.lockReport(tx, id);
      denyIfNot(this.actionsFor(report, context).delete);
      await tx.dailyReport.update({ where: { id }, data: { deletedAt: new Date(), deletedById: context.id, version: { increment: 1 } } });
      await this.logEvent(tx, report, context, "DAILY_REPORT_DELETED", `Diário de obra nº ${report.number} excluído (rascunho).`, { previous: { status: report.status } });
    });
  }

  // -------------------------------------------------------------------------
  // Fotografias
  // -------------------------------------------------------------------------

  async addPhoto(id: string, fields: PhotoFieldsInput, file: IncomingStoredFile, actor: Actor) {
    const context = await this.actorContext(actor);

    // Reenvio da fila offline: devolve a foto já gravada, sem duplicar.
    if (fields.clientRequestId) {
      const existing = await prisma.dailyReportPhoto.findUnique({ where: { clientRequestId: fields.clientRequestId } });
      if (existing) {
        if (existing.dailyReportId !== id) throw new ApiError("Identificador de envio já utilizado.", 409, "DAILY_REPORT_PHOTO_CONFLICT");
        return presentPhoto(existing);
      }
    }

    const inspection = inspectFile(file.buffer, file.originalName);
    if (!inspection.ok) throw new ApiError(inspection.message, 422, inspection.code);
    if (!PHOTO_MIME_TYPES.has(inspection.file.mimeType)) {
      throw new ApiError("Envie fotografias em JPEG ou PNG.", 422, "DAILY_REPORT_PHOTO_TYPE");
    }

    // Valida antes de gravar o arquivo (evita arquivo órfão no caso comum de recusa).
    const precheck = await prisma.dailyReport.findUnique({ where: { id }, include: { implementation: { select: { status: true } } } });
    if (!precheck || precheck.deletedAt) notFound();
    denyIfNot(this.actionsFor(precheck, context).addPhoto);

    const stored = await fileStorage.save(PHOTO_CONTEXT, file);
    try {
      const photo = await prisma.$transaction(async (tx) => {
        const report = await this.lockReport(tx, id, { implementation: true });
        denyIfNot(this.actionsFor(report, context).addPhoto);
        if (report.photos.length >= MAX_PHOTOS_PER_REPORT) {
          throw new ApiError(`Limite de ${MAX_PHOTOS_PER_REPORT} fotografias por diário.`, 422, "DAILY_REPORT_PHOTO_LIMIT");
        }
        if (fields.dailyReportActivityId && !report.activities.some((activity) => activity.id === fields.dailyReportActivityId)) {
          throw new ApiError("Salve a atividade no diário antes de vincular fotografias a ela.", 422, "DAILY_REPORT_PHOTO_ACTIVITY_INVALID");
        }
        const created = await tx.dailyReportPhoto.create({
          data: {
            dailyReportId: id,
            dailyReportActivityId: fields.dailyReportActivityId,
            locationLabel: fields.locationLabel,
            caption: fields.caption,
            takenAt: fields.takenAt ?? new Date(),
            storageKey: stored.storageKey,
            originalName: file.originalName.slice(0, 255) || stored.fileName,
            mimeType: stored.mimeType,
            sizeBytes: stored.sizeBytes,
            width: fields.width,
            height: fields.height,
            sortOrder: report.photos.length,
            clientRequestId: fields.clientRequestId,
            uploadedById: context.id,
            uploaderName: context.name,
          },
        });
        if (report.status === "DRAFT") {
          await tx.dailyReport.update({ where: { id }, data: { status: "IN_PROGRESS" } });
        }
        return created;
      });
      return presentPhoto(photo);
    } catch (error) {
      await removeStoredFileIfUnreferenced(PHOTO_CONTEXT, stored.storageKey);
      throw error;
    }
  }

  async updatePhoto(id: string, photoId: string, input: UpdatePhotoInput, actor: Actor) {
    const context = await this.actorContext(actor);
    const photo = await prisma.$transaction(async (tx) => {
      const report = await this.lockReport(tx, id);
      denyIfNot(this.actionsFor(report, context).edit);
      const current = report.photos.find((item) => item.id === photoId);
      if (!current) throw new ApiError("Fotografia não encontrada.", 404, "DAILY_REPORT_PHOTO_NOT_FOUND");
      if (input.dailyReportActivityId && !report.activities.some((activity) => activity.id === input.dailyReportActivityId)) {
        throw new ApiError("Atividade inválida para este diário.", 422, "DAILY_REPORT_PHOTO_ACTIVITY_INVALID");
      }
      return tx.dailyReportPhoto.update({ where: { id: photoId }, data: input });
    });
    return presentPhoto(photo);
  }

  /** Exclusão lógica: o arquivo permanece para o histórico e para revisões aprovadas. */
  async deletePhoto(id: string, photoId: string, actor: Actor) {
    const context = await this.actorContext(actor);
    await prisma.$transaction(async (tx) => {
      const report = await this.lockReport(tx, id);
      denyIfNot(this.actionsFor(report, context).edit);
      const photo = report.photos.find((item) => item.id === photoId);
      if (!photo) throw new ApiError("Fotografia não encontrada.", 404, "DAILY_REPORT_PHOTO_NOT_FOUND");
      if (photo.uploadedById !== context.id && !context.permissions.has(PERMISSIONS.DAILY_REPORTS_MANAGE)) {
        throw new ApiError("Somente quem enviou a fotografia ou a gestão do módulo pode removê-la.", 403, "FORBIDDEN");
      }
      await tx.dailyReportPhoto.update({ where: { id: photoId }, data: { deletedAt: new Date(), deletedById: context.id } });
      await this.logEvent(tx, report, context, "DAILY_REPORT_PHOTO_REMOVED", `Fotografia removida do diário de obra nº ${report.number}.`, {
        previous: { photoId, caption: photo.caption, uploaderName: photo.uploaderName },
      });
    });
  }

  /** Arquivo da foto. Fotos removidas continuam acessíveis só por revisões aprovadas (includeDeleted). */
  async openPhoto(id: string, photoId: string, options: { includeDeleted?: boolean } = {}) {
    const photo = await prisma.dailyReportPhoto.findFirst({
      where: { id: photoId, dailyReportId: id, dailyReport: { deletedAt: null }, ...(options.includeDeleted ? {} : { deletedAt: null }) },
    });
    if (!photo) throw new ApiError("Fotografia não encontrada.", 404, "DAILY_REPORT_PHOTO_NOT_FOUND");
    const opened = await fileStorage.open(PHOTO_CONTEXT, photo.storageKey);
    return { stream: opened.stream, sizeBytes: opened.sizeBytes, mimeType: photo.mimeType, contentDisposition: buildContentDisposition("inline", photo.originalName) };
  }

  /** Bytes da foto para o PDF (inclui removidas, que podem estar numa revisão aprovada). */
  async photoBuffer(photoId: string): Promise<Buffer | null> {
    const photo = await prisma.dailyReportPhoto.findUnique({ where: { id: photoId }, select: { storageKey: true } });
    if (!photo) return null;
    try {
      const opened = await fileStorage.open(PHOTO_CONTEXT, photo.storageKey);
      const chunks: Buffer[] = [];
      for await (const chunk of opened.stream) chunks.push(chunk as Buffer);
      return Buffer.concat(chunks);
    } catch {
      return null;
    }
  }

  // -------------------------------------------------------------------------
  // Dados para PDF
  // -------------------------------------------------------------------------

  async pdfDataForReport(id: string) {
    const report = await prisma.dailyReport.findUnique({ where: { id }, include: dailyReportFullInclude });
    if (!report || report.deletedAt) notFound();
    const content = presentDailyReportContent(report);
    return {
      title: content.workLabel ?? content.company?.name ?? "Diário de Obra",
      clientName: content.company?.name ?? null,
      reports: [content],
      period: { from: content.reportDate, to: content.reportDate },
      fileName: `diario-de-obra-n${report.number}-${content.reportDate}.pdf`,
    };
  }

  /**
   * Relatório consolidado (período) ou completo (implantação ou cliente, sem período).
   * scope=approved: somente aprovados; um diário em retificação entra com o
   * conteúdo da última aprovação (snapshot), nunca com a correção em andamento.
   * scope=all: todos os diários não excluídos, com o conteúdo atual.
   */
  async pdfDataForPeriod(query: ExportPdfQuery) {
    const implementation = query.implementationId
      ? await prisma.implementation.findUnique({ where: { id: query.implementationId }, select: { id: true, name: true } })
      : null;
    if (query.implementationId && !implementation) throw new ApiError("Implantação não encontrada.", 404, "IMPLEMENTATION_NOT_FOUND");
    const company = query.companyId
      ? await prisma.company.findUnique({ where: { id: query.companyId }, select: { id: true, tradeName: true, corporateName: true } })
      : null;
    if (query.companyId && !company) throw new ApiError("Cliente não encontrado.", 404, "COMPANY_NOT_FOUND");

    const where: Prisma.DailyReportWhereInput = {
      deletedAt: null,
      ...(query.implementationId ? { implementationId: query.implementationId } : {}),
      ...(query.companyId ? { companyId: query.companyId } : {}),
      ...(query.from || query.to ? { reportDate: { ...(query.from ? { gte: dateOnly(query.from) } : {}), ...(query.to ? { lte: dateOnly(query.to) } : {}) } } : {}),
      ...(query.scope === "approved" ? { status: { in: ["APPROVED", "RECTIFIED"] } } : {}),
    };
    const count = await prisma.dailyReport.count({ where });
    if (count === 0) throw new ApiError("Nenhum diário encontrado para os critérios informados.", 422, "DAILY_REPORT_EXPORT_EMPTY");
    if (count > MAX_REPORTS_PER_EXPORT) {
      throw new ApiError(`O relatório comporta até ${MAX_REPORTS_PER_EXPORT} diários. Reduza o período.`, 422, "DAILY_REPORT_EXPORT_TOO_LARGE");
    }

    const rows = await prisma.dailyReport.findMany({ where, orderBy: [{ reportDate: "asc" }, { number: "asc" }], include: dailyReportFullInclude });
    const reports: DailyReportContent[] = [];
    for (const row of rows) {
      if (query.scope === "approved" && row.status === "RECTIFIED") {
        const revision = await prisma.dailyReportRevision.findFirst({ where: { dailyReportId: row.id }, orderBy: { revision: "desc" } });
        if (revision) reports.push(revision.snapshot as unknown as DailyReportContent);
        continue;
      }
      reports.push(presentDailyReportContent(row));
    }
    if (!reports.length) throw new ApiError("Nenhum diário aprovado encontrado para os critérios informados.", 422, "DAILY_REPORT_EXPORT_EMPTY");

    // Capa: cliente e obra só quando são únicos no conjunto exportado.
    const single = <T>(values: (T | null | undefined)[]) => {
      const unique = [...new Set(values.filter((value): value is T => value !== null && value !== undefined))];
      return unique.length === 1 ? unique[0]! : null;
    };
    const clientName = company ? company.corporateName?.trim() || company.tradeName : single(reports.map((report) => reportClientName(report)));
    const workLabel = implementation?.name ?? single(reports.map((report) => reportWorkLabel(report)));
    const title = workLabel ?? (company ? company.tradeName : null) ?? "Diários de Obra";

    const from = query.from ?? reports[0]!.reportDate;
    const to = query.to ?? reports[reports.length - 1]!.reportDate;
    return { title, clientName, reports, period: { from, to }, fileName: `diarios-de-obra-${slugify(title) || "obra"}-${from}_${to}.pdf` };
  }

  /** Usado pelos testes e pelo controller para checar uma ação específica. */
  async can(id: string, action: DailyReportAction, actor: Actor) {
    const context = await this.actorContext(actor);
    const report = await prisma.dailyReport.findUnique({ where: { id }, include: { implementation: { select: { status: true } } } });
    if (!report) notFound();
    return this.actionsFor(report, context)[action];
  }
}
