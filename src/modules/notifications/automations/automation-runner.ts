import pg from "pg";

import type { Prisma } from "../../../generated/prisma/client.js";
import { prisma } from "../../../database/prisma.js";
import { operationalToday } from "../../implementations/implementation-deadline.js";
import { dispatchNotifications, type NotificationDraft } from "../notification-dispatcher.js";
import { NOTIFICATION_TYPES } from "../notification-messages.js";
import type { AutomationConfig, RecipientRole, RuleConfig, RuleKey } from "./automation-config.js";

/**
 * Processamento das notificações automáticas (Entrega 5).
 *
 * - Idempotente: cada candidato leva a data em que a condição começou
 *   (`since`). Se o usuário já recebeu esse tipo de aviso para a entidade
 *   desde então (ou dentro da janela de repetição), nada é criado. Rodar de
 *   novo não duplica. Replanejar para outra data já vencida mantém a mesma
 *   condição (não repete); se a nova data vencer depois do último aviso, é
 *   uma condição nova e gera novo aviso.
 * - Uma regra que falha é registrada e não impede as outras.
 * - Só considera trabalho operacional: atividade não concluída, independente
 *   ou de implantação em andamento; implantação concluída/cancelada não gera aviso.
 * - Usuários inativos e sem acesso ao módulo são filtrados pelo dispatcher.
 * - "Hoje" é calculado no fuso America/Sao_Paulo.
 */

const DAY_MS = 86_400_000;

export interface Candidate {
  draft: NotificationDraft & { userId: string };
  /** Início da condição atual (deduplicação). */
  since: Date;
}

export interface AutomationRule {
  key: RuleKey;
  type: string;
  collect: (db: Prisma.TransactionClient | typeof prisma, config: RuleConfig, today: Date, now: Date) => Promise<Candidate[]>;
}

export interface RuleResult {
  rule: RuleKey;
  enabled: boolean;
  skippedReason: string | null;
  candidates: number;
  created: number;
  error: string | null;
}

const fmt = (value: Date) => new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC" }).format(value);

const OPERATIONAL_ACTIVITY: Prisma.ActivityWhereInput = {
  status: { not: "COMPLETED" },
  OR: [{ implementationId: null }, { implementation: { status: "IN_PROGRESS" } }],
};

const activitySelect = {
  id: true,
  name: true,
  plannedEndAt: true,
  assignments: { select: { userId: true, role: true } },
  implementation: { select: { name: true, responsibleUserId: true } },
} as const;

type ActivityRow = {
  id: string;
  name: string;
  plannedEndAt: Date | null;
  assignments: { userId: string; role: string }[];
  implementation: { name: string; responsibleUserId: string | null } | null;
};

function activityRecipients(row: ActivityRow, roles: RecipientRole[]) {
  const ids: string[] = [];
  for (const assignment of row.assignments) {
    if (roles.includes(assignment.role as RecipientRole)) ids.push(assignment.userId);
  }
  if (roles.includes("RESPONSIBLE") && row.implementation?.responsibleUserId) ids.push(row.implementation.responsibleUserId);
  return [...new Set(ids)];
}

export const AUTOMATION_RULES: AutomationRule[] = [
  {
    key: "ACTIVITY_DUE_SOON",
    type: NOTIFICATION_TYPES.ACTIVITY_DUE_SOON,
    async collect(db, config, today) {
      const limit = new Date(today.getTime() + (config.days ?? 0) * DAY_MS);
      const rows = (await db.activity.findMany({
        where: { AND: [OPERATIONAL_ACTIVITY, { plannedEndAt: { gte: today, lte: limit } }] },
        select: activitySelect,
      })) as ActivityRow[];
      return rows.flatMap((row) =>
        activityRecipients(row, config.recipients).map((userId) => ({
          since: new Date(row.plannedEndAt!.getTime() - (config.days ?? 0) * DAY_MS),
          draft: {
            userId,
            type: NOTIFICATION_TYPES.ACTIVITY_DUE_SOON,
            title: "Atividade próxima do vencimento",
            message: `“${row.name}” vence em ${fmt(row.plannedEndAt!)}.`,
            entityType: "ACTIVITY" as const,
            entityId: row.id,
          },
        })),
      );
    },
  },
  {
    key: "ACTIVITY_OVERDUE",
    type: NOTIFICATION_TYPES.ACTIVITY_OVERDUE,
    async collect(db, config, today) {
      const rows = (await db.activity.findMany({
        where: { AND: [OPERATIONAL_ACTIVITY, { plannedEndAt: { lt: today } }] },
        select: activitySelect,
      })) as ActivityRow[];
      return rows.flatMap((row) =>
        activityRecipients(row, config.recipients).map((userId) => ({
          since: row.plannedEndAt!,
          draft: {
            userId,
            type: NOTIFICATION_TYPES.ACTIVITY_OVERDUE,
            title: "Atividade atrasada",
            message: `“${row.name}” deveria ter sido concluída em ${fmt(row.plannedEndAt!)}.`,
            entityType: "ACTIVITY" as const,
            entityId: row.id,
          },
        })),
      );
    },
  },
  {
    key: "IMPLEMENTATION_OVERDUE",
    type: NOTIFICATION_TYPES.IMPLEMENTATION_OVERDUE,
    async collect(db, config, today) {
      const rows = await db.implementation.findMany({
        where: { status: "IN_PROGRESS", currentExpectedCompletionAt: { lt: today } },
        select: { id: true, name: true, currentExpectedCompletionAt: true, responsibleUserId: true, responsibleAssignedById: true },
      });
      return rows.flatMap((row) =>
        [
          config.recipients.includes("RESPONSIBLE") ? row.responsibleUserId : null,
          config.recipients.includes("ASSIGNER") ? row.responsibleAssignedById : null,
        ]
          .filter((id): id is string => Boolean(id))
          .map((userId) => ({
            since: row.currentExpectedCompletionAt!,
            draft: {
              userId,
              type: NOTIFICATION_TYPES.IMPLEMENTATION_OVERDUE,
              title: "Implantação com previsão vencida",
              message: `“${row.name}” tinha previsão de conclusão em ${fmt(row.currentExpectedCompletionAt!)}.`,
              entityType: "IMPLEMENTATION" as const,
              entityId: row.id,
            },
          })),
      );
    },
  },
  {
    key: "RECEIPT_PENDING",
    type: NOTIFICATION_TYPES.IMPLEMENTATION_RECEIPT_PENDING,
    async collect(db, config, _today, now) {
      const threshold = new Date(now.getTime() - (config.days ?? 0) * DAY_MS);
      const rows = await db.implementation.findMany({
        where: { status: "WAITING_RECEIPT", responsibleAssignedAt: { lte: threshold } },
        select: { id: true, name: true, responsibleAssignedAt: true, responsibleUserId: true, responsibleAssignedById: true },
      });
      return rows.flatMap((row) =>
        [
          config.recipients.includes("RESPONSIBLE") ? row.responsibleUserId : null,
          config.recipients.includes("ASSIGNER") ? row.responsibleAssignedById : null,
        ]
          .filter((id): id is string => Boolean(id))
          .map((userId) => ({
            since: row.responsibleAssignedAt!,
            draft: {
              userId,
              type: NOTIFICATION_TYPES.IMPLEMENTATION_RECEIPT_PENDING,
              title: "Recebimento pendente",
              message: `“${row.name}” aguarda confirmação de recebimento desde ${fmt(row.responsibleAssignedAt!)}.`,
              entityType: "IMPLEMENTATION" as const,
              entityId: row.id,
            },
          })),
      );
    },
  },
];

/** Remove candidatos já avisados para a mesma condição (ou dentro da janela de repetição). */
async function withoutAlreadyNotified(type: string, candidates: Candidate[], config: RuleConfig, now: Date) {
  if (!candidates.length) return [];
  const sinceOf = (candidate: Candidate) =>
    config.repeatDays
      ? new Date(Math.max(candidate.since.getTime(), now.getTime() - config.repeatDays * DAY_MS))
      : candidate.since;
  const oldest = new Date(Math.min(...candidates.map((candidate) => sinceOf(candidate).getTime())));
  const existing = await prisma.notification.findMany({
    where: {
      type,
      entityId: { in: [...new Set(candidates.map((candidate) => candidate.draft.entityId))] },
      createdAt: { gte: oldest },
    },
    select: { userId: true, entityId: true, createdAt: true },
  });
  return candidates.filter(
    (candidate) =>
      !existing.some(
        (item) =>
          item.userId === candidate.draft.userId &&
          item.entityId === candidate.draft.entityId &&
          item.createdAt >= sinceOf(candidate),
      ),
  );
}

export const WORKER_LOCK_KEY = 7_291_004_119;

/**
 * Executa as regras uma vez. Com `useLock`, segura um advisory lock de sessão
 * numa conexão dedicada: outra instância simultânea encontra o lock ocupado e
 * não roda (evita processamento duplicado, por exemplo dois workers em dev).
 */
export async function runNotificationAutomations(options: {
  config: AutomationConfig;
  now?: Date;
  rules?: AutomationRule[];
  useLock?: boolean;
  log?: (message: string) => void;
}): Promise<{ ran: boolean; results: RuleResult[] }> {
  const now = options.now ?? new Date();
  const today = operationalToday(now);
  const rules = options.rules ?? AUTOMATION_RULES;
  const log = options.log ?? ((message: string) => console.info(message));

  let lockClient: pg.Client | null = null;
  if (options.useLock ?? true) {
    lockClient = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await lockClient.connect();
    const { rows } = await lockClient.query<{ locked: boolean }>("SELECT pg_try_advisory_lock($1) AS locked", [WORKER_LOCK_KEY]);
    if (!rows[0]?.locked) {
      await lockClient.end();
      log("[notificações automáticas] outra execução está em andamento; esta foi ignorada.");
      return { ran: false, results: [] };
    }
  }

  const results: RuleResult[] = [];
  try {
    for (const rule of rules) {
      const config = options.config[rule.key];
      if (!config.enabled) {
        results.push({ rule: rule.key, enabled: false, skippedReason: config.disabledReason, candidates: 0, created: 0, error: null });
        continue;
      }
      try {
        const candidates = await rule.collect(prisma, config, today, now);
        const fresh = await withoutAlreadyNotified(rule.type, candidates, config, now);
        const created = await prisma.$transaction((tx) =>
          dispatchNotifications(tx, fresh.map((candidate) => candidate.draft), null),
        );
        results.push({ rule: rule.key, enabled: true, skippedReason: null, candidates: candidates.length, created, error: null });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        log(`[notificações automáticas] regra ${rule.key} falhou: ${message}`);
        results.push({ rule: rule.key, enabled: true, skippedReason: null, candidates: 0, created: 0, error: message });
      }
    }
  } finally {
    if (lockClient) {
      await lockClient.query("SELECT pg_advisory_unlock($1)", [WORKER_LOCK_KEY]).catch(() => undefined);
      await lockClient.end().catch(() => undefined);
    }
  }
  return { ran: true, results };
}
