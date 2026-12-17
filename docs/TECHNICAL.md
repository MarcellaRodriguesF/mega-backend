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
