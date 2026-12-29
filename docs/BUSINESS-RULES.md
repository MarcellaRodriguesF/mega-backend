# MEGA Platform — Regras de Negócio

Este documento registra as principais regras de negócio identificadas na operação da MEGA.

Quando uma regra ainda não estiver confirmada, ela deve ser marcada como:

`🟡 EM VALIDAÇÃO`

---

## Cliente

- Cliente representa a empresa ou organização atendida pela MEGA.
- Um cliente pode possuir unidades e implantações.
- Campos e regras definitivas ainda estão em validação.

---

## Unidade / Usina

- Representa uma unidade física relacionada à operação.
- Pode possuir localização, coordenadas, dados técnicos, conectividade, serviços, documentos e histórico.
- Coordenadas são importantes para identificar a localização da unidade.
- Nem toda implantação precisa estar vinculada a uma unidade.
- ✅ DECIDIDO (28/12/2026): quem gerencia unidades pode habilitar e desabilitar o monitoramento (ping) de uma conectividade. Habilitar exige um IP válido para verificar (IP público ou, na falta dele, IP WAN); a alteração fica na auditoria. O status online/offline só será exibido quando o worker de monitoramento estiver ativo no servidor (depende de confirmar ICMP); nada é simulado.

🟡 Tipos e campos obrigatórios ainda estão em validação.

---

## Implantação

- Representa um trabalho, projeto ou processo realizado pela MEGA.
- Pode estar relacionada a um cliente.
- Pode estar relacionada a uma unidade, mas isso não é obrigatório.
- Pode possuir etapas e atividades.
- Pode possuir responsável, equipe, documentos, evidências e histórico.

🟡 Tipos, campos obrigatórios e regras de conclusão ainda estão em validação.

---

## Etapa

- Representa um agrupamento ou fase dentro de uma implantação.
- Uma etapa pode possuir várias atividades.

Exemplo:

````text
Implantação
└── Instalação do sistema CFTV
    ├── Instalar câmeras
    ├── Instalar cabeamento
    └── Configurar NVR

    🟡 A nomenclatura e estrutura definitiva ainda estão em validação.
Atividade
- Representa uma tarefa ou trabalho a ser executado.
- Pode estar relacionada a uma implantação.
- Pode existir sem implantação.
- Pode possuir responsável, equipe, status, datas, quantidade, evolução, comentários e evidências.
- Uma atividade pode ser executada parcialmente.
- Uma mesma atividade pode aparecer em diferentes registros de execução.
🟡 Status, permissões e requisitos para conclusão ainda estão em validação.
Execução / RDO
- O RDO representa o que foi executado em determinado dia.
- RDO não é uma etapa da implantação.
- Uma atividade pode ser registrada em vários RDOs.
- A execução pode registrar quantidade realizada, evolução, profissionais, comentários e evidências.
🟡 Fluxo de criação, preenchimento, envio e aprovação ainda está em validação.
Chamados
- Chamado representa um problema, solicitação ou ocorrência.
- Atualmente foram identificados principalmente chamados relacionados à conectividade.
- Um chamado pode estar relacionado a cliente, unidade, provedor e responsável.
- Um chamado possui histórico de evolução.
🟡 Ainda precisa ser validado se chamados também serão utilizados para CFTV, equipamentos, manutenção e outras ocorrências.
Chamado x Atividade
🟡 Regra em validação:
Chamado
   ↓
Atividade(s) de resolução

Um chamado pode gerar uma ou mais atividades, mas ainda precisa ser confirmado se todo chamado obrigatoriamente terá uma atividade.
Profissional
- Representa uma pessoa que participa da operação.
- Pode possuir uma função, como Engenheiro, Técnico, Analista ou Líder Técnico.
- Um profissional não precisa necessariamente possuir acesso ao sistema.
Usuário
- Representa uma conta de acesso à plataforma.
- Possui credenciais e um perfil de acesso.
- Usuário e profissional são conceitos diferentes.
Função x Perfil de acesso
Função representa o papel operacional:
Engenheiro
Técnico
Analista
Líder Técnico
Gerente

Perfil de acesso representa as permissões no sistema:
Administrador
Engenheiro
Executor

Esses conceitos não devem ser tratados como equivalentes.
🟡 Perfis e permissões definitivos ainda estão em validação.
Equipes
🟡 Em validação:
- Como as equipes são formadas.
- Se são fixas ou montadas por implantação.
- Se um profissional pode pertencer a várias equipes.
- Como engenheiros se relacionam com as equipes.
- Se a equipe é vinculada à implantação ou à atividade.
Documentos x Evidências
Documento → arquivo utilizado como referência ou documentação formal.
Evidência → arquivo utilizado para comprovar uma execução ou ocorrência.
Exemplos de evidências:
- Fotos.
- Certificados.
- Registros de testes.
- Prints.
Requisitos para conclusão
🟡 Em validação:
Uma atividade poderá possuir requisitos específicos para ser concluída.
Exemplos:
Evidência obrigatória
Quantidade obrigatória
Comentário obrigatório
Aprovação obrigatória

Os requisitos podem variar de acordo com a atividade.
Histórico
A plataforma deve manter rastreabilidade das operações.
Podem fazer parte do histórico:
- Alterações de status.
- Alterações de responsáveis.
- Execuções.
- Comentários.
- Aprovações.
- Alterações relevantes.
🟡 O nível de auditoria ainda está em validação.
Princípio geral
Quando uma regra de negócio não estiver definida:
1. Não assumir.
2. Marcar como 🟡 EM VALIDAÇÃO.
3. Validar com a MEGA.
4. Somente depois transformar a regra em implementação definitiva.
A estrutura técnica deve representar a operação real da MEGA.

Assim os três arquivos ficam coerentes em tamanho:

```text
docs/
├── PROJECT-CONTEXT.md   → visão geral
├── BUSINESS-RULES.md    → regras do negócio
└── TECHNICAL.md         → regras técnicas
````

### Dados comerciais (incremento implementado)

- A previsão original de conclusão é opcional na abertura e preservada como referência comercial; alterações posteriores não a substituem.
- Observações comerciais são opcionais.
- Documentos podem ser classificados como proposta, contrato, cronograma de referência ou outro. A categoria não torna nenhum arquivo obrigatório.
- Remover um documento significa torná-lo indisponível e preservar seus metadados e evento de remoção para rastreabilidade.
- Campos obrigatórios e prazos ainda dependem de validação da MEGA.

### Passagem comercial e recebimento

- Implantações novas aguardam a atribuição de um responsável geral.
- A atribuição e a confirmação do recebimento são eventos separados; atribuir não significa que o responsável recebeu o trabalho.
- A atribuição envia notificação interna ao responsável. A implantação fica aguardando recebimento até a confirmação explícita.
- Reatribuir reinicia a confirmação de recebimento para o novo responsável.
- O responsável atribuído confirma o recebimento. Uma exceção exige permissão específica e justificativa registrada.
- O planejamento e a execução de atividades vinculadas ficam bloqueados até o recebimento.
- As permissões padrão de demonstração são iniciais; a matriz de acesso deve ser validada pela MEGA.

### Cronograma e previsao atual (implementacao em evolucao)

- Datas de atividade contam dias corridos incluindo inicio e fim; o backend calcula a duracao e rejeita inconsistencias.
- Dependencias sao relacionais e so permitem inicio quando todas as predecessoras estao concluidas. Ciclos e movimentacao de atividades relacionadas entre implantacoes sao bloqueados.
- A previsao operacional atual inicia com a previsao original quando informada; revisoes exigem justificativa e preservam anterior/novo valor no historico. A previsao comercial original continua imutavel pela edicao comum.
- A tela mostra uma linha do tempo basica de intervalos planejados. Escalas, dependencias visuais completas e criterios de risco gerencial seguem EM VALIDACAO.
- Importacao CSV estruturada possui pre-visualizacao e rejeita cronograma invalido sem gravacao parcial. Executores sao identificados por e-mail ativo; predecessoras usam a chave de importacao. XLSX, acompanhamento comercial dedicado, notificacoes de vencimento/risco e auditoria de todas as mutacoes permanecem pendentes.
- A primeira visão gerencial mede atraso somente quando a implantação está ativa e a previsão operacional atual passou; não existe classificador de risco porque o critério comercial ainda não foi definido.

### Central de Atividades (Entrega 2)

- A situação do prazo da atividade é calculada pela data planejada de conclusão, só para atividade não concluída e independente ou de implantação em andamento. Não existe "em risco".
- Concluir uma atividade exige as predecessoras concluídas, a mesma condição de início. Concluir uma atividade não iniciada continua permitido, como no comportamento anterior.
- 🟡 EM VALIDAÇÃO: bloquear iniciar/concluir atividades de implantação cancelada ou concluída. Implementado como guarda de consistência, alinhado à importação de cronograma, que já recusa implantação encerrada. Confirmar com a MEGA.
- 🟡 EM VALIDAÇÃO: se a conclusão direta, sem início registrado, deve continuar permitida ao supervisor/gestão.
- 🟡 EM VALIDAÇÃO: se o responsável geral pode iniciar/concluir atividades da sua implantação. Hoje não pode sem atribuição ou `ACTIVITIES_MANAGE`.
- 🟡 EM VALIDAÇÃO: se a visibilidade das atividades deve ser restrita por implantação/equipe. Hoje, quem tem `ACTIVITIES_ACCESS` vê todas.

### Segurança e administração (Entrega 3)

- Delegação: só se concede o que se possui. Ninguém altera o próprio perfil ou status, e o sistema não pode ficar sem um administrador ativo (gestão de usuários e de perfis). Essas regras limitam as permissões existentes sem criar uma matriz nova.
- 🟡 EM VALIDAÇÃO: a definição de "administrador" usada na proteção do último administrador (usuário ativo cujo perfil tem gestão de usuários **e** de perfis). Confirmar se é esse o critério da MEGA.
- 🟡 EM VALIDAÇÃO: isolamento por empresa/cliente. Hoje a plataforma é interna: quem tem a permissão de um módulo vê todos os registros. Se clientes ou parceiros receberem acesso, o escopo precisa ser definido antes.
- ✅ DECIDIDO (27/12/2026, adequação técnica — Entrega 1): distribuição das permissões novas por menor privilégio. ADMINISTRADOR tem todas. ENGENHEIRO: concluir implantação, ver e preencher diário, planejar atividades, designar responsável, documentos da implantação e confirmar recebimento; **não** aprova nem retifica diário. EXECUTOR: ver e preencher diário e confirmar recebimento. Retificar e ajustar evolução do diário, configurar o diário, gerenciar a Central de Ajuda, receber em nome do responsável, excluir chamado e consultar a auditoria ficam com o ADMINISTRADOR, que pode delegar pela tela de perfis.
- ✅ DECIDIDO (27/12/2026): ações administrativas críticas (usuários, perfis, permissões e cadastros de empresas, unidades, fornecedores e conectividades) ficam registradas na trilha de auditoria, que não pode ser alterada nem apagada.
- ✅ DECIDIDO (28/12/2026, preparação do piloto — Etapa B): **função profissional** (Engenheiro, Técnico, Eletricista...) é um cadastro dinâmico em Configurações, independente do perfil de acesso: não concede nem retira permissões. Gerencia quem administra usuários (permissão de usuários), sem permissão nova. Nome único (sem diferenciar acento e maiúsculas). Desativada, deixa de ser oferecida em novas seleções, mas quem já a tem continua com ela; só pode ser excluída sem usuários vinculados. Vincular, trocar e remover a função de um usuário fica na auditoria.
- ✅ DECIDIDO (28/12/2026): a função profissional aparece no cadastro e na lista de usuários, nos executores e supervisor das atividades, nos seletores de atribuição e de responsável, e na mão de obra do Diário de Obra (sugere a "Função" da linha ao escolher o usuário; o campo continua livre, como no modelo de relatório).
- ✅ DECIDIDO (Etapa D, 28/12/2026): somente o ADMINISTRADOR administra usuários, perfis/permissões e consulta a auditoria. Essas três permissões formam um pacote indivisível (um perfil tem todas ou nenhuma) e só quem tem o pacote o concede. O ENGENHEIRO mantém as responsabilidades operacionais, incluindo gerenciar as atividades da equipe, cancelar implantação e as configurações operacionais (templates, formulários, motivos de chamado). O EXECUTOR não recebe permissões administrativas.
- ✅ DECIDIDO (Etapa D): o EXECUTOR inicia e conclui somente atividades atribuídas a ele (como executor); o ENGENHEIRO (gestão da equipe) conclui atividades de qualquer executor; supervisores atribuídos com permissão de conclusão também concluem. Dependências e requisitos continuam valendo. Autor, data e hora do início e da conclusão ficam registrados.
- ✅ DECIDIDO (Etapa D): chamados aceitam anexos (fotos e documentos como evidência): PDF, imagens, TXT e Office, com tipo conferido pelo conteúdo. 🟡 Limites técnicos iniciais, a confirmar com a MEGA: 10 MB por arquivo (`FILE_MAX_SIZE_BYTES`) e 20 anexos por chamado. Consultar/baixar: quem acessa chamados; anexar: quem atualiza chamados; remover: quem anexou ou quem pode excluir chamados. Adições e remoções ficam no histórico do chamado. Documentos no Diário de Obra ficam fora do escopo; documentos técnicos seguem na implantação.
- 🟡 EM VALIDAÇÃO: tempo de sessão. O padrão atual é access de 15 min e sessão de 7 dias sem uso, renovada enquanto houver uso. Confirmar se há exigência de tempo máximo absoluto ou de encerramento por inatividade menor.

### Ciclo de vida da implantação (Entrega 4)

Classificação usada nesta entrega:

**Regras definidas e aplicadas**
- Estados: aguardando atribuição → aguardando recebimento → em andamento → concluída ou cancelada. Planejamento e execução só depois do recebimento (regra já existente).
- Previsão original imutável; revisões da previsão atual com justificativa (já existente).
- Alterações relevantes ficam no histórico, com autor, data e valores anteriores e novos.

**Comportamentos atuais preservados**
- Matriz de execução de atividades (Entrega 2): iniciar exige executor atribuído com `ACTIVITIES_EXECUTE`, concluir exige supervisor atribuído com `ACTIVITIES_COMPLETE`, e `ACTIVITIES_MANAGE` permite as duas ações.
- Concluir atividade sem iniciá-la continua permitido (Q6).
- O responsável geral não tem poderes automáticos sobre atividades, nem para concluir ou cancelar a implantação (Q4). O que ele faz depende das permissões do perfil dele.

**Proteções provisórias, até a decisão de negócio**
- 🟡 Q5: concluir a implantação exige estar em andamento e não ter nenhuma atividade pendente. Pode concluir quem tiver a permissão `IMPLEMENTATIONS_COMPLETE` (hoje só o ADMINISTRADOR). A MEGA decide quais perfis recebem a permissão e se a conclusão pode acontecer com pendências (por exemplo, com justificativa).
- 🟡 Q9: implantação concluída ou cancelada não aceita alterações de dados, responsável, previsão, planejamento ou execução, e não pode ser reaberta nem cancelada depois de concluída. Anexar documento continua permitido.
- 🟡 Q10: remover documento é só exclusão lógica (o arquivo é mantido). Não existe expurgo de arquivos até haver política de retenção.
- 🟡 Cancelamento: o motivo é opcional, porque a obrigatoriedade não foi definida.
- 🟡 Etapas: o início é registrado com a primeira atividade iniciada. A conclusão automática da etapa quando todas as atividades terminam não foi implementada, por não estar definida.

**Pendentes de decisão (Gustavo/MEGA)**
- Q4: poderes do responsável geral (concluir/cancelar a implantação, iniciar/concluir atividades, substituir executor).
- Q5: quem conclui atividades e implantações, e em que condições (exigir todas as atividades concluídas, aceitar pendências com justificativa, aprovação).
- Q6: concluir atividade sem iniciá-la.
- Q9: o que pode ser alterado após cancelamento ou conclusão; reabertura.
- Q10: retenção, prazo e exclusão física de documentos.

### Notificações (Entrega 5)

- Notificação comunica; o histórico registra. Os dois são gravados juntos, na mesma operação.
- O autor de uma ação não é notificado sobre ela. Usuários inativos e sem acesso ao módulo não recebem.
- 🟡 EM VALIDAÇÃO: quem são os "envolvidos" avisados no cancelamento e na conclusão. Implementado como responsável geral, quem o atribuiu e os executores e supervisores das atividades.
- 🟡 EM VALIDAÇÃO: chamados avisam o responsável (atribuição/troca) e, na mudança de status, o responsável e quem abriu o chamado.
- 🟡 Notificações automáticas: infraestrutura pronta e **desligada**. Falta a MEGA definir, para cada aviso:
  - atividade próxima do vencimento: quantos dias antes e para quem;
  - atividade atrasada: para quem e se repete;
  - implantação com previsão vencida: para quem e se repete;
  - aguardando recebimento: depois de quantos dias e para quem;
  - quando parar de avisar, além do fim da condição (conclusão, cancelamento ou nova data).

### Diário de Obra (26/12/2026)

Regras completas e status em `docs/DAILY-REPORTS-MODULE.md`.

**Definidas pela solicitação do módulo**
- Número único geral, sem duplicidade (decisão de 27/12/2026).
- Cliente e implantação opcionais; "Obra / serviço" em texto livre opcional (decisão de 27/12/2026).
- Sem limite de diários por dia (decisão de 27/12/2026).
- Fluxo: rascunho → em preenchimento → em análise → aprovado ou reprovado; aprovado só muda por retificação, com justificativa e histórico. Reprovação exige justificativa.
- O diário não altera o planejamento nem o status das atividades planejadas.
- Evolução calculada pelas quantidades quando houver base; ajuste manual só com permissão específica.
- Com implantação vinculada: abertura e preenchimento só com ela recebida e não encerrada (mesma regra da execução).

**🟡 EM VALIDAÇÃO**
- Bloqueio de data futura.
- Requisitos para envio (clima manhã/tarde e ao menos uma atividade).
- Evolução por lançamento ou acumulada entre dias.
- Segregação entre autor e aprovador.
- Distribuição das permissões do módulo entre os perfis.
- Assinatura digital (hoje: campos para assinatura física no PDF).
- Isolamento por empresa (hoje: filtros por cliente/implantação; não há vínculo usuário–empresa).
- Notificação de envio de diário sem implantação (hoje: ninguém é notificado).

### Dashboard e Relatórios (27/12/2026)

Detalhes em `docs/DASHBOARD-MAP-REPORTS.md`.

**Definidas (27/12/2026)**
- Só indicadores com dado real; os sem dado não aparecem.
- Escopo por permissão de módulo; "Minha visão" é recorte de conveniência.
- "Cliente" = "Empresa" (mesmo cadastro); "Obra" = implantação.

**🟡 EM VALIDAÇÃO**
- Prioridade, prazo/SLA e "aguardando retorno" em chamados (não existem no modelo).
- Registro de "ocorrências" no diário (hoje o sinal é atividade suspensa/não executada).
- Janela de "vence em breve" (7 dias) e de "obra sem diário recente" (7 dias).
- Quem é "gestor" para a visão padrão (hoje: `ACTIVITIES_MANAGE`, `IMPLEMENTATIONS_ASSIGN_RESPONSIBLE` ou `DAILY_REPORTS_APPROVE`).
- Vínculo de chamados com implantação (o filtro de implantação não se aplica a chamados).
- Tempo de atendimento/resolução em horas corridas (não há calendário de atendimento).

### Central de Ajuda e CNPJ (28/12/2026)

**Definidas**
- Ajuda visível a todos os autenticados; categoria/artigo podem exigir a permissão de um módulo. Administração com `HELP_MANAGE`.
- Artigo publicado não é excluído, só arquivado.
- A consulta de CNPJ nunca grava o cliente; situação diferente de Ativa não bloqueia o cadastro.
- Só os campos existentes são preenchidos pela consulta (decisão de 27/12/2026).

**🟡 EM VALIDAÇÃO**
- Quem recebe `HELP_MANAGE` além do administrador.
- Gravar no cliente situação cadastral, CNAE, porte, telefone e e-mail (hoje só exibidos).
- Contratar uma fonte de CNPJ com SLA para produção (as gratuitas não garantem disponibilidade).

### Login e recuperação de senha (28/12/2026)

**Definidas**
- Recuperação por link enviado ao e-mail cadastrado, válido por 60 minutos e de uso único; a redefinição encerra as sessões abertas.
- "Manter conectado" marcado por padrão (mantém o comportamento anterior de 7 dias).

**🟡 EM VALIDAÇÃO**
- Provedor de e-mail e remetente oficiais da MEGA.
- Política de senha mais forte (hoje 8 a 100 caracteres, igual ao cadastro).
