ALTER TYPE "implementation_status" ADD VALUE 'WAITING_ASSIGNMENT';
ALTER TYPE "implementation_status" ADD VALUE 'WAITING_RECEIPT';

ALTER TABLE "implementations"
ADD COLUMN "responsible_user_id" UUID,
ADD COLUMN "responsible_assigned_by_id" UUID,
ADD COLUMN "responsible_assigned_at" TIMESTAMP(3),
ADD COLUMN "received_at" TIMESTAMP(3),
ADD COLUMN "received_by_id" UUID;

CREATE INDEX "implementations_responsible_user_id_status_idx"
ON "implementations"("responsible_user_id", "status");

ALTER TABLE "implementations"
ADD CONSTRAINT "implementations_responsible_user_id_fkey"
FOREIGN KEY ("responsible_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
ADD CONSTRAINT "implementations_responsible_assigned_by_id_fkey"
FOREIGN KEY ("responsible_assigned_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
ADD CONSTRAINT "implementations_received_by_id_fkey"
FOREIGN KEY ("received_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "notifications" (
  "id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "type" VARCHAR(80) NOT NULL,
  "title" VARCHAR(180) NOT NULL,
  "message" VARCHAR(500) NOT NULL,
  "entity_type" VARCHAR(80) NOT NULL,
  "entity_id" UUID NOT NULL,
  "read_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "notifications_user_id_read_at_created_at_idx"
ON "notifications"("user_id", "read_at", "created_at");

ALTER TABLE "notifications"
ADD CONSTRAINT "notifications_user_id_fkey"
FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
