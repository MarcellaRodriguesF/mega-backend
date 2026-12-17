# Estado do módulo de Implantações

Atualizado em 08/12/2026. Este documento descreve a implementação local nas branches `develop` do backend e frontend. As migrations válidas da área de Implementações foram aplicadas ao banco local após backup; alguns fluxos E2E dessa área ainda não estão cobertos.

## Entregue nesta rodada

- Cadastro comercial preservado e ampliado com previsão original de conclusão e observações comerciais.
- Documentos da implantação usam `fileStorage`, guardam metadados, permitem download/preview compatível, alteração de metadados e exclusão lógica com evento de auditoria.
- Responsável geral, reatribuição, confirmação explícita de recebimento e notificações internas de atribuição/recebimento; a exceção administrativa tem permissão própria.
- Planejamento de atividades com datas previstas, duração inclusiva em dias corridos, notas e dependências relacionais com prevenção de ciclos. A interface mostra predecessoras, sucessoras, bloqueios, responsáveis e atrasos.
- Importação CSV com pré-validação no cliente e no servidor e gravação transacional. A planilha exemplo e a interface identificam o formato como CSV.
- Previsão operacional atual independente da previsão original; revisões exigem justificativa e registram valores anterior/novo, autor e data em evento.
- Painel gerencial com contadores, lista de atenção e filtros por responsável, cliente, unidade, status, período da previsão operacional e situação do prazo. O critério de risco continua pendente de definição da MEGA.
- Notificações internas com listagem, navegação, leitura individual/em lote e contador real de não lidas.
- Cronograma conectado aos dados persistidos, com escalas dia/semana/mês, navegação temporal, linha de hoje, barras de etapa/atividade e sinalização de atraso.

- Histórico de auditoria com paginação de API e navegação na interface.
- Auditoria transacional para criação/edição/remoção/reordenação de etapas, criação de atividades, remoção de atribuições e cancelamento de implantação.
- Correções recentes: responsável e previsão atuais são exibidos com dados reais; atribuição exige usuário e perfil ativos; ações de início/conclusão na UI respeitam o papel atribuído; notificação de atividade navega à atividade; histórico e listagens/dashboard invalidam cache após mutações.
- Datas previstas do tipo `DATE` agora são formatadas sem deslocamento de dia em fusos UTC−3.

## Pendências funcionais

- Importação XLSX ainda não está implementada; atualmente somente CSV.
- Critério de “em risco” precisa ser acordado com a MEGA antes de publicar esse indicador.
- Acompanhar a implantação pela tela de detalhes é possível conforme permissões atuais, mas ainda não há uma visão comercial dedicada com experiência e permissões somente de leitura.
- O cronograma ainda não desenha conectores entre barras; as relações aparecem nos detalhes da atividade. Também não há percentual de progresso granular porque o modelo atual só fornece estados de trabalho.
- Notificações por proximidade do vencimento, atraso, bloqueio, conclusão de atividade/etapa e risco dependem de política de disparo e processamento periódico; não há agendador/worker existente configurado nesta implementação.
- O modelo atual de etapas não tem datas efetivas/status próprios; o andamento visível é derivado das atividades.
- A cobertura de testes não inclui todos os casos exigidos (em especial upload integrado, todas as permissões e indicadores). Os testes de integração precisam de banco com migrations aplicadas.
- O isolamento por empresa/usuário não está representado no modelo `User` atual. A migration `20261127113000_user_company_scope` não tem SQL nem fonte histórica disponível; definir o desenho e a política de acesso é bloqueador antes de exigir isolamento multiempresa.
- Política de mutações em implantações concluídas/canceladas, auditoria de edição geral e contrato parcial/completo de `PATCH /implementations/:id` ainda precisam ser decididos ou completados.

## Migrations e ativação

Os diretórios vazios `20261127113000_user_company_scope`, `20261127121000_activity_planning_and_status` e `20261127124500_activity_comments_and_history` foram comprovados vazios, não versionados e sem registro no `_prisma_migrations`; foram removidos como resíduos sem inventar SQL. As quatro migrations posteriores passaram em banco isolado e foram aplicadas ao banco local após backup válido em `mega-before-migrations-20261208.dump` (141.280 bytes). `prisma migrate status` informa schema atualizado e `prisma migrate diff` contra o schema atual está vazio.

## Validação local

- Backend após as correções: `npm run build`, `npm run typecheck`, `npx prisma validate` passaram; os 53 testes da suíte passaram em banco temporário migrado, incluindo os testes integrados que escrevem/limpam somente a base descartável.
- Frontend após as correções: `npx tsc --noEmit` e ESLint nos arquivos alterados passaram. O lint global continua com erros em arquivos preexistentes fora do módulo (effects com setState e variável `module`, entre outros avisos).
- `next build` após todos os ajustes passou e gerou as rotas de produção.
- Playwright autenticado verificou fluxos selecionados em frontend/API e banco descartáveis: listagem/detalhe, atribuição/recebimento, previsão, etapa/atividade, atribuição de executor, planejamento, dependência/bloqueio, documentos (upload, download/preview, exclusão lógica), notificações, dashboard e Gantt; dados selecionados persistiram após reload. Não foi concluído o fluxo autenticado de conclusão de atividade; cobertura completa de permissões e responsividade ainda pendente.
- O banco local foi sincronizado com as 20 migrations válidas. A suite E2E não foi apontada ao banco real.
- Após correção de timezone: frontend typecheck, lint focado e build de produção passaram; a reprodução em fuso `America/Sao_Paulo` preservou 20/01/2027.

## Atualização 17/12/2026 (Entrega 1)

- A listagem mostra o responsável geral, a previsão original e a atual, a data de recebimento e a situação do prazo, com filtros por responsável e por prazo. Os textos fixos "Não informada" e "Não informado" foram removidos. A expansão das linhas usa as atividades da própria listagem (sem N+1) e mostra o prazo planejado de cada atividade.
- As notificações de atribuição de atividade deixaram de gravar texto corrompido (mojibake).
- Pendências mantidas: conclusão da implantação (não existe transição para `COMPLETED`), política de estados terminais, autoria da criação, matriz de permissões do responsável geral, critério de risco e notificações por prazo.
