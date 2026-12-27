import PDFDocument from "pdfkit";
import type { Writable } from "node:stream";

import { COMPANY_BRANDING, formatCnpj, resolveLogoPath } from "../daily-reports/daily-reports.branding.js";
import { pdfSafe } from "../daily-reports/daily-reports.pdf.js";
import { EXPORT_ROW_LIMIT, type ExecutedReport } from "./reports.service.js";
import type { CellValue, ReportChart, ReportColumn, ReportKpi, ValueFormat } from "./reports.types.js";

/**
 * PDF dos relatórios gerenciais, com a mesma identidade do PDF do Diário de
 * Obra (logo, dados institucionais, Helvetica, verde MEGA). Regras: linhas de
 * tabela nunca se partem entre páginas (o cabeçalho da tabela se repete),
 * paisagem quando há muitas colunas, rodapé com "Página X de Y".
 */

type Doc = InstanceType<typeof PDFDocument>;

const MARGIN = { left: 36, right: 36, top: 40, bottom: 50 };
const COLOR = {
  text: "#1F2937",
  muted: "#6B7280",
  faint: "#9CA3AF",
  border: "#E5E7EB",
  headerFill: "#F3F4F6",
  cardFill: "#F9FAFB",
  brand: "#046939",
};
/** Séries dos gráficos: verde MEGA, azul e âmbar (mesma ordem da interface). */
const SERIES_COLORS = ["#046939", "#2563EB", "#D97706"];

const numberFormat = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });

export function formatValue(value: CellValue, format: ValueFormat = "text"): string {
  if (value === null || value === undefined || value === "") return "—";
  switch (format) {
    case "number":
      return typeof value === "number" ? numberFormat.format(value) : String(value);
    case "percent":
      return typeof value === "number" ? `${numberFormat.format(value)}%` : String(value);
    case "hours":
      return typeof value === "number" ? `${numberFormat.format(value)} h` : String(value);
    case "days":
      return typeof value === "number" ? `${numberFormat.format(value)} ${value === 1 ? "dia" : "dias"}` : String(value);
    case "date":
      return typeof value === "string" ? `${value.slice(8, 10)}/${value.slice(5, 7)}/${value.slice(0, 4)}` : String(value);
    case "datetime":
      return typeof value === "string"
        ? new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" }).format(new Date(value))
        : String(value);
    default:
      return String(value);
  }
}

/** Peso de largura por formato: texto ocupa mais, números menos. */
const WIDTH_WEIGHT: Record<ValueFormat, number> = { text: 2.2, number: 1, percent: 1, hours: 1.1, days: 1.1, date: 1.25, datetime: 1.6 };

class ReportPdf {
  private y = MARGIN.top;
  private readonly width: number;
  private readonly height: number;
  private readonly contentWidth: number;

  constructor(
    private readonly doc: Doc,
    private readonly executed: ExecutedReport,
  ) {
    this.width = doc.page.width;
    this.height = doc.page.height;
    this.contentWidth = this.width - MARGIN.left - MARGIN.right;
  }

  private get bottom() {
    return this.height - MARGIN.bottom;
  }

  private font(bold: boolean, size: number, color = COLOR.text) {
    this.doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(size).fillColor(color);
  }

  private newPage() {
    this.doc.addPage();
    this.y = MARGIN.top;
  }

  private ensure(height: number, onBreak?: () => void) {
    if (this.y + height <= this.bottom) return;
    this.newPage();
    onBreak?.();
  }

  private header() {
    const { doc } = this;
    const logo = resolveLogoPath();
    if (logo) doc.image(logo, MARGIN.left, this.y, { fit: [110, 42] });
    this.font(true, 9, COLOR.text);
    doc.text(pdfSafe(COMPANY_BRANDING.name), MARGIN.left + 130, this.y + 2, { width: this.contentWidth - 130, align: "right" });
    this.font(false, 7.5, COLOR.muted);
    doc.text(pdfSafe(`CNPJ ${formatCnpj(COMPANY_BRANDING.cnpj)}`), MARGIN.left + 130, doc.y + 1, { width: this.contentWidth - 130, align: "right" });
    doc.text(pdfSafe(COMPANY_BRANDING.address), MARGIN.left + 130, doc.y + 1, { width: this.contentWidth - 130, align: "right" });
    this.y = Math.max(this.y + 48, doc.y + 8);
    doc.moveTo(MARGIN.left, this.y).lineTo(this.width - MARGIN.right, this.y).lineWidth(1).strokeColor(COLOR.brand).stroke();
    this.y += 14;

    this.font(false, 8.5, COLOR.brand);
    doc.text(pdfSafe(`RELATÓRIO · ${this.executed.definition.category === "daily-reports" ? "DIÁRIO DE OBRA" : this.categoryLabel().toUpperCase()}`), MARGIN.left, this.y);
    this.font(true, 17, COLOR.text);
    doc.text(pdfSafe(this.executed.definition.title), MARGIN.left, doc.y + 2, { width: this.contentWidth });
    this.font(false, 8.5, COLOR.muted);
    doc.text(pdfSafe(this.executed.definition.description), MARGIN.left, doc.y + 3, { width: this.contentWidth });
    this.y = doc.y + 10;

    const filters = this.executed.appliedFilters;
    const generated = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" }).format(this.executed.generatedAt);
    const lines = [{ label: "Gerado em", value: generated }, ...(filters.length ? filters : [{ label: "Filtros", value: "Nenhum filtro aplicado" }])];
    this.font(false, 8.5);
    const boxHeight = 10 + lines.length * 13;
    doc.roundedRect(MARGIN.left, this.y, this.contentWidth, boxHeight, 4).lineWidth(0.6).fillAndStroke(COLOR.cardFill, COLOR.border);
    let lineY = this.y + 7;
    for (const line of lines) {
      this.font(true, 8.5, COLOR.muted);
      doc.text(pdfSafe(`${line.label}:`), MARGIN.left + 10, lineY, { continued: true, lineBreak: false });
      this.font(false, 8.5, COLOR.text);
      doc.text(pdfSafe(` ${line.value}`), { lineBreak: false });
      lineY += 13;
    }
    this.y += boxHeight + 14;
  }

  private categoryLabel() {
    const labels: Record<string, string> = {
      implementations: "Implantações",
      activities: "Atividades",
      tickets: "Chamados",
      units: "Unidades e clientes",
    };
    return labels[this.executed.definition.category] ?? "";
  }

  private kpis(kpis: ReportKpi[]) {
    if (!kpis.length) return;
    const perRow = Math.min(kpis.length, this.contentWidth > 600 ? 5 : 4);
    const gap = 8;
    const cardWidth = (this.contentWidth - gap * (perRow - 1)) / perRow;
    const cardHeight = 48;
    for (let index = 0; index < kpis.length; index += perRow) {
      this.ensure(cardHeight + gap);
      kpis.slice(index, index + perRow).forEach((kpi, column) => {
        const x = MARGIN.left + column * (cardWidth + gap);
        this.doc.roundedRect(x, this.y, cardWidth, cardHeight, 4).lineWidth(0.6).fillAndStroke("#FFFFFF", COLOR.border);
        this.font(false, 7.5, COLOR.muted);
        this.doc.text(pdfSafe(kpi.label), x + 9, this.y + 8, { width: cardWidth - 18, height: 18, ellipsis: true });
        this.font(true, 15, COLOR.text);
        this.doc.text(pdfSafe(formatValue(kpi.value, kpi.format)), x + 9, this.y + 26, { width: cardWidth - 18, lineBreak: false });
      });
      this.y += cardHeight + gap;
    }
    this.y += 6;
  }

  private chart(chart: ReportChart | null) {
    if (!chart || !chart.points.length) return;
    const { doc } = this;
    const legendHeight = chart.series.length > 1 ? 16 : 0;
    const max = Math.max(1, ...chart.points.flatMap((point) => Object.values(point.values)));

    if (chart.type === "bar") {
      const rowHeight = chart.series.length > 1 ? 10 * chart.series.length + 8 : 16;
      const height = 24 + legendHeight + chart.points.length * rowHeight;
      this.ensure(height);
      this.font(true, 10.5);
      doc.text(pdfSafe(chart.title), MARGIN.left, this.y);
      this.y += 18;
      this.legend(chart);
      const labelWidth = Math.min(190, this.contentWidth * 0.32);
      const barArea = this.contentWidth - labelWidth - 50;
      for (const point of chart.points) {
        this.font(false, 8, COLOR.text);
        doc.text(pdfSafe(point.label), MARGIN.left, this.y + (rowHeight - 10) / 2, { width: labelWidth - 8, height: 10, ellipsis: true, lineBreak: false });
        chart.series.forEach((series, index) => {
          const value = point.values[series.key] ?? 0;
          const barHeight = chart.series.length > 1 ? 8 : 10;
          const barY = this.y + 3 + index * (barHeight + 2);
          const barWidth = Math.max(value > 0 ? 1.5 : 0, (value / max) * barArea);
          doc.rect(MARGIN.left + labelWidth, barY, barWidth, barHeight).fill(SERIES_COLORS[index % SERIES_COLORS.length]);
          this.font(false, 7.5, COLOR.muted);
          doc.text(pdfSafe(formatValue(value, chart.format)), MARGIN.left + labelWidth + barWidth + 4, barY + 0.5, { lineBreak: false });
        });
        this.y += rowHeight;
      }
      this.y += 12;
      return;
    }

    // Colunas por período.
    const plotHeight = 120;
    const height = 24 + legendHeight + plotHeight + 22;
    this.ensure(height);
    this.font(true, 10.5);
    doc.text(pdfSafe(chart.title), MARGIN.left, this.y);
    this.y += 18;
    this.legend(chart);
    const baseY = this.y + plotHeight;
    const slot = this.contentWidth / chart.points.length;
    const groupWidth = Math.min(48, slot * 0.7);
    const barWidth = groupWidth / chart.series.length;
    doc.moveTo(MARGIN.left, baseY).lineTo(MARGIN.left + this.contentWidth, baseY).lineWidth(0.6).strokeColor(COLOR.border).stroke();
    const showValues = chart.points.length * chart.series.length <= 36;
    chart.points.forEach((point, index) => {
      const groupX = MARGIN.left + index * slot + (slot - groupWidth) / 2;
      chart.series.forEach((series, seriesIndex) => {
        const value = point.values[series.key] ?? 0;
        const barHeight = (value / max) * (plotHeight - 14);
        const x = groupX + seriesIndex * barWidth;
        if (barHeight > 0) doc.rect(x, baseY - barHeight, Math.max(1, barWidth - 1.5), barHeight).fill(SERIES_COLORS[seriesIndex % SERIES_COLORS.length]);
        if (showValues && value > 0) {
          this.font(false, 6.5, COLOR.muted);
          doc.text(pdfSafe(formatValue(value, chart.format)), x - 6, baseY - barHeight - 9, { width: barWidth + 12, align: "center", lineBreak: false });
        }
      });
      this.font(false, 7, COLOR.muted);
      doc.text(pdfSafe(point.label), MARGIN.left + index * slot, baseY + 5, { width: slot, align: "center", lineBreak: false });
    });
    this.y = baseY + 26;
  }

  private legend(chart: ReportChart) {
    if (chart.series.length < 2) return;
    let x = MARGIN.left;
    chart.series.forEach((series, index) => {
      this.doc.rect(x, this.y + 1, 8, 8).fill(SERIES_COLORS[index % SERIES_COLORS.length]);
      this.font(false, 8, COLOR.text);
      const label = pdfSafe(series.label);
      this.doc.text(label, x + 12, this.y, { lineBreak: false });
      x += 12 + this.doc.widthOfString(label) + 16;
    });
    this.y += 16;
  }

  /**
   * Larguras: cada coluna recebe o mínimo para não partir datas nem palavras do
   * cabeçalho; o espaço restante é distribuído pelo peso do formato.
   */
  private columnWidths(columns: ReportColumn[], rows: Record<string, CellValue>[]) {
    const padding = 10;
    const sample = rows.slice(0, 300);
    const minimums = columns.map((column) => {
      this.font(true, 7.5);
      const headerWord = Math.max(...pdfSafe(column.label).split(/\s+/).map((word) => this.doc.widthOfString(word)));
      this.font(false, 8);
      // Palavra mais longa dos valores (com teto, para nomes muito longos quebrarem).
      const valueWord = Math.min(
        120,
        Math.max(0, ...sample.flatMap((row) => pdfSafe(formatValue(row[column.key], column.format)).split(/\s+/).map((word) => this.doc.widthOfString(word)))),
      );
      const longestWord = Math.max(headerWord, valueWord);
      const pattern = column.format === "date" ? "00/00/0000" : column.format === "datetime" ? "00/00/0000, 00:00" : "";
      return Math.max(longestWord, pattern ? this.doc.widthOfString(pattern) : 0) + padding + 2;
    });
    const minimumTotal = minimums.reduce((sum, value) => sum + value, 0);
    const weights = columns.map((column) => WIDTH_WEIGHT[column.format ?? "text"]);
    const weightTotal = weights.reduce((sum, value) => sum + value, 0);
    if (minimumTotal >= this.contentWidth) {
      return minimums.map((value) => (value / minimumTotal) * this.contentWidth);
    }
    const spare = this.contentWidth - minimumTotal;
    return minimums.map((value, index) => value + ((weights[index] ?? 1) / weightTotal) * spare);
  }

  private tableRow(cells: string[], widths: number[], columns: ReportColumn[], header: boolean, onBreak: () => void) {
    const padding = 5;
    const size = header ? 7.5 : 8;
    this.font(header, size, header ? COLOR.muted : COLOR.text);
    const widthAt = (index: number) => widths[index] ?? 40;
    const heights = cells.map((text, index) => this.doc.heightOfString(text, { width: widthAt(index) - padding * 2 }));
    const height = Math.max(...heights) + padding * 2;
    if (!header) this.ensure(height, onBreak);
    let x = MARGIN.left;
    cells.forEach((text, index) => {
      this.doc.rect(x, this.y, widthAt(index), height).lineWidth(0.5).fillAndStroke(header ? COLOR.headerFill : "#FFFFFF", COLOR.border);
      this.font(header, size, header ? COLOR.muted : COLOR.text);
      const numeric = ["number", "percent", "hours", "days"].includes(columns[index]?.format ?? "text");
      this.doc.text(text, x + padding, this.y + padding, { width: widthAt(index) - padding * 2, align: numeric ? "right" : "left" });
      x += widthAt(index);
    });
    this.y += height;
  }

  private table() {
    const { columns, rows } = this.executed.result;
    if (!columns.length) return;
    const widths = this.columnWidths(columns, rows);
    const headerCells = columns.map((column) => pdfSafe(column.label));
    const drawHeader = () => this.tableRow(headerCells, widths, columns, true, () => undefined);
    this.ensure(60);
    this.font(true, 10.5);
    this.doc.text("Dados", MARGIN.left, this.y);
    this.y += 16;
    if (!rows.length) {
      this.font(false, 9, COLOR.muted);
      this.doc.text("Nenhum registro para os filtros aplicados.", MARGIN.left, this.y);
      this.y += 16;
      return;
    }
    drawHeader();
    for (const row of rows.slice(0, EXPORT_ROW_LIMIT)) {
      const cells = columns.map((column) => pdfSafe(formatValue(row[column.key], column.format)));
      this.tableRow(cells, widths, columns, false, drawHeader);
    }
    if (rows.length > EXPORT_ROW_LIMIT) {
      this.y += 6;
      this.font(false, 8, COLOR.muted);
      this.doc.text(pdfSafe(`Exibidas as primeiras ${EXPORT_ROW_LIMIT} de ${rows.length} linhas. Refine os filtros para ver as demais.`), MARGIN.left, this.y, { width: this.contentWidth });
      this.y = this.doc.y;
    }
  }

  private notes() {
    const notes = this.executed.result.notes;
    if (!notes.length) return;
    this.y += 12;
    this.ensure(20 + notes.length * 12);
    this.font(true, 8.5, COLOR.muted);
    this.doc.text("Observações", MARGIN.left, this.y);
    this.font(false, 8, COLOR.muted);
    for (const note of notes) this.doc.text(pdfSafe(`• ${note}`), MARGIN.left, this.doc.y + 2, { width: this.contentWidth });
    this.y = this.doc.y;
  }

  private footers() {
    const range = this.doc.bufferedPageRange();
    for (let index = range.start; index < range.start + range.count; index += 1) {
      this.doc.switchToPage(index);
      const bottom = this.doc.page.margins.bottom;
      this.doc.page.margins.bottom = 0;
      this.font(false, 7.5, COLOR.faint);
      this.doc.text(pdfSafe(`${COMPANY_BRANDING.name} · ${this.executed.definition.title}`), MARGIN.left, this.height - 30, { width: this.contentWidth * 0.7, lineBreak: false });
      this.font(false, 8, COLOR.text);
      this.doc.text(`Página ${index + 1} de ${range.count}`, MARGIN.left, this.height - 30, { width: this.contentWidth, align: "right", lineBreak: false });
      this.doc.page.margins.bottom = bottom;
    }
  }

  render() {
    this.header();
    this.kpis(this.executed.result.kpis);
    this.chart(this.executed.result.chart);
    this.table();
    this.notes();
    this.footers();
  }
}

export async function renderReportPdf(executed: ExecutedReport, destination: Writable) {
  const landscape = executed.result.columns.length > 6;
  const doc = new PDFDocument({
    size: "A4",
    layout: landscape ? "landscape" : "portrait",
    margins: MARGIN,
    bufferPages: true,
    info: {
      Title: pdfSafe(executed.definition.title),
      Author: pdfSafe(COMPANY_BRANDING.name),
      Creator: "MEGA Platform",
    },
  });
  const finished = new Promise<void>((resolve, reject) => {
    destination.on("finish", resolve);
    destination.on("close", resolve);
    destination.on("error", reject);
  });
  doc.pipe(destination);
  new ReportPdf(doc, executed).render();
  doc.end();
  await finished;
}
