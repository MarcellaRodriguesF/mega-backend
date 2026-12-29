import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  assertDisposableDatabase,
  assertNotProductionEnvironment,
  describeDatabaseUrl,
  isSameDatabase,
} from "./database-target.js";

const dev = "postgresql://postgres:segredo@localhost:5000/mega";

describe("proteção do banco de destino", () => {
  it("descreve o banco sem expor a senha", () => {
    const description = describeDatabaseUrl("postgresql://postgres:segredo@localhost:5000/mega_demo");
    assert.equal(description, "postgresql://postgres@localhost:5000/mega_demo");
    assert.ok(!description.includes("segredo"));
  });

  it("trata localhost e 127.0.0.1 como o mesmo servidor", () => {
    assert.ok(isSameDatabase(dev, "postgresql://outro:x@127.0.0.1:5000/MEGA"));
    assert.ok(!isSameDatabase(dev, "postgresql://postgres:x@localhost:5000/mega_test"));
  });

  it("exige sufixo do tipo e banco diferente do desenvolvimento", () => {
    assert.doesNotThrow(() => assertDisposableDatabase("postgresql://p:x@localhost:5000/mega_test", "test", { developmentUrl: dev, variableName: "TEST_DATABASE_URL" }));
    assert.throws(() => assertDisposableDatabase(dev, "test", { developmentUrl: dev, variableName: "TEST_DATABASE_URL" }), /_test/);
    assert.throws(() => assertDisposableDatabase("postgresql://p:x@localhost:5000/mega_test", "demo", { developmentUrl: dev, variableName: "DEMO_DATABASE_URL" }), /_demo/);
    assert.throws(
      () => assertDisposableDatabase("postgresql://p:x@localhost:5000/mega_test", "test", { developmentUrl: "postgresql://p:x@127.0.0.1:5000/mega_test", variableName: "TEST_DATABASE_URL" }),
      /mesmo banco/,
    );
  });

  it("banco de ensaio de migrations exige o sufixo _rehearsal e nunca é o banco de origem", () => {
    const rehearsal = "postgresql://p:x@localhost:5000/mega_rehearsal";
    assert.doesNotThrow(() => assertDisposableDatabase(rehearsal, "rehearsal", { developmentUrl: dev, variableName: "REHEARSAL_DATABASE_URL" }));
    assert.throws(() => assertDisposableDatabase(dev, "rehearsal", { developmentUrl: dev, variableName: "REHEARSAL_DATABASE_URL" }), /_rehearsal/);
    assert.throws(
      () => assertDisposableDatabase(rehearsal, "rehearsal", { developmentUrl: rehearsal, variableName: "REHEARSAL_DATABASE_URL" }),
      /mesmo banco/,
    );
  });

  it("bloqueia ambiente marcado como produção", () => {
    assert.throws(() => assertNotProductionEnvironment("Seed", { NODE_ENV: "production" }), /produção/);
    assert.throws(() => assertNotProductionEnvironment("Seed", { APP_ENV: "Production" }), /produção/);
    assert.doesNotThrow(() => assertNotProductionEnvironment("Seed", { NODE_ENV: "development" }));
  });
});
