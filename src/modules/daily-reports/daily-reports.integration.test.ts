// Banco descartável obrigatório: redireciona DATABASE_URL para TEST_DATABASE_URL.
import "../../test/integration-database.js";
import "../../test/fixed-clock.js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { after, before, describe, it } from "node:test";

/**
 * Diário de Obra (mega_test): numeração geral, vínculos opcionais (cliente e
 * implantação), salvamento progressivo, hierarquia, evolução, fotos, aprovação,
 * retificação, PDF, permissões e isolamento por obra.
 * Arquivos vão para um diretório temporário, nunca para o storage de desenvolvimento.
 */
const storageDir = await mkdtemp(path.join(tmpdir(), "mega-rdo-"));
process.env.FILE_STORAGE_PATH = storageDir;
process.env.CORS_ORIGINS = "http://frontend.rdo.test";

const { prisma } = await import("../../database/prisma.js");
const { ApiError } = await import("../../shared/http/api-error.js");
const { DailyReportsService } = await import("./daily-reports.service.js");
const { signAccessToken } = await import("../auth/auth.tokens.js");
type SaveInput = import("./daily-reports.schemas.js").SaveDailyReportContentInput;
type ActivityInput = SaveInput["activities"][number];
type CreateInput = import("./daily-reports.schemas.js").CreateDailyReportInput;

const suffix = `rdo-${Date.now()}`;
const service = new DailyReportsService();

type Actor = { id: string; accessProfileId: string };
const actors = {} as Record<"filler" | "filler2" | "approver" | "manager" | "reader" | "responsible", Actor>;
const created = { users: [] as string[], profiles: [] as string[], implementations: [] as string[], conditions: [] as string[], companies: [] as string[] };
let server: Server;
let base = "";
let sunny = "";
let rainy = "";

const rejectsWith = (code: string) => (error: unknown) => error instanceof ApiError && error.code === code;

async function makeActor(key: keyof typeof actors, codes: string[]) {
  const permissions = await prisma.permission.findMany({ where: { code: { in: codes } } });
  assert.equal(permissions.length, codes.length, `permissões presentes no catálogo (migration aplicada): ${codes.join(", ")}`);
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

async function makeImplementation(key: string, status: "IN_PROGRESS" | "WAITING_RECEIPT" | "COMPLETED" = "IN_PROGRESS", companyId: string | null = null) {
  const implementation = await prisma.implementation.create({
    data: { name: `${key} ${suffix}`, status, receivedAt: status === "WAITING_RECEIPT" ? null : new Date(), responsibleUserId: actors.responsible.id, companyId },
  });
  created.implementations.push(implementation.id);
  return implementation.id;
}

async function makeCompany(key: string) {
  const company = await prisma.company.create({ data: { tradeName: `${key} ${suffix}`, corporateName: `${key} ${suffix} S/A` } });
  created.companies.push(company.id);
  return company.id;
}

/** Abertura com os vínculos opcionais em branco por padrão. */
const open = (input: Partial<CreateInput> & { reportDate: string }, actor: Actor = actors.filler) =>
  service.create({ companyId: null, implementationId: null, workName: null, copyLaborFromPrevious: false, ...input }, actor);

async function http(actor: Actor, method: string, url: string, body?: unknown) {
  const session = await prisma.authSession.create({
    data: { userId: actor.id, currentTokenHash: `${suffix}-${Math.random()}`, expiresAt: new Date(Date.now() + 600_000) },
  });
  const token = signAccessToken({ userId: actor.id, sessionId: session.id, accessProfileId: actor.accessProfileId });
  const res = await fetch(`${base}/api/v1${url}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const contentType = res.headers.get("content-type") ?? "";
  if (contentType.includes("application/pdf")) return { status: res.status, code: undefined, pdf: Buffer.from(await res.arrayBuffer()) };
  const json = (await res.json().catch(() => ({}))) as { error?: { code?: string } };
  return { status: res.status, code: json.error?.code, pdf: null as Buffer | null };
}

/** PNG válido pequeno (o PDF incorpora de verdade). */
function png(width: number, height: number) {
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buffer: Buffer) => {
    let c = 0xffffffff;
    for (const byte of buffer) c = table[(c ^ byte) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const typed = Buffer.concat([Buffer.from(type), data]);
    const checksum = Buffer.alloc(4);
    checksum.writeUInt32BE(crc(typed));
    return Buffer.concat([length, typed, checksum]);
  };
  const raw = Buffer.alloc((width * 3 + 1) * height, 120);
  for (let y = 0; y < height; y += 1) raw[y * (width * 3 + 1)] = 0;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const photoFields = (overrides: Record<string, unknown> = {}) => ({
  caption: null,
  locationLabel: null,
  dailyReportActivityId: null,
  takenAt: null,
  clientRequestId: null,
  width: null,
  height: null,
  ...overrides,
});

/** Conteúdo completo para salvar, mantendo versão e vínculos atuais do diário (sobrescrevíveis em `extra`). */
async function content(reportId: string, activities: ActivityInput[], extra: Partial<SaveInput> = {}): Promise<SaveInput> {
  const row = await prisma.dailyReport.findUniqueOrThrow({ where: { id: reportId }, select: { version: true, companyId: true, implementationId: true, workName: true } });
  return {
    version: row.version,
    companyId: row.companyId,
    implementationId: row.implementationId,
    workName: row.workName,
    ...baseContent(),
    activities,
    ...extra,
  };
}

const baseContent = () => ({
  morningConditionId: sunny,
  afternoonConditionId: rainy,
  weatherNotes: null,
  notes: null,
  labor: [
    { role: "Técnico de instalação I", quantity: 1, userId: null, providerId: null, professionalName: "Jonathas", companyName: null, notes: null },
    { role: "Líder técnico", quantity: 1, userId: actors.filler.id, providerId: null, professionalName: null, companyName: null, notes: null },
  ],
});

const activity = (id: string, name: string, overrides: Partial<ActivityInput> = {}): ActivityInput => ({
  id,
  parentId: null,
  activityId: null,
  name,
  description: null,
  status: "COMPLETED",
  plannedQuantity: 0,
  executedQuantity: 1,
  unit: null,
  progressPercent: null,
  progressManual: false,
  notes: null,
  ...overrides,
});

const FILL = ["DAILY_REPORTS_ACCESS", "DAILY_REPORTS_EDIT", "IMPLEMENTATIONS_ACCESS"];

before(async () => {
  await makeActor("responsible", ["IMPLEMENTATIONS_ACCESS", "DAILY_REPORTS_ACCESS"]);
  await makeActor("filler", FILL);
  await makeActor("filler2", FILL);
  await makeActor("approver", ["DAILY_REPORTS_ACCESS", "DAILY_REPORTS_APPROVE", "DAILY_REPORTS_RECTIFY"]);
  await makeActor("manager", [...FILL, "DAILY_REPORTS_MANAGE", "DAILY_REPORTS_ADJUST_PROGRESS"]);
  await makeActor("reader", ["DAILY_REPORTS_ACCESS"]);
  const sun = await prisma.dailyReportWeatherCondition.create({ data: { name: `Claro ${suffix}`, workable: true } });
  const rain = await prisma.dailyReportWeatherCondition.create({ data: { name: `Chuvoso ${suffix}`, workable: false } });
  created.conditions.push(sun.id, rain.id);
  sunny = sun.id;
  rainy = rain.id;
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
    await prisma.notification.deleteMany({ where: { userId: { in: created.users } } });
    await prisma.dailyReport.deleteMany({ where: { OR: [{ implementationId: { in: created.implementations } }, { createdById: { in: created.users } }] } });
    await prisma.activity.deleteMany({ where: { implementationId: { in: created.implementations } } });
    await prisma.implementation.deleteMany({ where: { id: { in: created.implementations } } });
    await prisma.company.deleteMany({ where: { id: { in: created.companies } } });
    await prisma.dailyReportWeatherCondition.deleteMany({ where: { id: { in: created.conditions } } });
    await prisma.authSession.deleteMany({ where: { userId: { in: created.users } } });
    await prisma.user.deleteMany({ where: { id: { in: created.users } } });
    await prisma.profilePermission.deleteMany({ where: { accessProfileId: { in: created.profiles } } });
    await prisma.accessProfile.deleteMany({ where: { id: { in: created.profiles } } });
  } finally {
    await prisma.$disconnect();
    await rm(storageDir, { recursive: true, force: true });
  }
});

describe("abertura e numeração", () => {
  it("numera em sequência única geral, sem duplicidade em aberturas simultâneas", async () => {
    const first = await makeImplementation("Numeração A");
    const second = await makeImplementation("Numeração B");
    const dates = ["2026-08-01", "2026-08-02", "2026-08-03", "2026-08-04", "2026-08-05"];
    const results = await Promise.all([
      ...dates.map((reportDate) => open({ implementationId: first, reportDate })),
      open({ implementationId: second, reportDate: "2026-08-01" }),
      open({ reportDate: "2026-08-01" }),
    ]);
    const numbers = results.map((report) => report.number).sort((a, b) => a - b);
    assert.equal(new Set(numbers).size, numbers.length, "sem duplicidade");
    assert.deepEqual(numbers, numbers.map((_, index) => numbers[0]! + index), "sequência contínua, independente da obra");
    assert.equal(results[0]!.status, "DRAFT");
  });

  it("abre sem cliente nem implantação e permite vários diários no mesmo dia", async () => {
    const a = await open({ reportDate: "2026-08-05" });
    const b = await open({ reportDate: "2026-08-05", workName: "Manutenção CFTV UFVs" });
    assert.notEqual(a.number, b.number);
    assert.equal(a.implementation, null);
    assert.equal(a.company, null);
    assert.equal(a.workLabel, null);
    assert.equal(b.workLabel, "Manutenção CFTV UFVs");
    const implementationId = await makeImplementation("Mesmo dia");
    await open({ implementationId, reportDate: "2026-08-05" });
    await open({ implementationId, reportDate: "2026-08-05" });
  });

  it("herda cliente e obra da implantação e recusa cliente divergente", async () => {
    const companyId = await makeCompany("ALSOL");
    const otherCompany = await makeCompany("Outro cliente");
    const implementationId = await makeImplementation("UFV Uberaba", "IN_PROGRESS", companyId);
    const report = await open({ implementationId, reportDate: "2026-08-05" });
    assert.equal(report.company?.id, companyId);
    assert.equal(report.workName, `UFV Uberaba ${suffix}`, "obra/serviço preenchida com o nome da implantação");
    const onlyCompany = await open({ companyId, reportDate: "2026-08-05" });
    assert.equal(onlyCompany.company?.id, companyId);
    assert.equal(onlyCompany.implementation, null);
    await assert.rejects(() => open({ companyId: otherCompany, implementationId, reportDate: "2026-08-05" }), rejectsWith("DAILY_REPORT_COMPANY_MISMATCH"));
  });

  it("recusa data futura e implantação aguardando recebimento", async () => {
    await assert.rejects(() => open({ reportDate: "2999-01-01" }), rejectsWith("DAILY_REPORT_FUTURE_DATE"));
    const waiting = await makeImplementation("Aguardando", "WAITING_RECEIPT");
    await assert.rejects(() => open({ implementationId: waiting, reportDate: "2026-08-05" }), rejectsWith("IMPLEMENTATION_RECEIPT_REQUIRED"));
  });

  it("exclui rascunho logicamente e não reaproveita o número", async () => {
    const draft = await open({ reportDate: "2026-08-01" });
    await assert.rejects(() => service.delete(draft.id, actors.filler2), rejectsWith("FORBIDDEN"));
    await service.delete(draft.id, actors.filler);
    await assert.rejects(() => service.findById(draft.id, actors.filler), rejectsWith("DAILY_REPORT_NOT_FOUND"));
    const next = await open({ reportDate: "2026-08-01" });
    assert.ok(next.number > draft.number, "o número excluído não volta");
  });

  it("copia a mão de obra do último diário da mesma obra (implantação, cliente ou diários sem vínculo do próprio usuário)", async () => {
    const id = await makeImplementation("Cópia de equipe");
    const first = await open({ implementationId: id, reportDate: "2026-08-01" });
    await service.saveContent(first.id, await content(first.id, []), actors.filler);
    const previous = await service.previousLabor({ implementationId: id }, actors.filler);
    assert.equal(previous?.number, first.number);
    assert.equal(previous?.workers, 2);
    const second = await open({ implementationId: id, reportDate: "2026-08-02", copyLaborFromPrevious: true });
    assert.equal(second.labor.length, 2);
    assert.equal(second.status, "IN_PROGRESS");

    // Sem vínculo: só os diários sem vínculo do próprio usuário contam.
    assert.equal(await service.previousLabor({}, actors.filler2), null);
    const loose = await open({ reportDate: "2026-08-01" }, actors.filler2);
    await service.saveContent(loose.id, await content(loose.id, []), actors.filler2);
    const copied = await open({ reportDate: "2026-08-02", copyLaborFromPrevious: true }, actors.filler2);
    assert.equal(copied.labor.length, 2);
  });
});

describe("vínculos editáveis e histórico próprio", () => {
  it("vincula a implantação depois, registra no histórico do diário e espelha na obra", async () => {
    const report = await open({ reportDate: "2026-08-06" });
    const implementationId = await makeImplementation("Vínculo posterior");
    const planned = await prisma.activity.create({ data: { name: `Planejada vínculo ${suffix}`, implementationId } });

    // Sem implantação não há atividade planejada para relacionar.
    await assert.rejects(
      async () => service.saveContent(report.id, await content(report.id, [activity(randomUUID(), "X", { activityId: planned.id })]), actors.filler),
      rejectsWith("DAILY_REPORT_INVALID_PLANNED_ACTIVITY"),
    );

    const linked = await service.saveContent(report.id, await content(report.id, [activity(randomUUID(), "X", { activityId: planned.id })], { implementationId, workName: "Obra X" }), actors.filler);
    assert.equal(linked.implementation?.id, implementationId);
    assert.equal(linked.workLabel, "Obra X");

    const history = await service.history(report.id, 1, 50);
    assert.deepEqual(history.items.map((item) => item.eventType).sort(), ["DAILY_REPORT_CREATED", "DAILY_REPORT_LINKS_CHANGED"]);
    const mirrored = await prisma.implementationEvent.count({ where: { implementationId, entityType: "DAILY_REPORT", entityId: report.id } });
    assert.equal(mirrored, 1, "a alteração de vínculo aparece no histórico da obra");
  });
});

describe("salvamento progressivo, hierarquia e evolução", () => {
  let implementationId = "";
  let reportId = "";
  let plannedId = "";
  const rootId = randomUUID();
  const childA = randomUUID();
  const childB = randomUUID();

  before(async () => {
    implementationId = await makeImplementation("Preenchimento");
    const planned = await prisma.activity.create({ data: { name: `Manutenção CFTV ${suffix}`, implementationId } });
    plannedId = planned.id;
    reportId = (await open({ implementationId, reportDate: "2026-08-10" })).id;
  });

  it("grava mão de obra e atividades hierárquicas, calcula evolução e tira do rascunho", async () => {
    const saved = await service.saveContent(
      reportId,
      await content(reportId, [
        activity(rootId, "UFV PEDRINÓPOLIS 2", { description: "Manutenção CFTV", activityId: plannedId }),
        activity(childA, "PTZ 01", { parentId: rootId, description: "Substituição cabo de rede PTZ01" }),
        activity(childB, "CP13", { parentId: rootId, status: "IN_PROGRESS", plannedQuantity: 10, executedQuantity: 4.5 }),
      ]),
      actors.filler,
    );
    assert.equal(saved.status, "IN_PROGRESS");
    assert.equal(saved.version, 2);
    assert.deepEqual(saved.activities.map((item) => item.code), ["1", "1.1", "1.2"]);
    assert.deepEqual(saved.activities.map((item) => item.progressPercent), [100, 100, 45]);
    assert.equal(saved.activities[0]!.plannedActivity?.id, plannedId);
    assert.equal(saved.weather.afternoon?.workable, false);
    assert.equal(saved.totals.workers, 2);
    const planned = await prisma.activity.findUniqueOrThrow({ where: { id: plannedId } });
    assert.equal(planned.status, "NOT_STARTED", "o diário não altera a atividade planejada");
  });

  it("recusa versão desatualizada (outra aba/dispositivo)", async () => {
    await assert.rejects(async () => service.saveContent(reportId, await content(reportId, [], { version: 1 }), actors.filler), rejectsWith("DAILY_REPORT_VERSION_CONFLICT"));
  });

  it("recusa estrutura inválida e atividade planejada de outra obra", async () => {
    const otherImplementation = await makeImplementation("Outra obra");
    const foreign = await prisma.activity.create({ data: { name: `Estrangeira ${suffix}`, implementationId: otherImplementation } });
    await assert.rejects(async () => service.saveContent(reportId, await content(reportId, [activity(randomUUID(), "Filha órfã", { parentId: randomUUID() })]), actors.filler), rejectsWith("DAILY_REPORT_INVALID_ACTIVITIES"));
    await assert.rejects(async () => service.saveContent(reportId, await content(reportId, [activity(randomUUID(), "X", { activityId: foreign.id })]), actors.filler), rejectsWith("DAILY_REPORT_INVALID_PLANNED_ACTIVITY"));
  });

  it("ajuste manual da evolução calculada exige permissão", async () => {
    const manual = [activity(rootId, "UFV PEDRINÓPOLIS 2"), activity(childB, "CP13", { parentId: rootId, status: "IN_PROGRESS", plannedQuantity: 10, executedQuantity: 4.5, progressPercent: 60, progressManual: true })];
    await assert.rejects(async () => service.saveContent(reportId, await content(reportId, manual), actors.filler), rejectsWith("DAILY_REPORT_PROGRESS_OVERRIDE_FORBIDDEN"));
    const saved = await service.saveContent(reportId, await content(reportId, manual), actors.manager);
    const cp13 = saved.activities.find((item) => item.id === childB)!;
    assert.equal(cp13.progressPercent, 60);
    assert.equal(cp13.progressManual, true);
    // Outro usuário salva sem mexer no ajuste: preservado.
    const kept = await service.saveContent(reportId, await content(reportId, manual), actors.filler);
    assert.equal(kept.activities.find((item) => item.id === childB)!.progressPercent, 60);
  });
});

describe("fotografias", () => {
  let reportId = "";
  let activityId = "";

  before(async () => {
    const implementationId = await makeImplementation("Fotos");
    reportId = (await open({ implementationId, reportDate: "2026-08-05" })).id;
    activityId = randomUUID();
    await service.saveContent(reportId, await content(reportId, [activity(activityId, "UFV UBERABA 1 E 2")]), actors.filler);
  });

  it("aceita JPEG/PNG vinculados à atividade e é idempotente por clientRequestId", async () => {
    const clientRequestId = randomUUID();
    const fields = photoFields({ caption: "Caixa de passagem", dailyReportActivityId: activityId, clientRequestId, takenAt: new Date("2026-08-05T13:00:00Z") });
    const first = await service.addPhoto(reportId, fields, { buffer: png(40, 30), originalName: "foto.png" }, actors.filler);
    const again = await service.addPhoto(reportId, fields, { buffer: png(40, 30), originalName: "foto.png" }, actors.filler);
    assert.equal(again.id, first.id);
    assert.equal(await prisma.dailyReportPhoto.count({ where: { dailyReportId: reportId } }), 1);
    const detail = await service.findById(reportId, actors.filler);
    assert.equal(detail.photoGroups[0]?.title, "UFV UBERABA 1 E 2");
  });

  it("recusa formatos que o PDF não incorpora e conteúdo falso", async () => {
    const gif = Buffer.from("GIF89a\x01\x00\x01\x00\x00\x00\x00;", "latin1");
    await assert.rejects(() => service.addPhoto(reportId, photoFields(), { buffer: gif, originalName: "x.gif" }, actors.filler), rejectsWith("DAILY_REPORT_PHOTO_TYPE"));
    await assert.rejects(() => service.addPhoto(reportId, photoFields(), { buffer: Buffer.from("not an image"), originalName: "x.jpg" }, actors.filler), rejectsWith("FILE_CONTENT_MISMATCH"));
  });

  it("só quem enviou ou a gestão remove a foto; remoção é lógica", async () => {
    const photo = await service.addPhoto(reportId, photoFields({ locationLabel: "Portaria" }), { buffer: png(20, 20), originalName: "p.png" }, actors.filler);
    await assert.rejects(() => service.deletePhoto(reportId, photo.id, actors.filler2), rejectsWith("FORBIDDEN"));
    await service.deletePhoto(reportId, photo.id, actors.manager);
    const row = await prisma.dailyReportPhoto.findUniqueOrThrow({ where: { id: photo.id } });
    assert.ok(row.deletedAt, "registro preservado");
    await assert.rejects(() => service.openPhoto(reportId, photo.id), rejectsWith("DAILY_REPORT_PHOTO_NOT_FOUND"));
  });
});

describe("aprovação, reprovação e retificação", () => {
  let implementationId = "";
  let reportId = "";
  const rootId = randomUUID();

  before(async () => {
    implementationId = await makeImplementation("Aprovação");
    reportId = (await open({ implementationId, reportDate: "2026-08-05" })).id;
  });

  it("não envia incompleto; envia completo, trava edição e notifica o responsável da obra", async () => {
    await assert.rejects(() => service.submit(reportId, actors.filler), rejectsWith("DAILY_REPORT_INCOMPLETE"));
    await service.saveContent(reportId, await content(reportId, [activity(rootId, "UFV UBERABA 1 E 2")]), actors.filler);
    const submitted = await service.submit(reportId, actors.filler);
    assert.equal(submitted.status, "IN_REVIEW");
    assert.equal(submitted.actions.edit.allowed, false);
    await assert.rejects(async () => service.saveContent(reportId, await content(reportId, []), actors.filler), rejectsWith("DAILY_REPORT_INVALID_STATUS"));
    const notification = await prisma.notification.findFirst({ where: { userId: actors.responsible.id, entityId: reportId, type: "DAILY_REPORT_SUBMITTED" } });
    assert.ok(notification, "responsável geral avisado");
  });

  it("reprovação exige justificativa (HTTP 422) e devolve para correção", async () => {
    const noReason = await http(actors.approver, "POST", `/daily-reports/${reportId}/reject`, { reason: "" });
    assert.equal(noReason.status, 422);
    const rejected = await service.reject(reportId, "Faltam fotos da cerca norte.", actors.approver);
    assert.equal(rejected.status, "REJECTED");
    assert.equal(rejected.rejectedReason, "Faltam fotos da cerca norte.");
    const forFiller = await service.findById(reportId, actors.filler);
    assert.equal(forFiller.actions.edit.allowed, true);
    assert.equal(forFiller.actions.delete.allowed, false, "já enviado: não pode ser excluído");
  });

  it("aprova, congela o conteúdo e bloqueia alterações e fotos", async () => {
    await service.submit(reportId, actors.filler);
    const approved = await service.approve(reportId, null, actors.approver);
    assert.equal(approved.status, "APPROVED");
    assert.equal(approved.revision, 0);
    assert.equal(approved.approvedBy?.name, `approver ${suffix}`);
    await assert.rejects(() => service.addPhoto(reportId, photoFields(), { buffer: png(10, 10), originalName: "a.png" }, actors.filler), rejectsWith("DAILY_REPORT_INVALID_STATUS"));
    const revisions = await service.revisions(reportId);
    assert.equal(revisions.length, 1);
  });

  it("retificação exige justificativa, preserva a aprovação anterior e gera nova revisão", async () => {
    await assert.rejects(() => service.rectify(reportId, "abc", actors.filler), rejectsWith("FORBIDDEN"));
    const rectifying = await service.rectify(reportId, "Corrigir nome da atividade.", actors.approver);
    assert.equal(rectifying.status, "RECTIFIED");
    assert.equal(rectifying.approvedBy, null);
    await service.saveContent(reportId, await content(reportId, [activity(rootId, "UFV UBERABA 1 E 2 (corrigido)")]), actors.filler);

    // Enquanto retifica, o PDF de aprovados usa o conteúdo da última aprovação.
    const pdfData = await service.pdfDataForPeriod({ implementationId, scope: "approved" });
    assert.equal(pdfData.reports[0]!.activities[0]!.name, "UFV UBERABA 1 E 2");

    await service.submit(reportId, actors.filler);
    const reapproved = await service.approve(reportId, null, actors.approver);
    assert.equal(reapproved.revision, 1);
    const revisions = await service.revisions(reportId);
    assert.deepEqual(revisions.map((item) => item.revision), [1, 0]);
    const history = await service.history(reportId, 1, 50);
    const types = history.items.map((item) => item.eventType);
    for (const type of ["DAILY_REPORT_CREATED", "DAILY_REPORT_SUBMITTED", "DAILY_REPORT_REJECTED", "DAILY_REPORT_APPROVED", "DAILY_REPORT_RECTIFICATION_OPENED"]) {
      assert.ok(types.includes(type), `histórico contém ${type}`);
    }
    const rectification = history.items.find((item) => item.eventType === "DAILY_REPORT_RECTIFICATION_OPENED");
    assert.equal(rectification?.reason, "Corrigir nome da atividade.");
  });

  it("obra concluída bloqueia preenchimento e retificação", async () => {
    const closed = await makeImplementation("Encerrada");
    const report = await open({ implementationId: closed, reportDate: "2026-08-01" });
    await prisma.implementation.update({ where: { id: closed }, data: { status: "COMPLETED", completedAt: new Date() } });
    await assert.rejects(async () => service.saveContent(report.id, await content(report.id, []), actors.filler), rejectsWith("IMPLEMENTATION_CLOSED"));
  });
});

describe("PDF, permissões e isolamento (HTTP)", () => {
  let implementationId = "";
  let companyId = "";
  let reportId = "";
  let otherReportId = "";
  let photoId = "";

  before(async () => {
    companyId = await makeCompany("Cliente PDF");
    implementationId = await makeImplementation("PDF", "IN_PROGRESS", companyId);
    reportId = (await open({ implementationId, reportDate: "2026-08-05" })).id;
    const activityId = randomUUID();
    await service.saveContent(reportId, await content(reportId, [activity(activityId, "UFV UBERABA 1 E 2", { description: "Levantamento de materiais" })]), actors.filler);
    photoId = (await service.addPhoto(reportId, photoFields({ dailyReportActivityId: activityId, caption: "Vista geral" }), { buffer: png(60, 40), originalName: "v.png" }, actors.filler)).id;
    const other = await makeImplementation("PDF outra obra");
    otherReportId = (await open({ implementationId: other, reportDate: "2026-08-05" })).id;
  });

  it("gera o PDF individual e o consolidado da obra", async () => {
    const single = await http(actors.reader, "GET", `/daily-reports/${reportId}/pdf`);
    assert.equal(single.status, 200);
    assert.equal(single.pdf?.subarray(0, 5).toString("latin1"), "%PDF-");
    const consolidatedApproved = await http(actors.reader, "GET", `/daily-reports/export/pdf?implementationId=${implementationId}`);
    assert.equal(consolidatedApproved.status, 422, "sem aprovados no escopo padrão");
    assert.equal(consolidatedApproved.code, "DAILY_REPORT_EXPORT_EMPTY");
    const consolidatedAll = await http(actors.reader, "GET", `/daily-reports/export/pdf?implementationId=${implementationId}&scope=all&from=2026-08-01&to=2026-08-31`);
    assert.equal(consolidatedAll.status, 200);
    assert.ok((consolidatedAll.pdf?.length ?? 0) > 2000);
    const byCompany = await http(actors.reader, "GET", `/daily-reports/export/pdf?companyId=${companyId}&scope=all`);
    assert.equal(byCompany.status, 200, "relatório completo do cliente");
    const noCriteria = await http(actors.reader, "GET", "/daily-reports/export/pdf?scope=all");
    assert.equal(noCriteria.status, 422, "exige implantação, cliente ou período");
    const data = await service.pdfDataForPeriod({ companyId, scope: "all" });
    assert.equal(data.clientName, `Cliente PDF ${suffix} S/A`);
    assert.equal(data.title, `PDF ${suffix}`);
  });

  it("respeita permissões de rota e de serviço", async () => {
    assert.equal((await http(actors.reader, "POST", "/daily-reports", { reportDate: "2026-08-06" })).status, 403);
    assert.equal((await http(actors.reader, "POST", `/daily-reports/${reportId}/submit`)).status, 403);
    assert.equal((await http(actors.filler, "POST", `/daily-reports/${reportId}/approve`, {})).status, 403);
    assert.equal((await http(actors.filler, "POST", "/daily-reports/catalog/weather-conditions", { name: "Neblina", workable: true })).status, 403);
    const detail = await http(actors.reader, "GET", `/daily-reports/${reportId}`);
    assert.equal(detail.status, 200);
  });

  it("isola por obra: foto de um diário não abre pelo caminho de outro", async () => {
    const crossed = await http(actors.reader, "GET", `/daily-reports/${otherReportId}/photos/${photoId}/file`);
    assert.equal(crossed.status, 404);
    const listed = await service.list({ implementationId, status: undefined, createdBy: "ALL", sortBy: "reportDate", sortDirection: "desc", page: 1, pageSize: 50 }, actors.reader);
    assert.ok(listed.items.every((item) => item.implementation?.id === implementationId));
    assert.ok(!listed.items.some((item) => item.id === otherReportId));
    const byCompany = await service.list({ companyId, status: undefined, createdBy: "ALL", sortBy: "reportDate", sortDirection: "desc", page: 1, pageSize: 50 }, actors.reader);
    assert.deepEqual(byCompany.items.map((item) => item.id), [reportId]);
  });

  it("lista a execução registrada para a atividade planejada (Central de Atividades)", async () => {
    const planned = await prisma.activity.create({ data: { name: `Planejada PDF ${suffix}`, implementationId } });
    const current = await service.findById(reportId, actors.filler);
    await service.saveContent(
      reportId,
      await content(reportId, [...current.activities.map((item) => activity(item.id, item.name)), activity(randomUUID(), "Execução vinculada", { activityId: planned.id, plannedQuantity: 4, executedQuantity: 2, status: "IN_PROGRESS" })]),
      actors.filler,
    );
    const executions = await service.activityExecutions(planned.id);
    assert.equal(executions.length, 1);
    assert.equal(executions[0]!.progressPercent, 50);
    const catalog = await service.plannedActivities(implementationId);
    assert.equal(catalog.find((item) => item.id === planned.id)?.execution.executedTotal, 2);
  });
});
