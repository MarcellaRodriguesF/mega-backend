
import { prisma } from "../../database/prisma.js";
import { diffFields } from "../audit/audit.diff.js";
import { AUDIT_ACTIONS, AUDIT_ENTITIES, recordAudit, type AuditActor } from "../audit/audit.service.js";
import { unitAuditView, UNIT_AUDIT_FIELDS } from "../audit/audit.views.js";
import { ApiError } from "../../shared/http/api-error.js";
import { UnitsRepository } from "./units.repository.js";
import type {
  CreateUnitInput,
  ListCompanyUnitsQuery,
  UpdateUnitInput,
} from "./units.schemas.js";
import type { CompanyUnitListItem } from "./units.types.js";

function normalizeSearch(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

export class UnitsService {
  private readonly unitsRepository = new UnitsRepository();

  async create(data: CreateUnitInput, actor: AuditActor) {
    const company = await this.unitsRepository.findCompanyById(
      data.companyId,
    );

    if (!company) {
      throw new ApiError(
        "Empresa não encontrada.",
        404,
        "UNIT_COMPANY_NOT_FOUND",
      );
    }

    return prisma.$transaction(async (tx) => {
      const created = await this.unitsRepository.create(data, tx);
      await recordAudit(tx, actor, {
        action: AUDIT_ACTIONS.UNIT_CREATED,
        entityType: AUDIT_ENTITIES.UNIT,
        entityId: created.id,
        changes: diffFields(null, unitAuditView(created), UNIT_AUDIT_FIELDS),
      });
      return created;
    });
  }

  async findAll() {
    return this.unitsRepository.findAll();
  }

  async findByCompanyId(companyId: string, query: ListCompanyUnitsQuery) {
    const company = await this.unitsRepository.findCompanyById(companyId);

    if (!company) {
      throw new ApiError(
        "Empresa não encontrada.",
        404,
        "COMPANY_NOT_FOUND",
      );
    }

    const units = await this.unitsRepository.findByCompanyId(
      companyId,
      query.status,
    );

    const items: CompanyUnitListItem[] = units.map((unit) => {
      const connectivity = unit.connectivities[0];

      return {
        id: unit.id,
        name: unit.name,
        status: unit.status,
        publicIp: connectivity?.publicIp ?? null,
        provider: connectivity?.provider
          ? {
              id: connectivity.provider.id,
              name: connectivity.provider.name,
              phone: connectivity.provider.phone,
            }
          : null,
      };
    });

    const search = normalizeSearch(query.search ?? "");

    if (!search) {
      return items;
    }

    return items.filter((unit) =>
      [unit.name, unit.publicIp ?? "", unit.provider?.name ?? ""].some(
        (field) => normalizeSearch(field).includes(search),
      ),
    );
  }

  async findById(id: string) {
    const unit = await this.unitsRepository.findById(id);

    if (!unit) {
      throw new ApiError(
        "Unidade não encontrada.",
        404,
        "UNIT_NOT_FOUND",
      );
    }

    return unit;
  }

  async update(id: string, data: UpdateUnitInput, actor: AuditActor) {
    const unit = await this.unitsRepository.findById(id);

    if (!unit) {
      throw new ApiError(
        "Unidade não encontrada.",
        404,
        "UNIT_NOT_FOUND",
      );
    }

    if (data.companyId && data.companyId !== unit.companyId) {
      const company = await this.unitsRepository.findCompanyById(
        data.companyId,
      );

      if (!company) {
        throw new ApiError(
          "Empresa não encontrada.",
          404,
          "UNIT_COMPANY_NOT_FOUND",
        );
      }
    }

    return prisma.$transaction(async (tx) => {
      const updated = await this.unitsRepository.update(id, data, tx);
      const changes = diffFields(unitAuditView(unit), unitAuditView(updated), UNIT_AUDIT_FIELDS);
      if (changes) {
        await recordAudit(tx, actor, { action: AUDIT_ACTIONS.UNIT_UPDATED, entityType: AUDIT_ENTITIES.UNIT, entityId: id, changes });
      }
      return updated;
    });
  }

  async delete(id: string, actor: AuditActor) {
    const unit = await this.unitsRepository.findById(id);

    if (!unit) {
      throw new ApiError(
        "Unidade não encontrada.",
        404,
        "UNIT_NOT_FOUND",
      );
    }

    if (unit.connectivities.length > 0) {
      throw new ApiError(
        "Não é possível excluir esta unidade porque existem conectividades associadas.",
        409,
        "UNIT_HAS_ASSOCIATED_CONNECTIVITIES",
      );
    }

    return prisma.$transaction(async (tx) => {
      await recordAudit(tx, actor, {
        action: AUDIT_ACTIONS.UNIT_DELETED,
        entityType: AUDIT_ENTITIES.UNIT,
        entityId: id,
        changes: diffFields(unitAuditView(unit), null, UNIT_AUDIT_FIELDS),
      });
      return this.unitsRepository.delete(id, tx);
    });
  }
}
