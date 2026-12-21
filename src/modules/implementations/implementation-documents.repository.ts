import { prisma } from "../../database/prisma.js";

export class ImplementationDocumentsRepository {
  findImplementation(id: string) {
    return prisma.implementation.findUnique({ where: { id }, select: { id: true, status: true } });
  }

  findAll(implementationId: string) {
    return prisma.implementationDocument.findMany({
      where: { implementationId, deletedAt: null },
      orderBy: { createdAt: "desc" },
    });
  }

  async findEvents(implementationId: string, page: number, pageSize: number) {
    const where = { implementationId };
    const [items, total] = await prisma.$transaction([
      prisma.implementationEvent.findMany({
        // `id` desempata eventos gravados no mesmo instante (ex.: importação de
        // cronograma): sem ele, a paginação por offset pode repetir ou pular eventos.
        where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (page - 1) * pageSize, take: pageSize,
        select: { id: true, actorName: true, eventType: true, description: true, entityType: true, entityId: true, previousValues: true, newValues: true, reason: true, createdAt: true },
      }),
      prisma.implementationEvent.count({ where }),
    ]);
    return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
  }

  findById(id: string, implementationId: string) {
    return prisma.implementationDocument.findFirst({
      where: { id, implementationId, deletedAt: null },
    });
  }

  async create(data: {
    implementationId: string;
    category: ImplementationDocumentCategoryInput;
    name: string;
    originalName: string;
    storageKey: string;
    mimeType: string;
    sizeBytes: number;
    uploadedById: string;
    uploaderName: string;
  }) {
    return prisma.$transaction(async (tx) => {
      const document = await tx.implementationDocument.create({ data });
      await tx.implementationEvent.create({
        data: {
          implementationId: data.implementationId,
          actorUserId: data.uploadedById,
          actorName: data.uploaderName,
          eventType: "DOCUMENT_UPLOADED",
          description: `Documento “${data.name}” anexado.`,
          entityType: "IMPLEMENTATION_DOCUMENT",
          entityId: document.id,
          newValues: { category: data.category, name: data.name },
        },
      });
      return document;
    });
  }

  async update(id: string, fields: UpdateImplementationDocumentFields, actor: { id: string; name: string }, implementationId: string) {
    return prisma.$transaction(async (tx) => {
      const current = await tx.implementationDocument.findFirstOrThrow({ where: { id, implementationId, deletedAt: null } });
      const updated = await tx.implementationDocument.update({ where: { id }, data: fields });
      await tx.implementationEvent.create({
        data: {
          implementationId, actorUserId: actor.id, actorName: actor.name,
          eventType: "DOCUMENT_UPDATED", description: `Metadados do documento “${updated.name}” atualizados.`,
          entityType: "IMPLEMENTATION_DOCUMENT", entityId: id,
          previousValues: { category: current.category, name: current.name },
          newValues: { category: updated.category, name: updated.name },
        },
      });
      return updated;
    });
  }

  async softDelete(document: { id: string; implementationId: string; name: string; category: ImplementationDocumentCategoryInput }, actor: { id: string; name: string }) {
    await prisma.$transaction(async (tx) => {
      await tx.implementationDocument.update({ where: { id: document.id }, data: { deletedAt: new Date(), deletedById: actor.id } });
      await tx.implementationEvent.create({
        data: {
          implementationId: document.implementationId, actorUserId: actor.id, actorName: actor.name,
          eventType: "DOCUMENT_DELETED", description: `Documento “${document.name}” removido.`,
          entityType: "IMPLEMENTATION_DOCUMENT", entityId: document.id,
          previousValues: { category: document.category, name: document.name },
        },
      });
    });
  }

  findActor(id: string) {
    return prisma.user.findUnique({ where: { id }, select: { id: true, name: true } });
  }
}

import type { ImplementationDocumentCategoryInput, UpdateImplementationDocumentFields } from "./implementation-documents.schemas.js";
