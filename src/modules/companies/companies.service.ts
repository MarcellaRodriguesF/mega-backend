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

  async create(data: CreateCompanyInput) {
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

    return this.companiesRepository.create(data);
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

  async update(id: string, data: UpdateCompanyInput) {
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

    return this.companiesRepository.update(id, data);
  }

  async delete(id: string) {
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

    return this.companiesRepository.delete(id);
  }
}
