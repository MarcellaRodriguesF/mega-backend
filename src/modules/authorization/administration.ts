import type { Prisma } from "../../generated/prisma/client.js";

import { ApiError } from "../../shared/http/api-error.js";
import { PERMISSIONS } from "./authorization.permissions.js";

/**
 * Regras de administração (Entrega 3).
 *
 * Delegação: ninguém concede — diretamente ou por meio de um perfil — uma
 * permissão que não possui, nem gerencia usuário/perfil com permissões além
 * das suas. Não é uma matriz nova: limita o alcance das permissões que já
 * existem (USERS_ACCESS e ACCESS_PROFILES_ACCESS) ao próprio nível de quem age.
 *
 * Administrador ativo: usuário ativo, com perfil ativo que tenha as duas
 * permissões administrativas (gerir usuários e gerir perfis). Definido por
 * capacidade, não pelo nome do perfil, que é editável.
 */
export const ADMINISTRATION_PERMISSIONS = [
  PERMISSIONS.USERS,
  PERMISSIONS.ACCESS_PROFILES,
] as const;

/**
 * Gestão de acessos (decisão da Etapa D, 28/12/2026): só o ADMINISTRADOR
 * administra usuários, perfis/permissões e consulta a auditoria. As três
 * permissões formam um pacote indivisível: um perfil tem todas (é um perfil
 * administrador) ou nenhuma. Combinado com a delegação (só concede quem
 * possui), nenhum perfil operacional recebe parte da gestão de acessos.
 */
export const ACCESS_MANAGEMENT_PERMISSIONS = [
  PERMISSIONS.USERS,
  PERMISSIONS.ACCESS_PROFILES,
  PERMISSIONS.AUDIT_LOGS,
] as const;

export function assertAccessManagementBundle(requested: Iterable<string>) {
  const codes = new Set(requested);
  const present = ACCESS_MANAGEMENT_PERMISSIONS.filter((code) => codes.has(code));
  if (present.length === 0 || present.length === ACCESS_MANAGEMENT_PERMISSIONS.length) return;
  throw new ApiError(
    "Gestão de usuários, de perfis e auditoria são concedidas juntas, apenas a perfis administradores.",
    422,
    "ACCESS_MANAGEMENT_BUNDLE",
    ACCESS_MANAGEMENT_PERMISSIONS.filter((code) => !codes.has(code)).map((code) => ({ field: "permissionCodes", message: code })),
  );
}

/** Chave fixa do advisory lock que serializa mudanças administrativas. */
const ADMINISTRATION_LOCK_KEY = 7_291_004_118n;

export function missingPermissions(
  actorCodes: ReadonlySet<string>,
  requested: Iterable<string>,
) {
  return [...new Set(requested)].filter((code) => !actorCodes.has(code)).sort();
}

export function assertCanDelegate(
  actorCodes: ReadonlySet<string>,
  requested: Iterable<string>,
  message = "Você não pode conceder permissões que não possui.",
) {
  const missing = missingPermissions(actorCodes, requested);
  if (!missing.length) return;
  throw new ApiError(
    message,
    403,
    "PERMISSION_DELEGATION_FORBIDDEN",
    missing.map((code) => ({ field: "permissionCodes", message: code })),
  );
}

/**
 * Serializa, até o fim da transação, toda operação que pode reduzir o número
 * de administradores. Com isso duas alterações simultâneas não conseguem,
 * cada uma enxergando a outra ainda ativa, remover os dois últimos.
 */
export async function lockAdministration(tx: Prisma.TransactionClient) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(${ADMINISTRATION_LOCK_KEY})::text AS locked`;
}

export function countActiveAdministrators(tx: Prisma.TransactionClient) {
  return tx.user.count({
    where: {
      status: "ACTIVE",
      accessProfile: {
        is: {
          status: "ACTIVE",
          AND: ADMINISTRATION_PERMISSIONS.map((code) => ({
            profilePermissions: { some: { permission: { code } } },
          })),
        },
      },
    },
  });
}

/** Chamar depois da alteração, dentro da mesma transação: falhar desfaz tudo. */
export async function assertAdministratorRemains(tx: Prisma.TransactionClient) {
  if ((await countActiveAdministrators(tx)) > 0) return;
  throw new ApiError(
    "A operação deixaria o sistema sem administrador ativo. Mantenha ao menos um usuário ativo com gestão de usuários e de perfis.",
    409,
    "LAST_ADMINISTRATOR",
  );
}
