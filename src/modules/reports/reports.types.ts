import type { AnalyticsFilters, Period } from "../analytics/analytics.scope.js";

/**
 * Estrutura única de um relatório: a mesma resposta alimenta a tela, o PDF e o
 * Excel. Os valores já vêm formatáveis (números crus + formato da coluna) e os
 * status já vêm com o rótulo em português usado na interface.
 */
export type ValueFormat = "text" | "number" | "percent" | "date" | "datetime" | "hours" | "days";

export type ReportCategory = "implementations" | "activities" | "tickets" | "daily-reports" | "units";

export type FilterKey = "period" | "company" | "implementation" | "responsible" | "status" | "view";

export type CellValue = string | number | null | undefined;

export interface ReportColumn {
  key: string;
  label: string;
  format?: ValueFormat;
  /** Coluna opcional do relatório personalizável (marcada por padrão). */
  optional?: boolean;
  /** Link interno da linha (ex.: /implementations/:id), a partir de outra chave da linha. */
  linkKey?: string;
}

export interface ReportKpi {
  label: string;
  value: number | null;
  format: ValueFormat;
  hint?: string;
  /** Comparação com o período anterior de mesma duração. */
  previous?: number | null;
}

export interface ReportChartSeries {
  key: string;
  label: string;
}

export interface ReportChart {
  /** bar: barras horizontais por categoria; column: colunas por período (série temporal). */
  type: "bar" | "column";
  title: string;
  format: ValueFormat;
  series: ReportChartSeries[];
  points: { label: string; values: Record<string, number> }[];
}

export interface ReportResult {
  kpis: ReportKpi[];
  chart: ReportChart | null;
  columns: ReportColumn[];
  rows: Record<string, CellValue>[];
  notes: string[];
}

export interface ReportFilters extends AnalyticsFilters {
  status?: string;
  /** Colunas escolhidas (relatório personalizável). */
  columns?: string[];
}

export interface ReportContext {
  filters: ReportFilters;
  actorId: string;
  today: Date;
  /** Período efetivo (null quando o relatório não usa período ou nenhum foi informado). */
  period: Period | null;
}

export interface ReportDefinition {
  key: string;
  category: ReportCategory;
  title: string;
  description: string;
  /** Permissões dos módulos de origem, todas exigidas (além de REPORTS_ACCESS). */
  permissions: string[];
  filters: FilterKey[];
  /**
   * none: retrato atual, sem período; optional: filtra só se informado;
   * default: sem datas, usa os últimos `defaultDays` dias.
   */
  periodMode: "none" | "optional" | "default";
  defaultDays?: number;
  /** Explica o que o período filtra (ex.: "data de abertura"). */
  periodField?: string;
  statusOptions?: { value: string; label: string }[];
  customizable?: boolean;
  run(context: ReportContext): Promise<ReportResult>;
}

export const IMPLEMENTATION_STATUS_LABEL: Record<string, string> = {
  WAITING_ASSIGNMENT: "Aguardando responsável",
  WAITING_RECEIPT: "Aguardando recebimento",
  IN_PROGRESS: "Em andamento",
  COMPLETED: "Concluída",
  CANCELLED: "Cancelada",
};

export const DEADLINE_LABEL: Record<string, string> = {
  OVERDUE: "Atrasada",
  ON_TIME: "No prazo",
  NO_FORECAST: "Sem previsão",
  AWAITING_HANDOFF: "Em passagem",
  COMPLETED: "Concluída",
  CANCELLED: "Cancelada",
};

export const WORK_STATUS_LABEL: Record<string, string> = {
  NOT_STARTED: "Não iniciada",
  IN_PROGRESS: "Em andamento",
  COMPLETED: "Concluída",
};

export const ACTIVITY_DEADLINE_LABEL: Record<string, string> = {
  COMPLETED: "Concluída",
  OVERDUE: "Atrasada",
  DUE_TODAY: "Vence hoje",
  ON_TIME: "No prazo",
  NO_DATES: "Sem datas planejadas",
  AWAITING_HANDOFF: "Implantação em passagem",
  IMPLEMENTATION_CLOSED: "Implantação encerrada",
};

export const TICKET_STATUS_LABEL: Record<string, string> = {
  OPEN: "Aberto",
  IN_PROGRESS: "Em andamento",
  CLOSED: "Concluído",
};

export const DAILY_REPORT_STATUS_LABEL: Record<string, string> = {
  DRAFT: "Rascunho",
  IN_PROGRESS: "Em preenchimento",
  IN_REVIEW: "Em análise",
  APPROVED: "Aprovado",
  REJECTED: "Reprovado",
  RECTIFIED: "Retificado",
};

export const DAILY_REPORT_ACTIVITY_STATUS_LABEL: Record<string, string> = {
  NOT_STARTED: "Não iniciada",
  IN_PROGRESS: "Em andamento",
  COMPLETED: "Finalizada",
  SUSPENDED: "Suspensa",
  NOT_EXECUTED: "Não executada",
};

export const options = (labels: Record<string, string>) =>
  Object.entries(labels).map(([value, label]) => ({ value, label }));
