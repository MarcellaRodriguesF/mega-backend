/** Utilitários de normalização comuns aos provedores. */

/**
 * Cabeçalhos das consultas. Algumas fontes recusam (403) o agente padrão do
 * Node; o identificador é genérico da aplicação, sem dados de pessoas.
 */
export const PROVIDER_HEADERS = {
  accept: "application/json",
  "user-agent": process.env.CNPJ_LOOKUP_USER_AGENT?.trim() || "MEGA-Platform/1.0 (consulta de CNPJ)",
};

export function text(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const result = String(value).replace(/\s+/g, " ").trim();
  return result ? result : null;
}

export function digits(value: unknown, length?: number): string | null {
  const result = typeof value === "string" || typeof value === "number" ? String(value).replace(/\D/g, "") : "";
  if (!result) return null;
  if (length && result.length !== length) return null;
  return result;
}

/** CNAE no formato 0000-0/00 a partir de 7 dígitos. */
export function cnae(value: unknown): string | null {
  const code = digits(value, 7);
  return code ? `${code.slice(0, 4)}-${code.slice(4, 5)}/${code.slice(5)}` : null;
}

/** Telefone brasileiro: (DD) NNNN-NNNN ou (DD) NNNNN-NNNN. */
export function phone(value: unknown): string | null {
  const number = digits(value);
  if (!number || number.length < 10 || number.length > 11) return null;
  const area = number.slice(0, 2);
  const local = number.slice(2);
  return `(${area}) ${local.slice(0, local.length - 4)}-${local.slice(-4)}`;
}

export function email(value: unknown): string | null {
  const result = text(value)?.toLowerCase() ?? null;
  return result && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result) ? result : null;
}

export function isoDate(value: unknown): string | null {
  const result = text(value);
  return result && /^\d{4}-\d{2}-\d{2}/.test(result) ? result.slice(0, 10) : null;
}

export function state(value: unknown): string | null {
  const result = text(value)?.toUpperCase() ?? null;
  return result && /^[A-Z]{2}$/.test(result) ? result : null;
}

/** "QUADRA" + "SAUN QUADRA 5" → "QUADRA SAUN QUADRA 5" (sem repetir o tipo quando já vem no nome). */
export function street(type: unknown, name: unknown): string | null {
  const kind = text(type);
  const value = text(name);
  if (!value) return null;
  if (!kind || value.toUpperCase().startsWith(kind.toUpperCase())) return value;
  return `${kind} ${value}`;
}
