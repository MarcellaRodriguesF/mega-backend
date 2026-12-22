# Módulo de Chamados

## Estado e arquitetura

Módulo novo seguindo Express → rotas/controllers → service → Prisma, Zod para validação, `authorizePermission` para autorização, React Query e CSS Modules no frontend. Chamados representam problemas/solicitações e podem existir sem vínculo a atividades, conforme o requisito de não exigir associação atividade-chamado. A permissão global `OCCURRENCES_ACCESS` protege o módulo; o schema atual não implementa escopo usuário–empresa.

## Modelos e relacionamentos

- `Ticket`: nome, descrição, cliente obrigatório, unidade opcional (a unidade deve pertencer ao cliente), provedor obrigatório, motivo, responsável opcional, autor/denominação do criador, status, abertura e conclusão.
- `TicketReason`: catálogo configurável, iniciado vazio, motivos inativos preservados e não selecionáveis.
- `TicketEvent`: autor, instante, evento, descrição, JSON anterior/novo e justificativa opcional. Eventos são imutáveis pela API.
- FKs para Company/Unit/Provider/TicketReason usam `RESTRICT`, usuário de criação/atribuição usa `SET NULL`; eventos acompanham retenção do chamado via cascade.

## Status e duração

Fluxo aprovado: `OPEN → IN_PROGRESS → CLOSED`, com reabertura `CLOSED → OPEN`. Transições inválidas retornam conflito. Reabertura preserva evento da conclusão anterior; `closed_at` volta a vazio para o ciclo atual. Duração é tempo corrido 24/7, calculado em segundos da abertura até conclusão ou consulta atual e formatado em dias/horas/minutos. Nenhum SLA ou calendário de expediente é inferido.

## Permissões

O gate do módulo é `OCCURRENCES_ACCESS`. Permissões operacionais: `TICKETS_CREATE`, `TICKETS_UPDATE`, `TICKETS_CHANGE_STATUS`, `TICKETS_CLOSE`, `TICKETS_REOPEN`, `TICKETS_IMPORT`, `TICKETS_EXPORT`, `TICKETS_HISTORY`, `TICKETS_MANAGE_REASONS`. Engenheiros/admin seed recebem capacidades amplas; executor recebe as operações usuais sem gestão de motivos. `TICKETS_MANAGE_REASONS` também é concedida por `SETTINGS_ACCESS` na migration. Ajustar perfis de produção conforme política real aprovada.

## Endpoints

Prefixo `/api/v1/tickets`, todos autenticados e sob `OCCURRENCES_ACCESS`:

- `GET /catalog`, `GET /catalog/companies/:companyId/units`
- `GET/POST /reasons`, `PATCH /reasons/:reasonId`
- `GET /stats`, `GET /`, `POST /`, `GET /:id`, `PATCH /:id`
- `POST /:id/updates` (registro de atualização, ver abaixo); `POST /:id/start`, `/close`, `/reopen` (mantidos, sem uso na interface); `GET /:id/events`
- `GET /export?format=csv|xlsx`
- `GET /import-template?format=csv|xlsx`
- `POST /import/preview`, `POST /import` multipart com `file`, opcional `mapping` JSON; para importação parcial explícita, `importValidRowsOnly=true`.

Paginação padrão 20, máximo 100; ordenação server-side também aceita cliente, unidade, provedor e motivo. Importação aceita no máximo 5 MB/500 linhas. Exportação aplica os filtros e ordenação da requisição para todo o resultado; CSV escapa aspas e prefixa células perigosas para neutralizar fórmulas. Não há limite artificial de 10.000 linhas na exportação.

## Importação

Cabeçalhos conhecidos são detectados automaticamente (acentos/aliases normalizados); mapeamento manual é aceito. Prévia valida relações por nomes existentes, status, datas, pertencimento unidade-cliente e possíveis duplicidades. Fórmulas XLSX não são aceitas. XLSX usa `@e965/xlsx` (SheetJS distribution sem dependências transitivas); CSV usa `csv-parse`. Upload limitado a 5 MB/500 linhas; a leitura XLSX limita a faixa carregada antes da validação do teto. Importação é transacional e, por padrão, rejeita lotes com linhas inválidas. O usuário deve marcar explicitamente “importar somente linhas válidas”; possíveis duplicidades continuam bloqueando a gravação para revisão. Não há criação automática de entidades relacionadas.

## Testes e validação

Testes unitários cobrem ciclo de status e duração; testes de integração cobrem CRUD, histórico, integridade cliente-unidade, ordenação relacional, importação CSV/XLSX e CSV injection. Suite atual: 59/59 testes passaram em banco PostgreSQL descartável com migrations. Typecheck/build backend, typecheck frontend e lint focado passaram. Usar banco descartável com migrations; o banco de desenvolvimento não deve ser alvo das suites de integração.

`npm audit --omit=dev` reporta 10 vulnerabilidades em dependências preexistentes (2 moderate, 7 high, 1 critical), incluindo Prisma/`body-parser`/`cross-spawn`/`zod`; a alternativa SheetJS adicionada ao runtime não trouxe dependências transitivas. Atualizar essas dependências globais é trabalho separado e não foi feito nesta entrega.

## Decisões já aprovadas e pendentes

Aprovados pelo solicitante: status acima; cadastro de motivos configurável sem taxonomia inicial; duração corrida 24/7; uso do controle global de permissões atual. O histórico não sofre atualização direta.

Pendente: confirmar quais perfis reais podem criar/editar/importar/exportar; isolamento por cliente/tenant caso passe a ser exigido; tamanho de exportação além do limite atual; integração de chamado com atividades; eventual SLA e calendários úteis; formatos/cabeçalhos adicionais de importação após uso real.

## Provedor pela unidade e ações de status (dezembro/2026)

- **Provedor**: com unidade, o provedor do chamado é o da conectividade
  `ACTIVE` da unidade (no máximo uma por unidade). O service resolve e valida
  na criação e nas edições que trocam unidade ou provedor:
  `providerId` diferente do da unidade → 422 `TICKET_PROVIDER_UNIT_MISMATCH`;
  unidade sem provedor (ou sem unidade) e sem `providerId` → 422
  `TICKET_PROVIDER_REQUIRED`. Edições que não mexem nesses campos preservam o
  provedor já registrado. `providerId` passou a ser opcional na criação
  quando há unidade. A importação CSV/XLSX não foi alterada.
- `GET /tickets/catalog/companies/:id/units` devolve também `provider`
  (`{ id, name } | null`) de cada unidade.
- **(Substituído pelo registro de atualizações, abaixo.)** Iniciar atendimento / Concluir chamado: botões no cabeçalho do detalhe
  (menu ⋯ só para Reabrir/Excluir). Usam as rotas existentes
  (`/start`, `/close`); o histórico já registrava `TICKET_STATUS_CHANGED` e
  `TICKET_CLOSED` com autor, data/hora e justificativa — nenhum evento novo foi
  criado. A timeline exibe "Atendimento iniciado" para Aberto → Em andamento.

## Registro de atualizações operacionais (dezembro/2026)

Substitui os botões Iniciar atendimento / Concluir chamado (e o Reabrir do
menu ⋯) por uma ação única no detalhe: **Registrar atualização**.

Transições (`tickets.rules.ts`): Aberto → Em andamento ou Concluído;
Em andamento → Concluído; Concluído → Aberto (reabrir). Aberto → Concluído
direto foi liberado a pedido do produto em 21/12/2026.

- `POST /tickets/:id/updates` com `{ status?, description?, closedAt?, requestId? }`.
  Pelo menos status ou descrição (descrição em branco não conta) → senão 422.
  `closedAt` só com `status: CLOSED`.
- **Com novo status** (diferente do atual): usa a mesma transição de
  `changeStatus` (máquina de estados, `closedAt`, trava otimista, eventos
  `TICKET_STATUS_CHANGED`/`TICKET_CLOSED`/`TICKET_REOPENED` e as notificações
  existentes ao responsável e ao criador). A descrição fica em `reason` do
  evento. Permissão por destino: Em andamento `TICKETS_CHANGE_STATUS`,
  Concluído `TICKETS_CLOSE`, Aberto (reabrir) `TICKETS_REOPEN` → 403
  `TICKET_STATUS_FORBIDDEN`; transição inválida → 409.
- **Só descrição** (ou status igual ao atual): evento `TICKET_NOTE_ADDED`
  ("Atualização operacional registrada."), texto em `reason`, status vigente em
  `newValues.status` apenas como contexto. Não altera o chamado e **não gera
  notificação**. Exige `TICKETS_UPDATE` ou `TICKETS_CHANGE_STATUS` (403
  `TICKET_UPDATE_FORBIDDEN`). Decisão de produto a confirmar: notas são aceitas
  também em chamados concluídos (nenhuma regra existente impede).
- **Transação e duplicidade**: tudo numa transação com `SELECT … FOR UPDATE`
  na linha do chamado. O frontend gera um `requestId` por abertura do
  formulário; reenvio com o mesmo `requestId` devolve 200 sem novo evento
  (inclusive em envios concorrentes). Data/hora é a do servidor.
- Sem migration: `ticket_events` já comporta múltiplos registros
  independentes. Histórico anterior intocado.
- **Timeline**: título = status registrado ("Em andamento", "Concluído",
  "Aberto (reaberto)") ou "Atualização operacional"; o texto do usuário é o
  corpo do evento; mudança de status aparece como "Status: antes → depois".
  `requestId` e `label` não são exibidos.
- Testes: 7 de integração em `tickets.integration.test.ts` (nota, só status
  com notificação, várias atualizações, vazio, transição/permissão,
  idempotência concorrente, conclusão com descrição) e schema em
  `tickets.schema.test.ts`.
