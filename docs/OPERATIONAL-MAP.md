# Mapa Operacional (menu lateral → Mapa operacional, rota `/map`)

Visão geográfica de unidades, implantações abertas e atividades pendentes.
Somente leitura: nenhuma regra de negócio, permissão ou dado é alterado.

## Endpoint

`GET /api/v1/operational-map`

- Autenticação obrigatória; rota exige `UNITS_ACCESS` (mesma permissão que exibe o item no menu).
- Camada de implantações só é preenchida com `IMPLEMENTATIONS_ACCESS`; camada de
  atividades só com `ACTIVITIES_ACCESS`. Sem a permissão, a camada volta vazia,
  `layers.<camada>` é `false` e as contagens correspondentes das unidades são `null`.
- Parâmetros (todos opcionais e combináveis; inválidos retornam 422):

| Parâmetro | Valores | Aplica a |
| --- | --- | --- |
| `companyId` | UUID | todas as camadas |
| `unitId` | UUID | todas (atividades pela unidade de localização) |
| `implementationSituation` | `WAITING_ASSIGNMENT`, `WAITING_RECEIPT`, `IN_PROGRESS`, `OVERDUE` | implantações; atividades só dessas implantações |
| `responsibleId` | UUID | implantações; atividades só dessas implantações |
| `activityStatus` | `NOT_STARTED`, `IN_PROGRESS` | atividades; implantações só as que têm atividade correspondente |
| `activitySituation` | `OVERDUE`, `TODAY`, `UPCOMING`, `BLOCKED` | idem |
| `executorId` | UUID | idem |

Com qualquer filtro de registro ativo, a camada de unidades mostra apenas as
unidades onde há algum registro filtrado.

Resposta: `units`, `implementations`, `activities` (campos mínimos do mapa),
`options` (clientes, unidades, responsáveis e executores para os filtros),
`layers`, `truncated` (teto de 2000 registros por camada) e `referenceDate`.

## O que aparece

- **Unidades**: todas com latitude/longitude válidas no endereço.
- **Implantações**: status fora de `COMPLETED`/`CANCELLED` (`TERMINAL_STATUSES`).
- **Atividades**: não concluídas e sem implantação encerrada (atividade pendente
  de implantação concluída/cancelada não aparece; a Central a classifica como
  "Implantação encerrada").

## Critério de localização (nenhuma coordenada é criada)

| Registro | Posição |
| --- | --- |
| Unidade | `UnitAddress.latitude/longitude` |
| Implantação | unidade vinculada (`Implementation.unitId`) |
| Atividade vinculada | unidade da implantação dela |
| Atividade independente | unidade vinculada diretamente (`Activity.unitId`), se houver |

Coordenada válida: números finitos, |lat| ≤ 90 e |lng| ≤ 180. Registros sem
posição vêm com `location.issue`: `NO_UNIT` (sem unidade) ou
`UNIT_WITHOUT_COORDINATES` (unidade sem coordenadas) e são listados na interface
em "Sem localização", nunca posicionados.

## Regras reutilizadas (sem duplicação)

- Situação e executor de atividade: `buildCentralWhere`/`situationWhere`
  (Central de Atividades). Os totais conferem com `/activities` e `/activities/summary`.
- Prazo da atividade: `resolveActivityDeadline`; da implantação: `resolveDeadline`
  e `deadlineWhere("OVERDUE")` (painel de implantações).
- Implantação: "atividades pendentes" = não concluídas; "atrasadas" = situação
  `OVERDUE` da Central.

## Desempenho

Sete consultas em paralelo + dois `groupBy` para as contagens por implantação;
sem consulta por registro (sem N+1). Contagem por unidade usa `groupBy`
(implantações) e linhas mínimas (atividades). No `mega_demo`, ~40 KB e ~200 ms.

## Frontend

Página `src/app/(authenticated)/map/page.tsx`, componente `src/features/operational-map/components/OperationalMap/`: marcadores agrupados por
unidade (um ponto por local, com contadores de implantações e atividades),
agrupamento de locais próximos recalculado a cada zoom, painel de detalhes
(lateral; folha inferior em telas estreitas), lista de locais, registros sem
localização, legenda, tela cheia do módulo e filtros recolhíveis no celular.
A camada de marcadores é um `OverlayView` próprio: funciona com ou sem Map ID.

## Google Maps: configuração externa necessária

O console registra `BillingNotEnabledMapError`: o projeto do Google Cloud ao
qual a chave `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` pertence está sem faturamento.
O Google então exibe o mapa em modo restrito (escurecido, com a marca
"For development purposes only" e o aviso "Esta página não carregou o Google
Maps corretamente"). Não há correção por código. No Google Cloud Console:

1. Abrir o projeto dono da chave (APIs e serviços → Credenciais).
2. Faturamento → vincular uma conta de faturamento ativa ao projeto.
3. APIs e serviços → Biblioteca → confirmar **Maps JavaScript API** ativada.
4. Credenciais → chave → restrições:
   - Restrição de aplicativo: referenciadores HTTP, incluindo os domínios de
     produção/homologação e, para desenvolvimento, `http://localhost:3001/*`.
   - Restrição de API: Maps JavaScript API (e Geocoding API apenas se a chave
     também for usada pelo geocoding).
5. Opcional: criar um Map ID (Gerenciamento de mapas) e definir
   `NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID` para estilização em nuvem. Não é necessário
   para os marcadores do mapa operacional.

Depois de ativar o faturamento, recarregar a página: o aviso "Google Maps com
restrição" da aba deixa de aparecer. Nunca versionar a chave.

## Dados de homologação no mega_demo

Criados para validar registros sem localização (podem ser removidos):

- Unidade "[Homologação mapa] Unidade sem coordenadas"
- Implantação "[Homologação mapa] Implantação sem unidade"
- Implantação "[Homologação mapa] Implantação em unidade sem coordenadas"
- Atividade "[Homologação mapa] Atividade independente sem unidade"
