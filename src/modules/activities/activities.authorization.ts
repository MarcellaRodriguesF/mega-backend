import { AuthorizationRepository } from "../authorization/authorization.repository.js";
import { PERMISSIONS } from "../authorization/authorization.permissions.js";
import { ApiError } from "../../shared/http/api-error.js";

export interface Actor {
  id: string;
  accessProfileId: string;
}

export interface AssignmentRef {
  userId: string;
  role: string;
}

const authorizationRepository = new AuthorizationRepository();

export async function permissionCodesOf(actor: Actor): Promise<ReadonlySet<string>> {
  const codes = await authorizationRepository.findPermissionCodesByProfileId(
    actor.accessProfileId,
  );
  return new Set(codes);
}

function forbidden(message: string, code: string): never {
  throw new ApiError(message, 403, code);
}

/**
 * Quem inicia e conclui (decisão da Etapa D, 28/12/2026):
 * - iniciar: ACTIVITIES_MANAGE (gestão da equipe), ou ACTIVITIES_EXECUTE +
 *   atribuição como EXECUTOR;
 * - concluir: ACTIVITIES_MANAGE, ou ACTIVITIES_COMPLETE + atribuição como
 *   SUPERVISOR, ou ACTIVITIES_EXECUTE + atribuição como EXECUTOR (o executor
 *   conclui somente o que foi atribuído a ele).
 * Dependências e requisitos continuam valendo (resolveStartBlock/
 * resolveCompleteBlock). O responsável geral da implantação não recebe
 * poderes automáticos.
 */
export function canExecuteActivity(
  codes: ReadonlySet<string>,
  actorId: string,
  assignments: AssignmentRef[],
) {
  if (codes.has(PERMISSIONS.ACTIVITIES_MANAGE)) return true;
  return (
    codes.has(PERMISSIONS.ACTIVITIES_EXECUTE) &&
    assignments.some((item) => item.userId === actorId && item.role === "EXECUTOR")
  );
}

export function canCompleteActivity(
  codes: ReadonlySet<string>,
  actorId: string,
  assignments: AssignmentRef[],
) {
  if (codes.has(PERMISSIONS.ACTIVITIES_MANAGE)) return true;
  const assignedAs = (role: string) => assignments.some((item) => item.userId === actorId && item.role === role);
  return (
    (codes.has(PERMISSIONS.ACTIVITIES_COMPLETE) && assignedAs("SUPERVISOR")) ||
    (codes.has(PERMISSIONS.ACTIVITIES_EXECUTE) && assignedAs("EXECUTOR"))
  );
}

export async function assertCanExecute(actor: Actor, assignments: AssignmentRef[]) {
  if (canExecuteActivity(await permissionCodesOf(actor), actor.id, assignments)) return;
  forbidden(
    "Você precisa da permissão de execução e estar atribuído como executor.",
    "ACTIVITY_EXECUTE_FORBIDDEN",
  );
}

export async function assertCanComplete(actor: Actor, assignments: AssignmentRef[]) {
  if (canCompleteActivity(await permissionCodesOf(actor), actor.id, assignments)) return;
  forbidden(
    "Você só pode concluir atividades atribuídas a você (como executor ou supervisor).",
    "ACTIVITY_COMPLETE_FORBIDDEN",
  );
}
