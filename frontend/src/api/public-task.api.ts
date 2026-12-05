/**
 * The candidate's take-home task page. There is no session here: the token
 * from the email is the only authorization, sent only to these routes.
 */

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || '/api/v1';

export interface PublicTask {
  companyName: string;
  candidateName: string;
  title: string;
  instructions: string;
  dueAt: string;
  allows: { file: boolean; link: boolean; text: boolean };
  /** OPEN until the deadline; CLOSED after it with no answer; SUBMITTED once answered. */
  state: 'OPEN' | 'CLOSED' | 'SUBMITTED';
  submittedAt: string | null;
  maxFileBytes: number;
  /** A file from the company to read before answering. */
  brief: { name: string; sizeBytes: number | null } | null;
}

async function call(path: string, init?: RequestInit): Promise<PublicTask> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/public/candidate-tasks/${path}`, { ...init, credentials: 'omit' });
  } catch {
    throw new Error('Could not reach the server. Check your connection and try again.');
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const message = response.status === 413 ? 'The file is larger than 10 MB. Upload a smaller copy.' : body?.message;
    throw new Error(Array.isArray(message) ? message.join(', ') : message || 'Something went wrong. Try again.');
  }
  return body.data as PublicTask;
}

export const publicTaskApi = {
  briefUrl: (token: string) => `${API_BASE_URL}/public/candidate-tasks/${encodeURIComponent(token)}/brief`,
  view: (token: string) => call(encodeURIComponent(token)),
  submit: (token: string, answer: { text?: string; link?: string; file?: File | null }) => {
    const form = new FormData();
    if (answer.text?.trim()) form.append('text', answer.text.trim());
    if (answer.link?.trim()) form.append('link', answer.link.trim());
    if (answer.file) form.append('file', answer.file);
    return call(encodeURIComponent(token), { method: 'POST', body: form });
  },
};
