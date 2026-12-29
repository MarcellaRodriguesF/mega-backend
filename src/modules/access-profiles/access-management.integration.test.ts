// Banco descartável obrigatório: redireciona DATABASE_URL para TEST_DATABASE_URL.
import "../../test/integration-database.js";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

/**
 * Gestão de acessos somente com administradores (Etapa D): pacote indivisível
 * (usuários + perfis + auditoria) e delegação. Um perfil operacional com
 * gestão de perfis parcial não concede nem amplia acessos.
 */
const { prisma } = await import("../../database/prisma.js");
const { createActorKit } = await import("../../test/http-actors.js");

const suffix = `acc-${Date.now()}`;
const kit = createActorKit(prisma, suffix);
const BUNDLE = ["USERS_ACCESS", "ACCESS_PROFILES_ACCESS", "AUDIT_LOGS_ACCESS"];
let admin: Awaited<ReturnType<typeof kit.actor>>;
let engineer: Awaited<ReturnType<typeof kit.actor>>;

before(async () => {
  admin = await kit.actor("admin", [...BUNDLE, "DAILY_REPORTS_ACCESS", "DAILY_REPORTS_APPROVE"]);
  // Engenheiro "legado" com gestão de perfis (como estava no banco mega antes da Etapa D).
  engineer = await kit.actor("engineer", ["ACCESS_PROFILES_ACCESS", "USERS_ACCESS", "DAILY_REPORTS_ACCESS"]);
  await kit.start();
});

after(() => kit.cleanup(async () => {
  await prisma.profilePermission.deleteMany({ where: { accessProfile: { name: { contains: suffix } } } });
  await prisma.accessProfile.deleteMany({ where: { name: { contains: suffix }, id: { notIn: kit.created.profiles } } });
}));

describe("gestão de acessos somente com administradores", () => {
  it("pacote incompleto é recusado (422), inclusive para o administrador", async () => {
    const partial = await kit.http(admin, "POST", "/access-profiles", { name: `Parcial ${suffix}`, permissionCodes: ["USERS_ACCESS", "DAILY_REPORTS_ACCESS"] });
    assert.equal(partial.status, 422);
    assert.equal(partial.code, "ACCESS_MANAGEMENT_BUNDLE");
    assert.equal(await prisma.accessProfile.count({ where: { name: `Parcial ${suffix}` } }), 0);
  });

  it("perfil operacional (sem o pacote) e perfil administrador (com o pacote completo) são aceitos", async () => {
    const operational = await kit.http(admin, "POST", "/access-profiles", { name: `Operacional ${suffix}`, permissionCodes: ["DAILY_REPORTS_ACCESS"] });
    assert.equal(operational.status, 201, JSON.stringify(operational));
    const administrator = await kit.http(admin, "POST", "/access-profiles", { name: `Admin2 ${suffix}`, permissionCodes: [...BUNDLE] });
    assert.equal(administrator.status, 201);

    const promote = await kit.http(admin, "PATCH", `/access-profiles/${operational.data.id}`, { permissionCodes: ["DAILY_REPORTS_ACCESS", "AUDIT_LOGS_ACCESS"] });
    assert.equal(promote.status, 422, "não se concede parte do pacote a perfil operacional");
  });

  it("quem não tem o pacote completo não concede gestão de acessos (delegação)", async () => {
    const target = await kit.http(admin, "POST", "/access-profiles", { name: `Alvo ${suffix}`, permissionCodes: ["DAILY_REPORTS_ACCESS"] });
    const escalate = await kit.http(engineer, "PATCH", `/access-profiles/${target.data.id}`, { permissionCodes: [...BUNDLE, "DAILY_REPORTS_ACCESS"] });
    assert.equal(escalate.status, 403);
    assert.equal(escalate.code, "PERMISSION_DELEGATION_FORBIDDEN");
    const approve = await kit.http(engineer, "PATCH", `/access-profiles/${target.data.id}`, { permissionCodes: ["DAILY_REPORTS_APPROVE"] });
    assert.equal(approve.status, 403, "não concede o que não tem");
  });
});
