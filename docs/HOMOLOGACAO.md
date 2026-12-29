# Ambiente de homologação (piloto)

Situação: **preparado e ensaiado localmente, não implantado.** Nada foi feito em
servidor, DNS, proxy ou HTTPS. Cada passo marcado com 🔒 depende de autorização
explícita. A homologação **não está pronta** enquanto faltarem: acesso e
inspeção do servidor, domínio/HTTPS, banco e armazenamento no servidor, conta
SMTP e a lista de participantes.

## 1. Arquitetura

Servidor dedicado (HostGator), subdomínio próprio, frontend e API **na mesma
origem** — `https://homolog.<dominio-da-mega>`:

```
Internet ──HTTPS──> proxy reverso (Nginx, ou Apache se o servidor usar cPanel)
                     ├─ /       → frontend Next.js (127.0.0.1:3001)
                     └─ /api/   → API Express     (127.0.0.1:3333)
Processos independentes (systemd): API · frontend · worker de notificações
PostgreSQL local: banco mega_homolog (exclusivo; nome deve terminar em _homolog)
Arquivos privados: /srv/mega-homolog/storage   Backups: /srv/mega-homolog/backups
```

Modelos prontos (não instalados): `deploy/env/*.example`, `deploy/systemd/*.service`,
`deploy/nginx/mega-homolog.conf`, `deploy/backup/*.sh`.

Por que a mesma origem: cookies `httpOnly` + `Secure` + `SameSite=Lax`,
`originGuard` e CORP `same-site` funcionam sem CORS entre domínios; o frontend
usa `NEXT_PUBLIC_API_URL=/api/v1`. Portas 3001/3333 só em 127.0.0.1.

## 2. Inspeção do servidor (somente leitura) — primeiro passo

O script **não instala, não altera e não pede senha** (`sudo -n`: só registra
"sem permissão" se não houver sudo sem senha). Conferido nesta etapa: nenhum
comando de escrita.

```bash
# Na sua máquina: copiar o script para o servidor (substitua usuário e host)
scp mega-backend/deploy/inspect-server.sh <usuario>@<ip-ou-host>:~/
# Conectar e executar (gera um arquivo de texto, sem alterar nada)
ssh <usuario>@<ip-ou-host>
bash ~/inspect-server.sh > ~/inspecao-mega.txt 2>&1
exit
# Trazer o relatório e revisar antes de compartilhar (contém IPs e versões, nenhuma senha)
scp <usuario>@<ip-ou-host>:~/inspecao-mega.txt .
```

O que vamos decidir com o relatório:

| Item | Por que importa | Decisão |
|---|---|---|
| Sistema e cPanel/WHM | Com cPanel, o proxy é Apache/EasyApache e o HTTPS via AutoSSL | Nginx próprio x proxy do cPanel |
| root/sudo | Instalar Node, criar usuário `mega`, serviços systemd | Quem executa a implantação |
| CPU, memória, disco | API + frontend + PostgreSQL + arquivos e backups | Capacidade para o piloto |
| Node.js (versão) | API e build exigem Node 20+ (usamos 24) | Instalar/atualizar ou usar nvm |
| PostgreSQL (versão, serviço, porta) | Banco exclusivo `mega_homolog` | Usar o existente ou instalar |
| Nginx/Apache, certbot, portas 80/443 em uso | Proxy reverso e certificado | Como publicar o subdomínio |
| Firewall (ufw/firewalld/CSF) | Só 80/443/SSH expostos | Regras necessárias |
| DNS e saída HTTPS | Certificado e e-mail | Pendências de rede |
| **ICMP para usuário comum** | Monitoramento por ping sem root | Viabilidade do monitoramento (seção 9) |
| Diretórios graváveis e espaço | Storage e backups fora da pasta pública | Caminhos finais |
| cron/systemd timers | Agendar backup | Mecanismo de agendamento |

## 3. Variáveis de ambiente

API: `deploy/env/api.homolog.env.example` → `/srv/mega-homolog/api/.env`
(permissão 600, dono `mega`). Frontend (build): `deploy/env/web.homolog.env.example`.
Segredos **exclusivos** da homologação (nunca os de desenvolvimento/produção):

- `NODE_ENV=production` e `MEGA_ENV=homolog`;
- `JWT_ACCESS_SECRET` ≠ `JWT_REFRESH_SECRET`, ≥ 32 caracteres (a API não sobe sem isso);
- `CORS_ORIGINS` = `APP_URL` = `https://homolog.<dominio>`, `COOKIE_SECURE=true`, `TRUST_PROXY=1`;
- `DATABASE_URL` do banco `mega_homolog` com usuário próprio (sem superuser);
- `FILE_STORAGE_PATH=/srv/mega-homolog/storage`, `FILE_MAX_SIZE_BYTES=10485760`.

## 4. E-mail (recuperação de senha e primeiro acesso)

Dados a obter com a MEGA (conta institucional dedicada, não pessoal):
`SMTP_HOST`, `SMTP_PORT` (587 STARTTLS ou 465 TLS → `SMTP_SECURE=true`),
`SMTP_USER`, `SMTP_PASSWORD` (senha de aplicativo, se exigida), `MAIL_FROM`
com SPF/DKIM configurados no domínio, e porta SMTP de saída liberada no servidor.
Sem SMTP em produção a API recusa o envio (não grava e-mails em disco).

## 5. Banco, dados fictícios e contas do piloto (🔒 no servidor)

Ensaiado localmente em banco descartável `mega_ensaio_homolog` (removido):

```bash
cd /srv/mega-homolog/api            # código da API já publicado e com npm ci
set -a; . ./.env; set +a            # carrega DATABASE_URL, MEGA_ENV, FILE_STORAGE_PATH...
npx prisma migrate deploy           # 34 migrations
npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code   # 0 = schema igual
SEED_ADMIN_EMAIL=<admin@dominio> SEED_ADMIN_PASSWORD=<senha-forte-temporaria> npx tsx prisma/seed.ts
SEED_DEMO_TARGET=homolog npx tsx prisma/seed-demo.ts        # operação fictícia realista
npx tsx scripts/pilot-users.ts participantes.json --confirm mega_homolog
```

- Seeds só rodam com `MEGA_ENV=homolog` em banco terminado em `_homolog`.
- Perfis criados pelo seed: ADMINISTRADOR 49, ENGENHEIRO 39, EXECUTOR 17 —
  **mesma matriz que o banco `mega` terá após as migrations**.
- Dados fictícios: 9 implantações em vários estados, chamados com anexos,
  documentos, cronogramas, histórico, 9 diários de obra em todo o fluxo de
  aprovação e funções profissionais (detalhes em `docs/SEEDS.md`). Central de
  Ajuda: `npx tsx prisma/seed-help.ts` (alvo padrão = `DATABASE_URL`). Os 13 personagens fictícios ficam **inativos** com
  senha aleatória descartada (só histórico): nenhuma conta compartilhada.
- Participantes: arquivo JSON fora do Git (modelo `deploy/participants.example.json`;
  `*participants*.json` está no `.gitignore`). Contas individuais, idempotente
  (e-mail existente é pulado), senha inicial aleatória nunca exibida. Cada
  participante acessa `https://homolog.<dominio>/forgot-password`, recebe o link
  de uso único por e-mail e define a própria senha.
- Administrador inicial: sem `SEED_ADMIN_PASSWORD`, a senha é aleatória e descartada e ele define a
  própria pelo link de "Esqueci minha senha". **A recuperação de senha depende do SMTP (seção 4).**
  Não há troca obrigatória de senha no primeiro acesso (decisão de 29/12/2026).

## 6. Processos, healthcheck e diagnóstico (🔒 no servidor)

- systemd: `mega-homolog-api`, `mega-homolog-web`, `mega-homolog-worker-notifications`
  (reinício automático; SIGTERM com encerramento gracioso: API 10 s, worker 30 s).
- `GET /api/v1/health` (processo vivo) e `GET /api/v1/health/ready` (banco +
  armazenamento + não encerrando; 503 se não pronto) — usar no monitoramento externo.
- Logs: JSON por linha no journald.
  - `journalctl -u mega-homolog-api -f` (tempo real)
  - `journalctl -u mega-homolog-api --since "1 hour ago" | grep '"level":"error"'`
  - `systemctl status mega-homolog-api mega-homolog-web mega-homolog-worker-notifications`
  - `curl -s https://homolog.<dominio>/api/v1/health/ready`
- Os logs não registram senhas, tokens, cookies ou corpos de requisição.

## 7. Backup e restauração (ensaiados localmente)

- `deploy/backup/mega-backup.sh`: `pg_dump` (formato custom) + pacote do
  storage + contagem das tabelas principais + `SHA256SUMS`; verifica a
  integridade antes de aceitar; retenção por `RETENTION_DAYS` (padrão 14).
- `deploy/backup/mega-restore-check.sh`: restaura em banco **descartável**
  `<banco>_restorecheck`, compara contagens e arquivos e remove tudo ao sair.
- Ensaio local: backup de 270 KB, restauração com contagens idênticas
  (9 tabelas) e 16 arquivos; backup corrompido foi rejeitado (checksum).
- 🔒 Agendar diariamente (cron/systemd timer) e rodar a prova de restauração
  pelo menos uma vez por semana. Guardar uma cópia fora do servidor.
- Restaurar sobre o banco real é destrutivo e exige autorização.

## 8. Notificações automáticas

Worker independente da API (`dist/workers/notifications.worker.js`). Validado em
dados realistas (cópia descartável): 1ª execução criou 42 avisos; 2ª, nenhum
(sem duplicidade); duas instâncias simultâneas → uma processou, a outra foi
ignorada (advisory lock). Falha de uma regra não impede as demais; usuários
inativos e sem acesso ao módulo não recebem.

Estratégia de destinatários (já implementada, sem regra nova): baseada em quem
responde pelo item — `EXECUTOR`/`SUPERVISOR` atribuídos à atividade,
`RESPONSIBLE` (responsável geral da implantação) e `ASSIGNER` (quem o
atribuiu). **Todas desligadas** até a MEGA decidir:

| Regra | O que a MEGA precisa definir | Sugestão para discussão (não ativada) |
|---|---|---|
| Atividade perto do prazo | dias de antecedência; quem recebe | 2 dias; EXECUTOR |
| Atividade atrasada | quem recebe; se repete | EXECUTOR,RESPONSIBLE; uma vez |
| Implantação atrasada | quem recebe | RESPONSIBLE |
| Recebimento pendente | dias aguardando; quem recebe | 2 dias; RESPONSIBLE,ASSIGNER |

As notificações por evento (atribuições, mudanças de status, conclusões,
chamados) já funcionam sem configuração.

## 9. Monitoramento de conectividade — o que falta

Hoje: o usuário com gestão de unidades liga/desliga `monitoringEnabled`; a API
exige IP válido (público ou WAN) e registra na auditoria. **Não há verificação
real ainda** (nenhum status é simulado). Falta, e depende do servidor:

1. Confirmar na inspeção que um usuário comum executa `ping` (capability
   `cap_net_raw` no binário ou `net.ipv4.ping_group_range` incluindo o grupo do
   serviço). Sem isso, não implementar (regra definida).
2. Migration aditiva: `monitoring_status` (ONLINE/OFFLINE/DESCONHECIDO) e
   `monitoring_checked_at` na conectividade — só estado atual, sem histórico.
3. Worker próprio (`mega-homolog-worker-monitoring`, mesmo runtime e trava do
   worker de notificações): alvo só via `monitoringTargetIp` (`net.isIP`),
   `execFile("ping", ["-c","1","-W","2", ip])` sem shell, timeout e limite de
   concorrência; falha do worker não afeta a API.
4. Exibir status e última verificação na unidade, conectividade e mapa.
Zabbix e histórico de métricas ficam fora desta fase.

## 10. Passos de implantação (todos 🔒)

1. Inspeção (seção 2) e decisão de capacidade/proxy.
2. Usuário `mega`, diretórios `/srv/mega-homolog/{api,web,storage,backups}`.
3. Banco e usuário `mega_homolog`; migrations; seeds; participantes (seção 5).
4. Builds (`npm ci && npm run build` na API e no frontend com o `.env` de build).
5. Serviços systemd (seção 6) e proxy/HTTPS no subdomínio.
6. Backup agendado + primeira prova de restauração (seção 7).
7. Verificação: `/api/v1/health/ready` = 200, login dos participantes,
   suíte E2E com `E2E_TARGET=homolog` usando contas de teste próprias.

## 11. Sequência das migrations

Nomes de migrations aplicadas não mudam; toda migration nova usa prefixo maior
que o da última (hoje `20261229140000_access_management_admin_only`). Observação
registrada: no `mega`, `20261127021627_shared_company_provider_documents` tem
checksum diferente do arquivo (edição cosmética; estrutura idêntica). Não editar
o arquivo nem o registro em `_prisma_migrations`.
