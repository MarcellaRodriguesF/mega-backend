# Implantações — rodada de UX/UI (dezembro/2026)

Resumo técnico das mudanças e das decisões de negócio pendentes.

## Backend

- `POST /api/v1/implementations` aceita `responsibleUserId` opcional. A
  atribuição roda **na mesma transação** da criação, com as mesmas regras de
  `PUT /:id/responsible` (estado, usuário ativo, elegibilidade
  `IMPLEMENTATIONS_ACCESS` + `IMPLEMENTATIONS_RECEIVE`, evento
  `RESPONSIBLE_ASSIGNED`, notificação). Se a atribuição falhar, nada é criado.
  Exige `IMPLEMENTATIONS_ASSIGN_RESPONSIBLE` do autor (403
  `IMPLEMENTATION_ASSIGN_FORBIDDEN`); nenhuma permissão nova.
- Histórico (`GET /:id/events`): ordenação `createdAt desc, id desc`. Sem o
  desempate, eventos gravados no mesmo instante (ex.: importação) podiam se
  repetir ou sumir entre páginas.
- Sem migration e sem mudança de contrato além do campo opcional acima.
- Testes: `implementations.integration.test.ts` (criação com/sem
  responsável, rollback com responsável inelegível/inexistente, paginação sem
  duplicar eventos).

## Decisões pendentes (não implementadas)

### Corrigir a data de início (item 9)

`Implementation.startedAt` recebe `now()` no **cadastro**; não há data
planejada nem efetiva de início da implantação. O início operacional é
`receivedAt` (confirmação de recebimento). Permitir "corrigir o início" hoje
reescreveria a data de cadastro e misturaria conceitos. Para implementar é
preciso decidir:

1. Criar um campo próprio (ex.: `effectiveStartedAt`) — exige migration.
2. Quem pode corrigir, se exige justificativa e se pode ser anterior ao
   cadastro ou ao recebimento.

Até lá, a revisão de previsão explica que o início não é corrigido ali.

### Editar cliente/unidade (item 10)

Na criação, cliente, unidade, endereço e provedor inicial são **copiados**
para a implantação e para cada atividade (`activityData`). Trocar a unidade
depois deixaria atividades com a unidade antiga e o "Provedor no início"
inconsistente. Falta decidir se a troca deve propagar para as atividades,
recapturar o snapshot e em quais estados é permitida.

### Status na edição (item 10)

Não há status operacional alterável diretamente: as transições existentes
(atribuição → aguardando recebimento, recebimento → em andamento, conclusão,
cancelamento) têm fluxos próprios no backend. A edição mostra cliente,
unidade e status somente leitura, com essa explicação.
