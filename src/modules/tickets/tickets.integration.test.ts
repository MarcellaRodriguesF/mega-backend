// Banco descartável obrigatório: redireciona DATABASE_URL para TEST_DATABASE_URL.
import "../../test/integration-database.js";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import * as XLSX from "@e965/xlsx";
import { prisma } from "../../database/prisma.js";
import { TicketsService } from "./tickets.service.js";

const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const service = new TicketsService();
const ids = {
  company: "",
  otherCompany: "",
  unit: "",
  provider: "",
  reason: "",
  profile: "",
  user: "",
  tickets: [] as string[],
  unitWithProvider: "",
  unitProvider: "",
  connectivity: "",
  assignee: "",
  assigneeProfile: "",
};
const companyName = `Ticket Cliente ${suffix}`;
const providerName = `Ticket Provedor ${suffix}`;
const reasonName = `Ticket Motivo ${suffix}`;

before(async () => {
  const company = await prisma.company.create({
    data: { tradeName: companyName },
  });
  ids.company = company.id;
  const otherCompany = await prisma.company.create({
    data: { tradeName: `Outro cliente ${suffix}` },
  });
  ids.otherCompany = otherCompany.id;
  const unit = await prisma.unit.create({
    data: { companyId: company.id, name: `Unidade ${suffix}`, type: "USINA" },
  });
  ids.unit = unit.id;
  const provider = await prisma.provider.create({
    data: { name: providerName },
  });
  ids.provider = provider.id;
  const reason = await prisma.ticketReason.create({
    data: { name: reasonName },
  });
  ids.reason = reason.id;
  const profile = await prisma.accessProfile.create({
    data: { name: `Ticket Profile ${suffix}` },
  });
  ids.profile = profile.id;
  const user = await prisma.user.create({
    data: {
      email: `ticket-${suffix}@mega.local`,
      passwordHash: "test",
      accessProfileId: profile.id,
      name: "Ticket Tester",
    },
  });
  ids.user = user.id;
});

after(async () => {
  if (ids.tickets.length)
    await prisma.ticket.deleteMany({ where: { id: { in: ids.tickets } } });
  if (ids.assignee) await prisma.user.delete({ where: { id: ids.assignee } });
  if (ids.assigneeProfile) {
    await prisma.profilePermission.deleteMany({ where: { accessProfileId: ids.assigneeProfile } });
    await prisma.accessProfile.delete({ where: { id: ids.assigneeProfile } });
  }
  if (ids.user) await prisma.user.delete({ where: { id: ids.user } });
  if (ids.profile)
    await prisma.accessProfile.delete({ where: { id: ids.profile } });
  if (ids.reason)
    await prisma.ticketReason.delete({ where: { id: ids.reason } });
  if (ids.connectivity) await prisma.unitConnectivity.delete({ where: { id: ids.connectivity } });
  if (ids.unitWithProvider) await prisma.unit.delete({ where: { id: ids.unitWithProvider } });
  if (ids.unitProvider) await prisma.provider.delete({ where: { id: ids.unitProvider } });
  if (ids.unit) await prisma.unit.delete({ where: { id: ids.unit } });
  if (ids.company) await prisma.company.delete({ where: { id: ids.company } });
  if (ids.otherCompany)
    await prisma.company.delete({ where: { id: ids.otherCompany } });
  if (ids.provider)
    await prisma.provider.delete({ where: { id: ids.provider } });
  await prisma.$disconnect();
});

describe("chamados", () => {
  it("cria com relacionamentos, filtra e preserva eventos na reabertura", async () => {
    const emptyStats = await service.stats({});
    assert.equal(typeof emptyStats.total, "number");
    const ticket = await service.create(
      {
        name: `Conectividade ${suffix}`,
        description: "Falha de comunicação",
        companyId: ids.company,
        unitId: ids.unit,
        providerId: ids.provider,
        reasonId: ids.reason,
      },
      ids.user,
    );
    ids.tickets.push(ticket.id);
    assert.equal(ticket.company.tradeName, companyName);
    assert.equal(ticket.unit?.companyId, ids.company);
    assert.equal(ticket.provider.name, providerName);
    assert.equal(ticket.status, "OPEN");
    const list = await service.list({
      page: 1,
      pageSize: 10,
      companyId: ids.company,
      sortBy: "openedAt",
      sortDirection: "desc",
    });
    assert.ok(list.items.some((item) => item.id === ticket.id));
    for (const sortBy of ["company", "unit", "provider", "reason"] as const) {
      const sorted = await service.list({
        page: 1,
        pageSize: 10,
        companyId: ids.company,
        sortBy,
        sortDirection: "asc",
      });
      assert.ok(sorted.items.some((item) => item.id === ticket.id));
    }
    await service.changeStatus(
      ticket.id,
      { status: "IN_PROGRESS", reason: null },
      ids.user,
    );
    const closed = await service.changeStatus(
      ticket.id,
      { status: "CLOSED", reason: "Resolvido" },
      ids.user,
    );
    assert.equal(closed.status, "CLOSED");
    assert.ok(closed.closedAt);
    const reopened = await service.changeStatus(
      ticket.id,
      { status: "OPEN", reason: "Retornou" },
      ids.user,
    );
    assert.equal(reopened.status, "OPEN");
    assert.equal(reopened.closedAt, null);
    const events = await service.events(ticket.id);
    assert.deepEqual(
      events.items.map((item) => item.eventType),
      [
        "TICKET_REOPENED",
        "TICKET_CLOSED",
        "TICKET_STATUS_CHANGED",
        "TICKET_CREATED",
      ],
    );
    await service.updateReason(ids.reason, { isActive: false });
    try {
      const updatedWithInactiveReason = await service.update(
        ticket.id,
        { name: `${ticket.name} editado` },
        ids.user,
      );
      assert.equal(updatedWithInactiveReason.reason.isActive, false);
    } finally {
      await service.updateReason(ids.reason, { isActive: true });
    }
  });

  it("valida relacionamentos cliente/unidade e exporta CSV com neutralização de fórmula", async () => {
    const ticket = await service.create(
      {
        name: `=1+1 ${suffix}`,
        description: "Formula safety",
        companyId: ids.company,
        unitId: null,
        providerId: ids.provider,
        reasonId: ids.reason,
      },
      ids.user,
    );
    ids.tickets.push(ticket.id);
    const result = await service.export(
      { companyId: ids.company, sortBy: "reason", sortDirection: "asc" },
      "csv",
    );
    const csv = result.buffer.toString("utf8");
    assert.ok(csv.includes("'=1+1"));
    assert.ok(csv.includes(companyName));
    await assert.rejects(
      () =>
        service.create(
          {
            name: "Mismatch",
            description: "Invalid",
            companyId: ids.otherCompany,
            unitId: ids.unit,
            providerId: ids.provider,
            reasonId: ids.reason,
          },
          ids.user,
        ),
      { code: "TICKET_UNIT_COMPANY_MISMATCH" },
    );
  });

  it("valida prévia CSV, rejeita duplicidade e importa lote XLSX válido", async () => {
    const csv = Buffer.from(
      `Nome,Descrição,Cliente,Unidade,Provedor,Motivo,Status,Data de abertura,Data de conclusão\nCSV ${suffix},Teste,${companyName},${`Unidade ${suffix}`},${providerName},${reasonName},ABERTO,2026-12-01,\n`,
    );
    const preview = await service.previewImport(csv, "tickets.csv");
    assert.equal(preview.validRows, 1);
    assert.equal(preview.invalidRows, 0);
    const importedCsv = await service.importFile(
      csv,
      "tickets.csv",
      undefined,
      false,
      ids.user,
    );
    assert.equal(importedCsv.imported, 1);
    const duplicatePreview = await service.previewImport(csv, "tickets.csv");
    assert.equal(duplicatePreview.possibleDuplicates, 1);
    await assert.rejects(
      () => service.importFile(csv, "tickets.csv", undefined, false, ids.user),
      { code: "TICKET_IMPORT_DUPLICATES_FOUND" },
    );

    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([
      [
        "Nome",
        "Descrição",
        "Cliente",
        "Unidade",
        "Provedor",
        "Motivo",
        "Status",
        "Data de abertura",
        "Data de conclusão",
      ],
      [
        `XLSX ${suffix}`,
        "Teste Excel",
        companyName,
        "",
        providerName,
        reasonName,
        "OPEN",
        "2026-12-02",
        "",
      ],
    ]);
    XLSX.utils.book_append_sheet(workbook, sheet, "Chamados");
    const xlsx = XLSX.write(workbook, {
      bookType: "xlsx",
      type: "buffer",
    }) as Buffer;
    const xlsxPreview = await service.previewImport(xlsx, "tickets.xlsx");
    assert.equal(xlsxPreview.validRows, 1);
    const importedXlsx = await service.importFile(
      xlsx,
      "tickets.xlsx",
      undefined,
      false,
      ids.user,
    );
    assert.equal(importedXlsx.imported, 1);
    const formulaWorkbook = XLSX.utils.book_new();
    const formulaSheet = XLSX.utils.aoa_to_sheet([
      [
        "Nome",
        "Descrição",
        "Cliente",
        "Unidade",
        "Provedor",
        "Motivo",
        "Status",
        "Data de abertura",
        "Data de conclusão",
      ],
      [
        "2",
        "Fórmula",
        companyName,
        "",
        providerName,
        reasonName,
        "OPEN",
        "2026-12-03",
        "",
      ],
    ]);
    formulaSheet.A2 = { t: "n", f: "1+1", v: 2 };
    XLSX.utils.book_append_sheet(formulaWorkbook, formulaSheet, "Chamados");
    const formulaXlsx = XLSX.write(formulaWorkbook, {
      bookType: "xlsx",
      type: "buffer",
    }) as Buffer;
    const formulaPreview = await service.previewImport(
      formulaXlsx,
      "formula.xlsx",
    );
    assert.equal(formulaPreview.invalidRows, 1);
    assert.ok(
      formulaPreview.issues.some((issue) => issue.message.includes("fórmulas")),
    );
    const created = await prisma.ticket.findMany({
      where: { createdById: ids.user },
      select: { id: true },
    });
    ids.tickets.push(...created.map((item) => item.id));
  });
});

describe("provedor resolvido pela unidade", () => {
  const base = () => ({
    companyId: ids.company,
    reasonId: ids.reason,
    status: "OPEN" as const,
  });

  before(async () => {
    const provider = await prisma.provider.create({ data: { name: `Provedor da unidade ${suffix}` } });
    ids.unitProvider = provider.id;
    const unit = await prisma.unit.create({
      data: { companyId: ids.company, name: `Unidade com provedor ${suffix}`, type: "USINA" },
    });
    ids.unitWithProvider = unit.id;
    const connectivity = await prisma.unitConnectivity.create({
      data: { unitId: unit.id, providerId: provider.id, technology: "FIBRA", status: "ACTIVE" },
    });
    ids.connectivity = connectivity.id;
  });

  it("lista as unidades do cliente com o provedor da conectividade ativa", async () => {
    const units = await service.unitsForCompany(ids.company);
    assert.deepEqual(units.find((unit) => unit.id === ids.unitWithProvider)?.provider, { id: ids.unitProvider, name: `Provedor da unidade ${suffix}` });
    assert.equal(units.find((unit) => unit.id === ids.unit)?.provider, null);
  });

  it("cria com o provedor da unidade sem receber providerId", async () => {
    const ticket = await service.create({ ...base(), unitId: ids.unitWithProvider }, ids.user);
    ids.tickets.push(ticket.id);
    assert.equal(ticket.providerId, ids.unitProvider);
  });

  it("recusa provedor diferente do vinculado à unidade", async () => {
    await assert.rejects(
      service.create({ ...base(), unitId: ids.unitWithProvider, providerId: ids.provider }, ids.user),
      (error: unknown) => error instanceof Error && "code" in error && error.code === "TICKET_PROVIDER_UNIT_MISMATCH",
    );
  });

  it("unidade sem provedor exige o provedor informado", async () => {
    await assert.rejects(
      service.create({ ...base(), unitId: ids.unit }, ids.user),
      (error: unknown) => error instanceof Error && "code" in error && error.code === "TICKET_PROVIDER_REQUIRED",
    );
    const manual = await service.create({ ...base(), unitId: ids.unit, providerId: ids.provider }, ids.user);
    ids.tickets.push(manual.id);
    assert.equal(manual.providerId, ids.provider);
  });

  it("na edição, trocar a unidade atualiza o provedor e não mantém o antigo", async () => {
    const ticket = await service.create({ ...base(), unitId: ids.unit, providerId: ids.provider }, ids.user);
    ids.tickets.push(ticket.id);
    const moved = await service.update(ticket.id, { unitId: ids.unitWithProvider, providerId: ids.provider }, ids.user);
    assert.equal(moved.providerId, ids.unitProvider, "provedor antigo enviado junto não prevalece sobre o da nova unidade");
    await assert.rejects(
      service.update(ticket.id, { unitId: ids.unit, providerId: ids.unitProvider }, ids.user),
      (error: unknown) => error instanceof Error && "code" in error && error.code === "TICKET_PROVIDER_REQUIRED",
    );
    await assert.rejects(
      service.update(ticket.id, { providerId: ids.provider }, ids.user),
      (error: unknown) => error instanceof Error && "code" in error && error.code === "TICKET_PROVIDER_UNIT_MISMATCH",
    );
  });

  it("edição sem mexer em unidade/provedor preserva o provedor histórico", async () => {
    const ticket = await service.create({ ...base(), unitId: ids.unitWithProvider }, ids.user);
    ids.tickets.push(ticket.id);
    const other = await prisma.provider.create({ data: { name: `Provedor novo ${suffix}` } });
    await prisma.unitConnectivity.update({ where: { id: ids.connectivity }, data: { providerId: other.id } });
    try {
      const renamed = await service.update(ticket.id, { name: `Renomeado ${suffix}`, unitId: ids.unitWithProvider, providerId: ids.unitProvider }, ids.user);
      assert.equal(renamed.providerId, ids.unitProvider);
    } finally {
      await prisma.unitConnectivity.update({ where: { id: ids.connectivity }, data: { providerId: ids.unitProvider } });
      await prisma.ticket.updateMany({ where: { providerId: other.id }, data: { providerId: ids.unitProvider } });
      await prisma.provider.delete({ where: { id: other.id } });
    }
  });
});

describe("registro de atualizações do chamado", () => {
  const ALL = new Set(["TICKETS_UPDATE", "TICKETS_CHANGE_STATUS", "TICKETS_CLOSE", "TICKETS_REOPEN"]);
  let ticketId = "";
  const events = () => prisma.ticketEvent.findMany({ where: { ticketId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  const notificationsOfAssignee = () => prisma.notification.count({ where: { userId: ids.assignee, entityId: ticketId } });
  const code = (expected: string) => (error: unknown) => error instanceof Error && "code" in error && error.code === expected;

  before(async () => {
    // O dispatcher só notifica quem acessa o módulo de chamados (Entrega 5).
    const profile = await prisma.accessProfile.create({ data: { name: `Ticket Assignee ${suffix}` } });
    ids.assigneeProfile = profile.id;
    const access = await prisma.permission.upsert({
      where: { code: "OCCURRENCES_ACCESS" },
      update: {},
      create: { code: "OCCURRENCES_ACCESS", name: "OCCURRENCES_ACCESS", module: "OCCURRENCES" },
    });
    await prisma.profilePermission.create({ data: { accessProfileId: profile.id, permissionId: access.id } });
    const assignee = await prisma.user.create({
      data: { email: `ticket-assignee-${suffix}@mega.local`, passwordHash: "test", accessProfileId: profile.id, name: "Responsável" },
    });
    ids.assignee = assignee.id;
    const ticket = await service.create(
      { companyId: ids.company, providerId: ids.provider, reasonId: ids.reason, assignedToId: assignee.id, status: "OPEN" },
      ids.user,
    );
    ticketId = ticket.id;
    ids.tickets.push(ticket.id);
  });

  it("só descrição: registra evento próprio, mantém o status e não notifica", async () => {
    const before = await notificationsOfAssignee();
    const result = await service.registerUpdate(ticketId, { description: "Equipe se deslocando." }, ids.user, ALL);
    assert.equal(result.ticket.status, "OPEN");
    const last = (await events()).at(-1)!;
    assert.equal(last.eventType, "TICKET_NOTE_ADDED");
    assert.equal(last.reason, "Equipe se deslocando.");
    assert.equal(last.actorUserId, ids.user);
    assert.ok(last.createdAt instanceof Date);
    assert.equal(await notificationsOfAssignee(), before, "nota não gera notificação");
  });

  it("só status: Aberto -> Em andamento pela transição existente, com notificação", async () => {
    const before = await notificationsOfAssignee();
    const result = await service.registerUpdate(ticketId, { status: "IN_PROGRESS" }, ids.user, ALL);
    assert.equal(result.ticket.status, "IN_PROGRESS");
    const last = (await events()).at(-1)!;
    assert.equal(last.eventType, "TICKET_STATUS_CHANGED");
    assert.equal(last.reason, null);
    assert.equal(await notificationsOfAssignee(), before + 1, "uma notificação de status para o responsável");
  });

  it("várias atualizações no mesmo status preservam o status e os registros anteriores", async () => {
    const countBefore = (await events()).length;
    await service.registerUpdate(ticketId, { description: "Rompimento identificado." }, ids.user, ALL);
    await service.registerUpdate(ticketId, { status: "IN_PROGRESS", description: "Equipe volta amanhã." }, ids.user, ALL);
    const all = await events();
    assert.equal(all.length, countBefore + 2);
    assert.deepEqual(all.slice(-2).map((event) => event.eventType), ["TICKET_NOTE_ADDED", "TICKET_NOTE_ADDED"], "status igual + descrição é nota, sem transição inventada");
    assert.equal((await service.findById(ticketId)).status, "IN_PROGRESS");
    assert.equal(all[0]?.eventType, "TICKET_CREATED", "histórico anterior preservado");
  });

  it("vazio ou status igual sem descrição é recusado", async () => {
    await assert.rejects(service.registerUpdate(ticketId, { status: "IN_PROGRESS" }, ids.user, ALL), code("TICKET_UPDATE_EMPTY"));
  });

  it("transição não permitida e falta de permissão são recusadas sem gravar", async () => {
    const countBefore = (await events()).length;
    await assert.rejects(service.registerUpdate(ticketId, { status: "OPEN" }, ids.user, ALL), code("TICKET_STATUS_TRANSITION_INVALID"));
    await assert.rejects(
      service.registerUpdate(ticketId, { status: "CLOSED", description: "x" }, ids.user, new Set(["TICKETS_CHANGE_STATUS"])),
      code("TICKET_STATUS_FORBIDDEN"),
    );
    await assert.rejects(service.registerUpdate(ticketId, { description: "x" }, ids.user, new Set(["TICKETS_REOPEN"])), code("TICKET_UPDATE_FORBIDDEN"));
    assert.equal((await events()).length, countBefore);
    assert.equal((await service.findById(ticketId)).status, "IN_PROGRESS");
  });

  it("envio repetido com o mesmo requestId grava uma vez só (inclusive concorrente)", async () => {
    const countBefore = (await events()).length;
    const requestId = "11111111-1111-4111-8111-111111111111";
    const results = await Promise.all([
      service.registerUpdate(ticketId, { description: "Envio duplicado.", requestId }, ids.user, ALL),
      service.registerUpdate(ticketId, { description: "Envio duplicado.", requestId }, ids.user, ALL),
    ]);
    assert.equal((await events()).length, countBefore + 1);
    assert.equal(results.filter((result) => result.replayed).length, 1);
  });

  it("concluir com descrição grava a conclusão e a descrição no mesmo evento", async () => {
    const result = await service.registerUpdate(ticketId, { status: "CLOSED", description: "Conexão normalizada." }, ids.user, ALL);
    assert.equal(result.ticket.status, "CLOSED");
    assert.ok(result.ticket.closedAt);
    const last = (await events()).at(-1)!;
    assert.equal(last.eventType, "TICKET_CLOSED");
    assert.equal(last.reason, "Conexão normalizada.");
  });

  it("aberto pode ser concluído direto, sem passar por em andamento", async () => {
    const direct = await service.create(
      { companyId: ids.company, providerId: ids.provider, reasonId: ids.reason, status: "OPEN" },
      ids.user,
    );
    ids.tickets.push(direct.id);
    await assert.rejects(
      service.registerUpdate(direct.id, { status: "CLOSED" }, ids.user, new Set(["TICKETS_CHANGE_STATUS"])),
      code("TICKET_STATUS_FORBIDDEN"),
      "concluir continua exigindo TICKETS_CLOSE",
    );
    const result = await service.registerUpdate(direct.id, { status: "CLOSED", description: "Resolvido remotamente." }, ids.user, ALL);
    assert.equal(result.ticket.status, "CLOSED");
    assert.ok(result.ticket.closedAt);
    const last = await prisma.ticketEvent.findFirst({ where: { ticketId: direct.id }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
    assert.equal(last?.eventType, "TICKET_CLOSED");
    assert.deepEqual([(last?.previousValues as { status?: string })?.status, (last?.newValues as { status?: string })?.status], ["OPEN", "CLOSED"]);
  });
});
