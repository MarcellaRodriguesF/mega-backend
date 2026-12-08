import assert from "node:assert/strict";
import test from "node:test";
import { ApiError } from "../../shared/http/api-error.js";
import { assertResponsibleCanBeAssigned, resolveReceiptOverride } from "./implementations.rules.js";

test("closed implementations cannot receive a responsible", () => {
  assert.doesNotThrow(() => assertResponsibleCanBeAssigned("WAITING_ASSIGNMENT"));
  assert.doesNotThrow(() => assertResponsibleCanBeAssigned("IN_PROGRESS"));
  for (const status of ["COMPLETED", "CANCELLED"]) {
    assert.throws(() => assertResponsibleCanBeAssigned(status), (error: unknown) => error instanceof ApiError && error.code === "IMPLEMENTATION_CLOSED");
  }
});

test("the assigned responsible can confirm receipt without an override reason", () => {
  assert.equal(resolveReceiptOverride({ status: "WAITING_RECEIPT", responsibleUserId: "owner", actorUserId: "owner", hasOverridePermission: false }), false);
});

test("exceptional receipt requires its dedicated permission and a reason", () => {
  const input = { status: "WAITING_RECEIPT", responsibleUserId: "owner", actorUserId: "admin", hasOverridePermission: false, reason: "Auditoria" };
  assert.throws(() => resolveReceiptOverride(input), (error: unknown) => error instanceof ApiError && error.code === "IMPLEMENTATION_RECEIPT_FORBIDDEN");
  assert.throws(() => resolveReceiptOverride({ ...input, hasOverridePermission: true, reason: " " }), (error: unknown) => error instanceof ApiError && error.code === "IMPLEMENTATION_RECEIPT_REASON_REQUIRED");
  assert.equal(resolveReceiptOverride({ ...input, hasOverridePermission: true }), true);
});
