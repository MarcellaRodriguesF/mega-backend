# Auditoria do módulo de Gestão de Implantações

**Data:** 08/12/2026  
**Branch:** `develop` (backend e frontend)  
**Escopo:** auditoria estática do backend/frontend, migrations presentes no working tree e validações não destrutivas. O working tree já estava bastante alterado antes desta revisão; alterações pré-existentes foram preservadas.

## Resumo executivo

O módulo possui fluxos substanciais de abertura, atribuição/recebimento, etapas, atividades, planejamento/dependências, previsão operacional, documentos, eventos, notificações, dashboard e cronograma. Foram identificados e corrigidos defeitos pontuais de apresentação/integração/autorização de UI, sem alterar schema ou migrations.

As três migrations vazias foram comprovadas como resíduos (sem conteúdo, não versionadas e sem registro no `_prisma_migrations`) e removidas. As quatro migrations posteriores passaram em banco isolado, foi criado um backup válido e somente essas quatro foram aplicadas ao banco local. O status agora está atualizado e o diff Prisma está vazio. Não houve manipulação manual de `_prisma_migrations`, reset ou `db push`.

## Estado Git preservado

Antes da revisão, backend e frontend estavam em `develop` com alterações locais, várias delas relacionadas à funcionalidade em análise. Havia alterações no schema Prisma, código backend/frontend, documentação, migrations novas não rastreadas e um dump local de backup. Esse trabalho foi mantido; não houve checkout, reset, limpeza nem aplicação de patches sobre migrations.

## Funcionalidades e arquitetura verificadas

### Backend

- Rotas/controllers separam operações de implantação, atividades, documentos e notificações; serviços contêm validação/regra de negócio, repositórios concentram consultas Prisma.
- Criação copia snapshots de templates publicados em transação.
- A passagem comercial usa os status `WAITING_ASSIGNMENT` → `WAITING_RECEIPT` → `IN_PROGRESS`, com atribuição, recebimento explícito e notificação.
- Planejamento valida intervalos/duração, dependências rejeitam auto-referência e ciclos, importação CSV revalida antes de persistir em transação.
- Documentos usam `fileStorage`, validação de arquivo, metadados e exclusão lógica; eventos são registrados para operações em cobertura parcial.
- Há schemas Zod e permissões por rota. **Não foi comprovado isolamento multiempresa por usuário:** as consultas de implantação aceitam filtros de cliente/unidade, mas o código não deriva um escopo empresarial de uma associação usuário–empresa. A migration nomeada `user_company_scope` não está disponível. Isso exige decisão funcional e revisão de segurança antes de operar com tenants isolados.

### Frontend

- Foram localizadas páginas de criação/listagem/detalhe, dashboard, atividades, notificações, documentos, importação CSV e cronograma dia/semana/mês.
- Serviços/tipos da API correspondem de forma geral aos endpoints revisados, mas a integração real requer banco no estado correto e sessão autenticada.
- O formulário de requisitos informa que o preenchimento do snapshot não está disponível; conectores visuais de dependências no Gantt e importação XLSX também permanecem fora do que foi verificado/implementado.

## Migrations e integridade de dados

`npx prisma migrate status` consultou o banco local PostgreSQL `mega` em `localhost:5000` e listou **7 migrations pendentes**:

- `20261127113000_user_company_scope` — diretório sem `migration.sql`.
- `20261127121000_activity_planning_and_status` — diretório sem `migration.sql`.
- `20261127124500_activity_comments_and_history` — diretório sem `migration.sql`.
- `20261207120000_implementation_commercial_documents` — arquivo presente localmente, não rastreado na branch.
- `20261207130000_implementation_handoff_notifications` — arquivo presente localmente, não rastreado na branch.
- `20261207140000_activity_planning_dependencies` — arquivo presente localmente, não rastreado na branch.
- `20261207150000_implementation_current_forecast` — arquivo presente localmente, não rastreado na branch.

As branches remotas anunciadas são `main` e `develop`; não foram localizados arquivos/commits correspondentes às três migrations vazias nas refs ou PR pública examinada. A verificação read-only confirmou que os diretórios locais estavam vazios, não versionados e que seus IDs não existiam em `_prisma_migrations`; foram removidos como resíduos locais, sem SQL inventado.

A migration `20261207140000_activity_planning_dependencies` adiciona datas planejadas e constraints para etapas/atividades, duração/notas e cria `activity_dependencies`. Os campos planejados constam no schema e foram adicionados uma única vez por essa migration válida.

Foi criado `mega-backend/mega-before-migrations-20261208.dump` (141.280 bytes, formato custom pg_dump; conteúdo verificado com `pg_restore --list`). O arquivo anterior `mega-backup-before-migrations.dump` tinha zero bytes e foi preservado, sem sobrescrita.

Em base temporária limpa, as 20 migrations com SQL foram aplicadas; `prisma migrate status` indicou schema atualizado e `prisma migrate diff` contra o schema atual foi vazio. As quatro migrations pendentes foram então aplicadas ao banco local. O status final é 20 migrations sincronizadas e o diff Prisma está vazio. Nenhuma das quatro migrations contém remoção de dados; a migration de previsão copia a data original ao campo novo apenas quando o original está preenchido, sem sobrescrevê-lo.

A auditoria textual também encontrou operações com potencial destrutivo em migrations históricas já existentes, incluindo remoção de colunas após mudança de endereço, remoção da tabela antiga de documentos após cópia de metadados e remoção de snapshots/form fields sem atividade associada. Essas operações **não foram executadas nesta revisão**. Antes de implantação em ambiente com dados reais, validar pré-condições e contagens/backups em ambiente de teste; a operação de snapshots merece confirmar a regra de retenção esperada.

## Defeitos confirmados e correções desta revisão

1. `findActiveUser` aceitava usuário ativo mesmo com perfil de acesso inativo. Agora a consulta exige também `accessProfile.status = ACTIVE`, alinhando atribuição direta ao catálogo e à autenticação.
2. A visão geral do detalhe mostrava placeholders fixos para responsável e previsão, embora o contrato já forneça `responsible` e `currentExpectedCompletionAt`. Agora apresenta os dados reais com fallback nulo.
3. Os botões de início/conclusão eram exibidos apenas pela permissão, embora o backend exija também atribuição como executor/supervisor (salvo gestão). Agora a interface verifica a atribuição do usuário autenticado. A autorização do backend permanece como enforcement.
4. Ações em atividades vinculadas atualizam eventos no backend, mas o frontend não invalidava a consulta do histórico. Agora invalida o histórico da implantação relacionada.
5. A notificação de atribuição de atividade apontava para a implantação, não para a atividade. Agora usa `entityType=ACTIVITY` e o ID da atividade; a página abre a rota de atividade correspondente.
6. O link/contador de notificações era limitado à permissão de Implantações, embora atividades também gerem notificações. A navegação e consulta de contador agora reconhecem usuários com acesso a Atividades.
7. Criação e edição de implantação agora invalidam consultas de listagem/dashboard para evitar dados antigos no cache.
8. O E2E detectou que previsões tipadas como `DATE` eram exibidas um dia antes em fuso UTC−3. A tela agora formata essas datas em UTC sem deslocar o dia; o teste de reprodução mostrou 20/01/2027 antes da correção como 19/01/2027 e 20/01/2027 após.

## Pendências e decisões necessárias

- Se as funcionalidades de escopo usuário–empresa ou comentários/histórico específico forem requeridas, obter aprovação do modelo antes de criar futuras migrations. Os diretórios residuais removidos não foram reconstruídos.
- Definir e implementar o modelo de escopo usuário–empresa e confirmar quais endpoints devem filtrar por escopo; revisar acesso direto a IDs e catálogos.
- Planejamento/dependências agora está representado uma única vez pela migration válida de 07/12; manter essa sequência em novas alterações.
- Confirmar política de mutações para implantações concluídas/canceladas. Há guardas inconsistentes, mas regras de terminalidade não foram determinadas pelo código.
- Definir se `PATCH /implementations/:id` deve aceitar atualização parcial (o schema atual exige `name` e `description`) ou se o contrato espera payload completo.
- Completar trilha de auditoria para criação/edição geral da implantação; o serviço atual não grava evento nessas operações.
- Confirmar fluxo de conclusão da implantação e critérios de dashboard/risco com o negócio.
- Ampliar testes autenticados de conclusão de atividade, matriz de permissões e responsividade em ambiente descartável.
- Adicionar cobertura específica de autorização, documentos/upload, notificações e contrato dos endpoints.

## Validações executadas

Executadas após as correções:

- Backend `npm run build`: passou.
- Backend `npm run typecheck`: passou.
- `npx prisma validate`: passou.
- Suite completa do backend em banco temporário migrado: **53 passaram, 0 falharam**, incluindo integração com criação/limpeza exclusivamente nessa base descartável.
- Frontend `npx tsc --noEmit`: passou.
- ESLint nos cinco arquivos frontend alterados: passou.
- Build de produção Next.js após todos os ajustes: passou e gerou as rotas.
- Após a correção de fuso de datas, frontend `tsc --noEmit`, ESLint focado e `next build` passaram; teste de reprodução em `America/Sao_Paulo` confirmou o dia correto.
- ESLint global do frontend falhou em erros preexistentes fora dos arquivos do módulo revisados, incluindo chamadas de `setState` em effects e nome reservado `module`; não foram alterados por estarem fora de escopo.
- Playwright autenticado, usando backend/frontend temporários ligados apenas ao banco descartável, verificou login, listagem/detalhe, atribuição e recebimento, previsão com justificativa, criação de etapa/atividade, atribuição de executor, planejamento, dependência, bloqueio (HTTP 409 esperado), upload PDF, visualização/download, exclusão lógica, notificações, dashboard e Gantt. Dados de operações selecionadas foram conferidos após reload.
- Não foi concluído o fluxo autenticado de conclusão de atividade; uma tentativa posterior redirecionou para login durante a sequência da sessão. Nem todas as rotas/permissões, tamanhos de tela ou formulários foram cobertos por Playwright.
- Console browser sem erros de aplicação durante fluxos concluídos; houve warnings de Next/LCP/preload. Ambientes temporários, bancos de teste e cópias descartáveis foram encerrados/removidos.

## Arquivos alterados nesta revisão

- `mega-backend/src/modules/implementations/implementations.repository.ts`
- `mega-backend/src/modules/activities/activities.service.ts`
- `mega-frontend/src/app/(authenticated)/activities/[id]/page.tsx`
- `mega-frontend/src/app/(authenticated)/implementations/[id]/page.tsx`
- `mega-frontend/src/app/(authenticated)/implementations/new/page.tsx`
- `mega-frontend/src/app/(authenticated)/notifications/page.tsx`
- `mega-frontend/src/components/layout/Sidebar/Sidebar.tsx`
- `mega-frontend/src/app/(authenticated)/implementations/[id]/page.tsx` (formatação de datas DATE em UTC)
- `mega-backend/prisma/migrations/20261207120000_implementation_commercial_documents/migration.sql` (nome de índice alinhado)
- `mega-backend/prisma/migrations/20261207140000_activity_planning_dependencies/migration.sql` (nome de índice alinhado)
- `mega-backend/src/modules/implementations/implementations.integration.test.ts` (pré-condições sincronizadas com regra de recebimento)
- `mega-backend/docs/IMPLEMENTATION-MODULE-STATUS.md`
- Três diretórios de migration vazios residuais removidos após verificação de conteúdo, Git e banco.

As alterações preexistentes do working tree não são atribuídas a esta auditoria.
