import { prisma } from "../../database/prisma.js";
import { diffFields } from "../audit/audit.diff.js";
import { AUDIT_ACTIONS, AUDIT_ENTITIES, recordAudit, type AuditActor } from "../audit/audit.service.js";
import { providerAuditView, PROVIDER_AUDIT_FIELDS } from "../audit/audit.views.js";
import { ApiError } from "../../shared/http/api-error.js";
import { fileStorage } from "../../shared/storage/file-storage.service.js";
import { removeStoredFileIfUnreferenced } from "../../shared/storage/file-references.js";
import { ProvidersRepository } from "./providers.repository.js";
import type {
  CreateProviderInput,
  UpdateProviderInput,
} from "./providers.schemas.js";

export class ProvidersService {
  private readonly providersRepository = new ProvidersRepository();

  async create(data: CreateProviderInput, actor: AuditActor) {
    return prisma.$transaction(async (tx) => {
      const created = await this.providersRepository.create(data, tx);
      await recordAudit(tx, actor, {
        action: AUDIT_ACTIONS.PROVIDER_CREATED,
        entityType: AUDIT_ENTITIES.PROVIDER,
        entityId: created.id,
        changes: diffFields(null, providerAuditView(created), PROVIDER_AUDIT_FIELDS),
      });
      return created;
    });
  }

  async findAll() {
    return this.providersRepository.findAll();
  }

  async findById(id: string) {
    const provider = await this.providersRepository.findById(id);

    if (!provider) {
      throw new ApiError("Provedor não encontrado.", 404, "PROVIDER_NOT_FOUND");
    }

    return provider;
  }

  async update(id: string, data: UpdateProviderInput, actor: AuditActor) {
    const provider = await this.providersRepository.findById(id);

    if (!provider) {
      throw new ApiError("Provedor não encontrado.", 404, "PROVIDER_NOT_FOUND");
    }

    return prisma.$transaction(async (tx) => {
      const updated = await this.providersRepository.update(id, data, tx);
      const changes = diffFields(providerAuditView(provider), providerAuditView(updated), PROVIDER_AUDIT_FIELDS);
      if (changes) {
        await recordAudit(tx, actor, { action: AUDIT_ACTIONS.PROVIDER_UPDATED, entityType: AUDIT_ENTITIES.PROVIDER, entityId: id, changes });
      }
      return updated;
    });
  }

  async delete(id: string, actor: AuditActor) {
    const provider = await this.providersRepository.findById(id);

    if (!provider) {
      throw new ApiError("Provedor não encontrado.", 404, "PROVIDER_NOT_FOUND");
    }

    if (provider.connectivities.length > 0) {
      throw new ApiError(
        "Não é possível excluir este provedor porque existem conectividades de unidades associadas.",
        409,
        "PROVIDER_HAS_ASSOCIATED_CONNECTIVITIES",
      );
    }

    const storageKeys = provider.documents.map((document) => document.storageKey);

    await prisma.$transaction(async (tx) => {
      await recordAudit(tx, actor, {
        action: AUDIT_ACTIONS.PROVIDER_DELETED,
        entityType: AUDIT_ENTITIES.PROVIDER,
        entityId: id,
        changes: diffFields(providerAuditView(provider), null, PROVIDER_AUDIT_FIELDS),
      });
      await this.providersRepository.delete(id, tx);
    });

    await Promise.all(
      storageKeys.map((storageKey) =>
        removeStoredFileIfUnreferenced("documents", storageKey),
      ),
    );
  }
}
