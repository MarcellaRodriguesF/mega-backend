import { isIP } from "node:net";

import { ApiError } from "../../shared/http/api-error.js";

/**
 * Endereço que o monitoramento (PING) verifica: o IP público e, na falta
 * dele, o IP WAN. Só endereços IPv4/IPv6 válidos (net.isIP); nomes de host
 * e textos livres são ignorados, para que o worker nunca execute um alvo
 * arbitrário.
 */
export function monitoringTargetIp(connectivity: { publicIp?: string | null; wanIp?: string | null }) {
  for (const candidate of [connectivity.publicIp, connectivity.wanIp]) {
    const value = candidate?.trim();
    if (value && isIP(value) !== 0) return value;
  }
  return null;
}

/**
 * Habilitar o monitoramento exige um IP válido para verificar. A regra só é
 * aplicada quando a requisição liga o monitoramento ou altera o IP de uma
 * conectividade monitorada (registros antigos continuam editáveis).
 */
export function assertMonitoringTarget(
  next: { publicIp?: string | null; wanIp?: string | null; monitoringEnabled: boolean },
  request: { monitoringEnabled?: boolean; publicIp?: string | null },
) {
  const touchesMonitoring = request.monitoringEnabled === true || (next.monitoringEnabled && request.publicIp !== undefined);
  if (!touchesMonitoring || !next.monitoringEnabled || monitoringTargetIp(next)) return;
  throw new ApiError(
    "Informe um IP público válido para habilitar o monitoramento.",
    422,
    "MONITORING_REQUIRES_IP",
    [{ field: "monitoringEnabled", message: "O monitoramento precisa de um IP público (ou WAN) válido." }],
  );
}
