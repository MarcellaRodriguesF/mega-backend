// Banco descartável obrigatório: redireciona DATABASE_URL para TEST_DATABASE_URL.
import "../../test/integration-database.js";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import bcrypt from "bcrypt";

/**
 * Login e recuperação de senha pela API real (mega_test). O e-mail é o real,
 * gravado na caixa local (sem SMTP): o link é lido da mensagem, como faria o
 * usuário. Usuários são criados e removidos pelo teste; nenhum usuário
 * existente é alterado.
 */
const ORIGIN = "http://frontend.reset.test";
const storageDir = await mkdtemp(path.join(tmpdir(), "mega-reset-"));
process.env.FILE_STORAGE_PATH = storageDir;
process.env.CORS_ORIGINS = ORIGIN;
process.env.APP_URL = ORIGIN;
delete process.env.SMTP_HOST;
process.env.PASSWORD_RESET_MAX_PER_IP = "6";
process.env.PASSWORD_RESET_MAX_PER_ACCOUNT = "3";

const { prisma } = await import("../../database/prisma.js");
const { passwordResetLimits } = await import("./password-reset.service.js");
const { loginAttempts } = await import("./auth.service.js");
const outbox = path.join(storageDir, "mail-outbox");

const suffix = `reset-${Date.now()}`;
const OLD_PASSWORD = "Senha-antiga-123";
const NEW_PASSWORD = "Senha-nova-456";
const created = { users: [] as string[], profiles: [] as string[] };
let server: Server;
let base = "";
let profileId = "";

class Client {
  private jar = new Map<string, string>();
  lastSetCookies: string[] = [];

  async call(method: string, url: string, body?: unknown) {
    const headers: Record<string, string> = { origin: ORIGIN };
    if (this.jar.size) headers.cookie = [...this.jar].map(([key, value]) => `${key}=${value}`).join("; ");
    if (body !== undefined) headers["content-type"] = "application/json";
    const res = await fetch(`${base}/api/v1${url}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    this.lastSetCookies = res.headers.getSetCookie();
    for (const raw of this.lastSetCookies) {
      const [pair, ...attributes] = raw.split(";");
      const [name, ...rest] = pair!.split("=");
      const value = rest.join("=");
      if (attributes.some((item) => /expires=Thu, 01 Jan 1970/i.test(item)) || value === "") this.jar.delete(name!.trim());
      else this.jar.set(name!.trim(), value);
    }
    const json = (await res.json().catch(() => ({}))) as { message?: string; data?: any; error?: { code?: string } };
    return { status: res.status, message: json.message, data: json.data, code: json.error?.code };
  }
}

async function makeUser(key: string, status = "ACTIVE") {
  const user = await prisma.user.create({
    data: { email: `${key}.${suffix}@mega.local`, name: `Pessoa ${key}`, passwordHash: await bcrypt.hash(OLD_PASSWORD, 4), accessProfileId: profileId, status },
  });
  created.users.push(user.id);
  return user;
}

async function emails() {
  try {
    return (await readdir(outbox)).filter((file) => file.endsWith(".eml")).sort();
  } catch {
    return [];
  }
}

/** Espera o e-mail (o envio acontece depois da resposta) e devolve o link. */
async function waitForResetLink(before: number) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const files = await emails();
    if (files.length > before) {
      const content = await readFile(path.join(outbox, files[files.length - 1]!), "utf8");
      const decoded = content.replace(/=\r?\n/g, "").replace(/=3D/g, "=");
      const match = decoded.match(/reset-password\?token=([A-Za-z0-9_-]+)/);
      if (match) return { token: match[1]!, content: decoded };
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("E-mail de redefinição não chegou à caixa local.");
}

before(async () => {
  const profile = await prisma.accessProfile.create({ data: { name: `Perfil ${suffix}` } });
  profileId = profile.id;
  created.profiles.push(profile.id);
  const { app } = await import("../../app.js");
  server = await new Promise<Server>((resolve) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  base = `http://127.0.0.1:${address.port}`;
});

beforeEach(() => {
  passwordResetLimits.clear();
  loginAttempts.clear();
});

after(async () => {
  try {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.passwordResetToken.deleteMany({ where: { userId: { in: created.users } } });
    await prisma.authSession.deleteMany({ where: { userId: { in: created.users } } });
    await prisma.user.deleteMany({ where: { id: { in: created.users } } });
    await prisma.accessProfile.deleteMany({ where: { id: { in: created.profiles } } });
  } finally {
    await prisma.$disconnect();
    await rm(storageDir, { recursive: true, force: true });
  }
});

describe("login", () => {
  it("credenciais válidas, inválidas e campos vazios", async () => {
    const user = await makeUser("login");
    const client = new Client();
    assert.equal((await client.call("POST", "/auth/login", { email: "", password: "" })).status, 422);
    const wrong = await client.call("POST", "/auth/login", { email: user.email, password: "errada-123" });
    assert.equal(wrong.code, "INVALID_CREDENTIALS");
    const unknown = await client.call("POST", "/auth/login", { email: `ninguem.${suffix}@mega.local`, password: "errada-123" });
    assert.equal(unknown.message, wrong.message, "mesma mensagem para conta inexistente");
    const ok = await client.call("POST", "/auth/login", { email: user.email, password: OLD_PASSWORD });
    assert.equal(ok.status, 200);
    assert.equal((await client.call("GET", "/auth/me")).status, 200, "sessão persiste nos cookies");
  });

  it("Manter conectado: marcado grava cookies persistentes; desmarcado, cookies da sessão do navegador (também na renovação)", async () => {
    const user = await makeUser("remember");
    const persistent = new Client();
    await persistent.call("POST", "/auth/login", { email: user.email, password: OLD_PASSWORD });
    assert.ok(persistent.lastSetCookies.every((cookie) => /Max-Age=/i.test(cookie)));
    const browserOnly = new Client();
    await browserOnly.call("POST", "/auth/login", { email: user.email, password: OLD_PASSWORD, remember: false });
    assert.ok(browserOnly.lastSetCookies.every((cookie) => !/Max-Age=|Expires=/i.test(cookie)), browserOnly.lastSetCookies.join(" | "));
    assert.equal((await browserOnly.call("POST", "/auth/refresh")).status, 200);
    assert.ok(browserOnly.lastSetCookies.length > 0 && browserOnly.lastSetCookies.every((cookie) => !/Max-Age=|Expires=/i.test(cookie)), "renovação mantém o tipo");
  });
});

describe("recuperação de senha", () => {
  it("e-mail existente: resposta genérica, e-mail com link e só o hash no banco", async () => {
    const user = await makeUser("existe");
    const before = (await emails()).length;
    const response = await new Client().call("POST", "/auth/forgot-password", { email: user.email.toUpperCase() });
    assert.equal(response.status, 202);
    const { token, content } = await waitForResetLink(before);
    assert.match(content, /Redefinir senha/);
    assert.match(content, /1 hora/);
    assert.match(content, /Content-ID: <logo-mega>/i, "logo embutida");
    assert.doesNotMatch(content, new RegExp(OLD_PASSWORD), "nunca envia a senha");
    const rows = await prisma.passwordResetToken.findMany({ where: { userId: user.id } });
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.tokenHash, createHash("sha256").update(token).digest("hex"));
    assert.notEqual(rows[0]!.tokenHash, token);
  });

  it("e-mail inexistente ou conta inativa: mesma resposta e nenhum e-mail", async () => {
    const inactive = await makeUser("inativo", "INACTIVE");
    const before = (await emails()).length;
    const a = await new Client().call("POST", "/auth/forgot-password", { email: `ninguem.${suffix}@mega.local` });
    const b = await new Client().call("POST", "/auth/forgot-password", { email: inactive.email });
    assert.equal(a.status, 202);
    assert.equal(a.message, b.message);
    await new Promise((resolve) => setTimeout(resolve, 600));
    assert.equal((await emails()).length, before);
  });

  it("solicitações excessivas: 429 por IP; por conta, para de enviar sem revelar", async () => {
    const user = await makeUser("limite");
    const before = (await emails()).length;
    for (let i = 0; i < 4; i += 1) assert.equal((await new Client().call("POST", "/auth/forgot-password", { email: user.email })).status, 202);
    await new Promise((resolve) => setTimeout(resolve, 600));
    assert.equal((await emails()).length - before, 3, "só 3 e-mails para a mesma conta na janela");
    for (let i = 0; i < 2; i += 1) await new Client().call("POST", "/auth/forgot-password", { email: `x${i}.${suffix}@mega.local` });
    const blocked = await new Client().call("POST", "/auth/forgot-password", { email: user.email });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.code, "TOO_MANY_PASSWORD_RESET_REQUESTS");
  });

  it("redefinição completa: valida, troca a senha, encerra sessões e não reutiliza o link", async () => {
    const user = await makeUser("fluxo");
    const session = new Client();
    await session.call("POST", "/auth/login", { email: user.email, password: OLD_PASSWORD });
    const before = (await emails()).length;
    await new Client().call("POST", "/auth/forgot-password", { email: user.email });
    const { token } = await waitForResetLink(before);
    const client = new Client();

    assert.equal((await client.call("POST", "/auth/reset-password/verify", { token })).status, 200);
    const mismatch = await client.call("POST", "/auth/reset-password", { token, password: NEW_PASSWORD, passwordConfirmation: "outra-senha-999" });
    assert.equal(mismatch.status, 422);
    assert.equal((await client.call("POST", "/auth/reset-password", { token, password: "curta", passwordConfirmation: "curta" })).status, 422);
    assert.equal((await client.call("POST", "/auth/reset-password", { token: "a".repeat(10), password: NEW_PASSWORD, passwordConfirmation: NEW_PASSWORD })).status, 422);

    const ok = await client.call("POST", "/auth/reset-password", { token, password: NEW_PASSWORD, passwordConfirmation: NEW_PASSWORD });
    assert.equal(ok.status, 200);
    assert.equal((await session.call("POST", "/auth/refresh")).status, 401, "sessão anterior encerrada");
    assert.equal((await new Client().call("POST", "/auth/login", { email: user.email, password: OLD_PASSWORD })).code, "INVALID_CREDENTIALS");
    assert.equal((await new Client().call("POST", "/auth/login", { email: user.email, password: NEW_PASSWORD })).status, 200, "nova autenticação");

    const reused = await client.call("POST", "/auth/reset-password", { token, password: "Outra-senha-789", passwordConfirmation: "Outra-senha-789" });
    assert.equal(reused.code, "PASSWORD_RESET_TOKEN_INVALID");
    assert.equal((await client.call("POST", "/auth/reset-password/verify", { token })).code, "PASSWORD_RESET_TOKEN_INVALID");

    // Auditoria: uma única redefinição registrada, feita pelo próprio titular, sem senha nem token.
    const audit = await prisma.auditLog.findMany({ where: { entityId: user.id, action: "USER_PASSWORD_RESET" } });
    assert.equal(audit.length, 1);
    assert.equal(audit[0]!.actorUserId, user.id);
    assert.deepEqual(audit[0]!.changes, { method: "EMAIL_LINK" });
    assert.equal(JSON.stringify(audit).includes(token), false);
  });

  it("token expirado e link antigo substituído por um pedido novo", async () => {
    const user = await makeUser("expira");
    let before = (await emails()).length;
    await new Client().call("POST", "/auth/forgot-password", { email: user.email });
    const first = await waitForResetLink(before);
    before = (await emails()).length;
    await new Client().call("POST", "/auth/forgot-password", { email: user.email });
    const second = await waitForResetLink(before);
    assert.equal((await new Client().call("POST", "/auth/reset-password/verify", { token: first.token })).code, "PASSWORD_RESET_TOKEN_INVALID", "pedido novo invalida o anterior");
    await prisma.passwordResetToken.updateMany({ where: { tokenHash: createHash("sha256").update(second.token).digest("hex") }, data: { expiresAt: new Date(Date.now() - 1000) } });
    assert.equal((await new Client().call("POST", "/auth/reset-password/verify", { token: second.token })).code, "PASSWORD_RESET_TOKEN_EXPIRED");
    const attempt = await new Client().call("POST", "/auth/reset-password", { token: second.token, password: NEW_PASSWORD, passwordConfirmation: NEW_PASSWORD });
    assert.equal(attempt.code, "PASSWORD_RESET_TOKEN_EXPIRED");
    assert.equal((await new Client().call("POST", "/auth/login", { email: user.email, password: OLD_PASSWORD })).status, 200, "senha não mudou");
  });

  it("sem token válido não altera senha", async () => {
    const response = await new Client().call("POST", "/auth/reset-password", { token: "A".repeat(43), password: NEW_PASSWORD, passwordConfirmation: NEW_PASSWORD });
    assert.equal(response.code, "PASSWORD_RESET_TOKEN_INVALID");
  });
});
