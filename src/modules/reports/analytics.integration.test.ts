// Banco descartável obrigatório: redireciona DATABASE_URL para TEST_DATABASE_URL.
import "../../test/integration-database.js";
import "../../test/fixed-clock.js";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, before, describe, it } from "node:test";

/**
 * Dashboard e Relatórios (mega_test): permissões por seção e por relatório,
 * recorte por cliente/implantação/"minha visão", números conferidos contra os
 * dados criados no próprio teste e exportações PDF/Excel. Somente leitura nas
 * rotas; os dados de apoio são criados e removidos aqui.
 */
process.env.CORS_ORIGINS = "http://frontend.analytics.test";

const { prisma } = await import("../../database/prisma.js");
const { signAccessToken } = await import("../auth/auth.tokens.js");
const XLSX = await import("@e965/xlsx");
const { addCalendarDays, businessTodayIso, dateOnly: dateOnlyFromIso } = await import("../../shared/dates/business-date.js");

const suffix = `analytics-${Date.now()}`;
type Actor = { id: string; accessProfileId: string };
const actors = {} as Record<"full" | "implOnly" | "dashOnly" | "reportsImpl" | "noReports" | "owner", Actor>;
const created = { users: [] as string[], profiles: [] as string[], implementations: [] as string[], companies: [] as string[], providers: [] as string[], reasons: [] as string[] };
let server: Server;
let base = "";
let companyId = "";
let otherCompanyId = "";
let overdueImplementationId = "";

const DAY = 86_400_000;
// "Hoje" no fuso operacional (o mesmo cálculo da API), não o dia UTC: entre
// 21h e 24h de Brasília o dia UTC já é o seguinte.
const isoDay = (offsetDays: number) => addCalendarDays(businessTodayIso(), offsetDays);
const dateOnly = (offsetDays: number) => dateOnlyFromIso(isoDay(offsetDays));

async function makeActor(key: keyof typeof actors, codes: string[]) {
  const permissions = await prisma.permission.findMany({ where: { code: { in: codes } } });
  assert.equal(permissions.length, codes.length, `permissões presentes no catálogo: ${codes.join(", ")}`);
  const profile = await prisma.accessProfile.create({
    data: { name: `${key} ${suffix}`, profilePermissions: { create: permissions.map((item) => ({ permissionId: item.id })) } },
  });
  created.profiles.push(profile.id);
  const user = await prisma.user.create({
    data: { email: `${key}.${suffix}@mega.local`, name: `${key} ${suffix}`, passwordHash: "x", accessProfileId: profile.id },
  });
  created.users.push(user.id);
  actors[key] = { id: user.id, accessProfileId: profile.id };
}

async function http(actor: Actor, url: string) {
  const session = await prisma.authSession.create({
    data: { userId: actor.id, currentTokenHash: `${suffix}-${Math.random()}`, expiresAt: new Date(Date.now() + 600_000) },
  });
  const token = signAccessToken({ userId: actor.id, sessionId: session.id, accessProfileId: actor.accessProfileId });
  const res = await fetch(`${base}/api/v1${url}`, { headers: { authorization: `Bearer ${token}` } });
  const type = res.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    const json = (await res.json()) as { data?: any; error?: { code?: string } };
    return { status: res.status, data: json.data, code: json.error?.code, buffer: null as Buffer | null };
  }
  return { status: res.status, data: null, code: undefined, buffer: Buffer.from(await res.arrayBuffer()) };
}

before(async () => {
  const MODULES = ["IMPLEMENTATIONS_ACCESS", "ACTIVITIES_ACCESS", "OCCURRENCES_ACCESS", "DAILY_REPORTS_ACCESS", "UNITS_ACCESS"];
  await makeActor("full", ["DASHBOARD_ACCESS", "REPORTS_ACCESS", ...MODULES]);
  await makeActor("implOnly", ["DASHBOARD_ACCESS", "IMPLEMENTATIONS_ACCESS"]);
  await makeActor("dashOnly", ["DASHBOARD_ACCESS"]);
  await makeActor("reportsImpl", ["REPORTS_ACCESS", "IMPLEMENTATIONS_ACCESS"]);
  await makeActor("noReports", ["IMPLEMENTATIONS_ACCESS"]);
  await makeActor("owner", ["DASHBOARD_ACCESS", "REPORTS_ACCESS", ...MODULES]);

  const company = await prisma.company.create({ data: { tradeName: `Cliente ${suffix}`, corporateName: `Cliente ${suffix} S/A` } });
  const other = await prisma.company.create({ data: { tradeName: `Outro ${suffix}`, corporateName: `Outro ${suffix} S/A` } });
  companyId = company.id;
  otherCompanyId = other.id;
  created.companies.push(company.id, other.id);

  // Cliente do teste: 1 atrasada (do "owner"), 1 no prazo, 1 concluída há 2 dias.
  const overdue = await prisma.implementation.create({
    data: { name: `Atrasada ${suffix}`, status: "IN_PROGRESS", receivedAt: new Date(), companyId, companyTradeName: company.tradeName, responsibleUserId: actors.owner.id, currentExpectedCompletionAt: dateOnly(-10), originalExpectedCompletionAt: dateOnly(-20) },
  });
  const onTime = await prisma.implementation.create({
    data: { name: `No prazo ${suffix}`, status: "IN_PROGRESS", receivedAt: new Date(), companyId, companyTradeName: company.tradeName, currentExpectedCompletionAt: dateOnly(30) },
  });
  const done = await prisma.implementation.create({
    data: { name: `Concluída ${suffix}`, status: "COMPLETED", receivedAt: new Date(), companyId, companyTradeName: company.tradeName, completedAt: new Date(Date.now() - 2 * DAY) },
  });
  // Outro cliente: não pode aparecer no recorte.
  const foreign = await prisma.implementation.create({
    data: { name: `Outro cliente ${suffix}`, status: "IN_PROGRESS", receivedAt: new Date(), companyId: otherCompanyId, currentExpectedCompletionAt: dateOnly(-5) },
  });
  overdueImplementationId = overdue.id;
  created.implementations.push(overdue.id, onTime.id, done.id, foreign.id);

  // Atividades da atrasada: 1 vencida (executor "owner"), 1 concluída ontem.
  await prisma.activity.create({
    data: { name: `Vencida ${suffix}`, implementationId: overdue.id, order: 1, plannedStartAt: dateOnly(-8), plannedEndAt: dateOnly(-3), assignments: { create: { userId: actors.owner.id, userName: "owner", role: "EXECUTOR" } } },
  });
  await prisma.activity.create({
    data: { name: `Feita ${suffix}`, implementationId: overdue.id, order: 2, status: "COMPLETED", plannedStartAt: dateOnly(-5), plannedEndAt: dateOnly(-1), completedAt: new Date(Date.now() - DAY) },
  });

  // Chamados do cliente: 1 aberto sem responsável, 1 concluído em 10 h.
  const provider = await prisma.provider.create({ data: { name: `Provedor ${suffix}` } });
  const reason = await prisma.ticketReason.create({ data: { name: `Motivo ${suffix}` } });
  created.providers.push(provider.id);
  created.reasons.push(reason.id);
  const openedAt = new Date(Date.now() - 3 * DAY);
  await prisma.ticket.create({ data: { name: `Aberto ${suffix}`, companyId, providerId: provider.id, reasonId: reason.id, creatorName: "teste", openedAt } });
  await prisma.ticket.create({
    data: { name: `Resolvido ${suffix}`, companyId, providerId: provider.id, reasonId: reason.id, creatorName: "teste", status: "CLOSED", openedAt, closedAt: new Date(openedAt.getTime() + 10 * 3_600_000), assignedToId: actors.owner.id },
  });

  const { app } = await import("../../app.js");
  server = await new Promise<Server>((resolve) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  base = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  try {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.ticket.deleteMany({ where: { companyId: { in: created.companies } } });
    await prisma.ticketReason.deleteMany({ where: { id: { in: created.reasons } } });
    await prisma.provider.deleteMany({ where: { id: { in: created.providers } } });
    await prisma.activity.deleteMany({ where: { implementationId: { in: created.implementations } } });
    await prisma.implementation.deleteMany({ where: { id: { in: created.implementations } } });
    await prisma.company.deleteMany({ where: { id: { in: created.companies } } });
    await prisma.authSession.deleteMany({ where: { userId: { in: created.users } } });
    await prisma.user.deleteMany({ where: { id: { in: created.users } } });
    await prisma.profilePermission.deleteMany({ where: { accessProfileId: { in: created.profiles } } });
    await prisma.accessProfile.deleteMany({ where: { id: { in: created.profiles } } });
  } finally {
    await prisma.$disconnect();
  }
});

describe("Dashboard", () => {
  it("cada seção só aparece com a permissão do módulo", async () => {
    const dashOnly = await http(actors.dashOnly, "/dashboard");
    assert.equal(dashOnly.status, 200);
    assert.equal(dashOnly.data.implementations, null);
    assert.equal(dashOnly.data.activities, null);
    assert.equal(dashOnly.data.tickets, null);
    assert.equal(dashOnly.data.dailyReports, null);
    assert.deepEqual(dashOnly.data.attention, []);

    const implOnly = await http(actors.implOnly, "/dashboard");
    assert.ok(implOnly.data.implementations);
    assert.equal(implOnly.data.activities, null);
    assert.equal(implOnly.data.tickets, null);

    assert.equal((await http(actors.noReports, "/dashboard")).status, 403);
  });

  it("números reais do recorte por cliente, sem dados de outro cliente", async () => {
    const { data } = await http(actors.full, `/dashboard?companyId=${companyId}`);
    assert.deepEqual(
      { total: data.implementations.counts.total, inProgress: data.implementations.counts.inProgress, overdue: data.implementations.counts.overdue, completed: data.implementations.counts.completed },
      { total: 3, inProgress: 2, overdue: 1, completed: 1 },
    );
    assert.equal(data.implementations.completedInPeriod.current, 1);
    assert.equal(data.implementations.watchlist[0].id, overdueImplementationId, "atrasada aparece primeiro");
    assert.equal(data.implementations.watchlist[0].daysOverdue, 10);
    assert.equal(data.implementations.watchlist[0].progress, 50);
    assert.equal(data.activities.counts.overdue, 1);
    assert.equal(data.activities.completedInPeriod.current, 1);
    assert.deepEqual(data.tickets.counts, { open: 1, inProgress: 0, unassigned: 1 });
    assert.equal(data.tickets.averageResolutionHours, 10);
    const keys = data.attention.map((item: { key: string }) => item.key);
    assert.ok(keys.includes("implementations-overdue") && keys.includes("activities-overdue") && keys.includes("tickets-unassigned"));
  });

  it("\"Minha visão\" restringe ao que é do usuário", async () => {
    const { data } = await http(actors.owner, `/dashboard?companyId=${companyId}&view=mine`);
    assert.equal(data.implementations.counts.total, 1, "só a implantação em que é responsável");
    assert.equal(data.activities.counts.overdue, 1, "atividade em que é executor");
    assert.deepEqual(data.tickets.counts, { open: 0, inProgress: 0, unassigned: 0 });
    assert.equal(data.tickets.closed.current, 1, "chamado atribuído a ele");
  });

  it("valida o período", async () => {
    assert.equal((await http(actors.full, "/dashboard?from=2026-02-01&to=2026-01-01")).status, 422);
  });
});

describe("Relatórios", () => {
  it("catálogo e acesso seguem as permissões dos módulos de origem", async () => {
    const full = await http(actors.full, "/reports");
    assert.equal(full.status, 200);
    assert.equal(full.data.length, 29);
    const implOnly = await http(actors.reportsImpl, "/reports");
    assert.ok(implOnly.data.every((report: { category: string }) => report.category === "implementations"));
    assert.equal((await http(actors.reportsImpl, "/reports/tickets-by-status")).status, 403);
    assert.equal((await http(actors.reportsImpl, "/reports/units-implementations")).status, 403, "exige Unidades e Implantações");
    assert.equal((await http(actors.noReports, "/reports")).status, 403);
    assert.equal((await http(actors.full, "/reports/inexistente")).status, 404);
  });

  it("relatório geral: recorte, colunas escolhidas e paginação no servidor", async () => {
    const { data } = await http(actors.full, `/reports/implementations-general?companyId=${companyId}&columns=client,progress&pageSize=2`);
    assert.equal(data.total, 3);
    assert.equal(data.rows.length, 2);
    assert.equal(data.totalPages, 2);
    assert.deepEqual(data.columns.map((column: { key: string }) => column.key), ["name", "client", "progress"]);
    assert.deepEqual(data.kpis.map((kpi: { value: number }) => kpi.value), [3, 2, 1, 1]);
    assert.ok(data.appliedFilters.some((item: { label: string }) => item.label === "Cliente"));
  });

  it("status inválido para o relatório é recusado", async () => {
    assert.equal((await http(actors.full, "/reports/implementations-general?status=XYZ")).status, 422);
    const filtered = await http(actors.full, `/reports/implementations-general?companyId=${companyId}&status=COMPLETED`);
    assert.equal(filtered.data.total, 1);
  });

  it("atividades atrasadas e tempo de resolução conferem com os dados", async () => {
    const overdue = await http(actors.full, `/reports/activities-overdue?implementationId=${overdueImplementationId}`);
    assert.equal(overdue.data.total, 1);
    assert.equal(overdue.data.rows[0].daysOverdue, 3);
    const resolution = await http(actors.full, `/reports/tickets-resolution-time?companyId=${companyId}`);
    assert.equal(resolution.data.total, 1);
    assert.equal(resolution.data.rows[0].resolutionHours, 10);
  });

  it("exporta PDF e Excel com os mesmos dados", async () => {
    const pdf = await http(actors.full, `/reports/implementations-overdue/export.pdf?companyId=${companyId}`);
    assert.equal(pdf.status, 200);
    assert.equal(pdf.buffer?.subarray(0, 4).toString(), "%PDF");
    const xlsx = await http(actors.full, `/reports/implementations-general/export.xlsx?companyId=${companyId}`);
    assert.equal(xlsx.status, 200);
    const workbook = XLSX.read(xlsx.buffer!, { type: "buffer" });
    assert.deepEqual(workbook.SheetNames, ["Resumo", "Dados"]);
    const rows = XLSX.utils.sheet_to_json(workbook.Sheets.Dados!);
    assert.equal(rows.length, 3);
    assert.equal((await http(actors.reportsImpl, "/reports/tickets-by-status/export.pdf")).status, 403);
  });
});
