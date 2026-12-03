ALTER TABLE "planner_settings"
	ADD COLUMN IF NOT EXISTS "fajr_offset_minutes" smallint NOT NULL DEFAULT 0
		CONSTRAINT "planner_settings_fajr_offset_minutes_check"
		CHECK ("fajr_offset_minutes" BETWEEN -60 AND 60);
--> statement-breakpoint
ALTER TABLE "planner_settings"
	ADD COLUMN IF NOT EXISTS "dhuhr_offset_minutes" smallint NOT NULL DEFAULT 0
		CONSTRAINT "planner_settings_dhuhr_offset_minutes_check"
		CHECK ("dhuhr_offset_minutes" BETWEEN -60 AND 60);
--> statement-breakpoint
ALTER TABLE "planner_settings"
	ADD COLUMN IF NOT EXISTS "asr_offset_minutes" smallint NOT NULL DEFAULT 0
		CONSTRAINT "planner_settings_asr_offset_minutes_check"
		CHECK ("asr_offset_minutes" BETWEEN -60 AND 60);
--> statement-breakpoint
ALTER TABLE "planner_settings"
	ADD COLUMN IF NOT EXISTS "maghrib_offset_minutes" smallint NOT NULL DEFAULT 0
		CONSTRAINT "planner_settings_maghrib_offset_minutes_check"
		CHECK ("maghrib_offset_minutes" BETWEEN -60 AND 60);
--> statement-breakpoint
ALTER TABLE "planner_settings"
	ADD COLUMN IF NOT EXISTS "isha_offset_minutes" smallint NOT NULL DEFAULT 0
		CONSTRAINT "planner_settings_isha_offset_minutes_check"
		CHECK ("isha_offset_minutes" BETWEEN -60 AND 60);
