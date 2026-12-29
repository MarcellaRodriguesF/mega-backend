/**
 * Regras puras da trilha de auditoria: o que é registrado e como.
 *
 * Só campos listados explicitamente entram no registro (lista de permissão),
 * e chaves sensíveis são descartadas mesmo se listadas por engano.
 */

export type AuditValue = string | number | boolean | null | AuditValue[] | { [key: string]: AuditValue };
export type AuditChanges = Record<string, { from: AuditValue; to: AuditValue }>;

const SENSITIVE_KEY = /pass(word)?|hash|token|secret/i;

export function isSensitiveKey(key: string) {
  return SENSITIVE_KEY.test(key);
}

/** Converte valores do Prisma (Date, Decimal, objetos aninhados) em JSON estável. */
export function normalizeAuditValue(value: unknown): AuditValue {
  if (value === undefined || value === null) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
  if (typeof value === "bigint") return value.toString();
  if (Array.isArray(value)) return value.map(normalizeAuditValue);
  if (typeof value === "object") {
    const candidate = value as { toJSON?: () => unknown; constructor?: { name?: string } };
    if (candidate.constructor?.name === "Decimal" && typeof candidate.toJSON === "function") {
      return String(candidate.toJSON());
    }
    const result: Record<string, AuditValue> = {};
    for (const key of Object.keys(value as object).sort()) {
      if (isSensitiveKey(key)) continue;
      result[key] = normalizeAuditValue((value as Record<string, unknown>)[key]);
    }
    return result;
  }
  return String(value);
}

/**
 * Campos alterados entre dois estados, limitado aos `fields` informados.
 * Retorna null quando nada mudou.
 */
export function diffFields(
  before: Record<string, unknown> | null | undefined,
  after: Record<string, unknown> | null | undefined,
  fields: readonly string[],
): AuditChanges | null {
  const changes: AuditChanges = {};
  for (const field of fields) {
    if (isSensitiveKey(field)) continue;
    const from = normalizeAuditValue(before?.[field]);
    const to = normalizeAuditValue(after?.[field]);
    if (JSON.stringify(from) !== JSON.stringify(to)) changes[field] = { from, to };
  }
  return Object.keys(changes).length ? changes : null;
}

/** Estado inicial (criação) ou final (exclusão) como mudança a partir de/para nulo. */
export function snapshotFields(
  record: Record<string, unknown>,
  fields: readonly string[],
  direction: "created" | "deleted",
): AuditChanges | null {
  return direction === "created" ? diffFields(null, record, fields) : diffFields(record, null, fields);
}

/** Permissões adicionadas e removidas de um perfil, em ordem alfabética. */
export function permissionDelta(before: readonly string[], after: readonly string[]) {
  const previous = new Set(before);
  const next = new Set(after);
  return {
    added: [...next].filter((code) => !previous.has(code)).sort(),
    removed: [...previous].filter((code) => !next.has(code)).sort(),
  };
}
