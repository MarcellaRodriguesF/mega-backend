import { prisma } from "../../database/prisma.js";
import { diffFields } from "../audit/audit.diff.js";
import { AUDIT_ACTIONS, AUDIT_ENTITIES, recordAudit, type AuditActor } from "../audit/audit.service.js";
import { companyAuditView, COMPANY_AUDIT_FIELDS } from "../audit/audit.views.js";
import { ApiError } from "../../shared/http/api-error.js";
import { isValidCnpj } from "../../shared/documents/cnpj.js";
import { CompaniesRepository } from "./companies.repository.js";
import type {
  CreateCompanyInput,
  UpdateCompanyInput,
} from "./companies.schemas.js";

function assertValidCnpj(cnpj: string) {
  if (!isValidCnpj(cnpj)) {
    throw new ApiError("CNPJ inválido. Confira os dígitos verificadores.", 422, "COMPANY_CNPJ_INVALID");
  }
}

export class CompaniesService {
  private readonly companiesRepository = new CompaniesRepository();

  async create(data: CreateCompanyInput, actor: AuditActor) {
    if (data.cnpj) {
      assertValidCnpj(data.cnpj);
      const existingCompany = await this.companiesRepository.findByCnpj(
        data.cnpj,
      );

      if (existingCompany) {
        throw new ApiError(
          "Já existe uma empresa cadastrada com este CNPJ.",
          409,
          "COMPANY_CNPJ_ALREADY_EXISTS",
        );
      }
    }

    return prisma.$transaction(async (tx) => {
      const created = await this.companiesRepository.create(data, tx);
      await recordAudit(tx, actor, {
        action: AUDIT_ACTIONS.COMPANY_CREATED,
        entityType: AUDIT_ENTITIES.COMPANY,
        entityId: created.id,
        changes: diffFields(null, companyAuditView(created), COMPANY_AUDIT_FIELDS),
      });
      return created;
    });
  }

  async findAll() {
    return this.companiesRepository.findAll();
  }

  async findById(id: string) {
    const company = await this.companiesRepository.findById(id);

    if (!company) {
      throw new ApiError("Empresa não encontrada.", 404, "COMPANY_NOT_FOUND");
    }

    return company;
  }

  async update(id: string, data: UpdateCompanyInput, actor: AuditActor) {
    const company = await this.companiesRepository.findById(id);

    if (!company) {
      throw new ApiError("Empresa não encontrada.", 404, "COMPANY_NOT_FOUND");
    }

    if (data.cnpj && data.cnpj !== company.cnpj) {
      assertValidCnpj(data.cnpj);
      const existingCompany = await this.companiesRepository.findByCnpj(
        data.cnpj,
      );

      if (existingCompany) {
        throw new ApiError(
          "Já existe uma empresa cadastrada com este CNPJ.",
          409,
          "COMPANY_CNPJ_ALREADY_EXISTS",
        );
      }
    }

    return prisma.$transaction(async (tx) => {
      const updated = await this.companiesRepository.update(id, data, tx);
      const changes = diffFields(companyAuditView(company), companyAuditView(updated), COMPANY_AUDIT_FIELDS);
      if (changes) {
        await recordAudit(tx, actor, { action: AUDIT_ACTIONS.COMPANY_UPDATED, entityType: AUDIT_ENTITIES.COMPANY, entityId: id, changes });
      }
      return updated;
    });
  }

  async delete(id: string, actor: AuditActor) {
    const company = await this.companiesRepository.findById(id);

    if (!company) {
      throw new ApiError("Empresa não encontrada.", 404, "COMPANY_NOT_FOUND");
    }

    const hasContacts = company.contacts.length > 0;
    const hasOpportunities = company.opportunities.length > 0;

    if (hasContacts && hasOpportunities) {
      throw new ApiError(
        "Não é possível excluir esta empresa porque existem contatos e oportunidades associados.",
        409,
        "COMPANY_HAS_ASSOCIATED_RELATIONS",
      );
    }

    if (hasContacts) {
      throw new ApiError(
        "Não é possível excluir esta empresa porque existem contatos associados.",
        409,
        "COMPANY_HAS_ASSOCIATED_CONTACTS",
      );
    }

    if (hasOpportunities) {
      throw new ApiError(
        "Não é possível excluir esta empresa porque existem oportunidades associadas.",
        409,
        "COMPANY_HAS_ASSOCIATED_OPPORTUNITIES",
      );
    }

    return prisma.$transaction(async (tx) => {
      // O registro sobrevive à exclusão: guarda o último estado conhecido.
      await recordAudit(tx, actor, {
        action: AUDIT_ACTIONS.COMPANY_DELETED,
        entityType: AUDIT_ENTITIES.COMPANY,
        entityId: id,
        changes: diffFields(companyAuditView(company), null, COMPANY_AUDIT_FIELDS),
      });
      return this.companiesRepository.delete(id, tx);
    });
  }
}
