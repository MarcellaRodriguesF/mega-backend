import assert from "node:assert/strict";
import test from "node:test";
import {
  implementationDocumentFieldsSchema,
  implementationEventsQuerySchema,
  updateImplementationDocumentSchema,
} from "./implementation-documents.schemas.js";
import { implementationDashboardQuerySchema } from "./implementations.schemas.js";

test("accepts supported commercial document categories", () => {
  for (const category of ["PROPOSAL", "CONTRACT", "REFERENCE_SCHEDULE", "OTHER"]) {
    assert.equal(implementationDocumentFieldsSchema.safeParse({ category }).success, true);
  }
});

test("rejects unsupported categories and empty metadata updates", () => {
  assert.equal(implementationDocumentFieldsSchema.safeParse({ category: "INVOICE" }).success, false);
  assert.equal(updateImplementationDocumentSchema.safeParse({}).success, false);
});

test("trims document names and enforces the metadata limit", () => {
  assert.equal(implementationDocumentFieldsSchema.parse({ category: "CONTRACT", name: "  Contrato  " }).name, "Contrato");
  assert.equal(implementationDocumentFieldsSchema.safeParse({ category: "CONTRACT", name: "x".repeat(151) }).success, false);
});

test("paginates implementation events with safe defaults and bounds", () => {
  assert.deepEqual(implementationEventsQuerySchema.parse({}), { page: 1, pageSize: 25 });
  assert.deepEqual(implementationEventsQuerySchema.parse({ page: "2", pageSize: "50" }), { page: 2, pageSize: 50 });
  assert.equal(implementationEventsQuerySchema.safeParse({ page: 0 }).success, false);
  assert.equal(implementationEventsQuerySchema.safeParse({ pageSize: 101 }).success, false);
});

test("validates implementation dashboard filters and date ranges", () => {
  assert.equal(implementationDashboardQuerySchema.safeParse({ status: "IN_PROGRESS", deadline: "OVERDUE", from: "2026-01-01", to: "2026-12-31" }).success, true);
  assert.equal(implementationDashboardQuerySchema.safeParse({ deadline: "AT_RISK" }).success, false);
  assert.equal(implementationDashboardQuerySchema.safeParse({ from: "2026-12-31", to: "2026-01-01" }).success, false);
});
