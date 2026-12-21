// Banco descartável obrigatório: redireciona DATABASE_URL para TEST_DATABASE_URL.
import "../../test/integration-database.js";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { prisma } from "../../database/prisma.js";
import { PERMISSIONS } from "../authorization/authorization.permissions.js";
import { ApiError } from "../../shared/http/api-error.js";
import { ActivitiesService } from "../activities/activities.service.js";
import { ScheduleImportService } from "../activities/schedule-import.service.js";
import { ImplementationsService } from "./implementations.service.js";
import { ImplementationDocumentsService } from "./implementation-documents.service.js";

const suffix = `${Date.now()}`;
const implementations = new ImplementationsService();
const activities = new ActivitiesService();
const scheduleImport = new ScheduleImportService();

const ids = {
  companyId: "",
  otherCompanyId: "",
  unitId: "",
  unitWithoutProviderId: "",
  providerId: "",
  connectivityId: "",
  formId: "",
  templateId: "",
  draftId: "",
  archivedId: "",
  listCompanyId: "",
  implementationIds: [] as string[],
  activityIds: [] as string[],
  profileIds: [] as string[],
  userIds: [] as string[],
};

const actors: Record<string, { id: string; accessProfileId: string }> = {};

async function quiet(action: () => Promise<unknown>) {
  try {
    await action();
  } catch {
    // limpeza
  }
}

async function grant(profileId: string, codes: string[]) {
  for (const code of codes) {
    const permission = await prisma.permission.upsert({
      where: { code },
      update: {},
      create: {
        code,
        name: code,
        module: code.startsWith("IMPLEMENTATIONS")
          ? "IMPLEMENTATIONS"
          : "ACTIVITIES",
      },
    });
    await prisma.profilePermission.upsert({
      where: {
        accessProfileId_permissionId: {
          accessProfileId: profileId,
          permissionId: permission.id,
        },
      },
      update: {},
      create: { accessProfileId: profileId, permissionId: permission.id },
    });
  }
}

async function makeUser(key: string, codes: string[]) {
  const profile = await prisma.accessProfile.create({
    data: { name: `${key} ${suffix}`, description: key },
  });
  ids.profileIds.push(profile.id);
  await grant(profile.id, codes);
  const user = await prisma.user.create({
    data: {
      email: `${key}.${suffix}@mega.local`,
      name: key,
      passwordHash: "test",
      accessProfileId: profile.id,
    },
  });
  ids.userIds.push(user.id);
  actors[key] = { id: user.id, accessProfileId: profile.id };
}

before(async () => {
  const company = await prisma.company.create({
    data: { tradeName: `Cliente ${suffix}` },
  });
  ids.companyId = company.id;
  const other = await prisma.company.create({
    data: { tradeName: `Outro ${suffix}` },
  });
  ids.otherCompanyId = other.id;
  const provider = await prisma.provider.create({
    data: { name: `Provedor ${suffix}` },
  });
  ids.providerId = provider.id;
  const unit = await prisma.unit.create({
    data: {
      companyId: company.id,
      name: `Usina ${suffix}`,
      type: "USINA",
      address: { create: { city: "Campinas", state: "SP", street: "Rua A" } },
    },
  });
  ids.unitId = unit.id;
  const connectivity = await prisma.unitConnectivity.create({
    data: {
      unitId: unit.id,
      providerId: provider.id,
      technology: "FIBRA",
      publicIp: "203.0.113.10",
      wanIp: "198.51.100.4",
      status: "ACTIVE",
    },
  });
  ids.connectivityId = connectivity.id;
  const bare = await prisma.unit.create({
    data: {
      companyId: company.id,
      name: `Sem provedor ${suffix}`,
      type: "USINA",
    },
  });
  ids.unitWithoutProviderId = bare.id;
  const form = await prisma.formTemplate.create({
    data: {
      name: `Form ${suffix}`,
      fields: {
        create: {
          key: "tecnologia",
          label: "Tecnologia original",
          type: "TEXT",
          isRequired: true,
          order: 0,
        },
      },
    },
  });
  ids.formId = form.id;
  const template = await prisma.template.create({
    data: {
      name: `Template ${suffix}`,
      status: "PUBLISHED",
      stages: {
        create: {
          name: "Instalação original",
          order: 0,
          activities: {
            create: {
              name: "Ativar link",
              order: 0,
              requirements: {
                create: [
                  {
                    type: "FORM",
                    isRequired: true,
                    order: 0,
                    formTemplateId: form.id,
                  },
                  {
                    type: "EVIDENCE",
                    isRequired: true,
                    order: 1,
                    evidenceTypes: { create: { type: "PHOTO" } },
                  },
                ],
              },
            },
          },
        },
      },
    },
  });
  ids.templateId = template.id;
  const draft = await prisma.template.create({
    data: {
      name: `Rascunho ${suffix}`,
      status: "DRAFT",
      stages: {
        create: {
          name: "Etapa",
          order: 0,
          activities: { create: { name: "Atividade", order: 0 } },
        },
      },
    },
  });
  ids.draftId = draft.id;
  const archived = await prisma.template.create({
    data: {
      name: `Arquivado ${suffix}`,
      status: "ARCHIVED",
      stages: {
        create: {
          name: "Etapa",
          order: 0,
          activities: { create: { name: "Atividade", order: 0 } },
        },
      },
    },
  });
  ids.archivedId = archived.id;

  await makeUser("sem-permissao", []);
  await makeUser("executor", [PERMISSIONS.ACTIVITIES_EXECUTE]);
  await makeUser("supervisor", [PERMISSIONS.ACTIVITIES_COMPLETE]);
  await makeUser("gestor", [PERMISSIONS.ACTIVITIES_MANAGE]);
  await makeUser("operacao", Object.values(PERMISSIONS));
});

after(async () => {
  const activityFilter = {
    OR: [
      { id: { in: ids.activityIds } },
      { implementationId: { in: ids.implementationIds } },
      { companyId: { in: [ids.companyId, ids.otherCompanyId] } },
      { unitId: { in: [ids.unitId, ids.unitWithoutProviderId] } },
    ],
  };
  await quiet(() =>
    prisma.activityDependency.deleteMany({
      where: {
        OR: [{ predecessor: activityFilter }, { successor: activityFilter }],
      },
    }),
  );
  await quiet(() => prisma.activity.deleteMany({ where: activityFilter }));
  for (const id of ids.implementationIds) {
    await quiet(() => prisma.implementation.delete({ where: { id } }));
  }
  await quiet(() => prisma.template.delete({ where: { id: ids.templateId } }));
  await quiet(() => prisma.template.delete({ where: { id: ids.draftId } }));
  await quiet(() => prisma.template.delete({ where: { id: ids.archivedId } }));
  await quiet(() => prisma.formTemplate.delete({ where: { id: ids.formId } }));
  await quiet(() =>
    prisma.unitConnectivity.delete({ where: { id: ids.connectivityId } }),
  );
  await quiet(() => prisma.unit.delete({ where: { id: ids.unitId } }));
  await quiet(() =>
    prisma.unit.delete({ where: { id: ids.unitWithoutProviderId } }),
  );
  await quiet(() => prisma.provider.delete({ where: { id: ids.providerId } }));
  for (const id of ids.userIds)
    await quiet(() => prisma.user.delete({ where: { id } }));
  for (const id of ids.profileIds) {
    await quiet(() =>
      prisma.profilePermission.deleteMany({ where: { accessProfileId: id } }),
    );
    await quiet(() => prisma.accessProfile.delete({ where: { id } }));
  }
  await quiet(() => prisma.company.delete({ where: { id: ids.companyId } }));
  await quiet(() =>
    prisma.company.delete({ where: { id: ids.otherCompanyId } }),
  );
  await quiet(() => prisma.company.delete({ where: { id: ids.listCompanyId } }));
  await prisma.$disconnect();
});

describe("implantações opcionais", () => {
  it("cria com template, cliente e unidade e preserva o snapshot", async () => {
    const created = await implementations.create({
      name: `Com template ${suffix}`,
      description: null,
      templateId: ids.templateId,
      companyId: null,
      unitId: ids.unitId,
    });
    ids.implementationIds.push(created.id);
    assert.equal(created.captured.companyId, ids.companyId);
    assert.equal(
      created.unit?.activeConnectivity?.provider?.id,
      ids.providerId,
    );
    assert.equal(created.stages[0]?.name, "Instalação original");
    assert.equal(
      created.stages[0]?.activities[0]?.formSnapshots[0]?.fields[0]?.label,
      "Tecnologia original",
    );
    assert.equal(created.directActivities.length, 0);

    await prisma.template.update({
      where: { id: ids.templateId },
      data: { name: `Alterado ${suffix}` },
    });
    await prisma.templateStage.update({
      where: { id: created.stages[0]!.sourceStageId! },
      data: { name: "Etapa alterada" },
    });
    const reloaded = await implementations.findById(created.id);
    assert.equal(reloaded.template?.name, `Template ${suffix}`);
    assert.equal(reloaded.stages[0]?.name, "Instalação original");
    const connectivity = await prisma.unitConnectivity.findUnique({
      where: { id: ids.connectivityId },
    });
    assert.equal(connectivity?.publicIp, "203.0.113.10");
    assert.equal(connectivity?.wanIp, "198.51.100.4");
  });

  it("recusa template que não está publicado", async () => {
    await assert.rejects(
      () =>
        implementations.create({
          name: "Rascunho",
          description: null,
          templateId: ids.draftId,
          companyId: null,
          unitId: null,
        }),
      (error: unknown) =>
        error instanceof ApiError && error.code === "TEMPLATE_NOT_PUBLISHED",
    );
    await assert.rejects(
      () =>
        implementations.create({
          name: "Arquivado",
          description: null,
          templateId: ids.archivedId,
          companyId: null,
          unitId: null,
        }),
      (error: unknown) =>
        error instanceof ApiError && error.code === "TEMPLATE_NOT_PUBLISHED",
    );
  });

  it("cria com template sem unidade, com cliente sem unidade e sem nenhum dos dois", async () => {
    const withTemplate = await implementations.create({
      name: `Template sem unidade ${suffix}`,
      description: null,
      templateId: ids.templateId,
      companyId: ids.companyId,
      unitId: null,
    });
    const clientOnly = await implementations.create({
      name: `Só cliente ${suffix}`,
      description: null,
      templateId: null,
      companyId: ids.companyId,
      unitId: null,
    });
    const empty = await implementations.create({
      name: `Vazia ${suffix}`,
      description: "Sem template, cliente ou unidade",
      templateId: null,
      companyId: null,
      unitId: null,
    });
    ids.implementationIds.push(withTemplate.id, clientOnly.id, empty.id);
    assert.equal(withTemplate.captured.unitId, null);
    assert.equal(withTemplate.stages.length, 1);
    assert.equal(clientOnly.template, null);
    assert.equal(clientOnly.captured.companyTradeName, `Cliente ${suffix}`);
    assert.equal(clientOnly.stages.length, 0);
    assert.equal(empty.captured.companyId, null);
    assert.equal(empty.captured.unitId, null);
    assert.equal(empty.directActivities.length, 0);
  });

  it("recusa unidade de outro cliente", async () => {
    await assert.rejects(
      () =>
        implementations.create({
          name: "Conflito",
          description: null,
          templateId: null,
          companyId: ids.otherCompanyId,
          unitId: ids.unitId,
        }),
      (error: unknown) =>
        error instanceof ApiError && error.code === "UNIT_COMPANY_MISMATCH",
    );
  });
});

describe("atividades operacionais", () => {
  it("cria atividade independente, com cliente e com unidade", async () => {
    const alone = await activities.create({
      name: `Avulsa ${suffix}`,
      description: null,
      companyId: null,
      unitId: null,
      implementationId: null,
      stageId: null,
    });
    const clientOnly = await activities.create({
      name: `Cliente ${suffix}`,
      description: null,
      companyId: ids.companyId,
      unitId: null,
      implementationId: null,
      stageId: null,
    });
    const withUnit = await activities.create({
      name: `Unidade ${suffix}`,
      description: null,
      companyId: null,
      unitId: ids.unitWithoutProviderId,
      implementationId: null,
      stageId: null,
    });
    ids.activityIds.push(alone.id, clientOnly.id, withUnit.id);
    assert.equal(alone.independent, true);
    assert.equal(alone.implementationId, null);
    assert.equal(alone.stageId, null);
    assert.equal(clientOnly.companyId, ids.companyId);
    assert.equal(clientOnly.unitId, null);
    assert.equal(withUnit.companyId, ids.companyId);
    assert.equal(withUnit.initialProviderId, null);
  });

  it("cria atividade direta e dentro da etapa, e vincula uma avulsa sem duplicar", async () => {
    const implementation = await implementations.create({
      name: `Processo ${suffix}`,
      description: null,
      templateId: null,
      companyId: ids.companyId,
      unitId: ids.unitId,
    });
    ids.implementationIds.push(implementation.id);
    await implementations.assignResponsible(
      implementation.id,
      actors.operacao!.id,
      actors.gestor!.id,
    );
    await implementations.confirmReceipt(
      implementation.id,
      actors.operacao!.id,
      false,
    );
    const stage = await implementations.createStage(
      implementation.id,
      {
        name: "Visita",
        description: null,
      },
      actors["operacao"]!.id,
    );
    const direct = await activities.create({
      name: `Direta ${suffix}`,
      description: null,
      companyId: null,
      unitId: null,
      implementationId: implementation.id,
      stageId: null,
    });
    const inside = await activities.create({
      name: `Na etapa ${suffix}`,
      description: null,
      companyId: null,
      unitId: null,
      implementationId: implementation.id,
      stageId: stage.id,
    });
    const loose = await activities.create({
      name: `Para vincular ${suffix}`,
      description: "Histórico",
      companyId: null,
      unitId: null,
      implementationId: null,
      stageId: null,
    });
    ids.activityIds.push(direct.id, inside.id, loose.id);

    const snapshot = await prisma.implementationFormSnapshot.create({
      data: {
        activityId: loose.id,
        name: "Formulário da atividade",
        status: "ACTIVE",
        fields: {
          create: {
            key: "obs",
            label: "Observação",
            type: "TEXT",
            isRequired: false,
            order: 0,
          },
        },
      },
      include: { fields: true },
    });
    const requirement = await prisma.implementationRequirement.create({
      data: {
        activityId: loose.id,
        type: "EVIDENCE",
        isRequired: false,
        order: 0,
      },
    });
    const evidence = await prisma.activityEvidence.create({
      data: {
        activityId: loose.id,
        requirementId: requirement.id,
        evidenceType: "PHOTO",
        fileName: "foto.jpg",
        storageKey: `tests/${suffix}.jpg`,
      },
    });
    const response = await prisma.activityFieldResponse.create({
      data: {
        activityId: loose.id,
        fieldId: snapshot.fields[0]!.id,
        valueText: "valor original",
      },
    });
    await activities.assign(actors.gestor!, loose.id, {
      userId: actors.executor!.id,
      role: "EXECUTOR",
    });
    await activities.assign(actors.gestor!, loose.id, {
      userId: actors.supervisor!.id,
      role: "SUPERVISOR",
    });

    const linked = await activities.place(actors.operacao!, loose.id, {
      implementationId: implementation.id,
      stageId: stage.id,
      acknowledgeCompleted: false,
      reason: "Entrar no processo",
    });

    assert.equal(linked.id, loose.id);
    assert.equal(linked.implementationId, implementation.id);
    assert.equal(linked.stageId, stage.id);
    assert.equal(linked.assignments.length, 2);
    assert.equal(linked.formSnapshots[0]?.id, snapshot.id);
    assert.equal(linked.evidences[0]?.id, evidence.id);
    assert.equal(
      linked.formSnapshots[0]?.fields[0]?.responses[0]?.id,
      response.id,
    );
    assert.equal(
      linked.formSnapshots[0]?.fields[0]?.responses[0]?.valueText,
      "valor original",
    );
    assert.equal(linked.placements.length, 1);

    const detail = await implementations.findById(implementation.id);
    const idsInImplementation = [
      ...detail.directActivities.map((item) => item.id),
      ...detail.stages.flatMap((item) =>
        item.activities.map((activity) => activity.id),
      ),
    ];
    assert.equal(
      idsInImplementation.filter((item) => item === loose.id).length,
      1,
    );
    assert.ok(idsInImplementation.includes(direct.id));
    assert.ok(idsInImplementation.includes(inside.id));

    const other = await implementations.create({
      name: `Outra ${suffix}`,
      description: null,
      templateId: null,
      companyId: null,
      unitId: null,
    });
    ids.implementationIds.push(other.id);
    await implementations.assignResponsible(
      other.id,
      actors.operacao!.id,
      actors.gestor!.id,
    );
    await implementations.confirmReceipt(other.id, actors.operacao!.id, false);
    await assert.rejects(
      () =>
        activities.place(actors.operacao!, loose.id, {
          implementationId: other.id,
          stageId: null,
          acknowledgeCompleted: false,
          reason: null,
        }),
      (error: unknown) =>
        error instanceof ApiError && error.code === "ACTIVITY_ALREADY_LINKED",
    );

    await assert.rejects(
      () =>
        activities.create({
          name: "Etapa errada",
          description: null,
          companyId: null,
          unitId: null,
          implementationId: other.id,
          stageId: stage.id,
        }),
      (error: unknown) =>
        error instanceof ApiError &&
        error.code === "STAGE_IMPLEMENTATION_MISMATCH",
    );
  });

  it("exige confirmação para mover atividade concluída", async () => {
    const activity = await activities.create({
      name: `Concluída ${suffix}`,
      description: null,
      companyId: null,
      unitId: null,
      implementationId: null,
      stageId: null,
    });
    ids.activityIds.push(activity.id);
    await activities.assign(actors.gestor!, activity.id, {
      userId: actors.supervisor!.id,
      role: "SUPERVISOR",
    });
    await activities.complete(actors.supervisor!, activity.id);
    const implementation = await implementations.create({
      name: `Destino ${suffix}`,
      description: null,
      templateId: null,
      companyId: null,
      unitId: null,
    });
    ids.implementationIds.push(implementation.id);
    await implementations.assignResponsible(
      implementation.id,
      actors.operacao!.id,
      actors.gestor!.id,
    );
    await implementations.confirmReceipt(
      implementation.id,
      actors.operacao!.id,
      false,
    );
    await assert.rejects(
      () =>
        activities.place(actors.operacao!, activity.id, {
          implementationId: implementation.id,
          stageId: null,
          acknowledgeCompleted: false,
          reason: null,
        }),
      (error: unknown) =>
        error instanceof ApiError &&
        error.code === "ACTIVITY_COMPLETED_MOVE_REQUIRES_CONFIRMATION",
    );
    const moved = await activities.place(actors.operacao!, activity.id, {
      implementationId: implementation.id,
      stageId: null,
      acknowledgeCompleted: true,
      reason: "Arquivo consciente",
    });
    assert.equal(moved.id, activity.id);
    assert.equal(moved.status, "COMPLETED");
    assert.equal(moved.placements[0]?.explicitConfirmation, true);
  });
});

describe("responsáveis e permissões", () => {
  it("aceita um supervisor, vários executores e os dois papéis na mesma pessoa", async () => {
    const activity = await activities.create({
      name: `Equipe ${suffix}`,
      description: null,
      companyId: null,
      unitId: null,
      implementationId: null,
      stageId: null,
    });
    ids.activityIds.push(activity.id);
    await activities.assign(actors.gestor!, activity.id, {
      userId: actors.supervisor!.id,
      role: "SUPERVISOR",
    });
    await activities.assign(actors.gestor!, activity.id, {
      userId: actors.supervisor!.id,
      role: "EXECUTOR",
    });
    await activities.assign(actors.gestor!, activity.id, {
      userId: actors.executor!.id,
      role: "EXECUTOR",
    });
    await assert.rejects(
      () =>
        activities.assign(actors.gestor!, activity.id, {
          userId: actors.gestor!.id,
          role: "SUPERVISOR",
        }),
      (error: unknown) =>
        error instanceof ApiError &&
        error.code === "SUPERVISOR_ALREADY_ASSIGNED",
    );
    await assert.rejects(
      () =>
        activities.assign(actors.gestor!, activity.id, {
          userId: actors.executor!.id,
          role: "EXECUTOR",
        }),
      (error: unknown) =>
        error instanceof ApiError && error.code === "ASSIGNMENT_DUPLICATE",
    );
  });

  it("valida execução e conclusão pela permissão e pela atribuição", async () => {
    const activity = await activities.create({
      name: `Fluxo ${suffix}`,
      description: null,
      companyId: null,
      unitId: null,
      implementationId: null,
      stageId: null,
    });
    ids.activityIds.push(activity.id);

    await assert.rejects(
      () => activities.start(actors.executor!, activity.id),
      (error: unknown) =>
        error instanceof ApiError &&
        error.code === "ACTIVITY_EXECUTE_FORBIDDEN",
    );
    await assert.rejects(
      () => activities.complete(actors.supervisor!, activity.id),
      (error: unknown) =>
        error instanceof ApiError &&
        error.code === "ACTIVITY_COMPLETE_FORBIDDEN",
    );

    await activities.assign(actors.gestor!, activity.id, {
      userId: actors.executor!.id,
      role: "EXECUTOR",
    });
    await activities.assign(actors.gestor!, activity.id, {
      userId: actors.supervisor!.id,
      role: "SUPERVISOR",
    });
    const started = await activities.start(actors.executor!, activity.id);
    assert.equal(started.status, "IN_PROGRESS");
    const completed = await activities.complete(
      actors.supervisor!,
      activity.id,
    );
    assert.equal(completed.status, "COMPLETED");

    const managed = await activities.create({
      name: `Global ${suffix}`,
      description: null,
      companyId: null,
      unitId: null,
      implementationId: null,
      stageId: null,
    });
    ids.activityIds.push(managed.id);
    const byManager = await activities.complete(actors.gestor!, managed.id);
    assert.equal(byManager.status, "COMPLETED");
    const byFullProfile = await activities.create({
      name: `Perfil completo ${suffix}`,
      description: null,
      companyId: null,
      unitId: null,
      implementationId: null,
      stageId: null,
    });
    ids.activityIds.push(byFullProfile.id);
    const done = await activities.start(actors.operacao!, byFullProfile.id);
    assert.equal(done.status, "IN_PROGRESS");
    assert.equal(actors.operacao!.accessProfileId.length > 0, true);
  });
});

describe("schedule import transaction", () => {
  it("previews dependencies and writes a validated schedule", async () => {
    const implementation = await implementations.create({
      name: `Import ${suffix}`,
      description: null,
      templateId: null,
      companyId: ids.companyId,
      unitId: null,
      originalExpectedCompletionAt: null,
      commercialNotes: null,
    });
    ids.implementationIds.push(implementation.id);
    await implementations.assignResponsible(
      implementation.id,
      actors.operacao!.id,
      actors.gestor!.id,
    );
    await implementations.confirmReceipt(
      implementation.id,
      actors.operacao!.id,
      false,
    );
    const rows = [
      {
        key: "A",
        name: "Initial step",
        description: null,
        stageName: "Implementation",
        stageStartAt: "2026-01-01",
        stageEndAt: "2026-01-07",
        startAt: "2026-01-01",
        endAt: "2026-01-03",
        predecessors: [],
        executorEmails: [`executor.${suffix}@mega.local`],
        supervisorEmail: `supervisor.${suffix}@mega.local`,
      },
      {
        key: "B",
        name: "Validation",
        description: null,
        stageName: "Implementation",
        stageStartAt: "2026-01-01",
        stageEndAt: "2026-01-07",
        startAt: "2026-01-04",
        endAt: "2026-01-07",
        predecessors: ["A"],
        executorEmails: [],
        supervisorEmail: null,
      },
    ];
    const invalid = await scheduleImport.preview(implementation.id, {
      rows: [rows[0]!, { ...rows[1]!, predecessors: ["missing"] }],
    });
    assert.equal(invalid.valid, false);
    assert.equal(
      await prisma.activity.count({
        where: { implementationId: implementation.id },
      }),
      0,
    );
    assert.equal(
      (await scheduleImport.preview(implementation.id, { rows })).valid,
      true,
    );
    assert.deepEqual(
      await scheduleImport.import(actors.gestor!.id, implementation.id, {
        rows,
      }),
      { activitiesCreated: 2, stagesCreated: 1 },
    );
    const imported = await prisma.activity.findMany({
      where: { implementationId: implementation.id },
      include: { predecessors: true, assignments: true },
    });
    assert.equal(imported.length, 2);
    assert.equal(
      imported.find((item) => item.name === "Validation")?.predecessors.length,
      1,
    );
    assert.equal(
      imported.find((item) => item.name === "Initial step")?.assignments.length,
      2,
    );
  });

  it("rejects cyclic imports without writing partial rows", async () => {
    const implementation = await implementations.create({
      name: `Cycle ${suffix}`,
      description: null,
      templateId: null,
      companyId: null,
      unitId: null,
      originalExpectedCompletionAt: null,
      commercialNotes: null,
    });
    ids.implementationIds.push(implementation.id);
    await implementations.assignResponsible(
      implementation.id,
      actors.operacao!.id,
      actors.gestor!.id,
    );
    await implementations.confirmReceipt(
      implementation.id,
      actors.operacao!.id,
      false,
    );
    const rows = [
      {
        key: "A",
        name: "A",
        description: null,
        stageName: null,
        startAt: null,
        endAt: null,
        predecessors: ["B"],
        executorEmails: [],
        supervisorEmail: null,
      },
      {
        key: "B",
        name: "B",
        description: null,
        stageName: null,
        startAt: null,
        endAt: null,
        predecessors: ["A"],
        executorEmails: [],
        supervisorEmail: null,
      },
    ];
    const result = await scheduleImport.preview(implementation.id, { rows });
    assert.equal(result.valid, false);
    assert.equal(
      result.issues.some((issue) => issue.message.includes("ciclo")),
      true,
    );
    await assert.rejects(
      () =>
        scheduleImport.import(actors.gestor!.id, implementation.id, { rows }),
      (error: unknown) =>
        error instanceof ApiError && error.code === "SCHEDULE_IMPORT_INVALID",
    );
    assert.equal(
      await prisma.activity.count({
        where: { implementationId: implementation.id },
      }),
      0,
    );
  });
});

describe("listagem gerencial: responsável, previsões e situação do prazo", () => {
  it("expõe responsável e previsões no resumo e filtra por responsável e prazo", async () => {
    const company = await prisma.company.create({ data: { tradeName: `Listagem ${suffix}` } });
    ids.listCompanyId = company.id;
    const create = async (name: string, original: string | null) => {
      const created = await implementations.create({
        name: `${name} ${suffix}`,
        description: null,
        templateId: null,
        companyId: company.id,
        unitId: null,
        originalExpectedCompletionAt: original,
        commercialNotes: null,
      });
      ids.implementationIds.push(created.id);
      return created;
    };
    const receive = async (id: string) => {
      await implementations.assignResponsible(id, actors.operacao!.id, actors.gestor!.id);
      await implementations.confirmReceipt(id, actors.operacao!.id, false);
    };

    const overdue = await create("Atrasada", "2020-01-10");
    await receive(overdue.id);
    const waiting = await create("Aguardando", "2999-01-01");
    const revised = await create("Revisada", "2020-01-10");
    await receive(revised.id);
    await implementations.updateCurrentForecast(revised.id, actors.operacao!.id, "2999-06-30", "Provedor reagendou.");
    await activities.create({
      name: `Atividade listada ${suffix}`,
      description: null,
      companyId: null,
      unitId: null,
      implementationId: revised.id,
      stageId: null,
    }, actors.operacao!.id);

    const all = await implementations.findAll({ page: 1, pageSize: 20, companyId: company.id, includeActivities: false });
    assert.equal(all.total, 3);
    const byName = (prefix: string) => all.items.find((item) => item.name.startsWith(prefix))!;

    const overdueItem = byName("Atrasada");
    assert.equal(overdueItem.responsible?.id, actors.operacao!.id);
    assert.ok(overdueItem.receivedAt);
    assert.equal(overdueItem.deadlineStatus, "OVERDUE");
    assert.ok((overdueItem.daysOverdue ?? 0) > 0);
    assert.equal("activities" in overdueItem, false);

    const waitingItem = byName("Aguardando");
    assert.equal(waitingItem.responsible, null);
    assert.equal(waitingItem.deadlineStatus, "AWAITING_HANDOFF");

    const revisedItem = byName("Revisada");
    assert.equal(revisedItem.deadlineStatus, "ON_TIME");
    assert.equal(revisedItem.originalExpectedCompletionAt?.toISOString().slice(0, 10), "2020-01-10");
    assert.equal(revisedItem.currentExpectedCompletionAt?.toISOString().slice(0, 10), "2999-06-30");

    const overdueOnly = await implementations.findAll({ page: 1, pageSize: 20, companyId: company.id, deadline: "OVERDUE", includeActivities: false });
    assert.deepEqual(overdueOnly.items.map((item) => item.id), [overdue.id]);

    const onTime = await implementations.findAll({ page: 1, pageSize: 20, companyId: company.id, deadline: "ON_TIME", includeActivities: false });
    assert.deepEqual(onTime.items.map((item) => item.id), [revised.id]);

    const byResponsible = await implementations.findAll({ page: 1, pageSize: 20, companyId: company.id, responsibleId: actors.operacao!.id, includeActivities: false });
    assert.deepEqual(new Set(byResponsible.items.map((item) => item.id)), new Set([overdue.id, revised.id]));

    const withActivities = await implementations.findAll({ page: 1, pageSize: 20, companyId: company.id, includeActivities: true });
    const listed = withActivities.items.find((item) => item.id === revised.id)!;
    assert.equal(listed.activities?.length, 1);
    assert.equal(listed.activities?.[0]?.stageName, null);
    assert.deepEqual(withActivities.items.find((item) => item.id === waiting.id)!.activities, []);

    const responsibles = await implementations.listResponsiblesInUse();
    assert.ok(responsibles.some((user) => user.id === actors.operacao!.id));
  });
});

describe("criação com responsável inicial", () => {
  const base = (name: string) => ({
    name: `${name} ${suffix}`,
    description: null,
    templateId: ids.templateId,
    companyId: ids.companyId,
    unitId: ids.unitId,
    originalExpectedCompletionAt: null,
    commercialNotes: null,
  });

  it("cria, copia o template e atribui na mesma transação, com histórico e notificação", async () => {
    const notificationsBefore = await prisma.notification.count({ where: { userId: actors.operacao!.id } });
    const created = await implementations.create(
      { ...base("Com responsável"), responsibleUserId: actors.operacao!.id },
      actors.gestor!.id,
    );
    ids.implementationIds.push(created.id);

    assert.equal(created.status, "WAITING_RECEIPT");
    assert.equal(created.responsible?.id, actors.operacao!.id);
    assert.ok(created.responsibleAssignedAt);
    assert.equal(created.receivedAt, null);
    assert.equal(created.stages.length, 1, "estrutura do template copiada");

    const events = await prisma.implementationEvent.findMany({ where: { implementationId: created.id } });
    const assigned = events.find((event) => event.eventType === "RESPONSIBLE_ASSIGNED");
    assert.ok(assigned, "atribuição registrada no histórico");
    assert.equal(assigned.actorUserId, actors.gestor!.id);

    const notificationsAfter = await prisma.notification.count({ where: { userId: actors.operacao!.id } });
    assert.equal(notificationsAfter, notificationsBefore + 1, "responsável notificado");
  });

  it("sem responsável continua criando em Aguardando responsável", async () => {
    const created = await implementations.create(base("Sem responsável"), actors.gestor!.id);
    ids.implementationIds.push(created.id);
    assert.equal(created.status, "WAITING_ASSIGNMENT");
    assert.equal(created.responsible, null);
  });

  it("responsável inelegível desfaz a criação inteira (sem implantação pela metade)", async () => {
    const name = `${base("Inelegível").name}`;
    await assert.rejects(
      implementations.create({ ...base("Inelegível"), responsibleUserId: actors.executor!.id }, actors.gestor!.id),
      (error: unknown) => error instanceof ApiError && error.code === "IMPLEMENTATION_RESPONSIBLE_NOT_ELIGIBLE",
    );
    assert.equal(await prisma.implementation.count({ where: { name } }), 0);
  });

  it("responsável inexistente desfaz a criação inteira", async () => {
    const name = `${base("Inexistente").name}`;
    await assert.rejects(
      implementations.create(
        { ...base("Inexistente"), responsibleUserId: "00000000-0000-4000-8000-000000000000" },
        actors.gestor!.id,
      ),
      (error: unknown) => error instanceof ApiError && error.code === "IMPLEMENTATION_RESPONSIBLE_NOT_FOUND",
    );
    assert.equal(await prisma.implementation.count({ where: { name } }), 0);
  });
});

describe("histórico paginado", () => {
  it("pagina sem repetir nem perder eventos gravados no mesmo instante", async () => {
    const created = await implementations.create(
      {
        name: `Histórico ${suffix}`,
        description: null,
        templateId: null,
        companyId: ids.companyId,
        unitId: null,
        originalExpectedCompletionAt: null,
        commercialNotes: null,
      },
      actors.gestor!.id,
    );
    ids.implementationIds.push(created.id);
    const sameInstant = new Date("2026-01-01T12:00:00.000Z");
    await prisma.implementationEvent.createMany({
      data: Array.from({ length: 23 }, (_, index) => ({
        implementationId: created.id,
        actorName: "Teste",
        eventType: "STAGE_CREATED",
        description: `Evento ${index}`,
        createdAt: sameInstant,
      })),
    });
    const documents = new ImplementationDocumentsService();
    const seen: string[] = [];
    for (let page = 1; page <= 3; page++) {
      const result = await documents.listEvents(created.id, page, 10);
      seen.push(...result.items.map((item) => item.id));
    }
    assert.equal(seen.length, 23);
    assert.equal(new Set(seen).size, 23, "nenhum evento repetido entre páginas");
  });
});
