/**
 * Template de conectividade, implantações em todos os estados alcançáveis
 * pelo sistema, cronogramas, dependências, atribuições, histórico,
 * documentos e notificações. Os eventos e notificações reproduzem os tipos
 * e textos gravados pelos services reais.
 */
import { mkdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";

import { Prisma } from "../../../src/generated/prisma/client.js";
import { inspectFile } from "../../../src/shared/storage/file-signature.js";
import type { DemoContext } from "./context.js";
import type { DemoOrganizations, UnitKey } from "./organizations.js";
import type { DemoPeople, DemoUserKey } from "./people.js";
import { buildDemoPdf } from "./pdf.js";

type Tx = Prisma.TransactionClient;

// ---------------------------------------------------------------------------
// Template (modelo ilustrativo; não é o processo oficial da MEGA)
// ---------------------------------------------------------------------------

type ActivityKey = "survey" | "design" | "resources" | "feasibility" | "infra" | "install" | "config" | "tests" | "activation";
type StageKey = "plan" | "external" | "install" | "delivery";

const TEMPLATE_STAGES: { key: StageKey; name: string; description: string; activities: { key: ActivityKey; name: string; description: string; days: number }[] }[] = [
  {
    key: "plan",
    name: "Planejamento",
    description: "Levantamento e definição técnica da solução contratada.",
    activities: [
      { key: "survey", name: "Levantamento técnico em campo", description: "Vistoria do local, rota de cabos e pontos de energia.", days: 3 },
      { key: "design", name: "Aprovação do projeto de conectividade", description: "Projeto validado pelo responsável e pelo cliente.", days: 2 },
      { key: "resources", name: "Planejamento de recursos e materiais", description: "Equipe, equipamentos e materiais reservados.", days: 2 },
    ],
  },
  {
    key: "external",
    name: "Infraestrutura externa",
    description: "Etapas dependentes do provedor e da infraestrutura fora da unidade.",
    activities: [
      { key: "feasibility", name: "Verificação de viabilidade com o provedor", description: "Confirmação de cobertura, prazo e capacidade com o provedor.", days: 3 },
      { key: "infra", name: "Preparação da infraestrutura externa", description: "Posteamento, dutos, mastro ou base da antena.", days: 5 },
    ],
  },
  {
    key: "install",
    name: "Instalação e configuração",
    description: "Instalação física e configuração lógica na unidade.",
    activities: [
      { key: "install", name: "Instalação de equipamentos", description: "Roteador, switch, antena ou ONT instalados e energizados.", days: 2 },
      { key: "config", name: "Configuração de roteador e firewall", description: "Rotas, VPN, regras de firewall e monitoramento.", days: 1 },
    ],
  },
  {
    key: "delivery",
    name: "Testes e entrega",
    description: "Validação técnica e aceite do cliente.",
    activities: [
      { key: "tests", name: "Testes de conectividade e desempenho", description: "Latência, perda de pacotes e capacidade contratada.", days: 1 },
      { key: "activation", name: "Validação com o cliente e ativação", description: "Aceite formal do cliente e ativação do serviço.", days: 1 },
    ],
  },
];

const ACTIVITIES = TEMPLATE_STAGES.flatMap((stage) => stage.activities.map((activity, order) => ({ ...activity, stage: stage.key, order })));
const activityDef = (key: ActivityKey) => ACTIVITIES.find((activity) => activity.key === key)!;

const DEPENDENCIES: [ActivityKey, ActivityKey][] = [
  ["survey", "design"],
  ["design", "resources"],
  ["design", "feasibility"],
  ["feasibility", "infra"],
  ["resources", "install"],
  ["infra", "install"],
  ["install", "config"],
  ["config", "tests"],
  ["tests", "activation"],
];

const STAGE_TEAM: Record<StageKey, { executor: DemoUserKey; supervisor: DemoUserKey }> = {
  plan: { executor: "executorTiago", supervisor: "supervisorPaulo" },
  external: { executor: "executorRuan", supervisor: "supervisorPaulo" },
  install: { executor: "executorDebora", supervisor: "supervisorLivia" },
  delivery: { executor: "executorDebora", supervisor: "supervisorLivia" },
};

// ---------------------------------------------------------------------------
// Cenários
// ---------------------------------------------------------------------------

interface DocumentSeed {
  key: string;
  category: "PROPOSAL" | "CONTRACT" | "REFERENCE_SCHEDULE" | "OTHER";
  name: string;
  uploadedBy: DemoUserKey;
  offset: number;
  deleted?: { by: DemoUserKey; offset: number };
}

interface Scenario {
  key: string;
  name: string;
  description: string;
  unit: UnitKey;
  useTemplate: boolean;
  createdBy: DemoUserKey;
  createdOffset: number;
  originalForecastOffset: number | null;
  commercialNotes: string | null;
  assignments?: { to: DemoUserKey; by: DemoUserKey; offset: number }[];
  receipt?: { by: DemoUserKey; offset: number; overrideReason?: string };
  forecastRevisions?: { offset: number; to: number | null; by: DemoUserKey; reason: string }[];
  schedule?: {
    startOffset: number;
    plannedStages?: StageKey[];
    completed?: Partial<Record<ActivityKey, number>>; // valor = dias de atraso na conclusão
    inProgress?: ActivityKey[];
    replans?: { activity: ActivityKey; offset: number; shiftDays: number; reason: string }[];
  };
  documents?: DocumentSeed[];
  cancellation?: { by: DemoUserKey; offset: number };
  scenarioLabel: string;
}

export const SCENARIOS: Scenario[] = [
  {
    key: "vv3-fibra",
    scenarioLabel: "Recém-criada, aguardando atribuição (com proposta e contrato)",
    name: "Fibra dedicada — UFV Vale Verde III",
    description: "Link de fibra dedicada de 300 Mbps para supervisão da usina em comissionamento.",
    unit: "vv3",
    useTemplate: true,
    createdBy: "commercial",
    createdOffset: -2,
    originalForecastOffset: 60,
    commercialNotes: "Vendido com SLA de 99,5% e instalação em até 60 dias. Cliente pediu visita técnica antes do projeto.",
    documents: [
      { key: "proposal", category: "PROPOSAL", name: "Proposta comercial PC-2026-118", uploadedBy: "commercial", offset: -2 },
      { key: "contract", category: "CONTRACT", name: "Contrato CT-2026-087 assinado", uploadedBy: "commercial", offset: -1 },
    ],
  },
  {
    key: "hor-campinas",
    scenarioLabel: "Aguardando atribuição há 6 dias, sem previsão, sem documentos e sem template",
    name: "Rede corporativa — CD Horizonte Campinas",
    description: "Conectividade para a ampliação do centro de distribuição. Estrutura ainda não definida.",
    unit: "horCampinas",
    useTemplate: false,
    createdBy: "commercial2",
    createdOffset: -6,
    originalForecastOffset: null,
    commercialNotes: "Venda fechada verbalmente; proposta final em revisão com o cliente.",
  },
  {
    key: "ven-satelite",
    scenarioLabel: "Atribuída e aguardando recebimento há 5 dias",
    name: "Conectividade via satélite — UFV Boa Vista",
    description: "Link satelital para telemetria e CFTV básico em área rural sem cobertura terrestre.",
    unit: "venBoaVista",
    useTemplate: true,
    createdBy: "commercial",
    createdOffset: -9,
    originalForecastOffset: 35,
    commercialNotes: "Cliente aceitou latência maior em troca da cobertura. Antena fornecida pelo provedor.",
    assignments: [{ to: "ownerSergio", by: "commercial", offset: -5 }],
    documents: [
      { key: "proposal", category: "PROPOSAL", name: "Proposta comercial PC-2026-121", uploadedBy: "commercial", offset: -9 },
      { key: "contract", category: "CONTRACT", name: "Contrato CT-2026-090", uploadedBy: "commercial", offset: -8 },
      { key: "schedule", category: "REFERENCE_SCHEDULE", name: "Cronograma de referência enviado ao cliente", uploadedBy: "commercial", offset: -8 },
    ],
  },
  {
    key: "sa1-4g",
    scenarioLabel: "Em planejamento: reatribuída, recebida ontem, só a etapa 1 planejada",
    name: "Backup 4G — UFV Serra Azul I",
    description: "Link 4G de contingência para o enlace de rádio existente.",
    unit: "sa1",
    useTemplate: true,
    createdBy: "commercial2",
    createdOffset: -12,
    originalForecastOffset: 40,
    commercialNotes: "Backup contratado após duas quedas longas do rádio. Cliente quer failover automático.",
    assignments: [
      { to: "ownerSergio", by: "manager", offset: -8 },
      { to: "ownerJulia", by: "manager", offset: -3 },
    ],
    receipt: { by: "ownerJulia", offset: -1 },
    schedule: { startOffset: 5, plannedStages: ["plan"] },
    documents: [{ key: "proposal", category: "PROPOSAL", name: "Proposta comercial PC-2026-110", uploadedBy: "commercial2", offset: -12 }],
  },
  {
    key: "vv1-fibra",
    scenarioLabel: "Em andamento e no prazo; contrato substituído (versão anterior removida)",
    name: "Fibra dedicada — UFV Vale Verde I",
    description: "Substituição do 4G de contingência por fibra dedicada de 200 Mbps.",
    unit: "vv1",
    useTemplate: true,
    createdBy: "commercial",
    createdOffset: -30,
    originalForecastOffset: 12,
    commercialNotes: "Mesmo cliente da Vale Verde II. Manter o 4G como backup após a ativação.",
    assignments: [{ to: "ownerCaio", by: "commercial", offset: -27 }],
    receipt: { by: "ownerCaio", offset: -26 },
    schedule: { startOffset: -12, completed: { survey: 0, design: 0, resources: 0, feasibility: 1 }, inProgress: ["infra"] },
    documents: [
      { key: "proposal", category: "PROPOSAL", name: "Proposta comercial PC-2026-097", uploadedBy: "commercial", offset: -30 },
      { key: "contract-v1", category: "CONTRACT", name: "Contrato CT-2026-071 (versão sem assinatura)", uploadedBy: "commercial", offset: -30, deleted: { by: "commercial", offset: -28 } },
      { key: "contract-v2", category: "CONTRACT", name: "Contrato CT-2026-071 assinado", uploadedBy: "commercial", offset: -28 },
      { key: "survey-report", category: "OTHER", name: "Relatório da vistoria técnica", uploadedBy: "ownerCaio", offset: -9 },
    ],
  },
  {
    key: "hor-guarulhos",
    scenarioLabel: "Previsão ainda no prazo, mas com atividades atrasadas e bloqueadas por dependência",
    name: "Link redundante — CD Horizonte Guarulhos",
    description: "Segundo link de fibra, de outro provedor, para redundância do centro de distribuição.",
    unit: "horGuarulhos",
    useTemplate: true,
    createdBy: "commercial2",
    createdOffset: -35,
    originalForecastOffset: 6,
    commercialNotes: "Cliente exige rota física diferente do link principal.",
    assignments: [{ to: "ownerJulia", by: "commercial2", offset: -33 }],
    receipt: { by: "ownerJulia", offset: -31 },
    schedule: { startOffset: -22, completed: { survey: 0, design: 1, resources: 0, feasibility: 2 }, inProgress: ["infra"] },
    documents: [
      { key: "proposal", category: "PROPOSAL", name: "Proposta comercial PC-2026-089", uploadedBy: "commercial2", offset: -35 },
      { key: "contract", category: "CONTRACT", name: "Contrato CT-2026-066", uploadedBy: "commercial2", offset: -34 },
    ],
  },
  {
    key: "sa2-radio",
    scenarioLabel: "Previsão operacional revisada duas vezes (original vencida, atual no prazo)",
    name: "Rádio enlace — UFV Serra Azul II",
    description: "Enlace de rádio ponto a ponto de 100 Mbps até a torre do provedor.",
    unit: "sa2",
    useTemplate: true,
    createdBy: "commercial",
    createdOffset: -45,
    originalForecastOffset: -5,
    commercialNotes: "Prazo comercial curto acordado com a cooperativa; depende de licença para o mastro.",
    assignments: [{ to: "ownerCaio", by: "commercial", offset: -43 }],
    receipt: { by: "ownerCaio", offset: -42 },
    forecastRevisions: [
      { offset: -20, to: 5, by: "ownerCaio", reason: "Provedor reagendou a vistoria da torre para depois do prazo inicial." },
      { offset: -7, to: 15, by: "ownerCaio", reason: "Chuvas atrasaram a base do mastro; licença ambiental liberada só nesta semana." },
    ],
    schedule: {
      startOffset: -14,
      completed: { survey: 0, design: 0, resources: 0, feasibility: 0, infra: 1 },
      inProgress: ["install"],
      replans: [{ activity: "infra", offset: -7, shiftDays: 2, reason: "Chuvas impediram a concretagem da base do mastro." }],
    },
    documents: [
      { key: "proposal", category: "PROPOSAL", name: "Proposta comercial PC-2026-080", uploadedBy: "commercial", offset: -45 },
      { key: "contract", category: "CONTRACT", name: "Contrato CT-2026-059", uploadedBy: "commercial", offset: -44 },
    ],
  },
  {
    key: "ven-sede-fibra",
    scenarioLabel: "Atrasada: previsão vencida há 7 dias; recebimento registrado em exceção pela administração",
    name: "Fibra óptica — Sede Ventura Agroenergia",
    description: "Fibra de 300 Mbps para substituir o rádio desativado da sede.",
    unit: "venSede",
    useTemplate: true,
    createdBy: "commercial2",
    createdOffset: -50,
    originalForecastOffset: -7,
    commercialNotes: "Sede está operando com 4G improvisado desde a desativação do rádio. Cliente cobra diariamente.",
    assignments: [{ to: "ownerCaio", by: "manager", offset: -48 }],
    receipt: { by: "admin", offset: -45, overrideReason: "Responsável em campo sem acesso ao sistema; recebimento confirmado por telefone e registrado pela administração." },
    schedule: { startOffset: -30, completed: { survey: 0, design: 1, resources: 1, feasibility: 2, infra: 3, install: 6 }, inProgress: ["config"] },
    documents: [
      { key: "proposal", category: "PROPOSAL", name: "Proposta comercial PC-2026-072", uploadedBy: "commercial2", offset: -50 },
      { key: "contract", category: "CONTRACT", name: "Contrato CT-2026-055", uploadedBy: "commercial2", offset: -50 },
    ],
  },
  {
    key: "lumen-fibra",
    scenarioLabel: "Cancelada pelo cliente após o início do planejamento",
    name: "Fibra dedicada — Laboratório Lumen",
    description: "Fibra dedicada de 1 Gbps para transferência de dados de pesquisa.",
    unit: "lumen",
    useTemplate: true,
    createdBy: "commercial",
    createdOffset: -40,
    originalForecastOffset: -10,
    commercialNotes: "Projeto condicionado à aprovação de verba do cliente.",
    assignments: [{ to: "ownerJulia", by: "commercial", offset: -38 }],
    receipt: { by: "ownerJulia", offset: -37 },
    schedule: { startOffset: -34, plannedStages: ["plan", "external"], completed: { survey: 0 } },
    cancellation: { by: "manager", offset: -25 },
    documents: [{ key: "proposal", category: "PROPOSAL", name: "Proposta comercial PC-2026-076", uploadedBy: "commercial", offset: -40 }],
  },
];

// ---------------------------------------------------------------------------
// Execução
// ---------------------------------------------------------------------------

function storageRoot() {
  return path.resolve(process.env.FILE_STORAGE_PATH?.trim() || "storage");
}

async function ensureDocumentFile(storageKey: string, buffer: Buffer) {
  const absolute = path.join(storageRoot(), storageKey);
  const exists = await stat(absolute).then((info) => info.isFile()).catch(() => false);
  if (exists) return false;
  await mkdir(path.dirname(absolute), { recursive: true });
  await writeFile(absolute, buffer);
  return true;
}

interface PlannedActivity {
  key: ActivityKey;
  id: string;
  stageId: string;
  plannedStart: Date | null;
  plannedEnd: Date | null;
  durationDays: number | null;
  status: "NOT_STARTED" | "IN_PROGRESS" | "COMPLETED";
  startedAt: Date | null;
  completedAt: Date | null;
}

export interface ImplementationSeedResult {
  implementations: { id: string; name: string; label: string }[];
  documentFilesWritten: number;
}

export async function seedImplementations(ctx: DemoContext, people: DemoPeople, orgs: DemoOrganizations): Promise<ImplementationSeedResult> {
  const { prisma } = ctx;
  const now = new Date();
  const user = (key: DemoUserKey) => people.users[key];
  const assertPast = (value: Date, label: string) => {
    if (value.getTime() > now.getTime()) throw new Error(`Dado de demonstração incoerente: ${label} ficaria no futuro (${value.toISOString()}).`);
  };

  // Template publicado
  const templateId = ctx.id("template:connectivity");
  await ctx.once("template", templateId, () =>
    prisma.template.create({
      data: {
        id: templateId,
        name: "Implantação de conectividade (modelo de demonstração)",
        description: "Modelo ILUSTRATIVO para a demonstração. Não representa o processo oficial da MEGA, que segue em validação.",
        status: "PUBLISHED",
        createdAt: ctx.at(-120, 10),
        stages: {
          create: TEMPLATE_STAGES.map((stage, stageOrder) => ({
            id: ctx.id(`template-stage:${stage.key}`),
            name: stage.name,
            description: stage.description,
            order: stageOrder,
            activities: {
              create: stage.activities.map((activity, order) => ({
                id: ctx.id(`template-activity:${activity.key}`),
                name: activity.name,
                description: activity.description,
                order,
              })),
            },
          })),
        },
      },
    }),
  );
  const draftTemplateId = ctx.id("template:cftv-draft");
  await ctx.once("template", draftTemplateId, () =>
    prisma.template.create({
      data: {
        id: draftTemplateId,
        name: "Implantação de CFTV (rascunho — evolução futura)",
        description: "Rascunho de demonstração. CFTV não faz parte do MVP atual.",
        status: "DRAFT",
        createdAt: ctx.at(-60, 15),
        stages: { create: [{ id: ctx.id("template-stage:cftv-1"), name: "Levantamento", order: 0, activities: { create: [{ id: ctx.id("template-activity:cftv-1"), name: "Mapeamento de câmeras", order: 0 }] } }] },
      },
    }),
  );

  const result: ImplementationSeedResult = { implementations: [], documentFilesWritten: 0 };

  for (const scenario of SCENARIOS) {
    const implementationId = ctx.id(`implementation:${scenario.key}`);
    result.implementations.push({ id: implementationId, name: scenario.name, label: scenario.scenarioLabel });

    // Arquivos dos documentos (somente os não removidos: o sistema apaga o arquivo na remoção).
    for (const document of scenario.documents ?? []) {
      if (document.deleted) continue;
      const documentId = ctx.id(`document:${scenario.key}:${document.key}`);
      const pdf = documentPdf(scenario, document, orgs, ctx);
      if (await ensureDocumentFile(`documents/${documentId}.pdf`, pdf)) result.documentFilesWritten += 1;
    }

    const exists = await prisma.implementation.findUnique({ where: { id: implementationId }, select: { id: true } });
    if (exists) {
      ctx.count("implementation", false);
      continue;
    }

    await prisma.$transaction(
      async (tx) => {
        await createScenario(tx, ctx, scenario, implementationId, templateId, orgs, user, assertPast);
      },
      { timeout: 60_000 },
    );
    ctx.count("implementation", true);
  }

  // Atividades independentes (sem implantação)
  const horizonte = orgs.units.horCampinas;
  const independent = [
    { key: "nobreak", name: "Vistoria preventiva do nobreak do rack", description: "Atividade avulsa solicitada pelo cliente, sem implantação vinculada.", status: "NOT_STARTED" as const, start: 2, end: 2, executor: "executorRuan" as const },
    { key: "inventory", name: "Inventário de roteadores do CD", description: "Levantamento de modelos e firmware dos equipamentos do cliente.", status: "COMPLETED" as const, start: -15, end: -14, executor: "executorTiago" as const },
  ];
  for (const item of independent) {
    const id = ctx.id(`independent-activity:${item.key}`);
    await ctx.once("activity", id, async () => {
      const startedAt = item.status === "COMPLETED" ? ctx.at(item.start, 9) : null;
      const completedAt = item.status === "COMPLETED" ? ctx.at(item.end, 16) : null;
      if (completedAt) assertPast(completedAt, `conclusão de ${item.name}`);
      await prisma.activity.create({
        data: {
          id,
          name: item.name,
          description: item.description,
          order: 0,
          status: item.status,
          startedAt,
          completedAt,
          plannedStartAt: ctx.day(item.start),
          plannedEndAt: ctx.day(item.end),
          plannedDurationDays: item.end - item.start + 1,
          companyId: horizonte.companyId,
          companyTradeName: horizonte.companyTradeName,
          unitId: horizonte.id,
          unitName: horizonte.name,
          ...addressFields(horizonte.address),
          initialProviderId: horizonte.activeProvider?.id ?? null,
          initialProviderName: horizonte.activeProvider?.name ?? null,
          createdAt: ctx.at(item.start - 5, 10),
          assignments: {
            create: [
              { id: ctx.id(`independent-assignment:${item.key}:executor`), userId: user(item.executor).id, userName: user(item.executor).name, role: "EXECUTOR", createdAt: ctx.at(item.start - 4, 10) },
              { id: ctx.id(`independent-assignment:${item.key}:supervisor`), userId: user("supervisorPaulo").id, userName: user("supervisorPaulo").name, role: "SUPERVISOR", createdAt: ctx.at(item.start - 4, 10) },
            ],
          },
        },
      });
    });
  }

  return result;
}

function addressFields(address: DemoOrganizations["units"][UnitKey]["address"]) {
  return {
    addressZipCode: address.zipCode,
    addressStreet: address.street,
    addressNumber: address.number,
    addressComplement: address.complement ?? null,
    addressNeighborhood: address.neighborhood,
    addressCity: address.city,
    addressState: address.state,
  };
}

function documentPdf(scenario: Scenario, document: DocumentSeed, orgs: DemoOrganizations, ctx: DemoContext) {
  const unit = orgs.units[scenario.unit];
  const forecast = scenario.originalForecastOffset === null ? "a definir" : ctx.isoDay(scenario.originalForecastOffset).split("-").reverse().join("/");
  const paragraphs: Record<DocumentSeed["category"], string[]> = {
    PROPOSAL: [
      `Cliente: ${unit.companyTradeName}. Unidade: ${unit.name} (${unit.address.city}/${unit.address.state}).`,
      `Objeto: ${scenario.description}`,
      `Prazo de conclusão informado ao cliente: ${forecast}.`,
      `Condições comerciais: ${scenario.commercialNotes ?? "não informadas."}`,
      "Valores, condições e dados deste documento são fictícios e existem apenas para demonstração do sistema.",
    ],
    CONTRACT: [
      `Partes: MEGA (contratada) e ${unit.companyTradeName} (contratante), ambas representadas de forma fictícia.`,
      `Objeto: ${scenario.description}`,
      `Prazo previsto: ${forecast}. Local: ${unit.name}.`,
      "Este contrato não possui validade jurídica. Documento gerado automaticamente para o ambiente de demonstração.",
    ],
    REFERENCE_SCHEDULE: [
      `Cronograma de referência apresentado ao cliente para ${unit.name}.`,
      ...TEMPLATE_STAGES.map((stage) => `${stage.name}: ${stage.activities.map((activity) => `${activity.name} (${activity.days} dia(s))`).join("; ")}.`),
      "Cronograma ilustrativo; não representa o processo oficial da MEGA.",
    ],
    OTHER: [`Registro técnico da implantação ${scenario.name}.`, "Conteúdo fictício para demonstração."],
  };
  const pdf = buildDemoPdf({ title: document.name, subtitle: `${scenario.name} - ${unit.companyTradeName}`, paragraphs: paragraphs[document.category] });
  const inspection = inspectFile(pdf, `${document.name}.pdf`);
  if (!inspection.ok) throw new Error(`PDF de demonstração inválido para ${document.name}: ${inspection.message}`);
  return pdf;
}

async function createScenario(
  tx: Tx,
  ctx: DemoContext,
  scenario: Scenario,
  implementationId: string,
  templateId: string,
  orgs: DemoOrganizations,
  user: (key: DemoUserKey) => { id: string; name: string; email: string },
  assertPast: (value: Date, label: string) => void,
) {
  const unit = orgs.units[scenario.unit];
  const createdAt = ctx.at(scenario.createdOffset, 10);
  assertPast(createdAt, `criação de ${scenario.name}`);

  const events: Prisma.ImplementationEventCreateManyInput[] = [];
  const notifications: Prisma.NotificationCreateManyInput[] = [];
  const event = (key: string, actor: DemoUserKey, at: Date, data: Omit<Prisma.ImplementationEventCreateManyInput, "id" | "implementationId" | "actorUserId" | "actorName" | "createdAt">) => {
    assertPast(at, `evento ${data.eventType} em ${scenario.name}`);
    events.push({ id: ctx.id(`event:${scenario.key}:${key}`), implementationId, actorUserId: user(actor).id, actorName: user(actor).name, createdAt: at, ...data });
  };
  const notify = (key: string, to: DemoUserKey, at: Date, data: { type: string; title: string; message: string; entityType: string; entityId: string }, read: boolean) => {
    notifications.push({ id: ctx.id(`notification:${scenario.key}:${key}`), userId: user(to).id, createdAt: at, readAt: read ? new Date(at.getTime() + 2 * 3_600_000) : null, ...data });
  };

  // ---- status final da passagem
  const lastAssignment = scenario.assignments?.at(-1);
  const status = scenario.cancellation
    ? "CANCELLED"
    : scenario.receipt
      ? "IN_PROGRESS"
      : lastAssignment
        ? "WAITING_RECEIPT"
        : "WAITING_ASSIGNMENT";
  const currentForecastOffset = scenario.forecastRevisions?.at(-1)?.to ?? scenario.originalForecastOffset;

  await tx.implementation.create({
    data: {
      id: implementationId,
      name: scenario.name,
      description: scenario.description,
      status,
      startedAt: createdAt,
      createdAt,
      originalExpectedCompletionAt: scenario.originalForecastOffset === null ? null : ctx.day(scenario.originalForecastOffset),
      currentExpectedCompletionAt: currentForecastOffset === null ? null : ctx.day(currentForecastOffset),
      commercialNotes: scenario.commercialNotes,
      templateId: scenario.useTemplate ? templateId : null,
      templateName: scenario.useTemplate ? "Implantação de conectividade (modelo de demonstração)" : null,
      templateDescription: scenario.useTemplate ? "Modelo ILUSTRATIVO para a demonstração. Não representa o processo oficial da MEGA, que segue em validação." : null,
      companyId: unit.companyId,
      companyTradeName: unit.companyTradeName,
      unitId: unit.id,
      unitName: unit.name,
      ...addressFields(unit.address),
      initialProviderId: unit.activeProvider?.id ?? null,
      initialProviderName: unit.activeProvider?.name ?? null,
      responsibleUserId: lastAssignment ? user(lastAssignment.to).id : null,
      responsibleAssignedById: lastAssignment ? user(lastAssignment.by).id : null,
      responsibleAssignedAt: lastAssignment ? ctx.at(lastAssignment.offset, 11) : null,
      receivedAt: scenario.receipt ? ctx.at(scenario.receipt.offset, 10, 30) : null,
      receivedById: scenario.receipt ? user(scenario.receipt.by).id : null,
    },
  });

  // ---- documentos
  for (const document of scenario.documents ?? []) {
    const documentId = ctx.id(`document:${scenario.key}:${document.key}`);
    const uploadedAt = ctx.at(document.offset, 15);
    const pdfSize = documentPdf(scenario, document, orgs, ctx).length;
    await tx.implementationDocument.create({
      data: {
        id: documentId,
        implementationId,
        category: document.category,
        name: document.name,
        originalName: `${document.name.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9-]+/g, "_")}.pdf`,
        storageKey: `documents/${documentId}.pdf`,
        mimeType: "application/pdf",
        sizeBytes: pdfSize,
        uploadedById: user(document.uploadedBy).id,
        uploaderName: user(document.uploadedBy).name,
        createdAt: uploadedAt,
        deletedAt: document.deleted ? ctx.at(document.deleted.offset, 16) : null,
        deletedById: document.deleted ? user(document.deleted.by).id : null,
      },
    });
    ctx.count("implementationDocument", true);
    event(`document:${document.key}:uploaded`, document.uploadedBy, uploadedAt, {
      eventType: "DOCUMENT_UPLOADED",
      description: `Documento “${document.name}” anexado.`,
      entityType: "IMPLEMENTATION_DOCUMENT",
      entityId: documentId,
      newValues: { category: document.category, name: document.name },
    });
    if (document.deleted) {
      event(`document:${document.key}:deleted`, document.deleted.by, ctx.at(document.deleted.offset, 16), {
        eventType: "DOCUMENT_DELETED",
        description: `Documento “${document.name}” removido.`,
        entityType: "IMPLEMENTATION_DOCUMENT",
        entityId: documentId,
        previousValues: { category: document.category, name: document.name },
      });
    }
  }

  // ---- passagem: atribuições e recebimento
  let previous: DemoUserKey | null = null;
  for (const [index, assignment] of (scenario.assignments ?? []).entries()) {
    const at = ctx.at(assignment.offset, 11);
    const to = user(assignment.to);
    event(`assignment:${index}`, assignment.by, at, {
      eventType: previous ? "RESPONSIBLE_REASSIGNED" : "RESPONSIBLE_ASSIGNED",
      description: previous
        ? `Responsável alterado de ${user(previous).name} para ${to.name}. A confirmação de recebimento foi reiniciada.`
        : `Responsável ${to.name} atribuído à implantação. Aguardando confirmação de recebimento.`,
      entityType: "IMPLEMENTATION_RESPONSIBLE",
      entityId: to.id,
      previousValues: previous ? { responsibleUserId: user(previous).id, responsibleName: user(previous).name } : Prisma.DbNull,
      newValues: { responsibleUserId: to.id, responsibleName: to.name, status: "WAITING_RECEIPT" },
    });
    const isCurrent = index === (scenario.assignments?.length ?? 0) - 1;
    notify(`assignment:${index}`, assignment.to, at, {
      type: "IMPLEMENTATION_ASSIGNED",
      title: "Implantação atribuída a você",
      message: `Você foi definido como responsável por “${scenario.name}”. Confirme o recebimento para iniciar o planejamento.`,
      entityType: "IMPLEMENTATION",
      entityId: implementationId,
    }, !isCurrent || Boolean(scenario.receipt));
    previous = assignment.to;
  }

  if (scenario.receipt) {
    const at = ctx.at(scenario.receipt.offset, 10, 30);
    event("receipt", scenario.receipt.by, at, {
      eventType: "IMPLEMENTATION_RECEIVED",
      description: scenario.receipt.overrideReason
        ? "Recebimento confirmado por usuário autorizado em caráter excepcional."
        : "Responsável confirmou o recebimento da implantação.",
      entityType: "IMPLEMENTATION",
      entityId: implementationId,
      previousValues: { status: "WAITING_RECEIPT" },
      newValues: { status: "IN_PROGRESS", receivedAt: at.toISOString(), receivedById: user(scenario.receipt.by).id },
      reason: scenario.receipt.overrideReason ?? null,
    });
  }

  // ---- estrutura copiada do template + cronograma
  const planned = new Map<ActivityKey, PlannedActivity>();
  if (scenario.useTemplate) {
    const schedule = scenario.schedule;
    const plannedStages = schedule ? new Set(schedule.plannedStages ?? TEMPLATE_STAGES.map((stage) => stage.key)) : new Set<StageKey>();

    // Datas planejadas: cada atividade começa após o fim das predecessoras.
    const ends = new Map<ActivityKey, number>();
    for (const activity of ACTIVITIES) {
      const id = ctx.id(`activity:${scenario.key}:${activity.key}`);
      const stageId = ctx.id(`stage:${scenario.key}:${activity.stage}`);
      let plannedStart: Date | null = null;
      let plannedEnd: Date | null = null;
      if (schedule && plannedStages.has(activity.stage)) {
        const predecessorEnds = DEPENDENCIES.filter(([, successor]) => successor === activity.key).map(([predecessor]) => ends.get(predecessor) ?? schedule.startOffset - 1);
        const start = Math.max(schedule.startOffset, ...predecessorEnds.map((end) => end + 1));
        const end = start + activity.days - 1;
        ends.set(activity.key, end);
        plannedStart = ctx.day(start);
        plannedEnd = ctx.day(end);
      }
      planned.set(activity.key, { key: activity.key, id, stageId, plannedStart, plannedEnd, durationDays: plannedStart ? activity.days : null, status: "NOT_STARTED", startedAt: null, completedAt: null });
    }

    // Execução real, respeitando a regra: só inicia com todas as predecessoras concluídas.
    for (const activity of ACTIVITIES) {
      const item = planned.get(activity.key)!;
      const slip = schedule?.completed?.[activity.key];
      const running = schedule?.inProgress?.includes(activity.key) ?? false;
      if (slip === undefined && !running) continue;
      if (!item.plannedStart || !item.plannedEnd) throw new Error(`Atividade ${activity.key} de ${scenario.name} executada sem planejamento.`);
      const predecessors = DEPENDENCIES.filter(([, successor]) => successor === activity.key).map(([predecessor]) => planned.get(predecessor)!);
      const blocking = predecessors.filter((predecessor) => predecessor.status !== "COMPLETED");
      if (blocking.length) throw new Error(`Regra violada em ${scenario.name}: ${activity.key} iniciada com predecessoras pendentes (${blocking.map((p) => p.key).join(", ")}).`);
      const latestPredecessor = Math.max(0, ...predecessors.map((predecessor) => predecessor.completedAt!.getTime() + 3_600_000));
      item.startedAt = new Date(Math.max(ctx.atDate(item.plannedStart, 9).getTime(), latestPredecessor));
      assertPast(item.startedAt, `início de ${activity.key} em ${scenario.name}`);
      if (slip !== undefined) {
        const end = new Date(item.plannedEnd);
        end.setUTCDate(end.getUTCDate() + slip);
        item.completedAt = new Date(Math.max(ctx.atDate(end, 17).getTime(), item.startedAt.getTime() + 2 * 3_600_000));
        assertPast(item.completedAt, `conclusão de ${activity.key} em ${scenario.name}`);
        item.status = "COMPLETED";
      } else {
        item.status = "IN_PROGRESS";
      }
    }

    for (const [stageOrder, stage] of TEMPLATE_STAGES.entries()) {
      const items = stage.activities.map((activity) => planned.get(activity.key)!);
      const starts = items.map((item) => item.plannedStart?.getTime()).filter((value): value is number => value !== undefined);
      const ends2 = items.map((item) => item.plannedEnd?.getTime()).filter((value): value is number => value !== undefined);
      await tx.implementationStage.create({
        data: {
          id: ctx.id(`stage:${scenario.key}:${stage.key}`),
          implementationId,
          sourceStageId: ctx.id(`template-stage:${stage.key}`),
          name: stage.name,
          description: stage.description,
          order: stageOrder,
          status: "NOT_STARTED", // o sistema atual não atualiza o status da etapa
          plannedStartAt: starts.length ? new Date(Math.min(...starts)) : null,
          plannedEndAt: ends2.length ? new Date(Math.max(...ends2)) : null,
          createdAt,
        },
      });
      ctx.count("implementationStage", true);
      for (const [order, activity] of stage.activities.entries()) {
        const item = planned.get(activity.key)!;
        await tx.activity.create({
          data: {
            id: item.id,
            implementationId,
            stageId: item.stageId,
            sourceActivityId: ctx.id(`template-activity:${activity.key}`),
            name: activity.name,
            description: activity.description,
            order,
            status: item.status,
            startedAt: item.startedAt,
            completedAt: item.completedAt,
            plannedStartAt: item.plannedStart,
            plannedEndAt: item.plannedEnd,
            plannedDurationDays: item.durationDays,
            companyId: unit.companyId,
            companyTradeName: unit.companyTradeName,
            unitId: unit.id,
            unitName: unit.name,
            ...addressFields(unit.address),
            initialProviderId: unit.activeProvider?.id ?? null,
            initialProviderName: unit.activeProvider?.name ?? null,
            createdAt,
          },
        });
        ctx.count("activity", true);
      }
    }

    // Planejamento, dependências e atribuições só existem após o recebimento.
    if (schedule && scenario.receipt) {
      const owner = scenario.assignments!.at(-1)!.to;
      const planningDay = scenario.receipt.offset;
      const planningAt = (minute: number) => ctx.at(planningDay, 14, minute);
      let minute = 0;

      for (const activity of ACTIVITIES) {
        const item = planned.get(activity.key)!;
        if (!item.plannedStart || !item.plannedEnd) continue;
        const replan = schedule.replans?.find((entry) => entry.activity === activity.key);
        const shift = (date: Date, days: number) => new Date(date.getTime() - days * 86_400_000);
        const initialStart = replan ? shift(item.plannedStart, replan.shiftDays) : item.plannedStart;
        const initialEnd = replan ? shift(item.plannedEnd, replan.shiftDays) : item.plannedEnd;
        event(`planning:${activity.key}`, owner, planningAt(minute++), {
          eventType: "ACTIVITY_PLANNING_UPDATED",
          description: `Planejamento da atividade “${activity.name}” atualizado.`,
          entityType: "ACTIVITY",
          entityId: item.id,
          previousValues: { plannedStartAt: null, plannedEndAt: null, plannedDurationDays: null, planningNotes: null },
          newValues: { plannedStartAt: initialStart.toISOString(), plannedEndAt: initialEnd.toISOString(), plannedDurationDays: item.durationDays, planningNotes: null },
        });
        if (replan) {
          event(`replan:${activity.key}`, owner, ctx.at(replan.offset, 16), {
            eventType: "ACTIVITY_PLANNING_UPDATED",
            description: `Planejamento da atividade “${activity.name}” atualizado.`,
            entityType: "ACTIVITY",
            entityId: item.id,
            previousValues: { plannedStartAt: initialStart.toISOString(), plannedEndAt: initialEnd.toISOString(), plannedDurationDays: item.durationDays, planningNotes: null },
            newValues: { plannedStartAt: item.plannedStart.toISOString(), plannedEndAt: item.plannedEnd.toISOString(), plannedDurationDays: item.durationDays, planningNotes: null },
            reason: replan.reason,
          });
        }
      }

      for (const [predecessorKey, successorKey] of DEPENDENCIES) {
        const predecessor = planned.get(predecessorKey)!;
        const successor = planned.get(successorKey)!;
        const dependencyId = ctx.id(`dependency:${scenario.key}:${predecessorKey}:${successorKey}`);
        const at = planningAt(minute++);
        await tx.activityDependency.create({ data: { id: dependencyId, predecessorActivityId: predecessor.id, successorActivityId: successor.id, createdById: user(owner).id, createdAt: at } });
        ctx.count("activityDependency", true);
        event(`dependency:${predecessorKey}:${successorKey}`, owner, at, {
          eventType: "ACTIVITY_DEPENDENCY_ADDED",
          description: `“${activityDef(predecessorKey).name}” definida como predecessora de “${activityDef(successorKey).name}”.`,
          entityType: "ACTIVITY_DEPENDENCY",
          entityId: dependencyId,
          newValues: { predecessorActivityId: predecessor.id, successorActivityId: successor.id },
        });
      }

      for (const activity of ACTIVITIES) {
        const item = planned.get(activity.key)!;
        if (!item.plannedStart) continue;
        const team = STAGE_TEAM[activity.stage];
        // A aprovação do projeto é supervisionada pelo próprio responsável geral.
        const supervisor = activity.key === "design" ? owner : team.supervisor;
        const at = planningAt(minute++);
        const notifiedUsers = new Set<string>();
        for (const [role, member] of [["EXECUTOR", team.executor], ["SUPERVISOR", supervisor]] as const) {
          const assignee = user(member);
          await tx.activityAssignment.create({ data: { id: ctx.id(`assignment:${scenario.key}:${activity.key}:${role}`), activityId: item.id, userId: assignee.id, userName: assignee.name, role, createdAt: at } });
          ctx.count("activityAssignment", true);
          event(`assigned:${activity.key}:${role}`, owner, at, {
            eventType: "ACTIVITY_ASSIGNED",
            description: `${role === "SUPERVISOR" ? "Supervisor" : "Executor"} atribuído à atividade “${activity.name}”.`,
            entityType: "ACTIVITY",
            entityId: item.id,
            newValues: { userId: assignee.id, userName: assignee.name, role },
          });
          if (!notifiedUsers.has(assignee.id)) {
            notifiedUsers.add(assignee.id);
            const recent = at.getTime() > Date.now() - 3 * 86_400_000;
            notify(`activity:${activity.key}:${member}`, member, at, {
              type: "ACTIVITY_ASSIGNED",
              title: "Atividade atribuída",
              message: `${activity.name} foi atribuída a você na implantação ${scenario.name}.`,
              entityType: "ACTIVITY",
              entityId: item.id,
            }, !recent);
          }
        }

        if (item.startedAt) {
          event(`started:${activity.key}`, team.executor, item.startedAt, {
            eventType: "ACTIVITY_STARTED",
            description: `Atividade “${activity.name}” iniciada.`,
            entityType: "ACTIVITY",
            entityId: item.id,
            previousValues: { status: "NOT_STARTED" },
            newValues: { status: "IN_PROGRESS", startedAt: item.startedAt.toISOString() },
          });
        }
        if (item.completedAt) {
          event(`completed:${activity.key}`, supervisor, item.completedAt, {
            eventType: "ACTIVITY_COMPLETED",
            description: `Atividade “${activity.name}” concluída.`,
            entityType: "ACTIVITY",
            entityId: item.id,
            previousValues: { status: "IN_PROGRESS" },
            newValues: { status: "COMPLETED", completedAt: item.completedAt.toISOString() },
          });
        }
      }
    }
  }

  // ---- revisões da previsão operacional
  let currentForecast = scenario.originalForecastOffset;
  for (const [index, revision] of (scenario.forecastRevisions ?? []).entries()) {
    event(`forecast:${index}`, revision.by, ctx.at(revision.offset, 17), {
      eventType: "IMPLEMENTATION_FORECAST_UPDATED",
      description: "Previsão operacional de conclusão revisada.",
      entityType: "IMPLEMENTATION",
      entityId: implementationId,
      previousValues: { currentExpectedCompletionAt: currentForecast === null ? null : ctx.isoDay(currentForecast) },
      newValues: { currentExpectedCompletionAt: revision.to === null ? null : ctx.isoDay(revision.to) },
      reason: revision.reason,
    });
    currentForecast = revision.to;
  }

  // ---- cancelamento
  if (scenario.cancellation) {
    event("cancelled", scenario.cancellation.by, ctx.at(scenario.cancellation.offset, 16), {
      eventType: "IMPLEMENTATION_CANCELLED",
      description: "Implantação cancelada.",
      entityType: "IMPLEMENTATION",
      entityId: implementationId,
      previousValues: { status: "IN_PROGRESS" },
      newValues: { status: "CANCELLED" },
    });
  }

  await tx.implementationEvent.createMany({ data: events });
  await tx.notification.createMany({ data: notifications });
  ctx.stats.implementationEvent = { created: (ctx.stats.implementationEvent?.created ?? 0) + events.length, skipped: ctx.stats.implementationEvent?.skipped ?? 0 };
  ctx.stats.notification = { created: (ctx.stats.notification?.created ?? 0) + notifications.length, skipped: ctx.stats.notification?.skipped ?? 0 };
}
