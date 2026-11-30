-- The walk-in interview application form: what the candidate's information
-- form asks besides the basics. Every new column is optional, so existing
-- candidates and submissions are unchanged.

ALTER TABLE "rndtechnosoft_candidates"
  ADD COLUMN "marital_status" VARCHAR(16),
  ADD COLUMN "native_place" VARCHAR(120),
  ADD COLUMN "current_location" VARCHAR(120),
  ADD COLUMN "whatsapp_phone" VARCHAR(32),
  -- Declarations: null means not answered.
  ADD COLUMN "has_major_illness" BOOLEAN,
  ADD COLUMN "is_smoker" BOOLEAN,
  ADD COLUMN "is_alcohol_consumer" BOOLEAN,
  ADD COLUMN "is_differently_abled" BOOLEAN,
  ADD COLUMN "has_police_record" BOOLEAN,
  -- Education as a whole.
  ADD COLUMN "has_academic_gap" BOOLEAN,
  ADD COLUMN "backlog_count" SMALLINT,
  -- The current job, beyond the job list.
  ADD COLUMN "reports_to_designation" VARCHAR(120),
  ADD COLUMN "reports_to_name" VARCHAR(160),
  ADD COLUMN "direct_reports_count" SMALLINT,
  ADD COLUMN "current_fixed_salary" DECIMAL(14,2),
  ADD COLUMN "current_variable_pay" DECIMAL(14,2),
  ADD COLUMN "current_total_salary" DECIMAL(14,2),
  ADD COLUMN "career_gap_details" VARCHAR(1000);

ALTER TABLE "rndtechnosoft_candidates"
  ADD CONSTRAINT "ck_candidates_marital_status" CHECK ("marital_status" IS NULL OR "marital_status" IN ('SINGLE', 'MARRIED', 'DIVORCED', 'WIDOWED', 'UNDISCLOSED')),
  ADD CONSTRAINT "ck_candidates_backlog_count" CHECK ("backlog_count" IS NULL OR "backlog_count" BETWEEN 0 AND 99),
  ADD CONSTRAINT "ck_candidates_direct_reports" CHECK ("direct_reports_count" IS NULL OR "direct_reports_count" BETWEEN 0 AND 9999),
  ADD CONSTRAINT "ck_candidates_current_pay" CHECK (
    ("current_fixed_salary" IS NULL OR "current_fixed_salary" >= 0)
    AND ("current_variable_pay" IS NULL OR "current_variable_pay" >= 0)
    AND ("current_total_salary" IS NULL OR "current_total_salary" >= 0));

-- Each education row is one level (10th, 12th, graduation...), studied regular or part time.
ALTER TABLE "rndtechnosoft_candidate_education"
  ADD COLUMN "education_level" VARCHAR(24),
  ADD COLUMN "study_mode" VARCHAR(16),
  ADD COLUMN "passing_month" SMALLINT,
  ADD COLUMN "attempt_count" SMALLINT;
ALTER TABLE "rndtechnosoft_candidate_education"
  ADD CONSTRAINT "ck_candidate_education_level" CHECK ("education_level" IS NULL OR "education_level" IN ('TENTH', 'TWELFTH', 'DIPLOMA', 'GRADUATION', 'POST_GRADUATION', 'OTHER')),
  ADD CONSTRAINT "ck_candidate_education_mode" CHECK ("study_mode" IS NULL OR "study_mode" IN ('REGULAR', 'PART_TIME')),
  ADD CONSTRAINT "ck_candidate_education_month" CHECK ("passing_month" IS NULL OR "passing_month" BETWEEN 1 AND 12),
  ADD CONSTRAINT "ck_candidate_education_attempts" CHECK ("attempt_count" IS NULL OR "attempt_count" BETWEEN 1 AND 20);

ALTER TABLE "rndtechnosoft_candidate_experience" ADD COLUMN "leaving_reason" VARCHAR(500);

-- Languages the candidate speaks, reads and writes.
CREATE TABLE "rndtechnosoft_candidate_languages" (
  "id" UUID NOT NULL,
  "tenant_id" UUID NOT NULL,
  "candidate_id" UUID NOT NULL,
  "language_name" VARCHAR(60) NOT NULL,
  "can_speak" BOOLEAN NOT NULL DEFAULT false,
  "can_read" BOOLEAN NOT NULL DEFAULT false,
  "can_write" BOOLEAN NOT NULL DEFAULT false,
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  CONSTRAINT "rndtechnosoft_candidate_languages_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "fk_candidate_languages_candidate" FOREIGN KEY ("tenant_id", "candidate_id") REFERENCES "rndtechnosoft_candidates"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION
);
CREATE UNIQUE INDEX "uq_candidate_languages_tenant_id" ON "rndtechnosoft_candidate_languages"("tenant_id", "id");
CREATE UNIQUE INDEX "uq_candidate_languages_name" ON "rndtechnosoft_candidate_languages"("tenant_id", "candidate_id", "language_name");
CREATE INDEX "ix_candidate_languages_candidate" ON "rndtechnosoft_candidate_languages"("tenant_id", "candidate_id");
