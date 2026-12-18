import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { readAutomationConfig } from "./automations/automation-config.js";
import { planNotifications, type NotificationDraft } from "./notification-dispatcher.js";
import { activityNotifications, implementationNotifications } from "./notification-messages.js";
import { repairMojibake } from "./notification-text.js";

const draft = (userId: string | null, type = "X", entityId = "e1"): NotificationDraft => ({
  userId,
  type,
  title: "t",
  message: "m",
  entityType: "ACTIVITY",
  entityId,
});

describe("planejamento das notificações de um evento", () => {
  it("não notifica o autor, ignora destinatário vazio e remove repetidos", () => {
    const planned = planNotifications(
      [draft("autor"), draft(null), draft(undefined as never), draft("a"), draft("a"), draft("a", "Y"), draft("b")],
      "autor",
    );
    assert.deepEqual(planned.map((item) => `${item.userId}:${item.type}`), ["a:X", "a:Y", "b:X"]);
  });

  it("processo automático (sem autor) notifica todos os destinatários", () => {
    assert.equal(planNotifications([draft("a"), draft("b")], null).length, 2);
  });

  it("entidade aponta para o registro navegável", () => {
    const assigned = activityNotifications.assigned("u", { id: "act-1", name: "Instalar" }, "EXECUTOR", "Impl");
    assert.deepEqual([assigned.entityType, assigned.entityId], ["ACTIVITY", "act-1"]);
    const cancelled = implementationNotifications.cancelled("u", { id: "imp-1", name: "Impl" }, "Cliente desistiu");
    assert.deepEqual([cancelled.entityType, cancelled.entityId], ["IMPLEMENTATION", "imp-1"]);
    assert.match(cancelled.message, /Motivo: Cliente desistiu/);
  });
});

describe("reparo de textos com problema de codificação", () => {
  const broken = (text: string) => Buffer.from(text, "utf8").toString("latin1");

  it("recupera texto UTF-8 lido como Latin-1", () => {
    assert.equal(repairMojibake(broken("Implantação atribuída a você")), "Implantação atribuída a você");
  });

  it("recupera aspas e travessão vindos de Windows-1252", () => {
    assert.equal(repairMojibake("Atividade atribuÃ­da"), "Atividade atribuída");
    assert.equal(repairMojibake("Prazo â€” revisado"), "Prazo — revisado");
  });

  it("não altera texto correto", () => {
    for (const text of ["Ação concluída", "Previsão revisada — “Fibra”", "Sem acentos"]) {
      assert.equal(repairMojibake(text), text);
    }
  });
});

describe("configuração das notificações automáticas", () => {
  it("todas desligadas por padrão", () => {
    const config = readAutomationConfig({});
    for (const rule of Object.values(config)) {
      assert.equal(rule.enabled, false);
      assert.match(rule.disabledReason ?? "", /não configurada/);
    }
  });

  it("liga só com limite e destinatários; repetição é opcional", () => {
    const config = readAutomationConfig({
      NOTIFY_ACTIVITY_DUE_SOON_DAYS: "2",
      NOTIFY_ACTIVITY_OVERDUE_RECIPIENTS: "executor, supervisor",
      NOTIFY_ACTIVITY_OVERDUE_REPEAT_DAYS: "3",
    });
    assert.equal(config.ACTIVITY_DUE_SOON.enabled, false, "sem destinatários continua desligada");
    assert.equal(config.ACTIVITY_OVERDUE.enabled, true);
    assert.deepEqual(config.ACTIVITY_OVERDUE.recipients, ["EXECUTOR", "SUPERVISOR"]);
    assert.equal(config.ACTIVITY_OVERDUE.repeatDays, 3);
    assert.equal(readAutomationConfig({ NOTIFY_RECEIPT_PENDING_RECIPIENTS: "ASSIGNER" }).RECEIPT_PENDING.enabled, false, "sem dias continua desligada");
  });

  it("recusa valores inválidos", () => {
    assert.throws(() => readAutomationConfig({ NOTIFY_ACTIVITY_DUE_SOON_DAYS: "-1" }));
    assert.throws(() => readAutomationConfig({ NOTIFY_IMPLEMENTATION_OVERDUE_RECIPIENTS: "EXECUTOR" }), /Valores aceitos/);
    assert.throws(() => readAutomationConfig({ NOTIFY_RECEIPT_PENDING_DAYS: "0" }));
  });
});
