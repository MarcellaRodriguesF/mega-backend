import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../database/prisma.js";
import type { Db } from "../../database/transaction.js";

const attachmentSelect = {
  id: true,
  ticketId: true,
  fileName: true,
  mimeType: true,
  sizeBytes: true,
  storageKey: true,
  uploadedById: true,
  uploadedByName: true,
  createdAt: true,
} as const;

export class TicketAttachmentsRepository {
  findTicket(id: string, db: Db = prisma) {
    return db.ticket.findFirst({ where: { id, deletedAt: null }, select: { id: true, number: true, name: true } });
  }

  list(ticketId: string) {
    return prisma.ticketAttachment.findMany({ where: { ticketId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: attachmentSelect });
  }

  count(ticketId: string, db: Db = prisma) {
    return db.ticketAttachment.count({ where: { ticketId } });
  }

  find(ticketId: string, attachmentId: string, db: Db = prisma) {
    return db.ticketAttachment.findFirst({ where: { id: attachmentId, ticketId }, select: attachmentSelect });
  }

  create(data: Prisma.TicketAttachmentUncheckedCreateInput, db: Db) {
    return db.ticketAttachment.create({ data, select: attachmentSelect });
  }

  delete(id: string, db: Db) {
    return db.ticketAttachment.delete({ where: { id } });
  }

  findUser(id: string, db: Db = prisma) {
    return db.user.findUnique({ where: { id }, select: { id: true, name: true, email: true } });
  }

  createEvent(
    db: Db,
    data: { ticketId: string; actorUserId: string; actorName: string; eventType: string; description: string; newValues?: Prisma.InputJsonValue; previousValues?: Prisma.InputJsonValue },
  ) {
    return db.ticketEvent.create({ data });
  }
}
