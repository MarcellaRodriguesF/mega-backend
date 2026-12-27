import { isoDay, type Period } from "../analytics/analytics.scope.js";
import type { CellValue, ReportChart } from "./reports.types.js";

const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

/** Mês (AAAA-MM) de uma data e hora no fuso operacional de São Paulo. */
export function monthOfTimestamp(value: Date) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit" }).format(value);
}

/** Mês (AAAA-MM) de uma coluna DATE (meia-noite UTC). */
export function monthOfDate(value: Date) {
  return isoDay(value).slice(0, 7);
}

export function monthLabel(month: string) {
  const [year = "", index = "1"] = month.split("-");
  return `${MONTHS[Number(index) - 1] ?? index}/${year.slice(2)}`;
}

/** Todos os meses do período, em ordem (inclui meses sem registro, com zero). */
export function monthsOf(period: Period) {
  const months: string[] = [];
  let year = Number(period.from.slice(0, 4));
  let month = Number(period.from.slice(5, 7));
  const endYear = Number(period.to.slice(0, 4));
  const endMonth = Number(period.to.slice(5, 7));
  while (year < endYear || (year === endYear && month <= endMonth)) {
    months.push(`${year}-${String(month).padStart(2, "0")}`);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return months;
}

/** Conta ocorrências por chave. */
export function tally<T>(items: T[], keyOf: (item: T) => string | null | undefined) {
  const counts = new Map<string, number>();
  for (const item of items) {
    const key = keyOf(item);
    if (!key) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

export function percent(part: number, total: number) {
  return total ? Math.round((part * 1000) / total) / 10 : 0;
}

export function average(values: number[]) {
  return values.length ? Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10) / 10 : null;
}

export function median(values: number[]) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const at = (index: number) => sorted[index] ?? 0;
  const value = sorted.length % 2 ? at(middle) : (at(middle - 1) + at(middle)) / 2;
  return Math.round(value * 10) / 10;
}

export const dayOrNull = (value: Date | null | undefined) => (value ? isoDay(value) : null);
export const timeOrNull = (value: Date | null | undefined) => (value ? value.toISOString() : null);
export const nameOf = (user: { name: string | null; email: string } | null | undefined): string | null =>
  user ? user.name?.trim() || user.email : null;

/** Gráfico de barras horizontais a partir de linhas agrupadas (até `limit` categorias). */
export function barChart(
  title: string,
  rows: Record<string, CellValue>[],
  labelKey: string,
  series: { key: string; label: string }[],
  limit = 12,
): ReportChart | null {
  const points = rows
    .slice(0, limit)
    .map((row) => ({
      label: String(row[labelKey] ?? "—"),
      values: Object.fromEntries(series.map((item) => [item.key, Number(row[item.key] ?? 0)])),
    }));
  if (!points.length || points.every((point) => Object.values(point.values).every((value) => value === 0))) return null;
  return { type: "bar", title, format: "number", series, points };
}

/** Colunas por mês. */
export function monthlyChart(
  title: string,
  months: string[],
  series: { key: string; label: string; counts: Map<string, number> }[],
): ReportChart | null {
  const points = months.map((month) => ({
    label: monthLabel(month),
    values: Object.fromEntries(series.map((item) => [item.key, item.counts.get(month) ?? 0])),
  }));
  if (points.every((point) => Object.values(point.values).every((value) => value === 0))) return null;
  return { type: "column", title, format: "number", series: series.map(({ key, label }) => ({ key, label })), points };
}

export function byCountDesc<T extends Record<string, CellValue>>(key: string, labelKey: string) {
  return (a: T, b: T) => Number(b[key] ?? 0) - Number(a[key] ?? 0) || String(a[labelKey] ?? "").localeCompare(String(b[labelKey] ?? ""), "pt-BR");
}
