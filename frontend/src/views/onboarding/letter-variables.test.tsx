import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CandidateLetterDocuments } from './CandidateLetterDocuments';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let granted = new Set<string>();
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ can: (p: string) => granted.has(p) }) }));

const json = (data: unknown, status = 200) => new Response(JSON.stringify({ success: true, data }), { status, headers: { 'Content-Type': 'application/json' } });
const template = (id: string, name: string, kind: string, isApproved = true) => ({ id, name, kind, kindLabel: kind, category: 'EMPLOYMENT_LETTERS', hasWording: isApproved, isApproved, latestVersionNumber: isApproved ? 1 : null });
let templates = [template('t-old', 'Custom letter', 'CUSTOM_HR')];
let calls: { url: string; method: string; body: unknown }[] = [];
let letters: unknown[] = [];
const letter = (id: string, documentStatus: string) => ({
  id, documentTitle: `Sahil - ${id}`, documentType: 'NDA', documentStatus, versionNumber: 1, versionCount: 1, typeLabel: 'NDA', templateName: 'Employee NDA',
  updatedAt: '2026-11-30T10:00:00Z', updatedByName: 'HR', emailStatus: null, lastSentAt: null, lastSentByName: null, createdAt: '2026-11-30T10:00:00Z',
});
let container: HTMLDivElement;
let root: Root;

const settle = () => act(async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); });
const button = (text: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim().startsWith(text)) as HTMLButtonElement | undefined;
const setValue = (el: HTMLInputElement, value: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });

beforeEach(() => {
  granted = new Set(['onboarding.view', 'onboarding.documents.manage', 'documents.templates.manage']);
  templates = [template('t-old', 'Custom letter', 'CUSTOM_HR')];
  calls = [];
  letters = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    calls.push({ url, method, body: init.body ? JSON.parse(String(init.body)) : null });
    if (url.endsWith('/templates/standard')) {
      templates = [...templates, template('t-offer', 'Offer Letter', 'OFFER_LETTER'), template('t-loa', 'Letter of Appointment', 'APPOINTMENT_LETTER'), template('t-nda', 'Employee NDA', 'NDA')];
      return json({ created: templates.slice(1).map((t) => ({ id: t.id, kind: t.kind, name: t.name })), skipped: [] });
    }
    if (url.includes('/onboarding/templates')) return json(templates);
    if (url.endsWith('/candidates/c1/letter-documents') && method === 'GET') return json(letters);
    if (url.endsWith('/status') && method === 'POST') return json({ id: 'x', documentStatus: 'IN_REVIEW', updatedAt: '2026-11-30T10:00:00Z' });
    if (url.includes('/letter-placeholders')) {
      return json({
        placeholders: {}, missingFields: [],
        templateFields: [
          { key: 'first_name', label: "The candidate's first name, for the greeting", value: 'Sahil' },
          { key: 'basic_salary', label: 'Basic salary (monthly)', value: '13,000' },
          { key: 'notice_period', label: 'The notice period for resignation', value: '' },
        ],
      });
    }
    if (url.endsWith('/letter-documents/generate')) {
      return json({ templateId: 't-offer', templateName: 'Offer Letter', templateKind: 'OFFER_LETTER', templateVersionId: 'v1', versionNumber: 1, documentTitle: 'Sahil - Offer Letter', documentType: 'OFFER_LETTER', document: { type: 'doc', content: [] }, layout: { letterheadId: null, pageSize: 'A4', marginsMm: { top: 20, right: 20, bottom: 20, left: 20 }, showPageNumbers: false } });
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

describe('letters sent after selection', () => {
  it('lets only templates with approved wording be picked, and says where to approve the rest', async () => {
    templates = [template('t-nda', 'Employee NDA', 'NDA', false)];
    await act(async () => root.render(<CandidateLetterDocuments candidateId="c1" candidateName="Sahil Bhanushali" />));
    await settle();
    await act(async () => button('Create letter')?.click());
    await settle();
    const card = [...document.querySelectorAll('button')].find((b) => b.querySelector('h4')?.textContent === 'Employee NDA') as HTMLButtonElement;
    expect(card.disabled).toBe(true);
    expect(card.textContent).toContain('approve its wording in Settings');
    await act(async () => card.click());
    expect(calls.some((c) => c.url.includes('/letter-placeholders'))).toBe(false);
  });

  it('adds the standard letters, then shows every variable of the chosen one, prefilled and changeable', async () => {
    await act(async () => root.render(<CandidateLetterDocuments candidateId="c1" candidateName="Sahil Bhanushali" />));
    await settle();
    await act(async () => button('Create letter')?.click());
    await settle();

    expect(document.body.textContent).toContain('add Offer Letter, Letter of Appointment, Employee NDA');
    await act(async () => button('Add standard letters')?.click());
    await settle();
    expect(calls.some((c) => c.url.endsWith('/templates/standard') && c.method === 'POST')).toBe(true);
    expect(button('Add standard letters')).toBeUndefined();

    const card = [...document.querySelectorAll('button')].find((b) => b.querySelector('h4')?.textContent === 'Offer Letter') as HTMLButtonElement;
    await act(async () => card.click());
    await settle();
    expect(calls.find((c) => c.url.includes('/letter-placeholders'))?.url).toContain('templateId=t-offer');
    const input = (key: string) => document.getElementById(`var-${key}`) as HTMLInputElement;
    expect(input('first_name').value).toBe('Sahil');
    expect(input('basic_salary').value).toBe('13,000');
    expect(document.body.textContent).toContain('1 variable is empty and will print blank.');

    setValue(input('notice_period'), '2 months');
    setValue(input('basic_salary'), '14,000');
    expect(document.body.textContent).not.toContain('will print blank');
    // A changed value can be put back to the profile's.
    await act(async () => button('Reset')?.click());
    expect(input('basic_salary').value).toBe('13,000');

    await act(async () => button('Generate & Open Editor')?.click());
    await settle();
    const sent = calls.find((c) => c.url.endsWith('/letter-documents/generate'))?.body;
    expect(sent).toEqual({ templateId: 't-offer', customValues: { first_name: 'Sahil', basic_salary: '13,000', notice_period: '2 months' } });
  });

  it('does not offer to add templates without the template permission', async () => {
    granted = new Set(['onboarding.view', 'onboarding.documents.manage']);
    await act(async () => root.render(<CandidateLetterDocuments candidateId="c1" candidateName="Sahil Bhanushali" />));
    await settle();
    await act(async () => button('Create letter')?.click());
    await settle();
    expect(button('Add standard letters')).toBeUndefined();
  });

  it('takes each letter through approval before it can be sent', async () => {
    granted = new Set(['onboarding.view', 'onboarding.documents.view', 'onboarding.documents.manage', 'onboarding.offers.approve']);
    letters = [letter('draft', 'DRAFT'), letter('review', 'IN_REVIEW'), letter('approved', 'APPROVED')];
    await act(async () => root.render(<CandidateLetterDocuments candidateId="c1" candidateName="Sahil Bhanushali" />));
    await settle();

    const cardOf = (id: string) => [...document.querySelectorAll('h3')].find((h) => h.textContent === `Sahil - ${id}`)?.closest('.rounded-xl') as HTMLElement;
    const buttonsOf = (id: string) => [...cardOf(id).querySelectorAll('button')].map((b) => b.textContent?.trim());
    // A draft is submitted, never sent; only an approved letter goes to the candidate.
    expect(buttonsOf('draft')).toContain('Submit for approval');
    expect(buttonsOf('draft')).not.toContain('Send to candidate');
    expect(buttonsOf('review')).toEqual(expect.arrayContaining(['Approve', 'Send back']));
    expect(buttonsOf('approved')).toContain('Send to candidate');
    expect(cardOf('review').querySelector('[aria-current=step]')?.textContent).toBe('Approval');

    await act(async () => ([...cardOf('draft').querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Submit for approval') as HTMLButtonElement).click());
    await settle();
    expect(calls.find((c) => c.url.includes('/letter-documents/draft/status'))?.body).toEqual({ newStatus: 'IN_REVIEW' });
  });

  it('shows a letter awaiting approval as waiting to someone who may not approve', async () => {
    granted = new Set(['onboarding.view', 'onboarding.documents.view', 'onboarding.documents.manage']);
    letters = [letter('review', 'IN_REVIEW')];
    await act(async () => root.render(<CandidateLetterDocuments candidateId="c1" candidateName="Sahil Bhanushali" />));
    await settle();
    expect(document.body.textContent).toContain('Waiting for an approver');
    expect(button('Approve')).toBeUndefined();
  });
});
