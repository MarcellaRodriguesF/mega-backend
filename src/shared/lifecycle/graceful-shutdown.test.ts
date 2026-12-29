import assert from "node:assert/strict";
import { fork, type ChildProcess } from "node:child_process";
import path from "node:path";
import { describe, it } from "node:test";

const fixture = path.resolve("src/shared/lifecycle/graceful-shutdown.fixture.ts");

function start(env: Record<string, string> = {}) {
  const child = fork(fixture, [], {
    execArgv: ["--import", "tsx"],
    env: { ...process.env, LOG_FORMAT: "json", ...env },
    stdio: ["ignore", "pipe", "pipe", "ipc"],
  });
  const messages: Array<{ type: string; port?: number }> = [];
  child.on("message", (message) => messages.push(message as { type: string; port?: number }));
  const ready = new Promise<number>((resolve, reject) => {
    child.on("message", (message) => {
      const value = message as { type: string; port?: number };
      if (value.type === "ready") resolve(value.port ?? 0);
    });
    child.once("exit", () => reject(new Error("processo saiu antes de ficar pronto")));
  });
  const exited = new Promise<number | null>((resolve) => child.once("exit", (code) => resolve(code)));
  return { child, messages, ready, exited };
}

function stopIfAlive(child: ChildProcess) {
  if (child.exitCode === null) child.kill();
}

describe("encerramento gracioso", () => {
  it("termina a requisição em andamento, libera recursos e sai com código 0", async () => {
    const { child, messages, ready, exited } = start();
    try {
      const port = await ready;
      const inFlight = fetch(`http://127.0.0.1:${port}/slow`).then(async (response) => ({ status: response.status, text: await response.text() }));
      await new Promise((resolve) => setTimeout(resolve, 100));
      child.send("term");

      const result = await inFlight;
      assert.deepEqual(result, { status: 200, text: "concluída" });
      assert.equal(await exited, 0);
      assert.ok(messages.some((message) => message.type === "cleaned"), "cleanup executado");
      await assert.rejects(fetch(`http://127.0.0.1:${port}/`), "não aceita novas conexões depois de encerrar");
    } finally {
      stopIfAlive(child);
    }
  });

  it("encerra mesmo com requisição presa, ao esgotar o tempo limite", async () => {
    const { child, ready, exited } = start({ SHUTDOWN_TIMEOUT_MS: "100" });
    try {
      const port = await ready;
      const inFlight = fetch(`http://127.0.0.1:${port}/slow`).catch(() => "cortada");
      await new Promise((resolve) => setTimeout(resolve, 50));
      const startedAt = Date.now();
      child.send("term");
      assert.equal(await exited, 0);
      assert.ok(Date.now() - startedAt < 550, "não esperou a requisição lenta terminar");
      assert.equal(await inFlight, "cortada");
    } finally {
      stopIfAlive(child);
    }
  });
});
