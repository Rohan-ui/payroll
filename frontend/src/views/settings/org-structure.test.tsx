import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseOption, openOptions } from '../../test-support/search-select';
import { OrgStructureMaster } from './OrgStructureMaster';
import { CandidateForm } from '../onboarding/CandidateForm';
import type { OnboardingMeta } from '../../api/onboarding.api';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ can: () => true }) }));

const json = (data: unknown, status = 200) => new Response(JSON.stringify({ success: true, data }), { status, headers: { 'Content-Type': 'application/json' } });
const departments = [
  { id: 'd1', code: 'FINANCE', name: 'Finance', status: 'ACTIVE', employees: 4 },
  { id: 'd2', code: 'OLD_OPS', name: 'Old Ops', status: 'INACTIVE', employees: 0 },
];
const designations = [{ id: 'g1', code: 'ACCOUNTANT', name: 'Accountant', status: 'ACTIVE', employees: 2 }];

let container: HTMLDivElement;
let root: Root;
let fetchMock: ReturnType<typeof vi.fn>;

const setValue = (el: HTMLInputElement | HTMLSelectElement, value: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set?.call(el, value);
    el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const section = (title: string) => Array.from(container.querySelectorAll('section')).find((s) => s.querySelector('h3')?.textContent?.includes(title)) as HTMLElement;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes('/tenant/departments') && init?.method === 'POST') {
      const { name } = JSON.parse(String(init.body)) as { name: string };
      return json({ id: 'd3', code: 'SALES', name, status: 'ACTIVE', employees: 0 }, 201);
    }
    if (url.includes('/tenant/departments')) return json(departments);
    if (url.includes('/tenant/designations')) return json(designations);
    return json([]);
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('Departments & designations settings', () => {
  it('lists both, hides inactive until asked, and adds a department', async () => {
    await act(async () => root.render(<OrgStructureMaster canEdit />));
    await settle();

    const dept = section('Departments');
    expect(dept.textContent).toContain('Finance');
    expect(dept.textContent).toContain('4 employees');
    expect(dept.textContent).not.toContain('Old Ops');
    expect(section('Designations').textContent).toContain('Accountant');

    const showInactive = dept.querySelector('input[type="checkbox"]') as HTMLInputElement;
    await act(async () => showInactive.click());
    expect(dept.textContent).toContain('Old Ops');

    setValue(dept.querySelector('input[placeholder="New department name"]') as HTMLInputElement, 'Sales');
    await act(async () => (dept.querySelector('form') as HTMLFormElement).requestSubmit());
    await settle();

    const post = fetchMock.mock.calls.find(([u, i]) => String(u).includes('/tenant/departments') && (i as RequestInit | undefined)?.method === 'POST');
    expect(JSON.parse(String((post?.[1] as RequestInit).body))).toEqual({ name: 'Sales' });
    expect(dept.textContent).toContain('Sales');
  });

  it('hides add and edit controls without organization.update', async () => {
    await act(async () => root.render(<OrgStructureMaster canEdit={false} />));
    await settle();
    expect(container.textContent).toContain('Finance');
    expect(container.querySelector('input[placeholder="New department name"]')).toBeNull();
    expect(container.querySelector('button[aria-label^="Rename"]')).toBeNull();
  });
});

describe('Candidate form recruiter list', () => {
  const meta: OnboardingMeta = {
    departments: [{ id: 'd1', name: 'Finance' }],
    designations: [{ id: 'g1', name: 'Accountant' }],
    employmentTypes: [],
    members: [{ id: 'm1', name: 'Asha Rao', email: 'asha@example.test' }],
    employeesWithoutLogin: [{ id: 'e9', code: 'EMP009', name: 'Ravi Patel' }],
  };

  it('lists employees without a login and blocks saving one as recruiter', async () => {
    await act(async () => root.render(<CandidateForm candidate={null} meta={meta} onCancel={() => {}} onSaved={() => {}} />));
    const select = container.querySelector('button[id$="-recruiterMemberId"]') as HTMLButtonElement;
    expect(await openOptions(select)).toEqual(['Unassigned', 'Asha Raoasha@example.test', 'Ravi Patel · no loginEMP009']);
    const groups = [...document.querySelectorAll('[role="presentation"]')].map((g) => g.textContent);
    expect(groups).toEqual(['Team members', 'Employees without a login']);

    await chooseOption(select, 'Ravi Patel');
    expect(select.textContent).toBe('Ravi Patel · no login');
    expect(container.textContent).toContain("Ravi Patel can't be a recruiter until they have a login");

    setValue(container.querySelector('input[id$="-fullName"]') as HTMLInputElement, 'Demo Person');
    setValue(container.querySelector('input[id$="-email"]') as HTMLInputElement, 'demo@example.test');
    await chooseOption(container.querySelector('button[id$="-appliedPosition"]') as HTMLButtonElement, 'Accountant');
    await act(async () => (container.querySelector('form') as HTMLFormElement).requestSubmit());
    await settle();
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/onboarding/candidates'))).toBe(false);
  });
});
