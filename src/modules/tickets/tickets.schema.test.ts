import assert from "node:assert/strict";
import { it } from "node:test";
import {
  createTicketSchema,
  listTicketsQuerySchema,
  ticketFiltersSchema,
  updateTicketSchema,
  ticketUpdateSchema,
} from "./tickets.schemas.js";

it("validates list and aggregation filters without runtime refinements", () => {
  assert.equal(
    listTicketsQuerySchema.parse({ page: "2", pageSize: "25" }).page,
    2,
  );
  assert.deepEqual(ticketFiltersSchema.parse({}), {
    sortBy: "openedAt",
    sortDirection: "desc",
  });
  assert.equal(
    ticketFiltersSchema.safeParse({
      openedFrom: "2026-12-10",
      openedTo: "2026-12-01",
    }).success,
    false,
  );
});

it("accepts optional title/description and initial status with ISO instants", () => {
  const parsed = createTicketSchema.parse({
    companyId: "e74da7ac-9c95-42d2-b882-a692f1084ea3",
    providerId: "e74da7ac-9c95-42d2-b882-a692f1084ea3",
    reasonId: "e74da7ac-9c95-42d2-b882-a692f1084ea3",
    description: null,
    status: "CLOSED",
    openedAt: "2026-12-10T10:00:00-03:00",
  });
  assert.equal(parsed.name, undefined);
  assert.equal(parsed.description, null);
  assert.equal(parsed.status, "CLOSED");
  assert.equal(parsed.openedAt, "2026-12-10T10:00:00-03:00");
});

it("rejects inconsistent create dates and status edits through the generic update schema", () => {
  const id = "e74da7ac-9c95-42d2-b882-a692f1084ea3";
  assert.equal(
    createTicketSchema.safeParse({
      companyId: id,
      providerId: id,
      reasonId: id,
      status: "OPEN",
      closedAt: "2026-12-10T10:00:00Z",
    }).success,
    false,
  );
  assert.equal(
    updateTicketSchema.safeParse({ status: "CLOSED" }).success,
    false,
  );
  assert.equal(
    updateTicketSchema.safeParse({
      openedAt: "2026-12-10T11:00:00Z",
      closedAt: "2026-12-10T10:00:00Z",
    }).success,
    false,
  );
});

it("exige provedor só quando não há unidade (o service resolve pela unidade)", () => {
  const base = {
    companyId: "00000000-0000-4000-8000-000000000001",
    reasonId: "00000000-0000-4000-8000-000000000002",
  };
  assert.equal(createTicketSchema.safeParse(base).success, false);
  assert.equal(createTicketSchema.safeParse({ ...base, unitId: "00000000-0000-4000-8000-000000000003" }).success, true);
  assert.equal(createTicketSchema.safeParse({ ...base, providerId: "00000000-0000-4000-8000-000000000004" }).success, true);
});

it("atualização exige status ou descrição (descrição em branco não conta)", () => {
  assert.equal(ticketUpdateSchema.safeParse({}).success, false);
  assert.equal(ticketUpdateSchema.safeParse({ description: "   " }).success, false);
  assert.equal(ticketUpdateSchema.safeParse({ status: "IN_PROGRESS" }).success, true);
  assert.equal(ticketUpdateSchema.safeParse({ description: "Equipe retornará amanhã." }).success, true);
  assert.equal(ticketUpdateSchema.safeParse({ description: "x", closedAt: new Date().toISOString() }).success, false, "data de conclusão só com Concluído");
});
