/**
 * Dados cadastrais normalizados, independentes do provedor. Nenhum dado de
 * sócios (QSA) é repassado: só informações da empresa.
 */
export interface CnpjCompanyData {
  cnpj: string;
  corporateName: string | null;
  tradeName: string | null;
  registrationStatus: string | null;
  registrationStatusDate: string | null;
  openingDate: string | null;
  legalNature: string | null;
  companySize: string | null;
  mainActivity: { code: string; description: string } | null;
  secondaryActivities: { code: string; description: string }[];
  address: {
    zipCode: string | null;
    street: string | null;
    number: string | null;
    complement: string | null;
    neighborhood: string | null;
    city: string | null;
    state: string | null;
  };
  phone: string | null;
  email: string | null;
}

export interface CnpjLookupResult {
  data: CnpjCompanyData;
  provider: string;
  /** Data/hora da consulta à fonte (ISO). */
  fetchedAt: string;
  cached: boolean;
}

/**
 * Resultado de um provedor: encontrado; não encontrado (para a consulta);
 * recusado (a fonte não reconhece o formato, ex.: CNPJ alfanumérico ainda não
 * suportado: tenta o próximo); ou falha (tenta o próximo).
 */
export type ProviderOutcome =
  | { kind: "found"; data: CnpjCompanyData }
  | { kind: "not_found" }
  | { kind: "rejected" }
  | { kind: "error"; reason: string };

export interface CnpjProvider {
  readonly name: string;
  /** Rótulo exibido ao usuário (fonte dos dados). */
  readonly label: string;
  lookup(cnpj: string, signal: AbortSignal): Promise<ProviderOutcome>;
}
