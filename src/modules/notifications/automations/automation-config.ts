/**
 * Parâmetros das notificações automáticas (Entrega 5).
 *
 * TODAS as regras começam DESLIGADAS: antecedência, frequência e
 * destinatários dependem de decisão da MEGA (ver BUSINESS-RULES). Uma regra só
 * liga quando o limite exigido E os destinatários estiverem configurados.
 *
 * Variáveis (vazias = regra desligada):
 * - NOTIFY_ACTIVITY_DUE_SOON_DAYS          dias de antecedência (inteiro ≥ 0)
 * - NOTIFY_ACTIVITY_DUE_SOON_RECIPIENTS    EXECUTOR,SUPERVISOR,RESPONSIBLE
 * - NOTIFY_ACTIVITY_OVERDUE_RECIPIENTS     EXECUTOR,SUPERVISOR,RESPONSIBLE
 * - NOTIFY_IMPLEMENTATION_OVERDUE_RECIPIENTS  RESPONSIBLE,ASSIGNER
 * - NOTIFY_RECEIPT_PENDING_DAYS            dias aguardando recebimento (inteiro ≥ 1)
 * - NOTIFY_RECEIPT_PENDING_RECIPIENTS      RESPONSIBLE,ASSIGNER
 * - NOTIFY_<REGRA>_REPEAT_DAYS             opcional; vazio = avisa uma vez por condição
 *   (<REGRA> = ACTIVITY_DUE_SOON, ACTIVITY_OVERDUE, IMPLEMENTATION_OVERDUE, RECEIPT_PENDING)
 *
 * RESPONSIBLE = responsável geral da implantação; ASSIGNER = quem o atribuiu.
 */

export const RECIPIENT_ROLES = ["EXECUTOR", "SUPERVISOR", "RESPONSIBLE", "ASSIGNER"] as const;
export type RecipientRole = (typeof RECIPIENT_ROLES)[number];

export type RuleKey = "ACTIVITY_DUE_SOON" | "ACTIVITY_OVERDUE" | "IMPLEMENTATION_OVERDUE" | "RECEIPT_PENDING";

export interface RuleConfig {
  enabled: boolean;
  /** Motivo de estar desligada (para o relatório do worker). */
  disabledReason: string | null;
  days: number | null;
  recipients: RecipientRole[];
  repeatDays: number | null;
}

export type AutomationConfig = Record<RuleKey, RuleConfig>;

type Env = Record<string, string | undefined>;

const ALLOWED_RECIPIENTS: Record<RuleKey, readonly RecipientRole[]> = {
  ACTIVITY_DUE_SOON: ["EXECUTOR", "SUPERVISOR", "RESPONSIBLE"],
  ACTIVITY_OVERDUE: ["EXECUTOR", "SUPERVISOR", "RESPONSIBLE"],
  IMPLEMENTATION_OVERDUE: ["RESPONSIBLE", "ASSIGNER"],
  RECEIPT_PENDING: ["RESPONSIBLE", "ASSIGNER"],
};

const ENV_PREFIX: Record<RuleKey, string> = {
  ACTIVITY_DUE_SOON: "NOTIFY_ACTIVITY_DUE_SOON",
  ACTIVITY_OVERDUE: "NOTIFY_ACTIVITY_OVERDUE",
  IMPLEMENTATION_OVERDUE: "NOTIFY_IMPLEMENTATION_OVERDUE",
  RECEIPT_PENDING: "NOTIFY_RECEIPT_PENDING",
};

/** Regras que exigem um limite em dias além dos destinatários. */
const NEEDS_DAYS: Record<RuleKey, { min: number } | null> = {
  ACTIVITY_DUE_SOON: { min: 0 },
  ACTIVITY_OVERDUE: null,
  IMPLEMENTATION_OVERDUE: null,
  RECEIPT_PENDING: { min: 1 },
};

function readInt(env: Env, name: string, min: number) {
  const raw = env[name]?.trim();
  if (!raw) return null;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min) {
    throw new Error(`Variável de ambiente inválida: ${name}. Use um inteiro maior ou igual a ${min}.`);
  }
  return value;
}

function readRecipients(env: Env, name: string, allowed: readonly RecipientRole[]) {
  const raw = env[name]?.trim();
  if (!raw) return [];
  const values = raw.split(",").map((item) => item.trim().toUpperCase()).filter(Boolean);
  for (const value of values) {
    if (!allowed.includes(value as RecipientRole)) {
      throw new Error(`Variável de ambiente inválida: ${name}. Valores aceitos: ${allowed.join(", ")}.`);
    }
  }
  return [...new Set(values)] as RecipientRole[];
}

export function readAutomationConfig(env: Env = process.env): AutomationConfig {
  const config = {} as AutomationConfig;
  for (const rule of Object.keys(ENV_PREFIX) as RuleKey[]) {
    const prefix = ENV_PREFIX[rule];
    const needsDays = NEEDS_DAYS[rule];
    const days = needsDays ? readInt(env, `${prefix}_DAYS`, needsDays.min) : null;
    const recipients = readRecipients(env, `${prefix}_RECIPIENTS`, ALLOWED_RECIPIENTS[rule]);
    const repeatDays = readInt(env, `${prefix}_REPEAT_DAYS`, 1);
    const missing = [
      ...(needsDays && days === null ? [`${prefix}_DAYS`] : []),
      ...(recipients.length === 0 ? [`${prefix}_RECIPIENTS`] : []),
    ];
    config[rule] = {
      enabled: missing.length === 0,
      disabledReason: missing.length ? `não configurada (${missing.join(", ")})` : null,
      days,
      recipients,
      repeatDays,
    };
  }
  return config;
}
