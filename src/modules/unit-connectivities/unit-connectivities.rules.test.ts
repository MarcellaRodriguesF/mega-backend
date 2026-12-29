import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ApiError } from "../../shared/http/api-error.js";
import { assertMonitoringTarget, monitoringTargetIp } from "./unit-connectivities.rules.js";

describe("alvo do monitoramento", () => {
  it("usa o IP público e, na falta dele, o IP WAN; só aceita IPs válidos", () => {
    assert.equal(monitoringTargetIp({ publicIp: "203.0.113.10", wanIp: "198.51.100.1" }), "203.0.113.10");
    assert.equal(monitoringTargetIp({ publicIp: null, wanIp: " 198.51.100.1 " }), "198.51.100.1");
    assert.equal(monitoringTargetIp({ publicIp: "2001:db8::1" }), "2001:db8::1");
    assert.equal(monitoringTargetIp({ publicIp: "exemplo.com.br", wanIp: "; rm -rf /" }), null);
    assert.equal(monitoringTargetIp({ publicIp: "999.1.1.1" }), null);
  });
});

describe("habilitar monitoramento", () => {
  const refused = (fn: () => void) =>
    assert.throws(fn, (error) => error instanceof ApiError && error.statusCode === 422 && error.code === "MONITORING_REQUIRES_IP");

  it("recusa ligar sem IP válido", () => {
    refused(() => assertMonitoringTarget({ publicIp: null, monitoringEnabled: true }, { monitoringEnabled: true }));
    refused(() => assertMonitoringTarget({ publicIp: "nome-de-host", monitoringEnabled: true }, { monitoringEnabled: true }));
  });

  it("recusa apagar o IP de uma conectividade monitorada", () => {
    refused(() => assertMonitoringTarget({ publicIp: null, monitoringEnabled: true }, { publicIp: null }));
  });

  it("aceita ligar com IP, desligar sem IP e editar registros antigos sem tocar no monitoramento", () => {
    assert.doesNotThrow(() => assertMonitoringTarget({ publicIp: "203.0.113.10", monitoringEnabled: true }, { monitoringEnabled: true }));
    assert.doesNotThrow(() => assertMonitoringTarget({ publicIp: null, monitoringEnabled: false }, { monitoringEnabled: false }));
    assert.doesNotThrow(() => assertMonitoringTarget({ publicIp: null, monitoringEnabled: true }, {}));
  });
});
