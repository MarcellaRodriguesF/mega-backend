# Ambientes de desenvolvimento, demonstração e teste

Atualizado em 17/12/2026 (Entrega 1). Este documento não contém senhas. As credenciais locais ficam em
`docs/DEMO-CREDENTIALS.local.md` e no `.env`, ambos ignorados pelo Git.

## Três bancos, três finalidades

| Variável | Banco (exemplo) | Uso | Quem escreve |
|---|---|---|---|
| `DATABASE_URL` | `mega` | Desenvolvimento diário | API e `npm run seed` (não destrutivo) |
| `DEMO_DATABASE_URL` | `mega_demo` | Demonstração com dados fictícios | `npm run seed:demo` e scripts `db:demo:*` |
| `TEST_DATABASE_URL` | `mega_test` | Testes de integração (destrutivos) | `npm run test:integration` |

Proteções (em `src/shared/database/database-target.ts`):

- Seeds, scripts e testes recusam ambiente marcado como produção (`NODE_ENV`, `APP_ENV` ou `MEGA_ENV` igual a `production`).
- O banco de demonstração precisa terminar em `_demo` e o de teste em `_test`. Nenhum dos dois pode ser o mesmo banco de `DATABASE_URL`. `localhost` e `127.0.0.1` são tratados como o mesmo servidor.
- O banco de destino é exibido, sem a senha, antes de qualquer escrita.
- Recriar um banco descartável (`DROP DATABASE`) exige `--confirm <nome-do-banco>`.
- Todo teste que grava no banco importa primeiro `src/test/integration-database.ts`. Esse módulo exige `TEST_DATABASE_URL` válida e redireciona o Prisma para ela.

## Comandos

```bash
# Desenvolvimento
npm run seed                 # base: permissões, 3 perfis, funções profissionais e admin inicial (só cria o que falta)
npm run seed:test            # base no mega_test, sem usuários
npm run db:backup            # pg_dump do banco de desenvolvimento para backups/ (ignorado pelo Git)

# Demonstração
npm run db:demo:create                                  # cria mega_demo se não existir e aplica migrations
npm run db:demo:reset -- --confirm mega_demo --seed     # recria do zero, aplica migrations e popula
npm run seed:demo                                       # popula (reexecutável, não duplica, não sobrescreve)
npm run seed:help -- --target demo                      # Central de Ajuda no mega_demo
npm run db:demo:verify                                  # verificação somente leitura de integridade e cenários
PORT=3100 npm run dev:demo                              # API apontando para mega_demo e storage-demo/

# Testes
npm test                                                # = test:unit (não acessa banco)
npm run db:test:reset -- --confirm mega_test            # cria/recria o banco de teste
npm run test:integration                                # integração, somente em TEST_DATABASE_URL
```

Para usar o frontend com a demonstração, aponte `NEXT_PUBLIC_API_URL` para a API de demonstração (por exemplo, `http://localhost:3100/api/v1`). O CORS atual aceita a origem `http://localhost:3001`.

## Seeds

- `prisma/seed.ts` (base): sincroniza nome e descrição das permissões do catálogo único (`prisma/seed/access-catalog.ts`). Cria os perfis ADMINISTRADOR, ENGENHEIRO e EXECUTOR se não existirem e cria o admin inicial (`SEED_ADMIN_EMAIL`) com `SEED_ADMIN_PASSWORD` apenas se ele não existir. Nunca altera usuários, perfis ou vínculos existentes. Para conceder aos perfis-base existentes permissões novas do catálogo, use a operação explícita `SEED_GRANT_MISSING_PERMISSIONS=true`.
- `prisma/seed-demo.ts` (demonstração): usa IDs estáveis (`prisma/seed/demo/context.ts`) e só cria registros ausentes. Para restaurar o estado original depois de testar pela interface, recrie o banco com `db:demo:reset`. Datas são relativas ao "hoje" de São Paulo. `DEMO_REFERENCE_DATE=AAAA-MM-DD` fixa a data de referência.
- Removidos nesta entrega: `prisma/seed-demo-mega.ts` (duplicava o catálogo, usava nomes de empresas reais e redefinia senhas) e `scripts/clean-dev-mega.ts` (truncava o banco de desenvolvimento). As duas funções foram substituídas pelo banco de demonstração isolado.
- A senha padrão antiga, publicada no histórico do Git, é recusada pelos seeds.

## Conteúdo da demonstração (todos os dados são fictícios)

**Perfis.** Somente os 3 perfis definidos para a MEGA: ADMINISTRADOR (49 permissões), ENGENHEIRO (39) e EXECUTOR (17). Os quatro perfis de demonstração antigos (COMERCIAL, GESTOR DE IMPLANTAÇÃO, RESPONSÁVEL DE IMPLANTAÇÃO, SUPERVISOR) deixaram de ser criados em 29/12/2026. A **função profissional** é independente do perfil e não concede permissões.

**Usuários** (domínio `@demo.mega.local`, senha única definida em `DEMO_USER_PASSWORD`):

| E-mail | Nome | Perfil | Função profissional | Papel na demonstração |
|---|---|---|---|---|
| admin@ | Helena Prado | ADMINISTRADOR | — | Administração; aprova, reprova e retifica diários |
| comercial@ | Otávio Lacerda | ENGENHEIRO | Comercial | Sócio comercial: cria implantações e atribui responsáveis |
| vendas@ | Renata Siqueira | ENGENHEIRO | Comercial | Executiva de contas |
| gestao@ | Marina Albuquerque | ENGENHEIRO | Engenheiro | Gestão da operação |
| caio.bretas@ | Caio Bretas | ENGENHEIRO | Engenheiro | Responsável geral; preenche e envia diários |
| julia.tavares@ | Júlia Tavares | ENGENHEIRO | Engenheiro | Responsável geral |
| sergio.pontes@ | Sérgio Pontes | ENGENHEIRO | Engenheiro | Responsável com recebimento pendente |
| paulo.rezende@ | Paulo Rezende | ENGENHEIRO | Supervisor | Supervisiona planejamento e infraestrutura |
| livia.moraes@ | Lívia Moraes | ENGENHEIRO | Supervisor | Supervisiona instalação e entrega |
| tiago.nunes@ | Tiago Nunes | EXECUTOR | Técnico | Executa; preenche diários de campo |
| ruan.pacheco@ | Ruan Pacheco | EXECUTOR | Instalador | Executa a infraestrutura externa |
| debora.castro@ | Débora Castro | EXECUTOR | Eletricista | Executa a instalação e a entrega |
| eduardo.vilela@ | Eduardo Vilela | EXECUTOR (inativo) | Técnico | Usuário inativo (login recusado) |

**Diários de obra (9):** em todo o fluxo: 1 rascunho, 1 em preenchimento, 1 em análise, 4 aprovados (um deles retificado e reaprovado, com 2 revisões), 1 reprovado com justificativa e 1 em retificação. Vinculados às implantações em andamento (UFV Vale Verde I e UFV Serra Azul II) e a um serviço avulso sem implantação (Manutenção CFTV), com clima, mão de obra com funções, atividades e subatividades ligadas ao planejamento, 15 fotos ilustrativas por local/atividade, histórico e notificações.

**Chamados:** 6 (2 abertos, 2 em atendimento, 2 concluídos), com histórico e 4 anexos fictícios (fotos ilustrativas e um relatório PDF).

**Auditoria:** 19 registros das ações administrativas (cadastro de funções e contas, desativação de usuário). **Central de Ajuda:** 12 categorias e 25 artigos (`npm run seed:help -- --target demo`).

As fotos são imagens desenhadas pelo seed com a faixa "FOTO ILUSTRATIVA - DEMONSTRACAO MEGA" (nunca fotos reais).

**Estrutura comercial:**

- 5 clientes com CNPJ fictício e dígitos verificadores válidos.
- 10 unidades (usinas e sites corporativos), com endereço e coordenadas.
- 10 contatos comerciais e técnicos.
- 4 provedores com 7 contatos.
- 6 conectividades: ativas, uma inativa e unidades ainda sem link.
- E-mails no domínio reservado `.test` e IPs das faixas de documentação (RFC 5737).

**Implantações de conectividade:**

| Implantação | Cenário |
|---|---|
| Fibra dedicada — UFV Vale Verde III | Recém-criada, aguardando atribuição, com proposta e contrato |
| Rede corporativa — CD Horizonte Campinas | Aguardando atribuição há 6 dias, sem previsão, sem documentos e sem template |
| Conectividade via satélite — UFV Boa Vista | Atribuída, aguardando recebimento há 5 dias (notificação não lida) |
| Backup 4G — UFV Serra Azul I | Em planejamento: reatribuída, recebida ontem, só a etapa 1 tem datas |
| Fibra dedicada — UFV Vale Verde I | Em andamento e no prazo; contrato substituído (versão anterior removida) |
| Link redundante — CD Horizonte Guarulhos | Previsão no prazo, mas com atividades atrasadas e bloqueadas por dependência |
| Rádio enlace — UFV Serra Azul II | Previsão operacional revisada duas vezes com justificativa; uma atividade replanejada |
| Fibra óptica — Sede Ventura Agroenergia | Atrasada (previsão vencida há 7 dias); recebimento registrado em exceção pela gestão |
| Fibra dedicada — Laboratório Lumen | Cancelada depois do início do planejamento |

**Não há implantação concluída**, porque o sistema ainda não tem fluxo de conclusão de implantação (achado C2 da auditoria). Um template de conectividade **ilustrativo** foi publicado (4 etapas, 9 atividades e 9 dependências). Também existe um rascunho de CFTV, mantido como evolução futura.

**Cronogramas e execução.** Datas planejadas com duração em dias corridos e dependências. Os supervisores e executores variam por etapa, e a "Aprovação do projeto" é supervisionada pelo próprio responsável geral. A geração recusa qualquer atividade iniciada ou concluída com predecessora pendente, e nenhum evento pode ficar no futuro.

**Documentos.** PDFs reais e válidos, marcados como "DOCUMENTO FICTÍCIO" e aprovados pela mesma validação de assinatura usada no upload. Ficam gravados em `DEMO_FILE_STORAGE_PATH` (padrão `./storage-demo`).

**Histórico e notificações.** Os eventos e as notificações usam exatamente os tipos e textos que os services gravam:

- atribuição, reatribuição e recebimento (inclusive em exceção);
- planejamento, replanejamento com motivo e dependências;
- atribuição, início e conclusão de atividade;
- revisões de previsão, documentos e cancelamento.

**Chamados.** 5 motivos (um inativo) e 6 chamados: 2 abertos, 2 em andamento (um deles reaberto) e 2 concluídos, com histórico de status.

**Atividades independentes.** 2 atividades sem implantação vinculada.

## Backups locais

`*.dump`, `*.backup`, `*.sql.gz` e a pasta `backups/` são ignorados pelo Git. Os dumps que estavam versionados até 08/12 foram retirados do acompanhamento e movidos para `backups/`. O histórico do Git não foi reescrito, então eles continuam acessíveis nos commits antigos. Gere novos backups com `npm run db:backup` e restaure com `pg_restore --clean --if-exists -d <url> backups/<arquivo>.dump`.
