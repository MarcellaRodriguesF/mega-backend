-- Entrega 1 (adequação técnica): trilha de auditoria das ações administrativas.
-- Só cria estruturas novas e uma permissão; nenhum dado existente é alterado.

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL,
    "actor_user_id" UUID,
    "action" VARCHAR(64) NOT NULL,
    "entity_type" VARCHAR(40) NOT NULL,
    "entity_id" UUID NOT NULL,
    "changes" JSONB,
    "ip_address" VARCHAR(64),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "audit_logs_entity_type_entity_id_created_at_idx" ON "audit_logs"("entity_type", "entity_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_logs_actor_user_id_created_at_idx" ON "audit_logs"("actor_user_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_logs_action_created_at_idx" ON "audit_logs"("action", "created_at");

-- CreateIndex
CREATE INDEX "audit_logs_created_at_idx" ON "audit_logs"("created_at");

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Registros de auditoria são somente inserção. A única alteração aceita é a
-- anulação do autor feita pela chave estrangeira (ON DELETE SET NULL) quando
-- um usuário é removido; qualquer outro UPDATE e todo DELETE são recusados.
CREATE FUNCTION "audit_logs_append_only"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'audit_logs é somente inserção: exclusão recusada';
  END IF;
  IF NEW."actor_user_id" IS NULL
     AND OLD."actor_user_id" IS NOT NULL
     AND NEW."id" = OLD."id"
     AND NEW."action" = OLD."action"
     AND NEW."entity_type" = OLD."entity_type"
     AND NEW."entity_id" = OLD."entity_id"
     AND NEW."changes" IS NOT DISTINCT FROM OLD."changes"
     AND NEW."ip_address" IS NOT DISTINCT FROM OLD."ip_address"
     AND NEW."created_at" = OLD."created_at" THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'audit_logs é somente inserção: alteração recusada';
END;
$$;

CREATE TRIGGER "audit_logs_append_only"
BEFORE UPDATE OR DELETE ON "audit_logs"
FOR EACH ROW EXECUTE FUNCTION "audit_logs_append_only"();

-- Permissão de consulta da auditoria. A concessão aos perfis é feita na
-- migration seguinte (20261229100000_profile_permission_grants).
INSERT INTO "permissions" ("id", "code", "name", "description", "module", "created_at", "updated_at")
VALUES (gen_random_uuid(), 'AUDIT_LOGS_ACCESS', 'Consultar auditoria', 'Permite consultar a trilha de auditoria das ações administrativas', 'ACCESS_PROFILES', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;
