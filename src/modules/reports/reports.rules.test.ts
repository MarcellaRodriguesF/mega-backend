import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { analyticsFiltersSchema, previousPeriod, resolvePeriod, timestampRange, dateRange, variation } from "../analytics/analytics.scope.js";
import { average, barChart, median, monthLabel, monthOfTimestamp, monthlyChart, monthsOf, percent } from "./reports.helpers.js";
import { formatValue } from "./reports.pdf.js";

describe("período do Dashboard e dos Relatórios", () => {
  it("sem datas usa os últimos N dias até hoje; com datas, respeita o informado", () => {
    const period = resolvePeriod({}, 30);
    const days = (Date.parse(period.to) - Date.parse(period.from)) / 86_400_000 + 1;
    assert.equal(days, 30);
    assert.deepEqual(resolvePeriod({ from: "2026-01-01", to: "2026-01-31" }), { from: "2026-01-01", to: "2026-01-31" });
  });

  it("período anterior tem a mesma duração e termina na véspera", () => {
    assert.deepEqual(previousPeriod({ from: "2026-03-01", to: "2026-03-31" }), { from: "2026-01-29", to: "2026-02-28" });
    assert.deepEqual(previousPeriod({ from: "2026-12-27", to: "2026-12-27" }), { from: "2026-12-26", to: "2026-12-26" });
  });

  it("data e hora usam o fuso de São Paulo; colunas DATE, meia-noite UTC", () => {
    const range = timestampRange({ from: "2026-12-01", to: "2026-12-31" });
    assert.equal(range.gte.toISOString(), "2026-12-01T03:00:00.000Z");
    assert.equal(range.lte.toISOString(), "2027-01-01T02:59:59.999Z");
    assert.equal(dateRange({ from: "2026-12-01", to: "2026-12-31" }).lte.toISOString(), "2026-12-31T00:00:00.000Z");
  });

  it("variação só existe quando há base de comparação", () => {
    assert.equal(variation(15, 4), 275);
    assert.equal(variation(3, 4), -25);
    assert.equal(variation(5, 0), null);
  });

  it("rejeita período invertido e parâmetros desconhecidos", () => {
    assert.equal(analyticsFiltersSchema.safeParse({ from: "2026-02-01", to: "2026-01-01" }).success, false);
    assert.equal(analyticsFiltersSchema.safeParse({ foo: "x" }).success, false);
    assert.equal(analyticsFiltersSchema.parse({}).view, "all");
  });
});

describe("agrupamentos e séries", () => {
  it("lista todos os meses do período, inclusive na virada do ano", () => {
    assert.deepEqual(monthsOf({ from: "2026-11-15", to: "2027-02-03" }), ["2026-11", "2026-12", "2027-01", "2027-02"]);
    assert.equal(monthLabel("2027-01"), "jan/27");
  });

  it("mês de data e hora é o de São Paulo (01/12 00:30 local ainda é dezembro)", () => {
    assert.equal(monthOfTimestamp(new Date("2026-12-01T03:30:00.000Z")), "2026-12");
    assert.equal(monthOfTimestamp(new Date("2026-12-01T02:30:00.000Z")), "2026-11");
  });

  it("média, mediana e percentual com uma casa", () => {
    assert.equal(average([1, 2, 4]), 2.3);
    assert.equal(average([]), null);
    assert.equal(median([5, 1, 3, 2]), 2.5);
    assert.equal(percent(1, 3), 33.3);
    assert.equal(percent(1, 0), 0);
  });

  it("não gera gráfico sem dado (tudo zero)", () => {
    assert.equal(barChart("x", [{ name: "A", count: 0 }], "name", [{ key: "count", label: "N" }]), null);
    assert.equal(monthlyChart("x", ["2026-01"], [{ key: "n", label: "N", counts: new Map() }]), null);
    const chart = barChart("x", [{ name: "A", count: 2 }], "name", [{ key: "count", label: "N" }]);
    assert.deepEqual(chart?.points, [{ label: "A", values: { count: 2 } }]);
  });
});

describe("formatação do PDF", () => {
  it("formata números, percentuais, horas, dias e datas em pt-BR", () => {
    assert.equal(formatValue(1234.5, "number"), "1.234,5");
    assert.equal(formatValue(52.9, "percent"), "52,9%");
    assert.equal(formatValue(17.9, "hours"), "17,9 h");
    assert.equal(formatValue(1, "days"), "1 dia");
    assert.equal(formatValue("2026-12-27", "date"), "27/12/2026");
    assert.equal(formatValue(null, "number"), "—");
  });
});
