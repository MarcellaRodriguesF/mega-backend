import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  implementationOperationBlock,
  type ImplementationOperation,
} from "./implementation-lifecycle.js";

const code = (status: string, operation: ImplementationOperation) =>
  implementationOperationBlock(status, operation)?.code ?? null;

const ALL: ImplementationOperation[] = [
  "EDIT_DATA",
  "ASSIGN_RESPONSIBLE",
  "REVISE_FORECAST",
  "PLANNING",
  "EXECUTION",
  "DOCUMENT_UPLOAD",
  "DOCUMENT_EDIT",
  "DOCUMENT_DELETE",
  "CANCEL",
  "COMPLETE",
];

describe("ciclo de vida da implantação", () => {
  it("em andamento: tudo permitido", () => {
    for (const operation of ALL) assert.equal(code("IN_PROGRESS", operation), null, operation);
  });

  it("aguardando passagem: planejamento, execução e conclusão bloqueados; o resto segue", () => {
    for (const status of ["WAITING_ASSIGNMENT", "WAITING_RECEIPT"]) {
      assert.equal(code(status, "PLANNING"), "IMPLEMENTATION_RECEIPT_REQUIRED");
      assert.equal(code(status, "EXECUTION"), "IMPLEMENTATION_RECEIPT_REQUIRED");
      assert.equal(code(status, "COMPLETE"), "IMPLEMENTATION_RECEIPT_REQUIRED");
      for (const operation of ["EDIT_DATA", "ASSIGN_RESPONSIBLE", "REVISE_FORECAST", "DOCUMENT_UPLOAD", "DOCUMENT_DELETE", "CANCEL"] as const) {
        assert.equal(code(status, operation), null, `${status} ${operation}`);
      }
    }
  });

  it("estados terminais: só anexar e reclassificar documentos", () => {
    for (const status of ["COMPLETED", "CANCELLED"]) {
      for (const operation of ALL) {
        const expected =
          operation === "DOCUMENT_UPLOAD" || operation === "DOCUMENT_EDIT"
            ? null
            : status === "COMPLETED" && operation === "COMPLETE"
              ? "IMPLEMENTATION_ALREADY_COMPLETED"
              : status === "CANCELLED" && operation === "CANCEL"
                ? "IMPLEMENTATION_ALREADY_CANCELLED"
                : "IMPLEMENTATION_CLOSED";
        assert.equal(code(status, operation), expected, `${status} ${operation}`);
      }
    }
  });

  it("concluída não pode ser cancelada; cancelada não pode ser concluída", () => {
    assert.equal(code("COMPLETED", "CANCEL"), "IMPLEMENTATION_CLOSED");
    assert.equal(code("CANCELLED", "COMPLETE"), "IMPLEMENTATION_CLOSED");
  });

  it("mensagem explica o estado e a operação", () => {
    assert.match(implementationOperationBlock("CANCELLED", "PLANNING")!.message, /cancelada.*planejamento/);
    assert.match(implementationOperationBlock("COMPLETED", "EXECUTION")!.message, /concluída.*atividades/);
  });
});
