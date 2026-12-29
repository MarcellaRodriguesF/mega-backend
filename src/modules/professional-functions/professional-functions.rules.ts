import { ApiError } from "../../shared/http/api-error.js";

/**
 * Chave de unicidade do nome: sem acento, minúsculas e espaços simples.
 * "Eletricista", "eletricista " e "ELETRICISTA" são a mesma função.
 */
export function professionalFunctionNameKey(name: string) {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Função de um usuário ao criar/editar:
 * - `undefined`: não muda; `null`: remove o vínculo;
 * - uma função desativada só é aceita se já for a do usuário (não é
 *   oferecida em novas seleções, mas quem já a tem continua com ela).
 */
export function assertSelectableFunction(
  selected: { id: string; isActive: boolean } | null,
  requestedId: string,
  currentId: string | null,
) {
  if (!selected) {
    throw new ApiError("Função profissional não encontrada.", 422, "PROFESSIONAL_FUNCTION_INVALID", [
      { field: "professionalFunctionId", message: "Selecione uma função profissional cadastrada." },
    ]);
  }
  if (!selected.isActive && requestedId !== currentId) {
    throw new ApiError("Esta função profissional está desativada.", 422, "PROFESSIONAL_FUNCTION_INACTIVE", [
      { field: "professionalFunctionId", message: "Selecione uma função profissional ativa." },
    ]);
  }
}
