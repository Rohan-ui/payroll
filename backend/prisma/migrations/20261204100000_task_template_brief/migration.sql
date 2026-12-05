-- A brief file HR attaches to a task template (e.g. the assignment as a PDF). A sent task keeps its own copy of the reference,
-- so replacing or removing the template's brief never changes what a candidate already received.
ALTER TABLE "rndtechnosoft_interview_task_templates"
    ADD COLUMN "brief_storage_key" VARCHAR(500),
    ADD COLUMN "brief_file_name" VARCHAR(200),
    ADD COLUMN "brief_content_type" VARCHAR(100),
    ADD COLUMN "brief_size_bytes" INTEGER,
    ADD COLUMN "brief_sha256" VARCHAR(64);

ALTER TABLE "rndtechnosoft_candidate_tasks"
    ADD COLUMN "brief_storage_key" VARCHAR(500),
    ADD COLUMN "brief_file_name" VARCHAR(200),
    ADD COLUMN "brief_content_type" VARCHAR(100),
    ADD COLUMN "brief_size_bytes" INTEGER,
    ADD COLUMN "brief_sha256" VARCHAR(64);

-- All five are set together or not at all.
ALTER TABLE "rndtechnosoft_interview_task_templates" ADD CONSTRAINT "ck_interview_task_templates_brief"
    CHECK ((brief_storage_key IS NULL) = (brief_file_name IS NULL) AND (brief_storage_key IS NULL) = (brief_content_type IS NULL) AND (brief_storage_key IS NULL) = (brief_size_bytes IS NULL) AND (brief_storage_key IS NULL) = (brief_sha256 IS NULL));
ALTER TABLE "rndtechnosoft_candidate_tasks" ADD CONSTRAINT "ck_candidate_tasks_brief"
    CHECK ((brief_storage_key IS NULL) = (brief_file_name IS NULL) AND (brief_storage_key IS NULL) = (brief_content_type IS NULL) AND (brief_storage_key IS NULL) = (brief_size_bytes IS NULL) AND (brief_storage_key IS NULL) = (brief_sha256 IS NULL));
