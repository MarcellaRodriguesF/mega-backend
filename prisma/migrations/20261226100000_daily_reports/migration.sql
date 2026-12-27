-- Diário de Obra (RDO).
-- Somente cria estruturas novas e dados de catálogo; nenhuma tabela existente é alterada.
-- CreateEnum
CREATE TYPE "daily_report_status" AS ENUM ('DRAFT', 'IN_PROGRESS', 'IN_REVIEW', 'APPROVED', 'REJECTED', 'RECTIFIED');

-- CreateEnum
CREATE TYPE "daily_report_activity_status" AS ENUM ('NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'SUSPENDED', 'NOT_EXECUTED');

-- CreateTable
CREATE TABLE "daily_report_weather_conditions" (
    "id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "workable" BOOLEAN NOT NULL DEFAULT true,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "daily_report_weather_conditions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "daily_reports" (
    "id" UUID NOT NULL,
    "implementation_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "report_date" DATE NOT NULL,
    "status" "daily_report_status" NOT NULL DEFAULT 'DRAFT',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "morning_condition_id" UUID,
    "morning_condition_name" VARCHAR(80),
    "morning_workable" BOOLEAN,
    "afternoon_condition_id" UUID,
    "afternoon_condition_name" VARCHAR(80),
    "afternoon_workable" BOOLEAN,
    "weather_notes" TEXT,
    "notes" TEXT,
    "created_by_id" UUID,
    "created_by_name" VARCHAR(150) NOT NULL,
    "submitted_by_id" UUID,
    "submitted_at" TIMESTAMP(3),
    "approved_by_id" UUID,
    "approved_by_name" VARCHAR(150),
    "approved_at" TIMESTAMP(3),
    "rejected_reason" TEXT,
    "deleted_at" TIMESTAMP(3),
    "deleted_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "daily_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "daily_report_labor" (
    "id" UUID NOT NULL,
    "daily_report_id" UUID NOT NULL,
    "role" VARCHAR(120) NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "user_id" UUID,
    "provider_id" UUID,
    "professional_name" VARCHAR(150),
    "company_name" VARCHAR(150),
    "notes" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "daily_report_labor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "daily_report_activities" (
    "id" UUID NOT NULL,
    "daily_report_id" UUID NOT NULL,
    "parent_id" UUID,
    "activity_id" UUID,
    "activity_name" VARCHAR(255),
    "name" VARCHAR(255) NOT NULL,
    "description" TEXT,
    "status" "daily_report_activity_status" NOT NULL DEFAULT 'IN_PROGRESS',
    "planned_quantity" DECIMAL(14,3),
    "executed_quantity" DECIMAL(14,3),
    "unit" VARCHAR(20),
    "progress_percent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "progress_manual" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "daily_report_activities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "daily_report_photos" (
    "id" UUID NOT NULL,
    "daily_report_id" UUID NOT NULL,
    "daily_report_activity_id" UUID,
    "location_label" VARCHAR(150),
    "caption" VARCHAR(500),
    "taken_at" TIMESTAMP(3),
    "storage_key" VARCHAR(500) NOT NULL,
    "original_name" VARCHAR(255) NOT NULL,
    "mime_type" VARCHAR(100) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "client_request_id" UUID,
    "uploaded_by_id" UUID,
    "uploader_name" VARCHAR(150) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "deleted_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "daily_report_photos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "daily_report_revisions" (
    "id" UUID NOT NULL,
    "daily_report_id" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "approved_by_id" UUID,
    "approved_by_name" VARCHAR(150) NOT NULL,
    "approved_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "daily_report_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "daily_report_weather_conditions_name_key" ON "daily_report_weather_conditions"("name");

-- CreateIndex
CREATE INDEX "daily_report_weather_conditions_is_active_sort_order_idx" ON "daily_report_weather_conditions"("is_active", "sort_order");

-- CreateIndex
CREATE INDEX "daily_reports_implementation_id_report_date_idx" ON "daily_reports"("implementation_id", "report_date");

-- CreateIndex
CREATE INDEX "daily_reports_status_report_date_idx" ON "daily_reports"("status", "report_date");

-- CreateIndex
CREATE INDEX "daily_reports_created_by_id_idx" ON "daily_reports"("created_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "daily_reports_implementation_id_number_key" ON "daily_reports"("implementation_id", "number");

-- CreateIndex
CREATE INDEX "daily_report_labor_daily_report_id_idx" ON "daily_report_labor"("daily_report_id");

-- CreateIndex
CREATE INDEX "daily_report_labor_user_id_idx" ON "daily_report_labor"("user_id");

-- CreateIndex
CREATE INDEX "daily_report_labor_provider_id_idx" ON "daily_report_labor"("provider_id");

-- CreateIndex
CREATE INDEX "daily_report_activities_daily_report_id_sort_order_idx" ON "daily_report_activities"("daily_report_id", "sort_order");

-- CreateIndex
CREATE INDEX "daily_report_activities_parent_id_idx" ON "daily_report_activities"("parent_id");

-- CreateIndex
CREATE INDEX "daily_report_activities_activity_id_idx" ON "daily_report_activities"("activity_id");

-- CreateIndex
CREATE UNIQUE INDEX "daily_report_photos_client_request_id_key" ON "daily_report_photos"("client_request_id");

-- CreateIndex
CREATE INDEX "daily_report_photos_daily_report_id_deleted_at_sort_order_idx" ON "daily_report_photos"("daily_report_id", "deleted_at", "sort_order");

-- CreateIndex
CREATE INDEX "daily_report_photos_daily_report_activity_id_idx" ON "daily_report_photos"("daily_report_activity_id");

-- CreateIndex
CREATE UNIQUE INDEX "daily_report_revisions_daily_report_id_revision_key" ON "daily_report_revisions"("daily_report_id", "revision");

-- AddForeignKey
ALTER TABLE "daily_reports" ADD CONSTRAINT "daily_reports_implementation_id_fkey" FOREIGN KEY ("implementation_id") REFERENCES "implementations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_reports" ADD CONSTRAINT "daily_reports_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_reports" ADD CONSTRAINT "daily_reports_approved_by_id_fkey" FOREIGN KEY ("approved_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_report_labor" ADD CONSTRAINT "daily_report_labor_daily_report_id_fkey" FOREIGN KEY ("daily_report_id") REFERENCES "daily_reports"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_report_labor" ADD CONSTRAINT "daily_report_labor_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_report_labor" ADD CONSTRAINT "daily_report_labor_provider_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "providers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_report_activities" ADD CONSTRAINT "daily_report_activities_daily_report_id_fkey" FOREIGN KEY ("daily_report_id") REFERENCES "daily_reports"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_report_activities" ADD CONSTRAINT "daily_report_activities_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "daily_report_activities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_report_activities" ADD CONSTRAINT "daily_report_activities_activity_id_fkey" FOREIGN KEY ("activity_id") REFERENCES "activities"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_report_photos" ADD CONSTRAINT "daily_report_photos_daily_report_id_fkey" FOREIGN KEY ("daily_report_id") REFERENCES "daily_reports"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_report_photos" ADD CONSTRAINT "daily_report_photos_daily_report_activity_id_fkey" FOREIGN KEY ("daily_report_activity_id") REFERENCES "daily_report_activities"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_report_photos" ADD CONSTRAINT "daily_report_photos_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_report_revisions" ADD CONSTRAINT "daily_report_revisions_daily_report_id_fkey" FOREIGN KEY ("daily_report_id") REFERENCES "daily_reports"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Um diário por obra e por dia, entre os não excluídos (exclusão lógica preserva o número).
CREATE UNIQUE INDEX "daily_reports_one_per_day_idx" ON "daily_reports"("implementation_id", "report_date") WHERE "deleted_at" IS NULL;

-- Integridade básica dos valores.
ALTER TABLE "daily_reports" ADD CONSTRAINT "daily_reports_number_positive_chk" CHECK ("number" > 0);
ALTER TABLE "daily_report_labor" ADD CONSTRAINT "daily_report_labor_quantity_chk" CHECK ("quantity" BETWEEN 1 AND 999);
ALTER TABLE "daily_report_activities" ADD CONSTRAINT "daily_report_activities_progress_chk" CHECK ("progress_percent" BETWEEN 0 AND 100);
ALTER TABLE "daily_report_activities" ADD CONSTRAINT "daily_report_activities_quantities_chk" CHECK (("planned_quantity" IS NULL OR "planned_quantity" >= 0) AND ("executed_quantity" IS NULL OR "executed_quantity" >= 0));

-- Condições climáticas iniciais (configuráveis depois pela tela do módulo).
INSERT INTO "daily_report_weather_conditions" ("id", "name", "workable", "is_active", "sort_order", "created_at", "updated_at") VALUES
  (gen_random_uuid(), 'Claro / Praticável', true, true, 10, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'Nublado / Praticável', true, true, 20, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'Chuvoso / Praticável', true, true, 30, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'Chuvoso / Não praticável', false, true, 40, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("name") DO NOTHING;

-- Permissões do módulo.
INSERT INTO "permissions" ("id", "code", "name", "description", "module", "created_at", "updated_at") VALUES
  (gen_random_uuid(), 'DAILY_REPORTS_ACCESS', 'Visualizar diários de obra', 'Permite consultar diários de obra e gerar seus relatórios em PDF', 'DAILY_REPORTS', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'DAILY_REPORTS_EDIT', 'Preencher diários de obra', 'Permite abrir, preencher, anexar fotos e enviar diários para análise', 'DAILY_REPORTS', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'DAILY_REPORTS_APPROVE', 'Aprovar diários de obra', 'Permite aprovar ou reprovar diários em análise', 'DAILY_REPORTS', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'DAILY_REPORTS_RECTIFY', 'Retificar diários de obra', 'Permite reabrir um diário aprovado para retificação, com justificativa', 'DAILY_REPORTS', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'DAILY_REPORTS_ADJUST_PROGRESS', 'Ajustar evolução manualmente', 'Permite substituir a evolução calculada pelas quantidades', 'DAILY_REPORTS', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'DAILY_REPORTS_MANAGE', 'Gerenciar diários de obra', 'Permite configurar condições climáticas, remover fotos de outros usuários e excluir rascunhos', 'DAILY_REPORTS', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

-- Perfis com TODAS as permissões anteriores ao módulo (acesso total, na prática
-- o ADMINISTRADOR) recebem as novas; pela regra de delegação, só se concede o
-- que se possui. Os demais perfis são configurados pela tela de perfis.
INSERT INTO "profile_permissions" ("id", "access_profile_id", "permission_id", "created_at")
SELECT gen_random_uuid(), ap."id", np."id", CURRENT_TIMESTAMP
FROM "access_profiles" ap
CROSS JOIN "permissions" np
WHERE np."code" LIKE 'DAILY\_REPORTS\_%'
  AND NOT EXISTS (
    SELECT 1
    FROM "permissions" p
    WHERE p."code" NOT LIKE 'DAILY\_REPORTS\_%'
      AND NOT EXISTS (
        SELECT 1 FROM "profile_permissions" pp
        WHERE pp."access_profile_id" = ap."id" AND pp."permission_id" = p."id"
      )
  )
ON CONFLICT ("access_profile_id", "permission_id") DO NOTHING;
