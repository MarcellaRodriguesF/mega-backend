// Banco descartável obrigatório: redireciona DATABASE_URL para TEST_DATABASE_URL.
import "../../test/integration-database.js";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, before, describe, it } from "node:test";

/**
 * CNPJ no cadastro de clientes (mega_test): alfanumérico, máscara, dígitos
 * verificadores, CNPJ antigo preservado na edição e rota de consulta
 * (permissão e validação, sem chamar a fonte externa).
 */
process.env.CORS_ORIGINS = "http://frontend.cnpj.test";

const { prisma } = await import("../../database/prisma.js");
const { signAccessToken } = await import("../auth/auth.tokens.js");
const { cnpjCheckDigits } = await import("../../shared/documents/cnpj.js");

const suffix = `cnpj-${Date.now()}`;
type Actor = { id: string; accessProfileId: string };
const actors = {} as Record<"clients" | "other", Actor>;
const created = { users: [] as string[], profiles: [] as string[], companies: [] as string[] };
let server: Server;
let base = "";

/** CNPJ alfanumérico válido e único por execução. */
const uniqueBody = `T${Date.now().toString(36).toUpperCase()}`.padEnd(12, "0").slice(0, 12);
const alphanumeric = `${uniqueBody}${cnpjCheckDigits(uniqueBody)}`;
const numericBody = String(Date.now()).slice(-12).padStart(12, "1");
const numeric = `${numericBody}${cnpjCheckDigits(numericBody)}`;
const masked = `${numeric.slice(0, 2)}.${numeric.slice(2, 5)}.${numeric.slice(5, 8)}/${numeric.slice(8, 12)}-${numeric.slice(12)}`;

async function makeActor(key: keyof typeof actors, codes: string[]) {
  const permissions = await prisma.permission.findMany({ where: { code: { in: codes } } });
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

before(async () => {
  await makeActor("clients", ["CLIENTS_ACCESS"]);
  await makeActor("other", ["DASHBOARD_ACCESS"]);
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
    await prisma.companyAddress.deleteMany({ where: { companyId: { in: created.companies } } });
    await prisma.company.deleteMany({ where: { id: { in: created.companies } } });
    await prisma.authSession.deleteMany({ where: { userId: { in: created.users } } });
    await prisma.user.deleteMany({ where: { id: { in: created.users } } });
    await prisma.profilePermission.deleteMany({ where: { accessProfileId: { in: created.profiles } } });
    await prisma.accessProfile.deleteMany({ where: { id: { in: created.profiles } } });
  } finally {
    await prisma.$disconnect();
  }
});

describe("CNPJ no cadastro", () => {
  it("aceita CNPJ alfanumérico válido (minúsculas e máscara) e grava normalizado", async () => {
    const lower = `${alphanumeric.slice(0, 2)}.${alphanumeric.slice(2, 5)}.${alphanumeric.slice(5, 8)}/${alphanumeric.slice(8, 12)}-${alphanumeric.slice(12)}`.toLowerCase();
    const result = await http(actors.clients, "POST", "/companies", { tradeName: `Alfa ${suffix}`, cnpj: lower });
    assert.equal(result.status, 201, JSON.stringify(result));
    created.companies.push(result.data.id);
    assert.equal(result.data.cnpj, alphanumeric);
  });

  it("aceita CNPJ numérico com máscara e recusa duplicado", async () => {
    const result = await http(actors.clients, "POST", "/companies", { tradeName: `Num ${suffix}`, cnpj: masked });
    assert.equal(result.status, 201);
    created.companies.push(result.data.id);
    assert.equal(result.data.cnpj, numeric);
    assert.equal((await http(actors.clients, "POST", "/companies", { tradeName: `Dup ${suffix}`, cnpj: numeric })).code, "COMPANY_CNPJ_ALREADY_EXISTS");
  });

  it("recusa dígito verificador errado e formato inválido", async () => {
    const wrong = `${alphanumeric.slice(0, 12)}${(Number(alphanumeric.slice(12)) + 1) % 100}`.padEnd(14, "0");
    assert.equal((await http(actors.clients, "POST", "/companies", { tradeName: `Errado ${suffix}`, cnpj: wrong })).code, "COMPANY_CNPJ_INVALID");
    assert.equal((await http(actors.clients, "POST", "/companies", { tradeName: `Formato ${suffix}`, cnpj: "12ABC34501DEXY" })).status, 422);
  });

  it("edição mantém um CNPJ antigo inválido, mas recusa trocar por outro inválido", async () => {
    const legacy = await prisma.company.create({ data: { tradeName: `Legado ${suffix}`, cnpj: `9${String(Date.now()).slice(-12)}9` } });
    created.companies.push(legacy.id);
    const same = await http(actors.clients, "PATCH", `/companies/${legacy.id}`, { cnpj: legacy.cnpj, observations: "editado" });
    assert.equal(same.status, 200, JSON.stringify(same));
    assert.equal((await http(actors.clients, "PATCH", `/companies/${legacy.id}`, { cnpj: "00000000000192" })).code, "COMPANY_CNPJ_INVALID");
  });
});

describe("rota de consulta de CNPJ", () => {
  it("exige permissão de clientes e valida antes de consultar a fonte", async () => {
    assert.equal((await http(actors.other, "GET", "/companies/cnpj-lookup/00000000000191")).status, 403);
    const invalid = await http(actors.clients, "GET", "/companies/cnpj-lookup/00000000000192");
    assert.equal(invalid.code, "CNPJ_INVALID");
    const incomplete = await http(actors.clients, "GET", "/companies/cnpj-lookup/0000000000019");
    assert.equal(incomplete.code, "CNPJ_INVALID");
  });
});
