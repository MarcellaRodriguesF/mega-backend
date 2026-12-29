import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, before, describe, it } from "node:test";
import express from "express";
import cors from "cors";
import jwt from "jsonwebtoken";

import { durationToMs, jwtSecretProblems } from "../../config/env.js";
import { errorMiddleware } from "../../middlewares/error.middleware.js";
import { missingPermissions } from "../../modules/authorization/administration.js";
import {
  TokenError,
  hashTokenId,
  signAccessToken,
  signRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
} from "../../modules/auth/auth.tokens.js";
import { corsOptions, originGuard, securityHeaders } from "./http-security.js";
import { FixedWindowCounter } from "./rate-limiter.js";

describe("segredos JWT", () => {
  const strong = "a".repeat(32);
  const other = "b".repeat(48);

  it("aceita segredos longos e diferentes", () => {
    assert.deepEqual(jwtSecretProblems(strong, other), []);
  });

  it("aponta valor de exemplo, tamanho curto e segredos iguais sem expor o valor", () => {
    const problems = jwtSecretProblems("CHANGE_ME", "curto-demais");
    assert.equal(problems.length, 2);
    assert.match(problems[0] ?? "", /JWT_ACCESS_SECRET ainda usa o valor de exemplo/);
    assert.match(problems[1] ?? "", /JWT_REFRESH_SECRET deve ter pelo menos 32/);
    assert.ok(problems.every((problem) => !problem.includes("curto-demais")));
    assert.deepEqual(jwtSecretProblems(other, other), ["JWT_ACCESS_SECRET e JWT_REFRESH_SECRET devem ser diferentes."]);
  });
});

describe("delegação de permissões", () => {
  it("aponta somente o que quem age não possui", () => {
    const actor = new Set(["USERS_ACCESS", "ACTIVITIES_ACCESS"]);
    assert.deepEqual(missingPermissions(actor, ["ACTIVITIES_ACCESS", "USERS_ACCESS"]), []);
    assert.deepEqual(missingPermissions(actor, ["ACCESS_PROFILES_ACCESS", "USERS_ACCESS", "ACCESS_PROFILES_ACCESS"]), [
      "ACCESS_PROFILES_ACCESS",
    ]);
  });
});

describe("rate limit (janela fixa)", () => {
  it("conta por chave, expira com a janela e pode ser zerado", () => {
    let now = 0;
    const counter = new FixedWindowCounter(1_000, () => now);
    counter.increment("a");
    counter.increment("a");
    counter.increment("b");
    assert.equal(counter.count("a"), 2);
    assert.equal(counter.retryAfterMs("a"), 1_000);
    now = 999;
    assert.equal(counter.count("a"), 2);
    now = 1_000;
    assert.equal(counter.count("a"), 0, "janela encerrada");
    counter.reset("b");
    assert.equal(counter.count("b"), 0);
  });

  it("interpreta durações no formato do jsonwebtoken", () => {
    assert.equal(durationToMs("15m", "X"), 900_000);
    assert.equal(durationToMs("7d", "X"), 604_800_000);
    assert.equal(durationToMs("30", "X"), 30_000);
    assert.throws(() => durationToMs("quinze", "X"));
  });
});

describe("tokens de sessão", () => {
  const ids = { userId: "u1", sessionId: "s1", accessProfileId: "p1" };

  it("access e refresh não se substituem", () => {
    const access = signAccessToken(ids);
    const refresh = signRefreshToken({ userId: "u1", sessionId: "s1", tokenId: "t1" });
    assert.equal(verifyAccessToken(access).sid, "s1");
    assert.equal(verifyRefreshToken(refresh).jti, "t1");
    assert.throws(() => verifyAccessToken(refresh), TokenError);
    assert.throws(() => verifyRefreshToken(access), TokenError);
  });

  it("distingue expirado de inválido e recusa algoritmo 'none'", () => {
    const expired = jwt.sign({ sid: "s1", typ: "access", exp: Math.floor(Date.now() / 1000) - 10 }, process.env.JWT_ACCESS_SECRET!, {
      subject: "u1",
    });
    assert.throws(() => verifyAccessToken(expired), (error: unknown) => error instanceof TokenError && error.reason === "EXPIRED");
    const unsigned = jwt.sign({ sid: "s1", typ: "access" }, "", { algorithm: "none", subject: "u1" });
    assert.throws(() => verifyAccessToken(unsigned), (error: unknown) => error instanceof TokenError && error.reason === "INVALID");
    const forged = jwt.sign({ sid: "s1", typ: "access" }, "outro-segredo", { subject: "u1" });
    assert.throws(() => verifyAccessToken(forged), TokenError);
  });

  it("o banco guarda só o hash do identificador", () => {
    assert.match(hashTokenId("abc"), /^[0-9a-f]{64}$/);
    assert.notEqual(hashTokenId("abc"), "abc");
  });
});

describe("CORS, origem e cabeçalhos", () => {
  let server: Server;
  let base = "";
  const allowed = ["http://frontend.test:3001"];

  before(async () => {
    const app = express();
    app.use(securityHeaders());
    app.use(cors(corsOptions(allowed)));
    app.use(originGuard(allowed));
    app.get("/ping", (_req, res) => res.json({ ok: true }));
    app.post("/ping", (_req, res) => res.json({ ok: true }));
    app.use(errorMiddleware);
    server = await new Promise<Server>((resolve) => {
      const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
    });
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    base = `http://127.0.0.1:${address.port}`;
  });

  after(() => new Promise<void>((resolve) => server.close(() => resolve())));

  it("origem permitida recebe Access-Control-Allow-Origin com credenciais", async () => {
    const res = await fetch(`${base}/ping`, { headers: { origin: allowed[0]! } });
    assert.equal(res.headers.get("access-control-allow-origin"), allowed[0]);
    assert.equal(res.headers.get("access-control-allow-credentials"), "true");
  });

  it("origem não permitida não recebe cabeçalho CORS e não altera dados", async () => {
    const get = await fetch(`${base}/ping`, { headers: { origin: "http://evil.test" } });
    assert.equal(get.headers.get("access-control-allow-origin"), null);
    const post = await fetch(`${base}/ping`, { method: "POST", headers: { origin: "http://evil.test", cookie: "mega_session=x" } });
    assert.equal(post.status, 403);
    assert.equal((await post.json()).error.code, "ORIGIN_NOT_ALLOWED");
    const viaReferer = await fetch(`${base}/ping`, { method: "POST", headers: { referer: "http://evil.test/pagina" } });
    assert.equal(viaReferer.status, 403);
  });

  it("preflight de origem não permitida não libera o método", async () => {
    const res = await fetch(`${base}/ping`, {
      method: "OPTIONS",
      headers: { origin: "http://evil.test", "access-control-request-method": "POST" },
    });
    assert.equal(res.headers.get("access-control-allow-origin"), null);
  });

  it("POST da origem permitida, sem Origin (cliente de API) ou com Bearer passa", async () => {
    assert.equal((await fetch(`${base}/ping`, { method: "POST", headers: { origin: allowed[0]! } })).status, 200);
    assert.equal((await fetch(`${base}/ping`, { method: "POST" })).status, 200);
    assert.equal(
      (await fetch(`${base}/ping`, { method: "POST", headers: { origin: "http://evil.test", authorization: "Bearer x" } })).status,
      200,
    );
  });

  it("aplica cabeçalhos de segurança", async () => {
    const res = await fetch(`${base}/ping`);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.match(res.headers.get("content-security-policy") ?? "", /default-src 'none'/);
    assert.equal(res.headers.get("x-powered-by"), null);
  });
});
