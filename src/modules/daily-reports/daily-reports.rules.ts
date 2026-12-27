/**
 * Diário de Obra (RDO) — regras puras, sem acesso a banco.
 *
 * O service, o presenter e o PDF usam estas funções, para que a tela nunca
 * ofereça uma ação que o backend recusa e o PDF mostre o mesmo cálculo da tela.
 *
 * Regras definidas pela solicitação do módulo (26/12/2026):
 * - fluxo Rascunho → Em preenchimento → Em análise → Aprovado | Reprovado;
 *   aprovado só muda por retificação (com justificativa e histórico);
 * - reprovação exige justificativa;
 * - evolução calculada pelas quantidades quando houver base; ajuste manual
 *   sobre o cálculo exige permissão própria.
 *
 * 🟡 EM VALIDAÇÃO (implementadas como proteção mínima, ver BUSINESS-RULES):
 * - um diário por obra e por dia;
 * - envio exige clima de manhã e tarde e ao menos uma atividade;
 * - evolução por lançamento (não acumulada entre dias).
 */

export const DAILY_REPORT_STATUSES = ["DRAFT", "IN_PROGRESS", "IN_REVIEW", "APPROVED", "REJECTED", "RECTIFIED"] as const;
export type DailyReportStatus = (typeof DAILY_REPORT_STATUSES)[number];

export const DAILY_REPORT_ACTIVITY_STATUSES = ["NOT_STARTED", "IN_PROGRESS", "COMPLETED", "SUSPENDED", "NOT_EXECUTED"] as const;
export type DailyReportActivityStatus = (typeof DAILY_REPORT_ACTIVITY_STATUSES)[number];

export const DAILY_REPORT_STATUS_LABEL: Record<DailyReportStatus, string> = {
  DRAFT: "Rascunho",
  IN_PROGRESS: "Em preenchimento",
  IN_REVIEW: "Em análise",
  APPROVED: "Aprovado",
  REJECTED: "Reprovado",
  RECTIFIED: "Retificado",
};

export const DAILY_REPORT_ACTIVITY_STATUS_LABEL: Record<DailyReportActivityStatus, string> = {
  NOT_STARTED: "Não iniciada",
  IN_PROGRESS: "Em andamento",
  COMPLETED: "Finalizada",
  SUSPENDED: "Suspensa",
  NOT_EXECUTED: "Não executada",
};

/** Estados em que o conteúdo pode ser alterado (inclui fotos). */
export const EDITABLE_STATUSES: readonly DailyReportStatus[] = ["DRAFT", "IN_PROGRESS", "REJECTED", "RECTIFIED"];

export function isEditableStatus(status: string): status is DailyReportStatus {
  return (EDITABLE_STATUSES as readonly string[]).includes(status);
}

/** Primeira gravação de conteúdo tira o diário do rascunho; reprovado/retificado mantêm o estado até o reenvio. */
export function statusAfterContentSave(status: DailyReportStatus): DailyReportStatus {
  return status === "DRAFT" ? "IN_PROGRESS" : status;
}

// ---------------------------------------------------------------------------
// Evolução
// ---------------------------------------------------------------------------

const round2 = (value: number) => Math.round(value * 100) / 100;
const clampPercent = (value: number) => Math.min(100, Math.max(0, round2(value)));

/**
 * Evolução derivada, ou null quando não há base de cálculo:
 * 1. quantidade orçada > 0 e realizada informada → realizada / orçada (limitada a 100%);
 * 2. sem base de quantidade: Finalizada = 100%, Não iniciada / Não executada = 0%;
 * 3. Em andamento / Suspensa sem quantidades → null (informada pelo usuário).
 *
 * O relatório de referência traz "Orçada 0 / Realizada 1 = 100% Finalizada":
 * orçada zero não serve de base, e a evolução vem do status (regra 2).
 */
export function computeProgress(input: {
  status: DailyReportActivityStatus;
  plannedQuantity: number | null;
  executedQuantity: number | null;
}): number | null {
  const { status, plannedQuantity, executedQuantity } = input;
  if (plannedQuantity !== null && plannedQuantity > 0 && executedQuantity !== null) {
    return clampPercent((executedQuantity / plannedQuantity) * 100);
  }
  if (status === "COMPLETED") return 100;
  if (status === "NOT_STARTED" || status === "NOT_EXECUTED") return 0;
  return null;
}

export type ProgressResolution =
  | { ok: true; progressPercent: number; progressManual: boolean }
  | { ok: false; code: "DAILY_REPORT_PROGRESS_OVERRIDE_FORBIDDEN"; message: string };

/**
 * Decide a evolução gravada. Ajuste manual sobre um valor calculável exige
 * DAILY_REPORTS_ADJUST_PROGRESS — exceto quando o valor manual já gravado é
 * mantido sem mudança (outro usuário salvando o diário não perde o ajuste).
 */
export function resolveProgress(input: {
  status: DailyReportActivityStatus;
  plannedQuantity: number | null;
  executedQuantity: number | null;
  requestedPercent: number | null | undefined;
  requestedManual: boolean | undefined;
  canOverride: boolean;
  existing?: { progressPercent: number; progressManual: boolean } | null;
}): ProgressResolution {
  const computed = computeProgress(input);
  const requested = input.requestedPercent === null || input.requestedPercent === undefined ? null : clampPercent(input.requestedPercent);

  if (computed === null) {
    return { ok: true, progressPercent: requested ?? 0, progressManual: false };
  }

  const wantsManual = Boolean(input.requestedManual) && requested !== null && requested !== computed;
  if (!wantsManual) return { ok: true, progressPercent: computed, progressManual: false };

  const keepsExisting = Boolean(input.existing?.progressManual) && input.existing?.progressPercent === requested;
  if (!input.canOverride && !keepsExisting) {
    return {
      ok: false,
      code: "DAILY_REPORT_PROGRESS_OVERRIDE_FORBIDDEN",
      message: "Você não tem permissão para ajustar manualmente uma evolução calculada pelas quantidades.",
    };
  }
  return { ok: true, progressPercent: requested, progressManual: true };
}

// ---------------------------------------------------------------------------
// Hierarquia de atividades (principal → subatividades, um nível)
// ---------------------------------------------------------------------------

export interface ActivityTreeItem {
  id: string;
  parentId: string | null;
}

export interface TreeIssue {
  index: number;
  message: string;
}

export function validateActivityTree(items: ActivityTreeItem[]): TreeIssue[] {
  const issues: TreeIssue[] = [];
  const byId = new Map<string, ActivityTreeItem>();
  items.forEach((item, index) => {
    if (byId.has(item.id)) issues.push({ index, message: "Identificador de atividade repetido." });
    byId.set(item.id, item);
  });
  items.forEach((item, index) => {
    if (!item.parentId) return;
    if (item.parentId === item.id) {
      issues.push({ index, message: "Uma atividade não pode ser subatividade de si mesma." });
      return;
    }
    const parent = byId.get(item.parentId);
    if (!parent) issues.push({ index, message: "A atividade principal informada não está no diário." });
    else if (parent.parentId) issues.push({ index, message: "Subatividades aceitam um único nível (1, 1.1, 1.2...)." });
  });
  return issues;
}

/** Numeração exibida (1, 1.1, 1.2, 2...) na ordem recebida, como no relatório de referência. */
export function numberActivities<T extends ActivityTreeItem>(items: T[]): (T & { code: string })[] {
  const result: (T & { code: string })[] = [];
  items
    .filter((item) => !item.parentId)
    .forEach((root, rootIndex) => {
      const rootCode = String(rootIndex + 1);
      result.push({ ...root, code: rootCode });
      items
        .filter((item) => item.parentId === root.id)
        .forEach((child, childIndex) => result.push({ ...child, code: `${rootCode}.${childIndex + 1}` }));
    });
  return result;
}

// ---------------------------------------------------------------------------
// Ações permitidas (backend decide; frontend só exibe)
// ---------------------------------------------------------------------------

export type ActionDenialCode = "FORBIDDEN" | "DAILY_REPORT_INVALID_STATUS" | "DAILY_REPORT_DELETED" | string;

export interface ActionState {
  allowed: boolean;
  reason: string | null;
  /** FORBIDDEN (403) para permissão; demais códigos são conflitos de estado (409). */
  code: ActionDenialCode | null;
}

export interface DailyReportActionContext {
  status: DailyReportStatus;
  deleted: boolean;
  everSubmitted: boolean;
  isCreator: boolean;
  /** Bloqueio do ciclo de vida da obra para DAILY_REPORT (null = permitido). */
  implementationBlock: { code: string; message: string } | null;
  permissions: {
    edit: boolean;
    approve: boolean;
    rectify: boolean;
    manage: boolean;
    adjustProgress: boolean;
  };
}

export type DailyReportAction = "edit" | "submit" | "approve" | "reject" | "rectify" | "delete" | "addPhoto" | "adjustProgress";

const allow: ActionState = { allowed: true, reason: null, code: null };
const forbidden = (reason: string): ActionState => ({ allowed: false, reason, code: "FORBIDDEN" });
const conflict = (reason: string, code: string = "DAILY_REPORT_INVALID_STATUS"): ActionState => ({ allowed: false, reason, code });

export function dailyReportActions(ctx: DailyReportActionContext): Record<DailyReportAction, ActionState> {
  if (ctx.deleted) {
    const removed = conflict("O diário foi excluído.", "DAILY_REPORT_DELETED");
    return { edit: removed, submit: removed, approve: removed, reject: removed, rectify: removed, delete: removed, addPhoto: removed, adjustProgress: removed };
  }
  const editable = isEditableStatus(ctx.status);
  const statusLabel = DAILY_REPORT_STATUS_LABEL[ctx.status];
  const block = ctx.implementationBlock ? conflict(ctx.implementationBlock.message, ctx.implementationBlock.code) : null;

  const editState = !ctx.permissions.edit
    ? forbidden("Você não tem permissão para preencher diários.")
    : !editable
      ? conflict(`Diário ${statusLabel.toLowerCase()}: o conteúdo não pode ser alterado.`)
      : (block ?? allow);

  const reviewState = !ctx.permissions.approve
    ? forbidden("Você não tem permissão para aprovar diários.")
    : ctx.status !== "IN_REVIEW"
      ? conflict("Somente diários em análise podem ser aprovados ou reprovados.")
      : allow;

  const rectifyState = !ctx.permissions.rectify
    ? forbidden("Você não tem permissão para retificar diários.")
    : ctx.status !== "APPROVED"
      ? conflict("Somente diários aprovados podem ser retificados.")
      : (block ?? allow);

  const deleteState = !(ctx.permissions.manage || (ctx.permissions.edit && ctx.isCreator))
    ? forbidden("Somente quem abriu o diário ou a gestão do módulo pode excluí-lo.")
    : ctx.everSubmitted || !(ctx.status === "DRAFT" || ctx.status === "IN_PROGRESS")
      ? conflict("Somente diários nunca enviados para análise podem ser excluídos.")
      : allow;

  return {
    edit: editState,
    submit: editState,
    approve: reviewState,
    reject: reviewState,
    rectify: rectifyState,
    delete: deleteState,
    addPhoto: editState,
    adjustProgress: !editState.allowed ? editState : ctx.permissions.adjustProgress ? allow : forbidden("Ajuste manual da evolução exige permissão específica."),
  };
}

/** Pendências que impedem o envio para análise. */
export function submitIssues(report: {
  morningConditionId: string | null;
  afternoonConditionId: string | null;
  activityCount: number;
}): string[] {
  const issues: string[] = [];
  if (!report.morningConditionId) issues.push("Informe a condição climática da manhã.");
  if (!report.afternoonConditionId) issues.push("Informe a condição climática da tarde.");
  if (report.activityCount === 0) issues.push("Registre ao menos uma atividade executada.");
  return issues;
}

// ---------------------------------------------------------------------------
// Fotografias agrupadas por local / atividade (tela e PDF)
// ---------------------------------------------------------------------------

export interface PhotoGroupInput {
  id: string;
  dailyReportActivityId: string | null;
  locationLabel: string | null;
  sortOrder: number;
  createdAt: Date;
}

export interface ActivityGroupInput {
  id: string;
  parentId: string | null;
  name: string;
}

export interface PhotoGroup<P> {
  key: string;
  title: string;
  photos: P[];
}

const GENERAL_GROUP = "Registros fotográficos";

/**
 * Agrupa as fotos como no relatório de referência: um bloco por local de
 * execução. A foto vinculada a uma atividade entra no bloco da atividade
 * principal dela; sem vínculo, no bloco do local informado; sem nenhum dos
 * dois, em "Registros fotográficos". Blocos de atividade seguem a ordem do
 * diário; os de local, a ordem alfabética; o geral vem por último.
 */
export function groupPhotos<P extends PhotoGroupInput>(activities: ActivityGroupInput[], photos: P[]): PhotoGroup<P>[] {
  const byId = new Map(activities.map((activity) => [activity.id, activity]));
  const rootOf = (id: string) => {
    const activity = byId.get(id);
    if (!activity) return null;
    return activity.parentId ? (byId.get(activity.parentId) ?? activity) : activity;
  };
  const activityGroups = new Map<string, PhotoGroup<P>>();
  const locationGroups = new Map<string, PhotoGroup<P>>();
  const general: PhotoGroup<P> = { key: "general", title: GENERAL_GROUP, photos: [] };

  const ordered = [...photos].sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
  for (const photo of ordered) {
    const root = photo.dailyReportActivityId ? rootOf(photo.dailyReportActivityId) : null;
    if (root) {
      const group = activityGroups.get(root.id) ?? { key: `activity:${root.id}`, title: root.name, photos: [] };
      group.photos.push(photo);
      activityGroups.set(root.id, group);
      continue;
    }
    const label = photo.locationLabel?.trim();
    if (label) {
      const key = label.toLocaleUpperCase("pt-BR");
      const group = locationGroups.get(key) ?? { key: `location:${key}`, title: label, photos: [] };
      group.photos.push(photo);
      locationGroups.set(key, group);
      continue;
    }
    general.photos.push(photo);
  }

  const activityOrder = activities.filter((activity) => !activity.parentId).map((activity) => activity.id);
  const result: PhotoGroup<P>[] = [];
  for (const id of activityOrder) {
    const group = activityGroups.get(id);
    if (group) result.push(group);
  }
  result.push(...[...locationGroups.values()].sort((a, b) => a.title.localeCompare(b.title, "pt-BR")));
  if (general.photos.length) result.push(general);
  return result;
}

// ---------------------------------------------------------------------------
// Datas (dias corridos em America/Sao_Paulo; datas DATE trafegam em UTC)
// ---------------------------------------------------------------------------

const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const WEEKDAYS = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];

/** "05 agosto 2026" e "quarta-feira" para uma data DATE (meia-noite UTC). */
export function describeReportDate(date: Date) {
  const day = String(date.getUTCDate()).padStart(2, "0");
  return {
    long: `${day} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`,
    weekday: WEEKDAYS[date.getUTCDay()] ?? "",
    short: `${day}/${String(date.getUTCMonth() + 1).padStart(2, "0")}/${date.getUTCFullYear()}`,
  };
}

/** Data de hoje em São Paulo no formato AAAA-MM-DD. */
export function operationalTodayIso(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** Diário não pode ser aberto para data futura (o registro é do que aconteceu). */
export function isFutureReportDate(isoDate: string, now = new Date()) {
  return isoDate > operationalTodayIso(now);
}
