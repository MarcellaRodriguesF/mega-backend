import type { Prisma } from "../../generated/prisma/client.js";

import { PERMISSIONS } from "../authorization/authorization.permissions.js";

/**
 * Notificações (Entrega 5).
 *
 * Toda notificação de evento passa por aqui, DENTRO da transação da operação
 * que a originou (junto com o histórico). Consequências:
 * - operação que falha não notifica ninguém (rollback);
 * - falha ao gravar a notificação desfaz a operação — nunca fica meio feita;
 * - não é preciso outbox: tudo está no mesmo PostgreSQL.
 *
 * Filtros aplicados a cada destinatário:
 * - o autor da ação não é notificado sobre o que acabou de fazer;
 * - usuário inativo ou com perfil inativo não recebe;
 * - quem não tem acesso ao módulo da entidade não recebe (não conseguiria abrir);
 * - o mesmo usuário recebe no máximo uma notificação por tipo/entidade em cada evento.
 */

export const NOTIFICATION_ENTITY_TYPES = ["IMPLEMENTATION", "ACTIVITY", "TICKET", "DAILY_REPORT"] as const;
export type NotificationEntityType = (typeof NOTIFICATION_ENTITY_TYPES)[number];

const ENTITY_PERMISSION: Record<NotificationEntityType, string> = {
  IMPLEMENTATION: PERMISSIONS.IMPLEMENTATIONS,
  ACTIVITY: PERMISSIONS.ACTIVITIES,
  TICKET: PERMISSIONS.OCCURRENCES,
  DAILY_REPORT: PERMISSIONS.DAILY_REPORTS,
};

export interface NotificationDraft {
  userId: string | null | undefined;
  type: string;
  title: string;
  message: string;
  entityType: NotificationEntityType;
  entityId: string;
}

function limit(value: string, max: number) {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

/** Remove repetidos (usuário + tipo + entidade), o autor e destinatários vazios. */
export function planNotifications(drafts: NotificationDraft[], actorUserId: string | null) {
  const seen = new Set<string>();
  const planned: (NotificationDraft & { userId: string })[] = [];
  for (const draft of drafts) {
    if (!draft.userId || draft.userId === actorUserId) continue;
    const key = `${draft.userId}|${draft.type}|${draft.entityType}|${draft.entityId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    planned.push({ ...draft, userId: draft.userId });
  }
  return planned;
}

/**
 * Grava as notificações no `tx` informado. Retorna quantas foram criadas.
 * `actorUserId` = quem executou a ação (null para processos automáticos).
 */
export async function dispatchNotifications(
  tx: Prisma.TransactionClient,
  drafts: NotificationDraft[],
  actorUserId: string | null,
) {
  const planned = planNotifications(drafts, actorUserId);
  if (!planned.length) return 0;

  const userIds = [...new Set(planned.map((item) => item.userId))];
  const eligible = await tx.user.findMany({
    where: { id: { in: userIds }, status: "ACTIVE", accessProfile: { is: { status: "ACTIVE" } } },
    select: { id: true, accessProfile: { select: { profilePermissions: { select: { permission: { select: { code: true } } } } } } },
  });
  const codesByUser = new Map(
    eligible.map((user) => [user.id, new Set(user.accessProfile.profilePermissions.map((item) => item.permission.code))]),
  );

  const data = planned
    .filter((item) => codesByUser.get(item.userId)?.has(ENTITY_PERMISSION[item.entityType]))
    .map((item) => ({
      userId: item.userId,
      type: item.type,
      title: limit(item.title, 180),
      message: limit(item.message, 500),
      entityType: item.entityType,
      entityId: item.entityId,
    }));
  if (!data.length) return 0;
  await tx.notification.createMany({ data });
  return data.length;
}
