// Banco descartável obrigatório: redireciona DATABASE_URL para TEST_DATABASE_URL.
import "../../test/integration-database.js";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, before, describe, it } from "node:test";

/**
 * Trilha de auditoria (mega_test): cada ação administrativa crítica grava um
 * registro na mesma transação, sem senha/hash/token; a consulta exige
 * AUDIT_LOGS_ACCESS; o banco recusa alterar ou apagar registros.
 */
process.env.CORS_ORIGINS = "http://frontend.audit.test";

const { prisma } = await import("../../database/prisma.js");
const { signAccessToken } = await import("../auth/auth.tokens.js");

const suffix = `audit-${Date.now()}`;
type Actor = { id: string; accessProfileId: string };
const actors = {} as Record<"admin" | "viewer", Actor>;
const created = {
  users: [] as string[],
  profiles: [] as string[],
  companies: [] as string[],
  units: [] as string[],
  providers: [] as string[],
  connectivities: [] as string[],
};
let server: Server;
let base = "";

const ADMIN_CODES = [
  "DASHBOARD_ACCESS",
  "USERS_ACCESS",
  "ACCESS_PROFILES_ACCESS",
  "CLIENTS_ACCESS",
  "UNITS_ACCESS",
  "PROVIDERS_ACCESS",
  "AUDIT_LOGS_ACCESS",
];

async function makeActor(key: keyof typeof actors, codes: string[]) {
  const permissions = await prisma.permission.findMany({ where: { code: { in: codes } } });
  assert.equal(permissions.length, codes.length, "catálogo de permissões incompleto no banco de teste");
  const profile = await prisma.accessProfile.create({
    data: { name: `${key} ${suffix}`, profilePermissions: { create: permissions.map((item) => ({ permissionId: item.id })) } },
  });
  created.profiles.push(profile.id);
  const user = await prisma.user.create({ data: { email: `${key}.${suffix}@mega.local`, name: key, passwordHash: "x", accessProfileId: profile.id } });
  created.users.push(user.id);
  actors[key] = { id: user.id, accessProfileId: profile.id };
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
  const json = (await res.json().catch(() => ({}))) as { data?: any; error?: { code?: string } };
  return { status: res.status, data: json.data, code: json.error?.code };
}

const logsOf = (entityId: string) =>
  prisma.auditLog.findMany({ where: { entityId }, orderBy: [{ createdAt: "asc" }, { action: "asc" }] });

before(async () => {
  await makeActor("admin", ADMIN_CODES);
  await makeActor("viewer", ["DASHBOARD_ACCESS", "USERS_ACCESS"]);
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
    await prisma.unitConnectivity.deleteMany({ where: { id: { in: created.connectivities } } });
    await prisma.unitAddress.deleteMany({ where: { unitId: { in: created.units } } });
    await prisma.unit.deleteMany({ where: { id: { in: created.units } } });
    await prisma.provider.deleteMany({ where: { id: { in: created.providers } } });
    await prisma.companyAddress.deleteMany({ where: { companyId: { in: created.companies } } });
    await prisma.company.deleteMany({ where: { id: { in: created.companies } } });
    await prisma.authSession.deleteMany({ where: { userId: { in: created.users } } });
    // Os registros de auditoria ficam (somente inserção); o autor vira nulo.
    await prisma.user.deleteMany({ where: { id: { in: created.users } } });
    await prisma.profilePermission.deleteMany({ where: { accessProfileId: { in: created.profiles } } });
    await prisma.accessProfile.deleteMany({ where: { id: { in: created.profiles } } });
  } finally {
    await prisma.$disconnect();
  }
});

describe("auditoria de usuários e perfis", () => {
  let targetProfileId = "";
  let otherProfileId = "";

  it("criação de perfil registra nome e permissões; troca de permissões registra o que entrou e saiu", async () => {
    const create = await http(actors.admin, "POST", "/access-profiles", {
      name: `Alvo ${suffix}`,
      permissionCodes: ["DASHBOARD_ACCESS"],
    });
    assert.equal(create.status, 201, JSON.stringify(create));
    targetProfileId = create.data.id;
    created.profiles.push(targetProfileId);

    const update = await http(actors.admin, "PATCH", `/access-profiles/${targetProfileId}`, {
      description: "Perfil de teste",
      permissionCodes: ["CLIENTS_ACCESS"],
    });
    assert.equal(update.status, 200, JSON.stringify(update));

    const logs = await logsOf(targetProfileId);
    assert.deepEqual(logs.map((log) => log.action).sort(), [
      "ACCESS_PROFILE_CREATED",
      "ACCESS_PROFILE_PERMISSIONS_CHANGED",
      "ACCESS_PROFILE_UPDATED",
    ]);
    const createdLog = logs.find((log) => log.action === "ACCESS_PROFILE_CREATED")!;
    assert.deepEqual((createdLog.changes as any).permissions, { from: [], to: ["DASHBOARD_ACCESS"] });
    const permissionsLog = logs.find((log) => log.action === "ACCESS_PROFILE_PERMISSIONS_CHANGED")!;
    assert.deepEqual(permissionsLog.changes, { added: ["CLIENTS_ACCESS"], removed: ["DASHBOARD_ACCESS"] });
    assert.ok(logs.every((log) => log.actorUserId === actors.admin.id && log.ipAddress));

    const other = await http(actors.admin, "POST", "/access-profiles", { name: `Outro ${suffix}`, permissionCodes: ["DASHBOARD_ACCESS"] });
    otherProfileId = other.data.id;
    created.profiles.push(otherProfileId);
  });

  it("usuário: criação e cada tipo de alteração geram registros, sem senha nem hash", async () => {
    const create = await http(actors.admin, "POST", "/users", {
      name: "Pessoa Auditada",
      email: `pessoa.${suffix}@mega.local`,
      password: "SenhaForte123",
      accessProfileId: targetProfileId,
    });
    assert.equal(create.status, 201, JSON.stringify(create));
    const userId = create.data.id;
    created.users.push(userId);

    const update = await http(actors.admin, "PATCH", `/users/${userId}`, {
      name: "Pessoa Renomeada",
      password: "OutraSenha456",
      accessProfileId: otherProfileId,
      status: "INACTIVE",
    });
    assert.equal(update.status, 200, JSON.stringify(update));

    const logs = await logsOf(userId);
    const actions = logs.map((log) => log.action).sort();
    assert.deepEqual(actions, [
      "USER_CREATED",
      "USER_DATA_UPDATED",
      "USER_PASSWORD_CHANGED",
      "USER_PROFILE_CHANGED",
      "USER_STATUS_CHANGED",
    ]);
    const byAction = Object.fromEntries(logs.map((log) => [log.action, log.changes as any]));
    assert.deepEqual(byAction.USER_DATA_UPDATED, { name: { from: "Pessoa Auditada", to: "Pessoa Renomeada" } });
    assert.deepEqual(byAction.USER_PROFILE_CHANGED, { accessProfileId: { from: targetProfileId, to: otherProfileId } });
    assert.deepEqual(byAction.USER_STATUS_CHANGED, { status: { from: "ACTIVE", to: "INACTIVE" } });
    assert.deepEqual(byAction.USER_PASSWORD_CHANGED, { selfService: false });

    const serialized = JSON.stringify(logs).toLowerCase();
    for (const secret of ["senhaforte123", "outrasenha456", "passwordhash", "$2b$"]) {
      assert.equal(serialized.includes(secret), false, `vazou ${secret}`);
    }
  });

  it("operação recusada não grava auditoria", async () => {
    const before = await prisma.auditLog.count({ where: { actorUserId: actors.admin.id } });
    const self = await http(actors.admin, "PATCH", `/users/${actors.admin.id}`, { status: "INACTIVE" });
    assert.equal(self.code, "USER_SELF_ADMIN_CHANGE_FORBIDDEN");
    assert.equal(await prisma.auditLog.count({ where: { actorUserId: actors.admin.id } }), before);
  });
});

describe("auditoria de cadastros", () => {
  it("empresa: criação, alteração (com endereço) e exclusão; o registro sobrevive à exclusão", async () => {
    const create = await http(actors.admin, "POST", "/companies", {
      tradeName: `Empresa ${suffix}`,
      address: { name: "Matriz", city: "Uberaba", state: "MG" },
    });
    assert.equal(create.status, 201, JSON.stringify(create));
    const companyId = create.data.id;
    created.companies.push(companyId);

    const noop = await http(actors.admin, "PATCH", `/companies/${companyId}`, { tradeName: `Empresa ${suffix}` });
    assert.equal(noop.status, 200);
    const update = await http(actors.admin, "PATCH", `/companies/${companyId}`, {
      observations: "Cliente estratégico",
      address: { name: "Matriz", city: "Araxá", state: "MG" },
    });
    assert.equal(update.status, 200, JSON.stringify(update));
    const remove = await http(actors.admin, "DELETE", `/companies/${companyId}`);
    assert.equal(remove.status, 200, JSON.stringify(remove));

    const logs = await logsOf(companyId);
    assert.deepEqual(logs.map((log) => log.action), ["COMPANY_CREATED", "COMPANY_UPDATED", "COMPANY_DELETED"]);
    const updated = logs[1]!.changes as any;
    assert.deepEqual(Object.keys(updated).sort(), ["address", "observations"]);
    assert.equal(updated.address.from.city, "Uberaba");
    assert.equal(updated.address.to.city, "Araxá");
    assert.equal((logs[2]!.changes as any).tradeName.to, null);
  });

  it("fornecedor, unidade e conectividade registram criação, alteração e exclusão/inativação", async () => {
    const company = await prisma.company.create({ data: { tradeName: `Base ${suffix}` } });
    created.companies.push(company.id);

    const provider = await http(actors.admin, "POST", "/providers", { name: `Provedor ${suffix}` });
    assert.equal(provider.status, 201, JSON.stringify(provider));
    created.providers.push(provider.data.id);
    await http(actors.admin, "PATCH", `/providers/${provider.data.id}`, { phone: "3433330000" });

    const unit = await http(actors.admin, "POST", "/units", { companyId: company.id, name: `UFV ${suffix}`, type: "UFV" });
    assert.equal(unit.status, 201, JSON.stringify(unit));
    created.units.push(unit.data.id);
    await http(actors.admin, "PATCH", `/units/${unit.data.id}`, { name: `UFV ${suffix} 2` });

    const connectivity = await http(actors.admin, "POST", "/unit-connectivities", {
      unitId: unit.data.id,
      providerId: provider.data.id,
      technology: "FIBRA",
      publicIp: "200.200.200.1",
    });
    assert.equal(connectivity.status, 201, JSON.stringify(connectivity));
    created.connectivities.push(connectivity.data.id);
    const changeIp = await http(actors.admin, "PATCH", `/unit-connectivities/${connectivity.data.id}`, { publicIp: "200.200.200.2" });
    assert.equal(changeIp.status, 200, JSON.stringify(changeIp));
    const inactivate = await http(actors.admin, "DELETE", `/unit-connectivities/${connectivity.data.id}`);
    assert.equal(inactivate.status, 200, JSON.stringify(inactivate));

    assert.deepEqual((await logsOf(provider.data.id)).map((log) => log.action), ["PROVIDER_CREATED", "PROVIDER_UPDATED"]);
    assert.deepEqual((await logsOf(unit.data.id)).map((log) => log.action), ["UNIT_CREATED", "UNIT_UPDATED"]);
    const connectivityLogs = await logsOf(connectivity.data.id);
    assert.deepEqual(connectivityLogs.map((log) => log.action), [
      "UNIT_CONNECTIVITY_CREATED",
      "UNIT_CONNECTIVITY_UPDATED",
      "UNIT_CONNECTIVITY_DELETED",
    ]);
    assert.deepEqual(connectivityLogs[1]!.changes, { publicIp: { from: "200.200.200.1", to: "200.200.200.2" } });
    assert.deepEqual((connectivityLogs[2]!.changes as any).status, { from: "ACTIVE", to: "INACTIVE" });
  });
});

describe("consulta e integridade da trilha", () => {
  it("consulta exige AUDIT_LOGS_ACCESS, filtra e pagina", async () => {
    assert.equal((await http(actors.viewer, "GET", "/audit-logs")).status, 403);

    const page = await http(actors.admin, "GET", `/audit-logs?actorUserId=${actors.admin.id}&pageSize=2&page=1`);
    assert.equal(page.status, 200, JSON.stringify(page));
    assert.equal(page.data.items.length, 2);
    assert.equal(page.data.pageSize, 2);
    assert.ok(page.data.total >= 10);
    assert.equal(page.data.totalPages, Math.ceil(page.data.total / 2));
    assert.equal(page.data.items[0].actor.id, actors.admin.id);

    const filtered = await http(actors.admin, "GET", `/audit-logs?entityType=COMPANY&action=COMPANY_DELETED&actorUserId=${actors.admin.id}`);
    assert.equal(filtered.status, 200);
    assert.ok(filtered.data.items.length >= 1);
    assert.ok(filtered.data.items.every((item: { action: string }) => item.action === "COMPANY_DELETED"));

    assert.equal((await http(actors.admin, "GET", "/audit-logs?entityType=QUALQUER")).status, 422);
  });

  it("período em datas (AAAA-MM-DD) cobre o dia inteiro no fuso de Brasília", async () => {
    const { addCalendarDays, businessTodayIso } = await import("../../shared/dates/business-date.js");
    const today = businessTodayIso();
    const sameDay = await http(actors.admin, "GET", `/audit-logs?actorUserId=${actors.admin.id}&from=${today}&to=${today}`);
    assert.equal(sameDay.status, 200);
    assert.ok(sameDay.data.total >= 10, "registros de hoje entram quando de = até = hoje");

    const tomorrow = addCalendarDays(today, 1);
    const future = await http(actors.admin, "GET", `/audit-logs?actorUserId=${actors.admin.id}&from=${tomorrow}`);
    assert.equal(future.data.total, 0);

    assert.equal((await http(actors.admin, "GET", `/audit-logs?from=${tomorrow}&to=${today}`)).status, 422);
  });

  it("o banco recusa alterar ou apagar registros, mas anula o autor removido", async () => {
    const log = await prisma.auditLog.findFirstOrThrow({ where: { actorUserId: actors.admin.id } });
    await assert.rejects(prisma.auditLog.update({ where: { id: log.id }, data: { action: "ADULTERADO" } }), /somente inserção/);
    await assert.rejects(prisma.auditLog.delete({ where: { id: log.id } }), /somente inserção/);

    const ghost = await prisma.user.create({
      data: { email: `ghost.${suffix}@mega.local`, passwordHash: "x", accessProfileId: actors.viewer.accessProfileId },
    });
    const ghostLog = await prisma.auditLog.create({
      data: { actorUserId: ghost.id, action: "USER_DATA_UPDATED", entityType: "USER", entityId: ghost.id },
    });
    await prisma.user.delete({ where: { id: ghost.id } });
    const kept = await prisma.auditLog.findUniqueOrThrow({ where: { id: ghostLog.id } });
    assert.equal(kept.actorUserId, null);
    assert.equal(kept.action, "USER_DATA_UPDATED");
  });
});
