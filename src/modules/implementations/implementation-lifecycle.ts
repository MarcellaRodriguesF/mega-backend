import type { Prisma } from "../../generated/prisma/client.js";

import { ApiError } from "../../shared/http/api-error.js";

/**
 * Ciclo de vida da implantação (Entrega 4): regra ÚNICA sobre o que cada
 * estado permite. Os services consultam esta tabela em vez de repetir
 * verificações próprias.
 *
 * Estados (schema): WAITING_ASSIGNMENT → WAITING_RECEIPT → IN_PROGRESS →
 * COMPLETED | CANCELLED. COMPLETED e CANCELLED são terminais: não há
 * reabertura (depende de decisão de negócio).
 *
 * Política provisória para estados terminais (Q9 e Q10 pendentes): tudo o
 * que altera a operação ou o registro comercial fica bloqueado; consulta,
 * histórico e download continuam disponíveis. Anexar e reclassificar
 * documentos segue permitido (só acrescenta informação), mas remover
 * documento não.
 */
export type ImplementationOperation =
  | "EDIT_DATA"
  | "ASSIGN_RESPONSIBLE"
  | "REVISE_FORECAST"
  | "PLANNING"
  | "EXECUTION"
  | "DAILY_REPORT"
  | "DOCUMENT_UPLOAD"
  | "DOCUMENT_EDIT"
  | "DOCUMENT_DELETE"
  | "CANCEL"
  | "COMPLETE";

export const TERMINAL_STATUSES = ["COMPLETED", "CANCELLED"] as const;

export function isTerminalStatus(status: string | null | undefined) {
  return status === "COMPLETED" || status === "CANCELLED";
}

export function isAwaitingHandoffStatus(status: string | null | undefined) {
  return status === "WAITING_ASSIGNMENT" || status === "WAITING_RECEIPT";
}

export interface LifecycleBlock {
  code: string;
  message: string;
  httpStatus: number;
}

const OPERATION_LABEL: Record<ImplementationOperation, string> = {
  EDIT_DATA: "editar os dados",
  ASSIGN_RESPONSIBLE: "alterar o responsável",
  REVISE_FORECAST: "revisar a previsão",
  PLANNING: "alterar o planejamento (etapas, atividades, atribuições e dependências)",
  EXECUTION: "iniciar ou concluir atividades",
  DAILY_REPORT: "abrir, preencher ou retificar diários de obra",
  DOCUMENT_UPLOAD: "anexar documentos",
  DOCUMENT_EDIT: "alterar documentos",
  DOCUMENT_DELETE: "remover documentos",
  CANCEL: "cancelar",
  COMPLETE: "concluir",
};

const ALLOWED_WHEN_TERMINAL = new Set<ImplementationOperation>(["DOCUMENT_UPLOAD", "DOCUMENT_EDIT"]);

/** Motivo do bloqueio, ou null quando a operação é permitida no estado atual. */
export function implementationOperationBlock(
  status: string,
  operation: ImplementationOperation,
): LifecycleBlock | null {
  if (status === "COMPLETED") {
    if (operation === "COMPLETE") {
      return { code: "IMPLEMENTATION_ALREADY_COMPLETED", message: "A implantação já foi concluída.", httpStatus: 409 };
    }
    if (ALLOWED_WHEN_TERMINAL.has(operation)) return null;
    return {
      code: "IMPLEMENTATION_CLOSED",
      message: `A implantação está concluída: não é possível ${OPERATION_LABEL[operation]}.`,
      httpStatus: 409,
    };
  }
  if (status === "CANCELLED") {
    if (operation === "CANCEL") {
      return { code: "IMPLEMENTATION_ALREADY_CANCELLED", message: "A implantação já está cancelada.", httpStatus: 409 };
    }
    if (ALLOWED_WHEN_TERMINAL.has(operation)) return null;
    return {
      code: "IMPLEMENTATION_CLOSED",
      message: `A implantação foi cancelada: não é possível ${OPERATION_LABEL[operation]}.`,
      httpStatus: 409,
    };
  }
  if (isAwaitingHandoffStatus(status)) {
    if (operation === "PLANNING") {
      return {
        code: "IMPLEMENTATION_RECEIPT_REQUIRED",
        message: "O planejamento operacional só pode ser alterado após a confirmação de recebimento.",
        httpStatus: 409,
      };
    }
    if (operation === "EXECUTION" || operation === "DAILY_REPORT") {
      return {
        code: "IMPLEMENTATION_RECEIPT_REQUIRED",
        message: "A implantação precisa ser recebida antes da execução operacional.",
        httpStatus: 409,
      };
    }
    if (operation === "COMPLETE") {
      return {
        code: "IMPLEMENTATION_RECEIPT_REQUIRED",
        message: "A implantação ainda não foi recebida pelo responsável e não pode ser concluída.",
        httpStatus: 409,
      };
    }
  }
  return null;
}

export function assertImplementationOperation(status: string, operation: ImplementationOperation) {
  const block = implementationOperationBlock(status, operation);
  if (block) throw new ApiError(block.message, block.httpStatus, block.code);
}

/**
 * Lê o status travando a linha da implantação até o fim da transação
 * (SELECT ... FOR UPDATE). Conclusão, cancelamento e as mutações de
 * planejamento/execução usam este ponto, então uma não grava em cima da outra:
 * nada é criado ou iniciado numa implantação que está sendo encerrada.
 */
export async function lockImplementationStatus(tx: Prisma.TransactionClient, implementationId: string) {
  const rows = await tx.$queryRaw<{ status: string }[]>`
    SELECT status::text AS status FROM implementations WHERE id = ${implementationId}::uuid FOR UPDATE`;
  return rows[0]?.status ?? null;
}

export async function assertImplementationOperationLocked(
  tx: Prisma.TransactionClient,
  implementationId: string,
  operation: ImplementationOperation,
) {
  const status = await lockImplementationStatus(tx, implementationId);
  if (!status) throw new ApiError("Implantação não encontrada.", 404, "IMPLEMENTATION_NOT_FOUND");
  assertImplementationOperation(status, operation);
  return status;
}
