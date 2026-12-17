-- Lock writers while backfilling so every existing row receives a stable number.
BEGIN;
LOCK TABLE "tickets" IN ACCESS EXCLUSIVE MODE;

CREATE SEQUENCE "tickets_number_seq" AS INTEGER;
ALTER TABLE "tickets"
  ADD COLUMN "number" INTEGER,
  ADD COLUMN "deleted_at" TIMESTAMP(3),
  ADD COLUMN "deleted_by_id" UUID,
  ADD COLUMN "deleted_by_name" VARCHAR(150),
  ALTER COLUMN "description" DROP NOT NULL;
ALTER TABLE "tickets" DROP CONSTRAINT "tickets_description_not_blank_check";
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_description_not_blank_check"
  CHECK ("description" IS NULL OR length(btrim("description")) > 0);

WITH numbered AS (
  SELECT "id", row_number() OVER (ORDER BY "created_at", "id")::integer AS number
  FROM "tickets"
)
UPDATE "tickets" AS t SET "number" = numbered.number FROM numbered WHERE t."id" = numbered."id";
SELECT setval('"tickets_number_seq"', COALESCE((SELECT MAX("number") FROM "tickets"), 1), EXISTS (SELECT 1 FROM "tickets"));
ALTER SEQUENCE "tickets_number_seq" OWNED BY "tickets"."number";
ALTER TABLE "tickets" ALTER COLUMN "number" SET DEFAULT nextval('"tickets_number_seq"'), ALTER COLUMN "number" SET NOT NULL;
CREATE UNIQUE INDEX "tickets_number_key" ON "tickets"("number");
CREATE INDEX "tickets_deleted_at_idx" ON "tickets"("deleted_at");
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_deleted_by_id_fkey"
  FOREIGN KEY ("deleted_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

INSERT INTO "permissions" ("id", "code", "name", "description", "module", "created_at", "updated_at")
VALUES (gen_random_uuid(), 'TICKETS_DELETE', 'Excluir chamados', 'Permite excluir chamados logicamente.', 'OCCURRENCES', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;
COMMIT;