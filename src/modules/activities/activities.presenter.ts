import { canCompleteActivity, canExecuteActivity } from "./activities.authorization.js";
import {
  resolveActivityDeadline,
  resolveCompleteBlock,
  resolveStartBlock,
  type ExecutionBlock,
} from "./activities.central.js";

export interface AssignmentLike {
  id: string;
  userId: string;
  userName: string;
  role: string;
  /** Função profissional atual do usuário (somente exibição). */
  user?: { professionalFunction: { name: string } | null } | null;
}

const functionOf = (item: AssignmentLike) => item.user?.professionalFunction?.name ?? null;

export interface DependencyLike {
  id: string;
  predecessor: { id: string; name: string; status: string };
}

export interface ImplementationLike {
  id: string;
  name: string;
  status: string;
  companyId: string | null;
  companyTradeName: string | null;
  unitId: string | null;
  unitName: string | null;
}

export interface PresentableActivity {
  id: string;
  name: string;
  status: string;
  plannedEndAt: Date | null;
  companyId: string | null;
  companyTradeName: string | null;
  unitId: string | null;
  unitName: string | null;
  implementationId: string | null;
  implementation: ImplementationLike | null;
  assignments: AssignmentLike[];
  predecessors: DependencyLike[];
}

export interface Viewer {
  id: string;
  codes: ReadonlySet<string>;
}

function action(authorized: boolean, block: ExecutionBlock | null) {
  return {
    authorized,
    available: authorized && block === null,
    reason: block?.message ?? null,
    reasonCode: block?.code ?? null,
  };
}

/** Campos derivados comuns à listagem e ao detalhe. */
export function presentDerived(activity: PresentableActivity, viewer: Viewer, today: Date) {
  const pendingPredecessors = activity.predecessors
    .filter((item) => item.predecessor.status !== "COMPLETED")
    .map((item) => ({ dependencyId: item.id, ...item.predecessor }));
  const satisfiedPredecessors = activity.predecessors
    .filter((item) => item.predecessor.status === "COMPLETED")
    .map((item) => ({ dependencyId: item.id, ...item.predecessor }));
  const executionContext = {
    status: activity.status,
    implementation: activity.implementation,
    pendingPredecessors,
  };
  const deadline = resolveActivityDeadline(activity, today);
  const executors = activity.assignments
    .filter((item) => item.role === "EXECUTOR")
    .map((item) => ({ assignmentId: item.id, userId: item.userId, userName: item.userName, professionalFunction: functionOf(item) }));
  const supervisorAssignment = activity.assignments.find((item) => item.role === "SUPERVISOR");

  // Cliente/unidade: valores capturados na atividade; na falta, os da implantação.
  const companyId = activity.companyId ?? activity.implementation?.companyId ?? null;
  const companyName = activity.companyTradeName ?? activity.implementation?.companyTradeName ?? null;
  const unitId = activity.unitId ?? activity.implementation?.unitId ?? null;
  const unitName = activity.unitName ?? activity.implementation?.unitName ?? null;

  return {
    company: companyId || companyName ? { id: companyId, name: companyName } : null,
    unit: unitId || unitName ? { id: unitId, name: unitName } : null,
    executors,
    supervisor: supervisorAssignment
      ? {
          assignmentId: supervisorAssignment.id,
          userId: supervisorAssignment.userId,
          userName: supervisorAssignment.userName,
          professionalFunction: functionOf(supervisorAssignment),
        }
      : null,
    deadline,
    dependencies: {
      total: activity.predecessors.length,
      blocked: activity.status !== "COMPLETED" && pendingPredecessors.length > 0,
      pending: pendingPredecessors,
      satisfied: satisfiedPredecessors,
    },
    actions: {
      start: action(
        canExecuteActivity(viewer.codes, viewer.id, activity.assignments),
        resolveStartBlock(executionContext),
      ),
      complete: action(
        canCompleteActivity(viewer.codes, viewer.id, activity.assignments),
        resolveCompleteBlock(executionContext),
      ),
    },
  };
}

export function toCentralItem<
  T extends PresentableActivity & {
    description: string | null;
    startedAt: Date | null;
    completedAt: Date | null;
    plannedStartAt: Date | null;
    plannedDurationDays: number | null;
    planningNotes: string | null;
    stage: { id: string; name: string } | null;
  },
>(item: T, viewer: Viewer, today: Date) {
  return {
    id: item.id,
    name: item.name,
    description: item.description,
    status: item.status,
    startedAt: item.startedAt,
    completedAt: item.completedAt,
    plannedStartAt: item.plannedStartAt,
    plannedEndAt: item.plannedEndAt,
    plannedDurationDays: item.plannedDurationDays,
    planningNotes: item.planningNotes,
    // Campos anteriores mantidos para compatibilidade do contrato.
    companyId: item.companyId,
    companyTradeName: item.companyTradeName,
    unitId: item.unitId,
    unitName: item.unitName,
    implementation: item.implementation
      ? { id: item.implementation.id, name: item.implementation.name, status: item.implementation.status }
      : null,
    stage: item.stage,
    assignments: item.assignments,
    independent: item.implementationId === null,
    ...presentDerived(item, viewer, today),
  };
}
