// Banco descartável obrigatório: redireciona DATABASE_URL para TEST_DATABASE_URL.
import "../../test/integration-database.js";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

/**
 * Entrega 4 — ciclo de vida da implantação (mega_test).
 * Arquivos vão para um diretório temporário, nunca para o storage de desenvolvimento.
 */
const storageDir = await mkdtemp(path.join(tmpdir(), "mega-e4-"));
process.env.FILE_STORAGE_PATH = storageDir;
process.env.CORS_ORIGINS = "http://frontend.e4.test";

const { prisma } = await import("../../database/prisma.js");
const { ApiError } = await import("../../shared/http/api-error.js");
const { ImplementationsService } = await import("./implementations.service.js");
const { ImplementationDocumentsService } = await import("./implementation-documents.service.js");
const { ActivitiesService } = await import("../activities/activities.service.js");
const { listActivitiesQuerySchema } = await import("../activities/activities.schemas.js");
const { cancelImplementationSchema, updateImplementationSchema } = await import("./implementations.schemas.js");
const { fileStorage } = await import("../../shared/storage/file-storage.service.js");
const { removeStoredFileIfUnreferenced } = await import("../../shared/storage/file-references.js");
const { signAccessToken } = await import("../auth/auth.tokens.js");

const suffix = `e4-${Date.now()}`;
const implementations = new ImplementationsService();
const documents = new ImplementationDocumentsService();
const activities = new ActivitiesService();

type Actor = { id: string; accessProfileId: string };
const actors = {} as Record<"manager" | "limited", Actor>;
const created = { users: [] as string[], profiles: [] as string[], implementations: [] as string[], activities: [] as string[] };
let server: Server;
let base = "";

const rejectsWith = (code: string) => (error: unknown) => error instanceof ApiError && error.code === code;

const MANAGER_CODES = [
  "IMPLEMENTATIONS_ACCESS",
  "IMPLEMENTATIONS_UPDATE",
  "IMPLEMENTATIONS_CANCEL",
  "IMPLEMENTATIONS_COMPLETE",
  "IMPLEMENTATIONS_MANAGE_STAGES",
  "IMPLEMENTATIONS_MANAGE_DOCUMENTS",
  "ACTIVITIES_ACCESS",
  "ACTIVITIES_CREATE",
  "ACTIVITIES_UPDATE",
  "ACTIVITIES_ASSIGN",
  "ACTIVITIES_PLAN",
  "ACTIVITIES_MANAGE",
];

async function makeActor(key: keyof typeof actors, codes: string[]) {
  const permissions = await prisma.permission.findMany({ where: { code: { in: codes } } });
  assert.equal(permissions.length, codes.length, "permissões presentes no catálogo (migrations aplicadas)");
  const profile = await prisma.accessProfile.create({
    data: { name: `${key} ${suffix}`, profilePermissions: { create: permissions.map((item) => ({ permissionId: item.id })) } },
  });
  created.profiles.push(profile.id);
  const user = await prisma.user.create({
    data: { email: `${key}.${suffix}@mega.local`, name: `${key} ${suffix}`, passwordHash: "x", accessProfileId: profile.id },
  });
  created.users.push(user.id);
  actors[key] = { id: user.id, accessProfileId: profile.id };
}

let order = 0;
async function makeImplementation(key: string, status: "IN_PROGRESS" | "WAITING_RECEIPT" = "IN_PROGRESS") {
  const implementation = await prisma.implementation.create({
    data: {
      name: `${key} ${suffix}`,
      description: `Descrição ${key}`,
      commercialNotes: `Notas ${key}`,
      status,
      receivedAt: status === "IN_PROGRESS" ? new Date() : null,
    },
  });
  created.implementations.push(implementation.id);
  return implementation.id;
}

async function makeActivity(implementationId: string, name: string, stageId: string | null = null) {
  const activity = await prisma.activity.create({
    data: { name: `${name} ${suffix}`, implementationId, stageId, order: order++ },
  });
  created.activities.push(activity.id);
  return activity.id;
}

async function http(actor: Actor, method: string, url: string, body?: unknown) {
  const session = await prisma.authSession.create({
    data: { userId: actor.id, currentTokenHash: `${suffix}-${Math.random()}`, expiresAt: new Date(Date.now() + 600_000) },
  });
  const token = signAccessToken({ userId: actor.id, sessionId: session.id, accessProfileId: actor.accessProfileId });
  const res = await fetch(`${base}/api/v1${url}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = (await res.json().catch(() => ({}))) as { error?: { code?: string } };
  return { status: res.status, code: json.error?.code };
}

async function uploadPdf(implementationId: string, name: string) {
  // PDF mínimo: a validação de upload confere a assinatura "%PDF-".
  const buffer = Buffer.from(`%PDF-1.4
% ${name} ${suffix}
1 0 obj << /Type /Catalog >> endobj
trailer << /Root 1 0 R >>
%%EOF
`, "latin1");
  return documents.create(implementationId, { category: "OTHER", name }, { buffer, originalName: `${name}.pdf` }, actors.manager.id);
}

const events = (implementationId: string, eventType: string) =>
  prisma.implementationEvent.findMany({ where: { implementationId, eventType }, orderBy: { createdAt: "asc" } });

before(async () => {
  await makeActor("manager", MANAGER_CODES);
  await makeActor("limited", ["IMPLEMENTATIONS_ACCESS", "ACTIVITIES_ACCESS"]);
  const { app } = await import("../../app.js");
  server = await new Promise<Server>((resolve) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  base = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  try {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.activityDependency.deleteMany({
      where: { OR: [{ predecessorActivityId: { in: created.activities } }, { successorActivityId: { in: created.activities } }] },
    });
    await prisma.activity.deleteMany({ where: { OR: [{ id: { in: created.activities } }, { implementationId: { in: created.implementations } }] } });
    await prisma.implementationDocument.deleteMany({ where: { implementationId: { in: created.implementations } } });
    await prisma.implementation.deleteMany({ where: { id: { in: created.implementations } } });
    await prisma.authSession.deleteMany({ where: { userId: { in: created.users } } });
    await prisma.user.deleteMany({ where: { id: { in: created.users } } });
    await prisma.profilePermission.deleteMany({ where: { accessProfileId: { in: created.profiles } } });
    await prisma.accessProfile.deleteMany({ where: { id: { in: created.profiles } } });
  } finally {
    await prisma.$disconnect();
    await rm(storageDir, { recursive: true, force: true });
  }
});

describe("conclusão da implantação", () => {
  let implementationId = "";
  let stageId = "";
  let first = "";
  let second = "";

  before(async () => {
    implementationId = await makeImplementation("Conclusão");
    const stage = await prisma.implementationStage.create({ data: { implementationId, name: `Etapa ${suffix}`, order: 0 } });
    stageId = stage.id;
    first = await makeActivity(implementationId, "Levantamento", stageId);
    second = await makeActivity(implementationId, "Instalação");
    await prisma.activityDependency.create({ data: { predecessorActivityId: first, successorActivityId: second } });
  });

  it("recusa concluir com atividades pendentes e não grava nada", async () => {
    await assert.rejects(
      () => implementations.complete(implementationId, actors.manager.id),
      (error: unknown) =>
        error instanceof ApiError &&
        error.code === "IMPLEMENTATION_HAS_PENDING_ACTIVITIES" &&
        (error.details ?? []).length === 2,
    );
    const stored = await prisma.implementation.findUniqueOrThrow({ where: { id: implementationId } });
    assert.equal(stored.status, "IN_PROGRESS");
    assert.equal(stored.completedAt, null);
    assert.equal((await events(implementationId, "IMPLEMENTATION_COMPLETED")).length, 0);
    const detail = await implementations.findById(implementationId);
    assert.equal(detail.lifecycle.operations.COMPLETE.allowed, false);
    assert.equal(detail.lifecycle.operations.COMPLETE.reasonCode, "IMPLEMENTATION_HAS_PENDING_ACTIVITIES");
  });

  it("dependências continuam valendo e a etapa marca o início com a primeira atividade", async () => {
    await assert.rejects(() => activities.start(actors.manager, second), rejectsWith("ACTIVITY_DEPENDENCIES_BLOCKED"));
    await activities.start(actors.manager, first);
    const stage = await prisma.implementationStage.findUniqueOrThrow({ where: { id: stageId } });
    assert.equal(stage.status, "IN_PROGRESS");
    assert.ok(stage.startedAt);
    assert.equal((await events(implementationId, "STAGE_STARTED")).length, 1);
    // A etapa não é concluída automaticamente (regra não definida).
    await activities.complete(actors.manager, first);
    assert.equal((await prisma.implementationStage.findUniqueOrThrow({ where: { id: stageId } })).status, "IN_PROGRESS");
    const detail = await implementations.findById(implementationId);
    assert.deepEqual(detail.stages[0]!.activityProgress, { total: 1, completed: 1 });
  });

  it("conclui com data do servidor, encerra as etapas e registra o histórico na mesma operação", async () => {
    await activities.complete(actors.manager, second);
    const before = Date.now();
    const result = await implementations.complete(implementationId, actors.manager.id);
    const afterTime = Date.now();
    assert.equal(result.status, "COMPLETED");
    const completedAt = new Date(result.completedAt!).getTime();
    assert.ok(completedAt >= before - 1000 && completedAt <= afterTime + 1000, "data gerada no servidor");
    const [event] = await events(implementationId, "IMPLEMENTATION_COMPLETED");
    assert.ok(event);
    assert.equal(event.actorUserId, actors.manager.id);
    assert.deepEqual(event.previousValues, { status: "IN_PROGRESS" });
    assert.equal((event.newValues as { completedAt: string }).completedAt, new Date(completedAt).toISOString());
    const stage = await prisma.implementationStage.findUniqueOrThrow({ where: { id: stageId } });
    assert.equal(stage.status, "COMPLETED");
    assert.equal(stage.completedAt?.getTime(), completedAt);
    assert.equal((await events(implementationId, "STAGE_COMPLETED")).length, 1);
    assert.equal(result.lifecycle.terminal, true);
  });

  it("conclusão duplicada é recusada", async () => {
    await assert.rejects(() => implementations.complete(implementationId, actors.manager.id), rejectsWith("IMPLEMENTATION_ALREADY_COMPLETED"));
    assert.equal((await events(implementationId, "IMPLEMENTATION_COMPLETED")).length, 1, "sem evento duplicado");
  });

  it("implantação concluída não aceita alterações operacionais nem cancelamento", async () => {
    const closed = rejectsWith("IMPLEMENTATION_CLOSED");
    await assert.rejects(() => implementations.update(implementationId, { name: "x" }, actors.manager.id), closed);
    await assert.rejects(() => implementations.updateCurrentForecast(implementationId, actors.manager.id, "2030-01-01", "motivo"), closed);
    await assert.rejects(() => implementations.createStage(implementationId, { name: "Nova", description: null }, actors.manager.id), closed);
    await assert.rejects(() => implementations.cancel(implementationId, actors.manager.id), closed);
    await assert.rejects(
      () => activities.create({ name: "Nova", description: null, companyId: null, unitId: null, implementationId, stageId: null }, actors.manager.id),
      closed,
    );
    await assert.rejects(() => activities.updatePlanning(actors.manager, second, { planningNotes: "x" }), closed);
    await assert.rejects(() => activities.assign(actors.manager, second, { userId: actors.limited.id, role: "EXECUTOR" }), closed);
    // Consulta e histórico continuam disponíveis.
    assert.equal((await implementations.findById(implementationId)).status, "COMPLETED");
    assert.ok((await activities.history(second, { page: 1, pageSize: 10 })).total > 0);
  });

  it("concluir implantação aguardando recebimento ou cancelada é recusado", async () => {
    const waiting = await makeImplementation("Aguardando", "WAITING_RECEIPT");
    await assert.rejects(() => implementations.complete(waiting, actors.manager.id), rejectsWith("IMPLEMENTATION_RECEIPT_REQUIRED"));
    const cancelled = await makeImplementation("Cancelada antes");
    await implementations.cancel(cancelled, actors.manager.id);
    await assert.rejects(() => implementations.complete(cancelled, actors.manager.id), rejectsWith("IMPLEMENTATION_CLOSED"));
  });

  it("concluir e criar atividade ao mesmo tempo não deixa atividade aberta em implantação concluída", async () => {
    const target = await makeImplementation("Corrida");
    const results = await Promise.allSettled([
      implementations.complete(target, actors.manager.id),
      activities.create({ name: `Corrida ${suffix}`, description: null, companyId: null, unitId: null, implementationId: target, stageId: null }, actors.manager.id),
    ]);
    const status = (await prisma.implementation.findUniqueOrThrow({ where: { id: target } })).status;
    const pending = await prisma.activity.count({ where: { implementationId: target, status: { not: "COMPLETED" } } });
    assert.ok(!(status === "COMPLETED" && pending > 0), JSON.stringify(results.map((item) => item.status)));
    assert.equal(results.filter((item) => item.status === "fulfilled").length, 1);
  });
});

describe("cancelamento", () => {
  it("cancela com motivo, registra autor e data; cancelamento duplicado é recusado", async () => {
    const id = await makeImplementation("Cancelamento");
    const activity = await makeActivity(id, "Vistoria");
    const result = await implementations.cancel(id, actors.manager.id, { reason: "Cliente desistiu" });
    assert.equal(result.status, "CANCELLED");
    const [event] = await events(id, "IMPLEMENTATION_CANCELLED");
    assert.equal(event?.reason, "Cliente desistiu");
    assert.equal(event?.actorUserId, actors.manager.id);
    assert.ok(event?.createdAt);
    await assert.rejects(() => implementations.cancel(id, actors.manager.id), rejectsWith("IMPLEMENTATION_ALREADY_CANCELLED"));
    // Operações posteriores: execução (Entrega 2), planejamento, edição e responsável.
    await assert.rejects(() => activities.start(actors.manager, activity), rejectsWith("IMPLEMENTATION_CLOSED"));
    await assert.rejects(() => activities.updatePlanning(actors.manager, activity, { planningNotes: "x" }), rejectsWith("IMPLEMENTATION_CLOSED"));
    await assert.rejects(() => implementations.update(id, { description: "x" }, actors.manager.id), rejectsWith("IMPLEMENTATION_CLOSED"));
    await assert.rejects(() => implementations.assignResponsible(id, actors.limited.id, actors.manager.id), rejectsWith("IMPLEMENTATION_CLOSED"));
    // A Central continua listando a atividade, com a ação indisponível e o motivo.
    const page = await activities.findAll(actors.manager, listActivitiesQuerySchema.parse({ implementationId: id }));
    assert.equal(page.total, 1);
    assert.equal(page.items[0]!.actions.start.available, false);
    assert.match(page.items[0]!.actions.start.reason ?? "", /cancelada/);
  });

  it("motivo acima do limite é recusado pela validação", () => {
    assert.throws(() => cancelImplementationSchema.parse({ reason: "x".repeat(2001) }));
    assert.throws(() => cancelImplementationSchema.parse({ status: "CANCELLED" }), "campo inesperado");
  });
});

describe("edição parcial (PATCH)", () => {
  it("preserva campos omitidos, limpa só o que for enviado como null e registra o histórico", async () => {
    const id = await makeImplementation("Edição");
    await implementations.update(id, updateImplementationSchema.parse({ name: `Edição renomeada ${suffix}` }), actors.manager.id);
    let stored = await prisma.implementation.findUniqueOrThrow({ where: { id } });
    assert.equal(stored.description, "Descrição Edição", "descrição preservada");
    assert.equal(stored.commercialNotes, "Notas Edição", "observações preservadas");
    const [event] = await events(id, "IMPLEMENTATION_UPDATED");
    assert.deepEqual(event?.previousValues, { name: `Edição ${suffix}` });
    assert.deepEqual(event?.newValues, { name: `Edição renomeada ${suffix}` });

    await implementations.update(id, updateImplementationSchema.parse({ description: null }), actors.manager.id);
    stored = await prisma.implementation.findUniqueOrThrow({ where: { id } });
    assert.equal(stored.description, null, "null limpa explicitamente");
    assert.equal(stored.commercialNotes, "Notas Edição");

    await implementations.update(id, updateImplementationSchema.parse({ name: `Edição renomeada ${suffix}` }), actors.manager.id);
    assert.equal((await events(id, "IMPLEMENTATION_UPDATED")).length, 2, "sem evento quando nada muda");
    assert.throws(() => updateImplementationSchema.parse({}), "corpo vazio");
    assert.throws(() => updateImplementationSchema.parse({ status: "COMPLETED" }), "status não é editável por PATCH");
  });
});

describe("autorização (HTTP)", () => {
  it("concluir, cancelar, editar e remover documento exigem as permissões próprias", async () => {
    const id = await makeImplementation("HTTP");
    const doc = await uploadPdf(id, "Contrato HTTP");
    assert.equal((await http(actors.limited, "POST", `/implementations/${id}/complete`)).status, 403);
    assert.equal((await http(actors.limited, "POST", `/implementations/${id}/cancel`, { reason: "x" })).status, 403);
    assert.equal((await http(actors.limited, "PATCH", `/implementations/${id}`, { name: "x" })).status, 403);
    assert.equal((await http(actors.limited, "DELETE", `/implementations/${id}/documents/${doc.id}`)).status, 403);
    // Data de conclusão enviada pelo cliente é recusada.
    const withDate = await http(actors.manager, "POST", `/implementations/${id}/complete`, { completedAt: "2020-01-01" });
    assert.equal(withDate.status, 422);
    const ok = await http(actors.manager, "POST", `/implementations/${id}/complete`);
    assert.equal(ok.status, 200);
  });
});

describe("documentos", () => {
  it("exclusão lógica preserva o arquivo; implantação encerrada não remove documentos", async () => {
    const id = await makeImplementation("Documentos");
    const doc = await uploadPdf(id, "Proposta");
    const stored = await prisma.implementationDocument.findUniqueOrThrow({ where: { id: doc.id } });
    await documents.delete(id, doc.id, actors.manager.id);
    const after = await prisma.implementationDocument.findUniqueOrThrow({ where: { id: doc.id } });
    assert.ok(after.deletedAt, "registro preservado como excluído");
    const opened = await fileStorage.open("documents", stored.storageKey);
    opened.stream.destroy();
    assert.ok(opened.sizeBytes > 0, "arquivo físico preservado");

    const kept = await uploadPdf(id, "Contrato final");
    await implementations.complete(id, actors.manager.id);
    await assert.rejects(() => documents.delete(id, kept.id, actors.manager.id), rejectsWith("IMPLEMENTATION_CLOSED"));
    // Anexar continua permitido (política provisória Q9/Q10).
    assert.ok((await uploadPdf(id, "Termo de aceite")).id);
  });

  it("arquivo referenciado por outro registro não é removido", async () => {
    const id = await makeImplementation("Compartilhado");
    const doc = await uploadPdf(id, "Compartilhado");
    const original = await prisma.implementationDocument.findUniqueOrThrow({ where: { id: doc.id } });
    const copy = await prisma.implementationDocument.create({
      data: {
        implementationId: id,
        category: "OTHER",
        name: "Cópia",
        originalName: "copia.pdf",
        storageKey: original.storageKey,
        mimeType: original.mimeType,
        sizeBytes: original.sizeBytes,
        uploadedById: actors.manager.id,
        uploaderName: "manager",
      },
    });
    await prisma.implementationDocument.delete({ where: { id: original.id } });
    assert.equal(await removeStoredFileIfUnreferenced("documents", original.storageKey), false, "a cópia ainda usa o arquivo");
    (await fileStorage.open("documents", original.storageKey)).stream.destroy();
    await prisma.implementationDocument.delete({ where: { id: copy.id } });
    assert.equal(await removeStoredFileIfUnreferenced("documents", original.storageKey), true, "sem referências, pode remover");
    await assert.rejects(() => fileStorage.open("documents", original.storageKey));
  });
});
