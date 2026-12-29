// Banco descartável obrigatório: redireciona DATABASE_URL para TEST_DATABASE_URL.
import "../../test/integration-database.js";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

/**
 * Conclusão de atividades (Etapa D): o EXECUTOR inicia e conclui só o que
 * foi atribuído a ele; quem gerencia a equipe conclui qualquer uma; autor,
 * data e hora de início e conclusão ficam registrados; dependências valem.
 */
const { prisma } = await import("../../database/prisma.js");
const { createActorKit } = await import("../../test/http-actors.js");

const suffix = `actc-${Date.now()}`;
const kit = createActorKit(prisma, suffix);
const EXECUTOR = ["ACTIVITIES_ACCESS", "ACTIVITIES_EXECUTE"];
let tiago: Awaited<ReturnType<typeof kit.actor>>;
let debora: Awaited<ReturnType<typeof kit.actor>>;
let manager: Awaited<ReturnType<typeof kit.actor>>;
const activities: string[] = [];

async function activity(name: string, assignee: { id: string } | null, extra: Record<string, unknown> = {}) {
  const created = await prisma.activity.create({
    data: {
      name: `${name} ${suffix}`,
      ...(assignee ? { assignments: { create: { userId: assignee.id, userName: name, role: "EXECUTOR" } } } : {}),
      ...extra,
    },
  });
  activities.push(created.id);
  return created.id;
}

before(async () => {
  tiago = await kit.actor("tiago", EXECUTOR);
  debora = await kit.actor("debora", EXECUTOR);
  manager = await kit.actor("manager", ["ACTIVITIES_ACCESS", "ACTIVITIES_MANAGE"]);
  await kit.start();
});

after(() => kit.cleanup(async () => {
  await prisma.activityDependency.deleteMany({ where: { OR: [{ successorActivityId: { in: activities } }, { predecessorActivityId: { in: activities } }] } });
  await prisma.activityAssignment.deleteMany({ where: { activityId: { in: activities } } });
  await prisma.activity.deleteMany({ where: { id: { in: activities } } });
}));

describe("conclusão de atividades pelo executor", () => {
  it("executor atribuído inicia e conclui; autor e horário ficam registrados", async () => {
    const id = await activity("Própria", tiago);
    const started = await kit.http(tiago, "POST", `/activities/${id}/start`);
    assert.equal(started.status, 200, JSON.stringify(started));
    assert.deepEqual(started.data.startedBy, { id: tiago.id, name: `tiago ${suffix}` });

    const completed = await kit.http(tiago, "POST", `/activities/${id}/complete`);
    assert.equal(completed.status, 200, JSON.stringify(completed));
    assert.equal(completed.data.status, "COMPLETED");
    assert.deepEqual(completed.data.completedBy, { id: tiago.id, name: `tiago ${suffix}` });

    const stored = await prisma.activity.findUniqueOrThrow({ where: { id } });
    assert.equal(stored.startedById, tiago.id);
    assert.equal(stored.completedById, tiago.id);
    assert.ok(stored.startedAt && stored.completedAt && stored.completedAt >= stored.startedAt);
  });

  it("executor NÃO conclui nem inicia atividade atribuída a outra pessoa (403, nada muda)", async () => {
    const id = await activity("Da Débora", debora);
    const start = await kit.http(tiago, "POST", `/activities/${id}/start`);
    assert.equal(start.status, 403);
    const complete = await kit.http(tiago, "POST", `/activities/${id}/complete`);
    assert.equal(complete.status, 403);
    assert.equal(complete.code, "ACTIVITY_COMPLETE_FORBIDDEN");
    const stored = await prisma.activity.findUniqueOrThrow({ where: { id } });
    assert.equal(stored.status, "NOT_STARTED");
    assert.equal(stored.completedById, null);
  });

  it("dependência pendente bloqueia a conclusão mesmo do executor atribuído", async () => {
    const predecessor = await activity("Predecessora", debora);
    const successor = await activity("Sucessora", tiago);
    await prisma.activityDependency.create({ data: { predecessorActivityId: predecessor, successorActivityId: successor } });
    const blocked = await kit.http(tiago, "POST", `/activities/${successor}/complete`);
    assert.ok(blocked.status >= 400 && blocked.status < 500 && blocked.status !== 403, `bloqueio por dependência: ${blocked.status}`);
    assert.equal(blocked.code, "ACTIVITY_DEPENDENCIES_BLOCKED");
  });

  it("quem gerencia a equipe conclui atividade de qualquer executor e fica como autor", async () => {
    const id = await activity("Equipe", debora);
    const completed = await kit.http(manager, "POST", `/activities/${id}/complete`);
    assert.equal(completed.status, 200);
    const stored = await prisma.activity.findUniqueOrThrow({ where: { id } });
    assert.equal(stored.completedById, manager.id);
    assert.equal(stored.startedById, manager.id, "conclusão direta registra também quem iniciou");
  });
});
