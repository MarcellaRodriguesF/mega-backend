CREATE TYPE "ticket_status" AS ENUM ('OPEN', 'IN_PROGRESS', 'CLOSED');

CREATE TABLE "ticket_reasons" (
  "id" UUID NOT NULL,
  "name" VARCHAR(120) NOT NULL,
  "description" VARCHAR(500),
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ticket_reasons_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ticket_reasons_name_not_blank_check" CHECK (length(btrim("name")) > 0)
);

CREATE TABLE "tickets" (
  "id" UUID NOT NULL,
  "name" VARCHAR(255) NOT NULL,
  "description" TEXT NOT NULL,
  "company_id" UUID NOT NULL,
  "unit_id" UUID,
  "provider_id" UUID NOT NULL,
  "reason_id" UUID NOT NULL,
  "assigned_to_id" UUID,
  "created_by_id" UUID,
  "creator_name" VARCHAR(150) NOT NULL,
  "status" "ticket_status" NOT NULL DEFAULT 'OPEN',
  "opened_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "closed_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "tickets_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "tickets_closed_at_matches_status_check"
    CHECK (("status" = 'CLOSED') = ("closed_at" IS NOT NULL)),
  CONSTRAINT "tickets_closed_after_opened_check"
    CHECK ("closed_at" IS NULL OR "closed_at" >= "opened_at"),
  CONSTRAINT "tickets_name_not_blank_check" CHECK (length(btrim("name")) > 0),
  CONSTRAINT "tickets_description_not_blank_check" CHECK (length(btrim("description")) > 0)
);

CREATE TABLE "ticket_events" (
  "id" UUID NOT NULL,
  "ticket_id" UUID NOT NULL,
  "actor_user_id" UUID,
  "actor_name" VARCHAR(150) NOT NULL,
  "event_type" VARCHAR(80) NOT NULL,
  "description" VARCHAR(500) NOT NULL,
  "previous_values" JSONB,
  "new_values" JSONB,
  "reason" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ticket_events_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ticket_reasons_name_key" ON "ticket_reasons"("name");
CREATE INDEX "ticket_reasons_is_active_name_idx" ON "ticket_reasons"("is_active", "name");
CREATE INDEX "tickets_name_idx" ON "tickets"("name");
CREATE INDEX "tickets_company_id_opened_at_idx" ON "tickets"("company_id", "opened_at");
CREATE INDEX "tickets_unit_id_opened_at_idx" ON "tickets"("unit_id", "opened_at");
CREATE INDEX "tickets_provider_id_opened_at_idx" ON "tickets"("provider_id", "opened_at");
CREATE INDEX "tickets_reason_id_opened_at_idx" ON "tickets"("reason_id", "opened_at");
CREATE INDEX "tickets_status_opened_at_idx" ON "tickets"("status", "opened_at");
CREATE INDEX "tickets_closed_at_idx" ON "tickets"("closed_at");
CREATE INDEX "tickets_assigned_to_id_status_idx" ON "tickets"("assigned_to_id", "status");
CREATE INDEX "ticket_events_ticket_id_created_at_idx" ON "ticket_events"("ticket_id", "created_at");
CREATE INDEX "ticket_events_actor_user_id_idx" ON "ticket_events"("actor_user_id");

ALTER TABLE "tickets"
  ADD CONSTRAINT "tickets_company_id_fkey"
    FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "tickets_unit_id_fkey"
    FOREIGN KEY ("unit_id") REFERENCES "units"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "tickets_provider_id_fkey"
    FOREIGN KEY ("provider_id") REFERENCES "providers"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "tickets_reason_id_fkey"
    FOREIGN KEY ("reason_id") REFERENCES "ticket_reasons"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "tickets_assigned_to_id_fkey"
    FOREIGN KEY ("assigned_to_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "tickets_created_by_id_fkey"
    FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ticket_events"
  ADD CONSTRAINT "ticket_events_ticket_id_fkey"
    FOREIGN KEY ("ticket_id") REFERENCES "tickets"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "ticket_events_actor_user_id_fkey"
    FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Detailed ticket capabilities are additive to the existing OCCURRENCES_ACCESS module gate.
INSERT INTO "permissions" ("id", "code", "name", "description", "module", "created_at", "updated_at")
VALUES
  (gen_random_uuid(), 'TICKETS_CREATE', 'Criar chamados', 'Permite abrir novos chamados.', 'OCCURRENCES', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'TICKETS_UPDATE', 'Editar chamados', 'Permite editar dados de chamados.', 'OCCURRENCES', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'TICKETS_CHANGE_STATUS', 'Alterar status de chamados', 'Permite iniciar e atualizar chamados.', 'OCCURRENCES', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'TICKETS_CLOSE', 'Concluir chamados', 'Permite concluir chamados.', 'OCCURRENCES', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'TICKETS_REOPEN', 'Reabrir chamados', 'Permite reabrir chamados concluídos.', 'OCCURRENCES', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'TICKETS_IMPORT', 'Importar chamados', 'Permite importar chamados em lote.', 'OCCURRENCES', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'TICKETS_EXPORT', 'Exportar chamados', 'Permite exportar chamados.', 'OCCURRENCES', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'TICKETS_HISTORY', 'Consultar histórico de chamados', 'Permite consultar histórico de chamados.', 'OCCURRENCES', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'TICKETS_MANAGE_REASONS', 'Configurar motivos de chamados', 'Permite cadastrar, editar e desativar motivos.', 'OCCURRENCES', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO UPDATE SET
  "name" = EXCLUDED."name",
  "description" = EXCLUDED."description",
  "module" = EXCLUDED."module",
  "updated_at" = CURRENT_TIMESTAMP;

INSERT INTO "profile_permissions" ("id", "access_profile_id", "permission_id", "created_at")
SELECT gen_random_uuid(), profile_permission."access_profile_id", permission."id", CURRENT_TIMESTAMP
FROM "profile_permissions" AS profile_permission
JOIN "permissions" AS base_permission ON base_permission."id" = profile_permission."permission_id"
JOIN "permissions" AS permission ON permission."code" IN (
  'TICKETS_CREATE', 'TICKETS_UPDATE', 'TICKETS_CHANGE_STATUS', 'TICKETS_CLOSE',
  'TICKETS_REOPEN', 'TICKETS_IMPORT', 'TICKETS_EXPORT', 'TICKETS_HISTORY'
)
WHERE base_permission."code" = 'OCCURRENCES_ACCESS'
ON CONFLICT ("access_profile_id", "permission_id") DO NOTHING;

INSERT INTO "profile_permissions" ("id", "access_profile_id", "permission_id", "created_at")
SELECT gen_random_uuid(), profile_permission."access_profile_id", permission."id", CURRENT_TIMESTAMP
FROM "profile_permissions" AS profile_permission
JOIN "permissions" AS base_permission ON base_permission."id" = profile_permission."permission_id"
JOIN "permissions" AS permission ON permission."code" = 'TICKETS_MANAGE_REASONS'
WHERE base_permission."code" = 'SETTINGS_ACCESS'
ON CONFLICT ("access_profile_id", "permission_id") DO NOTHING;
