import { BASE_PROFILES, ensureProfile, type ProfileDefinition } from "../access-catalog.js";
import { BASE_PROFESSIONAL_FUNCTIONS, ensureProfessionalFunctions } from "../base-catalog.js";
import type { DemoContext } from "./context.js";

/**
 * Personagens fictícios da demonstração. Usam SOMENTE os 3 perfis definidos
 * para a MEGA (ADMINISTRADOR, ENGENHEIRO, EXECUTOR). A função profissional é
 * independente do perfil e não concede permissões: por exemplo, os
 * supervisores têm função "Supervisor" e perfil ENGENHEIRO.
 */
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

type ProfileKey = keyof typeof BASE_PROFILES;

/** Função extra só da demonstração (o cadastro é dinâmico; a lista não é fechada). */
const DEMO_EXTRA_FUNCTIONS = [{ name: "Comercial", description: "Vendas e relacionamento comercial com clientes." }];

export const DEMO_USERS: Record<DemoUserKey, { name: string; email: string; profile: ProfileKey; professionalFunction: string | null; status?: "INACTIVE"; role: string }> = {
  admin: { name: "Helena Prado", email: "admin@demo.mega.local", profile: "administrator", professionalFunction: null, role: "Administradora da plataforma" },
  commercial: { name: "Otávio Lacerda", email: "comercial@demo.mega.local", profile: "engineer", professionalFunction: "Comercial", role: "Sócio comercial (vendas)" },
  commercial2: { name: "Renata Siqueira", email: "vendas@demo.mega.local", profile: "engineer", professionalFunction: "Comercial", role: "Executiva de contas" },
  manager: { name: "Marina Albuquerque", email: "gestao@demo.mega.local", profile: "engineer", professionalFunction: "Engenheiro", role: "Gestora de implantação" },
  ownerCaio: { name: "Caio Bretas", email: "caio.bretas@demo.mega.local", profile: "engineer", professionalFunction: "Engenheiro", role: "Responsável geral de implantação" },
  ownerJulia: { name: "Júlia Tavares", email: "julia.tavares@demo.mega.local", profile: "engineer", professionalFunction: "Engenheiro", role: "Responsável geral de implantação" },
  ownerSergio: { name: "Sérgio Pontes", email: "sergio.pontes@demo.mega.local", profile: "engineer", professionalFunction: "Engenheiro", role: "Engenheiro e responsável geral" },
  supervisorPaulo: { name: "Paulo Rezende", email: "paulo.rezende@demo.mega.local", profile: "engineer", professionalFunction: "Supervisor", role: "Supervisor técnico" },
  supervisorLivia: { name: "Lívia Moraes", email: "livia.moraes@demo.mega.local", profile: "engineer", professionalFunction: "Supervisor", role: "Supervisora técnica" },
  executorTiago: { name: "Tiago Nunes", email: "tiago.nunes@demo.mega.local", profile: "executor", professionalFunction: "Técnico", role: "Técnico de campo" },
  executorDebora: { name: "Débora Castro", email: "debora.castro@demo.mega.local", profile: "executor", professionalFunction: "Eletricista", role: "Eletricista de campo" },
  executorRuan: { name: "Ruan Pacheco", email: "ruan.pacheco@demo.mega.local", profile: "executor", professionalFunction: "Instalador", role: "Técnico de campo" },
  executorInactive: { name: "Eduardo Vilela", email: "eduardo.vilela@demo.mega.local", profile: "executor", professionalFunction: "Técnico", status: "INACTIVE", role: "Técnico desligado (usuário inativo)" },
};

export interface DemoPeople {
  users: Record<DemoUserKey, { id: string; name: string; email: string }>;
  profiles: Record<ProfileKey, string>;
  functions: Record<string, string>;
}

export async function seedPeople(ctx: DemoContext): Promise<DemoPeople> {
  const profiles = {} as Record<ProfileKey, string>;
  const definitions: Record<ProfileKey, ProfileDefinition> = BASE_PROFILES;
  for (const [key, definition] of Object.entries(definitions) as [ProfileKey, ProfileDefinition][]) {
    const result = await ensureProfile(ctx.prisma, definition, { grantMissingOnExisting: false });
    ctx.count("accessProfile", result.created);
    profiles[key] = result.id;
  }

  const functionList = [...BASE_PROFESSIONAL_FUNCTIONS, ...DEMO_EXTRA_FUNCTIONS];
  const fn = await ensureProfessionalFunctions(ctx.prisma, functionList, { idFor: (name) => ctx.id(`function:${name}`), createdAt: ctx.at(-120, 9) });
  ctx.stats.professionalFunction = { created: fn.created, skipped: functionList.length - fn.created };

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
        professionalFunctionId: user.professionalFunction ? fn.ids[user.professionalFunction]! : null,
        status: ctx.inactivePersonas ? "INACTIVE" : (user.status ?? "ACTIVE"),
        createdAt: ctx.at(-90, 8),
      },
    });
    ctx.count("user", true);
    users[key] = { id, name: user.name, email: user.email };
  }

  return { users, profiles, functions: fn.ids };
}
