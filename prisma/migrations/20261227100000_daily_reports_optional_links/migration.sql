-- Diário de Obra: cliente e implantação passam a ser vínculos opcionais.
-- * número do diário vira uma sequência única geral (não mais por implantação);
-- * deixa de existir o limite de um diário por implantação por dia;
-- * campo livre "Obra / serviço" (work_name);
-- * histórico próprio (daily_report_events), porque implementation_events exige implantação.
-- Não altera nenhuma outra tabela além das do módulo.

-- Regras antigas ---------------------------------------------------------------
DROP INDEX IF EXISTS "daily_reports_one_per_day_idx";
DROP INDEX "daily_reports_implementation_id_number_key";

-- Vínculos opcionais e obra/serviço ----------------------------------------------
ALTER TABLE "daily_reports" ADD COLUMN     "company_id" UUID,
ADD COLUMN     "work_name" VARCHAR(255),
ALTER COLUMN "implementation_id" DROP NOT NULL;

-- Diários existentes herdam o cliente e o nome da implantação.
UPDATE "daily_reports" d
SET "company_id" = i."company_id",
    "work_name"  = i."name"
FROM "implementations" i
WHERE i."id" = d."implementation_id";

-- Renumeração para a sequência geral (ordem de abertura). Em bancos sem diários
-- não altera nada. As revisões aprovadas acompanham o novo número.
UPDATE "daily_reports" d
SET "number" = s.rn
FROM (SELECT "id", ROW_NUMBER() OVER (ORDER BY "created_at", "id") AS rn FROM "daily_reports") s
WHERE s."id" = d."id" AND d."number" <> s.rn;

UPDATE "daily_report_revisions" r
SET "snapshot" = jsonb_set(r."snapshot", '{number}', to_jsonb(d."number"))
FROM "daily_reports" d
WHERE d."id" = r."daily_report_id" AND jsonb_typeof(r."snapshot") = 'object';

CREATE UNIQUE INDEX "daily_reports_number_key" ON "daily_reports"("number");
CREATE INDEX "daily_reports_company_id_report_date_idx" ON "daily_reports"("company_id", "report_date");

ALTER TABLE "daily_reports" ADD CONSTRAINT "daily_reports_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Histórico próprio do diário ----------------------------------------------------
CREATE TABLE "daily_report_events" (
    "id" UUID NOT NULL,
    "daily_report_id" UUID NOT NULL,
    "actor_user_id" UUID,
    "actor_name" VARCHAR(150) NOT NULL,
    "event_type" VARCHAR(80) NOT NULL,
    "description" VARCHAR(500) NOT NULL,
    "previous_values" JSONB,
    "new_values" JSONB,
    "reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "daily_report_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "daily_report_events_daily_report_id_created_at_idx" ON "daily_report_events"("daily_report_id", "created_at");
CREATE INDEX "daily_report_events_actor_user_id_idx" ON "daily_report_events"("actor_user_id");

ALTER TABLE "daily_report_events" ADD CONSTRAINT "daily_report_events_daily_report_id_fkey" FOREIGN KEY ("daily_report_id") REFERENCES "daily_reports"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "daily_report_events" ADD CONSTRAINT "daily_report_events_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Copia o histórico já registrado na implantação (eventos existentes continuam lá).
INSERT INTO "daily_report_events" ("id", "daily_report_id", "actor_user_id", "actor_name", "event_type", "description", "previous_values", "new_values", "reason", "created_at")
SELECT e."id", e."entity_id", e."actor_user_id", e."actor_name", e."event_type", e."description", e."previous_values", e."new_values", e."reason", e."created_at"
FROM "implementation_events" e
JOIN "daily_reports" d ON d."id" = e."entity_id"
WHERE e."entity_type" = 'DAILY_REPORT';
