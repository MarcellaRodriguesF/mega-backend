/**
 * Verificação SOMENTE LEITURA do banco de demonstração: integridade dos
 * relacionamentos, coerência com as regras do sistema e cobertura dos
 * cenários. Sai com código 1 se alguma verificação falhar.
 */
import "dotenv/config";
import { readFile } from "node:fs/promises";
import path from "node:path";

import { assertDisposableDatabase, describeDatabaseUrl } from "../src/shared/database/database-target.js";
import { inspectFile } from "../src/shared/storage/file-signature.js";
import { createSeedClient } from "../prisma/seed/runtime.js";

const demoUrl = process.env.DEMO_DATABASE_URL?.trim();
if (!demoUrl) throw new Error("DEMO_DATABASE_URL não definida.");
assertDisposableDatabase(demoUrl, "demo", { developmentUrl: process.env.DATABASE_URL, variableName: "DEMO_DATABASE_URL" });
const storageRoot = path.resolve(process.env.DEMO_FILE_STORAGE_PATH?.trim() || "storage-demo");
const prisma = createSeedClient(demoUrl);

const failures: string[] = [];
const check = (condition: boolean, message: string) => {
  if (!condition) failures.push(message);
};

async function main() {
  console.info(`Verificando ${describeDatabaseUrl(demoUrl!)} (arquivos em ${storageRoot})\n`);
  const now = new Date();

  const implementations = await prisma.implementation.findMany({
    include: {
      stages: true,
      activities: { include: { assignments: true, predecessors: { include: { predecessor: true } } } },
      documents: true,
      events: true,
      responsibleUser: { include: { accessProfile: { include: { profilePermissions: { include: { permission: true } } } } } },
    },
    orderBy: { createdAt: "asc" },
  });

  for (const implementation of implementations) {
    const label = `[${implementation.name}]`;
    const waiting = implementation.status === "WAITING_ASSIGNMENT" || implementation.status === "WAITING_RECEIPT";
    check((implementation.status === "WAITING_ASSIGNMENT") === !implementation.responsibleUserId, `${label} responsável incoerente com o status`);
    check(!waiting || !implementation.receivedAt, `${label} recebida mas ainda aguardando`);
    check(waiting || Boolean(implementation.receivedAt), `${label} em andamento/cancelada sem recebimento`);
    if (implementation.responsibleUser) {
      const codes = implementation.responsibleUser.accessProfile.profilePermissions.map((item) => item.permission.code);
      check(codes.includes("IMPLEMENTATIONS_ACCESS") && codes.includes("IMPLEMENTATIONS_RECEIVE"), `${label} responsável sem permissões de elegibilidade`);
      check(implementation.responsibleUser.status === "ACTIVE", `${label} responsável inativo`);
    }
    if (waiting) {
      check(implementation.activities.every((activity) => activity.status === "NOT_STARTED" && activity.assignments.length === 0 && activity.predecessors.length === 0), `${label} planejamento/execução antes do recebimento`);
    }
    for (const activity of implementation.activities) {
      check(!activity.stageId || implementation.stages.some((stage) => stage.id === activity.stageId), `${label} atividade ${activity.name} em etapa de outra implantação`);
      if (activity.status !== "NOT_STARTED") {
        check(activity.predecessors.every((dependency) => dependency.predecessor.status === "COMPLETED"), `${label} ${activity.name} iniciada com predecessora pendente`);
        check(Boolean(activity.startedAt) && activity.startedAt! <= now, `${label} ${activity.name} sem início válido`);
        check(Boolean(activity.plannedStartAt), `${label} ${activity.name} executada sem planejamento`);
      }
      if (activity.status === "COMPLETED") {
        check(Boolean(activity.completedAt) && activity.completedAt! >= activity.startedAt! && activity.completedAt! <= now, `${label} ${activity.name} conclusão incoerente`);
        check(activity.assignments.some((assignment) => assignment.role === "SUPERVISOR"), `${label} ${activity.name} concluída sem supervisor`);
      }
      if (activity.plannedStartAt && activity.plannedEndAt) {
        const days = Math.round((activity.plannedEndAt.getTime() - activity.plannedStartAt.getTime()) / 86_400_000) + 1;
        check(activity.plannedDurationDays === days, `${label} ${activity.name} duração incoerente`);
      }
      check(activity.assignments.filter((assignment) => assignment.role === "SUPERVISOR").length <= 1, `${label} ${activity.name} com mais de um supervisor`);
    }
    check(implementation.events.every((event) => event.createdAt <= now), `${label} eventos no futuro`);
    const forecastEvents = implementation.events.filter((event) => event.eventType === "IMPLEMENTATION_FORECAST_UPDATED").sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    if (forecastEvents.length) {
      const last = forecastEvents.at(-1)!.newValues as { currentExpectedCompletionAt: string | null };
      check(last.currentExpectedCompletionAt === (implementation.currentExpectedCompletionAt?.toISOString().slice(0, 10) ?? null), `${label} previsão atual diverge do histórico`);
      check(forecastEvents.every((event) => Boolean(event.reason)), `${label} revisão de previsão sem justificativa`);
    } else {
      check(implementation.currentExpectedCompletionAt?.getTime() === implementation.originalExpectedCompletionAt?.getTime(), `${label} previsão atual alterada sem histórico`);
    }
    for (const document of implementation.documents.filter((item) => !item.deletedAt)) {
      const buffer = await readFile(path.join(storageRoot, document.storageKey)).catch(() => null);
      check(Boolean(buffer), `${label} arquivo ausente para ${document.name}`);
      if (buffer) {
        const inspection = inspectFile(buffer, document.originalName);
        check(inspection.ok && buffer.length === document.sizeBytes, `${label} arquivo inválido para ${document.name}`);
      }
    }
  }

  const notifications = await prisma.notification.findMany();
  const implementationIds = new Set(implementations.map((item) => item.id));
  const activityIds = new Set((await prisma.activity.findMany({ select: { id: true } })).map((item) => item.id));
  const dailyReportIds = new Set((await prisma.dailyReport.findMany({ select: { id: true } })).map((item) => item.id));
  const ticketIds = new Set((await prisma.ticket.findMany({ select: { id: true } })).map((item) => item.id));
  const knownEntities: Record<string, Set<string>> = { IMPLEMENTATION: implementationIds, ACTIVITY: activityIds, DAILY_REPORT: dailyReportIds, TICKET: ticketIds };
  for (const notification of notifications) {
    const known = knownEntities[notification.entityType]?.has(notification.entityId) ?? false;
    check(known, `Notificação ${notification.title} aponta para entidade inexistente`);
  }

  const tickets = await prisma.ticket.findMany({ include: { unit: true, events: true } });
  for (const ticket of tickets) {
    check(!ticket.unit || ticket.unit.companyId === ticket.companyId, `Chamado ${ticket.name}: unidade de outro cliente`);
    check((ticket.status === "CLOSED") === Boolean(ticket.closedAt), `Chamado ${ticket.name}: data de conclusão incoerente`);
    check(ticket.events.some((event) => event.eventType === "TICKET_CREATED"), `Chamado ${ticket.name}: sem evento de criação`);
  }

  // ---- arquivos de evidência (fotos de diários e anexos de chamados)
  const storedFiles = [
    ...(await prisma.dailyReportPhoto.findMany({ where: { deletedAt: null } })).map((photo) => ({ label: `Foto ${photo.originalName}`, storageKey: photo.storageKey, name: photo.originalName, sizeBytes: photo.sizeBytes })),
    ...(await prisma.ticketAttachment.findMany()).map((item) => ({ label: `Anexo ${item.fileName}`, storageKey: item.storageKey, name: item.fileName, sizeBytes: item.sizeBytes })),
  ];
  for (const file of storedFiles) {
    const buffer = await readFile(path.join(storageRoot, file.storageKey)).catch(() => null);
    check(Boolean(buffer), `${file.label}: arquivo ausente no armazenamento`);
    if (buffer) check(inspectFile(buffer, file.name).ok && buffer.length === file.sizeBytes, `${file.label}: arquivo inválido ou com tamanho divergente`);
  }

  // ---- diários de obra: integridade do fluxo de aprovação
  const reports = await prisma.dailyReport.findMany({ include: { revisions: true, activities: true, events: true } });
  for (const report of reports) {
    const label = `Diário nº ${report.number}:`;
    check(report.events.some((event) => event.eventType === "DAILY_REPORT_CREATED"), `${label} sem evento de abertura`);
    if (report.status === "APPROVED") check(Boolean(report.approvedById) && report.revisions.some((item) => item.revision === report.revision), `${label} aprovado sem revisão congelada`);
    if (report.status === "RECTIFIED") check(report.revisions.length > 0 && !report.approvedById, `${label} retificado sem aprovação anterior preservada`);
    if (report.status === "REJECTED") check(Boolean(report.rejectedReason?.trim()), `${label} reprovado sem justificativa`);
    if (["IN_REVIEW", "APPROVED", "REJECTED", "RECTIFIED"].includes(report.status)) check(Boolean(report.morningConditionId && report.afternoonConditionId && report.activities.length), `${label} enviado sem clima ou atividades`);
    for (const activity of report.activities) {
      if (activity.parentId) check(report.activities.some((item) => item.id === activity.parentId && !item.parentId), `${label} subatividade com pai inválido`);
    }
  }

  // ---- perfis: somente a matriz definida; função profissional não é perfil
  const profileNames = (await prisma.accessProfile.findMany({ select: { name: true } })).map((item) => item.name).sort();
  check(JSON.stringify(profileNames) === JSON.stringify(["ADMINISTRADOR", "ENGENHEIRO", "EXECUTOR"]), `Perfis fora da matriz definida: ${profileNames.join(", ")}`);

  const activeConnectivityPerUnit = await prisma.unitConnectivity.groupBy({ by: ["unitId"], where: { status: "ACTIVE" }, _count: { _all: true } });
  check(activeConnectivityPerUnit.every((item) => item._count._all <= 1), "Unidade com mais de uma conectividade ativa");

  // ---- cobertura de cenários
  const today = new Date(`${new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(now)}T00:00:00.000Z`);
  const byStatus = (status: string) => implementations.filter((item) => item.status === status).length;
  const overdue = implementations.filter((item) => item.status === "IN_PROGRESS" && item.currentExpectedCompletionAt && item.currentExpectedCompletionAt < today);
  const lateActivities = implementations.flatMap((item) => item.activities).filter((activity) => activity.status !== "COMPLETED" && activity.plannedEndAt && activity.plannedEndAt < today);
  const blocked = implementations.flatMap((item) => item.activities).filter((activity) => activity.status === "NOT_STARTED" && activity.predecessors.some((dependency) => dependency.predecessor.status !== "COMPLETED") && activity.predecessors.length > 0);
  const coverage: [string, number][] = [
    ["Aguardando atribuição", byStatus("WAITING_ASSIGNMENT")],
    ["Aguardando recebimento", byStatus("WAITING_RECEIPT")],
    ["Em andamento (inclui planejamento)", byStatus("IN_PROGRESS")],
    ["Canceladas", byStatus("CANCELLED")],
    ["Atrasadas pela previsão atual", overdue.length],
    ["Com previsão revisada", implementations.filter((item) => item.events.some((event) => event.eventType === "IMPLEMENTATION_FORECAST_UPDATED")).length],
    ["Com recebimento em exceção", implementations.filter((item) => item.events.some((event) => event.eventType === "IMPLEMENTATION_RECEIVED" && event.reason)).length],
    ["Reatribuídas", implementations.filter((item) => item.events.some((event) => event.eventType === "RESPONSIBLE_REASSIGNED")).length],
    ["Atividades atrasadas", lateActivities.length],
    ["Atividades bloqueadas por dependência", blocked.length],
    ["Atividades concluídas", implementations.flatMap((item) => item.activities).filter((activity) => activity.status === "COMPLETED").length],
    ["Atividades em andamento", implementations.flatMap((item) => item.activities).filter((activity) => activity.status === "IN_PROGRESS").length],
    ["Documentos ativos", implementations.flatMap((item) => item.documents).filter((document) => !document.deletedAt).length],
    ["Documentos removidos (exclusão lógica)", implementations.flatMap((item) => item.documents).filter((document) => document.deletedAt).length],
    ["Notificações não lidas", notifications.filter((item) => !item.readAt).length],
    ["Chamados", tickets.length],
    ["Chamados com anexos", new Set((await prisma.ticketAttachment.findMany({ select: { ticketId: true } })).map((item) => item.ticketId)).size],
    ...(["DRAFT", "IN_PROGRESS", "IN_REVIEW", "APPROVED", "REJECTED", "RECTIFIED"] as const).map((status): [string, number] => [`Diários ${status}`, reports.filter((item) => item.status === status).length]),
    ["Diários com retificação reaprovada", reports.filter((item) => item.status === "APPROVED" && item.revision > 0).length],
    ["Fotos de diários", storedFiles.filter((item) => item.label.startsWith("Foto")).length],
    ["Usuários com função profissional", await prisma.user.count({ where: { professionalFunctionId: { not: null } } })],
    ["Registros de auditoria", await prisma.auditLog.count()],
    ["Artigos da Central de Ajuda publicados", await prisma.helpArticle.count({ where: { status: "PUBLISHED" } })],
  ];
  for (const [name, value] of coverage) {
    console.info(`  ${name.padEnd(42)} ${value}`);
    check(value > 0, `Cenário sem dados: ${name}`);
  }
  console.info(`  Status de chamados: ${["OPEN", "IN_PROGRESS", "CLOSED"].map((status) => `${status}=${tickets.filter((ticket) => ticket.status === status).length}`).join(", ")}`);

  if (failures.length) {
    console.error(`\n${failures.length} verificação(ões) falharam:`);
    for (const failure of failures) console.error(`  - ${failure}`);
    process.exitCode = 1;
  } else {
    console.info("\nTodas as verificações passaram.");
  }
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
