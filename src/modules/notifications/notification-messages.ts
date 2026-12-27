import type { NotificationDraft } from "./notification-dispatcher.js";

/**
 * Catálogo de notificações de evento (Entrega 5). Textos centralizados, em
 * UTF-8. `entityType` indica para onde o frontend navega:
 * IMPLEMENTATION → /implementations/:id, ACTIVITY → /activities/:id,
 * TICKET → /tickets/:id.
 */
export const NOTIFICATION_TYPES = {
  IMPLEMENTATION_ASSIGNED: "IMPLEMENTATION_ASSIGNED",
  IMPLEMENTATION_UNASSIGNED: "IMPLEMENTATION_UNASSIGNED",
  IMPLEMENTATION_RECEIVED: "IMPLEMENTATION_RECEIVED",
  IMPLEMENTATION_CANCELLED: "IMPLEMENTATION_CANCELLED",
  IMPLEMENTATION_COMPLETED: "IMPLEMENTATION_COMPLETED",
  IMPLEMENTATION_FORECAST_UPDATED: "IMPLEMENTATION_FORECAST_UPDATED",
  ACTIVITY_ASSIGNED: "ACTIVITY_ASSIGNED",
  ACTIVITY_UNASSIGNED: "ACTIVITY_UNASSIGNED",
  ACTIVITY_STARTED: "ACTIVITY_STARTED",
  ACTIVITY_COMPLETED: "ACTIVITY_COMPLETED",
  ACTIVITY_BLOCKED: "ACTIVITY_BLOCKED",
  ACTIVITY_UNBLOCKED: "ACTIVITY_UNBLOCKED",
  TICKET_ASSIGNED: "TICKET_ASSIGNED",
  TICKET_UNASSIGNED: "TICKET_UNASSIGNED",
  TICKET_STATUS_CHANGED: "TICKET_STATUS_CHANGED",
  DAILY_REPORT_SUBMITTED: "DAILY_REPORT_SUBMITTED",
  DAILY_REPORT_APPROVED: "DAILY_REPORT_APPROVED",
  DAILY_REPORT_REJECTED: "DAILY_REPORT_REJECTED",
  DAILY_REPORT_RECTIFICATION_OPENED: "DAILY_REPORT_RECTIFICATION_OPENED",
  // Automáticas (worker), desligadas até a definição de negócio.
  ACTIVITY_DUE_SOON: "ACTIVITY_DUE_SOON",
  ACTIVITY_OVERDUE: "ACTIVITY_OVERDUE",
  IMPLEMENTATION_OVERDUE: "IMPLEMENTATION_OVERDUE",
  IMPLEMENTATION_RECEIPT_PENDING: "IMPLEMENTATION_RECEIPT_PENDING",
} as const;

type Ref = { id: string; name: string };
type To = string | null | undefined;

const day = (value: Date | null) =>
  value ? new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC" }).format(value) : "sem data";

const roleLabel = (role: string) => (role === "SUPERVISOR" ? "supervisor" : "executor");

export const implementationNotifications = {
  assigned: (to: To, implementation: Ref): NotificationDraft => ({
    userId: to,
    type: NOTIFICATION_TYPES.IMPLEMENTATION_ASSIGNED,
    title: "Implantação atribuída a você",
    message: `Você foi definido como responsável por “${implementation.name}”. Confirme o recebimento para iniciar o planejamento.`,
    entityType: "IMPLEMENTATION",
    entityId: implementation.id,
  }),
  unassigned: (to: To, implementation: Ref, newResponsibleName: string): NotificationDraft => ({
    userId: to,
    type: NOTIFICATION_TYPES.IMPLEMENTATION_UNASSIGNED,
    title: "Você deixou de ser o responsável",
    message: `A implantação “${implementation.name}” foi reatribuída a ${newResponsibleName}.`,
    entityType: "IMPLEMENTATION",
    entityId: implementation.id,
  }),
  received: (to: To, implementation: Ref, receiverName: string, override: boolean): NotificationDraft => ({
    userId: to,
    type: NOTIFICATION_TYPES.IMPLEMENTATION_RECEIVED,
    title: "Recebimento confirmado",
    message: override
      ? `O recebimento de “${implementation.name}” foi confirmado em caráter excepcional por ${receiverName}.`
      : `${receiverName} confirmou o recebimento de “${implementation.name}”. O planejamento foi liberado.`,
    entityType: "IMPLEMENTATION",
    entityId: implementation.id,
  }),
  cancelled: (to: To, implementation: Ref, reason: string | null): NotificationDraft => ({
    userId: to,
    type: NOTIFICATION_TYPES.IMPLEMENTATION_CANCELLED,
    title: "Implantação cancelada",
    message: `A implantação “${implementation.name}” foi cancelada.${reason ? ` Motivo: ${reason}` : ""}`,
    entityType: "IMPLEMENTATION",
    entityId: implementation.id,
  }),
  completed: (to: To, implementation: Ref): NotificationDraft => ({
    userId: to,
    type: NOTIFICATION_TYPES.IMPLEMENTATION_COMPLETED,
    title: "Implantação concluída",
    message: `A implantação “${implementation.name}” foi concluída.`,
    entityType: "IMPLEMENTATION",
    entityId: implementation.id,
  }),
  forecastUpdated: (to: To, implementation: Ref, previous: Date | null, next: Date | null, reason: string): NotificationDraft => ({
    userId: to,
    type: NOTIFICATION_TYPES.IMPLEMENTATION_FORECAST_UPDATED,
    title: "Previsão de conclusão revisada",
    message: `“${implementation.name}”: previsão alterada de ${day(previous)} para ${day(next)}. Motivo: ${reason}`,
    entityType: "IMPLEMENTATION",
    entityId: implementation.id,
  }),
};

export const activityNotifications = {
  assigned: (to: To, activity: Ref, role: string, implementationName: string | null): NotificationDraft => ({
    userId: to,
    type: NOTIFICATION_TYPES.ACTIVITY_ASSIGNED,
    title: "Atividade atribuída a você",
    message: `Você é ${roleLabel(role)} da atividade “${activity.name}”${implementationName ? ` na implantação “${implementationName}”` : ""}.`,
    entityType: "ACTIVITY",
    entityId: activity.id,
  }),
  unassigned: (to: To, activity: Ref, role: string): NotificationDraft => ({
    userId: to,
    type: NOTIFICATION_TYPES.ACTIVITY_UNASSIGNED,
    title: "Atribuição removida",
    message: `Você deixou de ser ${roleLabel(role)} da atividade “${activity.name}”.`,
    entityType: "ACTIVITY",
    entityId: activity.id,
  }),
  started: (to: To, activity: Ref, actorName: string): NotificationDraft => ({
    userId: to,
    type: NOTIFICATION_TYPES.ACTIVITY_STARTED,
    title: "Atividade iniciada",
    message: `${actorName} iniciou a atividade “${activity.name}”, que você supervisiona.`,
    entityType: "ACTIVITY",
    entityId: activity.id,
  }),
  completed: (to: To, activity: Ref, actorName: string): NotificationDraft => ({
    userId: to,
    type: NOTIFICATION_TYPES.ACTIVITY_COMPLETED,
    title: "Atividade concluída",
    message: `${actorName} concluiu a atividade “${activity.name}”.`,
    entityType: "ACTIVITY",
    entityId: activity.id,
  }),
  blocked: (to: To, activity: Ref, predecessorName: string): NotificationDraft => ({
    userId: to,
    type: NOTIFICATION_TYPES.ACTIVITY_BLOCKED,
    title: "Atividade bloqueada por dependência",
    message: `“${activity.name}” só poderá ser iniciada depois que “${predecessorName}” for concluída.`,
    entityType: "ACTIVITY",
    entityId: activity.id,
  }),
  unblocked: (to: To, activity: Ref): NotificationDraft => ({
    userId: to,
    type: NOTIFICATION_TYPES.ACTIVITY_UNBLOCKED,
    title: "Atividade liberada",
    message: `Todas as predecessoras de “${activity.name}” foram concluídas. A atividade já pode ser iniciada.`,
    entityType: "ACTIVITY",
    entityId: activity.id,
  }),
};

const TICKET_STATUS_LABEL: Record<string, string> = { OPEN: "aberto", IN_PROGRESS: "em andamento", CLOSED: "concluído" };

export const ticketNotifications = {
  assigned: (to: To, ticket: { id: string; name: string; number: number }): NotificationDraft => ({
    userId: to,
    type: NOTIFICATION_TYPES.TICKET_ASSIGNED,
    title: "Chamado atribuído a você",
    message: `Você é o responsável pelo chamado #${ticket.number} “${ticket.name}”.`,
    entityType: "TICKET",
    entityId: ticket.id,
  }),
  unassigned: (to: To, ticket: { id: string; name: string; number: number }): NotificationDraft => ({
    userId: to,
    type: NOTIFICATION_TYPES.TICKET_UNASSIGNED,
    title: "Chamado reatribuído",
    message: `O chamado #${ticket.number} “${ticket.name}” foi atribuído a outra pessoa.`,
    entityType: "TICKET",
    entityId: ticket.id,
  }),
  statusChanged: (to: To, ticket: { id: string; name: string; number: number }, from: string, toStatus: string): NotificationDraft => ({
    userId: to,
    type: NOTIFICATION_TYPES.TICKET_STATUS_CHANGED,
    title: toStatus === "CLOSED" ? "Chamado concluído" : from === "CLOSED" ? "Chamado reaberto" : "Status do chamado alterado",
    message: `Chamado #${ticket.number} “${ticket.name}”: ${TICKET_STATUS_LABEL[from] ?? from} → ${TICKET_STATUS_LABEL[toStatus] ?? toStatus}.`,
    entityType: "TICKET",
    entityId: ticket.id,
  }),
};

/** workLabel: obra/serviço ou implantação; o diário pode não ter nenhum vínculo. */
type DailyReportRef = { id: string; number: number; reportDate: Date; workLabel: string | null };
const reportLabel = (report: DailyReportRef) =>
  `Diário nº ${report.number} (${day(report.reportDate)})${report.workLabel ? ` de “${report.workLabel}”` : ""}`;

export const dailyReportNotifications = {
  submitted: (to: To, report: DailyReportRef, actorName: string): NotificationDraft => ({
    userId: to,
    type: NOTIFICATION_TYPES.DAILY_REPORT_SUBMITTED,
    title: "Diário de obra enviado para análise",
    message: `${actorName} enviou o ${reportLabel(report)} para análise.`,
    entityType: "DAILY_REPORT",
    entityId: report.id,
  }),
  approved: (to: To, report: DailyReportRef, actorName: string): NotificationDraft => ({
    userId: to,
    type: NOTIFICATION_TYPES.DAILY_REPORT_APPROVED,
    title: "Diário de obra aprovado",
    message: `${actorName} aprovou o ${reportLabel(report)}.`,
    entityType: "DAILY_REPORT",
    entityId: report.id,
  }),
  rejected: (to: To, report: DailyReportRef, actorName: string, reason: string): NotificationDraft => ({
    userId: to,
    type: NOTIFICATION_TYPES.DAILY_REPORT_REJECTED,
    title: "Diário de obra reprovado",
    message: `${actorName} reprovou o ${reportLabel(report)}. Motivo: ${reason}`,
    entityType: "DAILY_REPORT",
    entityId: report.id,
  }),
  rectificationOpened: (to: To, report: DailyReportRef, actorName: string, reason: string): NotificationDraft => ({
    userId: to,
    type: NOTIFICATION_TYPES.DAILY_REPORT_RECTIFICATION_OPENED,
    title: "Diário de obra em retificação",
    message: `${actorName} abriu retificação do ${reportLabel(report)}. Motivo: ${reason}`,
    entityType: "DAILY_REPORT",
    entityId: report.id,
  }),
};
