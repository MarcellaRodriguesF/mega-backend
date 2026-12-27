import * as XLSX from "@e965/xlsx";

import { COMPANY_BRANDING } from "../daily-reports/daily-reports.branding.js";
import { EXPORT_ROW_LIMIT, type ExecutedReport } from "./reports.service.js";
import type { CellValue, ReportColumn, ValueFormat } from "./reports.types.js";

const UNIT_SUFFIX: Partial<Record<ValueFormat, string>> = { percent: " (%)", hours: " (h)", days: " (dias)" };

/** Datas viram datas de verdade no Excel; demais valores ficam numéricos ou texto. */
function cell(value: CellValue, format: ValueFormat | undefined): string | number | Date | null {
  if (value === null || value === undefined || value === "") return null;
  if (format === "date" && typeof value === "string") return new Date(`${value.slice(0, 10)}T12:00:00.000Z`);
  if (format === "datetime" && typeof value === "string") {
    // Hora local de São Paulo, sem fuso (o Excel não guarda fuso).
    const local = new Date(new Date(value).getTime() - 3 * 3_600_000);
    return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), local.getUTCHours(), local.getUTCMinutes()));
  }
  return value;
}

function header(column: ReportColumn) {
  return `${column.label}${UNIT_SUFFIX[column.format ?? "text"] ?? ""}`;
}

export function renderReportXlsx(executed: ExecutedReport) {
  const { definition, result, appliedFilters, generatedAt } = executed;
  const rows = result.rows.slice(0, EXPORT_ROW_LIMIT);
  const workbook = XLSX.utils.book_new();

  const data = XLSX.utils.aoa_to_sheet(
    [result.columns.map(header), ...rows.map((row) => result.columns.map((column) => cell(row[column.key], column.format)))],
    { cellDates: true },
  );
  // Formatos de exibição das colunas de data.
  result.columns.forEach((column, index) => {
    if (column.format !== "date" && column.format !== "datetime") return;
    for (let row = 1; row <= rows.length; row += 1) {
      const address = XLSX.utils.encode_cell({ r: row, c: index });
      if (data[address]) data[address].z = column.format === "date" ? "dd/mm/yyyy" : "dd/mm/yyyy hh:mm";
    }
  });
  data["!cols"] = result.columns.map((column) => ({ wch: Math.min(48, Math.max(12, header(column).length + 4)) }));
  data["!autofilter"] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length, c: Math.max(0, result.columns.length - 1) } }) };

  const generated = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" }).format(generatedAt);
  const summary = XLSX.utils.aoa_to_sheet([
    [COMPANY_BRANDING.name],
    [definition.title],
    [`Gerado em ${generated}`],
    [],
    ["Filtros aplicados"],
    ...(appliedFilters.length ? appliedFilters.map((item) => [item.label, item.value]) : [["Nenhum"]]),
    [],
    ["Indicador", "Valor"],
    ...result.kpis.map((kpi) => [`${kpi.label}${UNIT_SUFFIX[kpi.format] ?? ""}`, kpi.value ?? "—"]),
    ...(result.rows.length > EXPORT_ROW_LIMIT ? [[], [`Atenção: exportadas as primeiras ${EXPORT_ROW_LIMIT} de ${result.rows.length} linhas. Refine os filtros.`]] : []),
    ...(result.notes.length ? [[], ["Observações"], ...result.notes.map((note) => [note])] : []),
  ]);
  summary["!cols"] = [{ wch: 44 }, { wch: 40 }];

  XLSX.utils.book_append_sheet(workbook, summary, "Resumo");
  XLSX.utils.book_append_sheet(workbook, data, "Dados");
  return XLSX.write(workbook, { bookType: "xlsx", type: "buffer" }) as Buffer;
}
