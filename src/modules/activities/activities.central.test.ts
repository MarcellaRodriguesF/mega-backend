import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { PERMISSIONS } from "../authorization/authorization.permissions.js";
import { canCompleteActivity, canExecuteActivity } from "./activities.authorization.js";
import {
  buildCentralWhere,
  resolveActivityDeadline,
  resolveCompleteBlock,
  resolveStartBlock,
} from "./activities.central.js";
import { presentDerived } from "./activities.presenter.js";

const today = new Date("2026-12-17T00:00:00.000Z");
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const inProgress = { status: "IN_PROGRESS" };

describe("situação do prazo da atividade", () => {
  it("classifica atrasada, vence hoje, no prazo e sem datas", () => {
    assert.deepEqual(resolveActivityDeadline({ status: "IN_PROGRESS", plannedEndAt: day("2026-12-14"), implementation: inProgress }, today), {
      status: "OVERDUE",
      daysOverdue: 3,
    });
    assert.equal(resolveActivityDeadline({ status: "NOT_STARTED", plannedEndAt: day("2026-12-17"), implementation: inProgress }, today).status, "DUE_TODAY");
    assert.equal(resolveActivityDeadline({ status: "NOT_STARTED", plannedEndAt: day("2026-12-18"), implementation: null }, today).status, "ON_TIME");
    assert.equal(resolveActivityDeadline({ status: "NOT_STARTED", plannedEndAt: null, implementation: inProgress }, today).status, "NO_DATES");
  });

  it("não mede prazo de concluída, em passagem ou de implantação encerrada", () => {
    const late = day("2026-12-01");
    assert.equal(resolveActivityDeadline({ status: "COMPLETED", plannedEndAt: late, implementation: inProgress }, today).status, "COMPLETED");
    assert.equal(resolveActivityDeadline({ status: "NOT_STARTED", plannedEndAt: late, implementation: { status: "WAITING_RECEIPT" } }, today).status, "AWAITING_HANDOFF");
    assert.equal(resolveActivityDeadline({ status: "NOT_STARTED", plannedEndAt: late, implementation: { status: "CANCELLED" } }, today).status, "IMPLEMENTATION_CLOSED");
  });
});

describe("impedimentos de execução", () => {
  const pending = [{ name: "Levantamento técnico" }];

  it("bloqueia início e conclusão com predecessora pendente, citando o nome", () => {
    const start = resolveStartBlock({ status: "NOT_STARTED", implementation: inProgress, pendingPredecessors: pending });
    assert.equal(start?.code, "ACTIVITY_DEPENDENCIES_BLOCKED");
    assert.match(start?.message ?? "", /Levantamento técnico/);
    const complete = resolveCompleteBlock({ status: "IN_PROGRESS", implementation: inProgress, pendingPredecessors: pending });
    assert.equal(complete?.code, "ACTIVITY_DEPENDENCIES_BLOCKED");
  });

  it("estado da implantação tem precedência sobre dependências", () => {
    assert.equal(resolveStartBlock({ status: "NOT_STARTED", implementation: { status: "WAITING_ASSIGNMENT" }, pendingPredecessors: pending })?.code, "IMPLEMENTATION_RECEIPT_REQUIRED");
    assert.equal(resolveCompleteBlock({ status: "IN_PROGRESS", implementation: { status: "CANCELLED" }, pendingPredecessors: [] })?.code, "IMPLEMENTATION_CLOSED");
  });

  it("libera atividade sem impedimentos, inclusive independente", () => {
    assert.equal(resolveStartBlock({ status: "NOT_STARTED", implementation: inProgress, pendingPredecessors: [] }), null);
    assert.equal(resolveCompleteBlock({ status: "NOT_STARTED", implementation: null, pendingPredecessors: [] }), null);
  });

  it("recusa concluir o que já foi concluído", () => {
    assert.equal(resolveCompleteBlock({ status: "COMPLETED", implementation: inProgress, pendingPredecessors: [] })?.code, "ACTIVITY_ALREADY_COMPLETED");
  });
});

describe("matriz de autorização atual", () => {
  const executor = [{ userId: "u1", role: "EXECUTOR" }];
  const supervisor = [{ userId: "u1", role: "SUPERVISOR" }];

  it("exige permissão e papel; gestão atua sem atribuição", () => {
    assert.equal(canExecuteActivity(new Set([PERMISSIONS.ACTIVITIES_EXECUTE]), "u1", executor), true);
    assert.equal(canExecuteActivity(new Set([PERMISSIONS.ACTIVITIES_EXECUTE]), "u1", supervisor), false);
    assert.equal(canExecuteActivity(new Set(), "u1", executor), false);
    assert.equal(canCompleteActivity(new Set([PERMISSIONS.ACTIVITIES_COMPLETE]), "u1", supervisor), true);
    // ACTIVITIES_COMPLETE sozinha não basta para executor (só para supervisor).
    assert.equal(canCompleteActivity(new Set([PERMISSIONS.ACTIVITIES_COMPLETE]), "u1", executor), false);
    assert.equal(canCompleteActivity(new Set([PERMISSIONS.ACTIVITIES_MANAGE]), "u9", []), true);
  });

  it("executor conclui somente atividades atribuídas a ele (Etapa D)", () => {
    const execute = new Set([PERMISSIONS.ACTIVITIES_EXECUTE]);
    assert.equal(canCompleteActivity(execute, "u1", executor), true);
    assert.equal(canCompleteActivity(execute, "u2", executor), false, "atribuída a outra pessoa");
    assert.equal(canCompleteActivity(execute, "u1", supervisor), false, "supervisor precisa de ACTIVITIES_COMPLETE");
    assert.equal(canCompleteActivity(execute, "u1", []), false, "sem atribuição");
    assert.equal(canCompleteActivity(new Set(), "u1", executor), false, "sem permissão de execução");
  });

  it("apresenta ação não autorizada sem botão e autorizada com motivo de bloqueio", () => {
    const derived = presentDerived(
      {
        id: "a1",
        name: "Instalação",
        status: "NOT_STARTED",
        plannedEndAt: null,
        companyId: null,
        companyTradeName: null,
        unitId: null,
        unitName: null,
        implementationId: "i1",
        implementation: { id: "i1", name: "Impl", status: "IN_PROGRESS", companyId: "c1", companyTradeName: "Cliente", unitId: null, unitName: null },
        assignments: [{ id: "as1", userId: "u1", userName: "Exec", role: "EXECUTOR" }],
        predecessors: [{ id: "d1", predecessor: { id: "a0", name: "Projeto", status: "IN_PROGRESS" } }],
      },
      { id: "u1", codes: new Set([PERMISSIONS.ACTIVITIES_EXECUTE]) },
      today,
    );
    assert.equal(derived.actions.start.authorized, true);
    assert.equal(derived.actions.start.available, false);
    assert.equal(derived.actions.start.reasonCode, "ACTIVITY_DEPENDENCIES_BLOCKED");
    // Etapa D: o executor atribuído pode concluir, mas a dependência pendente bloqueia.
    assert.equal(derived.actions.complete.authorized, true);
    assert.equal(derived.actions.complete.available, false);
    assert.equal(derived.actions.complete.reasonCode, "ACTIVITY_DEPENDENCIES_BLOCKED");
    assert.equal(derived.dependencies.blocked, true);
    assert.deepEqual(derived.company, { id: "c1", name: "Cliente" });
  });
});

describe("filtros combinados", () => {
  it("omite somente a dimensão pedida na contagem facetada", () => {
    const filters = {
      scope: "all" as const,
      assignee: "MINE" as const,
      status: "IN_PROGRESS" as const,
      situation: "OVERDUE" as const,
      implementationId: "11111111-1111-4111-8111-111111111111",
    };
    const full = JSON.stringify(buildCentralWhere(filters, "u1", today));
    const withoutStatus = JSON.stringify(buildCentralWhere(filters, "u1", today, "status"));
    assert.match(full, /},{"status":"IN_PROGRESS"}/);
    assert.doesNotMatch(withoutStatus, /},{"status":"IN_PROGRESS"}/);
    assert.match(withoutStatus, /"userId":"u1"/);
    assert.match(withoutStatus, /11111111-1111-4111-8111-111111111111/);
  });

  it("sem filtros devolve where vazio", () => {
    assert.deepEqual(buildCentralWhere({ scope: "all", assignee: "ALL" }, "u1", today), {});
  });
});
