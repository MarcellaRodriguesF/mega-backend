/**
 * Apoio aos testes de integração HTTP: perfis e usuários descartáveis com
 * permissões exatas, chamadas autenticadas e limpeza. Usar depois de
 * importar ../test/integration-database.js (banco descartável).
 */
import assert from "node:assert/strict";
import type { Server } from "node:http";

type Prisma = typeof import("../database/prisma.js").prisma;

export type TestActor = { id: string; accessProfileId: string };

export function createActorKit(prisma: Prisma, suffix: string) {
  const created = { users: [] as string[], profiles: [] as string[] };
  let base = "";
  let server: Server | null = null;

  async function actor(key: string, codes: string[]): Promise<TestActor> {
    const permissions = await prisma.permission.findMany({ where: { code: { in: codes } } });
    assert.equal(permissions.length, codes.length, `permissões no catálogo: ${codes.join(", ")}`);
    const profile = await prisma.accessProfile.create({
      data: { name: `${key} ${suffix}`, profilePermissions: { create: permissions.map((item) => ({ permissionId: item.id })) } },
    });
    created.profiles.push(profile.id);
    const user = await prisma.user.create({ data: { email: `${key}.${suffix}@mega.local`, name: `${key} ${suffix}`, passwordHash: "x", accessProfileId: profile.id } });
    created.users.push(user.id);
    return { id: user.id, accessProfileId: profile.id };
  }

  async function start() {
    const { app } = await import("../app.js");
    server = await new Promise<Server>((resolve) => {
      const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
    });
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    base = `http://127.0.0.1:${address.port}/api/v1`;
  }

  async function token(who: TestActor) {
    const { signAccessToken } = await import("../modules/auth/auth.tokens.js");
    const session = await prisma.authSession.create({
      data: { userId: who.id, currentTokenHash: `${suffix}-${Math.random()}`, expiresAt: new Date(Date.now() + 600_000) },
    });
    return signAccessToken({ userId: who.id, sessionId: session.id, accessProfileId: who.accessProfileId });
  }

  async function http(who: TestActor, method: string, url: string, body?: unknown) {
    const headers: Record<string, string> = { authorization: `Bearer ${await token(who)}` };
    let payload: BodyInit | undefined;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined) {
      headers["content-type"] = "application/json";
      payload = JSON.stringify(body);
    }
    const res = await fetch(`${base}${url}`, { method, headers, body: payload });
    const type = res.headers.get("content-type") ?? "";
    if (!type.includes("application/json")) {
      return { status: res.status, data: null as any, code: undefined as string | undefined, headers: res.headers, bytes: Buffer.from(await res.arrayBuffer()) };
    }
    const json = (await res.json().catch(() => ({}))) as { data?: any; error?: { code?: string } };
    return { status: res.status, data: json.data, code: json.error?.code, headers: res.headers, bytes: null as Buffer | null };
  }

  async function cleanup(extra: () => Promise<void> = async () => undefined) {
    try {
      if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
      await extra();
      await prisma.authSession.deleteMany({ where: { userId: { in: created.users } } });
      await prisma.user.deleteMany({ where: { id: { in: created.users } } });
      await prisma.profilePermission.deleteMany({ where: { accessProfileId: { in: created.profiles } } });
      await prisma.accessProfile.deleteMany({ where: { id: { in: created.profiles } } });
    } finally {
      await prisma.$disconnect();
    }
  }

  return { actor, start, http, cleanup, created };
}
