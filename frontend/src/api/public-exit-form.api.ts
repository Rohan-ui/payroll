import type { ExitFormAnswer, ExitFormQuestion } from './offboarding.api';

/**
 * The leaving employee's exit interview form. There is no session here: the
 * token from the email is the only authorization, sent only to these routes.
 */

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || '/api/v1';

export interface PublicExitForm {
  companyName: string;
  employeeName: string;
  title: string;
  intro: string | null;
  questions: ExitFormQuestion[];
  /** OPEN until the link expires; CLOSED after it with no answers; SUBMITTED once sent in. */
  state: 'OPEN' | 'CLOSED' | 'SUBMITTED';
  submittedAt: string | null;
  expiresAt: string;
}

async function call(token: string, init?: RequestInit): Promise<PublicExitForm> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/public/exit-interview-forms/${encodeURIComponent(token)}`, { ...init, credentials: 'omit' });
  } catch {
    throw new Error('Could not reach the server. Check your connection and try again.');
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const message = body?.message;
    throw new Error(Array.isArray(message) ? message.join(', ') : message || 'Something went wrong. Try again.');
  }
  return body.data as PublicExitForm;
}

export const publicExitFormApi = {
  view: (token: string) => call(token),
  submit: (token: string, answers: Record<string, ExitFormAnswer>) =>
    call(token, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ answers }) }),
};
