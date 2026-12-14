import assert from "node:assert/strict";
import { it } from "node:test";
import {
  listTicketsQuerySchema,
  ticketFiltersSchema,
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
