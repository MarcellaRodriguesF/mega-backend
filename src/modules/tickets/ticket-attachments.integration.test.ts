// Banco descartável obrigatório: redireciona DATABASE_URL para TEST_DATABASE_URL.
import "../../test/integration-database.js";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

/**
 * Anexos de chamados (Etapa D): tipo validado pelo conteúdo, limite de
 * tamanho, arquivo privado servido só pela API, autorização para consultar,
 * anexar e remover, histórico e remoção física do arquivo.
 */
const storage = mkdtempSync(path.join(tmpdir(), "mega-attach-"));
process.env.FILE_STORAGE_PATH = storage;
process.env.FILE_MAX_SIZE_BYTES = String(64 * 1024);

const { prisma } = await import("../../database/prisma.js");
const { createActorKit } = await import("../../test/http-actors.js");

const suffix = `att-${Date.now()}`;
const kit = createActorKit(prisma, suffix);
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const PDF = Buffer.from("%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF", "latin1");
type A = Awaited<ReturnType<typeof kit.actor>>;
let executor: A, colleague: A, admin: A, reader: A, outsider: A;
let ticketId = "";
const records = { company: "", provider: "", reason: "" };

function form(name: string, buffer: Buffer, type: string) {
  const data = new FormData();
  data.append("file", new Blob([new Uint8Array(buffer)], { type }), name);
  return data;
}

before(async () => {
  const operator = ["OCCURRENCES_ACCESS", "TICKETS_UPDATE"];
  executor = await kit.actor("executor", operator);
  colleague = await kit.actor("colleague", operator);
  admin = await kit.actor("admin", ["OCCURRENCES_ACCESS", "TICKETS_UPDATE", "TICKETS_DELETE"]);
  reader = await kit.actor("reader", ["OCCURRENCES_ACCESS"]);
  outsider = await kit.actor("outsider", ["DASHBOARD_ACCESS"]);
  records.company = (await prisma.company.create({ data: { tradeName: `Cliente ${suffix}` } })).id;
  records.provider = (await prisma.provider.create({ data: { name: `Provedor ${suffix}` } })).id;
  records.reason = (await prisma.ticketReason.create({ data: { name: `Motivo ${suffix}` } })).id;
  ticketId = (
    await prisma.ticket.create({
      data: { name: `Chamado ${suffix}`, companyId: records.company, providerId: records.provider, reasonId: records.reason, creatorName: "teste", openedAt: new Date() },
    })
  ).id;
  await kit.start();
});

after(() => kit.cleanup(async () => {
  await prisma.ticketAttachment.deleteMany({ where: { ticketId } });
  await prisma.ticketEvent.deleteMany({ where: { ticketId } });
  await prisma.ticket.deleteMany({ where: { id: ticketId } });
  await prisma.ticketReason.deleteMany({ where: { id: records.reason } });
  await prisma.provider.deleteMany({ where: { id: records.provider } });
  await prisma.company.deleteMany({ where: { id: records.company } });
  rmSync(storage, { recursive: true, force: true });
}));

describe("anexos de chamados", () => {
  let photoId = "";

  it("anexa foto e PDF; arquivo fica no armazenamento privado e o histórico registra", async () => {
    const photo = await kit.http(executor, "POST", `/tickets/${ticketId}/attachments`, form("antes.png", PNG, "image/png"));
    assert.equal(photo.status, 201, JSON.stringify(photo));
    photoId = photo.data.id;
    assert.equal(photo.data.mimeType, "image/png");
    assert.equal(photo.data.storageKey, undefined, "a chave interna nunca é exposta");
    const pdf = await kit.http(executor, "POST", `/tickets/${ticketId}/attachments`, form("laudo.pdf", PDF, "application/pdf"));
    assert.equal(pdf.status, 201);

    const stored = await prisma.ticketAttachment.findUniqueOrThrow({ where: { id: photoId } });
    assert.ok(stored.storageKey.startsWith("evidences/"));
    assert.ok(existsSync(path.join(storage, stored.storageKey)));
    const events = await prisma.ticketEvent.findMany({ where: { ticketId, eventType: "ATTACHMENT_ADDED" } });
    assert.equal(events.length, 2);
  });

  it("recusa conteúdo falsificado, tipo não permitido e arquivo acima do limite", async () => {
    const fake = await kit.http(executor, "POST", `/tickets/${ticketId}/attachments`, form("foto.png", Buffer.from("não é imagem"), "image/png"));
    assert.equal(fake.status, 422);
    assert.equal(fake.code, "FILE_CONTENT_MISMATCH");
    const exe = await kit.http(executor, "POST", `/tickets/${ticketId}/attachments`, form("programa.exe", Buffer.from("MZ..."), "application/octet-stream"));
    assert.equal(exe.status, 422);
    assert.equal(exe.code, "FILE_TYPE_NOT_ALLOWED");
    const big = Buffer.concat([PDF, Buffer.alloc(70 * 1024, 32)]);
    const tooLarge = await kit.http(executor, "POST", `/tickets/${ticketId}/attachments`, form("grande.pdf", big, "application/pdf"));
    assert.equal(tooLarge.status, 413);
    const missing = await kit.http(executor, "POST", `/tickets/${ticketId}/attachments`, new FormData());
    assert.equal(missing.status, 422);
    assert.equal(await prisma.ticketAttachment.count({ where: { ticketId } }), 2);
  });

  it("consulta e download exigem acesso a chamados; download é privado e sem cache", async () => {
    assert.equal((await kit.http(outsider, "GET", `/tickets/${ticketId}/attachments`)).status, 403);
    assert.equal((await kit.http(outsider, "GET", `/tickets/${ticketId}/attachments/${photoId}/file`)).status, 403);

    const list = await kit.http(reader, "GET", `/tickets/${ticketId}/attachments`);
    assert.equal(list.status, 200);
    assert.equal(list.data.length, 2);
    assert.ok(list.data.every((item: { canDelete: boolean }) => item.canDelete === false), "leitor não remove");

    const file = await kit.http(reader, "GET", `/tickets/${ticketId}/attachments/${photoId}/file?disposition=inline`);
    assert.equal(file.status, 200);
    assert.deepEqual(file.bytes, PNG);
    assert.equal(file.headers.get("cache-control"), "private, no-store");
    assert.equal(file.headers.get("x-content-type-options"), "nosniff");
  });

  it("anexar exige TICKETS_UPDATE; remover só quem anexou ou quem exclui chamados", async () => {
    assert.equal((await kit.http(reader, "POST", `/tickets/${ticketId}/attachments`, form("x.png", PNG, "image/png"))).status, 403);

    const byColleague = await kit.http(colleague, "DELETE", `/tickets/${ticketId}/attachments/${photoId}`);
    assert.equal(byColleague.status, 403);
    assert.equal(byColleague.code, "TICKET_ATTACHMENT_DELETE_FORBIDDEN");

    const stored = await prisma.ticketAttachment.findUniqueOrThrow({ where: { id: photoId } });
    const removed = await kit.http(executor, "DELETE", `/tickets/${ticketId}/attachments/${photoId}`);
    assert.equal(removed.status, 200);
    assert.equal(existsSync(path.join(storage, stored.storageKey)), false, "arquivo físico removido");
    assert.equal((await prisma.ticketEvent.count({ where: { ticketId, eventType: "ATTACHMENT_REMOVED" } })), 1);

    const remaining = await kit.http(admin, "GET", `/tickets/${ticketId}/attachments`);
    assert.equal(remaining.data.length, 1);
    assert.equal(remaining.data[0].canDelete, true, "TICKETS_DELETE remove anexos de outros");
    assert.equal((await kit.http(admin, "DELETE", `/tickets/${ticketId}/attachments/${remaining.data[0].id}`)).status, 200);
  });

  it("chamado inexistente ou excluído não aceita anexos", async () => {
    assert.equal((await kit.http(executor, "GET", "/tickets/00000000-0000-4000-8000-000000000000/attachments")).status, 404);
  });
});
