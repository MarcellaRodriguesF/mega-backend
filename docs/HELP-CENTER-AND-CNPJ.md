# Central de Ajuda e consulta de CNPJ (28/12/2026)

## Central de Ajuda

Documentação oficial da MEGA, gerenciada no banco (não depende de deploy).

### Banco — migration `20261228100000_help_center` (só criação)

| Tabela | Conteúdo |
|---|---|
| `help_categories` | slug, título, descrição, ícone, ordem, permissão exigida (opcional), ativa |
| `help_articles` | categoria, slug, título, resumo, formato (GUIDE/TUTORIAL/FAQ/CONCEPT/FLOW), palavras-chave, telas da ajuda contextual, conteúdo em blocos (JSON), texto de busca normalizado, status (DRAFT/PUBLISHED/ARCHIVED), permissão exigida, ordem, publicação e autor da última alteração |
| `help_article_relations` | links relacionados escolhidos pelo editor |
| `help_images` | capturas no armazenamento de arquivos (contexto `help`); `seed_key` identifica as do conteúdo inicial |

Permissão nova `HELP_MANAGE` (concedida na migration só ao perfil com todas
as permissões). Leitura: qualquer usuário autenticado; categoria ou artigo
podem exigir a permissão de um módulo (ex.: só quem acessa Chamados).

Aplicada em `mega_test` e `mega_demo`. **Pendente em `mega`**:
`npm run db:backup` e depois `npx prisma migrate deploy` (com o DATABASE_URL do ambiente).

### Conteúdo

- Blocos estruturados (`help.content.ts`): subtítulo, parágrafo, lista, passo a
  passo (com imagem por etapa), imagem, destaque (dica/observação/atenção),
  fluxo (diagrama) e perguntas frequentes. Sem HTML livre: negrito e links são
  interpretados como elementos React; links só internos (`/…`) ou `https://`.
- Conteúdo inicial versionado em `prisma/seed/help-content/` (12 categorias,
  25 artigos, 35 capturas reais da MEGA geradas do ambiente de demonstração,
  com o ponto de clique destacado).
- Carga: `npm run seed:help -- --target demo` ou `--target default`. Cria só o
  que falta (por slug/chave); nunca sobrescreve conteúdo editado.
  `--refresh-images` troca o arquivo das capturas que mudaram em `images/`
  (mesmo registro; útil depois de mudanças na interface).

### API (`/api/v1/help`)

| Rota | Acesso |
|---|---|
| `GET /` (início: categorias com contagem, guias, fluxos, FAQs) | autenticado |
| `GET /search?q=` (título > palavras-chave > resumo > conteúdo; sem acento; plural ≈ singular) | autenticado |
| `GET /categories/:slug`, `GET /articles/:slug` (relacionados + recomendados da categoria) | autenticado (rascunho só para HELP_MANAGE) |
| `GET /context/:key` (ajuda contextual da tela) | autenticado |
| `GET /images/:id` | autenticado |
| `GET/POST /admin/articles`, `GET/PUT/DELETE /admin/articles/:id` | HELP_MANAGE |
| `POST /admin/articles/:id/publish·unpublish·archive·restore` | HELP_MANAGE |
| `GET/POST /admin/categories`, `PUT/DELETE /admin/categories/:id`, `POST /admin/categories/reorder` | HELP_MANAGE |
| `POST /admin/images` (PNG/JPEG) | HELP_MANAGE |

Regras: excluir só rascunho nunca publicado (o resto é arquivado); categoria
só é excluída vazia; publicar exige conteúdo; slugs únicos.

### Frontend

- Menu: grupo **Suporte → Ajuda** (todos os autenticados).
- `/help` (busca com resultados ao digitar, sugestões, categorias, guias e
  fluxos), `/help/categories/:slug`, `/help/articles/:slug` (índice da página,
  relacionados, recomendados, data de atualização, voltar).
- Ajuda contextual: botão **Ajuda** ao lado do título (prop `help` do
  `PageHeader`) em Dashboard, Empresas, Unidades, Implantações, Central de
  Atividades, Diário de Obra, Chamados, Mapa, Relatórios, Notificações e
  Configurações. Abre o artigo num Drawer; some quando não há artigo.
- Administração: `/help/admin` (lista com filtros, categorias) e
  `/help/admin/articles/:id` (editor em blocos com pré-visualização, upload de
  capturas, relacionados, telas, visibilidade e publicação).

## Consulta de CNPJ

- Rota: `GET /api/v1/companies/cnpj-lookup/:cnpj` (`CLIENTS_ACCESS`). Só
  consulta e normaliza: **não grava** o cliente.
- Provedores (`src/modules/cnpj-lookup/providers`), trocáveis por
  `CNPJ_LOOKUP_PROVIDERS`:
  - **BrasilAPI** (principal): gratuita, sem chave, código aberto; não publica
    limite nem SLA. Recusa (403) o agente padrão do Node: as consultas enviam um
    `User-Agent` genérico da aplicação.
  - **CNPJá – acesso público** (reserva): sem chave; limite por IP; cortesia
    revogável, sem SLA.
- Proteções: validação com dígitos verificadores antes de consultar; tempo
  limite por provedor (6 s); cache de 24 h (encontrados) e 1 h (não
  encontrados); consultas simultâneas do mesmo CNPJ viram uma só; 20 consultas
  à fonte por usuário por minuto (cache não conta); logs só com a raiz parcial
  do CNPJ; dados de sócios (QSA) nunca saem do backend.
- Resultados: 200 (dados), 404 `CNPJ_NOT_FOUND` (inclusive quando nenhuma fonte
  reconhece o formato, ex.: alfanumérico ainda não suportado), 422
  `CNPJ_INVALID`, 429 `CNPJ_LOOKUP_RATE_LIMITED`, 503 `CNPJ_LOOKUP_UNAVAILABLE`.
- CNPJ alfanumérico (julho de 2026): aceito no cadastro, na máscara e na
  validação (ASCII − 48, módulo 11), no backend e no frontend. Exemplo
  oficial: 12.ABC.345/01DE-35. O CNPJ antigo já gravado pode ser mantido na
  edição mesmo que não passe na validação; trocar exige CNPJ válido.
- Formulário: preenche nome fantasia, razão social e endereço (campos que já
  existem). Situação, abertura, porte, natureza, CNAEs, telefone e e-mail
  aparecem só para conferência (decisão de 27/12/2026: sem novos campos).
  Campos editados pelo usuário não são sobrescritos: a tela lista as
  diferenças e oferece **Usar dados da consulta** ou **Manter os meus**.
