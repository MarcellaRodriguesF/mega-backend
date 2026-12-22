import { randomUUID } from "node:crypto";
import * as XLSX from "@e965/xlsx";
import { parse as parseCsv } from "csv-parse/sync";
import { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../database/prisma.js";
import { dispatchNotifications } from "../notifications/notification-dispatcher.js";
import { ticketNotifications } from "../notifications/notification-messages.js";
import { ApiError } from "../../shared/http/api-error.js";
import { PERMISSIONS } from "../authorization/authorization.permissions.js";
import {
  assertTicketTransition,
  formatTicketDuration,
  ticketDurationSeconds,
  type TicketStatus,
} from "./tickets.rules.js";
import type {
  TicketUpdateInput,
  CreateTicketInput,
  CreateTicketReasonInput,
  ImportMapping,
  ListTicketsQuery,
  TicketStatusInput,
  UpdateTicketInput,
  UpdateTicketReasonInput,
} from "./tickets.schemas.js";

const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
const MAX_IMPORT_ROWS = 500;
const ticketInclude = {
  company: { select: { id: true, tradeName: true } },
  unit: { select: { id: true, name: true, companyId: true } },
  provider: { select: { id: true, name: true } },
  reason: { select: { id: true, name: true, isActive: true } },
  assignedTo: { select: { id: true, name: true, email: true } },
  createdBy: { select: { id: true, name: true, email: true } },
} satisfies Prisma.TicketInclude;

type Db = Prisma.TransactionClient | typeof prisma;
type ImportField =
  | "number"
  | "name"
  | "description"
  | "company"
  | "unit"
  | "provider"
  | "reason"
  | "status"
  | "openedAt"
  | "closedAt";
type ImportIssue = { line: number; field: string; message: string };
type ImportValue = {
  name: string | null;
  description: string | null;
  companyId: string;
  unitId: string | null;
  providerId: string;
  reasonId: string;
  status: "OPEN" | "IN_PROGRESS" | "CLOSED";
  openedAt: Date;
  closedAt: Date | null;
};
type ImportRow = { line: number; values: unknown[] };

function notFound(message: string, code: string): never {
  throw new ApiError(message, 404, code);
}

function dateAt(value: string, endOfDay = false) {
  return new Date(`${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z`);
}

function durationLabel(
  openedAt: Date,
  closedAt: Date | null,
  now = new Date(),
) {
  return formatTicketDuration(ticketDurationSeconds(openedAt, closedAt, now));
}

function withDuration<T extends { openedAt: Date; closedAt: Date | null }>(
  ticket: T,
) {
  const durationSeconds = Math.max(
    0,
    Math.floor(
      ((ticket.closedAt ?? new Date()).getTime() - ticket.openedAt.getTime()) /
        1000,
    ),
  );
  return {
    ...ticket,
    durationSeconds,
    durationLabel: durationLabel(ticket.openedAt, ticket.closedAt),
  };
}

function buildWhere(query: Partial<ListTicketsQuery>): Prisma.TicketWhereInput {
  return {
    deletedAt: null,
    ...(query.search
      ? {
          OR: [
            { name: { contains: query.search, mode: "insensitive" } },
            { description: { contains: query.search, mode: "insensitive" } },
            {
              company: {
                tradeName: { contains: query.search, mode: "insensitive" },
              },
            },
            {
              provider: {
                name: { contains: query.search, mode: "insensitive" },
              },
            },
          ],
        }
      : {}),
    ...(query.companyId ? { companyId: query.companyId } : {}),
    ...(query.unitId ? { unitId: query.unitId } : {}),
    ...(query.providerId ? { providerId: query.providerId } : {}),
    ...(query.reasonId ? { reasonId: query.reasonId } : {}),
    ...(query.status ? { status: query.status } : {}),
    ...(query.openedFrom || query.openedTo
      ? {
          openedAt: {
            ...(query.openedFrom ? { gte: dateAt(query.openedFrom) } : {}),
            ...(query.openedTo ? { lte: dateAt(query.openedTo, true) } : {}),
          },
        }
      : {}),
    ...(query.closedFrom || query.closedTo
      ? {
          closedAt: {
            not: null,
            ...(query.closedFrom ? { gte: dateAt(query.closedFrom) } : {}),
            ...(query.closedTo ? { lte: dateAt(query.closedTo, true) } : {}),
          },
        }
      : {}),
  };
}

function ticketOrderBy(
  query: Partial<ListTicketsQuery>,
): Prisma.TicketOrderByWithRelationInput {
  const sortBy = query.sortBy ?? "openedAt";
  const direction = query.sortDirection ?? "desc";
  return {
    ...(sortBy === "company" ? { company: { tradeName: direction } } : {}),
    ...(sortBy === "unit" ? { unit: { name: direction } } : {}),
    ...(sortBy === "provider" ? { provider: { name: direction } } : {}),
    ...(sortBy === "reason" ? { reason: { name: direction } } : {}),
    ...([
      "openedAt",
      "closedAt",
      "name",
      "status",
      "createdAt",
      "number",
    ].includes(sortBy)
      ? { [sortBy]: direction }
      : {}),
  } as Prisma.TicketOrderByWithRelationInput;
}

function actorDisplay(actor: { name: string | null; email: string }) {
  return (actor.name?.trim() || actor.email).slice(0, 150);
}

function normalizeHeader(value: unknown) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}

const headerAliases: Record<ImportField, string[]> = {
  number: ["numero", "number", "ticket_number"],
  name: ["nome", "name", "titulo", "title", "chamado"],
  description: ["descricao", "description", "detalhes"],
  company: ["cliente", "empresa", "company", "client"],
  unit: ["unidade", "unit"],
  provider: ["provedor", "fornecedor", "provider", "supplier"],
  reason: ["motivo", "reason", "categoria"],
  status: ["status", "situacao"],
  openedAt: [
    "data_de_abertura",
    "abertura",
    "opened_at",
    "openedat",
    "data_abertura",
  ],
  closedAt: [
    "data_de_conclusao",
    "conclusao",
    "closed_at",
    "closedat",
    "data_conclusao",
  ],
};

const importFields: ImportField[] = [
  "number",
  "name",
  "description",
  "company",
  "unit",
  "provider",
  "reason",
  "status",
  "openedAt",
  "closedAt",
];

function cellValue(value: unknown): unknown {
  if (value instanceof Date) return value;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    if ("formula" in record || "sharedFormula" in record || "f" in record)
      return { unsupportedFormula: true };
    if ("text" in record) return record.text;
    if ("result" in record) return record.result;
    if ("richText" in record && Array.isArray(record.richText))
      return record.richText
        .map((item) => (item as { text?: string }).text ?? "")
        .join("");
  }
  return value;
}

function parseImportDate(value: unknown): Date | null {
  if (value === null || value === undefined || value === "") return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return new Date(value.getTime());
  }
  if (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 1 &&
    value <= 2_958_465
  ) {
    const date = XLSX.SSF.parse_date_code(value);
    return date ? new Date(Date.UTC(date.y, date.m - 1, date.d)) : null;
  }
  const text = String(value).trim();
  if (
    /^\d{4}-\d{2}-\d{2}T/.test(text) &&
    /(?:Z|[+-]\d{2}:\d{2})$/i.test(text)
  ) {
    const instant = new Date(text);
    return Number.isNaN(instant.getTime()) ? null : instant;
  }
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const local = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})$/.exec(text);
  let year: number;
  let month: number;
  let day: number;
  if (iso)
    [, year, month, day] = iso.map(Number) as [number, number, number, number];
  else if (local) {
    day = Number(local[1]);
    month = Number(local[2]);
    year = Number(local[3]);
  } else return null;
  const date = new Date(Date.UTC(year!, month! - 1, day!));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  )
    return null;
  return date;
}

function statusValue(value: unknown): ImportValue["status"] | null {
  const normalized = normalizeHeader(value);
  if (["open", "aberto", "aberta"].includes(normalized)) return "OPEN";
  if (["in_progress", "em_andamento", "andamento"].includes(normalized))
    return "IN_PROGRESS";
  if (
    ["closed", "concluido", "concluida", "encerrado", "encerrada"].includes(
      normalized,
    )
  )
    return "CLOSED";
  return null;
}

/** CSV precisa ser texto UTF-8: binários renomeados para .csv são recusados. */
function isUtf8Text(buffer: Buffer) {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(buffer);
    return true;
  } catch {
    return false;
  }
}

function csvSafe(value: unknown) {
  const text = String(value ?? "");
  return /^[\s]*[=+@\-\t\r]/.test(text) ? `'${text}` : text;
}

function csvCell(value: unknown) {
  const safe = csvSafe(value).replace(/"/g, '""');
  return `"${safe}"`;
}

function dateIso(value: Date | null) {
  return value ? value.toISOString() : null;
}

function generatedTicketName(ticket: {
  number: number;
  unit: { name: string } | null;
  company: { tradeName: string };
  reason: { name: string };
}) {
  return `${String(ticket.number).padStart(4, "0")} - ${ticket.unit?.name ?? ticket.company.tradeName} - ${ticket.reason.name}`.slice(
    0,
    255,
  );
}

export class TicketsService {
  async catalogs() {
    const [companies, providers, reasons, users] = await Promise.all([
      prisma.company.findMany({
        where: { status: "ACTIVE" },
        orderBy: { tradeName: "asc" },
        select: { id: true, tradeName: true },
      }),
      prisma.provider.findMany({
        where: { status: "ACTIVE" },
        orderBy: { name: "asc" },
        select: { id: true, name: true },
      }),
      prisma.ticketReason.findMany({
        where: { isActive: true },
        orderBy: { name: "asc" },
        select: { id: true, name: true },
      }),
      prisma.user.findMany({
        where: {
          status: "ACTIVE",
          accessProfile: { is: { status: "ACTIVE" } },
        },
        orderBy: [{ name: "asc" }, { email: "asc" }],
        select: { id: true, name: true, email: true },
      }),
    ]);
    return { companies, providers, reasons, users };
  }

  async unitsForCompany(companyId: string) {
    const company = await prisma.company.findUnique({
      where: { id: companyId },
      select: { id: true },
    });
    if (!company)
      notFound("Cliente não encontrado.", "TICKET_COMPANY_NOT_FOUND");
    const units = await prisma.unit.findMany({
      where: { companyId, status: "ACTIVE" },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        companyId: true,
        // Provedor da conectividade ativa (o mesmo que o service aplica na criação).
        connectivities: {
          where: { status: "ACTIVE", providerId: { not: null } },
          take: 1,
          select: { provider: { select: { id: true, name: true } } },
        },
      },
    });
    return units.map(({ connectivities, ...unit }) => ({
      ...unit,
      provider: connectivities[0]?.provider ?? null,
    }));
  }

  async listReasons(includeInactive = false) {
    return prisma.ticketReason.findMany({
      where: includeInactive ? undefined : { isActive: true },
      orderBy: [{ isActive: "desc" }, { name: "asc" }],
    });
  }

  async createReason(input: CreateTicketReasonInput) {
    try {
      return await prisma.ticketReason.create({ data: input });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new ApiError(
          "Já existe um motivo com esse nome.",
          409,
          "TICKET_REASON_DUPLICATE",
        );
      }
      throw error;
    }
  }

  async updateReason(id: string, input: UpdateTicketReasonInput) {
    const current = await prisma.ticketReason.findUnique({ where: { id } });
    if (!current) notFound("Motivo não encontrado.", "TICKET_REASON_NOT_FOUND");
    try {
      return await prisma.ticketReason.update({ where: { id }, data: input });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new ApiError(
          "Já existe um motivo com esse nome.",
          409,
          "TICKET_REASON_DUPLICATE",
        );
      }
      throw error;
    }
  }

  async create(input: CreateTicketInput, actorId: string) {
    const ticketId = randomUUID();
    return prisma.$transaction(async (tx) => {
      const actor = await this.requireActiveUser(
        tx,
        actorId,
        "Usuário autenticado não encontrado.",
      );
      const providerId = await this.resolveTicketProvider(tx, input.unitId, input.providerId);
      await this.validateRelations(tx, { ...input, providerId });
      const status = input.status ?? "OPEN";
      const openedAt = input.openedAt ? new Date(input.openedAt) : new Date();
      const closedAt =
        status === "CLOSED"
          ? input.closedAt
            ? new Date(input.closedAt)
            : new Date()
          : null;
      if (closedAt && closedAt < openedAt) {
        throw new ApiError(
          "A conclusão não pode anteceder a abertura.",
          422,
          "TICKET_DATES_INVALID",
        );
      }
      let ticket = await tx.ticket.create({
        data: {
          id: ticketId,
          name: input.name ?? "Chamado",
          description: input.description ?? null,
          companyId: input.companyId,
          unitId: input.unitId ?? null,
          providerId,
          reasonId: input.reasonId,
          assignedToId: input.assignedToId ?? null,
          createdById: actor.id,
          creatorName: actorDisplay(actor),
          status,
          openedAt,
          closedAt,
        },
        include: ticketInclude,
      });
      if (!input.name) {
        ticket = await tx.ticket.update({
          where: { id: ticket.id },
          data: { name: generatedTicketName(ticket) },
          include: ticketInclude,
        });
      }
      await this.logEvent(tx, {
        ticketId,
        actorId,
        actorName: actorDisplay(actor),
        eventType: "TICKET_CREATED",
        description: `Chamado “${ticket.name}” criado.`,
        newValues: this.auditValues(ticket),
      });
      await dispatchNotifications(tx, [ticketNotifications.assigned(ticket.assignedToId, ticket)], actorId);
      return withDuration(ticket);
    });
  }

  async list(query: ListTicketsQuery) {
    const where = buildWhere(query);
    const orderBy = ticketOrderBy(query);
    const [total, items] = await Promise.all([
      prisma.ticket.count({ where }),
      prisma.ticket.findMany({
        where,
        orderBy: [orderBy, { id: "asc" }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: ticketInclude,
      }),
    ]);
    return {
      items: items.map(withDuration),
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / query.pageSize),
    };
  }

  async stats(query: Partial<ListTicketsQuery> = {}) {
    const where = buildWhere(query);
    const [total, byStatus, byProvider, byCompany, byReason] =
      await Promise.all([
        prisma.ticket.count({ where }),
        prisma.ticket.groupBy({
          by: ["status"],
          where,
          _count: { _all: true },
        }),
        prisma.ticket.groupBy({
          by: ["providerId"],
          where,
          _count: { _all: true },
        }),
        prisma.ticket.groupBy({
          by: ["companyId"],
          where,
          _count: { _all: true },
        }),
        prisma.ticket.groupBy({
          by: ["reasonId"],
          where,
          _count: { _all: true },
        }),
      ]);
    const statusCounts = { OPEN: 0, IN_PROGRESS: 0, CLOSED: 0 };
    for (const row of byStatus) statusCounts[row.status] = row._count._all;
    const [providers, companies, reasons] = await Promise.all([
      prisma.provider.findMany({
        where: { id: { in: byProvider.map((row) => row.providerId) } },
        select: { id: true, name: true },
      }),
      prisma.company.findMany({
        where: { id: { in: byCompany.map((row) => row.companyId) } },
        select: { id: true, tradeName: true },
      }),
      prisma.ticketReason.findMany({
        where: { id: { in: byReason.map((row) => row.reasonId) } },
        select: { id: true, name: true },
      }),
    ]);
    const providerNames = new Map(
      providers.map((item) => [item.id, item.name]),
    );
    const companyNames = new Map(
      companies.map((item) => [item.id, item.tradeName]),
    );
    const reasonNames = new Map(reasons.map((item) => [item.id, item.name]));
    const sortGroups = <T extends { id: string; name: string; count: number }>(
      groups: T[],
    ) =>
      groups.sort(
        (a, b) =>
          b.count - a.count ||
          a.name.localeCompare(b.name) ||
          a.id.localeCompare(b.id),
      );
    return {
      total,
      byStatus: statusCounts,
      byProvider: sortGroups(
        byProvider.map((row) => ({
          id: row.providerId,
          name: providerNames.get(row.providerId) ?? "Provedor removido",
          count: row._count._all,
        })),
      ),
      byCompany: sortGroups(
        byCompany.map((row) => ({
          id: row.companyId,
          name: companyNames.get(row.companyId) ?? "Cliente removido",
          count: row._count._all,
        })),
      ),
      byReason: sortGroups(
        byReason.map((row) => ({
          id: row.reasonId,
          name: reasonNames.get(row.reasonId) ?? "Motivo removido",
          count: row._count._all,
        })),
      ),
    };
  }

  async findById(id: string) {
    const ticket = await prisma.ticket.findFirst({
      where: { id, deletedAt: null },
      include: ticketInclude,
    });
    if (!ticket) notFound("Chamado não encontrado.", "TICKET_NOT_FOUND");
    return withDuration(ticket);
  }

  async update(id: string, input: UpdateTicketInput, actorId: string) {
    return prisma.$transaction(async (tx) => {
      const current = await tx.ticket.findFirst({
        where: { id, deletedAt: null },
        include: ticketInclude,
      });
      if (!current) notFound("Chamado não encontrado.", "TICKET_NOT_FOUND");
      const actor = await this.requireActiveUser(
        tx,
        actorId,
        "Usuário autenticado não encontrado.",
      );
      const next = { ...current, ...input };
      // Trocar unidade ou provedor passa pela mesma regra da criação. Edições
      // que não mexem nesses campos preservam o provedor histórico do chamado.
      const unitChanged = input.unitId !== undefined && (input.unitId ?? null) !== current.unitId;
      const providerChanged = input.providerId !== undefined && input.providerId !== current.providerId;
      if (unitChanged || providerChanged) {
        next.providerId = await this.resolveTicketProvider(
          tx,
          next.unitId,
          input.providerId !== undefined && (providerChanged || !unitChanged) ? input.providerId : undefined,
        );
        input = { ...input, providerId: next.providerId };
      }
      await this.validateRelations(tx, {
        companyId: next.companyId,
        unitId: next.unitId,
        providerId: next.providerId,
        reasonId: next.reasonId,
        assignedToId: next.assignedToId,
        allowInactiveReasonId: current.reasonId,
        // Responsável antigo hoje inativo pode permanecer; só não recebe atribuição nova.
        allowInactiveAssigneeId: current.assignedToId ?? undefined,
      });

      const openedAt = input.openedAt
        ? new Date(input.openedAt)
        : current.openedAt;
      const closedAt =
        input.closedAt === undefined
          ? current.closedAt
          : input.closedAt
            ? new Date(input.closedAt)
            : null;
      if (
        (current.status === "CLOSED") !== Boolean(closedAt) ||
        (closedAt && closedAt < openedAt)
      ) {
        throw new ApiError(
          "As datas devem corresponder ao status atual e a conclusão não pode anteceder a abertura.",
          422,
          "TICKET_DATES_INVALID",
        );
      }

      const { closedAt: _closedAtInput, ...editableFields } = input;
      const closedAtChanged = input.closedAt !== undefined;
      const data = {
        ...editableFields,
        openedAt,
        ...(closedAtChanged ? { closedAt } : {}),
      };
      const result = await tx.ticket.updateMany({
        where: { id, deletedAt: null, status: current.status },
        data,
      });
      if (result.count !== 1) {
        throw new ApiError(
          "O chamado foi alterado por outra operação. Atualize os dados e tente novamente.",
          409,
          "TICKET_UPDATE_CONFLICT",
        );
      }
      const updated = await tx.ticket.findFirst({
        where: { id, deletedAt: null },
        include: ticketInclude,
      });
      if (!updated) notFound("Chamado não encontrado.", "TICKET_NOT_FOUND");
      await this.logEvent(tx, {
        ticketId: id,
        actorId,
        actorName: actorDisplay(actor),
        eventType: "TICKET_UPDATED",
        description: "Dados do chamado atualizados.",
        previousValues: {
          ...this.auditValues(current),
          ...(closedAtChanged ? { closedAt: dateIso(current.closedAt) } : {}),
        },
        newValues: {
          ...this.auditValues(updated),
          ...(closedAtChanged ? { closedAt: dateIso(updated.closedAt) } : {}),
        },
      });
      if (current.assignedToId !== updated.assignedToId) {
        await dispatchNotifications(
          tx,
          [
            ticketNotifications.assigned(updated.assignedToId, updated),
            ticketNotifications.unassigned(current.assignedToId, updated),
          ],
          actorId,
        );
      }
      return withDuration(updated);
    });
  }

  async changeStatus(id: string, input: TicketStatusInput, actorId: string) {
    return prisma.$transaction(async (tx) => {
      const current = await tx.ticket.findFirst({
        where: { id, deletedAt: null },
        include: ticketInclude,
      });
      if (!current) notFound("Chamado não encontrado.", "TICKET_NOT_FOUND");
      const actor = await this.requireActiveUser(
        tx,
        actorId,
        "Usuário autenticado não encontrado.",
      );
      return withDuration(await this.applyStatusChange(tx, current, actor, input));
    });
  }

  /**
   * Registro de atualização operacional (status e/ou descrição).
   * - Com novo status: mesma transição de /start, /close e /reopen (regra,
   *   permissão da transição, evento e notificações de status); a descrição
   *   fica no próprio evento da transição — um registro por atualização.
   * - Só descrição (ou status igual ao atual + descrição): evento
   *   TICKET_NOTE_ADDED, sem alterar status e sem notificações.
   * Idempotente por `requestId`: com a linha do chamado travada, um envio
   * repetido devolve o estado atual sem gravar de novo.
   */
  async registerUpdate(id: string, input: TicketUpdateInput, actorId: string, permissionCodes: ReadonlySet<string>) {
    return prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM tickets WHERE id = ${id}::uuid FOR UPDATE`;
      const current = await tx.ticket.findFirst({
        where: { id, deletedAt: null },
        include: ticketInclude,
      });
      if (!current) notFound("Chamado não encontrado.", "TICKET_NOT_FOUND");
      if (input.requestId) {
        const replay = await tx.ticketEvent.findFirst({
          where: { ticketId: id, newValues: { path: ["requestId"], equals: input.requestId } },
          select: { id: true },
        });
        if (replay) return { ticket: withDuration(current), replayed: true };
      }
      const actor = await this.requireActiveUser(tx, actorId, "Usuário autenticado não encontrado.");
      const description = input.description ?? null;
      const statusChange = Boolean(input.status && input.status !== current.status);
      const tracking: Record<string, string> = input.requestId ? { requestId: input.requestId } : {};

      if (statusChange) {
        const required =
          input.status === "IN_PROGRESS"
            ? PERMISSIONS.TICKETS_CHANGE_STATUS
            : input.status === "CLOSED"
              ? PERMISSIONS.TICKETS_CLOSE
              : PERMISSIONS.TICKETS_REOPEN;
        if (!permissionCodes.has(required)) {
          throw new ApiError("Você não tem permissão para esta mudança de status.", 403, "TICKET_STATUS_FORBIDDEN");
        }
        const updated = await this.applyStatusChange(
          tx,
          current,
          actor,
          { status: input.status!, reason: description, closedAt: input.closedAt },
          tracking,
        );
        return { ticket: withDuration(updated), replayed: false };
      }

      if (!description) {
        throw new ApiError(
          "O chamado já está neste status. Informe uma descrição ou outro status.",
          422,
          "TICKET_UPDATE_EMPTY",
        );
      }
      if (input.closedAt) {
        throw new ApiError("A data de conclusão só vale para a conclusão do chamado.", 422, "TICKET_DATES_INVALID");
      }
      // Quem trabalha o chamado (edita ou muda status) registra o andamento.
      if (!permissionCodes.has(PERMISSIONS.TICKETS_UPDATE) && !permissionCodes.has(PERMISSIONS.TICKETS_CHANGE_STATUS)) {
        throw new ApiError("Você não tem permissão para registrar atualizações neste chamado.", 403, "TICKET_UPDATE_FORBIDDEN");
      }
      await this.logEvent(tx, {
        ticketId: id,
        actorId: actor.id,
        actorName: actorDisplay(actor),
        eventType: "TICKET_NOTE_ADDED",
        description: "Atualização operacional registrada.",
        newValues: { status: current.status, ...tracking },
        reason: description,
      });
      return { ticket: withDuration(current), replayed: false };
    });
  }

  /**
   * Transição de status dentro de uma transação: regra de transição, datas,
   * concorrência (updateMany condicionado ao status lido), evento e
   * notificações de status. Usada por /start, /close, /reopen e pelo registro
   * de atualização — um único caminho para a mesma regra.
   */
  private async applyStatusChange(
    tx: Prisma.TransactionClient,
    current: NonNullable<Awaited<ReturnType<typeof prisma.ticket.findFirst<{ include: typeof ticketInclude }>>>>,
    actor: { id: string; name: string | null; email: string },
    input: TicketStatusInput,
    extraNewValues: Record<string, string> = {},
  ) {
    const id = current.id;
    const actorId = actor.id;
    assertTicketTransition(current.status as TicketStatus, input.status);
    const closedAt =
      input.status === "CLOSED"
        ? input.closedAt
          ? new Date(input.closedAt)
          : new Date()
        : null;
    if (closedAt && closedAt < current.openedAt) {
      throw new ApiError(
        "A conclusão não pode anteceder a abertura.",
        422,
        "TICKET_DATES_INVALID",
      );
    }
    const changed = await tx.ticket.updateMany({
      where: { id, status: current.status, deletedAt: null },
      data: { status: input.status, closedAt },
    });
    if (changed.count !== 1) {
      throw new ApiError(
        "O status do chamado foi alterado por outra operação. Atualize os dados e tente novamente.",
        409,
        "TICKET_STATUS_CONFLICT",
      );
    }
    const updated = await tx.ticket.findFirst({
      where: { id, deletedAt: null },
      include: ticketInclude,
    });
    if (!updated) notFound("Chamado não encontrado.", "TICKET_NOT_FOUND");
    const eventType =
      input.status === "CLOSED"
        ? "TICKET_CLOSED"
        : current.status === "CLOSED"
          ? "TICKET_REOPENED"
          : "TICKET_STATUS_CHANGED";
    const label =
      input.status === "OPEN"
        ? "Aberto"
        : input.status === "IN_PROGRESS"
          ? "Em andamento"
          : "Concluído";
    await this.logEvent(tx, {
      ticketId: id,
      actorId,
      actorName: actorDisplay(actor),
      eventType,
      description: `Status alterado de ${current.status} para ${input.status}.`,
      previousValues: {
        status: current.status,
        closedAt: dateIso(current.closedAt),
      },
      newValues: {
        status: updated.status,
        closedAt: dateIso(updated.closedAt),
        label,
        ...extraNewValues,
      },
      reason: input.reason ?? null,
    });
    // Responsável e quem abriu o chamado (exceto quem mudou o status).
    await dispatchNotifications(
      tx,
      [
        ticketNotifications.statusChanged(updated.assignedToId, updated, current.status, updated.status),
        ticketNotifications.statusChanged(updated.createdById, updated, current.status, updated.status),
      ],
      actorId,
    );
    return updated;
  }

  async softDelete(id: string, actorId: string) {
    return prisma.$transaction(async (tx) => {
      const current = await tx.ticket.findFirst({
        where: { id, deletedAt: null },
        include: ticketInclude,
      });
      if (!current) notFound("Chamado não encontrado.", "TICKET_NOT_FOUND");
      const actor = await this.requireActiveUser(
        tx,
        actorId,
        "Usuário autenticado não encontrado.",
      );
      const deletedAt = new Date();
      const deletedByName = actorDisplay(actor);
      const result = await tx.ticket.updateMany({
        where: { id, deletedAt: null },
        data: { deletedAt, deletedById: actor.id, deletedByName },
      });
      if (result.count !== 1) {
        throw new ApiError(
          "O chamado já foi removido por outra operação.",
          409,
          "TICKET_DELETE_CONFLICT",
        );
      }
      await this.logEvent(tx, {
        ticketId: id,
        actorId,
        actorName: deletedByName,
        eventType: "TICKET_DELETED",
        description: `Chamado nº ${current.number} “${current.name}” excluído.`,
        previousValues: this.auditValues(current),
        newValues: {
          ...this.auditValues(current),
          deletedAt: deletedAt.toISOString(),
          deletedById: actor.id,
          deletedByName,
        },
      });
      return {
        id: current.id,
        number: current.number,
        deletedAt,
        deletedById: actor.id,
        deletedByName,
      };
    });
  }

  async events(id: string, page = 1, pageSize = 25) {
    const exists = await prisma.ticket.findFirst({
      // Deleted tickets remain hidden from operational endpoints, but their
      // immutable audit trail remains available to callers with HISTORY access.
      where: { id },
      select: { id: true },
    });
    if (!exists) notFound("Chamado não encontrado.", "TICKET_NOT_FOUND");
    const [total, items] = await Promise.all([
      prisma.ticketEvent.count({ where: { ticketId: id } }),
      prisma.ticketEvent.findMany({
        where: { ticketId: id },
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return {
      items,
      page,
      pageSize,
      total,
      totalPages: total ? Math.ceil(total / pageSize) : 0,
    };
  }

  async export(query: Partial<ListTicketsQuery>, format: "csv" | "xlsx") {
    const tickets = await prisma.ticket.findMany({
      where: buildWhere(query),
      orderBy: [ticketOrderBy(query), { id: "asc" }],
      include: ticketInclude,
    });
    const columns = [
      "Número",
      "Nome",
      "Descrição",
      "Cliente",
      "Unidade",
      "Provedor",
      "Motivo",
      "Status",
      "Data de abertura",
      "Data de conclusão",
      "Duração",
    ];
    const rows = tickets.map((ticket) => [
      ticket.number,
      ticket.name,
      ticket.description,
      ticket.company.tradeName,
      ticket.unit?.name ?? "",
      ticket.provider.name,
      ticket.reason.name,
      ticket.status,
      ticket.openedAt.toISOString(),
      ticket.closedAt?.toISOString() ?? "",
      durationLabel(ticket.openedAt, ticket.closedAt),
    ]);
    if (format === "csv") {
      const content = [columns, ...rows]
        .map((row) => row.map(csvCell).join(","))
        .join("\r\n");
      return {
        buffer: Buffer.from(`\uFEFF${content}`, "utf8"),
        contentType: "text/csv; charset=utf-8",
        extension: "csv",
      };
    }
    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([columns, ...rows]);
    sheet["!cols"] = columns.map((header) => ({
      wch: Math.min(42, Math.max(16, header.length + 4)),
    }));
    XLSX.utils.book_append_sheet(workbook, sheet, "Chamados");
    const buffer = XLSX.write(workbook, {
      bookType: "xlsx",
      type: "buffer",
    }) as Buffer;
    return {
      buffer,
      contentType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      extension: "xlsx",
    };
  }

  async importTemplate(format: "csv" | "xlsx") {
    const columns = [
      "Número",
      "Nome",
      "Descrição",
      "Cliente",
      "Unidade",
      "Provedor",
      "Motivo",
      "Status",
      "Data de abertura",
      "Data de conclusão",
    ];
    if (format === "csv") {
      const content = `${columns.map(csvCell).join(",")}\r\n`;
      return {
        buffer: Buffer.from(`\uFEFF${content}`, "utf8"),
        contentType: "text/csv; charset=utf-8",
        extension: "csv",
      };
    }
    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([columns]);
    sheet["!cols"] = columns.map((header) => ({
      wch: Math.min(42, Math.max(16, header.length + 4)),
    }));
    XLSX.utils.book_append_sheet(workbook, sheet, "Modelo");
    return {
      buffer: XLSX.write(workbook, {
        bookType: "xlsx",
        type: "buffer",
      }) as Buffer,
      contentType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      extension: "xlsx",
    };
  }

  async previewImport(
    buffer: Buffer,
    originalName: string,
    mapping?: ImportMapping,
  ) {
    const parsed = await this.parseImport(buffer, originalName, mapping);
    return {
      headers: parsed.headers,
      mapping: parsed.mapping,
      totalRows: parsed.rows.length,
      validRows: parsed.valid.length,
      invalidRows: new Set(
        parsed.previewRows.filter((row) => !row.valid).map((row) => row.line),
      ).size,
      possibleDuplicates: parsed.duplicates,
      rows: parsed.previewRows,
      issues: parsed.issues,
    };
  }

  async importFile(
    buffer: Buffer,
    originalName: string,
    mapping: ImportMapping | undefined,
    importValidRowsOnly: boolean,
    actorId: string,
  ) {
    const parsed = await this.parseImport(buffer, originalName, mapping);
    const invalidLines = new Set(parsed.issues.map((issue) => issue.line));
    if (parsed.duplicates > 0) {
      throw new ApiError(
        "A prévia identificou possíveis duplicidades. Resolva-as antes de importar.",
        409,
        "TICKET_IMPORT_DUPLICATES_FOUND",
        parsed.previewRows
          .filter((row) => row.possibleDuplicate)
          .map((row) => ({
            field: "duplicate",
            message: `Linha ${row.line}: possível duplicidade.`,
          })),
      );
    }
    if (parsed.issues.length && !importValidRowsOnly) {
      throw new ApiError(
        "A importação contém linhas inválidas. Revise os erros ou confirme explicitamente apenas as linhas válidas.",
        422,
        "TICKET_IMPORT_REQUIRES_CONFIRMATION",
        parsed.issues as never,
      );
    }
    if (!parsed.valid.length)
      throw new ApiError(
        "Nenhuma linha válida para importar.",
        422,
        "TICKET_IMPORT_NO_VALID_ROWS",
      );
    const actor = await this.requireActiveUser(
      prisma,
      actorId,
      "Usuário autenticado não encontrado.",
    );
    await prisma.$transaction(
      async (tx) => {
        for (const row of parsed.valid) {
          const ticketId = randomUUID();
          let ticket = await tx.ticket.create({
            data: {
              id: ticketId,
              name: row.values.name ?? "Chamado",
              description: row.values.description,
              companyId: row.values.companyId,
              unitId: row.values.unitId,
              providerId: row.values.providerId,
              reasonId: row.values.reasonId,
              status: row.values.status,
              openedAt: row.values.openedAt,
              closedAt: row.values.closedAt,
              createdById: actor.id,
              creatorName: actorDisplay(actor),
            },
            include: ticketInclude,
          });
          if (!row.values.name) {
            ticket = await tx.ticket.update({
              where: { id: ticket.id },
              data: { name: generatedTicketName(ticket) },
              include: ticketInclude,
            });
          }
          await this.logEvent(tx, {
            ticketId,
            actorId,
            actorName: actorDisplay(actor),
            eventType: "TICKET_IMPORTED",
            description: `Chamado “${ticket.name}” importado da linha ${row.line}.`,
            newValues: this.auditValues(ticket),
          });
        }
      },
      { timeout: 60000, maxWait: 10000 },
    );
    const skipped = parsed.rows.length - parsed.valid.length;
    return {
      imported: parsed.valid.length,
      ignored: skipped,
      invalid: invalidLines.size,
      possibleDuplicates: parsed.duplicates,
      issues: parsed.issues,
    };
  }

  private async parseImport(
    buffer: Buffer,
    originalName: string,
    requestedMapping?: ImportMapping,
  ) {
    if (buffer.length > MAX_IMPORT_BYTES)
      throw new ApiError(
        "O arquivo excede o limite de 5 MB.",
        413,
        "TICKET_IMPORT_FILE_TOO_LARGE",
      );
    const extension = originalName.toLowerCase().split(".").pop();
    if (extension !== "csv" && extension !== "xlsx")
      throw new ApiError(
        "Envie um arquivo .csv ou .xlsx.",
        415,
        "TICKET_IMPORT_FORMAT_UNSUPPORTED",
      );
    if (
      extension === "xlsx" &&
      (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b)
    )
      throw new ApiError(
        "O conteúdo não corresponde a um arquivo XLSX válido.",
        415,
        "TICKET_IMPORT_FORMAT_UNSUPPORTED",
      );
    if (extension === "csv" && (buffer.includes(0) || !isUtf8Text(buffer)))
      throw new ApiError(
        "O conteúdo não corresponde a um arquivo CSV válido.",
        415,
        "TICKET_IMPORT_FORMAT_UNSUPPORTED",
      );
    const { headers, rows } =
      extension === "csv"
        ? this.parseCsv(buffer)
        : await this.parseXlsx(buffer);
    if (rows.length > MAX_IMPORT_ROWS)
      throw new ApiError(
        `O arquivo pode conter no máximo ${MAX_IMPORT_ROWS} linhas de dados.`,
        413,
        "TICKET_IMPORT_TOO_MANY_ROWS",
      );
    const mapping = this.resolveMapping(headers, requestedMapping);
    const issues: ImportIssue[] = [];
    const mappedRows: {
      line: number;
      value: Record<string, unknown>;
      errors: ImportIssue[];
    }[] = [];
    for (const row of rows) {
      const value: Record<string, unknown> = {};
      const rowErrors: ImportIssue[] = [];
      for (const field of importFields) {
        const header = mapping[field];
        value[field] = header
          ? cellValue(row.values[headers.indexOf(header)])
          : null;
        if (
          value[field] &&
          typeof value[field] === "object" &&
          (value[field] as { unsupportedFormula?: boolean }).unsupportedFormula
        ) {
          rowErrors.push({
            line: row.line,
            field,
            message:
              "Células com fórmulas não são aceitas; substitua-as por valores.",
          });
          value[field] = null;
        }
      }
      mappedRows.push({ line: row.line, value, errors: rowErrors });
    }

    const companyNames = [
      ...new Set(
        mappedRows
          .map((row) => String(row.value.company ?? "").trim())
          .filter(Boolean),
      ),
    ];
    const providerNames = [
      ...new Set(
        mappedRows
          .map((row) => String(row.value.provider ?? "").trim())
          .filter(Boolean),
      ),
    ];
    const reasonNames = [
      ...new Set(
        mappedRows
          .map((row) => String(row.value.reason ?? "").trim())
          .filter(Boolean),
      ),
    ];
    const unitNames = [
      ...new Set(
        mappedRows
          .map((row) => String(row.value.unit ?? "").trim())
          .filter(Boolean),
      ),
    ];
    const [companies, providers, reasons, units] = await Promise.all([
      prisma.company.findMany({
        where: { tradeName: { in: companyNames, mode: "insensitive" } },
        select: { id: true, tradeName: true, status: true },
      }),
      prisma.provider.findMany({
        where: { name: { in: providerNames, mode: "insensitive" } },
        select: { id: true, name: true, status: true },
      }),
      prisma.ticketReason.findMany({
        where: { name: { in: reasonNames, mode: "insensitive" } },
        select: { id: true, name: true, isActive: true },
      }),
      prisma.unit.findMany({
        where: { name: { in: unitNames, mode: "insensitive" } },
        select: { id: true, name: true, companyId: true, status: true },
      }),
    ]);
    const byName = <
      T extends { id: string; name?: string; tradeName?: string },
    >(
      items: T[],
      key: string,
    ) =>
      items.filter(
        (item) =>
          normalizeHeader(item.name ?? item.tradeName) === normalizeHeader(key),
      );
    const valid: { line: number; values: ImportValue }[] = [];
    const previewRows: {
      line: number;
      values: Record<string, string | null>;
      valid: boolean;
      possibleDuplicate: boolean;
      errors: ImportIssue[];
    }[] = [];
    const validKeys = new Set<string>();
    const existing = await prisma.ticket.findMany({
      where: {
        deletedAt: null,
        name: {
          in: mappedRows
            .map((row) => String(row.value.name ?? "").trim())
            .filter(Boolean),
          mode: "insensitive",
        },
      },
      select: { name: true, companyId: true, providerId: true },
    });
    let possibleDuplicates = 0;

    for (const row of mappedRows) {
      const lineErrors: ImportIssue[] = [...row.errors];
      const value = row.value;
      const rawName = String(value.name ?? "").trim();
      const name = rawName || null;
      const rawDescription = String(value.description ?? "").trim();
      const description = rawDescription || null;
      const companyName = String(value.company ?? "").trim();
      const providerName = String(value.provider ?? "").trim();
      const reasonName = String(value.reason ?? "").trim();
      const companyMatches = byName(companies, companyName);
      const providerMatches = byName(providers, providerName);
      const reasonMatches = byName(reasons, reasonName);
      if (!companyName || companyMatches.length !== 1)
        lineErrors.push({
          line: row.line,
          field: "company",
          message: !companyName
            ? "O cliente é obrigatório."
            : companyMatches.length > 1
              ? "Há mais de um cliente com esse nome; use nome único."
              : "Cliente não encontrado.",
        });
      if (!providerName || providerMatches.length !== 1)
        lineErrors.push({
          line: row.line,
          field: "provider",
          message: !providerName
            ? "O provedor é obrigatório."
            : providerMatches.length > 1
              ? "Há mais de um provedor com esse nome; use nome único."
              : "Provedor não encontrado.",
        });
      if (
        !reasonName ||
        reasonMatches.length !== 1 ||
        !reasonMatches[0]?.isActive
      )
        lineErrors.push({
          line: row.line,
          field: "reason",
          message: !reasonName
            ? "O motivo é obrigatório."
            : reasonMatches.length > 1
              ? "Há mais de um motivo com esse nome."
              : "Motivo ativo não encontrado.",
        });
      let unitId: string | null = null;
      const unitName = String(value.unit ?? "").trim();
      if (unitName) {
        const unitMatches = byName(units, unitName);
        if (unitMatches.length !== 1)
          lineErrors.push({
            line: row.line,
            field: "unit",
            message:
              unitMatches.length > 1
                ? "Há mais de uma unidade com esse nome; use nome único."
                : "Unidade não encontrada.",
          });
        else if (
          companyMatches.length === 1 &&
          unitMatches[0]!.companyId !== companyMatches[0]!.id
        )
          lineErrors.push({
            line: row.line,
            field: "unit",
            message: "A unidade não pertence ao cliente informado.",
          });
        else unitId = unitMatches[0]?.id ?? null;
      }
      const status = statusValue(value.status);
      if (!status)
        lineErrors.push({
          line: row.line,
          field: "status",
          message:
            "Status inválido. Use OPEN/ABERTO, IN_PROGRESS/EM ANDAMENTO ou CLOSED/CONCLUÍDO.",
        });
      const openedAtValue = String(value.openedAt ?? "").trim();
      const closedAtValue = String(value.closedAt ?? "").trim();
      const parsedOpenedAt = parseImportDate(value.openedAt);
      const openedAt = parsedOpenedAt ?? new Date();
      const parsedClosedAt = parseImportDate(value.closedAt);
      let closedAt = parsedClosedAt;
      if (openedAtValue && !parsedOpenedAt)
        lineErrors.push({
          line: row.line,
          field: "openedAt",
          message:
            "Data de abertura inválida. Aceitos ISO datetime, AAAA-MM-DD e DD/MM/AAAA.",
        });
      if (closedAtValue && !parsedClosedAt)
        lineErrors.push({
          line: row.line,
          field: "closedAt",
          message:
            "Data de conclusão inválida. Aceitos ISO datetime, AAAA-MM-DD e DD/MM/AAAA.",
        });
      if (status === "CLOSED" && !closedAt) closedAt = new Date();
      if (status !== "CLOSED" && closedAt)
        lineErrors.push({
          line: row.line,
          field: "closedAt",
          message:
            "A data de conclusão deve ficar vazia enquanto o chamado não estiver fechado.",
        });
      if (openedAt && closedAt && closedAt < openedAt)
        lineErrors.push({
          line: row.line,
          field: "closedAt",
          message: "A conclusão não pode anteceder a abertura.",
        });
      if (closedAt && closedAt > new Date())
        lineErrors.push({
          line: row.line,
          field: "closedAt",
          message: "A conclusão não pode estar no futuro.",
        });
      if (name && name.length > 255)
        lineErrors.push({
          line: row.line,
          field: "name",
          message: "O nome excede 255 caracteres.",
        });
      if (description && description.length > 10000)
        lineErrors.push({
          line: row.line,
          field: "description",
          message: "A descrição excede 10.000 caracteres.",
        });
      const company = companyMatches.length === 1 ? companyMatches[0] : null;
      const provider = providerMatches.length === 1 ? providerMatches[0] : null;
      const reason = reasonMatches.length === 1 ? reasonMatches[0] : null;
      const duplicateKey = `${normalizeHeader(name ?? "")}|${company?.id ?? companyName}|${provider?.id ?? providerName}`;
      const possibleDuplicate = Boolean(
        (name &&
          existing.some(
            (item) =>
              normalizeHeader(item.name) === normalizeHeader(name) &&
              item.companyId === company?.id &&
              item.providerId === provider?.id,
          )) ||
        validKeys.has(duplicateKey),
      );
      if (possibleDuplicate) possibleDuplicates += 1;
      if (
        !lineErrors.length &&
        company &&
        provider &&
        reason &&
        status &&
        openedAt
      ) {
        valid.push({
          line: row.line,
          values: {
            name,
            description,
            companyId: company.id,
            unitId,
            providerId: provider.id,
            reasonId: reason.id,
            status,
            openedAt,
            closedAt,
          },
        });
        if (name) validKeys.add(duplicateKey);
      }
      issues.push(...lineErrors);
      previewRows.push({
        line: row.line,
        values: {
          name,
          description,
          company: companyName || null,
          unit: unitName || null,
          provider: providerName || null,
          reason: reasonName || null,
          status: String(value.status ?? "") || null,
          openedAt: openedAt.toISOString(),
          closedAt: closedAt?.toISOString() ?? null,
        },
        valid: lineErrors.length === 0,
        possibleDuplicate,
        errors: lineErrors,
      });
    }
    return {
      headers,
      mapping,
      rows,
      valid,
      issues,
      duplicates: possibleDuplicates,
      previewRows,
    };
  }

  private parseCsv(buffer: Buffer) {
    let data: string[][];
    try {
      data = parseCsv(buffer, {
        bom: true,
        skip_empty_lines: true,
        relax_column_count: false,
        trim: true,
      }) as string[][];
    } catch {
      throw new ApiError(
        "O CSV não pôde ser lido. Verifique delimitadores e aspas.",
        422,
        "TICKET_IMPORT_CSV_INVALID",
      );
    }
    if (data.length < 2)
      throw new ApiError(
        "O arquivo não contém linhas de dados.",
        422,
        "TICKET_IMPORT_EMPTY",
      );
    const headers = data[0]!.map((value) => String(value ?? "").trim());
    return {
      headers,
      rows: data.slice(1).map((values, index) => ({
        line: index + 2,
        values: values.map(cellValue),
      })),
    };
  }

  private async parseXlsx(buffer: Buffer) {
    try {
      const workbook = XLSX.read(buffer, {
        type: "buffer",
        cellDates: true,
        cellFormula: true,
        dense: false,
        sheetRows: MAX_IMPORT_ROWS + 2,
      });
      const sheetName = workbook.SheetNames[0];
      const sheet = sheetName ? workbook.Sheets[sheetName] : undefined;
      if (!sheet) throw new Error("empty");
      const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
        header: 1,
        raw: true,
        defval: null,
        blankrows: false,
        range: 0,
      });
      if (matrix.length < 2) throw new Error("empty");
      const headers = (matrix[0] ?? []).map((value) =>
        String(value ?? "").trim(),
      );
      const rows: ImportRow[] = matrix
        .slice(1)
        .map((cells, index) => ({
          line: index + 2,
          values: headers.map((_, column) => {
            const cell =
              sheet[XLSX.utils.encode_cell({ r: index + 1, c: column })];
            return cell?.f
              ? { unsupportedFormula: true }
              : cellValue(cells[column]);
          }),
        }))
        .filter((row) =>
          row.values.some((value) => String(value ?? "").trim() !== ""),
        );
      if (sheet["!ref"]) {
        const range = XLSX.utils.decode_range(sheet["!ref"]);
        if (range.e.r + 1 > MAX_IMPORT_ROWS + 1)
          throw new ApiError(
            `O arquivo pode conter no máximo ${MAX_IMPORT_ROWS} linhas de dados.`,
            413,
            "TICKET_IMPORT_TOO_MANY_ROWS",
          );
      }
      if (!rows.length) throw new Error("empty");
      return { headers, rows };
    } catch {
      throw new ApiError(
        "O XLSX não pôde ser lido ou não contém uma planilha com cabeçalhos e dados.",
        422,
        "TICKET_IMPORT_XLSX_INVALID",
      );
    }
  }

  private resolveMapping(headers: string[], requested?: ImportMapping) {
    const mapping = {} as Record<ImportField, string | undefined>;
    for (const field of importFields) {
      const requestedHeader = requested?.[field];
      if (requestedHeader && headers.includes(requestedHeader))
        mapping[field] = requestedHeader;
      else
        mapping[field] = headers.find((header) =>
          headerAliases[field].includes(normalizeHeader(header)),
        );
    }
    return mapping;
  }

  /**
   * Provedor do chamado a partir da unidade: o da conectividade ATIVA da
   * unidade (no máximo uma por unidade). Não confia no valor enviado:
   * - unidade com provedor: usa esse; um providerId diferente é recusado;
   * - unidade sem provedor, ou sem unidade: exige o provedor informado.
   */
  private async resolveTicketProvider(db: Db, unitId: string | null | undefined, providerId: string | undefined) {
    if (unitId) {
      const connectivity = await db.unitConnectivity.findFirst({
        where: { unitId, status: "ACTIVE", providerId: { not: null } },
        select: { providerId: true },
      });
      if (connectivity?.providerId) {
        if (providerId && providerId !== connectivity.providerId) {
          throw new ApiError(
            "O provedor informado não é o provedor vinculado à unidade selecionada.",
            422,
            "TICKET_PROVIDER_UNIT_MISMATCH",
          );
        }
        return connectivity.providerId;
      }
    }
    if (!providerId) {
      throw new ApiError(
        unitId
          ? "A unidade selecionada não tem provedor vinculado. Selecione o provedor do chamado."
          : "Selecione o provedor do chamado.",
        422,
        "TICKET_PROVIDER_REQUIRED",
      );
    }
    return providerId;
  }

  private async validateRelations(
    db: Db,
    input: {
      companyId: string;
      unitId?: string | null;
      providerId: string;
      reasonId: string;
      assignedToId?: string | null;
      allowInactiveReasonId?: string;
      allowInactiveAssigneeId?: string;
    },
  ) {
    const [company, provider, reason, unit, assignee] = await Promise.all([
      db.company.findUnique({
        where: { id: input.companyId },
        select: { id: true, status: true },
      }),
      db.provider.findUnique({
        where: { id: input.providerId },
        select: { id: true, status: true },
      }),
      db.ticketReason.findUnique({
        where: { id: input.reasonId },
        select: { id: true, isActive: true },
      }),
      input.unitId
        ? db.unit.findUnique({
            where: { id: input.unitId },
            select: { id: true, companyId: true, status: true },
          })
        : Promise.resolve(null),
      input.assignedToId
        ? db.user.findUnique({
            where: { id: input.assignedToId },
            select: { id: true, status: true, accessProfile: { select: { status: true } } },
          })
        : Promise.resolve(null),
    ]);
    if (!company)
      notFound("Cliente não encontrado.", "TICKET_COMPANY_NOT_FOUND");
    if (!provider)
      notFound("Provedor não encontrado.", "TICKET_PROVIDER_NOT_FOUND");
    if (
      !reason ||
      (!reason.isActive && input.reasonId !== input.allowInactiveReasonId)
    )
      notFound("Motivo ativo não encontrado.", "TICKET_REASON_NOT_FOUND");
    if (input.unitId && !unit)
      notFound("Unidade não encontrada.", "TICKET_UNIT_NOT_FOUND");
    if (unit && unit.companyId !== company.id)
      throw new ApiError(
        "A unidade selecionada não pertence ao cliente informado.",
        422,
        "TICKET_UNIT_COMPANY_MISMATCH",
      );
    if (
      input.assignedToId &&
      input.assignedToId !== input.allowInactiveAssigneeId &&
      (!assignee || assignee.status !== "ACTIVE" || assignee.accessProfile.status !== "ACTIVE")
    )
      notFound(
        "Responsável ativo não encontrado.",
        "TICKET_ASSIGNEE_NOT_FOUND",
      );
  }

  private async requireActiveUser(db: Db, id: string, message: string) {
    const actor = await db.user.findFirst({
      where: { id, status: "ACTIVE" },
      select: { id: true, name: true, email: true },
    });
    if (!actor) notFound(message, "USER_NOT_FOUND");
    return actor;
  }

  private auditValues(ticket: {
    number: number;
    name: string;
    description: string | null;
    companyId: string;
    unitId: string | null;
    providerId: string;
    reasonId: string;
    status: string;
    openedAt: Date;
    closedAt: Date | null;
    company: { tradeName: string };
    unit: { name: string } | null;
    provider: { name: string };
    reason: { name: string };
    assignedTo: { name: string | null; email: string } | null;
  }) {
    return {
      number: ticket.number,
      name: ticket.name,
      description: ticket.description,
      companyId: ticket.companyId,
      companyName: ticket.company.tradeName,
      unitId: ticket.unitId,
      unitName: ticket.unit?.name ?? null,
      providerId: ticket.providerId,
      providerName: ticket.provider.name,
      reasonId: ticket.reasonId,
      reasonName: ticket.reason.name,
      assignedToName:
        ticket.assignedTo?.name || ticket.assignedTo?.email || null,
      status: ticket.status,
      openedAt: ticket.openedAt.toISOString(),
      closedAt: dateIso(ticket.closedAt),
    };
  }

  private logEvent(
    db: Db,
    input: {
      ticketId: string;
      actorId: string;
      actorName: string;
      eventType: string;
      description: string;
      previousValues?: Prisma.InputJsonValue;
      newValues?: Prisma.InputJsonValue;
      reason?: string | null;
    },
  ) {
    return db.ticketEvent.create({
      data: {
        ticketId: input.ticketId,
        actorUserId: input.actorId,
        actorName: input.actorName,
        eventType: input.eventType,
        description: input.description.slice(0, 500),
        previousValues: input.previousValues,
        newValues: input.newValues,
        reason: input.reason ?? null,
      },
    });
  }
}
