-- Entrega 4: permissão para concluir implantações.
-- Nenhuma tabela é alterada; só dados do catálogo de permissões.
BEGIN;

INSERT INTO "permissions" ("id", "code", "name", "description", "module", "created_at", "updated_at")
VALUES (
  gen_random_uuid(),
  'IMPLEMENTATIONS_COMPLETE',
  'Concluir implantações',
  'Permite concluir implantações em andamento sem atividades pendentes',
  'IMPLEMENTATIONS',
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
)
ON CONFLICT ("code") DO NOTHING;

-- Perfis que já possuem TODAS as demais permissões do catálogo (acesso total,
-- na prática o ADMINISTRADOR) recebem a nova. Sem isso ninguém poderia
-- concedê-la: pela regra de delegação (Entrega 3), só se concede o que se
-- possui. Quais outros perfis podem concluir é decisão de negócio (Q5) e é
-- feita pela tela de perfis.
INSERT INTO "profile_permissions" ("id", "access_profile_id", "permission_id", "created_at")
SELECT gen_random_uuid(), ap."id", np."id", CURRENT_TIMESTAMP
FROM "access_profiles" ap
CROSS JOIN "permissions" np
WHERE np."code" = 'IMPLEMENTATIONS_COMPLETE'
  AND NOT EXISTS (
    SELECT 1
    FROM "permissions" p
    WHERE p."code" <> 'IMPLEMENTATIONS_COMPLETE'
      AND NOT EXISTS (
        SELECT 1 FROM "profile_permissions" pp
        WHERE pp."access_profile_id" = ap."id" AND pp."permission_id" = p."id"
      )
  )
ON CONFLICT ("access_profile_id", "permission_id") DO NOTHING;

COMMIT;
