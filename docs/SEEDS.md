# Seeds da MEGA

Organização por finalidade. Todos os seeds só **criam o que falta**: nunca apagam, nunca
sobrescrevem e podem ser executados de novo sem duplicar registros (IDs estáveis ou
chaves únicas). Nenhum seed roda em produção.

| Seed | Comando | Banco de destino | O que cria |
|---|---|---|---|
| Base | `npm run seed` | `DATABASE_URL` (`mega`, ou `mega_homolog` com `MEGA_ENV=homolog`) | Catálogo de 49 permissões, perfis ADMINISTRADOR (49), ENGENHEIRO (39) e EXECUTOR (17), 5 funções profissionais e o administrador inicial |
| Testes | `npm run seed:test` | `TEST_DATABASE_URL` (`mega_test`) | O mesmo seed base, **sem usuários**: cada teste cria os próprios registros |
| Demonstração | `npm run seed:demo` + `npm run seed:help -- --target demo` | `DEMO_DATABASE_URL` (`mega_demo`, nome terminado em `_demo`) | Operação fictícia completa (ver `DEMO-ENVIRONMENT.md`) e a Central de Ajuda |
| Homologação | `SEED_DEMO_TARGET=homolog npx tsx prisma/seed-demo.ts` | `DATABASE_URL` terminado em `_homolog`, com `MEGA_ENV=homolog` | Mesma operação fictícia, com os personagens **inativos** (só histórico, ninguém entra com eles) |
| Participantes | `npx tsx scripts/pilot-users.ts <arquivo.json> --confirm mega_homolog` | Só homologação | Contas individuais dos participantes do piloto |

## Arquivos

- `prisma/seed.ts`: seed base (alvos `default` e `--target test`).
- `prisma/seed/access-catalog.ts`: catálogo único de permissões e matriz dos 3 perfis.
- `prisma/seed/base-catalog.ts`: funções profissionais iniciais (Engenheiro, Técnico,
  Supervisor, Instalador, Eletricista). O cadastro é dinâmico; a função não concede permissões.
- `prisma/seed-demo.ts`: seed de demonstração/homologação.
- `prisma/seed/demo/`: pessoas, organizações, implantações, chamados (com anexos),
  diários de obra, auditoria, gerador de imagens ilustrativas (`png.ts`) e de PDF fictício (`pdf.ts`).
- `prisma/seed-help.ts` e `prisma/seed/help-content/`: conteúdo da Central de Ajuda.
- `scripts/verify-demo.ts` (`npm run db:demo:verify`): verificação somente leitura da demonstração
  (regras de implantação, arquivos, diários, perfis e cobertura de cenários).

## Senhas

- Nenhuma senha está no código. A senha antiga publicada no histórico é recusada.
- `mega`: `SEED_ADMIN_PASSWORD` no `.env` local (não versionado). Sem ela, a senha inicial é
  aleatória e descartada, e o administrador define a própria em "Esqueci minha senha".
- `mega_demo`: `DEMO_USER_PASSWORD` no `.env` local, a mesma para os personagens fictícios.
- Homologação: senhas aleatórias nunca exibidas. Cada participante define a própria senha pelo
  link de uso único de "Esqueci minha senha". **Isso depende do SMTP configurado**
  (`HOMOLOGACAO.md`, seção 4). Não existe troca obrigatória de senha no primeiro acesso.

## Regras que os dados respeitam

- Só os 3 perfis definidos; função profissional independente do perfil.
- Somente o ADMINISTRADOR administra usuários e perfis e aprova, reprova ou retifica diários.
- Chamados só nos status existentes: Aberto, Em atendimento e Concluído. Atividades não têm
  prioridade (o campo não existe); variam prazos, dependências e responsáveis.
- Nenhum horário no futuro; datas relativas ao "hoje" de São Paulo (`DEMO_REFERENCE_DATE` fixa a data).
- Fotos e anexos são arquivos válidos (assinatura e tamanho conferidos) marcados como ilustrativos/fictícios.

## Recomeçar do zero

Os bancos descartáveis são recriados com `npm run db:demo:reset -- --confirm mega_demo --seed` e
`npm run db:test:reset -- --confirm mega_test` (depois `npm run seed:test`). O `mega_e2e` é criado e
removido pela suíte E2E (`npm run db:e2e -- create|drop --confirm mega_e2e`). Antes de limpar o
banco `mega`, gere e teste um backup (`npm run db:backup`).
