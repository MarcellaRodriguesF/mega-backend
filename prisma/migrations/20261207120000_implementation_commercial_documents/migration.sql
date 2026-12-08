CREATE TYPE "implementation_document_category" AS ENUM (
  'PROPOSAL',
  'CONTRACT',
  'REFERENCE_SCHEDULE',
  'OTHER'
);

ALTER TABLE "implementations"
ADD COLUMN "original_expected_completion_at" DATE,
ADD COLUMN "commercial_notes" TEXT;

CREATE TABLE "implementation_documents" (
  "id" UUID NOT NULL,
  "implementation_id" UUID NOT NULL,
  "category" "implementation_document_category" NOT NULL,
  "name" VARCHAR(150) NOT NULL,
  "original_name" VARCHAR(255) NOT NULL,
  "storage_key" VARCHAR(500) NOT NULL,
  "mime_type" VARCHAR(100) NOT NULL,
  "size_bytes" INTEGER NOT NULL,
  "uploaded_by_id" UUID NOT NULL,
  "uploader_name" VARCHAR(150) NOT NULL,
  "deleted_at" TIMESTAMP(3),
  "deleted_by_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "implementation_documents_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "implementation_events" (
  "id" UUID NOT NULL,
  "implementation_id" UUID NOT NULL,
  "actor_user_id" UUID,
  "actor_name" VARCHAR(150) NOT NULL,
  "event_type" VARCHAR(80) NOT NULL,
  "description" VARCHAR(500) NOT NULL,
  "entity_type" VARCHAR(80),
  "entity_id" UUID,
  "previous_values" JSONB,
  "new_values" JSONB,
  "reason" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "implementation_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "implementation_documents_implementation_id_deleted_at_creat_idx"
ON "implementation_documents"("implementation_id", "deleted_at", "created_at");
CREATE INDEX "implementation_documents_uploaded_by_id_idx"
ON "implementation_documents"("uploaded_by_id");
CREATE INDEX "implementation_events_implementation_id_created_at_idx"
ON "implementation_events"("implementation_id", "created_at");
CREATE INDEX "implementation_events_actor_user_id_idx"
ON "implementation_events"("actor_user_id");

ALTER TABLE "implementation_documents"
ADD CONSTRAINT "implementation_documents_implementation_id_fkey"
FOREIGN KEY ("implementation_id") REFERENCES "implementations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
ADD CONSTRAINT "implementation_documents_uploaded_by_id_fkey"
FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "implementation_documents_deleted_by_id_fkey"
FOREIGN KEY ("deleted_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "implementation_events"
ADD CONSTRAINT "implementation_events_implementation_id_fkey"
FOREIGN KEY ("implementation_id") REFERENCES "implementations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
ADD CONSTRAINT "implementation_events_actor_user_id_fkey"
FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
