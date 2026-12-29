import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ApiError } from "../../shared/http/api-error.js";
import { assertSelectableFunction, professionalFunctionNameKey } from "./professional-functions.rules.js";

describe("nome da função profissional", () => {
  it("ignora acento, caixa e espaços extras para impedir duplicidade", () => {
    const key = professionalFunctionNameKey("Técnico de instalação I");
    assert.equal(key, "tecnico de instalacao i");
    assert.equal(professionalFunctionNameKey("  TECNICO   de Instalação i "), key);
    assert.notEqual(professionalFunctionNameKey("Técnico de instalação II"), key);
  });
});

describe("seleção da função de um usuário", () => {
  const code = (fn: () => void) => {
    try {
      fn();
      return null;
    } catch (error) {
      return error instanceof ApiError ? error.code : "OUTRO";
    }
  };

  it("recusa função inexistente", () => {
    assert.equal(code(() => assertSelectableFunction(null, "x", null)), "PROFESSIONAL_FUNCTION_INVALID");
  });

  it("recusa função desativada como nova escolha, mas mantém a atual", () => {
    assert.equal(code(() => assertSelectableFunction({ id: "f1", isActive: false }, "f1", null)), "PROFESSIONAL_FUNCTION_INACTIVE");
    assert.equal(code(() => assertSelectableFunction({ id: "f1", isActive: false }, "f1", "f2")), "PROFESSIONAL_FUNCTION_INACTIVE");
    assert.equal(code(() => assertSelectableFunction({ id: "f1", isActive: false }, "f1", "f1")), null);
  });

  it("aceita função ativa", () => {
    assert.equal(code(() => assertSelectableFunction({ id: "f1", isActive: true }, "f1", null)), null);
  });
});
