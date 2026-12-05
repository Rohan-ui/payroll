import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { PrismaService } from '@/prisma/prisma.service';
import { AuditService } from '@/modules/audit/audit.service';
import { AccessService } from '@/common/access/access.service';
import { AuthenticatedTenantUser } from '@/common/interfaces/authenticated-user.interface';
import { TenantDomainsService } from '@/modules/tenancy/tenant-domains.service';
import { OnboardingMailerService, OnboardingSendOutcome, escapeHtml } from '@/modules/onboarding/onboarding-mailer.service';
import type { ResponseMeta } from '@/modules/onboarding/offers.service';
import { ExitFormQuestionDto, QuestionKind, SaveExitFormTemplateDto } from './dto/exit-interview-forms.dto';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN = /^[A-Za-z0-9_-]{40,60}$/;
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const LINK_DAYS = 14;
const DAY_MS = 86_400_000;
/** Forms go to people still leaving; a cancelled or withdrawn exit gets none. */
const SENDABLE_STATUSES = ['PENDING_APPROVAL', 'IN_PROGRESS', 'COMPLETED'];
const MAX_TEXT: Record<'SHORT_TEXT' | 'LONG_TEXT', number> = { SHORT_TEXT: 300, LONG_TEXT: 4000 };

export interface ExitFormQuestion {
  key: string;
  label: string;
  kind: QuestionKind;
  isRequired: boolean;
  options?: string[];
}
export type ExitFormAnswer = string | number | boolean;

/** The questions as stored: trimmed, keyed by position, choices only on choice questions. */
export function cleanQuestions(questions: ExitFormQuestionDto[]): ExitFormQuestion[] {
  return questions.map((q, i) => {
    const label = q.label.trim();
    if (q.kind !== 'CHOICE') return { key: `q${i + 1}`, label, kind: q.kind, isRequired: q.isRequired };
    const options = [...new Set((q.options ?? []).map((o) => o.trim()).filter(Boolean))];
    if (options.length < 2) throw new BadRequestException(`Give at least two choices for “${label}”.`);
    return { key: `q${i + 1}`, label, kind: q.kind, isRequired: q.isRequired, options };
  });
}

/** Checks each answer against its question; only known questions, in the form each one asks for. */
export function cleanAnswers(questions: ExitFormQuestion[], answers: Record<string, unknown>): Record<string, ExitFormAnswer> {
  const known = new Set(questions.map((q) => q.key));
  if (Object.keys(answers).some((key) => !known.has(key))) throw new BadRequestException('The answers do not match this form. Reload the page and try again.');
  const clean: Record<string, ExitFormAnswer> = {};
  for (const q of questions) {
    const raw = answers[q.key];
    const empty = raw === undefined || raw === null || (typeof raw === 'string' && !raw.trim());
    if (empty) {
      if (q.isRequired) throw new BadRequestException(`Answer “${q.label}”.`);
      continue;
    }
    if (q.kind === 'SHORT_TEXT' || q.kind === 'LONG_TEXT') {
      if (typeof raw !== 'string') throw new BadRequestException(`Answer “${q.label}” in words.`);
      if (raw.trim().length > MAX_TEXT[q.kind]) throw new BadRequestException(`Keep “${q.label}” to ${MAX_TEXT[q.kind]} characters.`);
      clean[q.key] = raw.trim();
    } else if (q.kind === 'RATING') {
      if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1 || raw > 5) throw new BadRequestException(`Rate “${q.label}” from 1 to 5.`);
      clean[q.key] = raw;
    } else if (q.kind === 'YES_NO') {
      if (typeof raw !== 'boolean') throw new BadRequestException(`Answer “${q.label}” with yes or no.`);
      clean[q.key] = raw;
    } else {
      if (typeof raw !== 'string' || !q.options?.includes(raw)) throw new BadRequestException(`Choose one of the options for “${q.label}”.`);
      clean[q.key] = raw;
    }
  }
  return clean;
}

type FormRow = Prisma.rndtechnosoft_exit_interview_formsGetPayload<{ include: { sent_by: { select: { rndtechnosoft_users: { select: { display_name: true } } } } } }>;
type TemplateRow = Prisma.rndtechnosoft_exit_interview_form_templatesGetPayload<object>;

/**
 * Exit interview forms: question sets kept in settings, one sent to a leaving
 * employee through a personal link (no sign-in), answered once, and shown to
 * HR on the exit. The questions are copied at sending, so a later edit to the
 * template never changes what was asked.
 */
@Injectable()
export class ExitInterviewFormsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly access: AccessService,
    private readonly domains: TenantDomainsService,
    private readonly mailer: OnboardingMailerService,
  ) {}

  // ── Templates (settings) ─────────────────────────────────────

  async listTemplates(tenantId: string) {
    const rows = await this.prisma.rndtechnosoft_exit_interview_form_templates.findMany({
      where: { tenant_id: tenantId },
      orderBy: [{ template_status: 'asc' }, { template_name: 'asc' }],
      take: 100,
    });
    return rows.map((t) => this.templateOut(t));
  }

  async createTemplate(tenantId: string, dto: SaveExitFormTemplateDto, actor: AuthenticatedTenantUser) {
    const questions = cleanQuestions(dto.questions);
    const row = await this.prisma.rndtechnosoft_exit_interview_form_templates.create({
      data: {
        id: randomUUID(), tenant_id: tenantId, template_name: dto.name.trim(), intro_text: dto.intro?.trim() || null,
        questions: questions as unknown as Prisma.InputJsonValue, template_status: dto.status ?? 'ACTIVE', created_by_tenant_member_id: actor.tenantMemberId,
      },
    });
    await this.audit.log({ tenantId, actorUserId: actor.userId, actorTenantMemberId: actor.tenantMemberId, actionCode: 'EXIT_FORM_TEMPLATE_CREATED', entityType: 'EXIT_FORM_TEMPLATE', entityId: row.id, newValues: { name: row.template_name, questions: questions.length } });
    return this.templateOut(row);
  }

  async updateTemplate(tenantId: string, id: string, dto: SaveExitFormTemplateDto, actor: AuthenticatedTenantUser) {
    if (!UUID.test(id)) throw new NotFoundException('Exit interview form not found.');
    const questions = cleanQuestions(dto.questions);
    const changed = await this.prisma.rndtechnosoft_exit_interview_form_templates.updateMany({
      where: { tenant_id: tenantId, id },
      data: {
        template_name: dto.name.trim(), intro_text: dto.intro?.trim() || null, questions: questions as unknown as Prisma.InputJsonValue,
        ...(dto.status ? { template_status: dto.status } : {}), updated_at: new Date(),
      },
    });
    if (changed.count === 0) throw new NotFoundException('Exit interview form not found.');
    await this.audit.log({ tenantId, actorUserId: actor.userId, actorTenantMemberId: actor.tenantMemberId, actionCode: 'EXIT_FORM_TEMPLATE_UPDATED', entityType: 'EXIT_FORM_TEMPLATE', entityId: id, newValues: { name: dto.name.trim(), questions: questions.length, status: dto.status } });
    return this.templateOut(await this.prisma.rndtechnosoft_exit_interview_form_templates.findFirstOrThrow({ where: { tenant_id: tenantId, id } }));
  }

  // ── Forms on an exit ─────────────────────────────────────────

  async listForSeparation(tenantId: string, separationId: string) {
    await this.separationOr404(tenantId, separationId);
    const rows = await this.prisma.rndtechnosoft_exit_interview_forms.findMany({
      where: { tenant_id: tenantId, separation_id: separationId },
      orderBy: { created_at: 'desc' },
      take: 20,
      include: this.people,
    });
    return rows.map((f) => this.formOut(f));
  }

  /** Copies the template onto the exit, then emails the employee their personal link. */
  async send(tenantId: string, separationId: string, templateId: string, actor: AuthenticatedTenantUser) {
    const separation = await this.separationOr404(tenantId, separationId);
    if (!SENDABLE_STATUSES.includes(separation.separation_status)) throw new ConflictException('This exit was cancelled or withdrawn, so no form can be sent.');
    const template = await this.prisma.rndtechnosoft_exit_interview_form_templates.findFirst({ where: { tenant_id: tenantId, id: templateId, template_status: 'ACTIVE' } });
    if (!template) throw new NotFoundException('Exit interview form not found, or it is archived.');
    const employee = separation.rndtechnosoft_employees;
    const to = this.employeeEmail(separation.separation_status, employee);
    if (!to) throw new ConflictException('This employee has no email address. Add a work or personal email to their profile, then send the form.');
    const base = await this.baseUrl(tenantId);
    if (!base) throw new ConflictException('The form can’t be sent yet: this workspace has no web address. Ask your platform administrator to set one up.');

    // An expired form no longer waits for answers, so it does not block a new one.
    await this.prisma.rndtechnosoft_exit_interview_forms.updateMany({
      where: { tenant_id: tenantId, separation_id: separation.id, form_status: 'SENT', link_expires_at: { lte: new Date() } },
      data: { form_status: 'CANCELLED', token_hash: null, cancelled_at: new Date(), updated_at: new Date() },
    });
    const formId = randomUUID();
    try {
      await this.prisma.rndtechnosoft_exit_interview_forms.create({
        data: {
          id: formId, tenant_id: tenantId, separation_id: separation.id, template_id: template.id, form_title: template.template_name, intro_text: template.intro_text,
          questions: template.questions as Prisma.InputJsonValue, form_status: 'SENT', link_expires_at: new Date(Date.now() + LINK_DAYS * DAY_MS), sent_by_tenant_member_id: actor.tenantMemberId,
        },
      });
    } catch (error) {
      // The partial unique index allows one open form per exit.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException('A form is already waiting for this employee’s answers. Cancel it first to send another.');
      throw error;
    }
    await this.audit.log({ tenantId, actorUserId: actor.userId, actorTenantMemberId: actor.tenantMemberId, actionCode: 'EXIT_FORM_SENT', entityType: 'EXIT_INTERVIEW_FORM', entityId: formId, metadata: { separationId: separation.id, templateId: template.id } });
    const name = `${employee.preferred_name || employee.first_name} ${employee.last_name ?? ''}`.trim();
    const notification = await this.emailLink(tenantId, formId, separation.id, name, to, base, actor);
    return { form: await this.getForm(tenantId, formId), notifications: [notification] };
  }

  async cancel(tenantId: string, formId: string, actor: AuthenticatedTenantUser) {
    const form = await this.formOr404(tenantId, formId);
    const changed = await this.prisma.rndtechnosoft_exit_interview_forms.updateMany({
      where: { tenant_id: tenantId, id: form.id, form_status: 'SENT' },
      data: { form_status: 'CANCELLED', token_hash: null, cancelled_at: new Date(), updated_at: new Date() },
    });
    if (changed.count === 0) throw new ConflictException('Only a form still waiting for answers can be cancelled.');
    await this.audit.log({ tenantId, actorUserId: actor.userId, actorTenantMemberId: actor.tenantMemberId, actionCode: 'EXIT_FORM_CANCELLED', entityType: 'EXIT_INTERVIEW_FORM', entityId: form.id, metadata: { separationId: form.separation_id } });
    return this.getForm(tenantId, form.id);
  }

  // ── The employee's link ──────────────────────────────────────

  async isKnownLink(token: string) {
    if (!TOKEN.test(token)) return false;
    return (await this.prisma.rndtechnosoft_exit_interview_forms.count({ where: { token_hash: hashToken(token) } })) > 0;
  }

  async publicView(token: string, meta: ResponseMeta) {
    const form = await this.byToken(token, meta);
    const [company, separation] = await Promise.all([
      this.company(form.tenant_id),
      this.prisma.rndtechnosoft_employee_separations.findFirstOrThrow({
        where: { tenant_id: form.tenant_id, id: form.separation_id },
        select: { rndtechnosoft_employees: { select: { first_name: true, last_name: true, preferred_name: true } } },
      }),
    ]);
    const e = separation.rndtechnosoft_employees;
    return {
      companyName: company,
      employeeName: `${e.preferred_name || e.first_name} ${e.last_name ?? ''}`.trim(),
      title: form.form_title,
      intro: form.intro_text,
      questions: form.questions as unknown as ExitFormQuestion[],
      state: form.form_status === 'SUBMITTED' ? 'SUBMITTED' : form.link_expires_at <= new Date() ? 'CLOSED' : 'OPEN',
      submittedAt: form.submitted_at?.toISOString() ?? null,
      expiresAt: form.link_expires_at.toISOString(),
    };
  }

  /** The employee's answers, once, before the link expires. */
  async publicSubmit(token: string, meta: ResponseMeta, answers: Record<string, unknown>) {
    const form = await this.byToken(token, meta);
    if (form.form_status !== 'SENT') throw new ConflictException('This form has already been sent in. Thank you.');
    if (form.link_expires_at <= new Date()) throw new ConflictException('This link has expired. Ask HR for a new one.');
    const clean = cleanAnswers(form.questions as unknown as ExitFormQuestion[], answers);
    const changed = await this.prisma.rndtechnosoft_exit_interview_forms.updateMany({
      where: { tenant_id: form.tenant_id, id: form.id, form_status: 'SENT', token_hash: hashToken(token), link_expires_at: { gt: new Date() } },
      data: { form_status: 'SUBMITTED', answers: clean as Prisma.InputJsonValue, submitted_at: new Date(), updated_at: new Date() },
    });
    if (changed.count === 0) throw new ConflictException('This form can no longer be sent in.');
    await this.audit.log({ tenantId: form.tenant_id, actionCode: 'EXIT_FORM_SUBMITTED', entityType: 'EXIT_INTERVIEW_FORM', entityId: form.id, metadata: { separationId: form.separation_id, ip: meta.ip?.slice(0, 64) ?? null } });
    await this.notifySubmitted(form.tenant_id, form.id);
    return this.publicView(token, meta);
  }

  // ── Internals ────────────────────────────────────────────────

  private readonly people = { sent_by: { select: { rndtechnosoft_users: { select: { display_name: true } } } } } as const;

  private async separationOr404(tenantId: string, id: string) {
    const invalid = new NotFoundException('Exit not found.');
    if (!UUID.test(id)) throw invalid;
    const separation = await this.prisma.rndtechnosoft_employee_separations.findFirst({
      where: { tenant_id: tenantId, id },
      select: {
        id: true, separation_status: true,
        rndtechnosoft_employees: { select: { first_name: true, last_name: true, preferred_name: true, work_email: true, personal_email: true, rndtechnosoft_users: { select: { email: true } } } },
      },
    });
    if (!separation) throw invalid;
    return separation;
  }

  private async formOr404(tenantId: string, id: string) {
    if (!UUID.test(id)) throw new NotFoundException('Form not found.');
    const form = await this.prisma.rndtechnosoft_exit_interview_forms.findFirst({ where: { tenant_id: tenantId, id } });
    if (!form) throw new NotFoundException('Form not found.');
    return form;
  }

  private async getForm(tenantId: string, id: string) {
    return this.formOut(await this.prisma.rndtechnosoft_exit_interview_forms.findFirstOrThrow({ where: { tenant_id: tenantId, id }, include: this.people }));
  }

  /** As offboarding emails: the work address while employed, the personal one once the exit is complete. */
  private employeeEmail(status: string, e: { work_email: string | null; personal_email: string | null; rndtechnosoft_users: { email: string } | null }) {
    const email = status === 'COMPLETED' ? e.personal_email || e.work_email || e.rndtechnosoft_users?.email : e.work_email || e.rndtechnosoft_users?.email || e.personal_email;
    return email?.trim().toLowerCase() || null;
  }

  private async baseUrl(tenantId: string) {
    const subdomain = (await this.domains.primarySubdomains([tenantId])).get(tenantId)?.subdomain;
    if (subdomain) return this.domains.workspaceUrl(subdomain);
    // Without workspace addresses (development) the app has one address.
    return this.domains.addressOf('x') ? null : this.domains.workspaceUrl('x');
  }

  private async company(tenantId: string) {
    const t = await this.prisma.rndtechnosoft_tenants.findFirst({ where: { id: tenantId }, select: { display_name: true, legal_name: true } });
    return t?.display_name || t?.legal_name || 'HR';
  }

  private async emailLink(tenantId: string, formId: string, separationId: string, name: string, to: string, base: string, actor: AuthenticatedTenantUser): Promise<OnboardingSendOutcome> {
    const company = await this.company(tenantId);
    const outcome = await this.mailer.send({
      tenantId,
      idempotencyKey: `exit-form:${formId}:link`,
      templateCode: 'OFFBOARDING_EXIT_FORM',
      initiatedBy: actor,
      to,
      subject: '',
      text: '',
      html: '',
      separationId,
      build: async () => {
        // The token exists only in this email: the database keeps its hash.
        const token = randomBytes(32).toString('base64url');
        const form = await this.prisma.rndtechnosoft_exit_interview_forms.update({ where: { tenant_id_id: { tenant_id: tenantId, id: formId } }, data: { token_hash: hashToken(token), updated_at: new Date() } });
        const url = `${base}/exit-form?token=${encodeURIComponent(token)}`;
        const until = form.link_expires_at.toUTCString().replace(/ \d\d:\d\d:\d\d GMT$/, '');
        const intro = `Dear ${name}, as you leave ${company}, we would value your honest feedback. Please fill in this short exit interview form: ${form.form_title}.`;
        const note = `The link works until ${until} and can be used once. It is for you only; please don't forward it.`;
        return {
          subject: `${company}: your exit interview form`,
          text: [intro, '', url, '', note, '', company].join('\n'),
          html: `<p>${escapeHtml(intro)}</p><p><a href="${escapeHtml(url)}">Open the form</a></p><p>${escapeHtml(note)}</p><p>${escapeHtml(company)}</p>`,
        };
      },
    });
    if (outcome.status === 'SENT' && !outcome.duplicate) {
      await this.prisma.rndtechnosoft_exit_interview_forms.update({ where: { tenant_id_id: { tenant_id: tenantId, id: formId } }, data: { emailed_at: new Date() } });
    }
    return outcome;
  }

  /** Tells whoever sent the form that the answers are in. A failed email is recorded, never thrown. */
  private async notifySubmitted(tenantId: string, formId: string) {
    const form = await this.prisma.rndtechnosoft_exit_interview_forms.findFirstOrThrow({
      where: { tenant_id: tenantId, id: formId },
      include: {
        sent_by: { select: { rndtechnosoft_users: { select: { email: true } } } },
        rndtechnosoft_employee_separations: { select: { rndtechnosoft_employees: { select: { first_name: true, last_name: true, preferred_name: true } } } },
      },
    });
    const to = form.sent_by?.rndtechnosoft_users.email;
    if (!to) return;
    const e = form.rndtechnosoft_employee_separations.rndtechnosoft_employees;
    const name = `${e.preferred_name || e.first_name} ${e.last_name ?? ''}`.trim();
    const text = `${name} sent in the exit interview form "${form.form_title}". Open their exit in Offboarding to read the answers.`;
    await this.mailer.send({ tenantId, idempotencyKey: `exit-form:${formId}:submitted`, templateCode: 'OFFBOARDING_EXIT_FORM_SUBMITTED', to, subject: `Exit interview form sent in: ${name}`, text, html: `<p>${escapeHtml(text)}</p>`, separationId: form.separation_id });
  }

  private async byToken(token: string, meta: ResponseMeta) {
    const invalid = new NotFoundException('This form link is not valid.');
    if (!TOKEN.test(token)) throw invalid;
    const form = await this.prisma.rndtechnosoft_exit_interview_forms.findFirst({ where: { token_hash: hashToken(token) } });
    if (!form || form.form_status === 'CANCELLED') throw invalid;
    const host = await this.domains.resolveHost(meta.host);
    if (host.kind === 'foreign' || host.kind === 'unknown' || (host.kind === 'tenant' && host.tenantId !== form.tenant_id)) throw invalid;
    const modules = await this.access.getModuleStates(form.tenant_id);
    if (!modules.HRMS) throw invalid;
    return form;
  }

  private templateOut(t: TemplateRow) {
    return {
      id: t.id, name: t.template_name, intro: t.intro_text, questions: t.questions as unknown as ExitFormQuestion[],
      status: t.template_status as 'ACTIVE' | 'ARCHIVED', updatedAt: t.updated_at.toISOString(),
    };
  }

  private formOut(f: FormRow) {
    const expired = f.form_status === 'SENT' && f.link_expires_at <= new Date();
    return {
      id: f.id, separationId: f.separation_id, templateId: f.template_id, title: f.form_title, intro: f.intro_text,
      questions: f.questions as unknown as ExitFormQuestion[],
      status: (expired ? 'EXPIRED' : f.form_status) as 'SENT' | 'EXPIRED' | 'SUBMITTED' | 'CANCELLED',
      emailed: Boolean(f.emailed_at),
      sentBy: f.sent_by?.rndtechnosoft_users.display_name ?? null,
      sentAt: f.created_at.toISOString(),
      expiresAt: f.link_expires_at.toISOString(),
      submittedAt: f.submitted_at?.toISOString() ?? null,
      answers: (f.answers as Record<string, ExitFormAnswer> | null) ?? null,
    };
  }
}
