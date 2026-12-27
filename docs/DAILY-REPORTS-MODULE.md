# Diário de Obra (RDO) — módulo

Implementado em 26/12/2026 a partir do modelo "Relatório Diário de Obras 08-2026" da MEGA.
O diário registra o que **efetivamente aconteceu** em um dia de execução de uma obra
(implantação). Não é etapa da implantação e **não altera** o planejamento nem o status das atividades.

## Modelo

| Tabela | Conteúdo |
|---|---|
| `daily_reports` | Diário: número único geral, vínculos opcionais (`company_id`, `implementation_id`), obra/serviço em texto livre (`work_name`), data, status, revisão, versão (concorrência otimista), clima manhã/tarde (id + nome + praticável gravados na época), observações, autor, envio, aprovação, motivo da reprovação, exclusão lógica |
| `daily_report_labor` | Mão de obra: função, quantidade, usuário (opcional), provedor (opcional), nome livre, empresa/fornecedor livre, observações |
| `daily_report_activities` | Atividades executadas, hierárquicas (principal → subatividades, um nível), vínculo opcional com `activities` (planejada), status, orçada, realizada, unidade, evolução, ajuste manual |
| `daily_report_photos` | Fotos (contexto de storage `evidences`), vínculo com atividade ou local, legenda, data/hora, dimensões, `client_request_id` (idempotência da fila offline), exclusão lógica |
| `daily_report_revisions` | Conteúdo congelado de cada aprovação (JSON) — integridade e retificação |
| `daily_report_weather_conditions` | Condições climáticas configuráveis (4 iniciais) |

Histórico: `daily_report_events` (vale para diários sem implantação). Quando há implantação vinculada, cada evento é espelhado em `implementation_events` com `entity_type = 'DAILY_REPORT'` (aparece também no histórico da implantação).

Migrations: `20261226100000_daily_reports` (criação) e `20261227100000_daily_reports_optional_links` (vínculos opcionais: `implementation_id` anulável, `company_id` e `work_name` novos com herança dos dados da implantação, remoção do índice de um diário por dia, renumeração para a sequência geral com `UNIQUE (number)`, tabela `daily_report_events` com cópia do histórico já registrado). Na primeira: Índice parcial `daily_reports_one_per_day_idx`
(uma por obra/dia entre não excluídos), `CHECK`s de quantidade/evolução, catálogo de clima e 6 permissões
concedidas só a perfis com acesso total. Aplicada em `mega_test` e `mega_demo`. **Pendente em `mega`**:

```bash
npm run db:backup   # antes
npx prisma migrate deploy   # com DATABASE_URL do ambiente
```

## Permissões

| Código | Uso |
|---|---|
| `DAILY_REPORTS_ACCESS` | Consultar diários, fotos, histórico e gerar PDFs |
| `DAILY_REPORTS_EDIT` | Abrir, preencher, anexar fotos, enviar para análise, excluir o próprio rascunho |
| `DAILY_REPORTS_APPROVE` | Aprovar / reprovar diários em análise |
| `DAILY_REPORTS_RECTIFY` | Reabrir aprovado para retificação |
| `DAILY_REPORTS_ADJUST_PROGRESS` | Substituir a evolução calculada pelas quantidades |
| `DAILY_REPORTS_MANAGE` | Condições climáticas, remover fotos de outros, excluir rascunho de outros |

Seeds: ENGENHEIRO recebe ACCESS/EDIT/APPROVE/RECTIFY e EXECUTOR recebe ACCESS/EDIT (🟡 distribuição EM VALIDAÇÃO).

## Endpoints (`/api/v1/daily-reports`)

| Método | Caminho | Descrição |
|---|---|---|
| GET | `/` | Lista paginada com filtros (`implementationId`, `companyId`, `status`, `from`, `to`, `createdBy=MINE`, `search`) e contagem por status |
| POST | `/` | Abre diário `{ implementationId, reportDate, copyLaborFromPrevious }` |
| GET | `/:id` | Detalhe completo + `actions` (o que o usuário pode fazer) + `submitIssues` |
| PUT | `/:id/content` | Salvamento progressivo (conteúdo editável inteiro + `version`) |
| DELETE | `/:id` | Exclusão lógica de rascunho nunca enviado |
| POST | `/:id/submit`, `/:id/approve`, `/:id/reject`, `/:id/rectify` | Fluxo de aprovação (reject/rectify exigem `reason`) |
| GET | `/:id/history`, `/:id/revisions` | Histórico e revisões aprovadas |
| POST/PATCH/DELETE | `/:id/photos[/:photoId]` | Fotos (multipart `file` + metadados) |
| GET | `/:id/photos/:photoId/file` | Arquivo da foto |
| GET | `/:id/pdf` | Relatório individual |
| GET | `/export/pdf?implementationId&companyId&from&to&scope=approved\|all&title` | Consolidado (período) ou completo do cliente/implantação (sem período); exige implantação, cliente ou período |
| GET | `/catalog/implementations`, `/catalog/companies`, `/catalog/weather-conditions`, `/catalog/labor?implementationId&companyId`, `/catalog/previous-labor?implementationId&companyId`, `/catalog/planned-activities` | Catálogos a partir dos cadastros existentes |
| POST/PATCH | `/catalog/weather-conditions[/:id]` | Configuração do clima (MANAGE) |
| GET | `/activity-executions?activityId` | Execuções de uma atividade planejada (Central de Atividades) |

## Regras aplicadas

Definidas pela solicitação do módulo:
- Status: Rascunho → Em preenchimento (primeira gravação) → Em análise → Aprovado | Reprovado; Aprovado → Retificado (retificação aberta, editável) → Em análise → Aprovado (revisão + 1).
- Reprovação e retificação exigem justificativa (mín. 5 caracteres), gravada no histórico e notificada.
- Aprovado é imutável: edição, fotos e exclusão bloqueadas; o conteúdo aprovado fica em `daily_report_revisions`.
- Cliente e implantação são opcionais (decisão de 27/12/2026): o diário pode ser aberto só com a data e vinculado depois (Identificação → Editar). A implantação precisa aceitar diários; se informado, o cliente deve ser o da implantação (`DAILY_REPORT_COMPANY_MISMATCH`). Sem cliente informado, herda o da implantação. "Obra / serviço" é texto livre opcional; na abertura recebe o nome da implantação.
- Numeração única geral (decisão de 27/12/2026), sem duplicidade: `pg_advisory_xact_lock` na abertura + `UNIQUE (number)`. Número de rascunho excluído não é reaproveitado.
- Sem limite de diários por dia (decisão de 27/12/2026).
- Atividade planejada só pode ser relacionada com implantação vinculada e deve ser dessa implantação; ao trocar a implantação, o app remove os vínculos com o planejamento anterior.
- "Mesma obra" para copiar/sugerir mão de obra: implantação; sem ela, cliente; sem ambos, os diários sem vínculo do próprio usuário.
- Ordem de travas: diário, depois implantação.
- Evolução: `realizada / orçada` quando orçada > 0 (limite 100%); sem base, Finalizada = 100%, Não iniciada/Não executada = 0%, demais informadas pelo usuário. Ajuste manual sobre valor calculável exige `DAILY_REPORTS_ADJUST_PROGRESS` (o ajuste já gravado é preservado quando outro usuário salva).
- Ciclo de vida da obra: nova operação `DAILY_REPORT` em `implementation-lifecycle.ts` — bloqueada aguardando recebimento (`IMPLEMENTATION_RECEIPT_REQUIRED`) e em obra concluída/cancelada (`IMPLEMENTATION_CLOSED`). Aprovar/reprovar continuam possíveis.
- Fotos: JPEG/PNG (o app comprime para JPEG no aparelho), conteúdo verificado pela assinatura, até 200 por diário, exclusão lógica pelo autor da foto ou pela gestão. Arquivos de fotos contam em `file-references.ts` (nunca são removidos fisicamente enquanto referenciados).
- Notificações: envio → responsável geral da obra; aprovação/reprovação → autor e quem enviou; retificação → autor.
- PDF de aprovados durante uma retificação usa o conteúdo da última aprovação, nunca a correção em andamento.

🟡 EM VALIDAÇÃO (proteções mínimas implementadas, confirmar com a MEGA):
- Não abrir diário para data futura (fuso America/Sao_Paulo).
- Envio exige clima de manhã e tarde e ao menos uma atividade.
- Evolução por lançamento, não acumulada entre dias (o catálogo de atividades planejadas mostra o acumulado só como referência).
- Quem aprova pode ser o próprio autor (não há segregação obrigatória).
- Assinatura: o PDF traz os campos de assinatura (MEGA e cliente) para assinatura física; assinatura digital depende de decisão.
- Isolamento: filtros por cliente/implantação; fotos só abrem pelo caminho do próprio diário. Não existe vínculo usuário–empresa no modelo de acesso atual, então todo usuário com acesso ao módulo vê os diários.
- Notificação de envio: vai ao responsável geral da implantação; diário sem implantação não notifica ninguém no envio (aparece no card "Em análise" da listagem).

## PDF

`daily-reports.pdf.ts` (pdfkit, gerado no servidor e transmitido direto na resposta):
capa (logo, título, serviço/contrato, cliente, período, dados institucionais) → uma seção por dia
(identificação, criado/aprovado por, status, clima, mão de obra, atividades com status/quantidades/evolução,
observações, fotos agrupadas por atividade principal ou local) → página de assinaturas.
Linhas de tabela nunca são partidas entre páginas (o cabeçalho da seção é repetido), imagens usam `fit`
(sem distorção), páginas numeradas como no modelo (capa sem número).

Dados institucionais: `daily-reports.branding.ts` (padrão do relatório de referência). Sobrescrevíveis por
`PDF_COMPANY_NAME`, `PDF_COMPANY_ADDRESS`, `PDF_COMPANY_CNPJ`, `PDF_LOGO_PATH`. Logo em `assets/branding/logo-mega.png`
(copiar a pasta `assets/` junto com `dist/` no deploy).

## Frontend

- `/daily-reports`: visão geral (contadores por status, filtros, lista/tabela, abrir diário, gerar PDF, condições climáticas).
- `/daily-reports/[id]`: editor mobile first por seções (clima, mão de obra, atividades, fotos, observações, histórico), barra de ações fixa no celular.
- Aba "Diário de Obra" no detalhe da implantação; card "Execução registrada em diários" no detalhe da atividade; item no menu; notificações abrem o diário.
- Preenchimento progressivo (`useDailyReportEditor`): cada alteração vai para o IndexedDB e, após 1,5 s, para o servidor com a versão de base. Recupera rascunho ao reabrir; conflito de versão pede escolha explícita; aviso ao fechar com pendências; reenvio automático ao voltar a conexão e a cada 15 s.
- Fotos: câmera direta (`capture="environment"`) ou galeria, compressão para JPEG (1920 px) no aparelho, fila offline com identificador de envio (sem duplicar), visualização ampliada com navegação e edição de legenda.
- Interface com os componentes da plataforma (auditoria visual de 27/12/2026 contra Chamados, Implantações e Central de Atividades): FilterCards de status, FilterBar + FilterDrawer com tags removíveis, DatePicker, Select/Input/Textarea/CheckBoxInput, DataTable (ordenação no servidor, cartões no celular), Card + InfoCardGrid/InfoField, Drawers para abertura, identificação, mão de obra, atividades, seleção do planejamento, PDF e clima, IconButton (ganhou as ações `moveUp`/`moveDown`), menu "⋯" igual ao dos Chamados. Exceções justificadas: câmera/galeria usam inputs ocultos acionados por Button (o FileUpload é de arquivo único e sem captura), visualizador ampliado de fotos e indicador de salvamento (sem equivalente na plataforma).
- Limite: abrir um diário novo exige conexão (o número vem do servidor). Não há service worker: a página precisa ter sido carregada.

## Testes

- `daily-reports.rules.test.ts` (unitário, 22 casos): evolução, ajuste manual, hierarquia/numeração, ações por estado e permissão, agrupamento de fotos, datas e texto do PDF.
- `daily-reports.integration.test.ts` (`mega_test`, 23 casos): numeração geral concorrente, abertura sem vínculos e vários por dia, herança/divergência de cliente, vínculo posterior com histórico próprio espelhado, cópia de equipe por escopo, PDF por cliente, data futura, recebimento pendente, exclusão lógica, cópia de equipe, salvamento com versão, hierarquia, evolução e permissão, fotos (tipos, idempotência, remoção), envio/reprovação/aprovação/retificação com revisões, histórico e notificação, obra encerrada, PDF individual e consolidado via HTTP, permissões de rota e isolamento por obra, execução na Central de Atividades.
- Frontend: `features/daily-reports/daily-report-rules.test.ts` (`node --test`).
