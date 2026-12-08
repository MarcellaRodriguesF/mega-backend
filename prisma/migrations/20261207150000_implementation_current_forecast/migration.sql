ALTER TABLE "implementations"
ADD COLUMN "current_expected_completion_at" DATE;

UPDATE "implementations"
SET "current_expected_completion_at" = "original_expected_completion_at"
WHERE "original_expected_completion_at" IS NOT NULL;
