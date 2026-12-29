// Banco descartável obrigatório: redireciona DATABASE_URL para TEST_DATABASE_URL.
import "../../test/integration-database.js";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

const storage = mkdtempSync(path.join(tmpdir(), "mega-health-"));
process.env.FILE_STORAGE_PATH = storage;

const { app } = await import("../../app.js");
const { prisma } = await import("../../database/prisma.js");
const { markShuttingDown } = await import("../../shared/lifecycle/process-state.js");

let server: Server;
let base = "";

before(async () => {
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  const address = server.address();
  base = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}/api/v1/health`;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await prisma.$disconnect();
  rmSync(storage, { recursive: true, force: true });
});

describe("healthcheck", () => {
  it("vivacidade responde 200 sem autenticação e sem dados sensíveis", async () => {
    const response = await fetch(base);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const body = (await response.json()) as { status: string; data: Record<string, unknown> };
    assert.equal(body.status, "success");
    assert.deepEqual(Object.keys(body.data).sort(), ["status", "uptimeSeconds"]);
  });

  it("prontidão confere banco e armazenamento", async () => {
    const response = await fetch(`${base}/ready`);
    assert.equal(response.status, 200);
    const body = (await response.json()) as { data: { checks: Record<string, unknown> } };
    assert.deepEqual(body.data.checks, { database: "ok", storage: "ok", shuttingDown: false });
    assert.doesNotMatch(JSON.stringify(body), /postgres|mega_test|mega-health/i);
  });

  it("armazenamento inacessível deixa a API não pronta (503)", async () => {
    rmSync(storage, { recursive: true, force: true });
    const response = await fetch(`${base}/ready`);
    assert.equal(response.status, 503);
    const body = (await response.json()) as { error: { code: string; details: Array<Record<string, unknown>> } };
    assert.equal(body.error.code, "SERVICE_UNAVAILABLE");
    assert.equal(body.error.details[0]?.storage, "fail");
    assert.equal(body.error.details[0]?.database, "ok");
  });

  it("durante o encerramento a prontidão responde 503 e a vivacidade continua 200", async () => {
    markShuttingDown();
    assert.equal((await fetch(`${base}/ready`)).status, 503);
    assert.equal((await fetch(base)).status, 200);
  });
});
