import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * Identidade institucional usada no PDF do Diário de Obra. Valores padrão
 * extraídos do relatório de referência da MEGA (Relatório Diário de Obras
 * 08-2026); podem ser substituídos por variáveis de ambiente sem alterar código.
 */
export const COMPANY_BRANDING = {
  name: process.env.PDF_COMPANY_NAME?.trim() || "MEGA SOLUÇÕES",
  address:
    process.env.PDF_COMPANY_ADDRESS?.trim() ||
    "Rua Iraí de Minas, N. 15, Complemento: SALA 02, Daniel Fonseca, Uberlândia, MG, 38400-315",
  cnpj: process.env.PDF_COMPANY_CNPJ?.trim() || "33954219000189",
};

export function formatCnpj(value: string) {
  const digits = value.replace(/\D/g, "");
  if (digits.length !== 14) return value;
  return digits.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
}

/**
 * Logo em mega-backend/assets/branding. O caminho relativo vale tanto para
 * src/ (tsx) quanto para dist/ (build), que ficam no mesmo nível.
 */
export function resolveLogoPath(): string | null {
  const candidates = [
    process.env.PDF_LOGO_PATH?.trim(),
    fileURLToPath(new URL("../../../assets/branding/logo-mega.png", import.meta.url)),
  ].filter((value): value is string => Boolean(value));
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}
