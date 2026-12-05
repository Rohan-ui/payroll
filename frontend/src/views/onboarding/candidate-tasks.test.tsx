import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let granted = new Set<string>();
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ can: (p: string) => granted.has(p) }) }));

const { CandidateTasks } = await import('./CandidateTasks');
const { TaskTemplatesMaster } = await import('../settings/TaskTemplatesMaster');
const { PublicTaskView, timeLeft } = await import('../public/PublicTaskView');

const json = (data: unknown, status = 200) => new Response(JSON.stringify({ success: status < 400, data, message: status >= 400 ? data : undefined }), { status, headers: { 'Content-Type': 'application/json' } });
const TEMPLATE = { id: 't1', title: 'Build a REST endpoint', instructions: 'Write one GET route with a test.', durationHours: 48, allowsFile: true, allowsLink: true, allowsText: false, status: 'ACTIVE', updatedAt: '', brief: null };
const task = (over: Record<string, unknown> = {}) => ({
  id: 'k1', candidateId: 'c1', templateId: 't1', title: 'Build a REST endpoint', instructions: 'Write one GET route with a test.', allows: { file: true, link: true, text: false },
  status: 'SUBMITTED', dueAt: '2026-12-03T10:00:00Z', emailed: true, sentBy: 'Asha HR', submittedAt: '2026-12-02T09:00:00Z',
  answer: { text: null, link: 'https://github.com/meera/api', file: { name: 'write-up.pdf', sizeBytes: 1200, contentType: 'application/pdf' } },
  rating: null, reviewNotes: null, reviewedBy: null, reviewedAt: null, cancelReason: null, ...over,
});

let calls: { url: string; method: string; body: unknown }[] = [];
let tasks: unknown[] = [];
let publicTask: Record<string, unknown> = {};
let container: HTMLDivElement;
let root: Root;

const settle = () => act(async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); });
const button = (text: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim().startsWith(text)) as HTMLButtonElement | undefined;
const setValue = (el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) =>
  act(() => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
const byLabel = (text: string) => {
  const label = [...document.querySelectorAll('label')].find((l) => l.textContent?.trim().startsWith(text));
  return document.getElementById(label?.htmlFor ?? '') as HTMLInputElement;
};

beforeEach(() => {
  granted = new Set(['onboarding.view', 'onboarding.interviews.schedule', 'onboarding.interviews.feedback']);
  calls = [];
  tasks = [];
  publicTask = { companyName: 'Acme', candidateName: 'Meera Shah', title: 'Build a REST endpoint', instructions: 'Write one GET route with a test.', dueAt: new Date(Date.now() + 26.5 * 3600_000).toISOString(), allows: { file: true, link: true, text: false }, state: 'OPEN', submittedAt: null, maxFileBytes: 10 * 1024 * 1024 };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    calls.push({ url, method, body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body ?? null });
    if (url.endsWith('/onboarding/task-templates') && method === 'GET') return json([TEMPLATE]);
    if (url.endsWith('/onboarding/task-templates') && method === 'POST') return json({ ...TEMPLATE, id: 't2', title: 'Design a page' }, 201);
    if (url.endsWith('/task-templates/t2/brief') && method === 'POST') return json({ ...TEMPLATE, id: 't2', title: 'Design a page', brief: { name: 'brief.pdf', sizeBytes: 2048, contentType: 'application/pdf' } });
    if (url.endsWith('/candidates/c1/tasks') && method === 'GET') return json(tasks);
    if (url.endsWith('/candidates/c1/tasks') && method === 'POST') return json({ task: task({ status: 'SENT', submittedAt: null, answer: null }), notifications: [{ recipient: 'meera@x.test', status: 'SENT', duplicate: false, error: null }] }, 201);
    if (url.endsWith('/tasks/k1/review')) return json(task({ status: 'REVIEWED', rating: 4, reviewNotes: 'Clean code', reviewedBy: 'Asha HR' }));
    if (url.includes('/public/candidate-tasks/')) {
      if (method === 'POST') publicTask = { ...publicTask, state: 'SUBMITTED', submittedAt: new Date().toISOString() };
      return json(publicTask);
    }
    return json([]);
  }));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('task templates in settings', () => {
  it('saves a template, and needs at least one way to answer', async () => {
    await act(async () => root.render(<TaskTemplatesMaster canEdit />));
    await settle();
    expect(container.textContent).toContain('48 hours to answer · File · Link');

    act(() => button('New template')?.click());
    setValue(byLabel('Title'), 'Design a page');
    setValue(byLabel('Instructions for the candidate') as unknown as HTMLTextAreaElement, 'Design a landing page in Figma and share the link.');
    for (const box of document.querySelectorAll<HTMLInputElement>('[role=dialog] input[type=checkbox]')) if (box.checked) act(() => box.click());
    await act(async () => button('Save template')?.click());
    expect(document.querySelector('[role=dialog] [role=alert]')?.textContent).toBe('Allow at least one way to answer.');
    expect(calls.some((c) => c.method === 'POST')).toBe(false);

    act(() => (document.querySelectorAll<HTMLInputElement>('[role=dialog] input[type=checkbox]')[1]).click());
    await act(async () => button('Save template')?.click());
    await settle();
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ title: 'Design a page', instructions: 'Design a landing page in Figma and share the link.', durationHours: 48, allowsFile: false, allowsLink: true, allowsText: false });
  });

  it('attaches a brief file to a new template after saving it, and refuses one that is too large', async () => {
    await act(async () => root.render(<TaskTemplatesMaster canEdit />));
    await settle();
    act(() => button('New template')?.click());
    setValue(byLabel('Title'), 'Design a page');
    setValue(byLabel('Instructions for the candidate') as unknown as HTMLTextAreaElement, 'Design a landing page in Figma and share the link.');
    const picker = () => document.querySelector('[role=dialog] input[type=file]') as HTMLInputElement;
    const pick = (file: File) => act(() => {
      Object.defineProperty(picker(), 'files', { value: [file], configurable: true });
      picker().dispatchEvent(new Event('change', { bubbles: true }));
    });
    const big = new File(['x'], 'huge.pdf', { type: 'application/pdf' });
    Object.defineProperty(big, 'size', { value: 11 * 1024 * 1024 });
    pick(big);
    expect(document.querySelector('[role=dialog] [role=alert]')?.textContent).toBe('The brief is larger than 10 MB.');
    pick(new File(['%PDF'], 'brief.pdf', { type: 'application/pdf' }));
    expect(document.querySelector('[role=dialog]')?.textContent).toContain('brief.pdf');
    await act(async () => button('Save template')?.click());
    await settle();
    const upload = calls.find((c) => c.url.endsWith('/task-templates/t2/brief'));
    expect(upload?.method).toBe('POST');
    expect((upload?.body as FormData).get('file')).toBeInstanceOf(File);
    expect(container.textContent).toContain('brief.pdf');
  });

  it('is read-only without the permission', async () => {
    await act(async () => root.render(<TaskTemplatesMaster canEdit={false} />));
    await settle();
    expect(button('New template')).toBeUndefined();
    expect(button('Edit')).toBeUndefined();
  });
});

describe('tasks on a candidate', () => {
  it('sends a task with the due time from the template', async () => {
    await act(async () => root.render(<CandidateTasks candidateId="c1" candidateName="Meera Shah" candidateStatus="INTERVIEW_COMPLETED" archived={false} />));
    await settle();
    act(() => button('Send a task')?.click());
    await settle();
    setValue(byLabel('Task') as unknown as HTMLSelectElement, 't1');
    const due = new Date(byLabel('Due').value).getTime();
    expect(Math.abs(due - (Date.now() + 48 * 3600_000))).toBeLessThan(2 * 60_000);
    await act(async () => button('Send task')?.click());
    await settle();
    const post = calls.find((c) => c.method === 'POST' && c.url.endsWith('/candidates/c1/tasks'))?.body as { templateId: string; dueAt: string };
    expect(post.templateId).toBe('t1');
    expect(new Date(post.dueAt).getTime()).toBe(due);
    expect(container.textContent).toContain('Waiting for answer');
    expect(container.textContent).toContain('Email sent to 1 recipient.');
  });

  it('shows the answer and saves a rating', async () => {
    tasks = [task()];
    await act(async () => root.render(<CandidateTasks candidateId="c1" candidateName="Meera Shah" candidateStatus="INTERVIEW_COMPLETED" archived={false} />));
    await settle();
    expect(container.querySelector('a[href="https://github.com/meera/api"]')?.getAttribute('rel')).toContain('noopener');
    expect(button('write-up.pdf')).toBeDefined();
    act(() => button('Review')?.click());
    act(() => (document.querySelector('[aria-label="4 out of 5"]') as HTMLButtonElement).click());
    setValue(byLabel('Notes') as unknown as HTMLTextAreaElement, 'Clean code');
    await act(async () => button('Save review')?.click());
    await settle();
    expect(calls.find((c) => c.url.endsWith('/tasks/k1/review'))?.body).toEqual({ rating: 4, notes: 'Clean code' });
    expect(container.textContent).toContain('4/5 by Asha HR');
  });

  it('offers no sending once the candidate is past assessment', async () => {
    await act(async () => root.render(<CandidateTasks candidateId="c1" candidateName="Meera Shah" candidateStatus="SELECTED" archived={false} />));
    await settle();
    expect(button('Send a task')).toBeUndefined();
  });
});

describe("the candidate's task page", () => {
  it('shows the time left and takes one confirmed answer', async () => {
    await act(async () => root.render(<PublicTaskView token="tok" />));
    await settle();
    expect(container.textContent).toContain('1 day 2 hours left');
    expect(container.querySelector('a[download]')).toBeNull();
    expect(byLabel('Written answer')).toBeNull();
    const submit = button('Submit answer') as HTMLButtonElement;
    expect(submit.disabled).toBe(true);

    setValue(byLabel('Link'), 'https://github.com/meera/api');
    await act(async () => button('Submit answer')?.click());
    expect(container.textContent).toContain('You can submit only once');
    await act(async () => button('Yes, submit my answer')?.click());
    await settle();
    const post = calls.find((c) => c.method === 'POST');
    expect((post?.body as FormData).get('link')).toBe('https://github.com/meera/api');
    expect(container.textContent).toContain('your answer was received');
    expect(button('Submit answer')).toBeUndefined();
  });

  it('offers the brief to download from the task link', async () => {
    publicTask = { ...publicTask, brief: { name: 'brief.pdf', sizeBytes: 2048 } };
    await act(async () => root.render(<PublicTaskView token="tok" />));
    await settle();
    const link = container.querySelector('a[download]') as HTMLAnchorElement;
    expect(link.textContent).toContain('brief.pdf');
    expect(link.getAttribute('href')).toBe('/api/v1/public/candidate-tasks/tok/brief');
  });

  it('says plainly when the time is over', async () => {
    publicTask = { ...publicTask, state: 'CLOSED', dueAt: '2026-11-01T10:00:00Z' };
    await act(async () => root.render(<PublicTaskView token="tok" />));
    await settle();
    expect(container.textContent).toContain('can no longer be submitted');
    expect(button('Submit answer')).toBeUndefined();
  });

  it('counts the time left in words', () => {
    const now = Date.parse('2026-12-01T00:00:00Z');
    expect(timeLeft('2026-12-03T06:00:00Z', now)).toBe('2 days 6 hours');
    expect(timeLeft('2026-12-01T00:35:00Z', now)).toBe('35 minutes');
    expect(timeLeft('2026-11-30T00:00:00Z', now)).toBe('no time');
  });
});
