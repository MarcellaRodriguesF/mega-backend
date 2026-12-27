# Dashboard, Mapa Operacional e Relatórios (27/12/2026)

Três áreas entregues sobre a arquitetura existente. Nenhuma alteração de banco:
sem migration, sem tabela nova. Tudo é leitura sobre os modelos já existentes.

## Decisões (27/12/2026)

- Indicadores sem dado no banco **não são exibidos**: prioridade, prazo/SLA,
  "aguardando retorno", "críticos" e "atrasados" em chamados; "ocorrências" no
  diário. O sinal real usado no diário é "atividades suspensas ou não
  executadas", com esse nome.
- Escopo: permissão de módulo + seletor "Toda a operação / Minha visão".
  "Minha visão" é conveniência (sou responsável/atribuído), não regra de
  segurança. Começa em "Minha visão" para quem não tem `ACTIVITIES_MANAGE`,
  `IMPLEMENTATIONS_ASSIGN_RESPONSIBLE` nem `DAILY_REPORTS_APPROVE`.
- "Cliente" e "Empresa" são o mesmo cadastro (`Company`); "Obra" = implantação.
- Google Maps removido de toda a plataforma (mapa operacional e mapa do
  endereço da unidade).

## Recorte comum (`src/modules/analytics/analytics.scope.ts`)

| Entidade | Cliente | Implantação | Responsável / "Minha visão" |
|---|---|---|---|
| Implantação | `companyId` | `id` | `responsibleUserId` |
| Atividade | `companyId` ou cliente da implantação (regra da Central) | `implementationId` | atribuição (executor ou supervisor) |
| Chamado | `companyId` | **não se aplica** (sem vínculo no modelo) | `assignedToId` |
| Diário | `companyId` | `implementationId` | quem criou ou responsável da implantação |

- Datas e horas: fuso de São Paulo (UTC-3). Colunas DATE: meia-noite UTC.
- Período do Dashboard: informado ou os últimos 30 dias; comparação com o
  período anterior de mesma duração (`variation` = null sem base).
- Regras reaproveitadas, sem cópia: `resolveDeadline`/`deadlineWhere`
  (implantação), `situationWhere`/`resolveActivityDeadline` (Central de
  Atividades), `validCoordinates` (mapa), `permissionCodesOf`.

## Dashboard

`GET /api/v1/dashboard` (`DASHBOARD_ACCESS`), query `companyId`,
`implementationId`, `responsibleId`, `from`, `to`, `view=all|mine`.
`GET /api/v1/dashboard/filter-options`: clientes ativos, implantações e
usuários ativos (só id e nome).

Seções, cada uma só com a permissão do módulo (senão `null`):

- **Implantações** (`IMPLEMENTATIONS_ACCESS`): total, em andamento, atrasadas,
  concluídas, aguardando responsável/recebimento; iniciadas e concluídas no
  período (com comparação); lista de até 8 abertas ordenadas por atenção
  (atrasadas, em passagem, previsão mais próxima, sem previsão).
- **Atividades** (`ACTIVITIES_ACCESS`): não iniciadas, em andamento,
  atrasadas, vencem em 7 dias; concluídas no período; listas de até 6.
- **Chamados** (`OCCURRENCES_ACCESS`): abertos, em andamento, sem
  responsável, abertos/concluídos no período, tempo médio até concluir.
- **Diário de Obra** (`DAILY_REPORTS_ACCESS`): em análise, em aberto,
  registrados e aprovados no período, atividades suspensas/não executadas,
  obras sem diário há mais de 7 dias (só implantações em andamento que já
  usam o diário).
- **Precisa de atenção**: só sinais com contagem > 0. "Diários aguardando
  aprovação" só para quem tem `DAILY_REPORTS_APPROVE`.

Parâmetros de exibição 🟡 EM VALIDAÇÃO: janela "vence em breve" (7 dias) e
"obra sem diário recente" (7 dias), em `dashboard.service.ts`.

## Relatórios

Rotas (`REPORTS_ACCESS` + permissões do módulo de origem, todas exigidas):

| Rota | Uso |
|---|---|
| `GET /api/v1/reports` | Catálogo filtrado pelas permissões |
| `GET /api/v1/reports/filter-options` | Opções de filtro |
| `GET /api/v1/reports/:key` | Resultado com tabela paginada (`page`, `pageSize` ≤ 100) |
| `GET /api/v1/reports/:key/export.pdf` | PDF (pdfkit, identidade do PDF do Diário) |
| `GET /api/v1/reports/:key/export.xlsx` | Excel (abas Resumo e Dados; datas como datas) |

Query: filtros do recorte + `status` (validado contra as opções do relatório)
+ `columns` (relatório personalizável). Filtros que o relatório não oferece
são ignorados. Exportação limitada a 5.000 linhas (aviso no arquivo).

Estrutura única (`reports.types.ts`): indicadores, gráfico (barras ou colunas
por mês), colunas com formato e linhas. A mesma resposta alimenta a tela, o PDF
e o Excel. Status já vêm com o rótulo da interface.

29 relatórios:

- **Implantações** (`IMPLEMENTATIONS_ACCESS`): geral (personalizável:
  identificação, cliente, unidade, responsável, status, cronograma, atividades,
  evolução, pendências), por status, atrasadas, evolução mensal, desempenho por
  responsável, previsões de conclusão.
- **Atividades** (`ACTIVITIES_ACCESS`): por período, pendentes, atrasadas,
  concluídas (no prazo ou não), por responsável (executor), por implantação,
  evolução do planejamento.
- **Chamados** (`OCCURRENCES_ACCESS`): por status, por período, por
  responsável, por motivo, tempo de atendimento (histórico: primeira passagem a
  "Em andamento"), tempo de resolução (corrido).
- **Diário de Obra** (`DAILY_REPORTS_ACCESS`): por obra, por período,
  aprovados, aguardando aprovação, atividades executadas, mão de obra.
- **Unidades e clientes** (`UNITS_ACCESS`): cadastradas, por cliente,
  distribuição geográfica; implantações por unidade (`UNITS_ACCESS` +
  `IMPLEMENTATIONS_ACCESS`).

Não incluídos por falta de dado: chamados por prioridade e em atraso,
ocorrências do diário.

Os relatórios carregam as linhas filtradas em memória e paginam no servidor,
como o painel de implantações já fazia. Adequado ao volume atual. Se o volume
crescer, mover agregações para SQL relatório a relatório.

## Mapa Operacional

- **Tecnologia:** MapLibre GL JS 5 (BSD-3, gratuito), no lugar do Google Maps
  (`@googlemaps/js-api-loader` removido). Também saíram o componente Leaflet
  sem uso (`UnitsMapClient`, que apontava para Stadia) e as libs `leaflet`,
  `react-leaflet` e `@types/leaflet`.
- **Fonte de mapas padrão:** estilo "liberty" do OpenFreeMap
  (`https://tiles.openfreemap.org/styles/liberty`). Tiles vetoriais com dados
  OpenStreetMap, sem chave, sem cadastro, sem cartão, uso comercial permitido,
  "como está" (sem SLA). Atribuição OpenFreeMap / OpenMapTiles /
  OpenStreetMap exibida no controle do mapa (obrigatória).
- **Troca de provedor:** `NEXT_PUBLIC_MAP_STYLE_URL` (qualquer estilo
  MapLibre/Mapbox GL v8). Stadia e MapTiler têm plano gratuito só não comercial
  (verificado em 27/12/2026). Para produção com SLA, avaliar plano pago ou
  servidor próprio de tiles.
- **Preservado:** camadas, marcadores HTML acessíveis, agrupamento por
  distância em pixels (`clusterPoints`), contadores, legenda, lista de locais,
  sem localização, filtros, atualização, foco e enquadramento. Durante o
  movimento só reposiciona; recalcula os grupos ao fim do movimento.
- **Falha da fonte:** aviso "Mapa base indisponível". Marcadores e "Lista de
  locais" continuam funcionando.
- **Coordenadas:** reaproveitadas de `unit_addresses`, sem geocodificação. A
  correção continua no cadastro da unidade (link "Sem localização" → unidade).
- O mapa do endereço da unidade (`AddressCard` → `LocationMap`) usa o mesmo
  `createMap` (`BaseMap.tsx`). O link externo "abrir no Google Maps" foi
  mantido (é só um link, sem API).

## Testes

- `reports.rules.test.ts`: período, período anterior, fusos, variação,
  validação, meses, média/mediana/percentual, gráfico vazio, formatação.
- `analytics.integration.test.ts` (mega_test): seções por permissão, números
  por cliente sem vazamento de outro cliente, "Minha visão", período inválido,
  catálogo/acesso por módulo, colunas personalizadas, paginação, status
  inválido, atrasos e tempo de resolução conferidos, PDF e Excel.
