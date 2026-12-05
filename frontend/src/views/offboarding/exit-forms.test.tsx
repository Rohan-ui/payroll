import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Exit interview forms (API stubbed): built in settings from a starting set of
 * questions, sent from an exit with the answers shown there, and answered once
 * by the leaver on their own page, required questions first.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let granted = new Set(['offboarding.view', 'offboarding.manage']);
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ can: (p: string) => granted.has(p) }) }));

const { ExitFormTemplatesMaster } = await import('../settings/ExitFormTemplatesMaster');
const { ExitFormsPanel } = await import('./ExitFormsPanel');
const { PublicExitFormView } = await import('../public/PublicExitFormView');

const QUESTIONS = [
  { key: 'q1', label: 'Why are you leaving?', kind: 'LONG_TEXT', isRequired: true },
  { key: 'q2', label: 'Rate your manager', kind: 'RATING', isRequired: true },
  { key: 'q3', label: 'Would you recommend us?', kind: 'YES_NO', isRequired: false },
  { key: 'q4', label: 'Main reason', kind: 'CHOICE', isRequired: false, options: ['Pay', 'Growth'] },
];
const TEMPLATE = { id: 't1', name: 'Standard exit interview', intro: null, questions: QUESTIONS, status: 'ACTIVE', updatedAt: '' };
const FORM = { id: 'f1', separationId: 's1', templateId: 't1', title: 'Standard exit interview', intro: null, questions: QUESTIONS, status: 'SENT', emailed: true, sentBy: 'Asha HR', sentAt: '2026-12-01T05:00:00Z', expiresAt: '2026-12-15T05:00:00Z', submittedAt: null, answers: null };

const json = (data: unknown, status = 200) => new Response(JSON.stringify({ success: status < 400, data, message: status >= 400 ? data : undefined }), { status, headers: { 'Content-Type': 'application/json' } });
let calls: { url: string; method: string; body: any }[] = [];
let forms: unknown[] = [];
let publicForm: Record<string, unknown> = {};
let container: HTMLDivElement;
let root: Root;

const settle = () => act(async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); });
const render = async (node: React.ReactNode) => { await act(async () => root.render(node)); await settle(); };
const button = (text: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === text) as HTMLButtonElement | undefined;
const click = async (el: HTMLElement | undefined) => { await act(async () => el!.click()); await settle(); };
const setValue = (el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) =>
  act(() => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
const radio = (legendStart: string, text: string) =>
  [...document.querySelectorAll('fieldset')].find((f) => f.querySelector('legend')?.textContent?.includes(legendStart))
    ?.querySelectorAll('label').values().find((l) => l.textContent === text)?.querySelector('input') as HTMLInputElement;

beforeEach(() => {
  granted = new Set(['offboarding.view', 'offboarding.manage']);
  calls = [];
  forms = [];
  publicForm = { companyName: 'Acme', employeeName: 'Ravi', title: 'Standard exit interview', intro: 'Thanks for your time.', questions: QUESTIONS, state: 'OPEN', submittedAt: null, expiresAt: '2026-12-15T05:00:00Z' };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : null;
    calls.push({ url, method, body });
    if (url.endsWith('/offboarding/exit-form-templates') && method === 'GET') return json([TEMPLATE]);
    if (url.endsWith('/offboarding/exit-form-templates') && method === 'POST') return json({ ...TEMPLATE, id: 't2', name: body.name }, 201);
    if (url.endsWith('/separations/s1/exit-forms') && method === 'GET') return json(forms);
    if (url.endsWith('/separations/s1/exit-forms') && method === 'POST') return json({ form: FORM, notifications: [{ recipient: 'ravi@x.test', status: 'SENT', duplicate: false, error: null }] }, 201);
    if (url.includes('/public/exit-interview-forms/')) {
      if (method === 'POST') publicForm = { ...publicForm, state: 'SUBMITTED', submittedAt: '2026-12-02T05:00:00Z' };
      return json(publicForm);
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

describe('exit interview forms in settings', () => {
  it('starts a new form from a standard set, checks choices, and saves it', async () => {
    await render(<ExitFormTemplatesMaster />);
    expect(container.textContent).toContain('Standard exit interview');
    expect(container.textContent).toContain('4 questions · 2 required');

    await click(button('New form'));
    const dialog = document.querySelector('[role=dialog]') as HTMLElement;
    expect(dialog.querySelectorAll('ol > li')).toHaveLength(5);
    await click(button('Add question'));
    const last = dialog.querySelectorAll('ol > li')[5];
    setValue(last.querySelector('input:not([type=checkbox])') as HTMLInputElement, 'Main reason');
    setValue(last.querySelector('select') as HTMLSelectElement, 'CHOICE');
    setValue(last.querySelector('textarea') as HTMLTextAreaElement, 'Pay');
    await click(button('Save form'));
    expect(dialog.querySelector('[role=alert]')?.textContent).toBe('Give question 6 at least two different choices.');
    expect(calls.some((c) => c.method === 'POST')).toBe(false);

    setValue(last.querySelector('textarea') as HTMLTextAreaElement, 'Pay\nGrowth\n\nPay');
    await click(document.querySelector('button[aria-label="Remove question 1"]') as HTMLButtonElement);
    await click(button('Save form'));
    const post = calls.find((c) => c.method === 'POST');
    expect(post?.body.questions).toHaveLength(5);
    expect(post?.body.questions[0].label).toBe('How would you rate your manager?');
    expect(post?.body.questions[4]).toEqual({ label: 'Main reason', kind: 'CHOICE', isRequired: false, options: ['Pay', 'Growth', 'Pay'] });
  });

  it('is read-only without the permission to manage exits', async () => {
    granted = new Set(['offboarding.view']);
    await render(<ExitFormTemplatesMaster />);
    expect(button('New form')).toBeUndefined();
    expect(button('Edit')).toBeUndefined();
  });
});

describe('the form on an exit', () => {
  it('sends a form, then shows the answers once given', async () => {
    await render(<ExitFormsPanel separationId="s1" canSend />);
    expect(container.textContent).toContain('No form sent yet.');
    await click(button('Send form'));
    // The only active form is chosen already.
    expect((document.querySelector('[role=dialog] select') as HTMLSelectElement).value).toBe('t1');
    await click([...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent === 'Send form') as HTMLButtonElement);
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ templateId: 't1' });
    expect(container.textContent).toContain('Waiting for answers until');
    expect(button('Send form')).toBeUndefined();

    act(() => root.unmount());
    root = createRoot(container);
    forms = [{ ...FORM, status: 'SUBMITTED', submittedAt: '2026-12-02T05:00:00Z', answers: { q1: 'Commute', q2: 4, q3: false } }];
    await render(<ExitFormsPanel separationId="s1" canSend />);
    expect(container.textContent).toContain('Commute');
    expect(container.textContent).toContain('4 of 5');
    expect(container.textContent).toContain('No');
    expect(container.textContent).toContain('Not answered');
  });
});

describe('the leaver’s own form', () => {
  it('asks for the required answers first, then sends exactly what was given', async () => {
    await render(<PublicExitFormView token="tok" />);
    expect(document.querySelector('h1')?.textContent).toBe('Standard exit interview');
    await click(button('Send my answers'));
    expect(document.querySelector('[role=alert]')?.textContent).toBe('Answer “Why are you leaving?” and 1 more required question.');
    expect(calls.some((c) => c.method === 'POST')).toBe(false);

    setValue(document.querySelector('textarea') as HTMLTextAreaElement, '  Long commute  ');
    await click(radio('Rate your manager', '4'));
    await click(radio('Main reason', 'Growth'));
    await click(button('Send my answers'));
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ answers: { q1: 'Long commute', q2: 4, q4: 'Growth' } });
    expect(container.textContent).toContain('Thank you: your answers were received');
  });

  it('says plainly when the link has expired', async () => {
    publicForm = { ...publicForm, state: 'CLOSED' };
    await render(<PublicExitFormView token="tok" />);
    expect(container.textContent).toContain('This link expired on');
    expect(button('Send my answers')).toBeUndefined();
  });
});
