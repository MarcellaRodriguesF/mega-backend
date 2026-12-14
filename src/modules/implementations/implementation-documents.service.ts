import { ApiError } from "../../shared/http/api-error.js";
import { fileStorage } from "../../shared/storage/file-storage.service.js";
import { buildContentDisposition } from "../../shared/storage/content-disposition.js";
import { allowsInlinePreview } from "../../shared/storage/file-signature.js";
import type { IncomingStoredFile } from "../../shared/storage/storage.types.js";
import { ImplementationDocumentsRepository } from "./implementation-documents.repository.js";
import type { ImplementationDocumentFields, UpdateImplementationDocumentFields } from "./implementation-documents.schemas.js";

const context = "documents" as const;

export class ImplementationDocumentsService {
  private readonly repository = new ImplementationDocumentsRepository();

  async list(implementationId: string) {
    await this.ensureImplementation(implementationId);
    return this.repository.findAll(implementationId);
  }

  async listEvents(implementationId: string, page: number, pageSize: number) {
    await this.ensureImplementation(implementationId);
    return this.repository.findEvents(implementationId, page, pageSize);
  }

  async create(implementationId: string, fields: ImplementationDocumentFields, file: IncomingStoredFile, userId: string) {
    await this.ensureImplementation(implementationId);
    const user = await this.actor(userId);
    const stored = await fileStorage.save(context, file);
    try {
      return await this.repository.create({
        implementationId,
        category: fields.category,
        name: fields.name ?? stored.fileName,
        originalName: file.originalName,
        storageKey: stored.storageKey,
        mimeType: stored.mimeType,
        sizeBytes: stored.sizeBytes,
        uploadedById: user.id,
        uploaderName: user.name,
      });
    } catch (error) {
      await fileStorage.remove(context, stored.storageKey).catch(() => console.error("Falha ao remover arquivo órfão de implantação."));
      throw error;
    }
  }

  async update(implementationId: string, documentId: string, fields: UpdateImplementationDocumentFields, userId: string) {
    await this.findDocument(implementationId, documentId);
    const actor = await this.actor(userId);
    return this.repository.update(documentId, fields, actor, implementationId);
  }

  async delete(implementationId: string, documentId: string, userId: string) {
    const document = await this.findDocument(implementationId, documentId);
    const actor = await this.actor(userId);
    await this.repository.softDelete(document, actor);
    await fileStorage.remove(context, document.storageKey).catch(() => console.error("Documento marcado como removido, mas houve falha ao apagar o arquivo físico."));
  }

  async open(implementationId: string, documentId: string, disposition: "inline" | "attachment") {
    const document = await this.findDocument(implementationId, documentId);
    const effectiveDisposition = disposition === "inline" && allowsInlinePreview(document.mimeType) ? "inline" : "attachment";
    const opened = await fileStorage.open(context, document.storageKey);
    return { stream: opened.stream, sizeBytes: opened.sizeBytes, mimeType: document.mimeType, contentDisposition: buildContentDisposition(effectiveDisposition, document.originalName) };
  }

  private async ensureImplementation(id: string) {
    if (!(await this.repository.findImplementation(id))) throw new ApiError("Implantação não encontrada.", 404, "IMPLEMENTATION_NOT_FOUND");
  }

  private async findDocument(implementationId: string, documentId: string) {
    await this.ensureImplementation(implementationId);
    const document = await this.repository.findById(documentId, implementationId);
    if (!document) throw new ApiError("Documento não encontrado.", 404, "IMPLEMENTATION_DOCUMENT_NOT_FOUND");
    return document;
  }

  private async actor(id: string) {
    const user = await this.repository.findActor(id);
    if (!user) throw new ApiError("Usuário não encontrado.", 404, "USER_NOT_FOUND");
    return { id: user.id, name: user.name?.trim() || "Usuário" };
  }
}
