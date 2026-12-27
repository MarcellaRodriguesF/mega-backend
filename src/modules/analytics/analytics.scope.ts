import { z } from "zod";

import type { Prisma } from "../../generated/prisma/client.js";
import { operationalToday } from "../implementations/implementation-deadline.js";

/**
 * Recorte comum do Dashboard e dos Relatórios.
 *
 * - "Cliente" e "Empresa" são o mesmo cadastro (Company); "Obra" é a
 *   implantação (decisão de 27/12/2026).
 * - Não existe vínculo usuário–empresa: o acesso é por permissão de módulo.
 *   "Minha visão" é um recorte de conveniência (sou responsável/atribuído),
 *   não uma regra de segurança.
 * - Colunas DATE são comparadas como meia-noite UTC (mesmo formato do banco);
 *   colunas de data e hora usam o fuso operacional de São Paulo (UTC-3).
 */

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use o formato AAAA-MM-DD.")
  .refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)), "Data inválida.");

export const analyticsFiltersShape = {
  companyId: z.uuid().optional(),
  implementationId: z.uuid().optional(),
  responsibleId: z.uuid().optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  view: z.enum(["all", "mine"]).default("all"),
};

export const analyticsFiltersSchema = z
  .object(analyticsFiltersShape)
  .strict()
  .refine((value) => !value.from || !value.to || value.from <= value.to, {
    message: "A data inicial não pode ser posterior à final.",
    path: ["to"],
  });

export type AnalyticsFilters = z.infer<typeof analyticsFiltersSchema>;

export interface Period {
  from: string;
  to: string;
}

const DAY_MS = 86_400_000;
const OFFSET = "-03:00";

export function isoDay(date: Date) {
  return date.toISOString().slice(0, 10);
}

export function addDays(iso: string, days: number) {
  return isoDay(new Date(new Date(`${iso}T00:00:00.000Z`).getTime() + days * DAY_MS));
}

/** Período informado ou, sem datas, os últimos `defaultDays` dias até hoje. */
export function resolvePeriod(filters: { from?: string; to?: string }, defaultDays = 30): Period {
  const today = isoDay(operationalToday());
  const to = filters.to ?? today;
  const from = filters.from ?? addDays(to, -(defaultDays - 1));
  return { from, to };
}

/** Período imediatamente anterior, com a mesma quantidade de dias. */
export function previousPeriod(period: Period): Period {
  const days = Math.round((Date.parse(`${period.to}T00:00:00Z`) - Date.parse(`${period.from}T00:00:00Z`)) / DAY_MS) + 1;
  return { from: addDays(period.from, -days), to: addDays(period.from, -1) };
}

/** Intervalo para colunas de data e hora (fuso operacional). */
export function timestampRange(period: Period) {
  return { gte: new Date(`${period.from}T00:00:00.000${OFFSET}`), lte: new Date(`${period.to}T23:59:59.999${OFFSET}`) };
}

/** Intervalo para colunas DATE. */
export function dateRange(period: Period) {
  return { gte: new Date(`${period.from}T00:00:00.000Z`), lte: new Date(`${period.to}T00:00:00.000Z`) };
}

/** Pessoa do recorte: "Minha visão" usa o próprio usuário; senão, o filtro Responsável. */
function personOf(filters: AnalyticsFilters, actorId: string) {
  return filters.view === "mine" ? actorId : filters.responsibleId;
}

export function implementationScope(filters: AnalyticsFilters, actorId: string): Prisma.ImplementationWhereInput {
  const and: Prisma.ImplementationWhereInput[] = [];
  if (filters.companyId) and.push({ companyId: filters.companyId });
  if (filters.implementationId) and.push({ id: filters.implementationId });
  const person = personOf(filters, actorId);
  if (person) and.push({ responsibleUserId: person });
  return and.length ? { AND: and } : {};
}

/** Mesmo critério de cliente da Central de Atividades (cliente da implantação vale para atividades sem cliente). */
export function activityScope(filters: AnalyticsFilters, actorId: string): Prisma.ActivityWhereInput {
  const and: Prisma.ActivityWhereInput[] = [];
  if (filters.companyId) {
    and.push({ OR: [{ companyId: filters.companyId }, { companyId: null, implementation: { companyId: filters.companyId } }] });
  }
  if (filters.implementationId) and.push({ implementationId: filters.implementationId });
  const person = personOf(filters, actorId);
  if (person) and.push({ assignments: { some: { userId: person } } });
  return and.length ? { AND: and } : {};
}

/**
 * Chamados não têm vínculo com implantação no modelo atual: o filtro de
 * implantação/obra não se aplica a eles (a interface avisa).
 */
export function ticketScope(filters: AnalyticsFilters, actorId: string): Prisma.TicketWhereInput {
  const and: Prisma.TicketWhereInput[] = [{ deletedAt: null }];
  if (filters.companyId) and.push({ companyId: filters.companyId });
  const person = personOf(filters, actorId);
  if (person) and.push({ assignedToId: person });
  return { AND: and };
}

/** Diário: "responsável" é quem criou o diário ou o responsável geral da implantação vinculada. */
export function dailyReportScope(filters: AnalyticsFilters, actorId: string): Prisma.DailyReportWhereInput {
  const and: Prisma.DailyReportWhereInput[] = [{ deletedAt: null }];
  if (filters.companyId) and.push({ companyId: filters.companyId });
  if (filters.implementationId) and.push({ implementationId: filters.implementationId });
  const person = personOf(filters, actorId);
  if (person) and.push({ OR: [{ createdById: person }, { implementation: { responsibleUserId: person } }] });
  return { AND: and };
}

export function userLabel(user: { name: string | null; email: string } | null | undefined) {
  if (!user) return null;
  return user.name?.trim() || user.email;
}

/** Variação percentual entre dois períodos; null quando não há base de comparação. */
export function variation(current: number, previous: number) {
  if (previous === 0) return null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}
