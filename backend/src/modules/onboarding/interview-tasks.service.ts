import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, rndtechnosoft_interview_task_templates as TaskTemplateRow } from '@prisma/client';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { PrismaService } from '@/prisma/prisma.service';
import { AuditService } from '@/modules/audit/audit.service';
import { AccessService } from '@/common/access/access.service';
import { AuthenticatedTenantUser } from '@/common/interfaces/authenticated-user.interface';
import { PrivateStorageService } from '@/common/storage/private-storage.service';
import { TenantDomainsService } from '@/modules/tenancy/tenant-domains.service';
import { CandidatesService } from './candidates.service';
import { OnboardingMailerService, OnboardingSendOutcome, escapeHtml } from './onboarding-mailer.service';
import { OffersService, ResponseMeta } from './offers.service';
import { CandidateStatus } from './onboarding-workflow';
import { MAX_FILE_BYTES, safeFilename, sniffFileKind } from './candidate-documents';
import { MAX_TASK_HOURS, ReviewCandidateTaskDto, SaveTaskTemplateDto, SendCandidateTaskDto, SubmitCandidateTaskDto } from './dto/interview-tasks.dto';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN = /^[A-Za-z0-9_-]{40,60}$/;
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const HOUR_MS = 3600 * 1000;
/** A task is sent while the candidate is still being assessed. */
export const TASKABLE_STATUSES: readonly CandidateStatus[] = ['NEW', 'FORM_SENT', 'FORM_SUBMITTED', 'SCREENING', 'ELIGIBLE', 'INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED'];
const OFFICE = { docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' } as const;

export interface UploadedTaskFile {
  originalname?: string;
  buffer: Buffer;
  size: number;
}

/**
 * A task answer's real kind from its bytes: what document uploads accept
 * (PDF, JPG, PNG) plus ZIP archives, which is also what Word, Excel and
 * PowerPoint files are. Never trusted from the name or the browser.
 */
export function sniffTaskFile(bytes: Buffer, originalName: string | undefined): { contentType: string; extension: string } | null {
  const known = sniffFileKind(bytes);
  if (known) return known;
  const isZip = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
  if (!isZip) return null;
  const named = (originalName ?? '').toLowerCase().match(/\.(docx|xlsx|pptx)$/)?.[1] as keyof typeof OFFICE | undefined;
  return named ? { contentType: OFFICE[named], extension: named } : { contentType: 'application/zip', extension: 'zip' };
}

/** A link the candidate gives: an http(s) address, nothing that runs in the reviewer's browser. */
export function cleanLink(value: string): string {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new BadRequestException('Enter the full link, starting with https://');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new BadRequestException('Enter a web link starting with https://');
  return url.toString();
}

type TaskRow = Prisma.rndtechnosoft_candidate_tasksGetPayload<{ include: { sent_by: { select: { rndtechnosoft_users: { select: { display_name: true } } } }; reviewed_by: { select: { rndtechnosoft_users: { select: { display_name: true } } } } } }>;

/**
 * Take-home tasks for candidates: templates kept in settings, a task sent with
 * a deadline through a personal link, the candidate's one answer (a file, a
 * link and/or written text) before the deadline, and a reviewer's rating.
 */
@Injectable()
export class InterviewTasksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly access: AccessService,
    private readonly candidates: CandidatesService,
    private readonly mailer: OnboardingMailerService,
    private readonly offers: OffersService,
    private readonly storage: PrivateStorageService,
    private readonly domains: TenantDomainsService,
  ) {}

  // ── Templates (settings) ─────────────────────────────────────

  async listTemplates(tenantId: string) {
    const rows = await this.prisma.rndtechnosoft_interview_task_templates.findMany({
      where: { tenant_id: tenantId },
      orderBy: [{ template_status: 'asc' }, { task_title: 'asc' }],
      take: 200,
    });
    return rows.map((t) => this.templateOut(t));
  }

  async createTemplate(tenantId: string, dto: SaveTaskTemplateDto, actor: AuthenticatedTenantUser) {
    this.assertAnswerAllowed(dto);
    const row = await this.prisma.rndtechnosoft_interview_task_templates.create({
      data: {
        id: randomUUID(), tenant_id: tenantId, task_title: dto.title.trim(), instructions: dto.instructions.trim(), duration_hours: dto.durationHours,
        allows_file: dto.allowsFile, allows_link: dto.allowsLink, allows_text: dto.allowsText, template_status: dto.status ?? 'ACTIVE',
        created_by_tenant_member_id: actor.tenantMemberId,
      },
    });
    await this.audit.log({ tenantId, actorUserId: actor.userId, actorTenantMemberId: actor.tenantMemberId, actionCode: 'INTERVIEW_TASK_TEMPLATE_CREATED', entityType: 'INTERVIEW_TASK_TEMPLATE', entityId: row.id, newValues: { title: row.task_title } });
    return this.templateOut(row);
  }

  async updateTemplate(tenantId: string, id: string, dto: SaveTaskTemplateDto, actor: AuthenticatedTenantUser) {
    this.assertAnswerAllowed(dto);
    if (!UUID.test(id)) throw new NotFoundException('Task template not found.');
    const updated = await this.prisma.rndtechnosoft_interview_task_templates.updateMany({
      where: { tenant_id: tenantId, id },
      data: {
        task_title: dto.title.trim(), instructions: dto.instructions.trim(), duration_hours: dto.durationHours,
        allows_file: dto.allowsFile, allows_link: dto.allowsLink, allows_text: dto.allowsText, ...(dto.status ? { template_status: dto.status } : {}), updated_at: new Date(),
      },
    });
    if (updated.count === 0) throw new NotFoundException('Task template not found.');
    await this.audit.log({ tenantId, actorUserId: actor.userId, actorTenantMemberId: actor.tenantMemberId, actionCode: 'INTERVIEW_TASK_TEMPLATE_UPDATED', entityType: 'INTERVIEW_TASK_TEMPLATE', entityId: id, newValues: { title: dto.title.trim(), status: dto.status } });
    const row = await this.prisma.rndtechnosoft_interview_task_templates.findFirstOrThrow({ where: { tenant_id: tenantId, id } });
    return this.templateOut(row);
  }

  /** Attaches (or replaces) the template's brief. Tasks already sent keep the brief they were sent with. */
  async attachBrief(tenantId: string, id: string, file: UploadedTaskFile | undefined, actor: AuthenticatedTenantUser) {
    const template = await this.templateOr404(tenantId, id);
    if (!file) throw new BadRequestException('Choose a file to attach.');
    if (file.size > MAX_FILE_BYTES) throw new BadRequestException('The file is larger than 10 MB.');
    const kind = sniffTaskFile(file.buffer, file.originalname);
    if (!kind) throw new BadRequestException('Attach a PDF, image (JPG or PNG), Word, Excel, PowerPoint or ZIP file.');
    const saved = await this.storage.save(tenantId, 'task-briefs', file.buffer, kind.extension);
    const row = await this.prisma.rndtechnosoft_interview_task_templates.update({
      where: { tenant_id_id: { tenant_id: tenantId, id: template.id } },
      data: {
        brief_storage_key: saved.key, brief_file_name: safeFilename(file.originalname, kind.extension, 'brief'), brief_content_type: kind.contentType,
        brief_size_bytes: file.size, brief_sha256: saved.sha256, updated_at: new Date(),
      },
    });
    await this.audit.log({ tenantId, actorUserId: actor.userId, actorTenantMemberId: actor.tenantMemberId, actionCode: 'INTERVIEW_TASK_TEMPLATE_BRIEF_ATTACHED', entityType: 'INTERVIEW_TASK_TEMPLATE', entityId: template.id, newValues: { fileName: row.brief_file_name, sizeBytes: file.size } });
    return this.templateOut(row);
  }

  async removeBrief(tenantId: string, id: string, actor: AuthenticatedTenantUser) {
    const template = await this.templateOr404(tenantId, id);
    if (!template.brief_storage_key) return this.templateOut(template);
    // The stored file stays: tasks already sent may still point at it.
    const row = await this.prisma.rndtechnosoft_interview_task_templates.update({
      where: { tenant_id_id: { tenant_id: tenantId, id: template.id } },
      data: { brief_storage_key: null, brief_file_name: null, brief_content_type: null, brief_size_bytes: null, brief_sha256: null, updated_at: new Date() },
    });
    await this.audit.log({ tenantId, actorUserId: actor.userId, actorTenantMemberId: actor.tenantMemberId, actionCode: 'INTERVIEW_TASK_TEMPLATE_BRIEF_REMOVED', entityType: 'INTERVIEW_TASK_TEMPLATE', entityId: template.id, oldValues: { fileName: template.brief_file_name } });
    return this.templateOut(row);
  }

  async templateBrief(tenantId: string, id: string) {
    const template = await this.templateOr404(tenantId, id);
    if (!template.brief_storage_key) throw new NotFoundException('This template has no brief attached.');
    return { bytes: await this.storage.read(tenantId, template.brief_storage_key), contentType: template.brief_content_type ?? 'application/octet-stream', filename: template.brief_file_name ?? 'brief' };
  }

  async taskBrief(tenantId: string, taskId: string) {
    const task = await this.taskOr404(tenantId, taskId);
    if (!task.brief_storage_key) throw new NotFoundException('This task has no brief attached.');
    return { bytes: await this.storage.read(tenantId, task.brief_storage_key), contentType: task.brief_content_type ?? 'application/octet-stream', filename: task.brief_file_name ?? 'brief' };
  }

  // ── Tasks on a candidate ─────────────────────────────────────

  async listForCandidate(tenantId: string, candidateId: string) {
    const id = this.candidates.idOr404(candidateId);
    const rows = await this.prisma.rndtechnosoft_candidate_tasks.findMany({
      where: { tenant_id: tenantId, candidate_id: id },
      orderBy: { created_at: 'desc' },
      take: 50,
      include: this.people,
    });
    return rows.map((t) => this.taskOut(t));
  }

  /** Copies the template onto the candidate, then emails the personal link. */
  async send(tenantId: string, candidateId: string, dto: SendCandidateTaskDto, actor: AuthenticatedTenantUser) {
    const id = this.candidates.idOr404(candidateId);
    const template = await this.prisma.rndtechnosoft_interview_task_templates.findFirst({ where: { tenant_id: tenantId, id: dto.templateId, template_status: 'ACTIVE' } });
    if (!template) throw new NotFoundException('Task template not found, or it is archived.');
    const now = Date.now();
    const due = dto.dueAt ? new Date(dto.dueAt) : new Date(now + template.duration_hours * HOUR_MS);
    if (due.getTime() < now + HOUR_MS) throw new BadRequestException('Give the candidate at least an hour: choose a later due time.');
    if (due.getTime() > now + MAX_TASK_HOURS * HOUR_MS) throw new BadRequestException('A task can be due at most 30 days from now.');
    const base = await this.offers.responseBaseUrl(tenantId);
    if (!base) throw new ConflictException('The task can’t be sent yet: this workspace has no web address. Ask your platform administrator to set one up.');

    const taskId = randomUUID();
    const candidate = await this.prisma.$transaction(async (tx) => {
      const locked = await this.candidates.lockCandidate(tx, tenantId, id);
      if (locked.archived_at) throw new ConflictException('Restore the candidate before sending them a task.');
      if (!TASKABLE_STATUSES.includes(locked.candidate_status as CandidateStatus)) throw new ConflictException('Tasks are sent while a candidate is being assessed, before a decision.');
      await tx.rndtechnosoft_candidate_tasks.create({
        data: {
          id: taskId, tenant_id: tenantId, candidate_id: id, template_id: template.id, task_title: template.task_title, instructions: template.instructions,
          allows_file: template.allows_file, allows_link: template.allows_link, allows_text: template.allows_text, due_at: due, task_status: 'SENT',
          sent_by_tenant_member_id: actor.tenantMemberId,
          brief_storage_key: template.brief_storage_key, brief_file_name: template.brief_file_name, brief_content_type: template.brief_content_type,
          brief_size_bytes: template.brief_size_bytes, brief_sha256: template.brief_sha256,
        },
      });
      await this.candidates.recordEvent(tx, tenantId, id, { type: 'TASK_SENT', summary: `Task sent: ${template.task_title}`, actorMemberId: actor.tenantMemberId, metadata: { taskId, dueAt: due.toISOString() } });
      return locked;
    });
    await this.audit.log({ tenantId, actorUserId: actor.userId, actorTenantMemberId: actor.tenantMemberId, actionCode: 'CANDIDATE_TASK_SENT', entityType: 'CANDIDATE_TASK', entityId: taskId, metadata: { candidateId: id, templateId: template.id } });
    const notification = await this.emailLink(tenantId, taskId, id, candidate.full_name, candidate.email, base, actor);
    return { task: await this.getTask(tenantId, taskId), notifications: [notification] };
  }

  /** Emails the link again when the first email could not go out. */
  async resend(tenantId: string, taskId: string, actor: AuthenticatedTenantUser) {
    const task = await this.taskOr404(tenantId, taskId);
    if (task.task_status !== 'SENT') throw new ConflictException('Only a task still waiting for an answer can be sent again.');
    if (task.sent_at) throw new ConflictException('The candidate already has the link.');
    if (task.due_at <= new Date()) throw new ConflictException('This task is past its due time. Send a new one instead.');
    const base = await this.offers.responseBaseUrl(tenantId);
    if (!base) throw new ConflictException('The task can’t be sent yet: this workspace has no web address.');
    const candidate = await this.prisma.rndtechnosoft_candidates.findFirstOrThrow({ where: { tenant_id: tenantId, id: task.candidate_id }, select: { full_name: true, email: true } });
    const notification = await this.emailLink(tenantId, task.id, task.candidate_id, candidate.full_name, candidate.email, base, actor);
    return { task: await this.getTask(tenantId, task.id), notifications: [notification] };
  }

  async cancel(tenantId: string, taskId: string, reason: string, actor: AuthenticatedTenantUser) {
    const task = await this.taskOr404(tenantId, taskId);
    if (task.task_status !== 'SENT') throw new ConflictException('Only a task still waiting for an answer can be cancelled.');
    await this.prisma.$transaction(async (tx) => {
      const changed = await tx.rndtechnosoft_candidate_tasks.updateMany({
        where: { tenant_id: tenantId, id: task.id, task_status: 'SENT' },
        data: { task_status: 'CANCELLED', cancel_reason: reason.trim(), token_hash: null, updated_at: new Date() },
      });
      if (changed.count === 0) throw new ConflictException('The candidate submitted it a moment ago; refresh to see their answer.');
      await this.candidates.recordEvent(tx, tenantId, task.candidate_id, { type: 'TASK_CANCELLED', summary: `Task cancelled: ${task.task_title}`, notes: reason.trim(), actorMemberId: actor.tenantMemberId, metadata: { taskId: task.id } });
    });
    await this.audit.log({ tenantId, actorUserId: actor.userId, actorTenantMemberId: actor.tenantMemberId, actionCode: 'CANDIDATE_TASK_CANCELLED', entityType: 'CANDIDATE_TASK', entityId: task.id, metadata: { reason: reason.trim() } });
    return this.getTask(tenantId, task.id);
  }

  /** A rating and notes on a submitted answer; it can be revised. */
  async review(tenantId: string, taskId: string, dto: ReviewCandidateTaskDto, actor: AuthenticatedTenantUser) {
    const task = await this.taskOr404(tenantId, taskId);
    if (task.task_status !== 'SUBMITTED' && task.task_status !== 'REVIEWED') throw new ConflictException('A task is reviewed once the candidate has submitted it.');
    await this.prisma.$transaction(async (tx) => {
      await tx.rndtechnosoft_candidate_tasks.update({
        where: { tenant_id_id: { tenant_id: tenantId, id: task.id } },
        data: { task_status: 'REVIEWED', rating: dto.rating, review_notes: dto.notes?.trim() || null, reviewed_by_tenant_member_id: actor.tenantMemberId, reviewed_at: new Date(), updated_at: new Date() },
      });
      await this.candidates.recordEvent(tx, tenantId, task.candidate_id, { type: 'TASK_REVIEWED', summary: `Task reviewed: ${task.task_title} (${dto.rating}/5)`, actorMemberId: actor.tenantMemberId, metadata: { taskId: task.id, rating: dto.rating } });
    });
    return this.getTask(tenantId, task.id);
  }

  async fileContent(tenantId: string, taskId: string, actor: AuthenticatedTenantUser) {
    const task = await this.taskOr404(tenantId, taskId);
    if (!task.file_storage_key) throw new NotFoundException('This answer has no file.');
    const bytes = await this.storage.read(tenantId, task.file_storage_key);
    await this.audit.log({ tenantId, actorUserId: actor.userId, actorTenantMemberId: actor.tenantMemberId, actionCode: 'CANDIDATE_TASK_FILE_VIEWED', entityType: 'CANDIDATE_TASK', entityId: task.id });
    return { bytes, contentType: task.file_content_type ?? 'application/octet-stream', filename: task.file_name ?? 'answer' };
  }

  // ── The candidate's link ─────────────────────────────────────

  async isKnownLink(token: string) {
    if (!TOKEN.test(token)) return false;
    return (await this.prisma.rndtechnosoft_candidate_tasks.count({ where: { token_hash: hashToken(token) } })) > 0;
  }

  /** What the candidate sees: the task, the time left, and their answer once given. */
  async publicView(token: string, meta: ResponseMeta) {
    const task = await this.byToken(token, meta);
    const company = await this.offers.companyName(task.tenant_id);
    const candidate = await this.prisma.rndtechnosoft_candidates.findFirstOrThrow({ where: { tenant_id: task.tenant_id, id: task.candidate_id }, select: { full_name: true } });
    const submitted = task.task_status === 'SUBMITTED' || task.task_status === 'REVIEWED';
    return {
      companyName: company,
      candidateName: candidate.full_name,
      title: task.task_title,
      instructions: task.instructions,
      dueAt: task.due_at.toISOString(),
      allows: { file: task.allows_file, link: task.allows_link, text: task.allows_text },
      brief: task.brief_file_name ? { name: task.brief_file_name, sizeBytes: task.brief_size_bytes } : null,
      // Reviews are internal: the candidate only sees that it was received.
      state: submitted ? 'SUBMITTED' : task.due_at <= new Date() ? 'CLOSED' : 'OPEN',
      submittedAt: task.submitted_at?.toISOString() ?? null,
      maxFileBytes: MAX_FILE_BYTES,
    };
  }

  /** The brief sent with the task, for the candidate to download while the link works. */
  async publicBrief(token: string, meta: ResponseMeta) {
    const task = await this.byToken(token, meta);
    if (!task.brief_storage_key) throw new NotFoundException('This task has no brief attached.');
    return { bytes: await this.storage.read(task.tenant_id, task.brief_storage_key), contentType: task.brief_content_type ?? 'application/octet-stream', filename: task.brief_file_name ?? 'brief' };
  }

  /** The candidate's one answer, accepted only before the deadline and in the forms the task allows. */
  async publicSubmit(token: string, meta: ResponseMeta, dto: SubmitCandidateTaskDto, file: UploadedTaskFile | undefined) {
    const task = await this.byToken(token, meta);
    if (task.task_status !== 'SENT') throw new ConflictException('This task has already been submitted.');
    if (task.due_at <= new Date()) throw new ConflictException('The time for this task is over, so it can no longer be submitted.');
    const text = dto.text?.trim() || null;
    const link = dto.link?.trim() ? cleanLink(dto.link) : null;
    if (text && !task.allows_text) throw new BadRequestException('This task does not take a written answer.');
    if (link && !task.allows_link) throw new BadRequestException('This task does not take a link.');
    if (file && !task.allows_file) throw new BadRequestException('This task does not take a file.');
    if (!text && !link && !file) throw new BadRequestException('Add your answer before submitting.');

    let stored: { key: string; sha256: string; name: string; contentType: string; size: number } | null = null;
    if (file) {
      if (file.size > MAX_FILE_BYTES) throw new BadRequestException('The file is larger than 10 MB.');
      const kind = sniffTaskFile(file.buffer, file.originalname);
      if (!kind) throw new BadRequestException('Upload a PDF, image (JPG or PNG), Word, Excel, PowerPoint or ZIP file.');
      const saved = await this.storage.save(task.tenant_id, 'candidate-tasks', file.buffer, kind.extension);
      stored = { key: saved.key, sha256: saved.sha256, name: safeFilename(file.originalname, kind.extension, 'answer'), contentType: kind.contentType, size: file.size };
    }

    await this.prisma.$transaction(async (tx) => {
      // Only one answer: a second submit at the same moment finds it no longer SENT.
      const changed = await tx.rndtechnosoft_candidate_tasks.updateMany({
        where: { tenant_id: task.tenant_id, id: task.id, task_status: 'SENT', token_hash: hashToken(token), due_at: { gt: new Date() } },
        data: {
          task_status: 'SUBMITTED', submitted_at: new Date(), submission_text: text, submission_link: link,
          file_storage_key: stored?.key ?? null, file_name: stored?.name ?? null, file_content_type: stored?.contentType ?? null, file_size_bytes: stored?.size ?? null, file_sha256: stored?.sha256 ?? null,
          updated_at: new Date(),
        },
      });
      if (changed.count === 0) throw new ConflictException('This task can no longer be submitted.');
      await this.candidates.recordEvent(tx, task.tenant_id, task.candidate_id, { type: 'TASK_SUBMITTED', summary: `Task submitted: ${task.task_title}`, metadata: { taskId: task.id, ip: meta.ip?.slice(0, 64) ?? null } });
    });
    await this.notifySubmitted(task.tenant_id, task.id);
    return this.publicView(token, meta);
  }

  // ── Internals ────────────────────────────────────────────────

  private readonly people = {
    sent_by: { select: { rndtechnosoft_users: { select: { display_name: true } } } },
    reviewed_by: { select: { rndtechnosoft_users: { select: { display_name: true } } } },
  } as const;

  private assertAnswerAllowed(dto: SaveTaskTemplateDto) {
    if (!dto.allowsFile && !dto.allowsLink && !dto.allowsText) throw new BadRequestException('Allow at least one way to answer: a file, a link or written text.');
  }

  private async templateOr404(tenantId: string, id: string) {
    if (!UUID.test(id)) throw new NotFoundException('Task template not found.');
    const template = await this.prisma.rndtechnosoft_interview_task_templates.findFirst({ where: { tenant_id: tenantId, id } });
    if (!template) throw new NotFoundException('Task template not found.');
    return template;
  }

  private async taskOr404(tenantId: string, taskId: string) {
    if (!UUID.test(taskId)) throw new NotFoundException('Task not found.');
    const task = await this.prisma.rndtechnosoft_candidate_tasks.findFirst({ where: { tenant_id: tenantId, id: taskId } });
    if (!task) throw new NotFoundException('Task not found.');
    return task;
  }

  private async getTask(tenantId: string, taskId: string) {
    return this.taskOut(await this.prisma.rndtechnosoft_candidate_tasks.findFirstOrThrow({ where: { tenant_id: tenantId, id: taskId }, include: this.people }));
  }

  private async emailLink(tenantId: string, taskId: string, candidateId: string, name: string, email: string, base: string, actor: AuthenticatedTenantUser): Promise<OnboardingSendOutcome> {
    const company = await this.offers.companyName(tenantId);
    const outcome = await this.mailer.send({
      tenantId,
      idempotencyKey: `task:${taskId}:link`,
      templateCode: 'CANDIDATE_TASK_LINK',
      initiatedBy: actor,
      to: email,
      subject: '',
      text: '',
      html: '',
      candidateId,
      build: async () => {
        const token = randomBytes(32).toString('base64url');
        const task = await this.prisma.rndtechnosoft_candidate_tasks.update({ where: { tenant_id_id: { tenant_id: tenantId, id: taskId } }, data: { token_hash: hashToken(token), updated_at: new Date() } });
        const url = `${base}/task?token=${encodeURIComponent(token)}`;
        const due = task.due_at.toUTCString().replace('GMT', 'UTC');
        const intro = `Dear ${name}, as part of your application to ${company}, please complete this task: ${task.task_title}.`;
        const note = `Submit your answer through your personal link before ${due}. The link is for you only; please don't forward it.`;
        return {
          subject: `Your task from ${company}: ${task.task_title}`,
          text: [intro, '', url, '', note, '', company].join('\n'),
          html: `<p>${escapeHtml(intro)}</p><p><a href="${escapeHtml(url)}">Open the task</a></p><p>${escapeHtml(note)}</p><p>${escapeHtml(company)}</p>`,
        };
      },
    });
    if (outcome.status === 'SENT' && !outcome.duplicate) {
      await this.prisma.rndtechnosoft_candidate_tasks.update({ where: { tenant_id_id: { tenant_id: tenantId, id: taskId } }, data: { sent_at: new Date() } });
    }
    return outcome;
  }

  /** Tells whoever sent the task that the answer is in. A failed email is recorded, never thrown. */
  private async notifySubmitted(tenantId: string, taskId: string) {
    const task = await this.prisma.rndtechnosoft_candidate_tasks.findFirstOrThrow({
      where: { tenant_id: tenantId, id: taskId },
      include: { sent_by: { select: { rndtechnosoft_users: { select: { email: true } } } }, rndtechnosoft_candidates: { select: { full_name: true } } },
    });
    const to = task.sent_by?.rndtechnosoft_users.email;
    if (!to) return;
    const text = `${task.rndtechnosoft_candidates.full_name} submitted the task "${task.task_title}". Open the candidate's Interviews tab in Onboarding to review it.`;
    await this.mailer.send({ tenantId, idempotencyKey: `task:${taskId}:submitted`, templateCode: 'CANDIDATE_TASK_SUBMITTED', to, subject: `Task submitted: ${task.rndtechnosoft_candidates.full_name}`, text, html: `<p>${escapeHtml(text)}</p>`, candidateId: task.candidate_id });
  }

  private async byToken(token: string, meta: ResponseMeta) {
    const invalid = new NotFoundException('This task link is not valid.');
    if (!TOKEN.test(token)) throw invalid;
    const task = await this.prisma.rndtechnosoft_candidate_tasks.findFirst({ where: { token_hash: hashToken(token) } });
    if (!task || task.task_status === 'CANCELLED') throw invalid;
    const host = await this.domains.resolveHost(meta.host);
    if (host.kind === 'foreign' || host.kind === 'unknown' || (host.kind === 'tenant' && host.tenantId !== task.tenant_id)) throw invalid;
    const modules = await this.access.getModuleStates(task.tenant_id);
    if (!modules.HRMS) throw invalid;
    const candidate = await this.prisma.rndtechnosoft_candidates.findFirst({ where: { tenant_id: task.tenant_id, id: task.candidate_id }, select: { archived_at: true } });
    if (!candidate || candidate.archived_at) throw invalid;
    return task;
  }

  private templateOut(t: TaskTemplateRow) {
    return {
      id: t.id, title: t.task_title, instructions: t.instructions, durationHours: t.duration_hours,
      allowsFile: t.allows_file, allowsLink: t.allows_link, allowsText: t.allows_text, status: t.template_status as 'ACTIVE' | 'ARCHIVED', updatedAt: t.updated_at.toISOString(),
      brief: t.brief_file_name ? { name: t.brief_file_name, sizeBytes: t.brief_size_bytes, contentType: t.brief_content_type } : null,
    };
  }

  private taskOut(t: TaskRow) {
    const overdue = t.task_status === 'SENT' && t.due_at <= new Date();
    return {
      id: t.id, candidateId: t.candidate_id, templateId: t.template_id, title: t.task_title, instructions: t.instructions,
      allows: { file: t.allows_file, link: t.allows_link, text: t.allows_text },
      brief: t.brief_file_name ? { name: t.brief_file_name, sizeBytes: t.brief_size_bytes } : null,
      status: (overdue ? 'OVERDUE' : t.task_status) as 'SENT' | 'OVERDUE' | 'SUBMITTED' | 'REVIEWED' | 'CANCELLED',
      dueAt: t.due_at.toISOString(),
      emailed: Boolean(t.sent_at),
      sentBy: t.sent_by?.rndtechnosoft_users.display_name ?? null,
      submittedAt: t.submitted_at?.toISOString() ?? null,
      answer: t.submitted_at
        ? { text: t.submission_text, link: t.submission_link, file: t.file_name ? { name: t.file_name, sizeBytes: t.file_size_bytes, contentType: t.file_content_type } : null }
        : null,
      rating: t.rating, reviewNotes: t.review_notes, reviewedBy: t.reviewed_by?.rndtechnosoft_users.display_name ?? null, reviewedAt: t.reviewed_at?.toISOString() ?? null,
      cancelReason: t.cancel_reason,
    };
  }
}
