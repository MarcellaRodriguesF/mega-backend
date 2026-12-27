/**
 * Conteúdo inicial da Central de Ajuda (versionado). A carga (prisma/seed-help.ts)
 * cria só o que falta: artigos editados pelos administradores não são tocados.
 * Imagens são capturas reais da MEGA (ambiente de demonstração, dados fictícios),
 * referenciadas pela chave do arquivo em ./images.
 */

export type SeedBlock =
  | { type: "heading"; level?: 2 | 3; text: string }
  | { type: "paragraph"; text: string }
  | { type: "list"; ordered?: boolean; items: string[] }
  | { type: "steps"; items: { title: string; text?: string; image?: string }[] }
  | { type: "image"; image: string; alt: string; caption?: string }
  | { type: "callout"; tone: "info" | "tip" | "warning"; title?: string; text: string }
  | { type: "flow"; items: string[] }
  | { type: "faq"; items: { question: string; answer: string }[] };

export interface SeedCategory {
  slug: string;
  title: string;
  description: string;
  icon: string;
  requiredPermission?: string;
}

export interface SeedArticle {
  slug: string;
  category: string;
  title: string;
  summary: string;
  kind: "GUIDE" | "TUTORIAL" | "FAQ" | "CONCEPT" | "FLOW";
  keywords: string[];
  contexts?: string[];
  requiredPermission?: string;
  related?: string[];
  content: SeedBlock[];
}

export const HELP_CATEGORIES: SeedCategory[] = [
  { slug: "primeiros-passos", title: "Primeiros passos", description: "Conheça a MEGA, os conceitos principais e como os módulos se conectam.", icon: "rocket" },
  { slug: "dashboard", title: "Dashboard", description: "Visão geral da operação, indicadores, pontos de atenção e filtros.", icon: "dashboard" },
  { slug: "clientes-e-empresas", title: "Clientes e empresas", description: "Cadastro de clientes com consulta automática de CNPJ.", icon: "companies" },
  { slug: "unidades", title: "Unidades", description: "Usinas e locais atendidos, endereço e coordenadas para o mapa.", icon: "units" },
  { slug: "implantacoes", title: "Implantações", description: "Criação, passagem para o responsável, acompanhamento e prazos.", icon: "implementations" },
  { slug: "atividades", title: "Atividades", description: "Execução, prazos, responsáveis e a Central de Atividades.", icon: "activities" },
  { slug: "diario-de-obra", title: "Diário de Obra", description: "Registro diário no canteiro, aprovação, retificação e PDF.", icon: "daily-reports" },
  { slug: "chamados", title: "Chamados", description: "Abertura, acompanhamento e conclusão de chamados.", icon: "tickets" },
  { slug: "mapa-operacional", title: "Mapa Operacional", description: "Unidades, implantações e atividades no mapa.", icon: "map" },
  { slug: "relatorios", title: "Relatórios", description: "Relatórios gerenciais com filtros e exportação em PDF e Excel.", icon: "reports" },
  { slug: "notificacoes", title: "Notificações", description: "Avisos sobre o que precisa da sua ação.", icon: "notifications" },
  { slug: "configuracoes-e-usuarios", title: "Configurações e usuários", description: "Usuários, perfis de acesso e cadastros de apoio.", icon: "settings" },
];

export const HELP_ARTICLES: SeedArticle[] = [
  // ---------------------------------------------------------------- Primeiros passos
  {
    slug: "conhecendo-a-mega",
    category: "primeiros-passos",
    title: "Conhecendo a MEGA",
    summary: "Um tour rápido pelo menu, pelos módulos e pelo que cada perfil encontra na plataforma.",
    kind: "GUIDE",
    keywords: ["início", "tour", "menu", "navegação", "primeiro acesso"],
    related: ["fluxo-operacional", "conceitos-da-plataforma", "como-usar-a-central-de-ajuda"],
    content: [
      { type: "paragraph", text: "A MEGA reúne num só lugar o acompanhamento das implantações de conectividade: do cadastro do cliente ao relatório entregue." },
      { type: "image", image: "menu-lateral", alt: "Menu lateral da MEGA com os grupos Visão geral, Operação, Cadastros, Administração e Suporte", caption: "O menu lateral agrupa os módulos por finalidade." },
      { type: "heading", text: "O que há em cada grupo do menu" },
      {
        type: "list",
        items: [
          "**Visão geral**: o [Dashboard](/dashboard), com a situação da operação.",
          "**Operação**: Implantações, Atividades, Diário de Obra, Chamados, Mapa operacional e Notificações.",
          "**Cadastros**: Empresas (clientes), Usinas (unidades) e Provedores.",
          "**Administração**: Relatórios e Configurações.",
          "**Suporte**: esta Central de Ajuda.",
        ],
      },
      { type: "callout", tone: "info", title: "Cada perfil vê o que pode usar", text: "Os itens do menu, os botões e até os artigos desta ajuda seguem as permissões do seu perfil. Se faltar alguma opção, fale com o administrador." },
      { type: "heading", text: "Dicas para começar" },
      {
        type: "list",
        ordered: true,
        items: [
          "Abra o [Dashboard](/dashboard) e veja o quadro **Precisa de atenção**.",
          "Use **Minha visão** para ver só o que é seu.",
          "Procure o botão **Ajuda** ao lado do título das telas: ele abre a explicação daquela tela.",
        ],
      },
    ],
  },
  {
    slug: "fluxo-operacional",
    category: "primeiros-passos",
    title: "Fluxo operacional: do cliente ao relatório",
    summary: "Como os módulos se relacionam, na ordem em que o trabalho acontece.",
    kind: "FLOW",
    keywords: ["processo", "fluxo", "etapas", "ordem", "como funciona"],
    contexts: ["dashboard"],
    related: ["conceitos-da-plataforma", "como-criar-uma-implantacao"],
    content: [
      { type: "flow", items: ["Cadastro do cliente", "Cadastro da unidade", "Implantação", "Atividades", "Diário de Obra", "Relatórios"] },
      { type: "heading", text: "Etapa por etapa" },
      {
        type: "steps",
        items: [
          { title: "Cadastre o cliente", text: "Em **Empresas**, informe o CNPJ: a MEGA busca os dados da empresa. Veja [Como adicionar um cliente](/help/articles/como-adicionar-um-cliente)." },
          { title: "Cadastre a unidade", text: "Em **Usinas**, registre o local atendido com endereço e coordenadas. Veja [Como cadastrar uma unidade](/help/articles/como-cadastrar-uma-unidade)." },
          { title: "Crie a implantação", text: "Vincule cliente e unidade, escolha o template e o responsável geral. Veja [Como criar uma implantação](/help/articles/como-criar-uma-implantacao)." },
          { title: "Execute as atividades", text: "Executores iniciam, supervisores concluem. Acompanhe tudo na **Central de Atividades**." },
          { title: "Registre o dia no Diário de Obra", text: "Equipe, clima, atividades e fotos, com aprovação e PDF para o cliente." },
          { title: "Acompanhe nos Relatórios", text: "Indicadores, prazos e exportação em PDF e Excel." },
        ],
      },
      { type: "callout", tone: "tip", text: "Chamados correm em paralelo: registram ocorrências de um cliente ou unidade a qualquer momento." },
    ],
  },
  {
    slug: "conceitos-da-plataforma",
    category: "primeiros-passos",
    title: "Conceitos da plataforma",
    summary: "O que significam implantação, atividade, unidade, diário de obra, chamado e outros termos usados na MEGA.",
    kind: "CONCEPT",
    keywords: ["glossário", "termos", "significado", "o que é", "ocorrência", "template", "etapa"],
    related: ["fluxo-operacional", "status-e-prazos-da-implantacao"],
    content: [
      {
        type: "faq",
        items: [
          { question: "Cliente / empresa", answer: "A organização atendida. Clientes e empresas são o mesmo cadastro, em **Empresas**." },
          { question: "Unidade (usina)", answer: "O local físico atendido, como uma usina solar. Tem endereço e coordenadas, que a posicionam no mapa." },
          { question: "Implantação", answer: "O processo de levar a conectividade a uma unidade, com etapas, atividades, prazos e um **responsável geral**. Também chamada de obra." },
          { question: "Template", answer: "Modelo de etapas e atividades usado para criar implantações já organizadas." },
          { question: "Etapa", answer: "Agrupamento de atividades dentro da implantação (por exemplo, Planejamento ou Instalação)." },
          { question: "Atividade", answer: "Tarefa com prazo planejado, **executor** (quem inicia) e **supervisor** (quem conclui). Pode depender de outras atividades." },
          { question: "Diário de Obra", answer: "Registro diário do que foi feito no canteiro: equipe, clima, atividades, quantidades e fotos. Passa por aprovação e gera PDF." },
          { question: "Chamado / ocorrência", answer: "Registro de um problema ou solicitação de um cliente ou unidade, com motivo, provedor, responsável e status (Aberto, Em andamento, Concluído)." },
          { question: "Responsável geral", answer: "Pessoa que recebe a implantação e confirma o recebimento antes da execução começar." },
        ],
      },
    ],
  },

  {
    slug: "como-usar-a-central-de-ajuda",
    category: "primeiros-passos",
    title: "Como usar a Central de Ajuda",
    summary: "Pesquise, navegue pelas categorias e abra a ajuda da tela em que você está.",
    kind: "GUIDE",
    keywords: ["ajuda", "busca", "pesquisar", "documentação", "tutorial"],
    related: ["conhecendo-a-mega"],
    content: [
      { type: "heading", text: "Pesquise" },
      { type: "paragraph", text: "Digite uma pergunta ou palavra-chave, como **abrir chamado** ou **aprovar diário**. Os resultados aparecem enquanto você digita; use as setas e Enter para abrir." },
      { type: "image", image: "ajuda-busca", alt: "Busca da Central de Ajuda com resultados enquanto se digita" },
      { type: "heading", text: "Ajuda da tela atual" },
      { type: "paragraph", text: "Nas telas principais, o botão **Ajuda** ao lado do título abre a explicação daquela tela num painel lateral, sem tirar você do que estava fazendo." },
      { type: "image", image: "ajuda-contexto", alt: "Botão Ajuda ao lado do título da tela de Implantações" },
    ],
  },
  // ---------------------------------------------------------------- Dashboard
  {
    slug: "entendendo-o-dashboard",
    category: "dashboard",
    title: "Entendendo o Dashboard",
    summary: "Indicadores, pontos de atenção e como alternar entre toda a operação e a sua visão.",
    kind: "GUIDE",
    keywords: ["visão geral", "indicadores", "painel", "atenção", "minha visão"],
    contexts: ["dashboard"],
    related: ["filtrar-o-dashboard", "como-gerar-um-relatorio"],
    content: [
      { type: "image", image: "dashboard-visao", alt: "Dashboard com o seletor Minha visão (1) e o botão Filtros (2)" },
      {
        type: "list",
        items: [
          "**1 · Toda a operação / Minha visão**: alterna entre tudo e só o que é seu (sou responsável ou estou atribuído).",
          "**2 · Filtros**: cliente, implantação, responsável e período.",
        ],
      },
      { type: "heading", text: "Precisa de atenção" },
      { type: "paragraph", text: "O quadro do topo mostra só o que tem pendência real: implantações atrasadas, atividades vencidas, chamados sem responsável, diários aguardando aprovação e obras sem diário recente. Clique numa linha para abrir a lista já filtrada." },
      { type: "image", image: "dashboard-atencao", alt: "Quadro Precisa de atenção e indicadores principais do Dashboard" },
      { type: "heading", text: "Indicadores e comparação" },
      { type: "paragraph", text: "Os cards mostram números atuais. Os indicadores de período (concluídos, abertos) comparam com o período anterior de mesma duração: por padrão, os últimos 30 dias." },
      { type: "callout", tone: "info", text: "Cada seção aparece conforme as permissões do seu perfil: quem não acessa Chamados, por exemplo, não vê os indicadores de chamados." },
    ],
  },
  {
    slug: "filtrar-o-dashboard",
    category: "dashboard",
    title: "Como filtrar o Dashboard",
    summary: "Combine cliente, implantação, responsável e período para focar no que importa.",
    kind: "TUTORIAL",
    keywords: ["filtro", "período", "cliente", "responsável", "datas"],
    contexts: ["dashboard"],
    related: ["entendendo-o-dashboard"],
    content: [
      {
        type: "steps",
        items: [
          { title: "Clique em Filtros", text: "O painel abre à direita, sem sair da tela." },
          { title: "Escolha os filtros", text: "Cliente, implantação/obra, responsável e período. Todos se combinam.", image: "dashboard-filtros" },
          { title: "Clique em Aplicar filtros", text: "Os filtros ativos aparecem como etiquetas. Remova um só clicando no **×** da etiqueta." },
        ],
      },
      { type: "callout", tone: "tip", text: "Chamados não têm vínculo com implantação: o filtro de implantação não se aplica a eles, e o Dashboard avisa quando isso acontece." },
    ],
  },

  // ---------------------------------------------------------------- Clientes
  {
    slug: "como-adicionar-um-cliente",
    category: "clientes-e-empresas",
    title: "Como adicionar um cliente",
    summary: "Cadastre a empresa a partir do CNPJ: a MEGA busca razão social, nome fantasia e endereço para você revisar.",
    kind: "TUTORIAL",
    keywords: ["cliente", "empresa", "cadastrar", "novo cliente", "cnpj", "razão social"],
    contexts: ["companies"],
    related: ["consulta-de-cnpj-perguntas-frequentes", "como-cadastrar-uma-unidade"],
    content: [
      {
        type: "steps",
        items: [
          { title: "Acesse Empresas e clique em Nova empresa", image: "empresas-nova" },
          { title: "Informe o CNPJ", text: "Com ou sem pontuação. Ao completar o número, a MEGA consulta os dados e preenche razão social, nome fantasia e endereço.", image: "empresa-cnpj" },
          { title: "Confira a situação cadastral", text: "O resumo mostra situação, abertura, porte, natureza jurídica e CNAEs. Esses dados são só para conferência.", image: "empresa-cnpj-resumo" },
          { title: "Revise e clique em Salvar empresa", text: "Todos os campos podem ser editados. Nada é gravado antes de você salvar." },
        ],
      },
      { type: "callout", tone: "warning", title: "Situação diferente de Ativa", text: "Empresas baixadas, inaptas ou suspensas não são bloqueadas: a MEGA só avisa, para você avaliar antes de concluir." },
      { type: "callout", tone: "tip", text: "Se a consulta não encontrar o CNPJ ou estiver indisponível, continue o cadastro manualmente ou use **Tentar novamente**." },
    ],
  },
  {
    slug: "consulta-de-cnpj-perguntas-frequentes",
    category: "clientes-e-empresas",
    title: "Consulta de CNPJ: perguntas frequentes",
    summary: "De onde vêm os dados, o que é preenchido e o que fazer quando a consulta falha.",
    kind: "FAQ",
    keywords: ["cnpj", "receita federal", "consulta", "alfanumérico", "brasilapi"],
    contexts: ["companies"],
    related: ["como-adicionar-um-cliente"],
    content: [
      {
        type: "faq",
        items: [
          { question: "De onde vêm os dados?", answer: "De fontes públicas com dados da Receita Federal (BrasilAPI e, como reserva, CNPJá). A fonte e o horário aparecem no resumo." },
          { question: "Quais campos são preenchidos?", answer: "Nome fantasia, razão social, CEP, logradouro, número, complemento, bairro, cidade e UF. Situação, abertura, porte, natureza, CNAEs, telefone e e-mail aparecem só para conferência." },
          { question: "Eu já tinha digitado o nome. A consulta apaga?", answer: "Não. Campos que você editou são mantidos; a MEGA mostra os valores diferentes e você escolhe **Usar dados da consulta** ou **Manter os meus**." },
          { question: "Aceita o novo CNPJ com letras?", answer: "Sim. O CNPJ alfanumérico (novos registros a partir de julho de 2026) é aceito e validado pelos dígitos verificadores." },
          { question: "A consulta falhou. E agora?", answer: "Use **Tentar novamente** ou preencha manualmente: o cadastro nunca depende da consulta." },
          { question: "Consultar grava o cliente?", answer: "Não. A empresa só é criada quando você clica em **Salvar empresa**." },
        ],
      },
    ],
  },

  // ---------------------------------------------------------------- Unidades
  {
    slug: "como-cadastrar-uma-unidade",
    category: "unidades",
    title: "Como cadastrar uma unidade",
    summary: "Registre a usina ou local atendido, com endereço e coordenadas para o mapa.",
    kind: "TUTORIAL",
    keywords: ["unidade", "usina", "local", "cadastrar", "endereço", "nova unidade"],
    contexts: ["units"],
    related: ["coordenadas-e-mapa", "como-criar-uma-implantacao"],
    content: [
      {
        type: "steps",
        items: [
          { title: "Acesse Usinas e clique em Nova unidade", image: "unidades-nova" },
          { title: "Escolha a empresa e preencha os dados", text: "Nome da unidade, tipo e endereço de referência. O CEP preenche o endereço automaticamente.", image: "unidade-form" },
          { title: "Informe as coordenadas", text: "Cole as coordenadas copiadas de um mapa ou preencha latitude e longitude. Elas posicionam a unidade no Mapa operacional.", image: "unidade-coordenadas" },
          { title: "Salve a unidade" },
        ],
      },
      { type: "callout", tone: "info", text: "Unidades sem coordenadas continuam funcionando, mas aparecem em **Sem localização** no mapa." },
    ],
  },
  {
    slug: "coordenadas-e-mapa",
    category: "unidades",
    title: "Coordenadas e localização no mapa",
    summary: "Por que a unidade não aparece no mapa e como corrigir.",
    kind: "FAQ",
    keywords: ["coordenadas", "latitude", "longitude", "sem localização", "mapa"],
    contexts: ["units", "map"],
    related: ["usando-o-mapa-operacional", "como-cadastrar-uma-unidade"],
    content: [
      {
        type: "faq",
        items: [
          { question: "Minha unidade não aparece no mapa.", answer: "Ela provavelmente está sem coordenadas. No mapa, abra **Sem localização** e use o link da unidade para editar o endereço." },
          { question: "Implantações e atividades também precisam de coordenadas?", answer: "Não. Elas aparecem pela unidade vinculada." },
          { question: "A MEGA calcula as coordenadas sozinha?", answer: "Não: as coordenadas vêm do cadastro. Nada é estimado." },
        ],
      },
    ],
  },

  // ---------------------------------------------------------------- Implantações
  {
    slug: "como-criar-uma-implantacao",
    category: "implantacoes",
    title: "Como criar uma implantação",
    summary: "Do botão Nova implantação ao responsável e à previsão: o passo a passo completo.",
    kind: "TUTORIAL",
    keywords: ["implantação", "nova implantação", "cadastrar implantação", "obra", "cronograma", "template", "responsável"],
    contexts: ["implementations"],
    related: ["acompanhar-uma-implantacao", "status-e-prazos-da-implantacao", "como-registrar-uma-atividade"],
    content: [
      {
        type: "steps",
        items: [
          { title: "Acesse o menu Implantações", text: "No grupo **Operação** do menu lateral." },
          { title: "Clique em Nova implantação", image: "implantacoes-nova" },
          { title: "Selecione o cliente e a unidade", text: "São opcionais. Os dados da unidade são copiados para a implantação e para as atividades.", image: "implantacao-form" },
          { title: "Preencha as informações solicitadas", text: "Nome e descrição da implantação, na seção **Identificação**." },
          { title: "Configure o responsável e o cronograma", text: "Escolha o template publicado, a previsão original de conclusão e o responsável geral.", image: "implantacao-planejamento" },
          { title: "Salve a implantação", text: "Clique em **Criar implantação** (ou **Criar e atribuir**, quando há responsável)." },
        ],
      },
      { type: "callout", tone: "info", title: "Depois de criar", text: "Com responsável, a implantação fica **Aguardando recebimento** até ele confirmar. Sem responsável, fica **Aguardando responsável**." },
    ],
  },
  {
    slug: "acompanhar-uma-implantacao",
    category: "implantacoes",
    title: "Como acompanhar uma implantação",
    summary: "Abas do detalhe, atalhos do card e o que observar no progresso e no prazo.",
    kind: "TUTORIAL",
    keywords: ["acompanhar", "detalhe", "progresso", "abas", "execução", "documentos", "histórico"],
    contexts: ["implementations"],
    related: ["status-e-prazos-da-implantacao", "como-preencher-o-diario-de-obra"],
    content: [
      { type: "heading", text: "Na lista" },
      { type: "paragraph", text: "Cada card mostra início, responsável, previsão, prazo e progresso. Clique no card para ver as atividades, ou no nome para abrir o detalhe. O menu **⋯** traz atalhos." },
      { type: "image", image: "implantacao-menu", alt: "Menu de ações do card: Abrir implantação, Adicionar atividade e Diário de Obra" },
      { type: "heading", text: "No detalhe" },
      { type: "image", image: "implantacao-detalhe", alt: "Detalhe da implantação com as abas destacadas" },
      {
        type: "list",
        items: [
          "**Visão geral**: dados, cliente, unidade, responsável e previsões.",
          "**Execução**: etapas e atividades, com planejamento e importação de cronograma.",
          "**Diário de Obra**: diários desta implantação.",
          "**Documentos** e **Histórico**: arquivos e tudo o que mudou.",
        ],
      },
    ],
  },
  {
    slug: "status-e-prazos-da-implantacao",
    category: "implantacoes",
    title: "Status e prazos da implantação",
    summary: "O que significa cada status e quando a implantação é considerada atrasada.",
    kind: "CONCEPT",
    keywords: ["status", "atrasada", "no prazo", "em passagem", "previsão", "prazo"],
    contexts: ["implementations"],
    related: ["como-criar-uma-implantacao"],
    content: [
      { type: "flow", items: ["Aguardando responsável", "Aguardando recebimento", "Em andamento", "Concluída"] },
      {
        type: "faq",
        items: [
          { question: "Quando a implantação está atrasada?", answer: "Quando está **Em andamento** e a previsão atual já passou (fuso de São Paulo)." },
          { question: "O que é Em passagem?", answer: "A implantação ainda aguarda responsável ou recebimento: o prazo não é medido nessa fase." },
          { question: "Qual a diferença entre previsão original e atual?", answer: "A original é a prometida ao cliente e não muda. A atual é a operacional, que pode ser revisada." },
          { question: "E Sem previsão?", answer: "Em andamento sem previsão atual informada: não é classificada como atrasada." },
        ],
      },
    ],
  },

  // ---------------------------------------------------------------- Atividades
  {
    slug: "como-registrar-uma-atividade",
    category: "atividades",
    title: "Como registrar a execução de uma atividade",
    summary: "Iniciar, concluir e adicionar atividades, e o que pode impedir cada ação.",
    kind: "TUTORIAL",
    keywords: ["atividade", "registrar", "iniciar", "concluir", "executor", "supervisor", "adicionar atividade"],
    contexts: ["activities"],
    related: ["central-de-atividades", "acompanhar-uma-implantacao"],
    content: [
      {
        type: "steps",
        items: [
          { title: "Encontre a atividade na Central de Atividades", text: "Use os cards de situação (atrasadas, para hoje, próximas, bloqueadas) e os filtros.", image: "atividades-central" },
          { title: "Abra a atividade e clique em Iniciar", text: "Quem inicia é o **executor** atribuído (ou quem gerencia atividades). O status passa para Em andamento." },
          { title: "Ao terminar, clique em Concluir", text: "Quem conclui é o **supervisor** atribuído (ou quem gerencia atividades). A situação do prazo mostra se houve atraso.", image: "atividade-detalhe" },
        ],
      },
      { type: "callout", tone: "warning", title: "Quando os botões ficam bloqueados", text: "A implantação precisa ter sido recebida e não pode estar concluída ou cancelada. Atividades com predecessoras pendentes também ficam bloqueadas. A tela explica o motivo." },
      { type: "heading", text: "Adicionar uma atividade a uma implantação" },
      { type: "paragraph", text: "Na lista de implantações, abra o menu **⋯** do card e escolha **Adicionar atividade**, ou use a aba **Execução** do detalhe." },
    ],
  },
  {
    slug: "central-de-atividades",
    category: "atividades",
    title: "Central de Atividades: situações e filtros",
    summary: "Encontre o que está atrasado, para hoje ou bloqueado, em todas as implantações.",
    kind: "GUIDE",
    keywords: ["central", "atrasadas", "bloqueadas", "minhas atividades", "filtros", "prazo"],
    contexts: ["activities"],
    related: ["como-registrar-uma-atividade"],
    content: [
      { type: "image", image: "atividades-central", alt: "Central de Atividades com cards de situação e lista" },
      {
        type: "list",
        items: [
          "**Atrasadas**: prazo planejado vencido e não concluídas.",
          "**Para hoje**: o intervalo planejado inclui hoje.",
          "**Próximas**: ainda não começaram pelo planejamento.",
          "**Bloqueadas**: aguardam predecessoras.",
        ],
      },
      { type: "callout", tone: "tip", text: "Use **Minhas** para ver só as atividades em que você é executor ou supervisor." },
    ],
  },

  // ---------------------------------------------------------------- Diário de Obra
  {
    slug: "como-preencher-o-diario-de-obra",
    category: "diario-de-obra",
    title: "Como preencher o diário de obra",
    summary: "Abra o diário do dia e registre equipe, clima, atividades e fotos, com salvamento automático.",
    kind: "TUTORIAL",
    keywords: ["diário", "diário de obra", "rdo", "preencher", "fotos", "mão de obra", "clima", "registrar dia"],
    contexts: ["daily-reports"],
    related: ["como-aprovar-um-diario-de-obra", "diario-de-obra-perguntas-frequentes"],
    content: [
      {
        type: "steps",
        items: [
          { title: "Acesse Diário de Obra e clique em Novo diário", image: "diario-novo" },
          { title: "Informe a data", text: "Cliente e implantação são opcionais. Se houver diário anterior da mesma obra, você pode copiar a mão de obra.", image: "diario-novo-drawer" },
          { title: "Preencha durante o dia", text: "Clima (manhã e tarde), mão de obra, atividades com quantidades e fotos. Tudo é salvo automaticamente.", image: "diario-editor" },
          { title: "Clique em Enviar para análise", text: "O aprovador é avisado e o diário fica **Em análise**." },
        ],
      },
      { type: "callout", tone: "tip", title: "Sem internet no canteiro?", text: "As alterações ficam guardadas no aparelho e são enviadas quando a conexão voltar. O indicador no topo mostra o que já foi salvo." },
    ],
  },
  {
    slug: "como-aprovar-um-diario-de-obra",
    category: "diario-de-obra",
    title: "Como aprovar um diário de obra",
    summary: "Revise o diário em análise e aprove ou reprove com justificativa.",
    kind: "TUTORIAL",
    keywords: ["aprovar", "reprovar", "aprovação", "diário", "retificação", "análise"],
    contexts: ["daily-reports"],
    related: ["como-preencher-o-diario-de-obra"],
    content: [
      {
        type: "steps",
        items: [
          { title: "Filtre os diários Em análise", text: "Use o card de status **Em análise** na lista ou o quadro **Precisa de atenção** do Dashboard." },
          { title: "Abra o diário e revise tudo", text: "Equipe, clima, atividades, quantidades e fotos." },
          { title: "Clique em Aprovar ou Reprovar", text: "A reprovação exige justificativa, que volta para quem preencheu.", image: "diario-aprovacao" },
        ],
      },
      { type: "callout", tone: "info", title: "Corrigir um diário aprovado", text: "Diários aprovados não são editados diretamente: use **Abrir retificação**, com justificativa. Tudo fica no histórico." },
    ],
  },
  {
    slug: "diario-de-obra-perguntas-frequentes",
    category: "diario-de-obra",
    title: "Diário de Obra: perguntas frequentes",
    summary: "Numeração, PDF, fotos e salvamento.",
    kind: "FAQ",
    keywords: ["pdf", "numeração", "fotos", "salvamento", "relatório diário"],
    contexts: ["daily-reports"],
    related: ["como-preencher-o-diario-de-obra"],
    content: [
      {
        type: "faq",
        items: [
          { question: "Como é numerado?", answer: "Em uma sequência única geral, sem duplicidade." },
          { question: "Posso abrir mais de um diário no mesmo dia?", answer: "Sim, por exemplo para equipes diferentes." },
          { question: "Como gerar o PDF para o cliente?", answer: "No diário, use **Baixar PDF**. Para um período ou a obra inteira, use **Gerar relatório em PDF** no menu ⋯ da lista." },
          { question: "As fotos ficam agrupadas?", answer: "Sim: no PDF, por local ou atividade, como no relatório da MEGA." },
        ],
      },
    ],
  },

  // ---------------------------------------------------------------- Chamados
  {
    slug: "como-abrir-um-chamado",
    category: "chamados",
    title: "Como abrir um chamado",
    summary: "Registre uma ocorrência do cliente com motivo, provedor e responsável.",
    kind: "TUTORIAL",
    keywords: ["chamado", "abrir chamado", "ocorrência", "novo chamado", "suporte", "problema"],
    contexts: ["tickets"],
    related: ["acompanhar-chamados"],
    content: [
      {
        type: "steps",
        items: [
          { title: "Acesse Chamados e clique em Novo chamado", image: "chamados-novo" },
          { title: "Preencha cliente, provedor e motivo", text: "Unidade, nome, descrição e responsável são opcionais. Informe a data de abertura e o status inicial.", image: "chamado-form" },
          { title: "Salve o chamado", text: "O responsável é avisado nas notificações." },
        ],
      },
      { type: "callout", tone: "tip", text: "Muitos chamados de uma vez? Use **Importar** no menu ⋯ da lista, com o modelo CSV ou XLSX." },
    ],
  },
  {
    slug: "acompanhar-chamados",
    category: "chamados",
    title: "Como acompanhar e concluir chamados",
    summary: "Status, responsável, histórico e filtros dos chamados.",
    kind: "TUTORIAL",
    keywords: ["acompanhar", "status", "concluir", "em andamento", "histórico", "exportar"],
    contexts: ["tickets"],
    related: ["como-abrir-um-chamado"],
    content: [
      { type: "flow", items: ["Aberto", "Em andamento", "Concluído"] },
      { type: "image", image: "chamado-detalhe", alt: "Detalhe do chamado com status, responsável e histórico" },
      {
        type: "list",
        items: [
          "Mude o status conforme o atendimento avança; a conclusão registra a data e calcula o tempo.",
          "O histórico guarda cada alteração, com autor e data.",
          "Na lista, filtre por cliente, unidade, provedor, motivo, status e período, e exporte em CSV ou XLSX.",
        ],
      },
    ],
  },

  // ---------------------------------------------------------------- Mapa
  {
    slug: "usando-o-mapa-operacional",
    category: "mapa-operacional",
    title: "Usando o Mapa Operacional",
    summary: "Camadas, marcadores, agrupamentos, lista de locais e registros sem localização.",
    kind: "GUIDE",
    keywords: ["mapa", "marcadores", "agrupamento", "lista de locais", "camadas", "localização"],
    contexts: ["map"],
    related: ["coordenadas-e-mapa"],
    content: [
      { type: "image", image: "mapa", alt: "Mapa operacional com os botões Lista de locais (1) e Sem localização (2)" },
      {
        type: "list",
        items: [
          "**Camadas**: Unidades, Implantações e Atividades. Ligue e desligue no topo.",
          "**Marcadores**: mostram a unidade e os contadores de implantações e atividades; contorno vermelho indica atraso ou bloqueio.",
          "**Agrupamentos**: locais próximos viram um círculo com o total; clique para aproximar.",
          "**1 · Lista de locais**: os mesmos dados em lista, mesmo se o mapa não carregar.",
          "**2 · Sem localização**: registros sem coordenadas, com atalho para corrigir.",
        ],
      },
      { type: "callout", tone: "info", text: "O mapa base usa dados do OpenStreetMap. Se ele estiver indisponível, a MEGA avisa e os dados continuam acessíveis na lista." },
    ],
  },

  // ---------------------------------------------------------------- Relatórios
  {
    slug: "como-gerar-um-relatorio",
    category: "relatorios",
    title: "Como gerar um relatório",
    summary: "Escolha o relatório, aplique filtros e exporte em PDF ou Excel.",
    kind: "TUTORIAL",
    keywords: ["relatório", "gerar relatório", "exportar", "pdf", "excel", "indicadores"],
    contexts: ["reports"],
    related: ["entendendo-o-dashboard"],
    content: [
      {
        type: "steps",
        items: [
          { title: "Acesse Relatórios e escolha um relatório", text: "Eles estão organizados por Implantações, Atividades, Chamados, Diário de Obra e Unidades.", image: "relatorios-catalogo" },
          { title: "Aplique os filtros", text: "Período, cliente, implantação, responsável e status, conforme o relatório." },
          { title: "Exporte", text: "**1 · Exportar PDF** (com identificação da MEGA, filtros e paginação) ou **2 · Exportar Excel** (dados em tabela). No relatório geral, **3 · Colunas** escolhe os dados.", image: "relatorio-exportar" },
        ],
      },
      { type: "callout", tone: "info", text: "Você só vê os relatórios dos módulos que seu perfil acessa." },
    ],
  },

  // ---------------------------------------------------------------- Notificações
  {
    slug: "notificacoes",
    category: "notificacoes",
    title: "Notificações",
    summary: "O que gera aviso para você e como marcar como lido.",
    kind: "GUIDE",
    keywords: ["notificação", "aviso", "alerta", "lida", "não lida"],
    contexts: ["notifications"],
    content: [
      { type: "image", image: "notificacoes", alt: "Lista de notificações" },
      {
        type: "list",
        items: [
          "Implantação atribuída a você ou aguardando seu recebimento.",
          "Atividade atribuída a você como executor ou supervisor.",
          "Chamado atribuído a você ou com mudança de status.",
          "Diário enviado para sua análise, aprovado ou reprovado.",
        ],
      },
      { type: "paragraph", text: "O número ao lado de **Notificações** no menu mostra quantas não foram lidas. Clique numa notificação para abrir o registro." },
    ],
  },

  // ---------------------------------------------------------------- Configurações
  {
    slug: "usuarios-e-perfis-de-acesso",
    category: "configuracoes-e-usuarios",
    title: "Usuários e perfis de acesso",
    summary: "Como as permissões funcionam e onde cadastrar usuários e perfis.",
    kind: "TUTORIAL",
    keywords: ["usuário", "perfil", "permissão", "acesso", "administrador", "senha"],
    contexts: ["settings"],
    content: [
      { type: "image", image: "configuracoes", alt: "Tela de Configurações com os atalhos disponíveis" },
      { type: "heading", text: "Perfis de acesso" },
      { type: "paragraph", text: "Cada usuário tem um perfil, e o perfil define as permissões por módulo. Menu, botões, relatórios e ajuda seguem essas permissões." },
      { type: "image", image: "perfis-acesso", alt: "Lista de perfis de acesso" },
      { type: "heading", text: "Usuários" },
      { type: "image", image: "usuarios", alt: "Lista de usuários" },
      { type: "callout", tone: "warning", text: "Só é possível conceder permissões que o seu próprio perfil possui." },
    ],
  },
  {
    slug: "gerenciar-a-central-de-ajuda",
    category: "configuracoes-e-usuarios",
    title: "Como gerenciar a Central de Ajuda",
    summary: "Crie, edite, publique e arquive artigos e organize as categorias da documentação.",
    kind: "TUTORIAL",
    keywords: ["documentação", "artigo", "publicar", "editar ajuda", "categorias", "administrar"],
    requiredPermission: "HELP_MANAGE",
    related: ["como-usar-a-central-de-ajuda"],
    content: [
      {
        type: "steps",
        items: [
          { title: "Na Central de Ajuda, clique em Gerenciar documentação", text: "Disponível para quem tem a permissão **Gerenciar a Central de Ajuda**.", image: "ajuda-admin" },
          { title: "Clique em Novo artigo ou abra um existente", text: "Preencha título, descrição, categoria e formato. Palavras-chave melhoram a busca." },
          { title: "Monte o conteúdo em blocos", text: "Passo a passo com capturas, destaques, listas, fluxos e perguntas frequentes. Use **Pré-visualizar** para conferir.", image: "ajuda-editor" },
          { title: "Publique", text: "Só artigos publicados aparecem para os usuários. **Arquivar** tira o artigo da Central sem apagá-lo." },
        ],
      },
      { type: "callout", tone: "tip", title: "Ajuda contextual", text: "Em **Mostrar como ajuda nas telas**, marque onde o artigo deve aparecer pelo botão **Ajuda**." },
      { type: "callout", tone: "info", text: "Em **Categorias** você cria, ordena e desativa categorias, e pode restringir uma categoria ou artigo a quem acessa um módulo." },
    ],
  },
];
