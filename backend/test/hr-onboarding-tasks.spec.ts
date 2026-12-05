import 'reflect-metadata';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { AppModule } from '@/app.module';
import { AllExceptionsFilter } from '@/common/filters/all-exceptions.filter';
import { PrismaService } from '@/prisma/prisma.service';
import { hashPassword, PASSWORD_ALGORITHM_SCRYPT } from '@/common/security/password.util';
import { startFakeSmtp } from './support/fake-smtp';

/**
 * Take-home tasks end to end over HTTP: a template kept in settings, a task
 * sent to a candidate with a deadline through an emailed link, the
 * candidate's one answer (checked by content and kind), the sender told, and
 * a reviewer's rating. Email goes only to a fake SMTP server on 127.0.0.1.
 */

const API = '/api/v1';
const BASE = 'voogyo.test';
const LOCAL = 'localhost:4000';
const PASSWORD = 'Hr-Onboarding-Tasks-1';
const SUFFIX = randomUUID().replace(/-/g, '').slice(0, 8);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');

type Method = 'get' | 'post' | 'put' | 'delete';

describe('HRMS onboarding take-home tasks', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let smtp: Awaited<ReturnType<typeof startFakeSmtp>>;
  const storageDir = path.join(os.tmpdir(), `onboarding-tasks-${SUFFIX}`);
  const previous = { base: process.env.PLATFORM_BASE_DOMAIN, storage: process.env.PRIVATE_STORAGE_DIR };
  const tenantIds: string[] = [];
  const userEmails: string[] = [];
  const a = { tenantId: '', token: '', email: `tasks-a-${SUFFIX}@onboarding.test`, host: '' };
  const b = { tenantId: '', token: '', email: `tasks-b-${SUFFIX}@onboarding.test`, host: '' };
  const viewer = { token: '', email: `tasks-viewer-${SUFFIX}@onboarding.test` };
  const ids: Record<string, string> = {};
  const links: Record<string, string> = {};

  const call = (method: Method, url: string, token: string, body?: unknown) => {
    const req = request(app.getHttpServer())[method](`${API}${url}`).set('Host', LOCAL).set('Authorization', `Bearer ${token}`);
    return body === undefined ? req : req.send(body as object);
  };
  const asA = (method: Method, url: string, body?: unknown) => call(method, url, a.token, body);
  const publicGet = (token: string, host = LOCAL) => request(app.getHttpServer()).get(`${API}/public/candidate-tasks/${token}`).set('Host', host);
  const publicSubmit = (token: string) => request(app.getHttpServer()).post(`${API}/public/candidate-tasks/${token}`).set('Host', LOCAL);
  const mailTo = (email: string) => smtp.messages.filter((m) => m.to.includes(email));
  const tokenIn = (data: string) => /\/task\?token=([A-Za-z0-9_-]{40,60})/.exec(data)?.[1] ?? '';
  const template = { title: 'Build a REST endpoint', instructions: 'Write a small API with one GET route and a test. Share the repository link and a short write-up.', durationHours: 48, allowsFile: true, allowsLink: true, allowsText: false };

  async function register(workspace: typeof a, label: string) {
    userEmails.push(workspace.email);
    const response = await request(app.getHttpServer())
      .post(`${API}/auth/register-tenant`)
      .set('Host', BASE)
      .send({ companyName: `Tasks ${label} ${SUFFIX}`, tenantCode: `TSK${label}${SUFFIX.toUpperCase()}`, email: workspace.email, password: PASSWORD });
    expect(response.status).toBe(201);
    workspace.tenantId = response.body.activeTenant.tenantId;
    workspace.token = response.body.token;
    tenantIds.push(workspace.tenantId);
    const domain = await prisma.rndtechnosoft_tenant_domains.findFirstOrThrow({ where: { tenant_id: workspace.tenantId, is_primary: true } });
    workspace.host = `${domain.subdomain}.${BASE}`;
  }

  async function candidate(label: string, status = 'SCREENING') {
    const created = await asA('post', '/onboarding/candidates', { fullName: `Meera ${label}`, email: `meera.${label}.${SUFFIX}@candidate.test`, appliedPosition: 'Backend Engineer' });
    expect(created.status).toBe(201);
    if (status !== 'NEW') await asA('post', `/onboarding/candidates/${created.body.data.id}/override`, { status, reason: 'Reached in an earlier process' });
    return created.body.data.id as string;
  }

  async function sendTask(candidateId: string, email: string) {
    const sent = await asA('post', `/onboarding/candidates/${candidateId}/tasks`, { templateId: ids.template });
    expect(sent.status).toBe(201);
    return { taskId: sent.body.data.task.id as string, token: tokenIn(mailTo(email).at(-1)?.data ?? ''), body: sent.body.data };
  }

  beforeAll(async () => {
    process.env.PLATFORM_BASE_DOMAIN = BASE;
    process.env.PRIVATE_STORAGE_DIR = storageDir;
    smtp = await startFakeSmtp();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
    prisma = app.get(PrismaService);
    await prisma.rndtechnosoft_login_throttle.deleteMany({});

    await register(a, 'A');
    await register(b, 'B');

    // A view-only member of A.
    userEmails.push(viewer.email);
    const userId = randomUUID();
    await prisma.rndtechnosoft_users.create({ data: { id: userId, email: viewer.email, display_name: 'Viewer', password_hash: await hashPassword(PASSWORD), password_algorithm: PASSWORD_ALGORITHM_SCRYPT, user_status: 'ACTIVE' } });
    const roleId = randomUUID();
    await prisma.rndtechnosoft_roles.create({ data: { id: roleId, tenant_id: a.tenantId, role_code: 'VIEWER', role_name: 'Viewer' } });
    const permission = await prisma.rndtechnosoft_permissions.findFirstOrThrow({ where: { permission_code: 'onboarding.view' } });
    await prisma.rndtechnosoft_role_permissions.create({ data: { id: randomUUID(), tenant_id: a.tenantId, role_id: roleId, permission_id: permission.id } });
    const memberId = randomUUID();
    await prisma.rndtechnosoft_tenant_members.create({ data: { id: memberId, tenant_id: a.tenantId, user_id: userId, membership_status: 'ACTIVE', joined_at: new Date() } });
    await prisma.rndtechnosoft_tenant_member_roles.create({ data: { id: randomUUID(), tenant_id: a.tenantId, tenant_member_id: memberId, role_id: roleId } });
    viewer.token = (await request(app.getHttpServer()).post(`${API}/auth/login`).set('Host', LOCAL).send({ email: viewer.email, password: PASSWORD, tenantId: a.tenantId })).body.token;

    // A sends only through the fake server.
    const smtpSettings = { host: smtp.host, port: smtp.port, username: null, passwordEncrypted: null, senderName: 'Acme HR', senderEmail: `hr-${SUFFIX}@acme.test`, replyToEmail: null, encryption: 'NONE', isActive: true };
    const row = await prisma.rndtechnosoft_tenant_settings.findUnique({ where: { tenant_id: a.tenantId } });
    const merged = { ...((row?.settings as Record<string, unknown>) ?? {}), smtp: smtpSettings };
    if (row) await prisma.rndtechnosoft_tenant_settings.update({ where: { tenant_id: a.tenantId }, data: { settings: merged } });
    else await prisma.rndtechnosoft_tenant_settings.create({ data: { id: randomUUID(), tenant_id: a.tenantId, settings: merged } });
    for (const setting of await prisma.rndtechnosoft_tenant_settings.findMany({ where: { tenant_id: { in: tenantIds } } })) {
      const configured = (setting.settings as { smtp?: { host?: string } } | null)?.smtp?.host;
      if (configured && configured !== '127.0.0.1') throw new Error('Refusing to run: a test workspace would send real email');
    }
  });

  afterAll(async () => {
    if (prisma) {
      const users = await prisma.rndtechnosoft_users.findMany({ where: { email: { in: userEmails } }, select: { id: true } });
      const userIds = users.map((u) => u.id);
      const scope = { tenant_id: { in: tenantIds } };
      await prisma.rndtechnosoft_onboarding_notifications.deleteMany({ where: scope });
      await prisma.rndtechnosoft_candidate_tasks.deleteMany({ where: scope });
      await prisma.rndtechnosoft_interview_task_templates.deleteMany({ where: scope });
      await prisma.rndtechnosoft_candidate_events.deleteMany({ where: scope });
      await prisma.rndtechnosoft_candidates.deleteMany({ where: scope });
      await prisma.rndtechnosoft_user_sessions.deleteMany({ where: { user_id: { in: userIds } } });
      await prisma.rndtechnosoft_audit_logs.deleteMany({ where: scope });
      await prisma.rndtechnosoft_platform_activity_logs.deleteMany({ where: { target_tenant_id: { in: tenantIds } } });
      await prisma.rndtechnosoft_tenant_member_roles.deleteMany({ where: scope });
      await prisma.rndtechnosoft_role_permissions.deleteMany({ where: scope });
      await prisma.rndtechnosoft_tenant_members.deleteMany({ where: scope });
      await prisma.rndtechnosoft_roles.deleteMany({ where: scope });
      await prisma.rndtechnosoft_tenant_settings.deleteMany({ where: scope });
      await prisma.rndtechnosoft_tenant_domains.deleteMany({ where: scope });
      await prisma.rndtechnosoft_tenant_quotas.deleteMany({ where: scope });
      await prisma.rndtechnosoft_tenants.deleteMany({ where: { id: { in: tenantIds } } });
      await prisma.rndtechnosoft_users.deleteMany({ where: { id: { in: userIds } } });
      await prisma.rndtechnosoft_login_throttle.deleteMany({});
    }
    await fs.rm(storageDir, { recursive: true, force: true });
    for (const [key, value] of [['PLATFORM_BASE_DOMAIN', previous.base], ['PRIVATE_STORAGE_DIR', previous.storage]] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await app?.close();
    await smtp?.close();
  });

  it('keeps task templates in settings, editable only with the permission, each allowing some way to answer', async () => {
    expect((await call('post', '/onboarding/task-templates', viewer.token, template)).status).toBe(403);
    expect((await asA('post', '/onboarding/task-templates', { ...template, allowsFile: false, allowsLink: false })).status).toBe(400);
    expect((await asA('post', '/onboarding/task-templates', { ...template, durationHours: 721 })).status).toBe(400);
    const created = await asA('post', '/onboarding/task-templates', template);
    expect(created.status).toBe(201);
    ids.template = created.body.data.id;
    expect((await call('get', '/onboarding/task-templates', viewer.token)).body.data.map((t: { title: string }) => t.title)).toEqual(['Build a REST endpoint']);
    // Another workspace can't see or change it.
    expect((await call('get', '/onboarding/task-templates', b.token)).body.data).toEqual([]);
    expect((await call('put', `/onboarding/task-templates/${ids.template}`, b.token, template)).status).toBe(404);
  });

  it('attaches a brief to a template, checked by content, only in its own workspace and with the permission', async () => {
    const attach = (token: string, bytes: Buffer, name: string) =>
      request(app.getHttpServer()).post(`${API}/onboarding/task-templates/${ids.template}/brief`).set('Host', LOCAL).set('Authorization', `Bearer ${token}`).attach('file', bytes, name);
    expect((await attach(viewer.token, PDF, 'brief.pdf')).status).toBe(403);
    expect((await attach(b.token, PDF, 'brief.pdf')).status).toBe(404);
    expect((await attach(a.token, Buffer.from('<html><script>alert(1)</script></html>'), 'brief.pdf')).status).toBe(400);
    const attached = await attach(a.token, PDF, 'brief.pdf');
    expect(attached.status).toBe(200);
    expect(attached.body.data.brief).toMatchObject({ name: 'brief.pdf', contentType: 'application/pdf' });
    const file = await asA('get', `/onboarding/task-templates/${ids.template}/brief?download=1`);
    expect(file.status).toBe(200);
    expect(Buffer.compare(file.body as Buffer, PDF)).toBe(0);
    expect((await call('get', `/onboarding/task-templates/${ids.template}/brief`, b.token)).status).toBe(404);
  });

  it('sends a task with a deadline by email, only to an open candidate of the same workspace', async () => {
    ids.main = await candidate('main');
    expect((await call('post', `/onboarding/candidates/${ids.main}/tasks`, b.token, { templateId: ids.template })).status).toBe(404);
    expect((await call('post', `/onboarding/candidates/${ids.main}/tasks`, viewer.token, { templateId: ids.template })).status).toBe(403);
    expect((await asA('post', `/onboarding/candidates/${ids.main}/tasks`, { templateId: ids.template, dueAt: new Date(Date.now() + 10 * 60_000).toISOString() })).status).toBe(400);

    const before = Date.now();
    const { taskId, token, body } = await sendTask(ids.main, `meera.main.${SUFFIX}@candidate.test`);
    ids.task = taskId;
    links.main = token;
    expect(token).not.toBe('');
    expect(body.notifications[0].status).toBe('SENT');
    expect(body.task).toMatchObject({ status: 'SENT', emailed: true, allows: { file: true, link: true, text: false } });
    const dueIn = new Date(body.task.dueAt).getTime() - before;
    expect(dueIn).toBeGreaterThan(47.9 * 3600_000);
    expect(dueIn).toBeLessThan(48.1 * 3600_000);

    const rejected = await candidate('rejected', 'REJECTED');
    expect((await asA('post', `/onboarding/candidates/${rejected}/tasks`, { templateId: ids.template })).status).toBe(409);
  });

  it('shows the candidate only their task, on its own workspace address', async () => {
    expect((await publicGet(links.main, b.host)).status).toBe(404);
    expect((await publicGet('x'.repeat(43))).status).toBe(404);
    const view = await publicGet(links.main);
    expect(view.status).toBe(200);
    expect(view.body.data).toMatchObject({ title: 'Build a REST endpoint', state: 'OPEN', allows: { file: true, link: true, text: false } });
    expect(JSON.stringify(view.body.data)).not.toContain('rating');
  });

  it('sends the brief with the task, and keeps it when the template’s brief is removed later', async () => {
    const tasksNow = await asA('get', `/onboarding/candidates/${ids.main}/tasks`);
    expect(tasksNow.body.data[0].brief).toMatchObject({ name: 'brief.pdf' });
    expect((await publicGet(links.main)).body.data.brief).toMatchObject({ name: 'brief.pdf' });
    expect((await asA('delete', `/onboarding/task-templates/${ids.template}/brief`)).body.data.brief).toBeNull();
    const download = await request(app.getHttpServer()).get(`${API}/public/candidate-tasks/${links.main}/brief`).set('Host', LOCAL)
      .buffer(true).parse((res, done) => { const chunks: Buffer[] = []; res.on('data', (c: Buffer) => chunks.push(c)); res.on('end', () => done(null, Buffer.concat(chunks))); });
    expect(download.status).toBe(200);
    expect(download.headers['content-disposition']).toContain('attachment');
    expect(Buffer.compare(download.body as Buffer, PDF)).toBe(0);
    expect((await request(app.getHttpServer()).get(`${API}/public/candidate-tasks/${links.main}/brief`).set('Host', b.host)).status).toBe(404);
  });

  it('takes one answer, in the forms the task allows, checked by content', async () => {
    expect((await publicSubmit(links.main).field('text', 'My answer')).status).toBe(400);
    expect((await publicSubmit(links.main).field('link', 'javascript:alert(1)')).status).toBe(400);
    expect((await publicSubmit(links.main).attach('file', Buffer.from('<html><script>alert(1)</script></html>'), 'answer.pdf')).status).toBe(400);
    expect((await publicSubmit(links.main)).status).toBe(400);
    expect((await publicSubmit('y'.repeat(43)).field('link', 'https://github.com/meera/api')).status).toBe(404);

    const done = await publicSubmit(links.main).field('link', 'https://github.com/meera/api').attach('file', PDF, 'write-up.pdf');
    expect(done.status).toBe(200);
    expect(done.body.data.state).toBe('SUBMITTED');
    expect((await publicSubmit(links.main).field('link', 'https://github.com/meera/api-v2')).status).toBe(409);
    // Whoever sent it is told.
    expect(mailTo(a.email).some((m) => m.data.includes('Task submitted'))).toBe(true);

    const [task] = (await asA('get', `/onboarding/candidates/${ids.main}/tasks`)).body.data;
    expect(task).toMatchObject({ status: 'SUBMITTED', answer: { link: 'https://github.com/meera/api', text: null, file: { name: 'write-up.pdf', contentType: 'application/pdf' } } });
    const file = await asA('get', `/onboarding/tasks/${ids.task}/file`);
    expect(file.status).toBe(200);
    expect(Buffer.from(file.body).subarray(0, 5).toString()).toBe('%PDF-');
    expect((await call('get', `/onboarding/tasks/${ids.task}/file`, b.token)).status).toBe(404);
  });

  it('is rated by a reviewer with the feedback permission', async () => {
    expect((await call('post', `/onboarding/tasks/${ids.task}/review`, viewer.token, { rating: 4 })).status).toBe(403);
    expect((await asA('post', `/onboarding/tasks/${ids.task}/review`, { rating: 9 })).status).toBe(400);
    const reviewed = await asA('post', `/onboarding/tasks/${ids.task}/review`, { rating: 4, notes: 'Clean, tested code' });
    expect(reviewed.status).toBe(200);
    expect(reviewed.body.data).toMatchObject({ status: 'REVIEWED', rating: 4, reviewNotes: 'Clean, tested code' });
    // The candidate still sees only that it was received.
    expect((await publicGet(links.main)).body.data.state).toBe('SUBMITTED');
  });

  it('closes at the deadline, and a cancelled task link stops working', async () => {
    const late = await candidate('late');
    const sent = await sendTask(late, `meera.late.${SUFFIX}@candidate.test`);
    await prisma.rndtechnosoft_candidate_tasks.update({ where: { id: sent.taskId }, data: { due_at: new Date(Date.now() - 60_000) } });
    expect((await publicGet(sent.token)).body.data.state).toBe('CLOSED');
    expect((await publicSubmit(sent.token).field('link', 'https://github.com/meera/late')).status).toBe(409);
    expect((await asA('get', `/onboarding/candidates/${late}/tasks`)).body.data[0].status).toBe('OVERDUE');

    const other = await candidate('cancel');
    const open = await sendTask(other, `meera.cancel.${SUFFIX}@candidate.test`);
    expect((await asA('post', `/onboarding/tasks/${open.taskId}/cancel`, { reason: 'Role filled' })).body.data.status).toBe('CANCELLED');
    expect((await publicGet(open.token)).status).toBe(404);
    expect((await asA('post', `/onboarding/tasks/${open.taskId}/review`, { rating: 3 })).status).toBe(409);
  });
});
