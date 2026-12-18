// Banco descartável obrigatório: redireciona DATABASE_URL para TEST_DATABASE_URL.
import "../../test/integration-database.js";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, before, describe, it, mock } from "node:test";
import jwt from "jsonwebtoken";
import * as XLSX from "@e965/xlsx";
import { prisma } from "../../database/prisma.js";
import { AuthRepository } from "../auth/auth.repository.js";
import { AuthorizationRepository } from "../authorization/authorization.repository.js";

const secret = "tickets-http-audit-only-secret";
const suffix = `http-audit-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
const actorIds: string[] = [];
const profileIds: string[] = [];
const testUsers = new Map<string, { accessProfileId: string }>();
const grants = new Map<string, string[]>();
const createdTicketIds: string[] = [];
const idFor = (key: string) => userIds[key]!;
const userIds: Record<string, string> = {};
let companyId = "";
let unitId = "";
let providerId = "";
let reasonId = "";
let server: Server;
let baseUrl: string;
let disconnect: (() => Promise<void>) | undefined;

const profiles = {
  open: ["OCCURRENCES_ACCESS", "TICKETS_CREATE"],
  inProgress: ["OCCURRENCES_ACCESS", "TICKETS_CREATE", "TICKETS_CHANGE_STATUS"],
  closed: ["OCCURRENCES_ACCESS", "TICKETS_CREATE", "TICKETS_CLOSE"],
  updateOnly: ["OCCURRENCES_ACCESS", "TICKETS_UPDATE"],
  closeEditor: ["OCCURRENCES_ACCESS", "TICKETS_UPDATE", "TICKETS_CLOSE"],
  deleteOnly: ["OCCURRENCES_ACCESS", "TICKETS_DELETE"],
  history: ["OCCURRENCES_ACCESS", "TICKETS_HISTORY"],
  all: [
    "OCCURRENCES_ACCESS",
    "TICKETS_CREATE",
    "TICKETS_UPDATE",
    "TICKETS_CHANGE_STATUS",
    "TICKETS_CLOSE",
    "TICKETS_REOPEN",
    "TICKETS_DELETE",
    "TICKETS_HISTORY",
    "TICKETS_IMPORT",
    "TICKETS_EXPORT",
  ],
} as const;

before(async () => {
  process.env.DATABASE_URL = "postgresql://test:test@127.0.0.1:1/is-not-used";
  process.env.JWT_ACCESS_SECRET = secret;
  const { prisma: prismaClient } = await import("../../database/prisma.js");
  disconnect = () => prismaClient.$disconnect();

  const company = await prisma.company.create({
    data: { tradeName: `HTTP Audit Company ${suffix}` },
  });
  companyId = company.id;
  const unit = await prisma.unit.create({
    data: { companyId, name: `HTTP Audit Unit ${suffix}`, type: "USINA" },
  });
  unitId = unit.id;
  const provider = await prisma.provider.create({
    data: { name: `HTTP Audit Provider ${suffix}` },
  });
  providerId = provider.id;
  const reason = await prisma.ticketReason.create({
    data: { name: `HTTP Audit Reason ${suffix}` },
  });
  reasonId = reason.id;

  for (const [key, permissionCodes] of Object.entries(profiles)) {
    const profile = await prisma.accessProfile.create({
      data: { name: `HTTP Audit ${key} ${suffix}` },
    });
    profileIds.push(profile.id);
    grants.set(profile.id, [...permissionCodes]);
    const user = await prisma.user.create({
      data: {
        email: `${key}-${suffix}@mega.local`,
        passwordHash: "integration-test-only",
        accessProfileId: profile.id,
        name: `HTTP Auditor ${key}`,
      },
    });
    actorIds.push(user.id);
    userIds[key] = user.id;
    testUsers.set(user.id, { accessProfileId: profile.id });
  }

  // Sessão ativa simulada ("session-<usuário>"): o perfil vem do banco, nunca do token.
  mock.method(AuthRepository.prototype, "findSessionForAuth", async (sessionId: string) => {
    const id = sessionId.replace(/^session-/, "");
    const user = testUsers.get(id);
    return user
      ? {
          id: sessionId,
          userId: id,
          expiresAt: new Date(Date.now() + 60_000),
          revokedAt: null,
          user: {
            id,
            status: "ACTIVE",
            accessProfileId: user.accessProfileId,
            accessProfile: { status: "ACTIVE" },
          },
        }
      : null;
  });
  mock.method(
    AuthorizationRepository.prototype,
    "hasPermission",
    async (profileId: string, permissionCode: string) =>
      grants.get(profileId)?.includes(permissionCode) ?? false,
  );

  const { app } = await import("../../app.js");
  server = await new Promise<Server>((resolve, reject) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
    listener.once("error", reject);
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  baseUrl = `http://127.0.0.1:${address.port}/api/v1/tickets`;
});

after(async () => {
  try {
    if (server) {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
    const tickets = await prisma.ticket.findMany({
      where: { createdById: { in: actorIds } },
      select: { id: true },
    });
    const ticketIds = [
      ...new Set([...createdTicketIds, ...tickets.map(({ id }) => id)]),
    ];
    if (ticketIds.length) {
      await prisma.ticketEvent.deleteMany({
        where: { ticketId: { in: ticketIds } },
      });
      await prisma.ticket.deleteMany({ where: { id: { in: ticketIds } } });
    }
    if (actorIds.length)
      await prisma.user.deleteMany({ where: { id: { in: actorIds } } });
    if (profileIds.length)
      await prisma.accessProfile.deleteMany({
        where: { id: { in: profileIds } },
      });
    if (reasonId) await prisma.ticketReason.delete({ where: { id: reasonId } });
    if (unitId) await prisma.unit.delete({ where: { id: unitId } });
    if (companyId) await prisma.company.delete({ where: { id: companyId } });
    if (providerId) await prisma.provider.delete({ where: { id: providerId } });
  } finally {
    mock.restoreAll();
    await disconnect?.();
    delete process.env.DATABASE_URL;
    delete process.env.JWT_ACCESS_SECRET;
  }
});

function token(key: keyof typeof profiles) {
  return jwt.sign(
    { accessProfileId: "untrusted-jwt-profile", sid: `session-${idFor(key)}`, typ: "access" },
    secret,
    { subject: idFor(key) },
  );
}

async function request(
  key: keyof typeof profiles,
  path: string,
  options: { method?: string; body?: Record<string, unknown> } = {},
) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? "GET",
    headers: {
      authorization: `Bearer ${token(key)}`,
      ...(options.body ? { "content-type": "application/json" } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  });
  const body = response.status === 204 ? null : await response.json();
  return { status: response.status, body };
}

function ticketBody(name: string, extra: Record<string, unknown> = {}) {
  return {
    name,
    companyId,
    unitId,
    providerId,
    reasonId,
    openedAt: "2026-12-01T10:00:00.000Z",
    ...extra,
  };
}

describe("auditoria HTTP PostgreSQL: criação, transições, consultas e exclusão", () => {
  it("autoriza status inicial por permissão e persiste os três estados", async () => {
    const deniedInProgress = await request("open", "/", {
      method: "POST",
      body: ticketBody(`denied in progress ${suffix}`, {
        status: "IN_PROGRESS",
      }),
    });
    assert.equal(deniedInProgress.status, 403);

    const deniedClosed = await request("open", "/", {
      method: "POST",
      body: ticketBody(`denied closed ${suffix}`, { status: "CLOSED" }),
    });
    assert.equal(deniedClosed.status, 403);

    for (const [profile, status, closedAt] of [
      ["open", "OPEN", undefined],
      ["inProgress", "IN_PROGRESS", undefined],
      ["closed", "CLOSED", "2026-12-02T10:00:00.000Z"],
    ] as const) {
      const result = await request(profile, "/", {
        method: "POST",
        body: ticketBody(`HTTP ${status} ${suffix}`, {
          description: null,
          status,
          ...(closedAt ? { closedAt } : {}),
        }),
      });
      assert.equal(result.status, 201);
      assert.equal(result.body.data.status, status);
      assert.equal(result.body.data.description, null);
      assert.ok(result.body.data.number);
      createdTicketIds.push(result.body.data.id);
    }
  });

  it("nega alteração de closedAt sem TICKETS_CLOSE e permite edição com permissão", async () => {
    const createResult = await request("closed", "/", {
      method: "POST",
      body: ticketBody(`HTTP closed date ${suffix}`, {
        status: "CLOSED",
        closedAt: "2026-12-03T10:00:00.000Z",
      }),
    });
    assert.equal(createResult.status, 201);
    const ticketId = createResult.body.data.id as string;
    createdTicketIds.push(ticketId);

    const forbidden = await request("updateOnly", `/${ticketId}`, {
      method: "PATCH",
      body: { closedAt: "2026-12-04T10:00:00.000Z" },
    });
    assert.equal(forbidden.status, 403);

    const allowed = await request("closeEditor", `/${ticketId}`, {
      method: "PATCH",
      body: { closedAt: "2026-12-04T10:00:00.000Z" },
    });
    assert.equal(allowed.status, 200);
    assert.equal(allowed.body.data.closedAt, "2026-12-04T10:00:00.000Z");
  });

  it("lista, agrega, reabre, conclui, exclui e mantém acesso ao histórico via API", async () => {
    const created = await request("all", "/", {
      method: "POST",
      body: ticketBody(`HTTP lifecycle ${suffix}`, {
        description: null,
        status: "OPEN",
      }),
    });
    assert.equal(created.status, 201);
    const ticketId = created.body.data.id as string;
    createdTicketIds.push(ticketId);

    const list = await request(
      "all",
      `/?search=${encodeURIComponent(`HTTP lifecycle ${suffix}`)}`,
    );
    assert.equal(list.status, 200);
    assert.ok(
      list.body.data.items.some(
        (ticket: { id: string }) => ticket.id === ticketId,
      ),
    );
    const statsQuery = `companyId=${companyId}&openedFrom=2026-12-01&openedTo=2026-12-10`;
    const stats = await request("all", `/stats?${statsQuery}`);
    assert.equal(stats.status, 200);
    assert.ok(stats.body.data.total >= 1);
    assert.ok(
      stats.body.data.byProvider.some(
        (item: { id: string }) => item.id === providerId,
      ),
    );
    assert.ok(
      stats.body.data.byCompany.some(
        (item: { id: string }) => item.id === companyId,
      ),
    );
    assert.ok(
      stats.body.data.byReason.some(
        (item: { id: string }) => item.id === reasonId,
      ),
    );

    const csvExport = await fetch(
      `${baseUrl}/export?format=csv&companyId=${companyId}`,
      {
        headers: { authorization: `Bearer ${token("all")}` },
      },
    );
    assert.equal(csvExport.status, 200);
    assert.ok((await csvExport.text()).includes(`HTTP lifecycle ${suffix}`));
    const xlsxExport = await fetch(
      `${baseUrl}/export?format=xlsx&companyId=${companyId}`,
      {
        headers: { authorization: `Bearer ${token("all")}` },
      },
    );
    assert.equal(xlsxExport.status, 200);
    const exportWorkbook = XLSX.read(
      Buffer.from(await xlsxExport.arrayBuffer()),
      { type: "buffer" },
    );
    const exportSheetName = exportWorkbook.SheetNames[0];
    assert.ok(exportSheetName);
    const exportSheet = exportWorkbook.Sheets[exportSheetName];
    assert.ok(exportSheet);
    assert.ok(
      JSON.stringify(
        XLSX.utils.sheet_to_json(exportSheet, { header: 1 }),
      ).includes(`HTTP lifecycle ${suffix}`),
    );

    const importName = `HTTP import ${suffix}`;
    const csvFile = [
      "Nome,Descrição,Cliente,Unidade,Provedor,Motivo,Status,Data de abertura,Data de conclusão",
      `${importName},,HTTP Audit Company ${suffix},,HTTP Audit Provider ${suffix},HTTP Audit Reason ${suffix},CONCLUÍDO,2026-12-01,2026-12-02`,
    ].join("\r\n");
    const form = new FormData();
    form.append("file", new Blob([csvFile], { type: "text/csv" }), "audit.csv");
    const previewResponse = await fetch(`${baseUrl}/import/preview`, {
      method: "POST",
      headers: { authorization: `Bearer ${token("all")}` },
      body: form,
    });
    assert.equal(previewResponse.status, 200);
    const previewBody = await previewResponse.json();
    assert.equal(previewBody.data.validRows, 1);
    const importForm = new FormData();
    importForm.append(
      "file",
      new Blob([csvFile], { type: "text/csv" }),
      "audit.csv",
    );
    const importResponse = await fetch(`${baseUrl}/import`, {
      method: "POST",
      headers: { authorization: `Bearer ${token("all")}` },
      body: importForm,
    });
    assert.equal(importResponse.status, 200);
    const importBody = await importResponse.json();
    assert.equal(importBody.data.imported, 1);
    const importedTicket = await prisma.ticket.findFirst({
      where: { name: importName },
    });
    assert.ok(importedTicket);
    assert.equal(importedTicket.description, null);
    assert.equal(importedTicket.status, "CLOSED");
    const statsAfterImport = await request("all", `/stats?${statsQuery}`);
    assert.equal(statsAfterImport.status, 200);

    assert.equal(
      (await request("all", `/${ticketId}/start`, { method: "POST", body: {} }))
        .status,
      200,
    );
    assert.equal(
      (
        await request("all", `/${ticketId}/close`, {
          method: "POST",
          body: { closedAt: "2026-12-02T10:00:00.000Z", reason: "Resolvido" },
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await request("all", `/${ticketId}/reopen`, {
          method: "POST",
          body: { reason: "Reabertura de auditoria" },
        })
      ).status,
      200,
    );
    assert.equal(
      (await request("all", `/${ticketId}/start`, { method: "POST", body: {} }))
        .status,
      200,
    );
    assert.equal(
      (
        await request("all", `/${ticketId}/close`, {
          method: "POST",
          body: { closedAt: "2026-12-05T10:00:00.000Z" },
        })
      ).status,
      200,
    );

    const beforeDeleteHistory = await request(
      "history",
      `/${ticketId}/events?page=1&pageSize=100`,
    );
    assert.equal(beforeDeleteHistory.status, 200);
    assert.equal(
      beforeDeleteHistory.body.data.items.filter(
        (event: { eventType: string }) => event.eventType === "TICKET_CLOSED",
      ).length,
      2,
    );
    assert.equal(
      beforeDeleteHistory.body.data.items.filter(
        (event: { eventType: string }) => event.eventType === "TICKET_REOPENED",
      ).length,
      1,
    );

    assert.equal(
      (await request("updateOnly", `/${ticketId}`, { method: "DELETE" }))
        .status,
      403,
    );
    assert.equal(
      (await request("all", `/${ticketId}`, { method: "DELETE" })).status,
      200,
    );
    assert.equal((await request("all", `/${ticketId}`)).status, 404);
    const listAfterDelete = await request(
      "all",
      `/?search=${encodeURIComponent(`HTTP lifecycle ${suffix}`)}`,
    );
    assert.equal(listAfterDelete.status, 200);
    assert.equal(
      listAfterDelete.body.data.items.some(
        (ticket: { id: string }) => ticket.id === ticketId,
      ),
      false,
    );
    const statsAfterDelete = await request("all", `/stats?${statsQuery}`);
    assert.equal(
      statsAfterDelete.body.data.total,
      statsAfterImport.body.data.total - 1,
    );
    const deletedHistory = await request(
      "history",
      `/${ticketId}/events?page=1&pageSize=100`,
    );
    assert.equal(deletedHistory.status, 200);
    assert.ok(
      deletedHistory.body.data.items.some(
        (event: { eventType: string }) => event.eventType === "TICKET_DELETED",
      ),
    );
  });
});
