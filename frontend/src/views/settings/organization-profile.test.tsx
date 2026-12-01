import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Organization profile (API stubbed): the company's own email and phone, kept apart from the contact person's. */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ can: () => true, accessLoaded: true, isModuleEnabled: () => true, refreshAccess: vi.fn(), user: { id: 'u1' } }),
}));
const { OrganizationSettingsView } = await import('../OrganizationSettingsView');

const TENANT = {
  id: 't1', tenant_code: 'rnd', subdomain: 'rnd', legal_name: 'RnD Technosoft', contact_is_workspace_owner: false,
  company_name: 'RnD Technosoft', industry_type: 'IT_SERVICES', currency: 'INR', timezone: 'Asia/Kolkata', tax_gstin: null,
  website_url: 'https://rndtechnosoft.com', primary_contact_name: 'Ravi Shah', primary_contact_email: 'ravi@rnd.example',
  primary_contact_phone: '+91 9800000001', company_address: 'Vapi', company_email: null, company_phone: null,
};

let calls: { url: string; method: string; body: unknown }[];
let container: HTMLDivElement;
let root: Root;
const json = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { status: 200, headers: { 'Content-Type': 'application/json' } });
const settle = () => act(async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); });

beforeEach(() => {
  calls = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    calls.push({ url, method, body: typeof init.body === 'string' ? JSON.parse(init.body) : null });
    if (url.endsWith('/tenant/settings') && method === 'GET') return json({ tenant: TENANT, smtp: null, whatsapp: null, quotas: null, email: { personalAccounts: false } });
    if (url.endsWith('/tenant/settings/profile')) return json({ ...TENANT, ...(calls.at(-1)?.body as object) });
    if (url.endsWith('/api/v1/users')) return json({ users: [], roles: [], employeesWithoutSignIn: [] });
    if (url.endsWith('/tenant/roles')) return json({ roles: [] });
    if (url.endsWith('/tenant/modules')) return json({ tenant: { plan_name: null, plan_code: null, seats_used: 1, max_seats: null, storage_limit_mb: null, monthly_ai_token_quota: null }, modules: [] });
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

describe('organization profile', () => {
  it('saves the company email and phone separately from the contact person', async () => {
    await act(async () => root.render(<OrganizationSettingsView initialTab="organization" />));
    await settle();
    const email = document.getElementById('org-company-email') as HTMLInputElement;
    expect(email).not.toBeNull();
    expect(container.textContent).toContain('Company contact details');
    expect(container.querySelector('input[aria-label="Company phone"]')).not.toBeNull();
    expect(container.querySelector('input[aria-label="Contact phone"]')).not.toBeNull();

    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(email, 'hello@rndtechnosoft.com');
      email.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => (document.getElementById('org-company-email')?.closest('form') as HTMLFormElement).requestSubmit());
    await settle();
    const put = calls.find((c) => c.method === 'PUT' && c.url.endsWith('/tenant/settings/profile'));
    expect(put?.body).toMatchObject({ company_email: 'hello@rndtechnosoft.com', primary_contact_email: 'ravi@rnd.example' });
  });
});
