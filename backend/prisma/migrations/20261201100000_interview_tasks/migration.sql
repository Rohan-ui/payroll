-- Take-home interview tasks: templates kept in settings, and tasks sent to candidates with a deadline, their answer and its review.
-- CreateTable
CREATE TABLE "rndtechnosoft_interview_task_templates" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "task_title" VARCHAR(200) NOT NULL,
    "instructions" TEXT NOT NULL,
    "duration_hours" INTEGER NOT NULL,
    "allows_file" BOOLEAN NOT NULL DEFAULT true,
    "allows_link" BOOLEAN NOT NULL DEFAULT true,
    "allows_text" BOOLEAN NOT NULL DEFAULT true,
    "template_status" VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    "created_by_tenant_member_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),

    CONSTRAINT "rndtechnosoft_interview_task_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rndtechnosoft_candidate_tasks" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "candidate_id" UUID NOT NULL,
    "template_id" UUID,
    "task_title" VARCHAR(200) NOT NULL,
    "instructions" TEXT NOT NULL,
    "allows_file" BOOLEAN NOT NULL,
    "allows_link" BOOLEAN NOT NULL,
    "allows_text" BOOLEAN NOT NULL,
    "due_at" TIMESTAMPTZ(6) NOT NULL,
    "task_status" VARCHAR(16) NOT NULL DEFAULT 'SENT',
    "token_hash" VARCHAR(64),
    "sent_at" TIMESTAMPTZ(6),
    "sent_by_tenant_member_id" UUID,
    "submitted_at" TIMESTAMPTZ(6),
    "submission_text" TEXT,
    "submission_link" VARCHAR(1000),
    "file_storage_key" VARCHAR(500),
    "file_name" VARCHAR(200),
    "file_content_type" VARCHAR(100),
    "file_size_bytes" INTEGER,
    "file_sha256" VARCHAR(64),
    "rating" SMALLINT,
    "review_notes" TEXT,
    "reviewed_by_tenant_member_id" UUID,
    "reviewed_at" TIMESTAMPTZ(6),
    "cancel_reason" VARCHAR(500),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),

    CONSTRAINT "rndtechnosoft_candidate_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ix_interview_task_templates_status" ON "rndtechnosoft_interview_task_templates"("tenant_id", "template_status");

-- CreateIndex
CREATE UNIQUE INDEX "uq_interview_task_templates_tenant_id" ON "rndtechnosoft_interview_task_templates"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_candidate_tasks_token" ON "rndtechnosoft_candidate_tasks"("token_hash");

-- CreateIndex
CREATE INDEX "ix_candidate_tasks_candidate" ON "rndtechnosoft_candidate_tasks"("tenant_id", "candidate_id");

-- CreateIndex
CREATE INDEX "ix_candidate_tasks_status" ON "rndtechnosoft_candidate_tasks"("tenant_id", "task_status");

-- CreateIndex
CREATE UNIQUE INDEX "uq_candidate_tasks_tenant_id" ON "rndtechnosoft_candidate_tasks"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "rndtechnosoft_interview_task_templates" ADD CONSTRAINT "fk_interview_task_templates_created_by" FOREIGN KEY ("tenant_id", "created_by_tenant_member_id") REFERENCES "rndtechnosoft_tenant_members"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "rndtechnosoft_candidate_tasks" ADD CONSTRAINT "fk_candidate_tasks_candidate" FOREIGN KEY ("tenant_id", "candidate_id") REFERENCES "rndtechnosoft_candidates"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "rndtechnosoft_candidate_tasks" ADD CONSTRAINT "fk_candidate_tasks_template" FOREIGN KEY ("tenant_id", "template_id") REFERENCES "rndtechnosoft_interview_task_templates"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "rndtechnosoft_candidate_tasks" ADD CONSTRAINT "fk_candidate_tasks_sent_by" FOREIGN KEY ("tenant_id", "sent_by_tenant_member_id") REFERENCES "rndtechnosoft_tenant_members"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "rndtechnosoft_candidate_tasks" ADD CONSTRAINT "fk_candidate_tasks_reviewed_by" FOREIGN KEY ("tenant_id", "reviewed_by_tenant_member_id") REFERENCES "rndtechnosoft_tenant_members"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;


-- The rules the application relies on, kept by the database too.
ALTER TABLE "rndtechnosoft_interview_task_templates"
  ADD CONSTRAINT "ck_interview_task_templates_duration" CHECK ("duration_hours" BETWEEN 1 AND 720),
  ADD CONSTRAINT "ck_interview_task_templates_answer" CHECK ("allows_file" OR "allows_link" OR "allows_text"),
  ADD CONSTRAINT "ck_interview_task_templates_status" CHECK ("template_status" IN ('ACTIVE', 'ARCHIVED'));

ALTER TABLE "rndtechnosoft_candidate_tasks"
  ADD CONSTRAINT "ck_candidate_tasks_answer" CHECK ("allows_file" OR "allows_link" OR "allows_text"),
  ADD CONSTRAINT "ck_candidate_tasks_status" CHECK ("task_status" IN ('SENT', 'SUBMITTED', 'REVIEWED', 'CANCELLED')),
  ADD CONSTRAINT "ck_candidate_tasks_rating" CHECK ("rating" IS NULL OR "rating" BETWEEN 1 AND 5),
  ADD CONSTRAINT "ck_candidate_tasks_submitted" CHECK ("task_status" NOT IN ('SUBMITTED', 'REVIEWED') OR "submitted_at" IS NOT NULL),
  ADD CONSTRAINT "ck_candidate_tasks_reviewed" CHECK ("task_status" <> 'REVIEWED' OR ("rating" IS NOT NULL AND "reviewed_at" IS NOT NULL));
