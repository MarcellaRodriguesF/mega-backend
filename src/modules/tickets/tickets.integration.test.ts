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
  if (ids.user) await prisma.user.delete({ where: { id: ids.user } });
  if (ids.profile)
    await prisma.accessProfile.delete({ where: { id: ids.profile } });
  if (ids.reason)
    await prisma.ticketReason.delete({ where: { id: ids.reason } });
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
