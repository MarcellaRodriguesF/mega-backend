// Banco descartável obrigatório: redireciona DATABASE_URL para TEST_DATABASE_URL.
import "../../test/integration-database.js";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, before, describe, it } from "node:test";

/**
 * Habilitar/desabilitar o monitoramento de uma conectividade (mega_test):
 * exige UNITS_ACCESS, exige IP válido para ligar e fica na auditoria.
 */
process.env.CORS_ORIGINS = "http://frontend.connectivity.test";

const { prisma } = await import("../../database/prisma.js");
const { signAccessToken } = await import("../auth/auth.tokens.js");

const suffix = `conn-${Date.now()}`;
type Actor = { id: string; accessProfileId: string };
const actors = {} as Record<"units" | "noUnits", Actor>;
const created = { users: [] as string[], profiles: [] as string[], companies: [] as string[], units: [] as string[], providers: [] as string[], connectivities: [] as string[] };
let server: Server;
let base = "";
let unitId = "";
let providerId = "";

async function makeActor(key: keyof typeof actors, codes: string[]) {
  const permissions = await prisma.permission.findMany({ where: { code: { in: codes } } });
  assert.equal(permissions.length, codes.length);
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
  const json = (await res.json().catch(() => ({}))) as { data?: any; error?: { code?: string; details?: Array<{ field?: string }> } };
  return { status: res.status, data: json.data, code: json.error?.code, details: json.error?.details };
}

before(async () => {
  await makeActor("units", ["UNITS_ACCESS"]);
  await makeActor("noUnits", ["DASHBOARD_ACCESS"]);
  const company = await prisma.company.create({ data: { tradeName: `Cliente ${suffix}` } });
  created.companies.push(company.id);
  const unit = await prisma.unit.create({ data: { companyId: company.id, name: `UFV ${suffix}`, type: "UFV" } });
  created.units.push(unit.id);
  unitId = unit.id;
  const provider = await prisma.provider.create({ data: { name: `Provedor ${suffix}` } });
  created.providers.push(provider.id);
  providerId = provider.id;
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
    await prisma.unit.deleteMany({ where: { id: { in: created.units } } });
    await prisma.provider.deleteMany({ where: { id: { in: created.providers } } });
    await prisma.company.deleteMany({ where: { id: { in: created.companies } } });
    await prisma.authSession.deleteMany({ where: { userId: { in: created.users } } });
    await prisma.user.deleteMany({ where: { id: { in: created.users } } });
    await prisma.profilePermission.deleteMany({ where: { accessProfileId: { in: created.profiles } } });
    await prisma.accessProfile.deleteMany({ where: { id: { in: created.profiles } } });
  } finally {
    await prisma.$disconnect();
  }
});

describe("monitoramento da conectividade", () => {
  let connectivityId = "";

  it("criar sem IP com monitoramento ligado é recusado (422) e nada é gravado", async () => {
    const refused = await http(actors.units, "POST", "/unit-connectivities", { unitId, providerId, technology: "FIBRA", monitoringEnabled: true });
    assert.equal(refused.status, 422);
    assert.equal(refused.code, "MONITORING_REQUIRES_IP");
    assert.equal(refused.details?.[0]?.field, "monitoringEnabled");
    assert.equal(await prisma.unitConnectivity.count({ where: { unitId } }), 0);
  });

  it("cria com monitoramento desligado por padrão", async () => {
    const response = await http(actors.units, "POST", "/unit-connectivities", { unitId, providerId, technology: "FIBRA" });
    assert.equal(response.status, 201, JSON.stringify(response));
    created.connectivities.push(response.data.id);
    connectivityId = response.data.id;
    assert.equal(response.data.monitoringEnabled, false);
  });

  it("sem permissão de unidades não altera (403)", async () => {
    const response = await http(actors.noUnits, "PATCH", `/unit-connectivities/${connectivityId}`, { monitoringEnabled: true });
    assert.equal(response.status, 403);
  });

  it("ligar sem IP é recusado; com IP válido é aceito e auditado", async () => {
    const refused = await http(actors.units, "PATCH", `/unit-connectivities/${connectivityId}`, { monitoringEnabled: true });
    assert.equal(refused.status, 422);
    assert.equal(refused.code, "MONITORING_REQUIRES_IP");

    const enabled = await http(actors.units, "PATCH", `/unit-connectivities/${connectivityId}`, { publicIp: "203.0.113.10", monitoringEnabled: true });
    assert.equal(enabled.status, 200, JSON.stringify(enabled));
    assert.equal(enabled.data.monitoringEnabled, true);

    const log = await prisma.auditLog.findFirst({ where: { entityId: connectivityId, action: "UNIT_CONNECTIVITY_UPDATED" }, orderBy: { createdAt: "desc" } });
    assert.deepEqual((log?.changes as any)?.monitoringEnabled, { from: false, to: true });
  });

  it("apagar o IP de uma conectividade monitorada é recusado; desligar é aceito", async () => {
    const refused = await http(actors.units, "PATCH", `/unit-connectivities/${connectivityId}`, { publicIp: null });
    assert.equal(refused.status, 422);

    const disabled = await http(actors.units, "PATCH", `/unit-connectivities/${connectivityId}`, { monitoringEnabled: false });
    assert.equal(disabled.status, 200);
    assert.equal(disabled.data.monitoringEnabled, false);
    const stored = await prisma.unitConnectivity.findUniqueOrThrow({ where: { id: connectivityId } });
    assert.equal(stored.monitoringEnabled, false);
    assert.equal(stored.publicIp, "203.0.113.10");
  });

  it("tipo inválido é recusado pela validação (422)", async () => {
    const response = await http(actors.units, "PATCH", `/unit-connectivities/${connectivityId}`, { monitoringEnabled: "sim" });
    assert.equal(response.status, 422);
    assert.equal(response.code, "VALIDATION_ERROR");
  });
});
