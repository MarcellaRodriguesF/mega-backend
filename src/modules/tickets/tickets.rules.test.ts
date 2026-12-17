import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  assertTicketTransition,
  formatTicketDuration,
  ticketDurationSeconds,
} from "./tickets.rules.js";

describe("ciclo de vida do chamado", () => {
  it("permite apenas abertura → andamento → conclusão → reabertura", () => {
    assert.doesNotThrow(() => assertTicketTransition("OPEN", "IN_PROGRESS"));
    assert.doesNotThrow(() => assertTicketTransition("IN_PROGRESS", "CLOSED"));
    assert.doesNotThrow(() => assertTicketTransition("CLOSED", "OPEN"));
    assert.throws(() => assertTicketTransition("OPEN", "CLOSED"), {
      code: "TICKET_STATUS_TRANSITION_INVALID",
    });
    assert.throws(() => assertTicketTransition("CLOSED", "IN_PROGRESS"), {
      code: "TICKET_STATUS_TRANSITION_INVALID",
    });
  });

  it("calcula duração corrida 24/7, fechada ou até agora", () => {
    const opened = new Date("2026-01-01T00:00:00.000Z");
    const closed = new Date("2026-01-02T03:04:00.000Z");
    assert.equal(ticketDurationSeconds(opened, closed), 97_440);
    assert.equal(
      formatTicketDuration(ticketDurationSeconds(opened, closed)),
      "1 d 3 h",
    );
    assert.equal(ticketDurationSeconds(opened, null, closed), 97_440);
    assert.equal(
      ticketDurationSeconds(new Date("2026-01-03T00:00:00.000Z"), null, opened),
      0,
    );
  });
});
