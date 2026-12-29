import type { Prisma } from "../../../src/generated/prisma/client.js";
import { computeProgress, describeReportDate, type DailyReportActivityStatus } from "../../../src/modules/daily-reports/daily-reports.rules.js";
import { dailyReportFullInclude, presentDailyReportContent } from "../../../src/modules/daily-reports/daily-reports.presenter.js";
import { dailyReportNotifications } from "../../../src/modules/notifications/notification-messages.js";
import type { DemoContext } from "./context.js";
import { ensureStoredFile } from "./files.js";
import type { DemoOrganizations, ProviderKey } from "./organizations.js";
import type { DemoPeople, DemoUserKey } from "./people.js";
import { illustrativePng, ILLUSTRATIVE_HEIGHT, ILLUSTRATIVE_WIDTH, type Scene } from "./png.js";

/**
 * Diários de obra fictícios cobrindo todo o fluxo: rascunho, em
 * preenchimento, em análise, aprovado, reprovado (com justificativa) e
 * retificado (com histórico de revisões congeladas). Seguem as regras do
 * módulo: aprovação, reprovação e retificação feitas pelo ADMINISTRADOR;
 * preenchimento e envio por quem tem DAILY_REPORTS_EDIT; evolução calculada
 * por computeProgress; snapshot de aprovação pelo mesmo presenter da API.
 */

const WEATHER = {
  clear: "Claro / Praticável",
  cloudy: "Nublado / Praticável",
  rainWorkable: "Chuvoso / Praticável",
  rainStopped: "Chuvoso / Não praticável",
} as const;
type Weather = keyof typeof WEATHER;

type ImplementationKey = "vv1-fibra" | "sa2-radio";
type TemplateActivityKey = "infra" | "install";

interface ActivitySeed {
  key: string;
  name: string;
  description?: string;
  status: DailyReportActivityStatus;
  planned?: number;
  executed?: number;
  unit?: string;
  /** Evolução informada quando não há base de cálculo (Em andamento/Suspensa sem quantidades). */
  progress?: number;
  /** Vínculo com a atividade planejada da implantação (não altera o planejamento). */
  planned_activity?: TemplateActivityKey;
  notes?: string;
  children?: ActivitySeed[];
}

interface LaborSeed {
  role: string;
  quantity?: number;
  user?: DemoUserKey;
  provider?: ProviderKey;
  companyName?: string;
  professionalName?: string;
  notes?: string;
}

interface PhotoSeed {
  key: string;
  activity?: string;
  location: string;
  caption: string;
  hour: number;
  scene: Scene;
}

type Step =
  | { type: "submit"; by: DemoUserKey; offset: number; hour: number; minute?: number }
  | { type: "approve"; by: DemoUserKey; offset: number; hour: number; notes?: string }
  | { type: "reject"; by: DemoUserKey; offset: number; hour: number; reason: string }
  | { type: "rectify"; by: DemoUserKey; offset: number; hour: number; reason: string }
  | { type: "change"; activity: string; executed: number };

interface ReportSeed {
  key: string;
  offset: number;
  implementation?: ImplementationKey;
  company?: "serraAzul";
  workName?: string;
  createdBy: DemoUserKey;
  createdHour: number;
  morning?: Weather;
  afternoon?: Weather;
  weatherNotes?: string;
  notes?: string;
  labor?: LaborSeed[];
  activities?: ActivitySeed[];
  photos?: PhotoSeed[];
  flow?: Step[];
}

const CIVIL = "Construtora Alvorada (fictícia)";

const REPORTS: ReportSeed[] = [
  {
    key: "sa2-d1",
    offset: -9,
    implementation: "sa2-radio",
    createdBy: "ownerCaio",
    createdHour: 7,
    morning: "rainStopped",
    afternoon: "cloudy",
    weatherNotes: "Chuva forte até as 11h; solo encharcado na área do mastro.",
    notes: "Atividades retomadas às 13h, depois da chuva. Concretagem remarcada.",
    labor: [
      { role: "Engenheiro", user: "ownerCaio" },
      { role: "Supervisor", user: "supervisorPaulo" },
      { role: "Instalador", user: "executorRuan" },
      { role: "Pedreiro", quantity: 3, companyName: CIVIL, notes: "Equipe terceirizada de obras civis." },
    ],
    activities: [
      {
        key: "base",
        name: "Base do mastro da antena",
        planned_activity: "infra",
        status: "SUSPENDED",
        planned: 1,
        executed: 0,
        unit: "un",
        notes: "Concretagem suspensa pela chuva.",
        children: [
          { key: "dig", name: "Escavação da base (1,5 m × 1,5 m × 1,2 m)", status: "COMPLETED" },
          { key: "rebar", name: "Montagem da armadura", status: "IN_PROGRESS", progress: 60 },
          { key: "pour", name: "Concretagem", status: "NOT_EXECUTED", notes: "Adiada para o próximo dia praticável." },
        ],
      },
    ],
    photos: [
      { key: "p1", activity: "dig", location: "UFV Serra Azul II — área do mastro", caption: "Escavação concluída antes da chuva.", hour: 8, scene: { kind: "concrete", sky: "rain", variant: 0 } },
      { key: "p2", activity: "rebar", location: "UFV Serra Azul II — área do mastro", caption: "Armadura em montagem após a chuva.", hour: 14, scene: { kind: "concrete", sky: "cloudy", variant: 1 } },
    ],
    flow: [
      { type: "submit", by: "ownerCaio", offset: -9, hour: 18 },
      { type: "approve", by: "admin", offset: -8, hour: 9 },
    ],
  },
  {
    key: "sa2-d2",
    offset: -7,
    implementation: "sa2-radio",
    createdBy: "ownerCaio",
    createdHour: 7,
    morning: "rainWorkable",
    afternoon: "clear",
    weatherNotes: "Garoa fraca no início da manhã, sem impedir o serviço.",
    labor: [
      { role: "Engenheiro", user: "ownerCaio" },
      { role: "Supervisor", user: "supervisorPaulo" },
      { role: "Instalador", user: "executorRuan" },
      { role: "Pedreiro", quantity: 3, companyName: CIVIL },
      { role: "Operador de betoneira", quantity: 1, companyName: CIVIL },
    ],
    activities: [
      {
        key: "pour",
        name: "Concretagem da base do mastro",
        planned_activity: "infra",
        status: "COMPLETED",
        planned: 2.5,
        executed: 2,
        unit: "m³",
        children: [
          { key: "cast", name: "Lançamento e adensamento do concreto", status: "COMPLETED" },
          { key: "cure", name: "Cura úmida iniciada", status: "IN_PROGRESS", progress: 20, notes: "Manter úmida por 7 dias." },
        ],
      },
    ],
    photos: [
      { key: "p1", activity: "cast", location: "UFV Serra Azul II — área do mastro", caption: "Concretagem da base do mastro.", hour: 10, scene: { kind: "concrete", sky: "clear", variant: 2 } },
      { key: "p2", location: "UFV Serra Azul II — acesso", caption: "Chegada do concreto usinado pelo acesso da usina.", hour: 9, scene: { kind: "pole", sky: "clear", variant: 1 } },
    ],
    flow: [
      { type: "submit", by: "ownerCaio", offset: -7, hour: 17, minute: 30 },
      { type: "approve", by: "admin", offset: -6, hour: 9 },
      { type: "rectify", by: "admin", offset: -4, hour: 10, reason: "Volume lançado foi de 2,5 m³, conforme a nota fiscal da usina de concreto; o diário registrou 2,0 m³." },
      { type: "change", activity: "pour", executed: 2.5 },
      { type: "submit", by: "ownerCaio", offset: -4, hour: 15 },
      { type: "approve", by: "admin", offset: -4, hour: 17, notes: "Quantidade corrigida conforme a nota fiscal." },
    ],
  },
  {
    key: "vv1-d1",
    offset: -6,
    implementation: "vv1-fibra",
    createdBy: "executorTiago",
    createdHour: 7,
    morning: "clear",
    afternoon: "clear",
    labor: [
      { role: "Técnico", user: "executorTiago" },
      { role: "Instalador", user: "executorRuan" },
      { role: "Eletricista", user: "executorDebora" },
      { role: "Equipe de posteamento", quantity: 4, provider: "planalto", notes: "Equipe do provedor." },
    ],
    activities: [
      {
        key: "poles",
        name: "Implantação de postes para a rota da fibra",
        planned_activity: "infra",
        status: "IN_PROGRESS",
        planned: 12,
        executed: 4,
        unit: "un",
        children: [
          { key: "holes", name: "Marcação e abertura de cavas (postes 1 a 6)", status: "COMPLETED", planned: 6, executed: 6, unit: "un" },
          { key: "lift", name: "Içamento e prumo dos postes", status: "IN_PROGRESS", planned: 12, executed: 4, unit: "un" },
        ],
      },
    ],
    photos: [
      { key: "p1", activity: "lift", location: "UFV Vale Verde I — estrada interna", caption: "Postes 1 a 4 içados ao longo da estrada interna.", hour: 15, scene: { kind: "pole", sky: "clear", variant: 0 } },
      { key: "p2", activity: "holes", location: "UFV Vale Verde I — estrada interna", caption: "Cavas abertas para os postes 5 e 6.", hour: 11, scene: { kind: "concrete", sky: "clear", variant: 1 } },
    ],
    flow: [
      { type: "submit", by: "executorTiago", offset: -6, hour: 17 },
      { type: "approve", by: "admin", offset: -5, hour: 9 },
    ],
  },
  {
    key: "vv1-d2",
    offset: -5,
    implementation: "vv1-fibra",
    createdBy: "executorTiago",
    createdHour: 7,
    morning: "cloudy",
    afternoon: "rainWorkable",
    labor: [
      { role: "Técnico", user: "executorTiago" },
      { role: "Instalador", user: "executorRuan" },
      { role: "Equipe de posteamento", quantity: 4, provider: "planalto" },
    ],
    activities: [
      { key: "poles", name: "Implantação de postes para a rota da fibra", planned_activity: "infra", status: "IN_PROGRESS", planned: 12, executed: 6, unit: "un" },
      { key: "road", name: "Travessia aérea da rodovia municipal", status: "IN_PROGRESS", progress: 30, notes: "Aguardando sinalização da prefeitura para o lançamento." },
    ],
    photos: [{ key: "p1", activity: "poles", location: "UFV Vale Verde I — estrada interna", caption: "Postes 5 e 6 içados.", hour: 14, scene: { kind: "pole", sky: "cloudy", variant: 2 } }],
    flow: [
      { type: "submit", by: "executorTiago", offset: -5, hour: 17, minute: 30 },
      { type: "reject", by: "admin", offset: -4, hour: 9, reason: "Faltam as fotos da travessia da rodovia e a quantidade de postes (6) não confere com o relatório da equipe do provedor (7). Corrija e reenvie." },
    ],
  },
  {
    key: "cftv-sa",
    offset: -4,
    company: "serraAzul",
    workName: "Manutenção CFTV — UFVs Serra Azul I e II",
    createdBy: "executorTiago",
    createdHour: 8,
    morning: "clear",
    afternoon: "cloudy",
    notes: "Serviço avulso solicitado pela cooperativa, sem implantação vinculada.",
    labor: [
      { role: "Técnico", user: "executorTiago" },
      { role: "Eletricista", user: "executorDebora" },
    ],
    activities: [
      {
        key: "sa1",
        name: "UFV Serra Azul I — Manutenção CFTV",
        status: "COMPLETED",
        children: [
          { key: "ptz01", name: "PTZ 01 — Substituição de cabo de rede", status: "COMPLETED", planned: 0, executed: 1, unit: "un" },
          { key: "cp13", name: "CP13 — Câmera danificada: realizada substituição", status: "COMPLETED", planned: 0, executed: 1, unit: "un" },
        ],
      },
      { key: "sa2", name: "UFV Serra Azul II — Levantamento de materiais para recomposição CFTV e IoT", status: "COMPLETED", planned: 0, executed: 1, unit: "un" },
    ],
    photos: [
      { key: "p1", activity: "ptz01", location: "UFV Serra Azul I", caption: "PTZ 01 após a troca do cabo de rede.", hour: 10, scene: { kind: "camera", sky: "clear", variant: 0 } },
      { key: "p2", activity: "cp13", location: "UFV Serra Azul I", caption: "CP13 com a câmera substituída.", hour: 11, scene: { kind: "camera", sky: "clear", variant: 2 } },
      { key: "p3", activity: "sa2", location: "UFV Serra Azul II", caption: "Quadro de CFTV e IoT: itens levantados para recomposição.", hour: 15, scene: { kind: "rack", sky: "cloudy", variant: 1 } },
    ],
    flow: [
      { type: "submit", by: "executorTiago", offset: -4, hour: 18 },
      { type: "approve", by: "admin", offset: -3, hour: 9 },
    ],
  },
  {
    key: "sa2-d3",
    offset: -3,
    implementation: "sa2-radio",
    createdBy: "ownerCaio",
    createdHour: 7,
    morning: "clear",
    afternoon: "clear",
    labor: [
      { role: "Engenheiro", user: "ownerCaio" },
      { role: "Supervisor", user: "supervisorPaulo" },
      { role: "Instalador", user: "executorRuan" },
      { role: "Eletricista", user: "executorDebora" },
    ],
    activities: [
      {
        key: "radio",
        name: "Instalação do rádio e da antena no mastro",
        planned_activity: "install",
        status: "IN_PROGRESS",
        planned: 2,
        executed: 1,
        unit: "un",
        children: [
          { key: "antenna", name: "Fixação da antena a 18 m", status: "COMPLETED" },
          { key: "cable", name: "Lançamento do cabo até o abrigo", status: "IN_PROGRESS", planned: 60, executed: 40, unit: "m" },
        ],
      },
      { key: "ground", name: "Aterramento do mastro", status: "COMPLETED" },
    ],
    photos: [
      { key: "p1", activity: "antenna", location: "UFV Serra Azul II — mastro", caption: "Antena fixada no mastro.", hour: 11, scene: { kind: "mast", sky: "clear", variant: 0 } },
      { key: "p2", activity: "cable", location: "UFV Serra Azul II — abrigo de equipamentos", caption: "Cabo lançado até o abrigo.", hour: 16, scene: { kind: "cable", sky: "clear", variant: 1 } },
    ],
    flow: [
      { type: "submit", by: "ownerCaio", offset: -3, hour: 18 },
      { type: "approve", by: "admin", offset: -2, hour: 9 },
      { type: "rectify", by: "admin", offset: -1, hour: 9, reason: "Incluir na mão de obra o técnico do provedor que acompanhou o alinhamento da antena." },
    ],
  },
  {
    key: "vv1-d3",
    offset: -2,
    implementation: "vv1-fibra",
    createdBy: "executorTiago",
    createdHour: 7,
    morning: "clear",
    afternoon: "clear",
    labor: [
      { role: "Técnico", user: "executorTiago" },
      { role: "Instalador", user: "executorRuan" },
      { role: "Equipe de posteamento", quantity: 4, provider: "planalto" },
    ],
    activities: [
      { key: "poles", name: "Implantação de postes para a rota da fibra", planned_activity: "infra", status: "IN_PROGRESS", planned: 12, executed: 9, unit: "un" },
      { key: "road", name: "Travessia aérea da rodovia municipal", status: "COMPLETED", notes: "Lançamento feito com sinalização da prefeitura." },
    ],
    photos: [
      { key: "p1", activity: "road", location: "UFV Vale Verde I — rodovia municipal", caption: "Travessia aérea concluída.", hour: 10, scene: { kind: "pole", sky: "clear", variant: 1 } },
      { key: "p2", activity: "poles", location: "UFV Vale Verde I — estrada interna", caption: "Postes 7 a 9 içados.", hour: 16, scene: { kind: "pole", sky: "clear", variant: 2 } },
    ],
    flow: [{ type: "submit", by: "executorTiago", offset: -2, hour: 17 }],
  },
  {
    key: "vv1-d4",
    offset: -1,
    implementation: "vv1-fibra",
    createdBy: "executorTiago",
    createdHour: 7,
    morning: "clear",
    labor: [
      { role: "Técnico", user: "executorTiago" },
      { role: "Instalador", user: "executorRuan" },
    ],
    activities: [{ key: "poles", name: "Implantação de postes para a rota da fibra", planned_activity: "infra", status: "IN_PROGRESS", planned: 12, executed: 11, unit: "un" }],
    photos: [{ key: "p1", activity: "poles", location: "UFV Vale Verde I — estrada interna", caption: "Postes 10 e 11 içados.", hour: 11, scene: { kind: "pole", sky: "clear", variant: 0 } }],
  },
  { key: "sa2-d4", offset: 0, implementation: "sa2-radio", createdBy: "ownerCaio", createdHour: 7 },
];

const TEMPLATE_ACTIVITY_NAME: Record<TemplateActivityKey, string> = {
  infra: "Preparação da infraestrutura externa",
  install: "Instalação de equipamentos",
};

const IMPLEMENTATION_NAME: Record<ImplementationKey, string> = {
  "vv1-fibra": "Fibra dedicada — UFV Vale Verde I",
  "sa2-radio": "Rádio enlace — UFV Serra Azul II",
};

export async function seedDailyReports(ctx: DemoContext, people: DemoPeople, orgs: DemoOrganizations) {
  const { prisma } = ctx;
  const conditions = await prisma.dailyReportWeatherCondition.findMany({ select: { id: true, name: true, workable: true } });
  const condition = (key: Weather | undefined) => {
    if (!key) return { id: null, name: null, workable: null };
    const row = conditions.find((item) => item.name === WEATHER[key]);
    if (!row) throw new Error(`Condição climática “${WEATHER[key]}” não está no catálogo (migration do Diário de Obra).`);
    return row;
  };
  // Nada no futuro: o "agora" do seed limita todos os horários.
  const now = Date.now();
  const at = (offset: number, hour: number, minute = 0) => {
    const value = ctx.at(offset, hour, minute);
    return value.getTime() > now - 60_000 ? new Date(Math.max(ctx.at(offset, 0).getTime(), now - 60_000)) : value;
  };
  let photoFiles = 0;

  for (const seed of REPORTS) {
    const id = ctx.id(`daily-report:${seed.key}`);
    const photos = (seed.photos ?? []).map((photo) => ({ ...photo, id: ctx.id(`daily-report-photo:${seed.key}:${photo.key}`), png: illustrativePng(photo.scene) }));
    for (const photo of photos) if (await ensureStoredFile(`evidences/${photo.id}.png`, photo.png)) photoFiles += 1;

    await ctx.once("dailyReport", id, () =>
      prisma.$transaction(async (tx) => {
        const implementation = seed.implementation
          ? await tx.implementation.findUniqueOrThrow({ where: { id: ctx.id(`implementation:${seed.implementation}`) }, select: { id: true, name: true, companyId: true, responsibleUserId: true } })
          : null;
        if (implementation && implementation.name !== IMPLEMENTATION_NAME[seed.implementation!]) throw new Error(`Implantação inesperada para ${seed.key}.`);
        const companyId = implementation?.companyId ?? (seed.company ? orgs.companies[seed.company].id : null);
        const creator = people.users[seed.createdBy];
        const createdAt = at(seed.offset, seed.createdHour, 10);
        const reportDate = ctx.day(seed.offset);
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('daily_reports.number'))`;
        const number = ((await tx.dailyReport.aggregate({ _max: { number: true } }))._max.number ?? 0) + 1;
        const morning = condition(seed.morning);
        const afternoon = condition(seed.afternoon);
        const hasContent = Boolean(seed.morning || seed.labor?.length || seed.activities?.length);

        await tx.dailyReport.create({
          data: {
            id,
            number,
            implementationId: implementation?.id ?? null,
            companyId,
            workName: seed.workName ?? null,
            reportDate,
            status: hasContent ? "IN_PROGRESS" : "DRAFT",
            morningConditionId: morning.id,
            morningConditionName: morning.name,
            morningWorkable: morning.workable,
            afternoonConditionId: afternoon.id,
            afternoonConditionName: afternoon.name,
            afternoonWorkable: afternoon.workable,
            weatherNotes: seed.weatherNotes ?? null,
            notes: seed.notes ?? null,
            createdById: creator.id,
            createdByName: creator.name,
            createdAt,
            updatedAt: createdAt,
          },
        });

        for (const [index, item] of (seed.labor ?? []).entries()) {
          const user = item.user ? people.users[item.user] : null;
          const provider = item.provider ? orgs.providers[item.provider] : null;
          await tx.dailyReportLabor.create({
            data: {
              id: ctx.id(`daily-report-labor:${seed.key}:${index}`),
              dailyReportId: id,
              role: item.role,
              quantity: item.quantity ?? 1,
              userId: user?.id ?? null,
              providerId: provider?.id ?? null,
              professionalName: user?.name ?? item.professionalName ?? null,
              companyName: provider?.name ?? item.companyName ?? (user ? "MEGA" : null),
              notes: item.notes ?? null,
              sortOrder: index,
            },
          });
        }

        const activityIds = new Map<string, string>();
        let order = 0;
        const createActivity = async (item: ActivitySeed, parentId: string | null) => {
          const activityId = ctx.id(`daily-report-activity:${seed.key}:${item.key}`);
          activityIds.set(item.key, activityId);
          const computed = computeProgress({ status: item.status, plannedQuantity: item.planned ?? null, executedQuantity: item.executed ?? null });
          await tx.dailyReportActivity.create({
            data: {
              id: activityId,
              dailyReportId: id,
              parentId,
              activityId: item.planned_activity && seed.implementation ? ctx.id(`activity:${seed.implementation}:${item.planned_activity}`) : null,
              activityName: item.planned_activity ? TEMPLATE_ACTIVITY_NAME[item.planned_activity] : null,
              name: item.name,
              description: item.description ?? null,
              status: item.status,
              plannedQuantity: item.planned ?? null,
              executedQuantity: item.executed ?? null,
              unit: item.unit ?? null,
              progressPercent: computed ?? item.progress ?? 0,
              progressManual: false,
              notes: item.notes ?? null,
              sortOrder: order++,
              createdAt,
              updatedAt: createdAt,
            },
          });
          for (const child of item.children ?? []) await createActivity(child, activityId);
        };
        for (const item of seed.activities ?? []) await createActivity(item, null);

        for (const [index, photo] of photos.entries()) {
          const takenAt = at(seed.offset, photo.hour, 15);
          await tx.dailyReportPhoto.create({
            data: {
              id: photo.id,
              dailyReportId: id,
              dailyReportActivityId: photo.activity ? activityIds.get(photo.activity)! : null,
              locationLabel: photo.location,
              caption: photo.caption,
              takenAt,
              storageKey: `evidences/${photo.id}.png`,
              originalName: `foto-ilustrativa-${seed.key}-${photo.key}.png`,
              mimeType: "image/png",
              sizeBytes: photo.png.length,
              width: ILLUSTRATIVE_WIDTH,
              height: ILLUSTRATIVE_HEIGHT,
              sortOrder: index,
              uploadedById: creator.id,
              uploaderName: creator.name,
              createdAt: takenAt,
              updatedAt: takenAt,
            },
          });
        }

        // Histórico: mesmo formato do serviço, espelhado na implantação quando houver.
        let eventIndex = 0;
        let version = 1;
        const event = async (actorKey: DemoUserKey, when: Date, eventType: string, description: string, values: { previous?: Prisma.InputJsonValue; next?: Prisma.InputJsonValue; reason?: string | null }) => {
          const actor = people.users[actorKey];
          const common = { actorUserId: actor.id, actorName: actor.name, eventType, description, previousValues: values.previous, newValues: values.next, reason: values.reason ?? null, createdAt: when };
          await tx.dailyReportEvent.create({ data: { id: ctx.id(`daily-report-event:${seed.key}:${eventIndex}`), dailyReportId: id, ...common } });
          if (implementation) {
            await tx.implementationEvent.create({ data: { id: ctx.id(`implementation-event:daily-report:${seed.key}:${eventIndex}`), implementationId: implementation.id, entityType: "DAILY_REPORT", entityId: id, ...common } });
          }
          eventIndex += 1;
        };
        const notificationsToCreate: Prisma.NotificationCreateManyInput[] = [];
        const ref = { id, number, reportDate, workLabel: seed.workName ?? implementation?.name ?? null };
        const notify = (draft: { userId: string | null | undefined; type: string; title: string; message: string; entityType: string; entityId: string }, actorId: string, when: Date, read: boolean) => {
          if (!draft.userId || draft.userId === actorId || notificationsToCreate.some((item) => item.userId === draft.userId && item.type === draft.type && item.createdAt === when)) return;
          notificationsToCreate.push({
            id: ctx.id(`notification:daily-report:${seed.key}:${notificationsToCreate.length}`),
            userId: draft.userId,
            type: draft.type,
            title: draft.title,
            message: draft.message,
            entityType: draft.entityType,
            entityId: draft.entityId,
            createdAt: when,
            readAt: read ? new Date(when.getTime() + 3 * 3_600_000) : null,
          });
        };

        await event(seed.createdBy, createdAt, "DAILY_REPORT_CREATED", `Diário de obra nº ${number} aberto para ${describeReportDate(reportDate).short}.`, {
          next: { number, reportDate: ctx.isoDay(seed.offset), companyId, implementationId: implementation?.id ?? null, workName: seed.workName ?? null, copiedLabor: 0 },
        });

        let status: string = hasContent ? "IN_PROGRESS" : "DRAFT";
        let revision = -1;
        let submitted: { id: string; at: Date } | null = null;
        const flow = seed.flow ?? [];
        for (const [stepIndex, step] of flow.entries()) {
          const isLast = stepIndex === flow.length - 1;
          if (step.type === "change") {
            const activityId = activityIds.get(step.activity)!;
            const current = await tx.dailyReportActivity.findUniqueOrThrow({ where: { id: activityId } });
            const progress = computeProgress({ status: current.status, plannedQuantity: current.plannedQuantity === null ? null : Number(current.plannedQuantity), executedQuantity: step.executed });
            await tx.dailyReportActivity.update({ where: { id: activityId }, data: { executedQuantity: step.executed, progressPercent: progress ?? current.progressPercent } });
            version += 1;
            continue;
          }
          const actor = people.users[step.by];
          const when = at(step.offset, step.hour, "minute" in step ? (step.minute ?? 0) : 0);
          if (step.type === "submit") {
            submitted = { id: actor.id, at: when };
            await tx.dailyReport.update({ where: { id }, data: { status: "IN_REVIEW", submittedAt: when, submittedById: actor.id, rejectedReason: null } });
            await event(step.by, when, "DAILY_REPORT_SUBMITTED", `Diário de obra nº ${number} enviado para análise.`, { previous: { status }, next: { status: "IN_REVIEW" } });
            notify(dailyReportNotifications.submitted(implementation?.responsibleUserId ?? null, ref, actor.name), actor.id, when, !isLast);
            status = "IN_REVIEW";
          } else if (step.type === "approve") {
            revision += 1;
            const updated = await tx.dailyReport.update({
              where: { id },
              data: { status: "APPROVED", approvedById: actor.id, approvedByName: actor.name, approvedAt: when, revision, rejectedReason: null },
              include: dailyReportFullInclude,
            });
            await tx.dailyReportRevision.create({
              data: {
                id: ctx.id(`daily-report-revision:${seed.key}:${revision}`),
                dailyReportId: id,
                revision,
                snapshot: presentDailyReportContent(updated) as unknown as Prisma.InputJsonValue,
                approvedById: actor.id,
                approvedByName: actor.name,
                approvedAt: when,
                createdAt: when,
              },
            });
            await event(step.by, when, "DAILY_REPORT_APPROVED", revision > 0 ? `Diário de obra nº ${number} aprovado (retificação ${revision}).` : `Diário de obra nº ${number} aprovado.`, {
              previous: { status },
              next: { status: "APPROVED", revision },
              reason: step.notes ?? null,
            });
            for (const userId of [creator.id, submitted?.id]) notify(dailyReportNotifications.approved(userId, ref, actor.name), actor.id, when, !isLast);
            status = "APPROVED";
          } else if (step.type === "reject") {
            await tx.dailyReport.update({ where: { id }, data: { status: "REJECTED", rejectedReason: step.reason } });
            await event(step.by, when, "DAILY_REPORT_REJECTED", `Diário de obra nº ${number} reprovado.`, { previous: { status }, next: { status: "REJECTED" }, reason: step.reason });
            for (const userId of [creator.id, submitted?.id]) notify(dailyReportNotifications.rejected(userId, ref, actor.name, step.reason), actor.id, when, false);
            status = "REJECTED";
          } else {
            const current = await tx.dailyReport.findUniqueOrThrow({ where: { id }, select: { revision: true, approvedByName: true, approvedAt: true } });
            await tx.dailyReport.update({ where: { id }, data: { status: "RECTIFIED", approvedById: null, approvedByName: null, approvedAt: null } });
            await event(step.by, when, "DAILY_REPORT_RECTIFICATION_OPENED", `Retificação aberta no diário de obra nº ${number}.`, {
              previous: { status, revision: current.revision, approvedBy: current.approvedByName, approvedAt: current.approvedAt?.toISOString() ?? null },
              next: { status: "RECTIFIED" },
              reason: step.reason,
            });
            notify(dailyReportNotifications.rectificationOpened(creator.id, ref, actor.name, step.reason), actor.id, when, !isLast);
            status = "RECTIFIED";
          }
          version += 1;
        }

        const lastMoment = flow.reduce<Date>((latest, step) => (step.type === "change" ? latest : new Date(Math.max(latest.getTime(), at(step.offset, step.hour).getTime()))), createdAt);
        await tx.dailyReport.update({ where: { id }, data: { version, updatedAt: lastMoment } });
        if (notificationsToCreate.length) await tx.notification.createMany({ data: notificationsToCreate });
        ctx.stats.dailyReportNotification = { created: (ctx.stats.dailyReportNotification?.created ?? 0) + notificationsToCreate.length, skipped: 0 };
      }),
    );
  }
  return { photoFiles };
}
