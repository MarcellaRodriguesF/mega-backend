import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  addCalendarDays,
  businessDayBounds,
  businessDayOf,
  businessMonthOf,
  businessToday,
  businessTodayIso,
  dateOnly,
  isoDateOf,
} from "./business-date.js";

describe("datas no fuso operacional (America/Sao_Paulo)", () => {
  it("23h30 de Brasília ainda é o mesmo dia, embora em UTC já seja o seguinte", () => {
    const instant = new Date("2026-12-28T02:30:00.000Z"); // 27/12 23:30 em Brasília
    assert.equal(businessTodayIso(instant), "2026-12-27");
    assert.equal(instant.toISOString().slice(0, 10), "2026-12-28");
  });

  it("00h30 de Brasília já é o dia seguinte", () => {
    assert.equal(businessTodayIso(new Date("2026-12-28T03:30:00.000Z")), "2026-12-28");
  });

  it("meio-dia é o mesmo dia nos dois fusos", () => {
    assert.equal(businessTodayIso(new Date("2026-12-28T15:00:00.000Z")), "2026-12-28");
  });

  it("hoje como coluna DATE é meia-noite UTC do dia de Brasília", () => {
    assert.equal(businessToday(new Date("2026-12-28T02:30:00.000Z")).toISOString(), "2026-12-27T00:00:00.000Z");
  });

  it("mês de um instante segue o fuso operacional na virada do mês", () => {
    assert.equal(businessMonthOf(new Date("2027-01-01T02:00:00.000Z")), "2026-12");
    assert.equal(businessDayOf(new Date("2027-01-01T03:00:00.000Z")), "2027-01-01");
  });

  it("limites de um dia de calendário cobrem 00:00 a 23:59:59.999 de Brasília", () => {
    const { start, end } = businessDayBounds("2026-12-28");
    assert.equal(start.toISOString(), "2026-12-28T03:00:00.000Z");
    assert.equal(end.toISOString(), "2026-12-29T02:59:59.999Z");
  });

  it("aritmética de datas de calendário atravessa mês e ano bissexto", () => {
    assert.equal(addCalendarDays("2026-12-31", 1), "2027-01-01");
    assert.equal(addCalendarDays("2028-02-28", 1), "2028-02-29");
    assert.equal(addCalendarDays("2026-03-01", -1), "2026-02-28");
    assert.equal(isoDateOf(dateOnly("2026-07-05")), "2026-07-05");
  });
});
