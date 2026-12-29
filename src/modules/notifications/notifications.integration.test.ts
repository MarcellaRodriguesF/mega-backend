// Banco descartável obrigatório: redireciona DATABASE_URL para TEST_DATABASE_URL.
import "../../test/integration-database.js";
import "../../test/fixed-clock.js";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import pg from "pg";

import { prisma } from "../../database/prisma.js";
import { ApiError } from "../../shared/http/api-error.js";
import { ActivitiesService } from "../activities/activities.service.js";
import { ScheduleImportService } from "../activities/schedule-import.service.js";
import { operationalToday } from "../implementations/implementation-deadline.js";
import { ImplementationsService } from "../implementations/implementations.service.js";
import { implementationDashboardQuerySchema } from "../implementations/implementations.schemas.js";
import { TicketsService } from "../tickets/tickets.service.js";
import { createTicketSchema, ticketStatusSchema, updateTicketSchema } from "../tickets/tickets.schemas.js";
import { readAutomationConfig } from "./automations/automation-config.js";
import { AUTOMATION_RULES, WORKER_LOCK_KEY, runNotificationAutomations, type AutomationRule } from "./automations/automation-runner.js";
import { NotificationsService } from "./notifications.service.js";

/** Entrega 5 — notificações de eventos, central, worker e indicadores (mega_test). */

const suffix = `e5-${Date.now()}`;
const implementations = new ImplementationsService();
const activities = new ActivitiesService();
const scheduleImport = new ScheduleImportService();
const tickets = new TicketsService();
const notifications = new NotificationsService();
const today = operationalToday();
const shift = (days: number) => new Date(today.getTime() + days * 86_400_000);

type Actor = { id: string; accessProfileId: string };
const users = {} as Record<string, Actor & { email: string }>;
const created = {
  users: [] as string[],
  profiles: [] as string[],
  implementations: [] as string[],
  activities: [] as string[],
  companies: [] as string[],
  providers: [] as string[],
  reasons: [] as string[],
};

const IMPL = ["IMPLEMENTATIONS_ACCESS"];
const ACT = ["ACTIVITIES_ACCESS"];

async function makeUser(key: string, codes: string[], status = "ACTIVE") {
  const permissions = await prisma.permission.findMany({ where: { code: { in: codes } } });
  assert.equal(permissions.length, new Set(codes).size);
  const profile = await prisma.accessProfile.create({
    data: { name: `${key} ${suffix}`, profilePermissions: { create: permissions.map((item) => ({ permissionId: item.id })) } },
  });
  created.profiles.push(profile.id);
  const email = `${key.toLowerCase()}.${suffix}@mega.local`;
  const user = await prisma.user.create({ data: { email, name: key, passwordHash: "x", accessProfileId: profile.id, status } });
  created.users.push(user.id);
  users[key] = { id: user.id, accessProfileId: profile.id, email };
}

const inbox = (key: string, type?: string) =>
  prisma.notification.findMany({ where: { userId: users[key]!.id, ...(type ? { type } : {}) }, orderBy: { createdAt: "asc" } });

let order = 0;
async function makeActivity(implementationId: string | null, name: string, data: { plannedEndAt?: Date } = {}) {
  const activity = await prisma.activity.create({
    data: { name: `${name} ${suffix}`, implementationId, order: order++, plannedStartAt: data.plannedEndAt ?? null, plannedEndAt: data.plannedEndAt ?? null, plannedDurationDays: data.plannedEndAt ? 1 : null },
  });
  created.activities.push(activity.id);
  return activity.id;
}

async function makeImplementation(name: string, status: "WAITING_ASSIGNMENT" | "IN_PROGRESS" = "IN_PROGRESS") {
  const implementation = await prisma.implementation.create({ data: { name: `${name} ${suffix}`, status, receivedAt: status === "IN_PROGRESS" ? new Date() : null } });
  created.implementations.push(implementation.id);
  return implementation.id;
}

before(async () => {
  await makeUser("Comercial", [...IMPL, "IMPLEMENTATIONS_ASSIGN_RESPONSIBLE", "IMPLEMENTATIONS_CANCEL", "IMPLEMENTATIONS_COMPLETE", "OCCURRENCES_ACCESS"]);
  await makeUser("Resp1", [...IMPL, "IMPLEMENTATIONS_RECEIVE", ...ACT]);
  await makeUser("Resp2", [...IMPL, "IMPLEMENTATIONS_RECEIVE", ...ACT]);
  await makeUser("Exec", [...ACT, "ACTIVITIES_EXECUTE", ...IMPL, "OCCURRENCES_ACCESS"]);
  await makeUser("Sup", [...ACT, "ACTIVITIES_COMPLETE", ...IMPL, "OCCURRENCES_ACCESS"]);
  await makeUser("Gestor", [...ACT, "ACTIVITIES_MANAGE", "ACTIVITIES_ASSIGN", "ACTIVITIES_PLAN", ...IMPL]);
  await makeUser("SemAcesso", ["DASHBOARD_ACCESS"]);
  await makeUser("Inativo", [...ACT, ...IMPL]);
});

after(async () => {
  try {
    const activityFilter = { OR: [{ id: { in: created.activities } }, { implementationId: { in: created.implementations } }] };
    await prisma.activityDependency.deleteMany({ where: { OR: [{ predecessor: activityFilter }, { successor: activityFilter }] } });
    await prisma.activity.deleteMany({ where: activityFilter });
    await prisma.implementation.deleteMany({ where: { id: { in: created.implementations } } });
    await prisma.ticketEvent.deleteMany({ where: { ticket: { providerId: { in: created.providers } } } });
    await prisma.ticket.deleteMany({ where: { providerId: { in: created.providers } } });
    await prisma.ticketReason.deleteMany({ where: { id: { in: created.reasons } } });
    await prisma.provider.deleteMany({ where: { id: { in: created.providers } } });
    await prisma.company.deleteMany({ where: { id: { in: created.companies } } });
    await prisma.notification.deleteMany({ where: { userId: { in: created.users } } });
    await prisma.user.deleteMany({ where: { id: { in: created.users } } });
    await prisma.profilePermission.deleteMany({ where: { accessProfileId: { in: created.profiles } } });
    await prisma.accessProfile.deleteMany({ where: { id: { in: created.profiles } } });
  } finally {
    await prisma.$disconnect();
  }
});

describe("notificações de implantação", () => {
  let implementationId = "";

  before(async () => {
    implementationId = await makeImplementation("Fluxo", "WAITING_ASSIGNMENT");
  });

  it("atribuição notifica o novo responsável, nunca o autor", async () => {
    await implementations.assignResponsible(implementationId, users.Resp1!.id, users.Comercial!.id);
    const [notification] = await inbox("Resp1", "IMPLEMENTATION_ASSIGNED");
    assert.ok(notification);
    assert.deepEqual([notification.entityType, notification.entityId], ["IMPLEMENTATION", implementationId]);
    assert.equal((await inbox("Comercial")).length, 0);
  });

  it("reatribuição notifica o novo e o anterior", async () => {
    await implementations.assignResponsible(implementationId, users.Resp2!.id, users.Comercial!.id);
    assert.equal((await inbox("Resp2", "IMPLEMENTATION_ASSIGNED")).length, 1);
    const [unassigned] = await inbox("Resp1", "IMPLEMENTATION_UNASSIGNED");
    assert.match(unassigned?.message ?? "", /Resp2/);
  });

  it("recebimento notifica quem atribuiu", async () => {
    await implementations.confirmReceipt(implementationId, users.Resp2!.id, false);
    const [received] = await inbox("Comercial", "IMPLEMENTATION_RECEIVED");
    assert.ok(received);
    assert.equal((await inbox("Resp2", "IMPLEMENTATION_RECEIVED")).length, 0);
  });

  it("revisão da previsão notifica responsável e quem atribuiu (exceto o autor); falha não notifica", async () => {
    await implementations.updateCurrentForecast(implementationId, users.Resp2!.id, "2031-01-10", "Atraso do provedor");
    const [forecast] = await inbox("Comercial", "IMPLEMENTATION_FORECAST_UPDATED");
    assert.match(forecast?.message ?? "", /Atraso do provedor/);
    assert.equal((await inbox("Resp2", "IMPLEMENTATION_FORECAST_UPDATED")).length, 0);
    await assert.rejects(() => implementations.updateCurrentForecast(implementationId, users.Comercial!.id, "2031-01-10", "x"));
    assert.equal((await inbox("Resp2", "IMPLEMENTATION_FORECAST_UPDATED")).length, 0, "operação recusada não notifica");
  });

  it("cancelamento notifica envolvidos ativos com acesso, sem duplicar ao repetir", async () => {
    const activityId = await makeActivity(implementationId, "Vistoria");
    await activities.assign(users.Gestor!, activityId, { userId: users.Exec!.id, role: "EXECUTOR" });
    await activities.assign(users.Gestor!, activityId, { userId: users.Inativo!.id, role: "SUPERVISOR" });
    await prisma.user.update({ where: { id: users.Inativo!.id }, data: { status: "INACTIVE" } });
    await implementations.cancel(implementationId, users.Comercial!.id, { reason: "Cliente desistiu" });
    assert.equal((await inbox("Resp2", "IMPLEMENTATION_CANCELLED")).length, 1);
    assert.equal((await inbox("Exec", "IMPLEMENTATION_CANCELLED")).length, 1);
    assert.equal((await inbox("Inativo", "IMPLEMENTATION_CANCELLED")).length, 0, "usuário inativo não recebe");
    assert.equal((await inbox("Comercial", "IMPLEMENTATION_CANCELLED")).length, 0, "autor não recebe");
    await assert.rejects(() => implementations.cancel(implementationId, users.Comercial!.id));
    assert.equal((await inbox("Exec", "IMPLEMENTATION_CANCELLED")).length, 1, "sem duplicidade");
  });

  it("conclusão notifica os envolvidos", async () => {
    const id = await makeImplementation("Conclusão");
    await prisma.implementation.update({ where: { id }, data: { responsibleUserId: users.Resp1!.id, responsibleAssignedById: users.Comercial!.id } });
    const activityId = await makeActivity(id, "Teste final");
    await activities.assign(users.Gestor!, activityId, { userId: users.Sup!.id, role: "SUPERVISOR" });
    await activities.complete(users.Gestor!, activityId);
    await implementations.complete(id, users.Comercial!.id);
    assert.equal((await inbox("Resp1", "IMPLEMENTATION_COMPLETED")).length, 1);
    assert.equal((await inbox("Sup", "IMPLEMENTATION_COMPLETED")).length, 1);
  });
});

describe("notificações de atividade", () => {
  let implementationId = "";
  let first = "";
  let second = "";

  before(async () => {
    implementationId = await makeImplementation("Atividades");
    first = await makeActivity(implementationId, "Projeto");
    second = await makeActivity(implementationId, "Instalação");
  });

  it("atribuição avisa executor e supervisor e aponta para a atividade; sem acesso ao módulo não recebe", async () => {
    await activities.assign(users.Gestor!, first, { userId: users.Exec!.id, role: "EXECUTOR" });
    await activities.assign(users.Gestor!, first, { userId: users.Sup!.id, role: "SUPERVISOR" });
    await activities.assign(users.Gestor!, second, { userId: users.Exec!.id, role: "EXECUTOR" });
    await activities.assign(users.Gestor!, second, { userId: users.SemAcesso!.id, role: "SUPERVISOR" });
    const assigned = await prisma.notification.findMany({ where: { type: "ACTIVITY_ASSIGNED", entityId: first } });
    assert.deepEqual(assigned.map((item) => item.entityType), ["ACTIVITY", "ACTIVITY"]);
    assert.equal((await inbox("SemAcesso")).length, 0);
  });

  it("dependência pendente avisa o executor da sucessora", async () => {
    await activities.addDependency(users.Gestor!, second, first);
    const blocked = await prisma.notification.findMany({ where: { type: "ACTIVITY_BLOCKED", entityId: second } });
    assert.deepEqual(blocked.map((item) => item.userId), [users.Exec!.id]);
  });

  it("início avisa o supervisor; conclusão avisa os papéis e libera a sucessora", async () => {
    await activities.start(users.Exec!, first);
    assert.equal((await prisma.notification.count({ where: { type: "ACTIVITY_STARTED", entityId: first, userId: users.Sup!.id } })), 1);
    assert.equal((await prisma.notification.count({ where: { type: "ACTIVITY_STARTED", entityId: first, userId: users.Exec!.id } })), 0, "autor não");
    await activities.complete(users.Sup!, first);
    assert.equal(await prisma.notification.count({ where: { type: "ACTIVITY_COMPLETED", entityId: first, userId: users.Exec!.id } }), 1);
    assert.equal(await prisma.notification.count({ where: { type: "ACTIVITY_COMPLETED", entityId: first, userId: users.Sup!.id } }), 0);
    assert.equal(await prisma.notification.count({ where: { type: "ACTIVITY_UNBLOCKED", entityId: second, userId: users.Exec!.id } }), 1);
  });

  it("remover atribuição avisa o usuário removido", async () => {
    const assignment = await prisma.activityAssignment.findFirstOrThrow({ where: { activityId: second, userId: users.Exec!.id } });
    await activities.removeAssignment(users.Gestor!, second, assignment.id);
    assert.equal(await prisma.notification.count({ where: { type: "ACTIVITY_UNASSIGNED", entityId: second, userId: users.Exec!.id } }), 1);
  });

  it("importação de cronograma notifica com a mesma entidade da atribuição manual (ACTIVITY)", async () => {
    const target = await makeImplementation("Importação");
    await scheduleImport.import(users.Gestor!.id, target, {
      rows: [{ key: "a", name: `Importada ${suffix}`, description: null, startAt: "2031-02-01", endAt: "2031-02-03", predecessors: [], executorEmails: [users.Exec!.email] }],
    });
    const activity = await prisma.activity.findFirstOrThrow({ where: { implementationId: target } });
    created.activities.push(activity.id);
    const notification = await prisma.notification.findFirstOrThrow({ where: { userId: users.Exec!.id, entityId: activity.id } });
    assert.deepEqual([notification.type, notification.entityType], ["ACTIVITY_ASSIGNED", "ACTIVITY"]);
  });
});

describe("notificações de chamados", () => {
  it("atribuição, reatribuição e mudança de status", async () => {
    const company = await prisma.company.create({ data: { tradeName: `Cliente ${suffix}` } });
    const provider = await prisma.provider.create({ data: { name: `Provedor ${suffix}` } });
    const reason = await prisma.ticketReason.create({ data: { name: `Motivo ${suffix}` } });
    created.companies.push(company.id);
    created.providers.push(provider.id);
    created.reasons.push(reason.id);
    const ticket = await tickets.create(
      createTicketSchema.parse({ name: `Chamado ${suffix}`, companyId: company.id, providerId: provider.id, reasonId: reason.id, assignedToId: users.Exec!.id }),
      users.Comercial!.id,
    );
    const [assigned] = await inbox("Exec", "TICKET_ASSIGNED");
    assert.deepEqual([assigned?.entityType, assigned?.entityId], ["TICKET", ticket.id]);
    await tickets.update(ticket.id, updateTicketSchema.parse({ assignedToId: users.Sup!.id }), users.Comercial!.id);
    assert.equal((await inbox("Sup", "TICKET_ASSIGNED")).length, 1);
    assert.equal((await inbox("Exec", "TICKET_UNASSIGNED")).length, 1);
    await tickets.changeStatus(ticket.id, ticketStatusSchema.parse({ status: "IN_PROGRESS" }), users.Sup!.id);
    assert.equal((await inbox("Comercial", "TICKET_STATUS_CHANGED")).length, 1, "quem abriu é avisado");
    assert.equal((await inbox("Sup", "TICKET_STATUS_CHANGED")).length, 0, "autor não");
  });
});

describe("central de notificações", () => {
  it("pagina sem repetir, filtra lidas/não lidas e conta não lidas", async () => {
    const id = users.Exec!.id;
    const total = await prisma.notification.count({ where: { userId: id } });
    assert.ok(total >= 5);
    const seen: string[] = [];
    for (let page = 1; page <= Math.ceil(total / 2); page += 1) {
      const result = await notifications.list(id, { page, pageSize: 2, status: "all" });
      assert.equal(result.total, total);
      seen.push(...result.items.map((item) => item.id));
    }
    assert.equal(new Set(seen).size, total);

    const [firstItem] = (await notifications.list(id, { page: 1, pageSize: 1, status: "unread" })).items;
    const before = await notifications.unreadCount(id);
    const marked = await notifications.markRead(firstItem!.id, id);
    assert.equal(marked?.read, true);
    assert.equal(await notifications.unreadCount(id), before - 1);
    assert.equal((await notifications.list(id, { page: 1, pageSize: 100, status: "read" })).items[0]?.id, firstItem!.id);
    await assert.rejects(() => notifications.markRead(firstItem!.id, users.Sup!.id), (error: unknown) => error instanceof ApiError && error.statusCode === 404, "outro usuário não acessa");
    const all = await notifications.markAllRead(id);
    assert.equal(all.updated, before - 1);
    assert.equal(await notifications.unreadCount(id), 0);
  });
});

describe("notificações automáticas", () => {
  const overdueOnly = readAutomationConfig({ NOTIFY_ACTIVITY_OVERDUE_RECIPIENTS: "EXECUTOR" });

  it("desligadas por padrão: nada é criado", async () => {
    const before = await prisma.notification.count();
    const result = await runNotificationAutomations({ config: readAutomationConfig({}), log: () => undefined });
    assert.ok(result.results.every((item) => !item.enabled));
    assert.equal(await prisma.notification.count(), before);
  });

  it("avisa atrasos uma vez por condição, ignora implantação cancelada e usuário inativo", async () => {
    const open = await makeImplementation("Atraso");
    const late = await makeActivity(open, "Atrasada", { plannedEndAt: shift(-3) });
    const cancelled = await makeImplementation("Atraso cancelada");
    const lateCancelled = await makeActivity(cancelled, "Atrasada cancelada", { plannedEndAt: shift(-3) });
    for (const activityId of [late, lateCancelled]) {
      await prisma.activityAssignment.create({ data: { activityId, userId: users.Exec!.id, userName: "Exec", role: "EXECUTOR" } });
      await prisma.activityAssignment.create({ data: { activityId, userId: users.Inativo!.id, userName: "Inativo", role: "EXECUTOR" } });
    }
    await prisma.implementation.update({ where: { id: cancelled }, data: { status: "CANCELLED" } });

    const run = () => runNotificationAutomations({ config: overdueOnly, log: () => undefined });
    await run();
    assert.equal(await prisma.notification.count({ where: { type: "ACTIVITY_OVERDUE", entityId: late, userId: users.Exec!.id } }), 1);
    assert.equal(await prisma.notification.count({ where: { type: "ACTIVITY_OVERDUE", entityId: lateCancelled } }), 0);
    assert.equal(await prisma.notification.count({ where: { type: "ACTIVITY_OVERDUE", userId: users.Inativo!.id } }), 0);
    await run();
    assert.equal(await prisma.notification.count({ where: { type: "ACTIVITY_OVERDUE", entityId: late } }), 1, "processamento repetido não duplica");

    // Replanejar para outra data já vencida não repete o aviso: a condição nunca deixou de valer.
    await prisma.activity.update({ where: { id: late }, data: { plannedStartAt: shift(-1), plannedEndAt: shift(-1) } });
    await run();
    assert.equal(await prisma.notification.count({ where: { type: "ACTIVITY_OVERDUE", entityId: late } }), 1);
    // Replanejada para o futuro e vencida de novo: condição nova, novo aviso.
    await prisma.activity.update({ where: { id: late }, data: { plannedStartAt: shift(2), plannedEndAt: shift(2) } });
    await runNotificationAutomations({ config: overdueOnly, now: shift(5), log: () => undefined });
    assert.equal(await prisma.notification.count({ where: { type: "ACTIVITY_OVERDUE", entityId: late } }), 2);
  });

  it("falha de uma regra não impede as demais", async () => {
    const failing: AutomationRule = { key: "ACTIVITY_DUE_SOON", type: "X", collect: async () => { throw new Error("falha simulada"); } };
    const config = readAutomationConfig({ NOTIFY_ACTIVITY_DUE_SOON_DAYS: "1", NOTIFY_ACTIVITY_DUE_SOON_RECIPIENTS: "EXECUTOR", NOTIFY_ACTIVITY_OVERDUE_RECIPIENTS: "EXECUTOR" });
    const result = await runNotificationAutomations({
      config,
      rules: [failing, AUTOMATION_RULES.find((rule) => rule.key === "ACTIVITY_OVERDUE")!],
      log: () => undefined,
    });
    assert.equal(result.results[0]?.error, "falha simulada");
    assert.equal(result.results[1]?.error, null);
  });

  it("segunda instância simultânea não processa", async () => {
    const holder = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await holder.connect();
    try {
      await holder.query("SELECT pg_advisory_lock($1)", [WORKER_LOCK_KEY]);
      const result = await runNotificationAutomations({ config: overdueOnly, log: () => undefined });
      assert.equal(result.ran, false);
    } finally {
      await holder.query("SELECT pg_advisory_unlock($1)", [WORKER_LOCK_KEY]);
      await holder.end();
    }
  });
});

describe("indicadores do painel", () => {
  it("conta atividades só para quem tem acesso e não trata implantação cancelada como pendência", async () => {
    const withActivities = await implementations.dashboard(implementationDashboardQuerySchema.parse({}), { includeActivities: true });
    const without = await implementations.dashboard(implementationDashboardQuerySchema.parse({}), { includeActivities: false });
    assert.equal(without.activities, null);
    assert.ok(withActivities.activities);
    const counts = withActivities.counts;
    assert.equal(
      counts.total,
      counts.awaitingAssignment + counts.awaitingReceipt + counts.active + counts.completed + counts.cancelled,
      "total = soma dos estados",
    );
    const overdueInCancelled = await prisma.activity.count({
      where: { implementation: { status: "CANCELLED" }, status: { not: "COMPLETED" }, plannedEndAt: { lt: today } },
    });
    const overdueAll = await prisma.activity.count({ where: { implementationId: { not: null }, status: { not: "COMPLETED" }, plannedEndAt: { lt: today } } });
    assert.ok(overdueInCancelled > 0);
    assert.ok(withActivities.activities!.overdue <= overdueAll - overdueInCancelled);
  });
});
