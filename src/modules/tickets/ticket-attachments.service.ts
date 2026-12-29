import { prisma } from "../../database/prisma.js";
import { ApiError } from "../../shared/http/api-error.js";
import { buildContentDisposition } from "../../shared/storage/content-disposition.js";
import { removeStoredFileIfUnreferenced } from "../../shared/storage/file-references.js";
import { allowsInlinePreview } from "../../shared/storage/file-signature.js";
import { fileStorage } from "../../shared/storage/file-storage.service.js";
import type { IncomingStoredFile } from "../../shared/storage/storage.types.js";
import { AuthorizationRepository } from "../authorization/authorization.repository.js";
import { PERMISSIONS } from "../authorization/authorization.permissions.js";
import { TicketAttachmentsRepository } from "./ticket-attachments.repository.js";

/** Evidências do chamado: separadas de documentos no armazenamento. */
const CONTEXT = "evidences" as const;
/** Limite por chamado (o tamanho de cada arquivo segue FILE_MAX_SIZE_BYTES). */
export const MAX_ATTACHMENTS_PER_TICKET = 20;

type Actor = { id: string; accessProfileId: string };

const notFound = (message: string, code: string) => new ApiError(message, 404, code);

/**
 * Anexos de chamados (Etapa D): fotos e documentos como evidência.
 * - consultar e baixar: quem acessa chamados (OCCURRENCES_ACCESS, na rota);
 * - anexar: TICKETS_UPDATE (na rota);
 * - remover: quem anexou (com TICKETS_UPDATE) ou quem pode excluir chamados
 *   (TICKETS_DELETE).
 * Tipo validado pela assinatura do arquivo (não pela extensão declarada),
 * arquivo privado servido só pela API; cada ação fica no histórico do chamado.
 */
export class TicketAttachmentsService {
  private readonly repository = new TicketAttachmentsRepository();
  private readonly authorization = new AuthorizationRepository();

  private async ticket(id: string) {
    const ticket = await this.repository.findTicket(id);
    if (!ticket) throw notFound("Chamado não encontrado.", "TICKET_NOT_FOUND");
    return ticket;
  }

  private async actorName(id: string) {
    const user = await this.repository.findUser(id);
    if (!user) throw new ApiError("Usuário não encontrado.", 401, "AUTH_TOKEN_INVALID");
    return (user.name?.trim() || user.email).slice(0, 150);
  }

  async list(ticketId: string, actor: Actor) {
    await this.ticket(ticketId);
    const codes = new Set(await this.authorization.findPermissionCodesByProfileId(actor.accessProfileId));
    const items = await this.repository.list(ticketId);
    return items.map(({ storageKey: _storageKey, ...item }) => ({
      ...item,
      canDelete: this.canDelete(codes, actor.id, item.uploadedById),
    }));
  }

  private canDelete(codes: ReadonlySet<string>, actorId: string, uploadedById: string | null) {
    return codes.has(PERMISSIONS.TICKETS_DELETE) || (codes.has(PERMISSIONS.TICKETS_UPDATE) && uploadedById === actorId);
  }

  async create(ticketId: string, file: IncomingStoredFile | undefined, actor: Actor) {
    if (!file) throw new ApiError("Selecione um arquivo para anexar.", 422, "TICKET_ATTACHMENT_FILE_REQUIRED", [{ field: "file", message: "Selecione um arquivo." }]);
    const ticket = await this.ticket(ticketId);
    if ((await this.repository.count(ticketId)) >= MAX_ATTACHMENTS_PER_TICKET) {
      throw new ApiError(`Este chamado já tem o máximo de ${MAX_ATTACHMENTS_PER_TICKET} anexos.`, 422, "TICKET_ATTACHMENT_LIMIT");
    }
    const actorName = await this.actorName(actor.id);
    const stored = await fileStorage.save(CONTEXT, file);
    try {
      return await prisma.$transaction(async (tx) => {
        const created = await this.repository.create(
          {
            ticketId: ticket.id,
            fileName: stored.fileName,
            mimeType: stored.mimeType,
            sizeBytes: stored.sizeBytes,
            storageKey: stored.storageKey,
            uploadedById: actor.id,
            uploadedByName: actorName,
          },
          tx,
        );
        await this.repository.createEvent(tx, {
          ticketId: ticket.id,
          actorUserId: actor.id,
          actorName,
          eventType: "ATTACHMENT_ADDED",
          description: `Anexou “${stored.fileName}”.`.slice(0, 500),
          newValues: { attachmentId: created.id, fileName: stored.fileName, sizeBytes: stored.sizeBytes },
        });
        const { storageKey: _storageKey, ...rest } = created;
        return { ...rest, canDelete: true };
      });
    } catch (error) {
      await removeStoredFileIfUnreferenced(CONTEXT, stored.storageKey);
      throw error;
    }
  }

  async open(ticketId: string, attachmentId: string, disposition: "inline" | "attachment") {
    await this.ticket(ticketId);
    const attachment = await this.repository.find(ticketId, attachmentId);
    if (!attachment) throw notFound("Anexo não encontrado.", "TICKET_ATTACHMENT_NOT_FOUND");
    const opened = await fileStorage.open(CONTEXT, attachment.storageKey);
    const effective = disposition === "inline" && allowsInlinePreview(attachment.mimeType) ? "inline" : "attachment";
    return { stream: opened.stream, sizeBytes: opened.sizeBytes, mimeType: attachment.mimeType, contentDisposition: buildContentDisposition(effective, attachment.fileName) };
  }

  async delete(ticketId: string, attachmentId: string, actor: Actor) {
    await this.ticket(ticketId);
    const attachment = await this.repository.find(ticketId, attachmentId);
    if (!attachment) throw notFound("Anexo não encontrado.", "TICKET_ATTACHMENT_NOT_FOUND");
    const codes = new Set(await this.authorization.findPermissionCodesByProfileId(actor.accessProfileId));
    if (!this.canDelete(codes, actor.id, attachment.uploadedById)) {
      throw new ApiError("Só quem anexou o arquivo ou quem pode excluir chamados remove este anexo.", 403, "TICKET_ATTACHMENT_DELETE_FORBIDDEN");
    }
    const actorName = await this.actorName(actor.id);
    await prisma.$transaction(async (tx) => {
      await this.repository.delete(attachment.id, tx);
      await this.repository.createEvent(tx, {
        ticketId,
        actorUserId: actor.id,
        actorName,
        eventType: "ATTACHMENT_REMOVED",
        description: `Removeu o anexo “${attachment.fileName}”.`.slice(0, 500),
        previousValues: { attachmentId: attachment.id, fileName: attachment.fileName },
      });
    });
    // Arquivo físico só sai depois do registro, e só se nada mais o referenciar.
    await removeStoredFileIfUnreferenced(CONTEXT, attachment.storageKey);
  }
}
