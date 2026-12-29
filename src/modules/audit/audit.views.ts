/**
 * Campos de cada cadastro que entram na trilha de auditoria (lista de
 * permissão). Relações carregadas (contatos, documentos, oportunidades…) e
 * carimbos de data automáticos ficam de fora.
 */

type AnyRecord = Record<string, unknown>;

const ADDRESS_FIELDS = ["zipCode", "street", "number", "complement", "neighborhood", "city", "state", "latitude", "longitude"] as const;

export const COMPANY_AUDIT_FIELDS = ["corporateName", "tradeName", "cnpj", "relationshipStage", "status", "observations", "address"] as const;
export const UNIT_AUDIT_FIELDS = ["companyId", "name", "type", "status", "observations", "address"] as const;
export const PROVIDER_AUDIT_FIELDS = ["name", "phone", "status", "observations"] as const;
export const CONNECTIVITY_AUDIT_FIELDS = [
  "unitId",
  "providerId",
  "name",
  "technology",
  "status",
  "publicIp",
  "gatewayIp",
  "localIp",
  "wanIp",
  "monitoringEnabled",
  "networkName",
  "downloadCapacityMbps",
  "uploadCapacityMbps",
  "responseTimeMs",
  "throughputMbps",
  "rxSignalDbm",
  "slaPercentage",
  "mttrHours",
  "serviceStartDate",
  "serviceEndDate",
  "observations",
] as const;

function pick(record: AnyRecord | null | undefined, fields: readonly string[]) {
  if (!record) return null;
  const result: AnyRecord = {};
  for (const field of fields) result[field] = record[field] ?? null;
  return result;
}

function timeOf(value: unknown) {
  const time = value instanceof Date ? value.getTime() : new Date(String(value ?? "")).getTime();
  return Number.isNaN(time) ? Number.MAX_SAFE_INTEGER : time;
}

/** Endereço principal da empresa (ou o mais antigo), como o repositório o mantém. */
function primaryAddress(addresses: unknown) {
  if (!Array.isArray(addresses) || addresses.length === 0) return null;
  const list = addresses as AnyRecord[];
  const chosen =
    list.find((address) => address.isPrimary === true) ??
    [...list].sort((a, b) => timeOf(a.createdAt) - timeOf(b.createdAt))[0];
  return pick(chosen, ADDRESS_FIELDS);
}

export function companyAuditView(company: AnyRecord | null | undefined) {
  if (!company) return null;
  return { ...pick(company, COMPANY_AUDIT_FIELDS), address: primaryAddress(company.addresses) };
}

export function unitAuditView(unit: AnyRecord | null | undefined) {
  if (!unit) return null;
  return { ...pick(unit, UNIT_AUDIT_FIELDS), address: pick(unit.address as AnyRecord | null, [...ADDRESS_FIELDS, "areaType"]) };
}

export function providerAuditView(provider: AnyRecord | null | undefined) {
  return pick(provider, PROVIDER_AUDIT_FIELDS);
}

export function connectivityAuditView(connectivity: AnyRecord | null | undefined) {
  return pick(connectivity, CONNECTIVITY_AUDIT_FIELDS);
}
