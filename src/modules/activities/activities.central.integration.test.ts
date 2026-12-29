// Banco descartável obrigatório: redireciona DATABASE_URL para TEST_DATABASE_URL.
import "../../test/integration-database.js";
import "../../test/fixed-clock.js";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { prisma } from "../../database/prisma.js";
import { PERMISSIONS } from "../authorization/authorization.permissions.js";
import { ApiError } from "../../shared/http/api-error.js";
import { operationalToday } from "../implementations/implementation-deadline.js";
import { activityCentralFiltersSchema, listActivitiesQuerySchema } from "./activities.schemas.js";
import { ActivitiesService } from "./activities.service.js";

/**
 * Central de Atividades (Entrega 2): cenários 1–16 do pedido.
 * Todo dado criado aqui leva o sufixo da execução no nome; as consultas usam
 * `search` com esse sufixo para não depender do que já existe no banco.
 */

const suffix = `central-${Date.now()}`;
const service = new ActivitiesService();
const today = operationalToday();
const shift = (days: number) => new Date(today.getTime() + days * 86_400_000);

type Actor = { id: string; accessProfileId: string };
const actors: Record<"exec" | "other" | "sup" | "manager" | "viewer", Actor> = {} as never;
let nextOrder = 0;
const ids = {
  profiles: [] as string[],
  users: [] as string[],
  companies: [] as string[],
  units: [] as string[],
  implementations: [] as string[],
  activities: {} as Record<string, string>,
};

async function quiet(action: () => Promise<unknown>) {
  try {
    await action();
  } catch {
    // limpeza
  }
}

async function makeActor(key: keyof typeof actors, codes: string[]) {
  const profile = await prisma.accessProfile.create({ data: { name: `${key} ${suffix}` } });
  ids.profiles.push(profile.id);
  for (const code of codes) {
    const permission = await prisma.permission.upsert({
      where: { code },
      update: {},
      create: { code, name: code, module: "ACTIVITIES" },
    });
    await prisma.profilePermission.create({ data: { accessProfileId: profile.id, permissionId: permission.id } });
  }
  const user = await prisma.user.create({
    data: { email: `${key}.${suffix}@mega.local`, name: `${key} ${suffix}`, passwordHash: "test", accessProfileId: profile.id },
  });
  ids.users.push(user.id);
  actors[key] = { id: user.id, accessProfileId: profile.id };
}

async function makeImplementation(key: string, status: "IN_PROGRESS" | "CANCELLED" | "WAITING_RECEIPT", companyId: string | null, unitId: string | null) {
  const implementation = await prisma.implementation.create({
    data: { name: `Impl ${key} ${suffix}`, status, companyId, unitId },
  });
  // Mesmo snapshot que o service grava na criação da implantação.
  const company = companyId ? await prisma.company.findUnique({ where: { id: companyId } }) : null;
  const unit = unitId ? await prisma.unit.findUnique({ where: { id: unitId } }) : null;
  await prisma.implementation.update({
    where: { id: implementation.id },
    data: { companyTradeName: company?.tradeName ?? null, unitName: unit?.name ?? null },
  });
  ids.implementations.push(implementation.id);
  return implementation.id;
}

async function makeActivity(
  key: string,
  data: {
    implementationId: string | null;
    status?: "NOT_STARTED" | "IN_PROGRESS" | "COMPLETED";
    start?: number;
    end?: number;
    companyId?: string | null;
    unitId?: string | null;
    executor?: Actor;
    supervisor?: Actor;
  },
) {
  const activity = await prisma.activity.create({
    data: {
      name: `${key} ${suffix}`,
      description: `Descrição de ${key}`,
      order: nextOrder++,
      implementationId: data.implementationId,
      companyId: data.companyId ?? null,
      unitId: data.unitId ?? null,
      status: data.status ?? "NOT_STARTED",
      startedAt: data.status && data.status !== "NOT_STARTED" ? shift(-1) : null,
      completedAt: data.status === "COMPLETED" ? shift(-1) : null,
      plannedStartAt: data.start === undefined ? null : shift(data.start),
      plannedEndAt: data.end === undefined ? null : shift(data.end),
      plannedDurationDays: data.start === undefined || data.end === undefined ? null : data.end - data.start + 1,
    },
  });
  ids.activities[key] = activity.id;
  for (const [role, actor] of [["EXECUTOR", data.executor], ["SUPERVISOR", data.supervisor]] as const) {
    if (actor) {
      await prisma.activityAssignment.create({
        data: { activityId: activity.id, userId: actor.id, userName: `${role} ${suffix}`, role },
      });
    }
  }
  return activity.id;
}

function list(actor: Actor, query: Record<string, string | number> = {}) {
  return service.findAll(actor, listActivitiesQuerySchema.parse({ search: suffix, pageSize: 100, ...query }));
}

function summary(actor: Actor, query: Record<string, string> = {}) {
  return service.summary(actor, activityCentralFiltersSchema.parse({ search: suffix, ...query }));
}

function names(page: Awaited<ReturnType<typeof list>>) {
  return page.items.map((item) => item.name.replace(` ${suffix}`, "")).sort();
}

function rejectsWith(code: string) {
  return (error: unknown) => error instanceof ApiError && error.code === code;
}

before(async () => {
  await makeActor("exec", [PERMISSIONS.ACTIVITIES, PERMISSIONS.ACTIVITIES_EXECUTE]);
  await makeActor("other", [PERMISSIONS.ACTIVITIES, PERMISSIONS.ACTIVITIES_EXECUTE]);
  await makeActor("sup", [PERMISSIONS.ACTIVITIES, PERMISSIONS.ACTIVITIES_COMPLETE]);
  await makeActor("manager", [PERMISSIONS.ACTIVITIES, PERMISSIONS.ACTIVITIES_MANAGE]);
  await makeActor("viewer", [PERMISSIONS.ACTIVITIES]);

  const companyA = await prisma.company.create({ data: { tradeName: `Cliente A ${suffix}` } });
  const companyB = await prisma.company.create({ data: { tradeName: `Cliente B ${suffix}` } });
  ids.companies.push(companyA.id, companyB.id);
  const unitA = await prisma.unit.create({ data: { companyId: companyA.id, name: `Usina A ${suffix}`, type: "USINA" } });
  ids.units.push(unitA.id);

  const implA = await makeImplementation("A", "IN_PROGRESS", companyA.id, unitA.id);
  const implB = await makeImplementation("B", "IN_PROGRESS", companyB.id, null);
  const implX = await makeImplementation("X", "CANCELLED", companyB.id, null);
  const implW = await makeImplementation("W", "WAITING_RECEIPT", null, null);

  const { exec, other, sup } = actors;
  // Implantação A: cliente/unidade copiados na atividade.
  const ctxA = { implementationId: implA, companyId: companyA.id, unitId: unitA.id };
  await makeActivity("a1-levantamento", { ...ctxA, start: -5, end: -2, executor: exec, supervisor: sup });
  await makeActivity("a2-projeto", { ...ctxA, start: 0, end: 2, executor: exec, supervisor: sup });
  await makeActivity("a3-instalacao", { ...ctxA, status: "IN_PROGRESS", start: 3, end: 6, executor: other, supervisor: sup });
  await makeActivity("a4-entrega", { ...ctxA, status: "COMPLETED", start: -10, end: -8, executor: exec });
  await makeActivity("a5-testes", { ...ctxA, status: "IN_PROGRESS", start: 7, end: 8, executor: other, supervisor: sup });
  // Implantação B: cliente só na implantação (atividade criada sem unidade).
  await makeActivity("b1-vistoria", { implementationId: implB, start: -1, end: 1, executor: other, supervisor: sup });
  // Cancelada e aguardando recebimento.
  await makeActivity("x1-cancelada", { implementationId: implX, start: -5, end: -3, executor: exec, supervisor: sup });
  await makeActivity("w1-aguardando", { implementationId: implW, executor: exec });
  // Independente.
  await makeActivity("i1-independente", { implementationId: null });

  await prisma.activityDependency.create({
    data: { predecessorActivityId: ids.activities["a1-levantamento"]!, successorActivityId: ids.activities["a2-projeto"]! },
  });
  await prisma.activityDependency.create({
    data: { predecessorActivityId: ids.activities["a3-instalacao"]!, successorActivityId: ids.activities["a5-testes"]! },
  });
});

after(async () => {
  const activityIds = Object.values(ids.activities);
  await quiet(() =>
    prisma.activityDependency.deleteMany({
      where: { OR: [{ predecessorActivityId: { in: activityIds } }, { successorActivityId: { in: activityIds } }] },
    }),
  );
  await quiet(() => prisma.activity.deleteMany({ where: { id: { in: activityIds } } }));
  await quiet(() => prisma.implementation.deleteMany({ where: { id: { in: ids.implementations } } }));
  await quiet(() => prisma.unit.deleteMany({ where: { id: { in: ids.units } } }));
  await quiet(() => prisma.company.deleteMany({ where: { id: { in: ids.companies } } }));
  await quiet(() => prisma.notification.deleteMany({ where: { userId: { in: ids.users } } }));
  await quiet(() => prisma.user.deleteMany({ where: { id: { in: ids.users } } }));
  await quiet(() => prisma.profilePermission.deleteMany({ where: { accessProfileId: { in: ids.profiles } } }));
  await quiet(() => prisma.accessProfile.deleteMany({ where: { id: { in: ids.profiles } } }));
  await prisma.$disconnect();
});

describe("Central de Atividades — consultas", () => {
  it("1. consulta todas as atividades com contexto completo", async () => {
    const page = await list(actors.viewer);
    assert.equal(page.total, 9);
    const b1 = page.items.find((item) => item.name.startsWith("b1-"))!;
    assert.equal(b1.company?.name, `Cliente B ${suffix}`, "cliente herdado da implantação");
    const a1 = page.items.find((item) => item.name.startsWith("a1-"))!;
    assert.equal(a1.unit?.name, `Usina A ${suffix}`);
    assert.equal(a1.executors[0]?.userId, actors.exec.id);
    assert.equal(a1.supervisor?.userId, actors.sup.id);
    assert.equal(a1.plannedDurationDays, 4);
    assert.equal(a1.implementation?.status, "IN_PROGRESS");
  });

  it("2. 'minhas atividades' usa as atribuições reais do usuário autenticado", async () => {
    assert.deepEqual(names(await list(actors.exec, { assignee: "MINE" })), [
      "a1-levantamento",
      "a2-projeto",
      "a4-entrega",
      "w1-aguardando",
      "x1-cancelada",
    ]);
    assert.equal((await list(actors.sup, { assignee: "MINE" })).total, 6);
    assert.equal((await list(actors.viewer, { assignee: "MINE" })).total, 0);
  });

  it("3. atrasadas: só prazo vencido, não concluída e de implantação em andamento", async () => {
    const page = await list(actors.viewer, { situation: "OVERDUE" });
    assert.deepEqual(names(page), ["a1-levantamento"]);
    assert.equal(page.items[0]!.deadline.status, "OVERDUE");
    assert.equal(page.items[0]!.deadline.daysOverdue, 2);
  });

  it("para hoje e próximas", async () => {
    assert.deepEqual(names(await list(actors.viewer, { situation: "TODAY" })), ["a2-projeto", "b1-vistoria"]);
    assert.deepEqual(names(await list(actors.viewer, { situation: "UPCOMING" })), ["a3-instalacao", "a5-testes"]);
  });

  it("4. filtra por implantação, cliente e unidade", async () => {
    const implA = ids.implementations[0]!;
    assert.equal((await list(actors.viewer, { implementationId: implA })).total, 5);
    assert.deepEqual(names(await list(actors.viewer, { companyId: ids.companies[1]! })), ["b1-vistoria", "x1-cancelada"]);
    assert.equal((await list(actors.viewer, { unitId: ids.units[0]! })).total, 5);
  });

  it("5. filtra por executor e por supervisor", async () => {
    assert.deepEqual(names(await list(actors.viewer, { executorId: actors.other.id })), ["a3-instalacao", "a5-testes", "b1-vistoria"]);
    assert.equal((await list(actors.viewer, { supervisorId: actors.sup.id })).total, 6);
  });

  it("6. filtra por período (intervalo planejado que cruza o período)", async () => {
    const iso = (days: number) => shift(days).toISOString().slice(0, 10);
    assert.deepEqual(names(await list(actors.viewer, { from: iso(3), to: iso(10) })), ["a3-instalacao", "a5-testes"]);
    assert.deepEqual(names(await list(actors.viewer, { from: iso(-1), to: iso(0) })), ["a2-projeto", "b1-vistoria"]);
    assert.throws(() => listActivitiesQuerySchema.parse({ from: iso(2), to: iso(1) }));
  });

  it("7. combina filtros e mantém contagens iguais aos resultados", async () => {
    const combo = { implementationId: ids.implementations[0]!, assignee: "MINE", status: "NOT_STARTED" };
    assert.deepEqual(names(await list(actors.exec, combo)), ["a1-levantamento", "a2-projeto"]);
    assert.deepEqual(names(await list(actors.exec, { ...combo, situation: "BLOCKED" })), ["a2-projeto"]);

    const facets = await summary(actors.exec, { assignee: "MINE" });
    assert.equal(facets.total, (await list(actors.exec, { assignee: "MINE" })).total);
    for (const status of ["NOT_STARTED", "IN_PROGRESS", "COMPLETED"] as const) {
      assert.equal(facets.status[status], (await list(actors.exec, { assignee: "MINE", status })).total, status);
    }
    for (const situation of ["OVERDUE", "TODAY", "UPCOMING", "BLOCKED"] as const) {
      assert.equal(facets.situation[situation], (await list(actors.exec, { assignee: "MINE", situation })).total, situation);
    }
    assert.equal(facets.assignee.ALL, (await list(actors.exec)).total);
  });
});

describe("Central de Atividades — dependências e bloqueios", () => {
  it("8–9. identifica bloqueadas e lista predecessoras pendentes e satisfeitas", async () => {
    const page = await list(actors.viewer, { situation: "BLOCKED" });
    assert.deepEqual(names(page), ["a2-projeto", "a5-testes"]);
    const a2 = page.items.find((item) => item.name.startsWith("a2-"))!;
    assert.equal(a2.dependencies.blocked, true);
    assert.deepEqual(a2.dependencies.pending.map((item) => item.id), [ids.activities["a1-levantamento"]]);
    assert.equal(a2.dependencies.satisfied.length, 0);

    const detail = await service.findById(ids.activities["a2-projeto"]!, actors.exec);
    assert.equal(detail.actions.start.authorized, true);
    assert.equal(detail.actions.start.available, false);
    assert.equal(detail.actions.start.reasonCode, "ACTIVITY_DEPENDENCIES_BLOCKED");
    assert.equal(detail.predecessors[0]?.name, `a1-levantamento ${suffix}`);
  });

  it("10. impede iniciar com predecessora pendente", async () => {
    await assert.rejects(() => service.start(actors.exec, ids.activities["a2-projeto"]!), rejectsWith("ACTIVITY_DEPENDENCIES_BLOCKED"));
  });
});

describe("Central de Atividades — execução", () => {
  it("12. impede ações de quem não tem permissão ou papel", async () => {
    const a1 = ids.activities["a1-levantamento"]!;
    await assert.rejects(() => service.start(actors.viewer, a1), rejectsWith("ACTIVITY_EXECUTE_FORBIDDEN"));
    await assert.rejects(() => service.start(actors.other, a1), rejectsWith("ACTIVITY_EXECUTE_FORBIDDEN"));
    await assert.rejects(() => service.start(actors.sup, a1), rejectsWith("ACTIVITY_EXECUTE_FORBIDDEN"));
    // Etapa D: o executor conclui o que é dele; quem não está atribuído, não.
    await assert.rejects(() => service.complete(actors.other, a1), rejectsWith("ACTIVITY_COMPLETE_FORBIDDEN"));
    // Bloqueio não é revelado antes da autorização.
    await assert.rejects(() => service.start(actors.viewer, ids.activities["a2-projeto"]!), rejectsWith("ACTIVITY_EXECUTE_FORBIDDEN"));
    const listed = (await list(actors.viewer)).items.find((item) => item.id === a1)!;
    assert.equal(listed.actions.start.authorized, false);
    assert.equal(listed.actions.complete.authorized, false);
  });

  it("11. inicia uma atividade autorizada e registra histórico", async () => {
    const a1 = ids.activities["a1-levantamento"]!;
    const started = await service.start(actors.exec, a1);
    assert.equal(started.status, "IN_PROGRESS");
    assert.ok(started.startedAt);
    const again = await service.start(actors.exec, a1);
    assert.equal(again.status, "IN_PROGRESS", "iniciar de novo continua idempotente");
    const history = await service.history(a1, { page: 1, pageSize: 50 });
    assert.equal(history.items.filter((item) => item.eventType === "ACTIVITY_STARTED").length, 1);
  });

  it("13. conclui uma atividade válida e libera a sucessora", async () => {
    const completed = await service.complete(actors.sup, ids.activities["a1-levantamento"]!);
    assert.equal(completed.status, "COMPLETED");
    assert.ok(completed.completedAt);
    const a2 = await service.findById(ids.activities["a2-projeto"]!, actors.exec);
    assert.equal(a2.dependencies.blocked, false);
    assert.equal(a2.dependencies.satisfied.length, 1);
    assert.equal(a2.actions.start.available, true);
    assert.equal((await service.start(actors.exec, ids.activities["a2-projeto"]!)).status, "IN_PROGRESS");
  });

  it("14. impede conclusão em condições inválidas", async () => {
    // Predecessora pendente (a3 em andamento bloqueia a5), mesmo com gestão.
    await assert.rejects(() => service.complete(actors.sup, ids.activities["a5-testes"]!), rejectsWith("ACTIVITY_DEPENDENCIES_BLOCKED"));
    await assert.rejects(() => service.complete(actors.manager, ids.activities["a5-testes"]!), rejectsWith("ACTIVITY_DEPENDENCIES_BLOCKED"));
    // Já concluída.
    await assert.rejects(() => service.complete(actors.manager, ids.activities["a4-entrega"]!), rejectsWith("ACTIVITY_ALREADY_COMPLETED"));
    const a5 = await prisma.activity.findUniqueOrThrow({ where: { id: ids.activities["a5-testes"]! } });
    assert.equal(a5.status, "IN_PROGRESS");
  });

  it("15. implantações não operacionais respeitam as regras", async () => {
    const x1 = ids.activities["x1-cancelada"]!;
    const w1 = ids.activities["w1-aguardando"]!;
    await assert.rejects(() => service.start(actors.exec, x1), rejectsWith("IMPLEMENTATION_CLOSED"));
    await assert.rejects(() => service.complete(actors.manager, x1), rejectsWith("IMPLEMENTATION_CLOSED"));
    await assert.rejects(() => service.start(actors.exec, w1), rejectsWith("IMPLEMENTATION_RECEIPT_REQUIRED"));
    await assert.rejects(() => service.complete(actors.manager, w1), rejectsWith("IMPLEMENTATION_RECEIPT_REQUIRED"));
    const page = await list(actors.exec, { assignee: "MINE" });
    const cancelled = page.items.find((item) => item.id === x1)!;
    assert.equal(cancelled.deadline.status, "IMPLEMENTATION_CLOSED");
    assert.equal(cancelled.actions.start.available, false);
    assert.match(cancelled.actions.start.reason ?? "", /cancelada/);
    const waiting = page.items.find((item) => item.id === w1)!;
    assert.equal(waiting.deadline.status, "AWAITING_HANDOFF");
    assert.equal((await prisma.activity.findUniqueOrThrow({ where: { id: x1 } })).status, "NOT_STARTED");
  });

  it("16. paginação não duplica nem perde registros", async () => {
    const all = await list(actors.viewer);
    const seen: string[] = [];
    for (let page = 1; page <= 5; page += 1) {
      const result = await list(actors.viewer, { page, pageSize: 2 });
      assert.equal(result.total, all.total);
      assert.equal(result.totalPages, Math.ceil(all.total / 2));
      seen.push(...result.items.map((item) => item.id));
    }
    assert.equal(seen.length, all.total);
    assert.equal(new Set(seen).size, all.total);
    assert.deepEqual(seen, all.items.map((item) => item.id), "mesma ordem com páginas pequenas e grandes");
  });

  it("catálogo de filtros traz apenas implantações e pessoas presentes nas atividades", async () => {
    const catalog = await service.centralCatalog();
    for (const id of ids.implementations) assert.ok(catalog.implementations.some((item) => item.id === id));
    assert.ok(catalog.executors.some((item) => item.id === actors.other.id));
    assert.ok(catalog.supervisors.some((item) => item.id === actors.sup.id));
    assert.ok(!catalog.supervisors.some((item) => item.id === actors.viewer.id));
  });
});

describe("Central de Atividades — edição pelo detalhe", () => {
  it("edita nome e descrição registrando valores anterior e novo no histórico", async () => {
    const b1 = ids.activities["b1-vistoria"]!;
    const updated = await service.update(
      b1,
      { name: `b1-vistoria técnica ${suffix}`, description: "Vistoria revisada" },
      actors.manager,
    );
    assert.equal(updated.name, `b1-vistoria técnica ${suffix}`);
    const history = await service.history(b1, { page: 1, pageSize: 50 });
    const event = history.items.find((item) => item.eventType === "ACTIVITY_UPDATED");
    assert.ok(event, "evento de edição registrado");
    assert.deepEqual(event.previousValues, { name: `b1-vistoria ${suffix}`, description: "Descrição de b1-vistoria" });
    // Salvar sem mudança não gera evento novo.
    await service.update(b1, { name: `b1-vistoria técnica ${suffix}`, description: "Vistoria revisada" }, actors.manager);
    const again = await service.history(b1, { page: 1, pageSize: 50 });
    assert.equal(again.items.filter((item) => item.eventType === "ACTIVITY_UPDATED").length, 1);
  });

  it("replanejar datas existentes exige justificativa e fica no histórico", async () => {
    const b1 = ids.activities["b1-vistoria"]!;
    const iso = (days: number) => shift(days).toISOString().slice(0, 10);
    await assert.rejects(
      () => service.updatePlanning(actors.manager, b1, { plannedStartAt: iso(0), plannedEndAt: iso(3) }),
      rejectsWith("ACTIVITY_PLANNING_REASON_REQUIRED"),
    );
    const planned = await service.updatePlanning(actors.manager, b1, {
      plannedStartAt: iso(0),
      plannedEndAt: iso(3),
      reason: "Cliente pediu nova janela",
    });
    assert.equal(planned.plannedDurationDays, 4);
    const history = await service.history(b1, { page: 1, pageSize: 50 });
    const event = history.items.find((item) => item.eventType === "ACTIVITY_PLANNING_UPDATED");
    assert.equal(event?.reason, "Cliente pediu nova janela");
  });

  it("não edita atividade de implantação aguardando recebimento; independente pode ser editada", async () => {
    await assert.rejects(
      () => service.update(ids.activities["w1-aguardando"]!, { name: `w1-aguardando ${suffix}`, description: "x" }, actors.manager),
      rejectsWith("IMPLEMENTATION_RECEIPT_REQUIRED"),
    );
    const iso = (days: number) => shift(days).toISOString().slice(0, 10);
    const independent = await service.updatePlanning(actors.manager, ids.activities["i1-independente"]!, {
      plannedStartAt: iso(1),
      plannedEndAt: iso(1),
    });
    assert.equal(independent.plannedDurationDays, 1);
  });
});
