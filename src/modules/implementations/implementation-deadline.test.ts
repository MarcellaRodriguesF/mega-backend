import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { deadlineWhere, operationalToday, resolveDeadline } from "./implementation-deadline.js";

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe("situação do prazo da implantação", () => {
  const today = day("2026-12-17");

  it("calcula hoje no fuso de São Paulo, não em UTC", () => {
    // 22h em Brasília = 01h UTC do dia seguinte: ainda é dia 17 na operação.
    assert.deepEqual(operationalToday(new Date("2026-12-18T01:00:00.000Z")), day("2026-12-17"));
    assert.deepEqual(operationalToday(new Date("2026-12-18T03:00:00.000Z")), day("2026-12-18"));
  });

  it("mede atraso apenas em andamento, pela previsão operacional atual", () => {
    assert.deepEqual(resolveDeadline({ status: "IN_PROGRESS", currentExpectedCompletionAt: day("2026-12-10") }, today), { status: "OVERDUE", daysOverdue: 7 });
    assert.deepEqual(resolveDeadline({ status: "IN_PROGRESS", currentExpectedCompletionAt: day("2026-12-17") }, today), { status: "ON_TIME", daysOverdue: null });
    assert.deepEqual(resolveDeadline({ status: "IN_PROGRESS", currentExpectedCompletionAt: null }, today), { status: "NO_FORECAST", daysOverdue: null });
  });

  it("não classifica prazo em passagem, concluída ou cancelada", () => {
    const past = day("2026-01-01");
    assert.equal(resolveDeadline({ status: "WAITING_ASSIGNMENT", currentExpectedCompletionAt: past }, today).status, "AWAITING_HANDOFF");
    assert.equal(resolveDeadline({ status: "WAITING_RECEIPT", currentExpectedCompletionAt: past }, today).status, "AWAITING_HANDOFF");
    assert.equal(resolveDeadline({ status: "COMPLETED", currentExpectedCompletionAt: past }, today).status, "COMPLETED");
    assert.equal(resolveDeadline({ status: "CANCELLED", currentExpectedCompletionAt: past }, today).status, "CANCELLED");
  });

  it("gera filtros de banco coerentes com a classificação", () => {
    assert.deepEqual(deadlineWhere("OVERDUE", today), { status: "IN_PROGRESS", currentExpectedCompletionAt: { lt: today } });
    assert.deepEqual(deadlineWhere("ON_TIME", today), { status: "IN_PROGRESS", currentExpectedCompletionAt: { gte: today } });
    assert.deepEqual(deadlineWhere("NO_FORECAST", today), { status: "IN_PROGRESS", currentExpectedCompletionAt: null });
    assert.deepEqual(deadlineWhere("COMPLETED", today), { status: "COMPLETED" });
  });
});
