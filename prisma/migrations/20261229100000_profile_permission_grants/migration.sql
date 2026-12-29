-- Entrega 1 (adequação técnica): concessão das permissões que nenhum perfil
-- possuía no banco principal.
--
-- Motivo: as migrations anteriores só concediam permissões novas a perfis que
-- já tinham TODAS as demais. No banco principal nenhum perfil cumpria essa
-- condição, e pela regra de delegação (só se concede o que se possui) ninguém
-- conseguiria concedê-las pela tela.
--
-- Distribuição aprovada (menor privilégio):
--   ADMINISTRADOR: todas as listadas abaixo.
--   ENGENHEIRO: concluir implantação, ver e preencher diário, planejar
--     atividades, designar responsável, documentos da implantação e confirmar
--     recebimento. NÃO recebe aprovar/retificar diário, ajustar evolução,
--     configurar diário, Central de Ajuda, receber em nome de outro, excluir
--     chamado nem consultar auditoria.
--   EXECUTOR: ver e preencher diário e confirmar recebimento.
--
-- Garantias: só insere; nunca remove permissões nem vínculos; idempotente
-- (ON CONFLICT DO NOTHING); perfis inexistentes são ignorados; não altera
-- usuários.

-- 1) Permissões do catálogo que, no banco principal, foram criadas fora das
--    migrations (sincronização do seed). Garantem que um banco criado só com
--    migrations tenha o mesmo catálogo. Já existentes não são alteradas.
INSERT INTO "permissions" ("id", "code", "name", "description", "module", "created_at", "updated_at") VALUES
  (gen_random_uuid(), 'IMPLEMENTATIONS_MANAGE_DOCUMENTS', 'Gerenciar documentos da implantação', 'Permite anexar e remover documentos de implantações', 'IMPLEMENTATIONS', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'IMPLEMENTATIONS_ASSIGN_RESPONSIBLE', 'Atribuir responsável de implantação', 'Permite atribuir e reatribuir o responsável geral', 'IMPLEMENTATIONS', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'IMPLEMENTATIONS_RECEIVE', 'Confirmar recebimento da implantação', 'Permite ao responsável confirmar o recebimento', 'IMPLEMENTATIONS', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'IMPLEMENTATIONS_RECEIVE_OVERRIDE', 'Confirmar recebimento em nome do responsável', 'Permite registrar recebimento excepcional com justificativa', 'IMPLEMENTATIONS', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'ACTIVITIES_PLAN', 'Planejar atividades', 'Permite atualizar datas, duração, observações e dependências', 'ACTIVITIES', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

-- 2) Concessões por perfil (somente as ausentes).
INSERT INTO "profile_permissions" ("id", "access_profile_id", "permission_id", "created_at")
SELECT gen_random_uuid(), ap."id", p."id", CURRENT_TIMESTAMP
FROM (VALUES
  ('ADMINISTRADOR', 'IMPLEMENTATIONS_COMPLETE'),
  ('ADMINISTRADOR', 'DAILY_REPORTS_ACCESS'),
  ('ADMINISTRADOR', 'DAILY_REPORTS_EDIT'),
  ('ADMINISTRADOR', 'DAILY_REPORTS_APPROVE'),
  ('ADMINISTRADOR', 'DAILY_REPORTS_RECTIFY'),
  ('ADMINISTRADOR', 'DAILY_REPORTS_ADJUST_PROGRESS'),
  ('ADMINISTRADOR', 'DAILY_REPORTS_MANAGE'),
  ('ADMINISTRADOR', 'HELP_MANAGE'),
  ('ADMINISTRADOR', 'ACTIVITIES_PLAN'),
  ('ADMINISTRADOR', 'IMPLEMENTATIONS_ASSIGN_RESPONSIBLE'),
  ('ADMINISTRADOR', 'IMPLEMENTATIONS_MANAGE_DOCUMENTS'),
  ('ADMINISTRADOR', 'IMPLEMENTATIONS_RECEIVE'),
  ('ADMINISTRADOR', 'IMPLEMENTATIONS_RECEIVE_OVERRIDE'),
  ('ADMINISTRADOR', 'TICKETS_DELETE'),
  ('ADMINISTRADOR', 'AUDIT_LOGS_ACCESS'),
  ('ENGENHEIRO', 'IMPLEMENTATIONS_COMPLETE'),
  ('ENGENHEIRO', 'DAILY_REPORTS_ACCESS'),
  ('ENGENHEIRO', 'DAILY_REPORTS_EDIT'),
  ('ENGENHEIRO', 'ACTIVITIES_PLAN'),
  ('ENGENHEIRO', 'IMPLEMENTATIONS_ASSIGN_RESPONSIBLE'),
  ('ENGENHEIRO', 'IMPLEMENTATIONS_MANAGE_DOCUMENTS'),
  ('ENGENHEIRO', 'IMPLEMENTATIONS_RECEIVE'),
  ('EXECUTOR', 'DAILY_REPORTS_ACCESS'),
  ('EXECUTOR', 'DAILY_REPORTS_EDIT'),
  ('EXECUTOR', 'IMPLEMENTATIONS_RECEIVE')
) AS g("profile_name", "permission_code")
JOIN "access_profiles" ap ON ap."name" = g."profile_name"
JOIN "permissions" p ON p."code" = g."permission_code"
ON CONFLICT ("access_profile_id", "permission_id") DO NOTHING;
