import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createUnitSchema, updateUnitSchema } from "./units.schemas.js";

const base = { companyId: "668440cd-4a76-4762-bc63-746e500ef3d7", name: "UFV", type: "PHOTOVOLTAIC_PLANT" };
const emptyAddress = { zipCode: null, street: null, number: null, complement: null, neighborhood: null, city: null, state: null, areaType: null, latitude: null, longitude: null };

describe("validação da unidade", () => {
  it("aceita endereço vazio vindo da tela (zona nula = não informada)", () => {
    const parsed = createUnitSchema.parse({ ...base, observations: null, address: emptyAddress });
    assert.equal(parsed.address?.areaType, undefined);
  });

  it("mantém a zona informada e aceita nula na edição", () => {
    assert.equal(createUnitSchema.parse({ ...base, address: { areaType: "RURAL" } }).address?.areaType, "RURAL");
    assert.equal(updateUnitSchema.parse({ address: { ...emptyAddress } }).address?.areaType, undefined);
  });

  it("continua recusando CEP e coordenadas inválidos", () => {
    assert.throws(() => createUnitSchema.parse({ ...base, address: { zipCode: "123" } }));
    assert.throws(() => createUnitSchema.parse({ ...base, address: { latitude: -20 } }));
  });
});
