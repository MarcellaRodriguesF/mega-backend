/**
 * CNPJ numérico e alfanumérico (Receita Federal, novos registros a partir de
 * julho de 2026).
 *
 * Formato: 12 caracteres alfanuméricos (raiz + ordem) e 2 dígitos
 * verificadores numéricos. Cálculo oficial: cada caractere vale o código
 * ASCII menos 48 ("0"–"9" → 0–9, "A" → 17 … "Z" → 42); módulo 11 com pesos
 * 2 a 9 da direita para a esquerda; resto < 2 → 0, senão 11 − resto.
 * O CNPJ numérico é o caso particular em que todos os caracteres são dígitos.
 */

const BODY = /^[0-9A-Z]{12}$/;
const FULL = /^[0-9A-Z]{12}[0-9]{2}$/;

/** Remove pontuação e espaços e passa para maiúsculas (aceita com ou sem máscara). */
export function normalizeCnpj(value: string | null | undefined) {
  return (value ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "");
}

function checkDigit(body: string) {
  let sum = 0;
  let weight = 2;
  for (let index = body.length - 1; index >= 0; index -= 1) {
    sum += (body.charCodeAt(index) - 48) * weight;
    weight = weight === 9 ? 2 : weight + 1;
  }
  const rest = sum % 11;
  return rest < 2 ? 0 : 11 - rest;
}

/** Calcula os dois dígitos verificadores para os 12 primeiros caracteres. */
export function cnpjCheckDigits(body: string) {
  const normalized = normalizeCnpj(body);
  if (!BODY.test(normalized)) throw new Error("A base do CNPJ deve ter 12 caracteres alfanuméricos.");
  const first = checkDigit(normalized);
  const second = checkDigit(`${normalized}${first}`);
  return `${first}${second}`;
}

/** Tem o formato de CNPJ (14 caracteres, 2 últimos numéricos), sem checar os dígitos. */
export function hasCnpjShape(value: string | null | undefined) {
  return FULL.test(normalizeCnpj(value));
}

export function isValidCnpj(value: string | null | undefined) {
  const normalized = normalizeCnpj(value);
  if (!FULL.test(normalized)) return false;
  // Sequências repetidas (00000000000000, 11111111111111…) passam no cálculo, mas não são válidas.
  if (/^(.)\1{13}$/.test(normalized)) return false;
  return cnpjCheckDigits(normalized.slice(0, 12)) === normalized.slice(12);
}

export function formatCnpj(value: string | null | undefined) {
  const normalized = normalizeCnpj(value);
  if (normalized.length !== 14) return normalized;
  return `${normalized.slice(0, 2)}.${normalized.slice(2, 5)}.${normalized.slice(5, 8)}/${normalized.slice(8, 12)}-${normalized.slice(12)}`;
}

/** Para logs: mantém só a raiz parcial (sem expor o CNPJ completo). */
export function maskCnpj(value: string | null | undefined) {
  const normalized = normalizeCnpj(value);
  return normalized.length >= 4 ? `${normalized.slice(0, 4)}**********` : "****";
}
