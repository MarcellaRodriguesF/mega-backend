import "dotenv/config";
import bcrypt from "bcrypt";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client.js";

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error("DATABASE_URL não foi definida.");
}

const adapter = new PrismaPg({
  connectionString,
});

const prisma = new PrismaClient({
  adapter,
});

// Remove os vínculos entre perfis e permissões
// e depois remove todas as permissões cadastradas.
// await prisma.$transaction([
//   prisma.profilePermission.deleteMany(),
//   prisma.permission.deleteMany(),
// ]);

const main = async () => {
  console.log("Iniciando seed...");

  // ==========================================
  // PERFIS DE ACESSO
  // ==========================================

  const existingAdministratorProfile = await prisma.accessProfile.findUnique({
    where: { name: "ADMINISTRADOR" },
    select: { id: true },
  });
  const administratorProfile = await prisma.accessProfile.upsert({
    where: { name: "ADMINISTRADOR" },
    update: {},
    create: {
      name: "ADMINISTRADOR",
      description: "Acesso administrativo do sistema",
      status: "ACTIVE",
    },
  });

  const engineerProfile = await prisma.accessProfile.upsert({
    where: { name: "ENGENHEIRO" },
    update: {},
    create: {
      name: "ENGENHEIRO",
      description: "Acesso para acompanhamento e gestão operacional",
      status: "ACTIVE",
    },
  });

  const executorProfile = await prisma.accessProfile.upsert({
    where: { name: "EXECUTOR" },
    update: {},
    create: {
      name: "EXECUTOR",
      description: "Acesso para execução e atualização das atividades",
      status: "ACTIVE",
    },
  });

  // ==========================================
  // PERMISSÕES DOS MÓDULOS
  // ==========================================

  const permissions = [
    {
      code: "DASHBOARD_ACCESS",
      name: "Acessar dashboard",
      description: "Permite acessar o dashboard operacional",
      module: "DASHBOARD",
    },
    {
      code: "CLIENTS_ACCESS",
      name: "Acessar clientes",
      description: "Permite acessar o módulo de clientes",
      module: "CLIENTS",
    },
    {
      code: "UNITS_ACCESS",
      name: "Acessar usinas",
      description: "Permite acessar o módulo de usinas",
      module: "UNITS",
    },
    {
      code: "IMPLEMENTATIONS_ACCESS",
      name: "Visualizar implantações",
      description: "Permite consultar o módulo de implantações",
      module: "IMPLEMENTATIONS",
    },
    {
      code: "IMPLEMENTATIONS_CREATE",
      name: "Criar implantações",
      description: "Permite criar implantações",
      module: "IMPLEMENTATIONS",
    },
    {
      code: "IMPLEMENTATIONS_UPDATE",
      name: "Editar implantações",
      description: "Permite editar implantações",
      module: "IMPLEMENTATIONS",
    },
    {
      code: "IMPLEMENTATIONS_CANCEL",
      name: "Cancelar implantações",
      description: "Permite cancelar implantações",
      module: "IMPLEMENTATIONS",
    },
    {
      code: "IMPLEMENTATIONS_MANAGE_STAGES",
      name: "Gerenciar etapas",
      description:
        "Permite criar, editar, reordenar e remover etapas da implantação",
      module: "IMPLEMENTATIONS",
    },
    {
      code: "IMPLEMENTATIONS_MANAGE_DOCUMENTS",
      name: "Gerenciar documentos da implantação",
      description: "Permite anexar e remover documentos de implantações",
      module: "IMPLEMENTATIONS",
    },
    {
      code: "IMPLEMENTATIONS_ASSIGN_RESPONSIBLE",
      name: "Atribuir responsável de implantação",
      description: "Permite atribuir e reatribuir o responsável geral",
      module: "IMPLEMENTATIONS",
    },
    {
      code: "IMPLEMENTATIONS_RECEIVE",
      name: "Confirmar recebimento da implantação",
      description: "Permite ao responsável confirmar o recebimento",
      module: "IMPLEMENTATIONS",
    },
    {
      code: "IMPLEMENTATIONS_RECEIVE_OVERRIDE",
      name: "Confirmar recebimento em nome do responsável",
      description:
        "Permite registrar recebimento excepcional com justificativa",
      module: "IMPLEMENTATIONS",
    },
    {
      code: "ACTIVITIES_ACCESS",
      name: "Visualizar atividades",
      description: "Permite consultar atividades operacionais",
      module: "ACTIVITIES",
    },
    {
      code: "ACTIVITIES_CREATE",
      name: "Criar atividades",
      description: "Permite criar atividades operacionais",
      module: "ACTIVITIES",
    },
    {
      code: "ACTIVITIES_UPDATE",
      name: "Editar atividades",
      description: "Permite editar dados cadastrais da atividade",
      module: "ACTIVITIES",
    },
    {
      code: "ACTIVITIES_ASSIGN",
      name: "Atribuir responsáveis",
      description: "Permite atribuir supervisor e executores",
      module: "ACTIVITIES",
    },
    {
      code: "ACTIVITIES_EXECUTE",
      name: "Executar atividades",
      description: "Permite executar uma atividade quando o usuário é executor",
      module: "ACTIVITIES",
    },
    {
      code: "ACTIVITIES_SUPERVISE",
      name: "Supervisionar atividades",
      description:
        "Permite revisar uma atividade quando o usuário é supervisor",
      module: "ACTIVITIES",
    },
    {
      code: "ACTIVITIES_COMPLETE",
      name: "Concluir atividades",
      description:
        "Permite concluir uma atividade quando o usuário é supervisor",
      module: "ACTIVITIES",
    },
    {
      code: "ACTIVITIES_APPROVE",
      name: "Aprovar atividades",
      description: "Permite registrar a aprovação de engenheiro",
      module: "ACTIVITIES",
    },
    {
      code: "ACTIVITIES_LINK",
      name: "Vincular atividades",
      description:
        "Permite vincular, mover ou retirar atividades de uma implantação",
      module: "ACTIVITIES",
    },
    {
      code: "ACTIVITIES_MANAGE",
      name: "Gerenciar todas as atividades",
      description: "Permite atuar em qualquer atividade sem estar atribuído",
      module: "ACTIVITIES",
    },
    {
      code: "ACTIVITIES_PLAN",
      name: "Planejar atividades",
      description:
        "Permite atualizar datas, duração, observações e dependências",
      module: "ACTIVITIES",
    },
    {
      code: "PROVIDERS_ACCESS",
      name: "Acessar provedores",
      description: "Permite acessar o módulo de provedores",
      module: "PROVIDERS",
    },
    {
      code: "TECHNICIANS_ACCESS",
      name: "Acessar técnicos",
      description: "Permite acessar o módulo de técnicos",
      module: "TECHNICIANS",
    },
    {
      code: "OCCURRENCES_ACCESS",
      name: "Acessar chamados",
      description: "Permite acessar o módulo de chamados",
      module: "OCCURRENCES",
    },
    {
      code: "TICKETS_CREATE",
      name: "Criar chamados",
      description: "Permite abrir novos chamados",
      module: "OCCURRENCES",
    },
    {
      code: "TICKETS_UPDATE",
      name: "Editar chamados",
      description: "Permite editar dados de chamados",
      module: "OCCURRENCES",
    },
    {
      code: "TICKETS_CHANGE_STATUS",
      name: "Alterar status de chamados",
      description: "Permite iniciar e atualizar chamados",
      module: "OCCURRENCES",
    },
    {
      code: "TICKETS_CLOSE",
      name: "Concluir chamados",
      description: "Permite concluir chamados",
      module: "OCCURRENCES",
    },
    {
      code: "TICKETS_REOPEN",
      name: "Reabrir chamados",
      description: "Permite reabrir chamados concluídos",
      module: "OCCURRENCES",
    },
    {
      code: "TICKETS_IMPORT",
      name: "Importar chamados",
      description: "Permite importar chamados em lote",
      module: "OCCURRENCES",
    },
    {
      code: "TICKETS_EXPORT",
      name: "Exportar chamados",
      description: "Permite exportar chamados",
      module: "OCCURRENCES",
    },
    {
      code: "TICKETS_HISTORY",
      name: "Consultar histórico de chamados",
      description: "Permite consultar histórico de chamados",
      module: "OCCURRENCES",
    },
    {
      code: "TICKETS_MANAGE_REASONS",
      name: "Configurar motivos de chamados",
      description: "Permite cadastrar e manter motivos",
      module: "OCCURRENCES",
    },
    {
      code: "TICKETS_DELETE",
      name: "Excluir chamados",
      description: "Permite excluir chamados de forma lógica",
      module: "OCCURRENCES",
    },
    {
      code: "REPORTS_ACCESS",
      name: "Acessar relatórios",
      description: "Permite acessar o módulo de relatórios",
      module: "REPORTS",
    },
    {
      code: "SETTINGS_ACCESS",
      name: "Acessar configurações",
      description: "Permite acessar as configurações do sistema",
      module: "SETTINGS",
    },
    {
      code: "USERS_ACCESS",
      name: "Acessar usuários",
      description: "Permite acessar o módulo de usuários",
      module: "USERS",
    },
    {
      code: "ACCESS_PROFILES_ACCESS",
      name: "Acessar perfis e permissões",
      description: "Permite acessar a gestão de perfis e permissões",
      module: "ACCESS_PROFILES",
    },
  ];

  const createdPermissions = [];

  for (const permission of permissions) {
    const createdPermission = await prisma.permission.upsert({
      where: {
        code: permission.code,
      },
      update: {
        name: permission.name,
        description: permission.description,
        module: permission.module,
      },
      create: permission,
    });

    createdPermissions.push(createdPermission);
  }

  // ==========================================
  // PERMISSÕES DO ADMINISTRADOR
  // ==========================================

  const administratorPermissionCodes = permissions
    .map((permission) => permission.code)
    .filter(
      (code) =>
        code !== "TICKETS_DELETE" || existingAdministratorProfile === null,
    );

  // ==========================================
  // PERMISSÕES DO ENGENHEIRO
  // ==========================================

  const engineerPermissionCodes = [
    "DASHBOARD_ACCESS",
    "CLIENTS_ACCESS",
    "UNITS_ACCESS",
    "IMPLEMENTATIONS_ACCESS",
    "IMPLEMENTATIONS_CREATE",
    "IMPLEMENTATIONS_UPDATE",
    "IMPLEMENTATIONS_MANAGE_STAGES",
    "IMPLEMENTATIONS_MANAGE_DOCUMENTS",
    "IMPLEMENTATIONS_ASSIGN_RESPONSIBLE",
    "IMPLEMENTATIONS_RECEIVE",
    "ACTIVITIES_ACCESS",
    "ACTIVITIES_CREATE",
    "ACTIVITIES_UPDATE",
    "ACTIVITIES_ASSIGN",
    "ACTIVITIES_EXECUTE",
    "ACTIVITIES_SUPERVISE",
    "ACTIVITIES_COMPLETE",
    "ACTIVITIES_APPROVE",
    "ACTIVITIES_LINK",
    "ACTIVITIES_PLAN",
    "PROVIDERS_ACCESS",
    "TECHNICIANS_ACCESS",
    "OCCURRENCES_ACCESS",
    "TICKETS_CREATE",
    "TICKETS_UPDATE",
    "TICKETS_CHANGE_STATUS",
    "TICKETS_CLOSE",
    "TICKETS_REOPEN",
    "TICKETS_IMPORT",
    "TICKETS_EXPORT",
    "TICKETS_HISTORY",
    "REPORTS_ACCESS",
  ];

  // ==========================================
  // PERMISSÕES DO EXECUTOR
  // ==========================================

  const executorPermissionCodes = [
    "DASHBOARD_ACCESS",
    "UNITS_ACCESS",
    "IMPLEMENTATIONS_ACCESS",
    "IMPLEMENTATIONS_RECEIVE",
    "ACTIVITIES_ACCESS",
    "ACTIVITIES_EXECUTE",
    "OCCURRENCES_ACCESS",
    "TICKETS_CREATE",
    "TICKETS_UPDATE",
    "TICKETS_CHANGE_STATUS",
    "TICKETS_CLOSE",
    "TICKETS_REOPEN",
    "TICKETS_IMPORT",
    "TICKETS_EXPORT",
    "TICKETS_HISTORY",
  ];

  // ==========================================
  // VINCULAR PERMISSÕES AOS PERFIS
  // ==========================================

  const profilePermissions = [
    {
      profileId: administratorProfile.id,
      permissionCodes: administratorPermissionCodes,
    },
    {
      profileId: engineerProfile.id,
      permissionCodes: engineerPermissionCodes,
    },
    {
      profileId: executorProfile.id,
      permissionCodes: executorPermissionCodes,
    },
  ];

  for (const profile of profilePermissions) {
    for (const permission of createdPermissions) {
      if (!profile.permissionCodes.includes(permission.code)) {
        continue;
      }

      await prisma.profilePermission.upsert({
        where: {
          accessProfileId_permissionId: {
            accessProfileId: profile.profileId,
            permissionId: permission.id,
          },
        },
        update: {},
        create: {
          accessProfileId: profile.profileId,
          permissionId: permission.id,
        },
      });
    }
  }

  // ==========================================
  // USUÁRIO ADMINISTRADOR DE DESENVOLVIMENTO
  // ==========================================

  const passwordHash = await bcrypt.hash("Mega@123456", 12);

  await prisma.user.upsert({
    where: {
      email: "admin@mega.local",
    },
    update: {
      accessProfileId: administratorProfile.id,
      status: "ACTIVE",
    },
    create: {
      email: "admin@mega.local",
      passwordHash,
      accessProfileId: administratorProfile.id,
      status: "ACTIVE",
    },
  });

  console.log("Seed concluído com sucesso.");
};

main()
  .catch((error) => {
    console.error("Erro ao executar seed:", error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
