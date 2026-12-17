import type { Prisma } from "../../generated/prisma/client.js";

/**
 * Situação do prazo de uma implantação. Mesma regra do painel gerencial:
 * só se mede atraso de implantação em andamento comparando a previsão
 * operacional ATUAL com a data de hoje (fuso de São Paulo). Não existe
 * classificação de "em risco": o critério segue EM VALIDAÇÃO com a MEGA.
 */
export const IMPLEMENTATION_DEADLINE_FILTERS = ["OVERDUE", "ON_TIME", "NO_FORECAST", "COMPLETED"] as const;
export type ImplementationDeadlineFilter = (typeof IMPLEMENTATION_DEADLINE_FILTERS)[number];

export type ImplementationDeadlineStatus =
  | "OVERDUE"
  | "ON_TIME"
  | "NO_FORECAST"
  | "AWAITING_HANDOFF"
  | "COMPLETED"
  | "CANCELLED";

const OPERATIONAL_TIME_ZONE = "America/Sao_Paulo";

/** Data de hoje no fuso operacional, como meia-noite UTC (formato das colunas DATE). */
export function operationalToday(now: Date = new Date()) {
  const isoDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: OPERATIONAL_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  return new Date(`${isoDate}T00:00:00.000Z`);
}

export function resolveDeadline(
  implementation: { status: string; currentExpectedCompletionAt: Date | null },
  today: Date,
): { status: ImplementationDeadlineStatus; daysOverdue: number | null } {
  switch (implementation.status) {
    case "COMPLETED":
      return { status: "COMPLETED", daysOverdue: null };
    case "CANCELLED":
      return { status: "CANCELLED", daysOverdue: null };
    case "WAITING_ASSIGNMENT":
    case "WAITING_RECEIPT":
      return { status: "AWAITING_HANDOFF", daysOverdue: null };
  }
  const forecast = implementation.currentExpectedCompletionAt;
  if (!forecast) return { status: "NO_FORECAST", daysOverdue: null };
  if (forecast < today) {
    return { status: "OVERDUE", daysOverdue: Math.floor((today.getTime() - forecast.getTime()) / 86_400_000) };
  }
  return { status: "ON_TIME", daysOverdue: null };
}

/** Filtro equivalente a `resolveDeadline`, aplicado no banco. */
export function deadlineWhere(filter: ImplementationDeadlineFilter, today: Date): Prisma.ImplementationWhereInput {
  switch (filter) {
    case "OVERDUE":
      return { status: "IN_PROGRESS", currentExpectedCompletionAt: { lt: today } };
    case "ON_TIME":
      return { status: "IN_PROGRESS", currentExpectedCompletionAt: { gte: today } };
    case "NO_FORECAST":
      return { status: "IN_PROGRESS", currentExpectedCompletionAt: null };
    case "COMPLETED":
      return { status: "COMPLETED" };
  }
}
