// Banco descartável obrigatório: redireciona DATABASE_URL para TEST_DATABASE_URL.
import "../../test/integration-database.js";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import * as XLSX from "@e965/xlsx";
import { prisma } from "../../database/prisma.js";
import { TicketsService } from "./tickets.service.js";

const suffix = `audit-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const service = new TicketsService();
const ids = {
  company: "",
  unit: "",
  provider: "",
  reason: "",
  profile: "",
  user: "",
  tickets: [] as string[],
};

before(async () => {
  const company = await prisma.company.create({
    data: { tradeName: `Audit Cliente ${suffix}` },
  });
  ids.company = company.id;
  const unit = await prisma.unit.create({
    data: {
      companyId: company.id,
      name: `Audit Unidade ${suffix}`,
      type: "USINA",
    },
  });
  ids.unit = unit.id;
  const provider = await prisma.provider.create({
    data: { name: `Audit Provedor ${suffix}` },
  });
  ids.provider = provider.id;
  const reason = await prisma.ticketReason.create({
    data: { name: `Audit Motivo ${suffix}` },
  });
  ids.reason = reason.id;
  const profile = await prisma.accessProfile.create({
    data: { name: `Audit Profile ${suffix}` },
  });
  ids.profile = profile.id;
  const user = await prisma.user.create({
    data: {
      email: `${suffix}@mega.local`,
      passwordHash: "test",
      accessProfileId: profile.id,
      name: "Audit Tester",
    },
  });
  ids.user = user.id;
});

after(async () => {
  const createdTickets = ids.user
    ? await prisma.ticket.findMany({
        where: { createdById: ids.user },
        select: { id: true },
      })
    : [];
  const ticketIds = [
    ...new Set([...ids.tickets, ...createdTickets.map(({ id }) => id)]),
  ];
  if (ticketIds.length) {
    await prisma.ticketEvent.deleteMany({
      where: { ticketId: { in: ticketIds } },
    });
    await prisma.ticket.deleteMany({ where: { id: { in: ticketIds } } });
  }
  if (ids.user) await prisma.user.delete({ where: { id: ids.user } });
  if (ids.profile)
    await prisma.accessProfile.delete({ where: { id: ids.profile } });
  if (ids.reason)
    await prisma.ticketReason.delete({ where: { id: ids.reason } });
  if (ids.unit) await prisma.unit.delete({ where: { id: ids.unit } });
  if (ids.company) await prisma.company.delete({ where: { id: ids.company } });
  if (ids.provider)
    await prisma.provider.delete({ where: { id: ids.provider } });
  await prisma.$disconnect();
});

function input(overrides: Record<string, unknown> = {}) {
  return {
    companyId: ids.company,
    unitId: ids.unit,
    providerId: ids.provider,
    reasonId: ids.reason,
    ...overrides,
  } as Parameters<TicketsService["create"]>[0];
}

async function create(overrides: Record<string, unknown> = {}) {
  const ticket = await service.create(input(overrides), ids.user);
  ids.tickets.push(ticket.id);
  return ticket;
}

describe("auditoria de integração PostgreSQL: chamados", () => {
  it("cria sem descrição, com estados iniciais e instantes retroativos", async () => {
    const openedAt = new Date(Date.now() - 10 * 86_400_000).toISOString();
    const closedAt = new Date(Date.now() - 9 * 86_400_000).toISOString();
    const opened = await create({ openedAt });
    const inProgress = await create({
      status: "IN_PROGRESS",
      openedAt,
    });
    const closed = await create({
      status: "CLOSED",
      openedAt,
      closedAt,
    });
    const closedDefault = await create({ status: "CLOSED", openedAt });

    assert.equal(opened.description, null);
    assert.equal(opened.status, "OPEN");
    assert.equal(opened.openedAt.toISOString(), openedAt);
    assert.equal(inProgress.status, "IN_PROGRESS");
    assert.equal(closed.status, "CLOSED");
    assert.equal(closed.closedAt?.toISOString(), closedAt);
    assert.equal(closedDefault.status, "CLOSED");
    assert.ok(closedDefault.closedAt);
    assert.equal(closedDefault.closedAt!.getTime() <= Date.now(), true);

    const persisted = await prisma.ticket.findUnique({
      where: { id: closed.id },
    });
    assert.equal(persisted?.openedAt.toISOString(), openedAt);
    assert.equal(persisted?.closedAt?.toISOString(), closedAt);
  });

  it("gera número e nome globalmente únicos em criações concorrentes", async () => {
    const count = 40;
    const results = await Promise.all(
      Array.from({ length: count }, (_, index) =>
        create({ name: `Concorrente ${suffix} ${index}` }),
      ),
    );
    const numbers = results.map((ticket) => ticket.number);
    assert.equal(new Set(numbers).size, count);
    assert.equal(new Set(results.map((ticket) => ticket.name)).size, count);
    assert.ok(
      results.every(
        (ticket) => Number.isInteger(ticket.number) && ticket.number > 0,
      ),
    );

    const generated = await create({ name: undefined });
    assert.match(
      generated.name,
      new RegExp(
        `^${String(generated.number).padStart(4, "0")} - Audit Unidade ${suffix} - Audit Motivo ${suffix}$`,
      ),
    );
    const companyFallback = await create({ name: undefined, unitId: null });
    assert.match(
      companyFallback.name,
      new RegExp(
        `^${String(companyFallback.number).padStart(4, "0")} - Audit Cliente ${suffix} - Audit Motivo ${suffix}$`,
      ),
    );
  });

  it("não persiste chamado se validação tardia na transação falhar", async () => {
    const beforeCount = await prisma.ticket.count({
      where: { createdById: ids.user },
    });
    await assert.rejects(
      () =>
        service.create(
          input({ assignedToId: "00000000-0000-4000-8000-000000000001" }),
          ids.user,
        ),
      { code: "TICKET_ASSIGNEE_NOT_FOUND" },
    );
    const afterCount = await prisma.ticket.count({
      where: { createdById: ids.user },
    });
    assert.equal(afterCount, beforeCount);
  });

  it("reverte ticket e evento quando auditoria falha após consumir o número", async () => {
    await prisma.$executeRaw`
      CREATE OR REPLACE FUNCTION audit_fail_ticket_event() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.description LIKE '%ROLLBACK-AUDIT%' THEN
          RAISE EXCEPTION 'injected audit failure';
        END IF;
        RETURN NEW;
      END;
      $$
    `;
    await prisma.$executeRaw`
      CREATE TRIGGER audit_fail_ticket_event_trigger
      BEFORE INSERT ON ticket_events
      FOR EACH ROW EXECUTE FUNCTION audit_fail_ticket_event()
    `;
    const beforeCount = await prisma.ticket.count({
      where: { createdById: ids.user },
    });
    const sequenceBefore = await prisma.$queryRaw<{ last_value: bigint }[]>`
      SELECT last_value FROM tickets_number_seq
    `;
    const name = `ROLLBACK-AUDIT ${suffix}`;
    try {
      await assert.rejects(() => service.create(input({ name }), ids.user));
      const afterCount = await prisma.ticket.count({
        where: { createdById: ids.user },
      });
      assert.equal(afterCount, beforeCount);
      assert.equal(await prisma.ticket.count({ where: { name } }), 0);
      assert.equal(
        await prisma.ticketEvent.count({
          where: { description: { contains: name } },
        }),
        0,
      );
      const sequenceAfter = await prisma.$queryRaw<{ last_value: bigint }[]>`
        SELECT last_value FROM tickets_number_seq
      `;
      assert.ok(sequenceAfter[0]!.last_value > sequenceBefore[0]!.last_value);
    } finally {
      await prisma.$executeRaw`DROP TRIGGER IF EXISTS audit_fail_ticket_event_trigger ON ticket_events`;
      await prisma.$executeRaw`DROP FUNCTION IF EXISTS audit_fail_ticket_event()`;
    }
  });

  it("importa chamado concluído com descrição vazia e recebe número do banco", async () => {
    const name = `Import audit ${suffix}`;
    const csv = Buffer.from(
      [
        "Nome,Descrição,Cliente,Unidade,Provedor,Motivo,Status,Data de abertura,Data de conclusão",
        `${name},,Audit Cliente ${suffix},,Audit Provedor ${suffix},Audit Motivo ${suffix},CONCLUÍDO,2026-12-01,2026-12-02`,
      ].join("\r\n"),
    );
    const preview = await service.previewImport(csv, "audit.csv");
    assert.equal(preview.validRows, 1);
    assert.equal(preview.invalidRows, 0);
    const result = await service.importFile(
      csv,
      "audit.csv",
      undefined,
      false,
      ids.user,
    );
    assert.equal(result.imported, 1);
    const imported = await prisma.ticket.findFirst({ where: { name } });
    assert.ok(imported);
    assert.equal(imported.description, null);
    assert.equal(imported.status, "CLOSED");
    assert.equal(imported.number > 0, true);
    assert.ok(imported.closedAt);
  });

  it("edita datas, preserva ciclos de conclusão/reabertura e inclui eventos de auditoria", async () => {
    const openedAt = new Date(Date.now() - 5 * 86_400_000);
    const editedOpenedAt = new Date(Date.now() - 4 * 86_400_000);
    const ticket = await create({ openedAt: openedAt.toISOString() });
    const updated = await service.update(
      ticket.id,
      { openedAt: editedOpenedAt.toISOString(), description: null },
      ids.user,
    );
    assert.equal(updated.openedAt.toISOString(), editedOpenedAt.toISOString());

    await service.changeStatus(
      ticket.id,
      { status: "IN_PROGRESS", reason: null },
      ids.user,
    );
    const firstClosedAt = new Date(Date.now() - 3 * 86_400_000);
    await service.changeStatus(
      ticket.id,
      {
        status: "CLOSED",
        reason: "primeiro ciclo",
        closedAt: firstClosedAt.toISOString(),
      },
      ids.user,
    );
    const correctedClosedAt = new Date(Date.now() - 2 * 86_400_000);
    const editedClosed = await service.update(
      ticket.id,
      { closedAt: correctedClosedAt.toISOString() },
      ids.user,
    );
    assert.equal(
      editedClosed.closedAt?.toISOString(),
      correctedClosedAt.toISOString(),
    );

    await service.changeStatus(
      ticket.id,
      { status: "OPEN", reason: "reaberto" },
      ids.user,
    );
    assert.equal((await service.findById(ticket.id)).closedAt, null);
    await service.changeStatus(
      ticket.id,
      { status: "IN_PROGRESS", reason: null },
      ids.user,
    );
    await service.changeStatus(
      ticket.id,
      { status: "CLOSED", reason: "segundo ciclo" },
      ids.user,
    );

    const events = await service.events(ticket.id, 1, 100);
    const reopened = events.items.find(
      (event) => event.eventType === "TICKET_REOPENED",
    );
    const firstClose = events.items.find(
      (event) =>
        event.eventType === "TICKET_CLOSED" &&
        event.reason === "primeiro ciclo",
    );
    assert.ok(reopened);
    assert.equal(
      (reopened.previousValues as { closedAt?: string } | null)?.closedAt,
      correctedClosedAt.toISOString(),
    );
    assert.equal(
      (firstClose?.newValues as { closedAt?: string } | null)?.closedAt,
      firstClosedAt.toISOString(),
    );
    assert.ok(
      events.items.some((event) => event.eventType === "TICKET_UPDATED"),
    );
  });

  it("exclui logicamente e remove o ticket de listagem, busca, stats e exports sem apagar eventos", async () => {
    const ticket = await create({ name: `Excluir ${suffix}` });
    await service.changeStatus(
      ticket.id,
      { status: "IN_PROGRESS", reason: null },
      ids.user,
    );
    const beforeStats = await service.stats({ companyId: ids.company });
    const beforeCount = beforeStats.total;

    const deletion = await service.softDelete(ticket.id, ids.user);
    assert.equal(deletion.id, ticket.id);
    assert.ok(deletion.deletedAt);
    await assert.rejects(() => service.findById(ticket.id), {
      code: "TICKET_NOT_FOUND",
    });
    const deletedHistory = await service.events(ticket.id, 1, 100);
    assert.ok(
      deletedHistory.items.some(
        (event) => event.eventType === "TICKET_DELETED",
      ),
    );

    const listed = await service.list({
      page: 1,
      pageSize: 100,
      companyId: ids.company,
      search: `Excluir ${suffix}`,
      sortBy: "number",
      sortDirection: "asc",
    });
    assert.equal(
      listed.items.some((item) => item.id === ticket.id),
      false,
    );
    const stats = await service.stats({ companyId: ids.company });
    assert.equal(stats.total, beforeCount - 1);
    assert.equal(
      stats.byProvider.find((item) => item.id === ids.provider)?.count,
      beforeStats.byProvider.find((item) => item.id === ids.provider)!.count -
        1,
    );
    assert.equal(
      stats.byCompany.find((item) => item.id === ids.company)?.count,
      beforeStats.byCompany.find((item) => item.id === ids.company)!.count - 1,
    );
    assert.equal(
      stats.byReason.find((item) => item.id === ids.reason)?.count,
      beforeStats.byReason.find((item) => item.id === ids.reason)!.count - 1,
    );

    const csv = await service.export({ companyId: ids.company }, "csv");
    assert.equal(
      csv.buffer.toString("utf8").includes(`Excluir ${suffix}`),
      false,
    );
    const xlsx = await service.export({ companyId: ids.company }, "xlsx");
    const workbook = XLSX.read(xlsx.buffer, { type: "buffer" });
    const sheetName = workbook.SheetNames[0];
    assert.ok(sheetName);
    const sheet = workbook.Sheets[sheetName];
    assert.ok(sheet);
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1 });
    assert.equal(JSON.stringify(rows).includes(`Excluir ${suffix}`), false);

    const auditEvent = await prisma.ticketEvent.findFirst({
      where: { ticketId: ticket.id, eventType: "TICKET_DELETED" },
    });
    assert.ok(auditEvent);
    const persisted = await prisma.ticket.findUnique({
      where: { id: ticket.id },
    });
    assert.ok(persisted?.deletedAt);
    assert.equal(persisted?.deletedById, ids.user);
  });

  it("mantém distribuição por cliente/provedor/motivo e filtros de período coerentes", async () => {
    const openedAt = new Date(Date.now() - 2 * 86_400_000);
    const ticket = await create({ openedAt: openedAt.toISOString() });
    const from = openedAt.toISOString().slice(0, 10);
    const to = new Date().toISOString().slice(0, 10);
    const stats = await service.stats({
      companyId: ids.company,
      openedFrom: from,
      openedTo: to,
    });
    assert.ok(stats.total >= 1);
    assert.ok(stats.byProvider.some((item) => item.id === ids.provider));
    assert.ok(stats.byCompany.some((item) => item.id === ids.company));
    assert.ok(stats.byReason.some((item) => item.id === ids.reason));
    const list = await service.list({
      page: 1,
      pageSize: 100,
      companyId: ids.company,
      openedFrom: from,
      openedTo: to,
      sortBy: "number",
      sortDirection: "asc",
    });
    assert.equal(list.total, stats.total);
    assert.ok(list.items.some((item) => item.id === ticket.id));
  });
});
