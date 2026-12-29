// Banco descartável obrigatório: redireciona DATABASE_URL para TEST_DATABASE_URL.
import "../../test/integration-database.js";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";

import { prisma } from "../../database/prisma.js";

/**
 * Entrega 3 — segurança ponta a ponta pela API real, com sessões reais em
 * mega_test: autenticação, sessão/refresh, escalonamento de privilégio,
 * último administrador, usuários inativos, CORS/origem e upload.
 *
 * Administradores pré-existentes no banco de teste são desativados durante a
 * execução (para que "último administrador" seja controlável) e restaurados
 * no fim.
 */

const ALLOWED_ORIGIN = "http://frontend.security.test";
process.env.CORS_ORIGINS = ALLOWED_ORIGIN;
process.env.LOGIN_RATE_LIMIT_MAX_PER_ACCOUNT = "5";
process.env.LOGIN_RATE_LIMIT_MAX_PER_IP = "50";
process.env.AUTH_REFRESH_GRACE_SECONDS = "30";

const suffix = `sec-${Date.now()}`;
const PASSWORD = "Senha-de-teste-123";
let server: Server;
let base = "";
let loginAttempts: { clear(): void };

const created = { users: [] as string[], profiles: [] as string[], companies: [] as string[], activities: [] as string[] };
let restoredAdmins: string[] = [];
const people: Record<string, { id: string; email: string; profileId: string }> = {};
let allCodes: string[] = [];

class Client {
  private jar = new Map<string, string>();
  constructor(private readonly origin: string | null = ALLOWED_ORIGIN) {}

  cookie(name: string) {
    return this.jar.get(name);
  }

  setCookie(name: string, value: string) {
    this.jar.set(name, value);
  }

  async call(method: string, path: string, body?: unknown, extraHeaders: Record<string, string> = {}) {
    const headers: Record<string, string> = { ...extraHeaders };
    if (this.origin) headers.origin = this.origin;
    if (this.jar.size) headers.cookie = [...this.jar].map(([key, value]) => `${key}=${value}`).join("; ");
    let payload: BodyInit | undefined;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined) {
      headers["content-type"] = "application/json";
      payload = JSON.stringify(body);
    }
    const res = await fetch(`${base}/api/v1${path}`, { method, headers, body: payload });
    for (const raw of res.headers.getSetCookie()) {
      const [pair, ...attributes] = raw.split(";");
      const [name, ...rest] = pair!.split("=");
      const value = rest.join("=");
      const expired = attributes.some((item) => /expires=Thu, 01 Jan 1970/i.test(item)) || value === "";
      if (expired) this.jar.delete(name!.trim());
      else this.jar.set(name!.trim(), value);
    }
    const text = await res.text();
    let json: { message?: string; error?: { code?: string; details?: { message: string }[] }; data?: unknown } = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      // corpo não JSON
    }
    return { status: res.status, code: json.error?.code, message: json.message, data: json.data as never, headers: res.headers };
  }

  async login(email: string, password = PASSWORD) {
    return this.call("POST", "/auth/login", { email, password });
  }
}

async function makeProfile(key: string, codes: string[]) {
  const permissions = await prisma.permission.findMany({ where: { code: { in: codes } } });
  assert.equal(permissions.length, codes.length, `permissões do catálogo para ${key}`);
  const profile = await prisma.accessProfile.create({
    data: {
      name: `${key} ${suffix}`,
      profilePermissions: { create: permissions.map((permission) => ({ permissionId: permission.id })) },
    },
  });
  created.profiles.push(profile.id);
  return profile.id;
}

async function makeUser(key: string, profileId: string, status = "ACTIVE") {
  const email = `${key}.${suffix}@mega.local`;
  const user = await prisma.user.create({
    data: { email, name: `${key} ${suffix}`, passwordHash: await bcrypt.hash(PASSWORD, 4), accessProfileId: profileId, status },
  });
  created.users.push(user.id);
  people[key] = { id: user.id, email, profileId };
  return user.id;
}

before(async () => {
  // Isola a contagem de administradores deste teste.
  const admins = await prisma.user.findMany({
    where: {
      status: "ACTIVE",
      accessProfile: {
        is: {
          AND: [
            { profilePermissions: { some: { permission: { code: "USERS_ACCESS" } } } },
            { profilePermissions: { some: { permission: { code: "ACCESS_PROFILES_ACCESS" } } } },
          ],
        },
      },
    },
    select: { id: true },
  });
  restoredAdmins = admins.map((item) => item.id);
  if (restoredAdmins.length) {
    await prisma.user.updateMany({ where: { id: { in: restoredAdmins } }, data: { status: "INACTIVE" } });
  }

  allCodes = (await prisma.permission.findMany({ select: { code: true } })).map((item) => item.code);
  const adminProfile = await makeProfile("ADMIN", allCodes);
  const adminProfile2 = await makeProfile("ADMIN-2", allCodes);
  const usersManager = await makeProfile("GESTOR-USUARIOS", ["USERS_ACCESS", "ACTIVITIES_ACCESS"]);
  const profilesManager = await makeProfile("GESTOR-PERFIS", ["ACCESS_PROFILES_ACCESS", "ACTIVITIES_ACCESS"]);
  const common = await makeProfile("COMUM", ["ACTIVITIES_ACCESS"]);
  await makeProfile("INATIVO", ["ACTIVITIES_ACCESS"]).then((id) =>
    prisma.accessProfile.update({ where: { id }, data: { status: "INACTIVE" } }).then(() => (people.inactiveProfile = { id, email: "", profileId: id })),
  );

  await makeUser("admin", adminProfile);
  await makeUser("admin2", adminProfile2);
  await makeUser("usersManager", usersManager);
  await makeUser("profilesManager", profilesManager);
  await makeUser("common", common);
  await makeUser("common2", common);
  await makeUser("inactive", common, "INACTIVE");

  const company = await prisma.company.create({ data: { tradeName: `Cliente ${suffix}` } });
  created.companies.push(company.id);

  const { app } = await import("../../app.js");
  ({ loginAttempts } = await import("./auth.service.js"));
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
    await prisma.activityAssignment.deleteMany({ where: { activityId: { in: created.activities } } });
    await prisma.activity.deleteMany({ where: { id: { in: created.activities } } });
    await prisma.company.deleteMany({ where: { id: { in: created.companies } } });
    await prisma.authSession.deleteMany({ where: { userId: { in: created.users } } });
    await prisma.user.deleteMany({ where: { id: { in: created.users } } });
    await prisma.profilePermission.deleteMany({ where: { accessProfileId: { in: created.profiles } } });
    await prisma.accessProfile.deleteMany({ where: { id: { in: created.profiles } } });
  } finally {
    if (restoredAdmins.length) {
      await prisma.user.updateMany({ where: { id: { in: restoredAdmins } }, data: { status: "ACTIVE" } });
    }
    await prisma.$disconnect();
  }
});

beforeEach(() => loginAttempts?.clear());

async function loggedIn(key: string) {
  const client = new Client();
  const res = await client.login(people[key]!.email);
  assert.equal(res.status, 200, `login de ${key}`);
  return client;
}

describe("autenticação", () => {
  it("credenciais inválidas: mesma resposta para senha errada e e-mail inexistente", async () => {
    const wrongPassword = await new Client().login(people.common!.email, "senha-errada");
    const unknownEmail = await new Client().login(`ninguem.${suffix}@mega.local`, "senha-errada");
    assert.equal(wrongPassword.status, 401);
    assert.equal(wrongPassword.code, "INVALID_CREDENTIALS");
    assert.deepEqual(
      [unknownEmail.status, unknownEmail.code, unknownEmail.message],
      [wrongPassword.status, wrongPassword.code, wrongPassword.message],
    );
  });

  it("login válido entrega cookies httpOnly e nenhum token no corpo", async () => {
    const client = new Client();
    const res = await client.login(people.common!.email);
    assert.equal(res.status, 200);
    assert.ok(client.cookie("mega_session"));
    assert.ok(client.cookie("mega_refresh"));
    assert.ok(!JSON.stringify(res.data).includes(client.cookie("mega_session")!));
    assert.equal((await client.call("GET", "/auth/me")).status, 200);
  });

  it("tentativas excessivas: 429 com Retry-After, inclusive com a senha certa", async () => {
    const client = new Client();
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      assert.equal((await client.login(people.common2!.email, `errada-${attempt}`)).status, 401);
    }
    const blocked = await client.login(people.common2!.email);
    assert.equal(blocked.status, 429);
    assert.equal(blocked.code, "TOO_MANY_LOGIN_ATTEMPTS");
    assert.ok(Number(blocked.headers.get("retry-after")) > 0);
    // Outra conta não é afetada pelo bloqueio desta.
    assert.equal((await new Client().login(people.common!.email)).status, 200);
    // E-mail inexistente também é limitado (não revela existência).
    for (let attempt = 1; attempt <= 5; attempt += 1) await new Client().login(`fantasma.${suffix}@mega.local`, "x");
    assert.equal((await new Client().login(`fantasma.${suffix}@mega.local`, "x")).status, 429);
  });

  it("usuário inativo e perfil inativo não autenticam", async () => {
    const inactive = await new Client().login(people.inactive!.email);
    assert.equal(inactive.status, 403);
    assert.equal(inactive.code, "ACCOUNT_UNAVAILABLE");
    const wrong = await new Client().login(people.inactive!.email, "senha-errada");
    assert.equal(wrong.code, "INVALID_CREDENTIALS", "sem a senha não se descobre que a conta está inativa");
    const user = await makeUser("inactiveProfileUser", people.inactiveProfile!.profileId);
    assert.ok(user);
    assert.equal((await new Client().login(people.inactiveProfileUser!.email)).code, "ACCOUNT_UNAVAILABLE");
  });

  it("access token expirado devolve AUTH_TOKEN_EXPIRED; sem token, AUTH_TOKEN_MISSING", async () => {
    const client = await loggedIn("common");
    const sid = (jwt.decode(client.cookie("mega_session")!) as { sid: string }).sid;
    const expired = jwt.sign(
      { sid, typ: "access", accessProfileId: "x", exp: Math.floor(Date.now() / 1000) - 5 },
      process.env.JWT_ACCESS_SECRET!,
      { subject: people.common!.id },
    );
    const stale = new Client();
    stale.setCookie("mega_session", expired);
    assert.equal((await stale.call("GET", "/auth/me")).code, "AUTH_TOKEN_EXPIRED");
    assert.equal((await new Client().call("GET", "/activities")).code, "AUTH_TOKEN_MISSING");
  });

  it("refresh token inválido ou expirado é recusado", async () => {
    const forged = new Client();
    forged.setCookie("mega_refresh", "token-qualquer");
    assert.equal((await forged.call("POST", "/auth/refresh")).code, "REFRESH_TOKEN_INVALID");
    const client = await loggedIn("common");
    const claims = jwt.decode(client.cookie("mega_refresh")!) as { sid: string; jti: string };
    const expired = jwt.sign(
      { sid: claims.sid, typ: "refresh", exp: Math.floor(Date.now() / 1000) - 5 },
      process.env.JWT_REFRESH_SECRET!,
      { subject: people.common!.id, jwtid: claims.jti },
    );
    const stale = new Client();
    stale.setCookie("mega_refresh", expired);
    assert.equal((await stale.call("POST", "/auth/refresh")).code, "REFRESH_TOKEN_EXPIRED");
    assert.equal((await new Client().call("POST", "/auth/refresh")).code, "REFRESH_TOKEN_MISSING");
  });

  it("refresh rotaciona o token; reutilizar um token já substituído revoga a sessão", async () => {
    const client = await loggedIn("common");
    const first = client.cookie("mega_refresh")!;
    assert.equal((await client.call("POST", "/auth/refresh")).status, 200);
    const second = client.cookie("mega_refresh")!;
    assert.notEqual(second, first, "novo refresh token");

    // Requisição simultânea com o token anterior, dentro da tolerância: só renova o access.
    const concurrent = new Client();
    concurrent.setCookie("mega_refresh", first);
    const grace = await concurrent.call("POST", "/auth/refresh");
    assert.equal(grace.status, 200);
    assert.equal(concurrent.cookie("mega_refresh"), first, "não emite novo refresh token");

    assert.equal((await client.call("POST", "/auth/refresh")).status, 200);
    // Agora `first` não é o atual nem o anterior: é reutilização.
    const attacker = new Client();
    attacker.setCookie("mega_refresh", first);
    const reuse = await attacker.call("POST", "/auth/refresh");
    assert.equal(reuse.code, "REFRESH_TOKEN_REUSED");
    const legit = await client.call("POST", "/auth/refresh");
    assert.equal(legit.code, "AUTH_SESSION_REVOKED", "a sessão inteira foi revogada");
  });

  it("logout revoga a sessão: o access token anterior deixa de valer", async () => {
    const client = await loggedIn("common");
    const access = client.cookie("mega_session")!;
    const refresh = client.cookie("mega_refresh")!;
    assert.equal((await client.call("POST", "/auth/logout")).status, 200);
    assert.equal(client.cookie("mega_session"), undefined, "cookies limpos");
    const replay = new Client();
    replay.setCookie("mega_session", access);
    replay.setCookie("mega_refresh", refresh);
    assert.equal((await replay.call("GET", "/auth/me")).code, "AUTH_SESSION_REVOKED");
    assert.equal((await replay.call("POST", "/auth/refresh")).code, "AUTH_SESSION_REVOKED");
  });
});

describe("escalonamento de privilégio", () => {
  it("usuário comum não altera usuários nem perfis", async () => {
    const client = await loggedIn("common");
    assert.equal((await client.call("PATCH", `/users/${people.common!.id}`, { accessProfileId: people.admin!.profileId })).status, 403);
    assert.equal((await client.call("PATCH", `/users/${people.common2!.id}`, { status: "INACTIVE" })).status, 403);
    assert.equal((await client.call("GET", "/access-profiles")).status, 403);
    assert.equal((await client.call("POST", "/access-profiles", { name: `X ${suffix}`, permissionCodes: ["USERS_ACCESS"] })).status, 403);
  });

  it("ninguém altera o próprio perfil ou status", async () => {
    const manager = await loggedIn("usersManager");
    const own = await manager.call("PATCH", `/users/${people.usersManager!.id}`, { accessProfileId: people.admin!.profileId });
    assert.equal(own.code, "USER_SELF_ADMIN_CHANGE_FORBIDDEN");
    const admin = await loggedIn("admin");
    assert.equal(
      (await admin.call("PATCH", `/users/${people.admin!.id}`, { status: "INACTIVE" })).code,
      "USER_SELF_ADMIN_CHANGE_FORBIDDEN",
    );
    // Enviar o mesmo valor atual (o formulário faz isso) não é alteração.
    assert.equal((await admin.call("PATCH", `/users/${people.admin!.id}`, { name: `admin ${suffix}`, status: "ACTIVE" })).status, 200);
  });

  it("gestor de usuários não concede perfil mais privilegiado nem altera administrador", async () => {
    const manager = await loggedIn("usersManager");
    const grant = await manager.call("PATCH", `/users/${people.common!.id}`, { accessProfileId: people.admin!.profileId });
    assert.equal(grant.code, "PERMISSION_DELEGATION_FORBIDDEN");
    const create = await manager.call("POST", "/users", {
      email: `novo.${suffix}@mega.local`,
      password: PASSWORD,
      accessProfileId: people.admin!.profileId,
    });
    assert.equal(create.code, "PERMISSION_DELEGATION_FORBIDDEN");
    const touchAdmin = await manager.call("PATCH", `/users/${people.admin!.id}`, { status: "INACTIVE" });
    assert.equal(touchAdmin.code, "PERMISSION_DELEGATION_FORBIDDEN");
    const resetAdminPassword = await manager.call("PATCH", `/users/${people.admin!.id}`, { password: "Outra-senha-123" });
    assert.equal(resetAdminPassword.code, "PERMISSION_DELEGATION_FORBIDDEN");
    // Dentro do próprio nível continua funcionando.
    assert.equal((await manager.call("PATCH", `/users/${people.common2!.id}`, { name: `comum ${suffix}` })).status, 200);
  });

  it("campos inesperados no payload são recusados", async () => {
    const admin = await loggedIn("admin");
    const res = await admin.call("PATCH", `/users/${people.common!.id}`, { name: "x", passwordHash: "hack", lastLoginAt: null });
    assert.equal(res.status, 422);
    const profile = await admin.call("PATCH", `/access-profiles/${people.admin!.profileId}`, { name: `ADMIN ${suffix}`, id: "x" });
    assert.equal(profile.status, 400);
  });

  it("gestor de perfis não concede a si mesmo permissões administrativas", async () => {
    const manager = await loggedIn("profilesManager");
    const own = await manager.call("PATCH", `/access-profiles/${people.profilesManager!.profileId}`, {
      permissionCodes: ["ACCESS_PROFILES_ACCESS", "ACTIVITIES_ACCESS", "USERS_ACCESS"],
    });
    assert.equal(own.code, "PERMISSION_DELEGATION_FORBIDDEN");
    const newProfile = await manager.call("POST", "/access-profiles", { name: `Escalado ${suffix}`, permissionCodes: ["USERS_ACCESS"] });
    assert.equal(newProfile.code, "PERMISSION_DELEGATION_FORBIDDEN");
    const adminProfile = await manager.call("PATCH", `/access-profiles/${people.admin!.profileId}`, { name: `ADMIN renomeado ${suffix}` });
    assert.equal(adminProfile.code, "PERMISSION_DELEGATION_FORBIDDEN", "não edita perfil mais privilegiado");
    const unknown = await manager.call("POST", "/access-profiles", { name: `Desconhecida ${suffix}`, permissionCodes: ["NAO_EXISTE"] });
    assert.equal(unknown.code, "INVALID_PERMISSION_CODES");
    const allowed = await manager.call("POST", "/access-profiles", { name: `Permitido ${suffix}`, permissionCodes: ["ACTIVITIES_ACCESS"] });
    assert.equal(allowed.status, 201);
    created.profiles.push((allowed.data as { id: string }).id);
  });
});

const ACCESS_BUNDLE = ["USERS_ACCESS", "ACCESS_PROFILES_ACCESS", "AUDIT_LOGS_ACCESS"];

describe("último administrador", () => {
  it("não remove permissões administrativas do último perfil administrador", async () => {
    const admin = await loggedIn("admin");
    // admin2 é o outro administrador; desativá-lo deixa só `admin`.
    assert.equal((await admin.call("PATCH", `/users/${people.admin2!.id}`, { status: "INACTIVE" })).status, 200);
    // Parte do pacote de gestão de acessos não pode ser retirada (Etapa D)...
    const partial = await admin.call("PATCH", `/access-profiles/${people.admin!.profileId}`, {
      permissionCodes: allCodes.filter((code) => code !== "USERS_ACCESS"),
    });
    assert.equal(partial.code, "ACCESS_MANAGEMENT_BUNDLE");
    // ...e o pacote inteiro não sai do último administrador.
    const strip = await admin.call("PATCH", `/access-profiles/${people.admin!.profileId}`, {
      permissionCodes: allCodes.filter((code) => !ACCESS_BUNDLE.includes(code)),
    });
    assert.equal(strip.code, "LAST_ADMINISTRATOR");
    const deactivateProfile = await admin.call("PATCH", `/access-profiles/${people.admin!.profileId}`, { status: "INACTIVE" });
    assert.equal(deactivateProfile.code, "ACCESS_PROFILE_HAS_USERS");
    const profile = await prisma.profilePermission.count({ where: { accessProfileId: people.admin!.profileId } });
    assert.equal(profile, allCodes.length, "nada foi gravado");
    // Reativa admin2 para o próximo cenário.
    assert.equal((await admin.call("PATCH", `/users/${people.admin2!.id}`, { status: "ACTIVE" })).status, 200);
  });

  it("alterações simultâneas não deixam o sistema sem administrador", async () => {
    const admin = await loggedIn("admin");
    const admin2 = await loggedIn("admin2");
    // Cada um tenta desativar o outro ao mesmo tempo: só um pode vencer.
    const [first, second] = await Promise.all([
      admin.call("PATCH", `/users/${people.admin2!.id}`, { status: "INACTIVE" }),
      admin2.call("PATCH", `/users/${people.admin!.id}`, { status: "INACTIVE" }),
    ]);
    const statuses = [first.status, second.status].sort();
    // O perdedor recebe LAST_ADMINISTRATOR ou, se já foi desativado, perde a sessão (401).
    assert.equal(statuses.filter((status) => status === 200).length, 1, JSON.stringify([first, second].map((r) => r.code)));
    const remaining = await prisma.user.count({ where: { id: { in: [people.admin!.id, people.admin2!.id] }, status: "ACTIVE" } });
    assert.equal(remaining, 1);
    await prisma.user.updateMany({ where: { id: { in: [people.admin!.id, people.admin2!.id] } }, data: { status: "ACTIVE" } });

    // Mesma corrida retirando permissões administrativas dos dois perfis.
    const fresh1 = await loggedIn("admin");
    const fresh2 = await loggedIn("admin2");
    const withoutAdmin = allCodes.filter((code) => !ACCESS_BUNDLE.includes(code));
    const results = await Promise.all([
      fresh1.call("PATCH", `/access-profiles/${people.admin2!.profileId}`, { permissionCodes: withoutAdmin }),
      fresh2.call("PATCH", `/access-profiles/${people.admin!.profileId}`, { permissionCodes: withoutAdmin }),
    ]);
    assert.equal(results.filter((res) => res.status === 200).length, 1, JSON.stringify(results.map((r) => r.code)));
    const { countActiveAdministrators } = await import("../authorization/administration.js");
    assert.equal(await prisma.$transaction((tx) => countActiveAdministrators(tx)), 1);
  });
});

describe("usuários inativos", () => {
  it("desativar encerra as sessões: a próxima requisição é recusada", async () => {
    const victim = await loggedIn("common2");
    assert.equal((await victim.call("GET", "/activities")).status, 200);
    const admin = await loggedIn(await adminKey());
    assert.equal((await admin.call("PATCH", `/users/${people.common2!.id}`, { status: "INACTIVE" })).status, 200);
    const after = await victim.call("GET", "/activities");
    assert.equal(after.status, 401);
    assert.equal((await victim.call("POST", "/auth/refresh")).status, 401);
    const sessions = await prisma.authSession.count({ where: { userId: people.common2!.id, revokedAt: null } });
    assert.equal(sessions, 0);
  });

  it("usuário inativo não é selecionado em novas atribuições", async () => {
    const activity = await prisma.activity.create({ data: { name: `Atividade ${suffix}` } });
    created.activities.push(activity.id);
    const admin = await loggedIn(await adminKey());
    const assignInactive = await admin.call("POST", `/activities/${activity.id}/assignments`, {
      userId: people.inactive!.id,
      role: "EXECUTOR",
    });
    assert.equal(assignInactive.code, "ACTIVITY_USER_NOT_FOUND");
    const catalog = await admin.call("GET", "/activities/catalog/users");
    const ids = (catalog.data as { id: string }[]).map((item) => item.id);
    assert.ok(!ids.includes(people.inactive!.id));
    assert.ok(!ids.includes(people.inactiveProfileUser!.id), "perfil inativo também fica de fora");
    assert.equal(
      (await admin.call("POST", `/activities/${activity.id}/assignments`, { userId: people.common!.id, role: "EXECUTOR" })).status,
      201,
    );
  });
});

describe("chamados com responsável inativo", () => {
  it("mantém o registro antigo, mas recusa atribuir usuário inativo", async () => {
    const { TicketsService } = await import("../tickets/tickets.service.js");
    const { createTicketSchema, updateTicketSchema } = await import("../tickets/tickets.schemas.js");
    const tickets = new TicketsService();
    const provider = await prisma.provider.create({ data: { name: `Provedor ${suffix}` } });
    const reason = await prisma.ticketReason.create({ data: { name: `Motivo ${suffix}` } });
    const assignee = await makeUser("ticketAssignee", people.common!.profileId);
    try {
      const ticket = await tickets.create(
        createTicketSchema.parse({
          name: `Chamado ${suffix}`,
          companyId: created.companies[0],
          providerId: provider.id,
          reasonId: reason.id,
          assignedToId: assignee,
        }),
        people.admin!.id,
      );
      await prisma.user.update({ where: { id: assignee }, data: { status: "INACTIVE" } });
      // Editar sem trocar o responsável continua possível.
      const edited = await tickets.update(ticket.id, updateTicketSchema.parse({ description: "Atualizado" }), people.admin!.id);
      assert.equal(edited.assignedTo?.id ?? (edited as { assignedToId?: string }).assignedToId, assignee);
      // Atribuir um usuário inativo é recusado.
      await assert.rejects(
        () => tickets.update(ticket.id, updateTicketSchema.parse({ assignedToId: people.inactive!.id }), people.admin!.id),
        (error: unknown) => (error as { code?: string }).code === "TICKET_ASSIGNEE_NOT_FOUND",
      );
    } finally {
      await prisma.ticketEvent.deleteMany({ where: { ticket: { providerId: provider.id } } });
      await prisma.ticket.deleteMany({ where: { providerId: provider.id } });
      await prisma.ticketReason.delete({ where: { id: reason.id } });
      await prisma.provider.delete({ where: { id: provider.id } });
    }
  });
});

describe("HTTP", () => {
  it("sem autenticação: 401; sem permissão: 403; rota inexistente: 404 JSON", async () => {
    const anonymous = new Client();
    assert.equal((await anonymous.call("GET", "/users")).status, 401);
    const common = await loggedIn("common");
    assert.equal((await common.call("GET", "/users")).status, 403);
    const missing = await common.call("GET", "/nao-existe");
    assert.equal(missing.status, 404);
    assert.equal(missing.code, "ROUTE_NOT_FOUND");
  });

  it("CORS: origem permitida libera; outra origem não altera dados", async () => {
    const allowed = await new Client().call("GET", "/auth/me");
    assert.equal(allowed.headers.get("access-control-allow-origin"), ALLOWED_ORIGIN);
    const admin = await loggedIn(await adminKey());
    const evil = new Client("http://evil.test");
    evil.setCookie("mega_session", admin.cookie("mega_session")!);
    const read = await evil.call("GET", "/auth/me");
    assert.equal(read.headers.get("access-control-allow-origin"), null, "o navegador não entrega a resposta ao outro site");
    const write = await evil.call("PATCH", `/users/${people.common!.id}`, { name: "csrf" });
    assert.equal(write.status, 403);
    assert.equal(write.code, "ORIGIN_NOT_ALLOWED");
  });

  it("upload com conteúdo que não corresponde à extensão é recusado", async () => {
    const admin = await loggedIn(await adminKey());
    const form = new FormData();
    form.append("file", new Blob(["isto não é um PDF"], { type: "application/pdf" }), "contrato.pdf");
    form.append("name", "Contrato");
    const res = await admin.call("POST", `/companies/${created.companies[0]}/documents`, form);
    assert.equal(res.status, 422);
    assert.match(res.code ?? "", /^FILE_/);
  });

  it("erros não expõem detalhes internos", async () => {
    const admin = await loggedIn(await adminKey());
    const res = await admin.call("GET", "/users/nao-e-um-uuid");
    assert.ok(res.status >= 400 && res.status < 500, `status ${res.status}`);
    assert.doesNotMatch(JSON.stringify(res), /prisma|stack|at \w+ \(|SELECT|postgres/i);
  });
});

/** Algum dos administradores que ainda está ativo depois da corrida. */
async function adminKey() {
  // Ativo e ainda com gestão de usuários (a corrida de cenários anteriores
  // retira o pacote administrativo de um dos dois perfis).
  const active = await prisma.user.findFirst({
    where: {
      id: { in: [people.admin!.id, people.admin2!.id] },
      status: "ACTIVE",
      accessProfile: { profilePermissions: { some: { permission: { code: "USERS_ACCESS" } } } },
    },
    select: { id: true },
  });
  return active?.id === people.admin2!.id ? "admin2" : "admin";
}
