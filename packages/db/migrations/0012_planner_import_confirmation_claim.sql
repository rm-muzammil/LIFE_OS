ALTER TABLE "planner_import_batches"
    ADD COLUMN IF NOT EXISTS "confirm_started_at" timestamp with time zone;
