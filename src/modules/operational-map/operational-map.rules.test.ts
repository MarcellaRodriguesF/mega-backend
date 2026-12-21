import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  activitiesWhere,
  hasRecordFilters,
  implementationsWhere,
  PENDING_ACTIVITY,
} from "./operational-map.filters.js";
import {
  activityLocationUnitId,
  countBy,
  resolveLocation,
  uniqueOptions,
  validCoordinates,
} from "./operational-map.rules.js";
import { operationalMapQuerySchema } from "./operational-map.schemas.js";

const TODAY = new Date("2026-12-21T00:00:00.000Z");
const ACTOR = "00000000-0000-4000-8000-000000000001";
const UNIT = "00000000-0000-4000-8000-0000000000aa";
const COMPANY = "00000000-0000-4000-8000-0000000000bb";

describe("Mapa operacional: coordenadas", () => {
  test("aceita apenas latitude e longitude finitas e dentro dos limites", () => {
    assert.deepEqual(validCoordinates({ latitude: -23.5, longitude: -46.6 }), { latitude: -23.5, longitude: -46.6 });
    assert.equal(validCoordinates({ latitude: null, longitude: -46.6 }), null);
    assert.equal(validCoordinates({ latitude: 91, longitude: 0 }), null);
    assert.equal(validCoordinates({ latitude: 0, longitude: 181 }), null);
    assert.equal(validCoordinates({ latitude: Number.NaN, longitude: 0 }), null);
    assert.equal(validCoordinates(null), null);
  });

  test("0,0 é coordenada válida (não é tratado como ausência)", () => {
    assert.deepEqual(validCoordinates({ latitude: 0, longitude: 0 }), { latitude: 0, longitude: 0 });
  });
});

describe("Mapa operacional: localização herdada", () => {
  test("atividade vinculada usa a unidade da implantação, mesmo com unitId próprio", () => {
    assert.equal(
      activityLocationUnitId({ implementationId: "impl", unitId: "own", implementation: { unitId: "impl-unit" } }),
      "impl-unit",
    );
  });

  test("atividade vinculada a implantação sem unidade fica sem localização", () => {
    assert.equal(activityLocationUnitId({ implementationId: "impl", unitId: "own", implementation: { unitId: null } }), null);
  });

  test("atividade independente usa só a unidade vinculada diretamente", () => {
    assert.equal(activityLocationUnitId({ implementationId: null, unitId: "own", implementation: null }), "own");
    assert.equal(activityLocationUnitId({ implementationId: null, unitId: null, implementation: null }), null);
  });

  test("sem unidade ou sem coordenadas, nenhuma posição é inventada", () => {
    const coordinates = new Map([["u1", { latitude: -10, longitude: -50 }]]);
    assert.deepEqual(resolveLocation(null, coordinates), { unitId: null, latitude: null, longitude: null, issue: "NO_UNIT" });
    assert.deepEqual(resolveLocation("u2", coordinates), {
      unitId: "u2",
      latitude: null,
      longitude: null,
      issue: "UNIT_WITHOUT_COORDINATES",
    });
    assert.deepEqual(resolveLocation("u1", coordinates), { unitId: "u1", latitude: -10, longitude: -50, issue: null });
  });
});

describe("Mapa operacional: agregações", () => {
  test("countBy ignora chaves vazias", () => {
    const counts = countBy([{ k: "a" }, { k: "a" }, { k: null }, { k: "b" }], (row) => row.k);
    assert.deepEqual([...counts.entries()], [["a", 2], ["b", 1]]);
  });

  test("uniqueOptions remove duplicados e ordena por nome", () => {
    assert.deepEqual(
      uniqueOptions([{ id: "2", name: "Beta" }, { id: "1", name: "alfa" }, { id: "2", name: "Beta" }, { id: null, name: "x" }]),
      [{ id: "1", name: "alfa" }, { id: "2", name: "Beta" }],
    );
  });
});

describe("Mapa operacional: filtros", () => {
  test("schema aceita vazio e recusa valores fora do catálogo", () => {
    const empty = operationalMapQuerySchema.parse({ companyId: "", activitySituation: "" });
    assert.ok(Object.values(empty).every((value) => value === undefined));
    assert.throws(() => operationalMapQuerySchema.parse({ implementationSituation: "COMPLETED" }));
    assert.throws(() => operationalMapQuerySchema.parse({ activityStatus: "COMPLETED" }));
    assert.throws(() => operationalMapQuerySchema.parse({ unitId: "x" }));
  });

  test("sem filtros: implantações abertas e atividades pendentes", () => {
    const query = operationalMapQuerySchema.parse({});
    assert.equal(hasRecordFilters(query), false);
    assert.deepEqual(implementationsWhere(query, ACTOR, TODAY), {
      AND: [{ status: { notIn: ["COMPLETED", "CANCELLED"] } }],
    });
    assert.deepEqual(activitiesWhere(query, ACTOR, TODAY), { AND: [PENDING_ACTIVITY] });
  });

  test("unidade filtra atividades pela unidade de localização", () => {
    const where = activitiesWhere(operationalMapQuerySchema.parse({ unitId: UNIT }), ACTOR, TODAY);
    assert.deepEqual(where.AND, [
      PENDING_ACTIVITY,
      {
        OR: [
          { implementationId: null, unitId: UNIT },
          { implementationId: { not: null }, implementation: { unitId: UNIT } },
        ],
      },
    ]);
  });

  test("filtro de atividade restringe implantações às que têm atividade correspondente", () => {
    const query = operationalMapQuerySchema.parse({ activitySituation: "BLOCKED" });
    assert.equal(hasRecordFilters(query), true);
    const and = implementationsWhere(query, ACTOR, TODAY).AND as unknown[];
    assert.equal(and.length, 2);
    assert.ok(JSON.stringify(and[1]).includes('"activities":{"some"'));
  });

  test("filtro de implantação restringe atividades às dessas implantações", () => {
    const query = operationalMapQuerySchema.parse({ implementationSituation: "OVERDUE", responsibleId: ACTOR, companyId: COMPANY });
    const and = activitiesWhere(query, ACTOR, TODAY).AND as unknown[];
    assert.deepEqual(and.at(-1), {
      implementation: {
        AND: [
          { status: "IN_PROGRESS", currentExpectedCompletionAt: { lt: TODAY } },
          { responsibleUserId: ACTOR },
        ],
      },
    });
  });
});
