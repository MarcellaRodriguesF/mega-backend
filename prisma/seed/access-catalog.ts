/**
 * Fonte única do catálogo de permissões e dos perfis-base.
 * Usado pelo seed base (desenvolvimento) e pelo seed de demonstração.
 */
import type { SeedClient } from "./runtime.js";

export interface PermissionDefinition {
  code: string;
  name: string;
  description: string;
  module: string;
}

export const PERMISSION_CATALOG: readonly PermissionDefinition[] = [
  { code: "DASHBOARD_ACCESS", name: "Acessar dashboard", description: "Permite acessar o dashboard operacional", module: "DASHBOARD" },
  { code: "CLIENTS_ACCESS", name: "Acessar clientes", description: "Permite acessar o módulo de clientes", module: "CLIENTS" },
  { code: "UNITS_ACCESS", name: "Acessar usinas", description: "Permite acessar o módulo de usinas", module: "UNITS" },
  { code: "IMPLEMENTATIONS_ACCESS", name: "Visualizar implantações", description: "Permite consultar o módulo de implantações", module: "IMPLEMENTATIONS" },
  { code: "IMPLEMENTATIONS_CREATE", name: "Criar implantações", description: "Permite criar implantações", module: "IMPLEMENTATIONS" },
  { code: "IMPLEMENTATIONS_UPDATE", name: "Editar implantações", description: "Permite editar implantações", module: "IMPLEMENTATIONS" },
  { code: "IMPLEMENTATIONS_CANCEL", name: "Cancelar implantações", description: "Permite cancelar implantações", module: "IMPLEMENTATIONS" },
  { code: "IMPLEMENTATIONS_COMPLETE", name: "Concluir implantações", description: "Permite concluir implantações em andamento sem atividades pendentes", module: "IMPLEMENTATIONS" },
  { code: "IMPLEMENTATIONS_MANAGE_STAGES", name: "Gerenciar etapas", description: "Permite criar, editar, reordenar e remover etapas da implantação", module: "IMPLEMENTATIONS" },
  { code: "IMPLEMENTATIONS_MANAGE_DOCUMENTS", name: "Gerenciar documentos da implantação", description: "Permite anexar e remover documentos de implantações", module: "IMPLEMENTATIONS" },
  { code: "IMPLEMENTATIONS_ASSIGN_RESPONSIBLE", name: "Atribuir responsável de implantação", description: "Permite atribuir e reatribuir o responsável geral", module: "IMPLEMENTATIONS" },
  { code: "IMPLEMENTATIONS_RECEIVE", name: "Confirmar recebimento da implantação", description: "Permite ao responsável confirmar o recebimento", module: "IMPLEMENTATIONS" },
  { code: "IMPLEMENTATIONS_RECEIVE_OVERRIDE", name: "Confirmar recebimento em nome do responsável", description: "Permite registrar recebimento excepcional com justificativa", module: "IMPLEMENTATIONS" },
  { code: "ACTIVITIES_ACCESS", name: "Visualizar atividades", description: "Permite consultar atividades operacionais", module: "ACTIVITIES" },
  { code: "ACTIVITIES_CREATE", name: "Criar atividades", description: "Permite criar atividades operacionais", module: "ACTIVITIES" },
  { code: "ACTIVITIES_UPDATE", name: "Editar atividades", description: "Permite editar dados cadastrais da atividade", module: "ACTIVITIES" },
  { code: "ACTIVITIES_ASSIGN", name: "Atribuir responsáveis", description: "Permite atribuir supervisor e executores", module: "ACTIVITIES" },
  { code: "ACTIVITIES_EXECUTE", name: "Executar atividades", description: "Permite executar uma atividade quando o usuário é executor", module: "ACTIVITIES" },
  { code: "ACTIVITIES_SUPERVISE", name: "Supervisionar atividades", description: "Permite revisar uma atividade quando o usuário é supervisor", module: "ACTIVITIES" },
  { code: "ACTIVITIES_COMPLETE", name: "Concluir atividades", description: "Permite concluir uma atividade quando o usuário é supervisor", module: "ACTIVITIES" },
  { code: "ACTIVITIES_APPROVE", name: "Aprovar atividades", description: "Permite registrar a aprovação de engenheiro", module: "ACTIVITIES" },
  { code: "ACTIVITIES_LINK", name: "Vincular atividades", description: "Permite vincular, mover ou retirar atividades de uma implantação", module: "ACTIVITIES" },
  { code: "ACTIVITIES_MANAGE", name: "Gerenciar todas as atividades", description: "Permite atuar em qualquer atividade sem estar atribuído", module: "ACTIVITIES" },
  { code: "ACTIVITIES_PLAN", name: "Planejar atividades", description: "Permite atualizar datas, duração, observações e dependências", module: "ACTIVITIES" },
  { code: "DAILY_REPORTS_ACCESS", name: "Visualizar diários de obra", description: "Permite consultar diários de obra e gerar seus relatórios em PDF", module: "DAILY_REPORTS" },
  { code: "DAILY_REPORTS_EDIT", name: "Preencher diários de obra", description: "Permite abrir, preencher, anexar fotos e enviar diários para análise", module: "DAILY_REPORTS" },
  { code: "DAILY_REPORTS_APPROVE", name: "Aprovar diários de obra", description: "Permite aprovar ou reprovar diários em análise", module: "DAILY_REPORTS" },
  { code: "DAILY_REPORTS_RECTIFY", name: "Retificar diários de obra", description: "Permite reabrir um diário aprovado para retificação, com justificativa", module: "DAILY_REPORTS" },
  { code: "DAILY_REPORTS_ADJUST_PROGRESS", name: "Ajustar evolução manualmente", description: "Permite substituir a evolução calculada pelas quantidades", module: "DAILY_REPORTS" },
  { code: "DAILY_REPORTS_MANAGE", name: "Gerenciar diários de obra", description: "Permite configurar condições climáticas, remover fotos de outros usuários e excluir rascunhos", module: "DAILY_REPORTS" },
  { code: "PROVIDERS_ACCESS", name: "Acessar provedores", description: "Permite acessar o módulo de provedores", module: "PROVIDERS" },
  { code: "TECHNICIANS_ACCESS", name: "Acessar técnicos", description: "Permite acessar o módulo de técnicos", module: "TECHNICIANS" },
  { code: "OCCURRENCES_ACCESS", name: "Acessar chamados", description: "Permite acessar o módulo de chamados", module: "OCCURRENCES" },
  { code: "TICKETS_CREATE", name: "Criar chamados", description: "Permite abrir novos chamados", module: "OCCURRENCES" },
  { code: "TICKETS_UPDATE", name: "Editar chamados", description: "Permite editar dados de chamados", module: "OCCURRENCES" },
  { code: "TICKETS_CHANGE_STATUS", name: "Alterar status de chamados", description: "Permite iniciar e atualizar chamados", module: "OCCURRENCES" },
  { code: "TICKETS_CLOSE", name: "Concluir chamados", description: "Permite concluir chamados", module: "OCCURRENCES" },
  { code: "TICKETS_REOPEN", name: "Reabrir chamados", description: "Permite reabrir chamados concluídos", module: "OCCURRENCES" },
  { code: "TICKETS_IMPORT", name: "Importar chamados", description: "Permite importar chamados em lote", module: "OCCURRENCES" },
  { code: "TICKETS_EXPORT", name: "Exportar chamados", description: "Permite exportar chamados", module: "OCCURRENCES" },
  { code: "TICKETS_HISTORY", name: "Consultar histórico de chamados", description: "Permite consultar histórico de chamados", module: "OCCURRENCES" },
  { code: "TICKETS_MANAGE_REASONS", name: "Configurar motivos de chamados", description: "Permite cadastrar e manter motivos", module: "OCCURRENCES" },
  { code: "TICKETS_DELETE", name: "Excluir chamados", description: "Permite excluir chamados de forma lógica", module: "OCCURRENCES" },
  { code: "REPORTS_ACCESS", name: "Acessar relatórios", description: "Permite acessar o módulo de relatórios", module: "REPORTS" },
  { code: "HELP_MANAGE", name: "Gerenciar a Central de Ajuda", description: "Permite criar, editar, publicar, arquivar e organizar artigos, categorias e imagens da documentação", module: "HELP" },
  { code: "SETTINGS_ACCESS", name: "Acessar configurações", description: "Permite acessar as configurações do sistema", module: "SETTINGS" },
  { code: "USERS_ACCESS", name: "Acessar usuários", description: "Permite acessar o módulo de usuários", module: "USERS" },
  { code: "ACCESS_PROFILES_ACCESS", name: "Acessar perfis e permissões", description: "Permite acessar a gestão de perfis e permissões", module: "ACCESS_PROFILES" },
  { code: "AUDIT_LOGS_ACCESS", name: "Consultar auditoria", description: "Permite consultar a trilha de auditoria das ações administrativas", module: "ACCESS_PROFILES" },
];

export const ALL_PERMISSION_CODES = PERMISSION_CATALOG.map((permission) => permission.code);

const TICKET_OPERATION_CODES = [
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

export interface ProfileDefinition {
  name: string;
  description: string;
  permissionCodes: readonly string[];
}

/** Perfis-base existentes desde a fundação. A matriz definitiva segue EM VALIDAÇÃO. */
export const BASE_PROFILES = {
  administrator: {
    name: "ADMINISTRADOR",
    description: "Acesso administrativo do sistema",
    permissionCodes: ALL_PERMISSION_CODES,
  },
  engineer: {
    name: "ENGENHEIRO",
    description: "Acesso para acompanhamento e gestão operacional",
    permissionCodes: [
      "DASHBOARD_ACCESS",
      "CLIENTS_ACCESS",
      "UNITS_ACCESS",
      "IMPLEMENTATIONS_ACCESS",
      "IMPLEMENTATIONS_CREATE",
      "IMPLEMENTATIONS_UPDATE",
      "IMPLEMENTATIONS_COMPLETE",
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
      // Diário de Obra (decisão da Entrega 1 de adequação): ver e preencher.
      // Aprovar, retificar, ajustar evolução e configurar ficam com o
      // ADMINISTRADOR, que pode delegar pela tela de perfis.
      "DAILY_REPORTS_ACCESS",
      "DAILY_REPORTS_EDIT",
      "PROVIDERS_ACCESS",
      "TECHNICIANS_ACCESS",
      ...TICKET_OPERATION_CODES,
      "REPORTS_ACCESS",
      // Responsabilidades operacionais que o ENGENHEIRO já exerce no banco
      // principal (Etapa D): gerenciar as atividades da equipe, cancelar
      // implantação e configurações operacionais (templates, formulários e
      // motivos de chamado). Gestão de acessos (usuários, perfis, auditoria)
      // é exclusiva do ADMINISTRADOR.
      "ACTIVITIES_MANAGE",
      "IMPLEMENTATIONS_CANCEL",
      "SETTINGS_ACCESS",
      "TICKETS_MANAGE_REASONS",
    ],
  },
  executor: {
    name: "EXECUTOR",
    description: "Acesso para execução e atualização das atividades",
    permissionCodes: [
      "DASHBOARD_ACCESS",
      "UNITS_ACCESS",
      "IMPLEMENTATIONS_ACCESS",
      "IMPLEMENTATIONS_RECEIVE",
      "ACTIVITIES_ACCESS",
      "ACTIVITIES_EXECUTE",
      // Diário de Obra (decisão da Entrega 1 de adequação): ver e preencher.
      "DAILY_REPORTS_ACCESS",
      "DAILY_REPORTS_EDIT",
      ...TICKET_OPERATION_CODES,
    ],
  },
} satisfies Record<string, ProfileDefinition>;

export interface CatalogSyncResult {
  permissionsCreated: number;
  permissionsUpdated: number;
}

/**
 * Cria permissões ausentes e mantém nome/descrição/módulo alinhados ao código.
 * Nunca remove permissões nem altera vínculos de perfis.
 */
export async function syncPermissionCatalog(prisma: SeedClient): Promise<CatalogSyncResult> {
  const result: CatalogSyncResult = { permissionsCreated: 0, permissionsUpdated: 0 };

  for (const permission of PERMISSION_CATALOG) {
    const current = await prisma.permission.findUnique({ where: { code: permission.code } });
    if (!current) {
      await prisma.permission.create({ data: permission });
      result.permissionsCreated += 1;
      continue;
    }
    if (
      current.name !== permission.name ||
      current.description !== permission.description ||
      current.module !== permission.module
    ) {
      await prisma.permission.update({
        where: { code: permission.code },
        data: { name: permission.name, description: permission.description, module: permission.module },
      });
      result.permissionsUpdated += 1;
    }
  }

  return result;
}

export interface EnsureProfileResult {
  id: string;
  created: boolean;
  permissionsGranted: number;
}

/**
 * Cria o perfil se ele não existir e concede suas permissões.
 * Para perfis já existentes, só concede permissões ausentes quando
 * `grantMissingOnExisting` é verdadeiro; nunca revoga permissões.
 */
export async function ensureProfile(
  prisma: SeedClient,
  profile: ProfileDefinition,
  options: { grantMissingOnExisting: boolean },
): Promise<EnsureProfileResult> {
  const existing = await prisma.accessProfile.findUnique({ where: { name: profile.name } });
  const record =
    existing ??
    (await prisma.accessProfile.create({
      data: { name: profile.name, description: profile.description, status: "ACTIVE" },
    }));

  let permissionsGranted = 0;
  if (!existing || options.grantMissingOnExisting) {
    const permissions = await prisma.permission.findMany({
      where: { code: { in: [...profile.permissionCodes] } },
      select: { id: true, code: true },
    });
    const missingCodes = profile.permissionCodes.filter(
      (code) => !permissions.some((permission) => permission.code === code),
    );
    if (missingCodes.length) {
      throw new Error(`Permissões fora do catálogo no perfil ${profile.name}: ${missingCodes.join(", ")}`);
    }
    const granted = await prisma.profilePermission.findMany({
      where: { accessProfileId: record.id },
      select: { permissionId: true },
    });
    const grantedIds = new Set(granted.map((item) => item.permissionId));
    const toGrant = permissions.filter((permission) => !grantedIds.has(permission.id));
    if (toGrant.length) {
      await prisma.profilePermission.createMany({
        data: toGrant.map((permission) => ({ accessProfileId: record.id, permissionId: permission.id })),
        skipDuplicates: true,
      });
    }
    permissionsGranted = toGrant.length;
  }

  return { id: record.id, created: !existing, permissionsGranted };
}
