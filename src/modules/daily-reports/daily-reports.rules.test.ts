import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  computeProgress,
  dailyReportActions,
  describeReportDate,
  groupPhotos,
  isFutureReportDate,
  numberActivities,
  resolveProgress,
  statusAfterContentSave,
  submitIssues,
  validateActivityTree,
  type DailyReportActionContext,
} from "./daily-reports.rules.js";
import { pdfSafe } from "./daily-reports.pdf.js";

describe("evolução (computeProgress)", () => {
  it("calcula pela razão realizada/orçada, limitada a 100%", () => {
    assert.equal(computeProgress({ status: "IN_PROGRESS", plannedQuantity: 10, executedQuantity: 4.5 }), 45);
    assert.equal(computeProgress({ status: "IN_PROGRESS", plannedQuantity: 3, executedQuantity: 1 }), 33.33);
    assert.equal(computeProgress({ status: "IN_PROGRESS", plannedQuantity: 10, executedQuantity: 15 }), 100);
  });

  it("orçada zero não é base: segue o status (caso do relatório de referência 0 / 1 = 100%)", () => {
    assert.equal(computeProgress({ status: "COMPLETED", plannedQuantity: 0, executedQuantity: 1 }), 100);
    assert.equal(computeProgress({ status: "NOT_EXECUTED", plannedQuantity: 0, executedQuantity: null }), 0);
    assert.equal(computeProgress({ status: "NOT_STARTED", plannedQuantity: null, executedQuantity: null }), 0);
  });

  it("sem base de cálculo em andamento/suspensa devolve null (informado pelo usuário)", () => {
    assert.equal(computeProgress({ status: "IN_PROGRESS", plannedQuantity: null, executedQuantity: 3 }), null);
    assert.equal(computeProgress({ status: "SUSPENDED", plannedQuantity: 0, executedQuantity: 0 }), null);
  });
});

describe("evolução gravada (resolveProgress)", () => {
  const base = { status: "IN_PROGRESS" as const, plannedQuantity: 10, executedQuantity: 5, canOverride: false };

  it("usa o cálculo quando não há pedido de ajuste", () => {
    assert.deepEqual(resolveProgress({ ...base, requestedPercent: 80, requestedManual: false }), { ok: true, progressPercent: 50, progressManual: false });
  });

  it("recusa ajuste manual sobre valor calculável sem permissão", () => {
    const result = resolveProgress({ ...base, requestedPercent: 80, requestedManual: true });
    assert.equal(result.ok, false);
  });

  it("aceita ajuste manual com permissão", () => {
    assert.deepEqual(resolveProgress({ ...base, canOverride: true, requestedPercent: 80, requestedManual: true }), { ok: true, progressPercent: 80, progressManual: true });
  });

  it("mantém ajuste manual já gravado quando outro usuário salva sem alterá-lo", () => {
    const result = resolveProgress({ ...base, requestedPercent: 80, requestedManual: true, existing: { progressPercent: 80, progressManual: true } });
    assert.deepEqual(result, { ok: true, progressPercent: 80, progressManual: true });
    assert.equal(resolveProgress({ ...base, requestedPercent: 70, requestedManual: true, existing: { progressPercent: 80, progressManual: true } }).ok, false);
  });

  it("sem base de cálculo, aceita o valor informado (limitado a 0–100)", () => {
    assert.deepEqual(resolveProgress({ status: "SUSPENDED", plannedQuantity: null, executedQuantity: null, requestedPercent: 130, requestedManual: false, canOverride: false }), { ok: true, progressPercent: 100, progressManual: false });
  });
});

describe("hierarquia de atividades", () => {
  it("aceita principal + subatividades e numera 1, 1.1, 1.2, 2", () => {
    const items = [
      { id: "a", parentId: null },
      { id: "b", parentId: "a" },
      { id: "c", parentId: "a" },
      { id: "d", parentId: null },
    ];
    assert.deepEqual(validateActivityTree(items), []);
    assert.deepEqual(numberActivities(items).map((item) => item.code), ["1", "1.1", "1.2", "2"]);
  });

  it("recusa ids repetidos, pai ausente, auto-referência e mais de um nível", () => {
    assert.equal(validateActivityTree([{ id: "a", parentId: null }, { id: "a", parentId: null }]).length, 1);
    assert.equal(validateActivityTree([{ id: "a", parentId: "x" }]).length, 1);
    assert.equal(validateActivityTree([{ id: "a", parentId: "a" }]).length, 1);
    assert.equal(validateActivityTree([{ id: "a", parentId: null }, { id: "b", parentId: "a" }, { id: "c", parentId: "b" }]).length, 1);
  });
});

describe("ações permitidas", () => {
  const ctx = (overrides: Partial<DailyReportActionContext> = {}): DailyReportActionContext => ({
    status: "IN_PROGRESS",
    deleted: false,
    everSubmitted: false,
    isCreator: true,
    implementationBlock: null,
    permissions: { edit: true, approve: false, rectify: false, manage: false, adjustProgress: false },
    ...overrides,
  });

  it("preenchimento só em estados editáveis", () => {
    for (const status of ["DRAFT", "IN_PROGRESS", "REJECTED", "RECTIFIED"] as const) assert.equal(dailyReportActions(ctx({ status })).edit.allowed, true, status);
    for (const status of ["IN_REVIEW", "APPROVED"] as const) {
      const state = dailyReportActions(ctx({ status })).edit;
      assert.equal(state.allowed, false, status);
      assert.equal(state.code, "DAILY_REPORT_INVALID_STATUS");
    }
  });

  it("sem permissão devolve FORBIDDEN; obra bloqueada devolve o código do ciclo de vida", () => {
    assert.equal(dailyReportActions(ctx({ permissions: { edit: false, approve: false, rectify: false, manage: false, adjustProgress: false } })).edit.code, "FORBIDDEN");
    const blocked = dailyReportActions(ctx({ implementationBlock: { code: "IMPLEMENTATION_CLOSED", message: "Encerrada." } })).edit;
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.code, "IMPLEMENTATION_CLOSED");
  });

  it("aprovação/reprovação só em análise e com permissão", () => {
    const approver = { edit: false, approve: true, rectify: false, manage: false, adjustProgress: false };
    assert.equal(dailyReportActions(ctx({ status: "IN_REVIEW", permissions: approver })).approve.allowed, true);
    assert.equal(dailyReportActions(ctx({ status: "IN_PROGRESS", permissions: approver })).approve.allowed, false);
    assert.equal(dailyReportActions(ctx({ status: "IN_REVIEW" })).reject.code, "FORBIDDEN");
  });

  it("retificação só de aprovado, com permissão e obra aberta", () => {
    const rectifier = { edit: false, approve: false, rectify: true, manage: false, adjustProgress: false };
    assert.equal(dailyReportActions(ctx({ status: "APPROVED", permissions: rectifier })).rectify.allowed, true);
    assert.equal(dailyReportActions(ctx({ status: "IN_REVIEW", permissions: rectifier })).rectify.allowed, false);
    assert.equal(dailyReportActions(ctx({ status: "APPROVED", permissions: rectifier, implementationBlock: { code: "IMPLEMENTATION_CLOSED", message: "x" } })).rectify.allowed, false);
  });

  it("exclusão só de rascunho nunca enviado, pelo autor ou pela gestão", () => {
    assert.equal(dailyReportActions(ctx()).delete.allowed, true);
    assert.equal(dailyReportActions(ctx({ isCreator: false })).delete.code, "FORBIDDEN");
    assert.equal(dailyReportActions(ctx({ isCreator: false, permissions: { edit: false, approve: false, rectify: false, manage: true, adjustProgress: false } })).delete.allowed, true);
    assert.equal(dailyReportActions(ctx({ everSubmitted: true })).delete.allowed, false);
    assert.equal(dailyReportActions(ctx({ status: "REJECTED", everSubmitted: true })).delete.allowed, false);
  });

  it("diário excluído não permite nada", () => {
    const actions = dailyReportActions(ctx({ deleted: true }));
    assert.ok(Object.values(actions).every((state) => !state.allowed));
  });
});

describe("estado e envio", () => {
  it("primeira gravação tira do rascunho; reprovado e retificado mantêm o estado até o reenvio", () => {
    assert.equal(statusAfterContentSave("DRAFT"), "IN_PROGRESS");
    assert.equal(statusAfterContentSave("REJECTED"), "REJECTED");
    assert.equal(statusAfterContentSave("RECTIFIED"), "RECTIFIED");
  });

  it("envio exige clima de manhã e tarde e ao menos uma atividade", () => {
    assert.equal(submitIssues({ morningConditionId: null, afternoonConditionId: null, activityCount: 0 }).length, 3);
    assert.deepEqual(submitIssues({ morningConditionId: "a", afternoonConditionId: "b", activityCount: 1 }), []);
  });
});

describe("fotos agrupadas por local", () => {
  const at = new Date("2026-08-05T10:00:00Z");
  const photo = (id: string, activity: string | null, location: string | null, sortOrder = 0) => ({ id, dailyReportActivityId: activity, locationLabel: location, sortOrder, createdAt: at });

  it("subatividade entra no grupo da principal; local e geral depois; ordem do diário", () => {
    const activities = [
      { id: "a", parentId: null, name: "UFV PEDRINÓPOLIS 2" },
      { id: "a1", parentId: "a", name: "PTZ 01" },
      { id: "b", parentId: null, name: "UFV UBERABA 1 E 2" },
    ];
    const groups = groupPhotos(activities, [
      photo("p1", "b", null, 0),
      photo("p2", "a1", null, 1),
      photo("p3", null, "Portaria", 2),
      photo("p4", null, "portaria", 3),
      photo("p5", null, null, 4),
    ]);
    assert.deepEqual(groups.map((group) => group.title), ["UFV PEDRINÓPOLIS 2", "UFV UBERABA 1 E 2", "Portaria", "Registros fotográficos"]);
    assert.deepEqual(groups[2]!.photos.map((p) => p.id), ["p3", "p4"]);
  });
});

describe("datas e texto do PDF", () => {
  it("descreve a data como no relatório de referência", () => {
    assert.deepEqual(describeReportDate(new Date("2026-08-05T00:00:00Z")), { long: "05 agosto 2026", weekday: "quarta-feira", short: "05/08/2026" });
    assert.equal(describeReportDate(new Date("2026-08-10T00:00:00Z")).weekday, "segunda-feira");
  });

  it("data futura é calculada no fuso de São Paulo", () => {
    // 26/12 às 23h30 em São Paulo = 27/12 02h30 UTC: "hoje" ainda é 26/12.
    const now = new Date("2026-12-27T02:30:00Z");
    assert.equal(isFutureReportDate("2026-12-26", now), false);
    assert.equal(isFutureReportDate("2026-12-27", now), true);
  });

  it("pdfSafe preserva acentos e remove o que a fonte do PDF não representa", () => {
    assert.equal(pdfSafe("Substituição — câmera “PTZ”"), "Substituição — câmera “PTZ”");
    assert.equal(pdfSafe("Obra 🚧 ok"), "Obra ok");
    assert.equal(pdfSafe(null), "");
  });
});
