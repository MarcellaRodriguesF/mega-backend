import type { CnpjProvider, ProviderOutcome } from "../cnpj-lookup.types.js";
import { PROVIDER_HEADERS, cnae, digits, email, isoDate, phone, state, text } from "./normalize.js";

/**
 * CNPJá — acesso público (https://cnpja.com/docs/api/public-access). Sem
 * chave; limite por IP de origem; oferecido como cortesia, revogável, sem
 * SLA. Usado como reserva da BrasilAPI.
 */
interface CnpjaOffice {
  taxId?: string;
  alias?: string | null;
  founded?: string;
  statusDate?: string;
  status?: { text?: string };
  company?: { name?: string; nature?: { text?: string }; size?: { text?: string; acronym?: string } };
  address?: { street?: string; number?: string; details?: string | null; district?: string; zip?: string; city?: string; state?: string };
  phones?: { area?: string; number?: string }[];
  emails?: { address?: string }[];
  mainActivity?: { id?: number; text?: string };
  sideActivities?: { id?: number; text?: string }[];
}

export class CnpjaProvider implements CnpjProvider {
  readonly name = "cnpja";
  readonly label = "CNPJá (dados da Receita Federal)";

  constructor(private readonly baseUrl = process.env.CNPJ_CNPJA_URL?.trim() || "https://open.cnpja.com/office") {}

  async lookup(cnpj: string, signal: AbortSignal): Promise<ProviderOutcome> {
    const response = await fetch(`${this.baseUrl}/${encodeURIComponent(cnpj)}`, { signal, headers: PROVIDER_HEADERS });
    if (response.status === 404) return { kind: "not_found" };
    // CNPJ já validado aqui: 400 significa que a fonte não reconhece o formato.
    if (response.status === 400) return { kind: "rejected" };
    if (!response.ok) return { kind: "error", reason: `HTTP ${response.status}` };
    const body = (await response.json()) as CnpjaOffice;
    if (!body?.taxId) return { kind: "error", reason: "resposta sem CNPJ" };
    const mainCode = cnae(body.mainActivity?.id);
    const firstPhone = body.phones?.[0];
    return {
      kind: "found",
      data: {
        cnpj,
        corporateName: text(body.company?.name),
        tradeName: text(body.alias),
        registrationStatus: text(body.status?.text)?.toUpperCase() ?? null,
        registrationStatusDate: isoDate(body.statusDate),
        openingDate: isoDate(body.founded),
        legalNature: text(body.company?.nature?.text),
        companySize: text(body.company?.size?.text),
        mainActivity: mainCode ? { code: mainCode, description: text(body.mainActivity?.text) ?? "" } : null,
        secondaryActivities: (body.sideActivities ?? [])
          .map((item) => ({ code: cnae(item.id), description: text(item.text) ?? "" }))
          .filter((item): item is { code: string; description: string } => Boolean(item.code)),
        address: {
          zipCode: digits(body.address?.zip, 8),
          street: text(body.address?.street),
          number: text(body.address?.number),
          complement: text(body.address?.details),
          neighborhood: text(body.address?.district),
          city: text(body.address?.city),
          state: state(body.address?.state),
        },
        phone: firstPhone ? phone(`${firstPhone.area ?? ""}${firstPhone.number ?? ""}`) : null,
        email: email(body.emails?.[0]?.address),
      },
    };
  }
}
