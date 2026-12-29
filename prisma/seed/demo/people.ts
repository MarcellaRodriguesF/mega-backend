import { BASE_PROFILES, ensureProfile, type ProfileDefinition } from "../access-catalog.js";
import type { DemoContext } from "./context.js";

const READ_CONTEXT = ["DASHBOARD_ACCESS", "CLIENTS_ACCESS", "UNITS_ACCESS", "PROVIDERS_ACCESS"];

/**
 * Perfis adicionais da demonstração. Representam a hipótese de matriz
 * discutida no alinhamento com a MEGA e continuam EM VALIDAÇÃO: não são
 * criados pelo seed base de desenvolvimento.
 */
export const DEMO_PROFILES = {
  commercial: {
    name: "COMERCIAL",
    description: "[Demonstração] Abre implantações, anexa proposta/contrato e atribui o responsável geral. Matriz em validação.",
    permissionCodes: [
      ...READ_CONTEXT,
      "IMPLEMENTATIONS_ACCESS",
      "IMPLEMENTATIONS_CREATE",
      "IMPLEMENTATIONS_MANAGE_DOCUMENTS",
      "IMPLEMENTATIONS_ASSIGN_RESPONSIBLE",
      "ACTIVITIES_ACCESS",
      "OCCURRENCES_ACCESS",
      "TICKETS_HISTORY",
    ],
  },
  implementationManager: {
    name: "GESTOR DE IMPLANTAÇÃO",
    description: "[Demonstração] Coordena a operação: atribui, recebe em exceção, cancela e gerencia qualquer atividade. Matriz em validação.",
    permissionCodes: [
      ...READ_CONTEXT,
      "IMPLEMENTATIONS_ACCESS",
      "IMPLEMENTATIONS_CREATE",
      "IMPLEMENTATIONS_UPDATE",
      "IMPLEMENTATIONS_CANCEL",
      "IMPLEMENTATIONS_MANAGE_STAGES",
      "IMPLEMENTATIONS_MANAGE_DOCUMENTS",
      "IMPLEMENTATIONS_ASSIGN_RESPONSIBLE",
      "IMPLEMENTATIONS_RECEIVE",
      "IMPLEMENTATIONS_RECEIVE_OVERRIDE",
      "ACTIVITIES_ACCESS",
      "ACTIVITIES_CREATE",
      "ACTIVITIES_UPDATE",
      "ACTIVITIES_ASSIGN",
      "ACTIVITIES_PLAN",
      "ACTIVITIES_LINK",
      "ACTIVITIES_MANAGE",
      "OCCURRENCES_ACCESS",
      "TICKETS_CREATE",
      "TICKETS_UPDATE",
      "TICKETS_CHANGE_STATUS",
      "TICKETS_CLOSE",
      "TICKETS_REOPEN",
      "TICKETS_EXPORT",
      "TICKETS_HISTORY",
    ],
  },
  implementationOwner: {
    name: "RESPONSÁVEL DE IMPLANTAÇÃO",
    description: "[Demonstração] Responsável geral: confirma recebimento, organiza etapas, datas, executores e revisa a previsão. Matriz em validação.",
    permissionCodes: [
      ...READ_CONTEXT,
      "IMPLEMENTATIONS_ACCESS",
      "IMPLEMENTATIONS_UPDATE",
      "IMPLEMENTATIONS_MANAGE_STAGES",
      "IMPLEMENTATIONS_MANAGE_DOCUMENTS",
      "IMPLEMENTATIONS_RECEIVE",
      "ACTIVITIES_ACCESS",
      "ACTIVITIES_CREATE",
      "ACTIVITIES_UPDATE",
      "ACTIVITIES_ASSIGN",
      "ACTIVITIES_PLAN",
      "ACTIVITIES_LINK",
      "ACTIVITIES_EXECUTE",
      "ACTIVITIES_COMPLETE",
      "OCCURRENCES_ACCESS",
      "TICKETS_HISTORY",
    ],
  },
  supervisor: {
    name: "SUPERVISOR",
    description: "[Demonstração] Supervisiona e conclui as atividades em que está atribuído como supervisor. Matriz em validação.",
    permissionCodes: [
      "DASHBOARD_ACCESS",
      "UNITS_ACCESS",
      "IMPLEMENTATIONS_ACCESS",
      "ACTIVITIES_ACCESS",
      "ACTIVITIES_SUPERVISE",
      "ACTIVITIES_COMPLETE",
      "OCCURRENCES_ACCESS",
      "TICKETS_HISTORY",
    ],
  },
} satisfies Record<string, ProfileDefinition>;

export type DemoUserKey =
  | "admin"
  | "commercial"
  | "commercial2"
  | "manager"
  | "ownerCaio"
  | "ownerJulia"
  | "ownerSergio"
  | "supervisorPaulo"
  | "supervisorLivia"
  | "executorTiago"
  | "executorDebora"
  | "executorRuan"
  | "executorInactive";

type ProfileKey = "administrator" | "engineer" | "executor" | keyof typeof DEMO_PROFILES;

export const DEMO_USERS: Record<DemoUserKey, { name: string; email: string; profile: ProfileKey; status?: "INACTIVE"; role: string }> = {
  admin: { name: "Helena Prado", email: "admin@demo.mega.local", profile: "administrator", role: "Administradora da plataforma" },
  commercial: { name: "Otávio Lacerda", email: "comercial@demo.mega.local", profile: "commercial", role: "Sócio comercial (vendas)" },
  commercial2: { name: "Renata Siqueira", email: "vendas@demo.mega.local", profile: "commercial", role: "Executiva de contas" },
  manager: { name: "Marina Albuquerque", email: "gestao@demo.mega.local", profile: "implementationManager", role: "Gestora de implantação" },
  ownerCaio: { name: "Caio Bretas", email: "caio.bretas@demo.mega.local", profile: "implementationOwner", role: "Responsável geral de implantação" },
  ownerJulia: { name: "Júlia Tavares", email: "julia.tavares@demo.mega.local", profile: "implementationOwner", role: "Responsável geral de implantação" },
  ownerSergio: { name: "Sérgio Pontes", email: "sergio.pontes@demo.mega.local", profile: "engineer", role: "Engenheiro e responsável geral" },
  supervisorPaulo: { name: "Paulo Rezende", email: "paulo.rezende@demo.mega.local", profile: "supervisor", role: "Supervisor técnico" },
  supervisorLivia: { name: "Lívia Moraes", email: "livia.moraes@demo.mega.local", profile: "supervisor", role: "Supervisora técnica" },
  executorTiago: { name: "Tiago Nunes", email: "tiago.nunes@demo.mega.local", profile: "executor", role: "Técnico de campo" },
  executorDebora: { name: "Débora Castro", email: "debora.castro@demo.mega.local", profile: "executor", role: "Técnica de redes" },
  executorRuan: { name: "Ruan Pacheco", email: "ruan.pacheco@demo.mega.local", profile: "executor", role: "Técnico de campo" },
  executorInactive: { name: "Eduardo Vilela", email: "eduardo.vilela@demo.mega.local", profile: "executor", status: "INACTIVE", role: "Técnico desligado (usuário inativo)" },
};

export interface DemoPeople {
  users: Record<DemoUserKey, { id: string; name: string; email: string }>;
  profiles: Record<ProfileKey, string>;
}

export async function seedPeople(ctx: DemoContext): Promise<DemoPeople> {
  const profiles = {} as Record<ProfileKey, string>;
  const definitions: Record<ProfileKey, ProfileDefinition> = { ...BASE_PROFILES, ...DEMO_PROFILES };
  for (const [key, definition] of Object.entries(definitions) as [ProfileKey, ProfileDefinition][]) {
    const result = await ensureProfile(ctx.prisma, definition, { grantMissingOnExisting: false });
    ctx.count("accessProfile", result.created);
    profiles[key] = result.id;
  }

  const users = {} as DemoPeople["users"];
  for (const [key, user] of Object.entries(DEMO_USERS) as [DemoUserKey, (typeof DEMO_USERS)[DemoUserKey]][]) {
    const existing = await ctx.prisma.user.findUnique({ where: { email: user.email }, select: { id: true, name: true, email: true } });
    if (existing) {
      ctx.count("user", false);
      users[key] = { id: existing.id, name: existing.name ?? user.name, email: existing.email };
      continue;
    }
    const id = ctx.id(`user:${user.email}`);
    await ctx.prisma.user.create({
      data: {
        id,
        name: user.name,
        email: user.email,
        passwordHash: ctx.passwordHash,
        accessProfileId: profiles[user.profile],
        status: ctx.inactivePersonas ? "INACTIVE" : (user.status ?? "ACTIVE"),
        createdAt: ctx.at(-90, 8),
      },
    });
    ctx.count("user", true);
    users[key] = { id, name: user.name, email: user.email };
  }

  return { users, profiles };
}
