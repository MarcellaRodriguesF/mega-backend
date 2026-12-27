import PDFDocument from "pdfkit";
import type { Writable } from "node:stream";

import { COMPANY_BRANDING, formatCnpj, resolveLogoPath } from "./daily-reports.branding.js";
import { reportClientName, reportWorkLabel, type DailyReportContent } from "./daily-reports.presenter.js";

/**
 * PDF do Diário de Obra, no modelo do "Relatório Diário de Obras" da MEGA:
 * capa → uma seção por dia (identificação, clima, mão de obra, atividades,
 * observações e fotos agrupadas por local) → página de assinaturas.
 *
 * Regras de diagramação: nenhuma linha de tabela é partida entre páginas (a
 * linha que não cabe abre uma página nova e o cabeçalho da seção é repetido);
 * imagens usam `fit` (proporção preservada, sem distorção); páginas numeradas
 * a partir da primeira página após a capa.
 */

export interface PdfInput {
  title: string;
  clientName: string | null;
  period: { from: string; to: string };
  reports: DailyReportContent[];
  generatedAt?: Date;
}

export type PhotoLoader = (photoId: string) => Promise<Buffer | null>;

const PAGE = { width: 595.28, height: 841.89 };
const MARGIN = { left: 36, right: 36, top: 40, bottom: 48 };
const CONTENT_WIDTH = PAGE.width - MARGIN.left - MARGIN.right;
const BOTTOM_LIMIT = PAGE.height - MARGIN.bottom;

const COLOR = {
  text: "#1F2937",
  muted: "#6B7280",
  faint: "#9CA3AF",
  border: "#E5E7EB",
  headerFill: "#F3F4F6",
  cardBorder: "#EEF0F3",
  brand: "#046939",
};

const PILL: Record<string, { bg: string; border: string; text: string }> = {
  blue: { bg: "#EFF6FF", border: "#BFDBFE", text: "#2563EB" },
  green: { bg: "#F0FDF4", border: "#BBF7D0", text: "#16A34A" },
  red: { bg: "#FEF2F2", border: "#FECACA", text: "#DC2626" },
  amber: { bg: "#FFFBEB", border: "#FDE68A", text: "#B45309" },
  purple: { bg: "#F5F3FF", border: "#DDD6FE", text: "#7C3AED" },
  gray: { bg: "#F9FAFB", border: "#E5E7EB", text: "#4B5563" },
};

const REPORT_STATUS_COLOR: Record<string, keyof typeof PILL> = {
  DRAFT: "gray",
  IN_PROGRESS: "amber",
  IN_REVIEW: "blue",
  APPROVED: "green",
  REJECTED: "red",
  RECTIFIED: "purple",
};

const ACTIVITY_STATUS_COLOR: Record<string, keyof typeof PILL> = {
  NOT_STARTED: "gray",
  IN_PROGRESS: "amber",
  COMPLETED: "green",
  SUSPENDED: "purple",
  NOT_EXECUTED: "red",
};

// Fontes padrão do PDF usam WinAnsi: caracteres fora dela viram equivalentes sem acento ou somem.
const WIN_ANSI_EXTRA = new Set("€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ");
export function pdfSafe(value: string | null | undefined) {
  if (!value) return "";
  let result = "";
  for (const char of value.replace(/\r\n?/g, "\n")) {
    const code = char.codePointAt(0) ?? 0;
    if (char === "\n" || char === "\t" || (code >= 0x20 && code <= 0xff && !(code >= 0x7f && code < 0xa0)) || WIN_ANSI_EXTRA.has(char)) {
      result += char;
      continue;
    }
    const base = char.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    if (base && [...base].every((c) => (c.codePointAt(0) ?? 0) <= 0xff)) result += base;
  }
  return result.replace(/ {2,}/g, " ");
}

const shortDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

function formatNumber(value: number) {
  return new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 3 }).format(value);
}

function formatPercent(value: number) {
  return `${new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 }).format(value)}%`;
}

function formatTime(iso: string | null) {
  if (!iso) return "";
  return new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }).format(new Date(iso));
}

type Doc = InstanceType<typeof PDFDocument>;

interface Cell {
  text?: string;
  sub?: string;
  width: number;
  align?: "left" | "center" | "right";
  bold?: boolean;
  fill?: string;
  pill?: { label: string; color: keyof typeof PILL };
  icon?: "sun" | "rain";
  indent?: number;
  size?: number;
}

class Renderer {
  constructor(
    private readonly doc: Doc,
    private readonly input: PdfInput,
    private readonly loadPhoto: PhotoLoader,
  ) {}

  private y = MARGIN.top;

  // ---------------------------------------------------------------------
  // Primitivas
  // ---------------------------------------------------------------------

  private newPage() {
    this.doc.addPage();
    this.y = MARGIN.top;
  }

  private ensureSpace(height: number, onBreak?: () => void) {
    if (this.y + height <= BOTTOM_LIMIT) return false;
    this.newPage();
    onBreak?.();
    return true;
  }

  private font(bold: boolean, size: number, color = COLOR.text) {
    this.doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(size).fillColor(color);
  }

  private cellHeight(cell: Cell, padding: number) {
    const inner = cell.width - padding * 2 - (cell.indent ?? 0);
    let height = 0;
    if (cell.pill) height = 16;
    if (cell.text) {
      this.font(Boolean(cell.bold), cell.size ?? 9.5);
      height = Math.max(height, this.doc.heightOfString(pdfSafe(cell.text), { width: inner }));
    }
    if (cell.sub) {
      this.font(false, 7.5);
      height += 2 + this.doc.heightOfString(pdfSafe(cell.sub), { width: inner });
    }
    return height;
  }

  private drawPill(label: string, color: keyof typeof PILL, centerX: number, centerY: number) {
    const palette = PILL[color] ?? PILL.gray!;
    const text = pdfSafe(label);
    this.font(false, 8, palette.text);
    const width = this.doc.widthOfString(text) + 14;
    const x = centerX - width / 2;
    this.doc.roundedRect(x, centerY - 8, width, 16, 4).lineWidth(0.6).fillAndStroke(palette.bg, palette.border);
    this.font(false, 8, palette.text);
    this.doc.text(text, x, centerY - 3.6, { width, align: "center", lineBreak: false });
  }

  private drawWeatherIcon(kind: "sun" | "rain", x: number, y: number) {
    const doc = this.doc;
    if (kind === "sun") {
      doc.save().circle(x, y, 3.6).fill("#FACC15");
      doc.lineWidth(0.9).strokeColor("#FACC15");
      for (let i = 0; i < 8; i += 1) {
        const angle = (Math.PI / 4) * i;
        doc.moveTo(x + Math.cos(angle) * 5, y + Math.sin(angle) * 5).lineTo(x + Math.cos(angle) * 7, y + Math.sin(angle) * 7).stroke();
      }
      doc.restore();
      return;
    }
    doc.save().circle(x - 2.5, y, 3).circle(x + 1.5, y - 1.5, 3.6).circle(x + 4.5, y + 0.5, 2.6).fill("#94A3B8");
    doc.lineWidth(0.9).strokeColor("#3B82F6");
    for (const dx of [-2, 1.5, 5]) doc.moveTo(x + dx, y + 5).lineTo(x + dx - 1, y + 8).stroke();
    doc.restore();
  }

  /** Desenha uma linha de tabela. Retorna a altura usada. Nunca parte a linha entre páginas. */
  private row(cells: Cell[], options: { header?: boolean; minHeight?: number; padding?: number; onBreak?: () => void } = {}) {
    const padding = options.padding ?? 8;
    const contentHeight = Math.max(...cells.map((cell) => this.cellHeight(cell, padding)));
    const height = Math.max(options.minHeight ?? 0, contentHeight + padding * 2);
    this.ensureSpace(height, options.onBreak);

    let x = MARGIN.left;
    for (const cell of cells) {
      const fill = cell.fill ?? (options.header ? COLOR.headerFill : "#FFFFFF");
      this.doc.rect(x, this.y, cell.width, height).lineWidth(0.6).fillAndStroke(fill, COLOR.border);
      const innerX = x + padding + (cell.indent ?? 0);
      const innerWidth = cell.width - padding * 2 - (cell.indent ?? 0);
      if (cell.pill) {
        this.drawPill(cell.pill.label, cell.pill.color, x + cell.width / 2, this.y + height / 2);
      } else if (cell.text !== undefined) {
        const own = this.cellHeight(cell, padding);
        const top = cell.sub ? this.y + padding : this.y + (height - own) / 2;
        this.font(Boolean(cell.bold), cell.size ?? 9.5);
        const text = pdfSafe(cell.text);
        if (cell.icon) {
          const textWidth = this.doc.widthOfString(text);
          const startX = x + (cell.width - textWidth - 16) / 2;
          this.doc.text(text, startX, top, { lineBreak: false });
          this.drawWeatherIcon(cell.icon, startX + textWidth + 10, top + 4.5);
        } else {
          this.doc.text(text, innerX, top, { width: innerWidth, align: cell.align ?? "left" });
        }
        if (cell.sub) {
          this.font(false, 7.5, COLOR.muted);
          this.doc.text(pdfSafe(cell.sub), innerX, this.doc.y + 2, { width: innerWidth, align: cell.align ?? "left" });
        }
      }
      x += cell.width;
    }
    this.y += height;
    return height;
  }

  private widths(...fractions: number[]) {
    const values = fractions.map((fraction) => Math.round(CONTENT_WIDTH * fraction * 100) / 100);
    const diff = CONTENT_WIDTH - values.reduce((sum, value) => sum + value, 0);
    values[values.length - 1] = (values[values.length - 1] ?? 0) + diff;
    return values;
  }

  private gap(size = 10) {
    this.y += size;
  }

  // ---------------------------------------------------------------------
  // Capa
  // ---------------------------------------------------------------------

  private cover() {
    const doc = this.doc;
    // Formas geométricas claras à direita, como na identidade do relatório de referência.
    doc.save();
    const shade = "#F4F4F5";
    const shade2 = "#EDEEF0";
    doc.rect(500, 0, 95.28, 70).fill(shade);
    doc.circle(560, 140, 55).fill(shade);
    doc.rect(470, 200, 125.28, 90).fill(shade2);
    doc.rect(540, 300, 55.28, 120).fill(shade);
    doc.circle(530, 470, 70).fill(shade2);
    doc.rect(560, 560, 35.28, 140).fill(shade);
    doc.circle(600, 760, 80).fill(shade2);
    doc.restore();

    const logo = resolveLogoPath();
    if (logo) {
      doc.image(logo, MARGIN.left + 16, 52, { fit: [170, 70] });
    } else {
      this.font(true, 28, COLOR.brand);
      doc.text("MEGA", MARGIN.left + 16, 60);
    }

    const left = MARGIN.left + 16;
    const singular = this.input.reports.length === 1;
    this.font(false, 38, COLOR.text);
    doc.text("Relatório", left, 330, { lineBreak: false });
    doc.text(singular ? "Diário de Obra" : "Diários de Obra", left, 378, { lineBreak: false });
    doc.moveTo(left, 444).lineTo(left + 200, 444).lineWidth(1.6).strokeColor("#D1D5DB").stroke();

    this.font(true, 13.5, COLOR.text);
    doc.text(pdfSafe(this.input.title.toLocaleUpperCase("pt-BR")), left, 470, { width: 400, lineGap: 3 });
    if (this.input.clientName) {
      this.font(false, 9.5, COLOR.muted);
      doc.text(pdfSafe(`Cliente: ${this.input.clientName}`), left, doc.y + 10, { width: 400 });
    }

    const { from, to } = this.input.period;
    const periodText = from === to ? shortDate(from) : `${shortDate(from)} a ${shortDate(to)}`;
    doc.roundedRect(MARGIN.left + 16, 712, CONTENT_WIDTH - 32, 34, 6).fill("#E5E7EB");
    this.font(false, 11, COLOR.text);
    doc.text(`Período do relatório: ${periodText}`, MARGIN.left + 16, 724, { width: CONTENT_WIDTH - 32, align: "center", lineBreak: false });

    this.font(false, 8, COLOR.muted);
    const lines = [COMPANY_BRANDING.name, COMPANY_BRANDING.address, `CNPJ: ${formatCnpj(COMPANY_BRANDING.cnpj)}`];
    let y = 758;
    for (const line of lines) {
      doc.text(pdfSafe(line), MARGIN.left, y, { width: CONTENT_WIDTH, align: "center", lineBreak: false });
      y += 11;
    }
  }

  // ---------------------------------------------------------------------
  // Página do dia
  // ---------------------------------------------------------------------

  private reportTitle(report: DailyReportContent, continued = false) {
    this.font(true, 16, COLOR.text);
    const title = `Relatório Nº ${report.number} - ${report.reportDateLong} (${report.weekday})${continued ? " — continuação" : ""}`;
    this.doc.text(pdfSafe(title), MARGIN.left, this.y, { width: CONTENT_WIDTH });
    this.y = this.doc.y + 8;
    this.doc.moveTo(MARGIN.left, this.y).lineTo(MARGIN.left + CONTENT_WIDTH, this.y).lineWidth(0.6).strokeColor(COLOR.border).stroke();
    this.y += 16;
  }

  private async report(report: DailyReportContent) {
    this.newPage();
    this.reportTitle(report);
    const repeatTitle = () => this.reportTitle(report, true);

    // Identificação.
    const [w1, w2] = this.widths(0.6, 0.4) as [number, number];
    this.row([{ text: "Obra", width: w1, bold: false }, { text: "Cliente", width: w2 }], { header: true, onBreak: repeatTitle });
    this.row([{ text: reportWorkLabel(report) ?? "-", width: w1 }, { text: reportClientName(report) ?? "-", width: w2 }], { onBreak: repeatTitle });

    const [c1, c2, c3] = this.widths(0.42, 0.3, 0.28) as [number, number, number];
    this.row(
      [{ text: "Criado por", width: c1 }, { text: "Aprovado por", width: c2 }, { text: "Status", width: c3, align: "center" }],
      { header: true, onBreak: repeatTitle },
    );
    const statusLabel = report.status === "APPROVED" && report.revision > 0 ? `${report.statusLabel} (retificação ${report.revision})` : report.statusLabel;
    this.row(
      [
        { text: report.createdBy.name, width: c1 },
        { text: report.approvedBy?.name ?? "-", width: c2 },
        { width: c3, pill: { label: statusLabel, color: REPORT_STATUS_COLOR[report.status] ?? "gray" } },
      ],
      { minHeight: 32, onBreak: repeatTitle },
    );

    // Condições climáticas.
    const weatherHeader = () => this.row([{ text: "Condições Climáticas", width: CONTENT_WIDTH }], { header: true });
    this.row([{ text: "Condições Climáticas", width: CONTENT_WIDTH }], { header: true, onBreak: repeatTitle });
    const [h1, h2] = this.widths(0.5, 0.5) as [number, number];
    const period = (label: string, value: DailyReportContent["weather"]["morning"], width: number): Cell =>
      value
        ? { text: `${label} (${value.name})`, width, align: "center", icon: value.workable ? "sun" : "rain" }
        : { text: `${label} (não informado)`, width, align: "center" };
    this.row([period("Manhã", report.weather.morning, h1), period("Tarde", report.weather.afternoon, h2)], {
      onBreak: () => {
        repeatTitle();
        weatherHeader();
      },
    });
    if (report.weather.notes) {
      this.row([{ text: `Observações: ${report.weather.notes}`, width: CONTENT_WIDTH, size: 8.5 }], { onBreak: repeatTitle });
    }

    // Mão de obra.
    const [l1, l2] = this.widths(0.45, 0.55) as [number, number];
    const laborHeader = () => this.row([{ text: "Mão de Obra", width: l1 }, { text: "Profissional/Fornecedor", width: l2 }], { header: true });
    this.row([{ text: "Mão de Obra", width: l1 }, { text: "Profissional/Fornecedor", width: l2 }], { header: true, onBreak: repeatTitle });
    if (!report.labor.length) {
      this.row([{ text: "Nenhum profissional registrado.", width: CONTENT_WIDTH, size: 8.5 }], { onBreak: repeatTitle });
    }
    for (const item of report.labor) {
      const who = [item.professionalName, item.companyName].filter(Boolean).join(" — ") || "-";
      this.row(
        [
          { text: `${item.quantity} ${item.role.toLocaleUpperCase("pt-BR")}`, width: l1 },
          { text: who.toLocaleUpperCase("pt-BR"), width: l2, sub: item.notes ?? undefined },
        ],
        { onBreak: () => { repeatTitle(); laborHeader(); } },
      );
    }

    // Atividades.
    const [a1, a2, a3, a4] = this.widths(0.5, 0.16, 0.2, 0.14) as [number, number, number, number];
    const activityHeaderCells = (): Cell[] => [
      { text: "Atividade", width: a1 },
      { text: "Status", width: a2, align: "center" },
      { text: "Orçada / Realizada", width: a3, align: "center" },
      { text: "Evolução", width: a4, align: "center" },
    ];
    this.row(activityHeaderCells(), { header: true, onBreak: repeatTitle });
    if (!report.activities.length) {
      this.row([{ text: "Nenhuma atividade registrada.", width: CONTENT_WIDTH, size: 8.5 }], { onBreak: repeatTitle });
    }
    for (const activity of report.activities) {
      const quantities =
        activity.plannedQuantity === null && activity.executedQuantity === null
          ? "-"
          : `${formatNumber(activity.plannedQuantity ?? 0)} / ${formatNumber(activity.executedQuantity ?? 0)}${activity.unit ? ` ${activity.unit}` : ""}`;
      const sub = [activity.description?.toLocaleUpperCase("pt-BR"), activity.notes ? `Obs.: ${activity.notes}` : null].filter(Boolean).join("\n");
      this.row(
        [
          { text: `${activity.code} ${activity.name.toLocaleUpperCase("pt-BR")}`, sub: sub || undefined, width: a1, indent: activity.parentId ? 10 : 0 },
          { width: a2, pill: { label: activity.statusLabel, color: ACTIVITY_STATUS_COLOR[activity.status] ?? "gray" } },
          { text: quantities, width: a3, align: "center" },
          { text: formatPercent(activity.progressPercent), width: a4, align: "center" },
        ],
        { minHeight: 34, onBreak: () => { repeatTitle(); this.row(activityHeaderCells(), { header: true }); } },
      );
    }

    // Observações gerais.
    if (report.notes) {
      this.row([{ text: "Observações", width: CONTENT_WIDTH }], { header: true, onBreak: repeatTitle });
      this.row([{ text: report.notes, width: CONTENT_WIDTH, size: 9 }], { onBreak: repeatTitle });
    }

    await this.photos(report, repeatTitle);
  }

  // ---------------------------------------------------------------------
  // Fotografias agrupadas por local / atividade
  // ---------------------------------------------------------------------

  private async photos(report: DailyReportContent, repeatTitle: () => void) {
    const byId = new Map(report.photos.map((photo) => [photo.id, photo]));
    const cellGap = 10;
    const boxPadding = 8;
    const cellWidth = (CONTENT_WIDTH - boxPadding * 2 - cellGap) / 2;
    const imageHeight = 165;

    for (const group of report.photoGroups) {
      const photos = group.photoIds.map((id) => byId.get(id)).filter((photo): photo is NonNullable<typeof photo> => Boolean(photo));
      if (!photos.length) continue;
      const groupHeader = (continued = false) =>
        this.row([{ text: `${group.title.toLocaleUpperCase("pt-BR")}${continued ? " (continuação)" : ""}`, width: CONTENT_WIDTH, bold: true, size: 8.5 }], { header: true, padding: 7 });

      // Cabeçalho do grupo só começa se couber junto com a primeira linha de fotos.
      this.ensureSpace(30 + imageHeight + 50, repeatTitle);
      groupHeader();

      for (let index = 0; index < photos.length; index += 2) {
        const pair = photos.slice(index, index + 2);
        this.font(false, 7.5);
        const captionHeight = Math.max(
          ...pair.map((photo) => {
            const text = pdfSafe([photo.caption, formatTime(photo.takenAt)].filter(Boolean).join(" · "));
            return text ? Math.min(this.doc.heightOfString(text, { width: cellWidth - 12 }), 30) + 4 : 0;
          }),
        );
        const rowHeight = boxPadding + imageHeight + captionHeight + boxPadding + 12;
        // Linha que não cabe abre página nova com o título do dia e o cabeçalho do grupo.
        this.ensureSpace(rowHeight, () => { repeatTitle(); groupHeader(true); });
        // Moldura da linha.
        this.doc.rect(MARGIN.left, this.y, CONTENT_WIDTH, rowHeight).lineWidth(0.6).fillAndStroke("#FFFFFF", COLOR.border);
        let x = MARGIN.left + boxPadding;
        for (const photo of pair) {
          const top = this.y + boxPadding;
          this.doc.rect(x, top, cellWidth, imageHeight + captionHeight + 12).lineWidth(0.5).stroke(COLOR.cardBorder);
          const buffer = await this.loadPhoto(photo.id);
          let drawn = false;
          if (buffer) {
            try {
              this.doc.image(buffer, x + 6, top + 6, { fit: [cellWidth - 12, imageHeight], align: "center", valign: "center" });
              drawn = true;
            } catch {
              drawn = false;
            }
          }
          if (!drawn) {
            this.doc.rect(x + 6, top + 6, cellWidth - 12, imageHeight).fill("#F9FAFB");
            this.font(false, 8, COLOR.faint);
            this.doc.text("Imagem indisponível", x + 6, top + imageHeight / 2, { width: cellWidth - 12, align: "center" });
          }
          const caption = pdfSafe([photo.caption, formatTime(photo.takenAt)].filter(Boolean).join(" · "));
          if (caption) {
            this.font(false, 7.5, COLOR.muted);
            this.doc.text(caption, x + 6, top + imageHeight + 10, { width: cellWidth - 12, align: "center", height: 30, ellipsis: true });
          }
          x += cellWidth + cellGap;
        }
        this.y += rowHeight;
      }
      this.gap(6);
    }
  }

  // ---------------------------------------------------------------------
  // Assinaturas e numeração
  // ---------------------------------------------------------------------

  private signatures() {
    this.newPage();
    this.font(true, 16, COLOR.text);
    this.doc.text("Assinatura", MARGIN.left, this.y);
    this.y = this.doc.y + 8;
    this.doc.moveTo(MARGIN.left, this.y).lineTo(MARGIN.left + CONTENT_WIDTH, this.y).lineWidth(0.6).strokeColor(COLOR.border).stroke();
    this.y += 16;
    const [s1, s2] = this.widths(0.62, 0.38) as [number, number];
    this.row([{ text: "Responsável", width: s1, align: "center" }, { text: "Assinatura", width: s2, align: "center" }], { header: true });
    this.row([{ text: COMPANY_BRANDING.name, width: s1 }, { text: "", width: s2 }], { minHeight: 44 });
    this.row([{ text: "CLIENTE", width: s1 }, { text: "", width: s2 }], { minHeight: 44 });
  }

  private pageNumbers() {
    const range = this.doc.bufferedPageRange();
    const generatedAt = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }).format(this.input.generatedAt ?? new Date());
    for (let index = range.start + 1; index < range.start + range.count; index += 1) {
      this.doc.switchToPage(index);
      // Sem margem inferior temporariamente: texto no rodapé não deve criar página nova.
      const bottom = this.doc.page.margins.bottom;
      this.doc.page.margins.bottom = 0;
      this.font(false, 7.5, COLOR.faint);
      this.doc.text(pdfSafe(`${COMPANY_BRANDING.name} · Gerado em ${generatedAt}`), MARGIN.left, PAGE.height - 30, { width: CONTENT_WIDTH / 2, lineBreak: false });
      this.font(false, 8.5, COLOR.text);
      // Numeração absoluta, como no relatório de referência (a capa conta como página 1, sem número).
      this.doc.text(String(index + 1), MARGIN.left, PAGE.height - 30, { width: CONTENT_WIDTH, align: "right", lineBreak: false });
      this.doc.page.margins.bottom = bottom;
    }
  }

  async render() {
    this.cover();
    for (const report of this.input.reports) await this.report(report);
    this.signatures();
    this.pageNumbers();
  }
}

/** Gera o PDF diretamente no destino (resposta HTTP ou arquivo). */
export async function renderDailyReportsPdf(input: PdfInput, destination: Writable, loadPhoto: PhotoLoader) {
  const doc = new PDFDocument({
    size: "A4",
    margins: { top: MARGIN.top, bottom: MARGIN.bottom, left: MARGIN.left, right: MARGIN.right },
    bufferPages: true,
    info: {
      Title: pdfSafe(`Relatório Diário de Obra — ${input.title}`),
      Author: pdfSafe(COMPANY_BRANDING.name),
      Subject: pdfSafe(input.clientName ? `Cliente: ${input.clientName}` : "Diário de Obra"),
      Creator: "MEGA Platform",
    },
  });
  const finished = new Promise<void>((resolve, reject) => {
    destination.on("finish", resolve);
    destination.on("close", resolve);
    destination.on("error", reject);
  });
  doc.pipe(destination);
  await new Renderer(doc, input, loadPhoto).render();
  doc.end();
  await finished;
}
