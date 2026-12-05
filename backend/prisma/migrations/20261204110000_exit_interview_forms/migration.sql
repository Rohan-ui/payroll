-- Exit interview forms: question templates kept in settings, and a copy sent to a leaving employee
-- through a one-time link, with their answers. The questions are copied at sending, so editing a
-- template never changes a form already sent or answered.
CREATE TABLE "rndtechnosoft_exit_interview_form_templates" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "template_name" VARCHAR(160) NOT NULL,
    "intro_text" VARCHAR(2000),
    -- [{ "key", "label", "kind": SHORT_TEXT|LONG_TEXT|RATING|YES_NO|CHOICE, "isRequired", "options"? }], checked by the application.
    "questions" JSONB NOT NULL,
    "template_status" VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    "created_by_tenant_member_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    CONSTRAINT "rndtechnosoft_exit_interview_form_templates_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ck_exit_interview_form_templates_status" CHECK ("template_status" IN ('ACTIVE', 'ARCHIVED')),
    CONSTRAINT "ck_exit_interview_form_templates_questions" CHECK (jsonb_typeof("questions") = 'array')
);
CREATE UNIQUE INDEX "uq_exit_interview_form_templates_tenant_id" ON "rndtechnosoft_exit_interview_form_templates"("tenant_id", "id");
CREATE INDEX "ix_exit_interview_form_templates_status" ON "rndtechnosoft_exit_interview_form_templates"("tenant_id", "template_status");
ALTER TABLE "rndtechnosoft_exit_interview_form_templates" ADD CONSTRAINT "fk_exit_interview_form_templates_tenant"
    FOREIGN KEY ("tenant_id") REFERENCES "rndtechnosoft_tenants"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "rndtechnosoft_exit_interview_form_templates" ADD CONSTRAINT "fk_exit_interview_form_templates_created_by"
    FOREIGN KEY ("tenant_id", "created_by_tenant_member_id") REFERENCES "rndtechnosoft_tenant_members"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

CREATE TABLE "rndtechnosoft_exit_interview_forms" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "separation_id" UUID NOT NULL,
    "template_id" UUID,
    "form_title" VARCHAR(160) NOT NULL,
    "intro_text" VARCHAR(2000),
    "questions" JSONB NOT NULL,
    "form_status" VARCHAR(16) NOT NULL DEFAULT 'SENT',
    "token_hash" CHAR(64),
    "link_expires_at" TIMESTAMPTZ(6) NOT NULL,
    "emailed_at" TIMESTAMPTZ(6),
    "sent_by_tenant_member_id" UUID,
    "submitted_at" TIMESTAMPTZ(6),
    -- { "<question key>": answer }, against the questions copied above.
    "answers" JSONB,
    "cancelled_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    CONSTRAINT "rndtechnosoft_exit_interview_forms_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ck_exit_interview_forms_status" CHECK ("form_status" IN ('SENT', 'SUBMITTED', 'CANCELLED')),
    CONSTRAINT "ck_exit_interview_forms_answers" CHECK (("form_status" = 'SUBMITTED') = ("answers" IS NOT NULL AND "submitted_at" IS NOT NULL))
);
CREATE UNIQUE INDEX "uq_exit_interview_forms_token" ON "rndtechnosoft_exit_interview_forms"("token_hash");
CREATE UNIQUE INDEX "uq_exit_interview_forms_tenant_id" ON "rndtechnosoft_exit_interview_forms"("tenant_id", "id");
CREATE INDEX "ix_exit_interview_forms_separation" ON "rndtechnosoft_exit_interview_forms"("tenant_id", "separation_id");
-- One form waiting for answers per exit at a time.
CREATE UNIQUE INDEX "uq_exit_interview_forms_open" ON "rndtechnosoft_exit_interview_forms"("tenant_id", "separation_id") WHERE "form_status" = 'SENT';
ALTER TABLE "rndtechnosoft_exit_interview_forms" ADD CONSTRAINT "fk_exit_interview_forms_separation"
    FOREIGN KEY ("tenant_id", "separation_id") REFERENCES "rndtechnosoft_employee_separations"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "rndtechnosoft_exit_interview_forms" ADD CONSTRAINT "fk_exit_interview_forms_template"
    FOREIGN KEY ("tenant_id", "template_id") REFERENCES "rndtechnosoft_exit_interview_form_templates"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "rndtechnosoft_exit_interview_forms" ADD CONSTRAINT "fk_exit_interview_forms_sent_by"
    FOREIGN KEY ("tenant_id", "sent_by_tenant_member_id") REFERENCES "rndtechnosoft_tenant_members"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
