ALTER TABLE "implementation_stages"
ADD COLUMN "planned_start_at" DATE,
ADD COLUMN "planned_end_at" DATE,
ADD CONSTRAINT "implementation_stages_planned_dates_order_check" CHECK ("planned_start_at" IS NULL OR "planned_end_at" >= "planned_start_at"),
ADD CONSTRAINT "implementation_stages_planned_dates_pair_check" CHECK (("planned_start_at" IS NULL) = ("planned_end_at" IS NULL));

ALTER TABLE "activities"
ADD COLUMN "planned_start_at" DATE,
ADD COLUMN "planned_end_at" DATE,
ADD COLUMN "planned_duration_days" INTEGER,
ADD COLUMN "planning_notes" TEXT,
ADD CONSTRAINT "activities_planned_dates_order_check" CHECK ("planned_start_at" IS NULL OR "planned_end_at" >= "planned_start_at"),
ADD CONSTRAINT "activities_planned_dates_pair_check" CHECK (("planned_start_at" IS NULL) = ("planned_end_at" IS NULL)),
ADD CONSTRAINT "activities_planned_duration_positive_check" CHECK ("planned_duration_days" IS NULL OR "planned_duration_days" > 0),
ADD CONSTRAINT "activities_planned_duration_consistency_check" CHECK ("planned_start_at" IS NULL OR "planned_duration_days" IS NULL OR "planned_duration_days" = ("planned_end_at" - "planned_start_at" + 1));

CREATE TABLE "activity_dependencies" (
  "id" UUID NOT NULL,
  "predecessor_activity_id" UUID NOT NULL,
  "successor_activity_id" UUID NOT NULL,
  "created_by_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "activity_dependencies_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "activity_dependencies_not_self_referencing" CHECK ("predecessor_activity_id" <> "successor_activity_id")
);

CREATE UNIQUE INDEX "activity_dependencies_predecessor_activity_id_successor_act_key"
ON "activity_dependencies"("predecessor_activity_id", "successor_activity_id");
CREATE INDEX "activity_dependencies_predecessor_activity_id_idx"
ON "activity_dependencies"("predecessor_activity_id");
CREATE INDEX "activity_dependencies_successor_activity_id_idx"
ON "activity_dependencies"("successor_activity_id");
CREATE INDEX "activity_dependencies_created_by_id_idx"
ON "activity_dependencies"("created_by_id");

ALTER TABLE "activity_dependencies"
ADD CONSTRAINT "activity_dependencies_predecessor_activity_id_fkey"
FOREIGN KEY ("predecessor_activity_id") REFERENCES "activities"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "activity_dependencies_successor_activity_id_fkey"
FOREIGN KEY ("successor_activity_id") REFERENCES "activities"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
ADD CONSTRAINT "activity_dependencies_created_by_id_fkey"
FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
