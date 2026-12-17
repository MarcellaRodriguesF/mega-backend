import type { Prisma } from "../../generated/prisma/client.js";

/**
 * Regras da Central de Atividades (Entrega 2).
 *
 * Tudo aqui é derivado de regras já existentes:
 * - prazo: mesma lógica da implantação (`implementation-deadline.ts`), aplicada
 *   à data planejada de conclusão da atividade, no fuso de São Paulo;
 * - bloqueio: dependências relacionais só liberam a atividade quando todas as
 *   predecessoras estão concluídas;
 * - execução: a implantação precisa ter sido recebida (WAITING_* bloqueia) e não
 *   pode estar encerrada (mesma guarda da importação de cronograma).
 *
 * Nenhum estado novo é criado: a "situação do prazo" é calculada, não gravada.
 */

export const ACTIVITY_ASSIGNEE_VIEWS = ["ALL", "MINE"] as const;
export type ActivityAssigneeView = (typeof ACTIVITY_ASSIGNEE_VIEWS)[number];

export const ACTIVITY_SITUATIONS = ["OVERDUE", "TODAY", "UPCOMING", "BLOCKED"] as const;
export type ActivitySituation = (typeof ACTIVITY_SITUATIONS)[number];

export type ActivityDeadlineStatus =
  | "COMPLETED"
  | "OVERDUE"
  | "DUE_TODAY"
  | "ON_TIME"
  | "NO_DATES"
  | "AWAITING_HANDOFF"
  | "IMPLEMENTATION_CLOSED";

type WorkStatus = "NOT_STARTED" | "IN_PROGRESS" | "COMPLETED";

export interface ExecutionContext {
  status: WorkStatus | string;
  implementation: { status: string } | null;
  pendingPredecessors: { name: string }[];
}

export interface ExecutionBlock {
  code: string;
  message: string;
  httpStatus: number;
}

const DAY_MS = 86_400_000;

export function isAwaitingHandoff(implementationStatus: string | undefined) {
  return implementationStatus === "WAITING_ASSIGNMENT" || implementationStatus === "WAITING_RECEIPT";
}

export function isImplementationClosed(implementationStatus: string | undefined) {
  return implementationStatus === "CANCELLED" || implementationStatus === "COMPLETED";
}

/** Situação do prazo da atividade, pela data planejada de conclusão. */
export function resolveActivityDeadline(
  activity: { status: string; plannedEndAt: Date | null; implementation: { status: string } | null },
  today: Date,
): { status: ActivityDeadlineStatus; daysOverdue: number | null } {
  if (activity.status === "COMPLETED") return { status: "COMPLETED", daysOverdue: null };
  const implementationStatus = activity.implementation?.status;
  if (isImplementationClosed(implementationStatus)) return { status: "IMPLEMENTATION_CLOSED", daysOverdue: null };
  if (isAwaitingHandoff(implementationStatus)) return { status: "AWAITING_HANDOFF", daysOverdue: null };
  if (!activity.plannedEndAt) return { status: "NO_DATES", daysOverdue: null };
  const end = activity.plannedEndAt.getTime();
  if (end < today.getTime()) {
    return { status: "OVERDUE", daysOverdue: Math.floor((today.getTime() - end) / DAY_MS) };
  }
  if (end === today.getTime()) return { status: "DUE_TODAY", daysOverdue: null };
  return { status: "ON_TIME", daysOverdue: null };
}

/**
 * Impedimento comum a iniciar e concluir. A ordem segue a precedência das
 * regras: estado da implantação antes das dependências.
 */
export function resolveExecutionBlock(activity: ExecutionContext): ExecutionBlock | null {
  const implementationStatus = activity.implementation?.status;
  if (isAwaitingHandoff(implementationStatus)) {
    return {
      code: "IMPLEMENTATION_RECEIPT_REQUIRED",
      message: "A implantação precisa ser recebida antes da execução operacional.",
      httpStatus: 409,
    };
  }
  if (isImplementationClosed(implementationStatus)) {
    return {
      code: "IMPLEMENTATION_CLOSED",
      message:
        implementationStatus === "CANCELLED"
          ? "A implantação foi cancelada; suas atividades não podem ser iniciadas nem concluídas."
          : "A implantação está encerrada; suas atividades não podem ser iniciadas nem concluídas.",
      httpStatus: 409,
    };
  }
  if (activity.pendingPredecessors.length) {
    return {
      code: "ACTIVITY_DEPENDENCIES_BLOCKED",
      message: `A atividade está bloqueada pelas predecessoras: ${activity.pendingPredecessors.map((item) => item.name).join(", ")}.`,
      httpStatus: 409,
    };
  }
  return null;
}

export function resolveStartBlock(activity: ExecutionContext): ExecutionBlock | null {
  if (activity.status === "COMPLETED") {
    return { code: "ACTIVITY_ALREADY_COMPLETED", message: "A atividade já foi concluída.", httpStatus: 409 };
  }
  if (activity.status === "IN_PROGRESS") {
    return { code: "ACTIVITY_ALREADY_STARTED", message: "A atividade já está em andamento.", httpStatus: 409 };
  }
  return resolveExecutionBlock(activity);
}

export function resolveCompleteBlock(activity: ExecutionContext): ExecutionBlock | null {
  if (activity.status === "COMPLETED") {
    return { code: "ACTIVITY_ALREADY_COMPLETED", message: "A atividade já foi concluída.", httpStatus: 409 };
  }
  return resolveExecutionBlock(activity);
}

// ---------------------------------------------------------------------------
// Filtros no banco
// ---------------------------------------------------------------------------

export interface CentralFilters {
  scope: "all" | "independent" | "linked";
  assignee: ActivityAssigneeView;
  status?: WorkStatus;
  situation?: ActivitySituation;
  companyId?: string;
  unitId?: string;
  implementationId?: string;
  executorId?: string;
  supervisorId?: string;
  from?: string;
  to?: string;
  search?: string;
}

const NOT_COMPLETED: Prisma.ActivityWhereInput = { status: { not: "COMPLETED" } };

/** Atividades cujo prazo é medido: independentes ou de implantação em andamento. */
const OPERATIONAL: Prisma.ActivityWhereInput = {
  OR: [{ implementationId: null }, { implementation: { status: "IN_PROGRESS" } }],
};

const HAS_PENDING_PREDECESSOR: Prisma.ActivityWhereInput = {
  predecessors: { some: { predecessor: { status: { not: "COMPLETED" } } } },
};

function day(isoDate: string) {
  return new Date(`${isoDate}T00:00:00.000Z`);
}

export function situationWhere(situation: ActivitySituation, today: Date): Prisma.ActivityWhereInput {
  switch (situation) {
    case "OVERDUE":
      return { AND: [NOT_COMPLETED, OPERATIONAL, { plannedEndAt: { lt: today } }] };
    case "TODAY":
      return {
        AND: [NOT_COMPLETED, OPERATIONAL, { plannedStartAt: { lte: today } }, { plannedEndAt: { gte: today } }],
      };
    case "UPCOMING":
      return { AND: [NOT_COMPLETED, OPERATIONAL, { plannedStartAt: { gt: today } }] };
    case "BLOCKED":
      return { AND: [NOT_COMPLETED, HAS_PENDING_PREDECESSOR] };
  }
}

/** Filtros que não são "visões rápidas" (implantação, cliente, pessoas, período, busca). */
function baseConditions(filters: CentralFilters): Prisma.ActivityWhereInput[] {
  const and: Prisma.ActivityWhereInput[] = [];
  if (filters.scope === "independent") and.push({ implementationId: null });
  if (filters.scope === "linked") and.push({ implementationId: { not: null } });
  if (filters.implementationId) and.push({ implementationId: filters.implementationId });
  if (filters.companyId) {
    // Atividades criadas dentro de uma implantação sem unidade podem não ter o
    // cliente copiado; o cliente da implantação vale para elas.
    and.push({
      OR: [{ companyId: filters.companyId }, { companyId: null, implementation: { companyId: filters.companyId } }],
    });
  }
  if (filters.unitId) {
    and.push({ OR: [{ unitId: filters.unitId }, { unitId: null, implementation: { unitId: filters.unitId } }] });
  }
  if (filters.executorId) and.push({ assignments: { some: { userId: filters.executorId, role: "EXECUTOR" } } });
  if (filters.supervisorId) and.push({ assignments: { some: { userId: filters.supervisorId, role: "SUPERVISOR" } } });
  // Período: atividades cujo intervalo planejado cruza o intervalo pedido.
  if (filters.from) and.push({ plannedEndAt: { gte: day(filters.from) } });
  if (filters.to) and.push({ plannedStartAt: { lte: day(filters.to) } });
  if (filters.search) {
    and.push({
      OR: [
        { name: { contains: filters.search, mode: "insensitive" } },
        { implementation: { name: { contains: filters.search, mode: "insensitive" } } },
      ],
    });
  }
  return and;
}

type Dimension = "assignee" | "status" | "situation";

function dimensionCondition(
  dimension: Dimension,
  filters: CentralFilters,
  actorId: string,
  today: Date,
): Prisma.ActivityWhereInput | null {
  switch (dimension) {
    case "assignee":
      return filters.assignee === "MINE" ? { assignments: { some: { userId: actorId } } } : null;
    case "status":
      return filters.status ? { status: filters.status } : null;
    case "situation":
      return filters.situation ? situationWhere(filters.situation, today) : null;
  }
}

/**
 * Monta o `where` completo. `omit` remove uma dimensão de visão rápida; é o
 * que permite contar cada opção com os demais filtros aplicados (contagem
 * facetada), de modo que o número exibido ao lado de uma opção é exatamente o
 * total que a listagem devolve quando ela é selecionada.
 */
export function buildCentralWhere(
  filters: CentralFilters,
  actorId: string,
  today: Date,
  omit?: Dimension,
): Prisma.ActivityWhereInput {
  const and = baseConditions(filters);
  for (const dimension of ["assignee", "status", "situation"] as const) {
    if (dimension === omit) continue;
    const condition = dimensionCondition(dimension, filters, actorId, today);
    if (condition) and.push(condition);
  }
  return and.length ? { AND: and } : {};
}

export function withExtra(where: Prisma.ActivityWhereInput, extra: Prisma.ActivityWhereInput): Prisma.ActivityWhereInput {
  return { AND: [where, extra] };
}

/**
 * Ordenação determinística: prazo mais próximo primeiro e o `id` como
 * desempate final, para que a paginação não repita nem perca registros.
 */
export const CENTRAL_ORDER_BY: Prisma.ActivityOrderByWithRelationInput[] = [
  { plannedEndAt: { sort: "asc", nulls: "last" } },
  { plannedStartAt: { sort: "asc", nulls: "last" } },
  { name: "asc" },
  { id: "asc" },
];
