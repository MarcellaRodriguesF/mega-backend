# MEGA Platform — Technical

## Stack

### Frontend

- Next.js
- TypeScript
- TanStack Query
- React Hook Form
- Zod
- CSS Modules

### Backend

- Node.js
- TypeScript
- Express
- Prisma
- Zod

### Database

- PostgreSQL
- Prisma Migrate

### Authentication

- JWT
- bcrypt

---

## Architecture

Frontend e backend são aplicações independentes.

```text
Frontend
   ↓ HTTP/HTTPS
Backend API
   ↓
Services
   ↓
Prisma
   ↓
PostgreSQL

O backend não deve depender do frontend para executar regras de negócio.
Backend structure
src/
├── server.ts
├── app.ts
├── config/
├── core/
├── database/
├── generated/
├── modules/
│   ├── auth/
│   ├── users/
│   ├── clients/
│   ├── providers/
│   ├── units/
│   ├── implementations/
│   ├── activities/
│   ├── tickets/
│   ├── daily-reports/
│   ├── monitoring/
│   ├── dashboard/
│   └── reports/
└── workers/

Backend pattern
O padrão principal é:
Routes
  ↓
Controllers
  ↓
Services
  ↓
Prisma

Routes
Definem os endpoints e middlewares.
Controllers
Recebem a requisição e chamam os services.
Services
Contêm as regras de negócio.
Prisma
Responsável pelo acesso ao PostgreSQL.
Não criar Repository sem necessidade real.
API
A API utiliza REST.
Prefixo:
/api/v1

Os dados são enviados em JSON.
As entradas da API devem ser validadas com Zod.
Database
Banco:
PostgreSQL

ORM:
Prisma

As alterações do banco devem ser feitas através de migrations.
As entidades utilizam UUID como identificador principal.
Padrão:
id String @id @default(uuid()) @db.Uuid

TypeScript utiliza camelCase.
Banco utiliza snake_case.
Exemplo:
accessProfileId String @map("access_profile_id")

Authentication
A autenticação utiliza:
- JWT
- bcrypt
Senhas nunca são armazenadas em texto puro.
Autenticação e autorização são responsabilidades do backend.
Files
Os arquivos serão armazenados inicialmente no servidor da MEGA.
O banco armazena os metadados e referências dos arquivos.
AWS S3 não faz parte da implementação atual.
Monitoring
O MVP de monitoramento utiliza ICMP/PING.
Estados:
ONLINE
OFFLINE
NÃO VERIFICADO

O monitoramento será executado por um worker separado da API.
Integração com Zabbix fica para uma evolução futura.
Development rules
- Não inventar regras de negócio.
- Consultar BUSINESS-RULES.md antes de implementar uma regra.
- Regras ainda não confirmadas devem permanecer como 🟡 EM VALIDAÇÃO.
- Não criar funcionalidades futuras sem necessidade definida.
- Não criar tabelas ou relacionamentos apenas por antecipação.
- Manter o código simples e modular.
- Alterações no banco devem utilizar migrations.
- Não versionar secrets ou credenciais.
## Implementações: dados comerciais e documentos

- `Implementation.originalExpectedCompletionAt` armazena a previsão original como data (`DATE`) e não é alterável pela atualização geral da implantação.
- `Implementation.commercialNotes` armazena observações comerciais.
- `ImplementationDocument` armazena metadados e a storage key; o binário permanece no serviço `fileStorage`, no contexto `documents`.
- A exclusão de documento é lógica e registra evento em `ImplementationEvent`; o arquivo fica indisponível pela API e sua remoção física é tentada após a transação.
- Endpoints autenticados: `GET/POST /api/v1/implementations/:id/documents`, `PATCH/DELETE /api/v1/implementations/:id/documents/:documentId`, `GET /api/v1/implementations/:id/documents/:documentId/file` e `GET /api/v1/implementations/:id/events`.
- Escrita de documentos exige `IMPLEMENTATIONS_MANAGE_DOCUMENTS`; leitura exige `IMPLEMENTATIONS_ACCESS`.
- `ImplementationEvent` registra atualmente inclusão, alteração de metadados e remoção de documentos. A trilha ainda não representa todas as alterações da implantação.

## Passagem comercial e notificações internas

- Novas implantações iniciam em `WAITING_ASSIGNMENT`; a atribuição do responsável move a implantação a `WAITING_RECEIPT` e dispara notificação interna ao usuário atribuído.
- Somente após recebimento confirmado a implantação transita para `IN_PROGRESS`. Reatribuir invalida a confirmação anterior e retorna a `WAITING_RECEIPT`.
- A confirmação padrão deve ser feita pelo responsável atribuído. `IMPLEMENTATIONS_RECEIVE_OVERRIDE` permite exceção com justificativa obrigatória; a decisão é registrada em `ImplementationEvent`.
- O planejamento e a execução vinculados são bloqueados enquanto a implantação aguarda atribuição ou recebimento. Dados criados antes deste fluxo permanecem preservados no estado anterior.
- Endpoints: `GET /api/v1/implementations/catalog/responsible-users`, `PUT /api/v1/implementations/:id/responsible`, `POST /api/v1/implementations/:id/receive`, `GET /api/v1/notifications`, `PATCH /api/v1/notifications/:id/read`.
- Notificações pertencem ao usuário destinatário e só podem ser consultadas/marcadas como lidas por esse usuário.
- A classificação/permissão inicial dos perfis de negócio deve ser revisada nos perfis de acesso da MEGA antes da implantação em produção.

## Planejamento, previsao e notificacoes

- Migracoes incrementais adicionam datas planejadas a etapas/atividades, duracao em dias corridos, observacoes e `activity_dependencies` com FK e unicidade de par.
- Endpoints: `PATCH /api/v1/activities/:id/planning`, `POST /api/v1/activities/:id/dependencies`, `DELETE /api/v1/activities/:id/dependencies/:dependencyId`; exigem `ACTIVITIES_PLAN`.
- Etapas aceitam intervalos previstos no fluxo existente de criacao/edicao.
- `PATCH /api/v1/implementations/:id/forecast` revisa previsao atual e registra evento, autor, justificativa e valores anteriores/novos na mesma transacao.
- Notificacoes internas incluem atribuicao da implantacao e atividade, listagem, leitura individual e leitura em lote. A navegacao mostra contador derivado das 100 notificacoes mais recentes.
- Eventos de atividade registram planejamento, dependencias, atribuicao e inicio/conclusao. A trilha completa (etapas, edicao geral, cancelamento e todos os bloqueios/alertas) ainda nao foi concluida.
- `POST /api/v1/implementations/:id/schedule-import/preview` valida linhas CSV enviadas como JSON; `POST /api/v1/implementations/:id/schedule-import` revalida e grava etapas, atividades, dependencias e atribuicoes em transacao. Ambos exigem `ACTIVITIES_PLAN`. A interface aceita CSV UTF-8 de ate 2 MB/500 linhas e publica um modelo. XLSX segue pendente. Nao ha limite de risco definido; nao inferir um.
- `GET /api/v1/implementations/dashboard` e a tela `/implementations/dashboard` exibem contagens de ativas, atrasadas, no prazo, aguardando atribuição/recebimento e concluídas, além de progresso e lista de atrasos. Filtros gerenciais e critério de risco configurável ainda estão pendentes.
- `GET /api/v1/notifications/unread-count` retorna a contagem total para o usuário autenticado; `PATCH /api/v1/notifications/read-all` marca em lote somente as notificações daquele usuário.
```

## Listagem gerencial de implantações (Entrega 1, 17/12/2026)

- `GET /api/v1/implementations` devolve no resumo: `responsible` (`{ id, name }` ou `null`), `responsibleAssignedAt`, `receivedAt`, `originalExpectedCompletionAt`, `currentExpectedCompletionAt`, `deadlineStatus` e `daysOverdue`.
- Novos filtros: `responsibleId` e `deadline`, este com os valores `OVERDUE`, `ON_TIME`, `NO_FORECAST` e `COMPLETED`. Os dois se combinam com os filtros existentes (cliente, unidade e status).
- `includeActivities=true` devolve as atividades compactas da página (`activities[]`) numa única consulta adicional. A expansão das linhas no frontend deixou de chamar o detalhe de cada implantação.
- `GET /api/v1/implementations/catalog/responsibles` (exige `IMPLEMENTATIONS_ACCESS`) lista quem responde hoje por alguma implantação, para alimentar o filtro.
- A regra do prazo está em `implementation-deadline.ts` e é a mesma usada pelo painel:
  - só implantações `IN_PROGRESS` são classificadas como atrasada, no prazo ou sem previsão, sempre pela previsão operacional **atual**;
  - `WAITING_*` aparece como `AWAITING_HANDOFF`;
  - "hoje" é calculado no fuso `America/Sao_Paulo`. O painel calculava em UTC antes e já foi alinhado.
- Não existe classificação "em risco"; o critério segue EM VALIDAÇÃO.

## Seeds, bancos descartáveis e testes (Entrega 1)

Ver `docs/DEMO-ENVIRONMENT.md`. Resumo:

- `npm test` executa apenas os testes unitários.
- `npm run test:integration` exige `TEST_DATABASE_URL`, apontando para um banco terminado em `_test`.
- `npm run typecheck` também verifica `prisma/` e `scripts/` (`tsconfig.scripts.json`).
- O servidor passa a respeitar `PORT` (antes estava fixo em 3000).

## Central de Atividades (Entrega 2, 17/12/2026)

Regras em `src/modules/activities/activities.central.ts` (puras, com testes unitários) e apresentação em `activities.presenter.ts`. Listagem, detalhe e as ações de iniciar/concluir usam as mesmas funções, para que a tela nunca mostre como disponível algo que o backend recusa.

Endpoints (todos exigem `ACTIVITIES_ACCESS`):

- `GET /api/v1/activities`: o contrato anterior foi preservado e ampliado. Filtros combináveis, validados com Zod (erro 422): `assignee` (`ALL`/`MINE`, pelas atribuições do usuário autenticado), `status`, `situation` (`OVERDUE`, `TODAY`, `UPCOMING`, `BLOCKED`), `implementationId`, `companyId`, `unitId`, `executorId`, `supervisorId`, `from`/`to` (o intervalo planejado precisa cruzar o período), `search` (nome da atividade ou da implantação) e `scope`. Cada item traz cliente/unidade (da atividade ou, na falta, da implantação), executores, supervisor, `deadline`, `dependencies` (pendentes e satisfeitas) e `actions.start`/`actions.complete` (`authorized`, `available`, `reason`).
- `GET /api/v1/activities/summary`: contagens facetadas. Cada número aplica todos os filtros, menos a própria dimensão, e é igual ao total da listagem quando a opção é selecionada.
- `GET /api/v1/activities/catalog/filters`: implantações, clientes, unidades, executores e supervisores que aparecem em alguma atividade.
- `GET /api/v1/activities/:id/history`: eventos de `ImplementationEvent` da atividade e das dependências dela, paginados.
- `GET /api/v1/activities/:id`: `predecessors`/`successors` agora vêm no mesmo formato do detalhe da implantação (`{ dependencyId, id, name, status }`), que o frontend já esperava. Também inclui os campos derivados da listagem.

Regras aplicadas:

- Ordenação determinística (conclusão planejada, início, nome e `id`), com contagem e página lidas na mesma transação: a paginação não repete nem perde registros. As relações vêm em consultas em lote (sem N+1).
- "Hoje" é calculado no fuso `America/Sao_Paulo` (`operationalToday`). Atrasada, para hoje e próxima valem só para atividades não concluídas, independentes ou de implantação `IN_PROGRESS`, que é a mesma premissa do prazo da implantação.
- Bloqueada = não concluída e com pelo menos uma predecessora não concluída.
- Iniciar e concluir: existência → autorização (403) → estado (409), tudo dentro da transação, com transição condicional (`updateMany` por status esperado) contra cliques duplicados ou concorrentes. Iniciar uma atividade já em andamento continua idempotente.
- Concluir exige predecessoras concluídas (`ACTIVITY_DEPENDENCIES_BLOCKED`). Concluir uma atividade não iniciada continua permitido, como antes.
- Implantação aguardando atribuição/recebimento: `IMPLEMENTATION_RECEIPT_REQUIRED` (regra existente). Implantação cancelada ou concluída: `IMPLEMENTATION_CLOSED` (nova guarda para iniciar/concluir, alinhada à importação de cronograma; ver BUSINESS-RULES).
- Matriz de autorização inalterada: iniciar = `ACTIVITIES_MANAGE` ou `ACTIVITIES_EXECUTE` + executor atribuído; concluir = `ACTIVITIES_MANAGE` ou `ACTIVITIES_COMPLETE` + supervisor atribuído. O responsável geral não recebe poderes automáticos.
- Visibilidade: todas as atividades para quem tem `ACTIVITIES_ACCESS`. Não existe escopo por implantação ou empresa no modelo de acesso atual.

Testes: `activities.central.test.ts` (unitário) e `activities.central.integration.test.ts` (cenários 1–16, em `TEST_DATABASE_URL`). Não houve migration.

### Edição pelo detalhe da atividade

- O detalhe da atividade (`/activities/:id`) passou a ter "Editar" (nome e descrição, `PATCH /activities/:id`, exige `ACTIVITIES_UPDATE`) e "Editar planejamento" (datas, duração calculada e observações, `PATCH /activities/:id/planning`, exige `ACTIVITIES_PLAN`). Também vale para atividades independentes.
- `PATCH /activities/:id` agora registra o evento `ACTIVITY_UPDATED` com nome/descrição anteriores e novos, na mesma transação, quando a atividade pertence a uma implantação e algo mudou. Salvar sem alteração não gera evento.
- As regras anteriores continuam valendo: implantação aguardando atribuição/recebimento bloqueia a edição, e alterar datas já definidas exige justificativa.

## Segurança, autorizações e sessão (Entrega 3, 17/12/2026)

### Sessão e refresh token

- Login cria uma linha em `auth_sessions` e devolve dois cookies httpOnly, SameSite=Lax (Secure conforme `COOKIE_SECURE`): `mega_session` (access token, `JWT_ACCESS_EXPIRES_IN`, caminho `/`) e `mega_refresh` (refresh token, `JWT_REFRESH_EXPIRES_IN`, caminho `/api/v1/auth`). Nenhum token vai no corpo da resposta.
- Tokens HS256 com `typ` (`access`/`refresh`) e `sid` (sessão). Algoritmo fixado na verificação; um tipo não substitui o outro. O refresh usa `JWT_REFRESH_SECRET`, que antes era obrigatório mas não usado.
- `authMiddleware`: valida o access token, a sessão (existe, é do mesmo usuário, não foi revogada nem expirou) e o usuário/perfil ativos **no banco** a cada requisição. Logout, desativação e troca de senha cortam o acesso na hora. O perfil usado nas permissões vem do banco, nunca da claim.
- `POST /api/v1/auth/refresh`: refresh de uso único com rotação. O banco guarda só o SHA-256 do identificador atual e do anterior. Reapresentar um token já substituído revoga a sessão (`REFRESH_TOKEN_REUSED`). A única exceção é uma requisição simultânea com o token imediatamente anterior, dentro de `AUTH_REFRESH_GRACE_SECONDS`, que recebe só um novo access token. A validade da sessão é renovada a cada rotação (janela deslizante de `JWT_REFRESH_EXPIRES_IN`).
- `POST /api/v1/auth/logout`: revoga a sessão (identificada pelo refresh, mesmo expirado, ou pelo access) e limpa os cookies.
- Códigos 401: `AUTH_TOKEN_MISSING`/`AUTH_TOKEN_EXPIRED`/`AUTH_TOKEN_INVALID` (o frontend tenta renovar uma vez) e `AUTH_SESSION_REVOKED`, `USER_INACTIVE`, `REFRESH_TOKEN_*` (encerram a sessão).
- Desativar usuário revoga todas as sessões dele. Trocar a senha revoga as demais (mantém a de quem trocou a própria).
- Migration `20261217180000_auth_sessions`: só cria a tabela. Aplicada em `mega_test` e `mega_demo`; **pendente em `mega`** (`npx prisma migrate deploy` com `DATABASE_URL` do ambiente, depois de backup). Sem ela, o login falha. Sessões emitidas antes da mudança (tokens sem `sid`) deixam de valer: cada usuário entra de novo uma vez.

### Login

- Mesma resposta (401 `INVALID_CREDENTIALS`) para e-mail inexistente e senha errada. O bcrypt roda também quando o e-mail não existe, para não revelar a conta pelo tempo de resposta.
- Conta ou perfil inativos: 403 `ACCOUNT_UNAVAILABLE`, informado só depois da senha correta.
- Rate limit: só falhas contam, por IP (`LOGIN_RATE_LIMIT_MAX_PER_IP`) e por e-mail informado, exista a conta ou não (`LOGIN_RATE_LIMIT_MAX_PER_ACCOUNT`), na janela `LOGIN_RATE_LIMIT_WINDOW_MINUTES`. Acima do limite: 429 `TOO_MANY_LOGIN_ATTEMPTS` com `Retry-After`. Login correto zera o contador do e-mail. **Limitação:** contador em memória, por processo; com várias instâncias, usar armazenamento compartilhado. Atrás de proxy, configurar `TRUST_PROXY`.

### Usuários, perfis e último administrador

- Delegação (`src/modules/authorization/administration.ts`): quem gerencia usuários/perfis não concede, direta ou indiretamente, permissão que não possui (403 `PERMISSION_DELEGATION_FORBIDDEN`) e não altera usuário ou perfil com permissões além das suas. A matriz de permissões não mudou.
- Ninguém altera o próprio perfil ou status (403 `USER_SELF_ADMIN_CHANGE_FORBIDDEN`). Enviar o valor atual não conta como alteração.
- Payloads de usuários e perfis são estritos: campos desconhecidos (ex.: `passwordHash`) são recusados. Códigos de permissão precisam existir no catálogo.
- Administrador ativo = usuário ativo com perfil ativo que tenha `USERS_ACCESS` e `ACCESS_PROFILES_ACCESS`. Mudanças de perfil/status de usuário e de permissões/status de perfil rodam em transação com `pg_advisory_xact_lock` e recontam os administradores antes do commit (409 `LAST_ADMINISTRATOR`). Alterações simultâneas são serializadas.
- Não existe exclusão de usuário ou perfil pela API; desativar é a exclusão lógica.

### HTTP

- Helmet: CSP restritiva (a API só devolve JSON e arquivos baixados via fetch), CORP `same-site`, `nosniff`, `Referrer-Policy: no-referrer`, HSTS só em produção, sem `X-Powered-By`.
- CORS por `CORS_ORIGINS` (origens exatas, sem wildcard, com credenciais). As origens fixas anteriores (incluindo um IP da rede local) foram removidas. Para acessar pela rede local, incluir a origem na variável.
- CSRF: os cookies são SameSite=Lax. Como defesa adicional, POST/PUT/PATCH/DELETE com Origin (ou Referer) fora de `CORS_ORIGINS` recebem 403 `ORIGIN_NOT_ALLOWED`. Requisições com `Authorization: Bearer` e sem cookie não são verificadas, porque não são enviadas automaticamente pelo navegador.
- Erros: 404 JSON para rotas inexistentes; Prisma P2025→404, P2002→409, P2003→409, P2007/P2023→400, sem expor tabela ou consulta; corpo acima de 4 MB→413. O log de erro inesperado não inclui corpo, cabeçalhos ou cookies, e em produção omite a pilha.
- Uploads: o conteúdo de documentos já era validado pela assinatura (`file-signature.ts`). A importação de chamados em CSV passa a exigir texto UTF-8 válido, além da extensão.

### Usuários inativos e atribuições

- Atribuir executor/supervisor de atividade exige usuário e perfil ativos, e a lista de usuários atribuíveis segue a mesma regra. Implantação (responsável) e chamado (responsável) já exigiam. O chamado passa a exigir também perfil ativo e permite manter o responsável antigo que ficou inativo, sem aceitar atribuição nova a inativo. Atribuições históricas não são removidas.

### Lacunas conhecidas

- Não há isolamento por empresa: quem tem a permissão de um módulo vê todos os registros dele. Depende da decisão sobre o modelo de acesso (ver BUSINESS-RULES).
- O rate limit é em memória (ver acima).

Testes: `src/shared/security/security.test.ts` (unitário) e `src/modules/auth/security.integration.test.ts` (ponta a ponta em `TEST_DATABASE_URL`).

## Ciclo de vida da implantação (Entrega 4, 18/12/2026)

### Regra central

`src/modules/implementations/implementation-lifecycle.ts` decide o que cada estado permite. Todos os services de implantação, etapas, atividades, importação de cronograma, documentos e a Central de Atividades consultam essa tabela. As verificações espalhadas anteriores (`assertOperationalPlanningAllowed`, checagens locais de `WAITING_*`, `CANCELLED` e `COMPLETED`) foram substituídas por ela.

| Operação | Aguardando atribuição/recebimento | Em andamento | Concluída / Cancelada |
|---|---|---|---|
| Editar dados, responsável, revisar previsão | permitido | permitido | bloqueado (`IMPLEMENTATION_CLOSED`) |
| Planejamento (etapas, atividades, atribuições, dependências, vínculo, importação) | `IMPLEMENTATION_RECEIPT_REQUIRED` | permitido | bloqueado |
| Iniciar/concluir atividades | `IMPLEMENTATION_RECEIPT_REQUIRED` | permitido | bloqueado |
| Anexar/reclassificar documento | permitido | permitido | **permitido** (provisório, Q9/Q10) |
| Remover documento | permitido | permitido | bloqueado (provisório, Q9/Q10) |
| Cancelar | permitido | permitido | concluída: bloqueado; cancelada: `IMPLEMENTATION_ALREADY_CANCELLED` |
| Concluir | `IMPLEMENTATION_RECEIPT_REQUIRED` | se não houver atividade pendente | `IMPLEMENTATION_ALREADY_COMPLETED` / bloqueado |

Consulta, histórico e download continuam disponíveis em todos os estados. Não há reabertura.

As operações que dependem do estado leem o status com `SELECT ... FOR UPDATE` na linha da implantação (`lockImplementationStatus`). Conclusão, cancelamento e as mutações de planejamento e execução ficam serializadas: nada é criado ou iniciado numa implantação que está sendo encerrada.

### Endpoints

- `POST /api/v1/implementations/:id/complete`: exige a permissão nova `IMPLEMENTATIONS_COMPLETE`. Corpo vazio; campos como `completedAt` são recusados (422), porque a data é a do servidor. Exige implantação em andamento e nenhuma atividade pendente (409 `IMPLEMENTATION_HAS_PENDING_ACTIVITIES`, com até 20 atividades em `details`). Encerra as etapas abertas (status `COMPLETED` e `completedAt`) e registra `STAGE_COMPLETED` e `IMPLEMENTATION_COMPLETED` (status anterior/novo, `completedAt`), tudo na mesma transação.
- `POST /api/v1/implementations/:id/cancel`: `{ reason? }` opcional (até 2000 caracteres), gravado em `ImplementationEvent.reason`. Implantação concluída não pode ser cancelada.
- `PATCH /api/v1/implementations/:id`: agora parcial. Campo omitido é preservado; `null` ou texto vazio limpam o campo. Antes, omitir `description` apagava a descrição. Campos desconhecidos são recusados. Registra `IMPLEMENTATION_UPDATED` com os valores anteriores e novos só dos campos alterados; salvar sem alteração não gera evento.
- `GET /api/v1/implementations/:id` inclui `lifecycle`: `terminal`, `totalActivities`, `pendingActivities` e `operations` (permitido, motivo e código por operação). Cada etapa inclui `activityProgress` (total e concluídas). O frontend usa esses dados para não oferecer ações que seriam recusadas.
- `GET /api/v1/implementations/dashboard`: `counts.cancelled` acrescentado (aditivo).

### Etapas

- Quando a primeira atividade de uma etapa é iniciada (ou concluída diretamente), a etapa passa a `IN_PROGRESS` com `startedAt` e evento `STAGE_STARTED`.
- A etapa **não** é concluída automaticamente quando todas as atividades terminam, porque essa regra não foi definida. O progresso fica exposto em `activityProgress`. A etapa só é encerrada junto com a conclusão da implantação.

### Documentos e arquivos

- Remover documento de implantação é **exclusão lógica**: o registro e o arquivo são preservados para o histórico (antes o arquivo físico era apagado). A remoção física depende de uma política de retenção (Q10).
- `src/shared/storage/file-references.ts`: toda remoção física (documentos de provedor/empresa/unidade, exclusão de provedor, limpeza de arquivo órfão) só ocorre se nenhum registro, inclusive os logicamente excluídos, referenciar o mesmo `storage_key`, que não é único no banco.

### Migration

`20261218090000_implementation_complete_permission` cria a permissão `IMPLEMENTATIONS_COMPLETE` e a concede somente aos perfis que já tinham todas as outras permissões do catálogo (na prática, ADMINISTRADOR). Sem isso, pela regra de delegação da Entrega 3, ninguém poderia concedê-la. Não altera tabelas. Aplicada em `mega_test` e `mega_demo`; **pendente em `mega`**, junto com `20261217180000_auth_sessions` (`npx prisma migrate deploy`, depois de backup).

Testes: `implementation-lifecycle.test.ts` (unitário) e `implementation-lifecycle.integration.test.ts` (`TEST_DATABASE_URL`).

## Notificações, automações e indicadores (Entrega 5, 18/12/2026)

### Estrutura

Sem migration: o modelo `Notification` já tem destinatário, tipo, título, mensagem, `entityType`/`entityId`, `createdAt` e `readAt` (lida = `readAt` preenchido). `entityType` usa só `IMPLEMENTATION`, `ACTIVITY` e `TICKET`, e o frontend navega para `/implementations/:id`, `/activities/:id` ou `/tickets/:id`. Tipos antigos ou desconhecidos continuam listados, sem link.

- `notification-dispatcher.ts`: único ponto de criação de notificações de evento. Grava **na mesma transação** da operação e do histórico: operação recusada não notifica, e falha na notificação desfaz a operação. Por isso não é preciso outbox. Para cada destinatário: não notifica o autor da ação, não notifica usuário ou perfil inativo nem quem não tem a permissão do módulo da entidade (`IMPLEMENTATIONS_ACCESS`, `ACTIVITIES_ACCESS` ou `OCCURRENCES_ACCESS`), e remove repetidos (usuário + tipo + entidade) no mesmo evento.
- `notification-messages.ts`: catálogo de tipos e textos (UTF-8).
- `notification-text.ts`: reparo de mojibake **na leitura** de notificações antigas, sem regravar nada. Não foram encontrados textos corrompidos no código, nem em `mega`, `mega_demo` ou `mega_test`; o reparo protege outros ambientes.
- Duplicidade: operações repetidas já são recusadas ou não fazem nada (Entregas 2 a 4), então não geram notificação de novo.

### Eventos e destinatários

| Evento | Tipo | Destinatários (sempre exceto o autor) |
|---|---|---|
| Responsável atribuído | IMPLEMENTATION_ASSIGNED | novo responsável |
| Reatribuição | IMPLEMENTATION_ASSIGNED + IMPLEMENTATION_UNASSIGNED | novo e anterior |
| Recebimento confirmado | IMPLEMENTATION_RECEIVED | quem atribuiu o responsável |
| Previsão revisada | IMPLEMENTATION_FORECAST_UPDATED | responsável e quem o atribuiu |
| Cancelamento / conclusão | IMPLEMENTATION_CANCELLED / _COMPLETED | envolvidos: responsável, quem o atribuiu, executores e supervisores das atividades |
| Executor/supervisor atribuído (manual ou importação) | ACTIVITY_ASSIGNED | o atribuído (`entityType` ACTIVITY nos dois fluxos) |
| Atribuição removida | ACTIVITY_UNASSIGNED | o removido |
| Atividade iniciada | ACTIVITY_STARTED | supervisores |
| Atividade concluída | ACTIVITY_COMPLETED | executores e supervisores |
| Dependência com predecessora pendente | ACTIVITY_BLOCKED | executores da sucessora |
| Última predecessora concluída | ACTIVITY_UNBLOCKED | executores da sucessora |
| Chamado criado com responsável / responsável trocado | TICKET_ASSIGNED (+ TICKET_UNASSIGNED) | novo (e anterior) |
| Status do chamado alterado | TICKET_STATUS_CHANGED | responsável e quem abriu |

Não notificam: importação de chamados em lote, para não gerar avisos de chamados históricos. Comentários de chamado não existem.

### API

- `GET /api/v1/notifications?page&pageSize&status=all|unread|read`: paginada no backend, com ordem estável. Devolve `{ items, page, pageSize, total, totalPages, unreadCount }`; cada item tem `read` e `readAt`. O limite fixo de 100 foi removido. **Mudança de contrato**: antes devolvia uma lista simples.
- `GET /unread-count`, `PATCH /:id/read`, `PATCH /read-all` (devolve `{ updated }`). Tudo restrito ao destinatário: uma notificação de outro usuário dá 404.

### Atualização do contador (frontend)

Polling com TanStack Query, sem WebSocket: uma única consulta compartilhada (`["notifications", "unread-count"]`), a cada 60 s **só com a aba visível**, e de novo ao voltar para a aba. Além disso, toda escrita bem-sucedida na API dispara uma revalidação agrupada (400 ms) de `["notifications"]`, via `notifyDataChanged` em `api-client`. A página de notificações guarda filtro e página na URL.

### Worker de notificações automáticas

- `npm run worker:notifications -- --once` executa uma vez; sem `--once`, executa a cada `NOTIFICATION_WORKER_INTERVAL_MINUTES` (padrão 60). Não é iniciado pela API nem por `npm run dev`. Usa `DATABASE_URL` e mostra o banco no início, sem a senha.
- Duas instâncias não processam juntas: advisory lock de sessão (`pg_try_advisory_lock`); a segunda registra e sai.
- Regras: ACTIVITY_DUE_SOON, ACTIVITY_OVERDUE, IMPLEMENTATION_OVERDUE, RECEIPT_PENDING. **Todas desligadas por padrão**; cada uma liga só com os parâmetros de `.env.example` preenchidos.
- Deduplicação: cada aviso tem a data em que a condição começou (vencimento, prazo, atribuição). Não se repete para o mesmo usuário e entidade enquanto for a mesma condição; `*_REPEAT_DAYS` permite repetir. Rodar de novo não duplica.
- Só considera trabalho operacional: atividade não concluída e independente ou de implantação em andamento; implantação cancelada ou concluída nunca gera aviso. Usuários inativos são filtrados. "Hoje" é calculado em America/Sao_Paulo.
- A falha de uma regra é registrada no log e não impede as demais. O resultado de cada execução (criadas, candidatos, desligadas, erro) vai para o log.

### Indicadores (`GET /api/v1/implementations/dashboard`)

- `counts.total` = soma de aguardando atribuição + aguardando recebimento + em andamento (`active`) + concluídas + canceladas, sempre com os filtros do painel aplicados.
- `overdue`/`onTime`: só implantações em andamento, pela previsão operacional atual, no fuso de São Paulo. Concluídas e canceladas nunca contam como atrasadas.
- `activities` (só para quem tem `ACTIVITIES_ACCESS`; caso contrário `null`): atividades das implantações selecionadas, agregadas com `count` no banco. `total`, `notStarted`, `inProgress` e `completed` contam todas. `overdue` (vencimento planejado antes de hoje), `blocked` (predecessora pendente) e `withoutExecutor` (sem executor atribuído) contam só atividades não concluídas de implantações **em andamento**.
- Não há indicador de risco (critério não definido).

Testes: `notifications.test.ts` (unitário) e `notifications.integration.test.ts` (`TEST_DATABASE_URL`); no frontend, `features/notifications/notification-links.test.ts`.

## Diário de Obra (26/12/2026)

Detalhes em `docs/DAILY-REPORTS-MODULE.md`. Resumo técnico:

- Módulo `src/modules/daily-reports/` (routes → controller → service; regras puras em `daily-reports.rules.ts`; PDF em `daily-reports.pdf.ts`).
- Migration `20261226100000_daily_reports` (só criação; aplicada em `mega_test`/`mega_demo`, **pendente em `mega`**).
- Nova dependência: `pdfkit` (geração de PDF no servidor; antes não havia infraestrutura de PDF no projeto).
- Nova operação `DAILY_REPORT` no ciclo de vida da implantação, exposta em `lifecycle.operations` (aditivo).
- Novo tipo de entidade de notificação `DAILY_REPORT` (frontend navega para `/daily-reports/:id`).
- Fotos usam `fileStorage` no contexto `evidences` e entram na contagem de `file-references.ts`.
- Concorrência: numeração com lock da implantação; salvamento com `version` (409 `DAILY_REPORT_VERSION_CONFLICT`); ordem de locks implantação → diário.
- Aviso conhecido: `DeprecationWarning` do `pg` ("client.query() when the client is already executing") aparece também nos testes de integração preexistentes (notificações); não é específico do módulo.

## Dashboard, Mapa Operacional e Relatórios (27/12/2026)

Detalhes em `docs/DASHBOARD-MAP-REPORTS.md`. Resumo técnico:

- Novos módulos somente leitura: `src/modules/analytics/` (recorte comum), `src/modules/dashboard/` e `src/modules/reports/` (29 relatórios, PDF via pdfkit e Excel via `@e965/xlsx`, as dependências já existentes).
- Sem migration e sem tabela nova. Permissões `DASHBOARD_ACCESS` e `REPORTS_ACCESS` já existiam no catálogo.
- Rotas: `GET /api/v1/dashboard`, `/dashboard/filter-options`, `/reports`, `/reports/filter-options`, `/reports/:key`, `/reports/:key/export.pdf`, `/reports/:key/export.xlsx`.
- Frontend: Google Maps substituído por MapLibre GL JS + OpenFreeMap (`NEXT_PUBLIC_MAP_STYLE_URL` troca o provedor); removidos `@googlemaps/js-api-loader`, `leaflet`, `react-leaflet`, `@types/leaflet`.

## Central de Ajuda e consulta de CNPJ (28/12/2026)

Detalhes em `docs/HELP-CENTER-AND-CNPJ.md`. Resumo técnico:

- Módulo `src/modules/help/` e migration `20261228100000_help_center` (só criação; `mega_test`/`mega_demo`, **pendente em `mega`**). Permissão `HELP_MANAGE`. Contexto de arquivos `help`.
- Conteúdo inicial: `npm run seed:help -- --target demo|default [--refresh-images]` (idempotente).
- Módulo `src/modules/cnpj-lookup/` (BrasilAPI + reserva CNPJá) e `src/shared/documents/cnpj.ts` (CNPJ numérico e alfanumérico). Rota `GET /api/v1/companies/cnpj-lookup/:cnpj`.
- Novas variáveis opcionais: `CNPJ_LOOKUP_PROVIDERS`, `CNPJ_LOOKUP_TIMEOUT_MS`, `CNPJ_LOOKUP_CACHE_TTL_MS`, `CNPJ_LOOKUP_PER_USER_LIMIT`, `CNPJ_LOOKUP_USER_AGENT`, `CNPJ_BRASILAPI_URL`, `CNPJ_CNPJA_URL`.

## Login e recuperação de senha (28/12/2026)

Detalhes em `docs/AUTH-LOGIN-AND-PASSWORD-RESET.md`. Resumo: serviço de e-mail
`src/shared/email` (Nodemailer/SMTP; caixa local `.eml` fora de produção);
`password-reset.service.ts` no módulo de autenticação; migration
`20261228120000_password_reset` (pendente em `mega`); "Manter conectado" via
claim `pst` do refresh token; novas variáveis `SMTP_*`, `MAIL_FROM`, `APP_URL`,
`PASSWORD_RESET_*`.

## Adequação técnica — Entrega 1: segurança, dependências e banco (27/12/2026)

### Dependências

- Backend: `zod` 4.6.7, `express` 5.3.0 (leva `body-parser` 2.4.0), `@prisma/client`/`@prisma/adapter-pg`/`prisma` 7.10.1, `nodemailer` 11.4.1 (versão principal nova).
- Nodemailer 7 → 11, mudanças incompatíveis e impacto no MEGA: v8 renomeia o erro `NoAuth` para `ENOAUTH` (não usado); v9 valida TLS ao buscar conteúdo remoto (a logo é arquivo local); v10 exige Node ≥ 20 e não traz tipos próprios (mantido `@types/nodemailer`); v11 recusa endereços malformados com `EENVELOPE` (destinatários já validados pelo Zod; o remetente padrão `MEGA <no-reply@localhost>` continua aceito). Caminho SMTP validado contra um servidor SMTP local; caixa local validada pelos testes de recuperação de senha.
- Restam 4 alertas altos no `npm audit` do backend, todos dentro do CLI `prisma` (devDependency): `effect` (ReDoS na leitura de configuração) e `mysql2` (só afeta MySQL). A correção existe apenas no Prisma 8 (versão principal), fora desta entrega.

### Segredos JWT

- Em produção a API não sobe se `JWT_ACCESS_SECRET`/`JWT_REFRESH_SECRET` tiverem menos de 32 caracteres, forem iguais ou usarem o valor de exemplo. Fora de produção, só aviso. A mensagem nunca inclui o valor. Gerar com `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`.

### Trilha de auditoria (`audit_logs`)

- Módulo `src/modules/audit`. `recordAudit(tx, actor, entradas)` grava na **mesma transação** da alteração: se o registro falhar, a alteração é desfeita, e uma operação recusada não grava nada.
- Ações registradas: usuários (`USER_CREATED`, `USER_DATA_UPDATED`, `USER_PROFILE_CHANGED`, `USER_STATUS_CHANGED`, `USER_PASSWORD_CHANGED`, `USER_PASSWORD_RESET`), perfis (`ACCESS_PROFILE_CREATED`, `ACCESS_PROFILE_UPDATED`, `ACCESS_PROFILE_PERMISSIONS_CHANGED` com permissões adicionadas/removidas, `ACCESS_PROFILE_STATUS_CHANGED`) e cadastros (`COMPANY_*`, `UNIT_*`, `PROVIDER_*`, `UNIT_CONNECTIVITY_*`: criação, alteração e exclusão/inativação).
- `changes` guarda só os campos alterados (`{campo: {from, to}}`), a partir de uma lista de permissão por entidade (`audit.views.ts`); senhas, hashes e tokens são descartados mesmo se listados. Troca de senha registra só que ocorreu e por quem.
- Autor (`actor_user_id`) e IP (`req.ip`, respeitando `TRUST_PROXY`). Contatos de empresa/fornecedor ainda não são auditados.
- Somente inserção: um gatilho no banco recusa UPDATE/DELETE, exceto anular o autor quando o usuário é removido (FK `ON DELETE SET NULL`).
- Consulta: `GET /api/v1/audit-logs` (permissão `AUDIT_LOGS_ACCESS`), filtros `entityType`, `entityId`, `actorUserId`, `action`, `from`, `to`; paginação `page`/`pageSize` (máx. 100) no formato `{items, page, pageSize, total, totalPages}`. Ainda sem tela no frontend.

### Permissões sem perfil no banco principal

- As migrations antigas concediam permissões novas só a perfis com **todas** as demais. No banco principal nenhum perfil cumpria isso: 14 permissões (8 das migrations pendentes e 6 já existentes, criadas pela sincronização do seed) não estavam em perfil algum e, pela regra de delegação, não poderiam ser concedidas pela tela. Entre elas, `IMPLEMENTATIONS_RECEIVE`, exigida para alguém ser responsável por implantação.
- Migration `20261229100000_profile_permission_grants` (somente inserção, idempotente). ADMINISTRADOR recebe todas. ENGENHEIRO recebe concluir implantação, ver/preencher diário, planejar atividades, designar responsável, documentos e confirmar recebimento. EXECUTOR recebe ver/preencher diário e confirmar recebimento. Aprovar/retificar diário, ajustar evolução, configurar diário, Central de Ajuda, receber em nome de outro, excluir chamado e auditoria ficam só com o ADMINISTRADOR, que pode delegar. A matriz do seed (`prisma/seed/access-catalog.ts`) foi alinhada.

### Migrations da entrega

- `20261229090000_admin_audit_logs`: tabela, índices, gatilho e permissão `AUDIT_LOGS_ACCESS`.
- `20261229100000_profile_permission_grants`: concessões acima.
- Aplicadas em `mega_test` e `mega_demo`. **Pendentes em `mega`**, junto com as 6 anteriores: ver `docs/MIGRATIONS-MEGA-RUNBOOK.md` (ensaio e roteiro de aplicação).

## Preparação do piloto — Etapa B: correções e funcionalidades (28/12/2026)

### Estratégia de datas
Fonte única em `src/shared/dates/business-date.ts`: instantes em UTC (ISO com
"Z"); datas de calendário (colunas DATE) como meia-noite UTC e "AAAA-MM-DD";
"hoje", atrasos, meses e recortes de período no fuso `America/Sao_Paulo`. As
funções antigas (`operationalToday`, `operationalTodayIso`, helpers dos
relatórios) delegam a ela, sem mudar os contratos. A auditoria passou a tratar
`from`/`to` em "AAAA-MM-DD" como o dia inteiro em Brasília (antes, "até"
excluía o próprio dia). Os nomes de arquivos exportados usam o dia de Brasília.
O frontend já exibia datas DATE sem conversão de fuso e instantes no fuso do
navegador. Causa das duas falhas antigas: os testes calculavam o dia em UTC.
`src/test/fixed-clock.ts` (`MEGA_TEST_NOW`) fixa o relógio e
`npm run test:clock` roda os testes sensíveis a data às 23h30, 00h30 e 12h de
Brasília.

### Processo da API
- `GET /api/v1/health` (vivacidade) e `GET /api/v1/health/ready` (banco,
  armazenamento e encerramento; 503 quando não pronta). Sem dados sensíveis.
- Encerramento gracioso (`src/shared/lifecycle`): SIGTERM/SIGINT → prontidão
  503, para de aceitar conexões, até 10 s para as requisições em andamento,
  libera o Prisma e sai. Exceção não capturada encerra com código 1 para o
  gerenciador reiniciar. `keepAliveTimeout` 65 s para ficar atrás de proxy.
- Logs estruturados (`src/shared/logging/logger.ts`): JSON por linha em
  produção ou com `LOG_FORMAT=json`; sem corpos, cookies ou tokens.

### Workers
`src/workers/worker-runtime.ts`: laço comum (sem sobreposição de execuções,
falha de uma execução não derruba o worker, encerramento gracioso de até 30 s).
`src/workers/notifications.worker.ts` é compilado pelo build:
`npm run start:worker:notifications` (produção) e `npm run worker:notifications`
(desenvolvimento). O worker de monitoramento usará o mesmo runtime e a mesma
trava (advisory lock) quando o ICMP for confirmado no servidor.

### Monitoramento da conectividade
`monitoringEnabled` aceito na criação e edição (`UNITS_ACCESS`). Regra em
`unit-connectivities.rules.ts`: habilitar exige IP válido (`net.isIP`, público
ou WAN); `monitoringTargetIp` será o alvo do worker (nunca um nome de host ou
texto livre).

### Funções profissionais
Tabela `professional_functions` (nome + `name_key` único sem acento/caixa,
descrição, ativa) e `users.professional_function_id` (opcional, `ON DELETE
RESTRICT`). Rotas `/api/v1/professional-functions` (GET/POST/PATCH/DELETE)
com `USERS_ACCESS`. Nenhuma regra de autorização lê a função. Auditoria:
`PROFESSIONAL_FUNCTION_*` e `USER_PROFESSIONAL_FUNCTION_CHANGED`. Exposta nos
usuários, nos executores/supervisor das atividades, nos seletores de
atribuição e de responsável e nas sugestões de mão de obra do diário.

### Auditoria (tela)
`/settings/audit-logs` (frontend), com `AUDIT_LOGS_ACCESS`: filtros em drawer
(módulo, ação, quem realizou, período), paginação da API e detalhe com
"antes → depois". A auditoria de contatos de empresas e fornecedores continua
pendente (não necessária ao piloto).

### Outras correções
- Lista de usuários com ordem determinística (empates de `createdAt` faziam o
  usuário editado mudar de página).
- Lint do frontend sem erros: lista de empresas em TanStack Query, sessão
  inicial sem `setState` síncrono em efeito, variável `module` renomeada.

### Dependências: alertas restantes
`npm audit` aponta 4 altos, todos dentro do `prisma` CLI (`mysql2` e `effect`),
presentes na árvore de produção só porque `@prisma/client` declara o CLI como
dependência opcional. `mysql2` só afeta conexões MySQL (a MEGA usa PostgreSQL
via `pg`) e `effect` só processa o `prisma.config.ts` local quando o CLI roda.
Nenhum é alcançável por requisição. Decisão: manter Prisma 7.10.1; o Prisma 8
(major) fica no backlog com testes de compatibilidade.

### Testes E2E
Projeto `mega-frontend-e2e` (Playwright 1.66): navegador real contra frontend e
API em execução, banco `mega_demo` ou homologação (`E2E_TARGET` recusa outros
alvos). Contas e senhas só por variáveis de ambiente.

## Preparação do piloto — Etapa C: validação funcional (28/12/2026)

Validação ponta a ponta pela interface, com persistência conferida pela API,
em banco descartável `mega_e2e` (cópia do `mega_demo`, removido ao final;
`npm run db:e2e -- create|serve|drop --confirm mega_e2e`). Os perfis
ADMINISTRADOR (49), ENGENHEIRO (41) e EXECUTOR (17) da cópia foram alinhados à
composição que o `mega` terá após as migrations (o `mega` foi só lido).
Suíte `mega-frontend-e2e`: 63 testes (desktop e celular). Detalhes no README.

Correções desta etapa:
- Unidade sem endereço não era criada (422 sem mensagem útil): a tela envia
  `areaType: null` quando a zona não é escolhida e a validação não aceitava
  nulo. `units.schemas.ts` trata nulo como "não informado" (padrão do banco).
- `MegaLoader` renderizava `<main>`: dentro de páginas (estado de carregamento)
  criava dois landmarks `main`. Passou a `<div role="status">`.
- Campo de senha com botão "mostrar": o nome acessível incluía "Mostrar senha";
  agora usa só o rótulo (`aria-labelledby`).
- Lista de usuários com desempate estável (Etapa B) confirmada pelo E2E.

## Preparação do piloto — Etapa D: fechamento de pendências (28/12/2026)

- **Gestão de acessos:** `ACCESS_MANAGEMENT_PERMISSIONS` (usuários, perfis,
  auditoria) é um pacote indivisível (`assertAccessManagementBundle`, 422
  `ACCESS_MANAGEMENT_BUNDLE`) somado à delegação. Migration de dados
  `20261229140000_access_management_admin_only` retira o pacote de perfis que
  não sejam o ADMINISTRADOR (com trava contra ficar sem administrador). Na tela
  de perfis as três permissões são marcadas/desmarcadas juntas.
- **Catálogo = banco principal:** `BASE_PROFILES.engineer` ganhou
  `ACTIVITIES_MANAGE`, `IMPLEMENTATIONS_CANCEL`, `SETTINGS_ACCESS` e
  `TICKETS_MANAGE_REASONS` (já presentes no `mega`). Com isso um banco novo
  (homologação) tem a mesma matriz que o `mega` terá: 49/39/17.
- **Atividades:** `canCompleteActivity` aceita o executor atribuído com
  `ACTIVITIES_EXECUTE`; `activities.started_by_id`/`completed_by_id` gravados
  no início/conclusão e expostos como `startedBy`/`completedBy`.
- **Anexos de chamados:** `ticket_attachments` + `ticket-attachments.service.ts`
  reaproveitando `FileStorageService` (contexto "evidences", assinatura do
  arquivo, limite `FILE_MAX_SIZE_BYTES`, 20 por chamado), download privado
  (`private, no-store`, `nosniff`), eventos `ATTACHMENT_ADDED/REMOVED` no
  histórico, referência na proteção de remoção física. Frontend
  `TicketAttachments` com `FileUpload` e `DocumentTable` (ganhou `onEdit`
  opcional e `canDeleteRow`, compatíveis com os usos existentes).
- **Erros de validação:** `describeApiError` (mensagem com o campo),
  `applyApiFieldErrors` e `submitWithApiErrors` em `error-messages.ts`; 10
  formulários passaram a marcar o campo e a não deixar exceção escapar; 33
  telas usam a mensagem por campo.
- **Homologação:** tipo de banco `homolog` (nome `_homolog`), seeds aceitos só
  com `MEGA_ENV=homolog`; `SEED_DEMO_TARGET=homolog` (personagens inativos,
  senha aleatória); `scripts/pilot-users.ts`; modelos em `deploy/` e scripts de
  backup/restauração ensaiados. Ver `docs/HOMOLOGACAO.md`.
- **Testes de integração** passaram a rodar em banco descartável criado do zero
  (migrations + seed base) e removido ao final; `src/test/http-actors.ts`
  reúne perfis/usuários descartáveis e chamadas autenticadas.

