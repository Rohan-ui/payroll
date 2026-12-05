import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseOption } from '../../test-support/search-select';

/**
 * HRMS → Onboarding through the real screens (API stubbed): the dashboard
 * links to the records it counts, candidates are added and opened, interviews
 * are scheduled at the right moment, and actions follow the viewer's permissions.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let granted = new Set<string>();
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ can: (p: string) => granted.has(p) }) }));

const { OnboardingView } = await import('./OnboardingView');

const ALL = ['onboarding.view', 'onboarding.candidates.manage', 'onboarding.candidates.decide', 'onboarding.candidates.override', 'onboarding.interviews.schedule', 'onboarding.interviews.feedback'];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const SUMMARY = {
  timezone: 'UTC',
  today: '2026-09-30',
  totalCandidates: 3,
  byStatus: { NEW: 1, SCREENING: 2, INTERVIEW_SCHEDULED: 0, INTERVIEW_COMPLETED: 0, SELECTED: 0, REJECTED: 0, OFFER_SENT: 0, OFFER_ACCEPTED: 0, OFFER_DECLINED: 0, DOCUMENT_COLLECTION: 0, VERIFICATION: 0, READY_TO_JOIN: 0, JOINED: 0, WITHDRAWN: 0 },
  interviewsToday: 0,
  interviewsAwaitingDecision: 1,
  myFeedbackDue: 0,
  joiningSoon: { count: 0, from: '2026-09-30', to: '2026-10-30' },
};
const SUMMARY_ROW = {
  id: 'c1', candidateCode: 'CAN-2026-100001', fullName: 'Priya Rao', email: 'priya@candidate.test', phone: null, appliedPosition: 'Backend Engineer',
  departmentId: null, departmentName: null, hiringSource: null, expectedSalary: null, experienceYears: null, expectedJoiningDate: null,
  recruiterMemberId: null, recruiterName: null, status: 'SCREENING', archivedAt: null, createdAt: '2026-09-30T00:00:00Z', updatedAt: '2026-09-30T00:00:00Z', nextInterview: null,
};
const DETAIL = {
  ...SUMMARY_ROW, designationId: null, designationName: null, employmentTypeId: null, employmentTypeName: null, address: null, notes: null, employeeId: null,
  manualMoves: ['REJECTED', 'WITHDRAWN'], interviews: [], offers: [],
  timeline: [{ id: 'e1', type: 'STATUS_CHANGED', summary: 'Moved to Screening', notes: 'CV looks strong', fromStatus: 'NEW', toStatus: 'SCREENING', isOverride: false, actorName: 'Asha HR', createdAt: '2026-09-30T00:00:00Z' }],
};
const META = { departments: [{ id: 'd1', name: 'Engineering' }], designations: [{ id: 'g1', name: 'Designer' }], employmentTypes: [], members: [{ id: 'm1', name: 'Ravi Interviewer', email: 'ravi@x.test' }] };

let calls: { url: string; method: string; body: any }[] = [];
let detail: typeof DETAIL & { interviews: unknown[] } = DETAIL;
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  granted = new Set(ALL);
  calls = [];
  detail = DETAIL;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET';
      calls.push({ url, method, body: init.body ? JSON.parse(String(init.body)) : null });
      if (url.startsWith('/api/v1/onboarding/dashboard')) return json({ success: true, data: SUMMARY });
      if (url === '/api/v1/onboarding/meta') return json({ success: true, data: META });
      if (url.startsWith('/api/v1/onboarding/candidates?')) return json({ success: true, data: [SUMMARY_ROW], pagination: { page: 1, limit: 20, total: 1, totalPages: 1 } });
      if (url === '/api/v1/onboarding/candidates' && method === 'POST') return json({ success: true, data: { ...DETAIL, id: 'c2', candidateCode: 'CAN-2026-100002', status: 'NEW' } }, 201);
      if (url.startsWith('/api/v1/onboarding/candidates/') && url.endsWith('/interviews')) {
        return json({ success: true, data: { candidate: { ...DETAIL, status: 'INTERVIEW_SCHEDULED' }, interviewId: 'i1', notifications: [{ recipient: 'priya@candidate.test', status: 'NOT_SENT', duplicate: false, error: 'The workspace has no active SMTP account.' }] } }, 201);
      }
      if (url.startsWith('/api/v1/onboarding/candidates/') && url.endsWith('/tasks')) return json({ success: true, data: [] });
      if (url.startsWith('/api/v1/onboarding/candidates/')) return json({ success: true, data: detail });
      return json({ success: true, data: [] });
    }),
  );
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const settle = (ms = 0) =>
  act(async () => {
    if (ms) await new Promise((r) => setTimeout(r, ms));
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
const button = (text: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim().startsWith(text)) as HTMLButtonElement | undefined;
const byLabel = (text: string) => {
  const label = [...document.querySelectorAll('label, legend')].find((l) => l.textContent?.trim().startsWith(text));
  return document.getElementById(label?.getAttribute('for') ?? '') as HTMLInputElement & HTMLSelectElement;
};
const setValue = (el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, value: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set?.call(el, value);
    el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  });
const render = async () => {
  await act(async () => root.render(<OnboardingView />));
  await settle();
};

describe('Onboarding', () => {
  it('shows real counts, and each one opens the records it counts', async () => {
    await render();
    expect(calls.some((c) => c.url.startsWith('/api/v1/onboarding/dashboard?timezone='))).toBe(true);
    expect(container.textContent).toContain('Awaiting a decision');
    act(() => button('Under review')?.click());
    await settle();
    expect(calls.filter((c) => c.url.startsWith('/api/v1/onboarding/candidates?')).at(-1)?.url).toContain('status=SCREENING');
    expect(container.querySelector('tbody')?.textContent).toContain('Priya Rao');
  });

  it('adds a candidate after checking the form, without sending bad input', async () => {
    await render();
    act(() => button('Add candidate')?.click());
    await act(async () => (document.querySelector('form') as HTMLFormElement).requestSubmit());
    expect(container.textContent).toContain('Enter the candidate’s full name.');
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);

    setValue(byLabel('Full name'), 'Anu Menon');
    setValue(byLabel('Email'), 'anu@candidate.test');
    await chooseOption(byLabel('Position'), 'Designer');
    // Only the minimal details are asked for; the candidate fills in the rest through their form.
    expect(byLabel('Expected salary')).toBeFalsy();
    await chooseOption(byLabel('Department'), 'Engineering');
    await act(async () => (document.querySelector('form') as HTMLFormElement).requestSubmit());
    await settle();
    const post = calls.find((c) => c.method === 'POST');
    expect(post).toMatchObject({ url: '/api/v1/onboarding/candidates', body: { fullName: 'Anu Menon', email: 'anu@candidate.test', appliedPosition: 'Designer', designationId: 'g1', departmentId: 'd1' } });
    expect(post?.body.status).toBeUndefined();
    // Sent the candidate form by email straight away, the default.
    expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/form/send'))?.body).toEqual({ channels: ['EMAIL'] });
  });

  it('filters candidates by recruiter on the server, and clears every filter at once', async () => {
    await render();
    act(() => button('Candidates')?.click());
    await settle();
    await chooseOption(byLabel('Recruiter'), 'Ravi Interviewer');
    await settle();
    const listCalls = () => calls.filter((c) => c.url.startsWith('/api/v1/onboarding/candidates?'));
    expect(listCalls().at(-1)?.url).toContain('recruiterMemberId=m1');

    act(() => button('Clear all filters')?.click());
    await settle();
    expect(listCalls().at(-1)?.url).not.toContain('recruiterMemberId');
    expect(button('Clear all filters')).toBeUndefined();
  });

  it('opens a candidate with their timeline, and schedules an interview at the exact moment chosen', async () => {
    await render();
    act(() => button('Candidates')?.click());
    await settle();
    act(() => button('Priya Rao')?.click());
    await settle();
    expect(container.querySelector('h1')?.textContent).toBe('Priya Rao');
    expect(container.textContent).toContain('Moved to Screening');
    expect(container.textContent).toContain('CV looks strong');

    act(() => button('Schedule interview')?.click());
    const dialog = document.querySelector('[role=dialog]') as HTMLElement;
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    setValue(byLabel('Date and time'), '2026-10-05T10:30');
    setValue(byLabel('Time zone'), 'Asia/Kolkata');
    setValue(byLabel('Meeting link'), 'https://meet.example.com/abc');
    await chooseOption(byLabel('Interviewers *'), 'Ravi Interviewer');
    // The chosen interviewer shows as a chip that can be removed, and leaves the list.
    expect(dialog.querySelector('[aria-label="Chosen interviewers"]')?.textContent).toContain('Ravi Interviewer');
    expect(dialog.querySelector('button[aria-label="Remove Ravi Interviewer"]')).toBeTruthy();
    const confirm = [...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Schedule interview') as HTMLButtonElement;
    await act(async () => confirm.click());
    await settle();

    const post = calls.find((c) => c.url.endsWith('/interviews'));
    expect(post?.body).toMatchObject({ interviewType: 'ONLINE', startsAt: '2026-10-05T05:00:00.000Z', timezone: 'Asia/Kolkata', durationMinutes: 45, interviewerMemberIds: ['m1'] });
    // Emails that could not be sent are said so, with the reason.
    expect(container.querySelector('[role=status]')?.textContent).toContain('No email was sent. The workspace has no active SMTP account.');
  });

  it('lets every interviewer give feedback once the interview has started, not only the panel', async () => {
    granted = new Set(['onboarding.view', 'onboarding.interviews.feedback']);
    const round = (id: string, roundNumber: number, startsAt: string) => ({
      id, roundNumber, roundName: null, interviewType: 'ONLINE', startsAt, durationMinutes: 45, timezone: 'Asia/Kolkata', location: null,
      meetingLink: null, instructions: null, status: 'SCHEDULED', cancelReason: null, decision: null, decisionNotes: null, decidedBy: null, decidedAt: null,
      isMine: false, panel: [{ memberId: 'm1', name: 'Ravi Interviewer', rating: null, recommendation: null, notes: null, submittedAt: null }],
    });
    detail = { ...DETAIL, status: 'INTERVIEW_SCHEDULED', interviews: [round('i1', 1, '2020-01-01T05:00:00Z'), round('i2', 2, '2099-01-01T05:00:00Z')] };
    await render();
    act(() => button('Candidates')?.click());
    await settle();
    act(() => button('Priya Rao')?.click());
    await settle();
    act(() => button('Interviews')?.click());
    await settle();
    // Not on either panel: round 1 has started, so feedback is open; round 2 explains when it opens.
    const feedbackButtons = [...container.querySelectorAll('button')].filter((b) => b.textContent === 'Give feedback');
    expect(feedbackButtons).toHaveLength(1);
    expect(container.textContent).toContain('Feedback opens when the interview starts.');
    act(() => feedbackButtons[0].click());
    expect(document.querySelector('[role=dialog]')?.textContent).toContain('saving adds you to it');
  });

  it('holds back archiving while an interview is scheduled, and says why', async () => {
    granted = new Set(['onboarding.view', 'onboarding.candidates.manage']);
    detail = { ...DETAIL, status: 'INTERVIEW_SCHEDULED', interviews: [{
      id: 'i1', roundNumber: 1, roundName: null, interviewType: 'ONLINE', startsAt: '2099-01-01T05:00:00Z', durationMinutes: 45, timezone: 'Asia/Kolkata', location: null,
      meetingLink: null, instructions: null, status: 'SCHEDULED', cancelReason: null, decision: null, decisionNotes: null, decidedBy: null, decidedAt: null, isMine: false, panel: [],
    }] };
    await render();
    act(() => button('Candidates')?.click());
    await settle();
    act(() => button('Priya Rao')?.click());
    await settle();
    act(() => [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Archive')?.click());
    const dialog = document.querySelector('[role=dialog]') as HTMLElement;
    expect(dialog.textContent).toContain('has an interview scheduled. Cancel it in the Interviews tab first');
    expect(([...dialog.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Archive') as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows how a candidate becomes selected, and points to the offer once they are', async () => {
    const held = {
      id: 'i1', roundNumber: 1, roundName: null, interviewType: 'ONLINE', startsAt: '2020-01-01T05:00:00Z', durationMinutes: 45, timezone: 'Asia/Kolkata', location: null,
      meetingLink: null, instructions: null, status: 'COMPLETED', cancelReason: null, decision: null as string | null, decisionNotes: null, decidedBy: null as string | null, decidedAt: null, isMine: true,
      panel: [{ memberId: 'm1', name: 'Ravi Interviewer', rating: 5, recommendation: 'STRONG_YES', notes: null, submittedAt: '2020-01-01T06:00:00Z' }],
    };
    detail = { ...DETAIL, status: 'INTERVIEW_COMPLETED', manualMoves: ['WITHDRAWN'], interviews: [held] };
    const fetchMock = globalThis.fetch as ReturnType<typeof vi.fn>;
    const base = fetchMock.getMockImplementation() as (url: string, init?: RequestInit) => Promise<Response>;
    fetchMock.mockImplementation(async (url: string, init: RequestInit = {}) => {
      if (url.endsWith('/valid-stages')) {
        // The default diagram offers "Selected" from the interview stage; only the decision may set it.
        const stage = (stageKey: string, name: string) => ({ id: stageKey, stageKey, name, description: null, stageType: 'STANDARD', isTerminal: false, colorCode: null, iconName: null, transitionName: null, stageConfig: null });
        return json({ success: true, data: { candidate: null, workflow: null, currentStage: null, validNextStages: [stage('SELECTED', 'Selected'), stage('WITHDRAWN', 'Withdrawn')], allStages: [] } });
      }
      if (url.endsWith('/interviews/i1/decision')) {
        calls.push({ url, method: 'POST', body: JSON.parse(String(init.body)) });
        return json({ success: true, data: { candidate: { ...detail, status: 'SELECTED', manualMoves: ['OFFER_SENT', 'REJECTED', 'WITHDRAWN'], interviews: [{ ...held, status: 'PASSED', decision: 'SELECT', decidedBy: 'Asha HR' }] }, interviewId: 'i1' } });
      }
      return base(url, init);
    });
    granted = new Set([...ALL, 'onboarding.offers.manage']);
    await render();
    act(() => button('Candidates')?.click());
    await settle();
    act(() => button('Priya Rao')?.click());
    await settle();

    // Changing the stage can't select them; the dialog says how, and opens the decision.
    act(() => button('Change stage')?.click());
    await settle();
    let dialog = document.querySelector('[role=dialog]') as HTMLElement;
    expect([...dialog.querySelectorAll('option')].map((o) => o.textContent)).toEqual(['Choose new stage', 'Withdrawn (STANDARD)']);
    expect(dialog.textContent).toContain('becomes Selected only through a “Select” decision on the interview');
    act(() => [...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Record decision')?.click());
    await settle();
    dialog = document.querySelector('[role=dialog]') as HTMLElement;
    expect(dialog.textContent).toContain('Decide on Priya Rao after round 1');

    act(() => (dialog.querySelector('input[type=radio]') as HTMLInputElement).click());
    await act(async () => [...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Select Priya Rao')?.click());
    await settle();
    expect(calls.find((c) => c.url.endsWith('/decision'))?.body).toEqual({ decision: 'SELECT' });
    expect(document.querySelector('[role=dialog]')).toBeNull();
    expect(container.querySelector('[aria-label="Hiring progress"]')?.textContent).toContain('Prepare the offer');

    // The decided round says what comes next, with the button for it.
    act(() => button('Interviews')?.click());
    await settle();
    expect(container.textContent).toContain('Selected. Next: prepare the offer.');
    expect([...container.querySelectorAll('section button')].filter((b) => b.textContent?.trim() === 'Create offer').length).toBeGreaterThanOrEqual(1);
  });

  it('offers only the actions the viewer may take', async () => {
    granted = new Set(['onboarding.view']);
    await render();
    expect(button('Add candidate')).toBeUndefined();
    act(() => button('Candidates')?.click());
    await settle();
    act(() => button('Priya Rao')?.click());
    await settle();
    for (const action of ['Schedule interview', 'Change stage', 'Override stage', 'Edit', 'Archive']) expect([action, button(action)]).toEqual([action, undefined]);
  });
});
