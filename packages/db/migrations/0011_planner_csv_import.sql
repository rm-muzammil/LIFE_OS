CREATE TABLE IF NOT EXISTS "planner_import_batches" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"filename" text NOT NULL,
	"content_hash" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"row_count" integer DEFAULT 0 NOT NULL,
	"created_count" integer DEFAULT 0 NOT NULL,
	"skipped_count" integer DEFAULT 0 NOT NULL,
	"error_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "planner_import_batches_user_id_id_pk" PRIMARY KEY ("user_id", "id"),
	CONSTRAINT "planner_import_batches_filename_check" CHECK (char_length("filename") BETWEEN 1 AND 255),
	CONSTRAINT "planner_import_batches_hash_check" CHECK ("content_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "planner_import_batches_status_check" CHECK ("status" IN ('pending', 'done', 'failed')),
	CONSTRAINT "planner_import_batches_counts_check" CHECK (
		"row_count" >= 0 AND "created_count" >= 0 AND "skipped_count" >= 0 AND "error_count" >= 0
	)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "planner_import_batches_user_created_idx"
	ON "planner_import_batches" USING btree ("user_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "planner_import_batches_user_hash_idx"
	ON "planner_import_batches" USING btree ("user_id", "content_hash");
--> statement-breakpoint
ALTER TABLE "planner_commitments"
	ADD COLUMN IF NOT EXISTS "import_batch_id" uuid;
--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1
		FROM pg_constraint
		WHERE conname = 'planner_commitments_user_batch_fk'
			AND conrelid = 'planner_commitments'::regclass
	) THEN
		ALTER TABLE "planner_commitments"
			ADD CONSTRAINT "planner_commitments_user_batch_fk"
			FOREIGN KEY ("user_id", "import_batch_id")
			REFERENCES "planner_import_batches" ("user_id", "id")
			ON DELETE CASCADE;
	END IF;
END;
$$;
--> statement-breakpoint
ALTER TABLE "planner_commitment_exceptions"
	ADD COLUMN IF NOT EXISTS "import_batch_id" uuid;
--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1
		FROM pg_constraint
		WHERE conname = 'planner_commitment_exceptions_user_batch_fk'
			AND conrelid = 'planner_commitment_exceptions'::regclass
	) THEN
		ALTER TABLE "planner_commitment_exceptions"
			ADD CONSTRAINT "planner_commitment_exceptions_user_batch_fk"
			FOREIGN KEY ("user_id", "import_batch_id")
			REFERENCES "planner_import_batches" ("user_id", "id")
			ON DELETE CASCADE;
	END IF;
END;
$$;
