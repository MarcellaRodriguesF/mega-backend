import assert from "node:assert/strict";
import { fork } from "node:child_process";
import path from "node:path";
import { describe, it } from "node:test";

const fixture = path.resolve("src/workers/worker-runtime.fixture.ts");

function start(mode: string) {
  const output: string[] = [];
  const child = fork(fixture, [], {
    execArgv: ["--import", "tsx"],
    env: { ...process.env, FIXTURE_MODE: mode, LOG_FORMAT: "json" },
    stdio: ["ignore", "pipe", "pipe", "ipc"],
  });
  child.stdout?.on("data", (chunk) => output.push(String(chunk)));
  child.stderr?.on("data", (chunk) => output.push(String(chunk)));
  const messages: Array<{ type: string; calls?: number }> = [];
  child.on("message", (message) => messages.push(message as { type: string; calls?: number }));
  const exited = new Promise<number | null>((resolve) => child.once("exit", (code) => resolve(code)));
  return { child, messages, exited, output };
}

describe("runtime de workers", () => {
  it("modo --once sai com código 1 quando a execução falha, liberando recursos", async () => {
    const { messages, exited, output } = start("once-fail");
    assert.equal(await exited, 1);
    assert.deepEqual(messages.map((message) => message.type), ["tick", "cleaned"]);
    assert.match(output.join(""), /"msg":"Execução falhou".*"errorMessage":"falha simulada"/);
  });

  it("continua após uma falha, não sobrepõe execuções e espera a atual ao encerrar", async () => {
    const { child, messages, exited, output } = start("periodic");
    // 1ª execução falha; a 2ª começa e demora 200 ms (intervalo de 50 ms).
    await new Promise<void>((resolve) => {
      const wait = setInterval(() => {
        if (messages.filter((message) => message.type === "tick").length >= 2) {
          clearInterval(wait);
          resolve();
        }
      }, 10);
    });
    await new Promise((resolve) => setTimeout(resolve, 80));
    child.send("term");
    assert.equal(await exited, 0);

    const types = messages.map((message) => message.type);
    assert.equal(types.filter((type) => type === "tick").length, 2, "nenhuma execução sobreposta durante a lenta");
    assert.ok(types.indexOf("tick-done") < types.indexOf("cleaned"), "esperou a execução em andamento antes de liberar recursos");
    const logs = output.join("");
    assert.match(logs, /primeira execução falha/);
    assert.match(logs, /esta foi pulada/);
  });
});
