import type { CnpjProvider, ProviderOutcome } from "../cnpj-lookup.types.js";
import { PROVIDER_HEADERS, cnae, digits, email, isoDate, phone, state, street, text } from "./normalize.js";

/**
 * BrasilAPI (https://brasilapi.com.br/docs#tag/CNPJ). Gratuita, sem chave,
 * código aberto. Não publica limite de requisições nem SLA: uso com cache,
 * limite por usuário e provedor reserva.
 */
interface BrasilApiCnpj {
  cnpj?: string;
  razao_social?: string;
  nome_fantasia?: string;
  descricao_situacao_cadastral?: string;
  data_situacao_cadastral?: string;
  data_inicio_atividade?: string;
  natureza_juridica?: string;
  porte?: string;
  cnae_fiscal?: number;
  cnae_fiscal_descricao?: string;
  cnaes_secundarios?: { codigo?: number; descricao?: string }[];
  descricao_tipo_de_logradouro?: string;
  logradouro?: string;
  numero?: string;
  complemento?: string;
  bairro?: string;
  cep?: string;
  municipio?: string;
  uf?: string;
  ddd_telefone_1?: string;
  email?: string | null;
}

export class BrasilApiProvider implements CnpjProvider {
  readonly name = "brasilapi";
  readonly label = "BrasilAPI (dados da Receita Federal)";

  constructor(private readonly baseUrl = process.env.CNPJ_BRASILAPI_URL?.trim() || "https://brasilapi.com.br/api/cnpj/v1") {}

  async lookup(cnpj: string, signal: AbortSignal): Promise<ProviderOutcome> {
    const response = await fetch(`${this.baseUrl}/${encodeURIComponent(cnpj)}`, { signal, headers: PROVIDER_HEADERS });
    if (response.status === 404) return { kind: "not_found" };
    // CNPJ já validado aqui: 400 significa que a fonte não reconhece o formato.
    if (response.status === 400) return { kind: "rejected" };
    if (!response.ok) return { kind: "error", reason: `HTTP ${response.status}` };
    const body = (await response.json()) as BrasilApiCnpj;
    if (!body?.cnpj) return { kind: "error", reason: "resposta sem CNPJ" };
    const mainCode = cnae(body.cnae_fiscal);
    return {
      kind: "found",
      data: {
        cnpj,
        corporateName: text(body.razao_social),
        tradeName: text(body.nome_fantasia),
        registrationStatus: text(body.descricao_situacao_cadastral),
        registrationStatusDate: isoDate(body.data_situacao_cadastral),
        openingDate: isoDate(body.data_inicio_atividade),
        legalNature: text(body.natureza_juridica),
        companySize: text(body.porte),
        mainActivity: mainCode ? { code: mainCode, description: text(body.cnae_fiscal_descricao) ?? "" } : null,
        secondaryActivities: (body.cnaes_secundarios ?? [])
          .map((item) => ({ code: cnae(item.codigo), description: text(item.descricao) ?? "" }))
          .filter((item): item is { code: string; description: string } => Boolean(item.code)),
        address: {
          zipCode: digits(body.cep, 8),
          street: street(body.descricao_tipo_de_logradouro, body.logradouro),
          number: text(body.numero),
          complement: text(body.complemento),
          neighborhood: text(body.bairro),
          city: text(body.municipio),
          state: state(body.uf),
        },
        phone: phone(body.ddd_telefone_1),
        email: email(body.email),
      },
    };
  }
}
