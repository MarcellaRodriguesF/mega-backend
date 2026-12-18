import { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../database/prisma.js";
import { ApiError } from "../../shared/http/api-error.js";
import { wouldCreateActivityDependencyCycle } from "../implementations/implementations.rules.js";
import type { ScheduleImportInput } from "./activities.schemas.js";
import { assertImplementationOperation, lockImplementationStatus } from "../implementations/implementation-lifecycle.js";
import { dispatchNotifications, type NotificationDraft } from "../notifications/notification-dispatcher.js";
import { activityNotifications } from "../notifications/notification-messages.js";

type Db = Prisma.TransactionClient | typeof prisma;
type Issue = { row: number; field: string; message: string };

function date(value: string | null | undefined) {
  return value ? new Date(`${value}T00:00:00.000Z`) : null;
}

export class ScheduleImportService {
  async preview(implementationId: string, input: ScheduleImportInput) {
    return this.validate(implementationId, input, prisma);
  }

  async import(actorUserId: string, implementationId: string, input: ScheduleImportInput) {
    return prisma.$transaction(async (tx) => {
      await lockImplementationStatus(tx, implementationId);
      const validation = await this.validate(implementationId, input, tx);
      if (validation.issues.length) {
        throw new ApiError("Corrija os problemas indicados antes de importar o cronograma.", 422, "SCHEDULE_IMPORT_INVALID");
      }
      const implementation = await tx.implementation.findUnique({ where: { id: implementationId } });
      if (!implementation) throw new ApiError("Implantação não encontrada.", 404, "IMPLEMENTATION_NOT_FOUND");
      const actor = await tx.user.findUnique({ where: { id: actorUserId }, select: { id: true, name: true, email: true } });
      if (!actor) throw new ApiError("Usuário não encontrado.", 404, "USER_NOT_FOUND");

      const existingStages = await tx.implementationStage.findMany({ where: { implementationId }, select: { id: true, name: true, plannedStartAt: true, plannedEndAt: true, order: true } });
      const stageByName = new Map(existingStages.map((stage) => [stage.name.trim().toLocaleLowerCase("pt-BR"), stage]));
      let stageOrder = Math.max(-1, ...existingStages.map((stage) => stage.order)) + 1;
      const importedStageIds = new Map<string, string>();
      for (const row of input.rows) {
        const name = row.stageName?.trim();
        if (!name || importedStageIds.has(name.toLocaleLowerCase("pt-BR"))) continue;
        const key = name.toLocaleLowerCase("pt-BR");
        const existing = stageByName.get(key);
        if (existing) importedStageIds.set(key, existing.id);
        else {
          const created = await tx.implementationStage.create({ data: {
            implementationId, name, description: null, order: stageOrder++, status: "NOT_STARTED",
            plannedStartAt: date(row.stageStartAt), plannedEndAt: date(row.stageEndAt),
          }, select: { id: true } });
          importedStageIds.set(key, created.id);
        }
      }

      const existingActivities = await tx.activity.findMany({ where: { implementationId }, select: { id: true, name: true, stageId: true, order: true } });
      const activityOrders = new Map<string, number>();
      for (const activity of existingActivities) activityOrders.set(activity.stageId ?? "direct", Math.max(activityOrders.get(activity.stageId ?? "direct") ?? -1, activity.order));
      const createdByKey = new Map<string, string>();
      const notificationDrafts: NotificationDraft[] = [];
      const emails = [...new Set(input.rows.flatMap((row) => [...row.executorEmails, ...(row.supervisorEmail ? [row.supervisorEmail] : [])]).map((email) => email.toLocaleLowerCase()))];
      const users = emails.length ? await tx.user.findMany({ where: { status: "ACTIVE", email: { in: emails, mode: "insensitive" } }, select: { id: true, name: true, email: true } }) : [];
      const userByEmail = new Map(users.map((user) => [user.email.toLocaleLowerCase(), user]));

      for (const row of input.rows) {
        const stageId = row.stageName ? importedStageIds.get(row.stageName.trim().toLocaleLowerCase("pt-BR")) ?? null : null;
        const orderKey = stageId ?? "direct";
        const order = (activityOrders.get(orderKey) ?? -1) + 1;
        activityOrders.set(orderKey, order);
        const duration = row.startAt && row.endAt
          ? Math.floor((date(row.endAt)!.getTime() - date(row.startAt)!.getTime()) / 86_400_000) + 1
          : null;
        const activity = await tx.activity.create({ data: {
          implementationId, stageId, companyId: implementation.companyId, unitId: implementation.unitId,
          companyTradeName: implementation.companyTradeName, unitName: implementation.unitName,
          addressZipCode: implementation.addressZipCode, addressStreet: implementation.addressStreet,
          addressNumber: implementation.addressNumber, addressComplement: implementation.addressComplement,
          addressNeighborhood: implementation.addressNeighborhood, addressCity: implementation.addressCity,
          addressState: implementation.addressState, initialProviderId: implementation.initialProviderId,
          initialProviderName: implementation.initialProviderName,
          name: row.name, description: row.description, order, status: "NOT_STARTED",
          plannedStartAt: date(row.startAt), plannedEndAt: date(row.endAt), plannedDurationDays: duration,
        }, select: { id: true } });
        createdByKey.set(row.key, activity.id);
        const assignments = [
          ...row.executorEmails.map((email) => ({ email, role: "EXECUTOR" as const })),
          ...(row.supervisorEmail ? [{ email: row.supervisorEmail, role: "SUPERVISOR" as const }] : []),
        ];
        for (const assignment of assignments) {
          const user = userByEmail.get(assignment.email.toLocaleLowerCase())!;
          await tx.activityAssignment.create({ data: { activityId: activity.id, userId: user.id, userName: user.name?.trim() || user.email, role: assignment.role } });
          // Mesmo tipo e entidade da atribuição manual: navega para a atividade.
          notificationDrafts.push(
            activityNotifications.assigned(user.id, { id: activity.id, name: row.name }, assignment.role, implementation.name),
          );
        }
      }

      for (const row of input.rows) {
        const successorId = createdByKey.get(row.key)!;
        for (const predecessorKey of row.predecessors) {
          await tx.activityDependency.create({ data: {
            predecessorActivityId: createdByKey.get(predecessorKey)!, successorActivityId: successorId, createdById: actorUserId,
          } });
        }
      }
      await tx.implementationEvent.create({ data: {
        implementationId, actorUserId, actorName: (actor.name?.trim() || actor.email).slice(0, 150),
        eventType: "SCHEDULE_IMPORTED", description: `Cronograma importado com ${input.rows.length} atividades.`,
        entityType: "IMPLEMENTATION", entityId: implementationId,
        newValues: { activityCount: input.rows.length, stageCount: importedStageIds.size },
      } });
      await dispatchNotifications(tx, notificationDrafts, actorUserId);
      return { activitiesCreated: input.rows.length, stagesCreated: [...importedStageIds.keys()].filter((key) => !stageByName.has(key)).length };
    }, { maxWait: 10_000, timeout: 120_000 });
  }

  private async validate(implementationId: string, input: ScheduleImportInput, db: Db) {
    const issues: Issue[] = [];
    const implementation = await db.implementation.findUnique({ where: { id: implementationId }, select: { id: true, status: true } });
    if (!implementation) throw new ApiError("Implantação não encontrada.", 404, "IMPLEMENTATION_NOT_FOUND");
    // Regra central do ciclo de vida (recebida e não encerrada).
    assertImplementationOperation(implementation.status, "PLANNING");
    const keyIndex = new Map<string, number>();
    const stageDates = new Map<string, { start: string | null; end: string | null; row: number }>();
    const edges: { predecessorActivityId: string; successorActivityId: string }[] = [];
    for (const [index, row] of input.rows.entries()) {
      if (keyIndex.has(row.key)) issues.push({ row: index + 2, field: "key", message: `Chave duplicada (também na linha ${keyIndex.get(row.key)}).` });
      else keyIndex.set(row.key, index + 2);
      if (Boolean(row.startAt) !== Boolean(row.endAt)) issues.push({ row: index + 2, field: "start_date/end_date", message: "Informe as duas datas previstas ou deixe ambas vazias." });
      else if (!row.startAt || !row.endAt) issues.push({ row: index + 2, field: "start_date/end_date", message: "Informe o intervalo previsto da atividade." });
      if (row.startAt && row.endAt && row.endAt < row.startAt) issues.push({ row: index + 2, field: "end_date", message: "A data final não pode anteceder a inicial." });
      if (!row.stageName && (row.stageStartAt || row.stageEndAt)) issues.push({ row: index + 2, field: "stage_name", message: "Informe o nome da etapa para associar datas de etapa." });
      if (Boolean(row.stageStartAt) !== Boolean(row.stageEndAt)) issues.push({ row: index + 2, field: "stage_start_date/stage_end_date", message: "Informe as duas datas da etapa ou deixe ambas vazias." });
      if (row.stageStartAt && row.stageEndAt && row.stageEndAt < row.stageStartAt) issues.push({ row: index + 2, field: "stage_end_date", message: "A data final da etapa não pode anteceder a inicial." });
      const stageName = row.stageName?.trim();
      if (stageName) {
        const key = stageName.toLocaleLowerCase("pt-BR");
        const value = { start: row.stageStartAt ?? null, end: row.stageEndAt ?? null, row: index + 2 };
        const existing = stageDates.get(key);
        if (existing && (existing.start !== value.start || existing.end !== value.end)) issues.push({ row: index + 2, field: "stage_start_date/stage_end_date", message: `As linhas da etapa “${stageName}” precisam usar as mesmas datas.` });
        else stageDates.set(key, value);
      }
    }
    const existingStages = await db.implementationStage.findMany({ where: { implementationId }, select: { name: true, plannedStartAt: true, plannedEndAt: true } });
    const existingByName = new Map(existingStages.map((stage) => [stage.name.trim().toLocaleLowerCase("pt-BR"), stage]));
    for (const [key, value] of stageDates) {
      const existing = existingByName.get(key);
      if (!existing) continue;
      const oldStart = existing.plannedStartAt?.toISOString().slice(0, 10) ?? null;
      const oldEnd = existing.plannedEndAt?.toISOString().slice(0, 10) ?? null;
      if (oldStart !== value.start || oldEnd !== value.end) {
        issues.push({ row: value.row, field: "stage_name", message: "A etapa já existe com outro intervalo planejado; atualize-a antes da importação." });
      }
    }
    for (const [index, row] of input.rows.entries()) {
      if (new Set(row.predecessors).size !== row.predecessors.length) issues.push({ row: index + 2, field: "predecessors", message: "Remova predecessoras duplicadas." });
      for (const predecessor of row.predecessors) {
        if (!keyIndex.has(predecessor)) issues.push({ row: index + 2, field: "predecessors", message: `Predecessora “${predecessor}” não encontrada.` });
        else if (predecessor === row.key) issues.push({ row: index + 2, field: "predecessors", message: "Uma atividade não pode depender de si mesma." });
        else edges.push({ predecessorActivityId: predecessor, successorActivityId: row.key });
      }
    }
    for (const edge of edges) {
      if (wouldCreateActivityDependencyCycle(edges.filter((item) => item !== edge), edge.predecessorActivityId, edge.successorActivityId)) {
        issues.push({ row: keyIndex.get(edge.successorActivityId) ?? 0, field: "predecessors", message: "As dependências criam um ciclo no cronograma." });
        break;
      }
    }
    const emails = [...new Set(input.rows.flatMap((row) => [...row.executorEmails, ...(row.supervisorEmail ? [row.supervisorEmail] : [])]).map((email) => email.toLocaleLowerCase()))];
    const users = emails.length ? await db.user.findMany({ where: { status: "ACTIVE", email: { in: emails, mode: "insensitive" } }, select: { email: true } }) : [];
    const found = new Set(users.map((user) => user.email.toLocaleLowerCase()));
    for (const [index, row] of input.rows.entries()) {
      for (const email of [...row.executorEmails, ...(row.supervisorEmail ? [row.supervisorEmail] : [])]) {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) issues.push({ row: index + 2, field: "executor_email/supervisor_email", message: `E-mail inválido: ${email}.` });
        if (!found.has(email.toLocaleLowerCase())) issues.push({ row: index + 2, field: "executor_email/supervisor_email", message: `Usuário ativo não encontrado: ${email}.` });
      }
      const duplicates = new Set<string>();
      for (const email of row.executorEmails) {
        if (duplicates.has(email.toLocaleLowerCase())) issues.push({ row: index + 2, field: "executor_email", message: `Executor duplicado: ${email}.` });
        duplicates.add(email.toLocaleLowerCase());
      }
    }
    return { valid: issues.length === 0, issues, rowsChecked: input.rows.length };
  }
}
