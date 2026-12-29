-- Gestão de acessos somente com o ADMINISTRADOR (decisão da Etapa D, 28/12/2026).
--
-- Retira gestão de usuários, gestão de perfis e auditoria de todo perfil que
-- não seja o ADMINISTRADOR. No banco mega, o ENGENHEIRO tinha as duas
-- primeiras (concedidas fora do seed); ele mantém as permissões operacionais.
-- Nenhum usuário, perfil ou permissão é apagado: só vínculos de perfil.
--
-- Proteção: se houver o que retirar, aborta (sem alterar nada) caso não exista
-- ao menos um usuário ATIVO com o perfil ADMINISTRADOR ativo e com as
-- permissões administrativas, para nunca deixar o sistema sem quem administre
-- acessos. Em banco novo (sem vínculos a retirar) a migration só passa.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "profile_permissions" pp
    JOIN "access_profiles" ap ON ap."id" = pp."access_profile_id"
    JOIN "permissions" p ON p."id" = pp."permission_id"
    WHERE ap."name" <> 'ADMINISTRADOR'
      AND p."code" IN ('USERS_ACCESS', 'ACCESS_PROFILES_ACCESS', 'AUDIT_LOGS_ACCESS')
  ) AND NOT EXISTS (
    SELECT 1
    FROM "users" u
    JOIN "access_profiles" ap ON ap."id" = u."access_profile_id"
    WHERE u."status" = 'ACTIVE'
      AND ap."status" = 'ACTIVE'
      AND ap."name" = 'ADMINISTRADOR'
      AND (
        SELECT count(DISTINCT p."code")
        FROM "profile_permissions" pp
        JOIN "permissions" p ON p."id" = pp."permission_id"
        WHERE pp."access_profile_id" = ap."id"
          AND p."code" IN ('USERS_ACCESS', 'ACCESS_PROFILES_ACCESS')
      ) = 2
  ) THEN
    RAISE EXCEPTION 'Migration abortada: há permissões de gestão de acessos a retirar, mas nenhum usuário ativo com o perfil ADMINISTRADOR. Nada foi alterado.';
  END IF;
END $$;

DELETE FROM "profile_permissions" pp
USING "access_profiles" ap, "permissions" p
WHERE pp."access_profile_id" = ap."id"
  AND pp."permission_id" = p."id"
  AND ap."name" <> 'ADMINISTRADOR'
  AND p."code" IN ('USERS_ACCESS', 'ACCESS_PROFILES_ACCESS', 'AUDIT_LOGS_ACCESS');
