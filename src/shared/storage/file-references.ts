import { prisma } from "../../database/prisma.js";
import { fileStorage } from "./file-storage.service.js";
import type { StorageContext } from "./storage.types.js";

/**
 * Proteção de arquivos armazenados (Entrega 4).
 *
 * `storage_key` não é único no banco: nada impede que dois registros apontem
 * para o mesmo arquivo. Por isso a remoção física só acontece quando NENHUM
 * registro — inclusive documentos de implantação excluídos logicamente, que
 * continuam no histórico — referencia mais o arquivo.
 */
export async function countStorageReferences(storageKey: string) {
  const [providerDocuments, unitDocuments, implementationDocuments, evidences, dailyReportPhotos, helpImages, ticketAttachments] = await Promise.all([
    prisma.providerDocument.count({ where: { storageKey } }),
    prisma.unitDocument.count({ where: { storageKey } }),
    prisma.implementationDocument.count({ where: { storageKey } }),
    prisma.activityEvidence.count({ where: { storageKey } }),
    // Fotos de diário de obra, inclusive as excluídas logicamente (revisões aprovadas as referenciam).
    prisma.dailyReportPhoto.count({ where: { storageKey } }),
    // Imagens da Central de Ajuda.
    prisma.helpImage.count({ where: { storageKey } }),
    // Anexos de chamados.
    prisma.ticketAttachment.count({ where: { storageKey } }),
  ]);
  return providerDocuments + unitDocuments + implementationDocuments + evidences + dailyReportPhotos + helpImages + ticketAttachments;
}

/**
 * Remove o arquivo somente se ele não for mais referenciado. Chamar DEPOIS de
 * apagar/alterar o registro que o usava. Falhas são registradas sem derrubar
 * a operação, que já foi gravada.
 */
export async function removeStoredFileIfUnreferenced(context: StorageContext, storageKey: string) {
  try {
    if ((await countStorageReferences(storageKey)) > 0) return false;
    await fileStorage.remove(context, storageKey);
    return true;
  } catch {
    console.error("[arquivos] não foi possível remover um arquivo sem referências.");
    return false;
  }
}
