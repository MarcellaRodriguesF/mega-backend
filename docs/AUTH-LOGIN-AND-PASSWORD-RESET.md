# Login e recuperação de senha (28/12/2026)

## Autenticação (sem segundo sistema)

O login continua o mesmo: e-mail e senha (bcrypt), sessões em `auth_sessions`,
access token de 15 min e refresh de 7 dias em cookies httpOnly, refresh de uso
único com detecção de reutilização e limite de tentativas por IP e por conta.

**Manter conectado** (marcado por padrão = comportamento anterior): desmarcado,
os cookies são da sessão do navegador (sem `Max-Age`) e somem ao fechar o
navegador. A escolha viaja assinada no refresh token (`pst`), então as
renovações mantêm o mesmo tipo de cookie. Tokens antigos sem `pst` valem como
persistentes. O prazo no servidor não muda.

## Serviço de e-mail (`src/shared/email`)

- Nodemailer (MIT-0) com SMTP configurado por variável de ambiente; funciona
  com qualquer provedor. Credenciais só no servidor.
- Sem `SMTP_HOST`, fora de produção: a mensagem real (MIME completo, com a
  logo embutida) é gravada em `<FILE_STORAGE_PATH>/mail-outbox/*.eml`, pasta
  ignorada pelo Git. O log mostra só o caminho do arquivo.
- Sem `SMTP_HOST` em produção: `POST /auth/forgot-password` responde 503
  `EMAIL_NOT_CONFIGURED` para qualquer e-mail (não revela contas).
- Modelos: `templates/layout.ts` (identidade MEGA) e `templates/password-reset.ts`
  (redefinição e aviso de senha alterada).

### Como ativar o envio real

1. Escolha um provedor com domínio da MEGA verificado (SPF, DKIM e DMARC
   configurados no DNS do domínio), por exemplo o Google Workspace ou o
   Microsoft 365 já usados pela empresa, ou um serviço transacional (Amazon SES,
   Resend, Brevo).
2. Crie uma credencial SMTP exclusiva para a plataforma (senha de app ou chave
   SMTP do provedor).
3. Preencha `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`,
   `SMTP_PASSWORD`, `MAIL_FROM` e `APP_URL` no ambiente do servidor.
4. Faça uma solicitação em `/forgot-password` com um usuário real e confira a
   chegada (e a caixa de spam).

## Recuperação de senha

| Rota (pública) | Função |
|---|---|
| `POST /api/v1/auth/forgot-password` `{email}` | 202 com mensagem genérica, exista ou não a conta |
| `POST /api/v1/auth/reset-password/verify` `{token}` | Confere o link antes do formulário (não consome) |
| `POST /api/v1/auth/reset-password` `{token, password, passwordConfirmation}` | Redefine a senha |

Banco: migration `20261228120000_password_reset` (só cria `password_reset_tokens`).
Aplicada em `mega_test` e `mega_demo`; **pendente em `mega`**
(`npm run db:backup` e depois `npx prisma migrate deploy`).

Segurança:
- Token de 256 bits (`crypto.randomBytes`), base64url; no banco só o SHA-256.
- Validade de 60 min (configurável), uso único, consumo atômico (duas
  redefinições simultâneas não passam). Um pedido novo invalida os anteriores.
- Redefinir invalida os demais tokens do usuário e revoga todas as sessões
  (`PASSWORD_CHANGED`). Um aviso de "senha alterada" é enviado ao dono.
- Não enumera contas: resposta e tempo iguais (o e-mail sai fora da resposta);
  conta inexistente, inativa ou acima do limite não recebe nada.
- Limites: 10 solicitações por IP em 15 min (429); 3 por conta em 15 min
  (silencioso); 30 tentativas de verificação/redefinição por IP em 15 min.
- Política de senha igual à do cadastro de usuários (8 a 100 caracteres).
- Tokens e links nunca vão para os logs. A página de redefinição tira o token
  da barra de endereço, não é indexada e não envia Referer.

## Frontend

- `/login` (nova tela), `/forgot-password` e `/reset-password`: públicas, na
  mesma estrutura visual (`features/auth/components/AuthShell`).
- Quem já está autenticado e abre `/login` vai para `/dashboard` (ou `next`).
- Componentes reutilizados: Input (com mostrar/ocultar senha), Button (com
  carregamento), CheckBoxInput, PageState, ícones Phosphor, tokens de cor.
