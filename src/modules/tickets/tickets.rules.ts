import { ApiError } from "../../shared/http/api-error.js";

export type TicketStatus = "OPEN" | "IN_PROGRESS" | "CLOSED";

const transitions: Record<TicketStatus, TicketStatus[]> = {
  // Aberto pode ser concluído direto (sem passar por Em andamento).
  OPEN: ["IN_PROGRESS", "CLOSED"],
  IN_PROGRESS: ["CLOSED"],
  CLOSED: ["OPEN"],
};

export function assertTicketTransition(
  current: TicketStatus,
  next: TicketStatus,
) {
  if (!transitions[current].includes(next)) {
    throw new ApiError(
      "Transição de status inválida.",
      409,
      "TICKET_STATUS_TRANSITION_INVALID",
    );
  }
}

export function ticketDurationSeconds(
  openedAt: Date,
  closedAt: Date | null,
  now = new Date(),
) {
  return Math.max(
    0,
    Math.floor(((closedAt ?? now).getTime() - openedAt.getTime()) / 1000),
  );
}

export function formatTicketDuration(seconds: number) {
  const safe = Math.max(0, Math.floor(seconds));
  const days = Math.floor(safe / 86400);
  const hours = Math.floor((safe % 86400) / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  if (days) return `${days} d ${hours} h`;
  if (hours) return `${hours} h ${minutes} min`;
  if (minutes) return `${minutes} min`;
  return "menos de 1 min";
}
