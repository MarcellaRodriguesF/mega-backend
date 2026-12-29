# Roteiro: aplicação das migrations pendentes no banco `mega`

> **Não execute sem autorização explícita da responsável pelo projeto.**
> Este roteiro foi ensaiado numa cópia anonimizada do `mega` em 27/12/2026
> (resultado: aprovado). Repita o ensaio imediatamente antes da aplicação.

## O que será aplicado (12 migrations)

| Migration | Efeito | Risco aos dados existentes |
|---|---|---|
| `20261217180000_auth_sessions` | Cria `auth_sessions` | Nenhum. **Todos precisam entrar de novo uma vez** (tokens antigos não têm sessão). |
| `20261218090000_implementation_complete_permission` | Permissão `IMPLEMENTATIONS_COMPLETE` | Nenhum (só insere). |
| `20261226100000_daily_reports` | Tabelas do Diário de Obra, 4 condições climáticas, 6 permissões | Nenhum (só cria e insere). |
| `20261227100000_daily_reports_optional_links` | Ajusta índices/colunas das tabelas do Diário | Nenhum: só toca tabelas do Diário, criadas vazias no mesmo lote. |
| `20261228100000_help_center` | Tabelas da Central de Ajuda, permissão `HELP_MANAGE` | Nenhum. |
| `20261228120000_password_reset` | Cria `password_reset_tokens` | Nenhum. |
| `20261229090000_admin_audit_logs` | Tabela `audit_logs` (somente inserção) e permissão `AUDIT_LOGS_ACCESS` | Nenhum. |
| `20261229100000_profile_permission_grants` | Concede as permissões novas e as 6 que nenhum perfil tinha | Só adiciona vínculos de perfil; nunca remove. |
| `20261229110000_professional_functions` | Tabela `professional_functions` e coluna opcional `users.professional_function_id` | Nenhum: coluna nula para todos os usuários; não cria nem concede permissões. |
| `20261229120000_activity_execution_authors` | Colunas opcionais `started_by_id`/`completed_by_id` em `activities` | Nenhum: nulas para o histórico existente. |
| `20261229130000_ticket_attachments` | Tabela `ticket_attachments` (anexos de chamados) | Nenhum (tabela nova). |
| `20261229140000_access_management_admin_only` | Retira gestão de usuários, de perfis e auditoria de todo perfil que não seja o ADMINISTRADOR (no `mega`: o ENGENHEIRO perde `USERS_ACCESS` e `ACCESS_PROFILES_ACCESS`) | Remove 2 vínculos de perfil (decisão da Etapa D). Aborta sem alterar nada se não houver ADMINISTRADOR ativo. |

Resultado esperado no ensaio: catálogo 40 → 49 permissões; ADMINISTRADOR
34 → 49 (todas), ENGENHEIRO 34 → 39 (+7 operacionais, − gestão de usuários e de
perfis), EXECUTOR 14 → 17; vínculos 82 → 105; nenhuma permissão sem perfil;
nenhum perfil além do ADMINISTRADOR com gestão de acessos; nenhuma outra tabela
existente alterada; schema igual ao `schema.prisma`.
Último ensaio aprovado: 28/12/2026, com as 12 migrations (16/16 verificações pela
API; banco de ensaio removido e remoção confirmada).

### Sequência e integridade do histórico

- Os nomes das migrations já aplicadas não são alterados. Toda migration nova
  usa um prefixo maior que o da última existente (o prefixo é uma sequência,
  não a data de criação).
- Checksums conferidos em 28/12/2026: `mega_test` e `mega_demo` idênticos ao
  repositório. No `mega`, `20261127021627_shared_company_provider_documents`
  tem checksum diferente do arquivo: a edição foi feita depois de aplicada e é
  apenas cosmética (colunas, índices e chaves estrangeiras conferidos, iguais
  aos do `mega_test`). `migrate deploy` não valida checksums de migrations já
  aplicadas e o ensaio passou. **Não** editar o arquivo nem o registro em
  `_prisma_migrations`; nunca rodar `migrate dev` contra o `mega`.

## Pré-requisitos

- Autorização explícita registrada.
- Janela combinada: ao publicar o código novo, todos os usuários entram de novo.
- `DATABASE_URL` apontando para o `mega` (confira com o passo 1).
- `pg_dump`/`pg_restore` 18 no PATH (ou `PG_BIN`).
- Código desta entrega no servidor, mas a API **ainda na versão anterior** ou parada.
  As migrations são aditivas: a versão anterior continua funcionando com o schema novo.

## Passo a passo

### 1. Conferir o alvo e o que está pendente (leitura)

```bash
npx prisma migrate status
```

Deve listar exatamente as 8 migrations acima como pendentes, e o banco `mega`.

### 2. Repetir o ensaio na cópia anonimizada

```bash
npm run db:rehearsal -- run --confirm mega_rehearsal
```

Deve terminar com `RESULTADO: ensaio aprovado.` e `Banco mega_rehearsal removido`.
Se falhar, **pare**.

### 3. Backup e prova de restauração

```bash
npx tsx scripts/db-backup.ts
```

Gera `backups/mega-AAAAMMDD-HHMMSS.dump` (fora do Git). Prove que ele restaura,
num banco descartável:

```bash
createdb -h <host> -p <porta> -U <usuario> mega_restorecheck_rehearsal
pg_restore --no-owner -h <host> -p <porta> -U <usuario> -d mega_restorecheck_rehearsal backups/<arquivo>.dump
psql -h <host> -p <porta> -U <usuario> -d mega_restorecheck_rehearsal -c "select count(*) from users; select count(*) from implementations; select count(*) from _prisma_migrations;"
dropdb -h <host> -p <porta> -U <usuario> mega_restorecheck_rehearsal
```

As contagens devem bater com o `mega`. Guarde o arquivo até a validação final.

### 4. Aplicar

```bash
npx prisma migrate deploy
```

Deve mostrar `Applying migration` para as 8 e `All migrations have been successfully applied.`

### 5. Verificar (leitura)

```bash
npx prisma migrate status        # "Database schema is up to date!"
npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code   # código 0
```

```sql
-- permissões por perfil (esperado: ADMINISTRADOR 49, ENGENHEIRO 39, EXECUTOR 17)
SELECT ap.name, count(pp.id) FROM access_profiles ap
LEFT JOIN profile_permissions pp ON pp.access_profile_id = ap.id GROUP BY ap.name ORDER BY ap.name;

-- permissões sem nenhum perfil (esperado: nenhuma linha)
SELECT code FROM permissions p
WHERE NOT EXISTS (SELECT 1 FROM profile_permissions pp WHERE pp.permission_id = p.id);

-- ENGENHEIRO não aprova nem retifica diário (esperado: nenhuma linha)
SELECT p.code FROM profile_permissions pp
JOIN access_profiles ap ON ap.id = pp.access_profile_id JOIN permissions p ON p.id = pp.permission_id
WHERE ap.name = 'ENGENHEIRO' AND p.code IN ('DAILY_REPORTS_APPROVE', 'DAILY_REPORTS_RECTIFY', 'AUDIT_LOGS_ACCESS');

-- gestão de acessos só no ADMINISTRADOR (esperado: nenhuma linha)
SELECT ap.name, p.code FROM profile_permissions pp
JOIN access_profiles ap ON ap.id = pp.access_profile_id JOIN permissions p ON p.id = pp.permission_id
WHERE ap.name <> 'ADMINISTRADOR' AND p.code IN ('USERS_ACCESS', 'ACCESS_PROFILES_ACCESS', 'AUDIT_LOGS_ACCESS');

-- funções profissionais: tabela vazia e nenhum usuário vinculado (esperado: 0 e 0)
SELECT (SELECT count(*) FROM professional_functions) AS funcoes,
       (SELECT count(*) FROM users WHERE professional_function_id IS NOT NULL) AS usuarios_vinculados;
```

### 6. Publicar o código e testar

1. Em produção, defina segredos JWT novos (≥ 32 caracteres, diferentes entre si); sem isso a API recusa subir.
2. Suba a API desta entrega.
3. Teste manualmente: login de um ADMINISTRADOR; abrir Diário de Obra e Central de Ajuda; editar um usuário de teste e conferir `GET /api/v1/audit-logs`; login de um ENGENHEIRO (vê o Diário e não aprova).

## Reversão

As migrations não alteram dados existentes. Se algo der errado **antes** de
publicar o código, a versão anterior da API continua funcionando com o schema
novo, e a reversão pode esperar uma análise.

Reversão completa (destrutiva: perde o que foi gravado depois do backup):

```bash
pg_restore --clean --if-exists --no-owner -h <host> -p <porta> -U <usuario> -d mega backups/<arquivo>.dump
```

Só com nova autorização e com a API parada.
