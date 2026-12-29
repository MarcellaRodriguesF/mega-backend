// Banco descartável obrigatório: redireciona DATABASE_URL para TEST_DATABASE_URL.
import "../../test/integration-database.js";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, before, describe, it } from "node:test";

/**
 * Funções profissionais (mega_test): cadastro dinâmico gerido por quem tem
 * USERS_ACCESS, vínculo com usuários, desativação, exclusão protegida,
 * auditoria, exibição nos seletores e independência total dos perfis de acesso.
 */
process.env.CORS_ORIGINS = "http://frontend.functions.test";

const { prisma } = await import("../../database/prisma.js");
const { signAccessToken } = await import("../auth/auth.tokens.js");

const suffix = `pf-${Date.now()}`;
type Actor = { id: string; accessProfileId: string };
const actors = {} as Record<"admin" | "noUsers" | "operator", Actor>;
const created = { users: [] as string[], profiles: [] as string[], functions: [] as string[] };
let server: Server;
let base = "";

const ADMIN_CODES = ["USERS_ACCESS", "ACCESS_PROFILES_ACCESS", "DAILY_REPORTS_ACCESS", "DAILY_REPORTS_EDIT", "ACTIVITIES_ACCESS", "ACTIVITIES_ASSIGN", "AUDIT_LOGS_ACCESS"];
// Perfil operacional: preenche diário, mas não aprova nem administra usuários.
const OPERATOR_CODES = ["DAILY_REPORTS_ACCESS", "DAILY_REPORTS_EDIT"];

async function makeActor(key: keyof typeof actors, codes: string[]) {
  const permissions = await prisma.permission.findMany({ where: { code: { in: codes } } });
  assert.equal(permissions.length, codes.length, "catálogo de permissões incompleto no banco de teste");
  const profile = await prisma.accessProfile.create({
    data: { name: `${key} ${suffix}`, profilePermissions: { create: permissions.map((item) => ({ permissionId: item.id })) } },
  });
  created.profiles.push(profile.id);
  const user = await prisma.user.create({ data: { email: `${key}.${suffix}@mega.local`, name: `${key} ${suffix}`, passwordHash: "x", accessProfileId: profile.id } });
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

async function createFunction(name: string) {
  const response = await http(actors.admin, "POST", "/professional-functions", { name });
  assert.equal(response.status, 201, JSON.stringify(response));
  created.functions.push(response.data.id);
  return response.data as { id: string; name: string; isActive: boolean; usersCount: number };
}

before(async () => {
  await makeActor("admin", ADMIN_CODES);
  await makeActor("noUsers", ["DASHBOARD_ACCESS"]);
  await makeActor("operator", OPERATOR_CODES);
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
    await prisma.authSession.deleteMany({ where: { userId: { in: created.users } } });
    await prisma.user.deleteMany({ where: { id: { in: created.users } } });
    await prisma.professionalFunction.deleteMany({ where: { id: { in: created.functions } } });
    await prisma.profilePermission.deleteMany({ where: { accessProfileId: { in: created.profiles } } });
    await prisma.accessProfile.deleteMany({ where: { id: { in: created.profiles } } });
  } finally {
    await prisma.$disconnect();
  }
});

describe("cadastro de funções profissionais", () => {
  it("exige USERS_ACCESS para consultar e alterar", async () => {
    assert.equal((await http(actors.noUsers, "GET", "/professional-functions")).status, 403);
    assert.equal((await http(actors.noUsers, "POST", "/professional-functions", { name: `Bloqueada ${suffix}` })).status, 403);
    assert.equal((await http(actors.operator, "GET", "/professional-functions")).status, 403);
  });

  it("cria, impede nome duplicado (ignorando acento e caixa), edita e lista", async () => {
    const engineer = await createFunction(`Engenheiro ${suffix}`);
    assert.equal(engineer.isActive, true);
    assert.equal(engineer.usersCount, 0);

    const duplicated = await http(actors.admin, "POST", "/professional-functions", { name: `  ENGENHEIRO   ${suffix.toUpperCase()} ` });
    assert.equal(duplicated.status, 409);
    assert.equal(duplicated.code, "PROFESSIONAL_FUNCTION_ALREADY_EXISTS");

    const edited = await http(actors.admin, "PATCH", `/professional-functions/${engineer.id}`, { description: "Responsável técnico" });
    assert.equal(edited.status, 200);
    assert.equal(edited.data.description, "Responsável técnico");

    const listed = await http(actors.admin, "GET", `/professional-functions?search=${encodeURIComponent(suffix)}`);
    assert.equal(listed.status, 200);
    assert.ok(listed.data.some((item: { id: string }) => item.id === engineer.id));

    assert.equal((await http(actors.admin, "POST", "/professional-functions", { name: "x" })).status, 422);
    assert.equal((await http(actors.admin, "POST", "/professional-functions", { name: "Válida", isActive: false })).status, 422, "campos desconhecidos são recusados");
  });

  it("vincula ao usuário na criação e na edição, com auditoria", async () => {
    const technician = await createFunction(`Técnico ${suffix}`);
    const electrician = await createFunction(`Eletricista ${suffix}`);
    const profile = actors.operator.accessProfileId;

    const user = await http(actors.admin, "POST", "/users", {
      name: `Colaborador ${suffix}`,
      email: `colaborador.${suffix}@mega.local`,
      password: "SenhaForte#2026",
      accessProfileId: profile,
      professionalFunctionId: technician.id,
    });
    assert.equal(user.status, 201, JSON.stringify(user));
    created.users.push(user.data.id);
    assert.deepEqual(user.data.professionalFunction, { id: technician.id, name: technician.name, isActive: true });

    const changed = await http(actors.admin, "PATCH", `/users/${user.data.id}`, { professionalFunctionId: electrician.id });
    assert.equal(changed.status, 200);
    assert.equal(changed.data.professionalFunction.name, electrician.name);

    const removed = await http(actors.admin, "PATCH", `/users/${user.data.id}`, { professionalFunctionId: null });
    assert.equal(removed.status, 200);
    assert.equal(removed.data.professionalFunction, null);

    const logs = await prisma.auditLog.findMany({ where: { entityId: user.data.id }, orderBy: { createdAt: "asc" } });
    assert.equal((logs[0]?.changes as any).professionalFunction.to, technician.name);
    const functionLogs = logs.filter((log) => log.action === "USER_PROFESSIONAL_FUNCTION_CHANGED");
    assert.deepEqual(functionLogs.map((log) => (log.changes as any).professionalFunction), [
      { from: technician.name, to: electrician.name },
      { from: electrician.name, to: null },
    ]);

    const invalid = await http(actors.admin, "PATCH", `/users/${user.data.id}`, { professionalFunctionId: "00000000-0000-4000-8000-000000000000" });
    assert.equal(invalid.status, 422);
    assert.equal(invalid.code, "PROFESSIONAL_FUNCTION_INVALID");
  });

  it("desativada: some das novas seleções, mas quem já tem continua com ela", async () => {
    const supervisor = await createFunction(`Supervisor ${suffix}`);
    const holder = await http(actors.admin, "POST", "/users", {
      email: `supervisor.${suffix}@mega.local`,
      password: "SenhaForte#2026",
      accessProfileId: actors.operator.accessProfileId,
      professionalFunctionId: supervisor.id,
    });
    assert.equal(holder.status, 201);
    created.users.push(holder.data.id);

    const deactivated = await http(actors.admin, "PATCH", `/professional-functions/${supervisor.id}`, { isActive: false });
    assert.equal(deactivated.status, 200);
    assert.equal(deactivated.data.isActive, false);
    assert.equal(deactivated.data.usersCount, 1);

    const active = await http(actors.admin, "GET", "/professional-functions?status=ACTIVE");
    assert.ok(!active.data.some((item: { id: string }) => item.id === supervisor.id));

    const newcomer = await http(actors.admin, "POST", "/users", {
      email: `novo.${suffix}@mega.local`,
      password: "SenhaForte#2026",
      accessProfileId: actors.operator.accessProfileId,
      professionalFunctionId: supervisor.id,
    });
    assert.equal(newcomer.status, 422);
    assert.equal(newcomer.code, "PROFESSIONAL_FUNCTION_INACTIVE");

    const keep = await http(actors.admin, "PATCH", `/users/${holder.data.id}`, { name: "Mantém a função", professionalFunctionId: supervisor.id });
    assert.equal(keep.status, 200, "reenviar a função atual desativada é aceito");
    assert.deepEqual(keep.data.professionalFunction, { id: supervisor.id, name: supervisor.name, isActive: false });

    const blocked = await http(actors.admin, "DELETE", `/professional-functions/${supervisor.id}`);
    assert.equal(blocked.status, 409);
    assert.equal(blocked.code, "PROFESSIONAL_FUNCTION_IN_USE");
    assert.ok(await prisma.professionalFunction.findUnique({ where: { id: supervisor.id } }));
  });

  it("exclui função sem vínculo e registra na auditoria", async () => {
    const unused = await createFunction(`Instalador ${suffix}`);
    const removed = await http(actors.admin, "DELETE", `/professional-functions/${unused.id}`);
    assert.equal(removed.status, 200);
    assert.equal(await prisma.professionalFunction.findUnique({ where: { id: unused.id } }), null);
    const actions = (await prisma.auditLog.findMany({ where: { entityId: unused.id }, orderBy: { createdAt: "asc" } })).map((log) => log.action);
    assert.deepEqual(actions, ["PROFESSIONAL_FUNCTION_CREATED", "PROFESSIONAL_FUNCTION_DELETED"]);
  });
});

describe("independência entre função profissional e perfil de acesso", () => {
  it("função 'Engenheiro' com perfil operacional não ganha permissões de administração", async () => {
    const engineer = await prisma.professionalFunction.findFirstOrThrow({ where: { id: { in: created.functions }, name: { startsWith: "Engenheiro" } } });
    await prisma.user.update({ where: { id: actors.operator.id }, data: { professionalFunctionId: engineer.id } });

    assert.equal((await http(actors.operator, "GET", "/users")).status, 403);
    assert.equal((await http(actors.operator, "GET", "/audit-logs")).status, 403);
    assert.equal((await http(actors.operator, "GET", "/professional-functions")).status, 403);
    const me = await http(actors.operator, "GET", "/auth/me");
    assert.equal(me.status, 200);
    assert.deepEqual([...me.data.user.permissions].sort(), [...OPERATOR_CODES].sort(), "permissões vêm só do perfil");
  });

  it("administrador sem função continua com todos os acessos do perfil", async () => {
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: actors.admin.id } })).professionalFunctionId, null);
    assert.equal((await http(actors.admin, "GET", "/users")).status, 200);
    assert.equal((await http(actors.admin, "GET", "/audit-logs")).status, 200);
  });
});

describe("exibição nos seletores", () => {
  it("usuários para atribuição de atividade e sugestões de mão de obra trazem a função", async () => {
    const assignable = await http(actors.admin, "GET", "/activities/catalog/users");
    assert.equal(assignable.status, 200);
    const operator = assignable.data.find((item: { id: string }) => item.id === actors.operator.id);
    assert.ok(operator?.professionalFunction?.name.startsWith("Engenheiro"));

    const labor = await http(actors.admin, "GET", "/daily-reports/catalog/labor");
    assert.equal(labor.status, 200, JSON.stringify(labor));
    const laborUser = labor.data.users.find((item: { id: string }) => item.id === actors.operator.id);
    assert.ok(laborUser?.professionalFunction?.startsWith("Engenheiro"));
    assert.ok(labor.data.roles.some((role: string) => role.startsWith(`Técnico ${suffix}`)), "funções ativas entram nas sugestões");
    assert.ok(!labor.data.roles.some((role: string) => role.startsWith(`Supervisor ${suffix}`)), "função desativada não é sugerida");
  });
});
