# Estado de implementação — Chamados

Atualizado em 08/12/2026. Desenvolvimento nas branches `develop`, validado em PostgreSQL descartável; migration permanece pendente no banco local de desenvolvimento.

## Implementado

- CRUD e catálogo de motivos configuráveis, vazios inicialmente.
- Cliente e provedor existentes obrigatórios; unidade existente opcional e validada pelo backend como pertencente ao cliente.
- Responsável opcional e editável; abertura automática e conclusão automática nas transições de status.
- Ciclo `OPEN → IN_PROGRESS → CLOSED`, reabertura para `OPEN`, evento imutável transacional e validação de transição.
- Histórico paginado, pesquisa, filtros combináveis, ordenação server-side por dados próprios e relacionados, e paginação.
- Indicadores total/status e distribuições por provedor/cliente/motivo, todos consultados do PostgreSQL.
- Importação CSV/XLSX com limite 5MB/500 linhas, preview, mapeamento de cabeçalhos, validação de relacionamentos, detecção de duplicidade, rejeição de fórmulas XLSX, importação all-or-nothing padrão e modo parcial explicitamente confirmado, transacional.
- Exportação CSV/XLSX sobre todo o resultado filtrado, incluindo nomes relacionados e proteção CSV contra fórmulas; modelos de importação para ambos formatos.
- UI em rotas `/tickets`, `/tickets/new`, `/tickets/:id`, menu global e ligações nas áreas de empresa/provedor.
- Autorização backend por `OCCURRENCES_ACCESS` e permissões detalhadas, com catálogo de permissões adicionado aos seeds.
- Duração corrida 24/7 calculada por diferença de timestamps até conclusão ou consulta, não persistida como coluna derivada.

## Migration e banco

Migration aditiva `20261208110000_create_tickets_module` criada e validada numa base PostgreSQL descartável limpa. `prisma migrate deploy` aplicou a cadeia completa de 21 migrations; `migrate status` ficou atualizado e o diff da base contra o Prisma ficou vazio. **A migration não foi aplicada ao banco local de desenvolvimento.**

## Validações

- `prisma validate`, typecheck e build backend passaram.
- Suite backend no banco descartável: 59 testes passaram, 0 falharam; inclui integração CRUD/relações/status/histórico/CSV/XLSX/CSV formula escaping e ordenação por relações.
- Typecheck e build backend passaram; TypeScript e lint focado do frontend passaram.
- Playwright autenticado em UI/API e banco descartáveis cobriu criação/edição/status/conclusão/reabertura/histórico, import CSV e XLSX, parcial com erro baixável, modelos CSV/XLSX, export CSV/XLSX e filtros, além de verificação que usuário sem `OCCURRENCES_ACCESS` não vê item e recebe 403 na API.
- Export CSV filtrado foi baixado e inspecionado; continha somente linha correspondente ao filtro. XLSX e CSV importados ficaram persistidos após navegação/reload.

## Decisões aprovadas

- Motivos são configuráveis, sem taxonomia inicial sem aprovação do negócio.
- Status são `OPEN`, `IN_PROGRESS`, `CLOSED`; reabertura permitida e auditada.
- Duração corrido 24/7.
- Usa-se o gate `OCCURRENCES_ACCESS` existente e granularidade nova de permissões.
- Chamado pode existir sem atividade vinculada. Integração atividade-chamado não foi adicionada por ainda constar como regra em validação na documentação de negócio.

## Pendências

- Isolamento multiempresa não pode ser aplicado sem relação User–Company; foi aprovada a permissão global atual, e o requisito multiempresa futuro requer decisão/modelo.
- Confirmar perfis de produção que devem ter cada permissão granular; permissões default seed são iniciais.
- Definir se atendimento precisa de atribuição, notas/comentários, anexos, SLA, calendário útil, prioridade/severidade ou vínculo com atividades.
- `npm audit --omit=dev` segue reportando 10 vulnerabilidades em dependências preexistentes (Prisma/tooling, body-parser, zod e outras); ExcelJS foi removido por árvore transitiva vulnerável e substituído por SheetJS sem dependências transitivas.
- Não foi feito E2E para todos os tamanhos/responsividades nem exaustiva matriz de perfis; a migration local ainda precisa de aprovação/aplicação pelo fluxo da equipe.
- A migração final foi aplicada numa segunda base descartável limpa, com 21/21 migrations, status atualizado e diff Prisma vazio. A suíte final também foi executada nessa base. Nenhuma migration foi aplicada ao banco `mega` local.
