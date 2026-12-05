import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseOption } from '../../test-support/search-select';

/**
 * The candidate information form (API stubbed): the candidate's own page
 * explains what is missing before sending, sends only what they entered,
 * and shows a clear end state; HR's panel sends or reopens the form, shows
 * what was submitted, and records eligibility, asking for a reason to reject.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let granted = new Set<string>();
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ can: (p: string) => granted.has(p) }) }));
vi.mock('../../lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const { PublicCandidateFormView } = await import('../public/PublicCandidateFormView');
const { CandidateFormPanel } = await import('./CandidateFormPanel');

const TOKEN = 't'.padEnd(43, 'x');
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const DETAILS = {
  fullName: 'Arjun Mehta', email: 'arjun@candidate.test', phone: '+91 98000 11111', alternatePhone: null, dateOfBirth: null, genderCode: null,
  totalExperienceYears: null, expectedSalary: null, noticePeriodDays: null, lastWorkingDate: null, skills: null,
  emergencyContactName: null, emergencyContactRelationship: null, emergencyContactPhone: null, additionalInformation: null,
  currentAddress: null, permanentAddress: null, education: [], experience: [], references: [],
};
const REVIEW = (extra: Record<string, unknown> = {}) => ({
  form: { linkNumber: 1, sentAt: '2026-11-10T05:00:00.000Z', expiresAt: '2026-11-24T05:00:00.000Z', isOpen: false, submittedAt: '2026-11-11T05:00:00.000Z', requestMessage: null },
  personal: { ...DETAILS, dateOfBirth: '1996-04-12', expectedSalary: '750000', noticePeriodDays: 30, emergencyContactName: 'Meera', emergencyContactPhone: '+91 98000 22222' },
  addresses: { CURRENT: { addressLine1: '12 MG Road', city: 'Pune', countryCode: 'IN' }, PERMANENT: null },
  education: [{ qualification: 'B.Com', institution: 'Symbiosis', university: null, passingYear: 2017, score: '72%' }],
  experience: [{ companyName: 'Acme Books', designation: 'Accountant', startDate: '2019-07-01', endDate: null, isCurrent: true, lastSalary: '420000.5', responsibilities: null }],
  references: [],
  eligibility: null,
  ...extra,
});
const CANDIDATE = { id: 'c1', fullName: 'Arjun Mehta', email: 'arjun@candidate.test', status: 'FORM_SUBMITTED', archivedAt: null } as never;

let calls: { url: string; method: string; body: any }[];
let submitStatus: number;
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  granted = new Set(['onboarding.view', 'onboarding.candidates.manage', 'onboarding.candidates.decide']);
  calls = [];
  submitStatus = 200;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : null;
    calls.push({ url, method, body });
    if (url.includes('/public/candidate-form/') && method === 'GET') return json({ success: true, data: { companyName: 'Acme', position: 'Accountant', linkExpiresAt: '2026-11-30T00:00:00.000Z', message: 'Please add your degree.', details: DETAILS, documents: [{ id: 'r1', label: 'Resume', isRequired: true, state: 'MISSING', minFiles: 1, maxFiles: 1, slots: null, files: [] }] } });
    if (url.includes('/documents/r1/files')) return json({ success: true, data: [{ id: 'r1', label: 'Resume', isRequired: true, state: 'PENDING_REVIEW', minFiles: 1, maxFiles: 1, slots: null, files: [{ filename: 'cv.pdf', reviewStatus: 'PENDING_REVIEW', rejectionReason: null, slotName: null }] }] }, 201);
    if (url.includes('/public/candidate-form/')) return submitStatus === 200 ? json({ success: true, data: { submitted: true } }) : json({ message: 'This form has already been submitted.' }, submitStatus);
    if (url.endsWith('/candidates/c1/form')) return json({ success: true, data: REVIEW() });
    if (url.endsWith('/form/send')) return json({ success: true, data: { ...CANDIDATE, status: 'FORM_SENT' }, notifications: [{ recipient: 'arjun@candidate.test', status: 'SENT', duplicate: false, error: null }] });
    if (url.endsWith('/eligibility')) return json({ success: true, data: { ...CANDIDATE, status: body.decision }, notifications: [] });
    return json({ message: `Unexpected ${method} ${url}` }, 404);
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

const settle = () => act(async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); });
const render = async (node: React.ReactNode) => { await act(async () => root.render(node)); await settle(); };
const button = (text: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === text) as HTMLButtonElement | undefined;
const click = async (el: HTMLElement | undefined) => { await act(async () => el!.click()); await settle(); };
const inputs = (labelText: string) => [...document.querySelectorAll('label')]
  .filter((l) => l.textContent?.replace(/\s*\*$/, '').trim() === labelText)
  .map((l) => document.getElementById(l.getAttribute('for') ?? '') as HTMLInputElement);
const type = async (el: HTMLInputElement | HTMLTextAreaElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set?.call(el, value);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
});
const check = async (text: string) => click([...document.querySelectorAll('label')].find((l) => l.textContent?.includes(text))?.querySelector('input') as HTMLInputElement);
const alert = () => document.querySelector('[role=alert]')?.textContent;
/** A yes / no pill by its question, read without the required mark. */
const radio = (question: string, answer: 'Yes' | 'No') =>
  [...document.querySelectorAll('fieldset')].find((f) => f.querySelector('legend')?.textContent?.replace(/\s*\*.*$/, '') === question)
    ?.querySelectorAll('label').values().find((l) => l.textContent === answer)?.querySelector('input') as HTMLInputElement;
const choose = async (text: string) => click([...document.querySelectorAll('label')].find((l) => l.textContent?.startsWith(text))?.querySelector('input[type=radio]') as HTMLInputElement);
/** Everything every candidate must give, except the fresher / experienced part. */
const fillRequired = async () => {
  await type(inputs('Date of birth')[0], '1996-04-12');
  await chooseOption(inputs('Gender')[0], 'Male');
  await chooseOption(inputs('Marital status')[0], 'Single');
  await type(inputs('Current location')[0], 'Pune');
  await type(inputs('Address line 1')[0], '12 MG Road');
  await type(inputs('City')[0], 'Pune');
  await type(inputs('State')[0], 'Maharashtra');
  await type(inputs('PIN / postal code')[0], '411001');
  for (const q of ['Do you have a history of any major illness?', 'Do you smoke?', 'Do you consume alcohol?', 'Are you differently abled?', 'Do you have a police record?', 'Academic gap?']) await click(radio(q, 'No'));
  await check('Speak English');
  await type(inputs('Degree (Graduation)')[0], 'B.Com');
  await type(inputs('School / college (Graduation)')[0], 'Symbiosis');
  await type(inputs('Month & year of passing (Graduation)')[0], '2017-05');
  await type(inputs('Name')[0], 'Meera Mehta');
  await type(inputs('Relationship')[0], 'Mother');
  await type(inputs('Phone')[0], '+91 98000 22222');
};

describe('candidate’s own form', () => {
  it('opens with what the company already knows and its message', async () => {
    await render(<PublicCandidateFormView token={TOKEN} />);
    expect(document.querySelector('h1')?.textContent).toBe('Your details for the Accountant role');
    expect(document.body.textContent).toContain('From Acme: Please add your degree.');
    expect(inputs('Full name')[0].value).toBe('Arjun Mehta');
    expect(inputs('Mobile number')[0].value).toBe('+91 98000 11111');
  });

  it('says what is missing, in order, before sending anything', async () => {
    await render(<PublicCandidateFormView token={TOKEN} />);
    await click(button('Submit my details'));
    expect(alert()).toBe('Enter your date of birth.');
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
    // Every empty required field is highlighted; filled ones are not, and focus goes to the first one.
    expect(inputs('Date of birth')[0].getAttribute('aria-invalid')).toBe('true');
    expect(inputs('City')[0].getAttribute('aria-invalid')).toBe('true');
    expect(inputs('Full name')[0].getAttribute('aria-invalid')).toBeNull();
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(document.activeElement).toBe(inputs('Date of birth')[0]);
  });

  it('sends exactly what a fresher entered and shows the end state', async () => {
    await render(<PublicCandidateFormView token={TOKEN} />);
    await fillRequired();
    await choose('Fresher');
    // A fresher is not asked for job history or current pay.
    expect(inputs('Organisation')).toHaveLength(0);
    expect(inputs('Current fixed salary')).toHaveLength(0);
    await type(inputs('Expected salary')[0], '360000');
    await type(inputs('Relevant skills')[0], 'Excel');
    await check('I confirm');
    await click(button('Submit my details'));
    const sent = calls.find((c) => c.method === 'POST')!.body;
    expect(sent).toEqual({
      fullName: 'Arjun Mehta', dateOfBirth: '1996-04-12', genderCode: 'MALE', maritalStatus: 'SINGLE', currentLocation: 'Pune', phone: '+91 98000 11111',
      currentAddress: { addressLine1: '12 MG Road', city: 'Pune', stateRegion: 'Maharashtra', postalCode: '411001', countryCode: 'IN' },
      hasMajorIllness: false, isSmoker: false, isAlcoholConsumer: false, isDifferentlyAbled: false, hasPoliceRecord: false,
      languages: [{ name: 'English', canSpeak: true, canRead: false, canWrite: false }],
      education: [{ qualification: 'B.Com', institution: 'Symbiosis', level: 'GRADUATION', passingYear: 2017, passingMonth: 5 }], hasAcademicGap: false,
      experienceLevel: 'FRESHER', experience: [], expectedSalary: '360000', skills: 'Excel',
      emergencyContactName: 'Meera Mehta', emergencyContactRelationship: 'Mother', emergencyContactPhone: '+91 98000 22222', references: [], confirmed: true,
    });
    expect(document.body.textContent).toContain('Thank you, your details have been sent');
  });

  it('requires the experience details from an experienced candidate', async () => {
    await render(<PublicCandidateFormView token={TOKEN} />);
    await fillRequired();
    await check('I confirm');
    await click(button('Submit my details'));
    expect(alert()).toBe('Say whether you are a fresher or have work experience.');

    await choose('Experienced');
    await type(inputs('Expected salary')[0], '720000');
    await type(inputs('Relevant skills')[0], 'Tally, GST');
    await click(button('Submit my details'));
    expect(alert()).toBe('Enter your total experience in years, like 4 or 4.5.');
    await type(inputs('Total experience')[0], '5.5');
    await type(inputs('Notice period')[0], '30');
    await type(inputs('Current fixed salary')[0], '5,40,000');
    await click(button('Submit my details'));
    expect(alert()).toBe('Add your present or last job.');
    expect(inputs('Organisation')[0].getAttribute('aria-invalid')).toBe('true');
    await type(inputs('Organisation')[0], 'Ledger & Co');
    await type(inputs('Designation')[0], 'Accountant');
    await click(button('Submit my details'));
    expect(alert()).toBe('Each job needs its start and end month, or tick “I work here now”.');
    await type(inputs('From (month, year)')[0], '2022-07');
    await type(inputs('Reason for leaving')[0], 'Growth');
    // A salary with commas is refused here, with what to type instead.
    await click(button('Submit my details'));
    expect(alert()).toBe('Enter salaries as numbers like 540000, without commas.');
    await type(inputs('Current fixed salary')[0], '540000');
    await click(button('Submit my details'));

    const sent = calls.find((c) => c.method === 'POST')!.body;
    expect(sent).toMatchObject({
      experienceLevel: 'EXPERIENCED', totalExperienceYears: '5.5', noticePeriodDays: 30, currentFixedSalary: '540000', expectedSalary: '720000',
      experience: [{ companyName: 'Ledger & Co', designation: 'Accountant', startDate: '2022-07-01', isCurrent: true, leavingReason: 'Growth' }],
    });
  });

  it('lays out the walk-in interview form and sends its answers exactly', async () => {
    await render(<PublicCandidateFormView token={TOKEN} />);
    expect(document.body.textContent).toContain('Walk-in interview application form');
    expect(document.body.textContent).toContain('Position applied');
    for (const row of ['10th', '12th', 'Graduation', 'Post graduation', 'Any other']) expect(inputs(`Degree (${row})`)).toHaveLength(1);
    await fillRequired();
    await type(inputs('Native place')[0], 'Nashik');
    await check('Same as mobile number');
    await check('Write English');
    await type(inputs('School / college (10th)')[0], 'St. Mary');
    await type(inputs('Month & year of passing (10th)')[0], '2012-03');
    await type(inputs('Attempts (10th)')[0], '1');
    await type(inputs('Percentage (10th)')[0], '81');
    await choose('Fresher');
    await type(inputs('Expected salary')[0], '360000');
    await type(inputs('Relevant skills')[0], 'Excel');
    await check('I confirm');
    await click(button('Submit my details'));

    const sent = calls.find((c) => c.method === 'POST')!.body;
    expect(sent).toMatchObject({
      nativePlace: 'Nashik', currentLocation: 'Pune', whatsappPhone: '+91 98000 11111', isSmoker: false, hasPoliceRecord: false, hasAcademicGap: false,
      languages: [{ name: 'English', canSpeak: true, canRead: false, canWrite: true }],
      education: [{ qualification: '10th', institution: 'St. Mary', level: 'TENTH', passingYear: 2012, passingMonth: 3, attempts: 1, score: '81' }, { qualification: 'B.Com' }],
    });
  });

  it('uploads a requested document and shows it as uploaded', async () => {
    await render(<PublicCandidateFormView token={TOKEN} />);
    expect(document.body.textContent).toContain('Not uploaded');
    const input = document.querySelector('input[type=file]') as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [new File(['%PDF'], 'cv.pdf', { type: 'application/pdf' })] });
    await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })));
    await settle();
    expect(calls.find((c) => c.url.endsWith('/documents/r1/files'))?.method).toBe('POST');
    expect(document.body.textContent).toContain('Uploaded · cv.pdf');
  });

  it('explains a used link instead of the form', async () => {
    submitStatus = 410;
    await render(<PublicCandidateFormView token={TOKEN} />);
    await fillRequired();
    await choose('Fresher');
    await type(inputs('Expected salary')[0], '360000');
    await type(inputs('Relevant skills')[0], 'Excel');
    await check('I confirm');
    await click(button('Submit my details'));
    expect(document.querySelector('h1')?.textContent).toBe("This form can't be opened");
    expect(alert()).toContain('already been submitted');
  });
});

describe('HR’s form and eligibility panel', () => {
  it('shows what the candidate submitted', async () => {
    await render(<CandidateFormPanel candidate={CANDIDATE} onChanged={() => undefined} />);
    expect(document.body.textContent).toContain('Submitted');
    expect(document.body.textContent).toContain('12 MG Road, Pune, IN');
    expect(document.body.textContent).toContain('B.Com');
    expect(document.body.textContent).toContain('Acme Books');
  });

  it('reopens the form only with a message saying what more is needed', async () => {
    const onChanged = vi.fn();
    await render(<CandidateFormPanel candidate={CANDIDATE} onChanged={onChanged} />);
    await click(button('Ask for more information'));
    await click(button('Send'));
    expect(alert()).toMatch(/Say what more you need/);
    await type(document.querySelector('[role=dialog] textarea') as HTMLTextAreaElement, 'Please add your M.Com.');
    await click(button('Send'));
    expect(calls.find((c) => c.url.endsWith('/form/send'))?.body).toEqual({ message: 'Please add your M.Com.', channels: ['EMAIL'] });
    expect(onChanged).toHaveBeenCalledWith(expect.objectContaining({ status: 'FORM_SENT' }), { tone: 'ok', text: 'Sent by email.' });
  });

  it('marks not eligible only with a reason, and notifies by default', async () => {
    await render(<CandidateFormPanel candidate={CANDIDATE} onChanged={() => undefined} />);
    await click(button('Not eligible'));
    await click(button('Mark not eligible'));
    expect(calls.some((c) => c.url.endsWith('/eligibility'))).toBe(false);
    await type(document.querySelector('[role=dialog] input:not([type=checkbox])') as HTMLInputElement, 'Needs CA qualification');
    await click(button('Mark not eligible'));
    expect(calls.find((c) => c.url.endsWith('/eligibility'))?.body).toEqual({ decision: 'NOT_ELIGIBLE', reason: 'Needs CA qualification', notifyCandidate: true });
  });

  it('offers no actions without the permissions', async () => {
    granted = new Set(['onboarding.view']);
    await render(<CandidateFormPanel candidate={CANDIDATE} onChanged={() => undefined} />);
    expect(button('Ask for more information')).toBeUndefined();
    expect(button('Mark eligible')).toBeUndefined();
  });
});

describe('delivery summary', () => {
  it('names each channel and why one was not sent', async () => {
    const { describeDeliveries } = await import('./CandidateFormPanel');
    expect(describeDeliveries([
      { recipient: 'a@x.test', status: 'SENT', duplicate: false, error: null },
      { recipient: 'WhatsApp +91 98000', status: 'NOT_SENT', duplicate: false, error: 'WhatsApp isn’t set up.' },
    ] as never)).toEqual({ tone: 'warn', text: 'Sent by email. WhatsApp not sent: WhatsApp isn’t set up.' });
  });
});
