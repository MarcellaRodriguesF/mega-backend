import { ApiError } from "../../shared/http/api-error.js";
import { fileStorage } from "../../shared/storage/file-storage.service.js";
import { removeStoredFileIfUnreferenced } from "../../shared/storage/file-references.js";
import { assertImplementationOperation, type ImplementationOperation } from "./implementation-lifecycle.js";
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
    await this.assertOperation(implementationId, "DOCUMENT_UPLOAD");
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
      await removeStoredFileIfUnreferenced(context, stored.storageKey);
      throw error;
    }
  }

  async update(implementationId: string, documentId: string, fields: UpdateImplementationDocumentFields, userId: string) {
    await this.assertOperation(implementationId, "DOCUMENT_EDIT");
    await this.findDocument(implementationId, documentId);
    const actor = await this.actor(userId);
    return this.repository.update(documentId, fields, actor, implementationId);
  }

  /**
   * Exclusão LÓGICA: o documento sai da listagem e do download, mas o registro
   * e o arquivo são preservados para o histórico. A remoção física depende de
   * uma política de retenção ainda não definida (Q10). Bloqueada em
   * implantação concluída ou cancelada (Q9, proteção provisória).
   */
  async delete(implementationId: string, documentId: string, userId: string) {
    await this.assertOperation(implementationId, "DOCUMENT_DELETE");
    const document = await this.findDocument(implementationId, documentId);
    const actor = await this.actor(userId);
    await this.repository.softDelete(document, actor);
  }

  async open(implementationId: string, documentId: string, disposition: "inline" | "attachment") {
    const document = await this.findDocument(implementationId, documentId);
    const effectiveDisposition = disposition === "inline" && allowsInlinePreview(document.mimeType) ? "inline" : "attachment";
    const opened = await fileStorage.open(context, document.storageKey);
    return { stream: opened.stream, sizeBytes: opened.sizeBytes, mimeType: document.mimeType, contentDisposition: buildContentDisposition(effectiveDisposition, document.originalName) };
  }

  private async assertOperation(id: string, operation: ImplementationOperation) {
    const implementation = await this.repository.findImplementation(id);
    if (!implementation) throw new ApiError("Implantação não encontrada.", 404, "IMPLEMENTATION_NOT_FOUND");
    assertImplementationOperation(implementation.status, operation);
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
