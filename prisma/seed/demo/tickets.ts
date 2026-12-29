import type { Prisma } from "../../../src/generated/prisma/client.js";
import type { DemoContext } from "./context.js";
import { ensureStoredFile } from "./files.js";
import { buildDemoPdf } from "./pdf.js";
import { illustrativePng, type Scene } from "./png.js";
import type { DemoOrganizations, ProviderKey, UnitKey, CompanyKey } from "./organizations.js";
import type { DemoPeople, DemoUserKey } from "./people.js";

type ReasonKey = "fiber" | "power" | "unstable" | "internal" | "legacy";

const REASONS: Record<ReasonKey, { name: string; description: string; isActive: boolean }> = {
  fiber: { name: "Rompimento de fibra", description: "Interrupção física do cabo óptico.", isActive: true },
  power: { name: "Falha de energia na unidade", description: "Equipamentos de rede sem alimentação.", isActive: true },
  unstable: { name: "Instabilidade no link", description: "Perda de pacotes, latência alta ou quedas intermitentes.", isActive: true },
  internal: { name: "Problema interno na unidade", description: "Falha em equipamento ou rede do cliente.", isActive: true },
  legacy: { name: "Outros (descontinuado)", description: "Motivo genérico antigo, mantido inativo para histórico.", isActive: false },
};

interface StatusStep {
  offset: number;
  hour: number;
  to: "OPEN" | "IN_PROGRESS" | "CLOSED";
  by: DemoUserKey;
  reason?: string;
}

interface TicketSeed {
  key: string;
  name: string;
  description: string;
  company: CompanyKey;
  unit: UnitKey | null;
  provider: ProviderKey;
  reason: ReasonKey;
  createdBy: DemoUserKey;
  assignedTo: DemoUserKey | null;
  openedOffset: number;
  openedHour: number;
  steps: StatusStep[];
}

const TICKETS: TicketSeed[] = [
  {
    key: "gru-sem-trafego", name: "Link principal sem tráfego — CD Guarulhos", description: "Cliente relata ausência total de navegação desde as 21h. Provedor informou rompimento em obra viária.",
    company: "horizonte", unit: "horGuarulhos", provider: "planalto", reason: "fiber", createdBy: "manager", assignedTo: null, openedOffset: -1, openedHour: 21, steps: [],
  },
  {
    key: "sa1-oscilacao", name: "Oscilação no rádio enlace — UFV Serra Azul I", description: "Telemetria com lacunas de 5 a 10 minutos ao longo do dia.",
    company: "serraAzul", unit: "sa1", provider: "sertao", reason: "unstable", createdBy: "ownerJulia", assignedTo: "ownerJulia", openedOffset: -3, openedHour: 8,
    steps: [{ offset: -3, hour: 9, to: "IN_PROGRESS", by: "ownerJulia" }],
  },
  {
    key: "vv2-energia", name: "Queda por falta de energia — UFV Vale Verde II", description: "Desligamento da subestação interna derrubou o roteador.",
    company: "valeVerde", unit: "vv2", provider: "planalto", reason: "power", createdBy: "manager", assignedTo: "ownerCaio", openedOffset: -15, openedHour: 6,
    steps: [
      { offset: -15, hour: 7, to: "IN_PROGRESS", by: "ownerCaio" },
      { offset: -14, hour: 11, to: "CLOSED", by: "ownerCaio", reason: "Energia restabelecida pelo cliente; link normalizado sem intervenção do provedor." },
    ],
  },
  {
    key: "vv1-perda-pacotes", name: "Perda de pacotes no 4G — UFV Vale Verde I", description: "Perda de 8% a 15% nos horários de pico. Reaberto após recorrência.",
    company: "valeVerde", unit: "vv1", provider: "sertao", reason: "unstable", createdBy: "ownerCaio", assignedTo: "ownerCaio", openedOffset: -20, openedHour: 10,
    steps: [
      { offset: -20, hour: 11, to: "IN_PROGRESS", by: "ownerCaio" },
      { offset: -18, hour: 15, to: "CLOSED", by: "ownerCaio", reason: "Provedor trocou a antena setorial." },
      { offset: -16, hour: 9, to: "OPEN", by: "manager", reason: "Problema voltou a ocorrer nos horários de pico." },
      { offset: -16, hour: 10, to: "IN_PROGRESS", by: "ownerCaio" },
    ],
  },
  {
    key: "lumen-switch", name: "Switch interno travado — Laboratório Lumen", description: "Switch de borda do cliente travou após atualização de firmware.",
    company: "lumen", unit: "lumen", provider: "litoral", reason: "internal", createdBy: "manager", assignedTo: "ownerJulia", openedOffset: -60, openedHour: 14,
    steps: [{ offset: -59, hour: 10, to: "CLOSED", by: "ownerJulia", reason: "Cliente reiniciou o switch e reverteu o firmware." }],
  },
  {
    key: "ventura-lentidao", name: "Lentidão no 4G provisório — Ventura Agroenergia", description: "Sede operando com 4G improvisado enquanto a fibra não é ativada.",
    company: "ventura", unit: null, provider: "sertao", reason: "unstable", createdBy: "commercial2", assignedTo: null, openedOffset: -2, openedHour: 16, steps: [],
  },
];

const STATUS_LABEL = { OPEN: "Aberto", IN_PROGRESS: "Em andamento", CLOSED: "Concluído" } as const;

export async function seedTickets(ctx: DemoContext, people: DemoPeople, orgs: DemoOrganizations) {
  const { prisma } = ctx;
  const reasons = {} as Record<ReasonKey, { id: string; name: string }>;
  for (const [key, reason] of Object.entries(REASONS) as [ReasonKey, (typeof REASONS)[ReasonKey]][]) {
    const existing = await prisma.ticketReason.findUnique({ where: { name: reason.name }, select: { id: true, name: true } });
    if (existing) {
      ctx.count("ticketReason", false);
      reasons[key] = existing;
      continue;
    }
    const id = ctx.id(`ticket-reason:${key}`);
    await prisma.ticketReason.create({ data: { id, ...reason, createdAt: ctx.at(-180, 9) } });
    ctx.count("ticketReason", true);
    reasons[key] = { id, name: reason.name };
  }

  for (const ticket of TICKETS) {
    const id = ctx.id(`ticket:${ticket.key}`);
    await ctx.once("ticket", id, () =>
      prisma.$transaction(async (tx) => {
        const company = orgs.companies[ticket.company];
        const unit = ticket.unit ? orgs.units[ticket.unit] : null;
        const provider = orgs.providers[ticket.provider];
        const reason = reasons[ticket.reason];
        const creator = people.users[ticket.createdBy];
        const assignee = ticket.assignedTo ? people.users[ticket.assignedTo] : null;
        const openedAt = ctx.at(ticket.openedOffset, ticket.openedHour);
        const finalStep = ticket.steps.at(-1);
        const status = finalStep?.to ?? "OPEN";
        const closedAt = status === "CLOSED" ? ctx.at(finalStep!.offset, finalStep!.hour) : null;
        for (const moment of [openedAt, ...ticket.steps.map((step) => ctx.at(step.offset, step.hour))]) {
          if (moment.getTime() > Date.now()) throw new Error(`Chamado ${ticket.name} teria evento no futuro.`);
        }

        const created = await tx.ticket.create({
          data: {
            id,
            name: ticket.name,
            description: ticket.description,
            companyId: company.id,
            unitId: unit?.id ?? null,
            providerId: provider.id,
            reasonId: reason.id,
            assignedToId: assignee?.id ?? null,
            createdById: creator.id,
            creatorName: creator.name,
            status,
            openedAt,
            closedAt,
            createdAt: openedAt,
          },
        });

        const base = {
          number: created.number,
          name: ticket.name,
          description: ticket.description,
          companyId: company.id,
          companyName: company.tradeName,
          unitId: unit?.id ?? null,
          unitName: unit?.name ?? null,
          providerId: provider.id,
          providerName: provider.name,
          reasonId: reason.id,
          reasonName: reason.name,
          assignedToName: assignee?.name ?? null,
        };

        const events: Prisma.TicketEventCreateManyInput[] = [
          {
            id: ctx.id(`ticket-event:${ticket.key}:created`),
            ticketId: id,
            actorUserId: creator.id,
            actorName: creator.name,
            eventType: "TICKET_CREATED",
            description: `Chamado “${ticket.name}” criado.`,
            newValues: { ...base, status: "OPEN", openedAt: openedAt.toISOString(), closedAt: null },
            createdAt: openedAt,
          },
        ];
        let current: StatusStep["to"] = "OPEN";
        let currentClosedAt: string | null = null;
        for (const [index, step] of ticket.steps.entries()) {
          const at = ctx.at(step.offset, step.hour);
          const nextClosedAt = step.to === "CLOSED" ? at.toISOString() : null;
          const actor = people.users[step.by];
          events.push({
            id: ctx.id(`ticket-event:${ticket.key}:${index}`),
            ticketId: id,
            actorUserId: actor.id,
            actorName: actor.name,
            eventType: step.to === "CLOSED" ? "TICKET_CLOSED" : current === "CLOSED" ? "TICKET_REOPENED" : "TICKET_STATUS_CHANGED",
            description: `Status alterado de ${current} para ${step.to}.`,
            previousValues: { status: current, closedAt: currentClosedAt },
            newValues: { status: step.to, closedAt: nextClosedAt, label: STATUS_LABEL[step.to] },
            reason: step.reason ?? null,
            createdAt: at,
          });
          current = step.to;
          currentClosedAt = nextClosedAt;
        }
        await tx.ticketEvent.createMany({ data: events });
        ctx.stats.ticketEvent = { created: (ctx.stats.ticketEvent?.created ?? 0) + events.length, skipped: 0 };
      }),
    );
  }

  return { attachmentFiles: await seedTicketAttachments(ctx, people) };
}

/**
 * Anexos fictícios (evidências) em chamados: fotos ILUSTRATIVAS e um relatório
 * em PDF marcado como documento fictício. Mesmo formato do serviço de anexos,
 * com o evento ATTACHMENT_ADDED no histórico do chamado.
 */
const ATTACHMENTS: { key: string; ticket: string; by: DemoUserKey; offset: number; hour: number; fileName: string; kind: { png: Scene } | { pdf: { title: string; paragraphs: string[] } } }[] = [
  { key: "gru-foto", ticket: "gru-sem-trafego", by: "manager", offset: -1, hour: 22, fileName: "poste-rompido-av-perimetral.png", kind: { png: { kind: "pole", sky: "cloudy", variant: 2 } } },
  { key: "sa1-foto", ticket: "sa1-oscilacao", by: "ownerJulia", offset: -3, hour: 10, fileName: "antena-radio-enlace-sa1.png", kind: { png: { kind: "mast", sky: "clear", variant: 1 } } },
  {
    key: "sa1-telemetria",
    ticket: "sa1-oscilacao",
    by: "ownerJulia",
    offset: -3,
    hour: 11,
    fileName: "relatorio-lacunas-telemetria-sa1.pdf",
    kind: { pdf: { title: "Lacunas de telemetria - UFV Serra Azul I", paragraphs: ["Período analisado: últimas 72 horas.", "Lacunas de 5 a 10 minutos em 14 ocasiões, concentradas entre 12h e 15h.", "Hipótese: desalinhamento do rádio enlace com aquecimento do mastro."] } },
  },
  { key: "vv2-foto", ticket: "vv2-energia", by: "ownerCaio", offset: -15, hour: 8, fileName: "rack-sem-energia-vv2.png", kind: { png: { kind: "rack", sky: "clear", variant: 0 } } },
];

async function seedTicketAttachments(ctx: DemoContext, people: DemoPeople) {
  let files = 0;
  for (const item of ATTACHMENTS) {
    const id = ctx.id(`ticket-attachment:${item.key}`);
    const ticketId = ctx.id(`ticket:${item.ticket}`);
    const isPdf = "pdf" in item.kind;
    const buffer = "pdf" in item.kind ? buildDemoPdf({ title: item.kind.pdf.title, subtitle: "Evidência anexada ao chamado", paragraphs: item.kind.pdf.paragraphs }) : illustrativePng(item.kind.png);
    const storageKey = `evidences/${id}.${isPdf ? "pdf" : "png"}`;
    if (await ensureStoredFile(storageKey, buffer)) files += 1;
    const actor = people.users[item.by];
    // Nunca no futuro: se o horário ainda não chegou hoje, usa "agora".
    const planned = ctx.at(item.offset, item.hour);
    const createdAt = planned.getTime() > Date.now() - 60_000 ? new Date(Date.now() - 60_000) : planned;
    await ctx.once("ticketAttachment", id, () =>
      ctx.prisma.$transaction(async (tx) => {
        await tx.ticketAttachment.create({
          data: { id, ticketId, fileName: item.fileName, mimeType: isPdf ? "application/pdf" : "image/png", sizeBytes: buffer.length, storageKey, uploadedById: actor.id, uploadedByName: actor.name, createdAt },
        });
        await tx.ticketEvent.create({
          data: {
            id: ctx.id(`ticket-event:attachment:${item.key}`),
            ticketId,
            actorUserId: actor.id,
            actorName: actor.name,
            eventType: "ATTACHMENT_ADDED",
            description: `Anexou “${item.fileName}”.`,
            newValues: { attachmentId: id, fileName: item.fileName, sizeBytes: buffer.length },
            createdAt,
          },
        });
      }),
    );
  }
  return files;
}
